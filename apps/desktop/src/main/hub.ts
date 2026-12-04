import { timingSafeEqual } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { Agent, type Brain, type Workspace } from "@deckhand/agent";
import {
  parseClientFrame,
  PROTOCOL_VERSION,
  type AgentEvent,
  type ServerFrame,
} from "@deckhand/protocol";

/** How long the agent waits for an approval before treating it as "deny". */
const APPROVAL_TIMEOUT_MS = 5 * 60_000;
/** A connection must say hello with the right token within this time. */
const HELLO_TIMEOUT_MS = 5_000;
const HEARTBEAT_MS = 20_000;

/** What the Mac window shows in its activity feed. */
export type FeedItem =
  | { kind: "user"; text: string; from: string }
  | { kind: "agent"; event: AgentEvent }
  | { kind: "approval_answered"; callId: string; approved: boolean; by: string };

interface Phone {
  socket: WebSocket;
  deviceName: string;
  alive: boolean;
}

interface PendingApproval {
  event: Extract<AgentEvent, { type: "approval_request" }>;
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
}

export interface HubOptions {
  macName: string;
  token: string;
  workspace: Workspace;
  brain: Brain;
}

/**
 * The Mac side of Deckhand: one WebSocket server, one agent, and any number of
 * paired phones. Every paired phone (and the Mac window) sees the same feed,
 * and any of them can answer an approval.
 *
 * Events: "feed" (FeedItem) and "phones" (string[]).
 */
export class Hub extends EventEmitter {
  private readonly macName: string;
  private token: string;
  private workspace: Workspace;
  private brain: Brain;
  private agent: Agent;
  private readonly phones = new Set<Phone>();
  private readonly pending = new Map<string, PendingApproval>();
  private http: Server | null = null;
  private wss: WebSocketServer | null = null;
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(options: HubOptions) {
    super();
    this.macName = options.macName;
    this.token = options.token;
    this.workspace = options.workspace;
    this.brain = options.brain;
    this.agent = this.createAgent();
  }

  get mode() {
    return this.agent.mode;
  }

  get workspaceRoot(): string {
    return this.workspace.root;
  }

  get busy(): boolean {
    return this.agent.busy;
  }

  phoneNames(): string[] {
    return [...this.phones].map((p) => p.deviceName);
  }

  pendingApprovals(): AgentEvent[] {
    return [...this.pending.values()].map((p) => p.event);
  }

  // --- lifecycle -------------------------------------------------------------

