import {
  mount,
  computed,
  effect,
  resource,
  Scroll,
  signal,
  Storage,
  Text,
  token,
  View,
  type ScrollRef,
} from "nsh";
import { Input, Slider } from "nsh/base";
import process from "process";
import {
  fetchVersionManifest,
  installGame,
  instanceNameProblem,
  type MinecraftVersion,
} from "./install";
import {
  clampHeapMb,
  DEFAULT_GAME_ROOT,
  defaultHeapMb,
  discoverInstances,
  formatMemoryMb,
  formatPlayTime,
  heapMaxMb,
  HEAP_STEP_MB,
  isGameRoot,
  MIN_HEAP_MB,
  normalizeGameDir,
  planLaunch,
  playerUuid,
  systemMemoryMb,
  validateInstance,
  type Instance,
} from "./minecraft";

const USERNAME_KEY = "creeper.username";
const MEMORY_KEY = "creeper.memoryMb";
const GAME_DIRS_KEY = "creeper.gameDirs";
const ACCOUNTS_KEY = "creeper.accounts";
const ACCOUNT_KEY = "creeper.account";
const NAME_LIMIT = 16;

/** A saved heap in MB, or `null` when it was never chosen. */
function storedHeap(value: string | null): number | null {
  if (value === null) return null;
  const mb = Number.parseInt(value, 10);
  return Number.isSafeInteger(mb) && mb > 0 ? mb : null;
}

/** Saved accounts, or `null` when none were saved yet (seed from the instance). */
function storedAccounts(value: string | null): string[] | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const names: string[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "string") continue;
      const name = entry.trim().slice(0, NAME_LIMIT);
      if (name !== "" && !names.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
        names.push(name);
      }
    }
    return names;
  } catch {
    return [];
  }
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

type Status = "idle" | "starting" | "running" | "exited" | "failed";
type Child = ReturnType<typeof process.spawn>;

const STATUS: Record<Status, { label: string; color: "muted" | "primary" | "danger" }> = {
  idle: { label: "就绪", color: "muted" },
  starting: { label: "启动中", color: "primary" },
  running: { label: "运行中", color: "primary" },
  exited: { label: "已退出", color: "muted" },
  failed: { label: "启动失败", color: "danger" },
};

/** A creeper's face, drawn as pixels from the theme's primary. */
function CreeperFace(props: { size?: number }) {
  const size = computed(() => props.size ?? 32);
  const cell = computed(() => size() / 8);
  return (
    <View
      style={{
        width: size(),
        height: size(),
        borderRadius: size() * 0.22,
        overflow: "hidden",
        backgroundColor: token("primary"),
      }}
    >
      {Array.from({ length: 8 }, (_, y) => (
        <View style={{ flexDirection: "row", height: cell() }}>
          {Array.from({ length: 8 }, (_, x) => {
            const eye = y >= 2 && y <= 3 && ((x >= 1 && x <= 2) || (x >= 5 && x <= 6));
            const mouth = y >= 4 && y <= 5 && x >= 3 && x <= 4;
            return eye || mouth ? (
              <View style={{ width: cell(), height: cell(), backgroundColor: "#12200f" }} />
            ) : (
              <View style={{ width: cell(), height: cell() }} />
            );
          })}
        </View>
      ))}
    </View>
  );
}

function Badge(props: { children: string }) {
  return (
    <View
      style={{
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: token("secondary"),
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: 600, color: token("secondary-foreground") }}>{props.children}</Text>
    </View>
  );
}

function Dot(props: { color: string }) {
  return <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: props.color }} />;
}

function InstanceRow(props: {
  instance: Instance;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <View
      testID={`instance:${props.instance.folder}`}
      role="button"
      accessibilityLabel={`实例 ${props.instance.name}`}
      accessibilityState={{ selected: props.active }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token("sidebar-accent") }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 11,
        paddingVertical: 11,
        paddingHorizontal: 14,
        marginHorizontal: 8,
        borderRadius: 10,
        backgroundColor: props.active ? token("sidebar-accent") : "transparent",
      }}
    >
      <CreeperFace size={props.active ? 28 : 24} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: token("sidebar-accent-foreground"),
          }}
        >
          {props.instance.name}
        </Text>
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
          {`${props.instance.gameVersion} · ${props.instance.mods} 个模组`}
        </Text>
      </View>
      {props.active ? <View style={{ width: 3, height: 16, borderRadius: 2, backgroundColor: token("primary") }} /> : null}
    </View>
  );
}

