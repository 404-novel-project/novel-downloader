import assert from "node:assert/strict";
import test from "node:test";

import type { Book, saveType } from "../src/main/Book";
import {
  canStartDownload,
  formatDownloadSummary,
  getDownloadFiles,
  getDownloadFormats,
} from "../src/ui/downloadFormats";

function makeBook(saveTypeValue: saveType): Book {
  return { saveType: saveTypeValue } as Book;
}

const standardBook = () => makeBook({ txt: true, epub: true, raw: false });
const rawOnlyBook = () =>
  makeBook({ txt: false, epub: false, raw: { ext: "epub" } });

test("standard books offer only selected supported formats", () => {
  assert.deepEqual(
    getDownloadFormats(standardBook(), {
      TxtDownload: true,
      EpubDownload: false,
    }),
    ["TXT"],
  );
  assert.equal(
    canStartDownload(
      standardBook(),
      { TxtDownload: false, EpubDownload: false },
      10,
    ),
    false,
  );
  assert.equal(
    canStartDownload(
      standardBook(),
      { TxtDownload: true, EpubDownload: false },
      0,
    ),
    false,
  );
});

test("raw-only books remain downloadable without TXT or EPUB selections", () => {
  const book = rawOnlyBook();
  const setting = { TxtDownload: false, EpubDownload: false };
  const formats = getDownloadFormats(book, setting);
  assert.deepEqual(formats, ["RAW"]);
  assert.equal(canStartDownload(book, setting, 10), true);
  assert.equal(formatDownloadSummary(formats, "epub"), "原始 EPUB");
});

test("completion files use actual raw output instead of unsupported formats", () => {
  const formats = getDownloadFormats(rawOnlyBook(), {
    TxtDownload: true,
    EpubDownload: true,
  });
  assert.deepEqual(getDownloadFiles("[作者]书名", formats, "epub"), [
    { format: "RAW", fileName: "[作者]书名.epub" },
  ]);
});

test("raw output is included alongside selected standard formats", () => {
  const book = makeBook({
    txt: true,
    epub: true,
    raw: { ext: "zip" },
  });
  const formats = getDownloadFormats(book, {
    TxtDownload: false,
    EpubDownload: true,
  });
  assert.deepEqual(formats, ["EPUB", "RAW"]);
  assert.deepEqual(getDownloadFiles("书名", formats, "zip"), [
    { format: "EPUB", fileName: "书名.epub" },
    { format: "RAW", fileName: "书名.zip" },
  ]);
});
