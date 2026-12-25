import { colorScheme, signal, token, type BoxShadowLayer, type Theme } from "nsh";
import { selectTheme, type AppTheme } from "shadcn-nsh/theme";
import { nshGallery } from "shadcn-nsh/themes";
import pixelFont from "./fonts/fusion-pixel-12px-zh_hans.woff2";

export type Skin = "classic" | "minecraft" | "jolicraft";

export const SKINS: { id: Skin; name: string; detail: string }[] = [
  { id: "classic", name: "经典", detail: "Creeper 默认的浅色与深色界面。" },
  { id: "minecraft", name: "Minecraft", detail: "像素字体、石质面板与方块斜角。" },
  { id: "jolicraft", name: "Jolicraft", detail: "深色木格背景、羊皮纸卡片与绿色选中项。" },
];

export const DEFAULT_SKIN: Skin = "classic";

/** The radius every corner is designed against; a theme's `radius` scales it. */
const CLASSIC_RADIUS = 12;

const MINECRAFT_THEME: Theme = {
  cssVars: {
    theme: {
      radius: "0px",
      "radius-md": "0px",
      "radius-lg": "0px",
      "radius-xl": "0px",
      "font-sans": pixelFont,
      "font-mono": pixelFont,
    },
    light: {
      background: "#d8d1bd",
      foreground: "#1e1b16",
      card: "#c6c6c6",
      "card-foreground": "#1f1f1f",
      popover: "#d9d9d9",
      "popover-foreground": "#1f1f1f",
      primary: "#3f7a24",
      "primary-foreground": "#ffffff",
      secondary: "#b8b8b8",
      "secondary-foreground": "#1f1f1f",
      muted: "#c9c2ae",
      "muted-foreground": "#4b4437",
      accent: "#e2dccb",
      "accent-foreground": "#1f1c16",
      destructive: "#9c2520",
      border: "#3f3d37",
      input: "#3f3d37",
      ring: "#33651d",
      sidebar: "#b6a98f",
      "sidebar-foreground": "#3a3226",
      "sidebar-accent": "#9f9176",
      "sidebar-accent-foreground": "#1e1b16",
      "sidebar-border": "#4a4133",
    },
    dark: {
      background: "#171a1b",
      foreground: "#e6e8e3",
      card: "#2a2e2f",
      "card-foreground": "#e6e8e3",
      popover: "#313637",
      "popover-foreground": "#e6e8e3",
      primary: "#7fbf4d",
      "primary-foreground": "#10210a",
      secondary: "#3a3f40",
      "secondary-foreground": "#e6e8e3",
      muted: "#242829",
      "muted-foreground": "#b0b7b1",
      accent: "#3f4546",
      "accent-foreground": "#eef0ea",
      destructive: "#ff7a6e",
      border: "#5a6261",
      input: "#5a6261",
      ring: "#95d466",
      sidebar: "#101313",
      "sidebar-foreground": "#c3c9c3",
      "sidebar-accent": "#2b3131",
      "sidebar-accent-foreground": "#f0f2ed",
      "sidebar-border": "#454c4b",
    },
  },
};

const JOLICRAFT_PALETTE = {
  background: "#efe8d7",
  foreground: "#2c2114",
  card: "#ece5d2",
  "card-foreground": "#2c2114",
  popover: "#f2ecdc",
  "popover-foreground": "#2c2114",
  primary: "#5d7f35",
  "primary-foreground": "#fdf7de",
  secondary: "#cfcfb1",
  "secondary-foreground": "#3b4d22",
  muted: "#e2dac5",
  "muted-foreground": "#6f5b3d",
  accent: "#e4d9c0",
  "accent-foreground": "#2c2114",
  destructive: "#a23c26",
  border: "#302111",
  input: "#a49476",
  ring: "#8aa85e",
  sidebar: "#241910",
  "sidebar-foreground": "#d9c8a4",
  "sidebar-accent": "#6f8f3c",
  "sidebar-accent-foreground": "#fdf7de",
  "sidebar-border": "#4a3520",
};

