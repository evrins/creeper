//! Standalone checker: lists the non-modpack mods of a Creeper/Minecraft
//! instance and whether they support a target Minecraft version.
//!
//! Build: cargo build --release --manifest-path tools/check-mods/Cargo.toml
//! Run:   bin/check-mods [instancePath] [--game-version 26.4.1] [--loader fabric]
//!                       [--offline] [--json]

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use clap::Parser;
use futures_util::stream::{self, StreamExt};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize, Serializer};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use zip::ZipArchive;

const USER_AGENT: &str = "creeper-check-mods/1.0 (mod support checker)";
const MOD_EXTENSION: &str = ".jar";
const DISABLED_EXTENSION: &str = ".jar.disabled";
const MODPACK_RECORD: &str = "creeper-modpack.json";
const CURSEFORGE_API: &str = "https://api.curseforge.com/v1";
const CURSEFORGE_GAME_ID: u32 = 432;
const CURSEFORGE_MOD_CLASS_ID: u32 = 6;
const CURSEFORGE_KEY_NAME: &str = "CURSEFORGE_API_KEY";

fn default_instance() -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join("Library/Application Support/hu.evrins.creeper/minecraft/versions/fo-26.4")
}

#[derive(Parser, Debug)]
#[command(
    name = "check-mods",
    version,
    about = "检查实例中非整合包模组对目标 Minecraft 版本的支持情况",
    long_about = "检查实例 mods/ 中不属于整合包（creeper-modpack.json）的模组对目标 Minecraft 版本的支持情况。\n\
Modrinth 未收录的模组会按文件指纹或名称在 CurseForge 查找；\n\
API Key 读取 .env 中的 CURSEFORGE_API_KEY（也支持进程环境变量）。"
)]
struct Cli {
    /// 实例目录（默认：~/Library/Application Support/hu.evrins.creeper/minecraft/versions/fo-26.4）
    #[arg(value_name = "INSTANCE")]
    instance: Option<PathBuf>,

    /// 目标 Minecraft 版本
    #[arg(long = "game-version", short = 'v', default_value = "26.4.1")]
    game_version: String,

    /// 加载器：fabric / quilt / forge / neoforge（默认从实例 JSON 检测）
    #[arg(long)]
    loader: Option<String>,

    /// 不查询 Modrinth/CurseForge，仅按 jar 内依赖声明判断
    #[arg(long)]
    offline: bool,

    /// 输出 JSON
    #[arg(long)]
    json: bool,
}

struct Args {
    instance: PathBuf,
    game_version: String,
    loader: Option<String>,
    offline: bool,
    json: bool,
}

fn parse_args() -> Result<Args, String> {
    let cli = Cli::parse();
    let mut instance = cli.instance.unwrap_or_else(default_instance);
    if let Some(text) = instance.to_str() {
        if text == "~" || text.starts_with("~/") {
            let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
            instance = if text == "~" { home } else { home.join(&text[2..]) };
        }
    }
    let instance = std::path::absolute(&instance).map_err(|e| e.to_string())?;
    Ok(Args {
        instance,
        game_version: cli.game_version,
        loader: cli.loader.map(|loader| loader.to_lowercase()),
        offline: cli.offline,
        json: cli.json,
    })
}

fn parse_env(source: &str, name: &str) -> Option<String> {
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    for raw in source.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let normalized = line.strip_prefix("export ").map(str::trim).unwrap_or(line);
        let Some((key, value)) = normalized.split_once('=') else {
            continue;
        };
        if key.trim() != name {
            continue;
        }
        let mut value = value.trim();
        if value.len() >= 2
            && ((value.starts_with('"') && value.ends_with('"'))
                || (value.starts_with('\'') && value.ends_with('\'')))
        {
            value = &value[1..value.len() - 1];
        }
        return Some(value.to_string());
    }
    None
}

/// Reads CURSEFORGE_API_KEY from the nearest .env: cwd, its parent, the
/// executable's folder or its parent (bin/check-mods -> project root).
fn load_curseforge_key() -> Option<String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(".env"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join(".env"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(".env"));
            if let Some(parent) = dir.parent() {
                candidates.push(parent.join(".env"));
            }
        }
    }
    for path in candidates {
        if let Ok(text) = fs::read_to_string(&path) {
            if let Some(value) = parse_env(&text, CURSEFORGE_KEY_NAME) {
                if !value.is_empty() {
                    return Some(value);
                }
            }
        }
    }
    std::env::var(CURSEFORGE_KEY_NAME)
        .ok()
        .filter(|value| !value.is_empty())
}

// ---------------------------------------------------------------------------
// Fabric version predicates.
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct SemVer {
    nums: Vec<u64>,
    /// `None` = release; `Some("")` = trailing `-`; other strings = prerelease.
    pre: Option<String>,
}

fn parse_semver(input: &str) -> Result<SemVer, String> {
    let without_build = input.split('+').next().unwrap_or("");
    let (core, pre) = match without_build.find('-') {
        Some(index) => (&without_build[..index], Some(without_build[index + 1..].to_string())),
        None => (without_build, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    if parts.is_empty()
        || parts
            .iter()
            .any(|part| part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return Err(format!("无效版本号: {input}"));
    }
    let mut nums = Vec::with_capacity(parts.len().max(3));
    for part in parts {
        nums.push(part.parse::<u64>().map_err(|_| format!("无效版本号: {input}"))?);
    }
    while nums.len() < 3 {
        nums.push(0);
    }
    Ok(SemVer { nums, pre })
}

fn compare_prerelease(a: &str, b: &str) -> Ordering {
    if a == b {
        return Ordering::Equal;
    }
    if a.is_empty() {
        return Ordering::Less;
    }
    if b.is_empty() {
        return Ordering::Greater;
    }
    let a_parts: Vec<&str> = a.split('.').collect();
    let b_parts: Vec<&str> = b.split('.').collect();
    let len = a_parts.len().max(b_parts.len());
    for index in 0..len {
        match (a_parts.get(index), b_parts.get(index)) {
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) => {
                let x_num = !x.is_empty() && x.bytes().all(|byte| byte.is_ascii_digit());
                let y_num = !y.is_empty() && y.bytes().all(|byte| byte.is_ascii_digit());
                let order = if x_num && y_num {
                    x.parse::<u64>().unwrap_or(0).cmp(&y.parse::<u64>().unwrap_or(0))
                } else if x_num != y_num {
                    if x_num { Ordering::Less } else { Ordering::Greater }
                } else {
                    x.cmp(y)
                };
                if order != Ordering::Equal {
                    return order;
                }
            }
            (None, None) => break,
        }
    }
    Ordering::Equal
}

fn compare_semver(a: &SemVer, b: &SemVer) -> Ordering {
    let len = a.nums.len().max(b.nums.len());
    for index in 0..len {
        let x = *a.nums.get(index).unwrap_or(&0);
        let y = *b.nums.get(index).unwrap_or(&0);
        if x != y {
            return x.cmp(&y);
        }
    }
    match (&a.pre, &b.pre) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(x), Some(y)) => compare_prerelease(x, y),
    }
}

fn bound_semver(prefix: &[u64]) -> SemVer {
    let mut nums = prefix.to_vec();
    while nums.len() < 3 {
        nums.push(0);
    }
    SemVer {
        nums,
        pre: Some(String::new()),
    }
}

fn match_wildcard(version: &str, target: &SemVer) -> bool {
    let without_build = version.split('+').next().unwrap_or("");
    let core = without_build.split('-').next().unwrap_or("");
    let parts: Vec<&str> = core.split('.').collect();
    let first_wildcard = parts
        .iter()
        .position(|part| *part == "x" || *part == "X" || *part == "*");
    let Some(first_wildcard) = first_wildcard else {
        return false;
    };
    if first_wildcard == 0 {
        return true;
    }
    let mut prefix = Vec::with_capacity(first_wildcard);
    for part in &parts[..first_wildcard] {
        match part.parse::<u64>() {
            Ok(number) => prefix.push(number),
            Err(_) => return false,
        }
    }
    let lower = bound_semver(&prefix);
    let mut upper_prefix = prefix;
    if let Some(last) = upper_prefix.last_mut() {
        *last += 1;
    }
    let upper = bound_semver(&upper_prefix);
    compare_semver(target, &lower) != Ordering::Less && compare_semver(target, &upper) == Ordering::Less
}

