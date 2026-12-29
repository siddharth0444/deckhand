/**
 * The wire protocol between the Deckhand phone app and the Deckhand Mac app.
 *
 * Both sides send JSON text frames over one WebSocket. Every frame has a `type`
 * field, so each side can switch on it safely.
 */

export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 4520;

// ---------------------------------------------------------------------------
// Agent events: what the agent is doing, streamed from the Mac to the phone.
// ---------------------------------------------------------------------------

/** Tool names the agent can call. Shared so the phone can show friendly labels. */
export type ToolName =
  | "list_files"
  | "read_file"
  | "write_file"
  | "move_file"
  | "make_folder"
  | "run_command"
  | "open_on_mac";

export type AgentEvent =
  /** The agent started working on a user message. */
  | { type: "turn_started"; turnId: string }
  /** Text from the assistant, sent as complete chunks. */
  | { type: "assistant_text"; turnId: string; text: string }
  /** The agent wants to run a tool. If `needsApproval` is set, an `approval_request` follows. */
  | {
      type: "tool_call";
      turnId: string;
      callId: string;
      tool: ToolName;
      /** Short sentence such as "Write notes/todo.md (120 chars)". */
      summary: string;
      needsApproval: boolean;
    }
  /** The tool finished. `output` is cut short so it fits on a phone screen. */
  | {
      type: "tool_result";
      turnId: string;
      callId: string;
      ok: boolean;
      output: string;
    }
  /** The agent is paused until the user approves or denies this call. */
  | {
      type: "approval_request";
      turnId: string;
      callId: string;
      tool: ToolName;
      summary: string;
      /** Everything being approved, never cut short: the whole command, file or link. */
      detail: string;
      /** Something to notice before approving, e.g. that a file will be replaced. */
      warning?: string;
    }
  /** The agent finished the turn. */
  | { type: "turn_finished"; turnId: string; stopReason: string }
  | { type: "turn_failed"; turnId: string; message: string };

// ---------------------------------------------------------------------------
// Frames sent from the phone to the Mac
// ---------------------------------------------------------------------------

export type ClientFrame =
  /** First frame after connecting. `token` comes from the pairing QR code. */
  | { type: "hello"; protocol: number; token: string; deviceName: string }
  | { type: "user_message"; text: string }
  | { type: "approval_response"; callId: string; approved: boolean }
  /** Clear the conversation and start fresh. */
  | { type: "reset" }
  | { type: "ping" };

// ---------------------------------------------------------------------------
// Frames sent from the Mac to the phone
// ---------------------------------------------------------------------------

export type AgentMode = "claude" | "demo";

export type ServerFrame =
  | {
      type: "welcome";
      protocol: number;
      macName: string;
      /** The workspace folder's name only, never the full path. */
      workspaceName: string;
      mode: AgentMode;
    }
  | { type: "agent_event"; event: AgentEvent }
  /** Someone answered an approval, on this phone, another phone or the Mac. */
  | { type: "approval_resolved"; callId: string; approved: boolean; by: string }
  /** A message sent from the Mac or another phone, so every screen shows the same chat. */
  | { type: "user_message"; text: string; from: string }
  /** The Mac is busy with an earlier message. */
  | { type: "busy" }
  | { type: "error"; message: string }
  | { type: "pong" };

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------

/** What the Mac encodes in its pairing QR code. */
export interface PairingInfo {
  host: string;
  port: number;
  token: string;
}

// URLSearchParams is only partly implemented in React Native, so the query
// string is built and parsed by hand.

export function encodePairingUrl(info: PairingInfo): string {
  const query = [
    `host=${encodeURIComponent(info.host)}`,
    `port=${info.port}`,
    `token=${encodeURIComponent(info.token)}`,
  ].join("&");
  return `deckhand://pair?${query}`;
}

export function decodePairingUrl(url: string): PairingInfo | null {
  const prefix = "deckhand://pair?";
  if (!url.startsWith(prefix)) return null;
  const params = new Map<string, string>();
  for (const part of url.slice(prefix.length).split("&")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    try {
      params.set(part.slice(0, eq), decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " ")));
    } catch {
      return null;
    }
  }
  const host = params.get("host");
  const port = Number(params.get("port"));
  const token = params.get("token");
  if (!host || !token || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return null;
  }
  return { host, port, token };
}

// ---------------------------------------------------------------------------
// Parsing incoming frames safely
// ---------------------------------------------------------------------------

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses and checks a frame from the phone. Returns null for anything malformed. */
export function parseClientFrame(raw: string): ClientFrame | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data)) return null;
  switch (data.type) {
    case "hello":
      return typeof data.token === "string" &&
        typeof data.deviceName === "string" &&
        typeof data.protocol === "number"
        ? { type: "hello", token: data.token, deviceName: data.deviceName, protocol: data.protocol }
        : null;
    case "user_message":
      return typeof data.text === "string" && data.text.trim() !== ""
        ? { type: "user_message", text: data.text }
        : null;
    case "approval_response":
      return typeof data.callId === "string" && typeof data.approved === "boolean"
        ? { type: "approval_response", callId: data.callId, approved: data.approved }
        : null;
    case "reset":
      return { type: "reset" };
    case "ping":
      return { type: "ping" };
    default:
      return null;
  }
}

export * from "./markdown.ts";
