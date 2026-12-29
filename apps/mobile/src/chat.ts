import type { AgentMode, ServerFrame, ToolName } from "@deckhand/protocol";

export interface Approval {
  /** Everything being approved. The card must never cut it short silently. */
  detail: string;
  /** Something to notice first, e.g. that a file will be replaced. */
  warning?: string;
  state: "pending" | "approved" | "denied";
  /** Who answered: "this iPhone", "Mac", another phone, "timeout" or "reset". */
  by?: string;
}

export interface ToolStep {
  kind: "tool";
  /** The tool call id. */
  id: string;
  tool: ToolName;
  summary: string;
  status: "running" | "ok" | "failed";
  output?: string;
  approval?: Approval;
}

/** One row in the phone's chat. */
export type ChatItem =
  | { kind: "user"; id: string; text: string; from?: string }
  | { kind: "assistant"; id: string; text: string }
  | ToolStep
  | { kind: "notice"; id: string; text: string; tone: "info" | "error" };

export interface ChatState {
  items: ChatItem[];
  /** True while the Mac is working on a message. */
  working: boolean;
  mac: { name: string; workspace: string; mode: AgentMode } | null;
}

export type ChatAction =
  | { type: "frame"; frame: ServerFrame }
  | { type: "sent"; text: string }
  | { type: "answered"; callId: string; approved: boolean }
  | { type: "reset" };

export const initialChat: ChatState = { items: [], working: false, mac: null };

let counter = 0;
const nextId = () => `local-${++counter}`;

function updateTool(items: ChatItem[], id: string, change: (step: ToolStep) => ToolStep): ChatItem[] {
  return items.map((item) => (item.kind === "tool" && item.id === id ? change(item) : item));
}

function answer(step: ToolStep, approved: boolean, by: string): ToolStep {
  if (!step.approval || step.approval.state !== "pending") return step;
  return { ...step, approval: { ...step.approval, state: approved ? "approved" : "denied", by } };
}

/** Folds one action into the chat. Pure, so it's easy to test. */
export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "sent":
      return { ...state, working: true, items: [...state.items, { kind: "user", id: nextId(), text: action.text }] };
    case "answered":
      return { ...state, items: updateTool(state.items, action.callId, (s) => answer(s, action.approved, "this iPhone")) };
    case "reset":
      return { ...state, items: [], working: false };
    case "frame":
      return applyFrame(state, action.frame);
  }
}

function notice(state: ChatState, text: string, tone: "info" | "error"): ChatState {
  return { ...state, items: [...state.items, { kind: "notice", id: nextId(), text, tone }] };
}

function applyFrame(state: ChatState, frame: ServerFrame): ChatState {
  switch (frame.type) {
    case "welcome":
      return { ...state, mac: { name: frame.macName, workspace: frame.workspaceName, mode: frame.mode } };
    case "user_message":
      return { ...state, working: true, items: [...state.items, { kind: "user", id: nextId(), text: frame.text, from: frame.from }] };
    case "approval_resolved":
      return { ...state, items: updateTool(state.items, frame.callId, (s) => answer(s, frame.approved, frame.by)) };
    case "busy":
      return notice(state, "Your Mac is still busy with the last request.", "info");
    case "error":
      return notice(state, frame.message, "error");
    case "pong":
      return state;

    case "agent_event": {
      const event = frame.event;
      switch (event.type) {
        case "turn_started":
          return { ...state, working: true };
        case "turn_finished":
          return { ...state, working: false };
        case "turn_failed":
          return { ...notice(state, event.message, "error"), working: false };
        case "assistant_text":
          return { ...state, items: [...state.items, { kind: "assistant", id: nextId(), text: event.text }] };
        case "tool_call":
          if (state.items.some((i) => i.kind === "tool" && i.id === event.callId)) return state;
          return {
            ...state,
            items: [...state.items, { kind: "tool", id: event.callId, tool: event.tool, summary: event.summary, status: "running" }],
          };
        case "tool_result":
          return {
            ...state,
            items: updateTool(state.items, event.callId, (s) => ({ ...s, status: event.ok ? "ok" : "failed", output: event.output })),
          };
        case "approval_request": {
          const approval: Approval = { detail: event.detail, state: "pending", ...(event.warning && { warning: event.warning }) };
          const existing = state.items.find((i) => i.kind === "tool" && i.id === event.callId);
          if (existing) {
            // Already showing (a reconnect can send the same request again).
            if (existing.kind === "tool" && existing.approval) return state;
            return { ...state, working: true, items: updateTool(state.items, event.callId, (s) => ({ ...s, approval })) };
          }
          // A phone that joined mid-turn missed the tool_call, so add the step now.
          return {
            ...state,
            working: true,
            items: [...state.items, { kind: "tool", id: event.callId, tool: event.tool, summary: event.summary, status: "running", approval }],
          };
        }
      }
    }
  }
}

/** What the chat list draws: consecutive tool steps are grouped into one card. */
export type ChatRow =
  | Exclude<ChatItem, ToolStep>
  | { kind: "steps"; id: string; steps: ToolStep[] };

export function toRows(items: ChatItem[]): ChatRow[] {
  const rows: ChatRow[] = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (item.kind !== "tool") rows.push(item);
    else if (last?.kind === "steps") last.steps.push(item);
    else rows.push({ kind: "steps", id: `steps-${item.id}`, steps: [item] });
  }
  return rows;
}
