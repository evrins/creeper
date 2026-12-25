# Creeper

一个用 [nsh](https://github.com/longbridge/nsh) 编写的 Minecraft Java 版启动器，界面基于 TSX，运行于系统原生宿主；界面组件采用 [shadcn-nsh](https://github.com/aningdev/shadcn-nsh)，并随皮肤切换字体与配色。

## 功能

- **实例管理**：发现并读取游戏实例（`sjmclcfg.json` 与版本 JSON），兼容 SJMCL 的实例布局，支持重命名、删除与多游戏目录。
- **启动游戏**：根据版本 JSON 解析库与参数，启动前自动下载缺少的库、资源索引与资源文件；离线 / Microsoft 账号登录，可配置堆内存与启动窗口参数；不同实例可同时独立运行，各自保留启动状态与日志；可读取存档种子并打开在线种子地图。
- **模组管理**：列出实例内模组，支持搜索、启用 / 禁用、删除与安装，并显示模组名称、版本与图标；可从 Modrinth / CurseForge 更新自己安装的模组，或更新整合包管理的模组。
- **资源包管理**：列出实例内资源包（`.zip` 与文件夹），支持搜索、启用 / 禁用、删除与导入，并读取 `pack.mcmeta` 与 `pack.png` 显示描述、格式与图标。
- **内容发现与安装**：从 Modrinth 和 CurseForge 搜索模组、整合包、资源包、光影、世界与数据包，选择版本后安装到实例或新建实例；资源包装入实例的 `resourcepacks/`，整合包可后续更新，且保留玩家自己的世界与配置。
- **整合包记录**：在实例内写入 `creeper-modpack.json`，记录来源、版本及该整合包管理的文件，以便后续升级只替换自己写入的内容。
- **游玩时长**：启动时记录时长，并以 SJMCL 兼容的方式累加进实例的 `sjmclcfg.json`。
- **界面皮肤**：内置经典、Minecraft 与 Jolicraft 风格皮肤，可在设置中切换；Minecraft 皮肤使用像素字体、石质面板和方块斜角，Jolicraft 皮肤使用深色木格背景、纯色羊皮纸卡片与绿色选中项。

## 运行与构建

需要安装 `nsh`、Rust 工具链（构建 `ext/creeper-native` 原生模块）及 Java（启动游戏时使用）。

```sh
# 开发运行（热重载）
nsh dev

# 类型检查
nsh check

# 无头测试
nsh test

# 打包
nsh build
nsh package
```

CurseForge 搜索需要 API Key：在项目根目录的 `.env` 中设置

```sh
CURSEFORGE_API_KEY=your-key
```

打包时该文件会作为资源一并打入。

## 说明

- 默认游戏目录为本应用的数据目录：`~/Library/Application Support/hu.evrins.creeper/minecraft`（其中的 `versions` 为实例目录）。可在设置中添加其他游戏目录，例如 SJMCL 的 `~/Library/Application Support/SJMCL/minecraft`。
- 下载、校验与 zip/jar 解压由 `ext/creeper-native` 的 Rust 原生模块完成：流式写盘并边下边校验哈希，不受 JS 运行时单次写入 8 MiB 的限制，大整合包、存档与模组可直接安装；内存查询与打开实例目录支持 macOS、Windows 和 Linux。
- 本项目处于早期阶段，版本号见 `nsh.json`；发布流程会构建 macOS、Windows 和 Linux 版本。

## 致谢

感谢 [SJMCL](https://github.com/UNIkeEN/SJMCL)（SJMC Launcher）项目。Creeper 借鉴了它的实例布局与配置格式（`sjmclcfg.json`）、启动窗口与 JVM 参数，以及游玩时长的记录方式，从而能够直接复用已有的 SJMCL 实例与游戏库。

Minecraft 风格皮肤使用的像素字体来自 [Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font)，以 SIL Open Font License 1.1 授权，许可证见 `fonts/OFL.txt`。

Jolicraft 风格皮肤的配色与木纹背景灵感来自 [Jolicraft](https://jolicraft.andrejolicoeur.com/) 材质包（由 André Jolicoeur 创作）。