function Sidebar(props: {
  instances: Instance[];
  selected: number;
  onSelect: (index: number) => void;
  loading: boolean;
  error: string | null;
  settingsOpen: boolean;
  installOpen: boolean;
  onSettings: () => void;
  onInstall: () => void;
}) {
  return (
    <View
      style={{
        width: 252,
        backgroundColor: token("sidebar"),
        borderRightWidth: 1,
        borderColor: token("sidebar-border"),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 18 }}>
        <CreeperFace size={30} />
        <View style={{ gap: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>Creeper</Text>
          <Text style={{ fontSize: 10, fontWeight: 600, color: token("muted-foreground") }}>MINECRAFT LAUNCHER</Text>
        </View>
      </View>
      <View style={{ height: 1, backgroundColor: token("sidebar-border") }} />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingTop: 18, paddingBottom: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 700, color: token("muted-foreground") }}>实例</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{props.instances.length > 0 ? `${props.instances.length}` : ""}</Text>
          <View
            testID="install"
            role="button"
            accessibilityLabel="安装游戏实例"
            accessibilityState={{ selected: props.installOpen }}
            onPress={props.onInstall}
            hoverStyle={{ backgroundColor: token("sidebar-accent") }}
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: props.installOpen ? token("secondary") : "transparent",
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: 700, color: token("primary") }}>+</Text>
          </View>
        </View>
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ paddingBottom: 10, gap: 1 }}>
        {props.loading ? (
          <Text style={{ paddingHorizontal: 18, paddingVertical: 12, fontSize: 12, color: token("muted-foreground") }}>正在读取实例…</Text>
        ) : props.error ? (
          <Text style={{ paddingHorizontal: 18, paddingVertical: 12, fontSize: 12, color: token("destructive") }}>{props.error}</Text>
        ) : props.instances.length === 0 ? (
          <View style={{ paddingHorizontal: 18, paddingVertical: 12, gap: 8 }}>
            <Text style={{ fontSize: 12, color: token("muted-foreground") }}>未找到游戏实例</Text>
            <View
              testID="install-first"
              role="button"
              accessibilityLabel="安装游戏实例"
              onPress={props.onInstall}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                height: 30,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: token("border"),
                backgroundColor: token("background"),
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>安装游戏实例</Text>
            </View>
          </View>
        ) : (
          props.instances.map((instance, index) => (
            <InstanceRow
              instance={instance}
              active={index === props.selected}
              onPress={() => props.onSelect(index)}
            />
          ))
        )}
      </Scroll>
      <View style={{ padding: 8, borderTopWidth: 1, borderColor: token("sidebar-border") }}>
        <View
          testID="settings"
          role="button"
          accessibilityLabel="设置"
          accessibilityState={{ selected: props.settingsOpen }}
          onPress={props.onSettings}
          hoverStyle={{ backgroundColor: token("sidebar-accent") }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingVertical: 10,
            paddingHorizontal: 14,
            borderRadius: 10,
            backgroundColor: props.settingsOpen ? token("sidebar-accent") : "transparent",
          }}
        >
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: 5,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: token("secondary"),
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: token("primary") }} />
          </View>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: token("sidebar-accent-foreground") }}>设置</Text>
          {props.settingsOpen ? <View style={{ width: 3, height: 16, borderRadius: 2, backgroundColor: token("primary") }} /> : null}
        </View>
      </View>
      <View style={{ gap: 4, paddingHorizontal: 16, paddingBottom: 14 }}>
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>只有离线模式</Text>
        <Text style={{ fontSize: 10, color: token("muted-foreground") }}>从多个游戏目录读取 versions、libraries 和 assets</Text>
      </View>
    </View>
  );
}

function StatusPill(props: { status: Status }) {
  const view = computed(() => STATUS[props.status]);
  const color = computed(() =>
    view().color === "primary"
      ? token("primary")
      : view().color === "danger"
        ? token("destructive")
        : token("muted-foreground"),
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: token("secondary") }}>
      <Dot color={color()} />
      <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>{view().label}</Text>
    </View>
  );
}

function LogConsole(props: { lines: string[]; onClear: () => void; ref: (node: ScrollRef | undefined) => void }) {
  return (
    <View style={{ flex: 1, minHeight: 140, borderRadius: 16, borderWidth: 1, borderColor: token("border"), backgroundColor: token("card"), overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 11, borderBottomWidth: 1, borderColor: token("border") }}>
        <Dot color={token("primary")} />
        <Text style={{ fontSize: 12, fontWeight: 600, color: token("foreground") }}>启动日志</Text>
        <View style={{ flex: 1 }} />
        <View onPress={props.onClear} role="button" accessibilityLabel="清空日志" style={{ paddingHorizontal: 6, paddingVertical: 2 }}>
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>清空</Text>
        </View>
      </View>
      <Scroll ref={(node) => props.ref(node)} style={{ flex: 1 }} contentStyle={{ padding: 14, gap: 3 }}>
        <Text style={{ fontSize: 11, lineHeight: 17, fontFamily: "Menlo", color: props.lines.length === 0 ? token("muted-foreground") : token("foreground") }}>
          {props.lines.length === 0 ? "游戏的 stdout 和 stderr 会显示在这里。" : props.lines.join("\n")}
        </Text>
      </Scroll>
    </View>
  );
}

