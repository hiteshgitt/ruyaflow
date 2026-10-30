import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Local-disk file store (self-hosted). Paths are generated here, never taken from users. */
const ROOT = path.resolve(
  process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "uploads"),
);

export async function saveFile(organizationId: string, bytes: Uint8Array): Promise<string> {
  const rel = path.join(organizationId, crypto.randomUUID());
  const abs = resolveInside(rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, bytes, { flag: "wx" });
  return rel;
}

export async function readStoredFile(rel: string): Promise<Buffer> {
  return readFile(resolveInside(rel));
}

function resolveInside(rel: string) {
  const abs = path.resolve(ROOT, rel);
  if (!abs.startsWith(ROOT + path.sep)) throw new Error("Storage path escapes the storage root");
  return abs;
}
