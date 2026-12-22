import { Text, token, View } from "nsh";
import { Input, Select } from "nsh/base";
import type { Instance } from "../../minecraft";
import { CONTENT_KINDS, SEARCH_SORTS, type ContentKind, type ContentSource, type SearchSort } from "../../modrinth";
import { CONTENT_SOURCES, sourceName } from "../../sources";
import { backdropDanger, backdropMuted, buttonShadow, corner, monoFont } from "../../skin";

export function DiscoverTargetBar(props: {
  instances: Instance[];
  roots: string[];
  source: ContentSource;
  kind: ContentKind;
  sort: SearchSort;
  gameVersion: string | null;
  versions: string[];
  versionsLoading: boolean;
  versionsError: string | null;
  newModpack: boolean;
  chosenInstance: number;
  chosenRoot: number;
  instanceDraft: string;
  draft: string;
  worldNames: string[];
  world: string | null;
  onSelectInstance: (index: number) => void;
  onToggleNewInstance: () => void;
  onSelectRoot: (index: number) => void;
  onInstanceDraft: (value: string) => void;
  onDraft: (value: string) => void;
  onSubmitSearch: () => void;
  onChangeKind: (kind: ContentKind) => void;
  onChangeSource: (source: ContentSource) => void;
  onChangeSort: (sort: SearchSort) => void;
  onChangeGameVersion: (version: string | null) => void;
  onOpenVersions: () => void;
  onSelectWorld: (name: string) => void;
}) {
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: backdropMuted() }}>来源</Text>
        {CONTENT_SOURCES.map((entry) => {
          const current = entry.source === props.source;
          return (
            <View
              testID={`discover-source:${entry.source}`}
              role="button"
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: current }}
              onPress={() => props.onChangeSource(entry.source)}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 5,
                borderRadius: corner(999),
                borderWidth: 1,
                borderColor: current ? token("primary") : token("border"),
                backgroundColor: current ? token("secondary") : token("background"),
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                {entry.label}
              </Text>
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: backdropMuted() }}>
          {props.newModpack ? "新建实例" : "安装到"}
        </Text>
        {props.instances.length === 0 ? (
          <Text style={{ fontSize: 11, color: backdropMuted() }}>
            {props.roots.length === 0
              ? "没有可用的游戏实例，请先在设置中添加游戏目录。"
              : "没有可用的游戏实例，可以直接新建一个。"}
          </Text>
        ) : (
          props.instances.map((entry, index) => {
            const current = !props.newModpack && index === props.chosenInstance;
            return (
              <View
                testID={`discover-instance:${entry.folder}`}
                role="button"
                accessibilityLabel={`安装到 ${entry.name}`}
                accessibilityState={{ selected: current }}
                onPress={() => props.onSelectInstance(index)}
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
                <Text style={{ fontSize: 10, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                  {`${entry.name} · ${entry.gameVersion}`}
                </Text>
              </View>
            );
          })
        )}
        {props.kind === "modpack" && props.roots.length > 0 ? (
          <View
            testID="discover-new-instance"
            role="button"
            accessibilityLabel="新建游戏实例"
            accessibilityState={{ selected: props.newModpack }}
            onPress={props.onToggleNewInstance}
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: corner(999),
              borderWidth: 1,
              borderColor: props.newModpack ? token("primary") : token("border"),
              backgroundColor: props.newModpack ? token("secondary") : token("background"),
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: 600, color: props.newModpack ? token("foreground") : token("primary") }}>
              + 新建实例
            </Text>
          </View>
        ) : null}
      </View>

      {props.newModpack ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Text style={{ fontSize: 11, fontWeight: 600, color: backdropMuted() }}>游戏目录</Text>
            {props.roots.map((entry, index) => {
              const current = index === props.chosenRoot;
              return (
                <View
                  testID={`discover-root:${entry}`}
                  role="button"
                  accessibilityLabel={`新建实例到 ${entry}`}
                  accessibilityState={{ selected: current }}
                  onPress={() => props.onSelectRoot(index)}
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
            })}
          </View>
          <Input
            testID="discover-instance-name"
            accessibilityLabel="新实例名称"
            value={props.instanceDraft}
            placeholder="实例名称（默认使用整合包名称）"
            maxLength={64}
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(event) => props.onInstanceDraft(event.value)}
            style={{
              width: 320,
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
        </View>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Input
          testID="discover-search"
          accessibilityLabel={`搜索 ${sourceName(props.source)}`}
          value={props.draft}
          placeholder="搜索整合包、模组、世界、资源包、光影、数据包"
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => props.onDraft(event.value)}
          onSubmit={props.onSubmitSearch}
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
        <Text style={{ fontSize: 11, fontWeight: 600, color: backdropMuted() }}>版本</Text>
        <Select
          accessibilityLabel="搜索的 Minecraft 版本"
          items={[
            { value: "all", title: "全部版本" },
            ...props.versions.map((version) => ({ value: version, title: version })),
          ]}
          value={props.gameVersion ?? "all"}
          onChange={(event) => {
            const value = event.value;
            props.onChangeGameVersion(value === null || value === "all" ? null : value);
          }}
          onOpenChange={(event) => {
            if (event.open) props.onOpenVersions();
          }}
          searchable
          searchTestID="discover-game-version-search"
          searchAccessibilityLabel="搜索 Minecraft 版本"
          searchPlaceholder="筛选版本…"
          placeholder="全部版本"
          popupStyle={{
            borderRadius: corner(10),
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
          }}
          itemStyle={{ fontSize: 11, fontFamily: monoFont(), color: token("foreground") }}
          trigger={
            <View
              testID="discover-game-version"
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                height: 40,
                minWidth: 116,
                paddingHorizontal: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                borderRadius: corner(10),
                borderWidth: 1,
                borderColor: token("input"),
                backgroundColor: token("background"),
              }}
            >
              <Text style={{ fontSize: 11, fontFamily: monoFont(), color: token("foreground") }}>
                {props.gameVersion ?? "全部版本"}
              </Text>
              <Text style={{ fontSize: 9, color: token("muted-foreground") }}>▾</Text>
            </View>
          }
          renderItem={(entry) => (
            <View testID={`discover-game-version-option:${entry.value}`}>
              <Text style={{ fontSize: 11, fontFamily: monoFont(), color: token("foreground") }}>{entry.title}</Text>
            </View>
          )}
        />
        {props.versionsLoading ? (
          <Text style={{ fontSize: 10, color: backdropMuted() }}>加载版本…</Text>
        ) : props.versionsError ? (
          <Text style={{ fontSize: 10, color: backdropDanger() }}>版本列表加载失败</Text>
        ) : null}
        <View
          testID="discover-submit"
          role="button"
          accessibilityLabel="搜索"
          onPress={props.onSubmitSearch}
          hoverStyle={{ backgroundColor: token("ring") }}
          style={{
            height: 40,
            paddingHorizontal: 20,
            borderRadius: corner(10),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
            boxShadow: buttonShadow(),
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>搜索</Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {CONTENT_KINDS.map((entry) => {
          const current = entry.kind === props.kind;
          return (
            <View
              testID={`discover-kind:${entry.kind}`}
              role="button"
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: current }}
              onPress={() => props.onChangeKind(entry.kind)}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                paddingHorizontal: 13,
                paddingVertical: 7,
                borderRadius: corner(999),
                borderWidth: 1,
                borderColor: current ? token("primary") : token("border"),
                backgroundColor: current ? token("secondary") : token("background"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                {entry.label}
              </Text>
            </View>
          );
        })}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: backdropMuted() }}>排序</Text>
        {SEARCH_SORTS.map((entry) => {
          const current = entry.sort === props.sort;
          return (
            <View
              testID={`discover-sort:${entry.sort}`}
              role="button"
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: current }}
              onPress={() => props.onChangeSort(entry.sort)}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                paddingHorizontal: 11,
                paddingVertical: 5,
                borderRadius: corner(999),
                borderWidth: 1,
                borderColor: current ? token("primary") : token("border"),
                backgroundColor: current ? token("secondary") : token("background"),
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                {entry.label}
              </Text>
            </View>
          );
        })}
      </View>

      {props.kind === "datapack" || props.kind === "world" ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text style={{ fontSize: 11, fontWeight: 600, color: backdropMuted() }}>安装到世界</Text>
          {props.worldNames.length === 0 ? (
            <Text style={{ fontSize: 11, color: backdropMuted() }}>此实例还没有世界，先在游戏中创建一个。</Text>
          ) : (
            props.worldNames.map((name) => {
              const current = name === props.world;
              return (
                <View
                  testID={`discover-world:${name}`}
                  role="button"
                  accessibilityLabel={`世界 ${name}`}
                  accessibilityState={{ selected: current }}
                  onPress={() => props.onSelectWorld(name)}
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
                  <Text style={{ fontSize: 10, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                    {name}
                  </Text>
                </View>
              );
            })
          )}
        </View>
      ) : null}
    </View>
  );
}
