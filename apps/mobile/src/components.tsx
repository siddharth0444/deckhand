import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { parseMarkdown, type Inline } from "@deckhand/protocol";
import type { ToolStep } from "./chat";
import { mono, TOOL_ICONS, useTheme, type Theme } from "./theme";

/** The Deckhand mark: a white anchor on a deep-ocean tile, the same as the Mac app's. */
export function Logo({ size = 56 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 56 56">
      <Defs>
        <LinearGradient id="tile" x1="0" y1="0" x2="0.6" y2="1">
          <Stop offset="0" stopColor="#1b7bb3" />
          <Stop offset="1" stopColor="#0b4f7a" />
        </LinearGradient>
      </Defs>
      <Rect width="56" height="56" rx="15" fill="url(#tile)" />
      <Circle cx="28" cy="16.5" r="3.4" stroke="#fff" strokeWidth="2.6" fill="none" />
      <Path
        d="M28 20v20M20.5 26.5h15M14.5 33.5c1.9 5.4 6.9 9.5 13.5 9.5s11.6-4.1 13.5-9.5"
        stroke="#fff"
        strokeWidth="2.6"
        strokeLinecap="round"
        fill="none"
      />
    </Svg>
  );
}

// --- formatted replies -----------------------------------------------------------

function InlineText({ parts, theme }: { parts: Inline[]; theme: Theme }) {
  return (
    <>
      {parts.map((p, i) =>
        p.kind === "bold" ? (
          <Text key={i} style={{ fontWeight: "700" }}>
            {p.text}
          </Text>
        ) : p.kind === "code" ? (
          <Text key={i} style={[styles.inlineCode, { backgroundColor: theme.codeBg, color: theme.text }]}>
            {p.text}
          </Text>
        ) : (
          <Text key={i}>{p.text}</Text>
        ),
      )}
    </>
  );
}

export function Prose({ text }: { text: string }) {
  const theme = useTheme();
  const base = [styles.prose, { color: theme.text }];
  return (
    <View style={{ gap: 8 }}>
      {parseMarkdown(text).map((block, i) => {
        switch (block.kind) {
          case "paragraph":
            return (
              <Text key={i} style={base} selectable>
                <InlineText parts={block.inlines} theme={theme} />
              </Text>
            );
          case "heading":
            return (
              <Text key={i} style={[base, { fontWeight: "700" }]}>
                <InlineText parts={block.inlines} theme={theme} />
              </Text>
            );
          case "code":
            return (
              <View key={i} style={[styles.codeBlock, { backgroundColor: theme.codeBg, borderColor: theme.border }]}>
                <Text style={[styles.codeText, { color: theme.text2 }]} selectable>
                  {block.text}
                </Text>
              </View>
            );
          case "list":
            return (
              <View key={i} style={{ gap: 4 }}>
                {block.items.map((item, j) => (
                  <View key={j} style={styles.listItem}>
                    <Text style={[base, styles.bullet, { color: theme.muted }]}>{block.ordered ? `${j + 1}.` : "•"}</Text>
                    <Text style={[base, { flex: 1 }]} selectable>
                      <InlineText parts={item} theme={theme} />
                    </Text>
                  </View>
                ))}
              </View>
            );
        }
      })}
    </View>
  );
}

// --- "working" dots ----------------------------------------------------------------

