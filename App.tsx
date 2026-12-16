import { computed, effect, mount, resource, signal, Text, token, View, type ScrollRef } from "nsh";
import { AlertDialog, type AlertDialogResult } from "nsh/base";
import { Application, Window } from "nsh/desktop";
import type { ChildProcess } from "process";
import {
  accountKey,
  NAME_LIMIT,
  type Account,
  type MicrosoftAccount,
  type OfflineAccount,
} from "./accounts";
import { startGameProcess } from "./app/launch";
import {
  clearMemory,
  clearSelectedAccount,
  loadBootData,
  persistAccounts,
  persistGameDirs,
  persistMemory,
  persistSelectedAccount,
  persistSkin,
  persistWindow,
  type BootData,
} from "./app/storage";
import { completeDeviceCode, startDeviceCode, type MicrosoftSession } from "./auth";
import {
  addPlayTime,
  clampHeapMb,
  compareInstances,
  DEFAULT_GAME_ROOT,
  DEFAULT_WINDOW,
  defaultHeapMb,
  heapMaxMb,
  isGameRoot,
  normalizeGameDir,
  openFolder,
  removeInstance,
  renameInstance,
  type Instance,
  type LaunchWindow,
} from "./minecraft";
import { DiscoverPage } from "./pages/discover";
import { InstallPage } from "./pages/install";
import { MainContent } from "./pages/launch";
import { ModsPage } from "./pages/mods";
import { SettingsPage, type MicrosoftLogin } from "./pages/settings";
import { Sidebar } from "./sidebar";
import { activeSkin, applySkin, buttonShadow, corner, screenTexture, type Skin } from "./skin";
import { CreeperFace, GrassBlockBackground, message, type Status } from "./ui";

interface InstanceRun {
  status: Status;
  logs: string[];
}

const IDLE_RUN: InstanceRun = { status: "idle", logs: [] };

