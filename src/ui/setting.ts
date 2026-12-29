import { createApp, nextTick, provide, reactive, ref } from "vue";
import { debug } from "../debug";
import type { UnsafeWindow } from "../global";
import { deepcopy } from "../lib/misc";
import { createEl, createStyle } from "../lib/dom";
import { getLogText, log } from "../log";
import type { Book } from "../main/Book";
import { getRule } from "../router/download";
import type { SaveOptions as globalSaveOptions } from "../save/options";
import {
  enableDebug,
  TxtDownload,
  EpubDownload,
  customDownload,
  concurrencyLimit,
  sleepTime,
  maxSleepTime,
} from "../setting";
import FilterTab from "./FilterTab";
import LogUI from "./LogUI";
import TestUI from "./TestUI";
import DownloadPanel from "./DownloadPanel";
import { getChapterStatusCounts, syncChapterFilter } from "./chapterStatus";
import type { FilterSetting as filterSettingGlobal } from "./chapterFilter";
import { downloadState } from "./downloadState";
import { getDownloadFormats } from "./downloadFormats";
import { normalizePanelTab, type PanelTab } from "./panelTabs";
import settingHtml from "./setting.html";
import settingCss from "./setting.less";

declare const GM_setValue: (key: string, value: any) => void;
declare const GM_getValue: (key: string, defaultValue?: any) => any;
declare const unsafeWindow: UnsafeWindow;

interface Setting {
  enableDebug?: boolean;
  TxtDownload?: boolean;
  EpubDownload?: boolean;
  customDownload?: boolean;
  concurrencyLimit?: number;
  sleepTime?: number;
  maxSleepTime?: number;
  enableTestPage?: boolean;
  chooseSaveOption?: string;
  filterSetting?: filterSettingGlobal;
  currentTab: PanelTab;
}

interface SaveOption {
  key: string;
  value: string;
  options: globalSaveOptions;
}