const VERSION_TYPE_LABEL: Record<string, string> = {
  release: "正式版",
  snapshot: "快照",
  old_beta: "旧版 Beta",
  old_alpha: "旧版 Alpha",
};

function InstallPage(props: {
  roots: string[];
  defaultRoot: number;
  onBack: () => void;
  onInstalled: (folder: string) => void;
}) {
  const manifest = resource(async (info) => fetchVersionManifest(info.signal));
  const chosenRoot = signal(props.defaultRoot);
  const chosenVersion = signal<string | null>(null);
  const snapshots = signal(false);
  const draft = signal("");
  const phase = signal<string | null>(null);
  const pending = signal(false);
  const problem = signal<string | null>(null);
  const notice = signal<string | null>(null);

  const versions = computed(() => {
    const list = manifest()?.versions ?? [];
    return snapshots() ? list : list.filter((entry) => entry.type !== "snapshot");
  });
  const version = computed(() => {
    const list = versions();
    return list.find((entry) => entry.id === chosenVersion()) ?? list[0] ?? null;
  });
  const root = computed(() => props.roots[chosenRoot()] ?? props.roots[0] ?? null);
  const loading = computed(() => manifest.state() === "unresolved" || manifest.state() === "pending");

  let seededVersion = "";
  effect(() => {
    const current = version();
    if (!current) return;
    const previous = seededVersion;
    if (draft() === "" || draft() === previous) draft.set(current.id);
    seededVersion = current.id;
  });

  effect(() => {
    const count = props.roots.length;
    if (chosenRoot() >= count) chosenRoot.set(Math.max(0, count - 1));
  });

  function choose(entry: MinecraftVersion) {
    const previous = version()?.id ?? "";
    chosenVersion.set(entry.id);
    if (draft() === "" || draft() === previous) draft.set(entry.id);
    problem.set(null);
    notice.set(null);
  }

  async function start() {
    if (pending()) return;
    const current = version();
    if (!current) {
      problem.set("没有可安装的 Minecraft 版本");
      return;
    }
    const target = root();
    if (!target) {
      problem.set("请先在设置中添加游戏目录");
      return;
    }
    const name = draft().trim() || current.id;
    const invalid = instanceNameProblem(name);
    if (invalid) {
      problem.set(invalid);
      return;
    }
    pending.set(true);
    problem.set(null);
    notice.set(null);
    phase.set("准备安装…");
    try {
      const result = await installGame({
        root: target,
        version: current,
        name,
        onProgress: (progress) =>
          phase.set(progress.total > 0 ? `${progress.label} ${progress.done}/${progress.total}` : progress.label),
      });
      notice.set(`已安装实例 ${result.name}（Minecraft ${result.version}）`);
      phase.set(null);
      props.onInstalled(result.folder);
    } catch (failure) {
      problem.set(message(failure));
      phase.set(null);
    } finally {
      pending.set(false);
    }
  }

  return (
    <View testID="install-page" style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View
          testID="install-back"
          role="button"
          accessibilityLabel="返回实例"
          onPress={props.onBack}
          hoverStyle={{ backgroundColor: token("muted") }}
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("background"),
          }}
        >
          <Text style={{ fontSize: 16, fontWeight: 600, color: token("foreground") }}>←</Text>
        </View>
        <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 25, fontWeight: 700, color: token("foreground") }}>安装游戏实例</Text>
            <Badge>Mojang</Badge>
          </View>
          <Text style={{ fontSize: 11, color: token("muted-foreground"), numberOfLines: 1 }}>
            下载原版客户端、库和资源；已有的库与资源不会重复下载。
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>安装到</Text>
        {props.roots.length === 0 ? (
          <Text style={{ fontSize: 11, color: token("destructive") }}>没有游戏目录，请先在设置中添加。</Text>
        ) : (
          props.roots.map((entry, index) => {
            const current = index === chosenRoot();
            return (
              <View
                testID={`install-root:${index}`}
                role="button"
                accessibilityLabel={`安装到 ${entry}`}
                accessibilityState={{ selected: current }}
                onPress={() => chosenRoot.set(index)}
                hoverStyle={{ backgroundColor: token("muted") }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: current ? token("primary") : token("border"),
                  backgroundColor: current ? token("secondary") : token("background"),
                }}
              >
                <Text style={{ fontSize: 10, fontFamily: "Menlo", color: current ? token("foreground") : token("muted-foreground") }}>
                  {entry}
                </Text>
              </View>
            );
          })
        )}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Input
          testID="install-name"
          accessibilityLabel="实例名称"
          value={draft()}
          placeholder="实例名称"
          maxLength={64}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => draft.set(event.value)}
          onSubmit={() => void start()}
          style={{
            flex: 1,
            height: 40,
            paddingHorizontal: 13,
            fontSize: 13,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: token("input"),
            backgroundColor: token("background"),
            color: token("foreground"),
          }}
        />
        <View
          testID="install-start"
          role="button"
          accessibilityLabel="开始安装"
          accessibilityState={{ disabled: pending() || version() === null }}
          onPress={() => void start()}
          hoverStyle={pending() ? undefined : { backgroundColor: token("ring") }}
          style={{
            height: 40,
            paddingHorizontal: 20,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
            opacity: pending() || version() === null ? 0.45 : 1,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>
            {pending() ? "正在安装…" : "安装"}
          </Text>
        </View>
      </View>

      {problem() ? (
        <Text testID="install-error" style={{ fontSize: 11, color: token("destructive") }}>{problem()}</Text>
      ) : notice() ? (
        <Text testID="install-notice" style={{ fontSize: 11, color: token("primary") }}>{notice()}</Text>
      ) : phase() ? (
        <Text testID="install-progress" style={{ fontSize: 10, color: token("muted-foreground") }}>{phase()}</Text>
      ) : (
        <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
          版本和客户端来自 Mojang；实例创建在所选目录的 versions/ 下。
        </Text>
      )}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>Minecraft 版本</Text>
        <View style={{ flex: 1 }} />
        <View
          testID="install-snapshots"
          role="button"
          accessibilityLabel="显示快照"
          accessibilityState={{ selected: snapshots() }}
          onPress={() => snapshots.update((value) => !value)}
          hoverStyle={{ backgroundColor: token("muted") }}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: snapshots() ? token("primary") : token("border"),
            backgroundColor: snapshots() ? token("secondary") : token("background"),
          }}
        >
          <Text style={{ fontSize: 10, fontWeight: 600, color: snapshots() ? token("foreground") : token("muted-foreground") }}>
            显示快照
          </Text>
        </View>
      </View>

      {loading() ? (
        <Text style={{ fontSize: 12, color: token("muted-foreground") }}>正在获取 Mojang 版本列表…</Text>
      ) : manifest.error() ? (
        <Text testID="install-manifest-error" style={{ fontSize: 12, color: token("destructive") }}>
          {message(manifest.error())}
        </Text>
      ) : versions().length === 0 ? (
        <Text style={{ fontSize: 12, color: token("muted-foreground") }}>Mojang 没有列出可安装的版本。</Text>
      ) : (
        <Scroll testID="install-versions" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 4 }}>
          {versions().map((entry) => {
            const current = entry.id === version()?.id;
            return (
              <View
                testID={`install-version:${entry.id}`}
                role="button"
                accessibilityLabel={`Minecraft ${entry.id}`}
                accessibilityState={{ selected: current }}
                onPress={() => choose(entry)}
                hoverStyle={{ backgroundColor: token("muted") }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: current ? token("primary") : token("border"),
                  backgroundColor: current ? token("secondary") : token("background"),
                }}
              >
                <Text style={{ flex: 1, fontSize: 12, fontWeight: 600, fontFamily: "Menlo", color: token("foreground") }}>
                  {entry.id}
                </Text>
                <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
                  {VERSION_TYPE_LABEL[entry.type] ?? entry.type}
                </Text>
              </View>
            );
          })}
        </Scroll>
      )}
    </View>
  );
}

