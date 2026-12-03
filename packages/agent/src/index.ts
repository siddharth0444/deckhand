import type { Brain } from "./brain.ts";
import { ClaudeBrain } from "./claude-brain.ts";
import { DemoBrain } from "./demo-brain.ts";

export { Agent, describeError, type AgentOptions, type ApprovalRequest } from "./agent.ts";
export type { Brain, BrainReply } from "./brain.ts";
export { ClaudeBrain, CLAUDE_MODEL } from "./claude-brain.ts";
export { DemoBrain, DEMO_HELP } from "./demo-brain.ts";
export { TOOLS, findTool } from "./tools.ts";
export { Workspace, WorkspaceError } from "./workspace.ts";

/** Uses real Claude when there's an API key, and demo mode otherwise. */
export function createBrain(apiKey: string | undefined): Brain {
  return apiKey && apiKey.trim() !== "" ? new ClaudeBrain({ apiKey: apiKey.trim() }) : new DemoBrain();
}
