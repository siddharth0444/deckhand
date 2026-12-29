import { parseMarkdown, type AgentEvent, type Block, type Inline } from "@deckhand/protocol";
import type { DeckhandApi, DesktopState, FeedItem } from "../shared/ipc.ts";
import { icon, TOOL_ICONS, type IconName } from "./icons.ts";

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
  className?: string,
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}

function setIcon(id: string, name: IconName): void {
  $(id).replaceChildren(icon(name));
}

const time = () => new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// --- static icons -------------------------------------------------------------------

setIcon("brand-mark", "anchor");
setIcon("empty-mark", "anchor");
setIcon("phone-icon", "phone");
setIcon("folder-icon", "folder");
setIcon("claude-icon", "sparkle");
setIcon("plus-icon", "plus");
$("send").append(icon("arrowUp"));
for (const button of document.querySelectorAll<HTMLButtonElement>(".suggestion")) {
  button.prepend(icon((button.dataset.icon ?? "sparkle") as IconName));
}

// --- sidebar & title bar -----------------------------------------------------------------

/** null = automatic: show the QR code only while no phone is connected. */
let qrPreference: boolean | null = null;
let lastState: DesktopState | null = null;

async function renderState(): Promise<void> {
  const state = await api.getState();
  lastState = state;
  const connected = state.phones.length > 0;

  const connPill = $("conn-pill");
  connPill.className = `pill ${connected ? "online" : ""}`;
  connPill.replaceChildren(el("span", "dot"), connected ? `${state.phones.join(", ")} connected` : "No phone connected");

  const modePill = $("mode-pill");
  modePill.className = `pill ${state.mode}`;
  modePill.replaceChildren(icon("sparkle"), state.mode === "claude" ? "Claude" : "Demo mode");

  const connSub = $("conn-sub");
  connSub.textContent = connected ? `Connected · ${state.phones.join(", ")}` : state.problem ? "Can't pair right now" : "Not connected";
  connSub.className = `sub ${connected ? "ok" : ""}`;

  const showQr = qrPreference ?? !connected;
  const pairing = $("pairing");
  pairing.replaceChildren();
  if (state.problem) {
    pairing.append(el("div", "problem", icon("alert"), el("span", undefined, state.problem)));
  } else if (state.pairing && showQr) {
    const img = el("img", "qr");
    img.src = state.pairing.qrDataUrl;
    img.alt = "Pairing QR code";
    pairing.append(
      el(
        "div",
        "qr-wrap",
        img,
        el("p", "qr-caption", "Scan with the Deckhand app on your iPhone. Both devices must be on the same Wi-Fi."),
        el("p", "qr-address", `${state.pairing.host}:${state.pairing.port}`),
      ),
    );
  }
  const toggle = $<HTMLButtonElement>("toggle-qr");
  toggle.hidden = Boolean(state.problem);
  toggle.replaceChildren(icon("qr"), showQr ? "Hide pairing code" : "Show pairing code");

  $("workspace-name").textContent = state.workspacePath.split("/").filter(Boolean).at(-1) ?? state.workspacePath;
  $("workspace-path").textContent = state.workspacePath;

  $("claude-sub").textContent = state.mode === "claude" ? "Connected · claude-opus-5-5" : "Demo mode · no API key";
  $("claude-sub").className = `sub ${state.mode === "claude" ? "ok" : ""}`;
  $("key-saved").hidden = state.apiKeyHint === null;
  $("key-form").hidden = state.apiKeyHint !== null;
  $("key-hint").textContent = state.apiKeyHint ? `…${state.apiKeyHint}` : "";

  $("conv-sub").textContent = `Working in ${$("workspace-name").textContent}`;
}

$("toggle-qr").addEventListener("click", () => {
  const connected = (lastState?.phones.length ?? 0) > 0;
  qrPreference = !(qrPreference ?? !connected);
  void renderState();
});

