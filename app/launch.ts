import process, { type ChildProcess } from "process";
import type { Account } from "../accounts";
import { refreshMicrosoft, type MicrosoftSession } from "../auth";
import { ensureInstanceFiles } from "../install";
import {
  formatMemoryMb,
  planLaunch,
  playerUuid,
  validateInstance,
  type Instance,
  type LaunchAccount,
  type LaunchWindow,
} from "../minecraft";

export interface StartLaunchOptions {
  game: Instance;
  account: Account;
  memoryMb: number;
  window: LaunchWindow;
  onLog: (line: string) => void;
  onSaveMicrosoft: (session: MicrosoftSession) => void;
  onStarted: (child: ChildProcess, startedAt: number) => void;
  onExit: (code: number | null | undefined, startedAt: number) => void;
}

export async function startGameProcess(options: StartLaunchOptions): Promise<void> {
  const { account, memoryMb, window, onLog } = options;
  let game = options.game;
  onLog(`准备启动 ${game.name}`);
  onLog(
    `Java ${game.javaMajor} · 内存 ${formatMemoryMb(memoryMb)} · 窗口 ${window.width}×${window.height}${window.fullscreen ? " 全屏" : ""} · 实例 ${game.folder}`,
  );
  const missing = await validateInstance(game);
  if (missing.length > 0) {
    onLog(`发现缺少 ${missing.length} 个文件，正在自动下载…`);
    game = await ensureInstanceFiles(game, {
      onProgress: (progress) =>
        onLog(progress.total > 0 ? `${progress.label} ${progress.done}/${progress.total}` : progress.label),
    });
    const remaining = await validateInstance(game);
    if (remaining.length > 0) {
      throw new Error(
        `缺少 ${remaining.length} 个文件：${remaining.slice(0, 3).join("、")}${remaining.length > 3 ? " 等" : ""}`,
      );
    }
  }
  let launchAccount: LaunchAccount;
  if (account.kind === "offline") {
    const uuid = await playerUuid(game, account.name);
    onLog(`玩家 ${account.name}（离线）· UUID ${uuid}`);
    launchAccount = { name: account.name, uuid, accessToken: "0", userType: "legacy" };
  } else {
    let session = account;
    if (session.expiresAt <= Date.now() + 60_000) {
      onLog(`正在刷新微软账号 ${session.name} 的登录…`);
      const refreshed = await refreshMicrosoft(session.refreshToken);
      options.onSaveMicrosoft(refreshed);
      session = { ...session, ...refreshed };
    }
    onLog(`玩家 ${session.name}（微软）· UUID ${session.uuid}`);
    launchAccount = {
      name: session.name,
      uuid: session.uuid,
      accessToken: session.accessToken,
      userType: "msa",
      xuid: session.xuid,
    };
  }
  const args = planLaunch(game, { account: launchAccount, memoryMb, window });
  onLog(`已找到 ${game.jars.length} 个库文件和客户端 jar`);
  onLog("启动 Java 进程…");
  const startedAt = Date.now();
  const running = process.spawn("java", args, { lines: true, cwd: game.path });
  options.onStarted(running, startedAt);
  running.on("stdout", (line) => onLog(String(line)));
  running.on("stderr", (line) => onLog(String(line)));
  running.on("exit", (result) => options.onExit(result.code, startedAt));
}