  /** Starts listening on all network interfaces. Resolves with the bound port. */
  start(port: number): Promise<number> {
    const http = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("Deckhand is running. Pair from the iPhone app.\n");
    });
    const wss = new WebSocketServer({ server: http, maxPayload: 64 * 1024 });
    wss.on("connection", (socket) => this.onConnection(socket));
    this.http = http;
    this.wss = wss;

    this.heartbeat = setInterval(() => {
      for (const phone of this.phones) {
        if (!phone.alive) {
          phone.socket.terminate();
          continue;
        }
        phone.alive = false;
        phone.socket.ping();
      }
    }, HEARTBEAT_MS);

    return new Promise((resolve, reject) => {
      http.once("error", reject);
      http.listen(port, "0.0.0.0", () => {
        http.off("error", reject);
        const address = http.address();
        resolve(typeof address === "object" && address ? address.port : port);
      });
    });
  }

  async stop(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.agent.reset();
    this.denyAllPending();
    for (const phone of this.phones) phone.socket.terminate();
    this.phones.clear();
    await new Promise<void>((resolve) => this.wss?.close(() => resolve()) ?? resolve());
    await new Promise<void>((resolve) => this.http?.close(() => resolve()) ?? resolve());
  }

  // --- configuration from the Mac window ---------------------------------------

  /** Swaps the workspace and/or brain. This starts a fresh conversation. */
  reconfigure(changes: { workspace?: Workspace; brain?: Brain }): void {
    this.agent.reset();
    this.denyAllPending();
    if (changes.workspace) this.workspace = changes.workspace;
    if (changes.brain) this.brain = changes.brain;
    this.agent = this.createAgent();
    this.broadcastWelcome();
  }

  /** A new pairing token disconnects every phone paired with the old one. */
  setToken(token: string): void {
    this.token = token;
    for (const phone of this.phones) phone.socket.close(4001, "Pairing code changed");
  }

  /** Sends a message as if it came from a phone. Handy for testing on the Mac. */
  sendFromMac(text: string): boolean {
    return this.handleUserMessage(text, "Mac");
  }

  answerApproval(callId: string, approved: boolean, by = "Mac"): void {
    const entry = this.pending.get(callId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(callId);
    this.publish({ kind: "approval_answered", callId, approved, by });
    entry.resolve(approved);
  }

  resetConversation(): void {
    this.agent.reset();
    this.denyAllPending();
  }

  // --- internals ---------------------------------------------------------------

  private createAgent(): Agent {
    const agent = new Agent({
      brain: this.brain,
      workspace: this.workspace,
      emit: (event) => {
        // Events from an agent that has since been replaced are dropped.
        if (agent === this.agent) this.publish({ kind: "agent", event });
      },
      requestApproval: (request) =>
        new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => this.answerApproval(request.callId, false, "timeout"), APPROVAL_TIMEOUT_MS);
          this.pending.set(request.callId, {
            event: { type: "approval_request", ...request },
            resolve,
            timer,
          });
        }),
    });
    return agent;
  }

  private publish(item: FeedItem): void {
    this.emit("feed", item);
    if (item.kind === "agent") this.broadcast({ type: "agent_event", event: item.event });
    if (item.kind === "approval_answered") {
      this.broadcast({ type: "approval_resolved", callId: item.callId, approved: item.approved, by: item.by });
    }
  }

  private handleUserMessage(text: string, from: string, origin?: WebSocket): boolean {
    if (this.agent.busy) return false;
    this.emit("feed", { kind: "user", text, from } satisfies FeedItem);
    // The phone that sent it already shows it, so only the others get a copy.
    for (const phone of this.phones) {
      if (phone.socket !== origin) this.send(phone.socket, { type: "user_message", text, from });
    }
    void this.agent.send(text);
    return true;
  }

  private denyAllPending(): void {
    for (const callId of [...this.pending.keys()]) this.answerApproval(callId, false, "reset");
  }

  private onConnection(socket: WebSocket): void {
    let phone: Phone | null = null;
    const helloTimer = setTimeout(() => socket.close(4000, "No hello"), HELLO_TIMEOUT_MS);

    socket.on("pong", () => {
      if (phone) phone.alive = true;
    });

    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      const frame = parseClientFrame(data.toString());
      if (!frame) {
        this.send(socket, { type: "error", message: "Malformed message" });
        return;
      }

      if (!phone) {
        if (frame.type !== "hello") {
          socket.close(4001, "Say hello first");
          return;
        }
        if (!this.tokenMatches(frame.token)) {
          socket.close(4001, "Wrong pairing code");
          return;
        }
        if (frame.protocol !== PROTOCOL_VERSION) {
          socket.close(4002, "Please update the app");
          return;
        }
        clearTimeout(helloTimer);
        phone = { socket, deviceName: frame.deviceName.slice(0, 60) || "iPhone", alive: true };
        this.phones.add(phone);
        this.send(socket, this.welcome());
        // A phone that reconnects mid-turn still gets the approval cards.
        for (const event of this.pendingApprovals()) this.send(socket, { type: "agent_event", event });
        this.emit("phones", this.phoneNames());
        return;
      }

      switch (frame.type) {
        case "user_message":
          if (!this.handleUserMessage(frame.text, phone.deviceName, socket)) this.send(socket, { type: "busy" });
          break;
        case "approval_response":
          this.answerApproval(frame.callId, frame.approved, phone.deviceName);
          break;
        case "reset":
          this.resetConversation();
          break;
        case "ping":
          this.send(socket, { type: "pong" });
          break;
        case "hello":
          break;
      }
    });

    socket.on("close", () => {
      clearTimeout(helloTimer);
      if (phone && this.phones.delete(phone)) this.emit("phones", this.phoneNames());
    });
    socket.on("error", () => socket.terminate());
  }

  private tokenMatches(candidate: string): boolean {
    const a = Buffer.from(candidate);
    const b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private welcome(): ServerFrame {
    return {
      type: "welcome",
      protocol: PROTOCOL_VERSION,
      macName: this.macName,
      workspaceName: this.workspace.name,
      mode: this.agent.mode,
    };
  }

  private broadcastWelcome(): void {
    this.broadcast(this.welcome());
  }

  private broadcast(frame: ServerFrame): void {
    for (const phone of this.phones) this.send(phone.socket, frame);
  }

  private send(socket: WebSocket, frame: ServerFrame): void {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
  }
}