/** Wood grid on dark wood with parchment paper cards, in light and dark alike. */
const JOLICRAFT_THEME: Theme = {
  cssVars: {
    theme: {
      radius: "2px",
      "radius-md": "2px",
      "radius-lg": "2px",
      "radius-xl": "2px",
      "font-sans": "system-ui",
      "font-mono": "monospace",
    },
    light: JOLICRAFT_PALETTE,
    dark: JOLICRAFT_PALETTE,
  },
};

/**
 * A copy of `value` with every light/dark pair collapsed to its light branch on both sides.
 * Jolicraft's palette is the same in light and dark, but the gallery spec's dark branch assumes the
 * gallery's dark ground: an outline button's face becomes a translucent `input` wash and its edge a
 * faint ink, so buttons turn grey whenever the system appearance is dark. Reading the light branch
 * for both keeps one Jolicraft.
 */
function lightInBothModes<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => lightInBothModes(item)) as unknown as T;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("light" in record && "dark" in record) {
      const light = lightInBothModes(record.light);
      return { ...record, light, dark: light } as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(record)) out[key] = lightInBothModes(item);
    return out as T;
  }
  return value;
}

/**
 * shadcn-nsh caches derived colors per selected theme, so a skin switch goes through
 * `selectTheme`: it hands NSH our skin's tokens and invalidates the library's color cache.
 * The bundled gallery spec supplies structure; the tokens come from the skin.
 */
const SKIN_APP_THEMES: Partial<Record<Skin, AppTheme>> = {
  minecraft: {
    id: "creeper-minecraft",
    label: "Minecraft",
    theme: MINECRAFT_THEME as unknown as AppTheme["theme"],
    spec: nshGallery.spec,
  },
  jolicraft: {
    id: "creeper-jolicraft",
    label: "Jolicraft",
    theme: JOLICRAFT_THEME as unknown as AppTheme["theme"],
    spec: lightInBothModes(nshGallery.spec),
  },
};

/** The skin in use, read by style helpers so they follow a change. */
export const activeSkin = signal<Skin>(DEFAULT_SKIN);

/** Reads a saved skin, falling back to the classic one. */
export function parseSkin(value: string | null): Skin {
  return value === "minecraft" || value === "jolicraft" ? value : DEFAULT_SKIN;
}

/** Applies `skin` and makes its theme the app's current one. */
export function applySkin(skin: Skin): void {
  activeSkin.set(skin);
  selectTheme(SKIN_APP_THEMES[skin] ?? null);
}

/** Scales a corner radius with the theme's `radius`, so a zero-radius skin squares everything. */
export function corner(points: number): number {
  if (activeSkin() === "jolicraft") return Math.min(points, 2);
  const radius = parseFloat(String(token("radius")));
  return ((Number.isFinite(radius) ? radius : CLASSIC_RADIUS) / CLASSIC_RADIUS) * points;
}

/** The family for paths, logs and codes: Menlo by default, the pixel face in Minecraft. */
export function monoFont(): string {
  return activeSkin() === "minecraft" ? pixelFont : "Menlo";
}

function bevel(raised: boolean): BoxShadowLayer[] | undefined {
  const skin = activeSkin();
  if (skin === "classic") return undefined;
  if (skin === "jolicraft") {
    // A 0-blur offset shadow paints a solid bar on parchment, so the drop is soft and short.
    return raised
      ? [
          { x: 1, y: 1, blur: 0, color: "#fff6ddb3", inset: true },
          { x: -1, y: -1, blur: 0, color: "#3a2a1780", inset: true },
          { x: 0, y: 2, blur: 3, color: "#00000038" },
        ]
      : [
          { x: 1, y: 1, blur: 0, color: "#f8f1dfcc", inset: true },
          { x: -1, y: -1, blur: 0, color: "#b09a76cc", inset: true },
          { x: 0, y: 3, blur: 6, color: "#00000024" },
        ];
  }
  const dark = colorScheme() === "dark";
  const highlight = dark ? "#a7b0ad80" : "#ffffffb3";
  const shadow = dark ? "#00000099" : "#4a4a4aa6";
  const layers: BoxShadowLayer[] = [
    { x: 2, y: 2, blur: 0, color: highlight, inset: true },
    { x: -2, y: -2, blur: 0, color: shadow, inset: true },
  ];
  if (raised) layers.push({ x: 0, y: 2, blur: 0, color: dark ? "#000000b3" : "#00000059" });
  return layers;
}

