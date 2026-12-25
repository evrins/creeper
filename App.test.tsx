import { createHash as newHash } from "crypto";
import * as files from "fs/promises";
import * as platform from "os";
import { expect, open, test, type App, type StubResponse } from "nsh/test";
import fs from "fs/promises";
import os from "os";
import { deflateRawSync } from "zlib";
import {
  addPlayTime,
  clampHeapMb,
  DEFAULT_GAME_ROOT,
  DEFAULT_WINDOW,
  defaultHeapMb,
  discoverInstances,
  formatMemoryMb,
  MIN_HEAP_MB,
  MINECRAFT_ROOT,
  offlineUuid,
  planLaunch,
  systemMemoryMb,
  validateInstance,
  type Instance,
} from "./minecraft";
import { ensureInstanceFiles } from "./install";
import { libraryArtifacts } from "./install/loaders";
import { readModJar } from "./mod-jar";
import { latestVersions, pickProjectVersion, type ModrinthVersion } from "./modrinth";

async function app() {
  return open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.gameDirs": JSON.stringify([MINECRAFT_ROOT]) },
  });
}

async function removeTree(path: string): Promise<void> {
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = await fs.readdir(path, { withFileTypes: true });
  } catch {
    return;
  }
  await Promise.all(
    entries.map((entry) => (entry.isDirectory() ? removeTree(`${path}/${entry.name}`) : fs.unlink(`${path}/${entry.name}`))),
  );
  await fs.rmdir(path);
}

/** A game root with one instance holding an enabled and a disabled mod. */
async function modFixture(): Promise<string> {
  const root = `${os.homedir()}/.creeper-test-mods-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const instance = `${root}/versions/Mods Test`;
  const encoder = new TextEncoder();
  await fs.mkdir(`${instance}/mods`, { recursive: true });
  await fs.writeFile(
    `${instance}/Mods Test.json`,
    JSON.stringify({
      id: "Mods Test",
      type: "release",
      mainClass: "net.minecraft.client.main.Main",
      javaVersion: { majorVersion: 21 },
      libraries: [],
      arguments: { game: [], jvm: [] },
    }),
  );
  await fs.writeFile(
    `${instance}/mods/alpha.jar`,
    zipArchive([
      {
        name: "fabric.mod.json",
        data: encoder.encode(
          JSON.stringify({
            id: "alpha",
            name: "Alpha Mod",
            version: "1.2.3",
            icon: "assets/alpha/icon.png",
            contact: { homepage: "https://modrinth.com/mod/alpha" },
          }),
        ),
      },
      {
        name: "assets/alpha/icon.png",
        data: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
      },
    ]),
  );
  await fs.writeFile(
    `${instance}/mods/beta.jar.disabled`,
    zipArchive([
      {
        name: "quilt.mod.json",
        data: encoder.encode(
          JSON.stringify({ quilt_loader: { id: "beta", version: "0.4.0", metadata: { name: "Beta Mod" } } }),
        ),
      },
    ]),
  );
  return root;
}

/** Microsoft's device-code chain, answered locally. */
function microsoftNetwork(): Record<string, StubResponse | (() => StubResponse)> {
  let polls = 0;
  return {
    "POST https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode": {
      body: {
        device_code: "device",
        user_code: "ABCD-EFGH",
        verification_uri: "https://www.microsoft.com/link",
        interval: 0,
        expires_in: 60,
      },
    },
    "POST https://login.microsoftonline.com/consumers/oauth2/v2.0/token": () => {
      polls++;
      return polls === 1
        ? { status: 400, body: { error: "authorization_pending" } }
        : { body: { access_token: "msa", refresh_token: "refresh", expires_in: 3600 } };
    },
    "POST https://user.auth.xboxlive.com/user/authenticate": {
      body: { Token: "xbl", DisplayClaims: { xui: [{ uhs: "uhs" }] } },
    },
    "POST https://xsts.auth.xboxlive.com/xsts/authorize": {
      body: { Token: "xsts", DisplayClaims: { xui: [{ xid: "123" }] } },
    },
    "POST https://api.minecraftservices.com/authentication/login_with_xbox": {
      body: { access_token: "mc", expires_in: 86_400 },
    },
    "GET https://api.minecraftservices.com/minecraft/profile": {
      body: { id: "0123456789abcdef0123456789abcdef", name: "MSPlayer" },
    },
  };
}

test("lists the existing SJMCL instances", async () => {
  const screen = await app();
  await screen.waitFor("text:Fabulously Optimized");
  expect(screen.texts()).toContain("Fabulously Optimized");
  expect(screen.texts()).toContain("Fabulously Optimized 26.4");
  await screen.waitFor("text:账号启动");
  await screen.waitFor("id:account:marcille");
  await screen.waitUntil(() => screen.accessibility("id:account:marcille")?.selected === true);
});

test("reopens the main window from the Dock after it closes", async () => {
  const screen = await app();
  await screen.waitFor("text:Fabulously Optimized");
  expect(screen.window("main").state()).not.toBeNull();
  await screen.window("main").pressClose();
  expect(screen.window("main").state()).toBeNull();
  await screen.reopen();
  await screen.waitFor("text:Fabulously Optimized");
  expect(screen.window("main").state()).not.toBeNull();
});

test("switches instances and reuses their offline profile", async () => {
  const screen = await app();
  await screen.waitFor("id:instance:Fabulously Optimized 26.4");
  await screen.press("id:instance:Fabulously Optimized 26.4");
  await screen.waitFor("text:Minecraft 26.4");
  expect(screen.texts()).toContain("Minecraft 26.4");
  expect(screen.texts()).not.toContain("Minecraft 26.3");
  await screen.waitFor("id:account:marcille");
});

test("plans an offline launch that reuses SJMCL's libraries", async () => {
  const instances = await discoverInstances([MINECRAFT_ROOT]);
  expect(instances.length).toBeGreaterThan(1);
  const instance = instances.find((entry) => entry.folder === "Fabulously Optimized")!;
  expect(instance).toBeDefined();
  expect(await validateInstance(instance)).toEqual([]);
  expect(offlineUuid("Steve")).toBe("5627dd98-e6be-3c21-b8a8-e92344183641");

  const uuid = offlineUuid("Steve");
  const args = planLaunch(instance, {
    account: { name: "Steve", uuid, accessToken: "0", userType: "legacy" },
    memoryMb: 4096,
    window: DEFAULT_WINDOW,
  });
  expect(args).toContain("-Xmx4096m");
  const fullscreen = planLaunch(instance, {
    account: { name: "Steve", uuid, accessToken: "0", userType: "legacy" },
    memoryMb: 6144,
    window: { ...DEFAULT_WINDOW, width: 2560, height: 1440, fullscreen: true },
  });
  expect(fullscreen).toContain("-Xmx6144m");
  expect(fullscreen).toContain("--fullscreen");
  expect(fullscreen[fullscreen.indexOf("--width") + 1]).toBe("2560");
  expect(fullscreen[fullscreen.indexOf("--height") + 1]).toBe("1440");
  const msa = planLaunch(instance, {
    account: { name: "Alex", uuid, accessToken: "mc-token", userType: "msa", xuid: "123" },
    memoryMb: 4096,
    window: DEFAULT_WINDOW,
  });
  expect(msa[msa.indexOf("--accessToken") + 1]).toBe("mc-token");
  expect(msa[msa.indexOf("--xuid") + 1]).toBe("123");
  expect(msa[msa.indexOf("--clientId") + 1]).toBe("");
  expect(args).toContain("-XstartOnFirstThread");
  expect(args).toContain(`-Dminecraft.client.jar=${instance.clientJar}`);
  expect(args[args.indexOf("--width") + 1]).toBe("1920");
  expect(args[args.indexOf("--height") + 1]).toBe("1080");
  expect(args).not.toContain("--fullscreen");
  expect(args).toContain("--accessToken");
  expect(args[args.indexOf("--username") + 1]).toBe("Steve");
  expect(args[args.indexOf("--uuid") + 1]).toBe(uuid);
  expect(args[args.indexOf("--gameDir") + 1]).toBe(instance.path);
  expect(args[args.indexOf("--assetIndex") + 1]).toBe("34");
  expect(args.indexOf("-XstartOnFirstThread")).toBeGreaterThan(-1);
  const classpath = args[args.indexOf("-cp") + 1];
  expect(classpath).toContain("Fabulously Optimized.jar");
  expect(classpath).toContain("libraries/net/fabricmc/fabric-loader");
  expect(args[args.length - 1]).not.toContain("${");
  expect(await discoverInstances([MINECRAFT_ROOT, `${MINECRAFT_ROOT}/`])).toHaveLength(instances.length);
  expect(await discoverInstances(["/definitely/not/a/game"])).toEqual([]);
});

test("downloads missing launch files into an instance", async () => {
  const root = `${os.homedir()}/.creeper-test-repair-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const instancePath = `${root}/versions/Repair`;
  const client = new Uint8Array([1, 2, 3]);
  const library = new Uint8Array([4, 5, 6]);
  const index = JSON.stringify({ objects: {} });
  const version = {
    id: "Repair",
    mainClass: "net.minecraft.client.main.Main",
    javaVersion: { majorVersion: 21 },
    libraries: [
      {
        name: "example:lib:1",
        downloads: {
          artifact: {
            path: "example/lib/1/lib-1.jar",
            url: `data:application/octet-stream;base64,${Buffer.from(library).toString("base64")}`,
            sha1: newHash("sha1").update(library).digest("hex"),
            size: library.length,
          },
        },
      },
    ],
    arguments: { game: [], jvm: [] },
    downloads: {
      client: {
        url: `data:application/octet-stream;base64,${Buffer.from(client).toString("base64")}`,
        sha1: newHash("sha1").update(client).digest("hex"),
        size: client.length,
      },
    },
    assetIndex: {
      id: "repair",
      url: `data:application/json;base64,${Buffer.from(index).toString("base64")}`,
      size: index.length,
    },
  };
  await fs.mkdir(instancePath, { recursive: true });
  await fs.writeFile(`${instancePath}/Repair.json`, JSON.stringify(version));
  try {
    const [before] = await discoverInstances([root]);
    expect(before.nativesPath).toBeNull();
    expect(await validateInstance(before)).not.toEqual([]);

    const progress: string[] = [];
    const after = await ensureInstanceFiles(before, {
      onProgress: (entry) => progress.push(entry.label),
    });
    expect(await validateInstance(after)).toEqual([]);
    expect(await fs.readFile(after.clientJar)).toEqual(client);
    expect(await fs.readFile(`${root}/libraries/example/lib/1/lib-1.jar`)).toEqual(library);
    expect(await fs.readFile(`${root}/assets/indexes/repair.json`, "utf8")).toBe(index);
    expect(after.nativesPath).toBe(`${instancePath}/natives-macos-aarch64`);
    expect(await fs.exists(after.nativesPath!)).toBe(true);
    expect(progress).toContain("正在下载客户端…");
    expect(progress).toContain("正在下载库文件…");
    // A loader library recorded by name alone resolves through its Maven repository.
    expect(libraryArtifacts({ name: "net.fabricmc:intermediary:0.0.0" })[0]?.url).toBe(
      "https://maven.fabricmc.net/net/fabricmc/intermediary/0.0.0/intermediary-0.0.0.jar",
    );
  } finally {
    await removeTree(root);
  }
});