fn match_single_predicate(predicate: &str, target: &SemVer) -> bool {
    let text = predicate.trim();
    if text.is_empty() {
        return false;
    }
    if text == "*" || text == "x" || text == "X" {
        return true;
    }
    if text.contains("||") {
        // Fabric's parser does not treat `||` as OR; keep it unmatched rather than guessing.
        return false;
    }
    let (op, version_text) = if let Some(rest) = text.strip_prefix(">=") {
        (">=", rest)
    } else if let Some(rest) = text.strip_prefix("<=") {
        ("<=", rest)
    } else if let Some(rest) = text.strip_prefix('>') {
        (">", rest)
    } else if let Some(rest) = text.strip_prefix('<') {
        ("<", rest)
    } else if let Some(rest) = text.strip_prefix('=') {
        ("=", rest)
    } else if let Some(rest) = text.strip_prefix('~') {
        ("~", rest)
    } else if let Some(rest) = text.strip_prefix('^') {
        ("^", rest)
    } else {
        ("", text)
    };
    let version_text = version_text.trim();
    if version_text.is_empty() {
        return false;
    }
    if version_text.contains('x') || version_text.contains('X') || version_text.contains('*') {
        let wildcard = match_wildcard(version_text, target);
        return matches!(op, "" | "=" | "~" | "^") && wildcard;
    }
    let version = match parse_semver(version_text) {
        Ok(version) => version,
        Err(_) => return false,
    };
    let order = compare_semver(target, &version);
    match op {
        "" | "=" => order == Ordering::Equal,
        ">" => order == Ordering::Greater,
        ">=" => order != Ordering::Less,
        "<" => order == Ordering::Less,
        "<=" => order != Ordering::Greater,
        "~" => {
            if order == Ordering::Less {
                return false;
            }
            let core_parts = version_text
                .split('+')
                .next()
                .unwrap_or("")
                .split('-')
                .next()
                .unwrap_or("")
                .split('.')
                .count();
            let upper_prefix = if core_parts >= 2 {
                vec![version.nums[0], version.nums[1] + 1, 0]
            } else {
                vec![version.nums[0] + 1, 0, 0]
            };
            compare_semver(target, &bound_semver(&upper_prefix)) == Ordering::Less
        }
        "^" => {
            if order == Ordering::Less {
                return false;
            }
            let upper_prefix = if version.nums[0] > 0 {
                vec![version.nums[0] + 1, 0, 0]
            } else if version.nums[1] > 0 {
                vec![0, version.nums[1] + 1, 0]
            } else {
                vec![0, 0, version.nums[2] + 1]
            };
            compare_semver(target, &bound_semver(&upper_prefix)) == Ordering::Less
        }
        _ => false,
    }
}

fn match_range(range: &str, target: &SemVer) -> bool {
    let mut tokens: Vec<String> = Vec::new();
    let mut pending_operator = String::new();
    for token in range.split_whitespace() {
        if matches!(token, ">=" | "<=" | ">" | "<" | "=" | "~" | "^") {
            pending_operator = token.to_string();
            continue;
        }
        tokens.push(format!("{pending_operator}{token}"));
        pending_operator.clear();
    }
    if !pending_operator.is_empty() {
        tokens.push(pending_operator);
    }
    if tokens.is_empty() {
        return false;
    }
    tokens
        .iter()
        .all(|token| match_single_predicate(token, target))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum LocalSupport {
    Accept,
    Reject,
    #[serde(rename = "none")]
    Unspecified,
}

fn minecraft_support(range: Option<&Vec<String>>, game_version: &str) -> LocalSupport {
    let Some(ranges) = range else {
        return LocalSupport::Unspecified;
    };
    if ranges.is_empty() {
        return LocalSupport::Unspecified;
    }
    let Ok(target) = parse_semver(game_version) else {
        return LocalSupport::Unspecified;
    };
    if ranges.iter().any(|entry| match_range(entry, &target)) {
        LocalSupport::Accept
    } else {
        LocalSupport::Reject
    }
}

// ---------------------------------------------------------------------------
// Mod jar metadata.
// ---------------------------------------------------------------------------

#[derive(Clone, Default)]
struct ModMetadata {
    id: Option<String>,
    name: Option<String>,
    version: Option<String>,
    minecraft_range: Option<Vec<String>>,
    source: Option<String>,
}

fn value_text(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|text| !text.trim().is_empty())
        .map(str::to_string)
}

fn string_list(value: Option<&Value>) -> Option<Vec<String>> {
    let value = value?;
    if let Some(text) = value_text(value) {
        return Some(vec![text]);
    }
    let items: Vec<String> = value
        .as_array()?
        .iter()
        .filter_map(value_text)
        .collect();
    if items.is_empty() { None } else { Some(items) }
}

fn read_mod_metadata(bytes: &[u8]) -> ModMetadata {
    let mut archive = match ZipArchive::new(Cursor::new(bytes)) {
        Ok(archive) => archive,
        Err(_) => return ModMetadata::default(),
    };

    let fabric_text = archive.by_name("fabric.mod.json").ok().and_then(|mut entry| {
        let mut text = String::new();
        entry.read_to_string(&mut text).ok().map(|_| text)
    });
    if let Some(text) = fabric_text {
        if let Ok(parsed) = serde_json::from_str::<Value>(&text) {
            let minecraft_range = string_list(parsed.get("depends").and_then(|depends| depends.get("minecraft")));
            return ModMetadata {
                id: parsed.get("id").and_then(value_text),
                name: parsed.get("name").and_then(value_text),
                version: parsed.get("version").and_then(value_text),
                minecraft_range,
                source: Some("fabric".to_string()),
            };
        }
    }

    let quilt_text = archive.by_name("quilt.mod.json").ok().and_then(|mut entry| {
        let mut text = String::new();
        entry.read_to_string(&mut text).ok().map(|_| text)
    });
    if let Some(text) = quilt_text {
        if let Ok(parsed) = serde_json::from_str::<Value>(&text) {
            if let Some(loader) = parsed.get("quilt_loader") {
                let mut minecraft_range = None;
                if let Some(depends) = loader.get("depends").and_then(Value::as_array) {
                    for item in depends {
                        if item.get("id").and_then(Value::as_str) != Some("minecraft") {
                            continue;
                        }
                        minecraft_range = string_list(item.get("versions"));
                        break;
                    }
                }
                return ModMetadata {
                    id: loader.get("id").and_then(value_text),
                    name: loader
                        .get("metadata")
                        .and_then(|metadata| metadata.get("name"))
                        .and_then(value_text),
                    version: loader.get("version").and_then(value_text),
                    minecraft_range,
                    source: Some("quilt".to_string()),
                };
            }
        }
    }

    ModMetadata::default()
}

// ---------------------------------------------------------------------------
// Instance inspection.
// ---------------------------------------------------------------------------

struct ModFile {
    file_name: String,
    path: PathBuf,
    enabled: bool,
    size: u64,
}

fn jar_title(name: &str) -> String {
    let base = name.strip_suffix(".disabled").unwrap_or(name);
    base.strip_suffix(MOD_EXTENSION).unwrap_or(base).to_string()
}

fn read_json_file(path: &Path) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn read_modpack_files(instance: &Path) -> (HashSet<String>, Option<Value>) {
    let record = read_json_file(&instance.join(MODPACK_RECORD));
    let mut files = HashSet::new();
    if let Some(record) = record.as_ref() {
        if let Some(items) = record.get("files").and_then(Value::as_array) {
            for item in items {
                if let Some(text) = item.as_str() {
                    files.insert(text.trim_start_matches("./").replace('\\', "/"));
                }
            }
        }
    }
    (files, record)
}

