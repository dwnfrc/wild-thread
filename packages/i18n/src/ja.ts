// Japanese words. design-spec 6.11 is the source; keys are grouped by screen (02-01, section 9).
export const ja = {
  transfer: {
    // Item names of the Markdown export (02-01, section 5).
    markdown: {
      id: "ID",
      status: "状態",
      location: "場所",
      element: (selector: string) => `要素 ${selector}`,
      text: (quote: string) => `テキスト「${quote}」`,
      open: "未解決",
      resolved: "解決済み",
      comment: (name: string, time: string) => `${name}（${time}）`,
    },
  },
};

export type Dictionary = typeof ja;
