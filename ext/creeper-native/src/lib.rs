//! Creeper's native I/O: streaming downloads with hash checks, zip
//! extraction and entry reads, file hashing and desktop system queries.

use std::cell::Cell;
use std::collections::HashSet;
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use futures_util::StreamExt;
use nsh_core::prelude::*;
use sha1::{Digest, Sha1};
use sha2::Sha512;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

/// The hosts the app may download from, as `nsh.json` allows its JS `fetch`.
const ALLOWED_HOSTS: &[&str] = &[
    "api.minecraftservices.com",
    "login.microsoftonline.com",
    "user.auth.xboxlive.com",
    "xsts.auth.xboxlive.com",
    "api.modrinth.com",
    "cdn.modrinth.com",
    "api.curseforge.com",
    "*.forgecdn.net",
    "meta.fabricmc.net",
    "maven.fabricmc.net",
    "meta.quiltmc.org",
    "maven.quiltmc.org",
    "piston-meta.mojang.com",
    "launchermeta.mojang.com",
    "piston-data.mojang.com",
    "libraries.minecraft.net",
    "resources.download.minecraft.net",
    "repo1.maven.org",
    "maven.minecraftforge.net",
    "maven.neoforged.net",
];

/// What the app's TSX imports from `creeper-native`.
#[native_module("creeper-native")]
fn native(registry: &mut Registry) {
    registry.module::<Io>();
}

/// File and system I/O.
#[module]
pub struct Io;

/// One file to download.
#[derive(Debug, Clone, JsObject)]
pub struct DownloadSpec {
    /// The URL to fetch: `https://`, `http://` on an allowed host, or `data:`.
    pub url: String,
    /// Where the file is written; parent folders are created.
    pub path: String,
    /// Expected SHA-1, checked as the bytes arrive.
    pub sha1: Option<String>,
    /// Expected SHA-512, used when no SHA-1 is given.
    pub sha512: Option<String>,
    /// Name shown in errors; the URL's file name when omitted.
    pub name: Option<String>,
    /// Replace a file that is already there; otherwise an existing file is kept.
    #[prop(default)]
    pub overwrite: bool,
}

/// One zip entry's bytes.
#[derive(Debug, Clone, JsObject)]
pub struct ZipEntryData {
    /// The entry's path inside the archive.
    pub name: String,
    /// The entry's decompressed bytes.
    pub data: Vec<u8>,
}

/// What to extract from a zip archive.
#[derive(Debug, Clone, JsObject)]
pub struct ExtractSpec {
    /// The zip file to read.
    pub path: String,
    /// The folder the entries are written into.
    pub dest: String,
    /// Only entries under this prefix are extracted, with the prefix removed.
    pub prefix: Option<String>,
    /// Entry name prefixes left out.
    #[prop(default)]
    pub exclude_prefixes: Vec<String>,
    /// Entry name suffixes left out.
    #[prop(default)]
    pub exclude_suffixes: Vec<String>,
}

#[module(flat)]
impl Io {
    /// Downloads one file, checking its hash before it replaces `path`.
    pub async fn download_file(spec: DownloadSpec) -> Result<(), String> {
        download_one(spec).await
    }

    /// Downloads files with bounded concurrency, reporting `(done, total)`.
    pub async fn download_files(
        files: Vec<DownloadSpec>,
        concurrency: Option<u32>,
        #[args(done, total)] on_progress: Option<Callback<(u32, u32), ()>>,
    ) -> Result<(), String> {
        let total = files.len() as u32;
        if total == 0 {
            return Ok(());
        }
        let limit = concurrency.unwrap_or(6).max(1) as usize;
        let done = Cell::new(0u32);
        let mut stream = futures_util::stream::iter(files.into_iter().map(|spec| async {
            let result = download_one(spec).await;
            if result.is_ok() {
                let current = done.get() + 1;
                done.set(current);
                if let Some(callback) = &on_progress {
                    callback.post((current, total));
                }
            }
            result
        }))
        .buffer_unordered(limit);
        while let Some(result) = stream.next().await {
            result?;
        }
        Ok(())
    }

    /// The entries a zip file holds whose names are listed, in archive order.
    pub fn zip_read_entries(path: String, names: Vec<String>) -> Result<Vec<ZipEntryData>, String> {
        let file = std::fs::File::open(&path).map_err(|e| format!("无法打开压缩包 {path}：{e}"))?;
        read_entries(file, &names)
    }

