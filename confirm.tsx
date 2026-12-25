import { signal } from "nsh";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "shadcn-nsh";
import { Button } from "./ui";

export type ConfirmRole = "default" | "cancel" | "destructive";

export interface ConfirmAction {
  /** What `confirm` resolves with when this action is chosen. */
  id: string;
  label: string;
  role?: ConfirmRole;
}

export interface ConfirmOptions {
  title: string;
  description?: string;
  actions: ConfirmAction[];
}

interface ConfirmRequest {
  id: number;
  options: ConfirmOptions;
  resolve: (action: string | null) => void;
}

let nextId = 0;
const requests = signal<ConfirmRequest[]>([]);

/** Asks the user to confirm, resolving with the chosen action's id, or `null` when dismissed. */
export function confirm(options: ConfirmOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const request = { id: ++nextId, options, resolve };
    requests.update((list) => [...list, request]);
  });
}

function settle(id: string | null) {
  const current = requests()[0];
  if (!current) return;
  requests.update((list) => list.slice(1));
  current.resolve(id);
}

/** Draws the confirmation dialog for the oldest pending `confirm` call. Mount once in the app window. */
export function ConfirmHost() {
  return (
    <Each of={requests().slice(0, 1)} key={(request) => request.id}>
      {(request) => <ConfirmDialog request={request()} />}
    </Each>
  );
}

function ConfirmDialog(props: { request: ConfirmRequest }) {
  const options = props.request.options;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) settle(null);
      }}
    >
      <DialogContent
        testID="confirm-dialog"
        width={440}
        role="alertdialog"
        accessibilityLabel={options.title}
        accessibilityDescription={options.description}
      >
        <DialogHeader>
          <DialogTitle>{options.title}</DialogTitle>
          {options.description ? <DialogDescription>{options.description}</DialogDescription> : null}
        </DialogHeader>
        <DialogFooter>
          {options.actions.map((action) => (
            <Button
              testID={`confirm:${action.id}`}
              label={action.label}
              variant={action.role === "destructive" ? "danger" : action.role === "cancel" ? "outline" : "primary"}
              onPress={() => settle(action.id)}
            />
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
