import type { Href, useRouter } from "expo-router";

type Router = ReturnType<typeof useRouter>;

/** The part of a navigation state these helpers read: route names, params and nested states. */
export interface NavState {
  index?: number;
  routes: readonly { name: string; params?: object; state?: NavState }[];
}

const TABS = "(tabs)";

/** Whether a screen of the root stack (a sheet, a modal, the bot page) covers the tabs. */
export function coversTabs(root: NavState | undefined): boolean {
  if (!root?.routes.some((route) => route.name === TABS)) return false;
  return root.routes[root.index ?? root.routes.length - 1]?.name !== TABS;
}

function selectedTab(root: NavState | undefined) {
  const tabs = root?.routes.findLast((route) => route.name === TABS)?.state;
  return tabs?.routes[tabs.index ?? 0];
}

/** The selected tab's stack: its list, then the chats opened in it. */
export function selectedTabRoutes(root: NavState | undefined): NavState["routes"] {
  return selectedTab(root)?.state?.routes ?? [];
}

/**
 * A chat's href inside the selected tab. A bare `/thread` resolves against the screen on top, so
 * from a sheet that is closing it would land in the first tab, Home.
 */
export function inSelectedTab<T extends { pathname: string }>(
  root: NavState | undefined,
  to: T,
): T {
  const tab = selectedTab(root)?.name;
  return tab ? { ...to, pathname: `/${TABS}/${tab}${to.pathname}` } : to;
}

/**
 * Opens a chat in the selected tab. Screens covering the tabs close first: pushed from one of them,
 * the chat would land on a second set of tabs, with no way back to the list.
 */
export function openChat(
  router: Router,
  root: NavState | undefined,
  to: { pathname: string; params?: Record<string, string> },
) {
  if (coversTabs(root)) router.dismissAll();
  router.push(inSelectedTab(root, to) as Href);
}

/** Back to the selected tab's list, once its open chat is gone (an archived bot, a group left). */
export function backToTabList(router: Router, root: NavState | undefined) {
  if (!root?.routes.some((route) => route.name === TABS)) {
    router.replace("/");
    return;
  }
  // Each dismissAll pops the deepest stack that can pop: the screens over the tabs, then the tab.
  if (coversTabs(root)) router.dismissAll();
  if (selectedTabRoutes(root).length > 1) router.dismissAll();
}