fn detect_loader(instance: &Path) -> Option<String> {
    let name = instance.file_name()?.to_str()?;
    let version_json = read_json_file(&instance.join(format!("{name}.json")))?;
    let libraries = version_json.get("libraries")?.as_array()?;
    let names = libraries
        .iter()
        .filter_map(|library| library.get("name").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    if names.contains("fabric-loader") {
        Some("fabric".to_string())
    } else if names.contains("quilt-loader") {
        Some("quilt".to_string())
    } else if names.contains("neoforge") {
        Some("neoforge".to_string())
    } else if names.contains("forge") {
        Some("forge".to_string())
    } else {
        None
    }
}

fn list_non_modpack_mods(
    instance: &Path,
    pack_files: &HashSet<String>,
) -> (Vec<ModFile>, usize, usize) {
    let mods_dir = instance.join("mods");
    let Ok(read_dir) = fs::read_dir(&mods_dir) else {
        return (Vec::new(), 0, 0);
    };
    let mut all = Vec::new();
    for entry in read_dir.flatten() {
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with('.')
            || !(file_name.ends_with(MOD_EXTENSION) || file_name.ends_with(DISABLED_EXTENSION))
        {
            continue;
        }
        let path = entry.path();
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        all.push(ModFile {
            enabled: file_name.ends_with(MOD_EXTENSION),
            file_name,
            path,
            size: metadata.len(),
        });
    }
    all.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    let total = all.len();
    let mods: Vec<ModFile> = all
        .into_iter()
        .filter(|mod_file| !pack_files.contains(&format!("mods/{}", mod_file.file_name)))
        .collect();
    let pack_count = total - mods.len();
    (mods, total, pack_count)
}

// ---------------------------------------------------------------------------
// Modrinth API.
// ---------------------------------------------------------------------------

#[derive(Deserialize, Clone)]
struct ApiVersion {
    id: String,
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    version_number: String,
    #[serde(default)]
    version_type: String,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    date_published: Option<String>,
    #[serde(default)]
    published: Option<String>,
    #[serde(default)]
    files: Vec<ApiFile>,
}

impl ApiVersion {
    fn published(&self) -> &str {
        self.date_published
            .as_deref()
            .or(self.published.as_deref())
            .unwrap_or("")
    }
}

#[derive(Deserialize, Clone)]
struct ApiFile {
    #[serde(default)]
    url: String,
    #[serde(default)]
    filename: String,
    #[serde(default)]
    primary: bool,
}

#[derive(Deserialize)]
struct ApiProject {
    id: String,
    #[serde(default)]
    slug: Option<String>,
    #[serde(default)]
    title: Option<String>,
}

fn loader_matches(version: &ApiVersion, loader: Option<&str>) -> bool {
    let Some(loader) = loader else {
        return true;
    };
    if version.loaders.is_empty() {
        return false;
    }
    if version.loaders.iter().any(|entry| entry == loader) {
        return true;
    }
    loader == "quilt" && version.loaders.iter().any(|entry| entry == "fabric")
}

fn version_type_rank(kind: &str) -> u8 {
    match kind {
        "release" => 0,
        "beta" => 1,
        _ => 2,
    }
}

fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut a_chars = a.chars().peekable();
    let mut b_chars = b.chars().peekable();
    loop {
        match (a_chars.peek().copied(), b_chars.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(a_char), Some(b_char)) => {
                if a_char.is_ascii_digit() && b_char.is_ascii_digit() {
                    let mut a_num = String::new();
                    while let Some(ch) = a_chars.peek().copied() {
                        if !ch.is_ascii_digit() {
                            break;
                        }
                        a_num.push(ch);
                        a_chars.next();
                    }
                    let mut b_num = String::new();
                    while let Some(ch) = b_chars.peek().copied() {
                        if !ch.is_ascii_digit() {
                            break;
                        }
                        b_num.push(ch);
                        b_chars.next();
                    }
                    let a_trimmed = a_num.trim_start_matches('0');
                    let b_trimmed = b_num.trim_start_matches('0');
                    let order = a_trimmed
                        .len()
                        .cmp(&b_trimmed.len())
                        .then_with(|| a_trimmed.cmp(b_trimmed));
                    if order != Ordering::Equal {
                        return order;
                    }
                } else {
                    a_chars.next();
                    b_chars.next();
                    if a_char != b_char {
                        return a_char.cmp(&b_char);
                    }
                }
            }
        }
    }
}