    /// The entries a zip in memory holds whose names are listed.
    pub fn zip_read_entries_bytes(bytes: Vec<u8>, names: Vec<String>) -> Result<Vec<ZipEntryData>, String> {
        read_entries(std::io::Cursor::new(bytes), &names)
    }

    /// The names of a zip file's entries, files and folders.
    pub fn zip_names(path: String) -> Result<Vec<String>, String> {
        let file = std::fs::File::open(&path).map_err(|e| format!("无法打开压缩包 {path}：{e}"))?;
        let mut archive = zip::ZipArchive::new(file).map_err(|_| "文件不是有效的 zip 压缩包".to_string())?;
        let mut names = Vec::with_capacity(archive.len());
        for index in 0..archive.len() {
            let entry = archive
                .by_index(index)
                .map_err(|e| format!("zip 中央目录已损坏：{e}"))?;
            names.push(entry.name().to_string());
        }
        Ok(names)
    }

    /// Extracts a zip's files under `prefix` into `dest`, refusing paths that escape it.
    /// Returns the relative paths written, in archive order.
    pub async fn zip_extract(spec: ExtractSpec) -> Result<Vec<String>, String> {
        tokio::task::spawn_blocking(move || extract(spec))
            .await
            .map_err(|e| format!("解压任务失败：{e}"))?
    }

    /// A file's SHA-1, streamed in chunks.
    pub async fn file_sha1(path: String) -> Result<String, String> {
        let mut file = tokio::fs::File::open(&path)
            .await
            .map_err(|e| format!("无法读取 {path}：{e}"))?;
        let mut hasher = Sha1::new();
        let mut buffer = vec![0u8; 64 * 1024];
        loop {
            let read = file
                .read(&mut buffer)
                .await
                .map_err(|e| format!("无法读取 {path}：{e}"))?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        Ok(hex(&hasher.finalize()))
    }

    /// A file's CurseForge fingerprint: MurmurHash2 (seed 1) of its bytes with
    /// ASCII whitespace left out, streamed in chunks.
    pub async fn file_fingerprint(path: String) -> Result<u32, String> {
        let mut file = tokio::fs::File::open(&path)
            .await
            .map_err(|e| format!("无法读取 {path}：{e}"))?;
        let mut buffer = vec![0u8; 64 * 1024];
        let mut length = 0u32;
        loop {
            let read = file
                .read(&mut buffer)
                .await
                .map_err(|e| format!("无法读取 {path}：{e}"))?;
            if read == 0 {
                break;
            }
            for &byte in &buffer[..read] {
                if !matches!(byte, 0x09 | 0x0a | 0x0d | 0x20) {
                    length = length.wrapping_add(1);
                }
            }
        }
        file.seek(std::io::SeekFrom::Start(0))
            .await
            .map_err(|e| format!("无法读取 {path}：{e}"))?;
        let mut hash = Murmur2::new(length);
        loop {
            let read = file
                .read(&mut buffer)
                .await
                .map_err(|e| format!("无法读取 {path}：{e}"))?;
            if read == 0 {
                break;
            }
            hash.update(&buffer[..read]);
        }
        Ok(hash.finish())
    }

    /// This machine's total memory in MB; `null` where it cannot be read.
    pub fn system_memory_mb() -> Option<u64> {
        system_memory_mb()
    }

    /// Opens `path` in the system file manager.
    pub async fn open_folder(path: String) -> Result<(), String> {
        open_folder(path).await
    }
}

// --- Fingerprints ------------------------------------------------------------

/// CurseForge's file fingerprint: MurmurHash2 with seed 1 over every byte but
/// whitespace (0x09, 0x0A, 0x0D, 0x20), fed in chunks.
struct Murmur2 {
    hash: u32,
    chunk: [u8; 4],
    count: usize,
}

impl Murmur2 {
    const M: u32 = 0x5bd1_e995;
    const R: u32 = 24;

    fn new(length: u32) -> Self {
        Self { hash: 1 ^ length, chunk: [0; 4], count: 0 }
    }

    fn update(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            if matches!(byte, 0x09 | 0x0a | 0x0d | 0x20) {
                continue;
            }
            self.chunk[self.count] = byte;
            self.count += 1;
            if self.count == 4 {
                self.mix(u32::from_le_bytes(self.chunk));
                self.count = 0;
            }
        }
    }

    fn mix(&mut self, k: u32) {
        let mut k = k.wrapping_mul(Self::M);
        k ^= k >> Self::R;
        k = k.wrapping_mul(Self::M);
        self.hash = self.hash.wrapping_mul(Self::M) ^ k;
    }

