import type { GrpcConstant } from "../core/types.js";
import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { fingerprintFiles, scanFiles } from "../scanner/file-scanner.js";

const run = promisify(execFile);

// Only an explicit checkout supplies Git provenance. An exported directory
// inside someone else's checkout must not inherit the enclosing commit.
export async function checkoutCommit(root:string) {
  try {
    const git = await lstat(resolve(root,".git"));
    if (!git.isDirectory() && !git.isFile()) return;
    const {stdout} = await run("git",["--no-optional-locks","rev-parse","--verify","HEAD"],{
      cwd:root, timeout:3000, windowsHide:true,
      env:{ NODE_ENV:process.env.NODE_ENV, PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, GIT_CEILING_DIRECTORIES:resolve(root,"..") },
    });
    const sha = stdout.trim();
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) return sha;
  } catch { /* No Git installation, unreadable checkout or unborn branch. */ }
}

export async function verifyMember(projectId:string,root:string, outputPath:string, revision:string|undefined, commit:string|undefined,
  ignore?:string[], discoveryRoot?:string, grpcConstants?:GrpcConstant[]) {
  // A preceding member can change while the next one is being analysed.
  // Recheck file identities without updating the first scan's cache.
  const {files} = await scanFiles(root,{ignore,discoveryRoot,readOnly:true,cachePath:resolve(outputPath,"cache/files.json")});
  if (fingerprintFiles(files,ignore,grpcConstants) !== revision || await checkoutCommit(root) !== commit) {
    throw new Error("Workspace changed during the scan (" + projectId + "). Run atlas scan again.");
  }
}
