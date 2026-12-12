import { timingSafeEqual } from "node:crypto";
import { hasActiveComputerControl } from "@tangow/adapters";
import type {
  ScreenCapabilityRefusal,
  ScreenCapabilityScope,
} from "@tangow/core/node/screen-capability";
import {
  inspectScreenCapability,
  SCREEN_TARGET_ENDPOINT,
  sealScreenCapability,
} from "@tangow/core/node/screen-capability";
import type { PrismaClient } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { Hono } from "hono";
import { requestBodyLimit } from "./request-body-limit.js";

export function addScreenProxyCapability(
  url: string,
  secret: string,
  origin: string,
  scope: ScreenCapabilityScope,
  host?: string,
  now = Date.now(),
) {
  // Local/desktop providers return non-http schemes (e.g. desktop://). Those never
  // traverse the web proxy, so seal only http(s) upstream URLs.
  const protocol = new URL(url).protocol;
  if (protocol !== "http:" && protocol !== "https:") return url;
  return sealScreenCapability(url, secret, origin, scope, now, host);
}

type ScreenTargetRefusal =
  | ScreenCapabilityRefusal
  | "bearer"
  | "path"
  | "bot"
  | "generation"
  | "computer_state"
  | "lease";

export function mountScreenTarget(app: Hono, prisma: PrismaClient, secret: string) {
  app.post(SCREEN_TARGET_ENDPOINT, requestBodyLimit(16 * 1024), async (c) => {
    c.header("cache-control", "no-store");
    const refuse = (reason: ScreenTargetRefusal) => {
      getLogger().warn("screen target refused", { reason });
      return c.body(null, 403);
    };
    const supplied = Buffer.from(c.req.header("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      return refuse("bearer");
    const body = await c.req.json().catch(() => null);
    if (typeof body?.path !== "string") return refuse("path");
    const capability = inspectScreenCapability(body.path, secret);
    if (typeof capability === "string") return refuse(capability);
    const { scope, target } = capability;
    const bot = await prisma.bot.findFirst({
      where: {
        id: scope.botId,
        computerId: scope.computerId,
        archivedAt: null,
        screenGeneration: scope.botGeneration,
      },
      select: {
        computer: {
          select: {
            screenGeneration: true,
            providerRef: true,
            state: true,
            controlHolder: true,
            controlLeaseId: true,
            controlBotId: true,
            controlLeaseExpiresAt: true,
          },
        },
      },
    });
    if (!bot) return refuse("bot");
    const computer = bot.computer;
    if (!computer) return refuse("computer_state");
    if (computer.screenGeneration !== scope.computerGeneration) return refuse("generation");
    if (!computer.providerRef || !["running", "booting"].includes(computer.state))
      return refuse("computer_state");
    if (
      target.interactive &&
      (!hasActiveComputerControl(computer) ||
        !scope.controlLeaseId ||
        computer.controlLeaseId !== scope.controlLeaseId ||
        computer.controlBotId !== scope.botId)
    )
      return refuse("lease");
    return c.json(target);
  });
}
