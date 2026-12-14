import { computed, effect, Image, Overlay, resource, Scroll, signal, Text, token, View } from "nsh";
import { AlertDialog, Input, type AlertDialogResult } from "nsh/base";
import { instanceNameProblem, type Instance } from "../minecraft";
import {
  CONTENT_KINDS,
  formatDownloads,
  installableVersions,
  installModpackFiles,
  installModpackInstance,
  installProjectVersion,
  latestVersions,
  listWorlds,
  loaderOf,
  pickNewestCompatibleVersion,
  planDependencies,
  projectVersions,
  searchProjects,
  type ContentKind,
  type DependencyCandidate,
  type DependencyPlan,
  type ModrinthHit,
  type ModrinthVersion,
  updateModpack,
} from "../modrinth";
import { Badge, CreeperFace, formatDay, message } from "../ui";

type SearchRequest = { kind: ContentKind; query: string; nonce: number };

/** A project's versions, opened for the user to pick one to install. */
interface VersionChoice {
  hit: ModrinthHit;
  contentKind: ContentKind;
  versions: ModrinthVersion[];
  /** The instance to install into; `null` when the install creates one. */
  instance: Instance | null;
  /** The world a datapack or world version goes into. */
  world: string | null;
}

/** How close to the end of the list, in points, the next page starts loading. */
const LOAD_MORE_DISTANCE = 300;

