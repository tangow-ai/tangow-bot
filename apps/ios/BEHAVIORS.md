# Native parity

Each manual check names the action to try on a seeded simulator. `testJourney`, `testSearch`, `testTalking` and `testGathering` drive the app by touch; the other tests call its parts.

- S1 · testJourney — Fresh launch opens Sign in with an empty Server, Email and masked Password.
- S1 · testJourney — Missing fields disable submission. Return submits once when complete.
- S1 · testAddresses — Trim server input, infer HTTPS, discard paths and reject public HTTP.
- S1 · testJourney — Invalid credentials keep fields editable and show an error.
- S1 · testDoubleSubmit and testRecovery — Show progress, block repeat taps and recover after timeout.
- S1 · testJourney — Successful sign-in opens Home with navigation and no server editor.
- S1 · testStorage — Restore the session with its server across launches.
- S1 · testRecovery — Show loading until the inbox arrives.
- S1 · testInbox — Show the selected space’s chats, without the primary bot. S6 added its groups.
- S1 · testInbox and testPortal — Respect section names, order, empty headings and Direct messages placement and visibility.
- S1 · testInbox — Read out normalized previews, falling back to title then No messages yet. S4 took them off the row.
- S1 · testInbox and manual visual check — Distinguish unread and silenced conversations. S4 replaced the dot and the bell with weight and fading.
- S1 · testInbox and testDays — Show local time or date only with a preview.
- S1 · testJourney and manual visual check — Truncate long names visually while preserving spoken text.
- S1 · testJourney and manual VoiceOver listening — Expose labeled controls and one button per chat that reads its name, state, time and preview.
- S1 · manual, increase Dynamic Type — Scale text without obscuring controls.
- S1 · manual, switch appearance — Follow system light and dark colors.
- S1 · testPoll and manual, background and return — Load immediately on resume and poll every five seconds only while active.
- S1 · manual, pull list — Refresh on demand with system feedback.
- S1 · testRecovery and testJourney — Show a retry after failure, retain loaded rows and recover automatically.
- S1 · testUnauthorized — Expired credentials return to Sign in.
- S1 · testJourney — Sign out from Settings, disable repeat taps and return directly to Sign in.
- S1 · testOfflineLogout — Forget the session even if the server is unreachable.
- S1 · testDeletionFailure — Failed local removal shows a retry without exposing chats.
- S1 · testShared — Shared bots never show the owner’s silenced state.
- S1 · testQuiet and testJourney — Silenced unread chats remain visually quiet and announce both states.
- S1 · testJourney — Show the server’s own sign-in rejection message.
- S1 · testPortal and testRecovery — Recover after malformed success responses without relaunching.
- S1 · testReadFailure — Preserve an unreadable Keychain item and retry on activation.
- S1 · testShared and manual visual check — Show the shared still portrait beside each name.
- S1 · testLogoutOrder — Remove credentials before best-effort revocation and allow immediate sign-in.
- S1 · testStale — Discard a late response after sign-out.
- S2 · testTalking — Tap anywhere on a chat row to open its conversation.
- S2 · testTalking and manual, cancel the swipe halfway — Return with the back button or an edge swipe, to the same place in the list.
- S2 · testHeader and manual visual check — The header shows the bot’s name on one line, and follows a change of name or state.
- S2 · manual visual check — The header shows the bot’s portrait beside its name, with the bell when silenced.
- S2 · testRead and testTalking — Opening a conversation marks it read and the list loses its unread state.
- S2 · testRead and testReadAfterRestart — Words that arrive while the conversation is on screen are marked read; those that arrive in the background wait for the return.
- S2 · testReadRetry — A failed mark as read is tried again.
- S2 · testLoading and manual visual check — A conversation that is still loading shows progress, not an empty page.
- S2 · testLoading and testTalking — A conversation that cannot load says so and offers a retry that works.
- S2 · testLatest and testTalking — A 200-entry conversation opens on its newest message.
- S2 · manual, record the push on a 200-entry conversation — Nothing jumps while the conversation opens.
- S2 · testTalking — A conversation without messages opens on an empty page with the composer ready.
- S2 · testRows and manual visual check — The person’s messages sit right in the user color, the bot’s left in the bot color.
- S2 · testGroups and manual visual check — Messages in a burst sit close; a new speaker or a pause opens a wider gap.
- S2 · testMarkers — A centered day and time opens the page, each new day and each return after four hours.
- S2 · testRows and manual visual check — A cleared, summarized or edited conversation shows its divider.
- S2 · testRows and manual visual check — Skill, team memory, system and handoff notes show as quiet centered lines.
- S2 · testRoutines and manual visual check — A routine’s report carries the routine’s name; its failures show as one line with their count.
- S2 · testRows — Tool activity, agent steps with debug off and empty messages draw nothing.
- S2 · testUnsupported and manual visual check — Content this version cannot draw shows one “Open Tangow to see this” row per message, under any text it came with.
- S2 · testReactions and manual visual check — Reactions and the quoted message of a reply show with their message.
- S2 · testStream, testLive and testTyping — A reply grows in place as it is written, then becomes the final message without a second copy.
- S2 · testStream — One streamed event changes only its own row.
- S2 · testFollow — New text is followed while the newest message is in view.
- S2 · testFollow, testHold and testAbove — New text never moves the page while the person reads older messages, and scrolling up meets no jump, even at a message that changed out of sight.
- S2 · testFollow and testTalking — A round button returns to the newest message and shows only away from it; it says when something new arrived.
- S2 · manual, turn on Reduce Motion — The return to the newest message does not scroll through the page.
- S2 · testWorking, testTyping and manual visual check — Three dots pulse while the bot works and has not written yet.
- S2 · testWorking — The tool in use replaces the dots; both leave when words arrive or the run ends.
- S2 · testWorking — A run waiting on the person is not shown as working.
- S2 · testFace and manual visual check — A working bot’s portrait reads and blinks in the list and in the header; the header’s blinks at rest.
- S2 · testFace and manual visual check — The header’s portrait looks pleased or let down for two seconds after a run it saw end.
- S2 · testFace — Reduce Motion holds the portrait still.
- S2 · testSpoken — VoiceOver reads a working chat as Working.
- S2 · testReconnect — A dropped stream reconnects by itself after 250 ms, doubling to 5 s, and starts over at 250 ms once words arrive.
- S2 · testReconnect, testRefresh and testTalking — Text is neither lost nor doubled across a drop.
- S2 · testRefresh and manual, restart the server mid-reply — A reply finished during the drop appears whole.
- S2 · testLeave and manual, leave and return mid-reply — Leaving the app closes the stream; returning catches up.
- S2 · testFrames and testStream — Split, joined, keepalive and malformed frames never break a reply, accents and emoji included.
- S2 · testLostReply — The page is read again when a run ends, so a reply that came as a malformed event still appears.
- S2 · testTransport — An error page or a redirect in place of the stream counts as a drop, never as text.
- S2 · testExpired, testStreamExpired and testTransport — An expired session returns to Sign in, whether the page or the stream is refused.
- S2 · testNextPerson — Signing out forgets every conversation, and an answer or refusal that lands late does not reach the next person.
- S2 · testLeave and testLeaveWhileLoading — Leaving a conversation stops its stream, or never opens it while still loading, and a late answer changes nothing.
- S2 · testLeave — Reopening a conversation shows what it held at once, then catches up.
- S2 · testTransport — A silent connection is dropped after 20 seconds, and a quiet live one is kept.
- S2 · testRunError and testRunErrorDismissal — A failed run shows its reason, which can be dismissed and does not come back for that run.
- S2 · testMarkdown and manual visual check — Headings, bold, italic, strikethrough, inline code, quotes, rules and nested lists.
- S2 · testMarkdown and manual visual check — Code blocks keep their spacing and scroll sideways on their own.
- S2 · testTables and manual visual check — Tables keep their columns and scroll sideways, including those written without a separator row.
- S2 · testPartial — A half-written table, list or code block never breaks the page.
- S2 · testLinks and manual, tap a link — Web, mail and phone links open; bare addresses are links, all underlined; other schemes stay plain text.
- S2 · testLinks and manual visual check — The person’s own messages show as typed, with web addresses as links.
- S2 · testLong — A bot message over 60,000 characters is cut at the last line that fits, with “…” under it. The rest is only in Tangow.
- S2 · testLinks — Reports suppress images. Bot Markdown and Markdown files allow web images without credentials (S17).
- S2 · testPrompt and testTalking — The field is labeled “Message” with the bot’s name; Return adds a line.
- S2 · testTalking — The field grows to five lines, then scrolls.
- S2 · testSend and testTalking — Send appears only when there is something to send, and only once per tap.
- S2 · testSend — Sending trims the text, clears the field at once and shows the message once, from the server.
- S2 · testSendFailure and testTalking — A failed send puts the text back and shows the server’s reason, or “Failed to send message”.
- S2 · testSendFailure — Text typed while a send fails is kept after the restored text.
- S2 · testSendRetry and testTalking — Sending the same text again after a failure cannot deliver it twice; different text is a new message.
- S2 · testSendFailure and testTalking — An error can be dismissed.
- S2 · testDelivered — A refresh that fails after delivery does not put the text back.
- S2 · testAnswer and testPrompt — While the bot waits on an answer the field asks for it, and the text answers the question.
- S2 · testSecret — A request for a password or key shows only “Open Tangow to see this”, and the field does not ask for it.
- S2 · testSendReturns — Sending returns to the newest message.
- S2 · manual, press Send on a device — A light tap confirms the send.
- S2 · testTalking — Opening the keyboard moves the newest message and the field above it.
- S2 · testTalking and manual, drag slowly and change direction — Dragging down takes the keyboard and the field away with the finger.
- S2 · testTalking — The field and the newest message stay above the tab bar when the keyboard is closed.
- S2 · manual, open and dismiss the keyboard midway through the page — The message being read stays in view.
- S2 · manual visual check — A new message slides in; Reduce Motion fades it instead.
- S2 · manual, rotate and enlarge text — The newest message stays in view when the page changes size.
- S2 · testPrimary, testTalking and manual visual check — The primary bot has its own button first in the tab bar, with its portrait, and opens its conversation at the root. S4 leaves its name to VoiceOver.
- S2 · testPrimary — Without a primary bot there is no button; a new one replaces the conversation.
- S2 · testTalking — Each tab keeps its own place and its unsent text.
- S2 · testTalking and manual VoiceOver listening — Each message reads who wrote it, then its text; Send, the field, the return button and errors have names.
- S2 · manual, increase Dynamic Type — Messages, header and field grow without cutting text.
- S2 · manual, switch appearance — Bubbles, field and portraits follow light and dark.
- S2 · testUnreadable and manual visual check — A session that stays unreadable offers Sign out, which removes it and returns to Sign in.
- S2 · testUnreadable — If that removal fails too, the retry of the failed removal shows.
- S3 · testSearch — The Search tab opens the system field and keyboard on the first visit.
- S3 · testSearch — The empty prompt says “Search conversations, files, and routines”.
- S3 · manual, type lowercase words — The system field has no autocorrection or automatic capitalization.
- S3 · manual, press Search — The keyboard closes without changing the query.
- S3 · testSearch — Clear text removes the previous query.
- S3 · testQueries — Blank input clears results without a request.
- S3 · testQueries — Wait 200 ms after editing before searching.
- S3 · testQueries — Send trimmed text to search/query.
- S3 · testQueries — Keep the last results while loading new ones.
- S3 · testQueries — A late answer cannot replace newer results.
- S3 · testFailureRecovery — Cancelling a search does not show an error.
- S3 · testSharedRefresh — Searching while the inbox loads waits for the roster.
- S3 · testFailedInbox — A failed roster read shows failure instead of an empty answer.
- S3 · testSearch — Polling continues on Search so newly created bots can appear.
- S3 · testSearch — Searching… shows while waiting without previous results.
- S3 · testSearch — No results shows after a successful empty search.
- S3 · testFailureRecovery — Failure removes stale results.
- S3 · testSearch — A failed search offers a large retry button that repeats the query.
- S3 · testFailureRecovery — A successful retry clears the error.
- S3 · testDestinations — Keep server order for conversations, messages, files, links and routines. Shared routines open the bot’s conversation.
- S3 · testDestinations — Unknown kinds do not hide supported results.
- S3 · testIdentity — A match keeps its identity when its position changes.
- S3 · manual, compare rows with Home — Each row adds the bot portrait to Expo’s title, kind, bot name and snippet.
- S3 · testSearch — Dragging results dismisses the keyboard.
- S3 · testSearch — Tapping a match while typing opens its own conversation at the latest messages.
- S3 · testSearch — Back retains the query with the keyboard closed, even when a result was tapped while typing.
- S3 · testSearch — Closing the search and changing tabs leaves the field on the page.
- S3 · testSearch — Switching tabs retains query and results with the keyboard closed.
- S3 · testSearch — Signing out clears query and results before the next login.
- S3 · testExpiredSearch — A 401 clears the query and returns to sign-in.
- S3 · testRefreshAcrossPeople — A list still loading at sign-out neither delays nor signs out the next person.
- S3 · manual, switch appearance — The field and rows share Home’s light or dark surface.
- S3 · manual, select the largest text size — Scroll the full prompt and read the kind below each title.
- S3 · manual, enable Reduce Motion — Check the system navigation transition and reduced portrait motion.
- S3 · manual, read with VoiceOver — Hear the field, status, retry action and full result labels.
- S4 · testTalking and manual visual check — The bar is Expo’s: the primary bot’s round button beside a glass capsule with one icon per tab that exists, Home, Your turn and Search.
- S4 · testTalking — The bar’s buttons keep their names and which one is selected.
- S4 · manual, read the bar with VoiceOver — It is announced as a tab bar. No test sees that.
- S4 · manual, go from Home to Search, to the primary bot and back — A pill slides to the chosen icon, and a ring marks the primary bot. Coming back from it, the pill appears in place.
- S4 · manual, turn on Reduce Motion — The pill moves without sliding.
- S4 · testTalking and testSearch — A second tap on the open tab goes back to its list.
- S4 · testJourney and testSearch — A second tap on Home’s list or on Search’s results goes back to the top.
- S4 · testTalking — The bar stays under an open conversation, as in Expo.
- S4 · testTalking and manual, swipe through the page with VoiceOver while typing — The keyboard slides over the bar, which does not move and leaves VoiceOver until the keyboard closes.
- S4 · manual, change tab on a device — A tick confirms the change; a second tap gives none.
- S4 · manual, start a run with the primary bot — The portrait in the bar comes alive while the bot works.
- S4 · manual, turn on Reduce Transparency — The bar and the avatar turn opaque.
- S4 · manual, hold a tab at the largest text size — Its icon and name show large, as in the system bar.
- S4 · testJourney — The last row stops above the bar.
- S4 · manual visual check — Home and Search sit on Expo’s ambient light, and rows fade out under the header and the bar.
- S4 · testHome and testJourney — The current space’s name is the header, in place of the Home title.
- S4 · testHome and manual visual check — A round button on the left shows the person’s initials and opens Settings.
- S4 · manual visual check — A chat is one line: portrait, name and time, on a rounded card with hairlines that start under the names.
- S4 · testRowStates — An unread chat is bold with its time in ink; a silenced one is faded, portrait included, and never bold.
- S4 · manual, hold a chat — A pressed one dims.
- S4 · testInitials and manual, switch appearance on Home — The initials and the portraits follow light and dark at once.
- S4 · testSpoken and testJourney — VoiceOver still reads the preview and the silenced and unread states that left the row.
- S4 · manual, select the largest text size — Names wrap and the time moves under them.
- S4 · testSections and manual visual check — A section shows its object, its name and a chevron. An unknown object shows the briefcase and Direct messages the walkie-talkie.
- S4 · testJourney and testFolds — A tap on a section folds it and another opens it, and VoiceOver hears which it is.
- S4 · testDot and testFolds — A folded section that hides an unread chat shows a dot, also when the chat is silenced, as in Expo. VoiceOver hears unread.
- S4 · testFoldedConversation — A conversation whose section is folded still follows its name, its silence and its work.
- S4 · testRetryLeavesRoom — The retry after a failed refresh has room of its own: the last chat scrolls clear of it, at the largest text size too.
- S4 · testFolds and testFoldWhileLoading — Refreshing keeps the folds, and a fold made while the list loads wins.
- S4 · testFolds — Folds stay on the device across launches and sign-out, as in Expo, under its keys: the space, then the section.
- S4 · testStill — A refresh that brings nothing new changes no value Home observes.
- S4 · manual, count redraws with one changed chat — A refresh redraws only the rows that changed. No test counts redraws.
- S4 · manual, scroll 60 rows — Scrolling misses no frame.
- S4 · manual, leave Home open past midnight — Times become Yesterday without a new message.
- Out · Space management — Expo has no invite or space reorder. Recovery retries a failed secure-storage write after deletion. Native selection uses UserDefaults and falls back to the server's surviving space.
- Out · No push — Device registration, badges and notification routing.
- Out · System presentation — Custom transitions.
- Out · No offline cache — Relaunch offline cannot show previous rows.
- Out · Portrait thought bubble — The native portrait shows the expression and eye and mouth motion.
- Out · Known limit — If the primary bot’s tab appears or goes while the person types in another chat, the field drops behind the keyboard.
- Out · Latest page only — Land on a message from a notification.
- GroupRows.testPhoto — Only the row showing the portrait carries a group member’s inline photo. Use initials for missing, invalid or remote images.
- Out · No push — Clear a conversation’s notifications when it opens.

