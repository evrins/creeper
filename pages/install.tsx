import { computed, resource, Scroll, signal, Text, token, View } from "nsh";
import { fetchVersionManifest, installGame, type MinecraftVersion } from "../install";
import { instanceNameProblem } from "../minecraft";
import { backdropDanger, backdropMuted, corner, monoFont } from "../skin";
import { toastSignal } from "../toast";
import { ActionButton, Button, FeedbackLine, message, PageHeader, Panel, Spinner, Switch, TextField } from "../ui";

const VERSION_TYPE_LABEL: Record<string, string> = {
  release: "正式版",
  snapshot: "快照",
  old_beta: "旧版 Beta",
  old_alpha: "旧版 Alpha",
};

export function InstallPage(props: {
  roots: string[];
  defaultRoot: number;
  onBack: () => void;
  onInstalled: (folder: string) => void;
}) {
  const manifest = resource(async (info) => fetchVersionManifest(info.signal));
  const chosenRootInput = signal(props.defaultRoot);
  const chosenRoot = computed(() => {
    const count = props.roots.length;
    return Math.max(0, Math.min(chosenRootInput(), count - 1));
  });
  const chosenVersion = signal<string | null>(null);
  const snapshots = signal(false);
  const draftOverride = signal<string | null>(null);
  const phase = signal<string | null>(null);
  const pending = signal(false);
  const problem = toastSignal("install-error", "error", "install-error");
  const notice = toastSignal("install-notice", "success", "install-notice");

  const versions = computed(() => {
    const list = manifest()?.versions ?? [];
    return snapshots() ? list : list.filter((entry) => entry.type !== "snapshot");
  });
  const version = computed(() => {
    const list = versions();
    return list.find((entry) => entry.id === chosenVersion()) ?? list[0] ?? null;
  });
  const draft = computed(() => draftOverride() ?? version()?.id ?? "");
  const root = computed(() => props.roots[chosenRoot()] ?? props.roots[0] ?? null);
  const loading = computed(() => manifest.state() === "unresolved" || manifest.state() === "pending");

  function choose(entry: MinecraftVersion) {
    const previous = version()?.id ?? "";
    const current = draft();
    chosenVersion.set(entry.id);
    if (current === "" || current === previous) draftOverride.set(null);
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
      <PageHeader
        backTestID="install-back"
        onBack={props.onBack}
        title="安装游戏实例"
        badge="Mojang"
        subtitle="下载原版客户端、库和资源；已有的库与资源不会重复下载。"
      />

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: backdropMuted() }}>安装到</Text>
        {props.roots.length === 0 ? (
          <Text style={{ fontSize: 11, color: backdropDanger() }}>没有游戏目录，请先在设置中添加。</Text>
        ) : (
          props.roots.map((entry, index) => {
            const current = index === chosenRoot();
            return (
              <Button
                testID={`install-root:${index}`}
                label={entry}
                accessibilityLabel={`安装到 ${entry}`}
                accessibilityState={{ selected: current }}
                variant={current ? "default" : "outline"}
                size="small"
                onPress={() => chosenRootInput.set(index)}
              />
            );
          })
        )}
      </View>

      <Panel style={{ gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
          <TextField
            testID="install-name"
            label="实例名称"
            value={draft()}
            placeholder="实例名称"
            onChange={(event) => draftOverride.set(event.value === "" ? null : event.value)}
            onSubmit={() => void start()}
            style={{ flex: 1 }}
          />
          <ActionButton
            testID="install-start"
            label={pending() ? "正在安装…" : "安装"}
            accessibilityLabel="开始安装"
            variant="primary"
            size="large"
            disabled={pending() || version() === null}
            onPress={() => void start()}
          />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>Minecraft 版本</Text>
          <View style={{ flex: 1 }} />
          <Switch
            testID="install-snapshots"
            label="显示快照"
            checked={snapshots()}
            size="small"
            onChange={(event) => snapshots.set(event.value)}
          />
        </View>
      </Panel>

      <FeedbackLine
        phase={phase()}
        progressTestID="install-progress"
        hint="版本和客户端来自 Mojang；实例创建在所选目录的 versions/ 下。"
      />

      {loading() ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Spinner label="正在获取 Mojang 版本列表…" size="small" />
          <Text style={{ fontSize: 12, color: backdropMuted() }}>正在获取 Mojang 版本列表…</Text>
        </View>
      ) : manifest.error() ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text testID="install-manifest-error" style={{ flex: 1, fontSize: 12, color: backdropDanger() }}>
            {message(manifest.error())}
          </Text>
          <ActionButton
            testID="install-manifest-retry"
            label="重试"
            size="small"
            onPress={() => manifest.refetch()}
          />
        </View>
      ) : versions().length === 0 ? (
        <Text style={{ fontSize: 12, color: backdropMuted() }}>Mojang 没有列出可安装的版本。</Text>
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
                  borderRadius: corner(9),
                  borderWidth: 1,
                  borderColor: current ? token("primary") : token("border"),
                  backgroundColor: current ? token("secondary") : token("background"),
                }}
              >
                <Text style={{ flex: 1, fontSize: 12, fontWeight: 600, fontFamily: monoFont(), color: token("foreground") }}>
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