export function DiscoverPage(props: {
  instances: Instance[];
  roots: string[];
  defaultIndex: number;
  onBack: () => void;
  /** Called with a new instance's folder once a modpack creates one. */
  onInstalled: (folder: string) => void;
}) {
  const request = signal<SearchRequest>({ kind: "modpack", query: "", nonce: 0 });
  const search = resource(
    () => request(),
    (source, info) => searchProjects(source.kind, source.query, { signal: info.signal }),
  );
  const chosenInstance = signal(props.defaultIndex);
  const currentRoot = props.instances[props.defaultIndex]?.root;
  const chosenRoot = signal(currentRoot === undefined ? 0 : Math.max(0, props.roots.indexOf(currentRoot)));
  const creatingInstance = signal(props.instances.length === 0 && props.roots.length > 0);
  const target = computed(() =>
    creatingInstance() && request().kind === "modpack"
      ? null
      : props.instances[chosenInstance()] ?? props.instances[0] ?? null,
  );
  const worlds = resource(
    () => target()?.path ?? null,
    async (path) => ({ path, names: await listWorlds(path) }),
  );
  const worldNames = computed(() => {
    const data = worlds();
    const instance = target();
    return data && instance && data.path === instance.path ? data.names : [];
  });
  effect(() => {
    const count = props.instances.length;
    if (chosenInstance() >= count) chosenInstance.set(Math.max(0, count - 1));
  });
  effect(() => {
    const count = props.roots.length;
    if (chosenRoot() >= count) chosenRoot.set(Math.max(0, count - 1));
    if (count === 0) creatingInstance.set(false);
  });
  effect(() => {
    if (request().kind !== "modpack") creatingInstance.set(false);
  });
  const kind = computed(() => request().kind);
  const newModpack = computed(() => creatingInstance() && kind() === "modpack");
  const instanceRoot = computed(() => props.roots[chosenRoot()] ?? props.roots[0] ?? null);
  const draft = signal("");
  const instanceDraft = signal("");
  const chosenWorld = signal<string | null>(null);
  const pending = signal<string | null>(null);
  const phase = signal<string | null>(null);
  const notice = signal<string | null>(null);
  const problem = signal<string | null>(null);
  const chooser = signal<VersionChoice | null>(null);
  const hits = computed(() => search()?.hits ?? []);
  const loading = computed(() => search.state() === "unresolved" || search.state() === "pending");
  const extra = signal<{ source: SearchRequest; hits: ModrinthHit[]; done: boolean } | null>(null);
  const extraHits = computed(() => {
    const pages = extra();
    return pages !== null && pages.source === request() ? pages.hits : [];
  });
  const morePending = signal(false);
  const moreError = signal<string | null>(null);
  const results = computed(() => [...hits(), ...extraHits()]);
  const allLoaded = computed(() => {
    const pages = extra();
    return pages !== null && pages.source === request() && pages.done;
  });
  const canLoadMore = computed(() => {
    const data = search();
    return !!data && !loading() && !morePending() && !allLoaded() && results().length < data.total;
  });
  const world = computed(() => {
    const list = worldNames();
    const chosen = chosenWorld();
    return chosen !== null && list.includes(chosen) ? chosen : list[0] ?? null;
  });
  const label = computed(() => CONTENT_KINDS.find((entry) => entry.kind === kind())?.label ?? "");
  const game = computed(() => target());
  const installedPack = computed(() => game()?.modpack ?? null);

  function changeKind(next: ContentKind) {
    request.update((previous) => ({ kind: next, query: "", nonce: previous.nonce + 1 }));
    draft.set("");
    if (next !== "modpack") creatingInstance.set(false);
    if (next === "modpack" && props.instances.length === 0 && props.roots.length > 0) creatingInstance.set(true);
    notice.set(null);
    problem.set(null);
  }

  function submitSearch() {
    const value = draft().trim();
    request.update((previous) => ({ kind: previous.kind, query: value, nonce: previous.nonce + 1 }));
    notice.set(null);
    problem.set(null);
  }

  async function loadMore() {
    const source = request();
    if (!canLoadMore()) return;
    const offset = results().length;
    morePending.set(true);
    moreError.set(null);
    try {
      const next = await searchProjects(source.kind, source.query, { offset });
      if (request() !== source) return;
      const pages = extra();
      const previous = pages !== null && pages.source === source ? pages.hits : [];
      const combined = [...previous, ...next.hits];
      extra.set({
        source,
        hits: combined,
        done: next.hits.length === 0 || hits().length + combined.length >= next.total,
      });
    } catch (failure) {
      if (request() === source) moreError.set(message(failure));
    } finally {
      morePending.set(false);
    }
  }

  async function install(hit: ModrinthHit) {
    if (pending() !== null) return;
    if (newModpack()) {
      pending.set(hit.id);
      notice.set(null);
      problem.set(null);
      phase.set("正在获取版本…");
      try {
        const versions = latestVersions(await projectVersions(hit.id));
        if (versions.length === 0) {
          problem.set("该整合包没有可安装的版本");
          return;
        }
        chooser.set({ hit, contentKind: "modpack", versions, instance: null, world: null });
      } catch (failure) {
        problem.set(message(failure));
      } finally {
        pending.set(null);
        phase.set(null);
      }
      return;
    }
    const instance = game();
    if (!instance) {
      problem.set("请先选择一个游戏实例。");
      return;
    }
    const selected = kind();
    const loader = loaderOf(instance.loader);
    let targetWorld: string | null = null;
    if (selected === "datapack" || selected === "world") {
      targetWorld = world();
      if (selected === "datapack" && targetWorld === null) {
        problem.set("该实例还没有世界，无法安装数据包。");
        return;
      }
    }
    pending.set(hit.id);
    notice.set(null);
    problem.set(null);
    phase.set("正在获取版本…");
    try {
      const versions = installableVersions(
        await projectVersions(hit.id),
        selected,
        instance.gameVersion,
        loader,
      );
      if (versions.length === 0) {
        problem.set(
          selected === "mod" || selected === "modpack"
            ? `没有兼容 Minecraft ${instance.gameVersion}${loader ? ` · ${loader}` : ""} 的版本`
            : "没有可安装的版本",
        );
        return;
      }
      chooser.set({ hit, contentKind: selected, versions, instance, world: targetWorld });
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
      phase.set(null);
    }
  }

  async function installVersion(choice: VersionChoice, version: ModrinthVersion) {
    const { hit, contentKind: selected, instance, world: targetWorld } = choice;
    if (instance === null) {
      await installAsInstance(hit, version);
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
        problem.set(message(failure));
        return;
      }
      if (answer.action !== "install") return;
    }
    pending.set(hit.id);
    notice.set(null);
    problem.set(null);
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
      const dependencies = new Map<string, ModrinthVersion>();
      if (plan !== null) {
        for (const entry of plan.required) dependencies.set(entry.projectId, entry.version);
        for (const entry of chosen) {
          dependencies.set(entry.projectId, entry.version);
          for (const required of entry.requires) {
            if (!dependencies.has(required.projectId)) dependencies.set(required.projectId, required.version);
          }
        }
        if (version.projectId !== undefined) dependencies.delete(version.projectId);
      }
      let installed = 0;
      for (const dependency of dependencies.values()) {
        const written = await installProjectVersion(instance.path, "mod", dependency, { reuse: true });
        installed += written.count;
      }
      if (selected === "modpack") {
        const files = await installModpackFiles({
          instancePath: instance.path,
          version,
          project: { id: hit.id, slug: hit.slug, title: hit.title },
        });
        notice.set(
          `已将 ${hit.title} ${version.versionNumber || version.name} 安装到 ${instance.path}，写入 ${files.count} 个文件`,
        );
        props.onInstalled(instance.folder);
      } else {
        const result = await installProjectVersion(instance.path, selected, version, {
          world: targetWorld,
          folder: hit.slug,
        });
        notice.set(
          `已将 ${hit.title} ${version.versionNumber || version.name} 安装到 ${result.path}${installed > 0 ? `，并安装 ${installed} 个依赖` : ""}`,
        );
      }
      if (instance.path === target()?.path) worlds.refetch();
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
    }
  }

  async function selectVersion(version: ModrinthVersion) {
    const choice = chooser();
    if (!choice) return;
    chooser.set(null);
    await installVersion(choice, version);
  }

  async function installAsInstance(hit: ModrinthHit, version: ModrinthVersion) {
    const root = instanceRoot();
    if (!root) {
      problem.set("请先在设置中添加游戏目录。");
      return;
    }
    const suggested = hit.title.trim().replace(/[\\/:]/g, "-").replace(/^\.+/, "").slice(0, 64);
    const name = instanceDraft().trim() || suggested || hit.slug;
    const invalid = instanceNameProblem(name);
    if (invalid) {
      problem.set(invalid);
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
      problem.set(message(failure));
      return;
    }
    if (answer.action !== "install") return;
    pending.set(hit.id);
    notice.set(null);
    problem.set(null);
    phase.set("正在准备整合包…");
    try {
      const result = await installModpackInstance({
        root,
        name,
        version,
        project: { id: hit.id, slug: hit.slug, title: hit.title },
        onProgress: (progress) =>
          phase.set(progress.total > 0 ? `${progress.label} ${progress.done}/${progress.total}` : progress.label),
      });
      notice.set(
        `已在 ${result.root} 新建实例 ${result.name}（Minecraft ${result.gameVersion}${result.loader ? ` · ${result.loader}` : ""}），并写入 ${result.files} 个整合包文件`,
      );
      phase.set(null);
      creatingInstance.set(false);
      instanceDraft.set("");
      props.onInstalled(result.folder);
    } catch (failure) {
      problem.set(message(failure));
      phase.set(null);
    } finally {
      pending.set(null);
    }
  }

  async function update(hit: ModrinthHit) {
    const instance = game();
    const record = installedPack();
    if (!instance || !record || record.projectId !== hit.id) return;
    if (pending() !== null) return;
    pending.set(hit.id);
    notice.set(null);
    problem.set(null);
    phase.set("正在检查整合包版本…");
    try {
      const versions = await projectVersions(hit.id);
      const loader = loaderOf(instance.loader);
      const version = pickNewestCompatibleVersion(versions, instance.gameVersion, loader);
      if (!version) {
        problem.set(`没有兼容 Minecraft ${instance.gameVersion}${loader ? ` · ${loader}` : ""} 的新版本`);
        return;
      }
      if (version.id === record.versionId) {
        notice.set(`${hit.title} 已是最新版本 ${version.versionNumber || version.name}`);
        return;
      }
      phase.set(null);
      pending.set(null);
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
        problem.set(message(failure));
        return;
      }
      if (answer.action !== "install") return;
      pending.set(hit.id);
      phase.set("正在下载整合包…");
      const result = await updateModpack({
        instancePath: instance.path,
        gameVersion: instance.gameVersion,
        loader: instance.loader,
        version,
        project: { id: hit.id, slug: hit.slug, title: hit.title },
      });
      notice.set(
        `已将 ${hit.title} 更新到 ${version.versionNumber || version.name}，写入 ${result.count} 个文件${result.removed > 0 ? `，移除 ${result.removed} 个旧文件` : ""}`,
      );
      props.onInstalled(instance.folder);
    } catch (failure) {
      problem.set(message(failure));
    } finally {
      pending.set(null);
      phase.set(null);
    }
  }

  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View
          testID="discover-back"
          role="button"
          accessibilityLabel="返回实例"
          onPress={props.onBack}
          hoverStyle={{ backgroundColor: token("muted") }}
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("background"),
          }}
        >
          <Text style={{ fontSize: 16, fontWeight: 600, color: token("foreground") }}>←</Text>
        </View>
        <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 25, fontWeight: 700, color: token("foreground") }}>发现</Text>
            <Badge>Modrinth</Badge>
          </View>
          <Text style={{ fontSize: 11, color: token("muted-foreground"), numberOfLines: 1 }}>
            {newModpack()
              ? instanceRoot()
                ? `新建实例 · 下载到 ${instanceRoot()}`
                : "选择一个游戏目录来新建实例"
              : game()
                ? `${game()!.name} · Minecraft ${game()!.gameVersion} · ${game()!.loader}`
                : "选择一个游戏实例来安装内容"}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>
          {newModpack() ? "新建实例" : "安装到"}
        </Text>
        {props.instances.length === 0 ? (
          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
            {props.roots.length === 0
              ? "没有可用的游戏实例，请先在设置中添加游戏目录。"
              : "没有可用的游戏实例，可以直接新建一个。"}
          </Text>
        ) : (
          props.instances.map((entry, index) => {
            const current = !newModpack() && index === chosenInstance();
            return (
              <View
                testID={`discover-instance:${entry.folder}`}
                role="button"
                accessibilityLabel={`安装到 ${entry.name}`}
                accessibilityState={{ selected: current }}
                onPress={() => {
                  creatingInstance.set(false);
                  chosenInstance.set(index);
                }}
                hoverStyle={{ backgroundColor: token("muted") }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: current ? token("primary") : token("border"),
                  backgroundColor: current ? token("secondary") : token("background"),
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                  {`${entry.name} · ${entry.gameVersion}`}
                </Text>
              </View>
            );
          })
        )}
        {kind() === "modpack" && props.roots.length > 0 ? (
          <View
            testID="discover-new-instance"
            role="button"
            accessibilityLabel="新建游戏实例"
            accessibilityState={{ selected: newModpack() }}
            onPress={() => {
              creatingInstance.set(!creatingInstance());
              problem.set(null);
              notice.set(null);
            }}
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: newModpack() ? token("primary") : token("border"),
              backgroundColor: newModpack() ? token("secondary") : token("background"),
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: 600, color: newModpack() ? token("foreground") : token("primary") }}>
              + 新建实例
            </Text>
          </View>
        ) : null}
      </View>

      {newModpack() ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>游戏目录</Text>
            {props.roots.map((entry, index) => {
              const current = index === chosenRoot();
              return (
                <View
                  testID={`discover-root:${entry}`}
                  role="button"
                  accessibilityLabel={`新建实例到 ${entry}`}
                  accessibilityState={{ selected: current }}
                  onPress={() => chosenRoot.set(index)}
                  hoverStyle={{ backgroundColor: token("muted") }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: current ? token("primary") : token("border"),
                    backgroundColor: current ? token("secondary") : token("background"),
                  }}
                >
                  <Text style={{ fontSize: 10, fontFamily: "Menlo", color: current ? token("foreground") : token("muted-foreground") }}>
                    {entry}
                  </Text>
                </View>
              );
            })}
          </View>
          <Input
            testID="discover-instance-name"
            accessibilityLabel="新实例名称"
            value={instanceDraft()}
            placeholder="实例名称（默认使用整合包名称）"
            maxLength={64}
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(event) => instanceDraft.set(event.value)}
            style={{
              width: 320,
              height: 36,
              paddingHorizontal: 13,
              fontSize: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: token("input"),
              backgroundColor: token("background"),
              color: token("foreground"),
            }}
          />
        </View>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Input
          testID="discover-search"
          accessibilityLabel="搜索 Modrinth"
          value={draft()}
          placeholder="搜索整合包、模组、世界、资源包、光影、数据包"
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => draft.set(event.value)}
          onSubmit={submitSearch}
          style={{
            flex: 1,
            height: 40,
            paddingHorizontal: 13,
            fontSize: 13,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: token("input"),
            backgroundColor: token("background"),
            color: token("foreground"),
          }}
        />
        <View
          testID="discover-submit"
          role="button"
          accessibilityLabel="搜索"
          onPress={submitSearch}
          hoverStyle={{ backgroundColor: token("ring") }}
          style={{
            height: 40,
            paddingHorizontal: 20,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>搜索</Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {CONTENT_KINDS.map((entry) => {
          const current = entry.kind === kind();
          return (
            <View
              testID={`discover-kind:${entry.kind}`}
              role="button"
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: current }}
              onPress={() => changeKind(entry.kind)}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                paddingHorizontal: 13,
                paddingVertical: 7,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: current ? token("primary") : token("border"),
                backgroundColor: current ? token("secondary") : token("background"),
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                {entry.label}
              </Text>
            </View>
          );
        })}
      </View>

      {kind() === "datapack" || kind() === "world" ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text style={{ fontSize: 11, fontWeight: 600, color: token("muted-foreground") }}>安装到世界</Text>
          {worldNames().length === 0 ? (
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>此实例还没有世界，先在游戏中创建一个。</Text>
          ) : (
            worldNames().map((name) => {
              const current = name === world();
              return (
                <View
                  testID={`discover-world:${name}`}
                  role="button"
                  accessibilityLabel={`世界 ${name}`}
                  accessibilityState={{ selected: current }}
                  onPress={() => chosenWorld.set(name)}
                  hoverStyle={{ backgroundColor: token("muted") }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: current ? token("primary") : token("border"),
                    backgroundColor: current ? token("secondary") : token("background"),
                  }}
                >
                  <Text style={{ fontSize: 10, fontWeight: 600, color: current ? token("foreground") : token("muted-foreground") }}>
                    {name}
                  </Text>
                </View>
              );
            })
          )}
        </View>
      ) : null}

      {problem() ? (
        <Text testID="discover-error" style={{ fontSize: 11, color: token("destructive") }}>{problem()}</Text>
      ) : notice() ? (
        <Text testID="discover-notice" style={{ fontSize: 11, color: token("primary"), numberOfLines: 2 }}>{notice()}</Text>
      ) : phase() ? (
        <Text testID="discover-progress" style={{ fontSize: 10, color: token("muted-foreground") }}>{phase()}</Text>
      ) : (
        <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
          {newModpack()
            ? "整合包会成为新的游戏实例：Minecraft 版本和加载器取自整合包，客户端、库和资源与已有实例共享。"
            : kind() === "world"
              ? "Modrinth 没有独立的世界存档分类：此处列出 worldgen 世界生成内容，jar 装为模组，含 level.dat 的 zip 装为世界，其他 zip 装为所选世界的数据包。"
              : game()
                ? `内容来自 Modrinth，${label()}会下载到 ${game()!.path}`
                : "内容来自 Modrinth；选择上方的一个游戏实例后即可安装。"}
        </Text>
      )}

      <Scroll
        testID="discover-scroll"
        style={{ flex: 1 }}
        contentStyle={{ paddingBottom: 20, gap: 8 }}
        scrollEventThrottle={100}
        onScroll={(event) => {
          const remaining = event.contentSize.height - event.size.height - event.offset.y;
          if (remaining < LOAD_MORE_DISTANCE) void loadMore();
        }}
      >
        {loading() ? (
          <Text style={{ paddingVertical: 12, fontSize: 12, color: token("muted-foreground") }}>正在搜索 Modrinth…</Text>
        ) : search.error() ? (
          <Text testID="discover-search-error" style={{ paddingVertical: 12, fontSize: 12, color: token("destructive") }}>
            {message(search.error())}
          </Text>
        ) : results().length === 0 ? (
          <View
            style={{
              alignItems: "center",
              gap: 8,
              padding: 36,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("card"),
            }}
          >
            <CreeperFace size={34} />
            <Text style={{ fontSize: 14, fontWeight: 600, color: token("foreground") }}>没有找到内容</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>换一个关键词，或选择其他分类。</Text>
          </View>
        ) : (
          results().map((hit) => {
            const busy = pending() === hit.id;
            const record = installedPack();
            const installed = record !== null && record.projectId === hit.id;
            const canUpdate = installed && kind() === "modpack" && !newModpack();
            return (
              <View
                testID={`discover:${hit.slug}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: token("border"),
                  backgroundColor: token("card"),
                  opacity: pending() !== null && !busy ? 0.55 : 1,
                }}
              >
                {hit.iconUrl ? (
                  <Image
                    src={hit.iconUrl}
                    style={{ width: 44, height: 44, borderRadius: 11, backgroundColor: token("secondary") }}
                  />
                ) : (
                  <View
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 11,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: token("secondary"),
                    }}
                  >
                    <CreeperFace size={32} />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ fontSize: 14, fontWeight: 700, color: token("foreground"), numberOfLines: 1 }}>{hit.title}</Text>
                    <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{`${formatDownloads(hit.downloads)} 次下载`}</Text>
                    {installed && record ? (
                      <Text testID={`discover-installed:${hit.slug}`} style={{ fontSize: 10, fontWeight: 600, color: token("primary") }}>
                        {`已安装 ${record.versionNumber || record.versionId}`}
                      </Text>
                    ) : newModpack() ? (
                      <Text style={{ fontSize: 10, fontWeight: 600, color: token("primary") }}>新建实例</Text>
                    ) : game() && hit.versions.includes(game()!.gameVersion) ? (
                      <Text style={{ fontSize: 10, fontWeight: 600, color: token("primary") }}>{`兼容 ${game()!.gameVersion}`}</Text>
                    ) : null}
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <Text testID={`discover-author:${hit.slug}`} style={{ fontSize: 10, color: token("muted-foreground") }}>
                      {`作者 ${hit.author || "未知"}`}
                    </Text>
                    <Text testID={`discover-updated:${hit.slug}`} style={{ fontSize: 10, color: token("muted-foreground") }}>
                      {`更新于 ${formatDay(hit.dateModified) || "未知"}`}
                    </Text>
                  </View>
                  {hit.categories.length > 0 ? (
                    <View
                      testID={`discover-tags:${hit.slug}`}
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}
                    >
                      {hit.categories.map((tag) => (
                        <View
                          style={{
                            paddingHorizontal: 7,
                            paddingVertical: 1,
                            borderRadius: 999,
                            backgroundColor: token("secondary"),
                          }}
                        >
                          <Text style={{ fontSize: 9, fontWeight: 600, color: token("secondary-foreground") }}>{tag}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  <Text style={{ fontSize: 11, lineHeight: 15, color: token("foreground"), numberOfLines: 2 }}>{hit.description}</Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {canUpdate ? (
                    <View
                      testID={`discover-update:${hit.slug}`}
                      role="button"
                      accessibilityLabel={`更新 ${hit.title}`}
                      accessibilityState={{ disabled: pending() !== null }}
                      onPress={() => void update(hit)}
                      hoverStyle={pending() === null ? { backgroundColor: token("muted") } : undefined}
                      style={{
                        height: 34,
                        paddingHorizontal: 12,
                        borderRadius: 9,
                        alignItems: "center",
                        justifyContent: "center",
                        borderWidth: 1,
                        borderColor: token("primary"),
                        backgroundColor: token("background"),
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: 700, color: token("primary") }}>
                        {busy ? "更新中…" : "更新"}
                      </Text>
                    </View>
                  ) : null}
                  <View
                    testID={`discover-install:${hit.slug}`}
                    role="button"
                    accessibilityLabel={newModpack() ? `新建实例 ${hit.title}` : `安装 ${hit.title}`}
                    accessibilityState={{ disabled: pending() !== null }}
                    onPress={() => void install(hit)}
                    hoverStyle={pending() === null ? { backgroundColor: token("ring") } : undefined}
                    style={{
                      height: 34,
                      paddingHorizontal: 14,
                      borderRadius: 9,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: token("primary"),
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: 700, color: token("primary-foreground") }}>
                      {busy ? "下载中…" : newModpack() ? "新建" : "安装"}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })
        )}
        {morePending() ? (
          <Text testID="discover-loading-more" style={{ paddingVertical: 12, fontSize: 12, color: token("muted-foreground") }}>
            正在加载更多…
          </Text>
        ) : moreError() ? (
          <View
            testID="discover-retry"
            role="button"
            accessibilityLabel="重试加载更多"
            onPress={() => void loadMore()}
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{ paddingVertical: 10, alignItems: "center", borderRadius: 10 }}
          >
            <Text style={{ fontSize: 11, color: token("destructive") }}>{`加载更多失败：${moreError()} · 点击重试`}</Text>
          </View>
        ) : allLoaded() && results().length > 0 ? (
          <Text style={{ paddingVertical: 12, textAlign: "center", fontSize: 11, color: token("muted-foreground") }}>
            没有更多内容了
          </Text>
        ) : null}
      </Scroll>

      {chooser() ? (
        <Overlay
          testID="discover-version-picker"
          onCancel={() => chooser.set(null)}
          onPressOutside={() => chooser.set(null)}
          style={{ top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0, 0, 0, 0.35)" }}
        >
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
            <View
              style={{
                width: 680,
                padding: 20,
                gap: 14,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: token("border"),
                backgroundColor: token("card"),
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
                  <Text style={{ fontSize: 20, fontWeight: 700, color: token("foreground") }}>选择版本</Text>
                  <Text style={{ fontSize: 11, color: token("muted-foreground"), numberOfLines: 1 }}>
                    {`${chooser()!.hit.title} · ${
                      CONTENT_KINDS.find((entry) => entry.kind === chooser()!.contentKind)?.label ?? ""
                    }`}
                  </Text>
                </View>
                <View
                  testID="discover-version-cancel"
                  role="button"
                  accessibilityLabel="取消选择版本"
                  onPress={() => chooser.set(null)}
                  hoverStyle={{ backgroundColor: token("muted") }}
                  style={{
                    height: 32,
                    paddingHorizontal: 14,
                    borderRadius: 9,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: token("border"),
                    backgroundColor: token("background"),
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: 600, color: token("foreground") }}>取消</Text>
                </View>
              </View>

              <Scroll testID="discover-versions" style={{ maxHeight: 420 }} contentStyle={{ gap: 8, paddingRight: 6 }}>
                {chooser()!.versions.map((version) => (
                  <View
                    testID={`discover-version:${version.id}`}
                    role="button"
                    accessibilityLabel={`安装版本 ${version.versionNumber || version.name}`}
                    onPress={() => void selectVersion(version)}
                    hoverStyle={{ backgroundColor: token("muted") }}
                    style={{
                      padding: 10,
                      gap: 4,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: token("border"),
                      backgroundColor: token("background"),
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                      <Text style={{ fontSize: 12, fontWeight: 700, color: token("foreground") }}>
                        {version.versionNumber || version.name}
                      </Text>
                      <Text style={{ fontSize: 9, fontWeight: 600, color: token("primary") }}>
                        {version.versionType === "release"
                          ? "正式版"
                          : version.versionType === "beta"
                            ? "测试版"
                            : "快照"}
                      </Text>
                      <Text style={{ fontSize: 9, color: token("muted-foreground") }}>
                        {formatDay(version.published) || "未知日期"}
                      </Text>
                    </View>
                    {version.name !== version.versionNumber ? (
                      <Text style={{ fontSize: 10, color: token("muted-foreground"), numberOfLines: 1 }}>{version.name}</Text>
                    ) : null}
                    <Text style={{ fontSize: 9, color: token("muted-foreground"), numberOfLines: 1 }}>
                      {`${version.gameVersions.slice(0, 8).join(", ") || "通用"}${
                        version.loaders.length > 0 ? ` · ${version.loaders.join(", ")}` : ""
                      }`}
                    </Text>
                  </View>
                ))}
              </Scroll>

              <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
                {chooser()!.instance
                  ? `仅显示兼容 Minecraft ${chooser()!.instance!.gameVersion} · ${chooser()!.instance!.loader} 的版本`
                  : "选择整合包版本会决定新实例的 Minecraft 版本和加载器。"}
              </Text>
            </View>
          </View>
        </Overlay>
      ) : null}
    </View>
  );
}
