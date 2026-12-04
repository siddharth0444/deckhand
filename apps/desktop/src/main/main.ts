import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage, shell } from "electron";
import Anthropic from "@anthropic-ai/sdk";
import QRCode from "qrcode";
import { CLAUDE_MODEL, createBrain, Workspace } from "@deckhand/agent";
import { DEFAULT_PORT, encodePairingUrl } from "@deckhand/protocol";
import { CHANNELS, type DesktopState, type SaveKeyResult } from "../shared/ipc.ts";
import { Hub } from "./hub.ts";
import { ensureDefaultWorkspace, lanAddress, loadSettings, macName, saveSettings, type Settings } from "./system.ts";

// For testing: keep a separate data folder, e.g. DECKHAND_USER_DATA=/tmp/dh
if (process.env.DECKHAND_USER_DATA) app.setPath("userData", process.env.DECKHAND_USER_DATA);
// For testing: DECKHAND_THEME=light or dark forces a theme.
if (process.env.DECKHAND_THEME === "light" || process.env.DECKHAND_THEME === "dark") {
  nativeTheme.themeSource = process.env.DECKHAND_THEME;
}
app.setName("Deckhand");

if (!app.requestSingleInstanceLock()) app.quit();

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");

let settings: Settings = {};
let hub: Hub;
let port = DEFAULT_PORT;
let serverError: string | null = null;
let window: BrowserWindow | null = null;
let qrCache: { url: string; dataUrl: string } | null = null;

// --- API key (encrypted with the macOS Keychain via safeStorage) -----------------

function readApiKey(): string | undefined {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  if (!settings.apiKeyEncrypted || !safeStorage.isEncryptionAvailable()) return undefined;
  try {
    return safeStorage.decryptString(Buffer.from(settings.apiKeyEncrypted, "base64"));
  } catch {
    return undefined;
  }
}

async function saveApiKey(raw: string): Promise<SaveKeyResult> {
  const key = raw.trim();
  if (!key.startsWith("sk-ant-")) return { ok: false, message: 'That doesn\'t look like an Anthropic API key (they start with "sk-ant-").' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, message: "macOS Keychain isn't available, so the key can't be stored safely." };

  // Check the key before saving it. Looking up a model is free.
  try {
    await new Anthropic({ apiKey: key }).models.retrieve(CLAUDE_MODEL);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, message: "Anthropic rejected that key." };
    if (err instanceof Anthropic.PermissionDeniedError) return { ok: false, message: `That key can't use ${CLAUDE_MODEL}.` };
    if (!(err instanceof Anthropic.APIConnectionError)) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    // Offline: save it anyway. Any later error shows up in the chat.
  }

  settings.apiKeyEncrypted = safeStorage.encryptString(key).toString("base64");
  await saveSettings(settingsFile(), settings);
  hub.reconfigure({ brain: createBrain(key) });
  notifyState();
  return { ok: true };
}

// --- state for the window -----------------------------------------------------

async function getState(): Promise<DesktopState> {
  const host = lanAddress();
  let pairing: DesktopState["pairing"] = null;
  if (host && !serverError && settings.pairingToken) {
    const url = encodePairingUrl({ host, port, token: settings.pairingToken });
    if (qrCache?.url !== url) {
      qrCache = { url, dataUrl: await QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: "M" }) };
    }
    pairing = { url, qrDataUrl: qrCache.dataUrl, host, port };
  }
  const key = readApiKey();
  return {
    macName: macName(),
    mode: hub.mode,
    workspacePath: hub.workspaceRoot,
    apiKeyHint: key ? key.slice(-4) : null,
    pairing,
    problem: serverError ?? (host ? null : "This Mac isn't on a network. Connect to Wi-Fi so your iPhone can reach it."),
    phones: hub.phoneNames(),
    busy: hub.busy,
    pendingApprovals: hub.pendingApprovals(),
  };
}

function notifyState(): void {
  window?.webContents.send(CHANNELS.stateChanged);
}

// --- window -----------------------------------------------------------------------