## Settings

- S5 · testJourney — Open Settings from Home.
- S5 · testJourney and manual, swipe back from the edge, first letting go early — Settings slides over Home and its tab bar, and back off them.
- S5 · testPartial and testHome — Show the same initials, at most two, on Home and in Settings, also for a name that holds an emoji.
- S5 · Manual light and dark check — Show the account name and email.
- S5 · Manual largest text check — Wrap long account details at accessibility sizes.
- S5 · Manual VoiceOver check — Read the complete middle-truncated email.
- S5 · testServerSheet — Open the server address for editing.
- S5 · testParallelReads — A slow profile does not block the archive lists.
- S5 · testPartial — Report any failed read and still show the other sections.
- S5 · testPartial — Trying again reads only what is missing, so a deleted bot or group does not come back.
- S5 · testSettingsRecovery — Retry after an offline load.
- S5 · testSettingsRecovery — Keep the previous switch value after a rejected save.
- S5 · testSettingsRecovery — Expiry returns to Sign in.
- S5 · testLate — One action at a time: the switch and the archive buttons wait while either saves, so no refusal goes unseen.
- S5 · testLate — Ignore a reply after sign out.
- S5 · testHint — Suggest a decision model only for eligible owners without one.
- S5 · testSlowHint — Ignore obsolete advice after changing the switch.
- S5 · Manual switch check — Explain missing models only when auto-review is enabled without a checker.
- S5 · Manual empty check — Omit empty archive headings.
- S5 · testArchiveConfirmation — Cancelling deletion sends nothing.
- S5 · testArchiveConfirmation — Two taps on Keep memories send one request.
- S5 · testMemoriesTrue and testJourney — Request memory removal when selected.
- S5 · testMemoriesTrue — Keep the bot on an unsuccessful deletion.
- S5 · testJourney — Members can leave but cannot restore a group.
- S5 · testGroupExit — A rejected exit keeps the group visible.
- S5 · testGroupExit — Managers delete groups while members leave them.
- S5 · testRestoreDuringPoll — Refresh Home after an overlapping poll.
- S5 · testJourney — Sign out from a separate section.
- S5 · testOfflineLogout — Sign out offline.
- S5 · testDeletionFailure — Retry failed credential removal.
## Groups

People read “channel” everywhere, as in Expo since #952. The code and the server keep “group”.

- S6 · testGroupList — A group sits where Expo puts it: in the pinned zone when pinned, else in its section above the bots, else under Other.
- S6 · testGroupList — Its row has the group’s name, and a time only with a message. It reads out the last message or No messages yet.
- S6 · testGroupList — An unread group hidden in a folded section shows the section’s dot.
- S6 · testGroupMark and manual visual check — A `#` stands in place of the portrait. It turns to ink with an unread group’s bold name and fades with a silenced one’s.
- S6 · testGroupList — VoiceOver reads a group’s row like a bot’s, silenced and unread included. Expo leaves silenced out.
- S6 · testGroupRestored — A group restored in Settings shows in the list at once.
- S6 · testGathering — A tap on a group’s row opens its conversation.
- S6 · testGroupCalls — Reading, following, marking as read and sending name the group, and a retry keeps its nonce.
- S6 · testGroupCalls — A dropped stream reconnects, and an expired session returns to Sign in, as with a bot.
- S6 · testGroupHeader and manual visual check — The header shows up to three members’ still portraits, then how many more, and the group’s name on one line, with the bell when silenced.
- S6 · testGroupHeader — The header follows a new name, member or silence.
- S6 · testGathering — VoiceOver reads the group’s name in the header, its members’ names, and Working while a bot works. Expo leaves Working out.
- S6 · testVoices and testSides — Only the signed-in person’s messages sit right, in the user color. Another person’s sit left, in the same color, as in Expo.
- S6 · testVoices — A message naming no author is the group creator’s.
- S6 · testOldServer — A server too old to say who made a group or silenced it still loads. Expo fills these in the same way.
- S6 · testVoices and manual visual check — In a burst the name shows once above the first message, on one line, the portrait once beside the last, and the others line up with them.
- S6 · testVoices and testSides — A person without a usable inline photo has initials on the user color.
- S6 · testVoices — A bot that wrote without being a member still has its name and portrait.
- S6 · testVoices — A routine’s report names its bot, then the routine.
- S6 · testVoices — A handoff names both bots.
- S6 · testVoices — “Open Tangow to see this” stands under the name of who sent it.
- S6 · testGathering — VoiceOver reads who wrote each message, then its text.
- S6 · testNews — Another person’s message that arrives on screen is marked read, like a bot’s. Expo leaves the group unread.
- S6 · testStrangers — A bot or person the page does not name yet gets their name from the page read again at once.
- S6 · testLateNames — A page older than what is shown never takes a name away, and a newer one words it.
- S6 · testTwoBots and testThreeBots — Bots writing at once each have a row under their own name, and a word for one changes only that row.
- S6 · testTwoBots and testHandover — When one finishes, its message takes the place of its own live row and the other’s stays.
- S6 · testGroupWorking and manual visual check — The working line names the bot at work and shows its portrait and the tool in use. It stays while the bot writes, as in Expo.
- S6 · testGroupWorking and manual visual check — Several at work show as “2 agents working” with their portraits together, and no tool.
- S6 · testToolOwner — The tool shown is always one the named bot uses. Expo can show the tool of a bot that stopped to wait.
- S6 · testGroupWorking — A bot waiting on the person is not shown as working.
- S6 · testGroupFailure and testThreeBots — A bot’s failure stays on screen when another bot starts, until it is dismissed or another bot fails.
- S6 · testGroupAnswer — The field reads “Answer” with the bot’s name when the bot that answers a message naming none is the one asking.
- S6 · testGroupAnswer — It reads “Message” with the group’s name when another bot asks, when several wait, or when the question is for another person.
- S6 · testLeadChanges — The field follows a new lead or member as soon as the list says so.
- S6 · testOwners — A run seen starting, or a question of a run not seen starting, makes the app read the page again to learn whose it is. Until it answers, the question counts as this person’s.
- S6 · testDestinations and testSearch — A match in a group shows the `#` and the group’s name, and opens that group.
- S6 · testGroupGone and testGathering — A group deleted, or left on another device, closes its open conversation and returns to the list. One the list leaves out while its page still opens stays.
- S6 · testUnlistedReads and testGroupGone — A group the list leaves out is asked for only while it is on screen, one request at a time, and no more once it is gone.
- S6 · testGroupGone — One that comes back opens whole.
- S6 · testTwins — A chat listed twice does not stop the app.
- S6 · testCrowd — A 200-entry group opens on its newest message, and new words never move what is being read.
- S6 · manual, count redraws while two bots write — One streamed word redraws only its row. No test counts redraws.
- S6 · manual, select the largest text size — Names, the working line and the tool in use wrap instead of being cut, and the header stays readable.
- S6 · manual, switch appearance — Marks, names, initials and pills follow light and dark.

