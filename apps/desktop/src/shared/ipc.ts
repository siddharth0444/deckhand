import type { AgentEvent, AgentMode } from "@deckhand/protocol";
import type { FeedItem } from "../main/hub.ts";

export type { FeedItem };

/** Everything the Mac window needs to draw itself. */
export interface DesktopState {
  macName: string;
  mode: AgentMode;
  workspacePath: string;
  /** Last 4 characters of the saved key, or null when none is saved. */
  apiKeyHint: string | null;
  pairing: { url: string; qrDataUrl: string; host: string; port: number } | null;
  /** Why phones can't connect right now, if something is wrong. */
  problem: string | null;
  phones: string[];
  busy: boolean;
  pendingApprovals: AgentEvent[];
}

export type SaveKeyResult = { ok: true } | { ok: false; message: string };

/** The API the preload script exposes to the window as `window.deckhand`. */
export interface DeckhandApi {
  getState(): Promise<DesktopState>;
  chooseWorkspace(): Promise<void>;
  revealWorkspace(): Promise<void>;
  saveApiKey(key: string): Promise<SaveKeyResult>;
  removeApiKey(): Promise<void>;
  newPairingCode(): Promise<void>;
  send(text: string): Promise<boolean>;
  answerApproval(callId: string, approved: boolean): Promise<void>;
  resetConversation(): Promise<void>;
  onFeed(listener: (item: FeedItem) => void): void;
  onStateChanged(listener: () => void): void;
}

export const CHANNELS = {
  getState: "deckhand:get-state",
  chooseWorkspace: "deckhand:choose-workspace",
  revealWorkspace: "deckhand:reveal-workspace",
  saveApiKey: "deckhand:save-api-key",
  removeApiKey: "deckhand:remove-api-key",
  newPairingCode: "deckhand:new-pairing-code",
  send: "deckhand:send",
  answerApproval: "deckhand:answer-approval",
  resetConversation: "deckhand:reset-conversation",
  feed: "deckhand:feed",
  stateChanged: "deckhand:state-changed",
} as const;
