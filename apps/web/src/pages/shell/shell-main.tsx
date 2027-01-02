import { Trans, useLingui } from "@lingui/react/macro";
import type { EntityMentions } from "@tangow/chat-ui/web";
import { EntityMentionsProvider } from "@tangow/chat-ui/web";
import type { AgentSkillCatalogEntry, Bot, RunFailureKind } from "@tangow/contracts";
import { ATTACHMENT_MAX_BYTES } from "@tangow/contracts";
import type { ComposerMention, SkillSourceBlock } from "@tangow/core";
import { failureRepair, voiceWordsRow } from "@tangow/core";
import { BotAvatar } from "@tangow/ui-web";
import { Paperclip } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { desktopBridge } from "../../lib/desktop";
import { rpc } from "../../lib/rpc";
import { useUnchanged } from "../../lib/use-unchanged";
import { Composer } from "./composer";
import { useComposerFileDrop } from "./composer-attachments";
import { botPageFor, threadJumpLocation } from "./layout";
import { ownThread, RecentThread } from "./recent-thread";
import { SessionView } from "./session-view";
import { skillPageView } from "./skill-link";
import { ThreadHeader } from "./thread-header";
import { Transcript } from "./transcript";
import type { ComposerDraft } from "./use-composer-draft";
import type { Panels } from "./use-panels";
import { useRequestedVoice } from "./use-requested-voice";
import type { Roster } from "./use-roster";
import type { ShellOverlayState } from "./use-shell-overlays";
import type { ThreadSend } from "./use-thread-send";
import type { ThreadStore } from "./use-thread-store";
import type { ThreadSync } from "./use-thread-sync";
import type { ThreadViewState } from "./use-thread-view";
import type { TranscriptWindow } from "./use-transcript-window";
import type { Voice } from "./use-voice";
import { useVoiceNotice } from "./use-voice-notice";
import { useVoicePress } from "./use-voice-press";
import type { VoiceFix, VoiceLineCopy } from "./voice-line";

const ATTACHMENT_MAX_MB = ATTACHMENT_MAX_BYTES / (1024 * 1024);

