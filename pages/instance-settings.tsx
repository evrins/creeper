import { computed, linkedSignal, Scroll, signal, Text, token, View } from "nsh";
import type { Instance } from "../minecraft";
import { backdropAccent, backdropBorder, backdropHover, backdropInk, backdropMuted, monoFont } from "../skin";
import { Button, Card, PageHeader, TextField } from "../ui";
import { ModsPage } from "./mods";
import { ResourcePacksPage } from "./resourcepacks";

type InstanceSettingsTab = "general" | "mods" | "resourcepacks" | "directory";

const TABS: { id: InstanceSettingsTab; label: string }[] = [
  { id: "general", label: "实例信息" },
  { id: "mods", label: "管理模组" },
  { id: "resourcepacks", label: "管理资源包" },
  { id: "directory", label: "实例目录" },
];

export function InstanceSettingsPage(props: {
  instance: Instance;
  onOpenDirectory: () => void;
  onChanged: () => void;
  onRename: (name: string) => Promise<string | null>;
  onBack: () => void;
}) {
  const tab = signal<InstanceSettingsTab>("general");
  const renameDraft = signal(props.instance.name);
  const renameProblem = linkedSignal<string | null>(() => {
    void props.instance.path;
    return null;
  });
  const renameSaving = signal(false);
  const renaming = computed(() => props.instance.name !== renameDraft().trim().slice(0, 64));

  async function saveRename() {
    if (renameSaving()) return;
    renameSaving.set(true);
    renameProblem.set(null);
    const problem = await props.onRename(renameDraft());
    renameSaving.set(false);
    if (problem) {
      renameProblem.set(problem);
      return;
    }
    renameDraft.set(props.instance.name);
  }

  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 16 }}>
      <PageHeader
        backTestID="instance-settings-back"
        onBack={props.onBack}
        title="实例设置"
        subtitle={`${props.instance.name} · ${props.instance.path}`}
        subtitleMono
      />

      <View
        testID="instance-settings-tabs"
        role="tablist"
        style={{ flexDirection: "row", alignItems: "center", gap: 4, borderBottomWidth: 1, borderColor: backdropBorder() }}
      >
        {TABS.map((entry) => {
          const selected = tab() === entry.id;
          return (
            <View
              testID={`instance-settings-tab:${entry.id}`}
              role="tab"
              accessibilityLabel={entry.label}
              accessibilityState={{ selected }}
              onPress={() => tab.set(entry.id)}
              hoverStyle={{ backgroundColor: backdropHover() }}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 9,
                marginBottom: -1,
                borderBottomWidth: 2,
                borderColor: selected ? backdropAccent() : "transparent",
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: selected ? 700 : 600,
                  color: selected ? backdropAccent() : backdropInk(),
                }}
              >
                {entry.label}
              </Text>
            </View>
          );
        })}
      </View>

      {tab() === "general" ? (
        <Scroll testID="instance-settings-general-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 14 }}>
          <Card
            testID="instance-rename-card"
            title="重命名实例"
            body="同时修改实例文件夹与启动器记录；游戏运行时无法重命名。"
            style={{ maxWidth: 620 }}
          >
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
              <TextField
                testID="rename-input"
                label="实例名称"
                value={renameDraft()}
                invalid={renameProblem() !== null}
                onChange={(event) => renameDraft.set(event.value)}
                onSubmit={() => void saveRename()}
                style={{ flex: 1 }}
              />
              <Button
                testID="rename-save"
                label={renameSaving() ? "正在重命名…" : "保存"}
                accessibilityLabel="保存实例名称"
                variant="default"
                disabled={renameSaving()}
                onPress={() => void saveRename()}
              />
            </View>
            {renameProblem() ? (
              <Text testID="rename-error" style={{ fontSize: 11, color: token("destructive") }}>
                {renameProblem()}
              </Text>
            ) : renaming() ? (
              <Text style={{ fontSize: 11, color: token("muted-foreground") }}>保存后实例文件夹与启动器记录会一起更新。</Text>
            ) : null}
          </Card>
        </Scroll>
      ) : tab() === "mods" ? (
        <ModsPage instance={props.instance} onChanged={props.onChanged} />
      ) : tab() === "resourcepacks" ? (
        <ResourcePacksPage instance={props.instance} onChanged={props.onChanged} />
      ) : (
        <Scroll testID="instance-settings-directory-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 14 }}>
          <Card
            testID="instance-settings-directory"
            title={props.instance.name}
            body="当前实例的游戏目录；世界、模组、资源包与配置都保存在这里。"
            style={{ maxWidth: 620 }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text
                testID="instance-settings-directory-path"
                style={{ flex: 1, fontSize: 12, fontFamily: monoFont(), color: token("foreground") }}
              >
                {props.instance.path}
              </Text>
              <Button
                testID="open-instance-dir"
                label="打开目录"
                accessibilityLabel={`打开实例目录 ${props.instance.name}`}
                variant="outline"
                onPress={props.onOpenDirectory}
              />
            </View>
          </Card>
        </Scroll>
      )}
    </View>
  );
}
