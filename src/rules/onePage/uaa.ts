import { mkRuleClass } from "./template";
import { isUaaReadableAccess, parseUaaLimitCode } from "./uaaApi";
import { rm } from "../../lib/dom";
import { ChapterAbortError } from "../../main/Chapter";

const firstText = (selectors: string[]) => {
  for (const selector of selectors) {
    const value = document
      .querySelector<HTMLElement>(selector)
      ?.innerText.trim();
    if (value) {
      return value;
    }
  }
  return "";
};

const getChapterLinks = () => {
  const currentLinks = document.querySelectorAll(
    "#ndcBody a.ndc-row[href*='/novel/chapter?id='], #ndcBody .ndc-row a[href*='/novel/chapter?id=']"
  );
  if (currentLinks.length > 0) {
    return currentLinks;
  }
  return document.querySelectorAll("ul.catalog_ul a");
};

const getChapterName = (aElem: Element) => {
  const title = aElem.getAttribute("title")?.trim();
  if (title) {
    return title;
  }
  const name = aElem.querySelector(".ndc-name")?.textContent?.trim();
  if (name) {
    return name;
  }
  const clone = aElem.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".ndc-acc").forEach((acc) => acc.remove());
  return (clone.textContent ?? "").trim();
};

export const uaa = () => {
  const chapterLinks = getChapterLinks();
  const sectionElements = document.querySelectorAll("#ndcBody .ndc-vol__t");
  const introDom =
    document.querySelector<HTMLElement>(".nd-synopsis") ??
    document.querySelector<HTMLElement>("div.brief") ??
    undefined;
  const coverImg =
    document.querySelector<HTMLImageElement>(".nd-cover img") ??
    document.querySelector<HTMLImageElement>(".cover_box img") ??
    document.querySelector<HTMLImageElement>("img.cover");
  const coverUrl = coverImg
    ? coverImg.src ||
      coverImg.getAttribute("data-src") ||
      coverImg.getAttribute("data-original") ||
      null
    : null;

  return mkRuleClass({
    bookUrl: document.location.href,
    bookname: firstText([".nd-info h1", "h1.nd-t1", ".info_box h1"]),
    author: firstText([".nd-author__lk", ".info_box div a"]).replace(
      /^作者[:：]\s*/,
      ""
    ),
    introDom,
    introDomPatch: (dom) => {
      return dom;
    },
    coverUrl,
    additionalMetadatePatch: (additionalMetadate) => {
      additionalMetadate.tags = Array.from(
        document.querySelectorAll<HTMLElement>(
          "#ndTags a.nd-pill, .nd-tagline a[href*='tag='], .nd-pill[href*='tag='], .tag_box li"
        )
      )
        .map((element) => {
          const clone = element.cloneNode(true) as HTMLElement;
          clone.querySelectorAll("em").forEach((em) => em.remove());
          return (clone.textContent ?? "").replace(/^#/, "").trim();
        })
        .filter(Boolean);
      return additionalMetadate;
    },
    aList: chapterLinks,
    getAName: getChapterName,
    getIsVIP: (aElem) => {
      const row = aElem.closest(".ndc-row") ?? aElem.parentElement;
      const access =
        aElem.querySelector(".ndc-acc")?.textContent ??
        row?.querySelector(".ndc-acc")?.textContent;
      const readable = isUaaReadableAccess(access);
      return { isVIP: !readable, isPaid: false };
    },
    sections: sectionElements.length > 0 ? sectionElements : undefined,
    getSName:
      sectionElements.length > 0
        ? (sElem) => (sElem as HTMLElement).innerText.trim()
        : undefined,
    getContent: (doc) => {
      const scriptText = Array.from(doc.querySelectorAll("script"))
        .map((script) => script.textContent ?? "")
        .join("\n");
      const limitCode = parseUaaLimitCode(scriptText);
      if (limitCode !== null && limitCode !== 0) {
        throw new ChapterAbortError("UAA章节需要登录、订阅或验证后查看");
      }
      return (
        doc.querySelector<HTMLElement>(".reader-chapseg .reader-body") ??
        doc.querySelector<HTMLElement>(".reader-body") ??
        doc.querySelector<HTMLElement>(".chapter_box .article") ??
        doc.querySelector<HTMLElement>("div.article")
      );
    },
    contentPatch: (content) => {
      rm(".dizhi", true, content);
      content.querySelectorAll("p").forEach((paragraph) => {
        if (
          /以下正文内容已隐藏|立即登录|开通VIP|解锁全站/.test(
            paragraph.textContent || ""
          )
        ) {
          paragraph.remove();
        }
      });
      return content;
    },
    needLogin: true,
  });
};
