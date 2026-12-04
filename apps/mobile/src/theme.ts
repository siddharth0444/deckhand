import { useColorScheme } from "react-native";

const light = {
  bg: "#f6f4ef",
  panel: "#ffffff",
  ink: "#16202c",
  muted: "#667284",
  line: "#e3e0d8",
  accent: "#134e6f",
  accentInk: "#ffffff",
  accentSoft: "#e4eef4",
  ok: "#1f7a4d",
  warn: "#9a5b00",
  warnSoft: "#fff4e0",
  bad: "#b3261e",
  userBubble: "#134e6f",
};

const dark: typeof light = {
  bg: "#12171d",
  panel: "#1b222b",
  ink: "#e8ecf1",
  muted: "#94a0b0",
  line: "#2b3541",
  accent: "#5fb3d9",
  accentInk: "#0b1620",
  accentSoft: "#1d3342",
  ok: "#5cc98f",
  warn: "#f0b354",
  warnSoft: "#3a2d17",
  bad: "#f2867e",
  userBubble: "#2b6f94",
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export const mono = "Menlo";

export const TOOL_ICONS: Record<string, string> = {
  list_files: "📂",
  read_file: "📄",
  write_file: "✏️",
  move_file: "↪️",
  make_folder: "📁",
  run_command: "⌨️",
  open_on_mac: "🚀",
};
