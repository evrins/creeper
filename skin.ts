import { colorScheme, setTheme, signal, token, type BoxShadowLayer, type Theme } from "nsh";
import pixelFont from "./fonts/fusion-pixel-12px-zh_hans.woff2";

export type Skin = "classic" | "minecraft";

export const SKINS: { id: Skin; name: string; detail: string }[] = [
  { id: "classic", name: "经典", detail: "Creeper 默认的浅色与深色界面。" },
  { id: "minecraft", name: "Minecraft", detail: "像素字体、石质面板与方块斜角。" },
];

export const DEFAULT_SKIN: Skin = "classic";

/** The radius every corner is designed against; a theme's `radius` scales it. */
const CLASSIC_RADIUS = 12;

const MINECRAFT_THEME: Theme = {
  cssVars: {
    theme: {
      radius: "0px",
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

/** The skin in use, read by style helpers so they follow a change. */
export const activeSkin = signal<Skin>(DEFAULT_SKIN);

/** Reads a saved skin, falling back to the classic one. */
export function parseSkin(value: string | null): Skin {
  return value === "minecraft" ? "minecraft" : DEFAULT_SKIN;
}

/** Applies `skin` and makes its theme the app's current one. */
export function applySkin(skin: Skin): void {
  activeSkin.set(skin);
  setTheme(skin === "minecraft" ? MINECRAFT_THEME : null);
}

/** Scales a corner radius with the theme's `radius`, so the pixel skin squares everything. */
export function corner(points: number): number {
  return (token("radius") / CLASSIC_RADIUS) * points;
}

/** The family for paths, logs and codes: Menlo by default, the pixel face in Minecraft. */
export function monoFont(): string {
  return activeSkin() === "minecraft" ? pixelFont : "Menlo";
}

function bevel(raised: boolean): BoxShadowLayer[] | undefined {
  if (activeSkin() !== "minecraft") return undefined;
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

/** A stone panel's inset bevel in the Minecraft skin; none in the classic skin. */
export function panelShadow(): BoxShadowLayer[] | undefined {
  return bevel(false);
}

/** A raised button's bevel and drop shadow in the Minecraft skin; none in the classic skin. */
export function buttonShadow(): BoxShadowLayer[] | undefined {
  return bevel(true);
}

function tilePattern(dark: number, light: number): string {
  return [
    `repeating-linear-gradient(0deg, rgba(0, 0, 0, ${dark}) 0 2px, transparent 2px 6px, rgba(255, 255, 255, ${light}) 6px 8px, transparent 8px 12px, rgba(0, 0, 0, ${dark * 0.55}) 12px 16px)`,
    `repeating-linear-gradient(90deg, rgba(0, 0, 0, ${dark * 0.8}) 0 3px, transparent 3px 7px, rgba(255, 255, 255, ${light * 0.85}) 7px 12px, transparent 12px 16px)`,
  ].join(", ");
}

/** A blocky 16px pixel-tile pattern for the main canvas in the Minecraft skin. */
export function screenTexture(): string | undefined {
  if (activeSkin() !== "minecraft") return undefined;
  return colorScheme() === "dark" ? tilePattern(0.1, 0.022) : tilePattern(0.032, 0.045);
}

/** A dirt-like 16px pixel pattern for the sidebar in the Minecraft skin. */
export function sidebarTexture(): string | undefined {
  if (activeSkin() !== "minecraft") return undefined;
  return colorScheme() === "dark" ? tilePattern(0.16, 0.03) : tilePattern(0.05, 0.048);
}
