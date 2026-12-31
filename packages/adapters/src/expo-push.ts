import { setTimeout as delay } from "node:timers/promises";
import type {
  AdapterContext,
  NotificationMessage,
  NotificationProvider,
} from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import { combineSignals } from "./connector-safety.js";
import { readBodyCapped, withAbort } from "./web-ssrf.js";

const EXPO_PUSH_TIMEOUT_MS = 15_000;
export const MAX_EXPO_PUSH_RESPONSE_BYTES = 64 * 1024;

type ExpoResponse = {
  errors?: unknown[];
  data?: ExpoTicket | ExpoTicket[];
};

type ExpoTicket = { status?: string; details?: { error?: string } };

export class ExpoPushProvider implements NotificationProvider {
  constructor(private readonly prisma: PrismaClient) {}

  describe() {
    return {
      id: "expo-push",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { push: true, email: false },
    };
  }

  async send(message: NotificationMessage, context: AdapterContext): Promise<void> {
    const registrations = await this.prisma.pushRegistration.findMany({
      where: { userId: context.userId },
      select: { id: true, token: true },
    });
    const results = await Promise.allSettled(
      registrations.map(({ id, token }) => this.sendToDevice(message, context, id, token)),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }

  private async sendToDevice(
    message: NotificationMessage,
    context: AdapterContext,
    id: number,
    token: string,
  ) {
    const signal = combineSignals(context.signal, AbortSignal.timeout(EXPO_PUSH_TIMEOUT_MS));
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetch("https://exp.host/--/api/v2/push/send", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            to: token,
            title: message.title,
            subtitle: message.subtitle,
            body: message.body,
            collapseId: message.threadId,
            tag: message.threadId,
            badge: message.badge,
            mutableContent: message.avatar ? true : undefined,
            data: {
              kind: message.kind,
              spaceId: context.spaceId,
              botId: message.botId,
              groupId: message.groupId,
              threadId: message.threadId,
              avatarCharacter: message.avatar?.character,
              avatarColor: message.avatar?.color,
              avatarShape: message.avatar?.shape,
            },
          }),
          signal,
        });
      } catch {
        throw new Error("Expo push request failed.");
      }
      const body = (await readExpoPushBody(response, signal)) as ExpoResponse | undefined;
      // Only a definite refusal is safe to retry. A timeout may already have delivered.
      if (response.status === 429 && attempt === 0) {
        await delay(1000, undefined, { signal });
        const current = await this.prisma.pushRegistration.findUnique({
          where: { id },
          select: { id: true },
        });
        if (!current) return;
        continue;
      }
      if (!response.ok) throw new Error(`Expo push failed (${response.status}).`);
      if (body?.errors?.length) throw new Error("Expo push rejected the request.");
      const ticket = Array.isArray(body?.data) ? body.data[0] : body?.data;
      if (ticket?.status === "ok") return;
      if (ticket?.status !== "error") throw new Error("Expo push returned an invalid response.");
      // Never forward free-form provider errors: they can repeat the address.
      if (ticket.details?.error === "DeviceNotRegistered") {
        await this.prisma.pushRegistration.deleteMany({ where: { id } });
        throw new Error("DeviceNotRegistered");
      }
      if (ticket.details?.error === "InvalidCredentials") throw new Error("InvalidCredentials");
      throw new Error("Expo push rejected the notification.");
    }
  }
}

async function readExpoPushBody(response: Response, signal: AbortSignal): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_EXPO_PUSH_RESPONSE_BYTES) {
    const cancel = response.body?.cancel() ?? Promise.resolve();
    await withAbort(
      cancel.catch(() => undefined),
      signal,
    ).catch(() => undefined);
    throw new Error("Expo push response is too large.");
  }
  try {
    const bytes = await readBodyCapped(response, MAX_EXPO_PUSH_RESPONSE_BYTES, signal);
    if (bytes.byteLength === 0) return undefined;
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch (error) {
    if (error instanceof Error && error.message === "Response is too large") {
      throw new Error("Expo push response is too large.");
    }
    if (error instanceof SyntaxError) return undefined;
    throw new Error("Expo push response failed.");
  }
}
