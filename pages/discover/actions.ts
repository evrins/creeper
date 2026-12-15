import { AlertDialog, type AlertDialogResult } from "nsh/base";
import { recordInstalledContent } from "../../installed-content";
import { instanceNameProblem, type Instance } from "../../minecraft";
import {
  installableVersions,
  installProjectVersion,
  latestVersions,
  loaderOf,
  pickNewestCompatibleVersion,
  planDependencies,
  type ContentKind,
  type DependencyCandidate,
  type DependencyPlan,
  type ModrinthHit,
  type ModrinthVersion,
} from "../../modrinth";
import {
  installModpackFilesFor,
  installModpackInstanceFor,
  projectVersionsFor,
  sourceOf,
  updateModpackFor,
} from "../../sources";
import { message } from "../../ui";
import type { VersionChoice } from "./version-picker";

export interface DiscoverFeedback {
  setPending: (id: string | null) => void;
  setPhase: (phase: string | null) => void;
  setNotice: (notice: string | null) => void;
  setProblem: (problem: string | null) => void;
}

export async function fetchInstallChoice(
  options: DiscoverFeedback & {
    hit: ModrinthHit;
    kind: ContentKind;
    newModpack: boolean;
    game: Instance | null;
    world: string | null;
    setChooser: (choice: VersionChoice | null) => void;
  },
): Promise<void> {
  const { hit, kind, newModpack, game, world, setPending, setPhase, setNotice, setProblem, setChooser } = options;
  if (newModpack) {
    setPending(hit.id);
    setNotice(null);
    setProblem(null);
    setPhase("正在获取版本…");
    try {
      const source = hit.source ?? "modrinth";
      const versions = latestVersions(await projectVersionsFor(source, hit.id));
      if (versions.length === 0) {
        setProblem("该整合包没有可安装的版本");
        return;
      }
      setChooser({ hit, contentKind: "modpack", versions, instance: null, world: null });
    } catch (failure) {
      setProblem(message(failure));
    } finally {
      setPending(null);
      setPhase(null);
    }
    return;
  }
  if (!game) {
    setProblem("请先选择一个游戏实例。");
    return;
  }
  const loader = loaderOf(game.loader);
  let targetWorld: string | null = null;
  if (kind === "datapack" || kind === "world") {
    targetWorld = world;
    if (kind === "datapack" && targetWorld === null) {
      setProblem("该实例还没有世界，无法安装数据包。");
      return;
    }
  }
  setPending(hit.id);
  setNotice(null);
  setProblem(null);
  setPhase("正在获取版本…");
  try {
    const source = hit.source ?? "modrinth";
    const versions = installableVersions(
      await projectVersionsFor(source, hit.id),
      kind,
      game.gameVersion,
      loader,
    );
    if (versions.length === 0) {
      setProblem(
        kind === "mod" || kind === "modpack"
          ? `没有兼容 Minecraft ${game.gameVersion}${loader ? ` · ${loader}` : ""} 的版本`
          : "没有可安装的版本",
      );
      return;
    }
    setChooser({ hit, contentKind: kind, versions, instance: game, world: targetWorld });
  } catch (failure) {
    setProblem(message(failure));
  } finally {
    setPending(null);
    setPhase(null);
  }
}

