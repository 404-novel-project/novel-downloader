import { getAttachment } from "../../../lib/attachments";
import { cleanDOM } from "../../../lib/cleanDOM";
import { fetchWithRetry } from "../../../lib/http";
import { log } from "../../../log";
import { AttachmentClass } from "../../../main/Attachment";
import { Book, BookAdditionalMetadate } from "../../../main/Book";
import { Chapter, ChapterAbortError } from "../../../main/Chapter";
import { Status } from "../../../main/main";
import { BaseRuleClass, ChapterParseObject } from "../../../rules";

/**
 * marumaru (마루마루) — 韩国原创小说站
 *
 * 站点特性：
 * - 纯前端 SPA（Vite + React），首屏 HTML 的 `#root` 是空的，目录和正文全部由 JS 调 API 渲染，
 *   所以本规则**不解析 DOM**，直接复用站点自己的 JSON API。
 * - 多域名镜像池：`marumaruNNN.com`（当前主域 marumaru113.com），旧编号域名 301 到当前主域，
 *   `www.` 子域同样可用，因此 header.json 用 `@include` 正则匹配整个镜像池。
 * - 服务端是 Cloudflare；API 都开了 CORS（`api.storagewebtoon.store` 按 Origin 反射，
 *   `peer.storagewebtoon.store` 直接 `*`），所以在页面上下文里可以直接 fetch。
 *
 * API 契约（全部 GET，`Accept: application/json`，带上 `X-Site: marumaru`）：
 * 1. 作品信息 `/api/works/{workId}`（同源）
 *    → `{ work: {title, author, genres, coverUrl, episodeCount, ...}, synopsis, episodesUrl }`
 * 2. 目录 `{episodesUrl}?mask=show`
 *    `episodesUrl` 形如 `https://api.storagewebtoon.store/api/v1/reader/A2/works/{workId}`，
 *    由上一个接口返回，**不要硬编码**（路径里的 `A2` 是站点侧版本号）。
 *    → `{ item, episodes: [{id, number, title, ready, embed_url, show_status}] }`
 *    **目录顺序不固定**（按 id 倒序），必须按 `number` 升序重排。
 * 3. 单章 `{episodesUrl}` 把结尾的 `/works/{workId}` 换成 `/episodes/{episodeId}`
 *    → `{ item: { id, number, title, ready, embed_url?, body? } }`
 *
 * **正文有两种存放位置**（这是本规则最容易踩坑的地方，站点前端 `Gr()` 也是先判 embed_url 再退回 body）：
 * - `item.embed_url` 是 CDN 文本地址（`https://peer.storagewebtoon.store/novel/{workId}/{epId}_{hash}.bin`，
 *   后缀不固定，实测 `.bin` / `.dat` / `.xyz`）→ 直接 fetch 成 UTF-8 纯文本。
 * - `item.embed_url` 缺失或指向 reader API，但 `item.body` 是 `[{kind, text}]` 数组
 *   → 正文内联在 JSON 里。**注意：目录接口里 `ready === true` 但 `embed_url` 指向 reader API
 *   的章节（实测某作品 153 个 ready 里有 119 个是这种），内容就在 `body` 里，
 *   只认 embed_url 会漏掉近一半章节。**
 *
 * **正文文本也有两种排版**：
 * - 新章节：空行分段，首行是 `话数. 标题`。
 * - 老章节：单换行分段（没有空行），首行可能是 `#话数. 标题`，也可能没有标题行。
 *   所以分段统一按 `\n+` 切；文本是 HTML 转义过的（`&quot;` 很常见），需要解码。
 *   另有少量正文以 `[` 开头（如 `[대기 인원 : 4,792명]`），**不是 JSON**，不能直接 parse。
 *
 * `ready === false` 的章节 reader 接口返回 `body: []` 且没有 embed_url，即站点自己也没存正文，
 * 按「跳过」处理（抽样 12/12 验证过该信号可靠，所以构建目录时就直接标 aborted，
 * initChapters 会把这类章节整体剔除，不在成品里留空章节，也不白发请求）。
 * chapterParse 里仍保留同样的判定作为兜底。
 *
 * 页面结构（SPA 路由，仅用于拼 chapterUrl）：
 * - 书页 `/novel/{workId}`（可带 `?order=desc`，只影响前端排序）
 * - 章节页 `/novel/{workId}/{episodeId}`
 */

interface MarumaruWork {
  id?: number;
  title?: string | null;
  mediaType?: string;
  adult?: boolean;
  blgl?: boolean;
  status?: string | null;
  platform?: string | null;
  author?: string | null;
  genres?: string | null;
  coverUrl?: string | null;
  episodeCount?: number;
}

interface MarumaruWorkResponse {
  work?: MarumaruWork;
  synopsis?: string | null;
  episodesUrl?: string | null;
}

interface MarumaruEpisode {
  id?: number;
  number?: number;
  title?: string | null;
  ready?: boolean;
  embed_url?: string | null;
  show_status?: string | null;
}