test("searches every saved game directory", async () => {
  const screen = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.gameDirs": JSON.stringify([MINECRAFT_ROOT, "/nope"]) },
  });
  await screen.waitFor("text:Fabulously Optimized");
  await screen.press("id:settings");
  await screen.waitFor("id:settings-scroll");
  await screen.scroll("id:settings-scroll", 500);
  await screen.waitFor("id:game-dir");
  expect(screen.texts()).toContain(MINECRAFT_ROOT);
  expect(screen.texts()).toContain("/nope");
});

test("adds accounts and selects one for launching", async () => {
  const screen = await app();
  await screen.waitFor("id:account:marcille");
  await screen.press("id:settings");
  await screen.waitFor("id:account-name");

  await screen.type("id:account-name", "Alex");
  await screen.press("id:account-add");
  await screen.waitUntil(() =>
    (JSON.parse(screen.storage()["creeper.accounts"] ?? "[]") as { name: string }[]).some((entry) => entry.name === "Alex"),
  );
  expect(screen.texts()).toContain("Alex");

  await screen.type("id:account-name", "alex");
  await screen.press("id:account-add");
  await screen.waitFor("id:account-error");
  expect(screen.texts()).toContain("该账号已存在");

  await screen.press("id:settings-back");
  await screen.waitFor("id:account:Alex");
  await screen.press("id:account:Alex");
  await screen.waitUntil(() => screen.storage()["creeper.account"] === "offline:alex");
  await screen.waitUntil(() => screen.accessibility("id:account:Alex")?.selected === true);
});

test("removes accounts and falls back to another", async () => {
  const screen = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: {
      "creeper.gameDirs": JSON.stringify([MINECRAFT_ROOT]),
      "creeper.accounts": JSON.stringify(["marcille", "Alex"]),
      "creeper.account": "Alex",
    },
  });
  await screen.waitFor("id:account:Alex");
  await screen.press("id:settings");
  await screen.waitFor("id:account-remove:1");
  await screen.press("id:account-remove:1");
  await screen.waitUntil(() =>
    screen.storage()["creeper.accounts"] === JSON.stringify([{ kind: "offline", name: "marcille" }]),
  );
  await screen.waitUntil(() => screen.storage()["creeper.account"] === undefined);
  await screen.press("id:settings-back");
  await screen.waitFor("id:account:marcille");
  await screen.waitUntil(() => screen.accessibility("id:account:marcille")?.selected === true);
  expect(screen.shows("id:account:Alex")).toBe(false);
});

test("signs in a Microsoft account by device code", async () => {
  const screen = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.gameDirs": JSON.stringify([MINECRAFT_ROOT]) },
    network: microsoftNetwork(),
  });
  await screen.waitFor("id:account:marcille");
  await screen.press("id:settings");
  await screen.waitFor("id:account-microsoft");
  await screen.press("id:account-microsoft");

  await screen.waitFor("id:microsoft-code");
  expect(screen.texts()).toContain("ABCD-EFGH");

  await screen.waitUntil(() => screen.texts().includes("MSPlayer"), { timeout: 8000 });
  const saved = JSON.parse(screen.storage()["creeper.accounts"] ?? "[]") as { kind: string; name: string; xuid?: string }[];
  const microsoft = saved.find((entry) => entry.kind === "microsoft");
  expect(microsoft?.name).toBe("MSPlayer");
  expect(microsoft?.xuid).toBe("123");
  expect(screen.storage()["creeper.account"]).toMatch(/^microsoft:/);

  await screen.press("id:settings-back");
  await screen.waitFor("id:account:MSPlayer");
  await screen.waitUntil(() => screen.accessibility("id:account:MSPlayer")?.selected === true);
});

test("adds and removes game directories", async () => {
  const screen = await open("./App.tsx", { platform: "macos", width: 1160, height: 800 });
  await screen.press("id:settings");
  await screen.waitFor("id:settings-scroll");
  await screen.scroll("id:settings-scroll", 500);
  await screen.waitFor("id:game-dir");
  await screen.waitUntil(() => screen.texts().includes(DEFAULT_GAME_ROOT));

  await screen.type("id:game-dir", "/definitely/not/a/game");
  await screen.press("id:game-dir-add");
  await screen.waitFor("id:game-dir-error");
  expect(screen.texts()).toContain("该目录下没有 versions 文件夹");

  await screen.press("id:game-dir-remove:0");
  await screen.waitUntil(() => screen.storage()["creeper.gameDirs"] === "[]");
  await screen.waitUntil(() => screen.texts().includes("尚未添加目录，将不会显示实例。"));

  await screen.clear("id:game-dir");
  await screen.type("id:game-dir", MINECRAFT_ROOT);
  await screen.press("id:game-dir-add");
  await screen.waitUntil(() => screen.storage()["creeper.gameDirs"] === JSON.stringify([MINECRAFT_ROOT]));
  await screen.press("id:settings-back");
  await screen.waitFor("text:Fabulously Optimized");
});

test("switches instance settings tabs from the instance page", async () => {
  const screen = await app();
  await screen.waitFor("text:账号启动");
  expect(screen.shows("id:manage-mods")).toBe(false);
  expect(screen.shows("id:manage-resourcepacks")).toBe(false);
  expect(screen.shows("id:open-instance-dir")).toBe(false);

  await screen.press("id:instance-settings");
  await screen.waitFor("id:instance-settings-tabs");
  await screen.waitFor("id:instance-rename-card");
  expect(screen.texts()).toContain("实例设置");
  await screen.press("id:instance-settings-tab:mods");
  await screen.waitFor("id:mods-scroll");

  await screen.press("id:instance-settings-tab:directory");
  await screen.waitFor("id:instance-settings-directory");
  expect(screen.shows("id:instance-settings-directory-path")).toBe(true);
  expect(screen.shows("id:open-instance-dir")).toBe(true);
  expect(screen.shows("id:mods-scroll")).toBe(false);

  await screen.press("id:instance-settings-tab:resourcepacks");
  await screen.waitFor("id:resourcepacks-scroll");
  await screen.press("id:instance-settings-tab:mods");
  await screen.waitFor("id:mods-scroll");
  await screen.press("id:instance-settings-back");
  await screen.waitFor("text:账号启动");

  // 全局设置页保持独立，不再承载实例内容。
  await screen.press("id:settings");
  await screen.waitFor("id:settings-scroll");
  expect(screen.shows("id:instance-settings-tabs")).toBe(false);
});

test("defaults the heap to this machine's memory", async () => {
  const screen = await app();
  await screen.waitFor("text:账号启动");
  expect(screen.shows("id:memory")).toBe(false);
  await screen.press("id:settings");
  await screen.waitFor("id:memory");
  expect(defaultHeapMb(32768)).toBe(8192);
  expect(defaultHeapMb(8192)).toBe(4096);
  expect(defaultHeapMb(1024)).toBe(1024);
  expect(defaultHeapMb(null)).toBe(4096);
  const hint = screen.texts().find((text) => text.startsWith("本机"));
  expect(hint).toBeDefined();
  const total = /^本机 ([\d.]+) GB · 默认 /.exec(hint ?? "");
  const heapMb = defaultHeapMb(total ? Number.parseFloat(total[1]) * 1024 : null);
  await screen.waitUntil(() => screen.texts().includes(formatMemoryMb(heapMb)));
  expect(screen.texts()).toContain(formatMemoryMb(heapMb));
  expect(screen.shows("id:memory-default")).toBe(false);
  await screen.press("id:settings-back");
  await screen.waitFor("text:账号启动");
  expect(screen.shows("id:memory")).toBe(false);
});

test("restores a saved heap size", async () => {
  const totalMb = await systemMemoryMb();
  const storedMb = MIN_HEAP_MB;
  const screen = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.memoryMb": String(storedMb) },
  });
  await screen.press("id:settings");
  await screen.waitFor("id:memory");
  const shown = formatMemoryMb(clampHeapMb(storedMb, totalMb));
  await screen.waitUntil(() => screen.texts().includes(shown));
  expect(screen.texts()).toContain(shown);
  expect(screen.shows("id:memory-default")).toBe(true);
});

test("saves the window size and fullscreen", async () => {
  const screen = await app();
  await screen.press("id:settings");
  await screen.waitFor("id:window-width");
  await screen.clear("id:window-width");
  await screen.type("id:window-width", "2560");
  await screen.clear("id:window-height");
  await screen.type("id:window-height", "1440");
  await screen.press("id:window-save");
  await screen.waitUntil(() => screen.storage()["creeper.windowWidth"] === "2560");
  expect(screen.storage()["creeper.windowHeight"]).toBe("1440");

  await screen.press("role:switch[全屏启动]");
  await screen.waitUntil(() => screen.storage()["creeper.fullscreen"] === "true");
  expect(screen.accessibility("role:switch[全屏启动]")?.checked).toBe("true");

  // A size the game cannot use keeps the saved one.
  await screen.clear("id:window-width");
  await screen.type("id:window-width", "12");
  await screen.press("id:window-save");
  expect(screen.storage()["creeper.windowWidth"]).toBe("2560");
});

test("manages an instance's mods", async () => {
  const root = await modFixture();
  const instance = `${root}/versions/Mods Test`;
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
    });
    await screen.waitFor("text:Mods Test");
    await screen.press("id:instance-settings");
    await screen.press("id:instance-settings-tab:mods");
    await screen.waitFor("id:mods-scroll");
    await screen.waitFor("text:Alpha Mod");
    expect(screen.texts()).toContain("Beta Mod");
    expect(screen.shows("id:mods-update-pack")).toBe(false);
    expect(screen.shows("id:mods-update-user")).toBe(true);
    expect(screen.shows("id:mods-group-user >> id:mod:alpha.jar")).toBe(true);
    expect(screen.texts()).toContain("· 版本 1.2.3");
    expect(screen.texts()).toContain("· 版本 0.4.0");
    expect(screen.texts()).toContain("已禁用");

    await screen.type("id:mods-search", "beta");
    await screen.waitUntil(() => screen.shows("id:mod:beta.jar.disabled") && !screen.shows("id:mod:alpha.jar"));
    await screen.clear("id:mods-search");
    await screen.type("id:mods-search", "1.2.3");
    await screen.waitUntil(() => screen.shows("id:mod:alpha.jar") && !screen.shows("id:mod:beta.jar.disabled"));
    await screen.clear("id:mods-search");
    await screen.type("id:mods-search", "zzz");
    await screen.waitFor("id:mods-no-matches");
    await screen.clear("id:mods-search");
    await screen.waitUntil(() => screen.shows("id:mod:alpha.jar") && screen.shows("id:mod:beta.jar.disabled"));

    expect(screen.shows("id:mod-page:beta.jar.disabled")).toBe(false);
    await screen.press("id:mod-page:alpha.jar");
    expect(screen.openedUrls()).toContain("https://modrinth.com/mod/alpha");

    await screen.press("id:mod-toggle:beta.jar.disabled");
    await screen.waitFor("id:mod-toggle:beta.jar");
    expect(await fs.exists(`${instance}/mods/beta.jar`)).toBe(true);
    expect(await fs.exists(`${instance}/mods/beta.jar.disabled`)).toBe(false);
    await screen.waitFor("text:Mods Test · 2 个模组");

    await screen.press("id:mod-toggle:alpha.jar");
    await screen.waitFor("id:mod-toggle:alpha.jar.disabled");
    expect(await fs.exists(`${instance}/mods/alpha.jar.disabled`)).toBe(true);
    expect(await fs.exists(`${instance}/mods/alpha.jar`)).toBe(false);
    await screen.waitFor("text:Mods Test · 1 个模组");

    await screen.press("id:mod-remove:beta.jar");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("移除模组");
    await screen.press("id:confirm:remove");
    await screen.waitUntil(() => !screen.shows("id:mod:beta.jar"));
    expect(await fs.exists(`${instance}/mods/beta.jar`)).toBe(false);

    screen.onPick(() => [{ name: "gamma.jar", data: new Uint8Array([9, 9, 9]) }]);
    await screen.press("id:mods-add");
    await screen.waitFor("text:gamma");
    expect(await fs.readFile(`${instance}/mods/gamma.jar`)).toEqual(new Uint8Array([9, 9, 9]));

    screen.onPick(() => [{ name: "gamma.jar", data: new Uint8Array([7]) }]);
    await screen.press("id:mods-add");
    await screen.waitFor("id:mods-error");
    expect(screen.texts()).toContain("gamma.jar 已存在于该实例");
    expect(await fs.readFile(`${instance}/mods/gamma.jar`)).toEqual(new Uint8Array([9, 9, 9]));

    await screen.press("id:instance-settings-back");
    await screen.waitFor("text:账号启动");
  } finally {
    await removeTree(root);
  }
});

