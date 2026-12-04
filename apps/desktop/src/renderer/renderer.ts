import type { AgentEvent } from "@deckhand/protocol";
import type { DeckhandApi, DesktopState, FeedItem } from "../shared/ipc.ts";

declare global {
  interface Window {
    deckhand: DeckhandApi;
  }
}

const api = window.deckhand;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Builds an element. Text always goes in as textContent, never as HTML. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string } = {},
  ...children: (Node | null)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  for (const child of children) if (child) node.append(child);
  return node;
}

// --- sidebar -----------------------------------------------------------------------

async function renderState(): Promise<void> {
  const state: DesktopState = await api.getState();

  const mode = $("mode");
  mode.textContent = state.mode === "claude" ? "Claude" : "Demo mode";
  mode.className = `pill ${state.mode}`;

  const pairing = $("pairing");
  pairing.replaceChildren();
  if (state.problem) {
    pairing.append(el("p", { className: "problem", text: state.problem }));
  } else if (state.pairing) {
    const img = el("img", { className: "qr" });
    img.src = state.pairing.qrDataUrl;
    img.alt = "Pairing QR code";
    pairing.append(
      img,
      el("p", { className: "hint", text: "Open Deckhand on your iPhone and scan this code. Both devices need to be on the same Wi-Fi." }),
      el("p", { className: "address", text: `${state.pairing.host}:${state.pairing.port}` }),
    );
  }

  const phones = $("phones");
  const connected = state.phones.length > 0;
  phones.replaceChildren(
    el("span", { className: `dot ${connected ? "on" : ""}` }),
    el("span", { text: connected ? `${state.phones.join(", ")} connected` : "Waiting for a phone…" }),
  );

  $("workspace").textContent = state.workspacePath;

  $("key-saved").hidden = state.apiKeyHint === null;
  $("key-form").hidden = state.apiKeyHint !== null;
  $("key-hint").textContent = state.apiKeyHint ? `(…${state.apiKeyHint})` : "";
}

$("new-code").addEventListener("click", async () => {
  if (confirm("Make a new pairing code? Phones paired with the old code will be disconnected.")) {
    await api.newPairingCode();
  }
});
$("choose-workspace").addEventListener("click", () => void api.chooseWorkspace());
$("reveal-workspace").addEventListener("click", () => void api.revealWorkspace());
$("remove-key").addEventListener("click", () => void api.removeApiKey());

$("key-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>("key-input");
  const error = $("key-error");
  const button = (event.target as HTMLFormElement).querySelector("button")!;
  button.disabled = true;
  button.textContent = "Checking…";
  const result = await api.saveApiKey(input.value);
  button.disabled = false;
  button.textContent = "Save";
  error.hidden = result.ok;
  if (result.ok) input.value = "";
  else error.textContent = result.message;
});

// --- activity feed -------------------------------------------------------------------

const feed = $<HTMLOListElement>("feed");
const toolRows = new Map<string, { summary: HTMLElement; body: HTMLDetailsElement }>();
const approvals = new Map<string, HTMLElement>();
let working: HTMLElement | null = null;

function append(node: HTMLElement): void {
  $("empty").hidden = true;
  if (working) feed.insertBefore(node, working);
  else feed.append(node);
  feed.scrollTop = feed.scrollHeight;
}

function setWorking(on: boolean): void {
  if (on && !working) {
    working = el("li", { className: "working", text: "Working" });
    feed.append(working);
  } else if (!on && working) {
    working.remove();
    working = null;
  }
}

const TOOL_ICONS: Record<string, string> = {
  list_files: "📂",
  read_file: "📄",
  write_file: "✏️",
  move_file: "↪️",
  make_folder: "📁",
  run_command: "⌨️",
  open_on_mac: "🚀",
};

function onAgentEvent(event: AgentEvent): void {
  switch (event.type) {
    case "turn_started":
      setWorking(true);
      break;
    case "assistant_text":
      append(el("li", { className: "msg agent", text: event.text }));
      break;
    case "tool_call": {
      const summary = el("summary", { text: `${TOOL_ICONS[event.tool] ?? "•"} ${event.summary}` });
      const body = el("details", {}, summary);
      toolRows.set(event.callId, { summary, body });
      append(el("li", { className: "tool" }, body));
      break;
    }
    case "tool_result": {
      const row = toolRows.get(event.callId);
      if (!row) break;
      row.summary.append(" ", el("span", { className: event.ok ? "ok" : "bad", text: event.ok ? "✓" : "✗" }));
      row.body.append(el("pre", { text: event.output }));
      break;
    }
    case "approval_request":
      showApproval(event);
      break;
    case "turn_finished":
      setWorking(false);
      break;
    case "turn_failed":
      setWorking(false);
      append(el("li", { className: "failed", text: `⚠️ ${event.message}` }));
      break;
  }
}

function showApproval(event: Extract<AgentEvent, { type: "approval_request" }>): void {
  if (approvals.has(event.callId)) return;
  const approve = el("button", { className: "primary", text: "Approve" });
  const deny = el("button", { text: "Deny" });
  const buttons = el("div", { className: "row" }, approve, deny);
  const card = el(
    "li",
    { className: "approval" },
    el("strong", { text: "Approval needed" }),
    el("span", { text: event.summary }),
    event.detail !== event.summary ? el("pre", { text: event.detail }) : null,
    buttons,
  );
  approve.addEventListener("click", () => void api.answerApproval(event.callId, true));
  deny.addEventListener("click", () => void api.answerApproval(event.callId, false));
  approvals.set(event.callId, card);
  append(card);
}

function onFeed(item: FeedItem): void {
  switch (item.kind) {
    case "user":
      append(el("li", { className: "from", text: `From ${item.from}` }));
      append(el("li", { className: "msg user", text: item.text }));
      break;
    case "agent":
      onAgentEvent(item.event);
      break;
    case "approval_answered": {
      const card = approvals.get(item.callId);
      if (!card) break;
      card.querySelector(".row")?.remove();
      const who = item.by === "timeout" ? "Timed out, so it was denied" : item.by === "reset" ? "Cancelled" : `${item.approved ? "Approved" : "Denied"} on ${item.by}`;
      card.append(el("div", { className: "answer", text: `${item.approved ? "✓" : "✗"} ${who}` }));
      break;
    }
  }
}

api.onFeed(onFeed);
api.onStateChanged(() => void renderState());

// --- composer --------------------------------------------------------------------------

async function send(text: string): Promise<void> {
  if (text.trim() === "") return;
  const accepted = await api.send(text);
  if (!accepted) append(el("li", { className: "failed", text: "Deckhand is still busy with the last request." }));
}

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>("message");
  void send(input.value);
  input.value = "";
});

for (const chip of document.querySelectorAll<HTMLButtonElement>(".chip")) {
  chip.addEventListener("click", () => void send(chip.textContent ?? ""));
}

$("reset").addEventListener("click", async () => {
  await api.resetConversation();
  feed.replaceChildren();
  toolRows.clear();
  approvals.clear();
  working = null;
  $("empty").hidden = false;
});

// Refresh now and then too, in case the Wi-Fi address changes.
void renderState();
setInterval(() => void renderState(), 5000);
