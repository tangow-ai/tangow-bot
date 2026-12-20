import { normalizeCreateBotProfile } from "@tangow/contracts";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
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
import { useInbox } from "../../../components/home/inbox-provider";
import { BotRow, GroupRow, SectionHeader } from "../../../components/home/rows";
import { SpaceSwitcher } from "../../../components/home/space-switcher";
import { createHomeStyles, HEADER_BUTTON, SECTION_SPACING } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import type { HomeSpacePage } from "../../../components/home/use-home-list";
import { useHomeList } from "../../../components/home/use-home-list";
import { NativeMenu } from "../../../components/native-menu";
import { NativeSymbol } from "../../../components/native-symbol";
import { UserAvatar } from "../../../components/user-avatar";
import type { MobileBot } from "../../../lib/api";
import { currentApiBase, loadSessionToken, rpc, selectedSpaceId } from "../../../lib/api";
import { mobileTokens, resolveMobileAppearance } from "../../../lib/appearance";
import { selectionHaptic } from "../../../lib/haptics";
import { useI18n } from "../../../lib/i18n";
import { userInitials } from "../../../lib/inbox";
import type { InboxBlock, InboxSpace } from "../../../lib/inbox-spaces";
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
import { spaceToCommit } from "../../../lib/space-pager";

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
    refreshing,
    spaceActionRef,
    spaceBusy,
    spaceRecoveryId,
    loadBots,
    refreshBots,
    chooseInboxSpace,
    deleteInboxSpace,
  } = useInbox();
  const { pages, currentId, toggleSection } = useHomeList();
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const pager = useRef<FlatList<HomeSpacePage>>(null);
  // The page under the finger, which the header names; the inbox follows it once the pager rests.
  const [shownId, setShownId] = useState(currentId);
  const shownIndex = Math.max(
    0,
    pages.findIndex((page) => page.id === (shownId ?? currentId)),
  );
  const shown = pages[shownIndex];
  // Pager offset in pages, read by the dots on the UI thread.
  const position = useSharedValue(shownIndex);
  // Set from the person's touch-down to the pager's rest: their swipe, not a scroll the app made.
  const swiping = useSharedValue(false);
  const [resting, setResting] = useState(true);
  const [switching, setSwitching] = useState(false);
  const requestedRef = useRef(currentId);
  const clearance = useTabBarClearance();
  const creatingBotRef = useRef(false);
  const initials = userInitials(me?.name ?? "");
  const userImage = useProfilePhoto();
  const insets = useSafeAreaInsets();
  // The header's height, measured: the list starts below it and runs under it.
  const [topHeight, setTopHeight] = useState(Math.max(insets.top, 20) + 62);
  const router = useRouter();

  async function setDirectMessagesHidden(hidden: boolean) {
    try {
      await rpc("botSections/setDirectMessagesHidden", { hidden });
    } catch (reason) {
      Alert.alert(reason instanceof Error ? reason.message : t("Could not update sections"));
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
      router.push({ pathname: "/thread", params: { botId: bot.id, name: bot.name } });
      void rpc("onboarding/start", { botId: bot.id })
        .then(() => rpc("onboarding/promptFocus", { botId: bot.id }))
        .catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not create bot"));
    } finally {
      creatingBotRef.current = false;
    }
  }, [refreshBots, router, t]);

  const crossPage = useCallback(
    (index: number) => {
      const page = pages[index];
      if (!page) return;
      setShownId(page.id);
      selectionHaptic();
    },
    [pages],
  );
  const settle = useCallback(
    (index: number) => {
      const page = pages[index];
      if (page) setShownId(page.id);
      setResting(true);
    },
    [pages],
  );
  const scrollToSpace = useCallback(
    (id: string | undefined, animated: boolean) => {
      const index = pages.findIndex((page) => page.id === id);
      if (index < 0) return;
      position.set(index);
      pager.current?.scrollToIndex({ index, animated });
    },
    [pages, position],
  );

  const onPagerScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      swiping.set(true);
      scheduleOnRN(setResting, false);
    },
    onScroll: (event) => {
      position.set(event.contentOffset.x / width);
    },
    onEndDrag: (event) => {
      // A still release on a page boundary has no momentum to wait for.
      const offset = event.contentOffset.x / width;
      if (Math.abs(offset - Math.round(offset)) < 0.01 && !event.velocity?.x) {
        swiping.set(false);
        scheduleOnRN(settle, Math.round(offset));
      }
    },
    onMomentumEnd: (event) => {
      swiping.set(false);
      scheduleOnRN(settle, Math.round(event.contentOffset.x / width));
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
      shownId,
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
        scrollToSpace(currentId, !reducedMotion);
      }
      setSwitching(false);
    });
  }, [currentId, resting, shownId, spaceBusy, spaceRecoveryId, switching]);

  // At rest the dots sit on the shown space, also after the pager remounts on another page.
  useEffect(() => {
    if (resting) position.set(shownIndex);
  }, [resting, shownIndex]);

  // The space changed without a swipe (a chat opened from another space, a deletion): show it.
  useEffect(() => {
    if (!currentId || currentId === requestedRef.current) return;
    requestedRef.current = currentId;
    setShownId(currentId);
    scrollToSpace(currentId, false);
  }, [currentId]);

  const createActions: MenuAction[] = [
    { label: t("New bot"), onPress: () => void createQuickBot() },
    { label: t("New group"), onPress: () => router.push("/new-group") },
    { label: t("New space"), onPress: () => router.push("/new-space") },
    {
      label: t("New section"),
      onPress: () => router.push({ pathname: "/sections", params: { section: "new" } }),
    },
  ];

  /** One space's sections, each header over a card of its rows, scrolling on their own under the header. */
  function renderSpaceList({ listData }: HomeSpacePage) {
    return (
      <FlatList<InboxBlock>
        style={{ width }}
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
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refreshBots()}
            progressViewOffset={topHeight}
            tintColor={native.secondaryLabel}
            colors={[tokens.mutedForeground]}
            progressBackgroundColor={tokens.muted}
          />
        }
        ListEmptyComponent={<Text style={styles.empty}>{t("Tap + to create a bot")}</Text>}
        renderItem={({ item: { heading, rows } }) => (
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
                        if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId)
                          return;
                        void openMobileSpace(row.group.spaceId, () =>
                          router.push({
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
                        if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId)
                          return;
                        void openMobileSpace(row.bot.spaceId, () =>
                          router.push({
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
        )}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <Animated.FlatList
        ref={pager}
        data={pages}
        horizontal
        pagingEnabled
        scrollEnabled={pages.length > 1 && !spaceRecoveryId}
        showsHorizontalScrollIndicator={false}
        keyExtractor={(page) => page.id}
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        // Remounted when spaces come or go, so it opens on the shown space.
        key={pages.length}
        initialScrollIndex={shownIndex}
        windowSize={3}
        onScroll={onPagerScroll}
        scrollEventThrottle={16}
        renderItem={({ item: page }) => renderSpaceList(page)}
      />
      {/* The list runs under the header and fades out beneath the capsule, as the thread does. */}
      <ThreadScrollEdge height={topHeight + 24} solid={topHeight} />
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
                initials={initials}
                image={userImage}
                size={HEADER_BUTTON}
                fontSize={16}
                quiet
                style={styles.accountDisc}
              />
            </View>
          </Pressable>
          {shown ? (
            <SpaceSwitcher
              space={shown.space}
              pages={pages}
              position={position}
              disabled={spaceBusy || !!spaceRecoveryId}
              onChoose={(id) => {
                setShownId(id);
                scrollToSpace(id, !reducedMotion);
              }}
              onDelete={confirmDeleteSpace}
            />
          ) : null}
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
        </View>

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
    </View>
  );
}
