export type PanelTab = "download" | "chapters" | "settings" | "diagnostics";

const legacyTabs: Record<string, PanelTab> = {
  "tab-1": "settings",
  "tab-2": "chapters",
  "tab-3": "diagnostics",
  "tab-4": "diagnostics",
};
const panelTabs = new Set<PanelTab>([
  "download",
  "chapters",
  "settings",
  "diagnostics",
]);

export function normalizePanelTab(value: unknown): PanelTab {
  if (typeof value !== "string") {
    return "download";
  }
  if (panelTabs.has(value as PanelTab)) {
    return value as PanelTab;
  }
  return legacyTabs[value] ?? "download";
}
