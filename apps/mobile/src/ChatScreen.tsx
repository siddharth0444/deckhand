import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { PairingInfo } from "@deckhand/protocol";
import type { ChatItem } from "./chat";
import { useDeckhand, type ConnectionStatus } from "./connection";
import { mono, TOOL_ICONS, useTheme, type Theme } from "./theme";

const SUGGESTIONS = ["list my files", "read notes.txt", "move all pdf files into Invoices", "open Calculator"];

export function ChatScreen({ pairing, onUnpair }: { pairing: PairingInfo; onUnpair: () => void }) {
  const theme = useTheme();
  const { chat, status, rejection, send, answer, reset } = useDeckhand(pairing);
  const [draft, setDraft] = useState("");
  const list = useRef<FlatList<ChatItem>>(null);
  const connected = status === "connected";

  function submit(text = draft) {
    if (send(text)) setDraft("");
  }

  function openMenu() {
    Alert.alert(chat.mac?.name ?? "Your Mac", undefined, [
      { text: "New conversation", onPress: reset },
      { text: "Unpair this Mac", style: "destructive", onPress: onUnpair },
      { text: "Cancel", style: "cancel" },
    ]);
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: theme.bg }]} edges={["top", "left", "right"]}>
      <View style={[styles.header, { borderColor: theme.line }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.macName, { color: theme.ink }]} numberOfLines={1}>
            {chat.mac?.name ?? "Your Mac"}
          </Text>
          <StatusLine status={status} mode={chat.mac?.mode} workspace={chat.mac?.workspace} theme={theme} />
        </View>
        <Pressable accessibilityLabel="Menu" onPress={openMenu} hitSlop={12} style={styles.menuButton}>
          <Text style={[styles.menuText, { color: theme.accent }]}>•••</Text>
        </Pressable>
      </View>

      {status === "rejected" && (
        <View style={[styles.banner, { backgroundColor: theme.warnSoft }]}>
          <Text style={{ color: theme.warn, flex: 1 }}>{rejection} Scan the new code on your Mac.</Text>
          <Pressable onPress={onUnpair}>
            <Text style={[styles.bannerAction, { color: theme.accent }]}>Re-pair</Text>
          </Pressable>
        </View>
      )}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <FlatList
          ref={list}
          data={chat.items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          keyboardDismissMode="interactive"
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) => <Row item={item} theme={theme} onAnswer={answer} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: theme.ink }]}>What should your Mac do?</Text>
              <Text style={[styles.emptyText, { color: theme.muted }]}>
                Deckhand works inside the {chat.mac?.workspace ?? "workspace"} folder on your Mac. Try:
              </Text>
              <View style={styles.chips}>
                {SUGGESTIONS.map((s) => (
                  <Pressable
                    key={s}
                    disabled={!connected}
                    onPress={() => submit(s)}
                    style={[styles.chip, { borderColor: theme.line, backgroundColor: theme.panel, opacity: connected ? 1 : 0.5 }]}
                  >
                    <Text style={{ color: theme.ink }}>{s}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          }
          ListFooterComponent={
            chat.working ? (
              <View style={styles.working}>
                <ActivityIndicator size="small" color={theme.muted} />
                <Text style={{ color: theme.muted }}>Working on your Mac…</Text>
              </View>
            ) : undefined
          }
        />

        <SafeAreaView edges={["bottom"]} style={[styles.composer, { borderColor: theme.line, backgroundColor: theme.bg }]}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={connected ? "Ask your Mac to do something…" : "Waiting for your Mac…"}
            placeholderTextColor={theme.muted}
            style={[styles.input, { color: theme.ink, backgroundColor: theme.panel, borderColor: theme.line }]}
            multiline
            editable={connected}
            onSubmitEditing={() => submit()}
            submitBehavior="submit"
            returnKeyType="send"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={!connected || draft.trim() === ""}
            onPress={() => submit()}
            style={[styles.send, { backgroundColor: theme.accent, opacity: connected && draft.trim() ? 1 : 0.4 }]}
          >
            <Text style={[styles.sendText, { color: theme.accentInk }]}>↑</Text>
          </Pressable>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function StatusLine({ status, mode, workspace, theme }: { status: ConnectionStatus; mode?: string; workspace?: string; theme: Theme }) {
  const label =
    status === "connected"
      ? [mode === "demo" ? "Demo mode" : "Claude", workspace].filter(Boolean).join(" · ")
      : status === "connecting"
        ? "Connecting…"
        : status === "offline"
          ? "Can't reach your Mac. Retrying…"
          : "Not paired";
  const color = status === "connected" ? theme.ok : status === "connecting" ? theme.muted : theme.warn;
  return (
    <View style={styles.statusLine}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.statusText, { color: theme.muted }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function Row({ item, theme, onAnswer }: { item: ChatItem; theme: Theme; onAnswer: (callId: string, approved: boolean) => void }) {
  const [open, setOpen] = useState(false);

  switch (item.kind) {
    case "user":
      return (
        <View style={styles.userWrap}>
          {item.from && <Text style={[styles.from, { color: theme.muted }]}>From {item.from}</Text>}
          <View style={[styles.bubble, styles.userBubble, { backgroundColor: theme.userBubble }]}>
            <Text style={styles.userText}>{item.text}</Text>
          </View>
        </View>
      );

    case "assistant":
      return (
        <View style={[styles.bubble, styles.agentBubble, { backgroundColor: theme.panel, borderColor: theme.line }]}>
          <Text style={[styles.agentText, { color: theme.ink }]} selectable>
            {item.text}
          </Text>
        </View>
      );

    case "tool":
      return (
        <Pressable onPress={() => item.output && setOpen(!open)} style={styles.tool}>
          <View style={styles.toolLine}>
            <Text style={[styles.toolText, { color: theme.muted }]} numberOfLines={open ? undefined : 1}>
              {TOOL_ICONS[item.tool] ?? "•"} {item.summary}
            </Text>
            {item.status === "running" ? (
              <ActivityIndicator size="small" color={theme.muted} />
            ) : (
              <Text style={{ color: item.status === "ok" ? theme.ok : theme.bad, fontWeight: "700" }}>{item.status === "ok" ? "✓" : "✗"}</Text>
            )}
          </View>
          {open && item.output && (
            <Text style={[styles.code, { color: theme.ink, backgroundColor: theme.panel, borderColor: theme.line }]}>{item.output}</Text>
          )}
        </Pressable>
      );

    case "approval": {
      const pending = item.state === "pending";
      return (
        <View style={[styles.approval, { backgroundColor: theme.warnSoft, borderColor: theme.warn }]}>
          <Text style={[styles.approvalTitle, { color: theme.ink }]}>Approval needed</Text>
          <Text style={{ color: theme.ink, fontSize: 15 }}>{item.summary}</Text>
          {item.detail !== item.summary && (
            <ScrollView style={styles.detailBox} nestedScrollEnabled>
              <Text style={[styles.code, { color: theme.ink, backgroundColor: theme.panel, borderColor: theme.line }]}>{item.detail}</Text>
            </ScrollView>
          )}
          {pending ? (
            <View style={styles.approvalButtons}>
              <Pressable
                accessibilityRole="button"
                onPress={() => onAnswer(item.id, true)}
                style={({ pressed }) => [styles.approve, { backgroundColor: theme.accent, opacity: pressed ? 0.8 : 1 }]}
              >
                <Text style={[styles.approveText, { color: theme.accentInk }]}>Approve</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => onAnswer(item.id, false)}
                style={({ pressed }) => [styles.deny, { borderColor: theme.line, backgroundColor: theme.panel, opacity: pressed ? 0.8 : 1 }]}
              >
                <Text style={{ color: theme.ink, fontWeight: "600", fontSize: 16 }}>Deny</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={[styles.answered, { color: item.state === "approved" ? theme.ok : theme.bad }]}>
              {item.state === "approved" ? "✓ Approved" : "✗ Denied"}
              {item.by && item.by !== "reset" && item.by !== "timeout" ? ` on ${item.by}` : item.by === "timeout" ? " (timed out)" : ""}
            </Text>
          )}
        </View>
      );
    }

    case "notice":
      return <Text style={[styles.notice, { color: item.tone === "error" ? theme.bad : theme.muted }]}>{item.text}</Text>;
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  macName: { fontSize: 18, fontWeight: "700" },
  statusLine: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 13, flexShrink: 1 },
  menuButton: { paddingLeft: 12 },
  menuText: { fontSize: 22, fontWeight: "700" },
  banner: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12 },
  bannerAction: { fontWeight: "700" },
  list: { padding: 14, gap: 10, flexGrow: 1 },
  empty: { flex: 1, justifyContent: "center", paddingVertical: 40 },
  emptyTitle: { fontSize: 22, fontWeight: "700", marginBottom: 6 },
  emptyText: { fontSize: 15, marginBottom: 16, lineHeight: 21 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  working: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  userWrap: { alignItems: "flex-end", gap: 2 },
  from: { fontSize: 11, marginRight: 4 },
  bubble: { maxWidth: "84%", paddingHorizontal: 13, paddingVertical: 9, borderRadius: 18 },
  userBubble: { borderBottomRightRadius: 5 },
  userText: { color: "#fff", fontSize: 16, lineHeight: 22 },
  agentBubble: { alignSelf: "flex-start", borderWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 5 },
  agentText: { fontSize: 16, lineHeight: 22 },
  tool: { alignSelf: "stretch", paddingHorizontal: 4 },
  toolLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  toolText: { fontSize: 13.5, flexShrink: 1 },
  code: { fontFamily: mono, fontSize: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 8, marginTop: 6, overflow: "hidden" },
  approval: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 4 },
  approvalTitle: { fontWeight: "800", fontSize: 15 },
  detailBox: { maxHeight: 180 },
  approvalButtons: { flexDirection: "row", gap: 10, marginTop: 10 },
  approve: { flex: 1, borderRadius: 10, paddingVertical: 11, alignItems: "center" },
  approveText: { fontWeight: "700", fontSize: 16 },
  deny: { flex: 1, borderRadius: 10, paddingVertical: 11, alignItems: "center", borderWidth: 1 },
  answered: { marginTop: 8, fontWeight: "700" },
  notice: { textAlign: "center", fontSize: 13.5, paddingHorizontal: 12 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 16, maxHeight: 120 },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", marginBottom: 1 },
  sendText: { fontSize: 20, fontWeight: "800" },
});