- Deferred · Version footer — The experimental target has no bundle version.
- Deferred · Linked settings pages follow section 13.
- Out · Android notification settings do not apply.

## S7 Spaces

- S7.1 Every space is available from one list, including empty spaces and the primary bot elsewhere (HomeTests.testSpaces).
- S7.2 Selection survives reopening for this server and person and falls back on removal (HomeTests.testSpaces).
- S7.3 Each page keeps its folds and scroll position, even after a visit to a distant one (HomeTests.testSpaces, HomeLook.testPager, Spaces.testSwitch).
- S7.4 Chat reads and streams stay in their own space when Home changes (HomeTests.testRouting).
- S7.5 Search and Settings follow Home and discard late answers after switching or signing out (HomeTests.testRouting).
- S7.6 A removed space closes its chats and a renamed one keeps its selection (HomeTests.testSpaces).
- S7.7 The menu checks the current space and marks unread spaces, and disappears for one space (Spaces.testSwitch, Journey.testJourney, manual VoiceOver check).
- S7.8 Paging is bounded and the header follows the swipe through refresh (Spaces.testSwitch, HomeLook.testPager, manual haptic and Reduce Motion check).
- S7.9 Removing an earlier space, or the one on screen, keeps the displayed page aligned with the selected space, and Home opens on the space last chosen (HomeLook.testPager).
- S7.10 The phone stays in portrait (HomeTests.testPortrait).
- S7.11 Snapshots show muted bots and exclude primary-only news (HomeTests.testSnapshots).
- S7.12 The saved choice is isolated by server and falls back to the server default (HomeTests.testSnapshots).
- S7.13 Switching restarts an interrupted poll and repeats the typed search in the new space (HomeTests.testSwitchWhilePolling).
- S7.14 Old Settings actions cannot cross spaces and a fallback reloads the visible archives (HomeTests.testSwitchWhilePolling, HomeLook.testSettingsFallback).
- S7.15 A removed space cannot supply late chat data or start a stream (HomeTests.testLostSpace).
- S7.16 Reading and sending to a group elsewhere use its own space (HomeTests.testRemoteGroup).
- S7.17 VoiceOver skips offscreen pages and selection feedback follows the halfway crossing of a swipe, never a page the app moves itself (manual device check).

- S8a.1 Earlier messages stay in order across refresh (Talk.testEarlier, Screen.testPrepend). Check loading, retry and exhausted history manually.
- S8a.2 Search opens the matching message and returns to live replies (Talk.testAround). A missing match stays live. Check scrolling manually.
- S8a.3 Stop targets the conversation (Talk.testStop, HomeTests.testRemoteGroup). Check the ring, Reduce Motion, haptic, disabled state and error manually.
- S8a.4 Copy includes the original words (Talk.testEarlier). Check the system menu and VoiceOver action manually.
- S8a.5 Short and tall search hits settle below the header. Scrolling returns only across a continuous page. Jump always returns (Screen.testMatch).
- S8a.6 Older pages hold the next message in place, allow retry and reject stale cursors (Screen.testPrepend, Talk.testDelayedPage).
- S8a.7 A search page can load earlier messages. A send supersedes a pending search. Failed jumps explain what happened (Talk.testDelayedPage, Talk.testAround).
- S8a.8 Search passes the match, offers Copy and Stop and remembers a jump across tabs (Searching.testSearch). Routine reports copy their text (ThreadRows.testRoutines).
- S8a.9 Stop works while waiting, ignores repeated taps and reports errors (Talk.testStop, Talk.testPrompt).
- S8a.10 Reading past a search page preserves the last message and exposes the next, including after a slow drag (Screen.testMatch, Searching.testSearch).
- S8a.11 Home stays on its own rows during Search, and a successful retry clears the previous jump error (Screen.testHomeWhileSearching, Talk.testDelayedPage).

## S8b Images, files and link previews

- S8b.1 A message shows its words, then its images, then its files, then its card. Images that follow each other join one pile (ThreadRows.testImages).
- S8b.2 Images sit on the author's side at Expo's width, in a 4:3 frame, the one behind showing by 8 points (Screen.testPictures, ThreadRows.testImages).
- S8b.3 Every size is known before a picture arrives, so nothing moves when it does (Screen.testPictures).
- S8b.4 From four images on, the pile says how many (Screen.testCount).
- S8b.5 An image that fails to load asks again on a tap, then opens (Viewing.testViewing, Pictures.testUnreadableFiles).
- S8b.6 The viewer opens on the newest image, swipes, follows its thumbnails, zooms in and back, and closes with a drag down (Viewing.testViewing, Screen.testNewest).
- S8b.7 The viewer shows who sent the image and when, and stays dark (manual visual check).
- S8b.8 Files share the bubble of the words, with name and size (ThreadRows.testFiles, Groups.testVoices).
- S8b.9 A tap on a file opens the system's reader under a safe name, or says it could not (Screen.testOpening, Viewing.testViewing, ThreadRows.testFiles).
- S8b.10 A link shows as a compact, large or photo card, which replaces a bubble holding only that link and hides the link's own line elsewhere (ThreadRows.testCards).
- S8b.11 A removed preview, or one that must not open, is never shown. The card names the real host (ThreadRows.testCards).
- S8b.12 A quote of a message without words reads “Attachment” (ThreadRows.testImages).
- S8b.13 Every byte comes from `artifacts/get` on the signed-in server, with the token and the conversation's own space. No redirect is followed (Pictures.testFetch, Pictures.testDownload).
- S8b.14 One artifact asked for twice is downloaded once, and kept after a relaunch (Pictures.testFetch). The download stops when nobody waits for it any more, as when its row scrolls away, and starts again for whoever comes back (Pictures.testLeaving, Screen.testScrolledAway).
- S8b.15 A large file has more time than other calls, which still end after 8 seconds even when words keep coming, and stops past the size limit (Pictures.testDownload).
- S8b.16 Kept files are separate per server and person, in the system's cache, out of backups and locked with the phone. Another person signed in at launch erases the others' (Pictures.testAccounts, Pictures.testFetch; the lock on a device only).
- S8b.17 Signing out erases them, stops the downloads with what they had received, and closes what they were shown in (Pictures.testErased, Pictures.testStalled, Screen.testOpening).
- S8b.18 A refused session signs out (Pictures.testExpiredFile).
- S8b.19 A file that is not the picture it claims, or too large to unpack, fails and is not kept (Pictures.testUnreadableFiles). A picture cut short shows what arrived of it.
- S8b.20 A picture is unpacked at the size drawn, from its top in a message (Pictures.testDrawn).
- S8b.21 Home's Pinned and Other headings show no object (Groups.testGroupList).
- S8b.22 VoiceOver reads the place of an image and its author, a file's name and size, and a card's title and site as a link (Viewing.testViewing, manual VoiceOver check).
- S8b.23 The largest text, both appearances and Reduce Motion (manual visual check).
- S8b.24 A conversation full of images scrolls no worse than Expo's on a simulator (manual measure, in the pull request).
- S8b.25 In a page opened at a match, or grown with earlier messages, pictures leave the line being read in place (Screen.testPicturesAbove).
- S8b.26 A long press on an image or a file offers Copy for the words sent with it. A tap still opens it (Viewing.testViewing).
- S8b.27 Share gives out the image on screen under its own name, and only once it is known to be one (Viewing.testSharing). It saves to the photo library (manual check).

## S9a Cards that wait for an answer

- S9a.1 Submit one answer to the current run in its own space. A different space or a second tap cannot reuse it (Talk.testApproval).
- S9a.2 Address a group's card by group and reject a late answer after someone else settled it (GroupRows.testGroupCard).
- S9a.3 A refusal keeps typed text, displays the server's reason and allows retry (Talk.testQuestionRetry).
- S9a.4 Keep the recommended label, multiple picks and Other while advancing, reopening and skipping (ThreadRows.testStack).
- S9a.5 Collapse a question into a muted line and its own answer bubble only after settlement (ThreadRows.testAnswer, Viewing.testAnswers).
- S9a.6 Pick or dismiss the new bot's focus through onboarding (ThreadRows.testFocusChoice).
- S9a.7 Show the consequence and offer only the server's decisions, including the tool-wide permission when offered (Viewing.testAnswers, Talk.testApproval).
- S9a.8 Preview a routine's schedule, instructions and notifications before reporting creation (ThreadRows.testRoutineApproval).
- S9a.9 Send only the proposed bot fields the person edited (Talk.testCreateBot).
- S9a.10 Preserve secret whitespace on the wire and expose no answer to the row or Copy (ThreadRows.testProtectedAnswer).
- S9a.11 Clear a protected field on leaving and never restore it (Viewing.testAnswers).
- S9a.12 Reject incomplete recipients and send changed draft fields only (ThreadRows.testDraft).
- S9a.13 Keep an answer and edited draft when their rows leave the screen (Viewing.testStackAndDraft).
- S9a.14 Undo a discard before Send, then read the sent state (Viewing.testStackAndDraft).
- S9a.15 Finish a pending discard when the conversation closes (Talk.testDiscard).
- S9a.16 Restore typed input on reopening and reject a stale editor on remote settlement (Talk.testRemoteAnswerWhileEditing).
- S9a.17 Tall decisions start at their heading and their actions are reached by scrolling (Screen.testTallDecision).
- S9a.18 Keep draft edits through refusal and retry (Talk.testRetryDraft).
- S9a.19 Cancel pending work safely when its session ends (Talk.testLateRefreshAfterSessionEnds).
- S9a.20 Share the edited text in the system sheet (manual check).
- S9a.21 Scrolling away preserves Undo until timeout or conversation close (Screen.testUndoWhileCovered, Talk.testDiscard, Talk.testDiscardDeadline).
- S9a.22 Invalid edits explain why they cannot be sent (Talk.testRetryDraft, Viewing.testStackAndDraft).
- S9a.23 Keep the unsupported row beside a question (ThreadRows.testUnsupported).
- S9a.24 A discarded message is declined once when Undo expires (Talk.testDiscardDeadline).
- S9a.25 Always sends the persistent decision, a secret refusal hides the value, and Not now declines a visible routine (Viewing.testAnswers).
- S9a.26 A refreshed draft keeps only changed values and rejects the stale editor (Talk.testRevisedDraft).
- S9a.27 Leaving cancels a held option even if its timer fires late (Talk.testLeaveDuringHold).
- S9a.28 A group cannot choose a new bot's focus (GroupRows.testGroupChoice).
- S9a.29 A bot proposal names the editor allowed to change it (ThreadRows.testRestrictedEdit).
- S9a.30 A long question scrolls to the reason for a refusal (Screen.testTallQuestionRefusal).
- S9a.31 Covering and recycling a draft leave Undo intact (Screen.testUndoWhileCovered).
- S9a.32 Returning from Home keeps a focused field above the keyboard (Viewing.testAnswers).
- S9a.33 A disconnected draft opens Integrations and offers retry on return (ThreadRows.testDisconnectedDraft).
- S9a.34 Away from the end, the line being read follows the keyboard on opening and after Home. A reply banner alone leaves it still (Replying.testKeyboardReading, Screen.testBanner).
- S9a.35 After Undo ends, a pending discard stays collapsed through the server response (Viewing.testStackAndDraft).
- S9a.36 Choosing the second focus and reacting to its card use the displayed option and message (Viewing.testSecondChoice).
- S9a.37 A protected field clears on acceptance even if the snapshot lags. Waiting and settled question menus offer Reply and Copy (Viewing.testAnswers).
- S9a.38 A question opened from Search is the live one and settles there once answered. Reading another page while its answer travels keeps the refusal, the typed text and the retry (Talk.testAnswerFound, Talk.testRefusedWhileReading).
- S9a.39 Dragging the keyboard down moves the composer to the tab bar without a jump (Screen.testKeyboardHandsOver).

## S9b Reply and react

