// 爱丽丝书屋（www.alicesw.com）：书页 /books/{book_no} 只渲染前若干章。
// 通过 /api/v1/books/by-no/{book_no} 取得内部 book_id，再请求 /api/v1/books/{book_id}/chapters。
// /read/{chapter_no} 作为章节链接保留，下载正文时直接调用书页已加载的站点客户端。

import type { GmWindow } from "../../global";
import { log } from "../../log";
import { ChapterAbortError } from "../../main/Chapter";
import { ExpectError } from "../../main/main";
import { readAliceSwBookInfo } from "./original/aliceswBook";
import {
  readAliceSwChapter,
  resolveAliceSwChapterApi,
} from "./original/aliceswReader";
import { mkRuleClass } from "./template";

const API_BASE = "/api/v1";
const BOOK_NO_RE = /\/books\/([^/?#]+)/;
const CHAPTER_ID_RE = /\/read\/(\d+)/;

const HTML_ESCAPE: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => HTML_ESCAPE[char]);

interface ApiVolume {
  id?: number;
  title?: string;
  is_default?: boolean;
}

interface ApiChapter {
  chapter_no?: number;
  id?: number;
  title?: string;
  display_title?: string;
  display_number?: number;
  chapter_number?: number;
  chapter_index?: number;
  volume?: ApiVolume | null;
  price?: number;
  is_free?: boolean;
}

/** 接口统一包了一层 { data: ... }，列表接口的 data 可能是数组也可能是 { items: [] } */
const unwrapData = (body: any): any =>
  body && typeof body === "object" && "data" in body ? body.data : body;

const toArray = (payload: any): any[] => {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && typeof payload === "object") {
    for (const key of ["items", "data", "chapters", "results"]) {
      if (Array.isArray(payload[key])) {
        return payload[key];
      }
    }
  }
  return [];
};

const apiGet = async (path: string): Promise<any> => {
  const resp = await fetch(`${API_BASE}${path}`, {
    headers: { Accept: "application/json" },
    credentials: "same-origin",
  });
  if (!resp.ok) {
    throw new Error(`alicesw API ${path} 返回 HTTP ${resp.status}`);
  }
  return unwrapData(await resp.json());
};

const buildCatalogDoc = (chapters: ApiChapter[]): Document | null => {
  const parts: string[] = [];
  let currentVolume = "";

  for (const chapter of chapters) {
    // chapter_no 是阅读链接里的编号，chapter_number 只是章序。旧版目录用 id。
    const chapterNo = String(chapter.chapter_no ?? chapter.id ?? "");
    if (!/^[1-9]\d*$/.test(chapterNo)) {
      continue;
    }
    const volume = chapter.volume;
    const volumeName = volume && !volume.is_default ? (volume.title ?? "") : "";
    // 只有真有名有姓的分卷才包一层 section，默认卷直接铺在 body 下
    if (volumeName !== currentVolume) {
      if (currentVolume) {
        parts.push("</section>");
      }
      currentVolume = volumeName;
      if (volumeName) {
        parts.push(`<section data-volume="${escapeHtml(volumeName)}">`);
      }
    }
    const chapterNumber =
      chapter.display_number ?? chapter.chapter_number ?? chapter.chapter_index;
    const title =
      chapter.display_title ||
      chapter.title ||
      (chapterNumber != null ? `第${chapterNumber}章` : "");
    parts.push(
      `<a data-chapter="${chapterNo}" data-title="${escapeHtml(
        title,
      )}" href="https://www.alicesw.com/read/${chapterNo}"></a>`,
    );
  }
  if (parts.length === 0) {
    return null;
  }
  if (currentVolume) {
    parts.push("</section>");
  }

  return new DOMParser().parseFromString(
    `<html><body>${parts.join("")}</body></html>`,
    "text/html",
  );
};

