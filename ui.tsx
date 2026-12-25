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
  type AccessibilityState,
  type JSX,
  type ScrollRef,
  type StyleProp,
  type ViewStyle,
} from "nsh";
import {
  Badge as ShadcnBadge,
  Button as ShadcnButton,
  Card as ShadcnCard,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Label as ShadcnLabel,
  Separator,
  Slider as ShadcnSlider,
  Spinner as ShadcnSpinner,
  Switch as ShadcnSwitch,
  type BadgeSize,
  type BadgeVariant,
  type IconSource,
} from "shadcn-nsh";
import { ArrowLeft, Folder } from "nsh-icon-lucide";
import {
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

export function Dot(props: { color: string }) {
  return <View style={{ width: 7, height: 7, borderRadius: corner(4), backgroundColor: props.color }} />;
}

export function Badge(props: {
  children: string;
  variant?: BadgeVariant;
  tone?: "neutral" | "primary" | "info" | "success" | "warning" | "destructive";
  size?: BadgeSize;
}) {
  return (
    <ShadcnBadge
      variant={props.variant ?? "default"}
      tone={props.tone ?? "neutral"}
      size={props.size ?? "sm"}
      class="text-secondary-foreground"
      style={{
        backgroundColor: props.variant === "outline" ? token("background") : token("secondary"),
        borderWidth: 1,
        borderColor: token("border"),
      }}
    >
      {props.children}
    </ShadcnBadge>
  );
}

/** A skin-aware card built on shadcn-nsh's Card parts: its texture and bevel follow the active skin. */
export function Card(props: {
  testID?: string;
  title: string;
  body?: string;
  meta?: string;
  action?: JSX.Element;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children?: JSX.Element;
}) {
  const texture = cardTexture();
  const shadow = panelShadow();
  return (
    <ShadcnCard
      testID={props.testID}
      style={[
        { backgroundColor: token("card") },
        texture ? { backgroundImage: texture } : undefined,
        shadow ? { boxShadow: shadow } : undefined,
        props.style,
      ]}
    >
      <CardHeader>
        <CardTitle>{props.title}</CardTitle>
        {props.body ? <CardDescription>{props.body}</CardDescription> : null}
        {props.meta ? <CardDescription>{props.meta}</CardDescription> : null}
        {props.action ? <CardAction>{props.action}</CardAction> : null}
      </CardHeader>
      {props.children ? (
        <CardContent style={[{ flexGrow: 1 }, props.contentStyle]}>{props.children}</CardContent>
      ) : null}
    </ShadcnCard>
  );
}

/** A title-less surface for a group of controls, following the active skin. */
export function Panel(props: { style?: StyleProp<ViewStyle>; children?: JSX.Element }) {
  const texture = cardTexture();
  const shadow = panelShadow();
  return (
    <View
      style={[
        {
          borderRadius: corner(16),
          borderWidth: 1,
          borderColor: token("border"),
          backgroundColor: token("card"),
          padding: 14,
          gap: 12,
        },
        texture ? { backgroundImage: texture } : undefined,
        shadow ? { boxShadow: shadow } : undefined,
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

type ButtonVariant = "default" | "primary" | "secondary" | "outline" | "ghost" | "destructive" | "danger" | "link";
type ButtonSize = "small" | "default" | "large" | "sm" | "md" | "lg";

/** A skin-aware button with the app's label/variant names over shadcn-nsh's Button. */
export function Button(props: {
  testID?: string;
  label: string;
  accessibilityLabel?: string;
  icon?: IconSource;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  onPress: () => void;
  accessibilityState?: AccessibilityState;
  style?: StyleProp<ViewStyle>;
}) {
  const variant = props.variant ?? "default";
  const mapped =
    variant === "primary"
      ? "default"
      : variant === "danger"
        ? "destructive"
        : variant === "secondary"
          ? "outline"
          : variant === "link"
            ? "ghost"
            : variant;
  // A ghost or link button has no face, so it takes no bevel: the shadow would outline nothing.
  const shadow = mapped === "ghost" ? undefined : buttonShadow();
  return (
    <ShadcnButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={props.accessibilityState}
      icon={props.icon}
      variant={mapped}
      size={props.size === "small" || props.size === "sm" ? "sm" : props.size === "large" || props.size === "lg" ? "lg" : "md"}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[shadow ? { boxShadow: shadow } : undefined, props.style]}
    >
      {props.label}
    </ShadcnButton>
  );
}

/** A skin-aware press target built on shadcn-nsh's Button. */
export function ActionButton(props: {
  testID?: string;
  label: string;
  accessibilityLabel?: string;
  variant?: "primary" | "secondary" | "danger";
  size?: "small" | "default" | "large";
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Button
      testID={props.testID}
      label={props.label}
      accessibilityLabel={props.accessibilityLabel}
      variant={props.variant ?? "secondary"}
      size={props.size}
      disabled={props.disabled}
      onPress={props.onPress}
      style={props.style}
    />
  );
}

/** A back button with the library's arrow icon; it goes through `Button`, so it takes the skin's face and bevel. */
export function BackButton(props: { testID?: string; accessibilityLabel?: string; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      label="返回"
      accessibilityLabel={props.accessibilityLabel ?? "返回"}
      icon={ArrowLeft}
      variant="outline"
      size="small"
      onPress={props.onPress}
    />
  );
}

export function PageHeader(props: {
  backTestID: string;
  onBack: () => void;
  title: string;
  subtitle: string;
  subtitleMono?: boolean;
  badge?: string;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <BackButton testID={props.backTestID} accessibilityLabel="返回" onPress={props.onBack} />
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
    </View>
  );
}

/** An empty state on a skin-aware surface, with the library's icon, title and description. */
export function EmptyState(props: { testID?: string; title: string; description: string }) {
  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: corner(16),
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("card"),
        backgroundImage: cardTexture(),
        boxShadow: panelShadow(),
        overflow: "hidden",
      }}
    >
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon" icon={Folder} />
          <EmptyTitle>{props.title}</EmptyTitle>
          <EmptyDescription>{props.description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </View>
  );
}

export function FeedbackLine(props: {
  phase?: string | null;
  hint: string;
  progressTestID?: string;
}) {
  return (
    <>
      {props.phase ? (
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
  const status = computed(() => STATUS[props.status]);
  const tone = computed(() =>
    status().color === "danger" ? "destructive" : status().color === "primary" ? "primary" : "neutral",
  );
  return (
    <ShadcnBadge size="sm" tone={tone()}>
      {status().label}
    </ShadcnBadge>
  );
}

/** A label + input row, with the test id on the input itself so tests and accessibility target it. */
export function TextField(props: {
  testID?: string;
  label: string;
  value: string;
  placeholder?: string;
  invalid?: boolean;
  onChange: (event: { value: string }) => void;
  onSubmit?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const id = props.testID ? `field-${props.testID}` : undefined;
  return (
    <View style={[{ gap: 6, minWidth: 0 }, props.style]}>
      <ShadcnLabel htmlFor={id}>{props.label}</ShadcnLabel>
      <Input
        id={id}
        testID={props.testID}
        value={props.value}
        placeholder={props.placeholder}
        invalid={props.invalid}
        accessibilityLabel={props.label}
        onValueChange={(value) => props.onChange({ value })}
        onSubmit={() => props.onSubmit?.()}
        style={{ width: "100%" }}
      />
    </View>
  );
}

/** A search input with a clear action; the test id sits on the input itself. */
export function SearchField(props: {
  testID?: string;
  label: string;
  value: string;
  placeholder?: string;
  clear?: string;
  onChange: (event: { value: string }) => void;
  onSubmit?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const id = props.testID ? `search-${props.testID}` : undefined;
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }, props.style]}>
      <Input
        id={id}
        testID={props.testID}
        value={props.value}
        placeholder={props.placeholder}
        accessibilityLabel={props.label}
        onValueChange={(value) => props.onChange({ value })}
        onSubmit={() => props.onSubmit?.()}
        style={{ flex: 1 }}
      />
      {props.clear && props.value !== "" ? (
        <ShadcnButton
          variant="ghost"
          size="sm"
          accessibilityLabel={props.clear}
          onPress={() => props.onChange({ value: "" })}
        >
          清空
        </ShadcnButton>
      ) : null}
    </View>
  );
}

/** A slider with a visible label and the library's accessible track. */
export function Slider(props: {
  testID?: string;
  label: string;
  value: number[];
  range: { min: number; max: number; step: number };
  onChange: (event: { value: number[] }) => void;
  onCommit?: (event: { value: number[] }) => void;
}) {
  const current = computed(() => props.value[0] ?? props.range.min);
  return (
    <View testID={props.testID} style={{ gap: 8 }}>
      <ShadcnLabel>{props.label}</ShadcnLabel>
      <ShadcnSlider
        min={props.range.min}
        max={props.range.max}
        step={props.range.step}
        value={current()}
        accessibilityLabel={props.label}
        onValueChange={(value) => props.onChange({ value: [value] })}
        onValueCommit={(value) => props.onCommit?.({ value: [value] })}
      />
    </View>
  );
}

/** A switch row. */
export function Switch(props: {
  testID?: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  size?: "small" | "default" | "large";
  onChange: (event: { value: boolean }) => void;
}) {
  return (
    <ShadcnSwitch
      id={props.testID}
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      size={props.size === "small" ? "sm" : props.size === "large" ? "lg" : "md"}
      onCheckedChange={(checked) => props.onChange({ value: checked })}
    >
      {props.label}
    </ShadcnSwitch>
  );
}

/** A compact key/value list on the theme's surface colors. */
export function DescriptionList(props: { terms: string[]; details: string[] }) {
  return (
    <View style={{ gap: 0 }}>
      {props.terms.map((term, index) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingVertical: 8,
            borderBottomWidth: index === props.terms.length - 1 ? 0 : 1,
            borderColor: token("border"),
          }}
        >
          <Text style={{ fontSize: 12, color: token("muted-foreground") }}>{term}</Text>
          <Text style={{ fontSize: 12, fontWeight: 600, color: token("foreground") }}>{props.details[index] ?? ""}</Text>
        </View>
      ))}
    </View>
  );
}