- S9b.1 Holding a message offers Expo's six reactions, then Reply, then Copy, in the system's menu (Replying.testReplying, manual visual check).
- S9b.2 A message being written, a quiet line and a card that is no message offer neither. A message from a messaging app can be neither reacted to nor, drawn as a line, answered (ThreadRows.testTargets).
- S9b.3 In a pile of images, holding the words targets their message and holding the pile targets the newest image's, as in Expo (ThreadRows.testTargets).
- S9b.4 Reply opens a banner above the field: “Replying to”, then the message on one line, “Attachment” without words, or “Message” (Talk.testReply, ThreadRows.testTargets, Replying.testReplying).
- S9b.5 “Cancel reply” closes the banner and keeps the draft. Choosing another message replaces it (Talk.testReply, Replying.testReplying).
- S9b.6 The message leaves with its target and shows its quote, 6 points above the bubble or the image as in Expo. The banner closes at once (Talk.testReply, Screen.testQuote, Replying.testReplying).
- S9b.7 A failed send brings the words and the quote back, as in Expo. Words written meanwhile stay, on the line below. The quote stays only when both were written for it, so nothing is sent under another message’s quote (Talk.testReplyFailure, Talk.testReplyFailureMeanwhile).
- S9b.8 The quote stays with the draft when the person leaves and comes back, looks at a search result or loads earlier messages, and still names the same message (Talk.testReply).
- S9b.9 In a group a reply names the group, and who answers follows Expo's rule: the bots named in the words, else the lead. The quote does not choose (HomeTests.testRemoteGroup, Together.testGathering).
- S9b.10 A reaction shows at once and is counted once when the server says it back, by the stream or by the page (Talk.testReact).
- S9b.11 A refused reaction goes away, with the server's reason or “Could not update reaction” (Talk.testReactRefused, Replying.testReplying).
- S9b.12 Reactions chosen quickly all count and reach the server in that order. The same one tapped again while it leaves is sent once (Talk.testReactOrder).
- S9b.13 A reaction on a message opened from Search, or among earlier ones, shows there and in the live page. The two pages share the reactions to their own messages only: each counts once, whichever hears of it first, and one to a message elsewhere never shows as a message in the found page (Talk.testReactFound, Talk.testReactAcross, Talk.testReactShared). In the live page it does until its message is loaded, by the shared rule. A reaction to the words of a pile of images parts it and keeps them all (Talk.testReactPile).
- S9b.14 Replies and reactions go to the space of their conversation, also when Home shows another (HomeTests.testRouting, HomeTests.testRemoteGroup).
- S9b.15 Neither the banner nor a reaction moves the line being read. At the end of the page the last message stays visible above them (Screen.testBanner, Screen.testAbove).
- S9b.16 Reactions have Expo's fill, hairline, height and gaps, wrap when they do not fit, and also show under a message this version cannot draw (Screen.testPills, manual visual check). They are not buttons, as in Expo.
- S9b.17 A reaction pops when it appears or its count rises, whoever sent it, never when a page opens or scrolls. Reduce Motion stops it (manual visual check).
- S9b.18 A success haptic follows one’s own reaction once the server has it, never a refused one. Reduce Motion keeps it, as in Expo (Talk.testReact counts them, manual device check).
- S9b.19 Holding an image or a file opens the menu and nothing else, also without words. A tap still opens it (Viewing.testViewing).
- S9b.20 VoiceOver offers Reply, reactions, Edit and resend or Speak message, Copy, Remove preview where available, Select text and Share, in that order, whose reading includes its reactions and their counts (manual VoiceOver check).
- S9b.21 The largest text, dark mode and Reduce Motion. At the accessibility sizes the menu shows the reactions on two lines of three (Replying.testLargest, manual visual check).
- S9b.22 The same words for the same message keep their nonce until a message leaves, also when another target was tried in between: the server may hold the first try (Talk.testReplyFailure).
- S9b.23 A reply to a message the live page does not hold leaves with its words, so its quote shows there too. Only for a whole message of words, up to the 2,000 characters of the contract: the bot then reads the quote alone (Talk.testReplyFound).
- S9b.24 A reaction the stream or a refresh brings shows on the page opened from Search too (Talk.testReactAcross).
- Out · Taking back or changing a reaction. Expo has no way to, and the server only adds.

## S10a Attach photos and files

- S27.1 Camera, library and paste prepare one photo at a time. Large or unsupported raster photos become upright JPEGs at quality 0.8 within 2048 pixels, with white behind transparency (Composing.testCameraPhotos, Composing.testPhotoBatch).
- S27.2 Unlike Expo, native keeps accepted images up to 2048 pixels and GIFs of any dimensions byte for byte. Paste prefers a GIF over a still (Composing.testPhotoBatch, Composing.testPasteBatch, Composing.testWideGIFPreferredOverPNG).
- S27.3 Keep dots in names, replace only an image extension with the actual format and skip unreadable photos by name without losing their neighbors (Composing.testPhotoBatch, Composing.testPastePreferredImage).
- S27.4 File keeps the original bytes and name, even for photos (Selection.read, unchanged).

- S25.1 System Paste in an empty message adds a removable photo (Replying.testPaste, Composing.testPastePhoto).
- S25.2 Separate images accompany pasted words. Rich text alone keeps the system text paste. A picture’s URL and SVG markup stay out of the draft (Composing.testPasteWords, Composing.testPasteWebImage).
- S25.3 Pasting several photos uses the library limits, preserves GIF data and converts HEIC to JPEG during an edit (Composing.testPasteBatch, Composing.testPasteDuringEdit, Composing.testPastePreferredImage, Composing.testPhotoBatch).
- S25.4 Dictation and sending block image paste. A photo cannot follow a person into another space or a departed conversation (Composing.testPasteUnavailable, Composing.testPasteAway).

- S10a.1 Attach offers Photo library, Camera and File (Replying.testAttach).
- S10a.2 A selection skips unsupported and oversized files and stops at four. Removing a tile frees a place (Talk.testAttachments).
- S10a.3 A file alone can reply. A failed send restores the selection and reply and retry reuses the upload and nonce (Talk.testAttachments).
- S10a.4 The file appears before upload and stays while the message is leaving (Talk.testAttachments).
- S10a.5 Photos have a small preview and leave with the conversation (Talk.testPhotoLeaves).
- S10a.6 A group upload and its quoted message use the same group and space (HomeTests.testRemoteGroup).
- S10a.7 A retry after the echo was already read leaves one message. A failed send removes its temporary row (Talk.testAttachments).
- S10a.8 The outgoing photo keeps its drawn pixels when the server names it. A quoted excerpt already has its quotation marks and files show their sizes (Talk.testPhotoEcho, Talk.testAttachments).
- S10a.9 Uploads have a minute. A file larger than one base64 chunk arrives intact (Talk.testAttachments).
- S10a.10 Send waits for selection. Stop keeps the file being read. An empty file is skipped (Talk.testAttachments, Talk.testPickingDuringStop, Talk.testEmptyFile).
- S10a.11 The library requests compatible representations for HEIC. Check orientation with a rotated photo in the system picker (manual simulator check).
- S10a.12 Attach occupies the leading slot inside the field. Warnings sit above it and file tiles use the secondary fill (Replying.testAttach, visual comparison).

## S10b Dictate and mention

- S10b.1 The microphone shows beside Send or Stop only when the phone can turn speech into text by itself (Dictating.testUnavailable).
- S10b.2 Words show as they are said, over the draft and one space, the ones that may still change muted. The four bars follow the level of the voice (Dictating.testInsert, manual visual check).
- S10b.3 “Insert dictation” puts the words in the field and the caret after them, and sends nothing. Undo takes them back. What is heard later is dropped, and an end told twice counts once (Dictating.testInsert, Dictating.testSaidTwice, Composing.testDictation).
- S10b.4 “Cancel dictation” gives the exact draft back, spaces included (Dictating.testCancel, Composing.testDictation).
- S10b.5 Leaving the app, the conversation or the account cancels, and so does a sheet or a viewer over it. The permission prompt does not (Dictating.testLeavingTheApp, Dictating.testSignOut, Composing.testCovered).
- S10b.6 Refusing the prompt only closes dictation. Once refused, a tap says “Microphone access is off” and offers “Open Settings” (Dictating.testRefusal, manual check).
- S10b.7 A call, another app that takes the sound, or a lost recognizer ends dictation and keeps the words said, as in Expo (Dictating.testInterrupted).
- S10b.8 A minute without a word, or five minutes in all, ends it the same way. A recognizer that gives up at once starts again once a second at most (Dictating.testLimits, by reading).
- S10b.9 The language is the one the person writes in here, else the phone's, by Expo's rule. The recognizer is held to the phone in both (Dictating.testLanguage).
- S10b.10 The keyboard, the page and the reply banner stay where they are when dictation opens and closes. Its controls take one line under the words (Composing.testDictation).
- S10b.11 `@` offers Expo's names in Expo's order, ten at most: everyone, bots, groups, routines, connected then other connectors, filtered by what is typed up to the caret. An address and a selection offer nothing (Mentioning.testOptions).
- S10b.12 With one bot there is no “everyone”, and only the groups it is in (Mentioning.testOwnOptions).
- S10b.13 Names come from the conversation's own space, also when Home shows another. A part that cannot be read is left out, and a list already open takes in what comes later (Mentioning.testSpace, Mentioning.testUnavailableSources, Mentioning.testLateSources).
- S10b.14 A chosen name replaces what was typed, with a space, and is bold. The message names its bot, and each of two that are called the same (Mentioning.testChoose, Mentioning.testNamesakes, Composing.testPick, Together.testGathering).
- S10b.15 A chosen name keeps its place through every change around it: typing, correction, composition, paste, dictation, Undo. Changing a letter of it, or joining one of any script to it, makes it words again, and typing it back does not pick it, however fast. Of two written the same, the one that stays is the one that counts (Mentioning.testUnpick, Composing.testPick, Composing.testFollow, Composing.testJoined, Composing.testRetyped, Composing.testNamesakes).
- S10b.16 A failed send gives the names back with the words and the quote, joined with those written meanwhile. The same words naming someone else are another message (Mentioning.testRetry, Mentioning.testRetryAnotherName).
- S10b.17 A routine that is named runs, and the other words are sent without its name. While its name stays it runs once, however often the send is retried and whatever changes around it. Picked again, it runs again (Mentioning.testRoutine, Mentioning.testRunOnce).
- S10b.18 A connected connector leaves as a mention and any other as a sentence, as in Expo (Mentioning.testConnector).
- S10b.19 Each key shows at once, before the engine answers. A word being composed, the selection, the caret and Undo are left alone (Composing.testPick, Composing.testMarkedText, Composing.testSelection, Composing.testUndo).
- S10b.20 The field grows to five lines of any script, then scrolls (Composing.testHeight).
- S10b.21 The list covers the page above the field and the banner, moves neither, and scrolls under the header when there is no more room (Composing.testPicker, Together.testGathering).
- S10b.22 At the accessibility sizes the words take what five lines take at the standard one, as in Expo, so a file, a quote and the controls of dictation stay over the keyboard and under the header (Composing.testLargest). Dark mode and Reduce Motion (manual visual check).
- S10b.23 Words, names, a routine, photos, files and a quote leave as one message: the routine runs, the files go up, then the words leave. After a failure at any of these, everything comes back and the next try repeats nothing that was done (Mentioning.testTogether).
- S10b.24 With only a routine named, it runs and a photo leaves without words, as in Expo (Mentioning.testPhotoForARoutine).
- S10b.25 Files stand over the words when the list or dictation opens, and the list stands over them. Dictating hides “Attach file” and holds the files as they are, as in Expo (Composing.testAttached).
- Out · Names drawn apart in the bubbles already sent, as Expo does.

## S11 Your turn and Home actions

- S11.1 · Searching.testSearch, Viewing.testAnswers — Home, Your turn and Search appear in that order. The tray announces waiting work and shows a dot across spaces. Tap again to return to the start.
- S11.2 · HomeTests.testWaitingAcrossSpacesAndRetry, Viewing.testAnswers — Show the oldest request first, including its sender, group, space and time. Open the exact entry in its space and return with Back.
- S11.3 · HomeTests.testAnswerHereSettlesAnOpenQuestion, HomeTests.testWaitingAcrossSpacesAndRetry, manual receipt check — Answer in place with the conversation controls. Both surfaces share a submission lock. A refusal permits retry. A receipt shows the submitted edits before folding away.
- S11.4 · Searching.testSearch, manual pull and failure checks — Refresh on pull and as Home changes. Only a successful empty read shows “Nothing on your plate.” Unsupported cards remain visible.
- S11.5 · HomeTests.testGroupMenuMovesOnlyThatGroup, HomeTests.testRefusedSilence, manual long press — A Home context menu pins groups only and toggles available notification settings. A refusal restores the row and reports the failure.
- S11.6 Returning from another space’s card shows that space on Home. Editing a mail in either place changes what Send submits in both.
- S11.7 Answers arriving ahead of a stale inbox stay closed. A receipt settles for 400 ms after its animation, then folds without covering the next card.
- S11.8 Consecutive menu actions save in order. A refusal stays on Home until dismissed, independently of load errors.
- S11.9 Only Your turn keeps an unsent protected field through scrolling. Leaving the page, removing the card or signing out clears it.

