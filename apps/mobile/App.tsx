import { useEffect, useState } from "react";
import { StatusBar } from "expo-status-bar";
import * as SecureStore from "expo-secure-store";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { decodePairingUrl, encodePairingUrl, type PairingInfo } from "@deckhand/protocol";
import { ChatScreen } from "./src/ChatScreen";
import { PairScreen } from "./src/PairScreen";

// The pairing (Mac address and secret token) lives in the iOS Keychain.
const PAIRING_KEY = "deckhand.pairing";

export default function App() {
  const [pairing, setPairing] = useState<PairingInfo | null | undefined>(undefined);

  useEffect(() => {
    SecureStore.getItemAsync(PAIRING_KEY)
      .then((saved) => setPairing(saved ? decodePairingUrl(saved) : null))
      .catch(() => setPairing(null));
  }, []);

  async function pair(info: PairingInfo) {
    await SecureStore.setItemAsync(PAIRING_KEY, encodePairingUrl(info));
    setPairing(info);
  }

  async function unpair() {
    await SecureStore.deleteItemAsync(PAIRING_KEY);
    setPairing(null);
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {pairing === undefined ? null : pairing ? (
        <ChatScreen key={encodePairingUrl(pairing)} pairing={pairing} onUnpair={unpair} />
      ) : (
        <PairScreen onPaired={pair} />
      )}
    </SafeAreaProvider>
  );
}