export const style = createStyle(settingCss);
export const el = createEl(`<div id="setting"></div>`);
export const app = createApp({
  name: "nd-setting",
  components: {
    "filter-tab": FilterTab,
    "log-ui": LogUI,
    "test-ui": TestUI,
    "download-panel": DownloadPanel,
  },
  setup() {
    const setting = reactive<Setting>({ currentTab: "download" });
    let settingBackup: Setting = deepcopy(setting);
    const openStatus = ref("false");
    const panelRef = ref<HTMLElement | null>(null);
    const diagnosticTab = ref<"test" | "log">("test");
    const filterResetKey = ref(0);
    const toast = ref("");
    let toastTimer: ReturnType<typeof setTimeout> | undefined;
    let previousFocus: HTMLElement | null = null;
    let previousBodyOverflow = "";
    const tabs: { key: PanelTab; label: string; icon: string }[] = [
      { key: "download", label: "下载", icon: "#nd-i-download" },
      { key: "chapters", label: "章节", icon: "#nd-i-list" },
      { key: "settings", label: "设置", icon: "#nd-i-settings" },
      { key: "diagnostics", label: "诊断", icon: "#nd-i-bug" },
    ];

    const saveOptions: SaveOption[] = [
      { key: "null", value: "不使用自定义保存参数", options: {} },
      {
        key: "chapter_name",
        value: "将章节名称格式修改为 第xx章 xxxx",
        options: {
          getchapterName: (chapter) =>
            chapter.chapterName
              ? `第${chapter.chapterNumber}章 ${chapter.chapterName}`
              : `第${chapter.chapterNumber}章`,
        },
      },
      {
        key: "txt_space",
        value: "txt文档每个自然段前加两个空格",
        options: {
          genChapterText: (chapterName, contentText) => {
            const text = contentText
              .split("\n")
              .map((line) => (line.trim() === "" ? line : `    ${line}`))
              .join("\n");
            return `## ${chapterName}\n\n${text}\n\n`;
          },
        },
      },
      {
        key: "epub_space",
        value: "epub文档删除章节空行",
        options: {
          genChapterEpub: (contentXHTML) =>
            contentXHTML
              .replaceAll("<p><br /></p>", "")
              .replaceAll("<p><br/></p>", "")
              .replaceAll(/(<br\s*\/?>\s*)+/g, "<br />"),
        },
      },
      {
        key: "reverse_chapters",
        value: "保存章节时倒序排列",
        options: {
          chapterSort: (a, b) => b.chapterNumber - a.chapterNumber,
        },
      },
    ];

    setting.enableDebug = GM_getValue("enableDebug", enableDebug.value);
    enableDebug.value = setting.enableDebug ?? enableDebug.value;
    log.setLevel(enableDebug.value ? "trace" : "info");
    if (enableDebug.value) {
      debug();
    }
    setting.TxtDownload = GM_getValue("TxtDownload", TxtDownload.value);
    TxtDownload.value = setting.TxtDownload ?? TxtDownload.value;
    setting.EpubDownload = GM_getValue("EpubDownload", EpubDownload.value);
    EpubDownload.value = setting.EpubDownload ?? EpubDownload.value;
    setting.customDownload = GM_getValue("customDownload", false);
    customDownload.value = setting.customDownload ?? customDownload.value;
    setting.concurrencyLimit = GM_getValue(
      "concurrencyLimit",
      concurrencyLimit.value,
    );
    concurrencyLimit.value = setting.concurrencyLimit ?? concurrencyLimit.value;
    setting.sleepTime = GM_getValue("sleepTime", sleepTime.value);
    sleepTime.value = setting.sleepTime ?? sleepTime.value;
    setting.maxSleepTime = GM_getValue("maxSleepTime", maxSleepTime.value);
    maxSleepTime.value = setting.maxSleepTime ?? maxSleepTime.value;
    setting.enableTestPage = GM_getValue("enableTestPage", false);
    setting.chooseSaveOption = GM_getValue("chooseSaveOption", "null");
    setting.filterSetting = GM_getValue("filterSetting", undefined);
    setting.currentTab = normalizePanelTab(
      GM_getValue("currentTab", "download"),
    );

    const curSaveOption = () => {
      return (
        saveOptions.find((option) => option.key === setting.chooseSaveOption) ??
        saveOptions[0]
      ).options;
    };
    (unsafeWindow as UnsafeWindow).saveOptions = curSaveOption();

    const getFilterSetting = () => setting.filterSetting;
    provide("getFilterSetting", getFilterSetting);

    function showToast(message: string) {
      if (toastTimer) {
        clearTimeout(toastTimer);
      }
      toast.value = message;
      toastTimer = setTimeout(() => {
        toast.value = "";
      }, 2600);
    }

    function activateTab(tab: PanelTab) {
      setting.currentTab = tab;
      if (tab === "diagnostics" && !setting.enableTestPage) {
        diagnosticTab.value = "log";
      }
    }

    async function openSetting(tab?: PanelTab) {
      if (tab) {
        activateTab(tab);
      }
      settingBackup = deepcopy(setting);
      const shadowRoot = document.querySelector("#nd-shadow-host")?.shadowRoot;
      previousFocus = (shadowRoot?.activeElement ??
        document.activeElement) as HTMLElement | null;
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      openStatus.value = "true";
      await nextTick();
      panelRef.value?.querySelector<HTMLElement>("#nd-panel-close")?.focus();
    }

    function closePanel(keep = false) {
      if (!keep) {
        Object.assign(setting, settingBackup);
      }
      openStatus.value = "false";
      document.body.style.overflow = previousBodyOverflow;
      previousFocus?.focus();
    }

    function onPanelKeydown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closePanel(downloadState.phase === "running");
        return;
      }
      if (event.key !== "Tab" || !panelRef.value) {
        return;
      }
      const focusable = Array.from(
        panelRef.value.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), summary, mdui-button:not([disabled]), mdui-switch:not([disabled]), mdui-select:not([disabled]), mdui-text-field:not([disabled]), mdui-radio:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && event.target === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && event.target === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function onTabKeydown(event: KeyboardEvent, tab: PanelTab) {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        return;
      }
      event.preventDefault();
      const index = tabs.findIndex((item) => item.key === tab);
      let nextIndex = index;
      if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + tabs.length) % tabs.length;
      } else if (event.key === "ArrowRight") {
        nextIndex = (index + 1) % tabs.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = tabs.length - 1;
      }
      const nextTab = tabs[nextIndex].key;
      activateTab(nextTab);
      void nextTick(() => {
        panelRef.value
          ?.querySelector<HTMLElement>(`[data-tab="${nextTab}"]`)
          ?.focus();
      });
    }

    function setConfig(config: Setting) {
      if (typeof config.enableDebug === "boolean") {
        enableDebug.value = config.enableDebug;
        log.setLevel(config.enableDebug ? "trace" : "info");
        if (config.enableDebug) {
          debug();
        }
      }
      if (typeof config.TxtDownload === "boolean") {
        TxtDownload.value = config.TxtDownload;
      }
      if (typeof config.EpubDownload === "boolean") {
        EpubDownload.value = config.EpubDownload;
      }
      if (typeof config.customDownload === "boolean") {
        customDownload.value = config.customDownload;
      }
      if (typeof config.concurrencyLimit === "number") {
        concurrencyLimit.value = config.concurrencyLimit;
      }
      if (typeof config.sleepTime === "number") {
        sleepTime.value = config.sleepTime;
      }
      if (typeof config.maxSleepTime === "number") {
        maxSleepTime.value = config.maxSleepTime;
      }
      (unsafeWindow as UnsafeWindow).saveOptions = saveOptions.find(
        (option) => option.key === config.chooseSaveOption,
      )?.options;
      syncChapterFilter(unsafeWindow as UnsafeWindow, config.filterSetting);
      GM_setValue("enableDebug", config.enableDebug);
      GM_setValue("TxtDownload", config.TxtDownload);
      GM_setValue("EpubDownload", config.EpubDownload);
      GM_setValue("customDownload", config.customDownload);
      GM_setValue("concurrencyLimit", config.concurrencyLimit);
      GM_setValue("sleepTime", config.sleepTime);
      GM_setValue("maxSleepTime", config.maxSleepTime);
      GM_setValue("enableTestPage", config.enableTestPage);
      GM_setValue("chooseSaveOption", config.chooseSaveOption);
      GM_setValue("filterSetting", config.filterSetting);
      GM_setValue("currentTab", config.currentTab);
    }

    function persistSettings() {
      const config = deepcopy(setting);
      setConfig(config);
      settingBackup = deepcopy(setting);
      log.info("[Init]自定义设置：" + JSON.stringify(config));
    }

    function saveFilter(filterSetting: filterSettingGlobal) {
      setting.filterSetting = deepcopy(filterSetting);
    }

    function applyFilter() {
      persistSettings();
      activateTab("download");
      showToast("筛选设置已应用");
    }

    function closeAndSaveSetting() {
      persistSettings();
      activateTab("download");
      showToast("设置已保存");
    }

    function resetSettings() {
      Object.assign(setting, {
        enableDebug: false,
        TxtDownload: true,
        EpubDownload: true,
        customDownload: false,
        concurrencyLimit: 1,
        sleepTime: 500,
        maxSleepTime: 2000,
        enableTestPage: false,
        chooseSaveOption: "null",
        filterSetting: undefined,
      });
      filterResetKey.value += 1;
      diagnosticTab.value = "log";
      showToast("已恢复默认值，点击保存后生效");
    }

    function onTestPageChange() {
      if (!setting.enableTestPage) {
        diagnosticTab.value = "log";
      }
    }

    async function startDownload(book: Book) {
      if (downloadState.phase === "running") {
        return;
      }
      activateTab("download");
      persistSettings();
      const formats = getDownloadFormats(book, setting);
      downloadState.bookname = book.bookname;
      downloadState.author = book.author;
      downloadState.formats = formats;
      downloadState.rawExtension = book.saveType.raw
        ? book.saveType.raw.ext
        : "";
      downloadState.total = getChapterStatusCounts(
        book.chapters,
        setting.filterSetting,
      ).downloadable;
      downloadState.errorMessage = "";
      downloadState.phase = "running";
      try {
        const rule = await getRule();
        const result = await rule.run();
        if (result) {
          downloadState.phase = "done";
          showToast("下载任务已完成");
        } else {
          downloadState.phase = "error";
          downloadState.errorMessage =
            "任务已停止或未能完成，请打开“诊断”查看日志后重试。";
        }
      } catch (error) {
        downloadState.phase = "error";
        downloadState.errorMessage =
          error instanceof Error ? error.message : String(error);
        log.error("[Download]下载任务失败", error);
      }
    }

    function viewLogs() {
      diagnosticTab.value = "log";
      activateTab("diagnostics");
    }

    async function copyLog() {
      const text = getLogText();
      if (!text) {
        showToast("当前没有可复制的日志");
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        showToast("日志已复制");
      } catch {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        el.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        textarea.remove();
        showToast(copied ? "日志已复制" : "复制失败，请手动选择日志");
      }
    }

    return {
      setting,
      openStatus,
      panelRef,
      diagnosticTab,
      filterResetKey,
      toast,
      tabs,
      saveOptions,
      openSetting,
      closePanel,
      onPanelKeydown,
      onTabKeydown,
      activateTab,
      saveFilter,
      applyFilter,
      closeAndSaveSetting,
      resetSettings,
      onTestPageChange,
      startDownload,
      viewLogs,
      copyLog,
    };
  },
  template: settingHtml,
});

app.config.compilerOptions.isCustomElement = (tag: string) =>
  tag.startsWith("mdui-");
export const vm = app.mount(el);
