import { useRef, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { SafeAreaView } from "react-native-safe-area-context";
import { decodePairingUrl, type PairingInfo } from "@deckhand/protocol";
import { useTheme } from "./theme";

export function PairScreen({ onPaired }: { onPaired: (info: PairingInfo) => void }) {
  const theme = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const handled = useRef(false);

  async function startScanning() {
    setHint(null);
    let granted = permission?.granted ?? false;
    if (!granted) granted = (await requestPermission()).granted;
    if (!granted) {
      setHint("Deckhand needs the camera to scan the pairing code. You can turn it on in Settings.");
      return;
    }
    handled.current = false;
    setScanning(true);
  }

  function onScanned(result: BarcodeScanningResult) {
    if (handled.current) return;
    const info = decodePairingUrl(result.data);
    if (!info) {
      setHint("That isn't a Deckhand code. Scan the QR code shown in Deckhand on your Mac.");
      return;
    }
    handled.current = true;
    setScanning(false);
    onPaired(info);
  }

  const steps = [
    "Open Deckhand on your Mac.",
    "Make sure your iPhone and Mac are on the same Wi-Fi.",
    "Tap the button below and scan the QR code on your Mac.",
  ];

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: theme.bg }]}>
      <View style={styles.hero}>
        <Text style={styles.logo}>⚓️</Text>
        <Text style={[styles.title, { color: theme.ink }]}>Deckhand</Text>
        <Text style={[styles.subtitle, { color: theme.muted }]}>Chat from your iPhone. Your Mac does the work.</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.panel, borderColor: theme.line }]}>
        {steps.map((step, i) => (
          <View key={step} style={styles.step}>
            <Text style={[styles.stepNumber, { backgroundColor: theme.accentSoft, color: theme.accent }]}>{i + 1}</Text>
            <Text style={[styles.stepText, { color: theme.ink }]}>{step}</Text>
          </View>
        ))}
      </View>

      {hint && <Text style={[styles.hint, { color: theme.warn }]}>{hint}</Text>}
      {permission && !permission.granted && !permission.canAskAgain && (
        <Pressable onPress={() => Linking.openSettings()}>
          <Text style={[styles.link, { color: theme.accent }]}>Open Settings</Text>
        </Pressable>
      )}

      <Pressable
        accessibilityRole="button"
        onPress={startScanning}
        style={({ pressed }) => [styles.button, { backgroundColor: theme.accent, opacity: pressed ? 0.8 : 1 }]}
      >
        <Text style={[styles.buttonText, { color: theme.accentInk }]}>Scan pairing code</Text>
      </Pressable>

      <Modal visible={scanning} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setScanning(false)}>
        <View style={styles.cameraScreen}>
          <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={onScanned} />
          <SafeAreaView style={styles.cameraOverlay}>
            <Text style={styles.cameraTitle}>Point at the QR code on your Mac</Text>
            <View style={styles.frame} />
            {hint && <Text style={styles.cameraHint}>{hint}</Text>}
            <Pressable accessibilityRole="button" onPress={() => setScanning(false)} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24, justifyContent: "center" },
  hero: { alignItems: "center", marginBottom: 32 },
  logo: { fontSize: 52, marginBottom: 8 },
  title: { fontSize: 34, fontWeight: "800", letterSpacing: -0.5 },
  subtitle: { fontSize: 16, marginTop: 6, textAlign: "center" },
  card: { borderWidth: 1, borderRadius: 16, padding: 18, gap: 14 },
  step: { flexDirection: "row", alignItems: "center", gap: 12 },
  stepNumber: { width: 28, height: 28, borderRadius: 14, textAlign: "center", lineHeight: 28, fontWeight: "700", overflow: "hidden" },
  stepText: { flex: 1, fontSize: 15, lineHeight: 21 },
  hint: { marginTop: 16, fontSize: 14, textAlign: "center" },
  link: { marginTop: 8, fontSize: 15, fontWeight: "600", textAlign: "center" },
  button: { marginTop: 24, borderRadius: 14, paddingVertical: 16, alignItems: "center" },
  buttonText: { fontSize: 17, fontWeight: "700" },
  cameraScreen: { flex: 1, backgroundColor: "#000" },
  cameraOverlay: { flex: 1, alignItems: "center", justifyContent: "space-between", paddingVertical: 24 },
  cameraTitle: { color: "#fff", fontSize: 17, fontWeight: "600", marginTop: 16 },
  frame: { width: 250, height: 250, borderWidth: 3, borderColor: "rgba(255,255,255,0.9)", borderRadius: 24 },
  cameraHint: { color: "#ffd27a", fontSize: 14, textAlign: "center", paddingHorizontal: 32 },
  cancel: { backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 24, paddingHorizontal: 28, paddingVertical: 12, marginBottom: 12 },
  cancelText: { color: "#fff", fontSize: 16, fontWeight: "600" },
});