interface MarumaruEpisodeListResponse {
  ok?: boolean;
  item?: MarumaruWork;
  synopsis?: string | null;
  episodes?: MarumaruEpisode[];
}

interface MarumaruEpisodeItem {
  id?: number;
  number?: number;
  title?: string | null;
  ready?: boolean;
  embed_url?: string | null;
  body?: { kind?: string; text?: string }[];
}

interface MarumaruEpisodeResponse {
  ok?: boolean;
  item?: MarumaruEpisodeItem;
}

/** 站点前端固定的站点标识头，带上以与真实请求保持一致 */
const SITE_HEADERS = { Accept: "application/json", "X-Site": "marumaru" };

/** 只有 CDN 文本地址才是真正的正文文件；指向 reader API 说明正文内联在 JSON 里 */
function isBodyUrl(url: string | null | undefined): url is string {
  return (
    typeof url === "string" &&
    /^https?:\/\//i.test(url) &&
    !/\/api\/v1\/reader\//.test(url)
  );
}

/** 从书页 URL 解析作品 ID */
function getWorkId(): string {
  const match = document.location.pathname.match(/\/novel\/(\d+)/);
  if (!match) {
    throw new Error(`无法从 URL 解析作品 ID: ${document.location.href}`);
  }
  return match[1];
}

/**
 * 由目录地址推导单章地址：`.../reader/A2/works/{workId}` → `.../reader/A2/episodes/{episodeId}`
 * 与站点前端 `Br()` 的实现一致。
 */
function getEpisodeApiUrl(episodesUrl: string, episodeId: number): string {
  const replaced = episodesUrl.replace(/\/works\/\d+$/, `/episodes/${episodeId}`);
  if (replaced === episodesUrl) {
    throw new Error(`无法从目录地址推导单章地址: ${episodesUrl}`);
  }
  return replaced;
}

/** HTML 实体解码。正文文本是转义后存储的（`&quot;` 极常见），但又不含 HTML 标签，
 *  所以只做白名单实体替换，避免把普通文本里的 `<` `>` 当成标签吃掉。 */
const HTML_ENTITIES: Record<string, string> = {
  quot: '"',
  apos: "'",
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (matched, entity: string) => HTML_ENTITIES[entity] ?? matched
  );
}

/** 段落切分：同时兼容「空行分段」的新章节和「单换行分段」的老章节 */
function toParagraphs(blocks: { text?: string }[]): string[] {
  const paragraphs: string[] = [];
  for (const block of blocks) {
    const text = decodeEntities(block?.text ?? "").replace(/\r\n?/g, "\n");
    if (!text.trim()) continue;
    for (const paragraph of text.split(/\n+/)) {
      const p = paragraph.trim();
      if (p) paragraphs.push(p);
    }
  }
  return paragraphs;
}

/**
 * 去掉正文首段的标题行（`648. 관계의 변화` / `#1. 시련의 탑`）。
 * 只有「话数与本章一致 + 长度像标题」才删，避免误伤以数字开头的正文。
 */
