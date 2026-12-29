import assert from "node:assert/strict";
import test from "node:test";

import type { Chapter } from "../src/main/Chapter";
import { Status } from "../src/main/main";
import {
  chapterMatchesFilter,
  getChapterStatus,
  getChapterStatusCounts,
  getChapterStatusLabel,
  isChapterDisabled,
  syncChapterFilter,
} from "../src/ui/chapterStatus";
import {
  filterOptionDict,
  getFunctionBody,
  type FilterSetting,
} from "../src/ui/chapterFilter";

function makeChapter(
  chapterNumber: number,
  overrides: Partial<Chapter> = {},
): Chapter {
  return {
    chapterNumber,
    chapterName: `第 ${chapterNumber} 章 测试章节`,
    chapterUrl: `https://example.com/chapter/${chapterNumber}`,
    status: Status.pending,
    isVIP: false,
    isPaid: null,
    ...overrides,
  } as Chapter;
}

function makeFilter(
  type: "number" | "baseOnString",
  arg: string,
): FilterSetting {
  return {
    arg,
    hiddenBad: false,
    filterType: type,
    functionBody: getFunctionBody(filterOptionDict[type].raw),
  };
}

test("number filter keeps ranges and individual chapter numbers", () => {
  const setting = makeFilter("number", "1-3,5");
  const chapters = [1, 2, 3, 4, 5].map((number) => makeChapter(number));
  assert.deepEqual(
    chapters.map((chapter) => chapterMatchesFilter(chapter, setting)),
    [true, true, true, false, true],
  );
});

test("title filter matches the same substring semantics as the existing UI", () => {
  const setting = makeFilter("baseOnString", "星图");
  assert.equal(
    chapterMatchesFilter(makeChapter(1, { chapterName: "一张星图" }), setting),
    true,
  );
  assert.equal(
    chapterMatchesFilter(makeChapter(2, { chapterName: "修理铺" }), setting),
    false,
  );
});

test("invalid number expressions fall back to the existing unfiltered behavior", () => {
  const setting = makeFilter("number", "not-a-range");
  assert.equal(chapterMatchesFilter(makeChapter(9), setting), true);
});

test("aborted chapters are excluded even without a custom filter", () => {
  const chapter = makeChapter(1, { status: Status.aborted });
  assert.equal(chapterMatchesFilter(chapter), false);
  assert.equal(getChapterStatus(chapter), "bad");
});

test("unpaid VIP chapters are warnings while paid VIP chapters are good", () => {
  assert.equal(
    getChapterStatus(makeChapter(1, { isVIP: true, isPaid: false })),
    "warning",
  );
  assert.equal(
    getChapterStatus(makeChapter(2, { isVIP: true, isPaid: true })),
    "good",
  );
});

test("status counts distinguish warnings from excluded chapters", () => {
  const setting = makeFilter("baseOnString", "保留");
  const chapters = [
    makeChapter(1, { chapterName: "保留章节" }),
    makeChapter(2, { chapterName: "保留 VIP", isVIP: true, isPaid: false }),
    makeChapter(3, { chapterName: "排除章节" }),
    makeChapter(4, { chapterName: "保留但中止", status: Status.aborted }),
  ];
  assert.deepEqual(getChapterStatusCounts(chapters, setting), {
    total: 4,
    good: 1,
    warning: 1,
    bad: 2,
    downloadable: 2,
  });
  assert.equal(getChapterStatusLabel("warning"), "需注意");
});

test("missing chapter URLs are disabled without changing filter counts", () => {
  const chapter = makeChapter(1, { chapterUrl: "" });
  assert.equal(isChapterDisabled(chapter), true);
  assert.equal(getChapterStatus(chapter), "good");
});

test("resetting filter settings clears the previously installed core filter", () => {
  const target: { chapterFilter?: (chapter: Chapter) => boolean } = {};
  syncChapterFilter(target, makeFilter("number", "1"));
  assert.equal(target.chapterFilter?.(makeChapter(1)), true);
  assert.equal(target.chapterFilter?.(makeChapter(2)), false);

  syncChapterFilter(target, undefined);
  assert.equal(target.chapterFilter, undefined);

  syncChapterFilter(target, makeFilter("number", "1"));
  syncChapterFilter(target, {
    ...makeFilter("number", "1"),
    filterType: "null",
  });
  assert.equal(target.chapterFilter, undefined);
});
