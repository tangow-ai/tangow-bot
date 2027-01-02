# Saved credentials

Ask a bot to connect an API using a key or password. It calls `request_secret` with a reference name and an HTTPS service origin. The protected card shows that origin before you save. Web, Electron and mobile use the same backend; the value is cleared from the input when submission starts and is omitted from messages, events and model input.

For example, the bot can request:

```json
{
  "label": "API key",
  "purpose": "api_key",
  "credential": {
    "name": "example_api",
    "origin": "https://api.example.test",
    "auth": { "type": "bearer" }
  }
}
```

Postgres stores the sealed value in `bot_secrets`. Production Compose seals it through OpenBao. Local deployments use `ENCRYPTION_KEY` with record-bound authentication. Only the run's user can submit a reusable credential. It belongs to that user in that space and initially only the bot that asked for it can use it. It survives later runs and the deletion of that bot, and is deleted with its owner or space. Settings > Vault on web, desktop and mobile lists these credentials by name and site, adds one, replaces a value and deletes one; a saved value is never shown again. Names, destinations and authentication configuration are metadata; `list_secrets` returns those fields without values. No hosted credential service or prebuilt connector is required.

## Choosing bots

In Settings > Vault, only your primary bot is selected when you add a key yourself. The selection starts empty if your primary bot is in another space or you have no primary bot. You can choose your active bots in this space or select **All bots**. **All bots** includes bots of people you share the key with when the sharing rule below allows those bots. An empty selection makes the key unavailable to every bot. Only the key's owner can change this choice. Replacing the value preserves the choice. Deleting a selected bot removes it from the list without widening access.

When upgrading from per-bot keys, each key stays limited to its original bot. Keys that already had no originating bot on a Vault preview installation migrate to **All bots**, including keys whose original bot had already been deleted there. Duplicate names in one person's space may get a suffix such as `github_2`. Stored instructions, skills and routines that refer to an old name are not rewritten. Use `list_secrets` on the intended bot to find the current name and update those references.

## Sharing a key

Only a key's owner chooses who can use it: in Settings > Vault (people of the space, or everyone in the space) or in a bot's share sheet (the owner's keys that bot can use, shared with the bot's audience by ticking each one). Sharing a bot never shares a key by itself. People see the keys shared with them under "Shared with you", read-only and without values.

One rule decides which saved keys a run may list or use, evaluated on every call (`usableSecretsWhere` in `packages/adapters/src/bot-secrets.ts`). A key is usable by a run on a bot, all in the run's space, when the key allows the bot and either:

- the run's user, the bot's owner and the key's owner are the same person; or
- the run's user and the bot's owner are members of the space, the key's owner is a member who can see the bot, and the run's user and the bot's owner are each the key's owner, a person the key is shared with, or, when the key is shared with the whole space, any member.

"Members" are the space's owners and members; any other role added later is excluded. Leaving the space removes the shares made to that person at once. When a key's owner leaves, the key stops serving others; if they rejoin, the shares they made apply again. Shared with the whole space, a key also serves people who join later, for as long as they are members, until the owner turns it off.

Sharing also applies to webhook, routine and steered runs that fit the rule. With **All bots**, a recipient's own bots can use the key if its owner can see those bots. Requests always go to the key's saved origin. A name resolves to the run user's own key first, then to the oldest usable key with that name. A key that does not exist, is private, or is outside the rule gets the same answer, which names no owner. Saving a key with `request_secret` stays limited to the bot's owner.

The bot uses `secret_request` to ask the backend to decrypt and inject the credential:

```json
{
  "name": "example_api",
  "url": "https://api.example.test/v1/items",
  "method": "GET"
}
```

Authentication supports Bearer tokens, a named header (`{"type":"header","name":"X-Api-Key"}`), and Basic authentication (`{"type":"basic","username":"api-user"}`). Basic uses the protected value as the password. Requests can send JSON, form-encoded or plain text bodies. The saved origin must match exactly, including port. Redirects and unsafe network destinations are rejected through the shared remote-request policy. Requests follow the existing action approval rules, have a 30-second deadline and a 1 MB response limit, and return at most 20,000 characters of redacted response content without response headers.

Calling `request_secret` again with the same name and configuration returns the saved reference if the bot is allowed to use it. Add `"replace": true` to show another protected card and replace its value. If the bot is excluded, it can check `list_secrets`, use a different name, or ask the owner to allow it in Settings > Vault. Deleting a credential in Settings > Vault prevents future use; an already-started request may finish. Changing an API key’s origin or authentication configuration requires entering the key value again. Each user can save up to 100 credentials per space, with values limited to 16,384 characters.

The model has no tool for reading these values, and the backend removes direct and common encoded echoes from API responses. The approved service still receives the credential: redaction cannot defend against a malicious service deliberately transforming it. Choose a service you trust and use appropriately scoped credentials.

