# Deckhand

**Chat from your iPhone, and your Mac does the work.**

Deckhand is a small personal AI agent. You type a request on your phone, like *"move the PDFs in my workspace into a folder called Invoices"*. Claude plans the steps and your Mac carries them out. Anything risky waits until you tap **Approve** on the phone.

```
iPhone app (chat)  ──WebSocket──▶  Mac app (agent)  ──▶  Claude API (tool use)
                   ◀── events ──         │
                                         └─ tools: list / read / write / move files,
                                            run shell commands, open apps & URLs
```

## How it works

| Part | Where | What it does |
|---|---|---|
| `packages/protocol` | shared | Typed messages the phone and the Mac send each other |
| `packages/agent` | Mac | The agent loop: it sends the chat to Claude, runs the tools Claude asks for, and streams progress back |
| `apps/desktop` | Mac | Electron app: the pairing QR code, the WebSocket server, the workspace folder, the API key (kept in Keychain), and a live activity feed with approvals |
| `apps/mobile` | iPhone | Expo (React Native) app: chat, approvals, and QR pairing *(in progress)* |

### Safety model
- **One workspace folder.** Every file path is resolved and checked so it can't leave the folder you picked, including through symlinks.
- **Human in the loop.** Writing, moving and shell commands pause until you approve them on the phone.
- **Limited commands.** Shell commands run inside the workspace with a timeout, and long output is cut short.

### Demo mode
If no Anthropic API key is set, Deckhand uses a built-in rule-based "demo brain". It goes through the same tool-calling loop, so the whole app works offline and costs nothing. Once you add a key, the real model (`claude-opus-5-5`) takes over.

## Run the Mac app

```bash
npm install
npm run mac
```

The first launch creates `~/Deckhand` with a few sample files and shows a QR code to pair your phone. You can also type requests in the Mac window and approve them there. The first time a phone connects, macOS may ask whether Deckhand can accept incoming connections. Click **Allow**.

## Try the agent from the terminal

Requires Node 23.6 or newer, which runs TypeScript directly.

```bash
npm install
npm run try -- "list my files"                       # demo mode
ANTHROPIC_API_KEY=sk-ant-... npm run try -- "summarise notes.txt"
npm test
```

## Roadmap
- [x] Agent core: tool loop, workspace sandbox, approvals, demo brain
- [x] Mac app: settings, pairing QR code, WebSocket server
- [ ] iPhone app: chat, approval cards, QR pairing
- [ ] Reach the Mac from outside your home Wi-Fi (relay or tunnel)
- [ ] Saved chat history, more tools, scheduled tasks
