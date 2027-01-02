import { useLingui } from "@lingui/react/macro";
import type { SpaceBot } from "@tangow/contracts";
import { yourTurnItems } from "@tangow/core";
import { DialogCompanion, preloadClayBodies } from "@tangow/ui-web";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ComputerUpdateProgress } from "../components/ComputerUpdateProgress";
import { authClient } from "../lib/auth";
import { readRailHomeRoute, writeRailHomeRoute } from "../lib/bots-sidebar-pref";
import { markAfterPaint, markOnce } from "../lib/performance";
import { rpc } from "../lib/rpc";
import { canTakeComputerControl } from "../lib/thread-events";
import { useMediaQuery } from "../lib/use-media-query";
import { userInitials } from "../lib/user-initials";
import { forgetPlate } from "./onboarding-screen";
import { providerDetailOf } from "./provider-detail";
import { useAgentSkillCatalog } from "./shell/agent-skill-catalog";
import type { BotAction, BotCommands } from "./shell/bot-commands";
import { downloadBotExport, useBotCommands } from "./shell/bot-commands";
import { commandModifierKey } from "./shell/command-palette-hotkey";
import { FloatingVoicePill } from "./shell/floating-voice-pill";
import { useHomeWidgets } from "./shell/home-widgets";
import { conversationAway, PHONE_MEDIA } from "./shell/layout";
import { LibraryPage, useLibraryView } from "./shell/library";
import { keyboardHeld, railHotkey } from "./shell/rail-hotkeys";
import type { RailCommand, RailVia, RailView } from "./shell/rail-state";
import { railEffect, railThumb } from "./shell/rail-state";
import { ShellMain } from "./shell/shell-main";
import { ShellOverlays } from "./shell/shell-overlays";
import { ComputerOverlay, SidePanel } from "./shell/side-panel";
import { BotsSidebar } from "./shell/sidebar";
import type { RailState } from "./shell/sidebar-rail";
import { SidebarRail } from "./shell/sidebar-rail";
import { resolveSpaceRoute, spaceChatPaths, spaceOfRoute } from "./shell/space-column";
import { useBrowserNotifications, voiceOnBot } from "./shell/use-browser-notifications";
import { useComposerDraft } from "./shell/use-composer-draft";
import { useComposerMentions } from "./shell/use-composer-mentions";
import { useComputerControl } from "./shell/use-computer-control";
import { useComputerScreen } from "./shell/use-computer-screen";
import { useCreateChat } from "./shell/use-create-chat";
import { useMobileSidebar } from "./shell/use-mobile-sidebar";
import { useFullscreenElement, useOpenDialogs } from "./shell/use-open-dialogs";
import { usePanels } from "./shell/use-panels";
import { useRoster } from "./shell/use-roster";
import { useShellOverlays } from "./shell/use-shell-overlays";
import { useSidebarState } from "./shell/use-sidebar-state";
import { useThreadSend } from "./shell/use-thread-send";
import { useThreadStore } from "./shell/use-thread-store";
import { useThreadSync } from "./shell/use-thread-sync";
import { useThreadView } from "./shell/use-thread-view";
import { useTranscriptWindow } from "./shell/use-transcript-window";
import { useVoice } from "./shell/use-voice";
import { useVoiceAnnouncement, useVoiceLine } from "./shell/use-voice-line";
import { VoiceLight } from "./shell/voice-light";
import { DetachedVoicePill } from "./shell/voice-pill";
import { VoicePillTravel } from "./shell/voice-pill-travel";
import { OpenHomeWidget } from "./shell/widget-block";
import { useYourTurnView, YourTurnFeed } from "./shell/your-turn";
import { usePrimaryShortcut } from "./use-primary-shortcut";

