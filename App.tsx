import { computed, effect, mount, resource, signal, Storage, Text, token, View, type ScrollRef, type Signal } from "nsh";
import { AlertDialog, type AlertDialogResult } from "nsh/base";
import process, { type ChildProcess } from "process";
import {
  accountKey,
  NAME_LIMIT,
  parseAccounts,
  savedAccountKey,
  type Account,
  type MicrosoftAccount,
  type OfflineAccount,
} from "./accounts";
import { completeDeviceCode, refreshMicrosoft, startDeviceCode, type MicrosoftSession } from "./auth";
import {
  addPlayTime,
  clampHeapMb,
  compareInstances,
  DEFAULT_GAME_ROOT,
  DEFAULT_WINDOW,
  defaultHeapMb,
  discoverInstances,
  formatMemoryMb,
  heapMaxMb,
  isGameRoot,
  normalizeGameDir,
  parseWindowPx,
  planLaunch,
  playerUuid,
  removeInstance,
  renameInstance,
  systemMemoryMb,
  validateInstance,
  type Instance,
  type LaunchAccount,
  type LaunchWindow,
} from "./minecraft";
import { DiscoverPage } from "./pages/discover";
import { InstallPage } from "./pages/install";
import { MainContent } from "./pages/launch";
import { ModsPage } from "./pages/mods";
import { SettingsPage, type MicrosoftLogin } from "./pages/settings";
import { Sidebar } from "./sidebar";
import { CreeperFace, message, type Status } from "./ui";

const USERNAME_KEY = "creeper.username";
const MEMORY_KEY = "creeper.memoryMb";
const WINDOW_WIDTH_KEY = "creeper.windowWidth";
const WINDOW_HEIGHT_KEY = "creeper.windowHeight";
const FULLSCREEN_KEY = "creeper.fullscreen";
const GAME_DIRS_KEY = "creeper.gameDirs";
const ACCOUNTS_KEY = "creeper.accounts";
const ACCOUNT_KEY = "creeper.account";

/** A saved heap in MB, or `null` when it was never chosen. */
function storedHeap(value: string | null): number | null {
  if (value === null) return null;
  const mb = Number.parseInt(value, 10);
  return Number.isSafeInteger(mb) && mb > 0 ? mb : null;
}

/** The saved game roots; SJMCL's own root until the user chooses others. */
function storedGameDirs(value: string | null): string[] {
  if (value === null) return [DEFAULT_GAME_ROOT];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [DEFAULT_GAME_ROOT];
    const dirs = parsed
      .filter((entry): entry is string => typeof entry === "string")
      .map(normalizeGameDir)
      .filter((entry) => entry !== "");
    return [...new Set(dirs)];
  } catch {
    return [DEFAULT_GAME_ROOT];
  }
}

interface BootData {
  instances: Instance[];
  gameDirs: string[];
  accounts: Account[];
  accountKey: string | null;
  memoryMb: number | null;
  window: LaunchWindow | null;
  totalMb: number | null;
}

