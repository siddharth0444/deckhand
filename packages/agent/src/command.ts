import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** How long a command may run before it is stopped. */
export const COMMAND_TIMEOUT_MS = 30_000;
/** Longest output kept in memory. The tool cuts it shorter for the model. */
const MAX_BUFFER = 16_000;
/** How long to wait for the last output once the command itself has ended. */
const GRACE_MS = 500;

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * The macOS sandbox every shell command runs in. macOS enforces it, and child
 * processes inherit it.
 *
 * Everything is denied unless it's allowed here, so there is no network and no
 * way to open or script other apps. Commands can read the system folders
 * (that's where the tools live) but no user files outside the workspace.
 *
 * In this language the last matching rule wins.
 */
const SANDBOX_PROFILE = String.raw`
(version 1)
(deny default)

(allow process-exec process-fork)
(allow signal process-info* (target same-sandbox))
(allow sysctl-read)
(allow ipc-posix-sem)
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.system.logger")
  (global-name "com.apple.system.notification_center"))

; System folders are readable. Places that hold people's files are not.
(allow file-read*)
(deny file-read*
  (subpath "/Users") (subpath "/Volumes") (subpath "/Network")
  (subpath "/private/tmp") (subpath "/private/var/tmp") (subpath "/private/var/folders"))
(allow file-read-metadata
  (path-ancestors (param "WORKSPACE"))
  (path-ancestors (param "TMP"))
  (literal (param "SHARED_TMP")))

; mktemp and sips ignore TMPDIR and use the user's shared temp folder. Allow only
; their randomly named files. The folder can't be listed, so names can't be guessed.
(allow file-read* file-write*
  (require-all
    (subpath (param "SHARED_TMP"))
    (require-any
      (regex #"/tmp\.[A-Za-z0-9]+(/.*)?$")
      (regex #"/\.?[0-9A-F]+-[0-9A-F]+-[0-9A-F]+-[0-9A-F]+-[0-9A-F]+(-[A-Za-z0-9]+)?$"))))

(allow file-read* file-write*
  (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty")
  (literal "/dev/stdout") (literal "/dev/stderr") (subpath "/dev/fd"))
(allow file-read* file-write* (subpath (param "WORKSPACE")) (subpath (param "TMP")))
`;

/**
 * A fixed search path. The Command Line Tools come before /usr/bin because the
 * git and python3 there are stubs that need a cache outside the sandbox.
 */
const SEARCH_PATH = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/Library/Developer/CommandLineTools/usr/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
].join(":");

/** Only these variables reach a command, so secrets such as an API key don't. */
function commandEnv(tmp: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: SEARCH_PATH,
    LANG: process.env.LANG ?? "en_US.UTF-8",
    TMPDIR: `${tmp}/`,
    TMPPREFIX: path.join(tmp, "zsh"),
    // The user's own config is outside the sandbox, and git stops if it can't read it.
    XDG_CONFIG_HOME: tmp,
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
  for (const name of ["HOME", "USER", "LOGNAME"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

export interface CommandResult {
  /** Such as "exit code 0", "timed out" or "stopped". */
  status: string;
  output: string;
}

/**
 * Runs a shell command (zsh) that can only touch the workspace folder.
 * `workspace` must be a real path, without symlinks, because the sandbox
 * compares real paths.
 */
export async function runCommand(
  command: string,
  workspace: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<CommandResult> {
  const sharedTmp = await realpath(os.tmpdir());
  const tmp = await mkdtemp(path.join(sharedTmp, "deckhand-command-"));
  try {
    return await runSandboxed(command, workspace, sharedTmp, tmp, options);
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

function runSandboxed(
  command: string,
  workspace: string,
  sharedTmp: string,
  tmp: string,
  { timeoutMs = COMMAND_TIMEOUT_MS, signal }: { timeoutMs?: number; signal?: AbortSignal },
): Promise<CommandResult> {
  return new Promise((resolve) => {
    // There is deliberately no fallback: without the sandbox, nothing runs.
    const child = spawn(
      SANDBOX_EXEC,
      ["-p", SANDBOX_PROFILE, "-D", `WORKSPACE=${workspace}`, "-D", `TMP=${tmp}`, "-D", `SHARED_TMP=${sharedTmp}`, "/bin/zsh", "-c", command],
      {
        cwd: workspace,
        env: commandEnv(tmp),
        stdio: ["ignore", "pipe", "pipe"],
        // Its own process group, so everything it started can be stopped with it.
        detached: true,
      },
    );

    let output = "";
    let status = "stopped";
    let cutShort: string | null = null;
    let finished = false;

    const killGroup = () => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Nothing left to stop.
      }
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      killGroup();
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ status: cutShort ?? status, output });
    };
    const cut = (reason: string) => {
      cutShort ??= reason;
      killGroup();
      setTimeout(finish, GRACE_MS);
    };
    const onAbort = () => cut("stopped");
    const timer = setTimeout(() => cut("timed out"), timeoutMs);

    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        if (output.length < MAX_BUFFER) output += chunk;
      });
    }
    child.on("error", (err) => {
      status = `could not start: ${err.message}`;
      finish();
    });
    child.on("exit", (code, killedBy) => {
      status = code === null ? `killed by ${killedBy}` : `exit code ${code}`;
      // "close" normally follows at once. It doesn't when a background process
      // still holds the output open, so don't wait for that one.
      setTimeout(finish, GRACE_MS);
    });
    child.on("close", finish);

    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
}
