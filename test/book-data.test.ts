import assert from "node:assert/strict";
import test from "node:test";

import type { Book } from "../src/main/Book";
import type { Chapter } from "../src/main/Chapter";
import {
  getBookData,
  getSectionData,
  type BookRuleLoader,
} from "../src/ui/bookData";

function makeBook(bookname: string, chapters: Chapter[] = []): Book {
  return {
    bookname,
    author: "测试作者",
    bookUrl: "https://example.com/book/1",
    chapters,
    additionalMetadate: {},
  } as unknown as Book;
}

function makeChapter(chapterNumber: number): Chapter {
  return {
    chapterNumber,
    chapterName: `第 ${chapterNumber} 章`,
    sectionNumber: null,
    sectionName: null,
  } as Chapter;
}

function loaderFor(book: Book, calls: { count: number }): BookRuleLoader {
  return async () => {
    calls.count += 1;
    return { bookParse: async () => book };
  };
}

test("cached book is reused without invoking the rule loader", async () => {
  const book = makeBook("缓存书籍");
  (globalThis as any).window = {
    _book: book,
    _url: "https://example.com/book/1",
  };
  const calls = { count: 0 };
  const result = await getBookData(
    loaderFor(makeBook("不应加载"), calls),
    "https://example.com/book/1",
  );
  assert.equal(result, book);
  assert.equal(calls.count, 0);
});

test("concurrent loads for one URL share a single bookParse request", async () => {
  (globalThis as any).window = {};
  const book = makeBook("并发书籍");
  let resolveBook: ((book: Book) => void) | undefined;
  let parseCount = 0;
  const loader: BookRuleLoader = async () => ({
    bookParse: () => {
      parseCount += 1;
      return new Promise<Book>((resolve) => {
        resolveBook = resolve;
      });
    },
  });
  const first = getBookData(loader, "https://example.com/concurrent");
  const second = getBookData(loader, "https://example.com/concurrent");
  assert.equal(first, second);
  for (let index = 0; index < 10 && !resolveBook; index += 1) {
    await Promise.resolve();
  }
  assert.ok(resolveBook);
  resolveBook(book);
  assert.equal(await first, book);
  assert.equal(parseCount, 1);
  assert.equal((globalThis as any).window._book, book);
});

test("clearing the download-core cache allows a fresh book load", async () => {
  const firstBook = makeBook("第一次");
  const secondBook = makeBook("第二次");
  const books = [firstBook, secondBook];
  (globalThis as any).window = {};
  let parseCount = 0;
  const loader: BookRuleLoader = async () => ({
    bookParse: async () => {
      parseCount += 1;
      return books[parseCount - 1];
    },
  });
  assert.equal(
    await getBookData(loader, "https://example.com/refresh"),
    firstBook,
  );
  (globalThis as any).window._book = undefined;
  (globalThis as any).window._url = undefined;
  assert.equal(
    await getBookData(loader, "https://example.com/refresh"),
    secondBook,
  );
  assert.equal(parseCount, 2);
});

test("a failed load clears its in-flight entry so retry can succeed", async () => {
  (globalThis as any).window = {};
  const book = makeBook("重试成功");
  let parseCount = 0;
  const loader: BookRuleLoader = async () => ({
    bookParse: async () => {
      parseCount += 1;
      if (parseCount === 1) {
        throw new Error("temporary parse failure");
      }
      return book;
    },
  });
  await assert.rejects(
    getBookData(loader, "https://example.com/retry"),
    /temporary parse failure/,
  );
  assert.equal(await getBookData(loader, "https://example.com/retry"), book);
  assert.equal(parseCount, 2);
});

test("sections are rebuilt after a fresh book restores the same URL", async () => {
  const firstBook = makeBook("旧目录", [makeChapter(1)]);
  const secondBook = makeBook("新目录", [makeChapter(1), makeChapter(2)]);
  const books = [firstBook, secondBook];
  let parseCount = 0;
  const loader: BookRuleLoader = async () => ({
    bookParse: async () => books[parseCount++],
  });
  (globalThis as any).window = {};
  (globalThis as any).unsafeWindow = { saveOptions: {} };
  const url = "https://example.com/sections-refresh";

  const firstSections = await getSectionData(loader, url);
  assert.equal(firstSections[0].chpaters.length, 1);
  (globalThis as any).window._book = undefined;
  (globalThis as any).window._url = undefined;
  await getBookData(loader, url);

  const secondSections = await getSectionData(loader, url);
  assert.equal(secondSections[0].chpaters.length, 2);
  assert.notEqual(secondSections, firstSections);
});

test("sections are rebuilt when the chapter sort changes", async () => {
  const book = makeBook("排序", [makeChapter(1), makeChapter(2)]);
  const loader = loaderFor(book, { count: 0 });
  (globalThis as any).window = { _book: book, _url: book.bookUrl };
  (globalThis as any).unsafeWindow = { saveOptions: {} };

  const ascending = await getSectionData(loader, book.bookUrl);
  assert.deepEqual(
    ascending[0].chpaters.map((chapter) => chapter.chapterNumber),
    [1, 2],
  );
  (globalThis as any).unsafeWindow.saveOptions = {
    chapterSort: (a: Chapter, b: Chapter) => b.chapterNumber - a.chapterNumber,
  };
  const descending = await getSectionData(loader, book.bookUrl);
  assert.deepEqual(
    descending[0].chpaters.map((chapter) => chapter.chapterNumber),
    [2, 1],
  );
});

test("concurrent section requests share the computed section array", async () => {
  const book = makeBook("并发目录", [makeChapter(2), makeChapter(1)]);
  (globalThis as any).window = {};
  (globalThis as any).unsafeWindow = { saveOptions: {} };
  const loader = loaderFor(book, { count: 0 });

  const [first, second] = await Promise.all([
    getSectionData(loader, book.bookUrl),
    getSectionData(loader, book.bookUrl),
  ]);
  assert.equal(first, second);
});
