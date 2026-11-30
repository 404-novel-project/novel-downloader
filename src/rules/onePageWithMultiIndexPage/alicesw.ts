// 爱丽丝书屋（www.alicesw.com）：
// 2026-11 底全站由 diyquge 模板重构为 Next.js App Router 应用，旧规则全部失效
// （issue #1008：详情页地址和页面结构都变了）：
//   1. 书页路由 /novel/{id}.html → /books/{book_no}；
//   2. 章节正文路由为 /read/{chapter_id}；
//   3. 书页 SSR 只渲染前 10 章，完整目录由 JSON 接口按需拉取；
//   4. 正文接口返回的是 \n 分段的纯文本，页面再在前端包成 div[data-indent-line]，
//      而且文本里被插了一串零宽字符做水印，需要剥掉；
//   5. 样式全是构建期哈希模块类名（page_title__4Sgj6 之类），只能做子串匹配。
// 因此元数据继续从书页 DOM 取（SSR 渲染，同步可读），目录与正文改走站点 JSON API：
//   GET /api/v1/books/by-no/{book_no}     作品信息（book_no → 内部 book_id）
//   GET /api/v1/books/{book_id}/chapters  完整目录
//   GET /api/v1/chapters/{chapter_id}     章节正文
// 这三个路径取自站点自带的前端 bundle（static/chunks/2055-*.js 内 module 26320），
// 与页面「展开全部目录」按钮走的是同一个调用，参数为空即可拿全量。

import { getHtmlDOM } from "../../lib/http";
import { log } from "../../log";
import { mkRuleClass } from "./template";