/** 接口失败时退回书页已经渲染出来的目录行（只有前若干章，总比没有强） */
const buildDomCatalogDoc = (): Document | null => {
  const rows = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[class*="ChapterList_row"]'),
  );
  const parts = rows
    .map((row) => {
      const chapterId = row.getAttribute("href")?.match(CHAPTER_ID_RE)?.[1];
      if (!chapterId) {
        return "";
      }
      const titleElem = row.querySelector<HTMLElement>(
        '[class*="ChapterList_title"]',
      );
      const title = (titleElem ?? row).innerText.trim();
      return `<a data-chapter="${chapterId}" data-title="${escapeHtml(
        title,
      )}" href="https://www.alicesw.com/read/${chapterId}"></a>`;
    })
    .filter((html) => html.length > 0);
  if (parts.length === 0) {
    return null;
  }
  return new DOMParser().parseFromString(
    `<html><body>${parts.join("")}</body></html>`,
    "text/html",
  );
};

export const alicesw = () => {
  let api: ReturnType<typeof resolveAliceSwChapterApi> = null;
  const bookNo = document.location.pathname.match(BOOK_NO_RE)?.[1];
  let info: Awaited<ReturnType<typeof readAliceSwBookInfo>>;
  return mkRuleClass({
    bookUrl: document.location.href,
    bookname: () => info.bookname,
    author: () => info.author,
    introDom: document.querySelector(
      'p[class*="page_summary"]',
    ) as HTMLParagraphElement,
    introDomPatch: (introDom) => introDom,
    coverUrl:
      document
        .querySelector('meta[property="og:image"]')
        ?.getAttribute("content") || null,
    getIndexPages: async () => {
      let bookId: number | undefined;
      let indexDoc: Document | null = null;
      if (bookNo) {
        try {
          const book = await apiGet(
            `/books/by-no/${encodeURIComponent(bookNo)}`,
          );
          bookId = book?.id;
          if (!bookId) {
            throw new Error("alicesw 无法从 /books/by-no 解析 book_id");
          }
          const chapters = await apiGet(`/books/${bookId}/chapters`);
          indexDoc = buildCatalogDoc(toArray(chapters));
        } catch (error) {
          log.error(error);
        }
      }
      info = await readAliceSwBookInfo({
        bookNo,
        loadDetail: async () => {
          if (!bookId) return null;
          try {
            return await apiGet(`/books/${bookId}`);
          } catch (error) {
            log.error(error);
            return null;
          }
        },
      });
      if (bookNo !== document.location.pathname.match(BOOK_NO_RE)?.[1]) {
        throw new ExpectError("alicesw 解析目录时已切换书页，请重新下载");
      }
      const doc = indexDoc ?? buildDomCatalogDoc();
      return doc ? [doc] : [];
    },
    getAList: (doc) => doc.querySelectorAll("a[data-chapter]"),
    getAName: (aElem) => aElem.getAttribute("data-title") ?? "",
    getSections: (doc) => doc.querySelectorAll("section[data-volume]"),
    getSName: (sElem) => sElem.getAttribute("data-volume") ?? "",
    getContentFromUrl: async (url) => {
      if (!api) {
        try {
          api = resolveAliceSwChapterApi();
          if (!api && document.readyState !== "complete") {
            await new Promise((resolve) => setTimeout(resolve, 1000));
            api ??= resolveAliceSwChapterApi();
          }
        } catch {
          api = null;
        }
      }
      const result = await readAliceSwChapter({ url, api });
      if ("unavailable" in result) {
        const gm = window as GmWindow;
        if (result.stop && gm.downloading && !gm.stopFlag.aborted) {
          // 站点拒绝访问时，不再为后续章节重复发送请求。
          gm.stopController.abort();
          alert(
            `${result.unavailable}。本次下载已停止，请确认可正常阅读后刷新书页重试。`,
          );
        }
        throw new ChapterAbortError(result.unavailable);
      }
      const content = document.createElement("div");
      for (const text of result.paragraphs) {
        const p = document.createElement("p");
        p.textContent = text;
        content.appendChild(p);
      }
      return content;
    },
    contentPatch: (content) => content,
    concurrencyLimit: 1,
    sleepTime: 300,
    language: "zh",
    nsfw: true,
  });
};
