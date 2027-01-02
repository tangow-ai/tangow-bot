import type { useRouter } from "expo-router";
import { useSyncExternalStore } from "react";

type Router = ReturnType<typeof useRouter>;

/** The part of a navigation state these helpers read: route names, params and nested states. */
export interface NavState {
  index?: number;
  routes: readonly { name: string; key?: string; params?: object; state?: NavState }[];
}

const TABS = "(tabs)";

/** Whether a screen of the root stack (a sheet, a modal, the bot page) covers the tabs. */
export function coversTabs(root: NavState | undefined): boolean {
  if (!root?.routes.some((route) => route.name === TABS)) return false;
  return root.routes[root.index ?? root.routes.length - 1]?.name !== TABS;
}

function tabsOf(root: NavState | undefined) {
  return root?.routes.findLast((route) => route.name === TABS)?.state;
}

export function selectedTab(root: NavState | undefined) {
  const tabs = tabsOf(root);
  return tabs?.routes[tabs.index ?? 0];
}

/** The selected tab's stack: its list, then the chats opened in it. */
export function selectedTabRoutes(root: NavState | undefined): NavState["routes"] {
  return selectedTab(root)?.state?.routes ?? [];
}

/** The bot whose conversation the tabs show, even under a screen that covers them. */
export function botInTabs(root: NavState | undefined): string | undefined {
  const route = selectedTabRoutes(root).at(-1);
  if (route?.name === "group-thread") return undefined;
  return (route?.params as { botId?: string } | undefined)?.botId;
}

type Chat = {
  pathname: "/thread" | "/group-thread";
  params: Record<string, string | undefined>;
};

type ChatAction = "push" | "dismissTo" | "navigate";

/** The inbox owns the identity of the primary bot. Keep the latest link until it can route it. */
let pending: { to: Chat; via: ChatAction } | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function pendingChat() {
  return pending;
}

export function usePendingChat() {
  return useSyncExternalStore(subscribe, pendingChat);
}

export function openChat(to: Chat, via: ChatAction = "push") {
  pending = { to, via };
  for (const listener of listeners) listener();
}

export function clearPendingChat() {
  pending = null;
  for (const listener of listeners) listener();
}

// A second tap on the same result is a new jump, even though its message ID hasn't changed.
let lastJump = 0;

export function nextJump() {
  return String(++lastJump);
}

function isChat(route: NavState["routes"][number] | undefined, to: Chat) {
  const key = to.pathname === "/thread" ? "botId" : "groupId";
  return (
    route?.name === to.pathname.slice(1) &&
    (route.params as Chat["params"] | undefined)?.[key] === to.params[key]
  );
}

/** A link stacks over another conversation, which keeps its draft. */
export function chatAction(root: NavState | undefined, to: Chat, via: ChatAction): ChatAction {
  const open = isChat(selectedTabRoutes(root).at(-1), to);
  return via === "navigate" && !open ? "push" : via;
}

/** Switching tabs targets the existing tabs navigator. Within a list, keep its stack. */
export function chatRoute(root: NavState | undefined, to: Chat, primaryId?: string) {
  if (primaryId && to.pathname === "/thread" && to.params.botId === primaryId) {
    const { messageId, editWidget } = to.params;
    return {
      screen: "(primary)",
      params: {
        screen: "index",
        params: {
          ...(messageId && { messageId, jumpId: nextJump() }),
          ...(editWidget && { editWidget }),
        },
      },
    };
  }
  const tab = selectedTab(root)?.name;
  if (!tab || tab === "(primary)") {
    const home = tabsOf(root)?.routes.find((route) => route.name === "(home)")?.state?.routes;
    const routes = home?.length ? [...home] : [{ name: "index" }];
    // A route that keeps its key stays mounted, and its chat keeps its draft.
    const open = isChat(routes.at(-1), to) ? routes.pop() : undefined;
    const { spaceId, messageId } = to.params;
    const params = open
      ? {
          ...to.params,
          spaceId: spaceId ?? (open.params as Chat["params"]).spaceId,
          ...(messageId && { jumpId: nextJump() }),
        }
      : to.params;
    return {
      screen: "(home)",
      params: { state: { routes: [...routes, { ...open, name: to.pathname.slice(1), params }] } },
    };
  }
  // An unqualified path from a sheet that is closing would land in Home.
  return { ...to, pathname: `/${TABS}/${tab}${to.pathname}` };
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