test("manages an instance's resource packs", async () => {
  const root = `${os.homedir()}/.creeper-test-packs-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const instance = `${root}/versions/Packs Test`;
  const encoder = new TextEncoder();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const pack = (description: string, format: number): Uint8Array =>
    zipArchive([
      {
        name: "pack.mcmeta",
        data: encoder.encode(JSON.stringify({ pack: { pack_format: format, description } })),
      },
      { name: "pack.png", data: png },
    ]);
  const alpha = pack("明亮的世界", 15);
  const beta = pack("Beta Pack", 22);
  const folderPack = pack("文件夹资源包", 34);
  try {
    await fs.mkdir(`${instance}/resourcepacks`, { recursive: true });
    await fs.writeFile(
      `${instance}/Packs Test.json`,
      JSON.stringify({
        id: "Packs Test",
        type: "release",
        mainClass: "net.minecraft.client.main.Main",
        javaVersion: { majorVersion: 21 },
        libraries: [],
        arguments: { game: [], jvm: [] },
      }),
    );
    await fs.writeFile(`${instance}/resourcepacks/Alpha Pack.zip`, alpha);
    await fs.writeFile(`${instance}/resourcepacks/Beta Pack.zip.disabled`, beta);
    await fs.mkdir(`${instance}/resourcepacks/Folder Pack`, { recursive: true });
    await fs.writeFile(`${instance}/resourcepacks/Folder Pack/pack.mcmeta`, encoder.encode(JSON.stringify({ pack: { pack_format: 34, description: "文件夹资源包" } })));
    await fs.writeFile(`${instance}/resourcepacks/Folder Pack/pack.png`, png);
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
    });
    await screen.waitFor("text:Packs Test");
    await screen.press("id:instance-settings");
    await screen.press("id:instance-settings-tab:resourcepacks");
    await screen.waitFor("id:resourcepacks-scroll");
    await screen.waitFor("text:Alpha Pack");
    expect(screen.texts()).toContain("Beta Pack");
    expect(screen.texts()).toContain("Folder Pack");
    expect(screen.texts()).toContain("明亮的世界");
    expect(screen.texts()).toContain("· 格式 15");
    expect(screen.texts()).toContain("已禁用");
    expect(screen.texts()).toContain("2 / 3 已启用");

    await screen.type("id:resourcepacks-search", "明亮");
    await screen.waitUntil(() => screen.shows("id:resourcepack:Alpha Pack.zip") && !screen.shows("id:resourcepack:Beta Pack.zip.disabled"));
    await screen.clear("id:resourcepacks-search");
    await screen.type("id:resourcepacks-search", "beta");
    await screen.waitUntil(() => screen.shows("id:resourcepack:Beta Pack.zip.disabled") && !screen.shows("id:resourcepack:Alpha Pack.zip"));
    await screen.clear("id:resourcepacks-search");
    await screen.type("id:resourcepacks-search", "zzz");
    await screen.waitFor("id:resourcepacks-no-matches");
    await screen.clear("id:resourcepacks-search");
    await screen.waitUntil(() => screen.shows("id:resourcepack:Alpha Pack.zip") && screen.shows("id:resourcepack:Beta Pack.zip.disabled"));

    await screen.press("id:resourcepack-toggle:Beta Pack.zip.disabled");
    await screen.waitFor("id:resourcepack-toggle:Beta Pack.zip");
    expect(await fs.exists(`${instance}/resourcepacks/Beta Pack.zip`)).toBe(true);
    expect(await fs.exists(`${instance}/resourcepacks/Beta Pack.zip.disabled`)).toBe(false);

    await screen.press("id:resourcepack-toggle:Alpha Pack.zip");
    await screen.waitFor("id:resourcepack-toggle:Alpha Pack.zip.disabled");
    expect(await fs.exists(`${instance}/resourcepacks/Alpha Pack.zip.disabled`)).toBe(true);
    expect(await fs.exists(`${instance}/resourcepacks/Alpha Pack.zip`)).toBe(false);

    await screen.press("id:resourcepack-toggle:Folder Pack");
    await screen.waitFor("text:1 / 3 已启用");
    expect(await fs.exists(`${instance}/resourcepacks/Folder Pack/pack.mcmeta.disabled`)).toBe(true);
    expect(await fs.exists(`${instance}/resourcepacks/Folder Pack/pack.mcmeta`)).toBe(false);
    await screen.press("id:resourcepack-toggle:Folder Pack");
    await screen.waitFor("text:2 / 3 已启用");
    expect(await fs.exists(`${instance}/resourcepacks/Folder Pack/pack.mcmeta`)).toBe(true);

    await screen.press("id:resourcepack-remove:Beta Pack.zip");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("移除资源包");
    await screen.press("id:confirm:remove");
    await screen.waitUntil(() => !screen.shows("id:resourcepack:Beta Pack.zip"));
    expect(await fs.exists(`${instance}/resourcepacks/Beta Pack.zip`)).toBe(false);

    screen.onPick(() => [{ name: "Gamma Pack.zip", data: alpha }]);
    await screen.press("id:resourcepacks-add");
    await screen.waitFor("text:Gamma Pack");
    expect(await fs.readFile(`${instance}/resourcepacks/Gamma Pack.zip`)).toEqual(alpha);

    screen.onPick(() => [{ name: "Gamma Pack.zip", data: beta }]);
    await screen.press("id:resourcepacks-add");
    await screen.waitFor("id:resourcepacks-error");
    expect(screen.texts()).toContain("Gamma Pack.zip 已存在于该实例");
    expect(await fs.readFile(`${instance}/resourcepacks/Gamma Pack.zip`)).toEqual(alpha);

    await screen.press("id:instance-settings-back");
    await screen.waitFor("text:账号启动");
  } finally {
    await removeTree(root);
  }
});

/** An instance whose pack wrote one mod and whose user installed another. */
async function groupedModsFixture(): Promise<{
  root: string;
  instance: string;
  packMod: Uint8Array;
  userMod: Uint8Array;
  updatedPackMod: Uint8Array;
  updatedUserMod: Uint8Array;
}> {
  const root = `${os.homedir()}/.creeper-test-groups-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const instance = `${root}/versions/Pack Test`;
  const encoder = new TextEncoder();
  const jar = (id: string, name: string, version: string): Uint8Array =>
    zipArchive([
      {
        name: "fabric.mod.json",
        data: encoder.encode(JSON.stringify({ id, name, version })),
      },
    ]);
  const packMod = jar("alpha", "Alpha Mod", "1.0.0");
  const userMod = jar("beta", "Beta Mod", "0.4.0");
  const updatedPackMod = jar("alpha", "Alpha Mod", "2.0.0");
  const updatedUserMod = jar("beta", "Beta Mod", "0.5.0");
  await fs.mkdir(`${instance}/mods`, { recursive: true });
  await fs.writeFile(
    `${instance}/Pack Test.json`,
    JSON.stringify({
      id: "Pack Test",
      type: "release",
      mainClass: "net.minecraft.client.main.Main",
      javaVersion: { majorVersion: 21 },
      libraries: [],
      arguments: { game: [], jvm: [] },
      patches: [
        { id: "game", version: "1.21.4" },
        { id: "fabric", version: "0.16.9" },
      ],
    }),
  );
  await fs.writeFile(
    `${instance}/sjmclcfg.json`,
    JSON.stringify({ name: "Pack Test", version: "1.21.4", modLoader: { loaderType: "fabric", version: "0.16.9" } }),
  );
  await fs.writeFile(`${instance}/mods/alpha.jar`, packMod);
  await fs.writeFile(`${instance}/mods/beta.jar.disabled`, userMod);
  await fs.writeFile(
    `${instance}/creeper-modpack.json`,
    JSON.stringify({
      projectId: "adventure",
      slug: "adventure",
      title: "Adventure",
      versionId: "v1",
      versionNumber: "1.0",
      files: ["mods/alpha.jar"],
    }),
  );
  return { root, instance, packMod, userMod, updatedPackMod, updatedUserMod };
}

test("updates a modpack's mods and the user's own mods separately", async () => {
  const fixture = await groupedModsFixture();
  const { root, instance, userMod, updatedPackMod, updatedUserMod } = fixture;
  const encoder = new TextEncoder();
  const pack = zipArchive([
    {
      name: "modrinth.index.json",
      data: encoder.encode(
        JSON.stringify({
          formatVersion: 1,
          game: "minecraft",
          versionId: "2.0",
          name: "Adventure",
          dependencies: { minecraft: "1.21.4", "fabric-loader": "0.16.9" },
          files: [
            {
              path: "mods/alpha.jar",
              hashes: {},
              env: { client: "required" },
              downloads: [dataUrl(updatedPackMod)],
              fileSize: updatedPackMod.length,
            },
          ],
        }),
      ),
    },
  ]);
  const version = (
    id: string,
    filename: string,
    number: string,
    bytes: Uint8Array,
    published: string,
    projectId?: string,
  ) => ({
    id,
    project_id: projectId,
    name: filename,
    version_number: number,
    version_type: "release",
    game_versions: ["1.21.4"],
    loaders: ["fabric"],
    date_published: published,
    files: [{ url: dataUrl(bytes), filename, primary: true, size: bytes.length, hashes: {} }],
    dependencies: [],
  });
  const betaHash = newHash("sha1").update(userMod).digest("hex");
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/project/adventure/version": {
          body: [version("v2", "Adventure-2.mrpack", "2.0", pack, "2025-02-01T00:00:00Z")],
        },
        [`GET https://api.modrinth.com/v2/version_file/${betaHash}?algorithm=sha1`]: {
          body: version("beta-old", "beta.jar", "0.4.0", userMod, "2025-01-01T00:00:00Z", "beta-project"),
        },
        "GET https://api.modrinth.com/v2/project/beta-project/version": {
          body: [version("beta-new", "beta-new.jar", "0.5.0", updatedUserMod, "2025-02-01T00:00:00Z", "beta-project")],
        },
      },
    });
    await screen.waitFor("text:Pack Test");
    await screen.press("id:instance-settings");
    await screen.press("id:instance-settings-tab:mods");
    await screen.waitFor("id:mods-group-pack");
    expect(screen.shows("id:mods-group-pack >> id:mod:alpha.jar")).toBe(true);
    expect(screen.shows("id:mods-group-pack >> id:mod:beta.jar.disabled")).toBe(false);
    expect(screen.shows("id:mods-group-user >> id:mod:beta.jar.disabled")).toBe(true);
    expect(screen.shows("id:mods-group-user >> id:mod:alpha.jar")).toBe(false);

    await screen.press("id:mods-update-pack");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("更新整合包");
    await screen.press("id:confirm:update");
    await screen.waitFor("id:mods-notice");
    expect(await fs.readFile(`${instance}/mods/alpha.jar`)).toEqual(updatedPackMod);
    expect(JSON.parse(await fs.readFile(`${instance}/creeper-modpack.json`, "utf8")).versionId).toBe("v2");

    await screen.press("id:mods-update-user");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("更新自己安装的模组");
    await screen.press("id:confirm:update");
    await screen.waitUntil(() => screen.texts().some((text) => text.includes("已更新 1 个模组")));
    expect(await fs.exists(`${instance}/mods/beta.jar.disabled`)).toBe(false);
    expect(await fs.readFile(`${instance}/mods/beta-new.jar.disabled`)).toEqual(updatedUserMod);
  } finally {
    await removeTree(root);
  }
});

