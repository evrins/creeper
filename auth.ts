// Microsoft sign-in for Minecraft: Java Edition. The device code flow keeps
// the password inside Microsoft's page; only Microsoft, Xbox Live and
// Minecraft services receive tokens, and they stay in this app's storage.
// Public Azure application id for Xbox Live sign-in (not a secret); replace
// it with your own registration to use this app id.
const CLIENT_ID = "c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb";
const SCOPE = "XboxLive.signin offline_access";
const DEVICE_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode";
const TOKEN_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const XBL_URL = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_URL = "https://xsts.auth.xboxlive.com/xsts/authorize";
const LOGIN_URL = "https://api.minecraftservices.com/authentication/login_with_xbox";
const PROFILE_URL = "https://api.minecraftservices.com/minecraft/profile";

/** What Microsoft's device code page needs from the user. */
export interface DeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalMs: number;
  expiresAt: number;
}

/** A signed-in Microsoft account's Minecraft session. */
export interface MicrosoftSession {
  name: string;
  uuid: string;
  accessToken: string;
  refreshToken: string;
  /** When the Minecraft access token stops working (epoch ms). */
  expiresAt: number;
  xuid: string;
}

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberOr(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function form(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
}

async function sendJson(url: string, body: string, type: string): Promise<{ status: number; json: Json }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": type, Accept: "application/json" },
    body,
  });
  let json: Json = {};
  try {
    json = record(await response.json());
  } catch {
    // A refusal without JSON still reports through its status.
  }
  return { status: response.status, json };
}

function postForm(url: string, values: Record<string, string>): Promise<{ status: number; json: Json }> {
  return sendJson(url, form(values), "application/x-www-form-urlencoded");
}

function postBody(url: string, value: unknown): Promise<{ status: number; json: Json }> {
  return sendJson(url, JSON.stringify(value), "application/json");
}

function refusal(status: number, json: Json): string {
  const description = textOf(json.error_description);
  const code = textOf(json.error);
  return description || code || `HTTP ${status}`;
}

/** Asks Microsoft for a code the user types on its page. */
export async function startDeviceCode(): Promise<DeviceCode> {
  const { status, json } = await postForm(DEVICE_URL, { client_id: CLIENT_ID, scope: SCOPE });
  const error = textOf(json.error);
  if (error !== "") throw new Error(refusal(status, json));
  const deviceCode = textOf(json.device_code);
  const userCode = textOf(json.user_code);
  const verificationUri = textOf(json.verification_uri) || textOf(json.verification_url);
  if (status >= 400 || deviceCode === "" || userCode === "" || verificationUri === "") {
    throw new Error(`Microsoft 没有返回登录代码（HTTP ${status}）`);
  }
  return {
    deviceCode,
    userCode,
    verificationUri,
    intervalMs: Math.max(1000, numberOr(json.interval, 5) * 1000),
    expiresAt: Date.now() + numberOr(json.expires_in, 900) * 1000,
  };
}

type Redeemed =
  | { kind: "pending" }
  | { kind: "slowDown" }
  | { kind: "token"; accessToken: string; refreshToken: string }
  | { kind: "failed"; message: string };