function App() {
  const selected = signal(0);
  const accounts = signal<string[]>([]);
  const chosenAccount = signal<string | null>(null);
  const status = signal<Status>("idle");
  const logs = signal<string[]>([]);
  const settingsOpen = signal(false);
  const installOpen = signal(false);
  const pendingSelectFolder = signal<string | null>(null);
  const chosenMemory = signal<number | null>(null);
  const boot = resource(async () => {
    const [storedName, storedAccountsValue, storedAccount, memory, storedDirs, totalMb] = await Promise.all([
      Storage.getItem(USERNAME_KEY).catch(() => null),
      Storage.getItem(ACCOUNTS_KEY).catch(() => null),
      Storage.getItem(ACCOUNT_KEY).catch(() => null),
      Storage.getItem(MEMORY_KEY).catch(() => null),
      Storage.getItem(GAME_DIRS_KEY).catch(() => null),
      systemMemoryMb().catch(() => null),
    ]);
    const gameDirs = storedGameDirs(storedDirs);
    const instances = await discoverInstances(gameDirs);
    // Until accounts are saved: the old player name, else the first profile.
    const saved = storedAccounts(storedAccountsValue);
    const seeded = storedName?.trim().slice(0, NAME_LIMIT) || instances[0]?.players[0]?.name || "";
    const accountNames = saved ?? (seeded === "" ? [] : [seeded]);
    const account = accountNames.includes(storedAccount ?? "") ? storedAccount! : accountNames[0] ?? "";
    return {
      instances,
      gameDirs,
      accounts: accountNames,
      account,
      memoryMb: storedHeap(memory),
      totalMb,
    };
  });

  const instances = computed(() => boot()?.instances ?? []);
  const gameDirs = computed(() => boot()?.gameDirs ?? [DEFAULT_GAME_ROOT]);
  const instance = computed(() => instances()[selected()] ?? null);
  const account = computed(() => {
    const list = accounts();
    const chosen = chosenAccount();
    return chosen !== null && list.includes(chosen) ? chosen : list[0] ?? "";
  });
  const totalMemoryMb = computed(() => boot()?.totalMb ?? null);
  const memoryMax = computed(() => heapMaxMb(totalMemoryMb()));
  const memoryDefault = computed(() => defaultHeapMb(totalMemoryMb()));
  // Nothing chosen yet: follow this machine, and the saved choice once loaded.
  const memory = computed(() => clampHeapMb(chosenMemory() ?? memoryDefault(), totalMemoryMb()));
  const memoryIsDefault = computed(() => chosenMemory() === null);
  const loading = computed(() => boot.state() === "unresolved" || boot.state() === "pending");
  const error = computed(() => {
    const problem = boot.error();
    return problem === undefined ? null : message(problem);
  });
  const busy = computed(() => status() === "starting" || status() === "running");
  const canLaunch = computed(() => !busy() && instance() !== null && account() !== "");

  let child: Child | null = null;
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
    // Once, so edits to accounts and settings are not overwritten by the load.
    if (!bootSettingsApplied) {
      bootSettingsApplied = true;
      accounts.set(data.accounts);
      chosenAccount.set(data.account === "" ? null : data.account);
      if (data.memoryMb !== null) chosenMemory.set(data.memoryMb);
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

  async function addGameDir(path: string): Promise<string | null> {
    const dir = normalizeGameDir(path);
    if (dir === "") return "请输入游戏目录";
    const data = boot();
    if (!data) return "正在读取游戏目录，请稍候";
    if (data.gameDirs.includes(dir)) return "该目录已在列表中";
    if (!(await isGameRoot(dir))) return "该目录下没有 versions 文件夹";
    const dirs = [...new Set([...data.gameDirs, dir])];
    Storage.setItem(GAME_DIRS_KEY, JSON.stringify(dirs)).catch(() => undefined);
    boot.refetch();
    return null;
  }

  function removeGameDir(dir: string) {
    const data = boot();
    if (!data) return;
    const dirs = data.gameDirs.filter((entry) => entry !== dir);
    Storage.setItem(GAME_DIRS_KEY, JSON.stringify(dirs)).catch(() => undefined);
    boot.refetch();
  }

  function selectAccount(name: string) {
    chosenAccount.set(name);
    Storage.setItem(ACCOUNT_KEY, name).catch(() => undefined);
  }

  function addAccount(name: string): string | null {
    const trimmed = name.trim().slice(0, NAME_LIMIT);
    if (trimmed === "") return "请输入玩家名";
    if (!boot()) return "正在读取账号，请稍候";
    if (accounts().some((entry) => entry.toLowerCase() === trimmed.toLowerCase())) return "该账号已存在";
    const next = [...accounts(), trimmed];
    accounts.set(next);
    Storage.setItem(ACCOUNTS_KEY, JSON.stringify(next)).catch(() => undefined);
    if (account() === "") selectAccount(trimmed);
    return null;
  }

  function removeAccount(name: string) {
    if (!boot()) return;
    const next = accounts().filter((entry) => entry !== name);
    accounts.set(next);
    Storage.setItem(ACCOUNTS_KEY, JSON.stringify(next)).catch(() => undefined);
    if (chosenAccount() === name) {
      chosenAccount.set(null);
      Storage.removeItem(ACCOUNT_KEY).catch(() => undefined);
    }
  }

  function select(index: number) {
    selected.set(index);
    settingsOpen.set(false);
    installOpen.set(false);
  }

  function stop() {
    if (!child) return;
    push("正在结束游戏进程…");
    child.kill();
  }

  async function launch() {
    if (!canLaunch()) return;
    const game = instance();
    if (!game) return;
    const name = account();
    logs.set([]);
    status.set("starting");
    push(`准备启动 ${game.name}`);
    push(`Java ${game.javaMajor} · 内存 ${formatMemoryMb(memory())} · 实例 ${game.folder}`);
    try {
      const missing = await validateInstance(game);
      if (missing.length > 0) {
        throw new Error(`缺少 ${missing.length} 个文件：${missing.slice(0, 3).join("、")}${missing.length > 3 ? " 等" : ""}`);
      }
      const uuid = await playerUuid(game, name);
      push(`玩家 ${name}（离线）· UUID ${uuid}`);
      const args = planLaunch(game, { username: name, uuid, memoryMb: memory() });
      push(`已找到 ${game.jars.length} 个库文件和客户端 jar`);
      push("启动 Java 进程…");
      const running = process.spawn("java", args, { lines: true, cwd: game.path });
      child = running;
      status.set("running");
      running.on("stdout", (line) => push(String(line)));
      running.on("stderr", (line) => push(String(line)));
      running.on("exit", (result) => {
        child = null;
        status.set("exited");
        push(result.code == null ? "游戏进程已退出" : `游戏进程已退出（代码 ${result.code}）`);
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
        onSettings={() => settingsOpen.set(true)}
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
            account={account()}
            onAddAccount={addAccount}
            onRemoveAccount={removeAccount}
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
            onBack={() => settingsOpen.set(false)}
          />
        ) : instance() ? (
          <MainContent
            instance={instance()!}
            accounts={accounts()}
            account={account()}
            onAccount={selectAccount}
            onManageAccounts={() => settingsOpen.set(true)}
            memoryMb={memory()}
            status={status()}
            canLaunch={canLaunch()}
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

function SettingsPage(props: {
  accounts: string[];
  account: string;
  onAddAccount: (name: string) => string | null;
  onRemoveAccount: (name: string) => void;
  gameDirs: string[];
  onAddDirectory: (path: string) => Promise<string | null>;
  onRemoveDirectory: (path: string) => void;
  memoryMb: number;
  memoryDefaultMb: number;
  memoryMaxMb: number;
  memoryIsDefault: boolean;
  totalMemoryMb: number | null;
  onMemory: (mb: number) => void;
  onMemoryCommit: () => void;
  onMemoryReset: () => void;
  onBack: () => void;
}) {
  const draft = signal("");
  const problem = signal<string | null>(null);
  const accountDraft = signal("");
  const accountProblem = signal<string | null>(null);

  async function add() {
    const error = await props.onAddDirectory(draft());
    if (error) {
      problem.set(error);
      return;
    }
    draft.set("");
    problem.set(null);
  }

  function addAccount() {
    const error = props.onAddAccount(accountDraft());
    if (error) {
      accountProblem.set(error);
      return;
    }
    accountDraft.set("");
    accountProblem.set(null);
  }

  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 18 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <View
          testID="settings-back"
          role="button"
          accessibilityLabel="返回实例"
          onPress={props.onBack}
          hoverStyle={{ backgroundColor: token("muted") }}
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("background"),
          }}
        >
          <Text style={{ fontSize: 16, fontWeight: 600, color: token("foreground") }}>←</Text>
        </View>
        <View style={{ gap: 3 }}>
          <Text style={{ fontSize: 25, fontWeight: 700, color: token("foreground") }}>设置</Text>
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>全局设置，对所有实例生效。</Text>
        </View>
      </View>

      <Scroll testID="settings-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 14 }}>
        <View
          style={{
            maxWidth: 620,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 22,
            gap: 14,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>账号</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
              离线账号，只保存玩家名；UUID 按玩家名生成。启动页从这些账号中选择。
            </Text>
          </View>

          {props.accounts.length === 0 ? (
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>还没有账号，添加后才能在启动页启动游戏。</Text>
          ) : (
            props.accounts.map((name, index) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingVertical: 8,
                  borderBottomWidth: index === props.accounts.length - 1 ? 0 : 1,
                  borderColor: token("border"),
                }}
              >
                <View style={{ width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: token("secondary") }}>
                  <Text style={{ fontSize: 11, fontWeight: 700, color: token("primary") }}>{name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: token("foreground") }}>{name}</Text>
                {name === props.account ? <Text style={{ fontSize: 10, color: token("primary") }}>当前</Text> : null}
                <View
                  testID={`account-remove:${index}`}
                  role="button"
                  accessibilityLabel={`移除账号 ${name}`}
                  onPress={() => props.onRemoveAccount(name)}
                  hoverStyle={{ backgroundColor: token("muted") }}
                  style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}
                >
                  <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
                </View>
              </View>
            ))
          )}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Input
              testID="account-name"
              accessibilityLabel="玩家名"
              value={accountDraft()}
              placeholder="玩家名"
              maxLength={NAME_LIMIT}
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(event) => accountDraft.set(event.value)}
              onSubmit={addAccount}
              style={{
                flex: 1,
                height: 38,
                paddingHorizontal: 12,
                fontSize: 13,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: token("input"),
                backgroundColor: token("background"),
                color: token("foreground"),
              }}
            />
            <View
              testID="account-add"
              role="button"
              accessibilityLabel="添加账号"
              onPress={addAccount}
              hoverStyle={{ backgroundColor: token("ring") }}
              style={{
                height: 38,
                paddingHorizontal: 16,
                borderRadius: 9,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: token("primary"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>添加</Text>
            </View>
          </View>
          {accountProblem() ? (
            <Text testID="account-error" style={{ fontSize: 10, color: token("destructive") }}>{accountProblem()}</Text>
          ) : (
            <Text style={{ fontSize: 10, color: token("muted-foreground") }}>最多 {NAME_LIMIT} 个字符，大小写不同的同名账号视为同一个。</Text>
          )}
        </View>

        <View
          style={{
            maxWidth: 620,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 22,
            gap: 16,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>内存</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
              启动游戏时 Java 堆的大小，保存后在下一次启动生效。
            </Text>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>分配给游戏</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text testID="memory-value" style={{ fontSize: 13, fontWeight: 700, color: token("foreground") }}>
                {formatMemoryMb(props.memoryMb)}
              </Text>
              {props.memoryIsDefault ? null : (
                <View
                  testID="memory-default"
                  role="button"
                  accessibilityLabel="恢复默认内存"
                  onPress={props.onMemoryReset}
                  style={{ paddingHorizontal: 6, paddingVertical: 1 }}
                >
                  <Text style={{ fontSize: 11, color: token("primary") }}>恢复默认</Text>
                </View>
              )}
            </View>
          </View>
          <Slider
            testID="memory"
            accessibilityLabel="游戏内存"
            value={props.memoryMb}
            min={MIN_HEAP_MB}
            max={props.memoryMaxMb}
            step={HEAP_STEP_MB}
            onChange={(event) => props.onMemory(Number(event.value))}
            onChangeEnd={props.onMemoryCommit}
            trackStyle={{ height: 22, justifyContent: "center" }}
            indicatorStyle={{ height: 5, borderRadius: 3, backgroundColor: token("muted") }}
            rangeStyle={{ height: 5, borderRadius: 3, backgroundColor: token("primary") }}
            thumbStyle={{ width: 17, height: 17, borderRadius: 9, backgroundColor: token("primary"), borderWidth: 2, borderColor: token("background") }}
          />
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
            {props.totalMemoryMb === null
              ? `本机内存未知 · 默认 ${formatMemoryMb(props.memoryDefaultMb)}`
              : `本机 ${formatMemoryMb(props.totalMemoryMb)} · 默认 ${formatMemoryMb(props.memoryDefaultMb)}`}
          </Text>
          <View style={{ height: 1, backgroundColor: token("border") }} />
          <InfoRow label="本机内存" value={props.totalMemoryMb === null ? "未知" : formatMemoryMb(props.totalMemoryMb)} />
          <InfoRow label="默认大小" value={formatMemoryMb(props.memoryDefaultMb)} />
          <InfoRow label="可分配上限" value={formatMemoryMb(props.memoryMaxMb)} />
        </View>

        <View
          style={{
            maxWidth: 620,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 22,
            gap: 14,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>游戏目录</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
              包含 versions 文件夹的游戏根目录；实例会从所有目录中汇总。
            </Text>
          </View>

          {props.gameDirs.length === 0 ? (
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>尚未添加目录，将不会显示实例。</Text>
          ) : (
            props.gameDirs.map((dir, index) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingVertical: 8,
                  borderBottomWidth: index === props.gameDirs.length - 1 ? 0 : 1,
                  borderColor: token("border"),
                }}
              >
                <Text style={{ flex: 1, fontSize: 11, fontFamily: "Menlo", color: token("foreground") }}>{dir}</Text>
                <View
                  testID={`game-dir-remove:${index}`}
                  role="button"
                  accessibilityLabel={`移除游戏目录 ${dir}`}
                  onPress={() => props.onRemoveDirectory(dir)}
                  hoverStyle={{ backgroundColor: token("muted") }}
                  style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}
                >
                  <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
                </View>
              </View>
            ))
          )}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Input
              testID="game-dir"
              accessibilityLabel="游戏目录路径"
              value={draft()}
              placeholder="/path/to/minecraft"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(event) => draft.set(event.value)}
              onSubmit={() => void add()}
              style={{
                flex: 1,
                height: 38,
                paddingHorizontal: 12,
                fontSize: 12,
                fontFamily: "Menlo",
                borderRadius: 9,
                borderWidth: 1,
                borderColor: token("input"),
                backgroundColor: token("background"),
                color: token("foreground"),
              }}
            />
            <View
              testID="game-dir-add"
              role="button"
              accessibilityLabel="添加游戏目录"
              onPress={() => void add()}
              hoverStyle={{ backgroundColor: token("ring") }}
              style={{
                height: 38,
                paddingHorizontal: 16,
                borderRadius: 9,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: token("primary"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>添加</Text>
            </View>
          </View>
          {problem() ? (
            <Text testID="game-dir-error" style={{ fontSize: 10, color: token("destructive") }}>{problem()}</Text>
          ) : (
            <Text style={{ fontSize: 10, color: token("muted-foreground") }}>例如 {DEFAULT_GAME_ROOT}</Text>
          )}
        </View>
      </Scroll>
    </View>
  );
}

function MainContent(props: {
  instance: Instance;
  accounts: string[];
  account: string;
  onAccount: (name: string) => void;
  onManageAccounts: () => void;
  memoryMb: number;
  status: Status;
  canLaunch: boolean;
  logs: string[];
  onLaunch: () => void;
  onStop: () => void;
  onClear: () => void;
  onLogRef: (node: ScrollRef | undefined) => void;
}) {
  const game = computed(() => props.instance);
  const running = computed(() => props.status === "running");
  const failed = computed(() => props.status === "failed");
  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 18 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <CreeperFace size={54} />
        <View style={{ flex: 1, gap: 7, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 25, fontWeight: 700, color: token("foreground") }}>{game().name}</Text>
            <Badge>{`Minecraft ${game().gameVersion}`}</Badge>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Badge>{game().loader}</Badge>
            <Badge>{`${game().mods} 个模组`}</Badge>
            <Badge>{`游玩 ${formatPlayTime(game().playTimeMs)}`}</Badge>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{`Java ${game().javaMajor}`}</Text>
          </View>
          <Text style={{ fontSize: 11, fontFamily: "Menlo", color: token("muted-foreground") }}>{game().path}</Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", gap: 14, alignItems: "stretch" }}>
        <View
          style={{
            flex: 2.1,
            minWidth: 380,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 20,
            gap: 14,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <View style={{ gap: 3, flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>离线启动</Text>
              <Text style={{ fontSize: 11, color: token("muted-foreground") }}>离线账号，不需要登录；世界和设置仍保存在实例目录。</Text>
            </View>
            <StatusPill status={props.status} />
          </View>

          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>账号</Text>
              <View
                testID="manage-accounts"
                role="button"
                accessibilityLabel="管理账号"
                onPress={props.onManageAccounts}
                style={{ paddingHorizontal: 6, paddingVertical: 1 }}
              >
                <Text style={{ fontSize: 11, color: token("primary") }}>管理账号</Text>
              </View>
            </View>
            {props.accounts.length === 0 ? (
              <Text style={{ fontSize: 11, color: token("muted-foreground") }}>还没有账号，请在设置中添加。</Text>
            ) : (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {props.accounts.map((name) => {
                  const current = name === props.account;
                  return (
                    <View
                      testID={`account:${name}`}
                      role="button"
                      accessibilityLabel={`账号 ${name}`}
                      accessibilityState={{ selected: current }}
                      onPress={() => props.onAccount(name)}
                      hoverStyle={{ backgroundColor: token("muted") }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: current ? token("primary") : token("input"),
                        backgroundColor: current ? token("secondary") : token("background"),
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>{name}</Text>
                      {current ? <Dot color={token("primary")} /> : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View
              testID="launch"
              role="button"
              accessibilityLabel={running() ? "游戏运行中" : "启动游戏"}
              accessibilityState={{ disabled: !props.canLaunch || running() }}
              onPress={() => {
                if (!running()) props.onLaunch();
              }}
              style={{
                flex: 1,
                height: 44,
                borderRadius: 10,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: running() ? token("muted") : token("primary"),
                opacity: props.canLaunch || running() ? 1 : 0.45,
              }}
              hoverStyle={running() ? undefined : { backgroundColor: token("ring") }}
            >
              <Text style={{ fontSize: 14, fontWeight: 700, color: running() ? token("muted-foreground") : token("primary-foreground") }}>
                {running() ? "游戏运行中" : props.status === "starting" ? "正在启动…" : "启动游戏"}
              </Text>
            </View>
            {running() ? (
              <View
                testID="stop"
                role="button"
                accessibilityLabel="结束游戏"
                onPress={props.onStop}
                style={{
                  height: 44,
                  paddingHorizontal: 16,
                  borderRadius: 10,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 1,
                  borderColor: token("border"),
                  backgroundColor: token("background"),
                }}
                hoverStyle={{ backgroundColor: token("muted") }}
              >
                <Text style={{ fontSize: 12, fontWeight: 600, color: token("foreground") }}>结束</Text>
              </View>
            ) : null}
          </View>

          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
            {`${game().jars.length} 个库 · 客户端 ${game().clientJar.split("/").pop()} · ${formatMemoryMb(props.memoryMb)} 堆内存`}
          </Text>
          {failed() ? (
            <Text style={{ fontSize: 11, color: token("destructive") }}>启动失败，详情见下方日志。</Text>
          ) : null}
        </View>

        <View
          style={{
            flex: 1,
            minWidth: 250,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 20,
            gap: 12,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: 700, color: token("foreground") }}>实例</Text>
          <InfoRow label="版本" value={game().gameVersion} />
          <InfoRow label="加载器" value={game().loader} />
          <InfoRow label="模组" value={`${game().mods} 个启用`} />
          <View style={{ height: 1, backgroundColor: token("border") }} />
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>复用目录</Text>
          <Text style={{ fontSize: 10, fontFamily: "Menlo", lineHeight: 16, color: token("muted-foreground") }}>
            versions/{game().folder}
          </Text>
        </View>
      </View>

      <LogConsole lines={props.logs} onClear={props.onClear} ref={props.onLogRef} />
    </View>
  );
}

function InfoRow(props: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
      <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{props.label}</Text>
      <Text style={{ fontSize: 11, fontWeight: 600, color: token("foreground") }}>{props.value}</Text>
    </View>
  );
}

function message(problem: unknown): string {
  if (problem instanceof Error) return problem.message;
  if (typeof problem === "object" && problem !== null && "message" in problem) {
    return String((problem as { message: unknown }).message);
  }
  return String(problem);
}

mount(App);
