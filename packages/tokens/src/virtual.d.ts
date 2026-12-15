declare module "virtual:wild-thread/tokens" {
  /** The semantic tokens as CSS variables on `:root, :host`; dark values under prefers-color-scheme. */
  export const tokenCss: string;
  export const markFilter: import("./convert").MarkFilter;
  /** semantic.space in px, keyed by the px value ("10" is 10). */
  export const space: import("./convert").Space;
  /** semantic.size in px, keyed by the token's name ("pin" is the pin's width); sizes in other units are left out. */
  export const size: import("./convert").Space;
}
