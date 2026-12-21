import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { parseWindowPx, type LaunchWindow } from "../../minecraft";
import { buttonShadow, cardTexture, corner, monoFont, panelShadow } from "../../skin";

export function WindowCard(props: {
  window: LaunchWindow;
  onWindow: (window: LaunchWindow) => void;
}) {
  const widthDraft = signal(String(props.window.width));
  const heightDraft = signal(String(props.window.height));

  function saveWindow() {
    const width = parseWindowPx(widthDraft(), props.window.width);
    const height = parseWindowPx(heightDraft(), props.window.height);
    widthDraft.set(String(width));
    heightDraft.set(String(height));
    props.onWindow({ width, height, fullscreen: props.window.fullscreen });
  }

  return (
    <View
      style={{
        maxWidth: 620,
        borderRadius: corner(16),
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("card"),
        backgroundImage: cardTexture(),
        boxShadow: panelShadow(),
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
            fontFamily: monoFont(),
            borderRadius: corner(8),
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
            fontFamily: monoFont(),
            borderRadius: corner(8),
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
            borderRadius: corner(8),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
            boxShadow: buttonShadow(),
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
            borderRadius: corner(8),
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: props.window.fullscreen ? token("primary") : token("background"),
            boxShadow: props.window.fullscreen ? buttonShadow() : undefined,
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
  );
}
