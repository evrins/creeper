import {
  cleanup,
  Clipboard,
  computed,
  Image,
  Scroll,
  signal,
  Text,
  token,
  View,
  type JSX,
  type ScrollRef,
  type StyleProp,
  type ViewStyle,
} from "nsh";
import {
  backdropDanger,
  backdropInk,
  backdropMuted,
  buttonShadow,
  cardTexture,
  corner,
  monoFont,
  panelShadow,
} from "./skin";
import woodTile from "./textures/wood-tile.png";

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

const WOOD_TILE_WIDTH = 48;
const WOOD_TILE_HEIGHT = 56;

/** A tiled Jolicraft wood-block background that resizes with its container. */
export function WoodTileBackground(props: { testID?: string; shade?: number; style?: StyleProp<ViewStyle> }) {
  const grid = signal({ columns: 19, rows: 13 });
  return (
    <View
      testID={props.testID}
      style={[
        { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
        props.style,
      ]}
      onLayout={(event) => {
        const columns = Math.max(1, Math.ceil(event.bounds.size.width / WOOD_TILE_WIDTH));
        const rows = Math.max(1, Math.ceil(event.bounds.size.height / WOOD_TILE_HEIGHT));
        const current = grid();
        if (current.columns !== columns || current.rows !== rows) grid.set({ columns, rows });
      }}
    >
      {Array.from({ length: grid().rows }, () => (
        <View style={{ flexDirection: "row", height: WOOD_TILE_HEIGHT }}>
          {Array.from({ length: grid().columns }, () => (
            <Image src={woodTile} fadeDuration={0} style={{ width: WOOD_TILE_WIDTH, height: WOOD_TILE_HEIGHT }} />
          ))}
        </View>
      ))}
      {props.shade ? (
        <View
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: `rgba(0, 0, 0, ${props.shade})`,
          }}
        />
      ) : null}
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

export function Card(props: { testID?: string; style?: StyleProp<ViewStyle>; children?: JSX.Element }) {
  return (
    <View
      testID={props.testID}
      style={[
        {
          borderRadius: corner(16),
          borderWidth: 1,
          borderColor: token("border"),
          backgroundColor: token("card"),
          backgroundImage: cardTexture(),
          boxShadow: panelShadow(),
        },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

export function ActionButton(props: {
  testID?: string;
  label: string;
  accessibilityLabel?: string;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: { fontSize?: number; fontWeight?: 600 | 700 };
}) {
  const variant = computed(() => props.variant ?? "secondary");
  const disabled = computed(() => props.disabled ?? false);
  const primary = computed(() => variant() === "primary");
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={props.disabled !== undefined ? { disabled: disabled() } : undefined}
      onPress={() => {
        if (!disabled()) props.onPress();
      }}
      hoverStyle={disabled() ? undefined : { backgroundColor: primary() ? token("ring") : token("muted") }}
      style={[
        {
          height: 34,
          paddingHorizontal: 14,
          borderRadius: corner(9),
          alignItems: "center",
          justifyContent: "center",
          borderWidth: primary() ? 0 : 1,
          borderColor: token("border"),
          backgroundColor: primary() ? token("primary") : token("background"),
          boxShadow: primary() ? buttonShadow() : undefined,
          opacity: disabled() ? 0.45 : 1,
        },
        props.style,
      ]}
    >
      <Text
        style={{
          fontSize: props.textStyle?.fontSize ?? 11,
          fontWeight: props.textStyle?.fontWeight ?? (primary() ? 700 : 600),
          color: primary()
            ? token("primary-foreground")
            : variant() === "danger"
              ? token("destructive")
              : token("foreground"),
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function BackButton(props: { testID: string; accessibilityLabel?: string; onPress: () => void }) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel ?? "返回实例"}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token("muted") }}
      style={{
        width: 38,
        height: 38,
        borderRadius: corner(10),
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("background"),
      }}
    >
      <Text style={{ fontSize: 16, fontWeight: 600, color: token("foreground") }}>←</Text>
    </View>
  );
}

export function PageHeader(props: {
  backTestID: string;
  onBack: () => void;
  title: string;
  subtitle: string;
  subtitleMono?: boolean;
  badge?: string;
  icon?: JSX.Element;
  right?: JSX.Element;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <BackButton testID={props.backTestID} onPress={props.onBack} />
      {props.icon ?? null}
      <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ fontSize: 25, fontWeight: 700, color: backdropInk() }}>{props.title}</Text>
          {props.badge ? <Badge>{props.badge}</Badge> : null}
        </View>
        <Text
          style={{
            fontSize: 11,
            fontFamily: props.subtitleMono ? monoFont() : undefined,
            color: backdropMuted(),
            numberOfLines: 1,
          }}
        >
          {props.subtitle}
        </Text>
      </View>
      {props.right ?? null}
    </View>
  );
}

export function EmptyState(props: {
  testID?: string;
  title: string;
  description: string;
  iconSize?: number;
  action?: JSX.Element;
}) {
  return (
    <Card testID={props.testID} style={{ alignItems: "center", gap: 8, padding: 36 }}>
      <CreeperFace size={props.iconSize ?? 34} />
      <Text style={{ fontSize: 14, fontWeight: 600, color: token("foreground") }}>{props.title}</Text>
      <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{props.description}</Text>
      {props.action ?? null}
    </Card>
  );
}

export function FeedbackLine(props: {
  problem: string | null;
  notice: string | null;
  phase?: string | null;
  hint: string;
  errorTestID?: string;
  noticeTestID?: string;
  progressTestID?: string;
  noticeLines?: number;
}) {
  return (
    <>
      {props.problem ? (
        <Text testID={props.errorTestID} style={{ fontSize: 11, color: backdropDanger() }}>
          {props.problem}
        </Text>
      ) : props.notice ? (
        <Text
          testID={props.noticeTestID}
          style={{ fontSize: 11, color: backdropMuted(), numberOfLines: props.noticeLines }}
        >
          {props.notice}
        </Text>
      ) : props.phase ? (
        <Text testID={props.progressTestID} style={{ fontSize: 10, color: backdropMuted() }}>
          {props.phase}
        </Text>
      ) : (
        <Text style={{ fontSize: 10, color: backdropMuted() }}>{props.hint}</Text>
      )}
    </>
  );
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const copy = () => {
    if (props.lines.length === 0) return;
    Clipboard.writeText(props.lines.join("\n")).catch(() => undefined);
    copied.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => copied.set(false), 1500);
  };
  return (
    <Card style={{ flex: 1, minHeight: 140, overflow: "hidden" }}>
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
    </Card>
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
