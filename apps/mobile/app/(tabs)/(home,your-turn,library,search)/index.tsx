import { normalizeCreateBotProfile } from "@tangow/contracts";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { AmbientBackground, ThreadScrollEdge } from "../../../components/ambient-background";
import { BotOrganizeSheet } from "../../../components/bot-organize-sheet";
import { GlassBackdrop } from "../../../components/glass";
import { AllSpacesList } from "../../../components/home/all-spaces-list";
import { useInbox } from "../../../components/home/inbox-provider";
import { BotRow, GroupRow, SectionHeader } from "../../../components/home/rows";
import {
  ServerUnreachable,
  ServerUnreachableLine,
} from "../../../components/home/server-unreachable";
import { SpaceSwitcher } from "../../../components/home/space-switcher";
import { createHomeStyles, HEADER_BUTTON, SECTION_SPACING } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import type { HomeSpacePage } from "../../../components/home/use-home-list";
import { useHomeList } from "../../../components/home/use-home-list";
import { NativeMenu } from "../../../components/native-menu";
import { NativeSymbol } from "../../../components/native-symbol";
import { UserAvatar } from "../../../components/user-avatar";
import { VoiceRoom, YieldsToVoice } from "../../../components/voice-layer";
import { spaceFoldKey } from "../../../lib/all-spaces";
import type { MobileBot } from "../../../lib/api";
import { currentApiBase, loadSessionToken, rpc, selectedSpaceId } from "../../../lib/api";
import { mobileTokens, resolveMobileAppearance } from "../../../lib/appearance";
import { failureText } from "../../../lib/failure-text";
import { selectionHaptic } from "../../../lib/haptics";
import { useI18n } from "../../../lib/i18n";
import { userInitials } from "../../../lib/inbox";
import type { InboxBlock, InboxSpace } from "../../../lib/inbox-spaces";
import { ALL_SPACES } from "../../../lib/library";
import {
  dismissThreadNotifications,
  resumeLiveNotifications,
} from "../../../lib/live-notifications";
import { native, useThemedStyles } from "../../../lib/native";
import type { MenuAction } from "../../../lib/native-menu";
import { openMobileSpace } from "../../../lib/open-space";
import { useProfilePhoto } from "../../../lib/profile-photo";
import { sharedWithMe } from "../../../lib/shared-bot";
import { openSheet } from "../../../lib/sheet";
import { ringIndex, spaceToCommit } from "../../../lib/space-pager";
import { openChat } from "../../../lib/tab-navigation";