test("updating mods removes duplicate copies of the same mod", async () => {
  const root = `${os.homedir()}/.creeper-test-duplicates-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const instance = `${root}/versions/Dup Test`;
  const encoder = new TextEncoder();
  const jar = (id: string, version: string): Uint8Array =>
    zipArchive([
      {
        name: "fabric.mod.json",
        data: encoder.encode(JSON.stringify({ id, name: id, version })),
      },
    ]);
  const oldUser = jar("alpha", "0.4.0");
  const oldPack = jar("alpha", "0.3.0");
  const newUser = jar("alpha", "0.5.0");
  const version = (id: string, filename: string, number: string, bytes: Uint8Array, projectId?: string) => ({
    id,
    project_id: projectId,
    name: filename,
    version_number: number,
    version_type: "release",
    game_versions: ["1.21.4"],
    loaders: ["fabric"],
    date_published: "2025-02-01T00:00:00Z",
    files: [{ url: dataUrl(bytes), filename, primary: true, size: bytes.length, hashes: {} }],
    dependencies: [],
  });
  try {
    await addDiscoverInstance(root, "Dup Test");
    await fs.writeFile(`${instance}/mods/alpha.jar`, oldUser);
    await fs.writeFile(`${instance}/mods/alpha-pack.jar`, oldPack);
    await fs.writeFile(
      `${instance}/creeper-modpack.json`,
      JSON.stringify({
        projectId: "pack",
        slug: "pack",
        title: "Pack",
        versionId: "v1",
        versionNumber: "1.0",
        files: ["mods/alpha-pack.jar"],
      }),
    );
    const oldHash = newHash("sha1").update(oldUser).digest("hex");
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        [`GET https://api.modrinth.com/v2/version_file/${oldHash}?algorithm=sha1`]: {
          body: version("alpha-old", "alpha.jar", "0.4.0", oldUser, "alpha-project"),
        },
        "GET https://api.modrinth.com/v2/project/alpha-project/version": {
          body: [version("alpha-new", "alpha-new.jar", "0.5.0", newUser, "alpha-project")],
        },
      },
    });
    await screen.waitFor("text:Dup Test");
    await screen.press("id:instance-settings");
    await screen.press("id:instance-settings-tab:mods");
    await screen.waitFor("id:mods-group-user");
    await screen.press("id:mods-update-user");
    await screen.waitFor("id:confirm-dialog");
    await screen.press("id:confirm:update");
    await screen.waitUntil(() => screen.texts().some((text) => text.includes("已更新 1 个模组")));
    expect(await fs.exists(`${instance}/mods/alpha-new.jar`)).toBe(true);
    expect(await fs.exists(`${instance}/mods/alpha.jar`)).toBe(false);
    expect(await fs.exists(`${instance}/mods/alpha-pack.jar`)).toBe(false);
    const record = JSON.parse(await fs.readFile(`${instance}/creeper-modpack.json`, "utf8"));
    expect(record.files).not.toContain("mods/alpha-pack.jar");
  } finally {
    await removeTree(root);
  }
});

test("installing a mod replaces an older copy with another file name", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const encoder = new TextEncoder();
  const jar = (version: string): Uint8Array =>
    zipArchive([
      {
        name: "fabric.mod.json",
        data: encoder.encode(JSON.stringify({ id: "sodium", name: "Sodium", version })),
      },
    ]);
  const older = jar("0.4.0");
  const newer = jar("0.5.0");
  try {
    await fs.writeFile(`${instance}/mods/sodium-old.jar`, older);
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("sodium", "sodium", "Sodium")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/sodium/version": {
          body: versionResponse({ url: dataUrl(newer), filename: "sodium-new.jar", size: newer.length }, ["fabric"]),
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:mod");
    await screen.waitFor("text:Sodium");
    await screen.press("id:discover-install:sodium");
    await chooseVersion(screen, "version-sodium-new.jar");
    await screen.waitFor("id:discover-notice");
    expect(await fs.exists(`${instance}/mods/sodium-old.jar`)).toBe(false);
    expect(await fs.readFile(`${instance}/mods/sodium-new.jar`)).toEqual(newer);
  } finally {
    await removeTree(root);
  }
});

test("renames an instance's folder and metadata", async () => {
  const root = await modFixture();
  const before = `${root}/versions/Mods Test`;
  const after = `${root}/versions/Renamed Test`;
  await fs.mkdir(`${root}/versions/Taken`, { recursive: true });
  await fs.writeFile(`${before}/Mods Test.jar`, new Uint8Array([1, 2, 3]));
  const versionConfig = JSON.parse(await fs.readFile(`${before}/Mods Test.json`, "utf8"));
  await fs.writeFile(`${before}/Mods Test.json`, JSON.stringify({ ...versionConfig, jar: "Mods Test" }));
  await fs.writeFile(
    `${before}/sjmclcfg.json`,
    JSON.stringify({ id: "APP_DATA_SUBDIR:Mods Test", name: "Mods Test", playTime: 123, versionPath: before }),
  );
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
    });
    await screen.waitFor("id:instance:Mods Test");
    await screen.press("id:instance:Mods Test");
    await screen.press("id:instance-settings");
    await screen.waitFor("id:rename-input");

    await screen.clear("id:rename-input");
    await screen.type("id:rename-input", "Taken");
    await screen.press("id:rename-save");
    await screen.waitFor("id:rename-error");
    expect(screen.texts()).toContain("实例 Taken 已存在");
    expect(await fs.exists(before)).toBe(true);

    await screen.clear("id:rename-input");
    await screen.type("id:rename-input", "bad/name");
    await screen.press("id:rename-save");
    await screen.waitUntil(() => screen.texts().includes("实例名称不能包含 /、\\ 或 :"));

    await screen.clear("id:rename-input");
    await screen.press("id:rename-save");
    await screen.waitUntil(() => screen.texts().includes("请输入实例名称"));

    await screen.clear("id:rename-input");
    await screen.type("id:rename-input", "renamed test");
    await screen.press("id:rename-save");
    await screen.waitFor("id:instance:renamed test");
    await screen.waitUntil(() => screen.accessibility("id:instance:renamed test")?.selected === true);
    await screen.clear("id:rename-input");
    await screen.type("id:rename-input", "Renamed Test");
    await screen.press("id:rename-save");
    await screen.waitFor("id:instance:Renamed Test", { timeout: 5000 });
    await screen.waitUntil(() => screen.accessibility("id:instance:Renamed Test")?.selected === true);

    expect(await fs.exists(before)).toBe(false);
    expect(await fs.exists(`${after}/Renamed Test.json`)).toBe(true);
    expect(await fs.exists(`${after}/Renamed Test.jar`)).toBe(true);
    expect(await fs.readFile(`${after}/Renamed Test.jar`)).toEqual(new Uint8Array([1, 2, 3]));
    const version = JSON.parse(await fs.readFile(`${after}/Renamed Test.json`, "utf8"));
    expect(version.id).toBe("Renamed Test");
    expect(version.jar).toBe("Renamed Test");
    const settings = JSON.parse(await fs.readFile(`${after}/sjmclcfg.json`, "utf8"));
    expect(settings).toMatchObject({
      id: "APP_DATA_SUBDIR:Renamed Test",
      name: "Renamed Test",
      versionPath: after,
      playTime: 123,
    });
  } finally {
    await removeTree(root);
  }
});

test("records a launch's play time in the instance's launcher metadata", async () => {
  const root = `${os.homedir()}/.creeper-test-playtime-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const instancePath = `${root}/versions/Playtime`;
  const settingsPath = `${instancePath}/sjmclcfg.json`;
  await fs.mkdir(instancePath, { recursive: true });
  await fs.writeFile(
    settingsPath,
    JSON.stringify({ name: "Playtime", version: "1.21.4", playTime: 123, modLoader: { loaderType: "fabric" } }),
  );
  try {
    const instance = { path: instancePath, playTimeMs: 123_000 } as Instance;
    // SJMCL counts seconds: 90.5 s elapsed adds 90.
    expect(await addPlayTime(instance, 90_500)).toBe(213_000);
    expect(JSON.parse(await fs.readFile(settingsPath, "utf8"))).toEqual({
      name: "Playtime",
      version: "1.21.4",
      playTime: 213,
      modLoader: { loaderType: "fabric" },
    });
    // A launch under a second changes nothing.
    const before = await fs.readFile(settingsPath, "utf8");
    expect(await addPlayTime(instance, 999)).toBe(213_000);
    expect(await fs.readFile(settingsPath, "utf8")).toBe(before);
    // An instance without launcher metadata gets its play time alone.
    const barePath = `${root}/versions/Bare`;
    await fs.mkdir(barePath, { recursive: true });
    expect(await addPlayTime({ path: barePath, playTimeMs: 0 } as Instance, 5_000)).toBe(5_000);
    expect(JSON.parse(await fs.readFile(`${barePath}/sjmclcfg.json`, "utf8"))).toEqual({ playTime: 5 });
  } finally {
    await removeTree(root);
  }
});

test("reads a mod jar's own name, version and icon", () => {
  const encoder = new TextEncoder();
  const fabric = readModJar(
    zipArchive([
      {
        name: "fabric.mod.json",
        data: encoder.encode(
          JSON.stringify({
            id: "alpha",
            name: "Alpha Mod",
            version: "1.2.3",
            icon: "icon.png",
            contact: { homepage: "https://modrinth.com/mod/alpha", sources: "https://github.com/example/alpha" },
          }),
        ),
      },
      { name: "icon.png", data: new Uint8Array([1, 2, 3]) },
    ]),
    "alpha",
  );
  expect(fabric.title).toBe("Alpha Mod");
  expect(fabric.version).toBe("1.2.3");
  expect(fabric.iconUrl?.startsWith("data:image/png;base64,")).toBe(true);
  expect(fabric.homepageUrl).toBe("https://modrinth.com/mod/alpha");

  const forge = readModJar(
    zipArchive([
      {
        name: "META-INF/mods.toml",
        data: encoder.encode(
          'modLoader="javafml"\n[[mods]]\nmodId="example"\ndisplayName="Forge Mod"\ndisplayURL="http://example.com/forge"\n',
        ),
      },
      { name: "META-INF/MANIFEST.MF", data: encoder.encode("Manifest-Version: 1.0\r\nImplementation-Version: 3.0\r\n") },
    ]),
    "example",
  );
  expect(forge.title).toBe("Forge Mod");
  expect(forge.version).toBe("3.0");
  expect(forge.iconUrl).toBe(null);
  expect(forge.homepageUrl).toBe(null);

  expect(readModJar(new Uint8Array([1, 2, 3]), "Plain")).toEqual({
    title: "Plain",
    version: null,
    iconUrl: null,
    homepageUrl: null,
    modId: null,
  });
});

test("deletes an instance and its game directory", async () => {
  const root = `${os.homedir()}/.creeper-test-delete-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const deleted = `${root}/versions/Delete Me`;
  const kept = `${root}/versions/Keep Me`;
  try {
    for (const folder of ["Delete Me", "Keep Me"]) {
      const instance = `${root}/versions/${folder}`;
      await fs.mkdir(instance, { recursive: true });
      await fs.writeFile(
        `${instance}/${folder}.json`,
        JSON.stringify({
          id: folder,
          type: "release",
          mainClass: "net.minecraft.client.main.Main",
          javaVersion: { majorVersion: 21 },
          libraries: [],
          arguments: { game: [], jvm: [] },
        }),
      );
    }
    await fs.mkdir(`${deleted}/saves/world`, { recursive: true });
    await fs.writeFile(`${deleted}/saves/world/level.dat`, new Uint8Array([1, 2, 3]));

    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
    });
    await screen.waitFor("id:instance:Delete Me");
    await screen.press("id:instance:Delete Me");
    await screen.waitFor("id:delete-instance");

    await screen.press("id:delete-instance");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("删除游戏实例");
    expect(screen.texts().join("\n")).toContain(deleted);
    expect(screen.accessibility("id:confirm:cancel")?.label).toBe("取消");
    expect(screen.accessibility("id:confirm:delete")?.label).toBe("删除");
    await screen.press("id:confirm:cancel");
    await screen.waitUntil(() => !screen.shows("id:confirm-dialog"));
    expect(await fs.exists(deleted)).toBe(true);

    await screen.press("id:delete-instance");
    await screen.waitFor("id:confirm-dialog");
    await screen.press("id:confirm:delete");
    await screen.waitUntil(() => !screen.shows("id:instance:Delete Me"));
    expect(await fs.exists(deleted)).toBe(false);
    expect(await fs.exists(`${kept}/Keep Me.json`)).toBe(true);
    await screen.waitFor("text:Keep Me");
    await screen.waitUntil(() => screen.accessibility("id:instance:Keep Me")?.selected === true);
  } finally {
    await removeTree(root);
  }
});

