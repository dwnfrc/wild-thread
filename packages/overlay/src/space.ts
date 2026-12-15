// Spacing tokens as numbers, for the places computed in script (pins, highlights, the screenshot's margin).
import { size, space } from "virtual:wild-thread/tokens";

/** semantic.space.<key> in px. A missing key is a mistake in this code, not a state of the page, so it throws. */
export function spaceOf(key: string): number {
  const value = space[key];
  if (value === undefined) throw new Error(`semantic.space.${key} is not a token`);
  return value;
}

/** semantic.size.<key> in px; throws like spaceOf when the token is missing or not in px. */
export function sizeOf(key: string): number {
  const value = size[key];
  if (value === undefined) throw new Error(`semantic.size.${key} is not a size in px`);
  return value;
}
