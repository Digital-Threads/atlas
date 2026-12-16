import { execFile, spawn } from "node:child_process";
import { release } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface BrowserLaunch {
  command: string;
  args: string[];
}

export function getBrowserLaunch(target: string, platform: NodeJS.Platform = process.platform): BrowserLaunch {
  if (platform === "win32") return { command: "explorer.exe", args: [target] };
  if (platform === "darwin") return { command: "open", args: [target] };
  return { command: "xdg-open", args: [target] };
}

function isWsl() {
  return process.platform === "linux" && Boolean(
    process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP || /microsoft/i.test(release()),
  );
}

async function launch({ command, args }: BrowserLaunch) {
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  await new Promise<void>((done, reject) => {
    child.once("error", reject);
    child.once("spawn", () => {
      if (command !== "xdg-open") return done();
      // A headless xdg-open can exit immediately with "no method available".
      // Other implementations stay alive as long as the browser itself.
      const timer = setTimeout(done, 750);
      child.once("exit", code => {
        clearTimeout(timer);
        if (code === 0) done();
        else reject(new Error("xdg-open could not open the viewer"));
      });
    });
  });
  child.unref();
}

async function openInWindows(target: string) {
  // Some wslview versions interpolate the argument into a PowerShell string.
  // Use a literal Explorer argument for unusual filenames or missing wslu.
  if (/^[\p{L}\p{N} ._:/()&-]+$/u.test(target)) {
    try {
      await run("wslview", [target], { timeout: 10000 });
      return;
    } catch { /* WSL also ships wslpath without the optional wslu package. */ }
  }
  const windowsTarget = /^https?:\/\//i.test(target)
    ? target
    : (await run("wslpath", ["-w", resolve(target)], { timeout: 5000 })).stdout.replace(/\r?\n$/, "");
  if (!windowsTarget) throw new Error("Could not convert the viewer path for Windows");
  await launch(getBrowserLaunch(windowsTarget, "win32"));
}

export async function openBrowser(target: string): Promise<void> {
  try {
    await launch(getBrowserLaunch(target));
  } catch (error) {
    if (!isWsl()) throw error;
    await openInWindows(target);
  }
}
