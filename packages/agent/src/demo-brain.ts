import { randomUUID } from "node:crypto";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { Brain, BrainReply } from "./brain.ts";

type Block = Anthropic.Beta.BetaContentBlock;
type MessageParam = Anthropic.Beta.BetaMessageParam;
type ToolCall = { name: string; input: Record<string, string> };

export const DEMO_HELP = `I'm running in demo mode (no Claude API key yet), so I only understand a few phrases:
• "list my files" or "what's in invoices"
• "read notes.txt"
• "create a file called todo.md with buy milk"
• "make a folder called Archive"
• "move report.pdf to Archive"
• "move all pdf files into Invoices"
• "run ls -la"
• "open https://example.com" or "open Calculator"

Add an Anthropic API key in the Mac app and I'll understand anything.`;

function text(t: string): Block {
  return { type: "text", text: t, citations: null } as Block;
}

function toolUse(call: ToolCall): Block {
  return { type: "tool_use", id: `toolu_demo_${randomUUID()}`, name: call.name, input: call.input } as Block;
}

function reply(blocks: Block[], stop: BrainReply["stop_reason"]): BrainReply {
  return { content: blocks, stop_reason: stop };
}

function act(intro: string, calls: ToolCall[]): BrainReply {
  return reply([text(intro), ...calls.map(toolUse)], "tool_use");
}

function say(t: string): BrainReply {
  return reply([text(t)], "end_turn");
}

