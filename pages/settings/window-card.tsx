import { signal, Text, token, View } from "nsh";
import { parseWindowPx, type LaunchWindow } from "../../minecraft";
import { Button, Card, Switch, TextField } from "../../ui";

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
    <Card
      title="窗口"
      body="启动时传给游戏的 --width、--height 和全屏，和 SJMCL 一样；不传时游戏自己决定，5K 屏幕上可能按整块屏幕渲染。"
      style={{ maxWidth: 620 }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
        <TextField
          testID="window-width"
          label="宽"
          value={widthDraft()}
          onChange={(event) => widthDraft.set(event.value)}
          onSubmit={saveWindow}
          style={{ width: 110 }}
        />
        <Text style={{ paddingBottom: 8, fontSize: 12, color: token("muted-foreground") }}>×</Text>
        <TextField
          testID="window-height"
          label="高"
          value={heightDraft()}
          onChange={(event) => heightDraft.set(event.value)}
          onSubmit={saveWindow}
          style={{ width: 110 }}
        />
        <Button testID="window-save" label="保存" accessibilityLabel="保存窗口大小" variant="default" onPress={saveWindow} />
      </View>

      <Switch
        testID="window-fullscreen"
        label="全屏启动"
        checked={props.window.fullscreen}
        onChange={(event) => props.onWindow({ ...props.window, fullscreen: event.value })}
      />
      <Text style={{ fontSize: 11, color: token("muted-foreground") }}>保存后在下一次启动生效。</Text>
    </Card>
  );
}
