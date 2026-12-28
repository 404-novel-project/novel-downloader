import { getHtmlDomWithRetry } from "../../../lib/http";
import { isHiddenInlineStyle } from "../../../lib/inlineStyle";
import { log } from "../../../log";
import { ChapterAbortError } from "../../../main/Chapter";
import { mkRuleClass } from "../../onePageWithMultiIndexPage/template";
import {
  decodeBoluomaoObf,
  pickNextBoluomaoTocPageUrl,
} from "./boluomaoApi";

const MAX_TOC_PAGES = 100;
const MAX_CHAPTER_PAGES = 100;

function removeHiddenElements(root: Element) {
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (!root.contains(el)) {
      continue;
    }
    if (
      el.hasAttribute("hidden") ||
      isHiddenInlineStyle(el.getAttribute("style"))
    ) {
      el.remove();
    }
  }
}

function decodeObfNodes(root: ParentNode) {
  root.querySelectorAll<HTMLElement>(".obf-text[data-obf]").forEach((node) => {
    try {
      node.textContent = decodeBoluomaoObf(node.getAttribute("data-obf") ?? "");
    } catch (error) {
      log.warn("[boluomao] 解码文本节点失败", error);
    }
  });
  root
    .querySelectorAll<HTMLElement>(".obf-html[data-obf-html]")
    .forEach((node) => {
      try {
        node.innerHTML = decodeBoluomaoObf(
          node.getAttribute("data-obf-html") ?? ""
        );
      } catch (error) {
        log.warn("[boluomao] 解码 HTML 节点失败", error);
      }
    });
}

function isBlockedPage(doc: Document) {
  if (
    doc.title.trim() === "Verify Yourself" ||
    doc.querySelector(
      "input[name='GOEDGE_WAF_CAPTCHA_ID'], input[name='GOEDGE_WAF_CAPTCHA_CODE'], form[action*='/WAF/']"
    )
  ) {
    return true;
  }
  return (
    !doc.querySelector("div.content") &&
    !!doc.querySelector("form[action*='login'], input[name='password']")
  );
}

function getIntroDom() {
  const obfNode = document.querySelector<HTMLElement>(
    "#bookIntro .obf-html[data-obf-html]"
  );
  if (obfNode) {
    try {
      const decoded = decodeBoluomaoObf(
        obfNode.getAttribute("data-obf-html") ?? ""
      );
      const div = document.createElement("div");
      div.innerHTML = decoded;
      removeHiddenElements(div);
      return div;
    } catch (error) {
      log.warn("[boluomao] 解码简介失败", error);
    }
  }
  const intro = document.querySelector<HTMLElement>("#bookIntro");
  if (intro) {
    const clone = intro.cloneNode(true) as HTMLElement;
    decodeObfNodes(clone);
    removeHiddenElements(clone);
    return clone;
  }
  return undefined;
}

const firstText = (selectors: string[]) => {
  for (const selector of selectors) {
    const text = document
      .querySelector<HTMLElement>(selector)
      ?.textContent?.trim();
    if (text) {
      return text;
    }
  }
  return "";
};

export const boluomao = () => {
  const coverImg = document.querySelector<HTMLImageElement>(
    "div.book div.pic img"
  );
  const coverUrl = coverImg
    ? coverImg.src ||
      coverImg.getAttribute("data-src") ||
      coverImg.getAttribute("data-original") ||
      null
    : document
        .querySelector<HTMLMetaElement>('meta[property="og:image"]')
        ?.content?.trim() || null;

  return mkRuleClass({
    bookUrl: document.location.href,
    bookname:
      firstText(["div.bookTitleLeft h1", "h1.font36"]) ||
      document
        .querySelector<HTMLMetaElement>('meta[property="og:title"]')
        ?.content?.trim() ||
      "",
    author:
      document.querySelector<HTMLElement>("a.author")?.textContent?.trim() ||
      document
        .querySelector<HTMLMetaElement>(
          'meta[name="author"], meta[property="og:novel:author"]'
        )
        ?.content?.trim() ||
      "未知作者",
    introDom: getIntroDom(),
    introDomPatch: (dom) => dom,
    coverUrl,
    getIndexPages: async () => {
      const docs: Document[] = [document];
      const visited = new Set<string>([document.location.href]);
      let currentDoc: Document = document;
      while (docs.length < MAX_TOC_PAGES) {
        const nextLinks = Array.from(
          currentDoc.querySelectorAll<HTMLAnchorElement>(
            "div.page-range-list span.cur + a[href*='?cp=']"
          )
        ).map((a) => a.href);
        const allLinks = Array.from(
          currentDoc.querySelectorAll<HTMLAnchorElement>(
            "div.page2-chapter a[href*='?cp='], div.page-range-list a[href*='?cp=']"
          )
        )
          .map((a) => a.href)
          .filter((href) => {
            if (docs.length > 1) {
              return true;
            }
            try {
              return Number(new URL(href).searchParams.get("cp")) > 1;
            } catch {
              return true;
            }
          });
        const nextUrl =
          pickNextBoluomaoTocPageUrl(nextLinks, visited) ??
          pickNextBoluomaoTocPageUrl(allLinks, visited);
        if (!nextUrl) {
          break;
        }
        visited.add(nextUrl);
        const nextDoc = await getHtmlDomWithRetry(nextUrl, "UTF-8");
        if (!nextDoc) {
          break;
        }
        docs.push(nextDoc);
        currentDoc = nextDoc;
      }
      return docs;
    },
    getAList: (doc) =>
      doc.querySelectorAll("div#chapters div.direList ul li a"),
    getAName: (aElem) =>
      (aElem.getAttribute("title") || aElem.textContent || "").trim(),
    getContentFromUrl: async (chapterUrl, _chapterName, charset) => {
      const container = document.createElement("div");
      const visited = new Set<string>();
      let currentUrl: string | null = chapterUrl;
      let firstPage = true;
      while (
        currentUrl &&
        !visited.has(currentUrl) &&
        visited.size < MAX_CHAPTER_PAGES
      ) {
        visited.add(currentUrl);
        const doc = await getHtmlDomWithRetry(currentUrl, charset);
        if (!doc) {
          if (firstPage) {
            return null;
          }
          break;
        }
        firstPage = false;
        if (isBlockedPage(doc)) {
          throw new ChapterAbortError("菠萝猫页面需要登录或通过验证后查看");
        }
        decodeObfNodes(doc);
        const content = doc.querySelector<HTMLElement>("div.content");
        if (content) {
          removeHiddenElements(content);
          const wrapper = document.createElement("div");
          wrapper.innerHTML = content.innerHTML;
          while (wrapper.firstChild) {
            container.appendChild(wrapper.firstChild);
          }
        }
        const nextLink = Array.from(
          doc.querySelectorAll<HTMLAnchorElement>("div.readPage a[href]")
        ).find((a) => (a.textContent ?? "").includes("下一页"));
        currentUrl = nextLink?.href ?? null;
      }
      if (!(container.textContent ?? "").trim()) {
        return null;
      }
      return container;
    },
    contentPatch: (content) => {
      removeHiddenElements(content);
      return content;
    },
    needLogin: true,
    concurrencyLimit: 1,
    sleepTime: 1000,
    maxSleepTime: 2000,
    language: "zh",
  });
};