function App() {
  const selected = signal(0);
  const accounts = signal<Account[]>([]);
  const chosenAccountKey = signal<string | null>(null);
  const microsoftLogin = signal<MicrosoftLogin | null>(null);
  const runs = signal<Record<string, InstanceRun>>({});
  const settingsOpen = signal(false);
  const modsOpen = signal(false);
  const modsNotice = signal<string | null>(null);
  const modsProblem = signal<string | null>(null);
  const discoverOpen = signal(false);
  const installOpen = signal(false);
  const deleting = signal<string | null>(null);
  const pendingSelectFolder = signal<string | null>(null);
  const chosenMemory = signal<number | null>(null);
  const chosenWindow = signal<LaunchWindow | null>(null);
  const boot = resource(loadBootData);
  const windowOpen = signal(true);

  // A refetch, after installing something, hides `boot()` while it loads; the
  // page keeps the last data so the instance and its page stay mounted.
  let settledBoot: BootData | null = null;
  const bootData = computed(() => boot() ?? settledBoot);
  const instances = computed(() => bootData()?.instances ?? []);
  const gameDirs = computed(() => bootData()?.gameDirs ?? [DEFAULT_GAME_ROOT]);
  const instance = computed(() => instances()[selected()] ?? null);
  const currentRun = computed<InstanceRun>(() => {
    const game = instance();
    return (game ? runs()[game.path] : undefined) ?? IDLE_RUN;
  });
  const status = computed(() => currentRun().status);
  const logs = computed(() => currentRun().logs);
  const currentDeleting = computed(() => {
    const game = instance();
    return game !== null && deleting() === game.path;
  });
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
  const busy = computed(() => {
    const game = instance();
    if (!game) return false;
    const state = runs()[game.path]?.status;
    return state === "starting" || state === "running";
  });
  const canLaunch = computed(() => !busy() && instance() !== null && account() !== null);

  const children = new Map<string, ChildProcess>();
  let logScroll: ScrollRef | undefined;

  function busyOf(game: Instance): boolean {
    const state = runs()[game.path]?.status;
    return state === "starting" || state === "running";
  }

  function updateRun(path: string, change: (previous: InstanceRun) => InstanceRun) {
    runs.update((previous) => ({ ...previous, [path]: change(previous[path] ?? IDLE_RUN) }));
  }

  function setStatus(path: string, next: Status) {
    updateRun(path, (previous) => ({ ...previous, status: next }));
  }

  function push(path: string, line: string) {
    updateRun(path, (previous) => ({ ...previous, logs: [...previous.logs, line].slice(-500) }));
    if (instance()?.path === path) setTimeout(() => logScroll?.scrollToEnd({ animated: false }), 0);
  }

  effect(() => {
    return Application.on("reopen", () => {
      windowOpen.set(true);
      Window.get("main")?.focus();
    });
  });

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

  // Switching instances shows that instance's own log, scrolled to its end.
  effect(() => {
    if (!instance()) return;
    setTimeout(() => logScroll?.scrollToEnd({ animated: false }), 0);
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
      applySkin(data.skin);
    }
  });

  function setMemory(mb: number) {
    chosenMemory.set(clampHeapMb(mb, totalMemoryMb()));
  }

  function commitMemory() {
    persistMemory(memory());
  }

  function resetMemory() {
    chosenMemory.set(null);
    clearMemory();
  }

  function setWindow(next: LaunchWindow) {
    chosenWindow.set(next);
    persistWindow(next);
  }

  function setSkin(next: Skin) {
    applySkin(next);
    persistSkin(next);
  }

  async function addGameDir(path: string): Promise<string | null> {
    const dir = normalizeGameDir(path);
    if (dir === "") return "请输入游戏目录";
    const data = bootData();
    if (!data) return "正在读取游戏目录，请稍候";
    if (data.gameDirs.includes(dir)) return "该目录已在列表中";
    if (!(await isGameRoot(dir))) return "该目录下没有 versions 文件夹";
    const dirs = [...new Set([...data.gameDirs, dir])];
    persistGameDirs(dirs);
    boot.refetch();
    return null;
  }

  function removeGameDir(dir: string) {
    const data = bootData();
    if (!data) return;
    const dirs = data.gameDirs.filter((entry) => entry !== dir);
    persistGameDirs(dirs);
    boot.refetch();
  }

  function saveAccounts(next: Account[]) {
    accounts.set(next);
    persistAccounts(next);
  }

  function selectAccount(key: string) {
    chosenAccountKey.set(key);
    persistSelectedAccount(key);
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
      clearSelectedAccount();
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
    const game = instance();
    if (!game) return;
    const child = children.get(game.path);
    if (!child) return;
    push(game.path, "正在结束游戏进程…");
    child.kill();
  }

  async function renameGame(game: Instance, name: string): Promise<string | null> {
    if (busyOf(game) || deleting() !== null) return "游戏运行时无法重命名实例";
    try {
      const renamed = await renameInstance(game, name);
      runs.update((previous) => {
        const run = previous[game.path];
        if (!run) return previous;
        const next = { ...previous };
        delete next[game.path];
        next[renamed.path] = run;
        return next;
      });
      pendingSelectFolder.set(renamed.folder);
      boot.refetch();
      return null;
    } catch (problem) {
      return message(problem);
    }
  }

  async function deleteGame(game: Instance) {
    if (busyOf(game) || deleting() !== null) return;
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
      push(game.path, `删除失败：${message(problem)}`);
      return;
    }
    if (answer.action !== "delete") return;
    deleting.set(game.path);
    try {
      await removeInstance(game);
      runs.update((previous) => {
        if (!(game.path in previous)) return previous;
        const next = { ...previous };
        delete next[game.path];
        return next;
      });
      boot.refetch();
    } catch (problem) {
      await AlertDialog.show({
        title: "删除失败",
        description: message(problem),
        actions: [{ id: "ok", label: "好", role: "cancel" }],
      }).catch(() => undefined);
    } finally {
      deleting.set(null);
    }
  }

  async function openInstanceDirectory(game: Instance) {
    try {
      await openFolder(game.path);
    } catch (problem) {
      await AlertDialog.show({
        title: "无法打开目录",
        description: message(problem),
        actions: [{ id: "ok", label: "好", role: "cancel" }],
      }).catch(() => undefined);
    }
  }

  async function launch() {
    if (!canLaunch()) return;
    const game = instance();
    if (!game) return;
    const current = account();
    if (!current) return;
    const path = game.path;
    updateRun(path, () => ({ status: "starting", logs: [] }));
    try {
      await startGameProcess({
        game,
        account: current,
        memoryMb: memory(),
        window: window(),
        onLog: (line) => push(path, line),
        onSaveMicrosoft: (refreshed) => saveMicrosoft(refreshed),
        onStarted: (running) => {
          children.set(path, running);
          setStatus(path, "running");
        },
        onExit: (code, startedAt) => {
          children.delete(path);
          setStatus(path, "exited");
          push(path, code == null ? "游戏进程已退出" : `游戏进程已退出（代码 ${code}）`);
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
              push(path, `保存游玩时长失败：${message(problem)}`);
            }
          })();
        },
      });
    } catch (problem) {
      setStatus(path, "failed");
      push(path, `启动失败：${message(problem)}`);
    }
  }

  return (
    <Window
      id="main"
      open={windowOpen()}
      onOpenChange={(event) => {
        if (!event.open) windowOpen.set(false);
      }}
      title="Creeper"
      defaultSize={{ width: 1160, height: 800 }}
      defaultPosition="center"
      titleBar={{ style: "default" }}
    >
      <View
        style={{
          flex: 1,
          flexDirection: "row",
        backgroundColor: token("background"),
        backgroundImage: screenTexture(),
        position: "relative",
        overflow: "hidden",
      }}
    >
      {activeSkin() === "jolicraft" ? <GrassBlockBackground /> : null}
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
      <View style={{ flex: 1, minWidth: 0, position: "relative", zIndex: 1 }}>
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
            skin={activeSkin()}
            onSkin={setSkin}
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
            onOpenDirectory={() => void openInstanceDirectory(instance()!)}
            memoryMb={memory()}
            window={window()}
            status={status()}
            canLaunch={canLaunch()}
            canDelete={!busy() && deleting() === null}
            deleting={currentDeleting()}
            onDelete={() => void deleteGame(instance()!)}
            onRename={(name) => renameGame(instance()!, name)}
            logs={logs()}
            onLaunch={launch}
            onStop={stop}
            onClear={() => {
              const game = instance();
              if (game) updateRun(game.path, (previous) => ({ ...previous, logs: [] }));
            }}
            onLogRef={(node) => (logScroll = node)}
          />
        ) : (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
            <CreeperFace size={56} />
            <Text style={{ fontSize: 17, fontWeight: 600, color: token("foreground") }}>
              {error() ? "读取实例失败" : loading() ? "正在读取游戏实例…" : "没有可用的实例"}
            </Text>
            <Text style={{ fontSize: 12, color: token("muted-foreground") }}>{error() ?? `${DEFAULT_GAME_ROOT}/versions`}</Text>
            <View
              testID="install-empty"
              role="button"
              accessibilityLabel="安装游戏实例"
              onPress={() => installOpen.set(true)}
              hoverStyle={{ backgroundColor: token("ring") }}
              style={{
                height: 38,
                paddingHorizontal: 18,
                borderRadius: corner(9),
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: token("primary"),
                boxShadow: buttonShadow(),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>安装游戏实例</Text>
            </View>
          </View>
        )}
      </View>
    </View>
    </Window>
  );
}

mount(App);
