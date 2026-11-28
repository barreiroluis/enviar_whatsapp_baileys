import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { clearAuthFiles } from "../utils/sessionFiles.js";

test("cleaning default auth preserves child accounts and unrelated files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wa-auth-"));
  try {
    await mkdir(path.join(root, "branch"));
    await writeFile(path.join(root, "creds.json"), "{}");
    await writeFile(path.join(root, "session-key.json"), "{}");
    await writeFile(path.join(root, "notes.txt"), "keep");
    await writeFile(path.join(root, "branch", "creds.json"), "branch auth");
    await clearAuthFiles(root);
    assert.deepEqual((await readdir(root)).sort(), ["branch", "notes.txt"]);
    assert.equal(await readFile(path.join(root, "branch", "creds.json"), "utf8"), "branch auth");
    await clearAuthFiles(path.join(root, "missing"));
    await clearAuthFiles(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
