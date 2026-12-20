import { rewriteUrl } from "./codec.js";

const URL_FN = /url\(\s*(["']?)([^"')]*?)\1\s*\)/gi;
const IMPORT = /@import\s+(["'])([^"']+)\1/gi;

export function rewriteCss(css: string, base: URL, prefix: string): string {
  return css
    .replace(URL_FN, (m, q: string, u: string) => {
      const r = rewriteUrl(u, base, prefix);
      return r === u ? m : `url(${q}${r}${q})`;
    })
    .replace(IMPORT, (m, q: string, u: string) => {
      const r = rewriteUrl(u, base, prefix);
      return r === u ? m : `@import ${q}${r}${q}`;
    });
}
