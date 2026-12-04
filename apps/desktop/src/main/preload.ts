import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS, type DeckhandApi, type FeedItem } from "../shared/ipc.ts";

// The window runs sandboxed with no Node.js. This small, typed API is the only
// way it can reach the main process.
const api: DeckhandApi = {
  getState: () => ipcRenderer.invoke(CHANNELS.getState),
  chooseWorkspace: () => ipcRenderer.invoke(CHANNELS.chooseWorkspace),
  revealWorkspace: () => ipcRenderer.invoke(CHANNELS.revealWorkspace),
  saveApiKey: (key) => ipcRenderer.invoke(CHANNELS.saveApiKey, key),
  removeApiKey: () => ipcRenderer.invoke(CHANNELS.removeApiKey),
  newPairingCode: () => ipcRenderer.invoke(CHANNELS.newPairingCode),
  send: (text) => ipcRenderer.invoke(CHANNELS.send, text),
  answerApproval: (callId, approved) => ipcRenderer.invoke(CHANNELS.answerApproval, callId, approved),
  resetConversation: () => ipcRenderer.invoke(CHANNELS.resetConversation),
  onFeed: (listener) => {
    ipcRenderer.on(CHANNELS.feed, (_event, item: FeedItem) => listener(item));
  },
  onStateChanged: (listener) => {
    ipcRenderer.on(CHANNELS.stateChanged, () => listener());
  },
};

contextBridge.exposeInMainWorld("deckhand", api);