    fn finish(mut self) -> u32 {
        if self.count == 3 {
            self.hash ^= u32::from(self.chunk[2]) << 16;
        }
        if self.count >= 2 {
            self.hash ^= u32::from(self.chunk[1]) << 8;
        }
        if self.count >= 1 {
            self.hash ^= u32::from(self.chunk[0]);
            self.hash = self.hash.wrapping_mul(Self::M);
        }
        self.hash ^= self.hash >> 13;
        self.hash = self.hash.wrapping_mul(Self::M);
        self.hash ^= self.hash >> 15;
        self.hash
    }
}

// --- Downloads ---------------------------------------------------------------

fn host_allowed(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    ALLOWED_HOSTS.iter().any(|allowed| match allowed.strip_prefix("*.") {
        Some(suffix) => {
            host.len() > suffix.len() + 1
                && host.ends_with(suffix)
                && host.as_bytes()[host.len() - suffix.len() - 1] == b'.'
        }
        None => host == *allowed,
    })
}

static CLIENT: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error("redirected too many times");
            }
            match attempt.url().host_str() {
                Some(host) if host_allowed(host) => attempt.follow(),
                _ => attempt.error("redirect to a host outside the allowed list"),
            }
        }))
        .build()
        .map_err(|e| format!("无法创建网络客户端：{e}"))
});

fn client() -> Result<reqwest::Client, String> {
    CLIENT.clone()
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn temp_path(path: &str) -> PathBuf {
    let count = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    PathBuf::from(format!("{path}.part-{}-{count}-{nanos}", std::process::id()))
}

/// Removes a temporary file unless it was renamed into place.
struct TempFile {
    path: PathBuf,
    committed: bool,
}

impl TempFile {
    fn new(path: PathBuf) -> Self {
        TempFile {
            path,
            committed: false,
        }
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        if !self.committed {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn url_name(url: &str) -> String {
    url.split('/')
        .next_back()
        .filter(|name| !name.is_empty())
        .unwrap_or("下载文件")
        .to_string()
}

fn verify_hashes(name: &str, sha1: Option<&str>, sha512: Option<&str>, data: &[u8]) -> Result<(), String> {
    if let Some(expected) = sha1 {
        let actual = hex(&Sha1::digest(data));
        if actual != expected.to_ascii_lowercase() {
            return Err(format!("{name} 的 SHA-1 校验不通过"));
        }
    } else if let Some(expected) = sha512 {
        let actual = hex(&Sha512::digest(data));
        if actual != expected.to_ascii_lowercase() {
            return Err(format!("{name} 的 SHA-512 校验不通过"));
        }
    }
    Ok(())
}

async fn ensure_parent(path: &str) -> Result<(), String> {
    if let Some(parent) = Path::new(path).parent()
        && !parent.as_os_str().is_empty()
    {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("无法创建目录 {}：{e}", parent.display()))?;
    }
    Ok(())
}

async fn download_one(spec: DownloadSpec) -> Result<(), String> {
    if !spec.overwrite && tokio::fs::try_exists(&spec.path).await.unwrap_or(false) {
        return Ok(());
    }
    if spec.url.starts_with("data:") {
        return write_data_url(&spec).await;
    }
    let parsed = reqwest::Url::parse(&spec.url).map_err(|e| format!("无效的下载地址 {}：{e}", spec.url))?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(format!("不支持的下载地址：{}", spec.url));
    }
    let host = parsed.host_str().unwrap_or("");
    if !host_allowed(host) {
        return Err(format!("下载地址不在允许的主机列表中：{host}"));
    }
    let name = spec.name.clone().unwrap_or_else(|| url_name(&spec.url));
    let response = client()?
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("下载 {name} 失败：{e}"))?;
    if !response.status().is_success() {
        return Err(format!("下载 {name} 失败（HTTP {}）", response.status().as_u16()));
    }
    ensure_parent(&spec.path).await?;
    let temporary = temp_path(&spec.path);
    let mut guard = TempFile::new(temporary.clone());
    let mut file = tokio::fs::File::create(&temporary)
        .await
        .map_err(|e| format!("写入 {name} 失败：{e}"))?;
    let mut sha1 = spec.sha1.as_ref().map(|_| Sha1::new());
    let mut sha512 = if spec.sha1.is_none() {
        spec.sha512.as_ref().map(|_| Sha512::new())
    } else {
        None
    };
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("下载 {name} 失败：{e}"))?;
        if let Some(hasher) = sha1.as_mut() {
            hasher.update(&chunk);
        }
        if let Some(hasher) = sha512.as_mut() {
            hasher.update(&chunk);
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("写入 {name} 失败：{e}"))?;
    }
    file.flush().await.map_err(|e| format!("写入 {name} 失败：{e}"))?;
    drop(file);
    if let Some(hasher) = sha1 {
        let actual = hex(&hasher.finalize());
        if let Some(expected) = &spec.sha1
            && actual != expected.to_ascii_lowercase()
        {
            return Err(format!("{name} 的 SHA-1 校验不通过"));
        }
    } else if let Some(hasher) = sha512 {
        let actual = hex(&hasher.finalize());
        if let Some(expected) = &spec.sha512
            && actual != expected.to_ascii_lowercase()
        {
            return Err(format!("{name} 的 SHA-512 校验不通过"));
        }
    }
    tokio::fs::rename(&temporary, &spec.path)
        .await
        .map_err(|e| format!("写入 {name} 失败：{e}"))?;
    guard.committed = true;
    Ok(())
}

