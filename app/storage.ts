import { Storage } from "nsh";
import { NAME_LIMIT, parseAccounts, savedAccountKey, type Account } from "../accounts";
import { parseSkin, type Skin } from "../skin";
import {
  DEFAULT_GAME_ROOT,
  DEFAULT_WINDOW,
  discoverInstances,
  normalizeGameDir,
  parseWindowPx,
  systemMemoryMb,
  type Instance,
  type LaunchWindow,
} from "../minecraft";

const USERNAME_KEY = "creeper.username";
const MEMORY_KEY = "creeper.memoryMb";
const WINDOW_WIDTH_KEY = "creeper.windowWidth";
const WINDOW_HEIGHT_KEY = "creeper.windowHeight";
const FULLSCREEN_KEY = "creeper.fullscreen";
const GAME_DIRS_KEY = "creeper.gameDirs";
const ACCOUNTS_KEY = "creeper.accounts";
const ACCOUNT_KEY = "creeper.account";
const SKIN_KEY = "creeper.skin";

/** A saved heap in MB, or `null` when it was never chosen. */
export function storedHeap(value: string | null): number | null {
  if (value === null) return null;
  const mb = Number.parseInt(value, 10);
  return Number.isSafeInteger(mb) && mb > 0 ? mb : null;
}

/** The saved game roots; SJMCL's own root until the user chooses others. */
export function storedGameDirs(value: string | null): string[] {
  if (value === null) return [DEFAULT_GAME_ROOT];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [DEFAULT_GAME_ROOT];
    const dirs = parsed
      .filter((entry): entry is string => typeof entry === "string")
      .map(normalizeGameDir)
      .filter((entry) => entry !== "");
    return [...new Set(dirs)];
  } catch {
    return [DEFAULT_GAME_ROOT];
  }
}

export interface BootData {
  instances: Instance[];
  gameDirs: string[];
  accounts: Account[];
  accountKey: string | null;
  memoryMb: number | null;
  window: LaunchWindow | null;
  totalMb: number | null;
  skin: Skin;
}

export async function loadBootData(): Promise<BootData> {
  const [storedName, storedAccountsValue, storedAccount, memory, storedDirs, totalMb, storedWidth, storedHeight, storedFullscreen, storedSkin] =
    await Promise.all([
      Storage.getItem(USERNAME_KEY).catch(() => null),
      Storage.getItem(ACCOUNTS_KEY).catch(() => null),
      Storage.getItem(ACCOUNT_KEY).catch(() => null),
      Storage.getItem(MEMORY_KEY).catch(() => null),
      Storage.getItem(GAME_DIRS_KEY).catch(() => null),
      systemMemoryMb().catch(() => null),
      Storage.getItem(WINDOW_WIDTH_KEY).catch(() => null),
      Storage.getItem(WINDOW_HEIGHT_KEY).catch(() => null),
      Storage.getItem(FULLSCREEN_KEY).catch(() => null),
      Storage.getItem(SKIN_KEY).catch(() => null),
    ]);
  const gameDirs = storedGameDirs(storedDirs);
  const instances = await discoverInstances(gameDirs);
  // Until accounts are saved: the old player name, else the first profile.
  const saved = parseAccounts(storedAccountsValue);
  const seeded = storedName?.trim().slice(0, NAME_LIMIT) || instances[0]?.players[0]?.name || "";
  const accountList: Account[] = saved ?? (seeded === "" ? [] : [{ kind: "offline", name: seeded }]);
  const storedWindow =
    storedWidth === null && storedHeight === null && storedFullscreen === null
      ? null
      : {
          width: parseWindowPx(storedWidth, DEFAULT_WINDOW.width),
          height: parseWindowPx(storedHeight, DEFAULT_WINDOW.height),
          fullscreen: storedFullscreen === "true",
        };
  return {
    instances,
    gameDirs,
    accounts: accountList,
    accountKey: savedAccountKey(accountList, storedAccount),
    memoryMb: storedHeap(memory),
    window: storedWindow,
    totalMb,
    skin: parseSkin(storedSkin),
  };
}

export function persistMemory(mb: number): void {
  Storage.setItem(MEMORY_KEY, String(mb)).catch(() => undefined);
}

export function clearMemory(): void {
  Storage.removeItem(MEMORY_KEY).catch(() => undefined);
}

export function persistWindow(next: LaunchWindow): void {
  Storage.setItem(WINDOW_WIDTH_KEY, String(next.width)).catch(() => undefined);
  Storage.setItem(WINDOW_HEIGHT_KEY, String(next.height)).catch(() => undefined);
  Storage.setItem(FULLSCREEN_KEY, String(next.fullscreen)).catch(() => undefined);
}

export function persistGameDirs(dirs: string[]): void {
  Storage.setItem(GAME_DIRS_KEY, JSON.stringify(dirs)).catch(() => undefined);
}

export function persistAccounts(next: Account[]): void {
  Storage.setItem(ACCOUNTS_KEY, JSON.stringify(next)).catch(() => undefined);
}

export function persistSelectedAccount(key: string): void {
  Storage.setItem(ACCOUNT_KEY, key).catch(() => undefined);
}

export function clearSelectedAccount(): void {
  Storage.removeItem(ACCOUNT_KEY).catch(() => undefined);
}

export function persistSkin(skin: Skin): void {
  Storage.setItem(SKIN_KEY, skin).catch(() => undefined);
}
