import {
  computed,
  defineComponent,
  inject,
  onMounted,
  ref,
  shallowRef,
  type ComputedRef,
} from "vue";
import { createStyle } from "../lib/dom";
import { log } from "../log";
import type { Chapter } from "../main/Chapter";
import type { SectionObj } from "../save/misc";
import { getSectionData } from "./bookData";
import type { FilterSetting } from "./chapterFilter";
import {
  chapterMatchesFilter,
  getChapterStatus,
  getChapterStatusCounts,
  getChapterStatusLabel,
  isChapterDisabled,
  type ChapterVisualStatus,
} from "./chapterStatus";
import ChapterListHtml from "./ChapterList.html";
import ChapterListCss from "./ChapterList.less";

declare const GM_getValue: (key: string, defaultValue: any) => any;
declare const GM_setValue: (key: string, value: any) => void;

type ChapterLayout = "matrix" | "list";
type StatusFilter = "all" | ChapterVisualStatus;

export const style = createStyle(ChapterListCss);
export default defineComponent({
  name: "ChapterList",
  setup() {
    const sectionsObj = shallowRef<SectionObj[]>([]);
    const loading = ref(true);
    const failed = ref(false);
    const storedLayout = GM_getValue("chapterLayout", "matrix");
    const layout = ref<ChapterLayout>(
      storedLayout === "list" ? "list" : "matrix",
    );
    const statusFilter = ref<StatusFilter>("all");
    const filterSetting = inject("filterSetting") as ComputedRef<
      FilterSetting | undefined
    >;

    async function loadSections() {
      loading.value = true;
      failed.value = false;
      try {
        const sections = await getSectionData();
        sectionsObj.value = sections;
      } catch (error) {
        log.error("[ChapterList]章节列表加载失败", error);
        failed.value = true;
      } finally {
        loading.value = false;
      }
    }
    onMounted(loadSections);

    const allChapters = computed(() =>
      sectionsObj.value.flatMap((section) => section.chpaters),
    );
    const counts = computed(() =>
      getChapterStatusCounts(allChapters.value, filterSetting.value),
    );
    const statusOptions = computed(() => [
      {
        key: "all" as const,
        label: "全部章节",
        count: counts.value.total,
        className: "",
      },
      {
        key: "good" as const,
        label: "正常",
        count: counts.value.good,
        className: "is-good",
      },
      {
        key: "warning" as const,
        label: "需注意",
        count: counts.value.warning,
        className: "is-warning",
      },
      {
        key: "bad" as const,
        label: "已排除",
        count: counts.value.bad,
        className: "is-bad",
      },
    ]);

    const filter = (chapter: Chapter) =>
      chapterMatchesFilter(chapter, filterSetting.value);
    const status = (chapter: Chapter) =>
      getChapterStatus(chapter, filterSetting.value);
    const isChapterSeen = (chapter: Chapter) => {
      if (statusFilter.value !== "all") {
        return status(chapter) === statusFilter.value;
      }
      return !(filterSetting.value?.hiddenBad && !filter(chapter));
    };
    const isSectionSeen = (section: SectionObj) =>
      section.chpaters.some((chapter) => isChapterSeen(chapter));
    const visibleChapterCount = computed(
      () =>
        allChapters.value.filter((chapter) => isChapterSeen(chapter)).length,
    );
    const statusIcon = (chapter: Chapter) => {
      const chapterStatus = status(chapter);
      if (chapterStatus === "bad") {
        return "#nd-i-lock";
      }
      if (chapterStatus === "warning") {
        return "#nd-i-warning";
      }
      return "#nd-i-check-circle";
    };
    const statusLabel = (chapter: Chapter) =>
      getChapterStatusLabel(status(chapter));
    const chapterName = (chapter: Chapter) =>
      chapter.chapterName || `第 ${chapter.chapterNumber} 章`;
    const chapterTitle = (chapter: Chapter) =>
      `章节序号：${chapter.chapterNumber}${chapter.errorMessage ? `；${chapter.errorMessage}` : ""}`;
    const chapterAriaLabel = (chapter: Chapter) =>
      `${chapterName(chapter)}，${statusLabel(chapter)}${isChapterDisabled(chapter) ? "，无章节链接" : ""}`;
    const chapterNumber = (chapter: Chapter) =>
      String(chapter.chapterNumber).padStart(3, "0");

    function setLayout(value: ChapterLayout) {
      layout.value = value;
      GM_setValue("chapterLayout", value);
    }
    function setStatusFilter(value: StatusFilter) {
      statusFilter.value = value;
    }
    function onChapterClick(event: Event, chapter: Chapter) {
      if (isChapterDisabled(chapter)) {
        event.preventDefault();
      }
    }

    return {
      sectionsObj,
      loading,
      failed,
      layout,
      statusFilter,
      counts,
      statusOptions,
      visibleChapterCount,
      isChapterSeen,
      isSectionSeen,
      isChapterDisabled,
      status,
      statusIcon,
      statusLabel,
      chapterName,
      chapterTitle,
      chapterAriaLabel,
      chapterNumber,
      setLayout,
      setStatusFilter,
      onChapterClick,
      loadSections,
    };
  },
  template: ChapterListHtml,
});
