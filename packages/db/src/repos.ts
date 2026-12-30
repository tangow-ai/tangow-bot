import type {
  Actor,
  AvatarCharacterId,
  Bot,
  BotSection,
  MessageBlock,
  SectionIconId,
  SpaceBot,
} from "@tangow/contracts";
import { BOT_COLORS, botDisplayColor, pickFreeCharacter, pickSectionIcon } from "@tangow/contracts";
import { ensureMemberThreads, sharedWithFilter } from "./bot-sharing.js";
import type { PrismaClient } from "./client.js";
import type { ComputerMode } from "./computers.js";
import { ensureComputerRecord, parseComputerMode } from "./computers.js";
import { groupMembershipFilter } from "./groups.js";
import { createThreadMessageInTransaction } from "./messages.js";
import {
  claimPrimaryBot,
  claimPrimaryBotIfUnset,
  eligiblePrimaryBots,
  PRIMARY_BOT_NAME,
  PRIMARY_BOT_SPAWN_KEY,
  personalSpaceId,
  primaryBotState,
  syncWakeRoutines,
} from "./primary-bot.js";
import { BotSectionNameConflictError, IsolationError } from "./scope.js";
import { lockSpaceForContentCreation } from "./spaces.js";
import { activeRunSelection, ownerRunSelection, sessionPreviews } from "./thread-listing.js";