export function TypingDots() {
  const theme = useTheme();
  const dots = useRef([0, 1, 2].map(() => new Animated.Value(0.3))).current;
  useEffect(() => {
    const loops = dots.map((dot, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 150),
          Animated.timing(dot, { toValue: 1, duration: 300, useNativeDriver: true }),
          Animated.timing(dot, { toValue: 0.3, duration: 300, useNativeDriver: true }),
          Animated.delay((2 - i) * 150 + 300),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [dots]);
  return (
    <View style={styles.typing}>
      {dots.map((opacity, i) => (
        <Animated.View key={i} style={[styles.typingDot, { backgroundColor: theme.muted, opacity }]} />
      ))}
    </View>
  );
}

// --- the steps card ------------------------------------------------------------------

export function StepsCard({ steps, onAnswer }: { steps: ToolStep[]; onAnswer: (callId: string, approved: boolean) => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {steps.map((step, i) => (
        <StepRow key={step.id} step={step} first={i === 0} onAnswer={onAnswer} />
      ))}
    </View>
  );
}

function StepRow({ step, first, onAnswer }: { step: ToolStep; first: boolean; onAnswer: (callId: string, approved: boolean) => void }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const canOpen = Boolean(step.output?.trim());
  const approval = step.approval;

  return (
    <View style={!first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }}>
      <Pressable
        disabled={!canOpen}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.stepRow, pressed && { backgroundColor: theme.raised }]}
      >
        <View style={[styles.stepIcon, { backgroundColor: theme.raised, borderColor: theme.border }]}>
          <Ionicons name={TOOL_ICONS[step.tool] ?? "sparkles-outline"} size={15} color={theme.text2} />
        </View>
        <Text style={[styles.stepLabel, { color: theme.text }]} numberOfLines={open ? undefined : 1}>
          {step.summary}
        </Text>
        {step.status === "running" ? (
          approval?.state === "pending" ? (
            <Ionicons name="hand-left-outline" size={16} color={theme.warning} />
          ) : (
            <ActivityIndicator size="small" color={theme.muted} />
          )
        ) : (
          <Ionicons
            name={step.status === "ok" ? "checkmark-circle" : "close-circle"}
            size={18}
            color={step.status === "ok" ? theme.success : theme.danger}
          />
        )}
        {canOpen && <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={14} color={theme.muted} />}
      </Pressable>

      {open && step.output && (
        <View style={[styles.output, { backgroundColor: theme.codeBg }]}>
          <Text style={[styles.codeText, { color: theme.text2 }]} selectable>
            {step.output}
          </Text>
        </View>
      )}

      {approval?.state === "pending" && (
        <View style={[styles.approval, { backgroundColor: theme.warningSoft, borderColor: theme.warningBorder }]}>
          <View style={styles.approvalHead}>
            <Ionicons name="shield-checkmark-outline" size={16} color={theme.warning} />
            <Text style={[styles.approvalTitle, { color: theme.warning }]}>Needs your approval</Text>
          </View>
          {approval.warning && (
            <View style={[styles.approvalWarning, { backgroundColor: theme.dangerSoft }]}>
              <Ionicons name="alert-circle-outline" size={16} color={theme.danger} />
              <Text style={[styles.approvalWarningText, { color: theme.danger }]}>{approval.warning}</Text>
            </View>
          )}
          {approval.detail !== step.summary && <ApprovalDetail text={approval.detail} />}
          <View style={styles.approvalButtons}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                onAnswer(step.id, true);
              }}
              style={({ pressed }) => [styles.approve, { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 }]}
            >
              <Ionicons name="checkmark" size={18} color={theme.accentInk} />
              <Text style={[styles.buttonText, { color: theme.accentInk }]}>Approve</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onAnswer(step.id, false);
              }}
              style={({ pressed }) => [styles.deny, { borderColor: theme.border, backgroundColor: theme.surface, opacity: pressed ? 0.85 : 1 }]}
            >
              <Ionicons name="close" size={18} color={theme.text} />
              <Text style={[styles.buttonText, { color: theme.text }]}>Deny</Text>
            </Pressable>
          </View>
        </View>
      )}

      {approval && approval.state !== "pending" && (
        <View style={styles.resolution}>
          <Ionicons
            name={approval.state === "approved" ? "checkmark" : "close"}
            size={14}
            color={approval.state === "approved" ? theme.success : theme.danger}
          />
          <Text style={{ color: approval.state === "approved" ? theme.success : theme.danger, fontSize: 13, fontWeight: "600" }}>
            {resolutionText(approval.state === "approved", approval.by)}
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * Everything being approved, in a box that scrolls. While part of it is still
 * out of sight the card says so, so nothing gets approved unseen by accident.
 */
function ApprovalDetail({ text }: { text: string }) {
  const theme = useTheme();
  const [boxHeight, setBoxHeight] = useState(0);
  const [textHeight, setTextHeight] = useState(0);
  const [offset, setOffset] = useState(0);
  const lines = text.trimEnd().split("\n").length;
  const moreBelow = textHeight - boxHeight - offset > 4;

  return (
    <View style={{ gap: 6 }}>
      <ScrollView
        nestedScrollEnabled
        style={[styles.approvalDetail, { backgroundColor: theme.surface, borderColor: theme.border }]}
        contentContainerStyle={{ padding: 8 }}
        onLayout={(e) => setBoxHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setTextHeight(height)}
        onScroll={(e) => setOffset(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={32}
      >
        <Text style={[styles.codeText, { color: theme.text }]}>{text}</Text>
      </ScrollView>
      {moreBelow && (
        <View style={styles.moreBelow}>
          <Ionicons name="arrow-down" size={13} color={theme.warning} />
          <Text style={[styles.moreBelowText, { color: theme.warning }]}>
            {lines > 1 ? `Scroll to see all ${lines} lines` : "Scroll to see the rest"}
          </Text>
        </View>
      )}
    </View>
  );
}

function resolutionText(approved: boolean, by?: string): string {
  if (by === "timeout") return "No answer in time, so it was denied";
  if (by === "reset") return "Cancelled";
  return `${approved ? "Approved" : "Denied"}${by ? ` on ${by}` : ""}`;
}

const styles = StyleSheet.create({
  prose: { fontSize: 16, lineHeight: 23 },
  inlineCode: { fontFamily: mono, fontSize: 14 },
  codeBlock: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 10 },
  codeText: { fontFamily: mono, fontSize: 12.5, lineHeight: 18 },
  listItem: { flexDirection: "row", gap: 8 },
  bullet: { minWidth: 12 },
  typing: { flexDirection: "row", gap: 5, paddingVertical: 10, paddingHorizontal: 2 },
  typingDot: { width: 7, height: 7, borderRadius: 3.5 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, overflow: "hidden" },
  stepRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 11 },
  stepIcon: { width: 28, height: 28, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  stepLabel: { flex: 1, fontSize: 14.5 },
  output: { marginHorizontal: 12, marginBottom: 12, marginLeft: 50, borderRadius: 8, padding: 9 },
  approval: { marginHorizontal: 12, marginBottom: 12, borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  approvalHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  approvalTitle: { fontWeight: "700", fontSize: 14 },
  approvalDetail: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, maxHeight: 200, flexGrow: 0 },
  approvalWarning: { flexDirection: "row", gap: 6, borderRadius: 8, padding: 8 },
  approvalWarningText: { flex: 1, fontSize: 13.5, lineHeight: 18, fontWeight: "600" },
  moreBelow: { flexDirection: "row", alignItems: "center", gap: 4 },
  moreBelowText: { fontSize: 12.5, fontWeight: "600" },
  approvalButtons: { flexDirection: "row", gap: 10, marginTop: 2 },
  approve: { flex: 1, flexDirection: "row", gap: 6, borderRadius: 11, paddingVertical: 12, alignItems: "center", justifyContent: "center" },
  deny: { flex: 1, flexDirection: "row", gap: 6, borderRadius: 11, paddingVertical: 12, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  buttonText: { fontWeight: "700", fontSize: 16 },
  resolution: { flexDirection: "row", alignItems: "center", gap: 5, marginLeft: 50, marginBottom: 11, marginTop: -4 },
});
