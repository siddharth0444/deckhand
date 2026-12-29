/**
 * Try the agent from a terminal, without the apps:
 *
 *   npm run try -- "list my files"
 *   npm run try                      # interactive chat
 *
 * It uses DECKHAND_WORKSPACE as the workspace, or else a demo folder in the
 * temp directory with a few sample files. ANTHROPIC_API_KEY turns on real Claude.
 */
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { Agent, createBrain, Workspace } from "./index.ts";

// Read stdin as a queue of lines, so piped input (`printf 'y\n' | …`) works as
// well as typing. Once the input ends, every question gets an empty answer.
const rl = createInterface({ input: process.stdin });
const lines: string[] = [];
const waiting: ((line: string | null) => void)[] = [];
let inputClosed = false;
rl.on("line", (line) => (waiting.length ? waiting.shift()!(line) : lines.push(line)));
rl.on("close", () => {
  inputClosed = true;
  waiting.splice(0).forEach((w) => w(null));
});

function ask(prompt: string): Promise<string | null> {
  process.stdout.write(prompt);
  if (lines.length) return Promise.resolve(lines.shift()!);
  if (inputClosed) return Promise.resolve(null);
  return new Promise((resolve) => waiting.push(resolve));
}

async function demoWorkspace(): Promise<string> {
  const dir = path.join(os.tmpdir(), "deckhand-demo");
  await mkdir(dir, { recursive: true });
  const seed: Record<string, string> = {
    "notes.txt": "Deckhand demo notes\n- Call the bank on Monday\n- Renew passport\n",
    "todo.md": "# Todo\n- [ ] Finish the interview demo\n- [x] Set up the repo\n",
    "march-invoice.pdf": "%PDF-1.4 fake invoice\n",
    "april-invoice.pdf": "%PDF-1.4 fake invoice\n",
  };
  for (const [name, content] of Object.entries(seed)) {
    await writeFile(path.join(dir, name), content, { flag: "wx" }).catch(() => {});
  }
  return dir;
}

const color = (code: number) => (s: string) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = color(2);
const cyan = color(36);
const yellow = color(33);
const red = color(31);

const workspace = await Workspace.open(process.env.DECKHAND_WORKSPACE ?? (await demoWorkspace()));
const brain = createBrain(process.env.ANTHROPIC_API_KEY);

const agent = new Agent({
  brain,
  workspace,
  emit(event) {
    switch (event.type) {
      case "assistant_text":
        console.log(cyan(event.text));
        break;
      case "tool_call":
        console.log(dim(`→ ${event.summary}`));
        break;
      case "tool_result":
        console.log(dim(`  ${event.ok ? "✓" : "✗"} ${event.output.split("\n")[0]}`));
        break;
      case "turn_failed":
        console.log(red(`Error: ${event.message}`));
        break;
    }
  },
  async requestApproval(req) {
    console.log(yellow(`\n  Approval needed: ${req.summary}`));
    if (req.warning) console.log(red(`  ${req.warning}`));
    if (req.detail !== req.summary) console.log(dim(req.detail.replace(/^/gm, "  │ ")));
    const answer = await ask(yellow("  Approve? [y/N] "));
    if (answer === null) console.log();
    else if (!process.stdin.isTTY) console.log(answer);
    return /^y(es)?$/i.test((answer ?? "").trim());
  },
});

console.log(dim(`Deckhand · ${brain.mode} mode · workspace: ${workspace.root}\n`));

const oneShot = process.argv.slice(2).join(" ").trim();
if (oneShot) {
  console.log(`> ${oneShot}`);
  await agent.send(oneShot);
} else {
  for (;;) {
    const line = await ask("> ");
    if (line === null || /^(exit|quit)$/i.test(line.trim())) break;
    if (line.trim() !== "") await agent.send(line.trim());
  }
}
rl.close();
