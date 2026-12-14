/** Accounts the launcher starts the game as: offline names and Microsoft logins. */
export type Account = OfflineAccount | MicrosoftAccount;

export interface OfflineAccount {
  kind: "offline";
  name: string;
}

export interface MicrosoftAccount {
  kind: "microsoft";
  name: string;
  uuid: string;
  accessToken: string;
  refreshToken: string;
  /** When the Minecraft access token stops working (epoch ms). */
  expiresAt: number;
  xuid: string;
}

export const NAME_LIMIT = 16;

/** What a saved selection points at, independent of the name shown. */
export function accountKey(account: Account): string {
  return account.kind === "microsoft" ? `microsoft:${account.uuid.toLowerCase()}` : `offline:${account.name.toLowerCase()}`;
}

function cleanName(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, NAME_LIMIT) : "";
}

function parseAccount(value: unknown): Account | null {
  if (typeof value === "string") {
    const name = cleanName(value);
    return name === "" ? null : { kind: "offline", name };
  }
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Record<string, unknown>;
  const name = cleanName(entry.name);
  if (name === "") return null;
  if (entry.kind !== "microsoft") return { kind: "offline", name };
  const uuid = typeof entry.uuid === "string" ? entry.uuid : "";
  const refreshToken = typeof entry.refreshToken === "string" ? entry.refreshToken : "";
  if (uuid === "" || refreshToken === "") return null;
  return {
    kind: "microsoft",
    name,
    uuid,
    accessToken: typeof entry.accessToken === "string" ? entry.accessToken : "",
    refreshToken,
    expiresAt: Number.isFinite(Number(entry.expiresAt)) ? Number(entry.expiresAt) : 0,
    xuid: typeof entry.xuid === "string" ? entry.xuid : "",
  };
}

/** Saved accounts, `null` when none were saved yet; legacy name lists still read. */
export function parseAccounts(value: string | null): Account[] | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const accounts: Account[] = [];
    for (const entry of parsed) {
      const account = parseAccount(entry);
      if (account && !accounts.some((existing) => accountKey(existing) === accountKey(account))) accounts.push(account);
    }
    return accounts;
  } catch {
    return [];
  }
}

/** The key of the account a saved selection names, else the first account's. */
export function savedAccountKey(accounts: Account[], saved: string | null): string | null {
  if (saved !== null) {
    const exact = accounts.find((account) => accountKey(account) === saved);
    if (exact) return accountKey(exact);
    // Selections saved before keys were used hold an offline player's name.
    const named = accounts.find((account) => account.name.toLowerCase() === saved.toLowerCase());
    if (named) return accountKey(named);
  }
  return accounts[0] ? accountKey(accounts[0]) : null;
}