/** A panel's inset bevel in the Minecraft and Jolicraft skins; none in the classic skin. */
export function panelShadow(): BoxShadowLayer[] | undefined {
  return bevel(false);
}

/** A raised button's bevel and drop shadow in the Minecraft and Jolicraft skins; none in the classic skin. */
export function buttonShadow(): BoxShadowLayer[] | undefined {
  return bevel(true);
}

function tilePattern(dark: number, light: number): string {
  return [
    `repeating-linear-gradient(0deg, rgba(0, 0, 0, ${dark}) 0 2px, transparent 2px 6px, rgba(255, 255, 255, ${light}) 6px 8px, transparent 8px 12px, rgba(0, 0, 0, ${dark * 0.55}) 12px 16px)`,
    `repeating-linear-gradient(90deg, rgba(0, 0, 0, ${dark * 0.8}) 0 3px, transparent 3px 7px, rgba(255, 255, 255, ${light * 0.85}) 7px 12px, transparent 12px 16px)`,
  ].join(", ");
}

/** A blocky 16px pixel-tile pattern for Minecraft; classic and Jolicraft draw their own backgrounds. */
export function screenTexture(): string | undefined {
  if (activeSkin() !== "minecraft") return undefined;
  return colorScheme() === "dark" ? tilePattern(0.1, 0.022) : tilePattern(0.032, 0.045);
}

/** A dirt-like pixel pattern for Minecraft; classic and Jolicraft draw their own backgrounds. */
export function sidebarTexture(): string | undefined {
  if (activeSkin() !== "minecraft") return undefined;
  return colorScheme() === "dark" ? tilePattern(0.16, 0.03) : tilePattern(0.05, 0.048);
}

/** The color behind the page texture; the dark wood in Jolicraft. */
export function screenBackground(): string {
  return activeSkin() === "jolicraft" ? "#332517" : token("background");
}

/** Text placed directly on the page backdrop, which Jolicraft makes dark wood. */
export function backdropInk(): string {
  return activeSkin() === "jolicraft" ? "#f4ecd1" : token("foreground");
}

/** Secondary text placed directly on the page backdrop. */
export function backdropMuted(): string {
  return activeSkin() === "jolicraft" ? "#c9b994" : token("muted-foreground");
}

/** Accent text placed directly on the page backdrop. */
export function backdropAccent(): string {
  return activeSkin() === "jolicraft" ? "#a4bf82" : token("primary");
}

/** Rules and dividers placed directly on the page backdrop. */
export function backdropBorder(): string {
  return activeSkin() === "jolicraft" ? "#4a3520" : token("border");
}

/** Hover fill for controls that sit directly on the page backdrop. */
export function backdropHover(): string {
  return activeSkin() === "jolicraft" ? "#f4ecd114" : token("muted");
}

/** Error text placed directly on the page backdrop. */
export function backdropDanger(): string {
  return activeSkin() === "jolicraft" ? "#e58a6f" : token("destructive");
}

/** Secondary sidebar text; the sidebar is dark wood in Jolicraft. */
export function sidebarMuted(): string {
  return activeSkin() === "jolicraft" ? "#b3a07c" : token("muted-foreground");
}

/** Fill of a selected option inside a card. */
export function selectedFill(): string {
  return activeSkin() === "jolicraft" ? token("secondary") : token("background");
}
