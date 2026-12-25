import { Clipboard, openUrl, Text, token, View } from "nsh";
import type { DeviceCode } from "../../auth";
import { corner, monoFont } from "../../skin";
import { Button } from "../../ui";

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
  const hint = { fontSize: 11, color: token("muted-foreground") } as const;

  if (props.login.state === "starting") {
    return (
      <View testID="microsoft-login" style={panel}>
        <Text style={hint}>正在向 Microsoft 请求登录代码…</Text>
        <Button testID="microsoft-cancel" label="取消" accessibilityLabel="取消微软登录" variant="outline" size="small" onPress={props.onCancel} style={{ alignSelf: "flex-start" }} />
      </View>
    );
  }

  if (props.login.state === "failed") {
    return (
      <View testID="microsoft-login" style={panel}>
        <Text testID="microsoft-error" style={{ fontSize: 12, color: token("destructive") }}>{props.login.message}</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button testID="microsoft-retry" label="重试" accessibilityLabel="重试微软登录" variant="default" size="small" onPress={props.onLogin} />
          <Button testID="microsoft-cancel" label="关闭" accessibilityLabel="关闭微软登录" variant="outline" size="small" onPress={props.onCancel} />
        </View>
      </View>
    );
  }

  const code = props.login.code;
  return (
    <View testID="microsoft-login" style={panel}>
      <Text style={hint}>在浏览器打开下面的页面，并输入代码：</Text>
      <Text style={{ fontFamily: monoFont(), fontSize: 12, color: token("foreground") }}>{code.verificationUri}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <Text testID="microsoft-code" style={{ fontFamily: monoFont(), fontSize: 21, fontWeight: 700, letterSpacing: 2, color: token("foreground") }}>
          {code.userCode}
        </Text>
        <Button
          testID="microsoft-copy"
          label="复制代码"
          accessibilityLabel="复制登录代码"
          variant="outline"
          size="small"
          onPress={() => Clipboard.writeText(code.userCode).catch(() => undefined)}
        />
        <Button
          testID="microsoft-open"
          label="打开登录页"
          accessibilityLabel="打开 Microsoft 登录页"
          variant="default"
          size="small"
          onPress={() => openUrl(code.verificationUri).catch(() => undefined)}
        />
      </View>
      <Text style={hint}>等待在浏览器中完成登录…</Text>
      <Button testID="microsoft-cancel" label="取消" accessibilityLabel="取消微软登录" variant="outline" size="small" onPress={props.onCancel} style={{ alignSelf: "flex-start" }} />
    </View>
  );
}
