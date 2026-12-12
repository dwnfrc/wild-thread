// release/version has no extension, so TypeScript needs this to type Bun's text import of it (version.ts).
declare module "*/release/version" {
  const text: string;
  export default text;
}
