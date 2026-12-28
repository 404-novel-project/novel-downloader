import assert from "node:assert/strict";
import test from "node:test";

import {
  decodeBoluomaoObf,
  pickNextBoluomaoTocPageUrl,
} from "../src/rules/special/reprint/boluomaoApi";

function encodeBoluomaoObf(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const xored = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    xored[i] = bytes[i] ^ ((i % 127) + 1);
  }
  return Buffer.from(xored).toString("base64");
}

test("decodes boluomao base64 xor obfuscation", () => {
  assert.equal(decodeBoluomaoObf(encodeBoluomaoObf("<p>正文第一段</p>")), "<p>正文第一段</p>");
  const longText = "第一章 ".repeat(80);
  assert.equal(decodeBoluomaoObf(encodeBoluomaoObf(longText)), longText);
});

test("throws on invalid base64 input", () => {
  assert.throws(() => decodeBoluomaoObf("%%%not-base64%%%"));
});

test("picks the next unvisited toc page link", () => {
  const links = [
    "https://www.boluomao1.com/book/1740936.html?cp=1",
    "https://www.boluomao1.com/book/1740936.html?cp=2",
    "https://www.boluomao1.com/book/1740936.html?cp=3",
  ];
  assert.equal(
    pickNextBoluomaoTocPageUrl(links, new Set([links[0]])),
    links[1]
  );
  assert.equal(
    pickNextBoluomaoTocPageUrl(links, new Set(links)),
    null
  );
  assert.equal(
    pickNextBoluomaoTocPageUrl(["https://www.boluomao1.com/book/1740936.html"], new Set()),
    null
  );
});
