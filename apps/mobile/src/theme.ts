import { useColorScheme } from "react-native";
import type Ionicons from "@expo/vector-icons/Ionicons";

// The same palette as the Mac app, so both feel like one product.
const light = {
  bg: "#f5f5f3",
  surface: "#ffffff",
  raised: "#fafaf9",
  border: "#e4e2dd",
  text: "#15191f",
  text2: "#4a5260",
  muted: "#7a8291",
  accent: "#0d5c8c",
  accentInk: "#ffffff",
  accentSoft: "#e6f0f7",
  success: "#17804a",
  warning: "#a35c00",
  warningSoft: "#fdf3e3",
  warningBorder: "#f0d4a8",
  danger: "#b4231b",
  dangerSoft: "#fbeaea",
  codeBg: "#f2f1ee",
};

const dark: typeof light = {
  bg: "#0f1318",
  surface: "#181e26",
  raised: "#1d242e",
  border: "#262e39",
  text: "#e9edf2",
  text2: "#b5bfcc",
  muted: "#8692a2",
  accent: "#4ea6dc",
  accentInk: "#06121c",
  accentSoft: "#15293a",
  success: "#4fc488",
  warning: "#f0b25a",
  warningSoft: "#2a2114",
  warningBorder: "#5a4421",
  danger: "#f28b82",
  dangerSoft: "#2e1717",
  codeBg: "#121820",
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export const mono = "Menlo";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

export const TOOL_ICONS: Record<string, IconName> = {
  list_files: "folder-open-outline",
  read_file: "document-text-outline",
  write_file: "create-outline",
  move_file: "swap-horizontal-outline",
  make_folder: "folder-outline",
  run_command: "terminal-outline",
  open_on_mac: "open-outline",
};
