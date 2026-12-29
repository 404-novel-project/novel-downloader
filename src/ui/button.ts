import { computed, createApp, reactive, ref, onMounted } from "vue";
import { createEl, createStyle } from "../lib/dom";
import { _GM_info } from "../lib/GM";
import { getUI, type UIObject } from "../router/ui";
import { downloadState } from "./downloadState";
import type { PanelTab } from "./panelTabs";
import { vm as progress } from "./progress";
import { vm as settingVM } from "./setting";
import buttonHtml from "./button.html";
import buttonCss from "./button.less";

export const style = createStyle(buttonCss, "button-div-style");
export const el = createEl('<div id="nd-button"></div>');

function openPanel(tab: PanelTab) {
  (
    settingVM as unknown as {
      openSetting: (tab?: PanelTab) => Promise<void>;
    }
  ).openSetting(tab);
}

export const app = createApp({
  setup() {
    const uiObj = reactive<UIObject>({ type: "download" });
    const isSettingSeen = ref(_GM_info.scriptHandler !== "Greasemonkey");
    const running = computed(() => downloadState.phase === "running");
    const remaining = computed(() => {
      if (progress.totalChapterNumber > 0) {
        return progress.remainingChapterNumber;
      }
      return downloadState.total;
    });
    const mainLabel = computed(() => {
      if (uiObj.type === "jump") {
        return "跳转";
      }
      if (downloadState.phase === "running") {
        return `还剩 ${remaining.value} 章`;
      }
      if (downloadState.phase === "done") {
        return "已完成";
      }
      if (downloadState.phase === "error") {
        return "重试";
      }
      return "下载";
    });
    const etaLabel = computed(() => {
      if (!running.value) {
        return "";
      }
      return progress.etaText || "正在估算";
    });
    const mainIcon = computed(() => {
      if (uiObj.type === "jump") {
        return "#nd-i-chevron";
      }
      if (downloadState.phase === "running") {
        return "#nd-i-clock";
      }
      if (downloadState.phase === "done") {
        return "#nd-i-check-circle";
      }
      if (downloadState.phase === "error") {
        return "#nd-i-warning";
      }
      return "#nd-i-download";
    });
    const mainAriaLabel = computed(() => {
      if (uiObj.type === "jump") {
        return "跳转到小说页面";
      }
      if (downloadState.phase === "running") {
        return `下载中，还剩 ${remaining.value} 章，${etaLabel.value}。点击查看进度`;
      }
      if (downloadState.phase === "done") {
        return "下载已完成，点击查看结果";
      }
      return "打开小说下载器";
    });

    onMounted(() => {
      Object.assign(uiObj, getUI()());
      if (typeof uiObj.isSettingSeen !== "undefined") {
        isSettingSeen.value = uiObj.isSettingSeen;
      }
    });

    function mainButtonClick() {
      if (uiObj.type === "jump") {
        uiObj.jumpFunction?.();
      } else {
        openPanel("download");
      }
    }

    return {
      uiObj,
      isSettingSeen,
      running,
      mainLabel,
      etaLabel,
      mainIcon,
      mainAriaLabel,
      mainButtonClick,
      openSettings: () => openPanel("settings"),
    };
  },
  template: buttonHtml,
});

app.config.compilerOptions.isCustomElement = (tag: string) =>
  tag.startsWith("mdui-");
export const vm = app.mount(el);
