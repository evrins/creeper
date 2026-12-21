import {
  computed,
  Image,
  Picker,
  resource,
  Scroll,
  signal,
  Text,
  token,
  View,
  type PickedFile,
} from "nsh";
import { AlertDialog, Input, type AlertDialogResult } from "nsh/base";
import {
  formatModSize,
  installResourcePacks,
  listResourcePacks,
  removeResourcePack,
  setResourcePackEnabled,
  type Instance,
  type ResourcePackEntry,
} from "../minecraft";
import { backdropAccent, backdropDanger, backdropInk, backdropMuted, cardTexture, corner, monoFont, panelShadow } from "../skin";
import { ActionButton, Badge, CreeperFace, Dot, EmptyState, formatDay, message } from "../ui";

function ResourcePackRow(props: {
  pack: ResourcePackEntry;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
}) {
  return (
    <View
      testID={`resourcepack:${props.pack.name}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: corner(12),
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("card"),
        backgroundImage: cardTexture(),
        boxShadow: panelShadow(),
        opacity: props.busy ? 0.5 : 1,
      }}
    >
      {props.pack.iconUrl ? (
        <Image
          src={props.pack.iconUrl}
          style={{
            width: 40,
            height: 40,
            borderRadius: corner(9),
            backgroundColor: token("secondary"),
            opacity: props.pack.enabled ? 1 : 0.55,
          }}
        />
      ) : (
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: corner(9),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: props.pack.enabled ? token("secondary") : token("muted"),
            opacity: props.pack.enabled ? 1 : 0.55,
          }}
        >
          <CreeperFace size={30} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ fontSize: 13, fontWeight: 600, color: token("foreground"), numberOfLines: 1 }}>
          {props.pack.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <Dot color={props.pack.enabled ? token("primary") : token("muted-foreground")} />
          <Text
            style={{
              fontSize: 10,
              fontWeight: 600,
              color: props.pack.enabled ? token("primary") : token("muted-foreground"),
            }}
          >
            {props.pack.enabled ? "已启用" : "已禁用"}
          </Text>
          {props.pack.packFormat !== null ? (
            <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{`· 格式 ${props.pack.packFormat}`}</Text>
          ) : null}
          {props.pack.directory ? (
            <Text style={{ fontSize: 10, color: token("muted-foreground") }}>· 文件夹</Text>
          ) : null}
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
            {`· ${formatModSize(props.pack.size)}`}
          </Text>
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
            {`· ${formatDay(props.pack.modifiedMs)}`}
          </Text>
        </View>
        {props.pack.description ? (
          <Text style={{ fontSize: 10, color: token("muted-foreground"), numberOfLines: 1 }}>
            {props.pack.description}
          </Text>
        ) : null}
      </View>
      <View
        testID={`resourcepack-toggle:${props.pack.name}`}
        role="button"
        accessibilityLabel={`${props.pack.enabled ? "禁用" : "启用"}资源包 ${props.pack.title}`}
        accessibilityState={{ disabled: props.busy }}
        onPress={props.onToggle}
        hoverStyle={props.busy ? undefined : { backgroundColor: token("muted") }}
        style={{
          height: 30,
          paddingHorizontal: 11,
          borderRadius: corner(8),
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: token("border"),
          backgroundColor: token("background"),
        }}
      >
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("foreground") }}>
          {props.pack.enabled ? "禁用" : "启用"}
        </Text>
      </View>
      <View
        testID={`resourcepack-remove:${props.pack.name}`}
        role="button"
        accessibilityLabel={`移除资源包 ${props.pack.title}`}
        accessibilityState={{ disabled: props.busy }}
        onPress={props.onRemove}
        hoverStyle={props.busy ? undefined : { backgroundColor: token("muted") }}
        style={{
          height: 30,
          paddingHorizontal: 9,
          borderRadius: corner(8),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
      </View>
    </View>
  );
}

export function ResourcePacksPage(props: {
  instance: Instance;
  onChanged: () => void;
}) {
  const packs = resource(
    () => props.instance.path,
    (path) => listResourcePacks(path),
  );
  const pending = signal<string | null>(null);
  const problem = signal<string | null>(null);
  const notice = signal<string | null>(null);
  const list = computed(() => packs() ?? []);
  const enabledCount = computed(() => list().filter((entry) => entry.enabled).length);
  const loading = computed(() => packs.state() === "unresolved" || packs.state() === "pending");
  const query = signal("");
  const needle = computed(() => query().trim().toLowerCase());
  const searching = computed(() => needle() !== "");
  function matches(entry: ResourcePackEntry): boolean {
    const text = needle();
    if (text === "") return true;
    return (
      entry.title.toLowerCase().includes(text) ||
      entry.name.toLowerCase().includes(text) ||
      entry.description.toLowerCase().includes(text)
    );
  }
  const filtered = computed(() => list().filter(matches));
  const noMatches = computed(() => searching() && filtered().length === 0);

  function changed() {
    props.onChanged();
    packs.refetch();
  }

  async function toggle(entry: ResourcePackEntry) {
    if (pending() !== null) return;
    pending.set(entry.name);
    problem.set(null);
    notice.set(null);
    try {
      await setResourcePackEnabled(entry, !entry.enabled);
      changed();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  async function remove(entry: ResourcePackEntry) {
    if (pending() !== null) return;
    let answer: AlertDialogResult;
    try {
      answer = await AlertDialog.show({
        title: "移除资源包",
        description: `将从实例 ${props.instance.name} 中删除 ${entry.title}${entry.directory ? " 文件夹" : ""}。`,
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
      await removeResourcePack(entry);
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
        filters: [{ name: "Minecraft 资源包", extensions: ["zip"] }],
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
      const count = await installResourcePacks(props.instance.path, files);
      notice.set(`已添加 ${count} 个资源包${skipped > 0 ? `，跳过 ${skipped} 个过大的文件` : ""}`);
      changed();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  return (
    <View style={{ flex: 1, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 18, fontWeight: 700, color: backdropInk() }}>资源包</Text>
            <Badge>{`${enabledCount()} / ${list().length} 已启用`}</Badge>
          </View>
          <Text
            style={{
              fontSize: 11,
              fontFamily: monoFont(),
              color: backdropMuted(),
              numberOfLines: 1,
            }}
          >
            {`${props.instance.name} · ${props.instance.path}/resourcepacks`}
          </Text>
        </View>
        <ActionButton
          testID="resourcepacks-add"
          label={pending() === "add" ? "正在导入…" : "添加资源包"}
          accessibilityLabel="添加资源包"
          variant="primary"
          disabled={pending() !== null}
          onPress={() => void add()}
          style={{ height: 38, paddingHorizontal: 16 }}
          textStyle={{ fontSize: 12 }}
        />
      </View>

      {list().length > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Input
            testID="resourcepacks-search"
            accessibilityLabel="搜索资源包"
            value={query()}
            placeholder="搜索资源包名称、文件名或描述"
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(event) => query.set(event.value)}
            style={{
              flex: 1,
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
          {query() !== "" ? (
            <View
              testID="resourcepacks-search-clear"
              role="button"
              accessibilityLabel="清空搜索"
              onPress={() => query.set("")}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                width: 36,
                height: 36,
                borderRadius: corner(10),
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: token("border"),
                backgroundColor: token("background"),
              }}
            >
              <Text style={{ fontSize: 14, color: token("muted-foreground") }}>×</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {problem() ? (
        <Text testID="resourcepacks-error" style={{ fontSize: 11, color: backdropDanger() }}>
          {problem()}
        </Text>
      ) : null}
      {notice() ? (
        <Text testID="resourcepacks-notice" style={{ fontSize: 11, color: backdropAccent() }}>
          {notice()}
        </Text>
      ) : null}
      {!problem() && !notice() ? (
        <Text style={{ fontSize: 10, color: backdropMuted() }}>
          名称、描述与图标读取自资源包自身的 pack.mcmeta 和 pack.png；启用状态在下次启动游戏时生效。
        </Text>
      ) : null}

      <Scroll testID="resourcepacks-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 8 }}>
        {loading() ? (
          <Text style={{ paddingVertical: 12, fontSize: 12, color: backdropMuted() }}>
            正在读取资源包…
          </Text>
        ) : list().length === 0 ? (
          <EmptyState
            title="此实例还没有资源包"
            description="点击右上角“添加资源包”导入 .zip 文件，或在发现页安装资源包。"
          />
        ) : noMatches() ? (
          <EmptyState
            testID="resourcepacks-no-matches"
            title="没有匹配的资源包"
            description={`没有名称、文件名或描述包含“${query().trim()}”的资源包。`}
          />
        ) : (
          filtered().map((entry) => (
            <ResourcePackRow
              pack={entry}
              busy={pending() === entry.name}
              onToggle={() => void toggle(entry)}
              onRemove={() => void remove(entry)}
            />
          ))
        )}
      </Scroll>
    </View>
  );
}
