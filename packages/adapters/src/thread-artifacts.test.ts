import type {
  AdapterContext,
  ArtifactStore,
  ComputerRef,
  SandboxProvider,
} from "@tangow/adapter-kit";
import type { MessageBlock } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { describe, expect, it, vi } from "vitest";
import { computerObservation } from "./computer-support.js";
import {
  attachWorkspaceFileToThread,
  captureFileName,
  currentTurnFilesInstruction,
  isCaptureArtifact,
  materializeCurrentTurnFiles,
  ZIP_ARCHIVE_INSTRUCTION,
} from "./thread-artifacts.js";

describe("current-turn thread files", () => {
  it("removes stored bytes when artifact metadata cannot be created", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const failure = new Error("database unavailable");

    await expect(
      attachWorkspaceFileToThread(
        {
          prisma: {
            artifact: { create: vi.fn().mockRejectedValue(failure) },
          } as unknown as PrismaClient,
          artifacts: {
            put: vi.fn().mockResolvedValue({ id: "stored-1", hash: "hash" }),
            remove,
          } as unknown as ArtifactStore,
        },
        {
          spaceId: "workspace-1",
          userId: "user-1",
          botId: "bot-1",
          runId: "run-1",
          filePath: "report.pdf",
          bytes: new Uint8Array([1, 2, 3]),
          operationId: "attach-1",
        },
      ),
    ).rejects.toBe(failure);
    expect(remove).toHaveBeenCalledWith(
      "stored-1",
      expect.objectContaining({ spaceId: "workspace-1", botId: "bot-1" }),
    );
  });

  it("copies non-image attachments into the bot workspace and describes their paths", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "artifact-1",
        spaceId: "workspace-1",
        botId: "bot-1",
        name: "../quarterly report.pdf",
        mimeType: "application/pdf",
        size: 4,
        storageKey: "stored-1",
      },
    ]);
    const get = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3, 4]));
    const writeFile = vi.fn().mockResolvedValue(undefined);
    const markWorkspaceDirty = vi.fn();
    const context: AdapterContext & { botId: string } = {
      operationId: "run-1",
      traceId: "run-1",
      spaceId: "workspace-1",
      userId: "user-1",
      botId: "bot-1",
      runId: "run-1",
      signal: new AbortController().signal,
    };
    const computer: ComputerRef = {
      id: "computer-1",
      botId: "bot-1",
      kind: "fake",
      providerRef: "fake-1",
    };
    const blocks: MessageBlock[] = [
      {
        kind: "file",
        artifactId: "artifact-1",
        name: "../quarterly report.pdf",
        mimeType: "application/pdf",
        size: 4,
      },
    ];

    const files = await materializeCurrentTurnFiles(
      {
        prisma: { artifact: { findMany } } as unknown as PrismaClient,
        artifacts: { get } as unknown as ArtifactStore,
        sandbox: { writeFile } as unknown as SandboxProvider,
      },
      blocks,
      { context, computer, computerMode: "team", markWorkspaceDirty },
    );

    expect(get).toHaveBeenCalledWith("stored-1", context);
    expect(writeFile).toHaveBeenCalledWith(
      computer,
      {
        path: "bots/bot-1/attachments/artifact-1.pdf",
        content: new Uint8Array([1, 2, 3, 4]),
      },
      context,
    );
    expect(markWorkspaceDirty).toHaveBeenCalledOnce();
    expect(markWorkspaceDirty.mock.invocationCallOrder[0]).toBeLessThan(
      writeFile.mock.invocationCallOrder[0]!,
    );
    expect(files).toEqual([
      {
        name: "../quarterly report.pdf",
        mimeType: "application/pdf",
        size: 4,
        path: "attachments/artifact-1.pdf",
      },
    ]);
    expect(currentTurnFilesInstruction(files)).toContain('"attachments/artifact-1.pdf"');
  });

  it("adds the archive rule once, only when a zip is attached", () => {
    const pdf = { name: "a.pdf", mimeType: "application/pdf", size: 1, path: "attachments/a.pdf" };
    const zip = (name: string) => ({
      name,
      mimeType: "application/zip",
      size: 1,
      path: `attachments/${name}`,
    });
    expect(currentTurnFilesInstruction([pdf])).not.toContain(ZIP_ARCHIVE_INSTRUCTION);
    const withZips = currentTurnFilesInstruction([pdf, zip("a.zip"), zip("b.zip")]);
    expect(withZips.split(ZIP_ARCHIVE_INSTRUCTION)).toHaveLength(2);
    expect(withZips.endsWith(`\n${ZIP_ARCHIVE_INSTRUCTION}`)).toBe(true);
  });

  it("does not load images as computer files", async () => {
    const findMany = vi.fn();
    const files = await materializeCurrentTurnFiles(
      {
        prisma: { artifact: { findMany } } as unknown as PrismaClient,
        artifacts: {} as ArtifactStore,
        sandbox: {} as SandboxProvider,
      },
      [
        {
          kind: "image",
          artifactId: "image-1",
          name: "photo.png",
          mimeType: "image/png",
        },
      ],
      {
        context: {
          operationId: "run-1",
          traceId: "run-1",
          spaceId: "workspace-1",
          userId: "user-1",
          botId: "bot-1",
          signal: new AbortController().signal,
        },
        computer: {
          id: "computer-1",
          botId: "bot-1",
          kind: "fake",
          providerRef: "fake-1",
        },
        computerMode: "team",
      },
    );

    expect(files).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("isCaptureArtifact", () => {
  const frame = new Uint8Array([9, 8, 7]);

  it("recognises a screenshot the way computer_observe attach posts it, and nothing else", async () => {
    const stored: Array<{ name: string; hash: string }> = [];
    const prisma = {
      artifact: {
        create: vi.fn(async ({ data }) => {
          stored.push(data);
          return { id: "artifact-1", ...data };
        }),
      },
    } as unknown as PrismaClient;
    const artifacts = {
      put: vi.fn().mockResolvedValue({ id: "stored-1" }),
    } as unknown as ArtifactStore;
    const { frameId } = computerObservation(frame, {
      mimeType: "image/png",
      width: 1,
      height: 1,
      activeWindow: { id: "w", title: "w" },
    });
    for (const mimeType of ["image/png", "image/jpeg"]) {
      await attachWorkspaceFileToThread(
        { prisma, artifacts },
        {
          spaceId: "space-1",
          userId: "user-1",
          botId: "bot-1",
          runId: "run-1",
          filePath: captureFileName(frameId, mimeType),
          bytes: frame,
          operationId: "op-1",
        },
      );
    }
    expect(stored).toHaveLength(2);
    for (const row of stored) expect(isCaptureArtifact(row)).toBe(true);

    const { hash } = stored[0]!;
    expect(isCaptureArtifact({ name: "screen-notes.md", hash })).toBe(false);
    expect(isCaptureArtifact({ name: `screen-${hash.slice(0, 12)}.pdf`, hash })).toBe(false);
    expect(isCaptureArtifact({ name: "screen-abcdef123456.png", hash })).toBe(false);
  });
});
