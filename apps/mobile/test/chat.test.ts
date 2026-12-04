import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentEvent, ServerFrame } from "@deckhand/protocol";
import { chatReducer, initialChat, type ChatState } from "../src/chat.ts";

const event = (e: AgentEvent): { type: "frame"; frame: ServerFrame } => ({ type: "frame", frame: { type: "agent_event", event: e } });

function run(...actions: Parameters<typeof chatReducer>[1][]): ChatState {
  return actions.reduce(chatReducer, initialChat);
}

test("a full turn with a tool and an approval", () => {
  const state = run(
    { type: "sent", text: "make a note" },
    event({ type: "turn_started", turnId: "t" }),
    event({ type: "assistant_text", turnId: "t", text: "On it." }),
    event({ type: "tool_call", turnId: "t", callId: "c1", tool: "write_file", summary: "Write a.txt", needsApproval: true }),
    event({ type: "approval_request", turnId: "t", callId: "c1", tool: "write_file", summary: "Write a.txt", detail: "hi" }),
    { type: "answered", callId: "c1", approved: true },
    { type: "frame", frame: { type: "approval_resolved", callId: "c1", approved: true, by: "Sid's iPhone" } },
    event({ type: "tool_result", turnId: "t", callId: "c1", ok: true, output: "Wrote a.txt" }),
    event({ type: "turn_finished", turnId: "t", stopReason: "end_turn" }),
  );
  assert.equal(state.working, false);
  assert.deepEqual(
    state.items.map((i) => i.kind),
    ["user", "assistant", "tool", "approval"],
  );
  const approval = state.items[3]!;
  assert.ok(approval.kind === "approval" && approval.state === "approved" && approval.by === "this iPhone");
  const tool = state.items[2]!;
  assert.ok(tool.kind === "tool" && tool.status === "ok");
});

test("approvals answered on the Mac show who answered", () => {
  const state = run(
    event({ type: "approval_request", turnId: "t", callId: "c1", tool: "run_command", summary: "Run: ls", detail: "ls" }),
    { type: "frame", frame: { type: "approval_resolved", callId: "c1", approved: false, by: "Mac" } },
  );
  const approval = state.items[0]!;
  assert.ok(approval.kind === "approval" && approval.state === "denied" && approval.by === "Mac");
});

test("a repeated approval request after reconnecting isn't shown twice", () => {
  const req = event({ type: "approval_request", turnId: "t", callId: "c1", tool: "run_command", summary: "Run: ls", detail: "ls" });
  assert.equal(run(req, req).items.length, 1);
});

test("messages from the Mac and failures show up", () => {
  const state = run(
    { type: "frame", frame: { type: "user_message", text: "list my files", from: "Mac" } },
    event({ type: "turn_failed", turnId: "t", message: "API key rejected" }),
  );
  assert.ok(state.items[0]!.kind === "user" && state.items[0]!.from === "Mac");
  assert.ok(state.items[1]!.kind === "notice" && state.items[1]!.tone === "error");
  assert.equal(state.working, false);
});
