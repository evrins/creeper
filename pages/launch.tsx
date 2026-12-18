import { computed, linkedSignal, openUrl, signal, Text, token, View, type ScrollRef } from "nsh";
import { Input } from "nsh/base";
import { accountKey, type Account } from "../accounts";
import { formatMemoryMb, formatPlayTime, latestWorldSeed, seedAtlasVersion, type Instance, type LaunchWindow } from "../minecraft";
import { corner, monoFont } from "../skin";
import { ActionButton, Badge, Card, CreeperFace, Dot, InfoRow, LogConsole, StatusPill, type Status } from "../ui";

export function MainContent(props: {
  instance: Instance;
  accounts: Account[];
  accountKey: string;
  onAccount: (key: string) => void;
  onManageAccounts: () => void;
  onManageMods: () => void;
  onManageResourcePacks: () => void;
  onOpenDirectory: () => void;
  memoryMb: number;
  window: LaunchWindow;
  status: Status;
  canLaunch: boolean;
  canDelete: boolean;
  deleting: boolean;
  onDelete: () => void;
  onRename: (name: string) => Promise<string | null>;
  logs: string[];
  onLaunch: () => void;
  onStop: () => void;
  onClear: () => void;
  onLogRef: (node: ScrollRef | undefined) => void;
}) {
  const game = computed(() => props.instance);
  const running = computed(() => props.status === "running");
  const failed = computed(() => props.status === "failed");
  const renaming = linkedSignal(() => {
    void game().path;
    return false;
  });
  const renameDraft = signal("");
  const renameProblem = linkedSignal<string | null>(() => {
    void game().path;
    return null;
  });
  const renameSaving = signal(false);
  const seedProblem = linkedSignal<string | null>(() => {
    void game().path;
    return null;
  });

  async function openSeedMap() {
    seedProblem.set(null);
    const version = seedAtlasVersion(game().gameVersion);
    if (version === null) {
      seedProblem.set(`暂不支持 Minecraft ${game().gameVersion} 的种子地图`);
      return;
    }
    const seed = await latestWorldSeed(game().path).catch(() => null);
    if (seed === null) {
      seedProblem.set("未在实例存档中找到世界种子");
      return;
    }
    const url = `https://mm.metapod.cc/?seed=${seed}&mc=${version}&dim=0&lang=zh`;
    try {
      const result = await openUrl(url);
      if (!result.opened) seedProblem.set(`没有可以打开 ${url} 的应用`);
    } catch {
      seedProblem.set("无法打开种子地图");
    }
  }

  function beginRename() {
    if (!props.canDelete) return;
    renameDraft.set(game().name);
    renameProblem.set(null);
    renaming.set(true);
  }

  function cancelRename() {
    renameProblem.set(null);
    renaming.set(false);
  }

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
    renaming.set(false);
  }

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
          <Text style={{ fontSize: 11, fontFamily: monoFont(), color: token("muted-foreground") }}>{game().path}</Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", gap: 14, alignItems: "stretch" }}>
        <Card style={{ flex: 2.1, minWidth: 380, padding: 20, gap: 14 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <View style={{ gap: 3, flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>账号启动</Text>
              <Text style={{ fontSize: 11, color: token("muted-foreground") }}>使用所选账号启动；世界和设置仍保存在实例目录。</Text>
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
                {props.accounts.map((entry) => {
                  const key = accountKey(entry);
                  const current = key === props.accountKey;
                  return (
                    <View
                      testID={`account:${entry.name}`}
                      role="button"
                      accessibilityLabel={`账号 ${entry.name}`}
                      accessibilityState={{ selected: current }}
                      onPress={() => props.onAccount(key)}
                      hoverStyle={{ backgroundColor: token("muted") }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: corner(999),
                        borderWidth: 1,
                        borderColor: current ? token("primary") : token("input"),
                        backgroundColor: current ? token("secondary") : token("background"),
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>{entry.name}</Text>
                      {entry.kind === "microsoft" ? <Text style={{ fontSize: 9, color: token("muted-foreground") }}>微软</Text> : null}
                      {current ? <Dot color={token("primary")} /> : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <ActionButton
              testID="launch"
              label={running() ? "游戏运行中" : props.status === "starting" ? "正在启动…" : "启动游戏"}
              variant={running() ? "secondary" : "primary"}
              disabled={!props.canLaunch || running()}
              onPress={props.onLaunch}
              style={{
                flex: 1,
                height: 44,
                borderRadius: corner(10),
                borderWidth: 0,
                backgroundColor: running() ? token("muted") : token("primary"),
                opacity: props.canLaunch || running() ? 1 : 0.45,
              }}
              textStyle={{ fontSize: 14, fontWeight: 700 }}
            />
            {running() ? (
              <ActionButton
                testID="stop"
                label="结束"
                accessibilityLabel="结束游戏"
                onPress={props.onStop}
                style={{ height: 44, paddingHorizontal: 16, borderRadius: corner(10) }}
                textStyle={{ fontSize: 12 }}
              />
            ) : null}
          </View>

          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
            {`${game().jars.length} 个库 · 客户端 ${game().clientJar.split("/").pop()} · ${formatMemoryMb(props.memoryMb)} 堆内存 · 窗口 ${props.window.width}×${props.window.height}${props.window.fullscreen ? " 全屏" : ""}`}
          </Text>
          {failed() ? (
            <Text style={{ fontSize: 11, color: token("destructive") }}>启动失败，详情见下方日志。</Text>
          ) : null}
        </Card>

        <Card style={{ flex: 1, minWidth: 250, padding: 20, gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 13, fontWeight: 700, color: token("foreground") }}>实例</Text>
            {renaming() ? null : (
              <View
                testID="rename-instance"
                role="button"
                accessibilityLabel={`重命名实例 ${game().name}`}
                accessibilityState={{ disabled: !props.canDelete }}
                onPress={beginRename}
                hoverStyle={props.canDelete ? { backgroundColor: token("muted") } : undefined}
                style={{ paddingHorizontal: 7, paddingVertical: 3, borderRadius: corner(6) }}
              >
                <Text style={{ fontSize: 10, color: props.canDelete ? token("primary") : token("muted-foreground") }}>重命名</Text>
              </View>
            )}
          </View>
          {renaming() ? (
            <View style={{ gap: 8 }}>
              <Input
                testID="rename-input"
                accessibilityLabel="实例名称"
                value={renameDraft()}
                maxLength={64}
                autoFocus
                selectTextOnFocus
                autoCapitalize="none"
                autoCorrect={false}
                onChange={(event) => renameDraft.set(event.value)}
                onSubmit={() => void saveRename()}
                style={{
                  height: 36,
                  paddingHorizontal: 10,
                  fontSize: 12,
                  borderRadius: corner(8),
                  borderWidth: 1,
                  borderColor: token("input"),
                  backgroundColor: token("background"),
                  color: token("foreground"),
                }}
              />
              {renameProblem() ? (
                <Text testID="rename-error" style={{ fontSize: 10, color: token("destructive") }}>
                  {renameProblem()}
                </Text>
              ) : (
                <Text style={{ fontSize: 10, color: token("muted-foreground") }}>同时修改实例文件夹与启动器记录。</Text>
              )}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <ActionButton
                  testID="rename-save"
                  label={renameSaving() ? "正在重命名…" : "保存"}
                  accessibilityLabel="保存实例名称"
                  variant="primary"
                  disabled={renameSaving()}
                  onPress={() => void saveRename()}
                  style={{ flex: 1 }}
                />
                <ActionButton
                  testID="rename-cancel"
                  label="取消"
                  accessibilityLabel="取消重命名"
                  onPress={cancelRename}
                  style={{ paddingHorizontal: 12 }}
                />
              </View>
            </View>
          ) : null}
          <InfoRow label="版本" value={game().gameVersion} />
          <InfoRow label="加载器" value={game().loader} />
          <InfoRow label="模组" value={`${game().mods} 个启用`} />
          <View
            testID="manage-mods"
            role="button"
            accessibilityLabel="管理模组"
            onPress={props.onManageMods}
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{
              height: 34,
              borderRadius: corner(9),
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("background"),
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>管理模组</Text>
          </View>
          <View
            testID="manage-resourcepacks"
            role="button"
            accessibilityLabel="管理资源包"
            onPress={props.onManageResourcePacks}
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{
              height: 34,
              borderRadius: corner(9),
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("background"),
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>管理资源包</Text>
          </View>
          <View
            testID="open-instance-dir"
            role="button"
            accessibilityLabel={`打开实例目录 ${game().name}`}
            onPress={props.onOpenDirectory}
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{
              height: 34,
              borderRadius: corner(9),
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("background"),
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>打开目录</Text>
          </View>
          <View
            testID="open-seed-map"
            role="button"
            accessibilityLabel={`打开种子地图 ${game().name}`}
            onPress={() => void openSeedMap()}
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{
              height: 34,
              borderRadius: corner(9),
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("background"),
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>种子地图</Text>
          </View>
          {seedProblem() ? (
            <Text testID="seed-map-error" style={{ fontSize: 10, color: token("destructive") }}>
              {seedProblem()}
            </Text>
          ) : null}
          <ActionButton
            testID="delete-instance"
            label={props.deleting ? "正在删除…" : "删除实例"}
            accessibilityLabel={`删除实例 ${game().name}`}
            variant="danger"
            disabled={!props.canDelete}
            onPress={props.onDelete}
          />
          <View style={{ height: 1, backgroundColor: token("border") }} />
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>复用目录</Text>
          <Text style={{ fontSize: 10, fontFamily: monoFont(), lineHeight: 16, color: token("muted-foreground") }}>
            versions/{game().folder}
          </Text>
        </Card>
      </View>

      <LogConsole lines={props.logs} onClear={props.onClear} ref={props.onLogRef} />
    </View>
  );
}
