import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "@fontsource-variable/orbitron/wght.css";
import "@fontsource/instrument-serif/index.css";
import "./index.css";

// StrictMode is intentionally not used: its double-mounted effects would open and
// close server-side Remote Browser pages twice in development.
/**
 * A proxied page sometimes navigates its frame to a root-relative address that escaped rewriting
 * (e.g. "/" or "/watch?v=…"). That address is NEBULA X itself, which would then render a second
 * browser UI inside the tab. Instead, hand the address back to the parent UI, which reopens it
 * on the site the tab was showing.
 */
function framedInsideNebula(): boolean {
  try {
    return window.top !== window && window.parent.location.origin === location.origin && !!window.parent.document.getElementById("root");
  } catch {
    return false;
  }
}

if (framedInsideNebula()) {
  window.parent.postMessage({ __nx: "escaped", path: location.pathname + location.search + location.hash }, location.origin);
} else {
  createRoot(document.getElementById("root")!).render(<App />);
}
