import { Text, token, View } from "nsh";
import { Slider } from "nsh/base";
import { formatMemoryMb, HEAP_STEP_MB, MIN_HEAP_MB } from "../../minecraft";
import { InfoRow } from "../../ui";
import { cardTexture, corner, panelShadow } from "../../skin";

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
        indicatorStyle={{ height: 5, borderRadius: corner(3), backgroundColor: token("muted") }}
        rangeStyle={{ height: 5, borderRadius: corner(3), backgroundColor: token("primary") }}
        thumbStyle={{ width: 17, height: 17, borderRadius: corner(9), backgroundColor: token("primary"), borderWidth: 2, borderColor: token("background") }}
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
  );
}