export async function installAsNewInstance(
  options: DiscoverFeedback & {
    hit: ModrinthHit;
    version: ModrinthVersion;
    root: string | null;
    instanceDraft: string;
    onCreated: (folder: string) => void;
  },
): Promise<void> {
  const { hit, version, root, instanceDraft, setPending, setPhase, setNotice, setProblem, onCreated } = options;
  if (!root) {
    setProblem("请先在设置中添加游戏目录。");
    return;
  }
  const suggested = hit.title.trim().replace(/[\\/:]/g, "-").replace(/^\.+/, "").slice(0, 64);
  const name = instanceDraft.trim() || suggested || hit.slug;
  const invalid = instanceNameProblem(name);
  if (invalid) {
    setProblem(invalid);
    return;
  }
  let answer: AlertDialogResult;
  try {
    answer = await AlertDialog.show({
      title: "新建游戏实例",
      description: `将在 ${root} 下新建实例 ${name}，使用 ${hit.title} ${version.versionNumber || version.name}，Minecraft 版本和加载器由该整合包决定。`,
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "install", label: "安装" },
      ],
    });
  } catch (failure) {
    setProblem(message(failure));
    return;
  }
  if (answer.action !== "install") return;
  setPending(hit.id);
  setNotice(null);
  setProblem(null);
  setPhase("正在准备整合包…");
  try {
    const result = await installModpackInstanceFor(sourceOf(hit), {
      root,
      name,
      version,
      project: { id: hit.id, slug: hit.slug, title: hit.title },
      onProgress: (progress) =>
        setPhase(progress.total > 0 ? `${progress.label} ${progress.done}/${progress.total}` : progress.label),
    });
    setNotice(
      `已在 ${result.root} 新建实例 ${result.name}（Minecraft ${result.gameVersion}${result.loader ? ` · ${result.loader}` : ""}），并写入 ${result.files} 个整合包文件`,
    );
    setPhase(null);
    onCreated(result.folder);
  } catch (failure) {
    setProblem(message(failure));
    setPhase(null);
  } finally {
    setPending(null);
  }
}

export async function installChosenVersion(
  options: DiscoverFeedback & {
    choice: VersionChoice;
    version: ModrinthVersion;
    instanceRoot: string | null;
    instanceDraft: string;
    currentTargetPath: string | null;
    onInstalled: (folder: string) => void;
    onCreatedInstance: (folder: string) => void;
    onWorldsChanged: () => void;
  },
): Promise<void> {
  const { choice, version, setPending, setNotice, setProblem, onInstalled, onWorldsChanged } = options;
  const { hit, contentKind: selected, instance, world: targetWorld } = choice;
  if (instance === null) {
    await installAsNewInstance({
      hit,
      version,
      root: options.instanceRoot,
      instanceDraft: options.instanceDraft,
      setPending,
      setPhase: options.setPhase,
      setNotice,
      setProblem,
      onCreated: options.onCreatedInstance,
    });
    return;
  }
  const loader = loaderOf(instance.loader);
  if (selected === "modpack") {
    let answer: AlertDialogResult;
    try {
      answer = await AlertDialog.show({
        title: "安装整合包",
        description: `将把 ${hit.title} ${version.versionNumber || version.name} 的文件写入实例 ${instance.name}，同名的模组和配置会被覆盖。`,
        actions: [
          { id: "cancel", label: "取消", role: "cancel" },
          { id: "install", label: "安装", role: "destructive" },
        ],
      });
    } catch (failure) {
      setProblem(message(failure));
      return;
    }
    if (answer.action !== "install") return;
  }
  setPending(hit.id);
  setNotice(null);
  setProblem(null);
  try {
    let plan: DependencyPlan | null = null;
    let chosen: DependencyCandidate[] = [];
    if (selected === "mod") {
      plan = await planDependencies(version, instance.gameVersion, loader);
      if (plan.optional.length > 0) {
        const answer = await AlertDialog.show({
          title: "可选依赖",
          description: `以下可选依赖可以一并安装：\n${plan.optional
            .map((entry) => `· ${entry.title}${entry.version.versionNumber ? ` ${entry.version.versionNumber}` : ""}`)
            .join("\n")}`,
          actions: [
            { id: "mod-only", label: "仅安装模组", role: "cancel" },
            { id: "with-optional", label: "一并安装" },
          ],
        });
        if (answer.action === "with-optional") chosen = plan.optional;
      }
      const conflicts = [...plan.conflicts, ...chosen.flatMap((entry) => entry.conflicts)];
      if (conflicts.length > 0) {
        const answer = await AlertDialog.show({
          title: "依赖冲突",
          description: `${conflicts.join("\n")}\n\n继续安装可能无法启动游戏。`,
          actions: [
            { id: "cancel", label: "取消", role: "cancel" },
            { id: "install", label: "仍然安装", role: "destructive" },
          ],
        });
        if (answer.action !== "install") return;
      }
    }
    const dependencies = new Map<string, { title: string; version: ModrinthVersion }>();
    if (plan !== null) {
      for (const entry of plan.required) {
        dependencies.set(entry.projectId, { title: entry.title, version: entry.version });
      }
      for (const entry of chosen) {
        dependencies.set(entry.projectId, { title: entry.title, version: entry.version });
        for (const required of entry.requires) {
          if (!dependencies.has(required.projectId)) {
            dependencies.set(required.projectId, { title: required.title, version: required.version });
          }
        }
      }
      if (version.projectId !== undefined) dependencies.delete(version.projectId);
    }
    let installed = 0;
    const hitSource = sourceOf(hit);
    for (const [projectId, dependency] of dependencies) {
      const written = await installProjectVersion(instance.path, "mod", dependency.version, { reuse: true });
      installed += written.count;
      await recordInstalledContent(instance.path, {
        kind: "mod",
        projectId,
        slug: "",
        title: dependency.title,
        versionId: dependency.version.id,
        versionNumber: dependency.version.versionNumber,
        files: written.files,
        source: dependency.version.source ?? hitSource,
      });
    }
    if (selected === "modpack") {
      const files = await installModpackFilesFor(hitSource, {
        instancePath: instance.path,
        version,
        project: { id: hit.id, slug: hit.slug, title: hit.title },
      });
      setNotice(
        `已将 ${hit.title} ${version.versionNumber || version.name} 安装到 ${instance.path}，写入 ${files.count} 个文件`,
      );
      onInstalled(instance.folder);
    } else {
      const result = await installProjectVersion(instance.path, selected, version, {
        world: targetWorld,
        folder: hit.slug,
      });
      await recordInstalledContent(instance.path, {
        kind: selected,
        projectId: hit.id,
        slug: hit.slug,
        title: hit.title,
        versionId: version.id,
        versionNumber: version.versionNumber,
        files: result.files,
        source: hitSource,
      });
      setNotice(
        `已将 ${hit.title} ${version.versionNumber || version.name} 安装到 ${result.path}${installed > 0 ? `，并安装 ${installed} 个依赖` : ""}`,
      );
    }
    if (instance.path === options.currentTargetPath) onWorldsChanged();
  } catch (failure) {
    setProblem(message(failure));
  } finally {
    setPending(null);
  }
}

