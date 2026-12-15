/** The origin of an http(s) URL; null for anything else (design-spec 6.9: URL の形が正しくありません). */
export function serverOrigin(value: string): string | null {
  const text = value.trim();
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
}
