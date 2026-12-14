import { ToggleButton } from "@kobalte/core/toggle-button";
import type { JSX } from "@solidjs/web";

/** A filter chip (コメント一覧の絞り込み). Pressed chips get the ink frame and wash (design-spec 4.4). */
export function Chip(props: { pressed: boolean; onChange: (pressed: boolean) => void; children: JSX.Element }) {
  return (
    <ToggleButton class="wt-chip" pressed={props.pressed} onChange={props.onChange}>
      {props.children}
    </ToggleButton>
  );
}