fn pick_target_version<'a>(
    versions: &'a [ApiVersion],
    game_version: &str,
    loader: Option<&str>,
) -> Option<&'a ApiVersion> {
    let mut candidates: Vec<&ApiVersion> = versions
        .iter()
        .filter(|version| {
            !version.files.is_empty()
                && version.game_versions.iter().any(|entry| entry == game_version)
                && loader_matches(version, loader)
        })
        .collect();
    candidates.sort_by(|a, b| {
        b.published()
            .cmp(a.published())
            .then_with(|| natural_cmp(&b.version_number, &a.version_number))
            .then_with(|| version_type_rank(&a.version_type).cmp(&version_type_rank(&b.version_type)))
    });
    candidates.into_iter().next()
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TargetVersion {
    id: String,
    version_number: String,
    version_type: String,
    file_name: String,
    published: String,
    url: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ModrinthInfo {
    project_id: String,
    slug: String,
    title: String,
    current_version_id: String,
    current_version_number: String,
    current_game_versions: Vec<String>,
    current_supports_target: bool,
    target_version: Option<TargetVersion>,
    update_available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

struct ModrinthLookup {
    by_hash: HashMap<String, ApiVersion>,
    info_by_project: HashMap<String, ModrinthInfo>,
    error: Option<String>,
}

impl ModrinthLookup {
    fn empty(error: Option<String>) -> Self {
        Self {
            by_hash: HashMap::new(),
            info_by_project: HashMap::new(),
            error,
        }
    }
}

async fn fetch_json<T: DeserializeOwned>(
    request: reqwest::RequestBuilder,
) -> Result<T, String> {
    let response = request.send().await.map_err(|error| error.to_string())?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let preview: String = body.chars().take(200).collect();
        return Err(format!("HTTP {} {preview}", status.as_u16()));
    }
    response.json::<T>().await.map_err(|error| error.to_string())
}

fn percent_encode(input: &str) -> String {
    let mut encoded = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

async fn query_modrinth(
    hashes: &[String],
    game_version: &str,
    loader: Option<&str>,
) -> ModrinthLookup {
    if hashes.is_empty() {
        return ModrinthLookup::empty(None);
    }
    let client = match reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(30))
        .build()
    {
        Ok(client) => client,
        Err(error) => return ModrinthLookup::empty(Some(error.to_string())),
    };
    let unique_hashes: Vec<String> = hashes
        .iter()
        .cloned()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();

    let matched: HashMap<String, ApiVersion> = match fetch_json(
        client
            .post("https://api.modrinth.com/v2/version_files")
            .json(&json!({ "hashes": unique_hashes, "algorithm": "sha1" })),
    )
    .await
    {
        Ok(matched) => matched,
        Err(error) => return ModrinthLookup::empty(Some(error)),
    };

    let project_ids: Vec<String> = matched
        .values()
        .filter_map(|version| version.project_id.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let mut lookup = ModrinthLookup::empty(None);
    lookup.by_hash = matched;
    if project_ids.is_empty() {
        return lookup;
    }

    let ids_json = serde_json::to_string(&project_ids).unwrap_or_else(|_| "[]".to_string());
    let projects_url = format!(
        "https://api.modrinth.com/v2/projects?ids={}",
        percent_encode(&ids_json)
    );
    let projects: Vec<ApiProject> = fetch_json(client.get(&projects_url))
        .await
        .unwrap_or_default();
    let project_meta: HashMap<String, ApiProject> = projects
        .into_iter()
        .map(|project| (project.id.clone(), project))
        .collect();

    let client_ref = client.clone();
    let fetched: Vec<(String, Result<Vec<ApiVersion>, String>)> =
        stream::iter(project_ids.into_iter().map(|project_id| {
            let client = client_ref.clone();
            async move {
                let url = format!("https://api.modrinth.com/v2/project/{project_id}/version");
                let result = fetch_json::<Vec<ApiVersion>>(client.get(&url)).await;
                (project_id, result)
            }
        }))
        .buffer_unordered(6)
        .collect()
        .await;
    let mut versions_by_project: HashMap<String, Option<Vec<ApiVersion>>> = HashMap::new();
    for (project_id, result) in fetched {
        versions_by_project.insert(project_id, result.ok());
    }

    for current in lookup.by_hash.values() {
        let Some(project_id) = current.project_id.as_ref() else {
            continue;
        };
        if lookup.info_by_project.contains_key(project_id) {
            continue;
        }
        let meta = project_meta.get(project_id);
        let slug = meta.and_then(|project| project.slug.clone()).unwrap_or_default();
        let title = meta.and_then(|project| project.title.clone()).unwrap_or_default();
        let versions = versions_by_project.get(project_id).and_then(|entry| entry.as_ref());
        let Some(versions) = versions else {
            lookup.info_by_project.insert(
                project_id.clone(),
                ModrinthInfo {
                    project_id: project_id.clone(),
                    slug,
                    title,
                    current_version_id: current.id.clone(),
                    current_version_number: current.version_number.clone(),
                    current_game_versions: current.game_versions.clone(),
                    current_supports_target: false,
                    target_version: None,
                    update_available: false,
                    error: Some("获取 Modrinth 版本列表失败".to_string()),
                },
            );
            continue;
        };
        let target = pick_target_version(versions, game_version, loader);
        let current_supports_target = current
            .game_versions
            .iter()
            .any(|entry| entry == game_version)
            && loader_matches(current, loader);
        let target_version = target.map(|target| {
            let file = target
                .files
                .iter()
                .find(|file| file.primary)
                .or_else(|| target.files.first());
            TargetVersion {
                id: target.id.clone(),
                version_number: target.version_number.clone(),
                version_type: target.version_type.clone(),
                file_name: file.map(|file| file.filename.clone()).unwrap_or_default(),
                published: target.published().to_string(),
                url: file.map(|file| file.url.clone()).unwrap_or_default(),
            }
        });
        let update_available = target_version
            .as_ref()
            .is_some_and(|target| target.id != current.id);
        lookup.info_by_project.insert(
            project_id.clone(),
            ModrinthInfo {
                project_id: project_id.clone(),
                slug,
                title,
                current_version_id: current.id.clone(),
                current_version_number: current.version_number.clone(),
                current_game_versions: current.game_versions.clone(),
                current_supports_target,
                target_version,
                update_available,
                error: None,
            },
        );
    }
    lookup
}

// ---------------------------------------------------------------------------
// CurseForge lookup (only for mods Modrinth does not index).
// ---------------------------------------------------------------------------

/// MurmurHash2 with seed 1 over the file's bytes minus whitespace bytes
/// (0x09, 0x0A, 0x0D, 0x20): CurseForge's jar fingerprint.
fn curseforge_fingerprint(bytes: &[u8]) -> u32 {
    const M: u32 = 0x5bd1_e995;
    const R: u32 = 24;
    let is_whitespace = |byte: u8| matches!(byte, 0x09 | 0x0a | 0x0d | 0x20);
    let length = bytes.iter().filter(|byte| !is_whitespace(**byte)).count() as u32;
    let mut hash = 1u32 ^ length;
    let mut chunk = [0u8; 4];
    let mut count = 0usize;
    for &byte in bytes {
        if is_whitespace(byte) {
            continue;
        }
        chunk[count] = byte;
        count += 1;
        if count == 4 {
            let mut k = u32::from_le_bytes(chunk);
            k = k.wrapping_mul(M);
            k ^= k >> R;
            k = k.wrapping_mul(M);
            hash = hash.wrapping_mul(M);
            hash ^= k;
            count = 0;
        }
    }
    if count == 3 {
        hash ^= (chunk[2] as u32) << 16;
    }
    if count >= 2 {
        hash ^= (chunk[1] as u32) << 8;
    }
    if count >= 1 {
        hash ^= chunk[0] as u32;
        hash = hash.wrapping_mul(M);
    }
    hash ^= hash >> 13;
    hash = hash.wrapping_mul(M);
    hash ^= hash >> 15;
    hash
}

#[derive(Deserialize)]
struct CfData<T> {
    data: T,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfFingerprintData {
    #[serde(default)]
    exact_matches: Vec<CfFingerprintMatch>,
}

#[derive(Deserialize, Clone)]
struct CfFingerprintMatch {
    id: u64,
    file: CfFile,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfFile {
    #[serde(default)]
    id: u64,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    file_name: String,
    #[serde(default)]
    release_type: u32,
    #[serde(default)]
    file_date: String,
    #[serde(default)]
    download_url: Option<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    sortable_game_versions: Vec<CfSortableVersion>,
    #[serde(default)]
    hashes: Vec<CfHash>,
    #[serde(default)]
    file_fingerprint: Option<u64>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfSortableVersion {
    #[serde(default)]
    game_version_name: String,
    #[serde(default)]
    game_version: String,
}

#[derive(Deserialize, Clone)]
struct CfHash {
    #[serde(default)]
    value: String,
    #[serde(default)]
    algo: u32,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfMod {
    #[serde(default)]
    id: u64,
    #[serde(default)]
    slug: String,
    #[serde(default)]
    name: String,
}

#[derive(Deserialize)]
struct CfFilesResponse {
    #[serde(default)]
    data: Vec<CfFile>,
    #[serde(default)]
    pagination: Option<CfPagination>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfPagination {
    #[serde(default)]
    total_count: u32,
}

#[derive(Deserialize)]
struct CfSearchResponse {
    #[serde(default)]
    data: Vec<CfMod>,
}

fn is_cf_loader_label(label: &str) -> bool {
    matches!(
        label.to_lowercase().as_str(),
        "forge" | "fabric" | "quilt" | "neoforge"
    )
}

fn is_cf_game_version_label(label: &str) -> bool {
    let lower = label.to_lowercase();
    !label.trim().is_empty()
        && !is_cf_loader_label(label)
        && !matches!(lower.as_str(), "client" | "server")
        && !lower.starts_with("java")
}

impl CfFile {
    fn mc_versions(&self) -> Vec<String> {
        let mut versions = Vec::new();
        for raw in &self.game_versions {
            if is_cf_game_version_label(raw) && !versions.contains(raw) {
                versions.push(raw.clone());
            }
        }
        if versions.is_empty() {
            for item in &self.sortable_game_versions {
                let candidate = if is_cf_game_version_label(&item.game_version) {
                    &item.game_version
                } else if is_cf_game_version_label(&item.game_version_name) {
                    &item.game_version_name
                } else {
                    continue;
                };
                if !versions.contains(candidate) {
                    versions.push(candidate.clone());
                }
            }
        }
        versions
    }

    fn loaders(&self) -> Vec<String> {
        let mut loaders = Vec::new();
        for raw in &self.game_versions {
            let lower = raw.to_lowercase();
            if is_cf_loader_label(&lower) && !loaders.contains(&lower) {
                loaders.push(lower);
            }
        }
        for item in &self.sortable_game_versions {
            for raw in [&item.game_version_name, &item.game_version] {
                let lower = raw.to_lowercase();
                if is_cf_loader_label(&lower) && !loaders.contains(&lower) {
                    loaders.push(lower);
                }
            }
        }
        loaders
    }

    fn supports_target(&self, game_version: &str, loader: Option<&str>) -> bool {
        self.mc_versions().iter().any(|entry| entry == game_version) && cf_loader_matches(self, loader)
    }

    fn sha1(&self) -> Option<&str> {
        self.hashes
            .iter()
            .find(|hash| hash.algo == 1)
            .map(|hash| hash.value.as_str())
    }
}

fn cf_loader_matches(file: &CfFile, loader: Option<&str>) -> bool {
    let Some(loader) = loader else {
        return true;
    };
    let loaders = file.loaders();
    if loaders.is_empty() {
        return false;
    }
    if loaders.iter().any(|entry| entry == loader) {
        return true;
    }
    loader == "quilt" && loaders.iter().any(|entry| entry == "fabric")
}

fn cf_release_type(value: u32) -> &'static str {
    match value {
        2 => "beta",
        3 => "alpha",
        _ => "release",
    }
}

fn normalized_key(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .flat_map(|ch| ch.to_lowercase())
        .collect()
}

async fn cf_send_json<T: DeserializeOwned>(
    request: reqwest::RequestBuilder,
    key: &str,
) -> Result<T, String> {
    let response = request
        .header("Accept", "application/json")
        .header("x-api-key", key)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let preview: String = body.chars().take(200).collect();
        return Err(format!("CurseForge HTTP {} {preview}", status.as_u16()));
    }
    response.json::<T>().await.map_err(|error| error.to_string())
}

async fn cf_search_candidate(
    client: &reqwest::Client,
    key: &str,
    query: &str,
    targets: &HashSet<String>,
) -> Result<Option<CfMod>, String> {
    let url = format!(
        "{CURSEFORGE_API}/mods/search?gameId={CURSEFORGE_GAME_ID}&classId={CURSEFORGE_MOD_CLASS_ID}&searchFilter={}&pageSize=20",
        percent_encode(query)
    );
    let response: CfSearchResponse = cf_send_json(client.get(&url), key).await?;
    for candidate in response.data {
        let name_key = normalized_key(&candidate.name);
        let slug_key = normalized_key(&candidate.slug);
        if (!name_key.is_empty() && targets.contains(&name_key))
            || (!slug_key.is_empty() && targets.contains(&slug_key))
        {
            return Ok(Some(candidate));
        }
    }
    Ok(None)
}

async fn fetch_cf_target_files(
    client: &reqwest::Client,
    key: &str,
    mod_id: u64,
    game_version: &str,
) -> Result<Vec<CfFile>, String> {
    let mut files = Vec::new();
    let mut index = 0u32;
    for _ in 0..20 {
        let url = format!(
            "{CURSEFORGE_API}/mods/{mod_id}/files?gameVersion={}&index={index}&pageSize=50",
            percent_encode(game_version)
        );
        let response: CfFilesResponse = cf_send_json(client.get(&url), key).await?;
        let count = response.data.len() as u32;
        let total = response
            .pagination
            .as_ref()
            .map(|pagination| pagination.total_count)
            .unwrap_or(count);
        files.extend(response.data);
        if count == 0 || count < 50 || index + count >= total {
            break;
        }
        index += count;
    }
    Ok(files)
}

#[derive(Clone)]
struct UnmatchedMod {
    sha1: String,
    fingerprint: u32,
    name: Option<String>,
    id: Option<String>,
    title: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CurseforgeFileInfo {
    id: u64,
    file_name: String,
    display_name: String,
    release_type: String,
    published: String,
    url: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CurseforgeInfo {
    mod_id: u64,
    slug: String,
    title: String,
    current_file_id: Option<u64>,
    current_file_name: String,
    current_game_versions: Vec<String>,
    current_supports_target: bool,
    target_file: Option<CurseforgeFileInfo>,
    update_available: bool,
    matched_by: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

struct CurseforgeLookup {
    by_hash: HashMap<String, CurseforgeInfo>,
    error: Option<String>,
}

async fn query_curseforge(
    unmatched: &[UnmatchedMod],
    game_version: &str,
    loader: Option<&str>,
) -> CurseforgeLookup {
    let mut lookup = CurseforgeLookup {
        by_hash: HashMap::new(),
        error: None,
    };
    if unmatched.is_empty() {
        return lookup;
    }
    let Some(key) = load_curseforge_key() else {
        lookup.error = Some(format!(
            "未配置 {CURSEFORGE_KEY_NAME}：请在 .env 中设置"
        ));
        return lookup;
    };
    let client = match reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(30))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            lookup.error = Some(error.to_string());
            return lookup;
        }
    };

    let fingerprints: Vec<u32> = unmatched
        .iter()
        .map(|entry| entry.fingerprint)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let fingerprint_url = format!("{CURSEFORGE_API}/fingerprints/{CURSEFORGE_GAME_ID}");
    let fingerprint_response: Result<CfData<CfFingerprintData>, String> = cf_send_json(
        client
            .post(&fingerprint_url)
            .json(&json!({ "fingerprints": fingerprints })),
        &key,
    )
    .await;
    let exact_matches = match fingerprint_response {
        Ok(response) => response.data.exact_matches,
        Err(error) => {
            lookup.error = Some(error);
            return lookup;
        }
    };
    let mut matches_by_fingerprint: HashMap<u32, CfFingerprintMatch> = HashMap::new();
    for matched in exact_matches {
        if let Some(fingerprint) = matched.file.file_fingerprint {
            matches_by_fingerprint.insert(fingerprint as u32, matched);
        }
    }

    let resolved: Vec<(String, Option<CurseforgeInfo>, Option<String>)> =
        stream::iter(unmatched.iter().cloned().map(|mod_file| {
            let client = client.clone();
            let key = key.clone();
            let matched = matches_by_fingerprint
                .get(&mod_file.fingerprint)
                .cloned();
            let game_version = game_version.to_string();
            let loader = loader.map(str::to_string);
            async move {
                resolve_curseforge_mod(
                    &client,
                    &key,
                    &mod_file,
                    matched,
                    &game_version,
                    loader.as_deref(),
                )
                .await
            }
        }))
        .buffer_unordered(4)
        .collect()
        .await;
    for (sha1, info, error) in resolved {
        if let Some(info) = info {
            lookup.by_hash.insert(sha1, info);
        }
        if lookup.error.is_none() {
            lookup.error = error;
        }
    }
    lookup
}

async fn resolve_curseforge_mod(
    client: &reqwest::Client,
    key: &str,
    mod_file: &UnmatchedMod,
    matched: Option<CfFingerprintMatch>,
    game_version: &str,
    loader: Option<&str>,
) -> (String, Option<CurseforgeInfo>, Option<String>) {
    let mut matched_by = "fingerprint";
    let mut current_file: Option<CfFile> = None;
    let mut candidate: Option<CfMod> = None;
    let mut mod_id: Option<u64> = None;
    if let Some(matched) = matched {
        mod_id = Some(matched.id);
        current_file = Some(matched.file);
    } else {
        matched_by = "search";
        let mut targets = HashSet::new();
        for value in [
            mod_file.name.as_deref(),
            mod_file.id.as_deref(),
            Some(mod_file.title.as_str()),
        ]
        .into_iter()
        .flatten()
        {
            let key = normalized_key(value);
            if !key.is_empty() {
                targets.insert(key);
            }
        }
        let mut queries: Vec<String> = Vec::new();
        for value in [
            mod_file.name.as_deref(),
            mod_file.id.as_deref(),
            Some(mod_file.title.as_str()),
        ]
        .into_iter()
        .flatten()
        {
            if !value.trim().is_empty()
                && !queries
                    .iter()
                    .any(|query| query.eq_ignore_ascii_case(value))
            {
                queries.push(value.to_string());
            }
        }
        for query in queries {
            match cf_search_candidate(client, key, &query, &targets).await {
                Ok(Some(found)) => {
                    mod_id = Some(found.id);
                    candidate = Some(found);
                    break;
                }
                Ok(None) => {}
                Err(error) => {
                    return (mod_file.sha1.clone(), None, Some(error));
                }
            }
        }
    }
    let Some(mod_id) = mod_id else {
        return (mod_file.sha1.clone(), None, None);
    };

    let metadata_future = async {
        if candidate.is_some() {
            None
        } else {
            cf_send_json::<CfData<CfMod>>(
                client.get(format!("{CURSEFORGE_API}/mods/{mod_id}")),
                key,
            )
            .await
            .ok()
            .map(|response| response.data)
        }
    };
    let files_future = fetch_cf_target_files(client, key, mod_id, game_version);
    let (fetched_metadata, files_result) = tokio::join!(metadata_future, files_future);
    let metadata = fetched_metadata.or(candidate);
    let (target_files, files_error) = match files_result {
        Ok(files) => (files, None),
        Err(error) => (Vec::new(), Some(error)),
    };
    let slug = metadata
        .as_ref()
        .map(|project| project.slug.clone())
        .unwrap_or_default();
    let title = metadata
        .as_ref()
        .map(|project| project.name.clone())
        .filter(|name| !name.is_empty())
        .or_else(|| {
            current_file
                .as_ref()
                .map(|file| file.display_name.clone())
                .filter(|name| !name.is_empty())
        })
        .unwrap_or_else(|| mod_id.to_string());

    let mut loader_files: Vec<&CfFile> = target_files
        .iter()
        .filter(|file| cf_loader_matches(file, loader))
        .collect();
    loader_files.sort_by(|a, b| {
        b.file_date
            .cmp(&a.file_date)
            .then_with(|| natural_cmp(&b.file_name, &a.file_name))
    });
    let target_file = loader_files.first().copied();

    let mut current_file_id = current_file.as_ref().map(|file| file.id);
    let mut current_file_name = current_file
        .as_ref()
        .map(|file| file.file_name.clone())
        .unwrap_or_default();
    let mut current_game_versions = current_file
        .as_ref()
        .map(CfFile::mc_versions)
        .unwrap_or_default();
    let mut current_supports_target = current_file
        .as_ref()
        .is_some_and(|file| file.supports_target(game_version, loader));
    if !current_supports_target && current_file.is_none() {
        if let Some(matching) = loader_files
            .iter()
            .find(|file| file.sha1() == Some(mod_file.sha1.as_str()))
        {
            current_file_id = Some(matching.id);
            current_file_name = matching.file_name.clone();
            current_game_versions = matching.mc_versions();
            current_supports_target = true;
        }
    }

    let target_file = target_file.map(|file| CurseforgeFileInfo {
        id: file.id,
        file_name: file.file_name.clone(),
        display_name: if file.display_name.is_empty() {
            file.file_name.clone()
        } else {
            file.display_name.clone()
        },
        release_type: cf_release_type(file.release_type).to_string(),
        published: file.file_date.clone(),
        url: file.download_url.clone().unwrap_or_default(),
    });
    let update_available = target_file
        .as_ref()
        .is_some_and(|target| Some(target.id) != current_file_id);
    (
        mod_file.sha1.clone(),
        Some(CurseforgeInfo {
            mod_id,
            slug,
            title,
            current_file_id,
            current_file_name,
            current_game_versions,
            current_supports_target,
            target_file,
            update_available,
            matched_by: matched_by.to_string(),
            error: files_error,
        }),
        None,
    )
}

// ---------------------------------------------------------------------------
// Report.
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum SupportStatus {
    Supported,
    Update,
    LocalOnly,
    Unverified,
    Unsupported,
}

const STATUS_ORDER: [SupportStatus; 5] = [
    SupportStatus::Supported,
    SupportStatus::Update,
    SupportStatus::LocalOnly,
    SupportStatus::Unverified,
    SupportStatus::Unsupported,
];

fn status_order(status: SupportStatus) -> usize {
    STATUS_ORDER
        .iter()
        .position(|entry| *entry == status)
        .unwrap_or(STATUS_ORDER.len())
}

fn serialize_range<S>(range: &Option<Vec<String>>, serializer: S) -> Result<S::Ok, S::Error>
where
    S: Serializer,
{
    match range {
        None => serializer.serialize_none(),
        Some(values) if values.len() == 1 => serializer.serialize_str(&values[0]),
        Some(values) => values.serialize(serializer),
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ModReport {
    file_name: String,
    path: String,
    enabled: bool,
    size: u64,
    sha1: String,
    id: Option<String>,
    name: Option<String>,
    version: Option<String>,
    #[serde(serialize_with = "serialize_range")]
    minecraft_range: Option<Vec<String>>,
    metadata_source: Option<String>,
    local_support: LocalSupport,
    status: SupportStatus,
    modrinth: Option<ModrinthInfo>,
    curseforge: Option<CurseforgeInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModpackInfo {
    project_id: String,
    slug: String,
    title: String,
    version_number: String,
}

#[derive(Serialize)]
struct Summary {
    supported: usize,
    update: usize,
    #[serde(rename = "local-only")]
    local_only: usize,
    unverified: usize,
    unsupported: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    instance: String,
    game_version: String,
    loader: Option<String>,
    modpack: Option<ModpackInfo>,
    total_mod_files: usize,
    pack_mod_files: usize,
    checked_mods: usize,
    modrinth_error: Option<String>,
    curseforge_error: Option<String>,
    offline: bool,
    summary: Summary,
    mods: Vec<ModReport>,
}

fn status_of(
    local: LocalSupport,
    modrinth: Option<&ModrinthInfo>,
    curseforge: Option<&CurseforgeInfo>,
) -> SupportStatus {
    if let Some(info) = modrinth {
        if info.current_supports_target {
            return SupportStatus::Supported;
        }
        if info.target_version.is_some() {
            return SupportStatus::Update;
        }
        if info.error.is_none() {
            return match local {
                LocalSupport::Accept => SupportStatus::LocalOnly,
                LocalSupport::Reject => SupportStatus::Unsupported,
                LocalSupport::Unspecified => SupportStatus::Unverified,
            };
        }
    }
    if let Some(info) = curseforge {
        if info.current_supports_target {
            return SupportStatus::Supported;
        }
        if info.target_file.is_some() {
            return SupportStatus::Update;
        }
        if info.error.is_none() {
            return match local {
                LocalSupport::Accept => SupportStatus::LocalOnly,
                LocalSupport::Reject => SupportStatus::Unsupported,
                LocalSupport::Unspecified => SupportStatus::Unverified,
            };
        }
    }
    match local {
        LocalSupport::Accept => SupportStatus::LocalOnly,
        LocalSupport::Reject => SupportStatus::Unsupported,
        LocalSupport::Unspecified => SupportStatus::Unverified,
    }
}

fn status_label(status: SupportStatus) -> &'static str {
    match status {
        SupportStatus::Supported => "支持",
        SupportStatus::Update => "可更新",
        SupportStatus::LocalOnly => "仅本地",
        SupportStatus::Unverified => "未确认",
        SupportStatus::Unsupported => "不支持",
    }
}

fn display_width(text: &str) -> usize {
    text.chars()
        .map(|ch| {
            let code = ch as u32;
            if (0x1100..=0x115f).contains(&code)
                || (0x2e80..=0xa4cf).contains(&code)
                || (0xac00..=0xd7a3).contains(&code)
                || (0xf900..=0xfaff).contains(&code)
                || (0xfe30..=0xfe4f).contains(&code)
                || (0xff00..=0xff60).contains(&code)
                || (0xffe0..=0xffe6).contains(&code)
                || (0x20000..=0x3fffd).contains(&code)
            {
                2
            } else {
                1
            }
        })
        .sum()
}

fn pad_right(text: &str, width: usize) -> String {
    let padding = width.saturating_sub(display_width(text));
    let mut out = String::with_capacity(text.len() + padding);
    out.push_str(text);
    out.extend(std::iter::repeat_n(' ', padding));
    out
}

fn render_table(headers: &[&str], rows: &[Vec<String>]) -> String {
    let mut widths: Vec<usize> = headers.iter().map(|header| display_width(header)).collect();
    for row in rows {
        for (index, cell) in row.iter().enumerate() {
            if index < widths.len() {
                widths[index] = widths[index].max(display_width(cell));
            }
        }
    }
    let border = |left: &str, mid: &str, right: &str| -> String {
        let mut line = String::from(left);
        for (index, width) in widths.iter().enumerate() {
            if index > 0 {
                line.push_str(mid);
            }
            line.extend(std::iter::repeat_n('─', width + 2));
        }
        line.push_str(right);
        line
    };
    let row_line = |cells: &[String]| -> String {
        let mut line = String::from("│");
        for (index, width) in widths.iter().enumerate() {
            let cell = cells.get(index).map(String::as_str).unwrap_or("");
            line.push(' ');
            line.push_str(&pad_right(cell, *width));
            line.push(' ');
            line.push('│');
        }
        line
    };
    let header_cells: Vec<String> = headers.iter().map(|header| header.to_string()).collect();
    let mut out = String::new();
    out.push_str(&border("┌", "┬", "┐"));
    out.push('\n');
    out.push_str(&row_line(&header_cells));
    out.push('\n');
    out.push_str(&border("├", "┼", "┤"));
    out.push('\n');
    for row in rows {
        out.push_str(&row_line(row));
        out.push('\n');
    }
    out.push_str(&border("└", "┴", "┘"));
    out.push('\n');
    out
}

fn mod_title(mod_report: &ModReport) -> String {
    mod_report
        .name
        .clone()
        .or_else(|| mod_report.id.clone())
        .unwrap_or_else(|| jar_title(&mod_report.file_name))
}

fn online_result(mod_report: &ModReport, game_version: &str, offline: bool) -> String {
    if offline {
        return "已跳过（--offline）".to_string();
    }
    match &mod_report.modrinth {
        Some(info) => {
            if info.current_supports_target {
                let mut text = format!("Modrinth: 当前已标记 {game_version}");
                if info.update_available {
                    if let Some(target) = &info.target_version {
                        text.push_str(&format!("（另有 {}）", target.version_number));
                    }
                }
                text
            } else if let Some(target) = &info.target_version {
                let kind = if target.version_type.is_empty() || target.version_type == "release" {
                    String::new()
                } else {
                    format!(" [{}]", target.version_type)
                };
                format!(
                    "Modrinth: {}{kind} ({})",
                    target.version_number, target.file_name
                )
            } else if let Some(error) = &info.error {
                format!("Modrinth: 查询失败（{error}）")
            } else {
                format!("Modrinth: 无 {game_version} 版本")
            }
        }
        None => match &mod_report.curseforge {
            Some(info) => {
                if info.current_supports_target {
                    let mut text = format!("Modrinth 未收录；CurseForge: 当前已标记 {game_version}");
                    if info.update_available {
                        if let Some(target) = &info.target_file {
                            text.push_str(&format!("（另有 {}）", target.file_name));
                        }
                    }
                    text
                } else if let Some(target) = &info.target_file {
                    let kind = if target.release_type.is_empty() || target.release_type == "release" {
                        String::new()
                    } else {
                        format!(" [{}]", target.release_type)
                    };
                    format!(
                        "Modrinth 未收录；CurseForge: {}{kind} ({})",
                        target.file_name, target.display_name
                    )
                } else if let Some(error) = &info.error {
                    format!("Modrinth 未收录；CurseForge: 查询失败（{error}）")
                } else {
                    format!("Modrinth 未收录；CurseForge: 无 {game_version} 文件")
                }
            }
            None => "Modrinth 未收录；CurseForge 未收录".to_string(),
        },
    }
}

fn print_text(report: &Report) {
    println!("实例: {}", report.instance);
    println!("目标版本: Minecraft {}", report.game_version);
    println!(
        "加载器: {}",
        report.loader.as_deref().unwrap_or("未检测到（不按加载器过滤）")
    );
    println!(
        "模组文件: {}（整合包管理 {}，非整合包 {}）",
        report.total_mod_files, report.pack_mod_files, report.checked_mods
    );
    if let Some(pack) = &report.modpack {
        let name = if !pack.title.is_empty() {
            pack.title.as_str()
        } else if !pack.slug.is_empty() {
            pack.slug.as_str()
        } else {
            pack.project_id.as_str()
        };
        let version = if pack.version_number.is_empty() {
            String::new()
        } else {
            format!(" {}", pack.version_number)
        };
        println!("整合包记录: {name}{version}");
    }
    if report.offline {
        println!("Modrinth/CurseForge: 已跳过（--offline）");
    } else {
        if let Some(error) = &report.modrinth_error {
            println!("Modrinth: 查询失败（{error}）");
        }
        if let Some(error) = &report.curseforge_error {
            println!("CurseForge: 查询失败（{error}）");
        }
    }
    println!(
        "汇总: 支持 {}，可更新 {}，仅本地声明支持 {}，未确认 {}，不支持 {}",
        report.summary.supported,
        report.summary.update,
        report.summary.local_only,
        report.summary.unverified,
        report.summary.unsupported
    );
    println!("（仅本地 = Modrinth/CurseForge 无目标版本或未收录，仅 jar 的 minecraft 依赖范围允许）");
    println!();

    let headers = ["状态", "模组", "ID", "当前版本", "本地声明", "在线结果", "文件"];
    let rows: Vec<Vec<String>> = report
        .mods
        .iter()
        .map(|entry| {
            let range = match &entry.minecraft_range {
                None => "未声明".to_string(),
                Some(values) => {
                    let verdict = match entry.local_support {
                        LocalSupport::Accept => "允许",
                        LocalSupport::Reject => "拒绝",
                        LocalSupport::Unspecified => "未声明",
                    };
                    format!("{} ({verdict})", values.join(" | "))
                }
            };
            let file = if entry.enabled {
                entry.file_name.clone()
            } else {
                format!("{} (已禁用)", entry.file_name)
            };
            vec![
                status_label(entry.status).to_string(),
                mod_title(entry),
                entry.id.clone().unwrap_or_else(|| "?".to_string()),
                entry.version.clone().unwrap_or_else(|| "?".to_string()),
                range,
                online_result(entry, &report.game_version, report.offline),
                file,
            ]
        })
        .collect();
    print!("{}", render_table(&headers, &rows));
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

struct LoadedMod {
    file: ModFile,
    sha1: String,
    fingerprint: u32,
    metadata: ModMetadata,
}

async fn run() -> Result<(), String> {
    let args = parse_args()?;
    if parse_semver(&args.game_version).is_err() {
        return Err(format!("无效的 Minecraft 版本号: {}", args.game_version));
    }
    let instance_metadata = fs::metadata(&args.instance).map_err(|_| {
        format!("实例目录不存在: {}", args.instance.display())
    })?;
    if !instance_metadata.is_dir() {
        return Err(format!("实例目录不存在: {}", args.instance.display()));
    }

    let (pack_files, pack_record) = read_modpack_files(&args.instance);
    let loader = args.loader.clone().or_else(|| detect_loader(&args.instance));
    let (files, total_mod_files, pack_mod_files) = list_non_modpack_mods(&args.instance, &pack_files);

    let mut loaded: Vec<LoadedMod> = Vec::with_capacity(files.len());
    for file in files {
        let bytes = fs::read(&file.path)
            .map_err(|error| format!("读取模组失败 {}: {error}", file.path.display()))?;
        let digest = Sha1::digest(&bytes);
        let sha1 = digest.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        let fingerprint = curseforge_fingerprint(&bytes);
        let metadata = read_mod_metadata(&bytes);
        loaded.push(LoadedMod {
            file,
            sha1,
            fingerprint,
            metadata,
        });
    }

    let lookup = if args.offline {
        ModrinthLookup::empty(None)
    } else {
        let hashes: Vec<String> = loaded.iter().map(|entry| entry.sha1.clone()).collect();
        query_modrinth(&hashes, &args.game_version, loader.as_deref()).await
    };

    let curseforge_lookup = if args.offline {
        CurseforgeLookup {
            by_hash: HashMap::new(),
            error: None,
        }
    } else {
        let unmatched: Vec<UnmatchedMod> = loaded
            .iter()
            .filter(|entry| !lookup.by_hash.contains_key(&entry.sha1))
            .map(|entry| UnmatchedMod {
                sha1: entry.sha1.clone(),
                fingerprint: entry.fingerprint,
                name: entry.metadata.name.clone(),
                id: entry.metadata.id.clone(),
                title: jar_title(&entry.file.file_name),
            })
            .collect();
        query_curseforge(&unmatched, &args.game_version, loader.as_deref()).await
    };

    let mut reports: Vec<ModReport> = Vec::with_capacity(loaded.len());
    for entry in loaded {
        let local_support = minecraft_support(
            entry.metadata.minecraft_range.as_ref(),
            &args.game_version,
        );
        let matched = lookup.by_hash.get(&entry.sha1);
        let modrinth = matched
            .and_then(|version| version.project_id.as_ref())
            .and_then(|project_id| lookup.info_by_project.get(project_id))
            .cloned();
        let curseforge = if modrinth.is_none() {
            curseforge_lookup.by_hash.get(&entry.sha1).cloned()
        } else {
            None
        };
        let status = status_of(local_support, modrinth.as_ref(), curseforge.as_ref());
        reports.push(ModReport {
            file_name: entry.file.file_name,
            path: entry.file.path.to_string_lossy().to_string(),
            enabled: entry.file.enabled,
            size: entry.file.size,
            sha1: entry.sha1,
            id: entry.metadata.id,
            name: entry.metadata.name,
            version: entry.metadata.version,
            minecraft_range: entry.metadata.minecraft_range,
            metadata_source: entry.metadata.source,
            local_support,
            status,
            modrinth,
            curseforge,
        });
    }
    reports.sort_by(|a, b| {
        status_order(a.status)
            .cmp(&status_order(b.status))
            .then_with(|| mod_title(a).to_lowercase().cmp(&mod_title(b).to_lowercase()))
            .then_with(|| a.file_name.cmp(&b.file_name))
    });

    let summary = Summary {
        supported: reports
            .iter()
            .filter(|entry| entry.status == SupportStatus::Supported)
            .count(),
        update: reports
            .iter()
            .filter(|entry| entry.status == SupportStatus::Update)
            .count(),
        local_only: reports
            .iter()
            .filter(|entry| entry.status == SupportStatus::LocalOnly)
            .count(),
        unverified: reports
            .iter()
            .filter(|entry| entry.status == SupportStatus::Unverified)
            .count(),
        unsupported: reports
            .iter()
            .filter(|entry| entry.status == SupportStatus::Unsupported)
            .count(),
    };

    let modpack = pack_record.as_ref().and_then(|record| {
        let project_id = record.get("projectId")?.as_str()?.to_string();
        Some(ModpackInfo {
            project_id,
            slug: record.get("slug").and_then(Value::as_str).unwrap_or("").to_string(),
            title: record.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
            version_number: record
                .get("versionNumber")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
        })
    });

    let checked_mods = reports.len();
    let report = Report {
        instance: args.instance.to_string_lossy().to_string(),
        game_version: args.game_version,
        loader,
        modpack,
        total_mod_files,
        pack_mod_files,
        checked_mods,
        modrinth_error: lookup.error,
        curseforge_error: curseforge_lookup.error,
        offline: args.offline,
        summary,
        mods: reports,
    };

    if args.json {
        let text = serde_json::to_string_pretty(&report).map_err(|error| error.to_string())?;
        println!("{text}");
    } else {
        print_text(&report);
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn predicates_match_fabric_loader() {
        let cases: &[(&str, &str, bool)] = &[
            ("~26.4-", "26.4.1", true),
            ("26.4", "26.4.1", false),
            ("26.4", "26.4", true),
            ("~26.4", "26.4.1", true),
            ("~26.4", "26.4.0-rc-1", false),
            ("~26.4-", "26.4.0-rc-1", true),
            (">=26.4", "26.4.1", true),
            (">=26.4 <26.5", "26.4.1", true),
            (">=26.4 <26.5", "26.5", false),
            ("26.4.x", "26.4.1", true),
            ("26.x", "26.5", true),
            ("^26.4", "26.5", true),
            (">26.4", "26.4.1", true),
            ("<=26.4.1", "26.4.1", true),
        ];
        for (predicate, target, expected) in cases {
            let parsed = parse_semver(target).unwrap();
            assert_eq!(
                match_range(predicate, &parsed),
                *expected,
                "predicate {predicate} on {target}"
            );
        }
    }

    #[test]
    fn table_width_counts_cjk_characters() {
        assert_eq!(display_width("中文"), 4);
        assert_eq!(display_width("abc"), 3);
        assert_eq!(display_width("26.4.1"), 6);
    }

    #[test]
    fn parses_cli_arguments() {
        let cli = Cli::try_parse_from([
            "check-mods",
            "/tmp/instance",
            "-v",
            "26.4",
            "--loader",
            "Fabric",
            "--offline",
            "--json",
        ])
        .unwrap();
        assert_eq!(cli.instance, Some(PathBuf::from("/tmp/instance")));
        assert_eq!(cli.game_version, "26.4");
        assert_eq!(cli.loader.as_deref(), Some("Fabric"));
        assert!(cli.offline);
        assert!(cli.json);
    }

    #[test]
    fn fingerprints_match_curseforge() {
        assert_eq!(curseforge_fingerprint(b"hello"), 2_788_266_382);
        assert_eq!(curseforge_fingerprint(b"abc"), 1_621_425_345);
        assert_eq!(curseforge_fingerprint(b""), 1_540_447_798);
        assert_eq!(
            curseforge_fingerprint(b"a b\tc\n"),
            curseforge_fingerprint(b"abc")
        );
    }

    #[test]
    fn parses_dotenv_key() {
        let source = "\u{feff}# comment\nexport CURSEFORGE_API_KEY = \"abc123\"\nOTHER=1\n";
        assert_eq!(
            parse_env(source, "CURSEFORGE_API_KEY").as_deref(),
            Some("abc123")
        );
        assert_eq!(parse_env("CURSEFORGE_API_KEY='xyz'", "CURSEFORGE_API_KEY").as_deref(), Some("xyz"));
        assert_eq!(parse_env("OTHER=1", "CURSEFORGE_API_KEY"), None);
    }

    #[test]
    fn parses_curseforge_game_versions_and_loaders() {
        let file = CfFile {
            id: 1,
            display_name: "Demo".to_string(),
            file_name: "demo.jar".to_string(),
            release_type: 1,
            file_date: "2026-12-10T00:00:00Z".to_string(),
            download_url: None,
            game_versions: vec![
                "Client".to_string(),
                "Fabric".to_string(),
                "Server".to_string(),
                "Quilt".to_string(),
                "26.4".to_string(),
            ],
            sortable_game_versions: Vec::new(),
            hashes: Vec::new(),
            file_fingerprint: None,
        };
        assert_eq!(file.mc_versions(), vec!["26.4".to_string()]);
        assert_eq!(file.loaders(), vec!["fabric".to_string(), "quilt".to_string()]);
        assert!(file.supports_target("26.4", Some("fabric")));
        assert!(file.supports_target("26.4", Some("quilt")));
        assert!(!file.supports_target("26.4.1", Some("fabric")));
    }

    #[test]
    fn reads_fabric_metadata_from_zip() {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let options = zip::write::SimpleFileOptions::default();
            writer.start_file("fabric.mod.json", options).unwrap();
            use std::io::Write;
            writer
                .write_all(br#"{"id":"demo","name":"Demo","version":"1.0.0","depends":{"minecraft":"~26.4-"}}"#)
                .unwrap();
            writer.finish().unwrap();
        }
        let bytes = cursor.into_inner();
        let metadata = read_mod_metadata(&bytes);
        assert_eq!(metadata.id.as_deref(), Some("demo"));
        assert_eq!(metadata.minecraft_range, Some(vec!["~26.4-".to_string()]));
        assert_eq!(
            minecraft_support(metadata.minecraft_range.as_ref(), "26.4.1"),
            LocalSupport::Accept
        );
    }
}
