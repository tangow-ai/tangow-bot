import { Directory, File, FileMode, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { captureApiRequestContext, rpc } from "./api";
import { artifactCacheFileName, artifactShareFileName, safeArtifactId } from "./artifact-file";
import { t } from "./i18n";
import { explainedError } from "./server-error";

/**
 * The thread an artifact lives in. `spaceId` names the space to read it from when that is not the
 * selected one, as the Library does for an object of another space.
 */
export type MobileArtifactTarget = ({ botId: string } | { groupId: string }) & {
  spaceId?: string;
};

const inFlight = new Map<string, Promise<File>>();

/** Downloads an artifact into the cache. Two loads of the same one wait on a single download, so they never write its file at once. */
function cacheMobileArtifact(
  target: MobileArtifactTarget,
  artifactId: string,
  mimeType: string,
): Promise<File> {
  const name = artifactCacheFileName(artifactId, mimeType);
  const pending = inFlight.get(name);
  if (pending) return pending;
  const download = (async () => {
    const { spaceId, ...thread } = target;
    const artifact = await rpc<{ contentBase64: string }>(
      "artifacts/get",
      { ...thread, artifactId },
      spaceId ? { requestContext: await captureApiRequestContext(spaceId) } : undefined,
    );
    const file = new File(Paths.cache, name);
    file.create({ overwrite: true });
    file.write(artifact.contentBase64, { encoding: "base64" });
    return file;
  })().finally(() => inFlight.delete(name));
  inFlight.set(name, download);
  return download;
}

/** An artifact never changes, so a file already in the cache is reused instead of fetched again. */
async function cachedMobileArtifact(
  target: MobileArtifactTarget,
  artifactId: string,
  mimeType: string,
): Promise<File> {
  const cached = new File(Paths.cache, artifactCacheFileName(artifactId, mimeType));
  return cached.exists && cached.size > 0
    ? cached
    : cacheMobileArtifact(target, artifactId, mimeType);
}

/**
 * A thread image artifact as a local file uri, for drawing inline. An artifact never changes, so
 * a file already in the cache is reused instead of fetched again each time its row mounts.
 */
export async function mobileArtifactImageUri(
  target: MobileArtifactTarget,
  artifactId: string,
  mimeType: string,
  refetch = false,
): Promise<string> {
  return (
    await (refetch ? cacheMobileArtifact : cachedMobileArtifact)(target, artifactId, mimeType)
  ).uri;
}

export async function readMobileArtifactText(
  target: MobileArtifactTarget,
  artifactId: string,
  mimeType: string,
): Promise<string> {
  return (await cachedMobileArtifact(target, artifactId, mimeType)).text();
}

/** The first bytes of an artifact as text: a card shows a few lines, so it decodes only these. */
export async function readMobileArtifactHead(
  target: MobileArtifactTarget,
  artifactId: string,
  mimeType: string,
  bytes: number,
): Promise<string> {
  const handle = (await cachedMobileArtifact(target, artifactId, mimeType)).open(FileMode.ReadOnly);
  try {
    return new TextDecoder().decode(handle.readBytes(bytes));
  } finally {
    handle.close();
  }
}

/**
 * The cached artifact copied under its own name, since the share sheet names a file after its
 * path. Each artifact gets its own folder, so two versions with one name never overwrite each other.
 */
async function sharedMobileArtifact(
  target: MobileArtifactTarget,
  artifactId: string,
  name: string,
  mimeType: string,
): Promise<File> {
  const cached = await cachedMobileArtifact(target, artifactId, mimeType);
  const folder = new Directory(Paths.cache, "shared", safeArtifactId(artifactId));
  folder.create({ intermediates: true, idempotent: true });
  const shared = new File(folder, artifactShareFileName(name, artifactId, mimeType));
  if (!(shared.exists && shared.size > 0)) await cached.copy(shared, { overwrite: true });
  return shared;
}

export async function openMobileArtifact(
  target: MobileArtifactTarget,
  artifactId: string,
  name: string,
  mimeType: string,
): Promise<void> {
  const file = await sharedMobileArtifact(target, artifactId, name, mimeType);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType });
    return;
  }
  throw explainedError(t("Saved {name} locally", { name }));
}
