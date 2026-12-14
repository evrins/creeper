import { computed, Image, openUrl, Picker, resource, Scroll, signal, Text, token, View, type PickedFile } from "nsh";
import { AlertDialog, type AlertDialogResult } from "nsh/base";
import {
  formatModSize,
  installMods,
  listMods,
  removeMod,
  setModEnabled,
  type Instance,
  type ModEntry,
} from "../minecraft";
import { Badge, CreeperFace, Dot, formatDay, message } from "../ui";

function ModRow(props: {
  mod: ModEntry;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onOpenPage: () => void;
}) {
  const enabled = props.mod.enabled;
  const title = props.mod.title;
  const page = props.mod.homepageUrl;
  return (
    <View
      testID={`mod:${props.mod.name}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("background"),
        opacity: props.busy ? 0.5 : 1,
      }}
    >
      {props.mod.iconUrl ? (
        <Image
          src={props.mod.iconUrl}
          style={{ width: 40, height: 40, borderRadius: 9, backgroundColor: token("secondary"), opacity: enabled ? 1 : 0.55 }}
        />
      ) : (
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 9,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: enabled ? token("secondary") : token("muted"),
            opacity: enabled ? 1 : 0.55,
          }}
        >
          <CreeperFace size={30} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ fontSize: 13, fontWeight: 600, color: token("foreground"), numberOfLines: 1 }}>{title}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Dot color={enabled ? token("primary") : token("muted-foreground")} />
          <Text style={{ fontSize: 10, fontWeight: 600, color: enabled ? token("primary") : token("muted-foreground") }}>{enabled ? "已启用" : "已禁用"}</Text>
          {props.mod.version ? (
            <Text style={{ fontSize: 10, color: token("muted-foreground"), flexShrink: 1, numberOfLines: 1 }}>{`· 版本 ${props.mod.version}`}</Text>
          ) : null}
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{`· ${formatModSize(props.mod.size)}`}</Text>
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{`· ${formatDay(props.mod.modifiedMs)}`}</Text>
        </View>
      </View>
      {page ? (
        <View
          testID={`mod-page:${props.mod.name}`}
          role="link"
          accessibilityLabel={`打开模组 ${title} 的页面`}
          onPress={props.onOpenPage}
          hoverStyle={{ backgroundColor: token("muted") }}
          style={{ height: 30, paddingHorizontal: 9, borderRadius: 8, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>页面</Text>
        </View>
      ) : null}
      <View
        testID={`mod-toggle:${props.mod.name}`}
        role="button"
        accessibilityLabel={`${enabled ? "禁用" : "启用"}模组 ${title}`}
        accessibilityState={{ disabled: props.busy }}
        onPress={props.onToggle}
        hoverStyle={props.busy ? undefined : { backgroundColor: token("muted") }}
        style={{
          height: 30,
          paddingHorizontal: 11,
          borderRadius: 8,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: token("border"),
          backgroundColor: token("background"),
        }}
      >
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("foreground") }}>{enabled ? "禁用" : "启用"}</Text>
      </View>
      <View
        testID={`mod-remove:${props.mod.name}`}
        role="button"
        accessibilityLabel={`移除模组 ${title}`}
        accessibilityState={{ disabled: props.busy }}
        onPress={props.onRemove}
        hoverStyle={props.busy ? undefined : { backgroundColor: token("muted") }}
        style={{ height: 30, paddingHorizontal: 9, borderRadius: 8, alignItems: "center", justifyContent: "center" }}
      >
        <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
      </View>
    </View>
  );
}

export function ModsPage(props: { instance: Instance; onBack: () => void; onChanged: () => void }) {
  const mods = resource(async () => listMods(props.instance.path));
  const pending = signal<string | null>(null);
  const problem = signal<string | null>(null);
  const notice = signal<string | null>(null);
  const list = computed(() => mods() ?? []);
  const enabledCount = computed(() => list().filter((entry) => entry.enabled).length);
  const loading = computed(() => mods.state() === "unresolved" || mods.state() === "pending");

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
        <CreeperFace size={40} />
        <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 25, fontWeight: 700, color: token("foreground") }}>模组</Text>
            <Badge>{`${enabledCount()} / ${list().length} 已启用`}</Badge>
          </View>
          <Text style={{ fontSize: 11, fontFamily: "Menlo", color: token("muted-foreground"), numberOfLines: 1 }}>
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
            borderRadius: 9,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
            opacity: pending() === null ? 1 : 0.55,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>
            {pending() === "add" ? "正在导入…" : "添加模组"}
          </Text>
        </View>
      </View>

      {problem() ? (
        <Text testID="mods-error" style={{ fontSize: 11, color: token("destructive") }}>{problem()}</Text>
      ) : notice() ? (
        <Text testID="mods-notice" style={{ fontSize: 11, color: token("primary") }}>{notice()}</Text>
      ) : (
        <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
          名称、版本与图标读取自各模组 jar 自带的描述；启用状态在下次启动游戏时生效。
        </Text>
      )}

      <Scroll testID="mods-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 8 }}>
        {loading() ? (
          <Text style={{ paddingVertical: 12, fontSize: 12, color: token("muted-foreground") }}>正在读取模组…</Text>
        ) : list().length === 0 ? (
          <View
            style={{
              alignItems: "center",
              gap: 8,
              padding: 36,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("card"),
            }}
          >
            <CreeperFace size={34} />
            <Text style={{ fontSize: 14, fontWeight: 600, color: token("foreground") }}>此实例还没有模组</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>点击右上角“添加模组”导入 .jar 文件。</Text>
          </View>
        ) : (
          list().map((entry) => (
            <ModRow
              mod={entry}
              busy={pending() === entry.name}
              onToggle={() => void toggle(entry)}
              onRemove={() => void remove(entry)}
              onOpenPage={() => void openPage(entry)}
            />
          ))
        )}
      </Scroll>
    </View>
  );
}

