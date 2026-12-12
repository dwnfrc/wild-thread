import type { Dictionary } from "./ja";

export const en: Dictionary = {
  transfer: {
    markdown: {
      id: "ID",
      status: "Status",
      location: "Location",
      element: (selector) => `Element ${selector}`,
      text: (quote) => `Text “${quote}”`,
      open: "Open",
      resolved: "Resolved",
      comment: (name, time) => `${name} (${time})`,
    },
  },
};
