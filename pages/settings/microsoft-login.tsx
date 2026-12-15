import { Clipboard, openUrl, Text, token, View } from "nsh";
import type { DeviceCode } from "../../auth";
import { corner, monoFont } from "../../skin";

export type MicrosoftLogin =
  | { state: "starting" }
  | { state: "waiting"; code: DeviceCode }
  | { state: "failed"; message: string };

export function MicrosoftLoginBox(props: { login: MicrosoftLogin; onLogin: () => void; onCancel: () => void }) {
  const panel = {
    gap: 10,
    padding: 14,
    borderRadius: corner(10),
    borderWidth: 1,
    borderColor: token("border"),
    backgroundColor: token("background"),
  } as const;
  const hint = { fontSize: 10, color: token("muted-foreground") } as const;
  const action = {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: corner(6),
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
      <Text style={{ fontFamily: monoFont(), fontSize: 11, color: token("foreground") }}>{code.verificationUri}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <Text testID="microsoft-code" style={{ fontFamily: monoFont(), fontSize: 21, fontWeight: 700, letterSpacing: 2, color: token("foreground") }}>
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
