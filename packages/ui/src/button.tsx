import { Button as KButton } from "@kobalte/core/button";
import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";

/** The attributes the screens set on buttons; the rest of a native button's are not needed. */
type NativeButton = {
  children?: JSX.Element;
  class?: string;
  id?: string;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  onClick?: (e: MouseEvent) => void;
  ref?: (el: HTMLButtonElement) => void;
  "aria-describedby"?: string;
  /** A repeated button's name with its line's (`"<own id> <line's id>"`), as lists of buttons read it (削除 on each line). */
  "aria-labelledby"?: string;
  /** Whether what the button shows and hides (`aria-controls`) is shown. */
  "aria-expanded"?: "true" | "false";
  "aria-controls"?: string;
  /**
   * Cannot be pressed but keeps focus (while a confirmation is being sent): a disabled button would drop focus to
   * body, and keyboard users would lose their place. Looks like a disabled button.
   */
  "aria-disabled"?: boolean;
  /** The button's action is under way (再試行 while asking again). */
  "aria-busy"?: boolean;
};

/**
 * The four kinds of button (design-spec 4.4): `primary` (ink fill), `outline`, `quiet` (text only) and `danger`
 * (error fill, the confirmation's "削除"). `size` follows where the button sits; each has its own height in the tokens.
 */
export type ButtonProps = NativeButton & {
  variant?: "primary" | "outline" | "quiet" | "danger";
  size?: "overlay" | "admin" | "settings" | "popup" | "auth" | "inline";
  /** As wide as its form (the sign-in screens). */
  full?: boolean;
};

export function Button(props: ButtonProps) {
  const rest = omit(props, "variant", "size", "full", "class", "type", "onClick", "aria-disabled", "aria-busy");
  return (
    <KButton
      {...rest}
      type={props.type ?? "button"}
      aria-disabled={props["aria-disabled"] ? "true" : undefined}
      aria-busy={props["aria-busy"] ? "true" : undefined}
      onClick={(e: MouseEvent) => {
        if (props["aria-disabled"]) {
          e.preventDefault();
          return;
        }
        props.onClick?.(e);
      }}
      class={[
        "wt-button",
        `wt-button--${props.variant ?? "outline"}`,
        `wt-button--${props.size ?? "admin"}`,
        { "wt-button--full": props.full === true },
        props.class,
      ]}
    />
  );
}

export type IconButtonProps = NativeButton & {
  /** What the button does, for screen readers (the icon carries no text). */
  label: string;
  size?: "overlay" | "admin";
};

export function IconButton(props: IconButtonProps) {
  const rest = omit(props, "label", "size", "class", "type");
  return (
    <KButton
      {...rest}
      type={props.type ?? "button"}
      aria-label={props.label}
      class={["wt-icon-button", `wt-icon-button--${props.size ?? "admin"}`, props.class]}
    />
  );
}
