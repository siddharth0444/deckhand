import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { AgentEvent, AgentMode, ToolName } from "@deckhand/protocol";
import type { Brain } from "./brain.ts";
import { findTool, TOOL_DEFINITIONS, ToolInputError } from "./tools.ts";
import { WorkspaceError, type Workspace } from "./workspace.ts";

export interface ApprovalRequest {
  turnId: string;
  callId: string;
  tool: ToolName;
  summary: string;
  /** Everything being approved, never cut short. */
  detail: string;
  warning?: string;
}

export interface AgentOptions {
  brain: Brain;
  workspace: Workspace;
  /** Called for every step, so the phone can show progress. */
  emit: (event: AgentEvent) => void;
  /** Resolves true when the user approves. Deny if the phone disconnects. */
  requestApproval: (request: ApprovalRequest) => Promise<boolean>;
  /** The most model round-trips allowed for one user message. */
  maxSteps?: number;
}

const DENIED = "The user denied this action on their phone. Don't retry it.";
const SHORT_OUTPUT = 600;

/**
 * The agent loop: send the conversation to the brain, run any tools it asks
 * for (after approval when needed), send back the results, and repeat until
 * it answers without calling a tool.
 */
export class Agent {
  private readonly brain: Brain;
  private readonly workspace: Workspace;
  private readonly emit: AgentOptions["emit"];
  private readonly requestApproval: AgentOptions["requestApproval"];
  private readonly maxSteps: number;
  private history: Anthropic.Beta.BetaMessageParam[] = [];
  private running: AbortController | null = null;

  constructor(options: AgentOptions) {
    this.brain = options.brain;
    this.workspace = options.workspace;
    this.emit = options.emit;
    this.requestApproval = options.requestApproval;
    this.maxSteps = options.maxSteps ?? 12;
  }

  get mode(): AgentMode {
    return this.brain.mode;
  }

  get busy(): boolean {
    return this.running !== null;
  }

  /** Starts a fresh conversation, and stops any turn still running. */
  reset(): void {
    this.running?.abort();
    this.history = [];
  }

  /** Handles one user message from start to finish. Never throws. */
  async send(text: string): Promise<void> {
    if (this.running) throw new Error("Agent is busy");
    const controller = new AbortController();
    this.running = controller;
    const turnId = randomUUID();
    const historyAtStart = this.history.length;
    this.emit({ type: "turn_started", turnId });

    try {
      this.history.push({ role: "user", content: text });
      const stopReason = await this.loop(turnId, controller.signal);
      this.emit({ type: "turn_finished", turnId, stopReason });
    } catch (err) {
      // Drop the half-finished turn so the history never holds a tool call
      // without its result. That would make every later request fail.
      this.history.length = historyAtStart;
      if (!controller.signal.aborted) {
        this.emit({ type: "turn_failed", turnId, message: describeError(err) });
      }
    } finally {
      this.running = null;
    }
  }

  private async loop(turnId: string, signal: AbortSignal): Promise<string> {
    for (let step = 0; step < this.maxSteps; step++) {
      const reply = await this.brain.next(this.history, TOOL_DEFINITIONS, signal);
      signal.throwIfAborted();

      // Append the whole reply, thinking blocks included, unchanged.
      this.history.push({ role: "assistant", content: reply.content });

      for (const block of reply.content) {
        if (block.type === "text" && block.text.trim() !== "") {
          this.emit({ type: "assistant_text", turnId, text: block.text });
        }
      }

      if (reply.stop_reason === "refusal") {
        this.emit({ type: "assistant_text", turnId, text: "Claude declined this request." });
        return "refusal";
      }
      if (reply.stop_reason === "pause_turn") continue;

      const calls = reply.content.filter(
        (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use",
      );
      if (calls.length === 0) return reply.stop_reason ?? "end_turn";
      if (reply.stop_reason === "max_tokens") {
        throw new Error("The reply was cut off before the tool call was complete. Try a smaller request.");
      }

      // Every result goes back in one user message.
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        results.push(await this.runTool(turnId, call, signal));
      }
      this.history.push({ role: "user", content: results });
    }

    this.emit({
      type: "assistant_text",
      turnId,
      text: `I stopped after ${this.maxSteps} steps so I don't run on forever. Say "continue" if you'd like me to keep going.`,
    });
    return "max_steps";
  }

  private async runTool(
    turnId: string,
    call: Anthropic.Beta.BetaToolUseBlock,
    signal: AbortSignal,
  ): Promise<Anthropic.Beta.BetaToolResultBlockParam> {
    const result = (content: string, isError = false): Anthropic.Beta.BetaToolResultBlockParam => {
      this.emit({ type: "tool_result", turnId, callId: call.id, ok: !isError, output: short(content) });
      return { type: "tool_result", tool_use_id: call.id, content, is_error: isError };
    };

    const tool = findTool(call.name);
    const input = call.input;
    if (!tool || typeof input !== "object" || input === null || Array.isArray(input)) {
      return result(`Unknown tool or bad input: ${call.name}`, true);
    }
    const args = input as Record<string, unknown>;

    let summary: string;
    let detail: string;
    try {
      summary = revealHidden(tool.summarize(args));
      detail = tool.detail(args);
    } catch (err) {
      return result(describeError(err), true);
    }

    this.emit({ type: "tool_call", turnId, callId: call.id, tool: tool.name, summary, needsApproval: tool.needsApproval });

    if (tool.needsApproval) {
      let warning: string | undefined;
      try {
        warning = await tool.check?.(args, this.workspace);
      } catch (err) {
        return result(describeError(err), true);
      }
      const request: ApprovalRequest = {
        turnId,
        callId: call.id,
        tool: tool.name,
        summary,
        detail: revealHidden(detail),
        ...(warning && { warning: revealHidden(warning) }),
      };
      this.emit({ type: "approval_request", ...request });
      const approved = await this.requestApproval(request);
      signal.throwIfAborted();
      if (!approved) return result(DENIED, true);
    }

    let output: string;
    let failed = false;
    try {
      output = await tool.run(args, this.workspace, signal);
    } catch (err) {
      output = describeError(err);
      failed = true;
    }
    // The conversation was reset while the tool ran, so nobody wants the result.
    signal.throwIfAborted();
    return result(output, failed);
  }
}

/**
 * Makes invisible characters visible, so what the user approves is what they
 * see. Control and text-direction characters can hide or reorder text.
 */
export function revealHidden(text: string): string {
  return text.replace(
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2060\u2066-\u2069\ufeff]|\r(?!\n)/g,
    (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`,
  );
}

function short(text: string): string {
  return text.length <= SHORT_OUTPUT ? text : `${text.slice(0, SHORT_OUTPUT)}…`;
}

/** Turns an error into a message that's safe and useful to show on the phone. */
export function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check it in the Mac app's settings.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key isn't allowed to use that model.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API. Wait a moment and try again.";
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the Anthropic API. Is the Mac online?";
  if (err instanceof Anthropic.APIError) return `Anthropic API error (${err.status ?? "unknown"}): ${err.message}`;
  if (err instanceof WorkspaceError || err instanceof ToolInputError) return err.message;
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return "That file or folder doesn't exist.";
    if (code === "EISDIR") return "That's a folder, not a file.";
    if (code === "ENOTDIR") return "That's a file, not a folder.";
    if (code === "EACCES" || code === "EPERM") return "macOS denied permission for that.";
    return err.message;
  }
  return String(err);
}
