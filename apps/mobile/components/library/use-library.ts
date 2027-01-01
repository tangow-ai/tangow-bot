import type { LibraryArtifact } from "@tangow/contracts";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { captureApiRequestContext, refreshHomeWidgetLibrary, rpc } from "../../lib/api";
import { homeWidgetLibrary } from "../../lib/home-widgets";
import { useI18n } from "../../lib/i18n";
import type { LibraryLoads, LibraryView } from "../../lib/library";
import { ALL_SPACES, libraryView, resolveLibraryFilter } from "../../lib/library";
import { loadLibraryFilter, saveLibraryFilter } from "../../lib/library-filter";
import { useInbox } from "../home/inbox-provider";

/**
 * What the Library tab shows: one `artifacts.list` per space the filter names, read in parallel
 * when the tab comes into focus and on pull. A space's load is never started twice at once, and
 * the view reads only the spaces the filter names, so a late answer for another one is not shown.
 */
export function useLibrary() {
  const { t, locale } = useI18n();
  const { spaces } = useInbox();
  const library = useSyncExternalStore(homeWidgetLibrary.subscribe, homeWidgetLibrary.state);
  const [saved, setSaved] = useState<string | null>(null);
  const [loads, setLoads] = useState<LibraryLoads>({});
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef(new Map<string, Promise<void>>());

  useEffect(() => {
    void loadLibraryFilter().then(setSaved);
  }, []);

  const spaceIds = useMemo(() => spaces.map((space) => space.id), [spaces]);
  const filter = resolveLibraryFilter(saved, spaceIds);
  const shownIds = useMemo(
    () => spaceIds.filter((id) => filter === ALL_SPACES || id === filter),
    [spaceIds, filter],
  );
  const shownKey = shownIds.join(",");

  const load = useCallback((spaceId: string) => {
    const running = inFlight.current.get(spaceId);
    if (running) return running;
    const next = (async () => {
      try {
        const requestContext = await captureApiRequestContext(spaceId);
        const list = await rpc<LibraryArtifact[]>("artifacts/list", {}, { requestContext });
        const entries = list.map((entry) => ({ ...entry, spaceId }));
        setLoads((all) => ({ ...all, [spaceId]: { status: "ok", entries } }));
      } catch {
        // A failed refresh keeps what the space last showed.
        setLoads((all) =>
          all[spaceId]?.status === "ok" ? all : { ...all, [spaceId]: { status: "error" } },
        );
      } finally {
        inFlight.current.delete(spaceId);
      }
    })();
    inFlight.current.set(spaceId, next);
    return next;
  }, []);

  useFocusEffect(
    useCallback(() => {
      for (const id of shownKey ? shownKey.split(",") : []) void load(id);
    }, [shownKey, load]),
  );

  useFocusEffect(
    useCallback(() => {
      void refreshHomeWidgetLibrary();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void refreshHomeWidgetLibrary();
      });
      return () => subscription.remove();
    }, []),
  );

  // The inbox just loaded, so the server answers: what could not load comes by itself.
  useEffect(() => {
    for (const id of shownIds) if (loads[id]?.status === "error") void load(id);
  }, [spaces]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([...shownIds.map(load), refreshHomeWidgetLibrary()]);
    setRefreshing(false);
  }, [shownIds, load]);

  const retry = useCallback(
    (spaceId: string) => {
      setLoads(({ [spaceId]: _, ...rest }) => rest);
      void load(spaceId);
    },
    [load],
  );

  const choose = useCallback((next: string) => {
    setSaved(next);
    void saveLibraryFilter(next);
  }, []);

  const view = useMemo(
    (): LibraryView =>
      // No space yet means the inbox has not loaded: not an empty Library.
      spaces.length === 0
        ? { status: "loading" }
        : libraryView(
            filter,
            spaces,
            loads,
            { other: t("Other"), bots: t("Bots") },
            library.kind === "ready" ? library.value : null,
          ),
    [filter, spaces, loads, locale, library],
  );
  return { filter, choose, view, refreshing, refresh, retry };
}
