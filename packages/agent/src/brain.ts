import type Anthropic from "@anthropic-ai/sdk";
import type { AgentMode } from "@deckhand/protocol";

/** The parts of a model response the agent loop uses. */
export type BrainReply = Pick<Anthropic.Beta.BetaMessage, "content" | "stop_reason">;

/**
 * Decides the next step of the conversation: some text, tool calls, or both.
 * `ClaudeBrain` asks the real model. `DemoBrain` follows simple rules so the
 * app works without an API key.
 */
export interface Brain {
  readonly mode: AgentMode;
  next(
    messages: Anthropic.Beta.BetaMessageParam[],
    tools: Anthropic.Beta.BetaTool[],
    signal?: AbortSignal,
  ): Promise<BrainReply>;
}
