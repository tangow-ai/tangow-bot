import type { ConnectorRoute } from "@tangow/adapter-kit";
import { ASK_DRAFT_ADDRESS_MAX_LENGTH } from "@tangow/contracts";
import { LINE_BREAKS } from "@tangow/core";

// Only the leading fields of a person record can identify someone. A title or status
// can contain arbitrary text, including lines that look like another person's details.
const SEARCH_USER = /^Name: (.*?)\nUser ID: ([UW][A-Z0-9]+)\nTitle: /s;
const PROFILE =
  /^User ID: ([UW][A-Z0-9]+)\nUsername: [^\n]*\nDisplay Name: [^\n]*\nReal Name: (.*?)\nPronouns: /s;

function key(route: ConnectorRoute, id: string) {
  return JSON.stringify([route.resourceId, route.resourceRevision, id]);
}

/** One attempt's Slack MCP lookups. A conflicting or unusable name stays unknown. */
export class SlackDraftRecipients {
  private readonly names = new Map<string, string | undefined>();

  name(route: ConnectorRoute, id: string) {
    return this.names.get(key(route, id));
  }

  private remember(route: ConnectorRoute, id: string, raw: string) {
    const name = raw.trim();
    const entry = key(route, id);
    const valid =
      name && raw.length <= ASK_DRAFT_ADDRESS_MAX_LENGTH && raw.search(LINE_BREAKS) === -1;
    const consistent = !this.names.has(entry) || this.names.get(entry) === name;
    this.names.set(entry, valid && consistent ? name : undefined);
  }

  record(route: ConnectorRoute, args: Record<string, unknown>, data: unknown) {
    const search = route.toolName === "slack_search_users";
    if (!search && route.toolName !== "slack_read_user_profile") return;
    // Slack repeats the query above its results, where extra lines could pass for a person.
    if (search && String(args.query).search(LINE_BREAKS) !== -1) return;
    if (!data || typeof data !== "object" || !("content" in data) || !Array.isArray(data.content))
      return;
    for (const part of data.content) {
      if (part?.type !== "text" || typeof part.text !== "string") continue;
      let text: unknown;
      try {
        text = JSON.parse(part.text)?.[search ? "results" : "result"];
      } catch {
        continue;
      }
      if (typeof text !== "string") continue;
      if (search) {
        const [header, ...users] = text.split(/^### Result \d+ of \d+\n/m);
        const count = header?.match(/(?:^|\n)## Users \((\d+) results\)\n$/);
        if (!count || users.length !== Number(count[1])) continue;
        for (const user of users) {
          const match = SEARCH_USER.exec(user);
          if (match) this.remember(route, match[2]!, match[1]!);
        }
      } else {
        const match = PROFILE.exec(text);
        if (match) this.remember(route, match[1]!, match[2]!);
      }
    }
  }
}