This boundary supports authenticated HTTP requests. Injecting credentials into arbitrary AI-controlled shell commands, files or environment variables would let those commands read them, so those paths are not exposed. APIs needing request signing, OAuth refresh, multiple credentials or custom protocols should use a connector adapter. Existing `request_secret` calls with a `connectionId` retain their one-use connector-code flow. For credentials that a shell command needs to read, see [environment secrets](computer-runtime.md#developer-tooling).

## Website logins

A website login stores a sealed password, an optional username, and up to five distinct HTTPS origins, including their ports. The server can generate the login name from its primary site. Adding a second account on the same site gives it a separate name. Choose the bots allowed to use the login. A new login with no bots selected is available to no bots. Logins are private to the owner.

The owner can edit the username and instructions without entering the password again. Adding, removing or changing a site requires entering the password again. The saved password is never shown. The item keeps its type until it is deleted.

API keys and logins can include up to 500 characters of instructions. A bot can read instructions for its run user's own credentials through `list_secrets`. Shared credentials omit instructions from bot results and the recipient's Vault. Keep sensitive information out of this field. The Vault rejects instructions containing the credential value.

### Vault API

- `vault.put` takes `{ name?, origin, otherOrigins?, auth, value, instructions?, bots?, createOnly? }` and returns the saved destination, including its name. Only a login can omit `name`. For a new API key, omitting `bots` selects your primary bot if it is active in this space, or leaves the selection empty. With `createOnly: true`, an existing name returns `CONFLICT`. Otherwise, supplying an existing name with the same destination replaces its value and preserves bots and instructions.
- `vault.update` takes `{ name, origin, otherOrigins?, auth, value?, instructions? }` and returns `{ ok: true }`. Send the complete destination and authentication configuration. Omitting `otherOrigins` means an empty list. Omitting `auth.username` clears the username for a login. Omit `instructions` to keep them or pass `null` to clear them. For an API key, changing the origin or authentication configuration requires `value`. For a login, changing the sites requires `value`.
- `vault.list` includes `otherOrigins` and `instructions` on entries in `mine`. API keys use a single origin. `vault.setBots` controls access separately.

On a login page, the bot checks `list_secrets` for the site, gets field refs from `browser_snapshot`, and calls `sign_in` with the saved name, the password field ref, and optionally the username field ref. For a login split across two pages, the username-only page uses the ordinary browser tools. The bot fills saved logins without an approval prompt by default. An explicit approval rule still applies. The bot can then submit the form.

A login is usable only on its owner's bot, in a run started by their message or a trusted routine, without input from any third party during the run. A Tangow channel is eligible when its only person is the owner. Webhooks, external contacts and runs delegated by another bot cannot use logins.

A background computer-use helper can use the Vault entries its parent could use at launch. Outside input to either run revokes that access, even if the parent has already finished. The parent can answer the helper's `ask_parent` question without ending that access. Any bot reply in the conversation ends it unless a new message from you started it directly, and so does any report from a helper that another run started. A helper's report can wake its parent. A new helper needs a new message from you before it can use the Vault. Synchronous and unprofiled helpers cannot use saved logins, cards or contacts. `request_secret` and `secret_request` still serve API credentials.

The live browser checks each saved origin against the top-level page and password input. The backend opens the vault value only after a check succeeds and asks the browser to fill on that same origin. The browser rechecks the origin and fields in the fill evaluation. The browser's password manager is disabled. The bot asks for takeover if there is no usable login, the page fails the checks, or the computer image is too old. An interrupted fill has an uncertain outcome. The bot inspects the page before trying again.

The bot's computer receives the password to fill the page. A site can run its own scripts or submit the form to a different origin. A bot steered by page content could read a filled password from its computer, and a password left visible in the page can be read by a later run. A browser session on a shared computer can outlive the run and benefit other bots. Revoking vault access or deleting an entry does not close an open session. Remove saved logins before downgrading to a version that predates this credential type.


## Private cards and contact details

Add a card or contact in **Settings → Vault → Add**. Use **Cards** and **Contacts** to filter the list. Search by label or by the last four digits of a card. You can edit or remove your entries from their detail view.

Contacts require a full name. Add a structured address, up to five phones and five emails, an optional label, and instructions. A card can link to one of your saved contacts for billing. Removing that contact clears the link from any cards that use it.

Tangow seals card numbers and contact details with the Vault secret store. Display labels, instructions, billing links, bot selections and a card’s last four digits are stored separately. Card details show the last four digits. Leave the card number blank in Edit to keep it. Tangow seals the security code with the card number and never shows the saved code. Leave the security code blank to keep it, or enter it again when changing the card number. Keep the card security code out of instructions.

In a private conversation with your own bot, `list_secrets` shows only cards and contacts allowed for that bot in the current space. Channels cannot use them. Trusted routines set up in a private conversation can also use those entries. A card's billing contact ID appears only when the bot can use that contact too.

Bots can use `read_contact` to read one allowed contact and fill a form. Contact fields pass through the model and can remain in run history, traces and your personal memory. Only runs allowed to read saved contacts can search past `read_contact` results. Contact details the bot copies into a reply remain visible in the conversation.

For a purchase you request, an allowed bot can fill a saved card on the intended HTTPS checkout, including embedded payment forms. The number, expiry and security code go directly to the page. The run records the last four digits. A card field can pass the visibility check while another element covers it, and run activity shows the exact sites that received the card. Tangow notifies you after a card fill in a routine, and routines can make purchases while you're away. Your space's approval rules for tools still apply.

A deceptive checkout can collect the card. Allow only bots you trust and prefer a virtual card or one with a spending limit. After a fill, a screenshot of the bot's computer can show the number to the model. The number is masked in text. Browser results mask a field value that exactly matches the security code used in the current run attempt. The expiry, security code in free text, and image pixels remain visible.
