import { computed, linkedSignal, openUrl, resource, Scroll, signal, Text, token, View } from "nsh";
import { fetchVersionManifest } from "../install";
import type { Instance } from "../minecraft";
import {
  CONTENT_KINDS,
  listInstalledContent,
  listWorlds,
  loaderOf,
  matchInstalledContent,
  type ContentKind,
  type ContentSource,
  type ModrinthHit,
  type ModrinthVersion,
  type SearchSort,
} from "../modrinth";
import {
  projectPageUrlFor,
  searchContent,
  sourceName,
  sourceOf,
} from "../sources";
import { backdropDanger, backdropHover, backdropMuted, corner } from "../skin";
import { EmptyState, FeedbackLine, message, PageHeader } from "../ui";
import { fetchInstallChoice, installChosenVersion, updateInstalledModpack } from "./discover/actions";
import { DiscoverHitCard } from "./discover/hit-card";
import { DiscoverHitSkeletonList, LoadingLabel } from "./discover/loading";
import { DiscoverTargetBar } from "./discover/target-bar";
import { VersionPickerOverlay, type VersionChoice } from "./discover/version-picker";

type SearchRequest = { source: ContentSource; kind: ContentKind; query: string; sort: SearchSort; nonce: number };
type SearchSource = { request: SearchRequest; loader: string | null; gameVersion: string | null };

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
  const request = signal<SearchRequest>({ source: "modrinth", kind: "modpack", query: "", sort: "relevance", nonce: 0 });
  const kind = computed(() => request().kind);
  const chosenInstanceInput = signal(props.defaultIndex);
  const chosenInstance = computed(() => {
    const count = props.instances.length;
    return Math.max(0, Math.min(chosenInstanceInput(), count - 1));
  });
  const currentRoot = props.instances[props.defaultIndex]?.root;
  const chosenRootInput = signal(currentRoot === undefined ? 0 : Math.max(0, props.roots.indexOf(currentRoot)));
  const chosenRoot = computed(() => {
    const count = props.roots.length;
    return Math.max(0, Math.min(chosenRootInput(), count - 1));
  });
  const creatingInstance = linkedSignal(
    () => kind() === "modpack" && props.instances.length === 0 && props.roots.length > 0,
  );
  const target = computed(() =>
    creatingInstance() && request().kind === "modpack"
      ? null
      : props.instances[chosenInstance()] ?? props.instances[0] ?? null,
  );
  const worlds = resource(
    () => target()?.path ?? null,
    async (path) => ({ path, names: await listWorlds(path) }),
  );
  const installedContent = resource(
    () => target()?.path ?? null,
    async (path) => ({ path, entries: await listInstalledContent(path) }),
  );
  const installedEntries = computed(() => {
    const data = installedContent();
    const instance = target();
    return data && instance && data.path === instance.path ? data.entries : [];
  });
  const worldNames = computed(() => {
    const data = worlds();
    const instance = target();
    return data && instance && data.path === instance.path ? data.names : [];
  });
  const searchLoader = computed(() => (kind() === "mod" ? loaderOf(target()?.loader ?? "") : null));
  const searchGameVersion = signal<string | null>(null);
  const versionsOpen = signal(false);
  const manifest = resource(
    () => (versionsOpen() ? true : null),
    async (_, info) => fetchVersionManifest(info.signal),
  );
  const searchVersions = computed(() => {
    const listed = (manifest()?.versions ?? [])
      .filter((entry) => entry.type === "release" || entry.type === "snapshot")
      .map((entry) => entry.id);
    const installed = props.instances.map((entry) => entry.gameVersion).filter((id) => id !== "");
    return [...new Set([...installed, ...listed])];
  });
  const versionsLoading = computed(() => manifest.state() === "pending" || manifest.state() === "refreshing");
  const versionsError = computed(() => {
    const problem = manifest.error();
    return problem === undefined ? null : message(problem);
  });
  const contentSource = computed(() => request().source);
  const searchSource = computed<SearchSource>(() => ({
    request: request(),
    loader: searchLoader(),
    gameVersion: searchGameVersion(),
  }));
  const search = resource(
    () => searchSource(),
    (source, info) =>
      searchContent(source.request.source, source.request.kind, source.request.query, {
        loader: source.loader,
        gameVersion: source.gameVersion,
        sort: source.request.sort,
        signal: info.signal,
      }),
  );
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
  const extra = signal<{ source: SearchSource; hits: ModrinthHit[]; done: boolean } | null>(null);
  const extraHits = computed(() => {
    const pages = extra();
    return pages !== null && pages.source === searchSource() ? pages.hits : [];
  });
  const morePending = signal(false);
  const moreError = signal<string | null>(null);
  const results = computed(() => {
    const list = [...hits(), ...extraHits()];
    if (request().sort === "name") {
      list.sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug));
    }
    return list;
  });
  const allLoaded = computed(() => {
    const pages = extra();
    return pages !== null && pages.source === searchSource() && pages.done;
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
  function isInstalled(hit: ModrinthHit): boolean {
    const pack = installedPack();
    if (pack !== null && pack.projectId === hit.id) return true;
    return matchInstalledContent(installedEntries(), kind(), hit) !== null;
  }

  const feedback = {
    setPending: (id: string | null) => pending.set(id),
    setPhase: (value: string | null) => phase.set(value),
    setNotice: (value: string | null) => notice.set(value),
    setProblem: (value: string | null) => problem.set(value),
  };

  function changeSource(next: ContentSource) {
    if (next === contentSource()) return;
    request.update((previous) => ({
      ...previous,
      source: next,
      query: draft().trim(),
      nonce: previous.nonce + 1,
    }));
    extra.set(null);
    moreError.set(null);
    notice.set(null);
    problem.set(null);
  }

  function changeSort(next: SearchSort) {
    if (next === request().sort) return;
    request.update((previous) => ({ ...previous, sort: next, nonce: previous.nonce + 1 }));
    extra.set(null);
    moreError.set(null);
    notice.set(null);
    problem.set(null);
  }

  function changeGameVersion(next: string | null) {
    if (next === searchGameVersion()) return;
    searchGameVersion.set(next);
    extra.set(null);
    moreError.set(null);
    notice.set(null);
    problem.set(null);
  }

  function openVersions() {
    versionsOpen.set(true);
    if (manifest.state() === "errored") manifest.refetch();
  }

  function changeKind(next: ContentKind) {
    request.update((previous) => ({ ...previous, kind: next, query: "", nonce: previous.nonce + 1 }));
    draft.set("");
    extra.set(null);
    moreError.set(null);
    notice.set(null);
    problem.set(null);
  }

  function submitSearch() {
    const value = draft().trim();
    request.update((previous) => ({ ...previous, query: value, nonce: previous.nonce + 1 }));
    extra.set(null);
    moreError.set(null);
    notice.set(null);
    problem.set(null);
  }

  async function loadMore() {
    const source = searchSource();
    if (!canLoadMore()) return;
    const offset = results().length;
    morePending.set(true);
    moreError.set(null);
    try {
      const next = await searchContent(source.request.source, source.request.kind, source.request.query, {
        offset,
        loader: source.loader,
        gameVersion: source.gameVersion,
        sort: source.request.sort,
      });
      if (searchSource() !== source) return;
      const pages = extra();
      const previous = pages !== null && pages.source === source ? pages.hits : [];
      const combined = [...previous, ...next.hits];
      extra.set({
        source,
        hits: combined,
        done: next.hits.length === 0 || hits().length + combined.length >= next.total,
      });
    } catch (failure) {
      if (searchSource() === source) moreError.set(message(failure));
    } finally {
      morePending.set(false);
    }
  }

  async function install(hit: ModrinthHit) {
    if (pending() !== null) return;
    await fetchInstallChoice({
      ...feedback,
      hit,
      kind: kind(),
      newModpack: newModpack(),
      game: game(),
      world: world(),
      setChooser: (choice) => chooser.set(choice),
    });
  }

  async function selectVersion(version: ModrinthVersion) {
    const choice = chooser();
    if (!choice) return;
    chooser.set(null);
    await installChosenVersion({
      ...feedback,
      choice,
      version,
      instanceRoot: instanceRoot(),
      instanceDraft: instanceDraft(),
      currentTargetPath: target()?.path ?? null,
      onInstalled: props.onInstalled,
      onCreatedInstance: (folder) => {
        creatingInstance.set(false);
        instanceDraft.set("");
        props.onInstalled(folder);
      },
      onWorldsChanged: () => {
        worlds.refetch();
        installedContent.refetch();
      },
    });
  }

  async function openPage(hit: ModrinthHit) {
    const url = projectPageUrlFor(sourceOf(hit), kind(), hit.slug, hit.pageUrl);
    problem.set(null);
    notice.set(null);
    try {
      const result = await openUrl(url);
      if (!result.opened) problem.set(`没有可以打开 ${url} 的应用`);
    } catch (failure) {
      problem.set(message(failure));
    }
  }

  async function update(hit: ModrinthHit) {
    const instance = game();
    if (!instance || pending() !== null) return;
    await updateInstalledModpack({
      ...feedback,
      hit,
      game: instance,
      onInstalled: props.onInstalled,
    });
  }

  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 14 }}>
      <PageHeader
        backTestID="discover-back"
        onBack={props.onBack}
        title="发现"
        badge={sourceName(contentSource())}
        subtitle={
          newModpack()
            ? instanceRoot()
              ? `新建实例 · 下载到 ${instanceRoot()}`
              : "选择一个游戏目录来新建实例"
            : game()
              ? `${game()!.name} · Minecraft ${game()!.gameVersion} · ${game()!.loader}`
              : "选择一个游戏实例来安装内容"
        }
      />

      <DiscoverTargetBar
        instances={props.instances}
        roots={props.roots}
        source={contentSource()}
        kind={kind()}
        sort={request().sort}
        gameVersion={searchGameVersion()}
        versions={searchVersions()}
        versionsLoading={versionsLoading()}
        versionsError={versionsError()}
        newModpack={newModpack()}
        chosenInstance={chosenInstance()}
        chosenRoot={chosenRoot()}
        instanceDraft={instanceDraft()}
        draft={draft()}
        worldNames={worldNames()}
        world={world()}
        onSelectInstance={(index) => {
          creatingInstance.set(false);
          chosenInstanceInput.set(index);
          moreError.set(null);
        }}
        onToggleNewInstance={() => {
          creatingInstance.set(!creatingInstance());
          problem.set(null);
          notice.set(null);
        }}
        onSelectRoot={(index) => chosenRootInput.set(index)}
        onInstanceDraft={(value) => instanceDraft.set(value)}
        onDraft={(value) => draft.set(value)}
        onSubmitSearch={submitSearch}
        onChangeKind={changeKind}
        onChangeSource={changeSource}
        onChangeSort={changeSort}
        onChangeGameVersion={changeGameVersion}
        onOpenVersions={openVersions}
        onSelectWorld={(name) => chosenWorld.set(name)}
      />

      <FeedbackLine
        problem={problem()}
        notice={notice()}
        phase={phase()}
        errorTestID="discover-error"
        noticeTestID="discover-notice"
        progressTestID="discover-progress"
        noticeLines={2}
        hint={
          newModpack()
            ? "整合包会成为新的游戏实例：Minecraft 版本和加载器取自整合包，客户端、库和资源与已有实例共享。"
            : kind() === "world"
              ? `${sourceName(contentSource())} 没有独立的世界存档分类：此处列出 worldgen 世界生成内容，jar 装为模组，含 level.dat 的 zip 装为世界，其他 zip 装为所选世界的数据包。`
              : game()
                ? `内容来自 ${sourceName(contentSource())}，${label()}会下载到 ${game()!.path}`
                : `内容来自 ${sourceName(contentSource())}；选择上方的一个游戏实例后即可安装。`
        }
      />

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
          <View testID="discover-loading" style={{ gap: 2 }}>
            <LoadingLabel>{`正在搜索 ${sourceName(contentSource())}…`}</LoadingLabel>
            <DiscoverHitSkeletonList />
          </View>
        ) : search.error() ? (
          <Text testID="discover-search-error" style={{ paddingVertical: 12, fontSize: 12, color: backdropDanger() }}>
            {message(search.error())}
          </Text>
        ) : results().length === 0 ? (
          <EmptyState
            title="没有找到内容"
            description="换一个关键词，或选择其他分类。"
          />
        ) : (
          results().map((hit) => (
            <DiscoverHitCard
              hit={hit}
              kind={kind()}
              newModpack={newModpack()}
              game={game()}
              installedPack={installedPack()}
              installed={isInstalled(hit)}
              busy={pending() === hit.id}
              anyPending={pending() !== null}
              onInstall={() => void install(hit)}
              onUpdate={() => void update(hit)}
              onOpenPage={() => void openPage(hit)}
            />
          ))
        )}
        {morePending() ? (
          <LoadingLabel testID="discover-loading-more" align="center">
            正在加载更多…
          </LoadingLabel>
        ) : moreError() ? (
          <View
            testID="discover-retry"
            role="button"
            accessibilityLabel="重试加载更多"
            onPress={() => void loadMore()}
            hoverStyle={{ backgroundColor: backdropHover() }}
            style={{ paddingVertical: 10, alignItems: "center", borderRadius: corner(10) }}
          >
            <Text style={{ fontSize: 11, color: backdropDanger() }}>{`加载更多失败：${moreError()} · 点击重试`}</Text>
          </View>
        ) : allLoaded() && results().length > 0 ? (
          <Text style={{ paddingVertical: 12, textAlign: "center", fontSize: 11, color: backdropMuted() }}>
            没有更多内容了
          </Text>
        ) : null}
      </Scroll>

      {chooser() ? (
        <VersionPickerOverlay
          choice={chooser()!}
          onCancel={() => chooser.set(null)}
          onSelect={(version) => void selectVersion(version)}
        />
      ) : null}
    </View>
  );
}
