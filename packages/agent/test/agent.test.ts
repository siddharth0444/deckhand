import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentEvent } from "@deckhand/protocol";
import { Agent, DemoBrain, Workspace, type Brain, type BrainReply } from "../src/index.ts";

async function tempWorkspace(files: Record<string, string> = {}): Promise<Workspace> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "deckhand-test-"));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
  return Workspace.open(dir);
}

function makeAgent(brain: Brain, workspace: Workspace, approve: boolean | ((summary: string) => boolean) = true) {
  const events: AgentEvent[] = [];
  const agent = new Agent({
    brain,
    workspace,
    emit: (e) => events.push(e),
    requestApproval: async (r) => (typeof approve === "function" ? approve(r.summary) : approve),
  });
  return { agent, events };
}

const texts = (events: AgentEvent[]) =>
  events.flatMap((e) => (e.type === "assistant_text" ? [e.text] : []));

// --- workspace sandbox ---------------------------------------------------------

test("workspace rejects paths that escape the root", async () => {
  const ws = await tempWorkspace();
  await assert.rejects(ws.resolve("../outside.txt"), /outside the workspace/);
  await assert.rejects(ws.resolve("/etc/passwd"), /outside the workspace/);
  await assert.rejects(ws.resolve("a/../../b"), /outside the workspace/);
  assert.equal(await ws.resolve("a/b.txt"), path.join(ws.root, "a/b.txt"));
  assert.equal(await ws.resolve("."), ws.root);
});

test("workspace rejects symlinks that point outside", async () => {
  const ws = await tempWorkspace();
  const outside = await mkdtemp(path.join(os.tmpdir(), "deckhand-outside-"));
  await symlink(outside, path.join(ws.root, "sneaky"));
  await assert.rejects(ws.resolve("sneaky/file.txt"), /outside the workspace/);
});

test("workspace rejects links to files that don't exist yet", async () => {
  const ws = await tempWorkspace();
  const outside = await mkdtemp(path.join(os.tmpdir(), "deckhand-outside-"));
  // Writing to this link would create the file outside the workspace.
  await symlink(path.join(outside, "new.txt"), path.join(ws.root, "innocent.txt"));
  await assert.rejects(ws.resolve("innocent.txt"), /broken link/);
});

// --- demo brain, end to end ----------------------------------------------------

test("demo: lists files", async () => {
  const ws = await tempWorkspace({ "notes.txt": "hello" });
  const { agent, events } = makeAgent(new DemoBrain(), ws);
  await agent.send("list my files");
  assert.match(texts(events).join("\n"), /notes\.txt/);
  assert.equal(events.at(-1)?.type, "turn_finished");
});

test("demo: writes a file only after approval", async () => {
  const ws = await tempWorkspace();
  const { agent, events } = makeAgent(new DemoBrain(), ws, true);
  await agent.send("create a file called todo.md with buy milk");
  assert.equal(await readFile(path.join(ws.root, "todo.md"), "utf8"), "buy milk\n");
  assert.ok(events.some((e) => e.type === "approval_request"));
});

test("demo: denied write leaves the disk untouched", async () => {
  const ws = await tempWorkspace();
  const { agent, events } = makeAgent(new DemoBrain(), ws, false);
  await agent.send("create a file called todo.md with buy milk");
  assert.deepEqual(await readdir(ws.root), []);
  assert.match(texts(events).join("\n"), /left that alone/);
});

test("demo: moves all pdfs into a folder over several steps", async () => {
  const ws = await tempWorkspace({ "a.pdf": "1", "b.PDF": "2", "notes.txt": "x" });
  const { agent } = makeAgent(new DemoBrain(), ws);
  await agent.send("move all pdf files into Invoices");
  assert.deepEqual((await readdir(path.join(ws.root, "Invoices"))).sort(), ["a.pdf", "b.PDF"]);
  assert.deepEqual(await readdir(ws.root).then((l) => l.sort()), ["Invoices", "notes.txt"]);
});

// --- loop behaviour with a scripted brain ---------------------------------------

class ScriptedBrain implements Brain {
  readonly mode = "claude" as const;
  calls = 0;
  private readonly steps: (BrainReply | Error)[];
  constructor(steps: (BrainReply | Error)[]) {
    this.steps = steps;
  }
  async next(): Promise<BrainReply> {
    const step = this.steps[this.calls++];
    if (!step) throw new Error("script ran out");
    if (step instanceof Error) throw step;
    return step;
  }
}

const toolUse = (id: string, name: string, input: object) =>
  ({ type: "tool_use", id, name, input }) as unknown as BrainReply["content"][number];
const textBlock = (text: string) => ({ type: "text", text, citations: null }) as BrainReply["content"][number];

test("tool errors go back to the model instead of crashing the turn", async () => {
  const ws = await tempWorkspace();
  const brain = new ScriptedBrain([
    { content: [toolUse("t1", "read_file", { path: "../../etc/passwd" })], stop_reason: "tool_use" },
    { content: [textBlock("That's outside the workspace.")], stop_reason: "end_turn" },
  ]);
  const { agent, events } = makeAgent(brain, ws);
  await agent.send("read the passwords");
  const result = events.find((e) => e.type === "tool_result");
  assert.ok(result && result.type === "tool_result" && !result.ok);
  assert.equal(events.at(-1)?.type, "turn_finished");
});

test("a failed turn is rolled back so the next turn starts clean", async () => {
  const ws = await tempWorkspace({ "a.txt": "x" });
  const brain = new ScriptedBrain([
    { content: [toolUse("t1", "list_files", { path: "." })], stop_reason: "tool_use" },
    new Error("network down"),
    { content: [textBlock("hi again")], stop_reason: "end_turn" },
  ]);
  const { agent, events } = makeAgent(brain, ws);
  await agent.send("first");
  assert.equal(events.at(-1)?.type, "turn_failed");
  await agent.send("second");
  assert.equal(events.at(-1)?.type, "turn_finished");
  assert.equal((agent as unknown as { history: unknown[] }).history.length, 2);
});

test("the loop stops at maxSteps", async () => {
  const ws = await tempWorkspace();
  const looping: BrainReply = { content: [toolUse("t", "list_files", { path: "." })], stop_reason: "tool_use" };
  const brain = new ScriptedBrain(Array(20).fill(looping));
  const agent = new Agent({ brain, workspace: ws, emit: () => {}, requestApproval: async () => true, maxSteps: 3 });
  await agent.send("go");
  assert.equal(brain.calls, 3);
});
