import { readdir, unlink } from "node:fs/promises";
import path from "node:path";

// Baileys stores credentials and keys as JSON files directly in this folder.
// Child folders can belong to other accounts and must never be removed.
export async function clearAuthFiles(sessionPath) {
  let entries;
  try {
    entries = await readdir(sessionPath, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".json")) {
      await unlink(path.join(sessionPath, entry.name));
    }
  }
}
