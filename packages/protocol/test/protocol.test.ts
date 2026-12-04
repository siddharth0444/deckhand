import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePairingUrl, encodePairingUrl, parseClientFrame, parseMarkdown } from "../src/index.ts";

test("pairing URL round-trips", () => {
  const info = { host: "192.168.1.20", port: 4520, token: "abc+/=123" };
  assert.deepEqual(decodePairingUrl(encodePairingUrl(info)), info);
});

test("pairing URL rejects junk", () => {
  assert.equal(decodePairingUrl("https://example.com"), null);
  assert.equal(decodePairingUrl("deckhand://pair?host=x&port=99999&token=t"), null);
  assert.equal(decodePairingUrl("deckhand://pair?host=x&port=1"), null);
});

test("parseClientFrame accepts valid frames", () => {
  assert.deepEqual(parseClientFrame('{"type":"user_message","text":"hi"}'), {
    type: "user_message",
    text: "hi",
  });
  assert.deepEqual(parseClientFrame('{"type":"approval_response","callId":"c1","approved":true}'), {
    type: "approval_response",
    callId: "c1",
    approved: true,
  });
});

test("parseClientFrame rejects malformed frames", () => {
  assert.equal(parseClientFrame("not json"), null);
  assert.equal(parseClientFrame("[]"), null);
  assert.equal(parseClientFrame('{"type":"user_message","text":"   "}'), null);
  assert.equal(parseClientFrame('{"type":"approval_response","callId":"c1","approved":"yes"}'), null);
  assert.equal(parseClientFrame('{"type":"rm -rf"}'), null);
});

test("markdown subset: lists, code, bold", () => {
  const blocks = parseMarkdown("Here you go:\n- **notes.txt** · 6 bytes\n- `todo.md`\n\n```\nls -la\n```\n1. one\n2. two");
  assert.deepEqual(blocks.map((b) => b.kind), ["paragraph", "list", "code", "list"]);
  assert.deepEqual(blocks[1], {
    kind: "list",
    ordered: false,
    items: [
      [{ kind: "bold", text: "notes.txt" }, { kind: "text", text: " · 6 bytes" }],
      [{ kind: "code", text: "todo.md" }],
    ],
  });
  assert.deepEqual(blocks[2], { kind: "code", text: "ls -la" });
  assert.equal(blocks[3]!.kind === "list" && blocks[3]!.ordered, true);
});
