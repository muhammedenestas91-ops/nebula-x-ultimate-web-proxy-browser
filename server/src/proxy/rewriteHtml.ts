import { RewritingStream } from "parse5-html-rewriting-stream";
import type { StartTag } from "parse5-sax-parser";
import { rewriteUrl, rewriteSrcset } from "./codec.js";
import { rewriteCss } from "./rewriteCss.js";

const URL_ATTRS: Record<string, string[]> = {
  href: ["a", "link", "area", "base", "image", "use"],
  src: ["img", "script", "iframe", "frame", "embed", "source", "track", "audio", "video", "input"],
  action: ["form"],
  formaction: ["button", "input"],
  poster: ["video"],
  data: ["object"],
  background: ["body", "table", "td", "th"],
  manifest: ["html"],
};

export interface HtmlRewriteOptions {
  /** Target URL of the document. */
  url: URL;
  prefix: string;
  /** HTML injected right after <head> (or before the first body-level tag). */
  inject: string;
}

/**
 * Streaming HTML rewriter. Raw source is passed through untouched except for
 * the attributes/elements that need rewriting, so it is both fast and does
 * not "repair" markup.
 */
const MAX_INLINE = 4 * 1024 * 1024;

export function createHtmlRewriter(opts: HtmlRewriteOptions): RewritingStream {
  const rw = new RewritingStream();
  let base = opts.url;
  let injected = false;
  let inStyle = false;
  let styleBuf = "";
  let inImportMap = false;
  let importMapBuf = "";
  const prefix = opts.prefix;

  const inject = () => {
    if (!injected) { injected = true; rw.emitRaw(opts.inject); }
  };

  const rewriteAttrs = (tag: StartTag): boolean => {
    let changed = false;
    const name = tag.tagName;
    const out: typeof tag.attrs = [];
    for (const a of tag.attrs) {
      const an = a.name.toLowerCase();
      if (an === "integrity" || an === "referrerpolicy") { changed = true; continue; }
      if ((an === "target" || an === "formtarget") && /^_(top|parent)$/i.test(a.value)) { out.push({ ...a, value: "_self" }); changed = true; continue; }
      if (an === "srcset" || an === "imagesrcset") {
        const v = rewriteSrcset(a.value, base, prefix);
        if (v !== a.value) changed = true;
        out.push({ ...a, value: v });
        continue;
      }
      if (an === "style" && /url\(|@import/i.test(a.value)) {
        out.push({ ...a, value: rewriteCss(a.value, base, prefix) });
        changed = true;
        continue;
      }
      const tags = URL_ATTRS[an];
      if (tags && (tags.includes(name) || (an === "href" && a.prefix === "xlink"))) {
        const v = rewriteUrl(a.value, base, prefix);
        if (v !== a.value) changed = true;
        out.push({ ...a, value: v });
        continue;
      }
      out.push(a);
    }
    // parse5 serializes `name` only: keep namespace prefixes (xlink:href, xml:lang...).
    tag.attrs = out.map((a) => (a.prefix && !a.name.includes(":") ? { ...a, name: `${a.prefix}:${a.name}`, prefix: undefined } : a));
    return changed;
  };

  const attr = (tag: StartTag, n: string) => tag.attrs.find((a) => a.name.toLowerCase() === n)?.value;

  rw.on("startTag", (tag, raw) => {
    const name = tag.tagName;
    if (!injected && name !== "html" && name !== "head") inject();

    if (name === "meta") {
      const equiv = (attr(tag, "http-equiv") ?? "").toLowerCase();
      const metaName = (attr(tag, "name") ?? "").toLowerCase();
      if (equiv === "content-security-policy" || equiv === "content-security-policy-report-only" || equiv === "x-frame-options" || metaName === "referrer") return; // drop
      if (equiv === "refresh") {
        const content = attr(tag, "content") ?? "";
        const m = /^(\s*\d+\s*[;,]\s*(?:url\s*=\s*)?)(['"]?)(.+?)\2\s*$/i.exec(content);
        if (m) {
          tag.attrs = tag.attrs.map((a) => (a.name.toLowerCase() === "content" ? { ...a, value: `${m[1]}${rewriteUrl(m[3], base, prefix)}` } : a));
          rw.emitStartTag(tag);
          return;
        }
      }
    }
    if (name === "base") {
      const href = attr(tag, "href");
      if (href) { try { base = new URL(href, opts.url); } catch { /* keep */ } }
    }
    if (name === "style") { inStyle = !tag.selfClosing; styleBuf = ""; }
    if (name === "script" && (attr(tag, "type") ?? "").toLowerCase() === "importmap") { inImportMap = true; importMapBuf = ""; }

    if (rewriteAttrs(tag)) rw.emitStartTag(tag);
    else rw.emitRaw(raw);

    if (name === "head") inject();
  });

  rw.on("text", (_t, raw) => {
    // Inline styles and import maps are rewritten whole; one larger than 4 MB is passed on unchanged instead of
    // being held in memory (a page could otherwise send an endless <style>).
    if (inStyle) {
      if (styleBuf.length + raw.length > MAX_INLINE) { rw.emitRaw(styleBuf + raw); styleBuf = ""; inStyle = false; return; }
      styleBuf += raw; return;
    }
    if (inImportMap) {
      if (importMapBuf.length + raw.length > MAX_INLINE) { rw.emitRaw(importMapBuf + raw); importMapBuf = ""; inImportMap = false; return; }
      importMapBuf += raw; return;
    }
    rw.emitRaw(raw);
  });

  rw.on("endTag", (tag, raw) => {
    if (tag.tagName === "style" && inStyle) {
      rw.emitRaw(rewriteCss(styleBuf, base, prefix));
      inStyle = false;
      styleBuf = "";
    }
    if (tag.tagName === "script" && inImportMap) {
      rw.emitRaw(rewriteImportMap(importMapBuf, base, prefix));
      inImportMap = false;
      importMapBuf = "";
    }
    if (tag.tagName === "head" && !injected) inject();
    rw.emitRaw(raw);
  });

  // Documents with no tags at all (plain text served as HTML) still get the runtime.
  rw.on("end", () => { /* nothing: output already flushed */ });
  return rw;
}

export function rewriteImportMap(json: string, base: URL, prefix: string): string {
  try {
    const map = JSON.parse(json);
    const fix = (obj: Record<string, string>) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(obj ?? {})) {
        const key = /^(https?:)?\/\//i.test(k) || k.startsWith("/") || k.startsWith(".") ? rewriteUrl(k, base, prefix) : k;
        out[key] = typeof v === "string" ? rewriteUrl(v, base, prefix) : v;
      }
      return out;
    };
    if (map.imports) map.imports = fix(map.imports);
    if (map.scopes) {
      const scopes: Record<string, Record<string, string>> = {};
      for (const [s, m] of Object.entries(map.scopes as Record<string, Record<string, string>>)) scopes[rewriteUrl(s, base, prefix)] = fix(m);
      map.scopes = scopes;
    }
    return JSON.stringify(map);
  } catch {
    return json;
  }
}