## S13a Language and appearance

- S13a.1 · testLanguage — Use the saved app language, then the build default, then the device language, then English. Russian works at startup. Traditional Chinese does not select Simplified Chinese.
- S13a.2 · testFrench — Settings offers English, Simplified Chinese and French in their own languages. A change updates visible text and VoiceOver immediately and survives relaunch.
- S13a.3 · testLanguage — The engine and Swift use the same English keys, named substitutions and English fallback. The bundle rejects missing French text and bare control labels.
- S13a.4 · testDays — Times, day names, dates, number and file size formatting follow the app language.
- S13a.5 · testFrench — System follows the phone. Light and Dark override it immediately. Choices are local to the device and survive sign-out.
- S13a.6 · testLanguage — Send a changed language to preferences/update. On Home send differing device time zone and language once per pair. A failed write leaves the local choice in effect.
- S13a.7 · Manual — On first use, iOS asks for camera, photo saving, microphone and speech access in the system-selected app language.
- S13a.8 · Manual — All four Expo languages read left to right, even on a right-to-left phone.
- Out · A visible jump-to-latest button can keep its previous spoken label until its state changes.
- Out · Switching languages can discard unsent edits to a proposed bot.

## S14a Connectors
- Settings links to Integrations and Custom apps for the selected space.
- Load, retry and refresh the catalog and accounts. Use local initials, never remote artwork.
- Expand installed apps, show featured apps with missing entries disabled, search and page through all apps, distinguishing empty and no matches.
- Add an app or another numbered account, open Safari and poll while active. Ignore repeat taps, reload pending accounts on cancel and cancel on exit, replacement, sign-out or space change.
- Show a timeout or refusal and allow pending accounts to finish after relaunch.
- Notify the last bot on success. Show connected and pending labels, rename, remove one or uninstall all with confirmation.
- Expand humanized tools and descriptions, including loading and empty states.
- Only a configurator can choose Composio, get credentials, save a protected key, skip, or open Executor setup on web.
- Load custom apps with endpoint host or command, OAuth state and switches for active owned bots.
- Derive an app from its URL, reuse duplicates, give new apps to all eligible bots.
- Request or retry a protected token, cancel and remove only a newly created pending app.
- Hand authorization to the web app, refresh on return, reconnect, disconnect or confirm deletion.
- Reuse an existing URL to replace a requested token by ID without resending the app configuration.
- Preserve other servers and tool restrictions when changing bot access.
- Show connection cards with description, authorization, waiting, error, connected or MCP hint. Notify the requesting bot after success.
- Keep authorizing while the card scrolls offscreen. Cancel on conversation close. Your turn lists only asks.
- ConnectorTests.testCatalog, testMcp, testCards, testDelayedCompletion, testResumePendingAccount and testSafari cover the engine and session boundaries. Live provider sign-in and refusal require a real service.

## S14b Connections and Models

- Show connected and featured providers first, expand the list and indicate when to reconnect.
- Sign in to Claude in the browser, submit a protected code, cancel or sign out.
- Open subscription sign-in over HTTPS, copy the device code or paste the callback, wait, cancel and retry.
- Connect or replace a protected key for the selected provider and model only.
- Probe a compatible server or enter an exact model ID and switch without replacing the connection.
- Set reasoning effort, context and output limits, image support and image count.
- Search connected models by name or provider and choose the space default or Auto.
- Keep a disconnected default readable but unavailable (ModelTests.testDisconnectedDefault).
- Under Auto assign Quick, Everyday and Complex independently, clear overrides and choose supported reasoning levels.
- Show the decision model only to the space owner. Setup remains on the web.
- Expo offers sign-out for Claude and disconnect for voice, no general model-key removal.

## S14b Voice and Usage

- In Connections distinguish speaking from transcription, connect or replace a voice key and disconnect it.
- Offer Connections when no voice account is available.
- List voices for the selected connected provider, save a voice and play a prepared sample when ready.
- Start at 30 days, change to 7 days or all time and clear stale figures even on failure.
- Show empty periods, input and output totals, run averages and compactions.
- Group by bots, models or categories, mark deleted bots and unrecorded categories.
- Tap any row to focus on it with the same period and the other dimensions (ModelTests.testUsageFocus).
- Expo displays token counts only, without currency or charts.
- ProviderTests.testSignIn and testExpiryAndCancel cover transient checks, submitted codes, cancellation and terminal reasons.
- ProviderTests.testBackDuringSave covers clearing a changed server’s key and completing a save after leaving.
- ProviderTests.testVoiceFailure and testSampleTransport cover switching after an unavailable voice list and previewing in the selected space.
- Keep the selected breakdown on Back. Show portraits for available bots. Decorative dots on non-bot rows are omitted in the native list.
- Provider names supplied by the server retain their original language.

## S15a A bot’s page

- S15a · testBotPage — Tap the name or portrait in an owned conversation, then go back to that conversation.
- S15a · Manual — Long press the conversation header or Home row for Bot settings. A group or a bot shared with you has no such action.
- S15a · Manual — Scroll up in a streaming conversation, open the bot and return to the same position.
- S15a · Manual — The portrait follows status while the page is active. Retry an initial failure and keep the last successful read during a network failure.
- S15a · testFailedEditSurvivesPollAndRetry — Save the trimmed name and title on blur. Polling preserves drafts and failed edits can be retried.
- S15a · Manual — Revert an empty name and enforce the name, title and description limits.
- S15a · testRemovalWhileEditing — The server reports an archived or removed bot as missing. Losing access closes the page.
- S15a · testLateSaveAfterSpaceChangeOrLogout — A save from an old space or session cannot change the new one.
- S15a · testBotPage and testSettings — Switch between Activity, Knowledge and Settings. Open the description from Settings.
- S15a · Manual — Save the description explicitly. Confirm clearing it or discarding a change.
- S15a · testBotPage — Show active runs first, followed by dated runs and creation events. Read a completed run’s report.
- S15a · testStopOnlyActiveHelpersAndRefreshReport — Stop active background tasks, leave routines running and refresh the result.
- S15a · Manual — Refresh active work, expand consecutive successes, request earlier entries and retry failed reads.
- S15a · Manual — Show waiting and failed runs, failure reasons, empty reports and a jump to the source message when available.
- S15a · Manual — A background task or archived bot offers no chat jump.
- S15a · testBotPage — List memory by path and date and open a document.
- S15a · testBotPage — Read team memory for shared bots and show retained team documents. Re-read memory before editing and close if the document disappeared.
- S15a · Manual — Save memory explicitly, confirm discarding a draft and keep it after failure.
- S15a · testBotPage — List folders before files, descend into a folder, read selectable text and return.
- S15a · Manual — Expand a root listing beyond five entries and collapse it again. Show a refusal when supplied. A binary file may return a server error with retry.
- S15a · Manual — Workspace text stays in the signed-in view. No file response enters the engine or a persistent cache.
- S15a · Manual — Add an open item, park, reopen, complete or remove it. Failed additions restore the text if no newer draft exists.
- S15a · Manual — Empty activity, memory, folders and open work have distinct empty states.
- S15a · Manual — Archive a non-primary bot and restore it from Settings.
- S15a · Manual — Cancel deletion, keep memories or delete them too. A primary bot offers neither archive nor delete.
- S15a · testFailedEditSurvivesPollAndRetry — Retain unsaved fields and errors for this session, finish on Return and cut input to the field limit.
- S15a · testNewSuccessKeepsGroupOpen — Keep expanded runs open across refreshes.
- S15a · testDeleteMemoryChoicesAndPrimaryGuard — Send the chosen memory flag and block primary deletion.
- S15a · Manual — Render reports with chat Markdown and open their source outside the report sheet.

## S14c Account and spaces

- Show read-only name and email and share the session photo between Home, Settings and the account.
- Refresh the photo on opening the account and every five minutes on Home. Fall back to initials.
- Choose a library image, crop square, resize to 128 pixels and reject unreadable or oversized results. Use JPEG because ImageIO cannot write WebP.
- Change or remove the photo across spaces. Forget it on sign-out.
- Change a password with current password, eight or more new characters and matching confirmation. Cancel or close on success and revoke other sessions.
- Require the current password and explicit confirmation to delete the account. Clear the session on success, allow retry on refusal.
- Switch spaces from Settings. Offer Rename only with permission, trim names and skip blank or unchanged values.
- Offer Delete on Home only for an authorized empty non-default space with a fallback. Confirm the named space, adopt the returned selection and refresh.
- testAccount covers replacement credentials, photo size, refusal and sign-out. testDeleteSpace covers selection when refresh fails. Management.testManage opens the profile, password and rename controls.

## S14c Computers

- Show available updates in Settings, retry a failed list and show empty, team and private computers with bots, status and control.
- Set or clear the browser proxy for the next start, rejecting credentials and invalid addresses.
- Queue all eligible updates and report skipped computers and reasons.
- Recover, update or confirm resetting to the saved workspace. Block maintenance during boot, control, use or an operation.
- Track accepted jobs across navigation, backgrounding and transient failures. Open their stages, continue in the background or dismiss results.
- Recover a failure or confirm that workers have stopped before releasing an interrupted computer.
- testRecovery covers a missed check and terminal failure. Management.testManage exercises reset cancellation and continuing recovery in the background.

## S14c Skills

- Load, retry, search by name and description, filter by reach or active bot, warn beyond 50 skills.
- Read a fresh skill, distinguish shared content and read-only files, and start new skills from Expo’s template.
- Validate Markdown, save edited or new content, retain failed drafts and confirm deletion.
- Import a file, change reach and seed specific agents from current visibility before toggling individual bots.
- testMaintenanceAndAccess covers proxy validation and specific agent selection. testSkillFailure covers a 2 MB skill and a refused edit. Management.testManage opens the editor.
- Out · Files over the contract’s 100,000 character write limit open read-only to avoid data loss.
- testLateUnauthorized and testLostPasswordReply — Ignore expiry of a replaced credential. On an uncertain password change, explain which password to try even after relaunch. Restore the previous warning on connection failure and clear it when a later request proves the session still works.
- testRemovedLastBot — Forget the last bot when a space disappears from the server.
- testSkillFailure and Management.testManage — Reopen or discard failed drafts from the list. Keep over-limit edits visible with Save disabled. A failed deletion does not create a draft.
- testReleaseAndImport — Immediately check released jobs and send imported bytes in the skill upload field.
- Management.testManage — Keep recovery progress clear of Back, the title, tabs and the composer with the keyboard open.

## S15b Bot settings

- S15b · testBotPage — Keep a refused memory draft and its warning editable, refresh the list and refuse the stale revision again.
- S15b · testBotPage — Discard, reopen the latest text and save against its revision.
- S15b · testSettings — Open Instructions, Description, Model, Voice and replies, Computer and Notifications in that order.
- S15b · Manual — Tap the portrait to pick a character by shape. Keep the picker open and mark the selection.
- S15b · Manual — Set an owned top-level personal bot as primary from its menu.
- S15b · Manual — Re-read long text on open, offer restoring a conflicting draft, count and limit input, confirm clear or discard and retry failures.
- S15b · Manual — Choose Team or Private only when idle. Show why the computer is unavailable.
- S15b · Manual — Switch notifications, reading aloud and short replies independently.
- S15b · Manual — Choose an account voice or inherit the default. Hide the picker without voices.
- S15b · Manual — Choose a connected model or inherit the default. Keep unavailable choices visible, open the required connection and refresh on return.
- S15b · testModelResetsEffortAndFailedChoiceSurvivesBack — Reset thinking with a model change and retry a rejected choice after Back.
- S15b · Manual — Offer only supported thinking levels and the model’s default.
- S15b · Manual — Show five skills first, switchable before managed. Open a skill and switch a user skill for this bot only.
- S15b · Manual — Edit writable skill text, validate it and confirm discarding or deleting.
- S15b · Manual — Share with other members or the whole space. Turning off everyone or the last person makes the bot private.
- S15b · Manual — Warn about files and browser sign-ins while shared. Offer only eligible skills, connected apps, assigned servers and existing declarations.
- S15b · Manual — Do not restore an audience changed elsewhere when changing an app.
- S15b · testWorkspaceAccessibilityChunks — Split large files into selectable accessibility elements without losing text.
- S15b · testChangingModelReplacesSlowRead — Only offer thinking levels for the saved model.
- S15b · testLostShareResponse — Recheck an uncertain share before showing switches.
- S15b · testVoiceFailureAfterBackAndNameInsertion — Preserve the end of full fields and retry refusals after Back.

