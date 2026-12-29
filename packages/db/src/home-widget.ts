import type { HomeWidgetFrame } from "@tangow/contracts";
import { HOME_WIDGET_FORMAT } from "@tangow/contracts";
import type { Prisma, PrismaClient } from "./client.js";

export async function appendHomeWidgetVersion(
  db: PrismaClient,
  run: { id: string; userId: string; botId: string; threadId: string },
  version: {
    input: Record<string, unknown>;
    frames: HomeWidgetFrame[];
    setAt: Date;
    expiresAt: string | null;
  },
) {
  const { userId } = run;
  return db.$transaction(async (tx) => {
    // The person can switch primary bots while the model is working.
    const owner = await tx.user.findUnique({
      where: { id: userId, primaryBotId: run.botId },
      select: { id: true },
    });
    if (!owner) return { error: "Only the current primary bot can set the home widget." };

    // A native upsert serializes even two first writes before they take their version numbers.
    const widget = await tx.homeWidget.upsert({
      where: { userId },
      create: { userId },
      update: { userId },
      select: { id: true },
    });
    await tx.homeWidgetVersion.create({
      data: {
        widgetId: widget.id,
        runId: run.id,
        threadId: run.threadId,
        input: version.input as Prisma.InputJsonObject,
        frames: version.frames,
        summary: version.frames[0]?.summary,
        format: HOME_WIDGET_FORMAT,
        setAt: version.setAt,
        expiresAt: version.expiresAt,
      },
      select: { id: true },
    });
    return { ok: true };
  });
}

export async function readHomeWidget(db: PrismaClient, userId: string) {
  const widget = await db.homeWidget.findUnique({
    where: { userId },
    select: {
      versions: {
        orderBy: { id: "desc" },
        take: 1,
        select: {
          id: true,
          format: true,
          frames: true,
          setAt: true,
          expiresAt: true,
          threadId: true,
          run: { select: { botId: true, spaceId: true } },
        },
      },
    },
  });
  const latest = widget?.versions[0];
  const now = Date.now();
  // Never look past a clear, expiry, unknown format or deleted bot to an older version.
  if (!latest?.run || latest.format !== HOME_WIDGET_FORMAT) return null;
  const frames = latest.frames as HomeWidgetFrame[];
  const current =
    latest.expiresAt && latest.expiresAt.getTime() > now
      ? frames.findLastIndex((frame) => Date.parse(frame.at) <= now)
      : -1;
  return {
    versionId: String(latest.id),
    setAt: latest.setAt.toISOString(),
    expiresAt: latest.expiresAt?.toISOString() ?? null,
    threadId: latest.threadId,
    ...latest.run,
    frames: current < 0 ? [] : frames.slice(current),
  };
}