export function ShellPage() {
  const { t } = useLingui();
  const { botId, groupId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const phone = useMediaQuery(PHONE_MEDIA);
  const [searchParams, setSearchParams] = useSearchParams();
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  const store = useThreadStore();
  const roster = useRoster({
    botId,
    groupId,
    navigate,
    onBootstrapThread: store.primeFromBootstrap,
  });
  const { bots, archivedBots, active, activeGroup, inGroup, bootstrapMe, refreshBots } = roster;
  // Every way into the app ends the steps before it, so a later /onboarding starts on a still.
  useEffect(forgetPlate, []);
  useEffect(() => preloadClayBodies(bots.map((bot) => bot.avatarCharacter)), [bots]);
  const overlays = useShellOverlays(session.data?.user);
  const sidebar = useSidebarState({ userId, roster, navigate });
  const panels = usePanels(roster);
  const { panel, setPanel, pageBot, pickedBotId } = panels;
  const yourTurn = useYourTurnView({ openSpaceChat: sidebar.openSpaceChat });
  const yourTurnList = useMemo(() => yourTurnItems(roster.spaces), [roster.spaces]);
  const library = useLibraryView();
  usePrimaryShortcut({
    primaryBot: sidebar.primaryBot,
    activeBotId: active?.id,
    openSpaceChat: sidebar.openSpaceChat,
    closeSettings: () => overlays.setSettingsOpen(false),
  });
  // Your turn and the Library take the conversation's place: the bot page or screen beside it closes.
  const pageOpen = yourTurn.open || library.open;
  useEffect(() => {
    if (pageOpen) setPanel(null);
  }, [pageOpen, setPanel]);
  const mobileSidebarOpen = useMobileSidebar({
    listRoute: !botId && !groupId,
    panelOpen: panels.panelOpen || pageOpen,
  });
  const thread = useThreadView(store.snapshot, roster);
  // The computer the window opens: the bot's own, or in a group the bot whose run waits for you,
  // which stays while you hold its screen so a run stopped meanwhile still lets you hand it back.
  const heldBotId =
    store.computer?.controlHolder === "user" ? store.computer.controlBotId : undefined;
  const groupComputerBotId = thread.takeoverRun?.botId ?? heldBotId;
  const computerBot = inGroup ? bots.find((bot) => bot.id === groupComputerBotId) : active;
  const computerRunStatus = inGroup ? thread.takeoverRun?.status : store.snapshot?.run?.status;
  const screen = useComputerScreen({ panel, botId: computerBot?.id, store });
  const [agentSkills, refreshAgentSkills] = useAgentSkillCatalog(roster.activeBotId);
  const voiceOnBotRef = useRef<ReturnType<typeof voiceOnBot>>(undefined);
  const notifications = useBrowserNotifications(roster.botsRef, store.snapshotRef, voiceOnBotRef);
  // The bot page's commands are built below from state these hooks own; reads go through the ref.
  const botCommandsRef = useRef<BotCommands>(null);
  const refreshRoutines = useCallback(
    (id: string) => botCommandsRef.current!.refreshRoutines(id),
    [],
  );
  const sync = useThreadSync({
    roster,
    store,
    screen,
    searchParams,
    notifyBrowserForEvent: notifications.notifyBrowserForEvent,
    refreshRoutines,
  });
  const activeSnapshot = thread.activeSnapshot;
  const shellReady =
    roster.initialBotsLoaded &&
    (inGroup
      ? Boolean(activeGroup && activeSnapshot)
      : bots.length === 0 || Boolean(active && activeSnapshot));

  // The perf marks commit before the transcript window's first scroll, as they always did.
  useLayoutEffect(() => {
    if (roster.initialBotsLoaded) {
      markOnce("rk:renderer:bots-committed");
      markAfterPaint("rk:renderer:bots-painted");
    }
    if (active && store.snapshot?.botId === active.id) {
      markOnce("rk:renderer:thread-committed");
      markAfterPaint("rk:renderer:thread-painted");
    }
    if (shellReady) {
      markOnce("rk:renderer:shell-ready");
      markAfterPaint("rk:renderer:shell-painted");
    }
  }, [active, roster.initialBotsLoaded, shellReady, store.snapshot?.botId]);

  const transcriptWindow = useTranscriptWindow({
    roster,
    store,
    viewRef: thread.viewRef,
    searchParams,
    setSearchParams,
    refreshRoutines,
    showBotPage: panels.showBotPage,
  });
  const mentionTargets = useComposerMentions(roster);
  const activeTaughtSkills = store.taughtSkillsBotId === active?.id ? store.taughtSkills : [];
  const recordingSkill = activeTaughtSkills.find((skill) => skill.status === "recording") ?? null;

  const draft = useComposerDraft({ roster, thread });
  const widgets = useHomeWidgets({
    visible: library.open,
    epoch: sync.widgetEpoch,
    character: sidebar.primaryBot?.avatarCharacter,
    openSpaceChat: sidebar.openSpaceChat,
    draft,
    thread,
    showLatest: () => {
      // The Library hides the transcript. Follow its end when it gets its height back.
      store.followingEnd.current = true;
      transcriptWindow.showLatest();
    },
  });
  const { createBot, createGroup } = useCreateChat({
    roster,
    navigate,
    setPanel,
  });
  const control = useComputerControl({
    panel,
    roster,
    bot: computerBot,
    runStatus: computerRunStatus,
    store,
    screen,
    sync,
  });
  const dialogs = useOpenDialogs();
  const fullscreen = useFullscreenElement();
  // The computer's own controls fill its header, and what lies under it is a screen to act on.
  const voiceHidden = screen.computerOpen || control.booting || fullscreen;
  const [afloat, setAfloat] = useState<Window | null>(null);
  const voice = useVoice({
    roster,
    snapshot: store.snapshot,
    view: thread.view,
    hidden: voiceHidden,
    covered: Boolean(dialogs.top) || panels.panelCoversColumn,
    away: conversationAway({ mobileSidebarOpen, library, yourTurn }),
    afloat,
  });
  voiceOnBotRef.current = voiceOnBot(voice.live, afloat !== null);
  const voiceLine = useVoiceLine(voice.line);
  const voiceAnnouncement = useVoiceAnnouncement(voice.live, voiceLine);
  const send = useThreadSend({
    roster,
    store,
    sync,
    thread,
    draft,
    showLatest: transcriptWindow.showLatest,
    onSentToBot: voice.messageSent,
    flushPendingBrowserNotifications: notifications.flushPendingBrowserNotifications,
  });
  // One card at a time: over the other apps, the one in their midst.
  const pageVoice = voice.live && afloat ? { ...voice.live, reads: undefined } : voice.live;
  const detachedVoice = pageVoice?.detached && !voiceHidden ? pageVoice : null;
  const besidePill =
    yourTurn.open && yourTurn.peek ? "wide" : panels.panelOpen ? panels.panelSize : null;
  function returnToVoice({ id, spaceId }: SpaceBot) {
    if (!dialogs.closeAll()) return;
    if (panels.panelCoversColumn) setPanel(null);
    sidebar.openSpaceChat(spaceId, `/app/${id}`);
  }
  function reconnectVoice() {
    const opens = voiceLine?.fix?.opens;
    // First: uncovering the bot's conversation ends a voice that still has a failure to show.
    voice.dismissLine();
    const connection = typeof opens === "object" ? opens : undefined;
    if (dialogs.closeAll()) overlays.openSettings("providers", { connection });
  }
  // The transcript is memoized, so its Needs you card calls the latest openComputer through a ref.
  const openComputerRef = useRef(control.openComputer);
  openComputerRef.current = control.openComputer;
  const openComputerFromThread = useCallback(
    () => void openComputerRef.current({ takeControl: true }),
    [],
  );

  // The rail marks the primary bot while its thread is open.
  const { primaryBot } = sidebar;
  const primaryOpen =
    Boolean(primaryBot) && botId === primaryBot?.id && !(yourTurn.open && !yourTurn.peek);
  // The chats Home can return to: the active space's, which never include the primary bot's.
  const activeSpaceId = bootstrapMe?.spaceId;
  const homeChats = spaceChatPaths(sidebar.sidebarGroups, activeSpaceId);
  const railView: RailView = {
    tab: yourTurn.open ? "your-turn" : library.open ? "library" : "home",
    collapsed: sidebar.botsSidebarCollapsed,
    primaryMarked: primaryOpen,
    homeChat: homeChats.length > 0,
  };
  // Home keeps its own place: the last conversation opened from the list, saved like the column.
  const homeRoute = groupId
    ? `/app/g/${groupId}`
    : botId && roster.initialBotsLoaded && botId !== primaryBot?.id
      ? `/app/${botId}`
      : null;
  // Saved under the chat's own space: the active space changes a render before the route does.
  const homeRouteSpaceId = homeRoute ? spaceOfRoute(sidebar.sidebarGroups, homeRoute) : undefined;
  useEffect(() => {
    if (homeRoute && homeRouteSpaceId && !pageOpen)
      writeRailHomeRoute(userId, homeRouteSpaceId, homeRoute);
  }, [homeRoute, homeRouteSpaceId, pageOpen, userId]);
  /** A space opens on its last conversation while it still exists there, else its first. */
  function spaceRoute(spaceId: string | undefined) {
    return resolveSpaceRoute(
      readRailHomeRoute(userId, spaceId),
      spaceChatPaths(sidebar.sidebarGroups, spaceId),
    );
  }
  function leavePage() {
    if (yourTurn.open) yourTurn.hide();
    else library.hide();
  }
  function runRail(command: RailCommand, via: RailVia = "click") {
    if (command === "primary") {
      if (primaryBot) sidebar.openSpaceChat(primaryBot.spaceId, `/app/${primaryBot.id}`);
      return;
    }
    // The phone's rail only moves between its pages; the column's preference is the desktop's.
    if (phone) {
      if (command === "home" && pageOpen) leavePage();
      if (command === "your-turn" && !yourTurn.open) yourTurn.show();
      if (command === "library" && !library.open) library.show();
      return;
    }
    const effect = railEffect(railView, command, via);
    if (effect.yourTurn === "show") yourTurn.show();
    if (effect.library === "show") library.show();
    if (effect.home) {
      const route = spaceRoute(activeSpaceId);
      // Already under a page: leaving it is enough. With no other chat, only leave it.
      if (!activeSpaceId || route === "/app" || (pageOpen && route === location.pathname)) {
        if (pageOpen) leavePage();
      } else sidebar.openSpaceChat(activeSpaceId, route);
    }
    if (effect.collapsed !== undefined) sidebar.setBotsSidebarCollapsedPref(effect.collapsed);
  }
  const rail: RailState = {
    tab: railView.tab,
    thumb: railThumb(railView),
    primaryOpen,
    homeDot: sidebar.sidebarGroups.some((group) => group.bots.some(({ chat }) => chat.unread)),
    yourTurnCount: yourTurnList.length,
    onCommand: (command) => runRail(command),
  };
  // The listener reads the latest render's state through a ref.
  const railKeyRef = useRef<(event: KeyboardEvent) => void>(null);
  railKeyRef.current = (event) => {
    const command = railHotkey(event, commandModifierKey() === "⌘");
    if (!command) return;
    // The palette keeps its own ⌘1–9; a dialog or a menu keeps the keyboard.
    if (dialogs.top || keyboardHeld(document.activeElement)) return;
    if (phone && command === "toggle-column") return;
    if (command === "primary" && !primaryBot) return;
    event.preventDefault();
    runRail(command, "key");
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => railKeyRef.current?.(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const userName = session.data?.user.name ?? t`You`;
  const initials = userInitials(userName);
  const userImage = session.data?.user.image ?? null;

  // The sidebar menu and the bot page's own menu run the same handlers.
  function runBotAction(botId: string, action: BotAction) {
    const bot = [...bots, ...archivedBots].find((item) => item.id === botId);
    switch (action) {
      case "duplicate":
        void rpc.bots.duplicate({ botId }).then(async (copy) => {
          await refreshBots();
          navigate(`/app/${copy.id}`);
        });
        return;
      case "share":
        if (bot) overlays.setShareTarget(bot);
        return;
      case "export":
        void downloadBotExport(botId, bot?.name ?? "bot");
        return;
      case "clear":
        if (bot) overlays.setClearTarget({ kind: "bot", chat: bot });
        return;
      case "archive":
        // The page of a bot that just left the roster would show the next bot instead.
        if (panel === "bot" && pageBot?.id === botId) setPanel(null);
        void rpc.bots.archive({ botId }).then(() => refreshBots(true));
        return;
      case "restore":
        void rpc.bots.restore({ botId }).then(async () => {
          await refreshBots(true);
          // Restored while its page is open: the page stays, now beside the bot's own thread.
          if (panel === "bot" && pickedBotId === botId) {
            panels.setPickedBotId(null);
            navigate(`/app/${botId}`);
          }
        });
        return;
      case "delete":
        if (bot) overlays.setDeleteTarget(bot);
        return;
    }
  }
  const botCommands = useBotCommands({
    setBots: roster.setBots,
    setRoutines: store.setRoutines,
    setRoutinesBotId: store.setRoutinesBotId,
    activeBotId: roster.activeBotId,
    supersedeBotsRefresh: roster.supersedeBotsRefresh,
    botAction: runBotAction,
    refreshThread: (botId) => sync.refreshThreadRef.current(botId),
    navigate,
    panelCoversThread: panels.panelCoversThread,
    closePanel: () => setPanel(null),
    viewRun: overlays.setRunView,
    openProviders: (account) =>
      overlays.openSettings("providers", {
        connection: account && providerDetailOf(account, t`Account`),
      }),
    activityEpoch: sync.activityEpoch,
    settingsOpen: overlays.settingsOpen,
    refreshSkills: refreshAgentSkills,
  });
  botCommandsRef.current = botCommands;

  const shell = (
    <div
      data-testid="shell-root"
      data-ready={shellReady}
      className="rk-ambient relative flex h-full min-w-0 overflow-hidden text-foreground/90"
    >
      {/* Radix hides what lies under an open dialog, except `aria-live`. */}
      <span role="status" aria-live="polite" className="sr-only">
        {voiceAnnouncement}
      </span>
      <ComputerUpdateProgress
        onCompleted={() => {
          if (active) void sync.refreshThread(active.id);
        }}
      />
      <BotsSidebar
        {...sidebar}
        mobileSidebarOpen={mobileSidebarOpen}
        createMenuOpen={overlays.createMenuOpen}
        setCreateMenuOpen={overlays.setCreateMenuOpen}
        bots={bots}
        rail={rail}
        setPanel={setPanel}
        navigate={navigate}
        setNewSpaceOpen={overlays.setNewSpaceOpen}
        setPickerInfoTopic={overlays.setPickerInfoTopic}
        rosterLoaded={roster.initialBotsLoaded}
        shownSpaceId={roster.switchingSpaceId ?? bootstrapMe?.spaceId ?? ""}
        // At phone width the list is the page: switching spaces stays on it.
        onSelectSpace={(spaceId) =>
          sidebar.openSpaceChat(spaceId, phone ? "/app" : spaceRoute(spaceId))
        }
        setDeleteSpaceTarget={overlays.setDeleteSpaceTarget}
        sectionMenuAnchor={overlays.sectionMenuAnchor}
        setSectionMenu={overlays.setSectionMenu}
        botSections={roster.botSections}
        spaces={roster.spaces}
        reorderRosterBot={roster.reorderRosterBot}
        moveChatToSection={roster.moveChatToSection}
        reorderSections={roster.reorderSections}
        bootstrapMe={bootstrapMe}
        botMenuAnchor={overlays.botMenuAnchor}
        setBotMenu={overlays.setBotMenu}
        inGroup={inGroup}
        // Your turn on its own, or the Library, holds no conversation: no chat row reads as open.
        active={(yourTurn.open && !yourTurn.peek) || library.open ? undefined : active}
        activeGroup={(yourTurn.open && !yourTurn.peek) || library.open ? undefined : activeGroup}
        initials={initials}
        userImage={userImage}
        archivedBots={archivedBots}
        archivedGroups={roster.archivedGroups}
        refreshBots={refreshBots}
        setDeleteTarget={overlays.setDeleteTarget}
        onOpenArchivedBot={panels.showArchivedBotPage}
        onRestoreBot={(botId) => runBotAction(botId, "restore")}
        setDeleteGroupTarget={overlays.setDeleteGroupTarget}
        setLeaveGroupTarget={overlays.setLeaveGroupTarget}
        setCustomizeOpen={overlays.setCustomizeOpen}
        menuOpen={overlays.menuOpen}
        setMenuOpen={overlays.setMenuOpen}
        userName={userName}
        openSettings={overlays.openSettings}
        openSearch={() => overlays.setCommandPaletteOpen(true)}
      />

      <div className="relative flex min-w-0 flex-1">
        {yourTurn.open ? (
          <YourTurnFeed
            items={yourTurnList}
            viewerUserId={userId}
            showSpace={roster.spaces.length > 1}
            onAnswered={() => void refreshBots()}
            onReconnect={() => overlays.openCustomize("integrations")}
            openEntryId={yourTurn.peek}
            onOpen={yourTurn.openItem}
            className={yourTurn.peek ? "max-lg:hidden" : ""}
          />
        ) : null}

        {library.open ? (
          <LibraryPage
            widgets={widgets}
            spaces={roster.spaces}
            userId={userId}
            openSpaceChat={sidebar.openSpaceChat}
          />
        ) : null}

        {phone && (mobileSidebarOpen || pageOpen) ? (
          // At phone width the rail lies along the foot of the list and of its pages.
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-50 flex px-tab-bar-inset pb-safe">
            <SidebarRail
              {...rail}
              orientation="horizontal"
              primaryBot={primaryBot}
              primaryReserved={Boolean(bootstrapMe?.primaryBotId) && !primaryBot}
              openSearch={() => overlays.setCommandPaletteOpen(true)}
              botMenuAnchor={overlays.botMenuAnchor}
              setBotMenu={overlays.setBotMenu}
              className="pointer-events-auto mb-4 flex-1"
            />
          </div>
        ) : null}

        <ShellMain
          roster={roster}
          store={store}
          panels={panels}
          overlays={overlays}
          voice={voice}
          voiceLine={voiceLine}
          thread={thread}
          transcriptWindow={transcriptWindow}
          draft={draft}
          send={send}
          sync={sync}
          navigate={navigate}
          userId={userId}
          openedPlainly={
            active !== undefined && botId === active.id && !groupId && !searchParams.has("m")
          }
          mobileSidebarOpen={mobileSidebarOpen}
          recording={Boolean(recordingSkill)}
          mentionTargets={mentionTargets}
          agentSkills={agentSkills}
          refreshAgentSkills={refreshAgentSkills}
          onOpenComputer={openComputerFromThread}
          yourTurn={
            yourTurn.open
              ? yourTurn.peek
                ? "beside"
                : "hidden"
              : library.open
                ? "hidden"
                : undefined
          }
          onCloseBeside={yourTurn.closePeek}
          onOpenSpaceChat={sidebar.openSpaceChat}
        />

        {voice.live ? (
          <DetachedVoicePill
            voice={detachedVoice}
            onReturn={returnToVoice}
            onReconnect={reconnectVoice}
            dialog={dialogs.top}
            pillRef={dialogs.pillRef}
            beside={besidePill}
          />
        ) : null}
        <FloatingVoicePill
          voice={voice.live}
          afloat={afloat}
          onAfloat={setAfloat}
          onReturn={returnToVoice}
        />
        <VoicePillTravel
          place={
            !voice.live
              ? null
              : !voice.live.detached
                ? "header"
                : !detachedVoice?.bot
                  ? "hidden"
                  : dialogs.top
                    ? "dialog"
                    : `page ${besidePill}`
          }
        />
        <VoiceLight
          phase={voice.live && !voice.live.detached ? voice.live.phase : null}
          character={voice.live?.bot?.avatarCharacter}
        />
      </div>

      <SidePanel
        // Reopen the picker with the latest connections when Settings closes.
        panel={
          panel === "bot" && panels.botPage.detail?.kind === "model" && overlays.settingsOpen
            ? null
            : panel
        }
        setPanel={setPanel}
        size={panels.panelSize}
        botPage={panels.botPage}
        onBotPage={panels.setBotPage}
        commands={botCommands}
        userId={userId ?? ""}
        primaryBotId={roster.bootstrapMe?.primaryBotId ?? null}
        spaceId={roster.bootstrapMe?.spaceId}
        pageBot={pageBot}
        active={active}
        activeGroup={activeGroup}
        computer={store.computer}
        computerOpen={screen.computerOpen}
        escapeCloses={!screen.computerOpen}
        booting={control.booting}
        embeddedScreenUrl={screen.embeddedScreenUrl}
        computerScreenError={screen.computerScreenError}
        screenLink={screen.screenLink}
        openComputer={control.openComputer}
        refreshGroupThread={sync.refreshGroupThread}
        refreshBots={refreshBots}
        activeRoutines={!inGroup && store.routinesBotId === active?.id ? store.routines : null}
        messagingProviders={overlays.messagingProviders}
        bots={bots}
        groups={roster.groups}
        setGroups={roster.setGroups}
        navigate={navigate}
        createGroup={createGroup}
        createBot={createBot}
      />

      <ShellOverlays
        overlays={overlays}
        roster={roster}
        store={store}
        panels={panels}
        thread={thread}
        voice={voice}
        navigate={navigate}
        runBotAction={runBotAction}
        refreshAgentSkills={refreshAgentSkills}
        openSpaceChat={sidebar.openSpaceChat}
        sidebarGroups={sidebar.chatGroups}
        primaryBotName={sidebar.primaryBot?.name}
        userName={userName}
        initials={initials}
        userImage={userImage}
        email={session.data?.user.email}
      />

      <ComputerOverlay
        booting={control.booting}
        opening={control.opening}
        bot={computerBot}
        active={active}
        computer={store.computer}
        computerOpen={screen.computerOpen}
        setComputerOpen={screen.setComputerOpen}
        computerViewport={screen.computerViewport}
        embeddedScreenUrl={screen.embeddedScreenUrl}
        computerScreenError={screen.computerScreenError}
        screenLink={screen.screenLink}
        hasControl={screen.hasControl}
        recordingSkill={recordingSkill}
        teachBusy={control.teachBusy}
        stopTeaching={control.stopTeaching}
        refreshActiveTeaching={control.refreshActiveTeaching}
        composerRunning={thread.composerRunning}
        sending={send.sending}
        stopRun={send.stopRun}
        // Until the thread is read, nothing says whether a run holds the screen.
        canTakeControl={
          Boolean(activeSnapshot) &&
          canTakeComputerControl({
            shared: computerBot?.isOwner === false,
            runStatus: computerRunStatus,
            composerRunning: thread.composerRunning,
            busyBotName: store.computer?.busyBotName,
          })
        }
        takeComputerControl={control.takeComputerControl}
        releaseComputer={control.releaseComputer}
        refreshThread={sync.refreshThread}
        sendError={draft.sendError}
      />
    </div>
  );

  return (
    <DialogCompanion value={dialogs.companion}>
      <OpenHomeWidget.Provider value={widgets.open}>
        {shell}
        {widgets.viewer}
      </OpenHomeWidget.Provider>
    </DialogCompanion>
  );
}
