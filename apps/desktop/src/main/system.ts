import { execFileSync } from "node:child_process";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Settings saved in the app's data folder. The API key is stored encrypted. */
export interface Settings {
  workspacePath?: string;
  /** The API key, encrypted with Electron safeStorage (macOS Keychain), base64. */
  apiKeyEncrypted?: string;
  pairingToken?: string;
}

export async function loadSettings(file: string): Promise<Settings> {
  try {
    const data: unknown = JSON.parse(await readFile(file, "utf8"));
    return typeof data === "object" && data !== null ? (data as Settings) : {};
  } catch {
    return {};
  }
}

export async function saveSettings(file: string, settings: Settings): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  // Write to a temp file and rename, so a crash can't leave half a file.
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

/** The Mac's friendly name, e.g. "Siddharth's MacBook Air". */
export function macName(): string {
  try {
    return execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8" }).trim();
  } catch {
    return os.hostname().replace(/\.local$/, "");
  }
}

/**
 * The Mac's address on the local network, so the phone can reach it.
 * Prefers Wi-Fi/Ethernet (en0, en1…) over VPN tunnels and virtual bridges.
 */
export function lanAddress(): string | null {
  const rank = (name: string) => (name === "en0" ? 0 : /^en\d+$/.test(name) ? 1 : 2);
  const candidates: { name: string; address: string }[] = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.") && !/^(utun|bridge|awdl|llw)/.test(name)) {
        candidates.push({ name, address: a.address });
      }
    }
  }
  candidates.sort((a, b) => rank(a.name) - rank(b.name));
  return candidates[0]?.address ?? null;
}

const SAMPLE_FILES: Record<string, string> = {
  "Welcome.txt":
    "This is your Deckhand workspace.\n\n" +
    "Deckhand can only see and change files inside this folder. Try asking from your iPhone:\n" +
    "  • list my files\n  • read notes.txt\n  • move all pdf files into Invoices\n",
  "notes.txt": "Meeting notes\n- Ship the Deckhand demo\n- Send invoices to accounting\n- Book flights for March\n",
  "todo.md": "# Todo\n- [ ] Prepare interview demo\n- [x] Build the agent loop\n",
  "invoice-march.pdf": "%PDF-1.4\n% sample file for the Deckhand demo\n",
  "invoice-april.pdf": "%PDF-1.4\n% sample file for the Deckhand demo\n",
};

/** Creates ~/Deckhand with a few sample files the first time. */
export async function ensureDefaultWorkspace(): Promise<string> {
  const dir = path.join(os.homedir(), "Deckhand");
  const existed = await stat(dir).then(() => true, () => false);
  if (!existed) {
    await mkdir(dir, { recursive: true });
    for (const [name, content] of Object.entries(SAMPLE_FILES)) {
      await writeFile(path.join(dir, name), content);
    }
  }
  return dir;
}
