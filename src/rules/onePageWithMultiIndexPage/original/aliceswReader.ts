interface ChapterDetail {
  chapter_no?: number;
  can_read?: boolean;
  content?: string;
}

type ChapterApi = (chapterNo: number) => Promise<ChapterDetail>;
type PageChunk = [
  string[],
  Record<string, unknown>,
  ((load: (id: string) => Record<string, unknown>) => void)?,
];

interface ReaderOptions {
  url: string;
  api: ChapterApi | null;
  timeoutMs?: number;
}

type ReaderResult =
  { paragraphs: string[] } | { unavailable: string; stop?: boolean };

/** 书页和阅读页共用同一 API 模块。只取站点的章节读取函数，不接触登录或阅读凭据。 */
export function resolveAliceSwChapterApi(): ChapterApi | null {
  const page = typeof unsafeWindow === "undefined" ? window : unsafeWindow;
  const chunks = (page as Window & { webpackChunk_N_E?: PageChunk[] })
    .webpackChunk_N_E;
  if (!Array.isArray(chunks)) return null;

  // 构建后模块编号和导出名会变化。先限定书籍模块，再严格区分正文 GET 和解锁等写操作。
  const moduleIds = new Set<string>();
  for (const [, modules] of chunks) {
    for (const [id, factory] of Object.entries(modules)) {
      if (typeof factory !== "function") continue;
      const source = Function.prototype.toString.call(factory);
      if (source.includes("/books/by-no/") && source.includes("/chapters/")) {
        moduleIds.add(id);
      }
    }
  }
  if (moduleIds.size !== 1) return null;
  const [moduleId] = moduleIds;
  let api: ChapterApi | null = null;
  chunks.push([
    [`nd-alicesw-${crypto.randomUUID()}`],
    {},
    (load) => {
      const matches = Object.values(load(moduleId)).filter((method) => {
        if (typeof method !== "function" || method.length !== 1) return false;
        const source = Function.prototype.toString.call(method);
        return (
          /\.get\(["']\/chapters\/["']\.concat\([\w$]+\)\s*[,)]/.test(source) &&
          !/\.(?:post|put|patch|delete)\(\s*["'`]\/chapters\//.test(source) &&
          !source.includes("/unlock") &&
          source.includes("can_read") &&
          source.includes("content")
        );
      });
      if (matches.length === 1) api = matches[0] as ChapterApi;
    },
  ]);
  return api;
}

/** 直接复用站点客户端的返回值。不要将原始请求异常传给日志，里面可能带请求头。 */
export async function readAliceSwChapter({
  url,
  api,
  timeoutMs = 30_000,
}: ReaderOptions): Promise<ReaderResult> {
  const target = new URL(url, location.href);
  const chapterNo = Number(target.pathname.match(/^\/read\/([1-9]\d*)$/)?.[1]);
  if (target.origin !== location.origin || !Number.isSafeInteger(chapterNo)) {
    throw new Error("alicesw 阅读页地址无效");
  }
  if (document.querySelector('[class*="AdultNotice_dialog"]')) {
    return { unavailable: "alicesw 请先在站点完成年龄确认", stop: true };
  }
  if (!api) {
    return { unavailable: "alicesw 未找到书页的正文读取函数", stop: true };
  }

  let chapter: ChapterDetail;
  let timer: number | undefined;
  const timeoutError = new Error("alicesw 正文请求超时");
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(timeoutError), timeoutMs);
    });
    chapter = await Promise.race([api(chapterNo), timeout]);
  } catch (error) {
    if (error === timeoutError) throw error;
    const failure = error as {
      status?: number;
      code?: string;
      response?: { status?: number; data?: { code?: string } };
    } | null;
    const status = failure?.response?.status ?? failure?.status;
    const code = failure?.response?.data?.code ?? failure?.code;
    if (status === 401) {
      return { unavailable: "alicesw 请先登录后再下载", stop: true };
    }
    if (status === 403 || code === "BOOK_SOURCE_BLOCKED") {
      return { unavailable: "alicesw 站点拒绝了正文请求", stop: true };
    }
    if (status === 429) {
      return { unavailable: "alicesw 请求过于频繁，请稍后重试", stop: true };
    }
    if (status === 404) {
      return { unavailable: "alicesw 章节不存在或已下架" };
    }
    // eslint-disable-next-line preserve-caught-error -- 原始异常可能包含请求凭据，不能附在下载日志中。
    throw new Error("alicesw 正文请求失败");
  } finally {
    window.clearTimeout(timer);
  }

  if (chapter?.chapter_no != null && Number(chapter.chapter_no) !== chapterNo) {
    throw new Error("alicesw 正文与请求的章节编号不一致");
  }
  if (chapter?.can_read === false) {
    return { unavailable: "alicesw 章节未解锁或暂未开放" };
  }
  if (chapter?.can_read !== true || typeof chapter.content !== "string") {
    throw new Error("alicesw 正文接口返回格式异常");
  }

  let text = chapter.content;
  // 富文本放进惰性模板中取文本，保留块级段落，不渲染站点返回的 HTML。
  if (/<(?:p|br|div|blockquote|h[1-6]|ul|ol|pre)\b[^>]*>/i.test(text)) {
    const template = document.createElement("template");
    template.innerHTML = text;
    const body = template.content;
    body
      .querySelectorAll("script,style,iframe,svg,object")
      .forEach((el) => el.remove());
    body
      .querySelectorAll("p,br,div,blockquote,h1,h2,h3,h4,h5,h6,li,pre")
      .forEach((el) => {
        if (el.tagName !== "BR") el.before("\n");
        el.after("\n");
      });
    text = body.textContent ?? "";
  }
  const paragraphs = text
    .replace(
      /[\u200B-\u200F\u202A-\u202F\u2060-\u2064\u206A-\u206F\uFEFF]/g,
      "",
    )
    .split(/\r?\n|\r/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!paragraphs.length) throw new Error("alicesw 章节正文为空");
  return { paragraphs };
}
