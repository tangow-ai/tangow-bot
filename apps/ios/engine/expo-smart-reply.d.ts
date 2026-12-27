declare module "expo-smart-reply" {
  export function smartReplyConversation(
    rows: readonly import("@tangow/core").ThreadRow[],
    options: {
      threadId: string;
      viewerUserId?: string;
      viewerName?: string;
      creatorId?: string;
      botName: (id: string) => string | undefined;
      personName: (id: string) => string | undefined;
    },
  ): unknown;
}