$("new-code").addEventListener("click", async () => {
  if (confirm("Reset the pairing code? Phones paired with the old code will be disconnected and need to scan again.")) {
    qrPreference = true;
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

// --- Markdown -----------------------------------------------------------------------------

function inlines(parts: Inline[]): Node[] {
  return parts.map((p) => (p.kind === "bold" ? el("strong", undefined, p.text) : p.kind === "code" ? el("code", undefined, p.text) : document.createTextNode(p.text)));
}

function renderBlocks(blocks: Block[]): HTMLElement {
  const prose = el("div", "prose");
  for (const block of blocks) {
    if (block.kind === "paragraph") prose.append(el("p", undefined, ...inlines(block.inlines)));
    else if (block.kind === "heading") prose.append(el("h4", undefined, ...inlines(block.inlines)));
    else if (block.kind === "code") prose.append(el("pre", undefined, block.text));
    else prose.append(el(block.ordered ? "ol" : "ul", undefined, ...block.items.map((item) => el("li", undefined, ...inlines(item)))));
  }
  return prose;
}

// --- conversation -------------------------------------------------------------------------

const scroller = $("scroller");
const thread = $("thread");
const turns = new Map<string, { body: HTMLElement; typing: HTMLElement }>();
const steps = new Map<string, HTMLElement>();

function scrollToEnd(): void {
  requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight));
}

function add(node: HTMLElement): void {
  $("empty").hidden = true;
  thread.append(node);
  scrollToEnd();
}

function typingDots(): HTMLElement {
  return el("div", "typing", el("span"), el("span"), el("span"));
}

function turnFor(turnId: string): { body: HTMLElement; typing: HTMLElement } {
  let turn = turns.get(turnId);
  if (!turn) {
    const typing = typingDots();
    const body = el("div", "turn-body", typing);
    add(el("div", "turn", el("div", "avatar", icon("anchor")), body));
    turn = { body, typing };
    turns.set(turnId, turn);
  }
  return turn;
}

/** Adds content to a turn, just above its typing indicator. */
function addToTurn(turnId: string, node: HTMLElement): void {
  const turn = turnFor(turnId);
  turn.body.insertBefore(node, turn.typing.isConnected ? turn.typing : null);
  scrollToEnd();
}

/** The steps card at the end of the turn, or a new one. */
function stepsCard(turnId: string): HTMLElement {
  const turn = turnFor(turnId);
  const last = turn.typing.previousElementSibling ?? (turn.typing.isConnected ? null : turn.body.lastElementChild);
  if (last?.classList.contains("steps")) return last as HTMLElement;
  const card = el("div", "steps");
  addToTurn(turnId, card);
  return card;
}

function finishTurn(turnId: string): void {
  turns.get(turnId)?.typing.remove();
}

function onAgentEvent(event: AgentEvent): void {
  switch (event.type) {
    case "turn_started":
      turnFor(event.turnId);
      break;

    case "assistant_text":
      addToTurn(event.turnId, renderBlocks(parseMarkdown(event.text)));
      break;

    case "tool_call": {
      const status = el("span", "step-status", el("span", "spinner"));
      const row = el(
        "button",
        "step-row",
        el("span", "step-icon", icon(TOOL_ICONS[event.tool] ?? "sparkle")),
        el("span", "step-label", event.summary),
        status,
      );
      row.type = "button";
      const step = el("div", "step", row);
      step.dataset.status = "running";
      row.addEventListener("click", () => {
        if (step.classList.contains("has-output")) step.classList.toggle("open");
      });
      steps.set(event.callId, step);
      stepsCard(event.turnId).append(step);
      scrollToEnd();
      break;
    }

    case "tool_result": {
      const step = steps.get(event.callId);
      if (!step) break;
      const status = step.querySelector(".step-status")!;
      status.className = `step-status ${event.ok ? "ok" : "failed"}`;
      status.replaceChildren(icon(event.ok ? "check" : "x"));
      if (event.output.trim()) {
        step.classList.add("has-output");
        step.querySelector(".step-row")!.append(el("span", "chev", icon("chevron")));
        step.append(el("pre", "step-output", event.output));
        if (!event.ok) step.classList.add("open");
      }
      break;
    }

    case "approval_request":
      showApproval(event);
      break;

    case "turn_finished":
      finishTurn(event.turnId);
      break;

    case "turn_failed":
      addToTurn(event.turnId, el("div", "alert", icon("alert"), el("span", undefined, event.message)));
      finishTurn(event.turnId);
      break;
  }
}

function showApproval(event: Extract<AgentEvent, { type: "approval_request" }>): void {
  const step = steps.get(event.callId);
  if (!step || step.querySelector(".approval")) return;
  const approve = el("button", "btn btn-primary", icon("check"), "Approve");
  const deny = el("button", "btn", icon("x"), "Deny");
  approve.addEventListener("click", () => void api.answerApproval(event.callId, true));
  deny.addEventListener("click", () => void api.answerApproval(event.callId, false));
  const detail = event.detail !== event.summary ? el("pre", undefined, event.detail) : null;
  const more = el("div", "approval-more");
  step.append(
    el(
      "div",
      "approval",
      el("div", "approval-head", icon("shield"), "Needs your approval"),
      event.warning ? el("div", "approval-warning", icon("alert"), el("span", undefined, event.warning)) : null,
      detail,
      more,
      el("div", "approval-actions", approve, deny),
    ),
  );
  if (detail) {
    // While part of it is out of sight, say so. Scroll bars are often hidden.
    const lines = event.detail.trimEnd().split("\n").length;
    more.textContent = lines > 1 ? `↓ Scroll to see all ${lines} lines` : "↓ Scroll to see the rest";
    const update = () => (more.hidden = detail.scrollHeight - detail.clientHeight - detail.scrollTop <= 4);
    detail.addEventListener("scroll", update);
    new ResizeObserver(update).observe(detail);
    update();
  }
  scrollToEnd();
}

function resolveApproval(callId: string, approved: boolean, by: string): void {
  const step = steps.get(callId);
  const box = step?.querySelector(".approval");
  if (!step || !box) return;
  const who = by === "timeout" ? "No answer in time, so it was denied" : by === "reset" ? "Cancelled" : `${approved ? "Approved" : "Denied"} on ${by}`;
  box.replaceWith(el("div", `resolution ${approved ? "approved" : "denied"}`, icon(approved ? "check" : "x"), who));
}

function onFeed(item: FeedItem): void {
  switch (item.kind) {
    case "user":
      add(el("div", "user-row", el("span", "meta", `${item.from} · ${time()}`), el("div", "user-bubble", item.text)));
      break;
    case "agent":
      onAgentEvent(item.event);
      break;
    case "approval_answered":
      resolveApproval(item.callId, item.approved, item.by);
      break;
  }
}

api.onFeed(onFeed);
api.onStateChanged(() => void renderState());

// --- composer ---------------------------------------------------------------------------------

const textarea = $<HTMLTextAreaElement>("message");
const sendButton = $<HTMLButtonElement>("send");

function autosize(): void {
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  sendButton.disabled = textarea.value.trim() === "";
}

async function send(text: string): Promise<void> {
  if (text.trim() === "") return;
  const accepted = await api.send(text);
  if (!accepted) add(el("p", "note", "Deckhand is still working on the last request."));
}

textarea.addEventListener("input", autosize);
textarea.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $<HTMLFormElement>("composer").requestSubmit();
  }
});

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  void send(textarea.value);
  textarea.value = "";
  autosize();
});

for (const button of document.querySelectorAll<HTMLButtonElement>(".suggestion")) {
  button.addEventListener("click", () => void send(button.dataset.text ?? ""));
}

$("reset").addEventListener("click", async () => {
  await api.resetConversation();
  thread.replaceChildren();
  turns.clear();
  steps.clear();
  $("empty").hidden = false;
});

autosize();
void renderState();
// Refresh now and then too, in case the Wi-Fi address changes.
setInterval(() => void renderState(), 5000);
