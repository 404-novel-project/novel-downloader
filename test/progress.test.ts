import assert from "node:assert/strict";
import test from "node:test";

import { downloadState } from "../src/ui/downloadState";
import {
  estimateSerialSleepTime,
  formatDurationZh,
  vm as progress,
} from "../src/ui/progress";

function reset() {
  progress.reset();
  downloadState.lastTotal = 0;
  downloadState.lastFinished = 0;
}

test("formats Chinese durations for compact download status", () => {
  assert.equal(formatDurationZh(Number.NaN), "");
  assert.equal(formatDurationZh(-1), "");
  assert.equal(formatDurationZh(500), "不到 1 秒");
  assert.equal(formatDurationZh(45_000), "45 秒");
  assert.equal(formatDurationZh(180_000), "3 分钟");
  assert.equal(formatDurationZh(3_660_000), "1 小时 1 分钟");
  assert.equal(formatDurationZh(86_400_000), "1 天");
});

test("parallel ETA uses request samples and remaining chapters", () => {
  reset();
  progress.totalChapterNumber = 100;
  progress.finishedChapterNumber = 10;
  progress.concurrencyLimit = 2;
  assert.equal(progress.etaText, "");
  for (let index = 0; index < 10; index += 1) {
    progress.updateRequestTime(1000);
  }
  assert.equal(progress.chapterPercent, 10);
  assert.equal(progress.remainingChapterNumber, 90);
  assert.equal(progress.etaText, "约 45 秒");
  reset();
});

test("serial ETA includes the remaining randomized sleep estimate", () => {
  reset();
  assert.equal(estimateSerialSleepTime(1, 3, 100, 1000), 900);
  progress.totalChapterNumber = 4;
  progress.finishedChapterNumber = 1;
  progress.concurrencyLimit = 1;
  progress.sleepTime = 100;
  progress.maxSleepTime = 1000;
  progress.processedChapterIndex = 1;
  progress.updateRequestTime(1000);
  assert.equal(progress.etaText, "约 4 秒");
  reset();
});

test("reset preserves a completed run snapshot and clears live progress", () => {
  reset();
  progress.totalChapterNumber = 12;
  progress.finishedChapterNumber = 5;
  progress.currentChapterName = "第五章";
  progress.reset();
  assert.equal(progress.totalChapterNumber, 0);
  assert.equal(progress.finishedChapterNumber, 0);
  assert.equal(progress.currentChapterName, "");
  assert.equal(progress.etaText, "");
  assert.equal(downloadState.lastTotal, 12);
  assert.equal(downloadState.lastFinished, 5);
});

test("running progress uses the known total before core initialization", () => {
  reset();
  downloadState.total = 8;
  downloadState.phase = "running";
  try {
    assert.equal(progress.totalChapterNumber, 0);
    assert.equal(progress.remainingChapterNumber, 8);
    progress.totalChapterNumber = 10;
    progress.finishedChapterNumber = 3;
    assert.equal(progress.remainingChapterNumber, 7);
  } finally {
    downloadState.total = 0;
    downloadState.phase = "idle";
    reset();
  }
});
