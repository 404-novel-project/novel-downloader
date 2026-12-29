import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function readUiStyle(name: string): string {
  return readFileSync(new URL(`../src/ui/${name}`, import.meta.url), "utf8");
}

function selectorBlocks(css: string, selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, "g");
  return Array.from(css.matchAll(pattern), (match) => match[1]);
}

const expectations = [
  {
    file: "ChapterList.less",
    selector: ".nd-chapter-view-switch button",
    blocks: 3,
  },
  { file: "setting.less", selector: ".nd-tab", blocks: 3 },
  { file: "setting.less", selector: ".nd-text-button", blocks: 2 },
  { file: "setting.less", selector: "mdui-radio", blocks: 1 },
  { file: "setting.less", selector: ".nd-subtabs button", blocks: 1 },
];

test("interactive controls retain at least 48px touch targets", () => {
  for (const expectation of expectations) {
    const css = readUiStyle(expectation.file);
    const blocks = selectorBlocks(css, expectation.selector);
    assert.equal(
      blocks.length,
      expectation.blocks,
      `${expectation.selector} rule count`,
    );
    const minHeights = blocks
      .map((block) => block.match(/min-height:\s*(\d+)px/))
      .filter((match) => match !== null);
    assert.ok(
      minHeights.length > 0,
      `${expectation.selector} needs an explicit min-height`,
    );
    for (const match of minHeights) {
      assert.ok(
        Number(match[1]) >= 48,
        `${expectation.selector} has a ${match[1]}px target`,
      );
    }
  }
});
