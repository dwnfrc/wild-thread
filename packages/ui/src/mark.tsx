// The mark: a six-armed asterisk drawn as if with a marker (design-spec 4.4). Each instance carries its own filter, so
// references resolve inside any shadow root and two marks never share an id.
import { markFilter } from "virtual:wild-thread/tokens";
import { createUniqueId } from "solid-js";
import { markArms as arms, markCenter, markEdgeWidth, roughRegion } from "./mark-shape";

function Rough(props: { id: string; large: boolean }) {
  return (
    <filter
      id={props.id}
      x={roughRegion(props.large).x}
      y={roughRegion(props.large).y}
      width={roughRegion(props.large).width}
      height={roughRegion(props.large).height}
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
          <g class="wt-mark__edge" stroke-width={markEdgeWidth} stroke-linejoin="round">
            <path d={arms} />
            <circle cx="12" cy="12" r={markCenter.edge} />
          </g>
        )}
        <path d={arms} fill="currentColor" />
        <circle cx="12" cy="12" r={markCenter.ink} fill="currentColor" />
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