fn percent_decode(text: &str) -> Result<Vec<u8>, String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return Err("无效的 data 地址：转义不完整".into());
            }
            let hex = std::str::from_utf8(&bytes[index + 1..index + 3])
                .map_err(|_| "无效的 data 地址：转义不正确".to_string())?;
            let value = u8::from_str_radix(hex, 16)
                .map_err(|_| "无效的 data 地址：转义不正确".to_string())?;
            out.push(value);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    Ok(out)
}

async fn write_data_url(spec: &DownloadSpec) -> Result<(), String> {
    let rest = spec.url.strip_prefix("data:").unwrap_or(&spec.url);
    let comma = rest.find(',').ok_or_else(|| "无效的 data 地址：缺少数据部分".to_string())?;
    let (meta, data) = rest.split_at(comma);
    let data = &data[1..];
    let bytes = if meta.ends_with(";base64") {
        base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|e| format!("无效的 data 地址：{e}"))?
    } else {
        percent_decode(data)?
    };
    let name = spec
        .name
        .clone()
        .unwrap_or_else(|| url_name(&spec.path));
    verify_hashes(&name, spec.sha1.as_deref(), spec.sha512.as_deref(), &bytes)?;
    ensure_parent(&spec.path).await?;
    let temporary = temp_path(&spec.path);
    let mut guard = TempFile::new(temporary.clone());
    tokio::fs::write(&temporary, &bytes)
        .await
        .map_err(|e| format!("写入 {name} 失败：{e}"))?;
    tokio::fs::rename(&temporary, &spec.path)
        .await
        .map_err(|e| format!("写入 {name} 失败：{e}"))?;
    guard.committed = true;
    Ok(())
}

// --- Zip ---------------------------------------------------------------------

fn read_entries<R: Read + Seek>(reader: R, names: &[String]) -> Result<Vec<ZipEntryData>, String> {
    let wanted: HashSet<&str> = names.iter().map(|name| name.as_str()).collect();
    let mut archive = zip::ZipArchive::new(reader).map_err(|_| "文件不是有效的 zip 压缩包".to_string())?;
    let mut entries = Vec::new();
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("zip 中央目录已损坏：{e}"))?;
        let name = entry.name().to_string();
        if entry.is_dir() || !wanted.contains(name.as_str()) {
            continue;
        }
        let mut data = Vec::new();
        entry
            .read_to_end(&mut data)
            .map_err(|e| format!("zip 条目 {name} 已损坏：{e}"))?;
        entries.push(ZipEntryData { name, data });
    }
    Ok(entries)
}

/// A zip entry's path as a relative path, refusing one that escapes its folder.
fn relative_path(path: &str) -> Result<String, ()> {
    let normalized = path.replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    let segments: Vec<&str> = trimmed.split('/').collect();
    if trimmed.is_empty()
        || segments
            .iter()
            .any(|segment| segment.is_empty() || *segment == "." || *segment == "..")
    {
        return Err(());
    }
    Ok(trimmed.to_string())
}

