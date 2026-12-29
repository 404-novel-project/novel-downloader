// noinspection NonAsciiCharacters

import { defineComponent, onMounted, reactive, Ref, ref } from "vue";
import { getAttachmentClassCache } from "../lib/attachments";
import { createStyle } from "../lib/dom";
import { sleep } from "../lib/misc";
import { log } from "../log";
import { Status } from "../main/main";
import { Chapter } from "../main/Chapter";
import { Book } from "../main/Book";
import TestUIHtml from "./TestUI.html";
import TestUICss from "./TestUI.less";
import { getBookData } from "./bookData";

export default defineComponent({
  name: "TestUI",
  setup() {
    const book = reactive({} as Book);
    const isLoading = ref(false);

    async function waitBook() {
      return getBookData();
    }

    interface MetaData {
      封面: [string, string];
      题名: string;
      作者: string;
      网址: string;
      简介: HTMLElement;
    }

    const metaData = reactive({} as MetaData);

    function getData(
      key: string,
      value: string | HTMLElement | [string, string],
    ) {
      if (key === "封面") {
        return `<img src="${(value as [string, string])[0]}" alt="${
          (value as [string, string])[1]
        }">`;
      }
      if (key === "简介" && value instanceof HTMLElement) {
        return value.outerHTML;
      }
      if (key === "网址" && typeof value === "string") {
        return `<a href="${value}">${value}</a>`;
      }
      return value;
    }

    const chapter = reactive({});
    const chapterNumber: Ref<number | string> = ref(-99);

    function getInitChapterNumber() {
      if (book) {
        const chapters = book.chapters;
        const cns = chapters
          .filter((c) => {
            if (c.status === Status.aborted) {
              return false;
            }
            if (c.isVIP && c.isPaid !== true) {
              return false;
            }
            return true;
          })
          .map((c) => c.chapterNumber);
        cns.sort();
        return cns.slice(-3)[0];
      }
    }

    async function initChapter(n: number) {
      const chapters = book.chapters;
      const _chapter = chapters.filter((c) => c.chapterNumber === n)[0];
      if (!_chapter) {
        log.error(`[TestUI]未找到章节序号 ${n}`);
        return;
      }
      if (_chapter.status === Status.aborted) {
        if (!_chapter.chapterUrl) {
          log.error(
            `[TestUI]章节已跳过，不会下载。章节名：${_chapter.chapterName}，原因：${
              _chapter.errorMessage ?? "未登录、未订阅或章节已锁定"
            }`,
          );
          Object.assign(chapter, _chapter);
          return;
        }
        // 有地址的跳过章节多为构建目录时未登录/无 token；每次预览都重新请求并即时重判
        log.info(
          `[TestUI]章节此前被跳过，重新尝试解析。章节名：${_chapter.chapterName}`,
        );
      }
      if (
        _chapter.status === Status.pending ||
        _chapter.status === Status.aborted
      ) {
        await _chapter.init();
      }
      if (_chapter.status === Status.failed) {
        log.error(
          `[TestUI]章节加载失败。章节名：${_chapter.chapterName}，URL：${_chapter.chapterUrl}，原因：${
            _chapter.errorMessage ?? "未知错误，请查看日志选项卡"
          }`,
        );
      }
      Object.assign(chapter, _chapter);
    }

    async function previewChapter() {
      isLoading.value = true;
      try {
        let n = chapterNumber.value;
        if (typeof n === "string") {
          n = parseInt(n, 10);
        }
        if (!isNaN(n) && n !== -99) {
          await initChapter(n);
        }
      } catch (error) {
        log.error("[TestUI]预览章节时出错", error);
      } finally {
        isLoading.value = false;
      }
    }

    function isSeenChapter(_chapter: Chapter) {
      return _chapter.status === Status.finished;
    }

    function isChapterFailed(_chapter: Chapter) {
      return (
        _chapter.status === Status.failed || _chapter.status === Status.aborted
      );
    }

    function isChapterAborted(_chapter: Chapter) {
      return _chapter.status === Status.aborted;
    }

    function getChapterHtml(_chapter: Chapter) {
      const html = _chapter.contentHTML?.cloneNode(true) as HTMLElement;
      const nodes = html?.querySelectorAll<HTMLImageElement | HTMLAudioElement>(
        "img, audio",
      );
      if (nodes) {
        Array.from(nodes).forEach((node) => {
          const url = node.title || (node as HTMLImageElement).alt;
          node.src = getObjectUrl(url);
        });
      }
      return html?.outerHTML;
    }

    onMounted(async () => {
      const _book = await waitBook();
      Object.assign(book, _book);
      const coverUrl = _book?.additionalMetadate?.cover?.url ?? "";
      const coverSrc = coverUrl ? getObjectUrl(coverUrl) : "";
      const _metaData = {
        封面: [coverSrc, coverUrl],
        题名: _book?.bookname ?? "None",
        作者: _book?.author ?? "None",
        网址: _book?.bookUrl,
        简介: _book?.introductionHTML ?? "",
      };
      Object.assign(metaData, _metaData);
      const cn = getInitChapterNumber();
      if (cn) {
        chapterNumber.value = cn;
      }

      // 封面附件是异步下载的，可能尚未就绪，轮询等待其可用
      if (!coverSrc) {
        const maxWait = 10000;
        const startTime = Date.now();
        const pollCover = async () => {
          if (Date.now() - startTime > maxWait) return;
          const newCoverUrl =
            (book as Book)?.additionalMetadate?.cover?.url ?? "";
          if (newCoverUrl) {
            const newCoverSrc = getObjectUrl(newCoverUrl);
            if (newCoverSrc) {
              metaData["封面"] = [newCoverSrc, newCoverUrl];
              return;
            }
          }
          await sleep(300);
          pollCover();
        };
        pollCover();
      }
    });

    function getObjectUrl(url: string) {
      const attachment = getAttachmentClassCache(url);
      if (attachment?.Blob) {
        const blob = attachment.Blob;
        // noinspection UnnecessaryLocalVariableJS
        const src = URL.createObjectURL(blob);
        return src;
      }
      return "";
    }

    return {
      metaData,
      getData,
      chapter,
      isSeenChapter,
      isChapterFailed,
      isChapterAborted,
      getChapterHtml,
      chapterNumber,
      previewChapter,
      isLoading,
    };
  },
  template: TestUIHtml,
});
export const style = createStyle(TestUICss);
