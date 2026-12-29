import type { Book } from "../main/Book";
import type { DownloadFormat } from "./downloadState";

export interface DownloadFormatSetting {
  TxtDownload?: boolean;
  EpubDownload?: boolean;
}

export interface DownloadFile {
  format: DownloadFormat;
  fileName: string;
}

export function getDownloadFormats(
  book: Book,
  setting: DownloadFormatSetting,
): DownloadFormat[] {
  const formats: DownloadFormat[] = [];
  if (book.saveType.txt && setting.TxtDownload) {
    formats.push("TXT");
  }
  if (book.saveType.epub && setting.EpubDownload) {
    formats.push("EPUB");
  }
  if (book.saveType.raw) {
    formats.push("RAW");
  }
  return formats;
}

export function canStartDownload(
  book: Book,
  setting: DownloadFormatSetting,
  downloadableChapters: number,
): boolean {
  return (
    downloadableChapters > 0 && getDownloadFormats(book, setting).length > 0
  );
}

export function formatDownloadSummary(
  formats: DownloadFormat[],
  rawExtension: string,
): string {
  return formats
    .map((format) => {
      if (format !== "RAW") {
        return format;
      }
      return rawExtension ? `原始 ${rawExtension.toUpperCase()}` : "原始文件";
    })
    .join(" + ");
}

export function getDownloadFiles(
  fileBaseName: string,
  formats: DownloadFormat[],
  rawExtension: string,
): DownloadFile[] {
  return formats.map((format) => ({
    format,
    fileName: `${fileBaseName}.${
      format === "RAW" ? rawExtension || "raw" : format.toLowerCase()
    }`,
  }));
}
