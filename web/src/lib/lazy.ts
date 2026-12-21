import { lazy } from "react";

/**
 * Parts of the UI that are not needed to show the first page load on demand, so the start-up bundle stays
 * small. Shortly after start-up they are fetched in the background (see prefetchLazyParts), so opening them
 * later does not wait for the network.
 */
const loaders = {
  games: () => import("../components/games/GamesPanel.tsx"),
  gameHost: () => import("../components/games/GameHost.tsx"),
  settings: () => import("../components/panels/Settings.tsx"),
  privacy: () => import("../components/panels/Privacy.tsx"),
  performance: () => import("../components/panels/Performance.tsx"),
  qr: () => import("../components/QrDialog.tsx"),
  remote: () => import("../components/views/RemoteView.tsx"),
};

export const LazyGamesPanel = lazy(() => loaders.games().then((m) => ({ default: m.GamesPanel })));
export const LazyGameHost = lazy(() => loaders.gameHost().then((m) => ({ default: m.GameHost })));
export const LazySettingsPanel = lazy(() => loaders.settings().then((m) => ({ default: m.SettingsPanel })));
export const LazyPrivacyPanel = lazy(() => loaders.privacy().then((m) => ({ default: m.PrivacyPanel })));
export const LazyPerformancePanel = lazy(() => loaders.performance().then((m) => ({ default: m.PerformancePanel })));
export const LazyQrDialog = lazy(() => loaders.qr().then((m) => ({ default: m.QrDialog })));
export const LazyRemoteView = lazy(() => loaders.remote().then((m) => ({ default: m.RemoteView })));

let prefetched = false;
/** Fetch the on-demand parts once the browser is idle after start-up (a few seconds at most). */
export function prefetchLazyParts() {
  if (prefetched) return;
  prefetched = true;
  const run = () => { for (const load of Object.values(loaders)) void load().catch(() => { /* fetched again when opened */ }); };
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  window.setTimeout(() => (w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 4000 }) : run()), 2500);
}
