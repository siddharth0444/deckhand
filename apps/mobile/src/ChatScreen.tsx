import { useMemo, useRef, useState } from "react";
import { Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { PairingInfo } from "@deckhand/protocol";
import { toRows, type ChatRow } from "./chat";
import { Logo, Prose, StepsCard, TypingDots } from "./components";
import { useDeckhand, type ConnectionStatus } from "./connection";
import { useTheme, type Theme } from "./theme";

const SUGGESTIONS = [
  { text: "list my files", title: "List my files", subtitle: "See what's in your workspace", icon: "folder-open-outline" },
  { text: "move all pdf files into Invoices", title: "Tidy up PDFs", subtitle: "Move every PDF into an Invoices folder", icon: "swap-horizontal-outline" },
  { text: "read notes.txt", title: "Read a note", subtitle: "Open notes.txt and show it", icon: "document-text-outline" },
] as const;

export function ChatScreen({ pairing, onUnpair }: { pairing: PairingInfo; onUnpair: () => void }) {
  const theme = useTheme();
  const { chat, status, rejection, send, answer, reset } = useDeckhand(pairing);
  const [draft, setDraft] = useState("");
  const list = useRef<FlatList<ChatRow>>(null);
  const rows = useMemo(() => toRows(chat.items), [chat.items]);
  const connected = status === "connected";
  const canSend = connected && draft.trim() !== "";

  function submit(text = draft) {
    if (send(text)) setDraft("");
  }

  function openMenu() {
    Alert.alert(chat.mac?.name ?? "Your Mac", chat.mac ? `Workspace: ${chat.mac.workspace}` : undefined, [
      { text: "New conversation", onPress: reset },
      { text: "Unpair this Mac", style: "destructive", onPress: onUnpair },
      { text: "Cancel", style: "cancel" },
    ]);
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: theme.bg }]} edges={["top", "left", "right"]}>
      <View style={[styles.header, { borderColor: theme.border, backgroundColor: theme.bg }]}>
        <View style={[styles.macIcon, { backgroundColor: theme.accentSoft }]}>
          <Ionicons name="laptop-outline" size={20} color={theme.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.macName, { color: theme.text }]} numberOfLines={1}>
            {chat.mac?.name ?? "Your Mac"}
          </Text>
          <StatusLine status={status} mode={chat.mac?.mode} theme={theme} />
        </View>
        <Pressable accessibilityLabel="Options" onPress={openMenu} hitSlop={10} style={[styles.headerButton, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Ionicons name="ellipsis-horizontal" size={18} color={theme.text} />
        </Pressable>
      </View>

      {status === "rejected" && (
        <View style={[styles.banner, { backgroundColor: theme.warningSoft, borderColor: theme.warningBorder }]}>
          <Ionicons name="alert-circle-outline" size={18} color={theme.warning} />
          <Text style={{ color: theme.warning, flex: 1 }}>{rejection} Scan the new code on your Mac.</Text>
          <Pressable onPress={onUnpair}>
            <Text style={{ color: theme.accent, fontWeight: "700" }}>Re-pair</Text>
          </Pressable>
        </View>
      )}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <FlatList
          ref={list}
          data={rows}
          keyExtractor={(row) => row.id}
          contentContainerStyle={styles.list}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => rows.length > 0 && list.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) => <Row row={item} theme={theme} onAnswer={answer} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Logo size={60} />
              <Text style={[styles.emptyTitle, { color: theme.text }]}>What should your Mac do?</Text>
              <Text style={[styles.emptyText, { color: theme.muted }]}>
                Deckhand works inside the <Text style={{ fontWeight: "700", color: theme.text2 }}>{chat.mac?.workspace ?? "workspace"}</Text> folder. Anything risky waits for your OK.
              </Text>
              <View style={styles.suggestions}>
                {SUGGESTIONS.map((s) => (
                  <Pressable
                    key={s.text}
                    disabled={!connected}
                    onPress={() => submit(s.text)}
                    style={({ pressed }) => [
                      styles.suggestion,
                      { borderColor: theme.border, backgroundColor: pressed ? theme.raised : theme.surface, opacity: connected ? 1 : 0.5 },
                    ]}
                  >
                    <View style={[styles.suggestionIcon, { backgroundColor: theme.accentSoft }]}>
                      <Ionicons name={s.icon} size={18} color={theme.accent} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.suggestionTitle, { color: theme.text }]}>{s.title}</Text>
                      <Text style={{ color: theme.muted, fontSize: 13 }}>{s.subtitle}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={theme.muted} />
                  </Pressable>
                ))}
              </View>
            </View>
          }
          ListFooterComponent={chat.working ? <TypingDots /> : undefined}
        />

        <SafeAreaView edges={["bottom"]} style={[styles.composerWrap, { backgroundColor: theme.bg }]}>
          <View style={[styles.composer, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={connected ? "Ask your Mac to do something…" : "Waiting for your Mac…"}
              placeholderTextColor={theme.muted}
              style={[styles.input, { color: theme.text }]}
              multiline
              editable={connected}
              onSubmitEditing={() => submit()}
              submitBehavior="submit"
              returnKeyType="send"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send"
              disabled={!canSend}
              onPress={() => submit()}
              style={[styles.send, { backgroundColor: canSend ? theme.accent : theme.border }]}
            >
              <Ionicons name="arrow-up" size={20} color={canSend ? theme.accentInk : theme.muted} />
            </Pressable>
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function StatusLine({ status, mode, theme }: { status: ConnectionStatus; mode?: string; theme: Theme }) {
  const label =
    status === "connected"
      ? `Connected · ${mode === "demo" ? "Demo mode" : "Claude"}`
      : status === "connecting"
        ? "Connecting…"
        : status === "offline"
          ? "Can't reach your Mac · retrying"
          : "Pairing code changed";
  const color = status === "connected" ? theme.success : status === "connecting" ? theme.muted : theme.warning;
  return (
    <View style={styles.statusLine}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.statusText, { color: theme.muted }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function Row({ row, theme, onAnswer }: { row: ChatRow; theme: Theme; onAnswer: (callId: string, approved: boolean) => void }) {
  switch (row.kind) {
    case "user":
      return (
        <View style={styles.userWrap}>
          {row.from && <Text style={[styles.from, { color: theme.muted }]}>From {row.from}</Text>}
          <View style={[styles.userBubble, { backgroundColor: theme.accent }]}>
            <Text style={[styles.userText, { color: theme.accentInk }]}>{row.text}</Text>
          </View>
        </View>
      );
    case "assistant":
      return (
        <View style={styles.agentRow}>
          <Prose text={row.text} />
        </View>
      );
    case "steps":
      return <StepsCard steps={row.steps} onAnswer={onAnswer} />;
    case "notice":
      return (
        <View style={[styles.notice, row.tone === "error" && { backgroundColor: theme.dangerSoft }]}>
          {row.tone === "error" && <Ionicons name="alert-circle-outline" size={16} color={theme.danger} />}
          <Text style={{ color: row.tone === "error" ? theme.danger : theme.muted, fontSize: 13.5, flexShrink: 1 }}>{row.text}</Text>
        </View>
      );
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  macIcon: { width: 38, height: 38, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  macName: { fontSize: 17, fontWeight: "700", letterSpacing: -0.2 },
  statusLine: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 1 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  statusText: { fontSize: 13, flexShrink: 1 },
  headerButton: { width: 34, height: 34, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderBottomWidth: 1 },
  list: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 14, flexGrow: 1 },
  empty: { flex: 1, justifyContent: "center", alignItems: "center", paddingVertical: 24 },
  emptyTitle: { fontSize: 22, fontWeight: "800", letterSpacing: -0.4, marginTop: 16 },
  emptyText: { fontSize: 15, lineHeight: 21, textAlign: "center", marginTop: 6, marginBottom: 20, paddingHorizontal: 12 },
  suggestions: { alignSelf: "stretch", gap: 10 },
  suggestion: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 12 },
  suggestionIcon: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  suggestionTitle: { fontSize: 15, fontWeight: "600", marginBottom: 1 },
  userWrap: { alignItems: "flex-end", gap: 3 },
  from: { fontSize: 11.5, marginRight: 4 },
  userBubble: { maxWidth: "84%", paddingHorizontal: 14, paddingVertical: 9, borderRadius: 19, borderBottomRightRadius: 6 },
  userText: { fontSize: 16, lineHeight: 22 },
  agentRow: { paddingRight: 12 },
  notice: { flexDirection: "row", alignItems: "center", alignSelf: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  composerWrap: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 6 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 24, paddingLeft: 16, paddingRight: 5, paddingVertical: 5 },
  input: { flex: 1, fontSize: 16, paddingTop: 8, paddingBottom: 8, maxHeight: 120 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
});
