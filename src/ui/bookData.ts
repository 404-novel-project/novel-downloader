import type { GmWindow, UnsafeWindow } from "../global";
import type { Book } from "../main/Book";
import type { Chapter } from "../main/Chapter";
import { getRule } from "../router/download";
import { getSectionsObj, type SectionObj } from "../save/misc";

declare const unsafeWindow: UnsafeWindow;

export type BookRuleLoader = () => Promise<{
  bookParse: () => Promise<Book>;
}>;

type ChapterSort = (a: Chapter, b: Chapter) => number;
interface SectionCacheEntry {
  url: string;
  chapterSort?: ChapterSort;
  sections: SectionObj[];
}

const inFlightBooks = new Map<string, Promise<Book>>();
const sectionCache = new WeakMap<Book, SectionCacheEntry>();

export function getBookData(
  ruleLoader: BookRuleLoader = getRule,
  url = document.location.href,
): Promise<Book> {
  const gmWindow = window as GmWindow;
  if (gmWindow._book && gmWindow._url === url) {
    return Promise.resolve(gmWindow._book);
  }
  const existing = inFlightBooks.get(url);
  if (existing) {
    return existing;
  }

  const promise = Promise.resolve()
    .then(ruleLoader)
    .then((rule) => rule.bookParse())
    .then((book) => {
      sectionCache.delete(book);
      gmWindow._sections = undefined;
      gmWindow._book = book;
      gmWindow._url = url;
      return book;
    })
    .finally(() => {
      if (inFlightBooks.get(url) === promise) {
        inFlightBooks.delete(url);
      }
    });
  inFlightBooks.set(url, promise);
  return promise;
}

export async function getSectionData(
  ruleLoader: BookRuleLoader = getRule,
  url = document.location.href,
): Promise<SectionObj[]> {
  const gmWindow = window as GmWindow;
  const book = await getBookData(ruleLoader, url);
  const chapterSort = unsafeWindow.saveOptions?.chapterSort;
  const cached = sectionCache.get(book);
  if (cached && cached.url === url && cached.chapterSort === chapterSort) {
    gmWindow._sections = cached.sections;
    gmWindow._url = url;
    return cached.sections;
  }

  const sections = chapterSort
    ? getSectionsObj(book.chapters, chapterSort)
    : getSectionsObj(book.chapters);
  sectionCache.set(book, { url, chapterSort, sections });
  gmWindow._sections = sections;
  gmWindow._url = url;
  return sections;
}
