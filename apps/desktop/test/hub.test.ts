import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { DemoBrain, Workspace } from "@deckhand/agent";
import { PROTOCOL_VERSION, type ServerFrame } from "@deckhand/protocol";
import { Hub } from "../src/main/hub.ts";

const TOKEN = "test-token-123";

async function startHub() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "deckhand-hub-"));
  const hub = new Hub({ macName: "Test Mac", token: TOKEN, workspace: await Workspace.open(dir), brain: new DemoBrain() });
  const port = await hub.start(0);
  return { hub, port, dir };
}

/** A fake phone: connects, keeps every frame, and can wait for a matching one. */
async function connectPhone(port: number, token = TOKEN) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  const frames: ServerFrame[] = [];
  const waiters: { match: (f: ServerFrame) => boolean; resolve: (f: ServerFrame) => void }[] = [];
  socket.on("message", (data) => {
    const frame = JSON.parse(data.toString()) as ServerFrame;
    frames.push(frame);
    for (const w of [...waiters]) {
      if (w.match(frame)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(frame);
      }
    }
  });
  const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
  await new Promise((resolve) => socket.once("open", resolve));
  socket.send(JSON.stringify({ type: "hello", protocol: PROTOCOL_VERSION, token, deviceName: "Test iPhone" }));

  const waitFor = (match: (f: ServerFrame) => boolean) =>
    new Promise<ServerFrame>((resolve, reject) => {
      const existing = frames.find(match);
      if (existing) return resolve(existing);
      const timer = setTimeout(() => reject(new Error("timed out waiting for frame")), 3000);
      waiters.push({ match, resolve: (f) => (clearTimeout(timer), resolve(f)) });
    });
  const send = (frame: object) => socket.send(JSON.stringify(frame));
  return { socket, frames, closed, waitFor, send };
}

const isEvent = (type: string) => (f: ServerFrame) => f.type === "agent_event" && f.event.type === type;

test("a phone with the wrong pairing code is disconnected", async () => {
  const { hub, port } = await startHub();
  const phone = await connectPhone(port, "wrong");
  assert.equal(await phone.closed, 4001);
  assert.deepEqual(hub.phoneNames(), []);
  await hub.stop();
});

test("a paired phone gets a welcome and can chat", async () => {
  const { hub, port } = await startHub();
  const phone = await connectPhone(port);
  const welcome = await phone.waitFor((f) => f.type === "welcome");
  assert.equal(welcome.type === "welcome" && welcome.mode, "demo");
  assert.deepEqual(hub.phoneNames(), ["Test iPhone"]);

  phone.send({ type: "user_message", text: "list my files" });
  await phone.waitFor(isEvent("turn_finished"));
  assert.ok(phone.frames.some(isEvent("tool_call")));
  phone.socket.close();
  await hub.stop();
});

test("approvals from the phone gate what the agent does", async () => {
  const { hub, port, dir } = await startHub();
  const phone = await connectPhone(port);
  phone.send({ type: "user_message", text: "create a file called hello.txt with hi there" });

  const request = await phone.waitFor(isEvent("approval_request"));
  assert.ok(request.type === "agent_event" && request.event.type === "approval_request");
  assert.notEqual(request.event.turnId, "");
  phone.send({ type: "approval_response", callId: request.event.callId, approved: true });

  await phone.waitFor(isEvent("turn_finished"));
  assert.equal(await readFile(path.join(dir, "hello.txt"), "utf8"), "hi there\n");
  phone.socket.close();
  await hub.stop();
});

test("a phone that reconnects mid-approval gets the approval card again", async () => {
  const { hub, port } = await startHub();
  const first = await connectPhone(port);
  first.send({ type: "user_message", text: "run echo hello" });
  await first.waitFor(isEvent("approval_request"));
  first.socket.close();
  await first.closed;

  const second = await connectPhone(port);
  const request = await second.waitFor(isEvent("approval_request"));
  assert.ok(request.type === "agent_event" && request.event.type === "approval_request");
  second.send({ type: "approval_response", callId: request.event.callId, approved: false });
  await second.waitFor(isEvent("turn_finished"));
  second.socket.close();
  await hub.stop();
});

test("a second message while busy gets a busy reply", async () => {
  const { hub, port } = await startHub();
  const phone = await connectPhone(port);
  phone.send({ type: "user_message", text: "run echo hello" });
  await phone.waitFor(isEvent("approval_request"));
  phone.send({ type: "user_message", text: "list my files" });
  await phone.waitFor((f) => f.type === "busy");
  phone.socket.close();
  await hub.stop();
});

test("changing the pairing code disconnects paired phones", async () => {
  const { hub, port } = await startHub();
  const phone = await connectPhone(port);
  await phone.waitFor((f) => f.type === "welcome");
  hub.setToken("new-token");
  assert.equal(await phone.closed, 4001);
  await hub.stop();
});

test("other screens see messages and approval answers", async () => {
  const { hub, port } = await startHub();
  const sender = await connectPhone(port);
  const watcher = await connectPhone(port);
  await watcher.waitFor((f) => f.type === "welcome");
  sender.send({ type: "user_message", text: "run echo hi" });
  const copy = await watcher.waitFor((f) => f.type === "user_message");
  assert.ok(copy.type === "user_message" && copy.text === "run echo hi");
  const request = await sender.waitFor(isEvent("approval_request"));
  assert.ok(request.type === "agent_event" && request.event.type === "approval_request");
  hub.answerApproval(request.event.callId, true);
  const resolved = await watcher.waitFor((f) => f.type === "approval_resolved");
  assert.ok(resolved.type === "approval_resolved" && resolved.approved && resolved.by === "Mac");
  await sender.waitFor(isEvent("turn_finished"));
  assert.ok(!sender.frames.some((f) => f.type === "user_message"), "sender doesn't get its own message back");
  sender.socket.close();
  watcher.socket.close();
  await hub.stop();
});
