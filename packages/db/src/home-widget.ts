import type { HomeWidgetFrame } from "@tangow/contracts";
import { HOME_WIDGET_FORMAT } from "@tangow/contracts";
import { homeWidgetHtml } from "@tangow/core/home-widget";
import type { HomeWidget, PrismaClient } from "./client.js";
import { Prisma } from "./client.js";

type WidgetRun = { id: string; userId: string; botId: string; threadId: string; spaceId: string };

const missing = { error: "Widget not found." };
const clearDefault = {
  error:
    "In the primary bot's own chat, use set_home_widget with layout: null to clear the default widget.",
};

function choices(userId: string): Prisma.HomeWidgetWhereInput {
  return {
    userId,
    defaultOf: null,
    space: { deletingAt: null, memberships: { some: { userId } } },
  };
}

// A widget belongs to the group it was made in, or to the bot that made it. The primary bot reaches
// them all. Checked on each call: the person may change primary bots or a group's bots during a run.
function reachable(run: WidgetRun): Prisma.HomeWidgetWhereInput {
  return {
    ...choices(run.userId),
    OR: [
      { groupId: null, botId: run.botId },
      { group: { members: { some: { botId: run.botId } } } },
      { user: { primaryBotId: run.botId } },
    ],
  };
}

function ownDefault(run: WidgetRun) {
  return { defaultOf: run.userId, user: { primaryBotId: run.botId } };
}

export async function deleteHomeWidget(db: PrismaClient, run: WidgetRun, id: string) {
  const widget = await db.homeWidget
    .delete({
      where: { id, AND: reachable(run) },
      select: { title: true, groupId: true },
    })
    .catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025")
        return null;
      throw error;
    });
  if (widget) return { ok: true, id, ...widget };
  return (await db.homeWidget.findFirst({ where: { id, ...ownDefault(run) } }))
    ? clearDefault
    : missing;
}

