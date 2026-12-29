import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { ToolName } from "@deckhand/protocol";
import { COMMAND_TIMEOUT_MS, runCommand } from "./command.ts";
import type { Workspace } from "./workspace.ts";

/** Longest text a tool sends back to the model. */
const MAX_TOOL_OUTPUT = 20_000;
/** Longest shell output kept. */
const MAX_COMMAND_OUTPUT = 8_000;
const MAX_LIST_ENTRIES = 200;
/** A link longer than this, after the site name, gets a warning. */
const LONG_LINK = 200;

type Input = Record<string, unknown>;

export interface ToolSpec {
  name: ToolName;
  definition: Anthropic.Beta.BetaTool;
  /** True when a person must approve the call before it runs. */
  needsApproval: boolean;
  /** One line for the phone, such as "Write notes/todo.md". */
  summarize(input: Input): string;
  /** Everything the user is approving, in full. Never cut it short. */
  detail(input: Input): string;
  /**
   * Runs before the user is asked. It throws if the call can't work, so nobody
   * has to approve something that would fail, and it can return a warning.
   */
  check?(input: Input, ws: Workspace): Promise<string | undefined>;
  run(input: Input, ws: Workspace, signal?: AbortSignal): Promise<string>;
}

export class ToolInputError extends Error {}

function str(input: Input, key: string): string {
  const value = input[key];
  if (typeof value !== "string") {
    throw new ToolInputError(`"${key}" must be a string`);
  }
  return value;
}

