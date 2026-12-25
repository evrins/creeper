import { computed, linkedSignal, openUrl, signal, Text, token, View, type ScrollRef } from "nsh";
import { IconButton } from "shadcn-nsh";
import { Settings } from "nsh-icon-lucide";
import { accountKey, type Account } from "../accounts";
import { formatMemoryMb, formatPlayTime, latestWorldSeed, seedAtlasVersion, type Instance, type LaunchWindow } from "../minecraft";
import { backdropInk, backdropMuted, corner, monoFont } from "../skin";
import { ActionButton, Badge, Button, Card, CreeperFace, DescriptionList, Divider, Dot, LogConsole, StatusPill, type Status } from "../ui";

export function MainContent(props: {
  instance: Instance;
  accounts: Account[];
  accountKey: string;
  onAccount: (key: string) => void;
  onManageAccounts: () => void;
  onSettings: () => void;
  memoryMb: number;
  window: LaunchWindow;
  status: Status;
  canLaunch: boolean;
  canDelete: boolean;
  deleting: boolean;
  onDelete: () => void;
  logs: string[];
  onLaunch: () => void;
  onStop: () => void;
  onClear: () => void;
  onLogRef: (node: ScrollRef | undefined) => void;
}) {
  const game = computed(() => props.instance);
  const running = computed(() => props.status === "running");
  const failed = computed(() => props.status === "failed");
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

  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 18 }}>
      <View testID="launch-header" style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <CreeperFace size={54} />
        <View style={{ flex: 1, gap: 7, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text testID="launch-title" style={{ fontSize: 25, fontWeight: 700, color: backdropInk() }}>{game().name}</Text>
            <Badge>{`Minecraft ${game().gameVersion}`}</Badge>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Badge>{game().loader}</Badge>
            <Badge>{`${game().mods} 个模组`}</Badge>
            <Badge>{`游玩 ${formatPlayTime(game().playTimeMs)}`}</Badge>
            <Text style={{ fontSize: 11, color: backdropMuted() }}>{`Java ${game().javaMajor}`}</Text>
          </View>
          <Text style={{ fontSize: 11, fontFamily: monoFont(), color: backdropMuted() }}>{game().path}</Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", gap: 14, alignItems: "stretch" }}>
        <View style={{ flex: 2.1, minWidth: 380 }}>
          <Card
            title="账号启动"
            body="使用所选账号启动；世界和设置仍保存在实例目录。"
            style={{ flex: 1 }}
          >
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: 600, color: token("muted-foreground") }}>账号</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <StatusPill status={props.status} />
                  <Button
                    testID="manage-accounts"
                    label="管理账号"
                    accessibilityLabel="管理账号"
                    variant="link"
                    size="small"
                    onPress={props.onManageAccounts}
                  />
                </View>
              </View>
              {props.accounts.length === 0 ? (
                <Text style={{ fontSize: 12, color: token("muted-foreground") }}>还没有账号，请在设置中添加。</Text>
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
                        {entry.kind === "microsoft" ? <Text style={{ fontSize: 10, color: token("muted-foreground") }}>微软</Text> : null}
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
                size="large"
                disabled={!props.canLaunch || running()}
                onPress={props.onLaunch}
                style={{ flex: 1 }}
              />
              {running() ? (
                <ActionButton
                  testID="stop"
                  label="结束"
                  accessibilityLabel="结束游戏"
                  size="large"
                  onPress={props.onStop}
                />
              ) : null}
            </View>

            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
              {`${game().jars.length} 个库 · 客户端 ${game().clientJar.split("/").pop()} · ${formatMemoryMb(props.memoryMb)} 堆内存 · 窗口 ${props.window.width}×${props.window.height}${props.window.fullscreen ? " 全屏" : ""}`}
            </Text>
            {failed() ? (
              <Text style={{ fontSize: 12, color: token("destructive") }}>启动失败，详情见下方日志。</Text>
            ) : null}
          </Card>
        </View>

        <View style={{ flex: 1, minWidth: 250 }}>
          <Card
            title="实例"
            style={{ flex: 1 }}
            action={
              <IconButton
                testID="instance-settings"
                icon={Settings}
                accessibilityLabel={`实例设置 ${game().name}`}
                variant="ghost"
                size="sm"
                onPress={props.onSettings}
              />
            }
          >
            <DescriptionList
              terms={["版本", "加载器", "模组"]}
              details={[game().gameVersion, game().loader, `${game().mods} 个启用`]}
            />
            <Button
              testID="open-seed-map"
              label="种子地图"
              accessibilityLabel={`打开种子地图 ${game().name}`}
              variant="outline"
              onPress={() => void openSeedMap()}
            />
            {seedProblem() ? (
              <Text testID="seed-map-error" style={{ fontSize: 11, color: token("destructive") }}>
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
            <Divider />
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>复用目录</Text>
            <Text style={{ fontSize: 11, fontFamily: monoFont(), lineHeight: 16, color: token("muted-foreground") }}>
              versions/{game().folder}
            </Text>
          </Card>
        </View>
      </View>

      <LogConsole lines={props.logs} onClear={props.onClear} ref={props.onLogRef} />
    </View>
  );
}
