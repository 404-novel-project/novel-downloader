import {
  computed,
  defineComponent,
  onMounted,
  ref,
  shallowRef,
  type PropType,
} from "vue";
import { createStyle } from "../lib/dom";
import { log } from "../log";
import type { Book } from "../main/Book";
import { mkSaveFileNameBase } from "../save/misc";
import { getBookData } from "./bookData";
import type { FilterSetting } from "./chapterFilter";
import { getChapterStatusCounts } from "./chapterStatus";
import { downloadState, resetDownloadState } from "./downloadState";
import {
  canStartDownload,
  formatDownloadSummary,
  getDownloadFiles,
  getDownloadFormats,
} from "./downloadFormats";
import DownloadPanelCss from "./DownloadPanel.less";
import DownloadPanelHtml from "./DownloadPanel.html";
import { vm as progress } from "./progress";

export interface DownloadPanelSetting {
  TxtDownload?: boolean;
  EpubDownload?: boolean;
  customDownload?: boolean;
  concurrencyLimit?: number;
  sleepTime?: number;
  maxSleepTime?: number;
}

export default defineComponent({
  name: "DownloadPanel",
  props: {
    setting: {
      type: Object as PropType<DownloadPanelSetting>,
      required: true,
    },
    filterSetting: {
      type: Object as PropType<FilterSetting | undefined>,
      default: undefined,
    },
  },
  emits: [
    "start",
    "adjust-chapters",
    "adjust-settings",
    "background",
    "view-logs",
    "reset",
  ],
  setup(props, { emit }) {
    const book = shallowRef<Book | null>(null);
    const loading = ref(downloadState.phase === "idle");
    const failed = ref(false);
    const coverFailed = ref(false);

    async function loadBook() {
      if (downloadState.phase !== "idle") {
        return;
      }
      loading.value = true;
      failed.value = false;
      coverFailed.value = false;
      try {
        book.value = await getBookData();
      } catch (error) {
        failed.value = true;
        log.error("[DownloadPanel]书籍信息加载失败", error);
      } finally {
        loading.value = false;
      }
    }

    onMounted(loadBook);

    const chapters = computed(() => book.value?.chapters ?? []);
    const counts = computed(() =>
      getChapterStatusCounts(chapters.value, props.filterSetting),
    );
    const formats = computed(() => {
      if (!book.value) {
        return downloadState.formats;
      }
      return getDownloadFormats(book.value, props.setting);
    });
    const rawExtension = computed(() => {
      const raw = book.value?.saveType.raw;
      return raw ? raw.ext : downloadState.rawExtension;
    });
    const rawFormatLabel = computed(() =>
      formatDownloadSummary(["RAW"], rawExtension.value),
    );
    const supportsTxt = computed(() => book.value?.saveType.txt ?? false);
    const supportsEpub = computed(() => book.value?.saveType.epub ?? false);
    const hasRaw = computed(() => !!book.value?.saveType.raw);
    const formatSummary = computed(() =>
      formatDownloadSummary(formats.value, rawExtension.value),
    );
    const canStart = computed(() => {
      const currentBook = book.value;
      return (
        !!currentBook &&
        !loading.value &&
        !failed.value &&
        canStartDownload(currentBook, props.setting, counts.value.downloadable)
      );
    });
    const coverUrl = computed(
      () => book.value?.additionalMetadate?.cover?.url ?? "",
    );
    const coverText = computed(() =>
      (book.value?.bookname ?? "小说").trim().slice(0, 4),
    );
    const parameterSummary = computed(() => {
      if (!props.setting.customDownload) {
        return "使用站点规则默认值";
      }
      return `${props.setting.concurrencyLimit ?? 1} 线程 · 间隔 ${props.setting.sleepTime ?? 0}–${props.setting.maxSleepTime ?? 0} ms`;
    });
    const displayBookname = computed(
      () => downloadState.bookname || book.value?.bookname || "当前书籍",
    );
    const runningTotal = computed(
      () => progress.totalChapterNumber || downloadState.total,
    );
    const runningPercent = computed(() => {
      if (progress.totalChapterNumber > 0) {
        return progress.chapterPercent;
      }
      return 0;
    });
    const runningEta = computed(
      () =>
        progress.etaText ||
        (progress.finishedChapterNumber ? "正在估算" : "等待首个章节"),
    );
    const donePercent = computed(() => {
      if (!downloadState.lastTotal) {
        return 100;
      }
      return Math.min(
        100,
        (downloadState.lastFinished / downloadState.lastTotal) * 100,
      );
    });
    const doneSkipped = computed(() =>
      Math.max(0, downloadState.lastTotal - downloadState.lastFinished),
    );
    const fileBaseName = computed(() =>
      mkSaveFileNameBase(downloadState.author, downloadState.bookname),
    );
    const doneFiles = computed(() =>
      getDownloadFiles(
        fileBaseName.value,
        downloadState.formats,
        downloadState.rawExtension,
      ),
    );

    function toggleFormat(format: "TXT" | "EPUB") {
      const key = format === "TXT" ? "TxtDownload" : "EpubDownload";
      if (props.setting[key] && formats.value.length === 1) {
        return;
      }
      props.setting[key] = !props.setting[key];
    }

    function startDownload() {
      if (canStart.value && book.value) {
        emit("start", book.value);
      }
    }

    function resetPanel() {
      resetDownloadState();
      book.value = null;
      emit("reset");
      void loadBook();
    }

    return {
      book,
      loading,
      failed,
      coverFailed,
      coverUrl,
      coverText,
      counts,
      formats,
      formatSummary,
      rawFormatLabel,
      supportsTxt,
      supportsEpub,
      hasRaw,
      canStart,
      parameterSummary,
      displayBookname,
      runningTotal,
      runningPercent,
      runningEta,
      donePercent,
      doneSkipped,
      doneFiles,
      downloadState,
      progress,
      toggleFormat,
      startDownload,
      resetPanel,
      loadBook,
    };
  },
  template: DownloadPanelHtml,
});

export const style = createStyle(DownloadPanelCss);
