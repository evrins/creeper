import { Text, token, View } from "nsh";
import { formatMemoryMb, HEAP_STEP_MB, MIN_HEAP_MB } from "../../minecraft";
import { Button, Card, DescriptionList, Slider } from "../../ui";

export function MemoryCard(props: {
  memoryMb: number;
  memoryDefaultMb: number;
  memoryMaxMb: number;
  memoryIsDefault: boolean;
  totalMemoryMb: number | null;
  onMemory: (mb: number) => void;
  onMemoryCommit: () => void;
  onMemoryReset: () => void;
}) {
  return (
    <Card
      title="内存"
      body="启动游戏时 Java 堆的大小，保存后在下一次启动生效。"
      style={{ maxWidth: 620 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 12, fontWeight: 600, color: token("muted-foreground") }}>分配给游戏</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text testID="memory-value" style={{ fontSize: 14, fontWeight: 700, color: token("foreground") }}>
            {formatMemoryMb(props.memoryMb)}
          </Text>
          {props.memoryIsDefault ? null : (
            <Button
              testID="memory-default"
              label="恢复默认"
              accessibilityLabel="恢复默认内存"
              variant="link"
              size="small"
              onPress={props.onMemoryReset}
            />
          )}
        </View>
      </View>
      <Slider
        testID="memory"
        label="游戏内存"
        value={[props.memoryMb]}
        range={{ min: MIN_HEAP_MB, max: props.memoryMaxMb, step: HEAP_STEP_MB }}
        onChange={(event) => {
          const next = event.value[0];
          if (next !== undefined) props.onMemory(next);
        }}
        onCommit={(event) => {
          const next = event.value[0];
          if (next === undefined) return;
          props.onMemory(next);
          props.onMemoryCommit();
        }}
      />
      <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
        {props.totalMemoryMb === null
          ? `本机内存未知 · 默认 ${formatMemoryMb(props.memoryDefaultMb)}`
          : `本机 ${formatMemoryMb(props.totalMemoryMb)} · 默认 ${formatMemoryMb(props.memoryDefaultMb)}`}
      </Text>
      <DescriptionList
        terms={["本机内存", "默认大小", "可分配上限"]}
        details={[
          props.totalMemoryMb === null ? "未知" : formatMemoryMb(props.totalMemoryMb),
          formatMemoryMb(props.memoryDefaultMb),
          formatMemoryMb(props.memoryMaxMb),
        ]}
      />
    </Card>
  );
}
