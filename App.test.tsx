import { expect, open, test, type StubResponse } from "nsh/test";
import {
  clampHeapMb,
  DEFAULT_GAME_ROOT,
  defaultHeapMb,
  discoverInstances,
  formatMemoryMb,
  MIN_HEAP_MB,
  offlineUuid,
  planLaunch,
  systemMemoryMb,
  validateInstance,
} from "./minecraft";

async function app() {
  return open("./App.tsx", { platform: "macos", width: 1160, height: 800 });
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
  const instances = await discoverInstances();
  expect(instances.length).toBeGreaterThan(1);
  const instance = instances.find((entry) => entry.folder === "Fabulously Optimized")!;
  expect(instance).toBeDefined();
  expect(await validateInstance(instance)).toEqual([]);
  expect(offlineUuid("Steve")).toBe("5627dd98-e6be-3c21-b8a8-e92344183641");

  const uuid = offlineUuid("Steve");
  const args = planLaunch(instance, { account: { name: "Steve", uuid, accessToken: "0", userType: "legacy" }, memoryMb: 4096 });
  expect(args).toContain("-Xmx4096m");
  expect(
    planLaunch(instance, { account: { name: "Steve", uuid, accessToken: "0", userType: "legacy" }, memoryMb: 6144 }),
  ).toContain("-Xmx6144m");
  const msa = planLaunch(instance, {
    account: { name: "Alex", uuid, accessToken: "mc-token", userType: "msa", xuid: "123" },
    memoryMb: 4096,
  });
  expect(msa[msa.indexOf("--accessToken") + 1]).toBe("mc-token");
  expect(msa[msa.indexOf("--xuid") + 1]).toBe("123");
  expect(msa[msa.indexOf("--clientId") + 1]).toBe("");
  expect(args).toContain("-XstartOnFirstThread");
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
  expect(await discoverInstances([DEFAULT_GAME_ROOT, `${DEFAULT_GAME_ROOT}/`])).toHaveLength(instances.length);
  expect(await discoverInstances(["/definitely/not/a/game"])).toEqual([]);
});

test("searches every saved game directory", async () => {
  const screen = await open("./App.tsx", {
    platform: "macos",
    width: 1160,
    height: 800,
    storage: { "creeper.gameDirs": JSON.stringify([DEFAULT_GAME_ROOT, "/nope"]) },
  });
  await screen.waitFor("text:Fabulously Optimized");
  await screen.press("id:settings");
  await screen.waitFor("id:settings-scroll");
  await screen.scroll("id:settings-scroll", 500);
  await screen.waitFor("id:game-dir");
  expect(screen.texts()).toContain(DEFAULT_GAME_ROOT);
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
  const screen = await app();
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
  await screen.type("id:game-dir", DEFAULT_GAME_ROOT);
  await screen.press("id:game-dir-add");
  await screen.waitUntil(() => screen.storage()["creeper.gameDirs"] === JSON.stringify([DEFAULT_GAME_ROOT]));
  await screen.press("id:settings-back");
  await screen.waitFor("text:Fabulously Optimized");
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