function toBotSection(section: {
  id: string;
  name: string;
  icon: string;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}): BotSection {
  return {
    id: section.id,
    name: section.name,
    icon: section.icon,
    position: section.position,
    createdAt: section.createdAt.toISOString(),
    updatedAt: section.updatedAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
}

function isSpawnKeyConflict(error: unknown): boolean {
  if (!isUniqueViolation(error)) return false;
  const target = (error as { meta?: { target?: string[] | string } }).meta?.target;
  if (target == null) return true;
  const fields = Array.isArray(target) ? target : [target];
  return fields.some((field) => field === "spawnKey" || field.includes("spawnKey"));
}

function mapBot(
  bot: {
    id: string;
    spaceId: string;
    name: string;
    title: string;
    description: string;
    instructions: string;
    color: string;
    shapeSeed: number | null;
    avatarCharacter: string | null;
    notifyOnFinish: boolean;
    sectionId: string | null;
    archivedAt: Date | null;
    parentBotId: string | null;
    createdAt: Date;
    updatedAt: Date;
    thread: { id: string; unread: boolean } | null;
    computer: { scope: string } | null;
    voiceId?: string | null;
    autoSpeak?: boolean;
    chattyReplies?: boolean;
    modelProvider?: string | null;
    modelId?: string | null;
    thinkingLevel?: string | null;
    teamChatAmbientEnabled?: boolean;
    teamChatRules?: string;
    webhookSecretId?: string | null;
    spawnKey?: string | null;
    visibility: string;
  },
  preview = "",
  status = "idle",
): Bot {
  if (!bot.thread) {
    throw new IsolationError("Bot is missing its thread");
  }
  return {
    id: bot.id,
    spaceId: bot.spaceId,
    name: bot.name,
    title: bot.title,
    description: bot.description,
    instructions: bot.instructions,
    color: botDisplayColor(bot),
    shapeSeed: bot.shapeSeed,
    avatarCharacter: bot.avatarCharacter,
    notifyOnFinish: bot.notifyOnFinish,
    sectionId: bot.sectionId,
    archivedAt: bot.archivedAt?.toISOString() ?? null,
    unread: bot.thread.unread,
    parentBotId: bot.parentBotId,
    memoryScope: null,
    threadId: bot.thread.id,
    preview,
    status,
    computerMode: bot.computer ? parseComputerMode(bot.computer.scope) : "team",
    createdAt: bot.createdAt.toISOString(),
    updatedAt: bot.updatedAt.toISOString(),
    voiceId: bot.voiceId ?? null,
    autoSpeak: bot.autoSpeak ?? false,
    chattyReplies: bot.chattyReplies ?? false,
    modelProvider: bot.modelProvider ?? null,
    modelId: bot.modelId ?? null,
    thinkingLevel: (bot.thinkingLevel as Bot["thinkingLevel"]) ?? null,
    teamChatAmbientEnabled: bot.teamChatAmbientEnabled ?? false,
    teamChatRules: bot.teamChatRules ?? "",
    webhookConfigured: Boolean(bot.webhookSecretId),
    spawnKey: bot.spawnKey ?? null,
    isOwner: true,
    isShared: bot.visibility !== "private",
  };
}

/**
 * What a member sees of a bot shared with them: who it is and their own thread with it, never how
 * its owner set it up. The owner's section is the owner's too.
 */
const SHARED_BOT_SETTINGS = {
  title: "",
  description: "",
  instructions: "",
  notifyOnFinish: false,
  sectionId: null,
  archivedAt: null,
  parentBotId: null,
  memoryScope: null,
  computerMode: "team",
  voiceId: null,
  autoSpeak: false,
  chattyReplies: false,
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  teamChatAmbientEnabled: false,
  teamChatRules: "",
  webhookConfigured: false,
  spawnKey: null,
  isOwner: false,
} as const satisfies Partial<Bot>;

export function createRepos(prisma: PrismaClient) {
  /** Bots shared with `userId`, each with that person's own thread in place of the owner's. */
  async function findSharedBots(userId: string, spaceId: string | { in: string[] }) {
    const query = () =>
      prisma.bot.findMany({
        where: sharedWithFilter(userId, spaceId),
        select: {
          id: true,
          spaceId: true,
          name: true,
          color: true,
          shapeSeed: true,
          avatarCharacter: true,
          createdAt: true,
          updatedAt: true,
          memberThreads: {
            where: { userId },
            select: { id: true, unread: true, sessionId: true, runs: activeRunSelection },
          },
        },
        orderBy: { createdAt: "asc" },
      });
    let bots = await query();
    if (await ensureMemberThreads(prisma, userId, bots)) bots = await query();
    return bots.flatMap(({ memberThreads: [thread], ...bot }) =>
      thread ? [{ ...SHARED_BOT_SETTINGS, ...bot, thread }] : [],
    );
  }

  async function listBotSectionsForSpaces(
    actor: Actor,
    spaceIds: string[],
  ): Promise<Array<BotSection & { spaceId: string }>> {
    if (spaceIds.length === 0) return [];
    const sections = await prisma.botSection.findMany({
      where: { spaceId: { in: spaceIds }, userId: actor.userId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    return sections.map((section) => ({ ...toBotSection(section), spaceId: section.spaceId }));
  }

  async function listSpaceBotsForSpaces(actor: Actor, spaceIds: string[]): Promise<SpaceBot[]> {
    if (spaceIds.length === 0) return [];
    const bots = await prisma.bot.findMany({
      where: {
        spaceId: { in: spaceIds },
        userId: actor.userId,
        archivedAt: null,
      },
      select: {
        id: true,
        spaceId: true,
        name: true,
        title: true,
        color: true,
        shapeSeed: true,
        avatarCharacter: true,
        notifyOnFinish: true,
        sectionId: true,
        updatedAt: true,
        thread: { select: { unread: true, sessionId: true } },
        runs: ownerRunSelection,
      },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    const shared = await findSharedBots(actor.userId, { in: spaceIds });
    const rows = [
      // A bot deleted between the read of the bots and the read of their threads is gone.
      ...bots.flatMap(({ runs, thread, ...bot }) =>
        thread ? [{ ...bot, thread: { ...thread, runs } }] : [],
      ),
      ...shared,
    ];
    const previews = await sessionPreviews(
      prisma,
      rows.map((bot) => bot.thread.sessionId),
    );
    return rows.map((bot) => ({
      id: bot.id,
      spaceId: bot.spaceId,
      name: bot.name,
      title: bot.title,
      color: botDisplayColor(bot),
      shapeSeed: bot.shapeSeed,
      avatarCharacter: bot.avatarCharacter,
      notifyOnFinish: bot.notifyOnFinish,
      sectionId: bot.sectionId,
      unread: bot.thread.unread,
      preview: previews.get(bot.thread.sessionId) ?? "",
      status: bot.thread.runs[0]?.status ?? "idle",
      updatedAt: bot.updatedAt.toISOString(),
    }));
  }

  const repos = {
    async listBotSections(actor: Actor): Promise<BotSection[]> {
      return listBotSectionsForSpaces(actor, [actor.spaceId]);
    },

    listBotSectionsForSpaces,

    async createBotSection(
      actor: Actor,
      input: { botId?: string; groupId?: string; name: string; icon?: SectionIconId },
    ) {
      const { name } = input;
      const hasTarget = Boolean(input.botId || input.groupId);
      return prisma.$transaction(async (tx) => {
        const target = !hasTarget
          ? null
          : input.botId
            ? await tx.bot.findFirst({
                where: {
                  id: input.botId,
                  spaceId: actor.spaceId,
                  userId: actor.userId,
                  archivedAt: null,
                },
                select: { id: true },
              })
            : await tx.chatGroup.findFirst({
                where: {
                  id: input.groupId,
                  ...groupMembershipFilter(actor.userId, actor.spaceId),
                  archivedAt: null,
                },
                select: { id: true },
              });
        if (hasTarget && !target) throw new IsolationError();

        const siblings = await tx.botSection.findMany({
          where: { spaceId: actor.spaceId, userId: actor.userId },
          select: { icon: true, position: true },
        });
        const created = await tx.botSection.createMany({
          data: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            name,
            icon: input.icon ?? pickSectionIcon(siblings.map((sibling) => sibling.icon)),
            position: Math.max(-1, ...siblings.map((sibling) => sibling.position)) + 1,
          },
          skipDuplicates: true,
        });
        // Without a target, a name already taken is a conflict, not a silent reuse.
        if (!target && created.count === 0) throw new BotSectionNameConflictError();
        const section = await tx.botSection.findUniqueOrThrow({
          where: {
            spaceId_userId_name: {
              spaceId: actor.spaceId,
              userId: actor.userId,
              name,
            },
          },
        });
        if (target && input.botId) {
          await tx.bot.update({ where: { id: target.id }, data: { sectionId: section.id } });
        } else if (target) {
          await tx.chatGroupPerson.update({
            where: { groupId_userId: { groupId: target.id, userId: actor.userId } },
            data: { sectionId: section.id },
          });
        }
        return toBotSection(section);
      });
    },

    async reorderBotSections(
      actor: Actor,
      sectionIds: string[],
      directMessagesAt?: number,
    ): Promise<BotSection[]> {
      return prisma.$transaction(async (tx) => {
        const owned = await tx.botSection.findMany({
          where: { spaceId: actor.spaceId, userId: actor.userId },
        });
        const ids = new Set(sectionIds);
        if (
          ids.size !== sectionIds.length ||
          ids.size !== owned.length ||
          owned.some((section) => !ids.has(section.id))
        ) {
          throw new IsolationError();
        }
        const result: BotSection[] = [];
        for (const [position, id] of sectionIds.entries()) {
          const section = await tx.botSection.update({ where: { id }, data: { position } });
          result.push(toBotSection(section));
        }
        if (directMessagesAt !== undefined) {
          await tx.spaceMember.update({
            where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
            data: {
              directMessagesPosition:
                directMessagesAt === sectionIds.length ? null : directMessagesAt,
            },
          });
        }
        return result;
      });
    },

    async removeBotSection(actor: Actor, sectionId: string): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const owned = await tx.botSection.findMany({
          where: { spaceId: actor.spaceId, userId: actor.userId },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          select: { id: true },
        });
        const rank = owned.findIndex((section) => section.id === sectionId);
        if (rank < 0) throw new IsolationError();
        // Bot.sectionId and ChatGroupPerson.sectionId are onDelete: SetNull.
        const { count } = await tx.botSection.deleteMany({ where: { id: sectionId } });
        if (count === 0) throw new IsolationError();
        // "Direct messages" stays after the same sections, and turns last when none follow it.
        const where = { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } };
        const { directMessagesPosition: position } = await tx.spaceMember.findUniqueOrThrow({
          where,
          select: { directMessagesPosition: true },
        });
        if (position === null) return;
        const next = position > rank ? position - 1 : position;
        await tx.spaceMember.update({
          where,
          data: { directMessagesPosition: next >= owned.length - 1 ? null : next },
        });
      });
    },

    async setDirectMessagesHidden(actor: Actor, hidden: boolean): Promise<void> {
      const { count } = await prisma.spaceMember.updateMany({
        where: { spaceId: actor.spaceId, userId: actor.userId },
        data: { directMessagesHidden: hidden },
      });
      if (count === 0) throw new IsolationError();
    },

    async updateBotSection(
      actor: Actor,
      input: { sectionId: string; name?: string; icon?: SectionIconId },
    ) {
      const existing = await prisma.botSection.findFirst({
        where: {
          id: input.sectionId,
          spaceId: actor.spaceId,
          userId: actor.userId,
        },
      });
      if (!existing) throw new IsolationError();
      const name = input.name === existing.name ? undefined : input.name;
      const icon = input.icon === existing.icon ? undefined : input.icon;
      if (name === undefined && icon === undefined) return toBotSection(existing);
      try {
        const section = await prisma.botSection.update({
          where: { id: existing.id },
          data: { name, icon },
        });
        return toBotSection(section);
      } catch (error) {
        if (isUniqueViolation(error)) throw new BotSectionNameConflictError();
        throw error;
      }
    },

    async listBots(actor: Actor, options: { archived?: boolean } = {}): Promise<Bot[]> {
      const bots = await prisma.bot.findMany({
        where: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          archivedAt: options.archived ? { not: null } : null,
        },
        include: {
          thread: true,
          runs: ownerRunSelection,
          computer: { select: { scope: true } },
        },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });
      const shared = options.archived ? [] : await findSharedBots(actor.userId, actor.spaceId);
      const previews = await sessionPreviews(prisma, [
        ...bots.flatMap((bot) => bot.thread?.sessionId ?? []),
        ...shared.map((bot) => bot.thread.sessionId),
      ]);
      return [
        // A bot deleted between the read of the bots and the read of their threads is gone.
        ...bots.flatMap((bot) =>
          bot.thread
            ? [mapBot(bot, previews.get(bot.thread.sessionId) ?? "", bot.runs[0]?.status ?? "idle")]
            : [],
        ),
        ...shared.map(
          ({ thread, createdAt, updatedAt, ...bot }): Bot => ({
            ...bot,
            color: botDisplayColor(bot),
            threadId: thread.id,
            unread: thread.unread,
            preview: previews.get(thread.sessionId) ?? "",
            status: thread.runs[0]?.status ?? "idle",
            createdAt: createdAt.toISOString(),
            updatedAt: updatedAt.toISOString(),
          }),
        ),
      ];
    },

    listSpaceBotsForSpaces,

    /** The actor's own bot; a bot shared with them is reached through `sharedBotThread`. */
    async getBot(actor: Actor, botId: string, options: { includeArchived?: boolean } = {}) {
      const bot = await prisma.bot.findFirst({
        where: {
          id: botId,
          spaceId: actor.spaceId,
          userId: actor.userId,
          ...(options.includeArchived ? {} : { archivedAt: null }),
        },
        include: { thread: true, computer: true },
      });
      if (!bot) throw new IsolationError();
      return bot;
    },

    async createBot(
      actor: Actor,
      input: {
        name: string;
        title: string;
        description: string;
        instructions: string;
        notifyOnFinish: boolean;
        color?: string;
        avatarCharacter?: AvatarCharacterId;
        parentBotId?: string | null;
        computerMode?: ComputerMode;
        spawnKey?: string;
        modelProvider?: string | null;
        modelId?: string | null;
        thinkingLevel?: string | null;
        initialMessage?: { role: "user" | "system"; blocks: MessageBlock[] };
      },
    ): Promise<Bot> {
      let color = input.color;
      if (color === undefined) {
        const count = await prisma.bot.count({
          where: { spaceId: actor.spaceId, userId: actor.userId },
        });
        color = BOT_COLORS[count % BOT_COLORS.length] ?? BOT_COLORS[0];
      }
      let modelProvider = input.modelProvider ?? null;
      let modelId = input.modelId ?? null;
      let thinkingLevel = input.thinkingLevel ?? null;
      if (input.parentBotId) {
        const parent = await prisma.bot.findFirst({
          where: {
            id: input.parentBotId,
            spaceId: actor.spaceId,
            userId: actor.userId,
          },
        });
        if (!parent) throw new IsolationError();
        if (!modelId) {
          modelProvider = parent.modelProvider ?? null;
          modelId = parent.modelId ?? null;
        }
        if (thinkingLevel == null) thinkingLevel = parent.thinkingLevel ?? null;
      }
      const kind = process.env.SANDBOX_PROVIDER ?? "docker";
      const insertBot = () =>
        prisma.$transaction(async (tx) => {
          await lockSpaceForContentCreation(tx, {
            spaceId: actor.spaceId,
            userId: actor.userId,
          });
          const positions = await tx.bot.aggregate({
            where: { spaceId: actor.spaceId, userId: actor.userId },
            _max: { position: true },
          });
          const teamComputer = await ensureComputerRecord(tx, {
            mode: "team",
            spaceId: actor.spaceId,
            userId: actor.userId,
            kind,
            // A new home starts on volumes, so its runs go to workers with no move.
            homeStorage: kind === "e2b" || kind === "docker" ? "volumes" : "snapshot",
          });
          const avatarCharacter =
            input.avatarCharacter ??
            pickFreeCharacter(
              (
                await tx.bot.findMany({
                  where: { spaceId: actor.spaceId, userId: actor.userId },
                  select: { avatarCharacter: true },
                })
              ).map((row) => row.avatarCharacter),
            );
          const created = await tx.bot.create({
            data: {
              spaceId: actor.spaceId,
              userId: actor.userId,
              name: input.name,
              title: input.title,
              description: input.description,
              instructions: input.instructions,
              notifyOnFinish: input.notifyOnFinish,
              color,
              avatarCharacter,
              position: (positions._max.position ?? -1) + 1,
              parentBotId: input.parentBotId ?? null,
              computerId: teamComputer.id,
              spawnKey: input.spawnKey,
              modelProvider,
              modelId,
              thinkingLevel,
            },
          });
          const thread = await tx.thread.create({
            data: {
              spaceId: actor.spaceId,
              botId: created.id,
              userId: actor.userId,
            },
          });
          if (input.initialMessage) {
            await createThreadMessageInTransaction(tx, {
              threadId: thread.id,
              ...input.initialMessage,
            });
          }
          if (input.computerMode === "dedicated") {
            const dedicated = await ensureComputerRecord(tx, {
              mode: "dedicated",
              spaceId: actor.spaceId,
              userId: actor.userId,
              botId: created.id,
              kind,
              // A space whose team home is still a snapshot keeps one shared folder until it moves.
              homeStorage: teamComputer.homeStorage,
            });
            await tx.bot.update({ where: { id: created.id }, data: { computerId: dedicated.id } });
          }
          await tx.browserProfile.create({
            data: {
              spaceId: actor.spaceId,
              botId: created.id,
              userId: actor.userId,
            },
          });
          await tx.memoryDocument.create({
            data: {
              spaceId: actor.spaceId,
              userId: actor.userId,
              botId: created.id,
              scope: "bot",
              path: "MEMORY.md",
              content: "",
            },
          });
          return tx.bot.findFirstOrThrow({
            where: { id: created.id },
            include: { thread: true, computer: true },
          });
        });

      const findBySpawnKey = async () => {
        if (!input.spawnKey) return null;
        return prisma.bot.findUnique({
          where: {
            spaceId_userId_spawnKey: {
              spaceId: actor.spaceId,
              userId: actor.userId,
              spawnKey: input.spawnKey,
            },
          },
          include: { thread: true, computer: true },
        });
      };

      let bot: Awaited<ReturnType<typeof insertBot>>;
      try {
        bot = await insertBot();
      } catch (error) {
        if (!input.spawnKey || !isSpawnKeyConflict(error)) throw error;
        const existing = await findBySpawnKey();
        if (!existing || existing.userId !== actor.userId) throw error;
        if (!existing.archivedAt) {
          bot = existing;
        } else {
          // Free the key from the archived bot so empty-space onboarding
          // creates a fresh first bot (stale thread/runtime must not return).
          await prisma.bot.update({
            where: { id: existing.id },
            data: { spawnKey: null },
          });
          try {
            bot = await insertBot();
          } catch (retryError) {
            if (!isSpawnKeyConflict(retryError)) throw retryError;
            const winner = await findBySpawnKey();
            if (!winner || winner.userId !== actor.userId || winner.archivedAt) throw retryError;
            bot = winner;
          }
        }
      }
      await claimPrimaryBotIfUnset(prisma, bot);
      return mapBot(bot);
    },

    /**
     * The person's primary bot, made when they have none: the personal space's onboarding bot,
     * else its first eligible bot, else a new Chief. Idempotent, and a no-op once the pointer is set.
     */
    async ensurePrimaryBot(actor: Actor): Promise<string | null> {
      const read = () =>
        prisma.user.findUnique({ where: { id: actor.userId }, select: { primaryBotId: true } });
      const user = await primaryBotState(prisma, actor.userId);
      if (user?.wakesMissing) await syncWakeRoutines(prisma, actor.userId);
      if (!user || user.primaryBotId) return user?.primaryBotId ?? null;
      const spaceId = await personalSpaceId(prisma, actor.userId);
      if (!spaceId) return null;
      const candidates = await prisma.bot.findMany({
        where: { ...eligiblePrimaryBots(actor.userId, spaceId), visibility: "private" },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { id: true, spawnKey: true },
      });
      const adopted =
        candidates.find((bot) => bot.spawnKey === PRIMARY_BOT_SPAWN_KEY) ?? candidates[0];
      if (!adopted || !(await claimPrimaryBot(prisma, actor.userId, adopted.id))) {
        // A shared onboarding bot can still hold the key. Leave it shared and create a new Chief.
        await prisma.bot.updateMany({
          where: {
            userId: actor.userId,
            spaceId,
            spawnKey: PRIMARY_BOT_SPAWN_KEY,
            visibility: { not: "private" },
          },
          data: { spawnKey: null },
        });
        // createBot claims the pointer for an eligible bot.
        await repos.createBot(
          { ...actor, spaceId },
          {
            name: PRIMARY_BOT_NAME,
            title: "",
            description: "",
            instructions: "",
            notifyOnFinish: true,
            spawnKey: PRIMARY_BOT_SPAWN_KEY,
          },
        );
      }
      return (await read())?.primaryBotId ?? null;
    },

    async reorderBots(actor: Actor, botIds: string[]): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const bots = await tx.bot.findMany({
          where: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            archivedAt: null,
          },
          select: { id: true },
        });
        const existing = new Set(bots.map((bot) => bot.id));
        if (existing.size !== botIds.length || botIds.some((id) => !existing.has(id))) {
          throw new IsolationError();
        }
        // ponytail: rosters are small; switch to one SQL CASE update only if this becomes hot.
        await Promise.all(
          botIds.map((id, position) => tx.bot.update({ where: { id }, data: { position } })),
        );
      });
    },

    async setBotComputer(actor: Actor, botId: string, mode: ComputerMode): Promise<Bot> {
      const bot = await prisma.bot.findFirst({
        where: { id: botId, spaceId: actor.spaceId, userId: actor.userId },
        include: { computer: true },
      });
      if (!bot?.computer) throw new IsolationError();
      const computer = await ensureComputerRecord(prisma, {
        mode,
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId,
        kind: bot.computer.kind,
        homeStorage: bot.computer.homeStorage,
      });
      const updated = await prisma.bot.update({
        where: { id: botId },
        data: { computerId: computer.id },
        include: { thread: true, computer: true },
      });
      return mapBot(updated);
    },
  };
  return repos;
}
