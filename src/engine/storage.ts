/** Completed outputs live in OPFS (origin-private file system) so a reload,
 * crash or OS tab-kill does not lose finished conversions. Falls back to
 * in-memory blobs where OPFS is unavailable. */
export interface StoredOutputMeta {
  id: string;
  inputName: string;
  inputBytes: number;
  outputName: string;
  settingsLabel: string;
  durationSec: number;
  finishedAtMs: number;
}

async function outputsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (!navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle('outputs', { create: true });
  } catch { return null; }
}

export async function openOutputWritable(id: string): Promise<{ writable: FileSystemWritableFileStream; finish: () => Promise<File> } | null> {
  const dir = await outputsDir();
  if (!dir) return null;
  try {
    const handle = await dir.getFileHandle(`${id}.bin`, { create: true });
    const writable = await handle.createWritable();
    return { writable, finish: () => handle.getFile() };
  } catch { return null; }
}

export async function saveOutputMeta(meta: StoredOutputMeta): Promise<void> {
  const dir = await outputsDir();
  if (!dir) return;
  try {
    const handle = await dir.getFileHandle(`${meta.id}.json`, { create: true });
    const w = await handle.createWritable();
    await w.write(JSON.stringify(meta));
    await w.close();
    void navigator.storage.persist?.().catch(() => false);
  } catch { /* persistence is best-effort */ }
}

export async function saveOutputBlob(id: string, blob: Blob): Promise<void> {
  const opened = await openOutputWritable(id);
  if (!opened) return;
  await opened.writable.write(blob);
  await opened.writable.close();
}

export async function listStoredOutputs(): Promise<Array<{ meta: StoredOutputMeta; blob: File }>> {
  const dir = await outputsDir();
  if (!dir) return [];
  const out: Array<{ meta: StoredOutputMeta; blob: File }> = [];
  try {
    for await (const entry of dir.values()) {
      if (!entry.name.endsWith('.json') || entry.kind !== 'file') continue;
      try {
        const meta = JSON.parse(await (await entry.getFile()).text()) as StoredOutputMeta;
        const bin = await dir.getFileHandle(`${meta.id}.bin`);
        out.push({ meta, blob: await bin.getFile() });
      } catch { /* skip corrupt/partial entries */ }
    }
  } catch { return []; }
  return out.sort((a, b) => b.meta.finishedAtMs - a.meta.finishedAtMs);
}

export async function deleteStoredOutput(id: string): Promise<void> {
  const dir = await outputsDir();
  if (!dir) return;
  await dir.removeEntry(`${id}.bin`).catch(() => undefined);
  await dir.removeEntry(`${id}.json`).catch(() => undefined);
}
