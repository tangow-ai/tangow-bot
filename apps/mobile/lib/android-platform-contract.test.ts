import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("Android mobile platform contract", () => {
  it("pins the thread footer above the keyboard and device safe area", () => {
    const config = JSON.parse(readFileSync(resolve(mobileRoot, "app.json"), "utf8"));
    const thread = readFileSync(
      resolve(mobileRoot, "app/(tabs)/(home,your-turn,library,search)/thread.tsx"),
      "utf8",
    );
    expect(config.expo.android.softwareKeyboardLayoutMode).toBe("resize");
    // Under a transparent bar the thread starts at the top of the window: the header offset only
    // applies while the bar is opaque.
    expect(thread).toContain("keyboardVerticalOffset={headerHeight - underBar}");
  });

  it("requests live-update promotion and exposes its Android settings", () => {
    const nativeRoot = resolve(
      mobileRoot,
      "modules/tangow-notifications/android/src/main/java/com/tangow/notifications",
    );
    const service = readFileSync(resolve(nativeRoot, "TangowNotificationService.kt"), "utf8");
    const module = readFileSync(resolve(nativeRoot, "TangowNotificationsModule.kt"), "utf8");
    const allowlist = readFileSync(resolve(nativeRoot, "EndpointAllowlist.kt"), "utf8");
    const live = readFileSync(resolve(mobileRoot, "lib/live-notifications.ts"), "utf8");
    const thread = readFileSync(
      resolve(mobileRoot, "app/(tabs)/(home,your-turn,library,search)/thread.tsx"),
      "utf8",
    );
    expect(service).toContain("android.requestPromotedOngoing");
    expect(service).toContain("isAllowedNotificationEndpoint(storage.endpoint)");
    expect(service).toContain("if (!isAllowedNotificationEndpoint(endpoint)) throw IOException");
    expect(module).toContain("android.settings.APP_NOTIFICATION_PROMOTION_SETTINGS");
    expect(module).toContain("TangowNotificationService.clearSession(context)");
    expect(module).toContain("isAllowedNotificationEndpoint(endpoint)");
    expect(module).toContain("storage.spaceId = spaceId");
    expect(allowlist).toContain("isAllowedNotificationEndpoint");
    expect(allowlist).toContain('scheme == "https"');
    expect(allowlist).toContain("isLanOrLocalHost");
    expect(live).toContain("normalizeApiBase(endpoint)");
    expect(live).toMatch(
      /export async function resumeLiveNotifications[\s\S]*normalizeApiBase\(endpoint\)[\s\S]*nativeNotifications\.resume\(\s*parsed\.url/,
    );
    expect(service).toContain(
      'connection.setRequestProperty("x-tangow-space-id", session.spaceId)',
    );
    // The Access service token must ride along with every polled request.
    expect(service).toContain('connection.setRequestProperty("CF-Access-Client-Id"');
    expect(service).toContain('connection.setRequestProperty("CF-Access-Client-Secret"');
    expect(service).toContain("storage.spaceId.isBlank()");
    expect(service).toContain("private fun prepareHistorySpace(");
    expect(service).toContain("knownCompleted.clear()");
    expect(service).toContain("alertedAttention.clear()");
    expect(service).toContain("SEEN_RUNS_SPACE_ID");
    expect(service).toContain(
      "getSharedPreferences(STATE_PREFERENCES, MODE_PRIVATE).edit().clear()",
    );
    expect(service).toContain("val generation = synchronized(sessionLock)");
    expect(service).toContain("ACTION_THREAD_CHANGED");
    expect(service).toContain(
      "private fun runIfCurrent(generation: Long, action: () -> Unit): Boolean",
    );
    expect(service).toContain("private fun stopIfCurrent(generation: Long)");
    expect(service).toContain("synchronized(sessionLock)");
    expect(service).toContain("working.filterNot(::isOpenThread)");
    expect(service).toContain("!run.notificationsEnabled || isOpenThread(run)");
    expect(service).toMatch(
      /waiting_input[\s\S]*filter \{ it\.notificationsEnabled \}[\s\S]*alertedAttention\.add/,
    );
    expect(service).toContain(
      "if (openThreadId != null) openThreadId == run.threadId else openBotId == run.botId",
    );
    expect(service).toContain("manager.notify(run.threadId.hashCode(), notification)");
    expect(service).toContain("THREAD_NOTIFICATION_IDS");
    expect(service).toContain("cancel(threadId.hashCode())");
    expect(module).toContain('AsyncFunction("setOpenThread")');
    expect(live).toContain("setOpenNotificationThread");
    expect(thread).toContain("if (!navigation.isFocused() || !notificationThreadId) return");
    expect(service).toContain(
      "fun clearSession(context: Context) {\n      synchronized(sessionLock)",
    );
    expect(service).toContain('"tangow://group-thread?groupId=');
    expect(service).toMatch(/&spaceId=\$\{Uri\.encode\(run\.spaceId\)\}/);
    expect(service).toContain('putString("tangow.spaceId", run.spaceId)');
    expect(service).toContain('if (run.groupId != null) put("groupId", run.groupId)');
    expect(service).toContain('val entries = root.optJSONArray("entries")');
    expect(service).toContain('if (entry.optString("runId") != run.runId) continue');
    expect(service).toContain('if (type == "handoff") return null');
    expect(service).toContain("run?.threadId?.hashCode() ?: 0");
  });

  it("shows live updates only for working runs and ties the pill to a real bot", () => {
    const service = readFileSync(
      resolve(
        mobileRoot,
        "modules/tangow-notifications/android/src/main/java/com/tangow/notifications/TangowNotificationService.kt",
      ),
      "utf8",
    );
    expect(service).toContain(
      "val working = active.filter(::isWorking).filter { it.notificationsEnabled }",
    );
    expect(service).toMatch(
      /if \(visibleWorking\.isEmpty\(\)\) clearLive\(\) else showLive\(visibleWorking/,
    );
    expect(service).toMatch(
      /private fun showLive\(active: List<RunRecord>[\s\S]*val primary = active\.first\(\)/,
    );
    expect(service).toContain('putString("tangow.botId", run.botId)');
    expect(service).toMatch(/if \(working\.isEmpty\(\)\) \{[\s\S]*stop\(\)[\s\S]*return[\s\S]*\}/);
  });

  it("renders the per-message transport in every native channel-message path", () => {
    const thread = readFileSync(
      resolve(mobileRoot, "app/(tabs)/(home,your-turn,library,search)/thread.tsx"),
      "utf8",
    );
    expect(
      thread.match(/messagingProviderLabel\(block\.provider, block\.transport\)/g),
    ).toHaveLength(2);
    expect(thread).toContain(
      "messagingProviderLabel(channelMessage.provider, channelMessage.transport)",
    );
    expect(thread).not.toMatch(/messagingProviderLabel\((?:block|channelMessage)\.provider\)/);
  });

  it("reconciles finished agents and opens ordinary chats at the latest message", () => {
    const thread = readFileSync(
      resolve(mobileRoot, "app/(tabs)/(home,your-turn,library,search)/thread.tsx"),
      "utf8",
    );
    expect(thread).toContain(
      "const currentBotStatus = snap ? snap.run?.status : currentBot?.status",
    );
    expect(thread).toContain("key={threadKey}");
  });

  it("keeps send and stop separate while steering active work", () => {
    const thread = readFileSync(
      resolve(mobileRoot, "app/(tabs)/(home,your-turn,library,search)/thread.tsx"),
      "utf8",
    );
    const stopStart = thread.indexOf("async function stop()");
    const stopSource = thread.slice(stopStart, thread.indexOf("const answerMessage", stopStart));
    expect(stopStart).toBeGreaterThan(-1);
    expect(thread).toContain("const clientNonce = newClientNonce()");
    expect(stopSource).toContain("const targetBotId = botId;");
    expect(stopSource).toContain("const targetGroupId = groupId;");
    expect(stopSource).toContain(
      "targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! },",
    );
    expect(stopSource).toMatch(
      /if \(isCurrentTarget\(targetBotId, targetGroupId\)\) \{\s*setError\(err instanceof Error \? err\.message : t\("Failed to stop work"\)\);/,
    );
    expect(stopSource).toMatch(
      /if \(isCurrentTarget\(targetBotId, targetGroupId\)\) \{\s*(?:const detail = [^\n]+;\s*)?setError\(t\("Work stopped, but the thread could not refresh: \{detail\}", \{ detail \}\)\);/,
    );
  });

  it("shows agent notification silence in the inbox and DM header only", () => {
    const inboxRows = readFileSync(resolve(mobileRoot, "components/home/rows.tsx"), "utf8");
    const thread = readFileSync(
      resolve(mobileRoot, "app/(tabs)/(home,your-turn,library,search)/thread.tsx"),
      "utf8",
    );
    expect(inboxRows).toContain("muted={rosterMuted(bot)}");
    expect(thread).toContain("muted={rosterMuted(currentBot)}");
    expect(thread.match(/muted=\{/g)).toHaveLength(1);
  });
});
