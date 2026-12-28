import assert from "node:assert/strict";
import test from "node:test";

import { isHiddenInlineStyle } from "../src/lib/inlineStyle";

test("detects sosadfun font-size:0 anti-theft spans", () => {
  assert.equal(isHiddenInlineStyle("font-size:0px"), true);
  assert.equal(isHiddenInlineStyle("font-size: 0"), true);
  assert.equal(isHiddenInlineStyle("color:#333;font-size:0em;line-height:1"), true);
});

test("detects common inline hiding techniques", () => {
  assert.equal(isHiddenInlineStyle("display: none;"), true);
  assert.equal(isHiddenInlineStyle("visibility:hidden"), true);
  assert.equal(isHiddenInlineStyle("visibility: collapse"), true);
  assert.equal(isHiddenInlineStyle("opacity:0"), true);
  assert.equal(isHiddenInlineStyle("opacity: 0.0"), true);
  assert.equal(isHiddenInlineStyle("color: transparent"), true);
  assert.equal(isHiddenInlineStyle("color: rgba(0, 0, 0, 0)"), true);
  assert.equal(isHiddenInlineStyle("color:#0000"), true);
  assert.equal(isHiddenInlineStyle("color:#12345600"), true);
});

test("keeps normal inline styles", () => {
  assert.equal(isHiddenInlineStyle(""), false);
  assert.equal(isHiddenInlineStyle(null), false);
  assert.equal(isHiddenInlineStyle(undefined), false);
  assert.equal(isHiddenInlineStyle("font-size:15px"), false);
  assert.equal(isHiddenInlineStyle("font-size: 1rem; opacity: 0.5"), false);
  assert.equal(isHiddenInlineStyle("display:block; visibility:visible"), false);
  assert.equal(isHiddenInlineStyle("color: rgba(0, 0, 0, 0.5)"), false);
  assert.equal(isHiddenInlineStyle("color:#ffffffff"), false);
});