const unquote = (s: string) => s.trim().replace(/^["'`]|["'`]$/g, "").trim();

/**
 * A rule-based stand-in for Claude. It builds the same `tool_use` blocks a
 * real model would, so the whole agent loop (tools, approvals, events) runs
 * end to end without an API key.
 */
export class DemoBrain implements Brain {
  readonly mode = "demo" as const;

  async next(messages: MessageParam[]): Promise<BrainReply> {
    const last = messages.at(-1);
    if (!last || last.role !== "user") return say(DEMO_HELP);

    const request = lastUserText(messages);
    if (typeof last.content !== "string") {
      return this.afterTools(messages, request);
    }
    return this.plan(request);
  }

  /** The first step for a fresh request. */
  private plan(request: string): BrainReply {
    let m: RegExpMatchArray | null;

    if ((m = request.match(/\ball (?:the |my )?\.?(\w{1,6}) files? (?:in)?to (?:a |the )?(?:folder )?(?:called |named )?(.+)$/i))) {
      return act(`Let me look for .${m[1]!.toLowerCase()} files first.`, [{ name: "list_files", input: { path: "." } }]);
    }
    if ((m = request.match(/\bmove\s+(\S+)\s+(?:in)?to\s+(.+)$/i))) {
      const from = unquote(m[1]!);
      let to = unquote(m[2]!);
      if (path.extname(to) === "") to = path.join(to, path.basename(from));
      return act("Moving it now.", [{ name: "move_file", input: { from, to } }]);
    }
    if ((m = request.match(/\b(?:create|write|make)\s+(?:a\s+)?(?:new\s+)?(?:file|note)\s+(?:called\s+|named\s+)?(\S+)(?:\s+(?:with|saying|containing|that says)\s+([\s\S]+))?$/i))) {
      const file = unquote(m[1]!);
      const content = m[2] ? unquote(m[2]) + "\n" : "";
      return act(`I'll create ${file}.`, [{ name: "write_file", input: { path: file, content } }]);
    }
    if ((m = request.match(/\b(?:create|make)\s+(?:a\s+)?(?:new\s+)?folder\s+(?:called\s+|named\s+)?(.+)$/i))) {
      return act("Creating the folder.", [{ name: "make_folder", input: { path: unquote(m[1]!) } }]);
    }
    if ((m = request.match(/\bopen\s+((?:https?:\/\/|www\.)\S+)/i))) {
      const url = m[1]!.startsWith("www.") ? `https://${m[1]}` : m[1]!;
      return act("Opening it on your Mac.", [{ name: "open_on_mac", input: { kind: "url", target: url } }]);
    }
    if ((m = request.match(/\b(?:read|show me|open|summari[sz]e|what(?:'s| is) in)\s+(?:the\s+file\s+)?(\S+\.\w{1,5})\b/i))) {
      return act(`Reading ${unquote(m[1]!)}.`, [{ name: "read_file", input: { path: unquote(m[1]!) } }]);
    }
    if ((m = request.match(/^\s*(?:please\s+)?run\s+([\s\S]+)$/i))) {
      return act("I'll run that in the workspace.", [{ name: "run_command", input: { command: unquote(m[1]!) } }]);
    }
    if ((m = request.match(/\b(?:open|launch|start)\s+(?:the\s+)?([A-Za-z][\w ]*?)(?:\s+app)?\s*$/i))) {
      return act(`Opening ${m[1]}.`, [{ name: "open_on_mac", input: { kind: "app", target: m[1]! } }]);
    }
    if (/\b(list|files|folders?|ls|what(?:'s| is) in)\b/i.test(request)) {
      const where = request.match(/\b(?:in|inside)\s+(?:the\s+|my\s+)?["']?([\w.\-\/]+)["']?(?:\s+folder)?\s*\??$/i);
      const dir = where && !/^(here|workspace|it)$/i.test(where[1]!) ? where[1]! : ".";
      return act("Taking a look.", [{ name: "list_files", input: { path: dir } }]);
    }
    if (/^\s*(hi|hello|hey|yo)\b/i.test(request)) {
      return say(`Hi! I'm Deckhand. ${DEMO_HELP}`);
    }
    return say(`Sorry, I didn't catch that. ${DEMO_HELP}`);
  }

  /** The next step after tool results come back. */
  private afterTools(messages: MessageParam[], request: string): BrainReply {
    const results = toolResults(messages.at(-1)!);
    const calls = toolCalls(messages.at(-2));
    const rounds = messages.filter((m) => m.role === "assistant").length - assistantCountBefore(messages);

    // The bulk move: round 1 listed the folder, so now plan the moves.
    const bulk = request.match(/\ball (?:the |my )?\.?(\w{1,6}) files? (?:in)?to (?:a |the )?(?:folder )?(?:called |named )?(.+)$/i);
    if (bulk && rounds === 1 && calls[0]?.name === "list_files" && results[0] && !results[0].isError) {
      const ext = `.${bulk[1]!.toLowerCase()}`;
      const folder = unquote(bulk[2]!);
      const files = [...results[0].text.matchAll(/^\[file\]\s+(.+?)(?: \(\d+ bytes\))?$/gm)]
        .map((f) => f[1]!)
        .filter((name) => name.toLowerCase().endsWith(ext));
      if (files.length === 0) return say(`I didn't find any ${ext} files in the workspace.`);
      return act(`Found ${files.length} ${ext} file${files.length === 1 ? "" : "s"}. I'll put them in ${folder}.`, [
        { name: "make_folder", input: { path: folder } },
        ...files.map((f) => ({ name: "move_file", input: { from: f, to: path.join(folder, f) } })),
      ]);
    }

    // Otherwise, sum up what happened.
    const lines: string[] = [];
    results.forEach((r, i) => {
      const call = calls[i];
      if (r.isError) {
        lines.push(/denied/i.test(r.text) ? "Okay, I left that alone." : `That didn't work: ${r.text}`);
      } else if (call?.name === "list_files") {
        lines.push(`Here's what's in ${call.input.path === "." ? "your workspace" : `**${call.input.path}**`}:\n${listingToMarkdown(r.text)}`);
      } else if (call?.name === "read_file") {
        const body = r.text.length > 1500 ? r.text.slice(0, 1500) + "…" : r.text;
        lines.push(`Here's **${call.input.path}**:\n\`\`\`\n${body.trimEnd()}\n\`\`\``);
      } else if (call?.name === "run_command") {
        lines.push(`Here's the output:\n\`\`\`\n${r.text.trimEnd()}\n\`\`\``);
      } else {
        lines.push(`✓ ${r.text}`);
      }
    });
    return say(lines.join("\n\n") || "Done.");
  }
}

/** Turns list_files output into a Markdown bullet list. */
function listingToMarkdown(listing: string): string {
  if (listing.startsWith("(empty")) return "The folder is empty.";
  return listing
    .split("\n")
    .map((line) => {
      const file = line.match(/^\[file\]\s+(.+?)(?: \((\d+) bytes\))?$/);
      if (file) return `- \`${file[1]}\`${file[2] ? ` · ${formatBytes(Number(file[2]))}` : ""}`;
      const folder = line.match(/^\[folder\]\s+(.+)$/);
      if (folder) return `- **${folder[1]}**`;
      return `- ${line}`;
    })
    .join("\n");
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// --- reading the conversation ------------------------------------------------

/** The text of the latest plain user message (not tool results). */
function lastUserText(messages: MessageParam[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === "user" && typeof m.content === "string") return m.content;
  }
  return "";
}

/** Assistant messages that came before the latest plain user message. */
function assistantCountBefore(messages: MessageParam[]): number {
  let idx = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === "user" && typeof messages[i]!.content === "string") {
      idx = i;
      break;
    }
  }
  return messages.slice(0, idx).filter((m) => m.role === "assistant").length;
}

/** A message's content blocks, loosely typed (the demo only reads a few fields). */
function blocks(message: MessageParam | undefined): Record<string, unknown>[] {
  const content = message?.content;
  return Array.isArray(content) ? (content as unknown as Record<string, unknown>[]) : [];
}

function toolCalls(message: MessageParam | undefined): ToolCall[] {
  return blocks(message)
    .filter((b) => b.type === "tool_use")
    .map((b) => ({ name: String(b.name), input: b.input as Record<string, string> }));
}

function toolResults(message: MessageParam): { text: string; isError: boolean }[] {
  return blocks(message)
    .filter((b) => b.type === "tool_result")
    .map((b) => ({
      text: typeof b.content === "string" ? b.content : "",
      isError: b.is_error === true,
    }));
}