## S14d Dated memories

- Search model offers each bot’s own model or a connected model when available. Keep the saved choice after a refused change (Writer.testSettings).
- Knowledge shows bot then team memories, each followed by its notes. Keep a shared bot’s empty team group and retained team notes.
- Show Nothing remembered yet for empty groups, never for a failed read. Retry records independently of notes.
- Show the full selectable text and local date. Open in chat goes to the message or chat, with an error for a missing chat.
- Only server-authorized rows offer Delete. Cancel keeps the memory. Confirm once and check uncertain results against a fresh list.
- Reopen a personal note from the server, edit and save with its original revision. Keep a refused draft until discarded.
- Editable bots open the space Skills library from Add. Share shows members’ inline photos or initials.

## S14e Account memory

- Settings opens Memory after Connections, independent of the selected space until sign-out.
- Show About you and each space, including Nothing yet for empty groups.
- Show three records or note paths per group. Show all expands just that group.
- Refresh on return and retry failed reads. Older servers show available personal and current-space memories.
- Open a record to read its full text, source name and local date. Close the sheet when a record has disappeared.
- Open in chat leaves Settings for the source space and message when available.
- Confirm permitted deletes. Back keeps pending rows hidden. Restore a refused row with its reason and reconcile lost replies.
- Re-read account notes before editing, close missing notes, confirm discard and save explicitly with account scope and revision.

## S15c Routines

- S15c · Writer — Open Activity by default or Settings by request, with Routines second and a failure indicator.
- S15c · Writer — See a count, next run, cadence, pause or failure, open a row separately from its switch and create from the empty or populated list.
- S15c · RoutineTests — Save name and instruction on blur, restore conflicting drafts and retry failed changes after Back.
- S15c · RoutineTests — Save active, inbound approval and notifications separately. Shared and archived bots are read-only.
- S15c · Writer — Create once from one form with defaults and the phone zone, then open the result.
- S15c · Writer — Choose a frequency, clock, interval or cron, arm a pending one-shot and refuse the last removal.
- S15c · Writer — Test once, inspect recent runs and confirm deletion. Show a missing routine after removal elsewhere.
- S15c · testDestinations — Open owned routines from search and creation events from Activity.
- S15c · Manual check — Offer available message providers, Git and webhook only off the primary bot. Confirm inbound removal.
- S15c · testInboundLifecycle, testChangingSpaceHidesInboundDetails and manual UI check — Read on opening, mask, reveal, copy and confirm rotation for a saved routine. Forget on background or dismissal.
- S15c · testRemovalTimeoutDoesNotRemoveNextSchedule — Reconcile an uncertain edit before retrying against the same schedule indices.
- S15c · testMissingBotKeepsGroup — Keep the group open if its routine’s bot disappeared.
- S15c · testOlderReadUsesNewerAnswer — Show the current list after overlapping reads.
- S15c · testRejectedApprovalRevertsAndRunErrorSurvivesRefresh — Revert refused approval changes and keep test failures beside Test run.

## S16a Creation and group settings

- S16a · Journey, Spaces — Empty Home says “Tap + to create a bot”.
- S16a · Creating — The trailing Create menu offers New bot, New group and New space in order. The old bot form has no Expo caller.
- S16a · CreationTests — Create a normalized team bot with notifications, open its thread and start onboarding. Prompt for focus only after start succeeds. Both failures are silent.
- S16a · CreationTests — Send once while busy. Check fresh IDs after a lost reply. Report uncertainty before another attempt.
- S16a · CreationTests — Keep requests in their original space. A switch cancels navigation and signing out clears drafts.
- S16a · Creating, CreationTests — Keep failed or unfinished forms across Back. Trim names, limit insertions and keep refusals beside the action.
- S16a · Manual — Create a named space on Return or Create space. Select it or report “Space created” if it cannot open.
- S16a · Creating, CreationTests — Name and describe a group, pick active bots including shared bots, optionally add other space members. Require one to six bots. Open the group with the first selected bot leading.
- S16a · Creating — Open Group settings from the Home context menu or the conversation title or gear.
- S16a · Creating, CreationTests — Members see the name, description, people and bots and can confirm leaving.
- S16a · CreationTests — Creators edit text and membership, including removing unavailable bots and former space members. Choose a lead only with multiple bots.
- S16a · CreationTests — Apply membership changes to the latest group without restoring departed people. Fall back to a remaining lead.
- S16a · CreationTests — Creators can archive or confirm deletion while keeping bots and solo chats. Losing the group closes its page and conversation.

## S16b Organize Home

- S16b · testOrganizeHome and manual checks — New section follows New space in Create and opens an empty editor.
- S16b · testOrganizeHome and manual checks — Hold an active space heading to edit a named section or open Organize.
- S16b · testOrganizeHome and manual checks — Hide Direct messages from its heading and show it again from a named heading.
- S16b · testOrganizeHome and manual checks — Hold an owned chat or group to choose a section or return to Direct messages or Other.
- S16b · testSectionDraftAfterLostReply — Create a section containing that chat in one save, rename its section or open Organize.
- S16b · testOrganizeHome and manual checks — Pick an object and save a trimmed section name of up to 60 UTF-16 units.
- S16b · testSectionDraftAfterLostReply — Confirm deletion and read back the chats and Direct messages position.
- S16b · testOrderAndHiddenDirect — Organize shows empty sections and hidden direct chats, excluding the primary bot.
- S16b · testOrganizeHome and manual checks — Drag a heading with its chats or move it up and down by menu or VoiceOver.
- S16b · testOrganizeHome and manual checks — Drag a chat between headings or pick its destination without dragging.
- S16b · testOrganizeHome and manual checks — Keep activity order inside each section and pinned groups above sections.
- S16b · testRefusedFiling and testQueuedFiling — Show a move immediately and reverse a refused move with a retry beside the row.
- S16b · testCombinedHome — Offer All spaces last in the pager and switcher only with multiple spaces.
- S16b · testSwitch — After switching from an empty space to All spaces, scroll through chats and tap Home to return to the top.
- S16b · testCombinedHome — Fold a space independently of its sections and show unread activity behind a fold.
- S16b · testOrganizeHome and manual checks — Keep the space name visible as its chats scroll.
- S16b · testCombinedHome — Remember All spaces and folds on this device. Opening a chat changes the active space.
- S16b · testFilingAfterSwitchAndLogout and manual check — Create in the active space and limit organizing to that space on All spaces.

- S16b · testOrganizeHome — Drag above a shared bot and show the refusal beside the restored chat on both screens.
- S16b · testOrderAndHiddenDirect — Recognize an order already saved. Ask for a new move when the section list changed.
- S16b · testQueuedSpaceHeader and testRefreshStartedBeforeFiling — Preserve the originating space and ignore stale placement during refresh.
- Out · SwiftUI list reordering exposes the drop only. A held heading cannot fold its children and show a count during the drag. The chats follow on drop.
## S17 Library

- Library sits between Your turn and Search. Tap it again to return to the shelves or their top.
- Show a filter only for multiple spaces. Remember it independently of Home and fall back to All spaces.
- Load each shown space on focus and pull. Keep its last good shelves if refresh fails.
- Show loading before the inbox arrives, an empty explanation for no objects and Retry for a failed space or the whole list.
- Keep space order, suppress duplicate artifacts and show section icons, names and counts over horizontal shelves.
- Preview nearby photos, document headings and CSV rows. Show two lines of name, then versions, bot or date.
- Long press to show the newest source message. The viewer can open the selected version’s message.
- Open the existing chat with its draft intact. Use the thread’s missing-message handling and report missing chats.
- Keep the opened pile across refresh. Switch between dated versions newest first, retry a failed download and share the displayed file.
- Pinch and double tap photos. Preview PDFs with Quick Look and offer Open for other files.
- Read Markdown and scroll CSV sideways in the Library and chat. Keep CSV cells literal and count rows beyond the first thousand.
- Expo allows web images in Markdown files, suppresses them in reports and uses the caller’s policy in chat.
- Widgets use static previews, a bounded pool of eight pages, live cards and full-screen pages with loading and failure states.
- S17 · testShelvesAndVersions — A failed space leaves the other 400 entries readable. A selected space cannot show another space’s results.
- S17 · testLibraryRefreshKeepsOpenVersion — Retry the selected ID after replacement or disappearance. Keep a draft in the source conversation.
- S17 · testLiteralRecords and testLargeCSV — Quotes, line breaks, missing fields, extra columns and broken quotes remain data. Keep the header and 1,000 data rows, as in Expo.
- S17 · testLibrary — Browse shelves, switch to an older version, open a table, chart and picture, jump from the card to its message and expand its chart.
- S17 · testLinks — Only ordinary bot Markdown and Markdown files opt into web images. Use an unauthenticated request and the existing image decoder. Reports, routine results, personal messages and quotes do not load images. Redirects require HTTPS and stop after four hops. Logout drops the memory cache.
- S17 · testQueue and testLongWidgetThread — At most eight pages across the app. A full-screen page takes priority. Release chat pages offscreen and at logout.
- S17 · testHostilePage and testBlockedProcess — No shared storage, popup or redirect. Ignore scripted clicks and bound inline height to 20,000 points with at most two measurements per second. A stalled page gives way to Retry after six seconds.
- S17 · testPreviewCannotConnect and testScriptOnlyPreview — A card cannot preconnect or execute widget code. An empty preview keeps the icon.
- S17 · testExpandedWidgetSurvivesIncomingRows and testZeroHeightAndNewFrame — The viewer outlives its row. A zero-height body stays alive. WebRTC is unavailable in the document and its frames.
- S17 · testBoundedCode — Lazy code chunks also split a single very long line. Selection stays within a chunk.
- S17 · Manual — Switch appearance, return from the background and try a non-web link. Library preview pages run no scripts. The shared widget kit draws charts from tables.
- S17 · Difference — File bytes stay outside the engine. Swift reads the first 4,000 bytes for a card and 256 KiB for a static widget. A preview neutralizes link hints and blocks network loads and page scripts. Generic files offer Open, Versions and Show in conversation before the share sheet.

## S19a Server

- S19a · testJourney — Choose a server before entering email and password.
- S19a · testServerSheet — Open Server from Settings and cancel without saving.
- S19a · testServerSheet — Show Client ID and a masked Client secret only when Cloudflare Access is on.
- S19a · testServerSheet — Use default server restores native’s empty address only while signed out.
- S19a · testAddresses — Allow local HTTP on loopback, .local, private IPv4. Carrier-grade NAT requires HTTPS under the native transport policy.
- S19a · testAddresses — Refuse userinfo, trailing dots, ambiguous IP spellings and invalid ports.
- S19a · testProbeLimits — Show Checking… while saving and require a successful Tangow health reply within eight seconds and 64 KiB.
- S19a · testAccessLifecycle — Distinguish missing and refused service tokens without following a login redirect.
- S19a · testAccessLifecycle — Leave the saved secret blank to keep it for the same client and origin.
- S19a · testAccessLifecycle — Sign out on a change of origin and keep the session on a same-server save.
- S19a · testAccessLifecycle — Remember the server and Access through relaunch and sign-out.
- S19a · testAccessPage — Require a team Access URL in HTML and reject generic pages without ending the session.
- S19a · testReadFailure — Retry an unreadable Keychain without overwriting it.
- S19a · testFailedCommit — Keep the signed-in session and address if secure storage refuses the change.
- S19a · testSwitchDuringRequests — Discard an old send, upload and stream after switching and revoke only on the previous server.

