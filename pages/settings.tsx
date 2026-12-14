import { Clipboard, openUrl, Scroll, signal, Text, token, View } from "nsh";
import { Input, Slider } from "nsh/base";
import { accountKey, NAME_LIMIT, type Account } from "../accounts";
import type { DeviceCode } from "../auth";
import {
  DEFAULT_GAME_ROOT,
  formatMemoryMb,
  HEAP_STEP_MB,
  MIN_HEAP_MB,
  parseWindowPx,
  type LaunchWindow,
} from "../minecraft";
import { InfoRow } from "../ui";

export type MicrosoftLogin =
  | { state: "starting" }
  | { state: "waiting"; code: DeviceCode }
  | { state: "failed"; message: string };


export function SettingsPage(props: {
  accounts: Account[];
  accountKey: string;
  onAddAccount: (name: string) => string | null;
  onRemoveAccount: (key: string) => void;
  microsoftLogin: MicrosoftLogin | null;
  onMicrosoftLogin: () => void;
  onMicrosoftCancel: () => void;
  gameDirs: string[];
  onAddDirectory: (path: string) => Promise<string | null>;
  onRemoveDirectory: (path: string) => void;
  memoryMb: number;
  memoryDefaultMb: number;
  memoryMaxMb: number;
  memoryIsDefault: boolean;
  totalMemoryMb: number | null;
  onMemory: (mb: number) => void;
  onMemoryCommit: () => void;
  onMemoryReset: () => void;
  window: LaunchWindow;
  onWindow: (window: LaunchWindow) => void;
  onBack: () => void;
}) {
  const draft = signal("");
  const problem = signal<string | null>(null);
  const accountDraft = signal("");
  const accountProblem = signal<string | null>(null);
  const widthDraft = signal(String(props.window.width));
  const heightDraft = signal(String(props.window.height));

  function saveWindow() {
    const width = parseWindowPx(widthDraft(), props.window.width);
    const height = parseWindowPx(heightDraft(), props.window.height);
    widthDraft.set(String(width));
    heightDraft.set(String(height));
    props.onWindow({ width, height, fullscreen: props.window.fullscreen });
  }

  async function add() {
    const error = await props.onAddDirectory(draft());
    if (error) {
      problem.set(error);
      return;
    }
    draft.set("");
    problem.set(null);
  }

  function addAccount() {
    const error = props.onAddAccount(accountDraft());
    if (error) {
      accountProblem.set(error);
      return;
    }
    accountDraft.set("");
    accountProblem.set(null);
  }

  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 18 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <View
          testID="settings-back"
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
        <View style={{ gap: 3 }}>
          <Text style={{ fontSize: 25, fontWeight: 700, color: token("foreground") }}>设置</Text>
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>全局设置，对所有实例生效。</Text>
        </View>
      </View>

      <Scroll testID="settings-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 14 }}>
        <View
          style={{
            maxWidth: 620,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 22,
            gap: 14,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>账号</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>离线账号按玩家名生成 UUID；微软账号通过设备代码登录。启动页从这些账号中选择。</Text>
          </View>

          {props.accounts.length === 0 ? (
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>还没有账号，添加后才能在启动页启动游戏。</Text>
          ) : (
            props.accounts.map((entry, index) => {
              const key = accountKey(entry);
              return (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingVertical: 8,
                    borderBottomWidth: index === props.accounts.length - 1 ? 0 : 1,
                    borderColor: token("border"),
                  }}
                >
                  <View style={{ width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: token("secondary") }}>
                    <Text style={{ fontSize: 11, fontWeight: 700, color: token("primary") }}>{entry.name.slice(0, 1).toUpperCase()}</Text>
                  </View>
                  <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: token("foreground") }}>{entry.name}</Text>
                  <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{entry.kind === "microsoft" ? "微软" : "离线"}</Text>
                  {key === props.accountKey ? <Text style={{ fontSize: 10, color: token("primary") }}>当前</Text> : null}
                  <View
                    testID={`account-remove:${index}`}
                    role="button"
                    accessibilityLabel={`移除账号 ${entry.name}`}
                    onPress={() => props.onRemoveAccount(key)}
                    hoverStyle={{ backgroundColor: token("muted") }}
                    style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}
                  >
                    <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
                  </View>
                </View>
              );
            })
          )}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Input
              testID="account-name"
              accessibilityLabel="玩家名"
              value={accountDraft()}
              placeholder="玩家名"
              maxLength={NAME_LIMIT}
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(event) => accountDraft.set(event.value)}
              onSubmit={addAccount}
              style={{
                flex: 1,
                height: 38,
                paddingHorizontal: 12,
                fontSize: 13,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: token("input"),
                backgroundColor: token("background"),
                color: token("foreground"),
              }}
            />
            <View
              testID="account-add"
              role="button"
              accessibilityLabel="添加账号"
              onPress={addAccount}
              hoverStyle={{ backgroundColor: token("ring") }}
              style={{
                height: 38,
                paddingHorizontal: 16,
                borderRadius: 9,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: token("primary"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>添加</Text>
            </View>
          </View>
          {accountProblem() ? (
            <Text testID="account-error" style={{ fontSize: 10, color: token("destructive") }}>{accountProblem()}</Text>
          ) : (
            <Text style={{ fontSize: 10, color: token("muted-foreground") }}>离线账号最多 {NAME_LIMIT} 个字符，同名（不分大小写）视为同一个。</Text>
          )}

          {props.microsoftLogin ? (
            <MicrosoftLoginBox login={props.microsoftLogin} onLogin={props.onMicrosoftLogin} onCancel={props.onMicrosoftCancel} />
          ) : (
            <View
              testID="account-microsoft"
              role="button"
              accessibilityLabel="添加微软账号"
              onPress={props.onMicrosoftLogin}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                height: 38,
                alignSelf: "flex-start",
                paddingHorizontal: 16,
                borderRadius: 9,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: token("primary"),
                backgroundColor: token("background"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary") }}>添加微软账号</Text>
            </View>
          )}
        </View>

        <View
          style={{
            maxWidth: 620,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 22,
            gap: 16,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>内存</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
              启动游戏时 Java 堆的大小，保存后在下一次启动生效。
            </Text>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>分配给游戏</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text testID="memory-value" style={{ fontSize: 13, fontWeight: 700, color: token("foreground") }}>
                {formatMemoryMb(props.memoryMb)}
              </Text>
              {props.memoryIsDefault ? null : (
                <View
                  testID="memory-default"
                  role="button"
                  accessibilityLabel="恢复默认内存"
                  onPress={props.onMemoryReset}
                  style={{ paddingHorizontal: 6, paddingVertical: 1 }}
                >
                  <Text style={{ fontSize: 11, color: token("primary") }}>恢复默认</Text>
                </View>
              )}
            </View>
          </View>
          <Slider
            testID="memory"
            accessibilityLabel="游戏内存"
            value={props.memoryMb}
            min={MIN_HEAP_MB}
            max={props.memoryMaxMb}
            step={HEAP_STEP_MB}
            onChange={(event) => props.onMemory(Number(event.value))}
            onChangeEnd={props.onMemoryCommit}
            trackStyle={{ height: 22, justifyContent: "center" }}
            indicatorStyle={{ height: 5, borderRadius: 3, backgroundColor: token("muted") }}
            rangeStyle={{ height: 5, borderRadius: 3, backgroundColor: token("primary") }}
            thumbStyle={{ width: 17, height: 17, borderRadius: 9, backgroundColor: token("primary"), borderWidth: 2, borderColor: token("background") }}
          />
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
            {props.totalMemoryMb === null
              ? `本机内存未知 · 默认 ${formatMemoryMb(props.memoryDefaultMb)}`
              : `本机 ${formatMemoryMb(props.totalMemoryMb)} · 默认 ${formatMemoryMb(props.memoryDefaultMb)}`}
          </Text>
          <View style={{ height: 1, backgroundColor: token("border") }} />
          <InfoRow label="本机内存" value={props.totalMemoryMb === null ? "未知" : formatMemoryMb(props.totalMemoryMb)} />
          <InfoRow label="默认大小" value={formatMemoryMb(props.memoryDefaultMb)} />
          <InfoRow label="可分配上限" value={formatMemoryMb(props.memoryMaxMb)} />
        </View>

        <View
          style={{
            maxWidth: 620,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 22,
            gap: 16,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>窗口</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
              启动时传给游戏的 --width、--height 和全屏，和 SJMCL 一样；不传时游戏自己决定，5K 屏幕上可能按整块屏幕渲染。
            </Text>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>宽</Text>
            <Input
              testID="window-width"
              accessibilityLabel="窗口宽度"
              value={widthDraft()}
              keyboardType="number-pad"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(event) => widthDraft.set(event.value)}
              onSubmit={saveWindow}
              style={{
                width: 96,
                height: 34,
                paddingHorizontal: 10,
                fontSize: 12,
                fontFamily: "Menlo",
                borderRadius: 8,
                borderWidth: 1,
                borderColor: token("input"),
                backgroundColor: token("background"),
                color: token("foreground"),
              }}
            />
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>×</Text>
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>高</Text>
            <Input
              testID="window-height"
              accessibilityLabel="窗口高度"
              value={heightDraft()}
              keyboardType="number-pad"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(event) => heightDraft.set(event.value)}
              onSubmit={saveWindow}
              style={{
                width: 96,
                height: 34,
                paddingHorizontal: 10,
                fontSize: 12,
                fontFamily: "Menlo",
                borderRadius: 8,
                borderWidth: 1,
                borderColor: token("input"),
                backgroundColor: token("background"),
                color: token("foreground"),
              }}
            />
            <View
              testID="window-save"
              role="button"
              accessibilityLabel="保存窗口大小"
              onPress={saveWindow}
              hoverStyle={{ backgroundColor: token("ring") }}
              style={{
                height: 34,
                paddingHorizontal: 14,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: token("primary"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>保存</Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>全屏启动</Text>
            <View
              testID="window-fullscreen"
              role="switch"
              accessibilityLabel="全屏启动"
              accessibilityState={{ checked: props.window.fullscreen }}
              onPress={() => props.onWindow({ ...props.window, fullscreen: !props.window.fullscreen })}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                height: 30,
                paddingHorizontal: 14,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: token("border"),
                backgroundColor: props.window.fullscreen ? token("primary") : token("background"),
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: props.window.fullscreen ? token("primary-foreground") : token("muted-foreground"),
                }}
              >
                {props.window.fullscreen ? "全屏" : "窗口"}
              </Text>
            </View>
          </View>
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>保存后在下一次启动生效。</Text>
        </View>

        <View
          style={{
            maxWidth: 620,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            padding: 22,
            gap: 14,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>游戏目录</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
              包含 versions 文件夹的游戏根目录；实例会从所有目录中汇总。
            </Text>
          </View>

          {props.gameDirs.length === 0 ? (
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>尚未添加目录，将不会显示实例。</Text>
          ) : (
            props.gameDirs.map((dir, index) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingVertical: 8,
                  borderBottomWidth: index === props.gameDirs.length - 1 ? 0 : 1,
                  borderColor: token("border"),
                }}
              >
                <Text style={{ flex: 1, fontSize: 11, fontFamily: "Menlo", color: token("foreground") }}>{dir}</Text>
                <View
                  testID={`game-dir-remove:${index}`}
                  role="button"
                  accessibilityLabel={`移除游戏目录 ${dir}`}
                  onPress={() => props.onRemoveDirectory(dir)}
                  hoverStyle={{ backgroundColor: token("muted") }}
                  style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}
                >
                  <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
                </View>
              </View>
            ))
          )}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Input
              testID="game-dir"
              accessibilityLabel="游戏目录路径"
              value={draft()}
              placeholder="/path/to/minecraft"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(event) => draft.set(event.value)}
              onSubmit={() => void add()}
              style={{
                flex: 1,
                height: 38,
                paddingHorizontal: 12,
                fontSize: 12,
                fontFamily: "Menlo",
                borderRadius: 9,
                borderWidth: 1,
                borderColor: token("input"),
                backgroundColor: token("background"),
                color: token("foreground"),
              }}
            />
            <View
              testID="game-dir-add"
              role="button"
              accessibilityLabel="添加游戏目录"
              onPress={() => void add()}
              hoverStyle={{ backgroundColor: token("ring") }}
              style={{
                height: 38,
                paddingHorizontal: 16,
                borderRadius: 9,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: token("primary"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>添加</Text>
            </View>
          </View>
          {problem() ? (
            <Text testID="game-dir-error" style={{ fontSize: 10, color: token("destructive") }}>{problem()}</Text>
          ) : (
            <Text style={{ fontSize: 10, color: token("muted-foreground") }}>例如 {DEFAULT_GAME_ROOT}</Text>
          )}
        </View>
      </Scroll>
    </View>
  );
}


function MicrosoftLoginBox(props: { login: MicrosoftLogin; onLogin: () => void; onCancel: () => void }) {
  const panel = {
    gap: 10,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: token("border"),
    backgroundColor: token("background"),
  } as const;
  const hint = { fontSize: 10, color: token("muted-foreground") } as const;
  const action = {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: token("border"),
  } as const;

  if (props.login.state === "starting") {
    return (
      <View testID="microsoft-login" style={panel}>
        <Text style={hint}>正在向 Microsoft 请求登录代码…</Text>
        <View testID="microsoft-cancel" role="button" accessibilityLabel="取消微软登录" onPress={props.onCancel} style={{ ...action, alignSelf: "flex-start" }}>
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>取消</Text>
        </View>
      </View>
    );
  }

  if (props.login.state === "failed") {
    return (
      <View testID="microsoft-login" style={panel}>
        <Text testID="microsoft-error" style={{ fontSize: 11, color: token("destructive") }}>{props.login.message}</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View testID="microsoft-retry" role="button" accessibilityLabel="重试微软登录" onPress={props.onLogin} style={action}>
            <Text style={{ fontSize: 11, color: token("primary") }}>重试</Text>
          </View>
          <View testID="microsoft-cancel" role="button" accessibilityLabel="关闭微软登录" onPress={props.onCancel} style={action}>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>关闭</Text>
          </View>
        </View>
      </View>
    );
  }

  const code = props.login.code;
  return (
    <View testID="microsoft-login" style={panel}>
      <Text style={hint}>在浏览器打开下面的页面，并输入代码：</Text>
      <Text style={{ fontFamily: "Menlo", fontSize: 11, color: token("foreground") }}>{code.verificationUri}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <Text testID="microsoft-code" style={{ fontFamily: "Menlo", fontSize: 21, fontWeight: 700, letterSpacing: 2, color: token("foreground") }}>
          {code.userCode}
        </Text>
        <View
          testID="microsoft-copy"
          role="button"
          accessibilityLabel="复制登录代码"
          onPress={() => Clipboard.writeText(code.userCode).catch(() => undefined)}
          style={action}
        >
          <Text style={{ fontSize: 11, color: token("primary") }}>复制代码</Text>
        </View>
        <View
          testID="microsoft-open"
          role="button"
          accessibilityLabel="打开 Microsoft 登录页"
          onPress={() => openUrl(code.verificationUri).catch(() => undefined)}
          style={action}
        >
          <Text style={{ fontSize: 11, color: token("primary") }}>打开登录页</Text>
        </View>
      </View>
      <Text style={hint}>等待在浏览器中完成登录…</Text>
      <View testID="microsoft-cancel" role="button" accessibilityLabel="取消微软登录" onPress={props.onCancel} style={{ ...action, alignSelf: "flex-start" }}>
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>取消</Text>
      </View>
    </View>
  );
}
