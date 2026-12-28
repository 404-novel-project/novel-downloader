import { cleanDOM } from "../../../lib/cleanDOM";
import { getHtmlDOM } from "../../../lib/http";
import { isHiddenInlineStyle } from "../../../lib/inlineStyle";
import { ExpectError } from "../../../main/main";
import { Chapter } from "../../../main/Chapter";
import { Book, BookAdditionalMetadate } from "../../../main/Book";
import { BaseRuleClass } from "../../../rules";

export class Sosadfun extends BaseRuleClass {
  public constructor() {
    super();
    this.attachmentMode = "TM";
  }

  public async bookParse() {
    const bookUrl = document.location.origin + document.location.pathname;

    const bookname = (
      document.querySelector(".font-1") as HTMLElement
    ).innerText.trim();
    // 马甲发文时作者位由 a 标签变为 span.majia（匿名作者同样渲染为 span.majia）
    const authorDom = (document.querySelector(
      "div.h5:nth-child(1) > div:nth-child(1) > a:nth-child(1)"
    ) ??
      document.querySelector(
        "div.h5:nth-child(1) > div:nth-child(1) > span.majia"
      ) ??
      document.querySelector("span.majia")) as HTMLElement | null;
    const author = authorDom ? authorDom.innerText.trim() : "匿名咸鱼";

    const needLogin = () => {
      const mainDom = document.querySelector(
        ".col-xs-12 > .main-text.no-selection"
      ) as HTMLDivElement;
      return mainDom.innerText.trim() === "主楼隐藏，请登录后查看";
    };

    const additionalMetadate: BookAdditionalMetadate = {};
    additionalMetadate.tags = Array.from(
      document.querySelectorAll("div.h5:nth-child(1) > div:nth-child(3) > a")
    ).map((a) => (a as HTMLAnchorElement).innerText.trim());

    let introduction: string | null;
    let introductionHTML: HTMLElement | null;
    let introDom;
    if (needLogin()) {
      alert("本小说需要登录后浏览！");
      throw new ExpectError("本小说需要登录后浏览！");
    } else {
      introDom = document.createElement("div");
      const shortIntroDom = document.querySelector("div.article-title div.h5");
      const longIntroDom = document.querySelector(
        ".col-xs-12 > .main-text.no-selection"
      );
      if (shortIntroDom) {
        const pElem = document.createElement("p");
        pElem.innerText = (shortIntroDom as HTMLDivElement).innerText;
        introDom.appendChild(pElem);
      }
      if (longIntroDom) {
        for (const elem of Array.from(
          (longIntroDom.cloneNode(true) as HTMLDivElement).children
        )) {
          introDom.appendChild(elem);
        }
      }
    }
    if (introDom === null) {
      introduction = null;
      introductionHTML = null;
    } else {
      const {
        dom: introCleanDom,
        text: introCleantext,
        images: introCleanimages,
      } = await cleanDOM(introDom, "TM");
      introduction = introCleantext;
      introductionHTML = introCleanDom;
      if (introCleanimages) {
        additionalMetadate.attachments = [...introCleanimages];
      }
    }

    const chapters: Chapter[] = [];
    const tableLinks = document.querySelectorAll<HTMLAnchorElement>(
      ".table tbody tr > th:first-child > a[href*='/posts/']"
    );
    const fallbackLinks = document.querySelectorAll<HTMLAnchorElement>(
      "a.sosad-button[href*='/posts/'], a.btn-info[href*='/posts/']"
    );
    const seenChapterUrls = new Set<string>();
    const aList = Array.from(
      tableLinks.length > 0 ? tableLinks : fallbackLinks
    ).filter((a) => {
      if (!a.href || seenChapterUrls.has(a.href)) {
        return false;
      }
      seenChapterUrls.add(a.href);
      return true;
    });
    let chapterNumber = 0;
    for (const a of aList) {
      chapterNumber++;
      const chapterName = a.innerText.trim();
      const chapterUrl = a.href;
      const chapter = new Chapter({
        bookUrl,
        bookname,
        chapterUrl,
        chapterNumber,
        chapterName,
        isVIP: false,
        isPaid: false,
        sectionName: null,
        sectionNumber: null,
        sectionChapterNumber: null,
        chapterParse: this.chapterParse,
        charset: this.charset,
        options: {},
      });
      chapters.push(chapter);
    }

    return new Book({
      bookUrl,
      bookname,
      author,
      introduction,
      introductionHTML,
      additionalMetadate,
      chapters,
    });
  }

  public async chapterParse(
    chapterUrl: string,
    chapterName: string | null,
    isVIP: boolean,
    isPaid: boolean,
    charset: string,
    options: object
  ) {
    const contentSelector = ".main-text.no-selection > span[id^=full]";
    const authorSaySelector =
      ".main-text.no-selection > .grayout:not(.warning-tag)";

    const doc = await getHtmlDOM(chapterUrl, charset);

    const nameEl = doc.querySelector("strong.h3") as HTMLElement | null;
    if (nameEl) {
      chapterName = nameEl.innerText.trim();
    }

    const _content = doc.querySelector(contentSelector) as HTMLElement | null;
    const _authorSay = doc.querySelector(authorSaySelector) as HTMLElement | null;

    if (!_content) {
      return {
        chapterName,
        contentRaw: null,
        contentText: null,
        contentHTML: null,
        contentImages: null,
        additionalMetadate: null,
      };
    }

    removeHiddenElements(_content);
    if (_authorSay) {
      removeHiddenElements(_authorSay);
    }

    const content = document.createElement("div");
    content.innerHTML = _content.innerHTML;

    // eslint-disable-next-line prefer-const
    let { dom, text, images } = await cleanDOM(content, "TM");

    if (_authorSay) {
      const authorSayMain = document.createElement("div");
      authorSayMain.innerHTML = _authorSay.innerHTML;
      const {
        dom: authorSayDom,
        text: authorySayText,
        images: authorSayImages,
      } = await cleanDOM(authorSayMain, "TM");

      const hrElem = document.createElement("hr");
      const authorSayDiv = document.createElement("div");
      authorSayDiv.className = "authorSay";
      for (const elem of Array.from(
        (authorSayDom.cloneNode(true) as HTMLElement).children
      )) {
        authorSayDiv.appendChild(elem);
      }

      content.appendChild(hrElem);
      content.appendChild(authorSayDiv);
      dom.appendChild(hrElem);
      dom.appendChild(authorSayDiv);

      text = text + "\n\n" + "-".repeat(20) + "\n\n" + authorySayText;

      authorSayImages.forEach((aImage) => images.push(aImage));
    }

    return {
      chapterName,
      contentRaw: content,
      contentText: text,
      contentHTML: dom,
      contentImages: images,
      additionalMetadate: null,
    };
  }
}

function removeHiddenElements(root: Element) {
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (!root.contains(el)) {
      continue;
    }
    if (
      el.hasAttribute("hidden") ||
      el.classList.contains("hidden") ||
      isHiddenInlineStyle(el.getAttribute("style"))
    ) {
      el.remove();
    }
  }
}
