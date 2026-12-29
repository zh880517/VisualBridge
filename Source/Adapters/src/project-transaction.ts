import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, copyFile, constants } from "node:fs/promises";
import path from "node:path";
import { missing, projectFilePath } from "./project-paths.js";

export const sha256 = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");
export class ProjectConflict extends Error {}
export interface Change {
  readonly path: string;
  readonly before: string | null;
  readonly bytes: Uint8Array | null;
}

interface Item {
  path: string;
  before: string | null;
  after: string | null;
}
interface Journal {
  id: string;
  committed: boolean;
  items: Item[];
}

async function durable(file: string, bytes: string | Uint8Array) {
  const stream = await open(file, "wx");
  try {
    await stream.writeFile(bytes);
    await stream.sync();
  } finally { await stream.close(); }
}
async function digest(file: string) {
  try { return sha256(await readFile(file)); }
  catch (error) { if (missing(error)) return null; throw error; }
}

async function locate(root: string, id: string, item: Item) {
  const file = await projectFilePath(root, item.path);
  const stem = file + ".vbtx-" + id;
  return { file, stage: stem + ".stage", backup: stem + ".original" };
}

async function finish(root: string, journalFile: string, journal: Journal) {
  if (!/^[0-9a-f-]{36}$/u.test(journal.id) || typeof journal.committed !== "boolean") throw new Error("Invalid transaction journal");
  const paths = await Promise.all(journal.items.map(item => locate(root, journal.id, item)));
  // 先核对全部载体，再回滚。遇到外部字节时原地保留现场供人工恢复。
  for (const [i, item] of journal.items.entries()) {
    const { file, backup, stage } = paths[i]!;
    const current = await digest(file);
    const prior = await digest(backup);
    const pending = await digest(stage);
    if ((pending !== null && pending !== item.after) || (prior !== null && prior !== item.before)
        || (journal.committed ? current !== item.after :
          current !== item.before && !((current === null || current === item.after) && prior === item.before))) {
      throw new Error("Transaction recovery requires inspection: " + item.path);
    }
  }
  for (const [i, item] of journal.items.entries()) {
    const { file, backup, stage } = paths[i]!;
    if (!journal.committed) {
      const current = await digest(file);
      if (current !== item.before) {
        if (current !== null && current !== item.after) throw new Error("Unexpected external edit: " + item.path);
        if (current !== null) await rm(file);
        if (item.before !== null) await copyFile(backup, file, constants.COPYFILE_EXCL);
      }
      if (await digest(file) !== item.before) throw new Error("Rollback failed: " + item.path);
    }
    await rm(backup, { force: true });
    await rm(stage, { force: true });
  }
  await rm(journalFile);
}

async function publish(root: string, journalFile: string, changes: readonly Change[]) {
  const id = randomUUID();
  const seen = new Set<string>();
  const items = changes.map(change => {
    const key = change.path.normalize().toLowerCase();
    if (seen.has(key) || key.startsWith(".visualbridge/")) throw new Error("Conflicting mutation: " + change.path);
    seen.add(key);
    return { path: change.path, before: change.before, after: change.bytes === null ? null : sha256(change.bytes) };
  });
  const journal: Journal = { id, items, committed: false };
  const paths = await Promise.all(items.map(item => locate(root, id, item)));
  const prepared: string[] = [];
  let published = false;
  const temporary = journalFile + "." + id;
  const checkpoint = async () => {
    await durable(temporary, JSON.stringify(journal));
    await rename(temporary, journalFile);
  };
  try {
    for (const [i, change] of changes.entries()) {
      const { file, stage } = paths[i]!;
      if (await digest(file) !== change.before) throw new ProjectConflict(change.path);
      if (change.bytes !== null) {
        await mkdir(path.dirname(file), { recursive: true });
        await durable(stage, change.bytes);
        prepared.push(stage);
      }
    }
    await checkpoint();
    published = true;
    for (const item of items) {
      const { file, stage, backup } = await locate(root, id, item);
      if (await digest(file) !== item.before) throw new ProjectConflict(item.path);
      if (item.before !== null) {
        await rename(file, backup);
        if (await digest(backup) !== item.before) throw new ProjectConflict(item.path);
      }
      if (item.after !== null) await copyFile(stage, file, constants.COPYFILE_EXCL);
    }
    for (const [i, item] of items.entries()) {
      if (await digest(paths[i]!.file) !== item.after) throw new ProjectConflict(item.path);
    }
    journal.committed = true;
    await checkpoint();
  } finally {
    await rm(temporary, { force: true });
    if (published) await finish(root, journalFile, JSON.parse(await readFile(journalFile, "utf8")));
    else for (const stage of prepared) await rm(stage, { force: true });
  }
}

export async function withProjectLock<T>(root: string, run: (commit: (changes: readonly Change[]) => Promise<void>) => Promise<T>): Promise<T> {
  const lock = await projectFilePath(root, ".visualbridge/write.lock");
  const journal = await projectFilePath(root, ".visualbridge/transaction.json");
  await mkdir(path.dirname(lock), { recursive: true });
  try { await durable(lock, String(process.pid)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const pid = Number(await readFile(lock, "utf8"));
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new ProjectConflict("Project lock pending");
    try { process.kill(pid, 0); throw new ProjectConflict("Project locked"); }
    catch (probe) { if ((probe as NodeJS.ErrnoException).code !== "ESRCH") throw new ProjectConflict("Project locked"); }
    // 失主锁只允许一个恢复者接管。
    const recovery = lock + ".recovering";
    await durable(recovery, String(process.pid));
    try {
      if (Number(await readFile(lock, "utf8")) !== pid) throw new ProjectConflict("Project locked");
      await rename(recovery, lock);
    } finally { await rm(recovery, { force: true }); }
  }
  try {
    const existing = await readFile(journal, "utf8").catch(error => { if (!missing(error)) throw error; });
    if (existing !== undefined) await finish(root, journal, JSON.parse(existing));
    return await run(changes => publish(root, journal, changes));
  } finally { await rm(lock); }
}
