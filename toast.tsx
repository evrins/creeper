import { cleanup, computed, context, Overlay, signal, Text, token, View, type Accessor, type Signal } from "nsh";
import { Toast, ToastManager, ToastStack, type ToastEntry } from "nsh/base";
import { cardTexture, corner, panelShadow } from "./skin";

export type ToastTone = "success" | "error" | "info";

export interface ToastItem {
  text: string;
  tone: ToastTone;
  testID?: string;
}

export interface ToastShowOptions {
  tone?: ToastTone;
  testID?: string;
  /** Milliseconds it stays before hiding; `null` keeps it until dismissed. */
  timeout?: number | null;
}

export interface ToastStore {
  /** The toasts to render, oldest first. */
  entries: Accessor<ToastEntry[]>;
  item: (id: string) => ToastItem | null;
  show: (id: string, text: string, options?: ToastShowOptions) => void;
  dismiss: (id: string) => void;
  setExpanded: (expanded: boolean) => void;
}

/** How many toasts the stack shows at once. */
const MAX_VISIBLE = 3;
/** Enter and exit motion lengths, in milliseconds. */
const ENTER_MS = 240;
const EXIT_MS = 200;
/** How often the manager's lifecycle is advanced while a toast is mounted. */
const TICK_MS = 60;

function defaultTimeout(tone: ToastTone): number {
  return tone === "error" ? 6000 : 3600;
}

/** A toast store backed by nsh's `ToastManager`: a timed message queue. */
export function createToastStore(): ToastStore {
  const manager = new ToastManager({ duration: ENTER_MS, exitDuration: EXIT_MS });
  const items = new Map<string, ToastItem>();
  const entries = signal<ToastEntry[]>([]);
  let paused = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function pump() {
    timer = undefined;
    const change = manager.advance(paused);
    for (const entry of change.removed) items.delete(entry.id);
    entries.set(manager.visible(MAX_VISIBLE));
    if (!manager.isEmpty()) schedule();
  }

  function schedule() {
    if (timer !== undefined) return;
    timer = setTimeout(pump, TICK_MS);
  }

  function refresh() {
    entries.set(manager.visible(MAX_VISIBLE));
    if (manager.isEmpty()) stop();
    else schedule();
  }

  cleanup(() => {
    stop();
    manager.dispose();
  });

  return {
    entries,
    item: (id) => items.get(id) ?? null,
    show(id, text, options) {
      const tone = options?.tone ?? "info";
      items.set(id, { text, tone, testID: options?.testID });
      manager.push(id, { text, tone }, { timeout: options?.timeout === undefined ? defaultTimeout(tone) : options.timeout });
      refresh();
    },
    dismiss(id) {
      if (manager.dismiss(id)) refresh();
    },
    setExpanded(expanded) {
      paused = expanded;
    },
  };
}

const NOOP_TOASTS: ToastStore = {
  entries: () => [],
  item: () => null,
  show: () => undefined,
  dismiss: () => undefined,
  setExpanded: () => undefined,
};

/** The app's toast store; `App` provides it. */
export const ToastContext = context<ToastStore>(NOOP_TOASTS);

export function useToast(): ToastStore {
  return ToastContext();
}

/**
 * A message signal backed by a toast: setting it to a string shows the toast
 * (replacing the one with `id`), setting it to `null` dismisses it.
 */
export function toastSignal(id: string, tone: ToastTone, testID?: string): Signal<string | null> {
  const toasts = useToast();
  const value = signal<string | null>(null);
  const read = (() => value()) as Signal<string | null>;
  read.set = (next) => {
    value.set(next);
    if (next === null || next === "") toasts.dismiss(id);
    else toasts.show(id, next, { tone, testID });
  };
  read.update = (fn) => read.set(fn(value()));
  return read;
}

function ToastCard(props: { item: ToastItem; onDismiss: () => void }) {
  const item = props.item;
  const accent = computed(() =>
    item.tone === "error"
      ? token("destructive")
      : item.tone === "success"
        ? token("primary")
        : token("muted-foreground"),
  );
  return (
    <View
      testID={item.testID}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        paddingVertical: 11,
        paddingHorizontal: 12,
        borderRadius: corner(12),
        borderWidth: 1,
        borderColor: item.tone === "error" ? token("destructive") : token("border"),
        backgroundColor: token("card"),
        backgroundImage: cardTexture(),
        boxShadow: panelShadow(),
      }}
    >
      <View
        style={{
          width: 4,
          alignSelf: "stretch",
          borderRadius: corner(2),
          backgroundColor: accent(),
        }}
      />
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: token("foreground"), userSelect: "text" }}>
        {item.text}
      </Text>
      <View
        role="button"
        accessibilityLabel="关闭消息"
        onPress={props.onDismiss}
        hoverStyle={{ backgroundColor: token("muted") }}
        style={{
          width: 22,
          height: 22,
          borderRadius: corner(6),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: 13, lineHeight: 16, color: token("muted-foreground") }}>×</Text>
      </View>
    </View>
  );
}

/** Renders the store's toasts in the window's bottom-right corner. */
export function ToastHost(props: { store: ToastStore }) {
  return (
    <Overlay style={{ top: 0, left: 0, right: 0, bottom: 0, pointerEvents: "box-none" }}>
      <View
        style={{
          flex: 1,
          alignItems: "flex-end",
          justifyContent: "flex-end",
          padding: 18,
          pointerEvents: "box-none",
        }}
      >
        <ToastStack
          testID="toast-stack"
          placement="bottomRight"
          style={{ width: 360, pointerEvents: "box-none" }}
          onExpandedChange={(event) => props.store.setExpanded(event.expanded)}
        >
          {props.store.entries().map((entry) => {
            const item = props.store.item(entry.id);
            if (!item) return null;
            return (
              <Toast
                transitionStatus={entry.status}
                swipeDirection="right"
                accessibilityLabel={item.text}
                role={item.tone === "error" ? "alert" : "status"}
                onDismissRequest={() => props.store.dismiss(entry.id)}
              >
                <ToastCard item={item} onDismiss={() => props.store.dismiss(entry.id)} />
              </Toast>
            );
          })}
        </ToastStack>
      </View>
    </Overlay>
  );
}
