import type { Chapter } from "../main/Chapter";
import { Status } from "../main/main";
import {
  filterOptionDict,
  getFilterFunction,
  type FilterSetting,
} from "./chapterFilter";

export type ChapterVisualStatus = "good" | "warning" | "bad";

export interface ChapterStatusCounts {
  total: number;
  good: number;
  warning: number;
  bad: number;
  downloadable: number;
}

export function chapterMatchesFilter(
  chapter: Chapter,
  filterSetting?: FilterSetting,
): boolean {
  if (chapter.status === Status.aborted) {
    return false;
  }
  if (filterSetting) {
    const builtInFilter = filterOptionDict[filterSetting.filterType];
    const filterFunction = builtInFilter
      ? builtInFilter.raw(filterSetting.arg)
      : getFilterFunction(filterSetting.arg, filterSetting.functionBody);
    if (typeof filterFunction === "function") {
      return filterFunction(chapter);
    }
  }
  return true;
}

export function syncChapterFilter(
  target: { chapterFilter?: (chapter: Chapter) => boolean },
  filterSetting?: FilterSetting,
): void {
  if (!filterSetting || filterSetting.filterType === "null") {
    target.chapterFilter = undefined;
    return;
  }
  const snapshot = { ...filterSetting };
  target.chapterFilter = (chapter) => chapterMatchesFilter(chapter, snapshot);
}

export function isChapterDisabled(chapter: Chapter): boolean {
  return !chapter.chapterUrl;
}

export function getChapterStatus(
  chapter: Chapter,
  filterSetting?: FilterSetting,
): ChapterVisualStatus {
  if (!chapterMatchesFilter(chapter, filterSetting)) {
    return "bad";
  }
  if (chapter.isVIP && chapter.isPaid !== true) {
    return "warning";
  }
  return "good";
}

export function getChapterStatusCounts(
  chapters: Chapter[],
  filterSetting?: FilterSetting,
): ChapterStatusCounts {
  const counts: ChapterStatusCounts = {
    total: chapters.length,
    good: 0,
    warning: 0,
    bad: 0,
    downloadable: 0,
  };
  for (const chapter of chapters) {
    const status = getChapterStatus(chapter, filterSetting);
    counts[status] += 1;
    if (status !== "bad") {
      counts.downloadable += 1;
    }
  }
  return counts;
}

export function getChapterStatusLabel(status: ChapterVisualStatus): string {
  if (status === "warning") {
    return "需注意";
  }
  if (status === "bad") {
    return "已排除";
  }
  return "可下载";
}