export default function Home() {
  const tokens = mobileTokens();
  const appearance = resolveMobileAppearance();
  const styles = useThemedStyles(createHomeStyles);
  const { t } = useI18n();
  const {
    bots,
    groups,
    botSections,
    me,
    error,
    setError,
    unreachable,
    refreshing,
    spaceActionRef,
    spaceBusy,
    spaceRecoveryId,
    loadBots,
    refreshBots,
    chooseInboxSpace,
    deleteInboxSpace,
  } = useInbox();
  const { pages, currentId, toggleSection, allSpaces, showAllSpaces } = useHomeList();
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const pager = useRef<FlatList<string>>(null);
  // One page per space, then every space at once, once there are several.
  const several = pages.length > 1;
  const pageIds = [...pages.map((page) => page.id), ...(several ? [ALL_SPACES] : [])];
  // The pager loops through a copy of each end: swiped past, the copy jumps to its page.
  const lead = several ? 1 : 0;
  const ring = several ? [pageIds.at(-1)!, ...pageIds, pageIds[0]!] : pageIds;
  // A copy never scrolls, so its page is brought back to its start as the copy jumps to it.
  const toTop = useRef(new Map<string, () => void>());
  // The page under the finger, which the header names; the inbox follows it once the pager rests.
  const [shownId, setShownId] = useState(currentId);
  const shownIndex = Math.max(0, pageIds.indexOf(shownId ?? currentId ?? ""));
  const onAll = pageIds[shownIndex] === ALL_SPACES;
  // On All spaces the header keeps the inbox's space for its menu.
  const shown = onAll
    ? (pages.find((page) => page.id === currentId) ?? pages[0])
    : pages[shownIndex];
  // Pager offset in pages, read by the dots on the UI thread.
  const position = useSharedValue(shownIndex);
  // Set from the person's touch-down to the pager's rest: their swipe, not a scroll the app made.
  const swiping = useSharedValue(false);
  const [resting, setResting] = useState(true);
  const [switching, setSwitching] = useState(false);
  const requestedRef = useRef(currentId);
  const clearance = useTabBarClearance();
  const creatingBotRef = useRef(false);
  // Nothing has loaded and nothing can: there is nowhere to create a bot.
  const stranded = !!unreachable && pages.length === 0;
  const userImage = useProfilePhoto();
  const insets = useSafeAreaInsets();
  // The header's height, measured: the list starts below it and runs under it.
  const [topHeight, setTopHeight] = useState(Math.max(insets.top, 20) + 62);
  const router = useRouter();

  async function setDirectMessagesHidden(hidden: boolean) {
    try {
      await rpc("botSections/setDirectMessagesHidden", { hidden });
    } catch (reason) {
      Alert.alert(failureText(reason, t("Could not update sections")));
    }
    await loadBots();
  }

  function organize(kind: "bot" | "group", id: string) {
    const group = kind === "group" ? groups.find((candidate) => candidate.id === id) : undefined;
    const chat = group ?? (kind === "bot" ? bots.find((bot) => bot.id === id) : undefined);
    if (!chat) return;
    selectionHaptic();
    openSheet(
      router,
      (close) => (
        <BotOrganizeSheet
          // A group is silenced for this person alone, through the same item as a bot.
          bot={group ? { ...group, notifyOnFinish: !group.muted } : chat}
          kind={kind}
          pinned={group?.pinned}
          sections={botSections}
          onClose={close}
          onUpdate={async ({ notifyOnFinish, ...update }) => {
            const notify =
              notifyOnFinish === undefined
                ? {}
                : group
                  ? { muted: !notifyOnFinish }
                  : { notifyOnFinish };
            await rpc(`${kind}s/update`, { [`${kind}Id`]: chat.id, ...update, ...notify });
            if (notifyOnFinish !== undefined) {
              await resumeLiveNotifications(
                currentApiBase(),
                await loadSessionToken(),
                selectedSpaceId() ?? "",
              ).catch(() => undefined);
              if (!notifyOnFinish && "threadId" in chat) {
                await dismissThreadNotifications({ threadId: chat.threadId }).catch(
                  () => undefined,
                );
              }
            }
            await loadBots();
          }}
          onCreateSection={async (name) => {
            await rpc("botSections/create", { [`${kind}Id`]: chat.id, name });
            await loadBots();
          }}
          onRenameSection={async (sectionId, name) => {
            await rpc("botSections/update", { sectionId, name });
            await loadBots();
          }}
        />
      ),
      { background: native.fillPressed },
    );
  }

  function confirmDeleteSpace(target: InboxSpace) {
    Alert.alert(
      t("Delete {name}?", { name: target.name }),
      t("This removes the empty space for everyone."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Delete"),
          style: "destructive",
          onPress: () => void deleteInboxSpace(target),
        },
      ],
    );
  }

  function showCreateMenu() {
    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
    Alert.alert(t("Create"), undefined, [
      ...createActions.map(({ label, onPress }) => ({ text: label, onPress })),
      { text: t("Cancel"), style: "cancel" },
    ]);
  }

  const createQuickBot = useCallback(async () => {
    if (creatingBotRef.current || spaceActionRef.current.busy || spaceActionRef.current.recoveryId)
      return;
    creatingBotRef.current = true;
    try {
      const bot = await rpc<MobileBot>("bots/create", {
        ...normalizeCreateBotProfile({ name: "New Bot", title: "", description: "" }),
        notifyOnFinish: true,
        computerMode: "team",
      });
      void refreshBots().catch(() => undefined);
      openChat({ pathname: "/thread", params: { botId: bot.id, name: bot.name } });
      void rpc("onboarding/start", { botId: bot.id })
        .then(() => rpc("onboarding/promptFocus", { botId: bot.id }))
        .catch(() => undefined);
    } catch (err) {
      setError(failureText(err, t("Could not create bot")));
    } finally {
      creatingBotRef.current = false;
    }
  }, [refreshBots, t]);

  const crossPage = useCallback(
    (index: number) => {
      const id = pageIds[ringIndex(index, pageIds.length)];
      if (!id) return;
      setShownId(id);
      selectionHaptic();
    },
    [pages],
  );
  const settle = useCallback(
    (index: number) => {
      const real = ringIndex(index, pageIds.length);
      if (real !== index) {
        toTop.current.get(pageIds[real] ?? "")?.();
        position.set(real);
        pager.current?.scrollToOffset({ offset: (real + lead) * width, animated: false });
      }
      const id = pageIds[real];
      if (id) {
        setShownId(id);
        showAllSpaces(id === ALL_SPACES);
      }
      setResting(true);
    },
    [pages, position, showAllSpaces, width],
  );
  const scrollToPage = useCallback(
    (id: string | undefined, animated: boolean) => {
      const index = pageIds.indexOf(id ?? "");
      if (index < 0) return;
      position.set(index);
      pager.current?.scrollToIndex({ index: index + lead, animated });
    },
    [pages, position],
  );

  const onPagerScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      swiping.set(true);
      scheduleOnRN(setResting, false);
    },
    onScroll: (event) => {
      position.set(event.contentOffset.x / width - lead);
    },
    onEndDrag: (event) => {
      // A still release on a page boundary has no momentum to wait for.
      const offset = event.contentOffset.x / width - lead;
      if (Math.abs(offset - Math.round(offset)) < 0.01 && !event.velocity?.x) {
        swiping.set(false);
        scheduleOnRN(settle, Math.round(offset));
      }
    },
    onMomentumEnd: (event) => {
      swiping.set(false);
      scheduleOnRN(settle, Math.round(event.contentOffset.x / width - lead));
    },
  });
  // The name changes, with a tick, as the swipe crosses halfway to the next space.
  useAnimatedReaction(
    () => Math.round(position.get()),
    (index, previous) => {
      if (previous !== null && index !== previous && swiping.get()) scheduleOnRN(crossPage, index);
    },
  );

  // Once the pager rests on another space, the inbox switches to it. Re-runs when a switch ends,
  // so a second swipe made meanwhile is followed too.
  useEffect(() => {
    const target = spaceToCommit({
      // All spaces is no space to switch the inbox to.
      shownId: shownId === ALL_SPACES ? undefined : shownId,
      requestedId: requestedRef.current,
      resting,
      blocked: switching || spaceBusy || !!spaceRecoveryId,
    });
    if (!target) return;
    requestedRef.current = target;
    setSwitching(true);
    void chooseInboxSpace(target).then((switched) => {
      if (!switched) {
        requestedRef.current = currentId;
        setShownId(currentId);
        scrollToPage(currentId, !reducedMotion);
      }
      setSwitching(false);
    });
  }, [currentId, resting, shownId, spaceBusy, spaceRecoveryId, switching]);

  // At rest the dots sit on the shown space, also after the pager remounts on another page.
  useEffect(() => {
    if (resting) position.set(shownIndex);
  }, [resting, shownIndex]);

  // The space changed without a swipe (a chat opened from another space, a deletion): show it,
  // unless every space is on screen already.
  useEffect(() => {
    if (!currentId || currentId === requestedRef.current) return;
    requestedRef.current = currentId;
    if (onAll) return;
    setShownId(currentId);
    scrollToPage(currentId, false);
  }, [currentId]);

  // Left on All spaces, Home opens on it again once this device's choice is read.
  useEffect(() => {
    if (!allSpaces || onAll) return;
    setShownId(ALL_SPACES);
    scrollToPage(ALL_SPACES, false);
  }, [allSpaces]);

  const createActions: MenuAction[] = [
    { label: t("New bot"), onPress: () => void createQuickBot() },
    { label: t("New channel"), onPress: () => router.push("/new-group") },
    { label: t("New space"), onPress: () => router.push("/new-space") },
    {
      label: t("New section"),
      onPress: () => router.push({ pathname: "/sections", params: { section: "new" } }),
    },
  ];

  const refreshControl = (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={() => void refreshBots()}
      progressViewOffset={topHeight}
      tintColor={native.secondaryLabel}
      colors={[tokens.mutedForeground]}
      progressBackgroundColor={tokens.muted}
    />
  );

  /** A section: its header, when it has one, over the card of its rows. */
  function renderBlock({ heading, rows }: InboxBlock) {
    return (
      <View>
        {heading ? (
          <SectionHeader
            title={heading.title}
            section={heading.section}
            editable={heading.section.spaceId === me?.spaceId}
            onToggle={() => toggleSection(heading.key)}
            onEdit={(section) => router.push({ pathname: "/sections", params: { section } })}
            onEditAll={() => router.push("/sections")}
            onDirectMessages={(hidden) => void setDirectMessagesHidden(hidden)}
          />
        ) : null}
        {rows.length ? (
          <View style={[styles.card, !heading && styles.cardAlone]}>
            {rows.map((row, index) =>
              row.type === "group" ? (
                <GroupRow
                  key={`group-${row.group.id}`}
                  group={row.group}
                  separated={index > 0}
                  onPress={() => {
                    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
                    void openMobileSpace(row.group.spaceId, () =>
                      openChat({
                        pathname: "/group-thread",
                        params: { groupId: row.group.id, name: row.group.name },
                      }),
                    );
                  }}
                  onLongPress={
                    row.group.spaceId === me?.spaceId
                      ? () => organize("group", row.group.id)
                      : undefined
                  }
                />
              ) : (
                <BotRow
                  key={row.bot.id}
                  bot={row.bot}
                  separated={index > 0}
                  onPress={() => {
                    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
                    void openMobileSpace(row.bot.spaceId, () =>
                      openChat({
                        pathname: "/thread",
                        params: { botId: row.bot.id, name: row.bot.name },
                      }),
                    );
                  }}
                  onLongPress={
                    // A bot shared with you keeps its owner's pin, section and notifications.
                    row.bot.spaceId === me?.spaceId && !sharedWithMe(row.bot)
                      ? () => organize("bot", row.bot.id)
                      : undefined
                  }
                />
              ),
            )}
          </View>
        ) : null}
      </View>
    );
  }

  /** Registers a page's way back to its start; a copy at either end of the pager has none. */
  function topRef(id: string, index: number) {
    if (index < 0 || index >= pageIds.length) return undefined;
    return (scrollToTop: (() => void) | undefined) => {
      if (scrollToTop) toTop.current.set(id, scrollToTop);
      else toTop.current.delete(id);
    };
  }

  /** One space's sections, each header over a card of its rows, scrolling on their own under the header. */
  function renderSpaceList({ id, listData }: HomeSpacePage, index: number) {
    const register = topRef(id, index);
    return (
      <View style={{ width }}>
        <FlatList<InboxBlock>
          ref={
            register &&
            ((list) =>
              register(
                list ? () => list.scrollToOffset({ offset: 0, animated: false }) : undefined,
              ))
          }
          data={listData}
          keyExtractor={(block) => block.key}
          indicatorStyle={appearance === "dark" ? "white" : "black"}
          contentContainerStyle={[
            styles.list,
            { paddingTop: topHeight, paddingBottom: clearance + SECTION_SPACING },
          ]}
          scrollIndicatorInsets={{ top: topHeight }}
          // iOS would add the safe area on top, which `topHeight` already holds.
          automaticallyAdjustsScrollIndicatorInsets={false}
          refreshControl={refreshControl}
          ListEmptyComponent={<Text style={styles.empty}>{t("Tap + to create a bot")}</Text>}
          renderItem={({ item }) => renderBlock(item)}
        />
        {/* The list runs under the header and fades out beneath the capsule, as the thread does. */}
        <ThreadScrollEdge height={topHeight + 24} solid={topHeight} page={{ index, position }} />
      </View>
    );
  }

  function renderPage(id: string, index: number) {
    if (id === ALL_SPACES) {
      return (
        <AllSpacesList
          ref={(handle) => topRef(id, index)?.(handle?.scrollToTop)}
          width={width}
          pager={{ index, position }}
          pages={pages}
          topHeight={topHeight}
          bottomInset={clearance}
          refreshControl={refreshControl}
          renderBlock={renderBlock}
          onToggle={(spaceId) => toggleSection(spaceFoldKey(spaceId))}
        />
      );
    }
    const page = pages.find((candidate) => candidate.id === id);
    return page ? renderSpaceList(page, index) : null;
  }

  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <VoiceRoom />
      <Animated.FlatList
        ref={pager}
        data={ring}
        horizontal
        pagingEnabled
        scrollEnabled={several && !spaceRecoveryId}
        showsHorizontalScrollIndicator={false}
        keyExtractor={(id, index) =>
          index === 0 && lead ? `${id}:before` : index > pageIds.length ? `${id}:after` : id
        }
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        // Remounted when spaces come or go, so it opens on the shown page.
        key={pages.length}
        initialScrollIndex={shownIndex + lead}
        // Every page stays drawn, so the page a copy jumps to is there on the very next frame.
        windowSize={2 * ring.length + 1}
        initialNumToRender={ring.length}
        onScroll={onPagerScroll}
        scrollEventThrottle={16}
        renderItem={({ item: id, index }) => renderPage(id, index - lead)}
      />
      <View
        onLayout={(event) => setTopHeight(Math.round(event.nativeEvent.layout.height))}
        style={[styles.top, { paddingTop: Math.max(insets.top, 20) }]}
      >
        <View style={styles.header}>
          {/* The avatar would cover a pressed fill, so it dims on press instead. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Settings")}
            onPress={() => router.push("/account")}
            hitSlop={4}
            style={({ pressed }) => pressed && styles.avatarPressed}
          >
            {/* On the same glass as +, so the two header buttons read as one material. */}
            <View style={styles.accountButton}>
              <GlassBackdrop radius={HEADER_BUTTON / 2} />
              <UserAvatar
                initials={me ? userInitials(me.name) : null}
                image={userImage}
                size={HEADER_BUTTON}
                fontSize={16}
                quiet
                style={styles.accountDisc}
              />
            </View>
          </Pressable>
          {shown ? (
            <YieldsToVoice style={StyleSheet.absoluteFill}>
              <SpaceSwitcher
                space={shown.space}
                pages={pages}
                position={position}
                all={onAll}
                disabled={spaceBusy || !!spaceRecoveryId}
                onChoose={(id) => {
                  showAllSpaces(id === ALL_SPACES);
                  setShownId(id);
                  scrollToPage(id, !reducedMotion);
                }}
                onDelete={confirmDeleteSpace}
              />
            </YieldsToVoice>
          ) : null}
          {stranded ? null : (
            <View style={styles.headerActions}>
              <GlassBackdrop radius={HEADER_BUTTON / 2} />
              <NativeMenu
                compact
                title={t("Create")}
                accessibilityLabel={t("Create")}
                disabled={spaceBusy || !!spaceRecoveryId}
                actions={createActions}
                onAndroidOpen={showCreateMenu}
                hitSlop={4}
                style={({ pressed }) => [styles.circleButton, pressed && styles.circlePressed]}
              >
                <NativeSymbol ios="plus" android="add" size={18} />
              </NativeMenu>
            </View>
          )}
        </View>

        <ServerUnreachableLine />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {spaceRecoveryId ? (
          <Pressable
            accessibilityRole="button"
            disabled={spaceBusy}
            onPress={() => void chooseInboxSpace(spaceRecoveryId)}
            style={styles.recoveryAction}
          >
            <Text style={styles.spaceTitle}>{t("Try again.")}</Text>
          </Pressable>
        ) : null}
      </View>
      <ServerUnreachable />
    </View>
  );
}
