import { computed, effect, openUrl, resource, Scroll, signal, Text, token, View } from "nsh";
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
import { corner, panelShadow } from "../skin";
import { Badge, CreeperFace, message } from "../ui";
import { fetchInstallChoice, installChosenVersion, updateInstalledModpack } from "./discover/actions";
import { DiscoverHitCard } from "./discover/hit-card";
import { DiscoverHitSkeletonList, LoadingLabel } from "./discover/loading";
import { DiscoverTargetBar } from "./discover/target-bar";
import { VersionPickerOverlay, type VersionChoice } from "./discover/version-picker";

type SearchRequest = { source: ContentSource; kind: ContentKind; query: string; sort: SearchSort; nonce: number };
type SearchSource = { request: SearchRequest; loader: string | null };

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
  const request = signal<SearchRequest>({ source: "modrinth", kind: "modpack", query: "", sort: "popularity", nonce: 0 });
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
  const searchLoader = computed(() => (kind() === "mod" ? loaderOf(target()?.loader ?? "") : null));
  const contentSource = computed(() => request().source);
  const searchSource = computed<SearchSource>(() => ({ request: request(), loader: searchLoader() }));
  const search = resource(
    () => searchSource(),
    (source, info) =>
      searchContent(source.request.source, source.request.kind, source.request.query, {
        loader: source.loader,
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
    notice.set(null);
    problem.set(null);
  }

  function changeSort(next: SearchSort) {
    if (next === request().sort) return;
    request.update((previous) => ({ ...previous, sort: next, nonce: previous.nonce + 1 }));
    notice.set(null);
    problem.set(null);
  }

  function changeKind(next: ContentKind) {
    request.update((previous) => ({ ...previous, kind: next, query: "", nonce: previous.nonce + 1 }));
    draft.set("");
    if (next !== "modpack") creatingInstance.set(false);
    if (next === "modpack" && props.instances.length === 0 && props.roots.length > 0) creatingInstance.set(true);
    notice.set(null);
    problem.set(null);
  }

  function submitSearch() {
    const value = draft().trim();
    request.update((previous) => ({ ...previous, query: value, nonce: previous.nonce + 1 }));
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
            borderRadius: corner(10),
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
            <Badge>{sourceName(contentSource())}</Badge>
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

      <DiscoverTargetBar
        instances={props.instances}
        roots={props.roots}
        source={contentSource()}
        kind={kind()}
        sort={request().sort}
        newModpack={newModpack()}
        chosenInstance={chosenInstance()}
        chosenRoot={chosenRoot()}
        instanceDraft={instanceDraft()}
        draft={draft()}
        worldNames={worldNames()}
        world={world()}
        onSelectInstance={(index) => {
          creatingInstance.set(false);
          chosenInstance.set(index);
        }}
        onToggleNewInstance={() => {
          creatingInstance.set(!creatingInstance());
          problem.set(null);
          notice.set(null);
        }}
        onSelectRoot={(index) => chosenRoot.set(index)}
        onInstanceDraft={(value) => instanceDraft.set(value)}
        onDraft={(value) => draft.set(value)}
        onSubmitSearch={submitSearch}
        onChangeKind={changeKind}
        onChangeSource={changeSource}
        onChangeSort={changeSort}
        onSelectWorld={(name) => chosenWorld.set(name)}
      />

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
              ? `${sourceName(contentSource())} 没有独立的世界存档分类：此处列出 worldgen 世界生成内容，jar 装为模组，含 level.dat 的 zip 装为世界，其他 zip 装为所选世界的数据包。`
              : game()
                ? `内容来自 ${sourceName(contentSource())}，${label()}会下载到 ${game()!.path}`
                : `内容来自 ${sourceName(contentSource())}；选择上方的一个游戏实例后即可安装。`}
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
          <View testID="discover-loading" style={{ gap: 2 }}>
            <LoadingLabel>{`正在搜索 ${sourceName(contentSource())}…`}</LoadingLabel>
            <DiscoverHitSkeletonList />
          </View>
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
              borderRadius: corner(16),
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("card"),
              boxShadow: panelShadow(),
            }}
          >
            <CreeperFace size={34} />
            <Text style={{ fontSize: 14, fontWeight: 600, color: token("foreground") }}>没有找到内容</Text>
            <Text style={{ fontSize: 11, color: token("muted-foreground") }}>换一个关键词，或选择其他分类。</Text>
          </View>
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
            hoverStyle={{ backgroundColor: token("muted") }}
            style={{ paddingVertical: 10, alignItems: "center", borderRadius: corner(10) }}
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
        <VersionPickerOverlay
          choice={chooser()!}
          onCancel={() => chooser.set(null)}
          onSelect={(version) => void selectVersion(version)}
        />
      ) : null}
    </View>
  );
}