/** The conversation column: the thread header, transcript and composer. */
export function ShellMain({
  roster,
  store,
  panels,
  overlays,
  voice,
  voiceLine,
  thread,
  transcriptWindow,
  draft,
  send,
  sync,
  navigate,
  userId,
  openedPlainly,
  mobileSidebarOpen,
  recording,
  mentionTargets,
  agentSkills,
  refreshAgentSkills,
  onOpenComputer,
  yourTurn,
  onCloseBeside,
  onOpenSpaceChat,
}: {
  roster: Roster;
  store: ThreadStore;
  panels: Panels;
  overlays: ShellOverlayState;
  voice: Voice;
  voiceLine: VoiceLineCopy | undefined;
  thread: ThreadViewState;
  transcriptWindow: TranscriptWindow;
  draft: ComposerDraft;
  send: ThreadSend;
  sync: ThreadSync;
  navigate: NavigateFunction;
  userId: string | undefined;
  /** The route names the open bot, and no message to jump to. */
  openedPlainly: boolean;
  mobileSidebarOpen: boolean;
  recording: boolean;
  mentionTargets: ComposerMention[];
  agentSkills: AgentSkillCatalogEntry[];
  /**
   * While Your turn is open the conversation is hidden behind it, or, on a wide screen, open
   * beside it on the card the person picked.
   */
  yourTurn?: "hidden" | "beside";
  onCloseBeside?: () => void;
  refreshAgentSkills: () => void;
  /** Opens the bot's screen from its live Needs you card. */
  onOpenComputer: () => void;
  /** Switches to a space, then opens a path in it. */
  onOpenSpaceChat: (spaceId: string, path: string) => void;
}) {
  const { bots, active, activeGroup, groupId, inGroup, initialBotsLoaded, refreshBots } = roster;
  // A group of several people keeps its history: no one edits it alone.
  const sharedHistory = inGroup && (activeGroup?.people.length ?? 0) > 1;
  const { panel, setPanel, pickedBotId, showBotPage, showBotModel, panelOpen, panelSize } = panels;
  const { panelCoversColumn } = panels;
  const { voiceStatus } = voice;
  const voiceOn = voice.live !== null;
  const { t } = useLingui();
  const { activeSnapshot, view } = thread;
  const company = useVoiceNotice({
    userId,
    voice,
    snapshot: activeSnapshot,
    historyPage: transcriptWindow.historyPage,
  });
  const name = voice.live?.bot?.name;
  const writer = voice.live?.bot?.id;
  const writes = voice.live?.writes;
  const voiceWords = useMemo(
    () => (writer && writes ? voiceWordsRow(writer, writes) : undefined),
    [writer, writes],
  );
  const {
    openCustomize,
    openSettings,
    openVoiceSettings,
    setPeerConversation,
    runView,
    setRunView,
  } = overlays;
  const { setReplyTarget, setRewindArtifacts } = draft;
  const openLiveVoice = () => {
    transcriptWindow.showLatest();
    voice.openLive();
  };
  useRequestedVoice({
    request: overlays.voiceRequest,
    botId: active?.id,
    canOpen: voice.canOpenLive,
    onStart: () => {
      overlays.setVoiceRequest(null);
      overlays.setSettingsOpen(false);
      openLiveVoice();
    },
    onDrop: () => overlays.setVoiceRequest(null),
  });
  const pressVoice = useVoicePress({
    botId: active?.id,
    reading: voice.readingStatus,
    covered: voice.covered,
    press: voice.canOpenLive
      ? openLiveVoice
      : voice.needsService && active
        ? () => openVoiceSettings(active)
        : undefined,
  });
  const [composerDictating, setComposerDictating] = useState(false);
  const { draggingFiles, dropHandlers } = useComposerFileDrop({
    disabled: recording || composerDictating || !(active || activeGroup),
    onAttachmentPick: draft.onAttachmentPick,
  });
  const openBot = useCallback(
    (id: string, messageId?: string) => navigate(threadJumpLocation({ botId: id, messageId })),
    [navigate],
  );
  const addSkillRoutine = useCallback(
    (name: string, prompt: string) => {
      showBotPage({ tab: "routines", detail: { kind: "routine-new", seed: { name, prompt } } });
    },
    [showBotPage],
  );
  const openActivity = useCallback(() => showBotPage(botPageFor("header")), [showBotPage]);
  const openIntegrations = useCallback(() => openCustomize("integrations"), [openCustomize]);
  const ownBotIds = useUnchanged(bots.filter((bot) => bot.isOwner).map((bot) => bot.id));
  const failureFix = useCallback(
    (botId: string, failure: RunFailureKind) => {
      const repair = failureRepair(botId, failure, ownBotIds);
      if (repair === "connections") return () => openSettings("providers");
      if (repair === "model") return () => showBotModel(botId);
      return undefined;
    },
    [ownBotIds, openSettings, showBotModel],
  );
  const { dismissLine, composerFocusRef } = voice;
  const fixVoice = useCallback(
    (opens: VoiceFix) => {
      // The line's button goes with it: closing Settings returns to what had the focus before.
      composerFocusRef.current?.focus();
      dismissLine();
      if (opens === "microphoneSettings")
        void desktopBridge()
          ?.openMicrophoneSettings?.()
          .catch(() => undefined);
      else if (opens === "voiceSettings") openVoiceSettings();
      else openSettings("providers", { connection: opens });
    },
    [composerFocusRef, dismissLine, openSettings, openVoiceSettings],
  );
  const openSkill = useCallback(
    async (skill: SkillSourceBlock) => {
      showBotPage(await skillPageView(skill, () => rpc.agentSkills.list().catch(() => [])));
    },
    [showBotPage],
  );

  // The bubbles draw in place what the composer can name.
  const mentions = useUnchanged(mentionTargets);
  const entityMentions = useMemo<EntityMentions>(
    () => ({
      mentions,
      skills: agentSkills,
      avatar: (character) => <BotAvatar character={character} size={16} />,
    }),
    [mentions, agentSkills],
  );

  const ownThreadOf = (bot: Bot | undefined) => ownThread(bot, roster.bootstrapMe, userId);
  const openThread =
    activeSnapshot && activeSnapshot.threadId !== active?.threadId ? null : ownThreadOf(active);

  return (
    <EntityMentionsProvider value={entityMentions}>
      <main
        aria-hidden={mobileSidebarOpen || undefined}
        inert={mobileSidebarOpen}
        // Wide enough for both: the open panel takes the end of the shell and
        // the header and thread column reflow into what is left, so the header
        // button and the composer stay reachable. Narrower than that the panel
        // covers the thread instead, and closes with Escape or its X.
        className={`relative flex min-w-0 flex-col ${
          yourTurn === "hidden"
            ? "hidden"
            : yourTurn === "beside"
              ? "rk-voice-room rk-voice-beside flex-1 lg:m-2 lg:w-panel lg:flex-none xl:w-panel-wide lg:overflow-hidden lg:rounded-pane lg:bg-sheet lg:shadow-sheet"
              : `rk-voice-room flex-1 ${panelOpen ? (panelSize === "wide" ? "lg:pe-panel xl:pe-panel-wide" : "lg:pe-panel") : ""}`
        }`}
      >
        {/* Stays mounted behind a panel that covers it below `lg`, so the composer's
          draft and the thread's scroll position survive. */}
        <div
          data-testid="conversation-column"
          aria-hidden={panelCoversColumn || undefined}
          inert={panelCoversColumn}
          data-dragging={draggingFiles ? "files" : undefined}
          {...dropHandlers}
          className="relative flex min-h-0 flex-1 flex-col"
        >
          {draggingFiles ? (
            // A pane floating 8 from the edges like the sidebar, on the composer's lighter glass; beside
            // the sidebar the column already starts 8 past it.
            <div className="rk-glass-control pointer-events-none absolute inset-2 z-40 flex animate-in flex-col items-center justify-center gap-1 rounded-pane fade-in px-6 text-center duration-(--duration-arrive) md:start-0">
              <Paperclip size={24} aria-hidden="true" className="mb-2" />
              <p className="text-title">
                <Trans>Drop files to attach</Trans>
              </p>
              <p className="text-meta text-muted-foreground">
                <Trans>Images, PDFs, text, CSV or JSON, up to {ATTACHMENT_MAX_MB} MB each</Trans>
              </p>
            </div>
          ) : null}
          <ThreadHeader
            inGroup={inGroup}
            active={active}
            activeGroup={activeGroup}
            activeSnapshot={activeSnapshot}
            // An archived bot's page is not this conversation's bot page: the gear opens the latter.
            panel={panel === "bot" && pickedBotId ? null : panel}
            setPanel={setPanel}
            onOpenBotPage={showBotPage}
            refreshThread={sync.refreshThread}
            disabled={recording}
            onClose={yourTurn === "beside" ? onCloseBeside : undefined}
            liveVoice={voice.live?.detached ? null : voice.live}
            onResumeVoice={openLiveVoice}
          />
          <div className="mx-auto flex min-h-0 w-full max-w-thread flex-1 flex-col px-3.5">
            {!active && !activeGroup && initialBotsLoaded ? (
              <p className="grid flex-1 place-items-center pb-30 text-center text-body text-muted-foreground">
                <Trans>Nobody works here. Yet.</Trans>
              </p>
            ) : (
              <RecentThread
                ref={store.recentThread}
                thread={openThread}
                botId={active?.id}
                confirmed={activeSnapshot !== null}
                openedPlainly={openedPlainly}
                stillOwn={(botId, thread) =>
                  ownThreadOf(roster.bots.find((bot) => bot.id === botId)) === thread
                }
                showsEnd={() =>
                  store.expandedHistoryThread.current === null &&
                  store.pinnedAroundRef.current === null
                }
                scrollRef={store.messageScroll}
              >
                <Transcript
                  key={activeSnapshot?.threadId}
                  today={new Date().toDateString()}
                  scrollRef={store.messageScroll}
                  followingRef={store.followingEnd}
                  artifactTarget={thread.transcriptArtifactTarget}
                  inGroup={inGroup}
                  view={view}
                  olderCursor={activeSnapshot?.olderCursor ?? null}
                  historyPage={transcriptWindow.historyPage}
                  prepareJumpRef={transcriptWindow.prepareJump}
                  loadingOlder={transcriptWindow.loadingOlder}
                  viewerUserId={userId}
                  personOf={thread.personOf}
                  waitingOn={thread.waitingOn}
                  takeoverItemId={thread.takeoverItemId}
                  onOpenComputer={onOpenComputer}
                  running={thread.transcriptRunning}
                  workingBots={thread.workingBots}
                  workingStartedAt={thread.workingStartedAt}
                  onLoadOlder={transcriptWindow.loadOlder}
                  onOpenBot={openBot}
                  onAnswer={send.answerCard}
                  onReply={setReplyTarget}
                  onEdit={sharedHistory ? undefined : draft.startRewind}
                  rewindFromItemId={draft.activeRewindTarget?.id ?? null}
                  onReact={send.reactToMessage}
                  onJumpToMessage={transcriptWindow.jumpToReplyMessage}
                  onJumpToLatest={transcriptWindow.showLatest}
                  onOpenPeerMessages={setPeerConversation}
                  memberName={thread.resolveTranscriptMemberName}
                  peerBot={thread.resolveTranscriptBot}
                  onRefresh={sync.refreshActiveThread}
                  onBotChanged={refreshBots}
                  onAddRoutine={addSkillRoutine}
                  onOpenSkill={inGroup ? undefined : openSkill}
                  backgroundTasks={inGroup ? undefined : activeSnapshot?.backgroundTasks}
                  onOpenBackgroundTask={
                    inGroup || active?.isOwner === false ? undefined : openActivity
                  }
                  onOpenIntegrations={openIntegrations}
                  failureFix={failureFix}
                  onOpenSpaceChat={onOpenSpaceChat}
                  voiceReady={Boolean(voiceStatus?.ready) && !voiceOn}
                  speakingMessageId={voice.speakingMessageId}
                  onSpeak={voice.speakMessage}
                  voiceNotice={
                    company && name
                      ? t`Your voice and ${name}’s replies go through ${company}.`
                      : undefined
                  }
                  voiceLine={voice.line?.here ? voiceLine : undefined}
                  onFixVoice={fixVoice}
                  voiceWords={voiceWords}
                  announcesReplies={voice.live?.silent && !voice.live.detached}
                />
              </RecentThread>
            )}
            {runView ? (
              <SessionView
                key={runView.runId}
                target={{ kind: "run", runId: runView.runId, title: runView.title }}
                context={{
                  // The run's own chat, which need not be the one open behind the dialog.
                  artifactTarget: runView.groupId
                    ? { groupId: runView.groupId }
                    : { botId: runView.botId },
                  inGroup: runView.groupId !== null,
                  viewerUserId: userId,
                  peerBot: thread.resolveTranscriptBot,
                  onOpenBot: openBot,
                  onOpenPeerMessages: setPeerConversation,
                  onRefresh: sync.refreshActiveThread,
                  onBotChanged: refreshBots,
                  onAddRoutine: addSkillRoutine,
                }}
                onClose={() => setRunView(null)}
              />
            ) : null}
            {recording ? (
              <div className="pb-2 text-center text-meta text-destructive">
                <Trans>Teaching in progress. Stop teaching before sending a new message.</Trans>
              </div>
            ) : null}
            {active || activeGroup ? (
              <Composer
                key={inGroup ? `group:${groupId}` : `bot:${active?.id}`}
                activeName={
                  inGroup ? (activeGroup?.name ?? activeSnapshot?.groupName) : active?.name
                }
                answerName={thread.answerName}
                running={thread.composerRunning}
                botColor={active?.color}
                disabled={recording}
                pendingAttachments={draft.activePendingAttachments}
                attachmentNotice={draft.attachmentNotice}
                sendError={draft.sendError}
                onDismissError={() => draft.setSendError(null)}
                sending={send.sending}
                ref={draft.composer}
                fileInputRef={draft.fileInputRef}
                onAttachmentPick={draft.onAttachmentPick}
                onRemoveAttachment={draft.removeAttachment}
                onSend={send.sendMessage}
                previewLink={send.previewLink}
                onStop={send.stopRun}
                dictationTranscribe={Boolean(voiceStatus?.transcribe)}
                onVoice={pressVoice}
                voiceOn={voiceOn}
                composerFocusRef={voice.composerFocusRef}
                replyTarget={draft.activeReplyTarget}
                replyTargetName={draft.replyTargetName}
                onClearReply={() => setReplyTarget(null)}
                rewindTarget={draft.activeRewindTarget}
                rewindDraft={draft.rewindDraft}
                rewindRemovedCount={draft.rewindRemovedCount}
                rewindArtifacts={draft.rewindArtifacts}
                onCancelRewind={draft.cancelRewind}
                onRemoveRewindArtifact={(artifactId) =>
                  setRewindArtifacts((current) => current.filter((item) => item.id !== artifactId))
                }
                mentionTargets={mentionTargets}
                agentSkills={agentSkills}
                recentWriting={thread.recentWriting}
                onDictatingChange={setComposerDictating}
                onSlashOpen={refreshAgentSkills}
                chatSettings={inGroup || active?.isOwner !== false}
                onSlashAction={(action) => {
                  if (action === "chat-settings") {
                    if (inGroup) setPanel("group-settings");
                    else showBotPage(botPageFor("slash", active));
                    return;
                  }
                  if (action === "settings-general") {
                    openSettings();
                    return;
                  }
                  if (action === "settings-usage") openSettings("usage");
                }}
              />
            ) : null}
          </div>
        </div>
      </main>
    </EntityMentionsProvider>
  );
}
