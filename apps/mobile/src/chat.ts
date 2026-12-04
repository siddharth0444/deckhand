import type { AgentMode, ServerFrame, ToolName } from "@deckhand/protocol";

/** One row in the phone's chat. */
export type ChatItem =
  | { kind: "user"; id: string; text: string; from?: string }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "tool"; id: string; tool: ToolName; summary: string; status: "running" | "ok" | "failed"; output?: string }
  | {
      kind: "approval";
      id: string;
      summary: string;
      detail: string;
      state: "pending" | "approved" | "denied";
      by?: string;
    }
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

function update(items: ChatItem[], id: string, change: (item: ChatItem) => ChatItem): ChatItem[] {
  return items.map((item) => (item.id === id ? change(item) : item));
}

/** Folds one action into the chat. Pure, so it's easy to test. */
export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "sent":
      return { ...state, working: true, items: [...state.items, { kind: "user", id: nextId(), text: action.text }] };

    case "answered":
      return {
        ...state,
        items: update(state.items, action.callId, (item) =>
          item.kind === "approval" ? { ...item, state: action.approved ? "approved" : "denied", by: "this iPhone" } : item,
        ),
      };

    case "reset":
      return { ...state, items: [], working: false };

    case "frame":
      return applyFrame(state, action.frame);
  }
}

function applyFrame(state: ChatState, frame: ServerFrame): ChatState {
  switch (frame.type) {
    case "welcome":
      return { ...state, mac: { name: frame.macName, workspace: frame.workspaceName, mode: frame.mode } };

    case "user_message":
      return {
        ...state,
        working: true,
        items: [...state.items, { kind: "user", id: nextId(), text: frame.text, from: frame.from }],
      };

    case "approval_resolved":
      return {
        ...state,
        items: update(state.items, frame.callId, (item) =>
          item.kind === "approval"
            ? { ...item, state: frame.approved ? "approved" : "denied", by: item.by ?? frame.by }
            : item,
        ),
      };

    case "busy":
      return { ...state, items: [...state.items, { kind: "notice", id: nextId(), tone: "info", text: "Your Mac is still busy with the last request." }] };

    case "error":
      return { ...state, items: [...state.items, { kind: "notice", id: nextId(), tone: "error", text: frame.message }] };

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
          return {
            ...state,
            working: false,
            items: [...state.items, { kind: "notice", id: nextId(), tone: "error", text: event.message }],
          };
        case "assistant_text":
          return { ...state, items: [...state.items, { kind: "assistant", id: nextId(), text: event.text }] };
        case "tool_call":
          return {
            ...state,
            items: [...state.items, { kind: "tool", id: `tool-${event.callId}`, tool: event.tool, summary: event.summary, status: "running" }],
          };
        case "tool_result":
          return {
            ...state,
            items: update(state.items, `tool-${event.callId}`, (item) =>
              item.kind === "tool" ? { ...item, status: event.ok ? "ok" : "failed", output: event.output } : item,
            ),
          };
        case "approval_request":
          // A reconnecting phone can get the same request twice.
          if (state.items.some((item) => item.id === event.callId)) return state;
          return {
            ...state,
            working: true,
            items: [
              ...state.items,
              { kind: "approval", id: event.callId, summary: event.summary, detail: event.detail, state: "pending" },
            ],
          };
      }
    }
  }
}
