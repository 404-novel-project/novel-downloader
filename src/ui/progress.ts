import { computed, reactive } from "vue";
import { downloadState } from "./downloadState";

export interface ProgressVM {
  totalChapterNumber: number;
  finishedChapterNumber: number;
  concurrencyLimit: number;
  sleepTime: number;
  maxSleepTime: number;
  totalRequestTime: number;
  processedChapterIndex: number;
  currentChapterName: string;
  readonly chapterPercent: number;
  readonly chapterProgressSeen: boolean;
  readonly ntProgressSeen: boolean;
  readonly chapterProgressTitle: string;
  readonly remainingChapterNumber: number;
  readonly etaText: string;
  updateRequestTime: (ms: number) => void;
  reset: () => void;
}

export function formatDurationZh(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return "";
  }
  if (ms < 1000) {
    return "不到 1 秒";
  }
  const totalSeconds = Math.round(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) {
    return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
  }
  if (minutes > 0) {
    return `${minutes} 分钟`;
  }
  return `${seconds} 秒`;
}

/** Estimate the base delay plus average random delay for remaining serial chapters. */
export function estimateSerialSleepTime(
  nextIndex: number,
  remainingCount: number,
  sleepTime: number,
  maxSleepTime: number,
): number {
  const halfMax = maxSleepTime / 2;
  let total = 0;
  for (let index = 0; index < remainingCount; index += 1) {
    const base = Math.min(halfMax, (nextIndex + index) * sleepTime);
    total += base * 1.5;
  }
  return total;
}

const state = reactive({
  totalChapterNumber: 0,
  finishedChapterNumber: 0,
  concurrencyLimit: 10,
  sleepTime: 50,
  maxSleepTime: 500,
  totalRequestTime: 0,
  processedChapterIndex: 0,
  currentChapterName: "",
});

const chapterPercent = computed(() => {
  if (state.totalChapterNumber <= 0 || state.finishedChapterNumber <= 0) {
    return 0;
  }
  return Math.min(
    100,
    (state.finishedChapterNumber / state.totalChapterNumber) * 100,
  );
});
const remainingChapterNumber = computed(() => {
  const total =
    state.totalChapterNumber > 0
      ? state.totalChapterNumber
      : downloadState.total;
  return Math.max(0, total - state.finishedChapterNumber);
});
const chapterProgressSeen = computed(() => chapterPercent.value !== 0);
const etaText = computed(() => {
  if (
    state.finishedChapterNumber < 1 ||
    state.totalRequestTime <= 0 ||
    remainingChapterNumber.value === 0
  ) {
    return "";
  }
  const averageRequestTime =
    state.totalRequestTime / state.finishedChapterNumber;
  let estimate: number;
  if (state.concurrencyLimit <= 1) {
    const requestEta = averageRequestTime * remainingChapterNumber.value;
    const sleepEta = estimateSerialSleepTime(
      state.processedChapterIndex,
      remainingChapterNumber.value,
      state.sleepTime,
      state.maxSleepTime,
    );
    estimate = requestEta + sleepEta;
  } else {
    estimate =
      (averageRequestTime * remainingChapterNumber.value) /
      state.concurrencyLimit;
  }
  const duration = formatDurationZh(estimate);
  return duration ? `约 ${duration}` : "";
});

export const vm: ProgressVM = {
  get totalChapterNumber() {
    return state.totalChapterNumber;
  },
  set totalChapterNumber(value) {
    state.totalChapterNumber = value;
  },
  get finishedChapterNumber() {
    return state.finishedChapterNumber;
  },
  set finishedChapterNumber(value) {
    state.finishedChapterNumber = value;
  },
  get concurrencyLimit() {
    return state.concurrencyLimit;
  },
  set concurrencyLimit(value) {
    state.concurrencyLimit = value;
  },
  get sleepTime() {
    return state.sleepTime;
  },
  set sleepTime(value) {
    state.sleepTime = value;
  },
  get maxSleepTime() {
    return state.maxSleepTime;
  },
  set maxSleepTime(value) {
    state.maxSleepTime = value;
  },
  get totalRequestTime() {
    return state.totalRequestTime;
  },
  set totalRequestTime(value) {
    state.totalRequestTime = value;
  },
  get processedChapterIndex() {
    return state.processedChapterIndex;
  },
  set processedChapterIndex(value) {
    state.processedChapterIndex = value;
  },
  get currentChapterName() {
    return state.currentChapterName;
  },
  set currentChapterName(value) {
    state.currentChapterName = value;
  },
  get chapterPercent() {
    return chapterPercent.value;
  },
  get chapterProgressSeen() {
    return chapterProgressSeen.value;
  },
  get ntProgressSeen() {
    return chapterProgressSeen.value;
  },
  get chapterProgressTitle() {
    return `章节：${state.finishedChapterNumber}/${state.totalChapterNumber}`;
  },
  get remainingChapterNumber() {
    return remainingChapterNumber.value;
  },
  get etaText() {
    return etaText.value;
  },
  updateRequestTime(ms: number) {
    if (Number.isFinite(ms) && ms >= 0) {
      state.totalRequestTime += ms;
    }
  },
  reset() {
    downloadState.lastTotal = state.totalChapterNumber;
    downloadState.lastFinished = state.finishedChapterNumber;
    Object.assign(state, {
      totalChapterNumber: 0,
      finishedChapterNumber: 0,
      concurrencyLimit: 10,
      sleepTime: 50,
      maxSleepTime: 500,
      totalRequestTime: 0,
      processedChapterIndex: 0,
      currentChapterName: "",
    });
  },
};