test("switches between the classic and Minecraft skins", async () => {
  const screen = await app();
  await screen.press("id:settings");
  await screen.waitFor("id:skin:minecraft");
  const classicColor = screen.spanStyle("text:皮肤").color;
  const classicFont = screen.spanStyle("text:皮肤").fontFamily;
  const classicCard = screen.viewStyle("id:skin-card")?.backgroundColor;

  await screen.press("id:skin:minecraft");
  await screen.waitUntil(() => screen.storage()["creeper.skin"] === "minecraft");
  await screen.waitUntil(() => screen.spanStyle("text:皮肤").color !== classicColor);
  const minecraft = screen.spanStyle("text:皮肤");
  expect(minecraft.fontFamily).toBeTruthy();
  expect(minecraft.fontFamily).not.toBe(classicFont);
  expect(screen.viewStyle("id:skin-card")?.backgroundColor).not.toBe(classicCard);
  expect(screen.accessibility("id:skin:minecraft")?.selected).toBe(true);
  expect(screen.accessibility("id:skin:classic")?.selected).toBe(false);

  await screen.press("id:skin:classic");
  await screen.waitUntil(() => screen.storage()["creeper.skin"] === "classic");
  await screen.waitUntil(() => screen.spanStyle("text:皮肤").color === classicColor);
  expect(screen.spanStyle("text:皮肤").fontFamily).toBe(classicFont);
  expect(screen.viewStyle("id:skin-card")?.backgroundColor).toBe(classicCard);
});

test("restores the Minecraft skin from storage", async () => {
  const screen = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.skin": "minecraft" },
  });
  await screen.waitUntil(() => screen.spanStyle("text:Creeper").fontFamily !== undefined);
  expect(screen.spanStyle("text:Creeper").fontFamily).toBeTruthy();
  await screen.press("id:settings");
  await screen.waitFor("id:skin:minecraft");
  expect(screen.accessibility("id:skin:minecraft")?.selected).toBe(true);
  expect(screen.spanStyle("text:皮肤").fontFamily).toBeTruthy();
});

test("switches to the Jolicraft skin and restores it", async () => {
  const screen = await app();
  await screen.press("id:settings");
  await screen.waitFor("id:skin:jolicraft");
  const classicFont = screen.spanStyle("text:皮肤").fontFamily;
  const classicCard = screen.viewStyle("id:skin-card")?.backgroundColor;

  await screen.press("id:skin:jolicraft");
  await screen.waitUntil(() => screen.storage()["creeper.skin"] === "jolicraft");
  await screen.waitUntil(() => screen.viewStyle("id:skin-card")?.backgroundColor !== classicCard);
  expect(screen.accessibility("id:skin:jolicraft")?.selected).toBe(true);
  expect(screen.accessibility("id:skin:classic")?.selected).toBe(false);
  expect(screen.spanStyle("text:皮肤").fontFamily).toBe(classicFont);
  expect(screen.shows("id:jolicraft-background")).toBe(true);

  await screen.press("id:skin:classic");
  await screen.waitUntil(() => screen.storage()["creeper.skin"] === "classic");
  await screen.waitUntil(() => !screen.shows("id:jolicraft-background"));

  const restored = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.skin": "jolicraft" },
  });
  await restored.press("id:settings");
  await restored.waitFor("id:skin:jolicraft");
  expect(restored.accessibility("id:skin:jolicraft")?.selected).toBe(true);
  expect(restored.shows("id:jolicraft-background")).toBe(true);
  expect(restored.viewStyle("id:skin-card")?.backgroundColor).not.toBe(classicCard);
});

test("saves the heap the slider picks", async () => {
  const screen = await app();
  await screen.press("id:settings");
  await screen.waitFor("id:memory");
  await screen.waitUntil(() => screen.texts().some((text) => /^[\d.]+ (GB|MB)$/.test(text)));
  await screen.drag("label:游戏内存", { x: -40, y: 0 });
  await screen.waitUntil(() => screen.storage()["creeper.memoryMb"] !== undefined);
  const chosen = Number(screen.storage()["creeper.memoryMb"]);
  expect(Number.isSafeInteger(chosen)).toBe(true);
  await screen.waitUntil(() => screen.texts().includes(formatMemoryMb(chosen)));
  expect(screen.texts()).toContain(formatMemoryMb(chosen));
  expect(screen.shows("id:memory-default")).toBe(true);

  await screen.press("id:memory-default");
  await screen.waitUntil(() => screen.storage()["creeper.memoryMb"] === undefined);
  await screen.wait(100);
  expect(screen.shows("id:memory-default")).toBe(false);
});

/** A stored/deflated zip of regular files: enough for the world and modpack readers. */
function zipArchive(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const crc32 = (data: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const body = new Uint8Array(deflateRawSync(entry.data));
    const checksum = crc32(entry.data);
    const local = new Uint8Array(30 + name.length + body.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(body, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const directorySize = centrals.reduce((total, entry) => total + entry.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);
  const archive = new Uint8Array(offset + directorySize + end.length);
  let at = 0;
  for (const chunk of [...locals, ...centrals, end]) {
    archive.set(chunk, at);
    at += chunk.length;
  }
  return archive;
}

function dataUrl(bytes: Uint8Array): string {
  return `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;
}

function hit(id: string, slug: string, title: string): Record<string, unknown> {
  return {
    project_id: id,
    slug,
    title,
    description: `${title} 的简介`,
    author: "Tester",
    icon_url: "",
    downloads: 12_345,
    categories: ["fabric"],
    date_modified: "2025-01-01T00:00:00Z",
    versions: ["1.21.4"],
  };
}

function versionResponse(
  file: { url: string; filename: string; size: number },
  loaders: string[],
  dependencies: unknown[] = [],
  gameVersion = "1.21.4",
): unknown[] {
  return [
    {
      id: `version-${file.filename}`,
      name: file.filename,
      version_number: "1.0.0",
      version_type: "release",
      game_versions: [gameVersion],
      loaders,
      date_published: "2025-01-01T00:00:00Z",
      files: [{ ...file, primary: true, hashes: {} }],
      dependencies,
    },
  ];
}

async function chooseVersion(screen: App, id: string): Promise<void> {
  await screen.waitFor("id:discover-version-picker");
  await screen.press(`id:discover-version:${id}`);
}

/** An instance with the launcher metadata discovery reads. */
async function addDiscoverInstance(root: string, folder: string, gameVersion = "1.21.4"): Promise<void> {
  const instance = `${root}/versions/${folder}`;
  await fs.mkdir(`${instance}/mods`, { recursive: true });
  await fs.writeFile(
    `${instance}/${folder}.json`,
    JSON.stringify({
      id: folder,
      type: "release",
      mainClass: "net.minecraft.client.main.Main",
      javaVersion: { majorVersion: 21 },
      libraries: [],
      arguments: { game: [], jvm: [] },
      patches: [
        { id: "game", version: gameVersion },
        { id: "fabric", version: "0.16.9" },
      ],
    }),
  );
  await fs.writeFile(
    `${instance}/sjmclcfg.json`,
    JSON.stringify({ name: folder, version: gameVersion, modLoader: { loaderType: "fabric", version: "0.16.9" } }),
  );
}

async function discoverFixture(): Promise<string> {
  const root = `${os.homedir()}/.creeper-test-discover-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await addDiscoverInstance(root, "Discover Test");
  const saves = `${root}/versions/Discover Test/saves/My World`;
  await fs.mkdir(saves, { recursive: true });
  await fs.writeFile(`${saves}/level.dat`, new Uint8Array([7, 7, 7]));
  return root;
}

test("searches Modrinth and installs a mod, resource pack and shader", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const jar = new Uint8Array([1, 2, 3, 4, 5]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("sodium", "sodium", "Sodium")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/sodium/version": {
          body: versionResponse({ url: dataUrl(jar), filename: "sodium.jar", size: jar.length }, ["fabric"]),
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:mod");
    await screen.waitFor("text:Sodium");
    await screen.waitUntil(() => screen.accessibility("id:discover-kind:mod")?.selected === true);

    await screen.press("id:discover-page:sodium");
    expect(screen.openedUrls()).toContain("https://modrinth.com/mod/sodium");

    await screen.press("id:discover-install:sodium");
    await chooseVersion(screen, "version-sodium.jar");
    await screen.waitFor("id:discover-notice");
    expect(await fs.readFile(`${instance}/mods/sodium.jar`)).toEqual(jar);

    await screen.press("id:discover-kind:resourcepack");
    await screen.waitUntil(() => screen.accessibility("id:discover-kind:resourcepack")?.selected === true);
    await screen.press("id:discover-install:sodium");
    await chooseVersion(screen, "version-sodium.jar");
    await screen.waitUntil(() => screen.shows("id:discover-notice"));
    expect(await fs.readFile(`${instance}/resourcepacks/sodium.jar`)).toEqual(jar);

    await screen.press("id:discover-kind:shader");
    await screen.waitUntil(() => screen.accessibility("id:discover-kind:shader")?.selected === true);
    await screen.press("id:discover-install:sodium");
    await chooseVersion(screen, "version-sodium.jar");
    await screen.waitUntil(() => screen.shows("id:discover-notice"));
    expect(await fs.readFile(`${instance}/shaderpacks/sodium.jar`)).toEqual(jar);

    await screen.press("id:discover-back");
    await screen.waitFor("text:账号启动");
  } finally {
    await removeTree(root);
  }
});

test("lets the user pick a version when installing", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const newest = new Uint8Array([9, 9, 9]);
  const older = new Uint8Array([7, 7, 7]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("sodium", "sodium", "Sodium")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/sodium/version": {
          body: [
            ...versionResponse({ url: dataUrl(newest), filename: "sodium-new.jar", size: newest.length }, ["fabric"]),
            ...versionResponse({ url: dataUrl(older), filename: "sodium-old.jar", size: older.length }, ["fabric"]),
          ],
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:mod");
    await screen.waitFor("text:Sodium");
    await screen.press("id:discover-install:sodium");
    await screen.waitFor("id:discover-version-picker");
    expect(screen.shows("id:discover-version:version-sodium-new.jar")).toBe(true);
    expect(screen.shows("id:discover-version:version-sodium-old.jar")).toBe(true);
    await screen.press("id:discover-version:version-sodium-old.jar");
    await screen.waitFor("id:discover-notice");
    expect(await fs.readFile(`${instance}/mods/sodium-old.jar`)).toEqual(older);
    expect(await fs.exists(`${instance}/mods/sodium-new.jar`)).toBe(false);
  } finally {
    await removeTree(root);
  }
});

test("installs into the instance chosen on the discover page", async () => {
  const root = await discoverFixture();
  await addDiscoverInstance(root, "Second Test");
  const jar = new Uint8Array([6, 5, 4]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("sodium", "sodium", "Sodium")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/sodium/version": {
          body: versionResponse({ url: dataUrl(jar), filename: "sodium.jar", size: jar.length }, ["fabric"]),
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.waitFor("id:discover-instance:Second Test");
    await screen.press("id:discover-instance:Second Test");
    await screen.waitUntil(() => screen.accessibility("id:discover-instance:Second Test")?.selected === true);
    await screen.press("id:discover-kind:mod");
    await screen.waitFor("text:Sodium");
    await screen.press("id:discover-install:sodium");
    await chooseVersion(screen, "version-sodium.jar");
    await screen.waitFor("id:discover-notice");
    expect(await fs.readFile(`${root}/versions/Second Test/mods/sodium.jar`)).toEqual(jar);
    expect(await fs.exists(`${root}/versions/Discover Test/mods/sodium.jar`)).toBe(false);
  } finally {
    await removeTree(root);
  }
});

test("does not filter searches by the selected instance's Minecraft version", async () => {
  const root = await discoverFixture();
  await addDiscoverInstance(root, "Older Test", "1.20.1");
  const searches: URL[] = [];
  const facetsOf = (url: URL): string[][] => JSON.parse(url.searchParams.get("facets") ?? "[]");
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": (request) => {
          searches.push(new URL(request.url));
          return { body: { hits: [], total_hits: 0 } };
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.waitUntil(() => searches.length === 1);
    const initial = facetsOf(searches[0]);
    expect(initial.flat().filter((facet) => facet.startsWith("versions:"))).toEqual([]);
    expect(initial).toContainEqual(["project_type:mod"]);
    expect(initial).toContainEqual(["categories:fabric"]);

    await screen.press("id:discover-instance:Older Test");
    await screen.waitUntil(() => screen.accessibility("id:discover-instance:Older Test")?.selected === true);

    const kinds = ["modpack", "resourcepack", "shader", "datapack", "world"] as const;
    for (const [index, kind] of kinds.entries()) {
      await screen.press(`id:discover-kind:${kind}`);
      await screen.waitUntil(() => screen.accessibility(`id:discover-kind:${kind}`)?.selected === true);
      await screen.waitUntil(() => searches.length === index + 2);
      const facets = facetsOf(searches[index + 1]);
      expect(facets.flat().filter((facet) => facet.startsWith("versions:"))).toEqual([]);
      expect(facets.flat()).not.toContain("categories:fabric");
      if (kind === "world") expect(facets).toContainEqual(["categories:worldgen"]);
    }
  } finally {
    await removeTree(root);
  }
});

