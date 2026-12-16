# Rust 迁移清单

目标平台：macOS / Windows / Linux。Rust 负责下载、校验、zip/jar 解压与系统查询；TS 保留清单解释、API 客户端、账号与 UI。

## 迁移项

- [x] 1. 建立 `ext/creeper-native` nshm crate，在 `nsh.json` 的 `dependencies` 中按路径引入，注册 `#[native_module("creeper-native")]`
- [x] 2. Rust 流式下载与校验：`downloadFile` / `downloadFiles`（HTTP/HTTPS 流式写盘、边下边算 SHA-1/SHA-512、临时文件 + rename、主机白名单、`data:` URL 支持、已存在跳过 / overwrite 选项）
- [x] 3. `install/mojang.ts`：`downloadFile` 改为调用 Rust，删除 `curl` 回退、`MAX_WRITE_BYTES` / `MAX_READ_BYTES` 限制
- [x] 4. `install/repair.ts`：下载走 Rust 流式实现，natives 解压改为 Rust `zipExtract`
- [x] 5. `install/game.ts`：客户端/库/资源下载改为 Rust，natives 解压改为 Rust `zipExtract`
- [x] 6. `archive.ts`：删除 JS zip 解析与 `zlib` 依赖，只保留 `entryName` / `relativePath`
- [x] 7. `modrinth/api.ts`：`download(file)` 改为 `downloadTo(file, path)`，去掉 8 MiB 写入上限与整块缓冲
- [x] 8. `modrinth/install.ts`：世界/整合包/数据包/模组安装改为流式下载到目标路径 + Rust 解压；`updateUserMods` 用 Rust `fileSha1`
- [x] 9. `modrinth/modpacks.ts`：整合包解析/应用改为基于归档路径，overrides 由 Rust `zipExtract` 解压
- [x] 10. `curseforge/modpacks.ts`：同上，overrides 前缀由 manifest 指定
- [x] 11. `mod-jar.ts` / `minecraft/mods.ts`：jar 元数据读取改走 Rust zip 条目读取（按路径，不再整包读入 JS）
- [x] 12. `minecraft/system.ts`：`systemMemoryMb` 与 `openFolder` 改为 Rust，三平台支持
- [x] 13. `nsh.json`：移除 `curl` / `sysctl` / `open` 进程权限
- [x] 14. Rust 单元测试（zip 安全路径、解压过滤、data URL、哈希校验）与 `nsh check` / `nsh test` 验证