function stripLeadingTitle(
  paragraphs: string[],
  episodeNumber: number | null
): string[] {
  const out = paragraphs.slice();
  const first = out[0];
  if (!first || episodeNumber === null || first.length > 100) return out;
  const matched = first.match(/^#?\s*(\d+)\s*[.화회]\s+\S/);
  if (matched && Number(matched[1]) === episodeNumber) {
    out.shift();
  }
  return out;
}

export class marumaru extends BaseRuleClass {
  public constructor() {
    super();
    this.concurrencyLimit = 3;
    this.sleepTime = 300;
  }

  public async bookParse(): Promise<Book> {
    const bookUrl = document.location.href;
    const workId = getWorkId();

    const workResponse = await fetchWithRetry(`/api/works/${workId}`, {
      headers: SITE_HEADERS,
    });
    const workData = (await workResponse.json()) as MarumaruWorkResponse;
    const work = workData.work;
    if (!work?.title) {
      throw new Error(`作品信息解析失败: ${bookUrl}`);
    }
    const bookname = work.title.trim();
    // 部分作品没有作者字段，为空时保存层会补「未知作者」
    const author = (work.author ?? "").trim();

    const synopsis = decodeEntities((workData.synopsis ?? "").trim());
    const introductionHTML = document.createElement("div");
    for (const paragraph of synopsis.split(/\n+/)) {
      const text = paragraph.trim();
      if (!text) continue;
      const p = document.createElement("p");
      p.textContent = text;
      introductionHTML.appendChild(p);
    }

    const additionalMetadate: BookAdditionalMetadate = { language: "ko" };
    const tags = decodeEntities(work.genres ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (tags.length > 0) {
      additionalMetadate.tags = tags;
    }
    const coverUrl = work.coverUrl ?? null;
    if (coverUrl) {
      getAttachment(coverUrl, this.attachmentMode, "cover-")
        .then((coverClass: AttachmentClass) => {
          additionalMetadate.cover = coverClass;
        })
        .catch((error) => log.error(error));
    }

    // 目录：一整页返回全部章节（实测单作品 1174 话也在一个响应里）
    let episodes: MarumaruEpisode[] = [];
    const episodesUrl = workData.episodesUrl;
    if (!episodesUrl) {
      log.error(`未获取到目录地址: ${bookUrl}`);
    } else {
      const listUrl =
        episodesUrl + (episodesUrl.includes("?") ? "&" : "?") + "mask=show";
      const listResponse = await fetchWithRetry(listUrl, {
        headers: SITE_HEADERS,
      });
      const listData = (await listResponse.json()) as MarumaruEpisodeListResponse;
      episodes = listData.episodes ?? [];
    }
    // 站点返回的顺序不固定，按话数升序重排
    episodes = episodes
      .slice()
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));

    const chapters: Chapter[] = [];
    let chapterNumber = 0;
    let skipped = 0;
    for (const episode of episodes) {
      const episodeId = episode.id;
      if (!episodeId) continue;
      chapterNumber++;
      // 目录里 embed_url 直接是 CDN 地址时走快路（1 次请求）；
      // 否则退回单章接口，从 body / embed_url 里取正文。
      const bodyUrl = isBodyUrl(episode.embed_url) ? episode.embed_url : null;
      const episodeApiUrl = episodesUrl
        ? getEpisodeApiUrl(episodesUrl, episodeId)
        : null;
      const chapter = new Chapter({
        bookUrl,
        bookname,
        chapterUrl: `${document.location.origin}/novel/${workId}/${episodeId}`,
        chapterNumber,
        chapterName:
          decodeEntities((episode.title ?? "").trim()) ||
          `${episode.number ?? chapterNumber}화`,
        isVIP: false,
        isPaid: false,
        sectionName: null,
        sectionNumber: null,
        sectionChapterNumber: null,
        chapterParse: this.chapterParse,
        charset: this.charset,
        options: { bodyUrl, episodeApiUrl, episodeNumber: episode.number ?? null },
      });
      // ready===false 的章节 reader 接口稳定返回 body: [] 且没有 embed_url
      // （抽样 12/12 验证过），说明站点自己也没存正文。直接标记 aborted，
      // initChapters 会把它整体剔除，不为每章再白发一次请求。
      if (episode.ready === false || (!bodyUrl && !episodeApiUrl)) {
        chapter.status = Status.aborted;
        skipped++;
      }
      chapters.push(chapter);
    }
    if (skipped > 0) {
      log.info(`[marumaru]${skipped} 个章节缺少正文地址，已跳过`);
    }

    return new Book({
      bookUrl,
      bookname,
      author,
      introduction: introductionHTML.innerText.trim() || null,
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
    options: Record<string, any>
  ): Promise<ChapterParseObject> {
    const episodeNumber = (options.episodeNumber as number | null) ?? null;
    let bodyUrl = (options.bodyUrl as string | null | undefined) ?? null;
    let blocks: { text?: string }[] | null = null;

    // 快路：目录已经给了 CDN 文本地址
    if (bodyUrl) {
      const response = await fetchWithRetry(bodyUrl);
      blocks = [{ text: await response.text() }];
    } else {
      // 慢路：先问单章接口，正文可能在 body 里，也可能再给一个 CDN 地址
      const episodeApiUrl = (options.episodeApiUrl as string | null) ?? null;
      if (!episodeApiUrl) {
        throw new ChapterAbortError("该章节没有可用的正文地址");
      }
      const response = await fetchWithRetry(episodeApiUrl, {
        headers: SITE_HEADERS,
      });
      const data = (await response.json()) as MarumaruEpisodeResponse;
      const item = data.item;
      if (Array.isArray(item?.body) && item.body.length > 0) {
        blocks = item.body;
      } else if (isBodyUrl(item?.embed_url)) {
        bodyUrl = item.embed_url;
        const bodyResponse = await fetchWithRetry(bodyUrl);
        blocks = [{ text: await bodyResponse.text() }];
      }
    }

    if (!blocks) {
      // ready === false 时站点返回 body: [] 且没有 embed_url，即正文确实不存在
      throw new ChapterAbortError("该章节正文尚未发布或已被站点删除");
    }

    const paragraphs = stripLeadingTitle(toParagraphs(blocks), episodeNumber);
    if (paragraphs.length === 0) {
      throw new ChapterAbortError("该章节正文为空");
    }

    const contentRaw = document.createElement("div");
    for (const paragraph of paragraphs) {
      const p = document.createElement("p");
      p.textContent = paragraph;
      contentRaw.appendChild(p);
    }

    const { dom, text, images } = await cleanDOM(contentRaw, "TM");
    return {
      chapterName,
      contentRaw,
      contentText: text,
      contentHTML: dom,
      contentImages: images,
      additionalMetadate: null,
    };
  }
}