test("filters searches by the version chosen in the dropdown", async () => {
  const root = await discoverFixture();
  const searches: URL[] = [];
  const facetsOf = (url: URL): string[][] => JSON.parse(url.searchParams.get("facets") ?? "[]");
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/tag/game_version": {
          body: [
            { version: "25w01a", version_type: "snapshot", date: "2025-01-01T10:00:00Z", major: false },
            { version: "1.21.4", version_type: "release", date: "2024-12-03T10:00:00Z", major: true },
            { version: "1.20.1", version_type: "release", date: "2023-06-12T10:00:00Z", major: true },
          ],
        },
        "GET https://api.modrinth.com/v2/search*": (request) => {
          searches.push(new URL(request.url));
          return { body: { hits: [], total_hits: 0 } };
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.waitUntil(() => searches.length === 1);
    expect(facetsOf(searches[0]).flat()).not.toContain("versions:1.20.1");

    await screen.press("role:combobox[搜索的 Minecraft 版本]");
    await screen.waitFor("role:option[1.20.1]");
    expect(screen.shows("role:option[25w01a]")).toBe(false);
    await screen.press("role:option[1.20.1]");
    await screen.waitUntil(() => searches.length === 2);
    expect(facetsOf(searches[1])).toContainEqual(["versions:1.20.1"]);
    expect(facetsOf(searches[1])).toContainEqual(["project_type:mod"]);

    await screen.press("role:combobox[搜索的 Minecraft 版本]");
    await screen.waitFor("role:option[全部版本]");
    await screen.press("role:option[全部版本]");
    await screen.waitUntil(() => searches.length === 3);
    expect(facetsOf(searches[2]).flat()).not.toContain("versions:1.20.1");
  } finally {
    await removeTree(root);
  }
});

test("shows the latest 10 versions by default and searches older ones", async () => {
  const root = await discoverFixture();
  const versions = Array.from({ length: 12 }, (_, index) => `1.21.${12 - index}`);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/tag/game_version": {
          body: [
            ...versions.map((version, index) => ({
              version,
              version_type: "release",
              date: `2025-01-${String(12 - index).padStart(2, "0")}T00:00:00Z`,
              major: true,
            })),
            { version: "25w01a", version_type: "snapshot", date: "2025-01-01T00:00:00Z", major: false },
          ],
        },
        "GET https://api.modrinth.com/v2/search*": { body: { hits: [], total_hits: 0 } },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("role:combobox[搜索的 Minecraft 版本]");
    await screen.waitFor("role:option[1.21.12]");
    expect(screen.shows("role:option[1.21.3]")).toBe(true);
    expect(screen.shows("role:option[1.21.2]")).toBe(false);
    expect(screen.shows("role:option[25w01a]")).toBe(false);
    await screen.type("label:搜索的 Minecraft 版本", "1.21.2");
    await screen.waitFor("role:option[1.21.2]");
  } finally {
    await removeTree(root);
  }
});

test("installs required dependencies and offers optional ones", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const mod = new Uint8Array([1, 1]);
  const api = new Uint8Array([2, 2]);
  const extra = new Uint8Array([3, 3]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("jei", "jei", "JEI")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/jei/version": {
          body: versionResponse({ url: dataUrl(mod), filename: "jei.jar", size: mod.length }, ["fabric"], [
            { version_id: null, project_id: "fabric-api", file_name: "fabric-api.jar", dependency_type: "required" },
            { version_id: null, project_id: "extras", file_name: "extras.jar", dependency_type: "optional" },
          ]),
        },
        "GET https://api.modrinth.com/v2/project/fabric-api/version": {
          body: versionResponse({ url: dataUrl(api), filename: "fabric-api.jar", size: api.length }, ["fabric"]),
        },
        "GET https://api.modrinth.com/v2/project/extras/version": {
          body: versionResponse({ url: dataUrl(extra), filename: "extras.jar", size: extra.length }, ["fabric"]),
        },
        "GET https://api.modrinth.com/v2/projects*": {
          body: [
            { id: "fabric-api", title: "Fabric API", slug: "fabric-api" },
            { id: "extras", title: "Extras", slug: "extras" },
          ],
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:mod");
    await screen.waitFor("text:JEI");
    await screen.press("id:discover-install:jei");
    await chooseVersion(screen, "version-jei.jar");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("可选依赖");
    expect(screen.texts().join("\n")).toContain("Extras 1.0.0");
    await screen.press("id:confirm:with-optional");
    await screen.waitFor("id:discover-notice");
    expect(await fs.readFile(`${instance}/mods/fabric-api.jar`)).toEqual(api);
    expect(await fs.readFile(`${instance}/mods/extras.jar`)).toEqual(extra);
    expect(await fs.readFile(`${instance}/mods/jei.jar`)).toEqual(mod);
    expect(screen.texts().some((text) => text.includes("并安装 2 个依赖"))).toBe(true);
  } finally {
    await removeTree(root);
  }
});

test("warns about a conflicting dependency and installs anyway when told to", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const mod = new Uint8Array([4, 4]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("jei", "jei", "JEI")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/jei/version": {
          body: versionResponse({ url: dataUrl(mod), filename: "jei.jar", size: mod.length }, ["fabric"], [
            { version_id: null, project_id: "old-api", file_name: "old-api.jar", dependency_type: "required" },
          ]),
        },
        "GET https://api.modrinth.com/v2/project/old-api/version": {
          body: versionResponse(
            { url: dataUrl(new Uint8Array([9])), filename: "old-api.jar", size: 1 },
            ["fabric"],
            [],
            "1.20.1",
          ),
        },
        "GET https://api.modrinth.com/v2/projects*": {
          body: [{ id: "old-api", title: "Old API", slug: "old-api" }],
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:mod");
    await screen.waitFor("text:JEI");
    await screen.press("id:discover-install:jei");
    await chooseVersion(screen, "version-jei.jar");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("依赖冲突");
    expect(screen.texts().join("\n")).toContain("Old API 没有兼容 Minecraft 1.21.4 · fabric 的版本");
    await screen.press("id:confirm:install");
    await screen.waitFor("id:discover-notice");
    expect(await fs.exists(`${instance}/mods/old-api.jar`)).toBe(false);
    expect(await fs.readFile(`${instance}/mods/jei.jar`)).toEqual(mod);
  } finally {
    await removeTree(root);
  }
});

test("loads the next page of results at the end of the discover list", async () => {
  const root = await discoverFixture();
  const first = Array.from({ length: 20 }, (_, index) => hit(`first-${index}`, `first-${index}`, `第一页 ${index}`));
  const second = hit("second", "second", "第二页项目");
  const offsets: string[] = [];
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": (request) => {
          const offset = /[?&]offset=(\d+)/.exec(request.url)?.[1] ?? "0";
          offsets.push(offset);
          return { body: offset === "0" ? { hits: first, total_hits: 21 } : { hits: [second], total_hits: 21 } };
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.waitFor("text:第一页 0");
    expect(screen.shows("text:第二页项目")).toBe(false);
    await screen.scroll("id:discover-scroll", 2000);
    await screen.waitFor("text:第二页项目");
    expect(offsets).toEqual(["0", "20"]);
    await screen.waitFor("text:没有更多内容了");
  } finally {
    await removeTree(root);
  }
});

