import assert from "node:assert/strict";
import test from "node:test";

import { buildTtkanChapterUrl } from "../src/rules/special/reprint/ttkanApi";

test("builds same-host ttkan chapter URLs instead of page_direct redirects", () => {
  assert.equal(
    buildTtkanChapterUrl("cn.ttkan.co", "wuliandianfeng-momo", 1),
    "https://cn.ttkan.co/novel/pagea/wuliandianfeng-momo_1.html"
  );
  assert.equal(
    buildTtkanChapterUrl("tw.ttkan.co", "book-123", "6020"),
    "https://tw.ttkan.co/novel/pagea/book-123_6020.html"
  );
});