/** A path for display: "." becomes "workspace". */
function shown(p: string): string {
  return p.trim() === "" || p.trim() === "." ? "workspace" : p;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n… [cut off, ${text.length - max} more characters]`;
}

/** Checks a move and returns the real paths. */
async function planMove(i: Input, ws: Workspace): Promise<{ from: string; to: string }> {
  const from = await ws.resolve(str(i, "from"));
  const to = await ws.resolve(str(i, "to"));
  if (from === ws.root) throw new ToolInputError("Can't move the workspace folder itself");
  await stat(from);
  if (await stat(to).catch(() => null)) {
    throw new ToolInputError(`${ws.display(to)} already exists`);
  }
  return { from, to };
}

/** The parsed link, or null when an app is to be opened. Throws if it's neither. */
function parseTarget(i: Input): URL | null {
  const kind = str(i, "kind");
  const target = str(i, "target");
  if (kind === "app") {
    // A path could launch something planted in the workspace.
    if (target.trim() === "" || target.includes("/")) throw new ToolInputError("Give the app's name, not a path");
    return null;
  }
  if (kind !== "url") throw new ToolInputError('"kind" must be "url" or "app"');
  const url = URL.canParse(target) ? new URL(target) : null;
  if (!url || !/^https?:$/.test(url.protocol)) throw new ToolInputError("Only http(s) URLs can be opened");
  return url;
}

/** Builds a strict JSON-schema tool definition. Every property is required. */
function define(
  name: ToolName,
  description: string,
  properties: Record<string, { type: "string"; description: string; enum?: string[] }>,
): Anthropic.Beta.BetaTool {
  return {
    name,
    description,
    strict: true,
    input_schema: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}

const pathProp = (what: string) => ({
  type: "string" as const,
  description: `${what}, relative to the workspace root. Use "." for the root itself.`,
});

export const TOOLS: ToolSpec[] = [
  {
    name: "list_files",
    definition: define(
      "list_files",
      "List the files and folders inside a folder in the workspace. Shows each entry's type and size.",
      { path: pathProp("Folder to list") },
    ),
    needsApproval: false,
    summarize: (i) => `List ${shown(str(i, "path"))}`,
    detail: (i) => str(i, "path"),
    async run(i, ws) {
      const dir = await ws.resolve(str(i, "path"));
      const entries = (await readdir(dir, { withFileTypes: true }))
        .filter((e) => !e.name.startsWith("."))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (entries.length === 0) return "(empty folder)";
      const lines = await Promise.all(
        entries.slice(0, MAX_LIST_ENTRIES).map(async (e) => {
          if (e.isDirectory()) return `[folder] ${e.name}/`;
          const size = (await stat(path.join(dir, e.name)).catch(() => null))?.size;
          return `[file]   ${e.name}${size === undefined ? "" : ` (${size} bytes)`}`;
        }),
      );
      if (entries.length > MAX_LIST_ENTRIES) {
        lines.push(`… and ${entries.length - MAX_LIST_ENTRIES} more`);
      }
      return lines.join("\n");
    },
  },
  {
    name: "read_file",
    definition: define("read_file", "Read a text file from the workspace.", {
      path: pathProp("File to read"),
    }),
    needsApproval: false,
    summarize: (i) => `Read ${shown(str(i, "path"))}`,
    detail: (i) => str(i, "path"),
    async run(i, ws) {
      const file = await ws.resolve(str(i, "path"));
      const buf = await readFile(file);
      if (buf.subarray(0, 8000).includes(0)) {
        return `${ws.display(file)} is a binary file (${buf.length} bytes), so it can't be shown as text.`;
      }
      return truncate(buf.toString("utf8"), MAX_TOOL_OUTPUT);
    },
  },
  {
    name: "write_file",
    definition: define(
      "write_file",
      "Create or overwrite a text file in the workspace. Creates any missing parent folders. The user must approve it first.",
      {
        path: pathProp("File to write"),
        content: { type: "string", description: "The full text to write to the file." },
      },
    ),
    needsApproval: true,
    summarize: (i) => `Write ${str(i, "path")} (${str(i, "content").length} chars)`,
    detail: (i) => str(i, "content"),
    async check(i, ws) {
      const file = await ws.resolve(str(i, "path"));
      const existing = await stat(file).catch(() => null);
      if (existing?.isDirectory()) throw new ToolInputError(`${ws.display(file)} is a folder, not a file`);
      if (existing) return `This replaces the ${ws.display(file)} you already have (${existing.size} bytes).`;
    },
    async run(i, ws) {
      const file = await ws.resolve(str(i, "path"));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, str(i, "content"), "utf8");
      return `Wrote ${ws.display(file)}`;
    },
  },
  {
    name: "move_file",
    definition: define(
      "move_file",
      "Move or rename a file or folder inside the workspace. Fails if the destination already exists. The user must approve it first.",
      {
        from: pathProp("Current path"),
        to: pathProp("New path. To move a file into a folder, include the file name, e.g. invoices/bill.pdf"),
      },
    ),
    needsApproval: true,
    summarize: (i) => `Move ${str(i, "from")} → ${str(i, "to")}`,
    detail: (i) => `${str(i, "from")} → ${str(i, "to")}`,
    async check(i, ws) {
      await planMove(i, ws);
      return undefined;
    },
    async run(i, ws) {
      const { from, to } = await planMove(i, ws);
      await mkdir(path.dirname(to), { recursive: true });
      await rename(from, to);
      return `Moved ${ws.display(from)} → ${ws.display(to)}`;
    },
  },
  {
    name: "make_folder",
    definition: define("make_folder", "Create a folder (and any missing parent folders) in the workspace.", {
      path: pathProp("Folder to create"),
    }),
    needsApproval: false,
    summarize: (i) => `Create folder ${str(i, "path")}`,
    detail: (i) => str(i, "path"),
    async run(i, ws) {
      const dir = await ws.resolve(str(i, "path"));
      await mkdir(dir, { recursive: true });
      return `Created folder ${ws.display(dir)}`;
    },
  },
  {
    name: "run_command",
    definition: define(
      "run_command",
      "Run a shell command on the user's Mac (zsh), with the workspace folder as the working directory. " +
        "Use it for tasks the other tools can't do, such as counting lines or converting files. " +
        "It runs in a sandbox: it can only read and change the user's files inside the workspace, it has no internet access, and it can't open or control apps. " +
        "Nothing it starts keeps running after it ends. " +
        `It is stopped after ${COMMAND_TIMEOUT_MS / 1000} seconds. The user must approve it first.`,
      { command: { type: "string", description: "The shell command to run." } },
    ),
    needsApproval: true,
    summarize: (i) => `Run: ${truncate(str(i, "command"), 80)}`,
    detail: (i) => str(i, "command"),
    async run(i, ws, signal) {
      const { status, output } = await runCommand(str(i, "command"), ws.root, { signal });
      return `(${status})\n${truncate(output.trim(), MAX_COMMAND_OUTPUT) || "(no output)"}`;
    },
  },
  {
    name: "open_on_mac",
    definition: define(
      "open_on_mac",
      "Open a web page in the Mac's default browser, or launch a Mac app by name. The user must approve it first.",
      {
        kind: { type: "string", enum: ["url", "app"], description: "What to open." },
        target: { type: "string", description: 'An http(s) URL, or an app name such as "Calculator".' },
      },
    ),
    // Opening a link sends whatever is in the link to that site, so it could
    // carry the contents of a file away.
    needsApproval: true,
    // The site name comes from the parsed link, so "https://bank.com@evil.com" shows as evil.com.
    summarize: (i) => `Open ${parseTarget(i)?.host ?? str(i, "target")}`,
    detail: (i) => parseTarget(i)?.href ?? str(i, "target"),
    async check(i) {
      const url = parseTarget(i);
      const extra = url ? url.href.length - url.origin.length : 0;
      if (url && extra > LONG_LINK) return `This link sends ${extra} characters of data to ${url.host}. Check it before you approve.`;
    },
    run(i) {
      const url = parseTarget(i);
      const target = url?.href ?? str(i, "target");
      return new Promise((resolve, reject) => {
        execFile("/usr/bin/open", url ? [target] : ["-a", target], { timeout: 10_000 }, (err, _out, stderr) => {
          if (err) reject(new ToolInputError(stderr.trim() || err.message));
          else resolve(`Opened ${target}`);
        });
      });
    },
  },
];

const BY_NAME = new Map<string, ToolSpec>(TOOLS.map((t) => [t.name, t]));

export function findTool(name: string): ToolSpec | undefined {
  return BY_NAME.get(name);
}

export const TOOL_DEFINITIONS: Anthropic.Beta.BetaTool[] = TOOLS.map((t) => t.definition);