test("installs a new game instance from Mojang", async () => {
  async function removeTree(path: string): Promise<void> {
    let entries: { name: string; isDirectory(): boolean }[];
    try {
      entries = await files.readdir(path, { withFileTypes: true });
    } catch {
      return;
    }
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory() ? removeTree(`${path}/${entry.name}`) : files.unlink(`${path}/${entry.name}`),
      ),
    );
    await files.rmdir(path);
  }

  function dataUrl(bytes: Uint8Array): string {
    return `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;
  }

  const root = `${platform.homedir()}/.creeper-test-install-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const client = new Uint8Array([1, 2, 3, 4]);
  const asset = new TextEncoder().encode("sound");
  const hash = newHash("sha1").update(asset).digest("hex");
  const index = JSON.stringify({
    objects: { "minecraft/sounds/test.ogg": { hash, size: asset.length } },
  });
  const version = {
    id: "1.21.4",
    type: "release",
    mainClass: "net.minecraft.client.main.Main",
    javaVersion: { majorVersion: 21 },
    libraries: [],
    arguments: { game: [], jvm: [] },
    downloads: {
      client: {
        url: dataUrl(client),
        sha1: newHash("sha1").update(client).digest("hex"),
        size: client.length,
      },
    },
    assetIndex: {
      id: "1.21.4",
      url: `data:application/json;base64,${Buffer.from(index).toString("base64")}`,
      size: index.length,
    },
  };
  try {
    // Native downloads stream straight to disk and bypass the test's fetch stubs;
    // seed the asset object so install reuses it like an already-downloaded file.
    await files.mkdir(`${root}/assets/objects/${hash.slice(0, 2)}`, { recursive: true });
    await files.writeFile(`${root}/assets/objects/${hash.slice(0, 2)}/${hash}`, asset);
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://piston-meta.mojang.com/mc/game/version_manifest_v2.json": {
          body: {
            latest: { release: "1.21.4", snapshot: "1.21.4" },
            versions: [
              { id: "1.21.4", type: "release", url: "https://piston-meta.mojang.com/v1/1.21.4.json", release_time: "" },
            ],
          },
        },
        "GET https://piston-meta.mojang.com/v1/1.21.4.json": { body: version },
      },
    });
    await screen.waitFor("id:install");
    await screen.press("id:install");
    await screen.waitFor("id:install-version:1.21.4");
    await screen.press("id:install-version:1.21.4");
    await screen.waitFor("id:install-start");
    await screen.press("id:install-start");
    await screen.waitFor("id:install-notice", { timeout: 10_000 });

    const instance = `${root}/versions/1.21.4`;
    expect(JSON.parse(await files.readFile(`${instance}/1.21.4.json`, "utf8"))).toEqual(version);
    expect(await files.readFile(`${instance}/1.21.4.jar`)).toEqual(client);
    expect(await files.exists(`${instance}/natives-macos-aarch64`)).toBe(true);
    expect(JSON.parse(await files.readFile(`${instance}/sjmclcfg.json`, "utf8")).name).toBe("1.21.4");
    expect(await files.readFile(`${root}/assets/indexes/1.21.4.json`, "utf8")).toBe(index);
    expect(await files.readFile(`${root}/assets/objects/${hash.slice(0, 2)}/${hash}`)).toEqual(asset);
    const discovered = await discoverInstances([root]);
    expect(discovered.map((entry) => entry.folder)).toEqual(["1.21.4"]);
    expect(discovered[0].gameVersion).toBe("1.21.4");
    expect(
      planLaunch(discovered[0], {
        account: { name: "Steve", uuid: offlineUuid("Steve"), accessToken: "0", userType: "legacy" },
        memoryMb: MIN_HEAP_MB,
        window: DEFAULT_WINDOW,
      }),
    ).toContain("-Xmx1024m");
    await screen.waitFor("id:instance:1.21.4");
    await screen.waitUntil(() => screen.accessibility("id:instance:1.21.4")?.selected === true);
  } finally {
    await removeTree(root);
  }
});

test("opens discovery without a game instance", async () => {
  const screen = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.gameDirs": "[]" },
    network: {
      "GET https://api.modrinth.com/v2/search*": { body: { hits: [], total_hits: 0 } },
    },
  });
  await screen.press("id:discover");
  await screen.waitFor("text:没有可用的游戏实例，请先在设置中添加游戏目录。");
  expect(screen.texts()).toContain("内容来自 Modrinth；选择上方的一个游戏实例后即可安装。");
});

