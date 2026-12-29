/**
 * Helpers for extracting Qidian chapters from the mobile site (m.qidian.com).
 *
 * The mobile chapter page embeds a `vite-plugin-ssr_pageContext` JSON script
 * containing `chapterInfo`. Free chapters already have plain HTML `content`;
 * paid chapters have `fEnS = 1` and a base64 payload that the page itself
 * decrypts with the Fock library loaded by qidian.com.
 */

export const QIDIAN_MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

/** Fallback URL of the Fock library used by the mobile chapter page. */
export const QIDIAN_FOCK_SCRIPT_URL =
  "https://imgservices-1252317822.image.myqcloud.com/coco/s08182023/384069db.tg4r2k.js";

export interface QidianMobileAuthorWords {
  avatar?: string;
  time?: string;
  content?: string;
}

export interface QidianMobileChapterInfo {
  chapterId?: number | string;
  chapterName?: string;
  content?: string;
  fkp?: string;
  fEnS?: number | boolean;
  cES?: number;
  isBuy?: number;
  vipStatus?: number;
  limitFree?: number;
  authorWords?: QidianMobileAuthorWords | null;
  [key: string]: unknown;
}

export interface QidianMobileChapterState {
  chapterInfo: QidianMobileChapterInfo;
  /** Inner HTML of the SSR `<main id="c-...">` element, if present. */
  mainHtml: string;
  userGuid: string;
  isLogin: boolean;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Convert a desktop chapter URL (or any URL containing /chapter/{bookId}/{chapterId})
 * to the corresponding m.qidian.com chapter URL.
 */
export function getQidianMobileChapterUrl(chapterUrl: string): string | null {
  const match = chapterUrl.match(/\/chapter\/(\d+)\/(\d+)(?:[/?#]|$)/);
  if (!match) {
    return null;
  }
  return `https://m.qidian.com/chapter/${match[1]}/${match[2]}/`;
}

/**
 * Parse the mobile chapter page's SSR state script.
 */
export function parseQidianMobileChapterState(
  html: string,
): QidianMobileChapterState | null {
  let chapterInfo: QidianMobileChapterInfo | null = null;
  let userGuid = "";
  let isLogin = false;

  const stateMatch = html.match(
    /<script\b[^>]*\bid=["']vite-plugin-ssr_pageContext["'][^>]*>([\s\S]*?)<\/script>/i,
  );
  if (stateMatch) {
    try {
      const state: unknown = JSON.parse(stateMatch[1]);
      const pageData = isRecord(state)
        ? state.pageContext?.pageProps?.pageData
        : null;
      if (isRecord(pageData) && isRecord(pageData.chapterInfo)) {
        chapterInfo = pageData.chapterInfo as QidianMobileChapterInfo;
        userGuid =
          pageData.user?.guid !== undefined
            ? String(pageData.user.guid)
            : "";
        isLogin = Boolean(pageData.isLogin);
      }
    } catch {
      // Ignore malformed SSR state and fall back to the rendered <main>.
    }
  }

  const mainMatch = html.match(
    /<main\b[^>]*\bid=["']c-\d+["'][^>]*>([\s\S]*?)<\/main>/i,
  );
  const mainHtml = mainMatch ? mainMatch[1].trim() : "";

  if (!chapterInfo) {
    if (!mainHtml) {
      return null;
    }
    chapterInfo = { content: mainHtml };
  } else if (
    (typeof chapterInfo.content !== "string" ||
      !chapterInfo.content.trim()) &&
    mainHtml
  ) {
    chapterInfo = { ...chapterInfo, content: mainHtml };
  }

  return { chapterInfo, mainHtml, userGuid, isLogin };
}

/**
 * Whether the mobile `chapterInfo.content` is a complete chapter rather than a
 * lock/试读 preview. Free chapters (vipStatus = 0) and purchased/限免 VIP
 * chapters (isBuy = 1 / limitFree) are usable.
 */
export function isQidianMobileContentUsable(
  info: QidianMobileChapterInfo,
): boolean {
  const content = info.content;
  if (typeof content !== "string" || !content.trim()) {
    return false;
  }

  const isVip = Number(info.vipStatus) === 1;
  if (isVip && Number(info.isBuy) !== 1 && !Number(info.limitFree)) {
    return false;
  }

  return true;
}

/**
 * Encrypted payloads are base64 strings, while free/decrypted content is HTML
 * (starts with `<p>`). `fEnS` is the server flag, but the HTML check also
 * handles responses where it is missing.
 */
export function isQidianMobileContentEncrypted(
  info: QidianMobileChapterInfo,
): boolean {
  const content = (info.content ?? "").trim();
  if (!content) {
    return false;
  }
  return !content.startsWith("<");
}

/**
 * The `fkp` field contains base64-encoded `window.onkeyfocus("<key>", <version>)`,
 * which registers the chapter key pool in Fock. Decode it without eval so it
 * works inside the userscript sandbox.
 */
export function parseQidianFkp(
  fkp: string,
): { key: string; version: string } | null {
  if (!fkp) {
    return null;
  }
  try {
    const decoded = atob(fkp);
    const match = decoded.match(
      /onkeyfocus\(\s*["']([^"']+)["']\s*,\s*([^)]*?)\s*\)/,
    );
    if (!match) {
      return null;
    }
    return {
      key: match[1],
      version: match[2].replace(/^["']|["']$/g, "").trim(),
    };
  } catch {
    return null;
  }
}

/**
 * Collect script URLs from the mobile page that may define `window.Fock`.
 * The real Fock library is the first preload script in the mobile HTML.
 */
export function findQidianFockScriptUrls(html: string): string[] {
  const urls = new Set<string>();
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    if (
      !/rel=["']preload["']/i.test(tag) ||
      !/as=["']script["']/i.test(tag)
    ) {
      continue;
    }
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (href && /\.js(?:\?|$)/.test(href)) {
      urls.add(href);
    }
  }
  if (urls.size === 0) {
    urls.add(QIDIAN_FOCK_SCRIPT_URL);
  }
  return [...urls];
}

/**
 * Extract plain text from mobile/decrypted chapter HTML for sanity checks.
 */
export function extractQidianContentText(contentHtml: string): string {
  return contentHtml
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .trim();
}
