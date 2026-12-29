import { chmod, lstat, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertComputerHomeWritable } from "./home-ownership.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("computer home ownership", () => {
  it("rejects a missing home instead of creating it as root", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "tangow-home-missing-"));
    roots.push(parent);

    await expect(
      assertComputerHomeWritable(path.join(parent, "missing"), 1000, 1000),
    ).rejects.toThrow(/does not exist/);
  });

  it("rejects a symlink as the home root", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "tangow-home-root-link-"));
    roots.push(parent);
    const outside = path.join(parent, "outside");
    const home = path.join(parent, "home");
    await mkdir(outside);
    await symlink(outside, home);

    await expect(assertComputerHomeWritable(home, 1000, 1000)).rejects.toThrow(/symbolic link/);
  });

  it("rejects a writable regular file as the home root", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "tangow-home-file-root-"));
    roots.push(parent);
    const home = path.join(parent, "home");
    await writeFile(home, "{}");
    await chmod(home, 0o600);

    const stat = await lstat(home);
    await expect(assertComputerHomeWritable(home, stat.uid, stat.gid)).rejects.toThrow(
      /must be a directory/,
    );
  });

  it("rejects an existing entry that the host-run computer cannot write", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "tangow-home-writable-"));
    roots.push(parent);
    const home = path.join(parent, "home");
    const file = path.join(home, "profile.json");
    await mkdir(home);
    await chmod(home, 0o777);
    await writeFile(file, "{}");
    await chmod(file, 0o400);

    const stat = await lstat(home);
    await expect(assertComputerHomeWritable(home, stat.uid + 1, stat.gid + 1)).rejects.toThrow(
      /chown -R/,
    );
  });

  it("accepts read-only files the computer owns, like git objects", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "tangow-home-owner-mode-"));
    roots.push(parent);
    const home = path.join(parent, "home");
    const objects = path.join(home, ".local", "share", "opencode", "snapshot", "objects", "ab");
    const file = path.join(objects, "cdef");
    await mkdir(objects, { recursive: true });
    await writeFile(file, "blob");
    await chmod(file, 0o444);

    const stat = await lstat(file);
    await expect(assertComputerHomeWritable(home, stat.uid, stat.gid)).resolves.toBeUndefined();
  });

  it("rejects a nested directory the computer owns but cannot write", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "tangow-home-nested-"));
    roots.push(parent);
    const home = path.join(parent, "home");
    const nested = path.join(home, "profile", "cache");
    await mkdir(nested, { recursive: true });
    await chmod(nested, 0o500);

    const stat = await lstat(nested);
    await expect(assertComputerHomeWritable(home, stat.uid, stat.gid)).rejects.toThrow(
      `${nested} is not writable`,
    );
  });

  it("does not follow symlinks while checking host-run compatibility", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "tangow-home-writable-link-"));
    roots.push(parent);
    const home = path.join(parent, "home");
    const outside = path.join(parent, "outside");
    await mkdir(home);
    await writeFile(outside, "outside");
    await chmod(outside, 0o400);
    await symlink(outside, path.join(home, "link"));

    const stat = await lstat(home);
    await expect(assertComputerHomeWritable(home, stat.uid, stat.gid)).resolves.toBeUndefined();
  });

  it("accepts a home whose folders are deleted during the check", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "tangow-home-churn-"));
    roots.push(home);
    const { uid, gid } = await lstat(home);
    let checking = true;
    const churn = (async () => {
      while (checking) {
        const caches = Array.from({ length: 20 }, (_, i) => path.join(home, "profile", `${i}`));
        await Promise.all(caches.map((cache) => mkdir(cache, { recursive: true })));
        await Promise.all(caches.map((cache) => writeFile(path.join(cache, "entry"), "")));
        await rm(path.join(home, "profile"), { recursive: true, force: true });
      }
    })();
    try {
      for (let i = 0; i < 20; i++) await assertComputerHomeWritable(home, uid, gid);
    } finally {
      checking = false;
      await churn;
    }
  });
});
