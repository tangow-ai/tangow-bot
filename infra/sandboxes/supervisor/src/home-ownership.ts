import { execFile } from "node:child_process";
import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

/** `find` tests for permission bits held by an identity: owner first, then group, then others. */
function permits(uid: number, gid: number, bits: number): string[] {
  const mode = (shift: number) => `-0${(bits << shift).toString(8)}`;
  return [
    ...["(", "-uid", `${uid}`, "-perm", mode(6)],
    ...["-o", "!", "-uid", `${uid}`, "-gid", `${gid}`, "-perm", mode(3)],
    ...["-o", "!", "-uid", `${uid}`, "!", "-gid", `${gid}`, "-perm", mode(0), ")"],
  ];
}

/**
 * The first entry the computer cannot use. `find` never follows a symbolic link, and walks a home
 * of tens of thousands of browser files in about a second, where one `lstat` per file from Node
 * took over a minute.
 */
async function findUnusableEntry(root: string, uid: number, gid: number): Promise<string> {
  const args = [
    root,
    // A deleted file fails every test: `-perm -0`, true for any file still there, keeps it from
    // reading as unusable.
    ...["-ignore_readdir_race", "-perm", "-0"],
    ...["!", "-type", "l", "("],
    ...["-type", "d", "!", ...permits(uid, gid, 0b111)],
    // Git and similar tools keep owned files read-only on purpose; the owner can still chmod them.
    ...["-o", "!", "-type", "d", "!", "-uid", `${uid}`, "!", ...permits(uid, gid, 0b010)],
    ...[")", "-print", "-quit"],
  ];
  try {
    return (await run("find", args, { env: { ...process.env, LC_ALL: "C" } })).stdout;
  } catch (error) {
    // Browsers in a running computer delete folders during the walk. `find` reports each one and
    // checks the rest.
    const { code, stdout, stderr } = error as { code?: unknown; stdout?: string; stderr?: string };
    if (stdout) return stdout;
    if (code === 1 && stderr && /^(find: .*: No such file or directory\n)+$/.test(stderr))
      return "";
    throw error;
  }
}

/** Validate without privileged mutation before a computer receives the home bind mount. */
export async function assertComputerHomeWritable(
  root: string,
  uid: number,
  gid: number,
): Promise<void> {
  let stat: Stats;
  try {
    stat = await lstat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`computer home ${root} does not exist`);
    }
    throw error;
  }
  if (stat.isSymbolicLink()) throw new Error(`computer home ${root} must not be a symbolic link`);
  if (!stat.isDirectory()) throw new Error(`computer home ${root} must be a directory`);

  const entry = (await findUnusableEntry(root, uid, gid)).replace(/\n$/, "");
  if (entry) {
    throw new Error(
      `computer home entry ${entry} is not writable by uid ${uid}; run sudo chown -R ${uid}:${gid} ${JSON.stringify(root)} or use Compose data-init`,
    );
  }
}