fn extract(spec: ExtractSpec) -> Result<Vec<String>, String> {
    let file = std::fs::File::open(&spec.path).map_err(|e| format!("无法打开压缩包 {}：{e}", spec.path))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "文件不是有效的 zip 压缩包".to_string())?;
    let dest = Path::new(&spec.dest);
    let prefix = spec.prefix.as_deref().unwrap_or("");
    let mut written = Vec::new();
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("zip 中央目录已损坏：{e}"))?;
        let name = entry.name().to_string();
        if entry.is_dir() || name.ends_with('/') {
            continue;
        }
        if spec.exclude_prefixes.iter().any(|excluded| name.starts_with(excluded))
            || spec.exclude_suffixes.iter().any(|excluded| name.ends_with(excluded))
        {
            continue;
        }
        let rest = if prefix.is_empty() {
            name.as_str()
        } else {
            match name.strip_prefix(prefix) {
                Some(rest) => rest,
                None => continue,
            }
        };
        if rest.is_empty() {
            continue;
        }
        let relative = relative_path(rest).map_err(|_| format!("压缩包包含不安全的路径：{name}"))?;
        let mut target = dest.to_path_buf();
        for segment in relative.split('/') {
            target.push(segment);
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("无法创建目录 {}：{e}", parent.display()))?;
        }
        let mut out = std::fs::File::create(&target)
            .map_err(|e| format!("无法写入 {}：{e}", target.display()))?;
        std::io::copy(&mut entry, &mut out)
            .map_err(|e| format!("解压 {name} 失败：{e}"))?;
        written.push(relative);
    }
    Ok(written)
}

// --- System ------------------------------------------------------------------

