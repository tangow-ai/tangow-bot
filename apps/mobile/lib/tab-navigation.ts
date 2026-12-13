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
  if (!root?.routes.length) return false;
  return root.routes[root.index ?? root.routes.length - 1]?.name !== TABS;
}

/** The selected tab's stack: its list, then the chats opened in it. */
export function selectedTabRoutes(root: NavState | undefined): NavState["routes"] {
  const tabs = root?.routes.findLast((route) => route.name === TABS)?.state;
  return tabs?.routes[tabs.index ?? 0]?.state?.routes ?? [];
}

/**
 * Opens a chat in the selected tab. Screens covering the tabs close first: pushed from one of them,
 * the chat would land on a second set of tabs, with no way back to the list.
 */
export function openChat(router: Router, root: NavState | undefined, to: Href) {
  if (coversTabs(root)) router.dismissAll();
  router.push(to);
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