function App() {
  const selected = signal(0);
  const accounts = signal<Account[]>([]);
  const chosenAccountKey = signal<string | null>(null);
  const microsoftLogin = signal<MicrosoftLogin | null>(null);
  const status = signal<Status>("idle");
  const logs = signal<string[]>([]);
  const settingsOpen = signal(false);
  const modsOpen = signal(false);
  const modsNotice = signal<string | null>(null);
  const modsProblem = signal<string | null>(null);
  const discoverOpen = signal(false);
  const installOpen = signal(false);
  const deleting = signal(false);
  const pendingSelectFolder = signal<string | null>(null);
  const chosenMemory = signal<number | null>(null);
  const chosenWindow = signal<LaunchWindow | null>(null);
  const boot = resource(async (): Promise<BootData> => {
    const [storedName, storedAccountsValue, storedAccount, memory, storedDirs, totalMb, storedWidth, storedHeight, storedFullscreen] =
      await Promise.all([
        Storage.getItem(USERNAME_KEY).catch(() => null),
        Storage.getItem(ACCOUNTS_KEY).catch(() => null),
        Storage.getItem(ACCOUNT_KEY).catch(() => null),
        Storage.getItem(MEMORY_KEY).catch(() => null),
        Storage.getItem(GAME_DIRS_KEY).catch(() => null),
        systemMemoryMb().catch(() => null),
        Storage.getItem(WINDOW_WIDTH_KEY).catch(() => null),
        Storage.getItem(WINDOW_HEIGHT_KEY).catch(() => null),
        Storage.getItem(FULLSCREEN_KEY).catch(() => null),
      ]);
    const gameDirs = storedGameDirs(storedDirs);
    const instances = await discoverInstances(gameDirs);
    // Until accounts are saved: the old player name, else the first profile.
    const saved = parseAccounts(storedAccountsValue);
    const seeded = storedName?.trim().slice(0, NAME_LIMIT) || instances[0]?.players[0]?.name || "";
    const accountList: Account[] = saved ?? (seeded === "" ? [] : [{ kind: "offline", name: seeded }]);
    const storedWindow =
      storedWidth === null && storedHeight === null && storedFullscreen === null
        ? null
        : {
            width: parseWindowPx(storedWidth, DEFAULT_WINDOW.width),
            height: parseWindowPx(storedHeight, DEFAULT_WINDOW.height),
            fullscreen: storedFullscreen === "true",
          };
    return {
      instances,
      gameDirs,
      accounts: accountList,
      accountKey: savedAccountKey(accountList, storedAccount),
      memoryMb: storedHeap(memory),
      window: storedWindow,
      totalMb,
    };
  });

  // A refetch, after installing something, hides `boot()` while it loads; the
  // page keeps the last data so the instance and its page stay mounted.
  let settledBoot: BootData | null = null;
  const bootData = computed(() => boot() ?? settledBoot);
  const instances = computed(() => bootData()?.instances ?? []);
  const gameDirs = computed(() => bootData()?.gameDirs ?? [DEFAULT_GAME_ROOT]);
  const instance = computed(() => instances()[selected()] ?? null);
  const selectedAccountKey = computed(() => {
    const list = accounts();
    const chosen = chosenAccountKey();
    if (chosen !== null && list.some((entry) => accountKey(entry) === chosen)) return chosen;
    return list[0] ? accountKey(list[0]) : "";
  });
  const account = computed(() => accounts().find((entry) => accountKey(entry) === selectedAccountKey()) ?? null);
  const totalMemoryMb = computed(() => bootData()?.totalMb ?? null);
  const memoryMax = computed(() => heapMaxMb(totalMemoryMb()));
  const memoryDefault = computed(() => defaultHeapMb(totalMemoryMb()));
  // Nothing chosen yet: follow this machine, and the saved choice once loaded.
  const memory = computed(() => clampHeapMb(chosenMemory() ?? memoryDefault(), totalMemoryMb()));
  const memoryIsDefault = computed(() => chosenMemory() === null);
  const window = computed(() => chosenWindow() ?? DEFAULT_WINDOW);
  const loading = computed(() => boot.state() === "unresolved" || boot.state() === "pending");
  const error = computed(() => {
    const problem = boot.error();
    return problem === undefined ? null : message(problem);
  });
  const busy = computed(() => status() === "starting" || status() === "running");
  const canLaunch = computed(() => !busy() && instance() !== null && account() !== null);

  let child: ChildProcess | null = null;
  let logScroll: ScrollRef | undefined;

  function push(line: string) {
    logs.update((previous) => [...previous, line].slice(-500));
    setTimeout(() => logScroll?.scrollToEnd({ animated: false }), 0);
  }

  let bootSettingsApplied = false;
  effect(() => {
    const list = instances();
    if (selected() >= list.length) selected.set(Math.max(0, list.length - 1));
  });

  let discoverWasOpen = false;
  effect(() => {
    const open = discoverOpen();
    // Leaving the page: its installs changed the instance's mod count.
    if (discoverWasOpen && !open) boot.refetch();
    discoverWasOpen = open;
  });

  effect(() => {
    const folder = pendingSelectFolder();
    if (folder === null) return;
    const index = instances().findIndex((entry) => entry.folder === folder);
    if (index < 0) return;
    pendingSelectFolder.set(null);
    selected.set(index);
  });

  effect(() => {
    if (settingsOpen()) installOpen.set(false);
  });

  effect(() => {
    const data = boot();
    if (!data) return;
    settledBoot = data;
    // Once, so edits to accounts and settings are not overwritten by the load.
    if (!bootSettingsApplied) {
      bootSettingsApplied = true;
      accounts.set(data.accounts);
      chosenAccountKey.set(data.accountKey);
      if (data.memoryMb !== null) chosenMemory.set(data.memoryMb);
      if (data.window !== null) chosenWindow.set(data.window);
    }
  });

  function setMemory(mb: number) {
    chosenMemory.set(clampHeapMb(mb, totalMemoryMb()));
  }

  function commitMemory() {
    Storage.setItem(MEMORY_KEY, String(memory())).catch(() => undefined);
  }

  function resetMemory() {
    chosenMemory.set(null);
    Storage.removeItem(MEMORY_KEY).catch(() => undefined);
  }

  function setWindow(next: LaunchWindow) {
    chosenWindow.set(next);
    Storage.setItem(WINDOW_WIDTH_KEY, String(next.width)).catch(() => undefined);
    Storage.setItem(WINDOW_HEIGHT_KEY, String(next.height)).catch(() => undefined);
    Storage.setItem(FULLSCREEN_KEY, String(next.fullscreen)).catch(() => undefined);
  }

  async function addGameDir(path: string): Promise<string | null> {
    const dir = normalizeGameDir(path);
    if (dir === "") return "请输入游戏目录";
    const data = bootData();
    if (!data) return "正在读取游戏目录，请稍候";
    if (data.gameDirs.includes(dir)) return "该目录已在列表中";
    if (!(await isGameRoot(dir))) return "该目录下没有 versions 文件夹";
    const dirs = [...new Set([...data.gameDirs, dir])];
    Storage.setItem(GAME_DIRS_KEY, JSON.stringify(dirs)).catch(() => undefined);
    boot.refetch();
    return null;
  }

  function removeGameDir(dir: string) {
    const data = bootData();
    if (!data) return;
    const dirs = data.gameDirs.filter((entry) => entry !== dir);
    Storage.setItem(GAME_DIRS_KEY, JSON.stringify(dirs)).catch(() => undefined);
    boot.refetch();
  }

  function saveAccounts(next: Account[]) {
    accounts.set(next);
    Storage.setItem(ACCOUNTS_KEY, JSON.stringify(next)).catch(() => undefined);
  }

  function selectAccount(key: string) {
    chosenAccountKey.set(key);
    Storage.setItem(ACCOUNT_KEY, key).catch(() => undefined);
  }

  function addAccount(name: string): string | null {
    const trimmed = name.trim().slice(0, NAME_LIMIT);
    if (trimmed === "") return "请输入玩家名";
    if (!bootData()) return "正在读取账号，请稍候";
    if (accounts().some((entry) => entry.name.toLowerCase() === trimmed.toLowerCase())) return "该账号已存在";
    const entry: OfflineAccount = { kind: "offline", name: trimmed };
    saveAccounts([...accounts(), entry]);
    if (selectedAccountKey() === "") selectAccount(accountKey(entry));
    return null;
  }

  function removeAccount(key: string) {
    if (!bootData()) return;
    saveAccounts(accounts().filter((entry) => accountKey(entry) !== key));
    if (chosenAccountKey() === key) {
      chosenAccountKey.set(null);
      Storage.removeItem(ACCOUNT_KEY).catch(() => undefined);
    }
  }

  function saveMicrosoft(session: MicrosoftSession): string {
    const entry: MicrosoftAccount = { kind: "microsoft", ...session };
    const list = accounts();
    const existing = list.findIndex(
      (candidate) => candidate.kind === "microsoft" && candidate.uuid.toLowerCase() === session.uuid.toLowerCase(),
    );
    saveAccounts(existing < 0 ? [...list, entry] : list.map((candidate, index) => (index === existing ? entry : candidate)));
    return accountKey(entry);
  }

  let microsoftTicket = 0;

  async function addMicrosoftAccount() {
    const ticket = ++microsoftTicket;
    microsoftLogin.set({ state: "starting" });
    try {
      const code = await startDeviceCode();
      if (ticket !== microsoftTicket) return;
      microsoftLogin.set({ state: "waiting", code });
      const session = await completeDeviceCode(code, () => ticket !== microsoftTicket);
      if (ticket !== microsoftTicket) return;
      selectAccount(saveMicrosoft(session));
      microsoftLogin.set(null);
    } catch (problem) {
      if (ticket !== microsoftTicket) return;
      microsoftLogin.set({ state: "failed", message: message(problem) });
    }
  }

  function cancelMicrosoftLogin() {
    microsoftTicket++;
    microsoftLogin.set(null);
  }

  function select(index: number) {
    selected.set(index);
    settingsOpen.set(false);
    modsOpen.set(false);
    discoverOpen.set(false);
    installOpen.set(false);
  }

  function stop() {
    if (!child) return;
    push("正在结束游戏进程…");
    child.kill();
  }

  async function renameGame(game: Instance, name: string): Promise<string | null> {
    if (busy() || deleting()) return "游戏运行时无法重命名实例";
    try {
      const renamed = await renameInstance(game, name);
      pendingSelectFolder.set(renamed.folder);
      boot.refetch();
      return null;
    } catch (problem) {
      return message(problem);
    }
  }

  async function deleteGame(game: Instance) {
    if (busy() || deleting()) return;
    let answer: AlertDialogResult;
    try {
      answer = await AlertDialog.show({
        title: "删除游戏实例",
        description: `将永久删除实例 ${game.name} 的整个游戏目录，包括其中的世界、模组和设置。\n${game.path}`,
        actions: [
          { id: "cancel", label: "取消", role: "cancel" },
          { id: "delete", label: "删除", role: "destructive" },
        ],
      });
    } catch (problem) {
      push(`删除失败：${message(problem)}`);
      return;
    }
    if (answer.action !== "delete") return;
    deleting.set(true);
    try {
      await removeInstance(game);
      logs.set([]);
      status.set("idle");
      boot.refetch();
    } catch (problem) {
      await AlertDialog.show({
        title: "删除失败",
        description: message(problem),
        actions: [{ id: "ok", label: "好", role: "cancel" }],
      }).catch(() => undefined);
    } finally {
      deleting.set(false);
    }
  }

  async function launch() {
    if (!canLaunch()) return;
    const game = instance();
    if (!game) return;
    const current = account();
    if (!current) return;
    logs.set([]);
    status.set("starting");
    push(`准备启动 ${game.name}`);
    push(
      `Java ${game.javaMajor} · 内存 ${formatMemoryMb(memory())} · 窗口 ${window().width}×${window().height}${window().fullscreen ? " 全屏" : ""} · 实例 ${game.folder}`,
    );
    try {
      const missing = await validateInstance(game);
      if (missing.length > 0) {
        throw new Error(`缺少 ${missing.length} 个文件：${missing.slice(0, 3).join("、")}${missing.length > 3 ? " 等" : ""}`);
      }
      let launchAccount: LaunchAccount;
      if (current.kind === "offline") {
        const uuid = await playerUuid(game, current.name);
        push(`玩家 ${current.name}（离线）· UUID ${uuid}`);
        launchAccount = { name: current.name, uuid, accessToken: "0", userType: "legacy" };
      } else {
        let session = current;
        if (session.expiresAt <= Date.now() + 60_000) {
          push(`正在刷新微软账号 ${session.name} 的登录…`);
          const refreshed = await refreshMicrosoft(session.refreshToken);
          saveMicrosoft(refreshed);
          session = { ...session, ...refreshed };
        }
        push(`玩家 ${session.name}（微软）· UUID ${session.uuid}`);
        launchAccount = {
          name: session.name,
          uuid: session.uuid,
          accessToken: session.accessToken,
          userType: "msa",
          xuid: session.xuid,
        };
      }
      const args = planLaunch(game, { account: launchAccount, memoryMb: memory(), window: window() });
      push(`已找到 ${game.jars.length} 个库文件和客户端 jar`);
      push("启动 Java 进程…");
      const startedAt = Date.now();
      const running = process.spawn("java", args, { lines: true, cwd: game.path });
      child = running;
      status.set("running");
      running.on("stdout", (line) => push(String(line)));
      running.on("stderr", (line) => push(String(line)));
      running.on("exit", (result) => {
        child = null;
        status.set("exited");
        push(result.code == null ? "游戏进程已退出" : `游戏进程已退出（代码 ${result.code}）`);
        void (async () => {
          try {
            const playTimeMs = await addPlayTime(game, Date.now() - startedAt);
            const data = bootData();
            if (!data) return;
            const shown = data.instances[selected()]?.path;
            const sorted = data.instances
              .map((entry) => (entry.path === game.path ? { ...entry, playTimeMs } : entry))
              .sort(compareInstances);
            boot.mutate({ ...data, instances: sorted });
            // The list reorders by play time; keep the instance the user sees.
            const index = sorted.findIndex((entry) => entry.path === shown);
            if (index >= 0) selected.set(index);
          } catch (problem) {
            push(`保存游玩时长失败：${message(problem)}`);
          }
        })();
      });
    } catch (problem) {
      status.set("failed");
      push(`启动失败：${message(problem)}`);
    }
  }

  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: token("background") }}>
      <Sidebar
        installOpen={installOpen()}
        onInstall={() => {
          settingsOpen.set(false);
          installOpen.set(true);
        }}
        instances={instances()}
        selected={selected()}
        onSelect={select}
        loading={loading()}
        error={error()}
        settingsOpen={settingsOpen()}
        discoverOpen={discoverOpen()}
        onSettings={() => {
          modsOpen.set(false);
          discoverOpen.set(false);
          settingsOpen.set(true);
        }}
        onDiscover={() => {
          settingsOpen.set(false);
          modsOpen.set(false);
          installOpen.set(false);
          discoverOpen.set(true);
        }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        {installOpen() ? (
          <InstallPage
            roots={gameDirs()}
            defaultRoot={Math.max(0, gameDirs().indexOf(instance()?.root ?? ""))}
            onBack={() => installOpen.set(false)}
            onInstalled={(folder) => {
              pendingSelectFolder.set(folder);
              boot.refetch();
            }}
          />
        ) : settingsOpen() ? (
          <SettingsPage
            accounts={accounts()}
            accountKey={selectedAccountKey()}
            onAddAccount={addAccount}
            onRemoveAccount={removeAccount}
            microsoftLogin={microsoftLogin()}
            onMicrosoftLogin={addMicrosoftAccount}
            onMicrosoftCancel={cancelMicrosoftLogin}
            gameDirs={gameDirs()}
            onAddDirectory={addGameDir}
            onRemoveDirectory={removeGameDir}
            memoryMb={memory()}
            memoryDefaultMb={memoryDefault()}
            memoryMaxMb={memoryMax()}
            memoryIsDefault={memoryIsDefault()}
            totalMemoryMb={totalMemoryMb()}
            onMemory={setMemory}
            onMemoryCommit={commitMemory}
            onMemoryReset={resetMemory}
            window={window()}
            onWindow={setWindow}
            onBack={() => settingsOpen.set(false)}
          />
        ) : discoverOpen() ? (
          <DiscoverPage
            instances={instances()}
            roots={gameDirs()}
            defaultIndex={selected()}
            onBack={() => discoverOpen.set(false)}
            onInstalled={(folder) => {
              pendingSelectFolder.set(folder);
              boot.refetch();
            }}
          />
        ) : instance() && modsOpen() ? (
          <ModsPage
            instance={instance()!}
            notice={modsNotice}
            problem={modsProblem}
            onBack={() => {
              modsNotice.set(null);
              modsProblem.set(null);
              modsOpen.set(false);
            }}
            onChanged={() => boot.refetch()}
          />
        ) : instance() ? (
          <MainContent
            instance={instance()!}
            accounts={accounts()}
            accountKey={selectedAccountKey()}
            onAccount={selectAccount}
            onManageAccounts={() => {
              modsOpen.set(false);
              settingsOpen.set(true);
            }}
            onManageMods={() => {
              discoverOpen.set(false);
              modsNotice.set(null);
              modsProblem.set(null);
              modsOpen.set(true);
            }}
            memoryMb={memory()}
            window={window()}
            status={status()}
            canLaunch={canLaunch()}
            canDelete={!busy() && !deleting()}
            deleting={deleting()}
            onDelete={() => void deleteGame(instance()!)}
            onRename={(name) => renameGame(instance()!, name)}
            logs={logs()}
            onLaunch={launch}
            onStop={stop}
            onClear={() => logs.set([])}
            onLogRef={(node) => (logScroll = node)}
          />
        ) : (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
            <CreeperFace size={56} />
            <Text style={{ fontSize: 17, fontWeight: 600, color: token("foreground") }}>
              {error() ? "读取实例失败" : loading() ? "正在读取 SJMCL 实例…" : "没有可用的实例"}
            </Text>
            <Text style={{ fontSize: 12, color: token("muted-foreground") }}>{error() ?? "/Library/Application Support/SJMCL/minecraft/versions"}</Text>
            <View
              testID="install-empty"
              role="button"
              accessibilityLabel="安装游戏实例"
              onPress={() => installOpen.set(true)}
              hoverStyle={{ backgroundColor: token("ring") }}
              style={{
                height: 38,
                paddingHorizontal: 18,
                borderRadius: 9,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: token("primary"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>安装游戏实例</Text>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

mount(App);