#[cfg(target_os = "macos")]
fn system_memory_mb() -> Option<u64> {
    let mut bytes: u64 = 0;
    let mut size = std::mem::size_of::<u64>() as libc::size_t;
    let name = c"hw.memsize";
    let result = unsafe {
        libc::sysctlbyname(
            name.as_ptr(),
            &mut bytes as *mut u64 as *mut libc::c_void,
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if result == 0 && bytes > 0 {
        Some(((bytes as f64) / 1_048_576.0).round() as u64)
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
fn system_memory_mb() -> Option<u64> {
    let text = std::fs::read_to_string("/proc/meminfo").ok()?;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:")
            && let Some(kb) = rest.split_whitespace().next().and_then(|value| value.parse::<u64>().ok())
        {
            return Some(((kb.saturating_mul(1024) as f64) / 1_048_576.0).round() as u64);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn system_memory_mb() -> Option<u64> {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        dwMemoryLoad: 0,
        ullTotalPhys: 0,
        ullAvailPhys: 0,
        ullTotalPageFile: 0,
        ullAvailPageFile: 0,
        ullTotalVirtual: 0,
        ullAvailVirtual: 0,
        ullAvailExtendedVirtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
    if ok != 0 && status.ullTotalPhys > 0 {
        Some(((status.ullTotalPhys as f64) / 1_048_576.0).round() as u64)
    } else {
        None
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn system_memory_mb() -> Option<u64> {
    None
}

async fn open_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut command = tokio::process::Command::new("open");
    #[cfg(target_os = "linux")]
    let mut command = tokio::process::Command::new("xdg-open");
    #[cfg(target_os = "windows")]
    let mut command = tokio::process::Command::new("explorer");
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        let _ = path;
        return Err("当前系统不支持打开目录".into());
    }
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
    {
        let output = command
            .arg(&path)
            .output()
            .await
            .map_err(|e| format!("无法打开目录：{e}"))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(if stderr.is_empty() {
                "无法打开目录".into()
            } else {
                stderr
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "creeper-native-test-{name}-{}-{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = std::fs::File::create(path).unwrap();
        let mut writer = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            writer.start_file(*name, options).unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn relative_path_refuses_escapes() {
        assert_eq!(relative_path("a/b.txt").unwrap(), "a/b.txt");
        assert_eq!(relative_path("/a\\b.txt").unwrap(), "a/b.txt");
        assert!(relative_path("../evil").is_err());
        assert!(relative_path("a/../b").is_err());
        assert!(relative_path("a//b").is_err());
        assert!(relative_path("").is_err());
        assert!(relative_path("./a").is_err());
    }

    #[test]
    fn host_allowlist_matches_wildcards() {
        assert!(host_allowed("edge.forgecdn.net"));
        assert!(host_allowed("cdn.modrinth.com"));
        assert!(!host_allowed("forgecdn.net"));
        assert!(!host_allowed("evil.example.com"));
        assert!(!host_allowed("cdn.modrinth.com.evil.com"));
    }

    #[test]
    fn reads_only_wanted_entries() {
        let dir = temp_dir("read");
        let zip = dir.join("a.zip");
        write_zip(
            &zip,
            &[("fabric.mod.json", b"{\"id\":\"a\"}"), ("other.txt", b"skip")],
        );
        let entries = read_entries(
            std::fs::File::open(&zip).unwrap(),
            &["fabric.mod.json".to_string()],
        )
        .unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "fabric.mod.json");
        assert_eq!(entries[0].data, b"{\"id\":\"a\"}");
        assert!(read_entries(std::io::Cursor::new(b"not a zip".to_vec()), &[]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extracts_with_prefix_and_excludes() {
        let dir = temp_dir("extract");
        let zip = dir.join("pack.zip");
        write_zip(
            &zip,
            &[
                ("overrides/config/a.toml", b"a"),
                ("client-overrides/config/a.toml", b"b"),
                ("overrides/../evil.txt", b"evil"),
                ("other/x.txt", b"x"),
            ],
        );
        let dest = dir.join("out");
        let spec = |prefix: &str| ExtractSpec {
            path: zip.to_string_lossy().into_owned(),
            dest: dest.to_string_lossy().into_owned(),
            prefix: Some(prefix.to_string()),
            exclude_prefixes: vec![],
            exclude_suffixes: vec![],
        };
        assert!(extract(spec("overrides/")).is_err());
        let dir2 = temp_dir("extract-ok");
        let zip2 = dir2.join("pack.zip");
        write_zip(
            &zip2,
            &[
                ("overrides/config/a.toml", b"a"),
                ("overrides/empty/", b""),
                ("other/x.txt", b"x"),
                ("overrides/__MACOSX/junk", b"j"),
            ],
        );
        let out = dir2.join("out");
        let written = extract(ExtractSpec {
            path: zip2.to_string_lossy().into_owned(),
            dest: out.to_string_lossy().into_owned(),
            prefix: Some("overrides/".into()),
            exclude_prefixes: vec!["overrides/__MACOSX/".into()],
            exclude_suffixes: vec![],
        })
        .unwrap();
        assert_eq!(written, vec!["config/a.toml".to_string()]);
        assert_eq!(std::fs::read(out.join("config/a.toml")).unwrap(), b"a");
        assert!(!out.join("x.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&dir2);
    }

    #[tokio::test]
    async fn data_url_download_checks_hashes() {
        let dir = temp_dir("data");
        let path = dir.join("out.bin");
        let payload = b"hello native";
        let encoded = base64::engine::general_purpose::STANDARD.encode(payload);
        let good = hex(&Sha1::digest(payload));
        download_one(DownloadSpec {
            url: format!("data:application/octet-stream;base64,{encoded}"),
            path: path.to_string_lossy().into_owned(),
            sha1: Some(good),
            sha512: None,
            name: Some("out.bin".into()),
            overwrite: false,
        })
        .await
        .unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), payload);
        let bad = DownloadSpec {
            url: format!("data:application/octet-stream;base64,{encoded}"),
            path: dir.join("bad.bin").to_string_lossy().into_owned(),
            sha1: Some("00".repeat(20)),
            sha512: None,
            name: Some("bad.bin".into()),
            overwrite: true,
        };
        let error = download_one(bad).await.unwrap_err();
        assert!(error.contains("SHA-1"));
        let existing = download_one(DownloadSpec {
            url: "data:application/octet-stream;base64,AAAA".into(),
            path: path.to_string_lossy().into_owned(),
            sha1: None,
            sha512: None,
            name: None,
            overwrite: false,
        })
        .await;
        assert!(existing.is_ok());
        assert_eq!(std::fs::read(&path).unwrap(), payload);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn hashes_file_in_chunks() {
        let dir = temp_dir("sha1");
        let path = dir.join("a.bin");
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(
            super::Io::file_sha1(path.to_string_lossy().into_owned()).await.unwrap(),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn fingerprints_file_like_curseforge() {
        let dir = temp_dir("fingerprint");
        let path = dir.join("a.jar");
        // Same values the CurseForge API documents and tools/check-mods pins.
        for (bytes, expected) in [
            (&b"hello"[..], 2_788_266_382u32),
            (&b"abc"[..], 1_621_425_345),
            (&b""[..], 1_540_447_798),
            (&b"a b\tc\n"[..], 1_621_425_345),
        ] {
            std::fs::write(&path, bytes).unwrap();
            assert_eq!(
                super::Io::file_fingerprint(path.to_string_lossy().into_owned()).await.unwrap(),
                expected
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
