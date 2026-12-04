import { useRef, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { decodePairingUrl, type PairingInfo } from "@deckhand/protocol";
import { Logo } from "./components";
import { useTheme } from "./theme";

const STEPS = [
  { icon: "laptop-outline", title: "Open Deckhand on your Mac", text: "It shows a pairing code." },
  { icon: "wifi-outline", title: "Join the same Wi-Fi", text: "Your iPhone talks to your Mac directly." },
  { icon: "qr-code-outline", title: "Scan the code", text: "You only need to do this once." },
] as const;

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
      setHint("That isn't a Deckhand code. Scan the QR code in Deckhand on your Mac.");
      return;
    }
    handled.current = true;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setScanning(false);
    onPaired(info);
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: theme.bg }]}>
      <View style={styles.hero}>
        <Logo size={76} />
        <Text style={[styles.title, { color: theme.text }]}>Deckhand</Text>
        <Text style={[styles.subtitle, { color: theme.muted }]}>Chat from your iPhone.{"\n"}Your Mac does the work.</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        {STEPS.map((step, i) => (
          <View key={step.title} style={[styles.step, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
            <View style={[styles.stepIcon, { backgroundColor: theme.accentSoft }]}>
              <Ionicons name={step.icon} size={19} color={theme.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.stepTitle, { color: theme.text }]}>{step.title}</Text>
              <Text style={{ color: theme.muted, fontSize: 13.5 }}>{step.text}</Text>
            </View>
          </View>
        ))}
      </View>

      <View style={styles.footer}>
        {hint && <Text style={[styles.hint, { color: theme.warning }]}>{hint}</Text>}
        {permission && !permission.granted && !permission.canAskAgain && (
          <Pressable onPress={() => Linking.openSettings()}>
            <Text style={[styles.link, { color: theme.accent }]}>Open Settings</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={startScanning}
          style={({ pressed }) => [styles.button, { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 }]}
        >
          <Ionicons name="qr-code-outline" size={20} color={theme.accentInk} />
          <Text style={[styles.buttonText, { color: theme.accentInk }]}>Scan pairing code</Text>
        </Pressable>
        <View style={styles.privacy}>
          <Ionicons name="lock-closed-outline" size={13} color={theme.muted} />
          <Text style={{ color: theme.muted, fontSize: 12.5 }}>Private: your Mac and iPhone talk directly, on your Wi-Fi.</Text>
        </View>
      </View>

      <Modal visible={scanning} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setScanning(false)}>
        <View style={styles.cameraScreen}>
          <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={onScanned} />
          <SafeAreaView style={styles.cameraOverlay}>
            <View style={{ alignItems: "center", gap: 4 }}>
              <Text style={styles.cameraTitle}>Scan the pairing code</Text>
              <Text style={styles.cameraSubtitle}>It's in the Deckhand window on your Mac</Text>
            </View>
            <View style={styles.frame} />
            <View style={{ alignItems: "center", gap: 16 }}>
              {hint && <Text style={styles.cameraHint}>{hint}</Text>}
              <Pressable accessibilityRole="button" onPress={() => setScanning(false)} style={styles.cancel}>
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 22 },
  hero: { alignItems: "center", marginTop: 48, marginBottom: 28 },
  title: { fontSize: 34, fontWeight: "800", letterSpacing: -0.8, marginTop: 16 },
  subtitle: { fontSize: 17, lineHeight: 24, marginTop: 6, textAlign: "center" },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, overflow: "hidden" },
  step: { flexDirection: "row", alignItems: "center", gap: 14, padding: 16 },
  stepIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  stepTitle: { fontSize: 16, fontWeight: "600", marginBottom: 1 },
  footer: { marginTop: "auto", paddingBottom: 12, gap: 12 },
  hint: { fontSize: 14, textAlign: "center" },
  link: { fontSize: 15, fontWeight: "600", textAlign: "center" },
  button: { flexDirection: "row", gap: 8, borderRadius: 16, paddingVertical: 17, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 17, fontWeight: "700" },
  privacy: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  cameraScreen: { flex: 1, backgroundColor: "#000" },
  cameraOverlay: { flex: 1, alignItems: "center", justifyContent: "space-between", paddingVertical: 28 },
  cameraTitle: { color: "#fff", fontSize: 19, fontWeight: "700", marginTop: 12 },
  cameraSubtitle: { color: "rgba(255,255,255,0.75)", fontSize: 14 },
  frame: { width: 250, height: 250, borderWidth: 3, borderColor: "rgba(255,255,255,0.95)", borderRadius: 28 },
  cameraHint: { color: "#ffd27a", fontSize: 14, textAlign: "center", paddingHorizontal: 32 },
  cancel: { backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 24, paddingHorizontal: 30, paddingVertical: 12, marginBottom: 8 },
  cancelText: { color: "#fff", fontSize: 16, fontWeight: "600" },
});
