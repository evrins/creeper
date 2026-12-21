import { computed, linkedSignal, Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import type { Instance } from "../minecraft";
import { backdropAccent, backdropBorder, backdropHover, backdropInk, cardTexture, corner, monoFont } from "../skin";
import { ActionButton, PageHeader } from "../ui";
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
          <View
            testID="instance-rename-card"
            style={{
              maxWidth: 620,
              borderRadius: corner(16),
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("card"),
              backgroundImage: cardTexture(),
              padding: 22,
              gap: 14,
            }}
          >
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>重命名实例</Text>
              <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
                同时修改实例文件夹与启动器记录；游戏运行时无法重命名。
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Input
                testID="rename-input"
                accessibilityLabel="实例名称"
                value={renameDraft()}
                maxLength={64}
                autoCapitalize="none"
                autoCorrect={false}
                onChange={(event) => renameDraft.set(event.value)}
                onSubmit={() => void saveRename()}
                style={{
                  flex: 1,
                  height: 38,
                  paddingHorizontal: 12,
                  fontSize: 12,
                  borderRadius: corner(9),
                  borderWidth: 1,
                  borderColor: token("input"),
                  backgroundColor: token("background"),
                  color: token("foreground"),
                }}
              />
              <ActionButton
                testID="rename-save"
                label={renameSaving() ? "正在重命名…" : "保存"}
                accessibilityLabel="保存实例名称"
                variant="primary"
                disabled={renameSaving()}
                onPress={() => void saveRename()}
                style={{ height: 38, paddingHorizontal: 16 }}
                textStyle={{ fontSize: 12 }}
              />
            </View>
            {renameProblem() ? (
              <Text testID="rename-error" style={{ fontSize: 10, color: token("destructive") }}>
                {renameProblem()}
              </Text>
            ) : renaming() ? (
              <Text style={{ fontSize: 10, color: token("muted-foreground") }}>保存后实例文件夹与启动器记录会一起更新。</Text>
            ) : null}
          </View>
        </Scroll>
      ) : tab() === "mods" ? (
        <ModsPage instance={props.instance} onChanged={props.onChanged} />
      ) : tab() === "resourcepacks" ? (
        <ResourcePacksPage instance={props.instance} onChanged={props.onChanged} />
      ) : (
        <Scroll testID="instance-settings-directory-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 14 }}>
          <View
            testID="instance-settings-directory"
            style={{
              maxWidth: 620,
              borderRadius: corner(16),
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("card"),
              backgroundImage: cardTexture(),
              padding: 22,
              gap: 14,
            }}
          >
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>{props.instance.name}</Text>
              <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
                当前实例的游戏目录；世界、模组、资源包与配置都保存在这里。
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text
                testID="instance-settings-directory-path"
                style={{ flex: 1, fontSize: 11, fontFamily: monoFont(), color: token("foreground") }}
              >
                {props.instance.path}
              </Text>
              <View
                testID="open-instance-dir"
                role="button"
                accessibilityLabel={`打开实例目录 ${props.instance.name}`}
                onPress={props.onOpenDirectory}
                hoverStyle={{ backgroundColor: token("muted") }}
                style={{
                  height: 34,
                  paddingHorizontal: 14,
                  borderRadius: corner(9),
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 1,
                  borderColor: token("input"),
                  backgroundColor: token("background"),
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>打开目录</Text>
              </View>
            </View>
          </View>
        </Scroll>
      )}
    </View>
  );
}