export async function appendHomeWidgetVersion(
  db: PrismaClient,
  run: WidgetRun,
  version: {
    input: Record<string, unknown>;
    frames: HomeWidgetFrame[];
    setAt: Date;
    expiresAt: string | null;
  },
  choice?: { id?: string; title?: string },
) {
  const { userId, spaceId, botId } = run;
  return db.$transaction(async (tx) => {
    let widget: HomeWidget | undefined;
    if (choice && choice.id === undefined) {
      if (!choice.title) return { error: "Give the new widget a title." };
      if (
        !(await tx.spaceMember.findFirst({
          where: { spaceId, userId, space: { deletingAt: null } },
        }))
      )
        return missing;
      const { groupId } = await tx.thread.findUniqueOrThrow({
        where: { id: run.threadId },
        select: { groupId: true },
      });
      widget = await tx.homeWidget.create({
        data: { userId, spaceId, botId, groupId, title: choice.title },
      });
    } else {
      // Take the row lock before assigning a version number, even when the title stays the same.
      [widget] = await tx.homeWidget.updateManyAndReturn({
        where: choice ? { id: choice.id, ...reachable(run) } : ownDefault(run),
        data: { userId, title: choice?.title },
      });
      if (!widget) {
        if (
          choice &&
          (await tx.homeWidget.findFirst({ where: { id: choice.id, ...ownDefault(run) } }))
        )
          return {
            error:
              "In the primary bot's own chat, use set_home_widget to change the default widget.",
          };
        return missing;
      }
    }
    const saved = await tx.homeWidgetVersion.create({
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
    return {
      ok: true,
      id: widget.id,
      title: widget.title,
      groupId: widget.groupId,
      versionId: String(saved.id),
    };
  });
}

const latestVersion = {
  orderBy: { id: "desc" },
  take: 1,
  select: {
    id: true,
    format: true,
    frames: true,
    setAt: true,
    expiresAt: true,
    threadId: true,
    run: { select: { botId: true, spaceId: true, bot: { select: { archivedAt: true } } } },
  },
} as const;

/** One query per widget: nested under several widgets, Prisma reads their whole history. */
function readLatest(db: PrismaClient, widgetId: string) {
  return db.homeWidgetVersion.findFirst({ where: { widgetId }, ...latestVersion });
}

function currentVersion(
  latest: Prisma.HomeWidgetVersionGetPayload<typeof latestVersion> | null | undefined,
) {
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
    botId: latest.run.botId,
    spaceId: latest.run.spaceId,
    botArchived: latest.run.bot.archivedAt !== null,
    frames: current < 0 ? [] : frames.slice(current),
  };
}

export async function listHomeWidgets(
  db: PrismaClient,
  run: WidgetRun,
  id?: string,
  version?: string,
) {
  const widgets = await db.homeWidget.findMany({
    where: { id, OR: [ownDefault(run), reachable(run)] },
    select: {
      id: true,
      title: true,
      defaultOf: true,
      bot: { select: { name: true } },
    },
    orderBy: { id: "asc" },
  });
  if (id && !widgets.length) return missing;
  const versions = await Promise.all(
    widgets.map((widget) =>
      db.homeWidgetVersion.findFirst({
        where: { widgetId: widget.id },
        ...latestVersion,
        select: { ...latestVersion.select, input: !!id },
      }),
    ),
  );
  // Version ids are positive PostgreSQL bigint values.
  let previous =
    version && id && /^[1-9]\d{0,18}$/.test(version) && BigInt(version) < 2n ** 63n
      ? await db.homeWidgetVersion.findUnique({
          where: { id: BigInt(version), widgetId: id },
          select: { input: true },
        })
      : null;
  if (version !== undefined && !previous) return missing;
  // A clear leaves the screen empty. A named widget can still reuse its last design.
  if (id && !previous && widgets[0]?.defaultOf === null && versions[0]?.expiresAt === null) {
    previous = await db.homeWidgetVersion.findFirst({
      where: {
        widgetId: id,
        expiresAt: { not: null },
        runId: { not: null },
        format: HOME_WIDGET_FORMAT,
      },
      orderBy: { id: "desc" },
      select: { input: true },
    });
  }
  return {
    widgets: widgets.map((widget, index) => {
      const latest = versions[index];
      const current = currentVersion(latest);
      const expired = current?.expiresAt && !current.frames.length;
      const prior = previous ?? (id && expired ? latest : null);
      return {
        id: widget.id,
        title: widget.title,
        default: widget.defaultOf !== null,
        bot: widget.bot?.name ?? null,
        summary: current?.frames[0]?.summary ?? null,
        expires_at: current?.expiresAt ?? null,
        ...(id && { input: current?.frames.length ? latest?.input : null }),
        ...(prior && { version_input: prior.input }),
      };
    }),
  };
}

const HOUR = 60 * 60 * 1000;

function shown({ lastShownAt }: { lastShownAt: Date | null }) {
  return !!lastShownAt && lastShownAt.getTime() > Date.now() - 24 * HOUR;
}

export async function homeWidgetChoices(db: PrismaClient, userId: string) {
  const widgets = await db.homeWidget.findMany({
    where: choices(userId),
    select: { id: true, title: true, lastShownAt: true, bot: { select: { name: true } } },
    orderBy: { id: "asc" },
  });
  return widgets.map((widget) => ({
    id: widget.id,
    title: widget.title!,
    botName: widget.bot?.name ?? null,
    shown: shown(widget),
  }));
}

export async function defaultHomeWidget(db: PrismaClient, userId: string) {
  const widget = await db.homeWidget.findUnique({
    where: { defaultOf: userId },
    select: { id: true, lastShownAt: true },
  });
  return widget && { id: widget.id, shown: shown(widget) };
}

/** Records that a home screen shows this widget. Phones refresh often: one write an hour is enough. */
export async function markHomeWidgetShown(db: PrismaClient, id: string) {
  const now = Date.now();
  await db.homeWidget.updateMany({
    where: { id, OR: [{ lastShownAt: null }, { lastShownAt: { lt: new Date(now - HOUR) } }] },
    data: { lastShownAt: new Date(now) },
  });
}

function widgetGroup(userId: string) {
  return {
    select: {
      id: true,
      spaceId: true,
      archivedAt: true,
      people: { where: { userId } },
      members: { where: { bot: { archivedAt: null } }, take: 1 },
    },
  } as const;
}

function openGroup(group: Prisma.ChatGroupGetPayload<ReturnType<typeof widgetGroup>> | null) {
  return group?.people.length && group.members.length && !group.archivedAt
    ? { groupId: group.id, spaceId: group.spaceId }
    : null;
}

export async function removeHomeWidget(db: PrismaClient, userId: string, id: string) {
  const { count } = await db.homeWidget.deleteMany({ where: { id, ...choices(userId) } });
  return count > 0;
}

export async function homeWidgetLibrary(db: PrismaClient, userId: string) {
  const [primary, widgets] = await Promise.all([
    db.bot.findFirst({
      where: {
        primaryFor: { id: userId },
        archivedAt: null,
        space: { deletingAt: null, memberships: { some: { userId } } },
      },
      select: { id: true, name: true, spaceId: true },
    }),
    db.homeWidget.findMany({
      where: { OR: [{ defaultOf: userId }, choices(userId)] },
      select: {
        id: true,
        title: true,
        defaultOf: true,
        spaceId: true,
        lastShownAt: true,
        bot: { select: { id: true, name: true, spaceId: true, archivedAt: true } },
        group: widgetGroup(userId),
      },
      orderBy: { id: "desc" },
    }),
  ]);
  const main = primary && { botId: primary.id, spaceId: primary.spaceId };
  const enabled = widgets.some((widget) => widget.defaultOf !== null);
  const shelf = enabled ? widgets : [];
  const versions = await Promise.all(shelf.map((widget) => readLatest(db, widget.id)));
  const items = shelf.map((widget, index) => {
    const isDefault = widget.defaultOf !== null;
    const maker = widget.bot;
    const frame = currentVersion(versions[index])?.frames[0];
    return {
      id: widget.id,
      title: widget.title,
      isDefault,
      shown: shown(widget),
      botName: (isDefault ? primary : maker)?.name ?? null,
      spaceId: isDefault ? (primary?.spaceId ?? null) : widget.spaceId,
      html: frame ? homeWidgetHtml(frame) : null,
      open:
        openGroup(widget.group) ??
        (maker && !maker.archivedAt ? { botId: maker.id, spaceId: maker.spaceId } : main),
    };
  });
  return {
    primaryBot: primary && { botId: primary.id, spaceId: primary.spaceId, name: primary.name },
    widgets: items.sort((a, b) => Number(b.shown) - Number(a.shown)),
  };
}

export async function readHomeWidget(db: PrismaClient, userId: string, id?: string) {
  const read = (where: Prisma.HomeWidgetWhereUniqueInput) =>
    db.homeWidget.findUnique({
      where,
      select: {
        id: true,
        bot: {
          select: {
            id: true,
            spaceId: true,
            avatarCharacter: true,
            archivedAt: true,
            thread: { select: { id: true } },
          },
        },
        group: widgetGroup(userId),
      },
    });
  const selected = id && (await read({ id, AND: choices(userId) }));
  const widget = selected || (await read({ defaultOf: userId }));
  return {
    id: widget?.id,
    current: currentVersion(widget && (await readLatest(db, widget.id))),
    creator: widget?.bot?.archivedAt ? null : widget?.bot,
    // Only a group the person can still open.
    group: openGroup(widget?.group ?? null),
  };
}