## S18a Writing

- S18a · Composing.testSlashBoundaries — A single line starting with / offers matching skills before localized settings actions, unless naming someone or dictating.
- S18a · Composing.testSlash — A skill pick fills the field and goes on its own line at send until its token is edited away.
- S18a · Replying.testSlashSettings — Settings actions clear the field and open chat settings, general settings or usage. Shared bots omit chat settings.
- S18a · Composing.testKeyboardContext — The focused keyboard gets recent finished words after opening and gives them up on blur. iOS controls suggestions and insertion.
- S18a · Composing.testWritingTools — Paste or finish the first link and wait for its server preview. Loading and failures stay silent.
- S18a · Composing.testRemovedPreview — Remove suppresses previews until the draft empties or leaves. A refused send restores that choice.
- S18a · Composing.testPreviewDuringLogout — Sending never waits for a preview. Signing out clears the words and keyboard context.
- Out · Device fallback for sites refusing the server requires a separate network adapter. JavaScriptCore lacks fetch and streams, and a DNS lookup before URLSession cannot bind the connection to the checked public address. Safe per-hop DNS, redirects, bounded streaming and the engine bridge exceed this slice’s 150-line limit.
- S18a · Composing.testRemoveSentCard — Hold a preview message to remove its card unless another person wrote it.
- S18a · GroupRows.testSharedHistory — Shared group history cannot be edited. People’s messages do not swipe.
- S18a · Composing.testWritingTools — Cancel keeps the edited words.
- S18a · Composing.testEditing — A failed rewind keeps the edit. A failed send after rewind keeps the draft without repeating the rewind.
- S18a · Replying.testSwipeReply — Drag bot narration right past the resisted threshold and release to reply.
- S18a · Composing.testSwipeExclusions — Leave edges, tables, code, images and files to their own gestures.
- S18a · Screen.testHomeWhileSearching — A partial search page offers no edit with an unknown removal count.
- S18a · Composing.testFileOnlyRetry — Cancel drops original files. A refused resend leaves them visible and removable.
- S18a · Composing.testLostRewind — A dimmed message cannot be answered. Recover a lost rewind receipt from the updated page.
- S18a · ThreadRows.testSecret — A secret question clears the keyboard conversation.

## S18b Reading a message

- Hold a message for reactions and Reply, then Edit and resend for eligible sent messages or Speak message for a bot's words (ReadingJourney.testRead, Talk.testReadMessage).
- Copy, Remove preview when available, Select text and Share follow. Selection freezes the words in a system text view above the conversation (ReadingJourney.testRead).
- Share hands just the clipboard text to the system. Files keep their own system preview and share action (manual share destination check).
- Unlike Expo, speech skips hidden agent steps. Routine results can also be spoken.
- A voice reads each prepared utterance with the speaker's bot ID. Missing voice settings explain how to enable playback (Talk.testReadMessage).
- Stop dismisses playback, including while waiting for the first utterance (Talk.testStopBeforeAudio).
- A new message, a sample, dictation, an audio interruption, leaving the page, changing space or signing out ends playback (manual audio check).
- Tap a table to read rows as records with column labels. Numbered rows use the next cell for their title. Long tables open beyond the bubble's rendering limit (ReadingJourney.testRead, Prose.testWholeTable).
- Tap a bot title for its page. Hold for settings, sharing, clearing, archiving or deletion with a choice about memories (ReadingJourney.testRead, manual lifecycle check).
- A shared title only offers clearing. Group titles open group settings (Talk.testSharedTitleAndGroup).
- Cancel the clear confirmation to keep the conversation (ReadingJourney.testRead).
- Confirm once to remove messages and stop work. A lost reply triggers a fresh read. A clear leaves search history, drops reply and edit targets and keeps the unsent words (Talk.testClearAfterLostReply).
- A refusal keeps messages and shows the reason. An unknown outcome keeps the chat visible and says that the clear could not be confirmed (Talk.testClearRefused, Talk.testClearOffline).
- A streamed clear takes precedence over a failed refresh. An older clear leaves the current reply alone (Talk.testStreamClearsDuringRead, Talk.testOlderClearKeepsReply).
- Long selection paragraphs are split for layout only. Selection and copy return the original characters (Prose.testSelectionAcrossParagraphs).
- Table previews show every parsed row, clamp wide cells to two lines and announce the body row count. A header alone has no action (ReadingJourney.testRead, manual VoiceOver check).
- Scroll through 500 messages with step and task data in the snapshot (Screen.testReadingScroll).
- Block coverage carried forward includes text, progress, ask, choice, app_connect, widget, image, file, link_preview, skill_source, meta, channel_message and handoff. Inline mentions use the author’s label or shared title and the thread’s icon artifact. Reasoning stays hidden. Bot proposals already use the decision editor.

### S18b Following work

- The title counts running tasks in a rotating ring. It shows 9+ above nine, speaks the full number and stays still under Reduce Motion (Following.testTaskReplacement, FollowingJourney.testFollowWork).
- Each task appears under the last message from its parent run. Replacement events remove ended tasks without changing other rows (Following.testTaskReplacement).
- Tap a task to open Activity. Shared chats show the label without a link. Group chats omit tasks (manual).
- Open a created helper from its card. Archived and deleted helpers explain what remains and have no link. Missing access leaves the current conversation intact (Following.testHelperStatusAndHistory, manual).
- Edit a proposed bot’s name and instructions, validate them and keep its remaining details read-only (Talk.testCreateBot).
- Tap an exchange to read the pair’s messages. Open the peer separately at its source when supplied. Agents without a bot thread have no link (FollowingJourney.testFollowWork).
- Approaching the top loads earlier exchanges once. A failed page offers a retry without moving the reader. Tabs preserve the loaded pages and position (FollowingJourney.testFollowWork). Names, times and address prefixes use shared grouping and formatting (Following.testHelperStatusAndHistory, manual).
- Routine titles follow the date and grouped failures include their reason. Both open a lazy run transcript. Risen cards and steps remain visible and other routines can be opened from a session (Following.testRisenContentAndNestedRun). Legacy routine_run cards use the stored recap, omitting failed digests (FollowingJourney.testFollowWork, Following.testRoutineCard).
- Debug mode defaults off and persists on the device. Changing it redraws live and search pages, including during a run (Following.testInspectWhileRunning).
- Activity lists chat replies, routine runs and background tasks together, whatever debug mode says (Following.testActivityPages).
- Steps announce their expansion state and use the current screen’s history even after a search. Expand a duration and step count to read call names, then open a call for its plain input and output. Older steps explain absent details. Closing debug mode removes them (FollowingJourney.testFollowWork, Following.testInspectWhileRunning).
- Safety limits for command and file data are 256 UTF-16 units per title and 16,384 per input or output. The disclosure lists at most 1,000 calls so it cannot allocate an unbounded number of native controls.
### Following work across pages
- Keep the first visible exchange in place on prepend, group across pages and open at the latest exchange with both bots named.
- Preserve step expansion while calls arrive. Keep reactions, the first signed author and search quotes on content.
- Each screen owns its next destination. Routine titles open transcripts without swallowing table actions.
- Show a routine failure reason, the originating session, and read-only helper and run transcripts. Only debug mode exposes nested calls.
- Align work with its message, animate the task arc unless motion is reduced and show exchange errors above a retry.

- Out · Legacy card, connect, skill_draft and mcp_approval blocks retain the unsupported fallback when no native decision is available.

## S19a Server refusals
- S19a · testExpiry and testExpiredFile — Only the route’s own expired-session response signs out. A proxy 401 leaves the session intact.
- S19a · testAccessTransports — Identify Access pages on calls, streams, downloads, voice and health. Suppress credentials echoed in errors.
- S19a · testLegacyOrigin — Restore the canonical address and existing space, folds and last bot.
- S19a · testPasswordDuringAccessChange — Retain new Access credentials while rotating a session.
- S19a · testChangedKeychain — Refuse a stale server save or sign-in and reject invalid stored Access values.
- S19a · Manual — Cancel during Checking… to stop the probe without saving.

## S20 First start
- FirstStart.testMailbox — Launch without a session on Welcome. Explicit sign-out goes to Sign in.
- FirstStart.testMailbox — Open Server in the corner and clear the old form when the destination changes.
- ServerTests.testPublicRequests — Keep Access headers and omit session credentials on public requests.
- ServerTests.testPublicRequests — Submit registration once and try signing in after a lost response.
- ServerTests.testRegistrationRefusals — Show closed registration, blocked or taken address and short password errors without echoing server input.
- FirstStart.testMailbox — Enter a name, email and new password. Use the email prefix for an empty name.
- FirstStart.testMailbox — With a null token, announce Check your email, resend once, show Sent for two seconds or change address.
- FirstStart.testMailbox — Use the existing password field on Sign in. Offer Forgot password only with enabled recovery and a reset URL.
- FirstStart.testMailbox — Request mail, show the same confirmation for any address and return to Sign in. Leave reset links to the browser.
- Manual — Play the shared clay beats only forward, or stills under Reduce Motion. Keep the action below fields while typing.
- FirstStart.testFirstConversation — Open the personal space when onboarding is due and resume after relaunch.
- Manual — Pick a provider and model, connect a key, subscription, Claude or custom server, cancel or retry.
- FirstStart.testFirstConversation — Offer a name and character only for the untouched primary bot with an empty thread.
- HomeTests.testRenamedDuringFirstChoice — Recheck before dressing. Leave an intervening rename alone and dismiss a removed bot.
- HomeTests.testRenamedDuringFirstChoice — Start before prompting for focus. Resume due server integrations after a restart.
- FirstStart.testFirstConversation — Open the primary chat when no setup is due.
- ProviderTests.testExpiryAndCancel — Cancel subscription sign-in or retry after expiration.
- Manual — Select a character by swiping or tapping. Follow its name until edited and fall back to it when blank.
- Manual — Hand off Composio credentials or open Executor on the web. Skip to Home or continue to integrations.
- S20 · Restore the first name and character snapshot and respect either change elsewhere, including across restart. Reconcile a lost edit before retrying.
- S20 · Distinguish offline and clear refusals from lost registration replies. Open verification on unverified login and localize invalid email, long password, rate limits and suspension.
- S20 · Open once per primary bot until setup clears. Skip a failed read or retry, and hold registration above Home until the first result.
- S20 · Keep the auth step and draft across Server edits, ignore old recovery answers and clear checkpoints on logout.
- S20 · Prefer the deployment model, label ChatGPT, switch from pending login to a key, preserve refused keys and recheck an uncertain connection.
- S20 · Continue without saving integrations returns Home. Announce connecting, group discovery controls inside fields and reserve three picker title lines.
- S20 · A bot that slides away stays drawn: a picture just shown is drawn again at once (HomeTests.testClayStays), and the neighbors are ready before a swipe.
- S20 · Decode only visible clay at display size. Keep the account prompt and link together.

## S19b Live computer

- S19b · testSharedTitleAndGroup and manual — Open from an owned bot’s header or title menu. Groups keep settings and shared bots keep Clear.
- S19b · testComputerRequests and manual — Show the computer card’s text and state. Open only the latest live request for this person, including a group speaker or shared bot. Name the other person when waiting on them.
- S19b · Manual — Your turn opens the requesting conversation at its entry.
- S19b · testLateBootAndOwnershipChange and manual — Boot once on arrival unless asleep or starting. Open to wake. Show stopped, asleep, starting, running, busy and boot failure.
- S19b · testDesktop and manual — Tap the read-only preview to watch full screen. Closing the window keeps control.
- S19b · testDocumentClockAndFlood and manual — Show connecting, reconnecting and failure with retry. Renew a changed or expiring screen and check again on return.
- S19b · testDesktop and manual — Allow touch and keyboard only while connected in the full window with control.
- S19b · testLostControlReplies and manual — Take control unless busy, on shared bots only when requested. Release or answer Skip or I’m done.
- S19b · testSwitchWhileHoldingRequestedControl and manual — Switch Team or Private after releasing control, skipping a pending request. Shared bots have no picker.
- S19b · Manual — Keep a running computer awake while visible. Forget its screen on exit, space change or sign-out.
- S19b · Manual — Open available updates in Computer settings and follow update and recovery stages, including interrupted jobs.
- S19b · testBoundary — Refuse public HTTP and navigation outside the screen directory. Only the server origin can receive Access headers. Never send the app token.

