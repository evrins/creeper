import { signal, Text, token, View } from "nsh";
import { Combobox, ComboboxContent, Label } from "shadcn-nsh";
import type { Instance } from "../../minecraft";
import { CONTENT_KINDS, SEARCH_SORTS, type ContentKind, type ContentSource, type SearchSort } from "../../modrinth";
import { CONTENT_SOURCES, sourceName } from "../../sources";
import { Button, Panel, SearchField, TextField } from "../../ui";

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
  const versionQuery = signal("");
  const versionItems = () => {
    const query = versionQuery().trim();
    const listed = query === "" ? props.versions.slice(0, 10) : props.versions;
    return [
      { value: "all", title: "全部版本" },
      ...listed.map((version) => ({ value: version, title: version })),
      ...(query === "" && props.versions.length > 10
        ? [{ value: "__more", title: "输入以搜索更多版本…", disabled: true }]
        : []),
      ...(props.versionsLoading ? [{ value: "__loading", title: "正在加载版本…", disabled: true }] : []),
      ...(props.versionsError ? [{ value: "__error", title: "版本列表加载失败，重新打开重试", disabled: true }] : []),
    ];
  };

  return (
    <Panel style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>来源</Text>
        {CONTENT_SOURCES.map((entry) => {
          const current = entry.source === props.source;
          return (
            <Button
              testID={`discover-source:${entry.source}`}
              label={entry.label}
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: current }}
              variant={current ? "default" : "outline"}
              size="small"
              onPress={() => props.onChangeSource(entry.source)}
            />
          );
        })}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>
          {props.newModpack ? "新建实例" : "安装到"}
        </Text>
        {props.instances.length === 0 ? (
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
            {props.roots.length === 0
              ? "没有可用的游戏实例，请先在设置中添加游戏目录。"
              : "没有可用的游戏实例，可以直接新建一个。"}
          </Text>
        ) : (
          props.instances.map((entry, index) => {
            const current = !props.newModpack && index === props.chosenInstance;
            return (
              <Button
                testID={`discover-instance:${entry.folder}`}
                label={`${entry.name} · ${entry.gameVersion}`}
                accessibilityLabel={`安装到 ${entry.name}`}
                accessibilityState={{ selected: current }}
                variant={current ? "default" : "outline"}
                size="small"
                onPress={() => props.onSelectInstance(index)}
              />
            );
          })
        )}
        {props.kind === "modpack" && props.roots.length > 0 ? (
          <Button
            testID="discover-new-instance"
            label="+ 新建实例"
            accessibilityLabel="新建游戏实例"
            accessibilityState={{ selected: props.newModpack }}
            variant={props.newModpack ? "default" : "outline"}
            size="small"
            onPress={props.onToggleNewInstance}
          />
        ) : null}
      </View>

      {props.newModpack ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>游戏目录</Text>
            {props.roots.map((entry, index) => {
              const current = index === props.chosenRoot;
              return (
                <Button
                  testID={`discover-root:${entry}`}
                  label={entry}
                  accessibilityLabel={`新建实例到 ${entry}`}
                  accessibilityState={{ selected: current }}
                  variant={current ? "default" : "outline"}
                  size="small"
                  onPress={() => props.onSelectRoot(index)}
                />
              );
            })}
          </View>
          <TextField
            testID="discover-instance-name"
            label="新实例名称"
            value={props.instanceDraft}
            placeholder="实例名称（默认使用整合包名称）"
            onChange={(event) => props.onInstanceDraft(event.value)}
            style={{ width: 320 }}
          />
        </View>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
        <View style={{ flex: 1, gap: 8 }}>
          <Label>搜索内容</Label>
          <SearchField
            testID="discover-search"
            label={`搜索 ${sourceName(props.source)}`}
            value={props.draft}
            placeholder="搜索整合包、模组、世界、资源包、光影、数据包"
            clear="清空搜索"
            onChange={(event) => props.onDraft(event.value)}
            onSubmit={props.onSubmitSearch}
          />
        </View>
        <View style={{ gap: 8 }}>
          <Label htmlFor="discover-version">搜索的 Minecraft 版本</Label>
          <Combobox
            id="discover-version"
            value={props.gameVersion ?? "all"}
            placeholder="全部版本"
            onOpen={props.onOpenVersions}
            onValueChange={(value) => {
              versionQuery.set("");
              props.onChangeGameVersion(value === "all" || value === null ? null : value);
            }}
          >
            <ComboboxContent
              testID="discover-game-version"
              accessibilityLabel="搜索的 Minecraft 版本"
              items={versionItems()}
              filterable
              onQueryChange={(event) => {
                versionQuery.set(event.query);
                props.onOpenVersions();
              }}
            />
          </Combobox>
        </View>
        <Button
          testID="discover-submit"
          label="搜索"
          accessibilityLabel="搜索"
          variant="default"
          onPress={props.onSubmitSearch}
        />
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {CONTENT_KINDS.map((entry) => {
          const current = entry.kind === props.kind;
          return (
            <Button
              testID={`discover-kind:${entry.kind}`}
              label={entry.label}
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: current }}
              variant={current ? "default" : "outline"}
              size="small"
              onPress={() => props.onChangeKind(entry.kind)}
            />
          );
        })}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>排序</Text>
        {SEARCH_SORTS.map((entry) => {
          const current = entry.sort === props.sort;
          return (
            <Button
              testID={`discover-sort:${entry.sort}`}
              label={entry.label}
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: current }}
              variant={current ? "default" : "outline"}
              size="small"
              onPress={() => props.onChangeSort(entry.sort)}
            />
          );
        })}
      </View>

      {props.kind === "datapack" || props.kind === "world" ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>安装到世界</Text>
          {props.worldNames.length === 0 ? (
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>此实例还没有世界，先在游戏中创建一个。</Text>
          ) : (
            props.worldNames.map((name) => {
              const current = name === props.world;
              return (
                <Button
                  testID={`discover-world:${name}`}
                  label={name}
                  accessibilityLabel={`世界 ${name}`}
                  accessibilityState={{ selected: current }}
                  variant={current ? "default" : "outline"}
                  size="small"
                  onPress={() => props.onSelectWorld(name)}
                />
              );
            })
          )}
        </View>
      ) : null}
    </Panel>
  );
}