export async function updateInstalledModpack(
  options: DiscoverFeedback & {
    hit: ModrinthHit;
    game: Instance;
    onInstalled: (folder: string) => void;
  },
): Promise<void> {
  const { hit, game, setPending, setPhase, setNotice, setProblem, onInstalled } = options;
  const record = game.modpack;
  if (!record || record.projectId !== hit.id) return;
  setPending(hit.id);
  setNotice(null);
  setProblem(null);
  setPhase("正在检查整合包版本…");
  try {
    const source = record.source ?? sourceOf(hit);
    const versions = await projectVersionsFor(source, hit.id);
    const loader = loaderOf(game.loader);
    const version = pickNewestCompatibleVersion(versions, game.gameVersion, loader);
    if (!version) {
      setProblem(`没有兼容 Minecraft ${game.gameVersion}${loader ? ` · ${loader}` : ""} 的新版本`);
      return;
    }
    if (version.id === record.versionId) {
      setNotice(`${hit.title} 已是最新版本 ${version.versionNumber || version.name}`);
      return;
    }
    setPhase(null);
    setPending(null);
    let answer: AlertDialogResult;
    try {
      answer = await AlertDialog.show({
        title: "更新整合包",
        description: `将把 ${hit.title} 从 ${record.versionNumber || record.versionId} 更新到 ${version.versionNumber || version.name}，替换整合包管理的文件；世界、设置和用户文件保留。`,
        actions: [
          { id: "cancel", label: "取消", role: "cancel" },
          { id: "install", label: "更新" },
        ],
      });
    } catch (failure) {
      setProblem(message(failure));
      return;
    }
    if (answer.action !== "install") return;
    setPending(hit.id);
    setPhase("正在下载整合包…");
    const result = await updateModpackFor(source, {
      instancePath: game.path,
      gameVersion: game.gameVersion,
      loader: game.loader,
      version,
      project: { id: hit.id, slug: hit.slug, title: hit.title },
    });
    setNotice(
      `已将 ${hit.title} 更新到 ${version.versionNumber || version.name}，写入 ${result.count} 个文件${result.removed > 0 ? `，移除 ${result.removed} 个旧文件` : ""}`,
    );
    onInstalled(game.folder);
  } catch (failure) {
    setProblem(message(failure));
  } finally {
    setPending(null);
    setPhase(null);
  }
}
