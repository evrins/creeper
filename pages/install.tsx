import { computed, effect, resource, Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { fetchVersionManifest, installGame, type MinecraftVersion } from "../install";
import { instanceNameProblem } from "../minecraft";
import { buttonShadow, corner, monoFont } from "../skin";
import { Badge, message } from "../ui";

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
            borderRadius: corner(10),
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
                  borderRadius: corner(999),
                  borderWidth: 1,
                  borderColor: current ? token("primary") : token("border"),
                  backgroundColor: current ? token("secondary") : token("background"),
                }}
              >
                <Text style={{ fontSize: 10, fontFamily: monoFont(), color: current ? token("foreground") : token("muted-foreground") }}>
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
            borderRadius: corner(10),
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
            borderRadius: corner(10),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
            boxShadow: buttonShadow(),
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
            borderRadius: corner(999),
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