export function Divider() {
  return <Separator />;
}

export function Spinner(props: {
  label?: string;
  size?: "small" | "default" | "large";
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <ShadcnSpinner
      testID={props.testID}
      size={props.size === "small" ? "sm" : props.size === "large" ? "lg" : "md"}
      tint={token("primary")}
      accessibilityLabel={props.label}
      style={props.style}
    />
  );
}

export function LogConsole(props: { lines: string[]; onClear: () => void; ref: (node: ScrollRef | undefined) => void }) {
  const copied = signal(false);
  let timer: number | undefined;
  cleanup(() => clearTimeout(timer));
  const copy = () => {
    if (props.lines.length === 0) return;
    Clipboard.writeText(props.lines.join("\n")).catch(() => undefined);
    copied.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => copied.set(false), 1500);
  };
  return (
    <Card
      title="启动日志"
      style={{ flex: 1, minHeight: 140 }}
      contentStyle={{ flex: 1, gap: 0, minHeight: 0 }}
      action={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <ShadcnButton
            accessibilityLabel="复制日志"
            variant="ghost"
            size="sm"
            onPress={copy}
          >
            {copied() ? "已复制" : "复制"}
          </ShadcnButton>
          <ShadcnButton accessibilityLabel="清空日志" variant="ghost" size="sm" onPress={props.onClear}>
            清空
          </ShadcnButton>
        </View>
      }
    >
      <Scroll ref={(node) => props.ref(node)} style={{ flex: 1 }} contentStyle={{ padding: 8, gap: 3 }}>
        <Text
          style={{
            fontSize: 11,
            lineHeight: 17,
            fontFamily: monoFont(),
            color: props.lines.length === 0 ? token("muted-foreground") : token("foreground"),
            userSelect: "text",
          }}
        >
          {props.lines.length === 0 ? "游戏的 stdout 和 stderr 会显示在这里。" : props.lines.join("\n")}
        </Text>
      </Scroll>
    </Card>
  );
}

export function message(problem: unknown): string {
  if (problem instanceof Error) return problem.message;
  if (typeof problem === "object" && problem !== null && "message" in problem) {
    return String(problem.message);
  }
  return String(problem);
}
