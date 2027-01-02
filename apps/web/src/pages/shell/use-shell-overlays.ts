import type { Bot, BotSection, Group, Space } from "@tangow/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { rpc } from "../../lib/rpc";
import type { ContextMenuPosition } from "../BotContextMenu";
import type { CustomizeSection } from "../CustomizeOverlay";
import type { SettingsPage } from "../SettingsOverlay";
import type { SettingsSection } from "../settings-sections";
import type { RunView } from "./bot-commands";
import { isCommandPaletteHotkey } from "./command-palette";
import type { VoiceRequest } from "./use-requested-voice";

type ChatTarget = { kind: "bot"; chat: Bot } | { kind: "group"; chat: Group };

/** A section header's menu; `section` is null on Direct messages, which only hides. */
export type SectionMenu = {
  section: BotSection | null;
  spaceId: string;
  position: ContextMenuPosition;
  /** Offered when it changes what the list draws. */
  directMessages: "hide" | "show" | null;
};

/**
 * What opens over the shell: context menus, confirmations, the command palette
 * and the settings overlays, with the account data those overlays show.
 */
export function useShellOverlays(sessionUser: unknown) {
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const [customizeSection, setCustomizeSection] = useState<CustomizeSection>();
  useEffect(() => {
    if (params.get("customize") !== "custom-apps") return;
    setCustomizeSection("custom-apps");
    setCustomizeOpen(true);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("customize");
        return next;
      },
      { replace: true },
    );
  }, [params, setParams]);
  const openCustomize = useCallback((section?: CustomizeSection) => {
    setCustomizeSection(section);
    setCustomizeOpen(true);
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>();
  const [voiceRequest, setVoiceRequest] = useState<VoiceRequest | null>(null);
  const [messagingSettingsOpen, setMessagingSettingsOpen] = useState(false);
  const [messagingSurfaceEnabled, setMessagingSurfaceEnabled] = useState(false);
  const [messagingProviders, setMessagingProviders] = useState<string[]>([]);
  const [peerConversation, setPeerConversation] = useState<{
    peerBotId: string;
    peerBotName: string;
  } | null>(null);
  const [runView, setRunView] = useState<RunView | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [pickerInfoTopic, setPickerInfoTopic] = useState<"group" | "space" | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [botMenu, setBotMenu] = useState<{
    kind: "bot" | "group";
    id: string;
    position: ContextMenuPosition;
  } | null>(null);
  // The context menu anchors to the pointer, so return focus to the row that opened it.
  const botMenuAnchor = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (botMenu || !botMenuAnchor.current) return;
    botMenuAnchor.current.focus();
    botMenuAnchor.current = null;
  }, [botMenu]);
  const closeBotMenu = useCallback(() => setBotMenu(null), []);
  const [deleteTarget, setDeleteTarget] = useState<Bot | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<Group | null>(null);
  const [leaveGroupTarget, setLeaveGroupTarget] = useState<Group | null>(null);
  const [deleteSpaceTarget, setDeleteSpaceTarget] = useState<Space | null>(null);
  const [clearTarget, setClearTarget] = useState<ChatTarget | null>(null);
  const [shareTarget, setShareTarget] = useState<Bot | null>(null);
  const [newSectionTarget, setNewSectionTarget] = useState<ChatTarget | null>(null);
  const [renameSectionTarget, setRenameSectionTarget] = useState<{
    section: BotSection;
    spaceId: string;
  } | null>(null);
  const [changeIconSectionTarget, setChangeIconSectionTarget] = useState<{
    section: BotSection;
    spaceId: string;
  } | null>(null);
  const [sectionMenu, setSectionMenu] = useState<SectionMenu | null>(null);
  const sectionMenuAnchor = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (sectionMenu || !sectionMenuAnchor.current) return;
    sectionMenuAnchor.current.focus();
    sectionMenuAnchor.current = null;
  }, [sectionMenu]);
  const closeSectionMenu = useCallback(() => setSectionMenu(null), []);
  useEffect(() => {
    if (!sessionUser) return;
    let cancelled = false;
    void rpc.messaging
      .status()
      .then((status) => {
        if (!cancelled) {
          setMessagingSurfaceEnabled(status.enabled);
          setMessagingProviders(status.providers);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sessionUser]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!isCommandPaletteHotkey(event)) return;
      event.preventDefault();
      setCommandPaletteOpen((open) => !open);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openSettings = useCallback(
    (section: SettingsSection | null = null, page?: SettingsPage) => {
      setSettingsSection(section);
      setSettingsPage(page);
      setVoiceRequest(null);
      setSettingsOpen(true);
    },
    [],
  );

  /** With a bot, a service connected there starts that bot's voice. */
  const openVoiceSettings = useCallback(
    (bot?: VoiceRequest["bot"]) => {
      openSettings("voice", { voiceUse: "voice-live" });
      if (bot) setVoiceRequest({ bot: { id: bot.id, name: bot.name }, connected: false });
    },
    [openSettings],
  );

  return {
    customizeOpen,
    setCustomizeOpen,
    openCustomize,
    customizeSection,
    settingsOpen,
    setSettingsOpen,
    settingsSection,
    setSettingsSection,
    settingsPage,
    openSettings,
    openVoiceSettings,
    /** Closing Settings, however it happens, ends the request. */
    voiceRequest: settingsOpen ? voiceRequest : null,
    setVoiceRequest,
    messagingSettingsOpen,
    setMessagingSettingsOpen,
    messagingSurfaceEnabled,
    messagingProviders,
    peerConversation,
    setPeerConversation,
    runView,
    setRunView,
    menuOpen,
    setMenuOpen,
    createMenuOpen,
    setCreateMenuOpen,
    newSpaceOpen,
    setNewSpaceOpen,
    pickerInfoTopic,
    setPickerInfoTopic,
    commandPaletteOpen,
    setCommandPaletteOpen,
    botMenu,
    setBotMenu,
    botMenuAnchor,
    closeBotMenu,
    deleteTarget,
    setDeleteTarget,
    deleteGroupTarget,
    setDeleteGroupTarget,
    leaveGroupTarget,
    setLeaveGroupTarget,
    deleteSpaceTarget,
    setDeleteSpaceTarget,
    clearTarget,
    setClearTarget,
    shareTarget,
    setShareTarget,
    newSectionTarget,
    setNewSectionTarget,
    renameSectionTarget,
    setRenameSectionTarget,
    changeIconSectionTarget,
    setChangeIconSectionTarget,
    sectionMenu,
    setSectionMenu,
    sectionMenuAnchor,
    closeSectionMenu,
  };
}

export type ShellOverlayState = ReturnType<typeof useShellOverlays>;