function createWindow(): void {
  window = new BrowserWindow({
    width: 1100,
    height: 740,
    minWidth: 880,
    minHeight: 600,
    title: "Deckhand",
    titleBarStyle: "hiddenInset",
    backgroundColor: "#f6f4ef",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // The window only ever shows our own page.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  // Screenshot test runs render offscreen, so no window pops up.
  if (!process.env.DECKHAND_SCREENSHOT) window.once("ready-to-show", () => window?.show());
  window.on("closed", () => (window = null));
  void window.loadFile(path.join(__dirname, "index.html"));
  if (process.env.DECKHAND_SCREENSHOT) void takeScreenshot(process.env.DECKHAND_SCREENSHOT);
}

/** For testing: DECKHAND_SCREENSHOT=out.png saves a picture of the window, then quits. */
async function takeScreenshot(file: string): Promise<void> {
  const win = window!;
  await new Promise<void>((resolve) => win.webContents.once("did-finish-load", () => resolve()));
  const message = process.env.DECKHAND_SCREENSHOT_MESSAGE;
  if (message) hub.sendFromMac(message);
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.DECKHAND_SCREENSHOT_DELAY) || 2500));
  const image = await win.webContents.capturePage();
  await writeFile(file, image.toPNG());
  app.quit();
}

// --- IPC from the window ------------------------------------------------------------

function registerIpc(): void {
  ipcMain.handle(CHANNELS.getState, () => getState());

  ipcMain.handle(CHANNELS.chooseWorkspace, async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: "Choose Deckhand's workspace folder",
      message: "Deckhand will only be able to see and change files inside this folder.",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: hub.workspaceRoot,
    });
    const dir = result.filePaths[0];
    if (result.canceled || !dir) return;
    const workspace = await Workspace.open(dir);
    settings.workspacePath = workspace.root;
    await saveSettings(settingsFile(), settings);
    hub.reconfigure({ workspace });
    notifyState();
  });

  ipcMain.handle(CHANNELS.revealWorkspace, () => shell.openPath(hub.workspaceRoot));
  ipcMain.handle(CHANNELS.saveApiKey, (_e, key: unknown) => saveApiKey(String(key ?? "")));

  ipcMain.handle(CHANNELS.removeApiKey, async () => {
    delete settings.apiKeyEncrypted;
    await saveSettings(settingsFile(), settings);
    hub.reconfigure({ brain: createBrain(process.env.ANTHROPIC_API_KEY) });
    notifyState();
  });

  ipcMain.handle(CHANNELS.newPairingCode, async () => {
    settings.pairingToken = newToken();
    await saveSettings(settingsFile(), settings);
    hub.setToken(settings.pairingToken);
    notifyState();
  });

  ipcMain.handle(CHANNELS.send, (_e, text: unknown) => {
    const message = String(text ?? "").trim();
    return message !== "" && hub.sendFromMac(message);
  });

  ipcMain.handle(CHANNELS.answerApproval, (_e, callId: unknown, approved: unknown) => {
    hub.answerApproval(String(callId), approved === true);
  });

  ipcMain.handle(CHANNELS.resetConversation, () => {
    hub.resetConversation();
    notifyState();
  });
}

function newToken(): string {
  return randomBytes(24).toString("base64url");
}

// --- startup -----------------------------------------------------------------------

app.whenReady().then(async () => {
  settings = await loadSettings(settingsFile());
  if (!settings.pairingToken) {
    settings.pairingToken = newToken();
    await saveSettings(settingsFile(), settings);
  }

  const workspaceDir = process.env.DECKHAND_WORKSPACE ?? settings.workspacePath ?? (await ensureDefaultWorkspace());
  const workspace = await Workspace.open(workspaceDir).catch(async () => Workspace.open(await ensureDefaultWorkspace()));

  hub = new Hub({ macName: macName(), token: settings.pairingToken, workspace, brain: createBrain(readApiKey()) });
  hub.on("feed", (item) => {
    window?.webContents.send(CHANNELS.feed, item);
    if (item.kind !== "agent" || item.event.type !== "assistant_text") notifyState();
  });
  hub.on("phones", notifyState);

  try {
    port = await hub.start(Number(process.env.DECKHAND_PORT) || DEFAULT_PORT);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    serverError = code === "EADDRINUSE" ? `Port ${DEFAULT_PORT} is already in use. Is Deckhand open twice?` : `Couldn't start the server: ${String(err)}`;
  }

  registerIpc();
  createWindow();

  app.on("activate", () => {
    if (!window) createWindow();
  });
});

app.on("second-instance", () => {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});

// On macOS Deckhand keeps serving your phone with the window closed. Quit with ⌘Q.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  void hub?.stop();
});
