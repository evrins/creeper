import { context, signal, type Signal } from "nsh";
import { Toaster, toast } from "shadcn-nsh";

export type ToastTone = "success" | "error" | "info";

export interface ToastShowOptions {
  tone?: ToastTone;
  testID?: string;
}

export interface ToastStore {
  show: (id: string, text: string, options?: ToastShowOptions) => void;
  dismiss: (id: string) => void;
}

/** A toast store backed by shadcn-nsh's default toaster. */
export function createToastStore(): ToastStore {
  return {
    show(id, text, options) {
      toast(text, {
        id,
        type: options?.tone ?? "info",
        testID: options?.testID,
        closeButton: { label: "关闭消息" },
      });
    },
    dismiss(id) {
      toast.dismiss(id);
    },
  };
}

const NOOP_TOASTS: ToastStore = {
  show: () => undefined,
  dismiss: () => undefined,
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

/** Mounts the library's default toaster; its overlay stacks toasts over the app. */
export function ToastHost() {
  return <Toaster side="end" align="end" />;
}
