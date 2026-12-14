// The icon set (design-spec 4.4): one stroke width, round ends and corners, viewBox 16. Drawn from docs/mocks/*.html.
// The size comes from CSS (wt-icon, wt-icon--small, wt-icon--tiny). Without a label an icon is hidden from screen readers.
import type { JSX } from "@solidjs/web";

export type IconProps = { size?: "regular" | "small" | "tiny"; label?: string; class?: string };

function Icon(props: IconProps & { children: JSX.Element; fill?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={[
        "wt-icon",
        { "wt-icon--small": props.size === "small", "wt-icon--tiny": props.size === "tiny" },
        props.class,
      ]}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      {props.children}
    </svg>
  );
}

/** A selected element: a square with a small filled square inside. */
export const ElementIcon = (props: IconProps) => (
  <Icon {...props}>
    <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
    <path d="M6 6h4v4H6z" fill="currentColor" stroke="none" />
  </Icon>
);

/** A comment whose target is not found: a dotted circle. Dotted lines are used for this only. */
export const LostIcon = (props: IconProps) => (
  <Icon {...props}>
    {/* Square ends: round ones would close the gaps between the dots. */}
    <circle cx="8" cy="8" r="5.5" stroke-dasharray="2.4 2" stroke-linecap="butt" />
  </Icon>
);

export const CheckIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 8.5l3.2 3L13 4.5" />
  </Icon>
);

/** Opens in a new tab: an arrow leaving a box. */
export const ExternalIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M9 3h4v4M13 3L7.5 8.5M11.5 9.5V13h-8.5V4.5H6.5" />
  </Icon>
);

/** Add comment: a speech bubble with a plus. */
export const AddCommentIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />
    <path d="M8 5.5v3M6.5 7h3" />
  </Icon>
);

/** Comment list. */
export const ListIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h0.01M2.5 8h0.01M2.5 12h0.01" />
  </Icon>
);

/** Click where to comment: a crosshair. */
export const CrosshairIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M8 1.8v3M8 11.2v3M1.8 8h3M11.2 8h3" />
    <circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none" />
  </Icon>
);

export const CloseIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Icon>
);

/** Opens a list (選択欄, a menu button): a filled triangle pointing down, as the mocks' ▾ (about 7 by 6 px). */
export const CaretIcon = (props: IconProps) => (
  <Icon {...props} size="tiny">
    <path d="M3.5 4.5h9L8 12.5z" fill="currentColor" stroke="none" />
  </Icon>
);

export const MoreIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="3.5" cy="8" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="12.5" cy="8" r="1.2" fill="currentColor" stroke="none" />
  </Icon>
);
