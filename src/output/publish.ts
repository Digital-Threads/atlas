import { hostname } from "node:os";
import { copyFile, readFile, link, lstat, mkdir, mkdtemp, open, readdir, rename, rm, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { retiredPreviews } from "./methods.js";
import { setTimeout as wait } from "node:timers/promises";

// A timestamp alone cannot distinguish an interrupted scan from a slow one.
// Old versions wrote only the PID. New locks also identify the local host.
async function abandoned(lock:string) {
  const info=await existing(lock);
  if (!info) return;
  if (!info.isFile() || info.nlink!==1 || info.size>512 ||
      (process.getuid && process.getuid()!==info.uid)) throw new Error("Cannot verify output lock: "+lock);
  const contents=await readFile(lock,"utf8").catch((error:NodeJS.ErrnoException)=>{
    if (error.code!=="ENOENT") throw error;
  });
  if (!contents) return; // A writer may still be recording its PID.
  const match=/^([1-9]\d{0,9})(?:\n([^\n]+))?$/.exec(contents);
  if (!match || Number(match[1])>0x7fffffff) throw new Error("Cannot verify output lock: "+lock);
  if (match[2] && match[2]!==hostname()) return;
  try {process.kill(Number(match[1]),0);}
  catch (error) {
    if ((error as NodeJS.ErrnoException).code==="ESRCH") return contents;
  }
}

// Only one contender can reclaim a given dead owner's lock. Re-read while
// holding the recovery file, since a different writer might already own it.
async function recoverWriter(lock:string) {
  const owner=await abandoned(lock);
  if (!owner) return false;
  const guard=lock+".recover-"+owner.split("\n")[0];
  const handle=await open(guard,"wx",0o600).catch((error:NodeJS.ErrnoException)=>{
    if (error.code!=="EEXIST") throw error;
  });
  if (!handle) return false;
  try {
    if (await abandoned(lock)!==owner) return false;
    await unlink(lock);
    return true;
  } finally {
    await handle.close();
    await unlink(guard);
  }
}

// Serialize writers across processes. Readers never see a partially written JSON file.
export async function withWriter<T>(root: string, work: () => Promise<T>) {
  await mkdir(root, {recursive:true});
  const lock = resolve(root, ".atlas-write.lock");
  const start = Date.now();
  for (;;) {
    const handle = await open(lock,"wx",0o600).catch((error:NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    if (handle) {
      try {
        await handle.writeFile(process.pid+"\n"+hostname());
        return await work();
      } finally {
        await handle.close();
        await unlink(lock);
      }
    }
    if (await recoverWriter(lock)) continue;
    if (Date.now()-start > 30000) throw new Error("Another scan is writing this output. Check the process recorded in " + lock);
    await wait(50);
  }
}

async function existing(file: string) {
  return lstat(file).catch((error:NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

// Only for generated files that are replaced by rename, never edited in place.
// Both names work as regular files, including if one is moved or removed.
export async function linkOrCopy(source: string, destination: string) {
  try {
    await link(source, destination);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!code || !["EPERM", "EACCES", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV", "EMLINK", "EINVAL"].includes(code)) throw error;
    await copyFile(source, destination);
  }
}

// Stage in the target filesystem, validate destinations and keep rollback files.
// No user directories are moved, including when --output points at a shared folder.
export async function publish(root: string, generate: (stage:string) => Promise<void>) {
  const stage = await mkdtemp(resolve(root,".atlas-stage-"));
  let cleanup = true;
  try {
    await generate(stage);
    const files = (await readdir(stage)).filter(file=>file !== "viewer");
    const retired = new Set<string>();
    if (await existing(resolve(stage,"viewer"))) {
      const viewer = resolve(root,"viewer");
      const info = await existing(viewer);
      if (info && !info.isDirectory()) throw new Error("Expected a viewer directory");
      await mkdir(viewer,{recursive:true});
      const next = await readdir(resolve(stage,"viewer"));
      for (const file of next) files.push("viewer/"+file);
      for (const file of await retiredPreviews(viewer,next)) retired.add(file);
      files.push(...retired);
    }
    const plan: {next?:string; target:string; previous?:string}[] = [];
    for (const file of files.sort((a,b)=>Number(a==="metadata.json")-Number(b==="metadata.json"))) {
      const target = resolve(root,file);
      const info = await existing(target);
      if (info && !info.isFile()) throw new Error("Expected a regular output file at " + file);
      if (info && file === "viewer/theme.local.css") continue;
      const previous = info ? resolve(stage,".previous-"+plan.length) : undefined;
      if (previous) await linkOrCopy(target,previous);
      plan.push({next:retired.has(file) ? undefined : resolve(stage,file),target,previous});
    }
    const done: typeof plan = [];
    try {
      for (const file of plan) {
        if (file.next) await rename(file.next,file.target);
        else await unlink(file.target);
        done.push(file);
      }
    } catch (error) {
      for (const file of done.reverse()) {
        try {
          if (file.previous) await rename(file.previous,file.target);
          else await unlink(file.target);
        } catch { cleanup = false; }
      }
      if (!cleanup) throw new Error("Unable to restore the complete snapshot. Backups retained in " + stage,{cause:error});
      throw error;
    }
  } finally {
    if (cleanup) await rm(stage,{recursive:true,force:true});
  }
}