const API_BASE = "/api/v1";
const BOOK_NO_RE = /\/books\/([^/?#]+)/;
const CHAPTER_ID_RE = /\/read\/(\d+)/;

// 站点在正文里插入的零宽字符水印（含 bidi 控制符），不剥掉会写进 txt/epub
const ZERO_WIDTH_RE =
  /[\u200B-\u200F\u202A-\u202F\u2060-\u2064\u206A-\u206F\uFEFF]/g;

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
  id: number;
  title?: string;
  display_title?: string;
  chapter_index?: number;
  volume?: ApiVolume | null;
  price?: number;
  is_free?: boolean;
}

interface ApiChapterDetail {
  can_read?: boolean;
  content?: string;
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

/** book_no（URL 上那个）→ 内部 book_id，再拉完整目录 */
const fetchCatalog = async (bookNo: string): Promise<ApiChapter[]> => {
  const book = await apiGet(`/books/by-no/${encodeURIComponent(bookNo)}`);
  const bookId = book?.id;
  if (!bookId) {
    throw new Error("alicesw 无法从 /books/by-no 解析 book_id");
  }
  return toArray(await apiGet(`/books/${bookId}/chapters`));
};

const buildCatalogDoc = (chapters: ApiChapter[]): Document => {
  const parts: string[] = [];
  let currentVolume: string | null = null;

  for (const chapter of chapters) {
    const volume = chapter.volume;
    const volumeName =
      volume && !volume.is_default ? (volume.title ?? "") : "";
    // 只有真有名有姓的分卷才包一层 section，默认卷直接铺在 body 下
    if (volumeName !== currentVolume) {
      if (currentVolume !== null) {
        parts.push("</section>");
      }
      currentVolume = volumeName;
      if (volumeName) {
        parts.push(`<section data-volume="${escapeHtml(volumeName)}">`);
      }
    }
    const title =
      chapter.display_title ||
      chapter.title ||
      (chapter.chapter_index ? `第${chapter.chapter_index}章` : "");
    parts.push(
      `<a data-chapter="${chapter.id}" data-title="${escapeHtml(
        title
      )}" href="https://www.alicesw.com/read/${chapter.id}"></a>`
    );
  }
  if (currentVolume) {
    parts.push("</section>");
  }

  return new DOMParser().parseFromString(
    `<html><body>${parts.join("")}</body></html>`,
    "text/html"
  );
};

/** 接口失败时退回书页已经渲染出来的目录行（只有前若干章，总比没有强） */
const buildDomCatalogDoc = (): Document | null => {
  const rows = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[class*="ChapterList_row"]')
  );
  const parts = rows
    .map((row) => {
      const chapterId = row.getAttribute("href")?.match(CHAPTER_ID_RE)?.[1];
      if (!chapterId) {
        return "";
      }
      const titleElem = row.querySelector<HTMLElement>(
        '[class*="ChapterList_title"]'
      );
      const title = (titleElem ?? row).innerText.trim();
      return `<a data-chapter="${chapterId}" data-title="${escapeHtml(
        title
      )}" href="https://www.alicesw.com/read/${chapterId}"></a>`;
    })
    .filter((html) => html.length > 0);
  if (parts.length === 0) {
    return null;
  }
  return new DOMParser().parseFromString(
    `<html><body>${parts.join("")}</body></html>`,
    "text/html"
  );
};

const textToContentDom = (rawText: string): HTMLElement => {
  const paragraphs = rawText
    .replace(ZERO_WIDTH_RE, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
  const doc = new DOMParser().parseFromString(
    `<div id="nd-alicesw-content">${paragraphs}</div>`,
    "text/html"
  );
  return doc.querySelector("#nd-alicesw-content") as HTMLElement;
};

const fetchChapterDetail = async (
  chapterId: string
): Promise<ApiChapterDetail | null> => {
  try {
    return (await apiGet(`/chapters/${chapterId}`)) as ApiChapterDetail;
  } catch (error) {
    log.error(error);
    return null;
  }
};

/** 接口拿不到（未登录/付费章节/接口再变）时退回正文页的 SSR 结果 */
const fetchContentFromReadPage = async (
  chapterUrl: string
): Promise<HTMLElement | null> => {
  const doc = await getHtmlDOM(chapterUrl, "UTF-8");
  const content = doc.querySelector('[class*="ChapterContent_content"]');
  if (!content) {
    return null;
  }
  return textToContentDom(content.textContent ?? "");
};

/** 书页元信息行：<div class="page_credit__*"><span>作者</span><a>禹岩</a></div> */
const getCredit = (label: string): string => {
  const credits = Array.from(
    document.querySelectorAll<HTMLElement>('[class*="page_credit"]')
  );
  const target = credits.find((credit) =>
    credit.firstElementChild?.textContent?.trim().startsWith(label)
  );
  return (
    (target?.querySelector("a") as HTMLElement | null)?.innerText.trim() ?? ""
  );
};

export const alicesw = () =>
  mkRuleClass({
    bookUrl: document.location.href,
    bookname:
      (
        document.querySelector('h1[class*="page_title"]') as HTMLElement | null
      )?.innerText.trim() ||
      document
        .querySelector('meta[property="og:title"]')
        ?.getAttribute("content")
        ?.trim() ||
      "",
    author: getCredit("作者"),
    introDom: document.querySelector(
      'p[class*="page_summary"]'
    ) as HTMLParagraphElement,
    introDomPatch: (introDom) => introDom,
    coverUrl:
      document
        .querySelector('meta[property="og:image"]')
        ?.getAttribute("content") || null,
    getIndexPages: async () => {
      const bookNo = document.location.pathname.match(BOOK_NO_RE)?.[1];
      let indexDoc: Document | null = null;
      if (bookNo) {
        try {
          indexDoc = buildCatalogDoc(await fetchCatalog(bookNo));
        } catch (error) {
          log.error(error);
        }
      }
      const doc = indexDoc ?? buildDomCatalogDoc();
      return doc ? [doc] : [];
    },
    getAList: (doc) => doc.querySelectorAll("a[data-chapter]"),
    getAName: (aElem) => aElem.getAttribute("data-title") ?? "",
    getSections: (doc) => doc.querySelectorAll("section[data-volume]"),
    getSName: (sElem) => sElem.getAttribute("data-volume") ?? "",
    getContentFromUrl: async (chapterUrl) => {
      const chapterId = chapterUrl.match(CHAPTER_ID_RE)?.[1];
      if (chapterId) {
        const detail = await fetchChapterDetail(chapterId);
        if (detail?.can_read && detail.content) {
          return textToContentDom(detail.content);
        }
      }
      try {
        return await fetchContentFromReadPage(chapterUrl);
      } catch (error) {
        log.error(error);
        return null;
      }
    },
    contentPatch: (content) => content,
    concurrencyLimit: 3,
    sleepTime: 300,
    language: "zh",
    nsfw: true,
  });
