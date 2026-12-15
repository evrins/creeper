import { Clipboard, colorScheme, computed, Image, Scroll, signal, Text, token, View, type ScrollRef } from "nsh";
import { corner, monoFont, panelShadow } from "./skin";
import grassBlock from "./textures/grass-block.png";

export type Status = "idle" | "starting" | "running" | "exited" | "failed";

export const STATUS: Record<Status, { label: string; color: "muted" | "primary" | "danger" }> = {
  idle: { label: "就绪", color: "muted" },
  starting: { label: "启动中", color: "primary" },
  running: { label: "运行中", color: "primary" },
  exited: { label: "已退出", color: "muted" },
  failed: { label: "启动失败", color: "danger" },
};

/** A day as `YYYY-MM-DD`, in local time; empty when the value names no day. */
export function formatDay(value: number | string | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const GRASS_TILE = 64;

/** A Jolicraft background tiled with grass_block blocks, resizing with the window. */
export function GrassBlockBackground() {
  const grid = signal({ columns: 24, rows: 16 });
  return (
    <View
      testID="grass-background"
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" }}
      onLayout={(event) => {
        const columns = Math.ceil(event.bounds.size.width / GRASS_TILE);
        const rows = Math.ceil(event.bounds.size.height / GRASS_TILE);
        const current = grid();
        if (current.columns !== columns || current.rows !== rows) grid.set({ columns, rows });
      }}
    >
      {Array.from({ length: grid().rows }, () => (
        <View style={{ flexDirection: "row", height: GRASS_TILE }}>
          {Array.from({ length: grid().columns }, () => (
            <Image src={grassBlock} fadeDuration={0} style={{ width: GRASS_TILE, height: GRASS_TILE }} />
          ))}
        </View>
      ))}
      <View
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: colorScheme() === "dark" ? "#1714118c" : "#f3e8d28c",
        }}
      />
    </View>
  );
}

/** A creeper's face, drawn as pixels from the theme's primary. */
export function CreeperFace(props: { size?: number }) {
  const size = computed(() => props.size ?? 32);
  const cell = computed(() => size() / 8);
  return (
    <View
      style={{
        width: size(),
        height: size(),
        borderRadius: corner(size() * 0.22),
        overflow: "hidden",
        backgroundColor: token("primary"),
      }}
    >
      {Array.from({ length: 8 }, (_, y) => (
        <View style={{ flexDirection: "row", height: cell() }}>
          {Array.from({ length: 8 }, (_, x) => {
            const eye = y >= 2 && y <= 3 && ((x >= 1 && x <= 2) || (x >= 5 && x <= 6));
            const mouth = y >= 4 && y <= 5 && x >= 3 && x <= 4;
            return eye || mouth ? (
              <View style={{ width: cell(), height: cell(), backgroundColor: "#12200f" }} />
            ) : (
              <View style={{ width: cell(), height: cell() }} />
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function Badge(props: { children: string }) {
  return (
    <View
      style={{
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: corner(999),
        backgroundColor: token("secondary"),
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: 600, color: token("secondary-foreground") }}>{props.children}</Text>
    </View>
  );
}

export function Dot(props: { color: string }) {
  return <View style={{ width: 7, height: 7, borderRadius: corner(4), backgroundColor: props.color }} />;
}



export function StatusPill(props: { status: Status }) {
  const view = computed(() => STATUS[props.status]);
  const color = computed(() =>
    view().color === "primary"
      ? token("primary")
      : view().color === "danger"
        ? token("destructive")
        : token("muted-foreground"),
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: corner(999), backgroundColor: token("secondary") }}>
      <Dot color={color()} />
      <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>{view().label}</Text>
    </View>
  );
}

export function LogConsole(props: { lines: string[]; onClear: () => void; ref: (node: ScrollRef | undefined) => void }) {
  const copied = signal(false);
  let timer: number | undefined;
  const copy = () => {
    if (props.lines.length === 0) return;
    Clipboard.writeText(props.lines.join("\n")).catch(() => undefined);
    copied.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => copied.set(false), 1500);
  };
  return (
    <View style={{ flex: 1, minHeight: 140, borderRadius: corner(16), borderWidth: 1, borderColor: token("border"), backgroundColor: token("card"), boxShadow: panelShadow(), overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 11, borderBottomWidth: 1, borderColor: token("border") }}>
        <Dot color={token("primary")} />
        <Text style={{ fontSize: 12, fontWeight: 600, color: token("foreground") }}>启动日志</Text>
        <View style={{ flex: 1 }} />
        <View onPress={copy} role="button" accessibilityLabel="复制日志" style={{ paddingHorizontal: 6, paddingVertical: 2 }}>
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{copied() ? "已复制" : "复制"}</Text>
        </View>
        <View onPress={props.onClear} role="button" accessibilityLabel="清空日志" style={{ paddingHorizontal: 6, paddingVertical: 2 }}>
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>清空</Text>
        </View>
      </View>
      <Scroll ref={(node) => props.ref(node)} style={{ flex: 1 }} contentStyle={{ padding: 14, gap: 3 }}>
        <Text style={{ fontSize: 11, lineHeight: 17, fontFamily: monoFont(), color: props.lines.length === 0 ? token("muted-foreground") : token("foreground"), userSelect: "text" }}>
          {props.lines.length === 0 ? "游戏的 stdout 和 stderr 会显示在这里。" : props.lines.join("\n")}
        </Text>
      </Scroll>
    </View>
  );
}


export function InfoRow(props: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
      <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{props.label}</Text>
      <Text style={{ fontSize: 11, fontWeight: 600, color: token("foreground") }}>{props.value}</Text>
    </View>
  );
}

export function message(problem: unknown): string {
  if (problem instanceof Error) return problem.message;
  if (typeof problem === "object" && problem !== null && "message" in problem) {
    return String((problem as { message: unknown }).message);
  }
  return String(problem);
}
