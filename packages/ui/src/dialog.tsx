// Confirmation dialogs: Kobalte's AlertDialog, centred over a scrim, confirming with the error-colour button
// (design-spec 4.4).
// Kobalte 2.1.0 has #768: a dialog opened without AlertDialog.Trigger (from a menu item or a row button) leaves focus on
// body when it closes. ConfirmDialog sends focus to `returnFocus`, which the caller must name: when the dialog opens
// from a menu item, what had focus is that item, and it is gone by then.
import { AlertDialog } from "@kobalte/core/alert-dialog";
import type { JSX } from "@solidjs/web";
import { Button } from "./button";
import { usePortalMount } from "./context";

export type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: JSX.Element;
  description: JSX.Element;
  cancelLabel: string;
  confirmLabel: string;
  /** As high as the screen's own buttons; `admin` by default. */
  size?: "admin" | "settings";
  onConfirm: () => void;
  /** While the change is being sent, the buttons cannot be pressed (they keep focus; see Button). */
  busy?: boolean;
  /** Gets focus back on close: the button that opened the dialog, or the menu's button when a menu item did. */
  returnFocus: HTMLElement | undefined;
};

export function ConfirmDialog(props: ConfirmDialogProps) {
  const mount = usePortalMount();
  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialog.Portal mount={mount}>
        <AlertDialog.Overlay class="wt-scrim" />
        <AlertDialog.Content
          class="wt-dialog"
          onCloseAutoFocus={(e: Event) => {
            const target = props.returnFocus;
            if (!target?.isConnected) return;
            e.preventDefault();
            target.focus({ preventScroll: true });
          }}
        >
          <AlertDialog.Title class="wt-dialog__title">{props.title}</AlertDialog.Title>
          <AlertDialog.Description class="wt-dialog__body">{props.description}</AlertDialog.Description>
          <div class="wt-dialog__actions">
            <Button size={props.size ?? "admin"} aria-disabled={props.busy} onClick={() => props.onOpenChange(false)}>
              {props.cancelLabel}
            </Button>
            <Button
              size={props.size ?? "admin"}
              variant="danger"
              aria-disabled={props.busy}
              onClick={() => props.onConfirm()}
            >
              {props.confirmLabel}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog>
  );
}
