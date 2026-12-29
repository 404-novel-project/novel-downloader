import { reactive } from "vue";

export type DownloadPhase = "idle" | "running" | "done" | "error";
export type DownloadFormat = "TXT" | "EPUB" | "RAW";

export const downloadState = reactive({
  phase: "idle" as DownloadPhase,
  bookname: "",
  author: "",
  formats: [] as DownloadFormat[],
  rawExtension: "",
  total: 0,
  lastTotal: 0,
  lastFinished: 0,
  errorMessage: "",
});

export function resetDownloadState() {
  downloadState.phase = "idle";
  downloadState.bookname = "";
  downloadState.author = "";
  downloadState.formats = [];
  downloadState.rawExtension = "";
  downloadState.total = 0;
  downloadState.lastTotal = 0;
  downloadState.lastFinished = 0;
  downloadState.errorMessage = "";
}
