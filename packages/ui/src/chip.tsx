import { ToggleButton } from "@kobalte/core/toggle-button";
import type { JSX } from "@solidjs/web";

/**
 * A filter chip (the comment list's 絞り込み). Pressed chips get the ink frame and wash (design-spec 4.4). `overlay`
 * is the comment list on a page, a size smaller than the admin's.
 */
export function Chip(props: {
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  size?: "admin" | "overlay";
  children: JSX.Element;
}) {
  return (
    <ToggleButton
      class={["wt-chip", { "wt-chip--overlay": props.size === "overlay" }]}
      pressed={props.pressed}
      onChange={props.onChange}
    >
      {props.children}
    </ToggleButton>
  );
}