async function redeemDeviceCode(deviceCode: string): Promise<Redeemed> {
  const { status, json } = await postForm(TOKEN_URL, {
    client_id: CLIENT_ID,
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: deviceCode,
  });
  const error = textOf(json.error);
  if (error === "authorization_pending") return { kind: "pending" };
  if (error === "slow_down") return { kind: "slowDown" };
  if (error !== "") return { kind: "failed", message: refusal(status, json) };
  const accessToken = textOf(json.access_token);
  if (status >= 400 || accessToken === "") return { kind: "failed", message: `Microsoft 登录失败（HTTP ${status}）` };
  return { kind: "token", accessToken, refreshToken: textOf(json.refresh_token) };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function claims(json: Json): { token: string; uhs: string; xuid: string } {
  const displayClaims = record(json.DisplayClaims);
  const entries = Array.isArray(displayClaims.xui) ? displayClaims.xui : [];
  const first = record(entries[0]);
  return { token: textOf(json.Token), uhs: textOf(first.uhs), xuid: textOf(first.xid) };
}

function xstsFailure(value: unknown): string {
  const code = Number(value);
  switch (code) {
    case 2148916233:
      return "该微软账号还没有 Xbox 档案，请先在 minecraft.net 登录并创建档案";
    case 2148916235:
      return "该账号所在地区无法使用 Xbox";
    case 2148916236:
    case 2148916237:
      return "该账号需要先在 xbox.com 完成年龄验证";
    case 2148916238:
      return "这是儿童账号：需要成人在 account.microsoft.com/family 中加入家庭并允许联机游戏";
    default:
      return code > 0 ? `Xbox 拒绝了该账号（代码 ${code}）` : "Xbox 拒绝了该账号";
  }
}

/** Xbox Live → XSTS → Minecraft services → profile. */
async function xboxChain(msAccessToken: string, refreshToken: string): Promise<MicrosoftSession> {
  const xbl = await postBody(XBL_URL, {
    Properties: { AuthMethod: "RPS", SiteName: "user.auth.xboxlive.com", RpsTicket: `d=${msAccessToken}` },
    RelyingParty: "http://auth.xboxlive.com",
    TokenType: "JWT",
  });
  const xblClaims = claims(xbl.json);
  if (xbl.status >= 400 || xblClaims.token === "" || xblClaims.uhs === "") {
    throw new Error(`Xbox Live 登录失败（${refusal(xbl.status, xbl.json)}）`);
  }

  const xsts = await postBody(XSTS_URL, {
    Properties: { SandboxId: "RETAIL", UserTokens: [xblClaims.token] },
    RelyingParty: "rp://api.minecraftservices.com/",
    TokenType: "JWT",
  });
  const xstsClaims = claims(xsts.json);
  if (xsts.status >= 400 || xstsClaims.token === "") {
    throw new Error(xstsFailure(xsts.json.XErr));
  }

  const login = await postBody(LOGIN_URL, { identityToken: `XBL3.0 x=${xblClaims.uhs};${xstsClaims.token}` });
  const accessToken = textOf(login.json.access_token);
  if (login.status >= 400 || accessToken === "") {
    throw new Error(login.status === 429 ? "Minecraft 暂时限制了登录请求，请稍后再试" : `Minecraft 登录失败（${refusal(login.status, login.json)}）`);
  }

  const response = await fetch(PROFILE_URL, { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } });
  let profile: Json = {};
  try {
    profile = record(await response.json());
  } catch {
    // A missing profile often comes without a body.
  }
  const name = textOf(profile.name);
  const uuid = textOf(profile.id);
  if (response.status === 404) {
    throw new Error("该微软账号没有 Minecraft Java Edition 档案（或尚未在 minecraft.net 创建档案）");
  }
  if (response.status >= 400 || name === "" || uuid === "") {
    throw new Error(`无法读取 Minecraft 档案（HTTP ${response.status}）`);
  }

  return {
    name,
    uuid: dashedUuid(uuid),
    accessToken,
    refreshToken,
    expiresAt: Date.now() + numberOr(login.json.expires_in, 86_400) * 1000,
    xuid: xstsClaims.xuid,
  };
}

/** 32 hex digits to the dashed UUID Java accepts; anything else as it came. */
export function dashedUuid(id: string): string {
  const hex = id.replaceAll("-", "").toLowerCase();
  if (hex.length !== 32) return id;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Waits for the user to sign in, then signs in to Xbox Live and Minecraft. */
export async function completeDeviceCode(code: DeviceCode, cancelled: () => boolean): Promise<MicrosoftSession> {
  let interval = code.intervalMs;
  let failures = 0;
  while (Date.now() < code.expiresAt) {
    if (cancelled()) throw new Error("登录已取消");
    let redeemed: Redeemed;
    try {
      redeemed = await redeemDeviceCode(code.deviceCode);
      failures = 0;
    } catch (problem) {
      if (++failures > 3) throw problem instanceof Error ? problem : new Error(String(problem));
      await sleep(Math.min(interval, 5000));
      continue;
    }
    if (redeemed.kind === "token") return await xboxChain(redeemed.accessToken, redeemed.refreshToken);
    if (redeemed.kind === "failed") throw new Error(redeemed.message);
    if (redeemed.kind === "slowDown") interval += 5000;
    await sleep(Math.min(interval, Math.max(0, code.expiresAt - Date.now())));
  }
  throw new Error("登录代码已过期，请重新添加微软账号");
}

/** Renews an expired Minecraft session from its refresh token. */
export async function refreshMicrosoft(refreshToken: string): Promise<MicrosoftSession> {
  const { status, json } = await postForm(TOKEN_URL, {
    client_id: CLIENT_ID,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    scope: SCOPE,
  });
  const accessToken = textOf(json.access_token);
  if (status >= 400 || accessToken === "") {
    throw new Error(`微软账号登录已失效，请在设置中重新添加：${refusal(status, json)}`);
  }
  return xboxChain(accessToken, textOf(json.refresh_token) || refreshToken);
}
