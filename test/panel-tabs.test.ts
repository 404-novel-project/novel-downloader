import assert from "node:assert/strict";
import test from "node:test";

import { normalizePanelTab } from "../src/ui/panelTabs";

test("keeps valid panel tab IDs", () => {
  assert.equal(normalizePanelTab("download"), "download");
  assert.equal(normalizePanelTab("chapters"), "chapters");
  assert.equal(normalizePanelTab("settings"), "settings");
  assert.equal(normalizePanelTab("diagnostics"), "diagnostics");
});

test("maps legacy setting tab IDs to their new panels", () => {
  assert.equal(normalizePanelTab("tab-1"), "settings");
  assert.equal(normalizePanelTab("tab-2"), "chapters");
  assert.equal(normalizePanelTab("tab-3"), "diagnostics");
  assert.equal(normalizePanelTab("tab-4"), "diagnostics");
});

test("falls back to download for missing or unknown values", () => {
  assert.equal(normalizePanelTab(undefined), "download");
  assert.equal(normalizePanelTab(null), "download");
  assert.equal(normalizePanelTab("unknown"), "download");
});