test("creates a game instance from a modpack", async () => {
  const root = `${os.homedir()}/.creeper-test-pack-instance-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const client = new Uint8Array([1, 2, 3]);
  const loaderJar = new Uint8Array([4, 5, 6, 7]);
  const mod = new Uint8Array([9, 9, 9]);
  const assetIndex = JSON.stringify({ objects: {} });
  const clientHash = newHash("sha1").update(client).digest("hex");
  const version = {
    id: "1.21.4",
    type: "release",
    mainClass: "net.minecraft.client.main.Main",
    javaVersion: { majorVersion: 21 },
    libraries: [],
    arguments: { game: [], jvm: ["-cp", "${classpath}"] },
    downloads: { client: { url: dataUrl(client), sha1: clientHash, size: client.length } },
    assetIndex: {
      id: "1.21.4",
      url: `data:application/json;base64,${Buffer.from(assetIndex).toString("base64")}`,
      size: assetIndex.length,
    },
  };
  const profile = {
    id: "fabric-loader-0.16.9-1.21.4",
    inheritsFrom: "1.21.4",
    mainClass: "net.fabricmc.loader.impl.launch.knot.KnotClient",
    libraries: [
      {
        name: "net.fabricmc:fabric-loader:0.16.9",
        url: "https://maven.fabricmc.net/",
        downloads: {
          artifact: {
            url: dataUrl(loaderJar),
            path: "net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar",
          },
        },
      },
    ],
    arguments: { game: [], jvm: ["-DFabricMcEmu=net.minecraft.client.main.Main"] },
  };
  const pack = zipArchive([
    {
      name: "modrinth.index.json",
      data: new TextEncoder().encode(
        JSON.stringify({
          formatVersion: 1,
          game: "minecraft",
          versionId: "1",
          name: "Adventure",
          dependencies: { minecraft: "1.21.4", "fabric-loader": "0.16.9" },
          files: [
            {
              path: "mods/adventure.jar",
              hashes: {},
              env: { client: "required" },
              downloads: [dataUrl(mod)],
              fileSize: mod.length,
            },
          ],
        }),
      ),
    },
    { name: "overrides/config/adventure.toml", data: new TextEncoder().encode("enabled = true") },
  ]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("adventure", "adventure", "Adventure")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/adventure/version": {
          body: versionResponse(
            { url: dataUrl(pack), filename: "Adventure.mrpack", size: pack.length },
            ["fabric"],
          ),
        },
        "GET https://piston-meta.mojang.com/mc/game/version_manifest_v2.json": {
          body: {
            latest: { release: "1.21.4", snapshot: "1.21.4" },
            versions: [
              { id: "1.21.4", type: "release", url: "https://piston-meta.mojang.com/v1/1.21.4.json", release_time: "" },
            ],
          },
        },
        "GET https://piston-meta.mojang.com/v1/1.21.4.json": { body: version },
        "GET https://meta.fabricmc.net/v2/versions/loader/1.21.4/0.16.9/profile/json": { body: profile },
      },
    });
    await screen.press("id:discover");
    await screen.press("id:discover-kind:modpack");
    await screen.waitFor("id:discover-new-instance");
    await screen.waitUntil(() => screen.accessibility("id:discover-new-instance")?.selected === true);
    await screen.type("id:discover-instance-name", "My Adventure");
    await screen.waitFor("text:Adventure");
    await screen.press("id:discover-install:adventure");
    await chooseVersion(screen, "version-Adventure.mrpack");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("新建游戏实例");
    await screen.press("id:confirm:install");
    await screen.waitFor("id:discover-notice", { timeout: 10_000 });

    const instance = `${root}/versions/My Adventure`;
    expect(await fs.readFile(`${instance}/mods/adventure.jar`)).toEqual(mod);
    expect(await fs.readFile(`${instance}/config/adventure.toml`)).toEqual(
      new TextEncoder().encode("enabled = true"),
    );
    expect(
      await fs.readFile(`${root}/libraries/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar`),
    ).toEqual(loaderJar);
    const config = JSON.parse(await fs.readFile(`${instance}/My Adventure.json`, "utf8"));
    expect(config.mainClass).toBe("net.fabricmc.loader.impl.launch.knot.KnotClient");
    expect(config.jar).toBe("1.21.4");
    expect(JSON.parse(await fs.readFile(`${instance}/sjmclcfg.json`, "utf8")).modLoader).toEqual({
      loaderType: "fabric",
      version: "0.16.9",
    });
    expect(JSON.parse(await fs.readFile(`${instance}/creeper-modpack.json`, "utf8")).projectId).toBe("adventure");
    const discovered = await discoverInstances([root]);
    expect(discovered.map((entry) => entry.folder)).toEqual(["My Adventure"]);
    expect(discovered[0].gameVersion).toBe("1.21.4");
    expect(discovered[0].loader).toBe("fabric 0.16.9");

    await screen.press("id:discover-back");
    await screen.waitFor("id:instance:My Adventure");
    await screen.waitUntil(() => screen.accessibility("id:instance:My Adventure")?.selected === true);
  } finally {
    await removeTree(root);
  }
});

test("installs a datapack into the instance's world", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const pack = zipArchive([
    { name: "pack.mcmeta", data: new TextEncoder().encode('{"pack":{"pack_format":48}}') },
    { name: "data/terralith/worldgen/biome/test.json", data: new TextEncoder().encode("{}") },
  ]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("terralith", "terralith", "Terralith")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/terralith/version": {
          body: versionResponse({ url: dataUrl(pack), filename: "terralith.zip", size: pack.length }, ["datapack"]),
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:datapack");
    await screen.waitFor("id:discover-world:My World");
    expect(screen.accessibility("id:discover-world:My World")?.selected).toBe(true);
    await screen.waitFor("text:Terralith");
    await screen.press("id:discover-install:terralith");
    await chooseVersion(screen, "version-terralith.zip");
    await screen.waitFor("id:discover-notice");
    expect(await fs.readFile(`${instance}/saves/My World/datapacks/terralith.zip`)).toEqual(pack);
  } finally {
    await removeTree(root);
  }
});

test("installs a world archive and a modpack's files and overrides", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const world = zipArchive([
    { name: "Skyblock/level.dat", data: new Uint8Array([1, 2, 3]) },
    { name: "Skyblock/region/r.0.0.mca", data: new Uint8Array([4, 5]) },
  ]);
  const mod = new Uint8Array([9, 8, 7]);
  const worldMod = new Uint8Array([3, 2, 1]);
  const pack = zipArchive([
    {
      name: "modrinth.index.json",
      data: new TextEncoder().encode(
        JSON.stringify({
          formatVersion: 1,
          game: "minecraft",
          versionId: "1",
          name: "Adventure",
          dependencies: { minecraft: "1.21.4", "fabric-loader": "0.16.9" },
          files: [
            {
              path: "mods/adventure.jar",
              hashes: {},
              env: { client: "required" },
              downloads: [dataUrl(mod)],
              fileSize: mod.length,
            },
            {
              path: "mods/server-only.jar",
              hashes: {},
              env: { client: "unsupported" },
              downloads: [dataUrl(new Uint8Array([0]))],
              fileSize: 1,
            },
          ],
        }),
      ),
    },
    { name: "overrides/config/adventure.toml", data: new TextEncoder().encode("enabled = true") },
  ]);
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": (request) => {
          const facets = new URL(request.url).searchParams.get("facets") ?? "";
          return facets.includes("categories:worldgen")
            ? {
                body: {
                  hits: [hit("skyblock", "skyblock", "Skyblock"), hit("terralith", "terralith", "Terralith")],
                  total_hits: 2,
                },
              }
            : { body: { hits: [hit("adventure", "adventure", "Adventure")], total_hits: 1 } };
        },
        "GET https://api.modrinth.com/v2/project/skyblock/version": {
          body: versionResponse({ url: dataUrl(world), filename: "Skyblock.zip", size: world.length }, ["minecraft"]),
        },
        "GET https://api.modrinth.com/v2/project/terralith/version": {
          body: versionResponse(
            { url: dataUrl(worldMod), filename: "Terralith.jar", size: worldMod.length },
            ["fabric"],
          ),
        },
        "GET https://api.modrinth.com/v2/project/adventure/version": {
          body: versionResponse({ url: dataUrl(pack), filename: "Adventure.mrpack", size: pack.length }, ["fabric"]),
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:modpack");
    await screen.waitFor("text:Adventure");
    await screen.press("id:discover-install:adventure");
    await chooseVersion(screen, "version-Adventure.mrpack");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("安装整合包");
    await screen.press("id:confirm:install");
    await screen.waitFor("id:discover-notice");
    expect(await fs.readFile(`${instance}/mods/adventure.jar`)).toEqual(mod);
    expect(await fs.readFile(`${instance}/config/adventure.toml`)).toEqual(
      new TextEncoder().encode("enabled = true"),
    );
    expect(await fs.exists(`${instance}/mods/server-only.jar`)).toBe(false);

    await screen.press("id:discover-kind:world");
    await screen.waitFor("text:Skyblock");
    await screen.press("id:discover-install:skyblock");
    await chooseVersion(screen, "version-Skyblock.zip");
    await screen.waitUntil(() => screen.shows("id:discover-notice"));
    expect(await fs.readFile(`${instance}/saves/skyblock/level.dat`)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await fs.readFile(`${instance}/saves/skyblock/region/r.0.0.mca`)).toEqual(new Uint8Array([4, 5]));

    await screen.press("id:discover-install:terralith");
    await chooseVersion(screen, "version-Terralith.jar");
    await screen.waitUntil(() => screen.texts().some((text) => text.startsWith("已将 Terralith")));
    expect(await fs.readFile(`${instance}/mods/Terralith.jar`)).toEqual(worldMod);
  } finally {
    await removeTree(root);
  }
});

test("updates an installed modpack and removes the files it no longer carries", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const oldMod = new Uint8Array([1, 1, 1]);
  const shared = new Uint8Array([2, 2, 2]);
  const updatedShared = new Uint8Array([3, 3, 3]);
  const newMod = new Uint8Array([4, 4, 4]);
  const pack = (number: string, files: { path: string; bytes: Uint8Array }[], override: string) =>
    zipArchive([
      {
        name: "modrinth.index.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            formatVersion: 1,
            game: "minecraft",
            versionId: number,
            name: "Adventure",
            dependencies: { minecraft: "1.21.4", "fabric-loader": "0.16.9" },
            files: files.map((file) => ({
              path: file.path,
              hashes: {},
              env: { client: "required" },
              downloads: [dataUrl(file.bytes)],
              fileSize: file.bytes.length,
            })),
          }),
        ),
      },
      { name: `overrides/${override}`, data: new TextEncoder().encode(number) },
    ]);
  const first = pack(
    "1.0",
    [
      { path: "mods/old.jar", bytes: oldMod },
      { path: "mods/shared.jar", bytes: shared },
    ],
    "config/old.toml",
  );
  const second = pack(
    "2.0",
    [
      { path: "mods/new.jar", bytes: newMod },
      { path: "mods/shared.jar", bytes: updatedShared },
    ],
    "config/new.toml",
  );
  const version = (id: string, filename: string, number: string, bytes: Uint8Array, published: string) => ({
    id,
    name: filename,
    version_number: number,
    version_type: "release",
    game_versions: ["1.21.4"],
    loaders: ["fabric"],
    date_published: published,
    files: [{ url: dataUrl(bytes), filename, primary: true, size: bytes.length, hashes: {} }],
    dependencies: [],
  });
  const v1 = version("v1", "Adventure-1.mrpack", "1.0", first, "2025-01-01T00:00:00Z");
  const v2 = version("v2", "Adventure-2.mrpack", "2.0", second, "2025-02-01T00:00:00Z");
  let versionCalls = 0;
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("adventure", "adventure", "Adventure")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/adventure/version": () => {
          versionCalls++;
          return { body: versionCalls === 1 ? [v1] : [v2, v1] };
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:modpack");
    await screen.waitFor("text:Adventure");
    await screen.press("id:discover-install:adventure");
    await chooseVersion(screen, "v1");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("安装整合包");
    await screen.press("id:confirm:install");
    await screen.waitFor("id:discover-notice");
    expect(await fs.readFile(`${instance}/mods/old.jar`)).toEqual(oldMod);
    expect(JSON.parse(await fs.readFile(`${instance}/creeper-modpack.json`, "utf8")).versionId).toBe("v1");

    await screen.waitFor("id:discover-update:adventure");
    await screen.press("id:discover-update:adventure");
    await screen.waitFor("id:confirm-dialog");
    expect(screen.texts()).toContain("更新整合包");
    await screen.press("id:confirm:install");
    await screen.waitUntil(() => screen.texts().some((text) => text.includes("更新到 2.0")));
    expect(await fs.exists(`${instance}/mods/old.jar`)).toBe(false);
    expect(await fs.exists(`${instance}/config/old.toml`)).toBe(false);
    expect(await fs.readFile(`${instance}/mods/new.jar`)).toEqual(newMod);
    expect(await fs.readFile(`${instance}/mods/shared.jar`)).toEqual(updatedShared);
    expect(await fs.readFile(`${instance}/config/new.toml`)).toEqual(new TextEncoder().encode("2.0"));
    expect(await fs.exists(`${instance}/saves/My World/level.dat`)).toBe(true);
    const record = JSON.parse(await fs.readFile(`${instance}/creeper-modpack.json`, "utf8"));
    expect(record.versionId).toBe("v2");
    expect(record.files).toContain("mods/new.jar");
    expect(record.files).not.toContain("mods/old.jar");
  } finally {
    await removeTree(root);
  }
});

test("refuses to update a modpack to another Minecraft version", async () => {
  const root = await discoverFixture();
  const instance = `${root}/versions/Discover Test`;
  const mod = new Uint8Array([5, 5, 5]);
  const packFor = (minecraft: string) =>
    zipArchive([
      {
        name: "modrinth.index.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            formatVersion: 1,
            game: "minecraft",
            versionId: "1",
            name: "Adventure",
            dependencies: { minecraft, "fabric-loader": "0.16.9" },
            files: [
              {
                path: "mods/adventure.jar",
                hashes: {},
                env: { client: "required" },
                downloads: [dataUrl(mod)],
                fileSize: mod.length,
              },
            ],
          }),
        ),
      },
    ]);
  const version = (id: string, number: string, bytes: Uint8Array, published: string) => ({
    id,
    name: "Adventure",
    version_number: number,
    version_type: "release",
    game_versions: ["1.21.4"],
    loaders: ["fabric"],
    date_published: published,
    files: [{ url: dataUrl(bytes), filename: "Adventure.mrpack", primary: true, size: bytes.length, hashes: {} }],
    dependencies: [],
  });
  const v1 = version("v1", "1.0", packFor("1.21.4"), "2025-01-01T00:00:00Z");
  const v2 = version("v2", "2.0", packFor("1.20.1"), "2025-02-01T00:00:00Z");
  let versionCalls = 0;
  try {
    const screen = await open("./App.tsx", {
      platform: "macos",
      width: 1160,
      height: 800,
      storage: { "creeper.gameDirs": JSON.stringify([root]) },
      network: {
        "GET https://api.modrinth.com/v2/search*": {
          body: { hits: [hit("adventure", "adventure", "Adventure")], total_hits: 1 },
        },
        "GET https://api.modrinth.com/v2/project/adventure/version": () => {
          versionCalls++;
          return { body: versionCalls === 1 ? [v1] : [v2, v1] };
        },
      },
    });
    await screen.waitFor("text:Discover Test");
    await screen.press("id:discover");
    await screen.press("id:discover-kind:modpack");
    await screen.waitFor("text:Adventure");
    await screen.press("id:discover-install:adventure");
    await chooseVersion(screen, "v1");
    await screen.waitFor("id:confirm-dialog");
    await screen.press("id:confirm:install");
    await screen.waitFor("id:discover-notice");
    await screen.waitFor("id:discover-update:adventure");
    await screen.press("id:discover-update:adventure");
    await screen.waitFor("id:confirm-dialog");
    await screen.press("id:confirm:install");
    await screen.waitFor("id:discover-error");
    expect(screen.texts()).toContain(
      "新版本需要 Minecraft 1.20.1，与当前实例的 1.21.4 不同，请新建实例",
    );
    expect(await fs.exists(`${instance}/mods/adventure.jar`)).toBe(true);
    expect(JSON.parse(await fs.readFile(`${instance}/creeper-modpack.json`, "utf8")).versionId).toBe("v1");
  } finally {
    await removeTree(root);
  }
});

test("orders versions by Minecraft version and then project version, descending", () => {
  const version = (id: string, gameVersions: string[], versionNumber: string): ModrinthVersion => ({
    id,
    name: id,
    versionNumber,
    versionType: "release",
    gameVersions,
    loaders: ["fabric"],
    published: "2025-01-01T00:00:00Z",
    files: [{ url: "data:,", filename: "a.jar", primary: true, size: 1, hashes: {} }],
    dependencies: [],
  });
  const newest = version("newest-minecraft", ["1.21.5"], "1.0");
  const newestPack = version("newest-pack", ["1.21.4"], "3.0");
  const olderPack = version("older-pack", ["1.21.4"], "2.0");
  const multi = version("multi", ["1.20.1", "1.21.4"], "2.5");
  const none = version("no-minecraft", [], "9.0");
  expect(latestVersions([olderPack, none, newestPack, multi, newest]).map((entry) => entry.id)).toEqual([
    "newest-minecraft",
    "newest-pack",
    "multi",
    "older-pack",
    "no-minecraft",
  ]);
});

test("picks a stable compatible version and refuses an incompatible mod", () => {
  const release = {
    id: "release",
    name: "Stable",
    versionNumber: "1.0",
    versionType: "release",
    gameVersions: ["1.21.4"],
    loaders: ["fabric"],
    published: "2024-01-01T00:00:00Z",
    files: [{ url: "data:,", filename: "a.jar", primary: true, size: 1, hashes: {} }],
    dependencies: [],
  } satisfies ModrinthVersion;
  const beta = {
    ...release,
    id: "beta",
    versionType: "beta",
    published: "2025-01-01T00:00:00Z",
  } satisfies ModrinthVersion;
  expect(pickProjectVersion([beta, release], "mod", "1.21.4", "fabric")?.id).toBe("release");
  expect(pickProjectVersion([{ ...release, id: "other", gameVersions: ["1.20.1"] }], "mod", "1.21.4", "fabric")).toBe(null);
  expect(pickProjectVersion([{ ...release, id: "forge", loaders: ["forge"] }], "mod", "1.21.4", "fabric")).toBe(null);
  expect(pickProjectVersion([{ ...release, id: "quilt", loaders: ["fabric"] }], "mod", "1.21.4", "quilt")?.id).toBe("quilt");
  expect(pickProjectVersion([{ ...release, id: "pack", gameVersions: [] }], "resourcepack", "1.21.4", "fabric")?.id).toBe(
    "pack",
  );
  const packJar = { ...release, id: "pack-jar", loaders: ["fabric"] };
  const packZip = {
    ...release,
    id: "pack-zip",
    loaders: ["datapack"],
    files: [{ url: "data:,", filename: "pack.zip", primary: true, size: 1, hashes: {} }],
  } satisfies ModrinthVersion;
  expect(pickProjectVersion([packJar, packZip], "datapack", "1.21.4", null)?.id).toBe("pack-zip");
});
