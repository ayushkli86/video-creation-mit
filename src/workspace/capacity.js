import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

// Count staged and retired files as well as visible projects. Avoid following
// symbolic links and tolerate ephemeral job files that finish during a scan.
async function measure(path) {
  try {
    const stat = await lstat(path);
    if (!stat.isDirectory()) return stat.size;
    let total = 0;
    for (const name of await readdir(path))
      total += await measure(join(path, name));
    return total;
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
}

export function quotaBytes(value = process.env.VC_STORAGE_QUOTA_GIB) {
  if (value == null || value === "") return null;
  const bytes = Math.floor(Number(value) * 1024 ** 3);
  if (
    !/^\d+(?:\.\d+)?$/.test(value) ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1
  )
    throw Error("Set VC_STORAGE_QUOTA_GIB to a positive size in GiB.");
  return bytes;
}

export async function capacity(root) {
  const limit = quotaBytes();
  if (limit === null) return null;
  const used = await measure(root);
  return { used, limit, full: used >= limit, warning: used >= limit * 0.8 };
}

// Check on entry and again while new media is still disposable. Existing
// projects, reviews, transfers out and recovery always remain accessible.
export async function requireMediaSpace(root, incoming = 0) {
  const status = await capacity(root);
  if (status && (status.full || status.used + incoming > status.limit))
    throw Object.assign(
      Error(
        "Workspace storage limit reached. Free space or raise the quota, then try again. Saved projects are still available.",
      ),
      { httpStatus: 507 },
    );
}