## S21 Share a web link
- S21 · testLinks — Take one HTTP(S) URL and a bounded plain title from the host. Leave previews to the server.
- S21 · testMigration — Keep the installed session through an update and an interrupted Keychain move.
- S21 · testShare — Offer active bots and groups by recency, with space names across spaces.
- S21 · Simulator — Search names in To, show the selected avatar or group glyph and checkmark.
- S21 · testShare — Send the trimmed note, blank line and link, or just the link, to the chosen space.
- S21 · testShare — Keep the draft and nonce after a lost reply. Ignore a second tap.
- S21 · testShare — Cancel a pending send without opening the app. Ignore suggestions from another session or server.
- S21 · testShareRefusals — Show loading, empty, signed-out, Access and failure notices. Retry a read without discarding the note.
- S21 · testShareRefusals — Keep the app signed in after a refusal, including an expired session the app must handle itself.
- S21 · Device — Suggest successful conversations and use the last destination only without a tapped suggestion.
- S21 · testPrivateSession — Keep signing in and out with the original session when sharing is unavailable.
- S21 · testInterruptedMigration — Preserve an unverified original and retry failed cleanup without losing access.
- S21 · testForgetSuggestions — Forget suggestions at sign-out and on server change.
- S21 · testReceiptAndDonation — Honor a receipt after session loss. Remove late suggestions and exclude message content.

## S22a Conversation actions

- Talk.testChannelProposal — Decline a channel proposal with the same actions as in Expo.
- Writer.testChannelAndReconnect — Show the channel’s space, name, section, bots and brief. Approve, then open the new group in its own space even before the next roster arrives.
- Writer.testChannelAndReconnect — After visiting another space, reconnect in the draft’s own space and offer retry on return.
- Talk.testRetryDraft — Offer reconnection again after another failed retry.
- Talk.testChannelProposal — Report an unavailable destination on the card, including from Your turn.
- Talk.testReplaceEditedMail — Keep edits after refusal or a lost response and omit them if the draft was decided during upload.
- Talk.testMailAtUploadCompletion, testAskedAgainDuringUpload — Send the latest correction after upload, including a reissued draft. A retry keeps its nonce, so the server applies it once, and carries the correction on screen.
- Talk.testQuietRefresh — While following the latest page, check for missed events after 5 seconds of work or 30 seconds at rest. A failure leaves the page alone. Skip a tick when the supplied visibility check fails.
- Talk.testQuietReadYieldsToForegroundWork — Skip refresh during foreground reads, history loads and sends, and while showing a jump result.
- Manual — Background the app, switch tabs or scroll away from the latest page and check that quiet reads stop.
- Writer.testBotPage — Open the instructions editor from an owned bot’s creation event when it has no instructions yet.
- SearchTests.testDestinations — Keep authorized hits absent from the roster. Search can see a newly created chat before Home refreshes and groups absent from the active list.
- Writer.testChannelAndReconnect — Show the installed version and build below Sign out.

## S23 Nightly review

- Request separate Memory review and Memory search categories in Usage (ModelJourney.testSettings).
- Keep the switch after an offline refusal. Show an error and Retry when a lost reply cannot be checked. Keep model failures in the picker and allow another selection (MemoryTests.testOfflineNightChanges).
- Ignore stale replies and skip refreshes during a switch save or restore (MemoryTests.testNightOverlappingReads and MemoryTests.testRestoreOverlappingReads).
- Keep Removed open after closing a note (Writer.testSettings).
- Hide At night on older servers. Show Review every night above Search model on supported accounts.
- Show the pending switch value, reconcile a lost reply and retry a refused change (MemoryTests.testNight).
- Show Reviewing now while running. Refresh every five seconds only while visible, through transient failures.
- Show the last successful review in the account time zone, or Last review failed and Retry (Writer.testSettings).
- Offer Model only when enabled. Pick a connected model or Each bot’s own independently of Search model (Writer.testSettings).
- Only owners on supported servers see Removed after bot notes. A failed read leaves active memories and notes available (MemoryTests.testRestore).
- Fold removed memories by default, show the count, expand to selectable text, date and Restore. Suppress the empty hint when only removed rows remain (Writer.testSettings).
- Restore once, refresh both lists, reconcile lost replies and show refusals beside the row (MemoryTests.testRestore).
- Confirm deletion from the memory sheet or inline for team records.

## S22b Native presentation

- Composing.testLongDraft — Keep the caret, highlighting, selection, accented letters, marked text and undo through a long paste and further typing.
- ThreadRows.testMentionLabel — Use the shared link lookup and label rules. Preserve the link target and authored label.
- Manual — Inspect the Writer.testChannelAndReconnect screenshots for the group photo and inline links with an artifact icon or a link glyph. Icons come from thread artifacts only.
- Screen.testAppIcon — Use Expo’s shared icon artwork as the primary icon. Check light, dark and tinted renditions in the built asset catalog.
- Screen.testFace — Live portraits glance at rest, read while working and stop moving with Reduce Motion. Use shared expression cycles and tremor strength.
- Screen.testFace and testBackgroundPortrait — Pause off screen, preserve the animations when reattached and stop in the background.
- Screen.testProfiles — Cache distinct photos separately, reject oversized data and clear portraits when the session closes.

## S24 Apps read at night

- Show Apps after Model only during nightly review with connected apps. Count enabled apps or show All (Writer.testSettings).
- Group by space in server order, heading only for multiple spaces. Show account names and announce the app, account and optional space (Writer.testSettings).
- Keep a pending switch across Back, undo refusals and check lost replies before reporting failure (MemoryTests.testNightApps).
- Below About, fold nonempty findings with their count, full text, distinct app names and first date (Writer.testSettings).
- Save to memory refreshes About. Confirm Delete. Recheck a finding handled elsewhere and keep known rows on refresh failure (MemoryTests.testFindings, Writer.testSettings).
- Older servers omit missing lists. Load apps, findings and memories independently and reset on sign-out (MemoryTests.testOlderNightRoutes, MemoryTests.testNightApps, MemoryTests.testFindings).
- In Memory detail and Knowledge, name the source apps without a chat action (MemoryTests.testAppOrigin, Writer.testSettings).
- Keep Retry on the open Apps page after an uncertain save, show the error if the old value returns and close when the last app disappears (Writer.testSettings).
- Ignore snapshots from before a write, refresh findings after a switch and refresh About when a later read confirms a finding disappeared (MemoryTests.testLateNightReads, MemoryTests.testNightApps, MemoryTests.testFindings).

## S26 Add and correct memories

- Add in each About header opens an empty sheet with the keyboard up (Writer.testSettings).
- Send null for About you, the group’s space for a space, and only the old ID and trimmed text for a correction (MemoryTests.testMemoryWrites).
- After a lost Add reply, check the group for the same text and correct the recovered ID if the draft changed (MemoryTests.testLostAddAndFailedRead).
- Replay a lost correction with the same text to recover its replacement ID before another edit or Delete (MemoryTests.testLostCorrection).
- Open records from Settings or Knowledge in the note sheet. Read again, offer Retry on failure and close if gone. Team records stay inline.
- Show the origin and local date below the editor. Open in chat goes to the source when present (Writer.testSettings).
- Disable Save for blank or unchanged records and block dismissal and further writes while saving.
- A conflict keeps the draft, shows the server’s sentence and disables Save and Delete (Writer.testSettings).
- Other failures, including missing save support, keep the draft and allow another attempt.
- Cancel, swipe down and Open in chat ask before discarding changes. Keep editing stays in the sheet.
- Confirm authorized deletes. Honor acceptance or refusal even when list refresh fails. Check the list only for an unknown result (MemoryTests.testDeleteOutcomeIgnoresListFailure).
- If Delete and its follow-up read both lose their replies, accept a missing record on retry of the same ID. Refresh refused team rows and clear resolved warnings (MemoryTests.testDeleteOutcomeIgnoresListFailure).
- Archived bots allow reading and opening sources, with no Save, Delete or Removed list.
- Refresh the list on return and close the sheet on sign-out.
- A finding still present after a missing-resource response shows the failure for the attempted action (MemoryTests.testFindings).

## S28 Share photos and text

- S28.1 Photos, plain text and web links open the same recipient and note sheet.
- S28.2 Preview a few lines but send all the text between note and link, separated by blank lines.
- S28.3 Keep a page title on the tile, include a caption once and avoid repeating a link in the text.
- S28.4 Prepare one photo at a time from mapped files or in-memory images with the chat’s formats, names and conversion, keeping only previews and temporary results.
- S28.5 Encode only oriented pixels as JPEG for Share. Chat picks stay unchanged.
- S28.6 Show pending photos as loading and wait for every one before enabling Send.
- S28.7 Show the count limit once and identify oversized, unreadable and unsupported items. Remove any tile without losing the destination, note or other photos.
- S28.8 Upload in order to the chosen chat, checking the session before each request, then send one message.
- S28.9 Reuse uploads per destination. After an uncertain send only retry the same draft and nonce, or cancel.
- S28.10 Removing a pending photo cancels its load. Cancel stops preparation or upload. Cancel and completion discard temporary results.
## S29 · Activity run details

- Writer.testSettings — Open a run from Activity, including a running task. Stop remains a separate button.
- Manual — Routine Activity uses the same report. Waiting runs still open. Background tasks omit the chat link. Conversation helper transcripts stay separate.
- Following.testRunFacts and testRoutedRunAtLogLimit — Fold the recorded model, finished duration and nonzero step count. Omit the line if this run has no start.
- Writer.testSettings — Expand for model, effort, recorded routing choices, trigger, token counts, start time and run ID. Open calls without debug mode.
- Manual — Select fact values. Show input and output or the existing explanation for calls without recorded details.
- Writer.testSettings — Read result and facts independently, keep either success and offer one retry for both failures. A running run without text has no empty-report message.

## S30 Channel memory

- Show Memory after members and settings, before Leave or Archive, for members and creators (Creating.testCreationAndRoles).
- Load on opening and after the editor closes. Show progress, Retry on failure, Nothing yet when empty, and Show all beyond three rows.
- Add or reopen a fresh record with origin and date, without a source link, history or export. Confirm discarding edits and deleting an authorized record.
- Scope reads, adds, corrections, recovery and deletes to the channel. Hide personal results from older servers. Their strict save rejects the channel input and the draft stays open (CreationTests.testChannelMemory).
- Keep drafts on refusal, block a conflicting correction and reconcile a lost reply in the same channel (CreationTests.testChannelMemory).
- Keep rows and Add with Retry after a network or server failure. Clear channel rows on refusal. Channel deletion leaves personal memory intact (CreationTests.testChannelMemory).
- Drop the channel and editor when access, space or session changes.

## S31 Private primary bots

- Set a private bot as primary immediately, including when an older server omits the sharing flag.
- Ask before removing access for a shared bot or after a sharing conflict. Cancel sends nothing (ReadingJourney.testRead).
- Send consent only on confirmation and retain it on Retry. Check the current primary after a lost reply (BotSettingsTests.testPrimaryConsent).
- Hide Share on the bot page and conversation menu for a private primary bot.
- A shared primary bot offers only Stop sharing. Close after it becomes private and refresh Home and both menus (ReadingJourney.testRead).
- Keep confirmed promotion and Stop sharing retryable after a server failure, even when Home already shows the change. Repeat the write to finish releasing screen control (Talk.testPrimaryRelease, ReadingJourney.testRead).
- Stop sharing removes the current audience even if someone changed it after opening the sheet. Ordinary switches stay enabled across Home refreshes (ReadingJourney.testRead).
- Offer Clear conversation on editable bot pages after Share and Set as primary bot when present. Confirm with the conversation’s alert (ReadingJourney.testRead).
- Show a refused clear even when the chat was never opened, and never an older run’s error after a successful one (Talk.testClearBeforeReading, ReadingJourney.testRead).
- After a lost Stop sharing reply, report success only when the bot is private (Talk.testStopSharingChangedAudience).
