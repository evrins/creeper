import {
  computed,
  openUrl,
  Picker,
  resource,
  Scroll,
  signal,
  Text,
  token,
  View,
  type PickedFile,
  type Signal,
} from "nsh";
import { AlertDialog, Input, type AlertDialogResult } from "nsh/base";
import {
  installMods,
  listMods,
  removeMod,
  setModEnabled,
  type Instance,
  type ModEntry,
} from "../minecraft";
import {
  loaderOf,
  pickNewestCompatibleVersion,
  updateUserMods,
  type ModrinthVersion,
} from "../modrinth";
import { projectVersionsFor, updateModpackFor } from "../sources";
import { buttonShadow, corner, monoFont, panelShadow } from "../skin";
import { Badge, CreeperFace, message } from "../ui";
import { ModGroup } from "./mods/mod-list";

export function ModsPage(props: {
  instance: Instance;
  notice: Signal<string | null>;
  problem: Signal<string | null>;
  onBack: () => void;
  onChanged: () => void;
}) {
  const mods = resource(async () => listMods(props.instance.path));
  const pending = signal<string | null>(null);
  const problem = props.problem;
  const notice = props.notice;
  const list = computed(() => mods() ?? []);
  const enabledCount = computed(() => list().filter((entry) => entry.enabled).length);
  const loading = computed(() => mods.state() === "unresolved" || mods.state() === "pending");
  const packFiles = computed(() => {
    const files = new Set<string>();
    for (const path of props.instance.modpack?.files ?? []) {
      if (path.startsWith("mods/")) files.add(path.slice("mods/".length));
    }
    return files;
  });
  function isPackMod(entry: ModEntry): boolean {
    const name = entry.name.endsWith(".disabled") ? entry.name.slice(0, -".disabled".length) : entry.name;
    return packFiles().has(name);
  }
  const query = signal("");
  const needle = computed(() => query().trim().toLowerCase());
  const searching = computed(() => needle() !== "");
  function matches(entry: ModEntry): boolean {
    const text = needle();
    if (text === "") return true;
    return (
      entry.title.toLowerCase().includes(text) ||
      entry.name.toLowerCase().includes(text) ||
      (entry.version?.toLowerCase().includes(text) ?? false)
    );
  }
  const allPackMods = computed(() => list().filter(isPackMod));
  const allUserMods = computed(() => list().filter((entry) => !isPackMod(entry)));
  const packMods = computed(() => allPackMods().filter(matches));
  const userMods = computed(() => allUserMods().filter(matches));
  const noMatches = computed(() => searching() && packMods().length === 0 && userMods().length === 0);

  function changed() {
    props.onChanged();
    mods.refetch();
  }

  async function openPage(entry: ModEntry) {
    const url = entry.homepageUrl;
    if (url === null) return;
    problem.set(null);
    notice.set(null);
    try {
      const result = await openUrl(url);
      if (!result.opened) problem.set(`没有可以打开 ${url} 的应用`);
    } catch (failure) {
      problem.set(message(failure));
    }
  }

  async function toggle(entry: ModEntry) {
    if (pending() !== null) return;
    pending.set(entry.name);
    problem.set(null);
    notice.set(null);
    try {
      await setModEnabled(entry, !entry.enabled);
      changed();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  async function remove(entry: ModEntry) {
    if (pending() !== null) return;
    let answer: AlertDialogResult;
    try {
      answer = await AlertDialog.show({
        title: "移除模组",
        description: `将从实例 ${props.instance.name} 中删除 ${entry.title}。`,
        actions: [
          { id: "cancel", label: "取消", role: "cancel" },
          { id: "remove", label: "移除", role: "destructive" },
        ],
      });
    } catch (failure) {
      problem.set(message(failure));
      return;
    }
    if (answer.action !== "remove") return;
    pending.set(entry.name);
    problem.set(null);
    notice.set(null);
    try {
      await removeMod(entry);
      changed();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  async function updatePack() {
    const record = props.instance.modpack;
    if (record === null || pending() !== null) return;
    if (record.projectId === "") {
      problem.set("该实例没有记录整合包项目，无法更新");
      return;
    }
    problem.set(null);
    notice.set(null);
    const title = record.title || record.slug || "整合包";
    const source = record.source ?? "modrinth";
    pending.set("update-pack");
    let version: ModrinthVersion | null = null;
    try {
      const versions = await projectVersionsFor(source, record.projectId);
      version = pickNewestCompatibleVersion(versions, props.instance.gameVersion, loaderOf(props.instance.loader));
      if (!version) {
        problem.set(`没有兼容 Minecraft ${props.instance.gameVersion} · ${props.instance.loader} 的新版本`);
        return;
      }
      if (version.id === record.versionId) {
        notice.set(`${title} 已是最新版本 ${version.versionNumber || version.name}`);
        return;
      }
    } catch (failure) {
      problem.set(message(failure));
      return;
    } finally {
      pending.set(null);
    }
    if (version === null) return;
    let answer: AlertDialogResult;
    try {
      answer = await AlertDialog.show({
        title: "更新整合包",
        description: `将把 ${title} 从 ${record.versionNumber || record.versionId} 更新到 ${version.versionNumber || version.name}，替换整合包管理的文件；世界、设置和自己安装的模组保留。`,
        actions: [
          { id: "cancel", label: "取消", role: "cancel" },
          { id: "update", label: "更新" },
        ],
      });
    } catch (failure) {
      problem.set(message(failure));
      return;
    }
    if (answer.action !== "update") return;
    pending.set("update-pack");
    try {
      const result = await updateModpackFor(source, {
        instancePath: props.instance.path,
        gameVersion: props.instance.gameVersion,
        loader: props.instance.loader,
        version,
        project: { id: record.projectId, slug: record.slug, title },
      });
      notice.set(
        `已将 ${title} 更新到 ${version.versionNumber || version.name}，写入 ${result.count} 个文件${result.removed > 0 ? `，移除 ${result.removed} 个旧文件` : ""}`,
      );
      changed();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  async function updateUser() {
    if (pending() !== null) return;
    const entries = userMods();
    if (entries.length === 0) return;
    let answer: AlertDialogResult;
    try {
      answer = await AlertDialog.show({
        title: "更新自己安装的模组",
        description: `将从 Modrinth 检查 ${entries.length} 个自己安装的模组，用兼容 Minecraft ${props.instance.gameVersion} 的最新版本替换；启用状态保留。`,
        actions: [
          { id: "cancel", label: "取消", role: "cancel" },
          { id: "update", label: "更新" },
        ],
      });
    } catch (failure) {
      problem.set(message(failure));
      return;
    }
    if (answer.action !== "update") return;
    pending.set("update-user");
    problem.set(null);
    notice.set(null);
    try {
      const result = await updateUserMods(
        props.instance.gameVersion,
        loaderOf(props.instance.loader),
        entries.map((entry) => ({ name: entry.name, path: entry.path, enabled: entry.enabled, title: entry.title })),
      );
      const parts: string[] = [];
      if (result.updated.length > 0) parts.push(`已更新 ${result.updated.length} 个模组`);
      if (result.current > 0) parts.push(`${result.current} 个已是最新版本`);
      if (result.skipped > 0) parts.push(`${result.skipped} 个未在 Modrinth 找到兼容版本`);
      notice.set(parts.length === 0 ? "没有需要更新的模组" : parts.join("，"));
      if (result.failed.length > 0) {
        problem.set(result.failed.map((failure) => `${failure.name}：${failure.reason}`).join("；"));
      }
      if (result.updated.length > 0) changed();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  async function add() {
    if (pending() !== null) return;
    problem.set(null);
    notice.set(null);
    let picked: PickedFile[];
    try {
      picked = await Picker.pickFiles({
        multiple: true,
        filters: [{ name: "Minecraft 模组", extensions: ["jar"] }],
      });
    } catch (failure) {
      problem.set(message(failure));
      return;
    }
    if (picked.length === 0) return;
    const readable = picked.filter((entry) => entry.file !== null);
    const skipped = picked.length - readable.length;
    if (readable.length === 0) {
      problem.set("所选文件过大，无法读取。");
      return;
    }
    pending.set("add");
    try {
      const files = await Promise.all(
        readable.map(async (entry) => ({
          name: entry.name,
          data: new Uint8Array(await entry.file!.arrayBuffer()),
        })),
      );
      const count = await installMods(props.instance.path, files);
      notice.set(`已添加 ${count} 个模组${skipped > 0 ? `，跳过 ${skipped} 个过大的文件` : ""}`);
      changed();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View
          testID="mods-back"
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
        <CreeperFace size={40} />
        <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 25, fontWeight: 700, color: token("foreground") }}>模组</Text>
            <Badge>{`${enabledCount()} / ${list().length} 已启用`}</Badge>
          </View>
          <Text style={{ fontSize: 11, fontFamily: monoFont(), color: token("muted-foreground"), numberOfLines: 1 }}>
            {`${props.instance.name} · ${props.instance.path}/mods`}
          </Text>
        </View>
        <View
          testID="mods-add"
          role="button"
          accessibilityLabel="添加模组"
          onPress={() => void add()}
          hoverStyle={pending() === null ? { backgroundColor: token("ring") } : undefined}
          style={{
            height: 38,
            paddingHorizontal: 16,
            borderRadius: corner(9),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
            boxShadow: buttonShadow(),
            opacity: pending() === null ? 1 : 0.55,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>
            {pending() === "add" ? "正在导入…" : "添加模组"}
          </Text>
        </View>
      </View>

      {list().length > 0 ? (
        <Input
          testID="mods-search"
          accessibilityLabel="搜索模组"
          value={query()}
          placeholder="搜索模组名称、文件名或版本"
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => query.set(event.value)}
          style={{
            height: 36,
            paddingHorizontal: 13,
            fontSize: 12,
            borderRadius: corner(10),
            borderWidth: 1,
            borderColor: token("input"),
            backgroundColor: token("background"),
            color: token("foreground"),
          }}
        />
      ) : null}

      {problem() ? (
        <Text testID="mods-error" style={{ fontSize: 11, color: token("destructive") }}>{problem()}</Text>
      ) : null}
      {notice() ? (
        <Text testID="mods-notice" style={{ fontSize: 11, color: token("primary") }}>{notice()}</Text>
      ) : null}
      {!problem() && !notice() ? (
        <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
          名称、版本与图标读取自各模组 jar 自带的描述；启用状态在下次启动游戏时生效。
        </Text>
      ) : null}

      <Scroll testID="mods-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 8 }}>
        {loading() ? (
          <Text style={{ paddingVertical: 12, fontSize: 12, color: token("muted-foreground") }}>正在读取模组…</Text>
        ) : list().length === 0 ? (
          <View
            style={{
              alignItems: "center",
              gap: 8,
              padding: 36,
              borderRadius: corner(16),
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("card"),
              boxShadow: panelShadow(),
            }}
          >
            <CreeperFace size={34} />
            <Text style={{ fontSize: 14, fontWeight: 600, color: token("foreground") }}>此实例还没有模组</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>点击右上角“添加模组”导入 .jar 文件。</Text>
          </View>
        ) : noMatches() ? (
          <View
            testID="mods-no-matches"
            style={{
              alignItems: "center",
              gap: 8,
              padding: 36,
              borderRadius: corner(16),
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("card"),
              boxShadow: panelShadow(),
            }}
          >
            <CreeperFace size={34} />
            <Text style={{ fontSize: 14, fontWeight: 600, color: token("foreground") }}>没有匹配的模组</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{`没有名称、文件名或版本包含“${query().trim()}”的模组。`}</Text>
          </View>
        ) : (
          <>
            {!searching() || packMods().length > 0 ? (
              <ModGroup
                testID="mods-group-pack"
                title="整合包模组"
                count={packMods().length}
                hint={
                  props.instance.modpack
                    ? `${props.instance.modpack.title || props.instance.modpack.slug} · 由整合包管理`
                    : "此实例没有整合包记录"
                }
                updateTestID="mods-update-pack"
                updateLabel="更新整合包"
                busyLabel="正在更新…"
                canUpdate={props.instance.modpack !== null && allPackMods().length > 0}
                busy={pending() === "update-pack"}
                emptyText={
                  props.instance.modpack
                    ? "整合包没有写入模组文件。"
                    : "此实例不是由 Creeper 安装的整合包，没有整合包管理的模组。"
                }
                pending={pending()}
                mods={packMods()}
                onUpdate={() => void updatePack()}
                onToggle={(entry) => void toggle(entry)}
                onRemove={(entry) => void remove(entry)}
                onOpenPage={(entry) => void openPage(entry)}
              />
            ) : null}
            {!searching() || userMods().length > 0 ? (
              <ModGroup
                testID="mods-group-user"
                title="自己安装的模组"
                count={userMods().length}
                hint="通过“添加模组”或 Modrinth 安装"
                updateTestID="mods-update-user"
                updateLabel="更新自己安装的模组"
                busyLabel="正在更新…"
                canUpdate={allUserMods().length > 0}
                busy={pending() === "update-user"}
                emptyText="没有自己安装的模组。"
                pending={pending()}
                mods={userMods()}
                onUpdate={() => void updateUser()}
                onToggle={(entry) => void toggle(entry)}
                onRemove={(entry) => void remove(entry)}
                onOpenPage={(entry) => void openPage(entry)}
              />
            ) : null}
          </>
        )}
      </Scroll>
    </View>
  );
}

