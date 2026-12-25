import { useEffect, useRef } from "react";
import { registerView } from "../../lib/actions.ts";
import { native } from "../../lib/native.ts";
import { darkFor } from "../../lib/pagetools.ts";
import { zoomForSite } from "../../lib/shortcuts.ts";
import { notePick, useThumb } from "../../lib/nativeHost.ts";
import { getState, updateTab, type Tab } from "../../lib/store.ts";

/**
 * A tab in the native apps. The page itself is a real browser view that the app draws under the interface, exactly
 * where this element is (the element marks the place and stays transparent). Mounting creates the page, unmounting
 * (closing the tab or the memory saver) destroys it.
 */
export function NativeView({ tab, visible }: { tab: Tab; visible: boolean }) {
  const firstNav = useRef(tab.navNonce);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  useEffect(() => {
    const t = tabRef.current;
    native.send("tab.create", { id: t.id, url: t.url, incognito: t.incognito, zoom: zoomForSite(t.url), dark: darkFor(t.url), muted: !!t.muted, adopt: t.nativeAdopt });
    // Only the first view of the tab takes over the page the site opened; after a restart the tab loads its address.
    if (t.nativeAdopt) updateTab(t.id, { nativeAdopt: undefined });
    return () => native.send("tab.close", { id: t.id });
  }, []);

  // Navigation driven by the store (address bar, history entries restored after a restart, reload).
  useEffect(() => {
    if (tab.navNonce === firstNav.current || !tab.url) return;
    if (tab.navKind === "reload") native.send("tab.reload", { id: tab.id });
    else native.send("tab.load", { id: tab.id, url: tab.url });
  }, [tab.navNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => registerView(tab.id, {
    back: () => native.send("tab.back", { id: tab.id }),
    forward: () => native.send("tab.forward", { id: tab.id }),
    reload: () => native.send("tab.reload", { id: tab.id }),
    stop: () => native.send("tab.stop", { id: tab.id }),
    find: (q, step) => native.send("tab.find", { id: tab.id, q, step }),
    findClear: () => native.send("tab.findClear", { id: tab.id }),
    zoom: (f) => native.send("tab.zoom", { id: tab.id, factor: f }),
    print: () => native.send("tab.print", { id: tab.id }),
    reader: () => native.send("tab.reader", { id: tab.id, lang: getState().settings.language }),
    dark: (on) => native.send("tab.dark", { id: tab.id, on }),
    mute: (on) => { updateTab(tab.id, { muted: on }); native.send("tab.mute", { id: tab.id, on }); },
    pick: () => { notePick(tab.id); native.send("tab.pick", { id: tab.id, lang: getState().settings.language }); },
  }), [tab.id]);

  return <div data-nx-hole={visible ? tab.id : undefined} data-testid={`native-${tab.id}`} className="h-full w-full" />;
}

/** Phone tab overview: the app's pages cannot be scaled into the cards, so the cards show a picture of each page. */
export function NativeThumb({ tab }: { tab: Tab }) {
  const src = useThumb(tab.id);
  if (!src) return <div className="h-full w-full bg-surface" />;
  return <img src={src} alt="" draggable={false} className="h-full w-full object-cover object-top" />;
}
