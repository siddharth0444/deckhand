# Deckhand

[![CI](https://github.com/siddharth0444/deckhand/actions/workflows/ci.yml/badge.svg)](https://github.com/siddharth0444/deckhand/actions/workflows/ci.yml)

**Chat from your iPhone, and your Mac does the work.**

Deckhand is a small personal AI agent. You type a request on your phone, like *"move the PDFs in my workspace into a folder called Invoices"*. Claude plans the steps and your Mac carries them out. Anything risky waits until you tap **Approve** on the phone.

![The Deckhand Mac app pausing for approval before it moves a file](docs/screenshots/mac-approval.png)

*The Mac app mid-task: it listed the files, made a folder, and now waits for a human before it moves anything. The same card shows up on the iPhone, and an answer on either screen counts.*

```
iPhone app (chat)  ──WebSocket──▶  Mac app (agent)  ──▶  Claude API (tool use)
                   ◀── events ──         │
                                         └─ tools: list / read / write / move files,
                                            run shell commands, open apps & URLs
```

**Built with:** TypeScript · React Native (Expo) · Electron · WebSockets · the Anthropic Messages API · Node's test runner

**Try it without an API key:** demo mode runs the whole app offline, approvals included.

## How it works

| Part | Where | What it does |
|---|---|---|
| `packages/protocol` | shared | Typed messages the phone and the Mac send each other |
| `packages/agent` | Mac | The agent loop: it sends the chat to Claude, runs the tools Claude asks for, and streams progress back |
| `apps/desktop` | Mac | Electron app: the pairing QR code, the WebSocket server, the workspace folder, the API key (kept in Keychain), and a live activity feed with approvals |
| `apps/mobile` | iPhone | Expo (React Native) app: QR pairing, chat, live tool progress, and Approve / Deny cards |

### Safety model
Files can contain instructions aimed at the AI ("prompt injection"), so Deckhand doesn't count on Claude to spot them. It assumes the model can be tricked and limits what happens next.

- **You approve anything risky.** Writing and moving files, shell commands, and opening links or apps wait for your answer on the phone or the Mac. No answer in 5 minutes counts as no.
- **You see all of it.** The approval card shows the whole command, file or link and says when there's more to scroll to. It warns you when a file will be replaced or a link carries a lot of data, names the real site behind a link, and makes hidden characters visible.
- **One workspace folder.** Every file path is checked so it can't leave the folder you picked, including through symlinks.
- **Commands run in a macOS sandbox.** Even an approved command can't read or change your files outside the workspace, use the internet, or control other apps. It can still change anything inside the workspace, and read system folders.
- **Commands don't get your API key**, and they're stopped after 30 seconds along with the processes they started.

[`safety.test.ts`](packages/agent/test/safety.test.ts) attacks the agent with a malicious file and a brain that obeys everything it reads, then checks that nothing gets out, even when the user approves every command.

### Demo mode
If no Anthropic API key is set, Deckhand uses a built-in rule-based "demo brain". It goes through the same tool-calling loop, so the whole app works offline and costs nothing. Once you add a key, the real model (`claude-opus-5-5`) takes over.

## Run the Mac app

```bash
npm install
npm run mac
```

The first launch creates `~/Deckhand` with a few sample files and shows a QR code to pair your phone. You can also type requests in the Mac window and approve them there. The first time a phone connects, macOS may ask whether Deckhand can accept incoming connections. Click **Allow**.

### Install it as a real Mac app

```bash
npm run app
```

This builds `Deckhand.app` (with its own icon) and installs it in `~/Applications`, so you can open it from Launchpad, Spotlight or the Dock like any other app, with no Terminal needed. It keeps its settings and pairing in the same place as `npm run mac`. The build has an ad-hoc signature, which is fine for your own Mac. Sharing it with other people would need an Apple Developer ID and notarization.

<p align="center"><img src="docs/screenshots/mac-dark.png" width="720" alt="Deckhand in dark mode, listing the files in its workspace"></p>

## Run the iPhone app

1. Install **Expo Go** from the App Store.
2. With the Mac app running, open a second Terminal and run `npm run phone`.
3. Scan the QR code **in the Terminal** with the iPhone Camera app. Deckhand opens in Expo Go.
4. In Deckhand, tap **Scan pairing code** and scan the QR code **in the Mac app's window**.

The iPhone and the Mac have to be on the same Wi-Fi (or the Mac on the iPhone's hotspot).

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
- [x] iPhone app: chat, approval cards, QR pairing
- [x] Polished UI on both apps, and a double-clickable Deckhand.app
- [ ] Reach the Mac from outside your home Wi-Fi (relay or tunnel)
- [ ] Saved chat history, more tools, scheduled tasks

## License

[MIT](LICENSE)
