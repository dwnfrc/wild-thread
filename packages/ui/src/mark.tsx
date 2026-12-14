// The mark: a six-armed asterisk drawn as if with a marker (design-spec 4.4). The shape is the agreed one from
// docs/mocks/comment-list.html (design-spec 4.5). Each instance carries its own filter, so references resolve inside
// any shadow root and two marks never share an id.
import { markFilter } from "virtual:wild-thread/tokens";
import { createUniqueId } from "solid-js";

const arms =
  "M9.80 12.00 L9.70 3.90 Q9.70 0.91 12.00 1.37 Q14.30 1.14 14.30 3.90 L14.20 12.00Z " +
  "M10.89 10.22 L18.21 5.52 Q20.64 4.01 21.43 6.11 Q22.78 7.86 20.54 9.26 L13.11 13.78Z " +
  "M13.16 10.07 L19.84 13.91 Q22.51 15.53 21.34 17.62 Q20.81 19.91 17.94 18.22 L10.84 13.93Z " +
  "M14.15 11.93 L14.11 20.48 Q14.10 23.06 11.90 22.85 Q9.60 23.18 9.60 20.53 L9.85 12.07Z " +
  "M12.94 13.81 L5.61 18.25 Q3.14 19.75 2.27 17.67 Q0.86 15.92 3.28 14.47 L11.06 10.19Z " +
  "M10.92 13.88 L4.36 9.95 Q1.86 8.42 2.95 6.45 Q3.44 4.17 6.18 5.77 L13.08 10.12Z";

function Rough(props: { id: string; large: boolean }) {
  return (
    <filter
      id={props.id}
      x={props.large ? "-5%" : "-10%"}
      y={props.large ? "-5%" : "-10%"}
      width={props.large ? "110%" : "120%"}
      height={props.large ? "110%" : "120%"}
    >
      <feTurbulence
        type="fractalNoise"
        baseFrequency={props.large ? markFilter.frequencyLarge : markFilter.frequency}
        numOctaves={markFilter.octaves}
        seed={markFilter.seed}
        result="n"
      />
      <feDisplacementMap
        in="SourceGraphic"
        in2="n"
        scale={props.large ? markFilter.roughnessLarge : markFilter.roughness}
        xChannelSelector="R"
        yChannelSelector="G"
      />
    </filter>
  );
}

export type MarkProps = {
  class?: string;
  /** Large marks (the sign-in screen) get a weaker wobble. */
  large?: boolean;
  /** A white edge under the ink, so the mark shows on any page (the mark at the bottom right). */
  outlined?: boolean;
};

/** Decorative: the mark is always next to the product name or inside a labelled button. */
export function Mark(props: MarkProps) {
  const id = `wt-rough-${createUniqueId()}`;
  return (
    <svg viewBox="0 0 24 24" class={["wt-mark", props.class]} aria-hidden="true">
      <defs>
        <Rough id={id} large={props.large === true} />
      </defs>
      <g filter={`url(#${id})`}>
        {props.outlined && (
          <g class="wt-mark__edge" stroke-width="2.6" stroke-linejoin="round">
            <path d={arms} />
            <circle cx="12" cy="12" r="4.3" />
          </g>
        )}
        <path d={arms} fill="currentColor" />
        <circle cx="12" cy="12" r="3" fill="currentColor" />
      </g>
    </svg>
  );
}

/** The marker-drawn underline under the current screen's link in the admin header. */
export function Underline(props: { class?: string }) {
  const id = `wt-rough-${createUniqueId()}`;
  return (
    <svg viewBox="0 0 100 8" preserveAspectRatio="none" class={["wt-underline", props.class]} aria-hidden="true">
      <defs>
        <Rough id={id} large={false} />
      </defs>
      <path
        d="M2 5.5 C 20 3, 45 6.5, 62 4 S 90 3.5, 98 5"
        fill="none"
        stroke="currentColor"
        stroke-linecap="round"
        filter={`url(#${id})`}
      />
    </svg>
  );
}
