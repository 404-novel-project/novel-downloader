import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { execSync, spawn } from "node:child_process";
import got from "got";
import CryptoJS from "crypto-js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ─── 配置 ────────────────────────────────────────────────
const PROFILE_NAME = "TampermonkeyE2E";
const PROFILE_DIR = path.join(
  process.env.LOCALAPPDATA || "",
  "Google",
  "Chrome",
  "User Data",
  PROFILE_NAME
);
const DEV_SERVER_URL = "http://localhost:11944";
const DEV_PROXY_URL = "http://webpack.localhost:11944/bundle.proxy.user.js";
// Proxy script URL via localhost (Node.js cannot resolve webpack.localhost)
const DEV_PROXY_URL_LOCALHOST = "http://localhost:11944/bundle.proxy.user.js";
const SCREENSHOT_DIR = path.resolve(__dirname, "screenshots");

// 测试用例：URL + 预期行为
interface TestCase {
  name: string;
  url: string;
  waitForSelector?: string;
  timeout?: number;
  expectScriptInjected?: boolean;
  // 元数据验证：在脚本注入后检查元数据是否正确提取
  validateMetadata?: (page: Page) => Promise<{ passed: boolean; details: string }>;
  // 章节下载验证：点击下载并检查是否能获取章节内容
  validateChapterDownload?: (page: Page) => Promise<{ passed: boolean; details: string }>;
}

const TEST_CASES: TestCase[] = [
  {
    // kakuyomu.jp - 日本小说站，通常稳定可用
    name: "kakuyomu-novel-page",
    url: "https://kakuyomu.jp/works/16817330662472563710",
    waitForSelector: "#nd-button",
    timeout: 30000,
    expectScriptInjected: true,
  },
  {
    // twkan.com - 繁体小说站
    name: "twkan-novel-page",
    url: "https://twkan.com/book/11606.html",
    waitForSelector: "#nd-button",
    timeout: 30000,
    expectScriptInjected: true,
  },
  {
    // booktoki (북토끼) - 韩国小说站，Cloudflare 防护
    name: "booktoki-novel-page",
    url: "https://booktoki469.com/novel/18492830",
    waitForSelector: "#nd-button",
    timeout: 120000,
    expectScriptInjected: true,
    validateMetadata: validateBooktokiMetadata,
  },
  {
    // zjsw.org - 爪机书屋
    name: "zjsw-novel-page",
    url: "https://www.zjsw.org/read/135118/",
    waitForSelector: "#nd-button",
    timeout: 30000,
    expectScriptInjected: true,
    validateMetadata: validateZjswMetadata,
  },
  {
    // sbxh1.com - Korean novel site with Cloudflare; uses iframe @run-at document-start
    // attachShadow hijack + postMessage to bypass closed shadow-root.
    // TODO: replace <REAL-BOOK-ID> with a real sbxh1.com book id before running E2E.
    // The CF clearance cookie must already be set in the E2E Chrome profile —
    // visit sbxh1.com manually once in that profile to solve the challenge.
    name: "sbxh1-novel-page",
    url: "https://www.sbxh1.com/novel/<REAL-BOOK-ID>",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
  },
  {
    // alphapolis.co.jp - 日本小说站，章节列表由 Vue 异步渲染
    name: "alphapolis-novel-page",
    url: "https://www.alphapolis.co.jp/novel/233619333/640066901",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
    validateMetadata: validateAlphapolisMetadata,
  },
  {
    // 独阅读 - 域名自 cddaoyue.cn 迁移至 nkwwlkj.cn
    name: "duread-novel-page",
    url: "https://www.nkwwlkj.cn/book/book_detail/100185027",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
    validateMetadata: validateDureadMetadata,
  },
  {
    // gongzicp (长佩文学) - Vue SPA，书籍ID 由 span.c-light-gray 异步渲染。
    // 回归：ID 先渲染占位文本 "CP"、数字稍后补齐，只等元素出现会取到空 ID，
    // 导致 novelInfo?id= 请求失败、目录（章节列表）无法加载。
    name: "gongzicp-novel-page",
    url: "https://www.gongzicp.com/novel-273600.html",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
    validateMetadata: validateGongzicpMetadata,
  },
  {
    // ciyuanji.com (次元姬) - Next.js SPA。回归：chapterParse 原先读目录页的
    // document 而非章节页的 doc，且按旧的嵌套结构取
    // pageProps.chapterContent.chapter.chapterContentFormat。站点已改为扁平结构：
    // 章节信息直接在 pageProps.chapterContent 上，加密正文在 content 字段。
    name: "ciyuanji-novel-page",
    url: "https://www.ciyuanji.com/bookDetails/catalog/5824",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
    validateMetadata: validateCiyuanjiMetadata,
  },
  {
    // bookkor (북코) - 韩国转载小说站，Laravel + Inertia 服务端渲染。
    // 域名是 NNN.bookkor.com 镜像，旧编号会 301 到当前主域。
    name: "bookkor-novel-page",
    url: "https://011.bookkor.com/%ED%99%94%EC%82%B0%EA%B7%80%ED%99%98",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
    validateMetadata: validateBookkorMetadata,
  },
  {
    // marumaru (마루마루) - 韩国原创小说站，Vite SPA，首屏 #root 为空，
    // 元数据全部来自站点 JSON API，所以这里不走 DOM 选择器，改为在页面
    // 上下文里复刻规则的请求并校验（见 validateMarumaruMetadata）。
    // 域名是 marumaruNNN.com 镜像池，旧编号会 301 到当前主域。
    name: "marumaru-novel-page",
    url: "https://marumaru113.com/novel/24754?order=desc",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
    validateMetadata: validateMarumaruMetadata,
  },
  {
    // alicesw (爱丽丝书屋) - 2026-11 全站由 diyquge 模板重构为 Next.js App Router：
    // 书页 /novel/{id}.html → /books/{book_no}，正文页 /read/{chapter_id}，
    // 书页 SSR 只渲染前 10 章，完整目录走 /api/v1/books/{id}/chapters。
    // 回归：旧规则的选择器（div.novel_title / ul.mulu_list / div.read-content）
    // 在新版页面全部不存在，点下载没有任何反应（issue #1008）。
    // 因为元数据分散在 SSR DOM 和 JSON API 两处，这里不走通用 DOM 校验，
    // 改为在页面上下文里复刻规则的请求并校验（见 validateAliceSwMetadata）。
    name: "alicesw-novel-page",
    url: "https://www.alicesw.com/books/181028",
    waitForSelector: "#nd-button",
    timeout: 60000,
    expectScriptInjected: true,
    validateMetadata: validateAliceSwMetadata,
  },
];

// ─── 元数据验证函数 ───────────────────────────────────────

/** 通用元数据验证：直接在页面 DOM 上验证选择器 */
async function validateMetadataCommon(
  page: Page,
  config: {
    // 选择器 → 期望值
    booknameSelector: string;
    authorSelector: string;
    introSelector: string;
    coverSelector: string;
    chapterListSelector: string;
    // 验证规则
    booknameMinLength?: number;
    authorNotDefault?: string;
    introMinLength?: number;
    coverUrlPattern?: string;
    chapterCountMin?: number;
  }
): Promise<{ passed: boolean; details: string }> {
  const issues: string[] = [];

  const result = await page.evaluate((cfg) => {
    const data: Record<string, string | number | null> = {};

    // 书名
    const titleEl = document.querySelector(cfg.booknameSelector);
    data.bookname = titleEl?.textContent?.trim() || null;

    // 作者
    // 尝试通过 fa-user 图标定位
    const metaDiv = document.querySelector('div.view-content[style*="color: #666"], div.view-content[style*="color:#666"]');
    if (metaDiv) {
      const userIcon = metaDiv.querySelector('i.fa-user, i[class*="fa-user"]');
      if (userIcon?.nextSibling?.textContent?.trim()) {
        data.author = userIcon.nextSibling.textContent.trim();
      } else {
        data.author = document.querySelector(cfg.authorSelector)?.textContent?.trim() || null;
      }
    } else {
      data.author = document.querySelector(cfg.authorSelector)?.textContent?.trim() || null;
    }

    // 简介
    const introEl = document.querySelector(cfg.introSelector);
    data.intro = introEl?.textContent?.trim() || null;

    // 封面
    const coverEl = document.querySelector(cfg.coverSelector) as HTMLImageElement | null;
    data.coverUrl = coverEl?.src || null;

    // 章节列表
    const chapterLinks = document.querySelectorAll(cfg.chapterListSelector);
    data.chapterCount = chapterLinks.length;

    return data;
  }, config);

  // 验证书名
  const minTitleLen = config.booknameMinLength ?? 1;
  if (!result.bookname || (result.bookname as string).length < minTitleLen) {
    issues.push(`书名异常: "${result.bookname || "(空)"}"`);
  }

  // 验证作者
  if (config.authorNotDefault && result.author === config.authorNotDefault) {
    issues.push(`作者为默认值: "${result.author}"`);
  }
  if (!result.author) {
    issues.push("作者为空");
  }

  // 验证简介
  if (config.introMinLength && config.introMinLength > 0) {
    const introText = (result.intro as string) || "";
    if (introText.length < config.introMinLength) {
      issues.push(`简介异常: "${introText.substring(0, 50) || "(空)"}" (长度 ${introText.length} < ${config.introMinLength})`);
    }
  }

  // 验证封面
  if (config.coverUrlPattern) {
    const coverUrl = (result.coverUrl as string) || "";
    if (!coverUrl || !coverUrl.includes(config.coverUrlPattern)) {
      issues.push(`封面URL异常: "${coverUrl?.substring(0, 80) || "(空)"}"`);
    }
  }

  // 验证章节数
  const minChapters = config.chapterCountMin ?? 1;
  if ((result.chapterCount as number) < minChapters) {
    issues.push(`章节数不足: ${result.chapterCount} < ${minChapters}`);
  }

  const passed = issues.length === 0;
  const details = passed
    ? `书名="${result.bookname}", 作者="${result.author}", 章节=${result.chapterCount}, 简介="${(result.intro as string)?.substring(0, 30)}...", 封面="${(result.coverUrl as string)?.substring(0, 60) || "无"}"`
    : issues.join("; ");

  return { passed, details };
}

/** booktoki 元数据验证 */
async function validateBooktokiMetadata(page: Page): Promise<{ passed: boolean; details: string }> {
  return validateMetadataCommon(page, {
    booknameSelector: "div.col-sm-8 div.view-content span b, div.col-sm-8 div.view-content:first-of-type",
    authorSelector: "div.view-content[style*='color: #666'] i.fa-user",
    introSelector: "div.col-sm-8 div.view-content p",
    coverSelector: "div.view-img img",
    chapterListSelector: ".list-body a[href*='/novel/']",
    booknameMinLength: 2,
    authorNotDefault: "未知作者",
    chapterCountMin: 10,
    coverUrlPattern: "/data/file/novel/",
    introMinLength: 5,
  });
}

/** zjsw.org (爪机书屋) 元数据验证 */
async function validateZjswMetadata(page: Page): Promise<{ passed: boolean; details: string }> {
  const issues: string[] = [];

  const result = await page.evaluate(() => {
    const data: Record<string, string | number | null> = {};

    // 书名 - h1.f20h 的第一个文本节点（不含作者）
    const h1 = document.querySelector("h1.f20h");
    if (h1) {
      data.bookname = h1.firstChild?.textContent?.trim() || null;
    }

    // 作者 - h1.f20h > em，去除 "作者：" 前缀
    const em = h1?.querySelector("em");
    if (em) {
      data.author = em.textContent?.replace(/^作者[：:]/, "").trim() || null;
    }

    // 简介 - div.intro，去除 Tags 部分
    const introEl = document.querySelector("div.intro");
    if (introEl) {
      // 克隆后移除 book_keywords
      const clone = introEl.cloneNode(true) as HTMLElement;
      const kw = clone.querySelector("p.book_keywords");
      if (kw) kw.remove();
      data.intro = clone.textContent?.trim() || null;
    }

    // 封面
    const coverEl = document.querySelector("div.pic > img") as HTMLImageElement | null;
    data.coverUrl = coverEl?.src || null;

    // 章节列表
    const chapterLinks = document.querySelectorAll("dl > dd > a");
    data.chapterCount = chapterLinks.length;

    return data;
  });

  // 验证书名
  if (!result.bookname || (result.bookname as string).length < 2) {
    issues.push(`书名异常: "${result.bookname || "(空)"}"`);
  }

  // 验证作者
  if (!result.author) {
    issues.push("作者为空");
  }

  // 验证简介
  const introText = (result.intro as string) || "";
  if (introText.length < 5) {
    issues.push(`简介异常: "${introText.substring(0, 50) || "(空)"}" (长度 ${introText.length} < 5)`);
  }

  // 验证封面
  const coverUrl = (result.coverUrl as string) || "";
  if (!coverUrl) {
    issues.push("封面URL为空");
  }

  // 验证章节数
  if ((result.chapterCount as number) < 10) {
    issues.push(`章节数不足: ${result.chapterCount} < 10`);
  }

  const passed = issues.length === 0;
  const details = passed
    ? `书名="${result.bookname}", 作者="${result.author}", 章节=${result.chapterCount}, 简介="${(result.intro as string)?.substring(0, 30)}...", 封面="${(result.coverUrl as string)?.substring(0, 60) || "无"}"`
    : issues.join("; ");

  return { passed, details };
}

/** alphapolis.co.jp 元数据验证 (TOC 由 Vue 异步渲染，需先等待) */
async function validateAlphapolisMetadata(page: Page): Promise<{ passed: boolean; details: string }> {
  // Wait for the Vue-rendered TOC to populate before validating
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        ".p-table-of-contents__episodes a.p-table-of-contents__episode-link"
      ).length > 0,
    { timeout: 45000 }
  ).catch(() => {
    // Continue anyway; the validation below will report the empty TOC.
  });

  const issues: string[] = [];

  const result = await page.evaluate(() => {
    const data: Record<string, string | number | null> = {};
    data.bookname =
      document.querySelector("h1.p-content-info__title")?.textContent?.trim() ||
      null;
    data.author =
      document.querySelector("a.p-content-info__author")?.textContent?.trim() ||
      null;
    data.intro =
      document.querySelector(".p-content-info__abstract")?.textContent?.trim() ||
      null;
    data.chapterCount = document.querySelectorAll(
      ".p-table-of-contents__episodes a.p-table-of-contents__episode-link"
    ).length;
    return data;
  });

  if (!result.bookname || (result.bookname as string).length < 2) {
    issues.push(`书名异常: "${result.bookname || "(空)"}"`);
  }
  if (!result.author) {
    issues.push("作者为空");
  }
  const introText = (result.intro as string) || "";
  if (introText.length < 5) {
    issues.push(`简介异常: "${introText.substring(0, 50) || "(空)"}"`);
  }
  if ((result.chapterCount as number) < 1) {
    issues.push(`章节数不足: ${result.chapterCount} < 1 (Vue TOC 未渲染?)`);
  }

  const passed = issues.length === 0;
  const details = passed
    ? `书名="${result.bookname}", 作者="${result.author}", 章节=${result.chapterCount}, 简介="${(result.intro as string)?.substring(0, 30)}..."`
    : issues.join("; ");

  return { passed, details };
}

/** 独阅读 (nkwwlkj.cn) 验证：复刻 Duread.bookParse 的选择器链 + 浏览器上下文章节 API 可达性 */
async function validateDureadMetadata(page: Page): Promise<{ passed: boolean; details: string }> {
  const issues: string[] = [];

  const result = await page.evaluate(async () => {
    const data: Record<string, unknown> = {};

    // ── 与 Duread.bookParse 完全一致的选择器链 ──
    data.bookname =
      (document.querySelector(".book-title > span") as HTMLElement)?.innerText.trim() || null;
    data.author =
      (document.querySelector("div.username") as HTMLElement)?.innerText.trim() || null;
    const introEl = document.querySelector(".book-brief") as HTMLElement | null;
    data.introLen = introEl ? introEl.innerText.trim().length : 0;
    const coverEl = document.querySelector(".book-img") as HTMLImageElement | null;
    data.coverSrc = coverEl?.src || null;
    data.coverDataOriginal = coverEl?.getAttribute("data-original") || null;
    data.tags = Array.from(
      document.querySelectorAll("div.row > span.tag, div.row > div.tag")
    ).map((t) => (t as HTMLElement).innerText.trim());

    // ── 章节提取：复刻 rule 的 section/articles 遍历 ──
    const chapterTitleList = Array.from(
      document.querySelectorAll("#chapter_list > div.chapter > div.chapter-title")
    ).map((d) => (d as HTMLElement).innerText.trim());
    const articlesList = document.querySelectorAll(
      "#chapter_list > div.chapter > div.articles"
    );
    data.sections = chapterTitleList;
    data.articlesBlocks = articlesList.length;

    const chapters: { name: string; url: string; vip: boolean; paid: boolean }[] = [];
    for (let i = 0; i < chapterTitleList.length; i++) {
      const s = articlesList[i];
      if (!s) continue;
      for (const c of Array.from(s.querySelectorAll("span.chapter_item"))) {
        const a = c.querySelector("a");
        if (a) {
          chapters.push({
            name: (a as HTMLElement).innerText.trim(),
            url: (a as HTMLAnchorElement).href,
            vip: c.childElementCount === 2,
            paid: c.querySelector("i")?.className === "unlock",
          });
        }
      }
    }
    data.chapterCount = chapters.length;
    data.freeCount = chapters.filter((c) => !c.vip).length;
    data.first = chapters[0]?.name || null;
    data.last = chapters[chapters.length - 1]?.name || null;

    // ── 浏览器上下文章节 API（同源 fetch，等价于 chapterParse 的调用面） ──
    const firstUrl = chapters[0]?.url;
    if (firstUrl) {
      const chapterId = firstUrl.split("/").slice(-1)[0];
      try {
        // 1) 先 GET 章节页：真实流程中 getChapterAuthorSay 会先访问章节页，
        //    同时落下会话 cookie（缺它则正文接口返回 400001）
        await fetch(firstUrl).catch(() => undefined);
        // 2) session code（Referer=章节页）
        const sessResp = await fetch("/chapter/ajax_get_session_code", {
          method: "POST",
          referrer: firstUrl,
          headers: {
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "X-Requested-With": "XMLHttpRequest",
            Accept: "application/json, text/javascript, */*; q=0.01",
          },
          body: `chapter_id=${chapterId}`,
        });
        const sess = await sessResp.json();
        data.sessionCode = sess.code;
        if (sess.code === 100000 && sess.chapter_access_key) {
          // 3) 正文（Referer=章节页）
          const contentResp = await fetch("/chapter/get_book_chapter_detail_info", {
            method: "POST",
            referrer: firstUrl,
            headers: {
              "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
              "X-Requested-With": "XMLHttpRequest",
              Accept: "application/json, text/javascript, */*; q=0.01",
            },
            body: `chapter_id=${chapterId}&chapter_access_key=${sess.chapter_access_key}`,
          });
          const content = await contentResp.json();
          data.contentCode = content.code;
          data.contentLength = (content.chapter_content || "").length;
          data.encrytKeys = (content.encryt_keys || []).length;
        }
      } catch (e) {
        data.fetchError = String(e);
      }
    }
    return data;
  });

  // ── 判定 ──
  if (!result.bookname) issues.push("书名为空");
  if (!result.author) issues.push("作者为空");
  if ((result.introLen as number) < 30) issues.push(`简介过短: ${result.introLen}`);
  if ((result.tags as string[]).length === 0) issues.push("标签为空 (div.row > .tag 未命中)");
  const sl = (result.sections as string[]).length;
  const bl = result.articlesBlocks as number;
  if (sl === 0 || bl !== sl) issues.push(`section/articles 不对齐: titles=${sl}, articles=${bl}`);
  if ((result.chapterCount as number) < 100) issues.push(`章节数异常: ${result.chapterCount}`);
  if (result.sessionCode !== 100000) {
    issues.push(`chapter session API 异常: code=${result.sessionCode} err=${result.fetchError || "无"}`);
  }
  if ((result.contentLength as number) < 100) {
    issues.push(`章节正文异常: contentLength=${result.contentLength}, code=${result.contentCode}`);
  }

  const passed = issues.length === 0;
  const details = passed
    ? `书名="${result.bookname}", 作者="${result.author}", 卷=${JSON.stringify(result.sections)}, 章节=${result.chapterCount}(免费${result.freeCount}), 首章="${result.first}", 末章="${result.last}", 标签=${JSON.stringify(result.tags)}, API=session:${result.sessionCode}/content:${result.contentCode}, 密文=${result.contentLength}字符, 密钥=${result.encrytKeys}条`
    : issues.join("; ");

  return { passed, details };
}

/** gongzicp (长佩) 验证：驱动真实脚本 UI 实测「目录能否加载」，并复刻 bookParse 的 ID 提取链核对接口 */
async function validateGongzicpMetadata(
  page: Page
): Promise<{ passed: boolean; details: string }> {
  const issues: string[] = [];

  // 脚本注入后 ChapterList 组件挂载即自动触发 bookParse()（设置面板虽未打开，
  // 组件已渲染）。打开「设置 → 自定义筛选条件」让目录可见，同时兜底触发加载。
  await page.evaluate(() => {
    const sr = document.querySelector("#nd-shadow-host")?.shadowRoot;
    const btn = sr?.querySelector('button[title="设置"]');
    if (btn) (btn as HTMLElement).click();
  });
  await page.waitForTimeout(1500);
  // 用真实鼠标点击切到「自定义筛选条件」tab（合成 click 不会触发 mdui-tabs 的切换）
  await page
    .locator('mdui-tab[value="tab-2"]')
    .first()
    .click({ timeout: 5000 })
    .catch(() => {
      // 点击失败也继续：章节列表数据在 shadow DOM 中仍可读取
    });
  await page.waitForTimeout(1000);

  // 等待章节列表出结果：要么渲染出章节，要么出现「加载章节失败！」
  await page
    .waitForFunction(
      () => {
        const sr = document.querySelector("#nd-shadow-host")?.shadowRoot;
        if (!sr) return false;
        if (sr.querySelectorAll(".chapter-list .chapter").length > 0) {
          return true;
        }
        return !!sr.querySelector(".chapter-list-loading h2");
      },
      { timeout: 90000 }
    )
    .catch(() => {
      // 超时则下面的校验给出结论
    });

  const result = (await page.evaluate(async () => {
    const data: Record<string, unknown> = {};
    const sr = document.querySelector("#nd-shadow-host")?.shadowRoot;
    data.shadowFound = !!sr;

    // ── UI 层：设置 → 自定义筛选条件 tab 中的目录 ──
    if (sr) {
      const chapterLinks = sr.querySelectorAll(".chapter-list .chapter a");
      data.uiChapterCount = chapterLinks.length;
      data.firstUiChapter = (chapterLinks[0]?.textContent ?? "").trim();
      const failH2 = sr.querySelector(".chapter-list-loading h2");
      data.uiError = failH2 ? (failH2.textContent ?? "").trim() : null;
      data.uiSections = Array.from(
        sr.querySelectorAll(".chapter-list .section .section-label")
      ).map((el) => (el.textContent ?? "").trim());
    }

    // ── 复刻 Gongzicp.bookParse 的 ID 提取链（与规则同一逻辑） ──
    const idText =
      document.querySelector("span.c-light-gray")?.textContent?.trim() ?? "";
    data.idSpanText = idText;
    const idMatch = idText.match(/CP\s*(\d+)/i) ?? idText.match(/^\d+$/);
    const bookId: string | null = idMatch?.[1] ?? null;
    data.bookId = bookId;

    if (bookId) {
      const headers = {
        Accept: "application/json, text/plain, */*",
        Client: "pc",
        Lang: "cn",
        "Content-Type": "application/json;charset=utf-8",
      };
      try {
        // 与 bookParse 相同的请求面
        const info = await (
          await fetch(
            `https://www.gongzicp.com/webapi/novel/novelInfo?id=${bookId}`,
            { credentials: "include", headers, method: "GET" }
          )
        ).json();
        data.infoCode = info?.code ?? null;
        data.novelName = info?.data?.novel_name ?? null;
        data.author = info?.data?.author_nickname ?? null;
        data.introLen = (info?.data?.novel_info ?? "").length;
        data.tagCount = info?.data?.tag_list?.length ?? 0;

        const list = await (
          await fetch(
            `https://www.gongzicp.com/webapi/novel/chapterGetList?nid=${bookId}`,
            { credentials: "include", headers, method: "GET" }
          )
        ).json();
        data.listCode = list?.code ?? null;
        data.apiChapterCount = list?.data?.list?.length ?? 0;
      } catch (e) {
        data.fetchError = String(e);
      }
    }
    return data;
  })) as Record<string, string | number | string[] | null>;

  // ── 判定 ──
  if (!result.shadowFound) issues.push("未找到 #nd-shadow-host（脚本 UI 未注入）");
  if (result.uiError) issues.push(`目录加载失败: ${result.uiError}`);
  if ((result.uiChapterCount as number) < 50) {
    issues.push(`UI 章节列表异常: ${result.uiChapterCount} 章 (< 50)`);
  }
  if (!result.bookId) issues.push(`bookID 提取失败: span="${result.idSpanText}"`);
  if (result.infoCode !== 200) {
    issues.push(
      `novelInfo 接口异常: code=${result.infoCode} err=${result.fetchError ?? "无"}`
    );
  }
  if (!result.novelName) issues.push("书名为空");
  if (!result.author) issues.push("作者为空");
  if ((result.introLen as number) < 10) issues.push(`简介过短: ${result.introLen}`);
  if (result.listCode !== 200) {
    issues.push(`chapterGetList 接口异常: code=${result.listCode}`);
  }
  if ((result.apiChapterCount as number) < 50) {
    issues.push(`接口章节数异常: ${result.apiChapterCount} (< 50)`);
  }

  const passed = issues.length === 0;
  const details = passed
    ? `bookID=${result.bookId}, 书名="${result.novelName}", 作者="${result.author}", 标签=${result.tagCount}, UI目录=${result.uiChapterCount}章, 接口=${result.apiChapterCount}条/卷=${JSON.stringify(result.uiSections)}, 首章="${result.firstUiChapter}"`
    : issues.join("; ");

  return { passed, details };
}

/**
 * ciyuanji.com (次元姬) 元数据 + 章节正文解析验证。
 *
 * 复刻 Ciyuanji 规则的解析链（与 src/rules/special/original/ciyuanji.ts 同一逻辑），
 * 在 Node 侧直接请求线上页面，因此不依赖浏览器中是否注入 CryptoJS：
 *   - bookParse:  __NEXT_DATA__.props.pageProps.book / .bookChapter.chapterList
 *   - chapterParse: 章节页 doc 的 __NEXT_DATA__.props.pageProps.chapterContent.content
 *     → DES/ECB/Pkcs7 解密 → 换行转 <br/><br/>
 *
 * 同时断言旧的嵌套结构（pageProps.chapterContent.chapter 与
 * chapterContentFormat）不存在，作为 issue #991 的回归护栏：
 * 这两个字段一旦重新出现，说明站点结构又变了，规则需复查。
 */
async function validateCiyuanjiMetadata(
  page: Page
): Promise<{ passed: boolean; details: string }> {
  const issues: string[] = [];

  // 与规则相同的 DES 密钥
  const CIYUANJI_KEY =
    "ZUreQN0Epkpxh3pooWOgixjTfPwumCTYWzYTQ7SMgDnqFLQ1s9tqpVhkGf02we89moQwhSQ07DVzc3LWupRgbVvm29aYeY7zyFN";

  function decrypt(input: string | null | undefined): string | null {
    if (input && "string" === typeof input) {
      input = input.replace(/\n/g, "");
      const key = CryptoJS.enc.Utf8.parse(CIYUANJI_KEY);
      return CryptoJS.DES.decrypt(input, key, {
        mode: CryptoJS.mode.ECB,
        padding: CryptoJS.pad.Pkcs7,
      }).toString(CryptoJS.enc.Utf8);
    }
    return null;
  }

  function extractNextData(html: string): any {
    const m = html.match(
      /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
    );
    return m ? JSON.parse(m[1]) : null;
  }

  // ── 1. 脚本 UI 是否注入 ──
  const shadowFound = await page.evaluate(
    () => !!document.querySelector("#nd-shadow-host")
  );
  if (!shadowFound) issues.push("未找到 #nd-shadow-host（脚本 UI 未注入）");

  // ── 2. 浏览器内复刻 chapterParse 的完整读取路径 ──
  // 规则走 getHtmlDOM()：fetch → arrayBuffer → new TextDecoder(charset).decode
  //   → DOMParser → getElementById("__NEXT_DATA__") → JSON.parse
  // 其中 charset = document.characterSet（目录页的字符集）。
  // 若字符集判断错误，JSON 会乱码、JSON.parse 抛错或 chapterName 变火星文——
  // 这一层用 Node 的 got 测不到，必须在真实浏览器里验证。
  {
    const domCheck = (await page.evaluate(async () => {
      const out: Record<string, unknown> = {};
      try {
        out.pageCharset = document.characterSet;
        const res = await fetch(
          "https://www.ciyuanji.com/chapter/5824_2266759",
          { credentials: "include" }
        );
        out.status = res.status;
        // 与 getText 相同：按 charset 走 TextDecoder，而非 response.text()
        const buffer = await res.arrayBuffer();
        const html = new TextDecoder(document.characterSet).decode(buffer);
        // 与 getHtmlDOM 相同的解析方式
        const doc = new DOMParser().parseFromString(html, "text/html");
        const el = doc.getElementById("__NEXT_DATA__");
        out.foundById = !!el;
        if (!el) return out;
        out.innerHTMLLen = el.innerHTML.length;
        const next = JSON.parse(el.innerHTML);
        const cc = next?.props?.pageProps?.chapterContent;
        out.hasChapterContent = !!cc;
        out.hasContentField = typeof cc?.content;
        out.chapterName = cc?.chapterName ?? null;
        out.nestedChapterAbsent = cc?.chapter === undefined;
        out.legacyFieldAbsent = cc?.chapterContentFormat === undefined;
      } catch (e) {
        out.error = String(e);
      }
      return out;
    })) as Record<string, string | number | boolean | null>;

    if (domCheck.error) issues.push(`浏览器内 DOM 读取失败: ${domCheck.error}`);
    if (!domCheck.foundById) {
      issues.push("DOMParser 文档中找不到 #__NEXT_DATA__（规则取不到数据）");
    }
    if (domCheck.hasContentField !== "string") {
      issues.push(
        `chapterContent.content 不是字符串: ${domCheck.hasContentField}`
      );
    }
    if (domCheck.nestedChapterAbsent !== true) {
      issues.push("浏览器内仍存在嵌套结构 chapterContent.chapter");
    }
    if (domCheck.legacyFieldAbsent !== true) {
      issues.push("浏览器内仍存在旧字段 chapterContentFormat");
    }
    // 字符集若判断错，这里会拿到乱码而不是正常中文
    if (domCheck.chapterName !== "第一章 转生了！史莱姆？") {
      issues.push(
        `浏览器内 chapterName 异常（疑似字符集问题）: ${domCheck.chapterName}`
      );
    }
  }

  // ── 3. bookParse：目录页取 book / bookChapter ──
  let bookName: string | null = null;
  let author: string | null = null;
  let chapterCount = 0;
  let freeChapterIds: number[] = [];
  let bookId: number | null = null;

  try {
    const res = await got("https://www.ciyuanji.com/bookDetails/catalog/5824", {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "accept-language": "zh-CN,zh;q=0.9",
      },
      timeout: { request: 60000 },
    });
    const next = extractNextData(res.body);
    const pageProps = next?.props?.pageProps;
    bookName = pageProps?.book?.bookName ?? null;
    author = pageProps?.book?.authorName ?? null;
    bookId = pageProps?.book?.bookId ?? null;
    const chapterList: any[] = pageProps?.bookChapter?.chapterList ?? [];
    chapterCount = chapterList.length;
    freeChapterIds = chapterList
      .filter((c) => c.isFee === "0")
      .slice(0, 3)
      .map((c) => c.chapterId);
  } catch (e) {
    issues.push(`目录页请求失败: ${String(e)}`);
  }

  if (!bookName) issues.push("书名为空");
  if (!author) issues.push("作者为空");
  if (chapterCount < 50) issues.push(`章节数异常: ${chapterCount} (< 50)`);
  if (freeChapterIds.length === 0) issues.push("未取到免费章节");

  // ── 4. chapterParse：逐章验证解密后的正文 ──
  const chapterResults: string[] = [];

  for (const chapterId of freeChapterIds) {
    try {
      const res = await got(
        `https://www.ciyuanji.com/chapter/${bookId}_${chapterId}`,
        {
          headers: {
            "user-agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "accept-language": "zh-CN,zh;q=0.9",
          },
          timeout: { request: 60000 },
        }
      );
      const next = extractNextData(res.body);
      const chapterObj = next?.props?.pageProps?.chapterContent;

      // 回归护栏：旧的嵌套结构必须不存在（issue #991 的根因）。
      // 章节页的 chapterContent 是扁平对象，旧代码读 .chapter 只会得到 undefined，
      // 因此这里断言「嵌套字段缺失 + 旧字段名缺失」，而不是指望它抛错。
      if (chapterObj && chapterObj.chapter !== undefined) {
        issues.push(
          `章节 ${chapterId}: 嵌套结构 chapterContent.chapter 重新出现，规则需复查`,
        );
      }
      if (chapterObj && chapterObj.chapterContentFormat !== undefined) {
        issues.push(
          `章节 ${chapterId}: 旧字段 chapterContentFormat 重新出现，规则需复查`,
        );
      }
      if (chapterObj && typeof chapterObj.content !== "string") {
        issues.push(`章节 ${chapterId}: content 不是字符串`);
        continue;
      }

      if (!chapterObj || !chapterObj.content) {
        issues.push(`章节 ${chapterId}: chapterContent.content 为空`);
        continue;
      }

      const plain = decrypt(chapterObj.content);
      if (!plain) {
        issues.push(`章节 ${chapterId}: 解密结果为空`);
        continue;
      }
      const cjk = (plain.match(/[一-龥]/g) || []).length;
      if (cjk < 200) {
        issues.push(`章节 ${chapterId}: 正文中文仅 ${cjk} 字 (< 200)`);
        continue;
      }
      chapterResults.push(
        `${chapterObj.chapterName}: ${plain.length}字符/${cjk}中文`,
      );
    } catch (e) {
      issues.push(`章节 ${chapterId}: ${String(e)}`);
    }
  }

  const passed = issues.length === 0;
  const details = passed
    ? `bookId=${bookId}, 书名="${bookName}", 作者="${author}", 目录=${chapterCount}章, 正文校验 ${chapterResults.length}/${freeChapterIds.length} 章 [${chapterResults.join("; ")}]`
    : issues.join("; ");

  return { passed, details };
}

/**
 * bookkor (북코) 元数据验证。
 * 注意：站点对不带 Sec-CH-UA 头的请求会把正文换成随机韩文音节，浏览器自带该头，
 * 所以 E2E（真实 Chrome）不受影响；若书名/作者/章节数异常，先确认不是走了降级响应。
 */
async function validateBookkorMetadata(
  page: Page
): Promise<{ passed: boolean; details: string }> {
  return validateMetadataCommon(page, {
    booknameSelector: "h1",
    // 书名下方信息行：评分项带 gap-1、「소설」角标带 rounded-sm，都要排除
    authorSelector:
      "div.mt-2.flex.flex-wrap.items-center > span.inline-flex.items-center:not(.rounded-sm):not(.gap-1)",
    introSelector: "p.line-clamp-4",
    coverSelector: 'div[style*="aspect-ratio"] img',
    chapterListSelector: "ul.ep-chunk a.ep-a",
    booknameMinLength: 2,
    authorNotDefault: "未知作者",
    introMinLength: 5,
    coverUrlPattern: "/storage/",
    // 首屏目录懒加载只渲染 10 话
    chapterCountMin: 5,
  });
}

/**
 * marumaru (마루마루) 元数据验证。
 *
 * 站点是 Vite SPA，首屏 `#root` 为空，书名/作者/封面/目录都不在 DOM 里，
 * validateMetadataCommon 的 DOM 选择器一条都用不上，所以在页面上下文里
 * 复刻规则的请求链路逐段校验：
 *   /api/works/{id} → episodesUrl → 每章的 reader 接口 / 正文 CDN
 *
 * 重点验证两种正文存放位置都通（目录里 embed_url 是 CDN 地址的走快路；
 * ready===true 但 embed_url 指向 reader API 的，正文内联在 item.body 里，
 * 只认 embed_url 会漏掉近一半章节），以及两种正文排版都能切出段落。
 */
async function validateMarumaruMetadata(
  page: Page
): Promise<{ passed: boolean; details: string }> {
  const issues: string[] = [];
  const notes: string[] = [];

  const result = await page.evaluate(async () => {
    const headers = { Accept: "application/json", "X-Site": "marumaru" };
    const out: Record<string, any> = {};

    const workId = location.pathname.match(/\/novel\/(\d+)/)?.[1];
    out.workId = workId ?? null;

    const workResp = await fetch(`/api/works/${workId}`, { headers });
    out.workStatus = workResp.status;
    const workData = await workResp.json();
    const work = workData?.work ?? {};
    out.bookname = work.title ?? null;
    out.author = work.author ?? null;
    out.coverUrl = work.coverUrl ?? null;
    out.genres = work.genres ?? null;
    out.synopsis = workData?.synopsis ?? null;

    const episodesUrl = workData?.episodesUrl;
    out.episodesUrl = episodesUrl ?? null;
    if (!episodesUrl) return out;

    const listUrl = `${episodesUrl}${episodesUrl.includes("?") ? "&" : "?"}mask=show`;
    const listResp = await fetch(listUrl, { headers });
    out.listStatus = listResp.status;
    const listData = await listResp.json();
    const episodes: any[] = Array.isArray(listData?.episodes)
      ? listData.episodes
      : [];
    out.episodeCount = episodes.length;

    const isBodyUrl = (u: any) =>
      typeof u === "string" &&
      /^https?:\/\//.test(u) &&
      !/\/api\/v1\/reader\//.test(u);

    // 目录顺序不固定，规则必须按 number 升序重排后才能用
    const numbers = episodes.map((e) => Number(e.number) || 0);
    out.sortedAsc = numbers.every(
      (n: number, i: number) => i === 0 || numbers[i - 1] <= n
    );

    const cdn = episodes.filter((e) => isBodyUrl(e.embed_url));
    const apiHostedReady = episodes.filter(
      (e) => !isBodyUrl(e.embed_url) && e.ready === true
    );
    out.cdnCount = cdn.length;
    out.apiHostedReadyCount = apiHostedReady.length;

    // 复刻 chapterParse：先问单章接口，正文可能在 item.body，也可能再给一个 CDN 地址
    const probe = async (ep: any) => {
      const apiUrl = episodesUrl.replace(/\/works\/\d+$/, `/episodes/${ep.id}`);
      const resp = await fetch(apiUrl, { headers });
      const item = (await resp.json())?.item ?? {};
      let blocks: { text?: string }[] | null = null;
      if (Array.isArray(item.body) && item.body.length > 0) {
        blocks = item.body;
      } else if (isBodyUrl(item.embed_url)) {
        const bodyResp = await fetch(item.embed_url);
        blocks = [{ text: await bodyResp.text() }];
      }
      if (!blocks) return null;
      const paragraphs: string[] = [];
      for (const b of blocks) {
        for (const p of (b?.text ?? "").split(/\n+/)) {
          const t = p.trim();
          if (t) paragraphs.push(t);
        }
      }
      return { count: paragraphs.length, head: paragraphs[0] ?? "" };
    };

    // 快路：目录 embed_url 直接是 CDN 地址
    if (cdn.length > 0) {
      const ep = cdn[0];
      const bodyResp = await fetch(ep.embed_url);
      out.cdnBodyStatus = bodyResp.status;
      const text = (await bodyResp.text()).replace(/^\uFEFF/, "").trim();
      out.cdnParagraphs = text.split(/\n+/).filter((s) => s.trim()).length;
      out.cdnHead = text.split(/\n+/).find((s) => s.trim()) ?? "";
    }

    // 慢路：ready===true 但 embed_url 指向 reader API，正文在 item.body 里
    if (apiHostedReady.length > 0) {
      const ep = apiHostedReady[0];
      out.apiProbe = await probe(ep);
      out.apiProbeNumber = ep.number ?? null;
    }

    // 空章节：ready===false 时 reader 接口应返回 body: [] 且没有 embed_url
    const empty = episodes.find((e) => e.ready !== true);
    if (empty) {
      const apiUrl = episodesUrl.replace(/\/works\/\d+$/, `/episodes/${empty.id}`);
      const resp = await fetch(apiUrl, { headers });
      const item = (await resp.json())?.item ?? {};
      out.emptyHasBody = Array.isArray(item.body) && item.body.length > 0;
      out.emptyHasEmbed = isBodyUrl(item.embed_url);
    }
    return out;
  });

  if (!result.workId) {
    issues.push("无法从 URL 解析作品 ID");
  }
  if (result.workStatus !== 200) {
    issues.push(`作品接口异常: HTTP ${result.workStatus}`);
  }
  if (!result.bookname || String(result.bookname).length < 2) {
    issues.push(`书名异常: "${result.bookname || "(空)"}"`);
  }
  if (result.author === "未知作者") {
    issues.push(`作者为默认值: "${result.author}"`);
  }
  if (!result.author) {
    // 该站确实有作者字段为 null 的作品（保存层会补「未知作者」），只提示不判失败
    notes.push("站点未提供作者信息");
  }
  if (!result.synopsis || String(result.synopsis).length < 5) {
    issues.push(`简介异常: "${result.synopsis || "(空)"}"`);
  }
  if (!result.coverUrl || !String(result.coverUrl).includes("storagewebtoon")) {
    issues.push(`封面URL异常: "${result.coverUrl || "(空)"}"`);
  }
  if (result.listStatus !== 200) {
    issues.push(`目录接口异常: HTTP ${result.listStatus}`);
  }
  if ((result.episodeCount as number) < 100) {
    issues.push(`章节数不足: ${result.episodeCount} < 100`);
  }
  if (!result.sortedAsc) {
    issues.push("目录未按话数升序返回（规则的升序重排是必需的）");
  }
  if (result.cdnCount === 0 && result.apiHostedReadyCount === 0) {
    issues.push("没有可下载章节（ready 全部为 false）");
  }
  if (result.cdnBodyStatus !== 200) {
    issues.push(`正文 CDN 异常: HTTP ${result.cdnBodyStatus}`);
  }
  if ((result.cdnParagraphs as number) < 3) {
    issues.push(`正文 CDN 段落数不足: ${result.cdnParagraphs}`);
  }
  if (
    result.apiHostedReadyCount > 0 &&
    (!result.apiProbe || (result.apiProbe.count as number) < 3)
  ) {
    issues.push(
      `正文内联在 item.body 的章节取不到内容: ${JSON.stringify(result.apiProbe)}`
    );
  }
  if (result.emptyHasBody || result.emptyHasEmbed) {
    issues.push("ready===false 的章节却返回了正文（跳过逻辑会失效）");
  }

  const passed = issues.length === 0;
  const details = passed
    ? `书名="${result.bookname}", 作者="${result.author ?? "(站点未提供)"}", ` +
      `章节=${result.episodeCount}(CDN ${result.cdnCount} / 内联正文 ${result.apiHostedReadyCount}), ` +
      `简介="${String(result.synopsis).slice(0, 24)}", ` +
      `封面="${String(result.coverUrl).slice(0, 56)}", ` +
      `CDN 段落=${result.cdnParagraphs}, 内联段落=${result.apiProbe?.count ?? "n/a"}` +
      (notes.length ? ` [${notes.join("; ")}]` : "")
    : issues.join("; ");

  return { passed, details };
}

/**
 * alicesw (爱丽丝书屋) 元数据校验。
 * 新版站点是 Next.js App Router：元数据在书页 SSR DOM 里（构建期哈希模块类名，
 * 只能子串匹配），完整目录和正文在 JSON API 里。这里两边都复刻规则的取法验一遍。
 */
async function validateAliceSwMetadata(
  page: Page
): Promise<{ passed: boolean; details: string }> {
  const issues: string[] = [];
  const notes: string[] = [];

  const result = await page.evaluate(async () => {
    const out: Record<string, any> = {};

    // ── 书页 SSR DOM ──
    out.pathname = location.pathname;
    out.bookname =
      (
        document.querySelector('h1[class*="page_title"]') as HTMLElement | null
      )?.innerText.trim() || null;
    out.ogTitle =
      document
        .querySelector('meta[property="og:title"]')
        ?.getAttribute("content")
        ?.trim() || null;

    const credits = Array.from(
      document.querySelectorAll<HTMLElement>('[class*="page_credit"]')
    ).map((credit) => ({
      label: credit.firstElementChild?.textContent?.trim() ?? "",
      value: credit.querySelector("a")?.innerText?.trim() ?? "",
    }));
    out.credits = credits;
    // 作者行是靠 <span>作者</span> 前缀认出来的，不能直接取第一个 a（那是分类）
    out.author =
      credits.find((c) => c.label.startsWith("作者"))?.value || null;
    out.category =
      credits.find((c) => c.label.startsWith("分类"))?.value || null;

    out.intro =
      (
        document.querySelector('p[class*="page_summary"]') as HTMLElement | null
      )?.innerText.trim() || null;
    out.coverUrl =
      document
        .querySelector('meta[property="og:image"]')
        ?.getAttribute("content") || null;

    // 书页只渲染前 10 章，完整目录走接口
    out.ssrChapterRows = document.querySelectorAll(
      'a[class*="ChapterList_row"]'
    ).length;
    out.staleSelectors = {
      novelTitle: !!document.querySelector("div.novel_title"),
      muluList: !!document.querySelector("ul.mulu_list"),
      readContent: !!document.querySelector("div.read-content"),
    };

    // ── JSON API（复刻规则） ──
    const bookNo = location.pathname.match(/\/books\/([^/?#]+)/)?.[1];
    out.bookNo = bookNo ?? null;
    if (!bookNo) return out;

    const byNoResp = await fetch(
      `/api/v1/books/by-no/${encodeURIComponent(bookNo)}`,
      { headers: { Accept: "application/json" } }
    );
    out.byNoStatus = byNoResp.status;
    const byNoBody = await byNoResp.json().catch(() => null);
    const book = byNoBody?.data ?? null;
    out.apiBookId = book?.id ?? null;
    out.apiBookname = book?.title ?? null;
    out.apiAuthor = book?.author_name ?? null;
    out.apiCover = book?.cover_url ?? null;
    out.apiIntro = book?.synopsis ?? null;
    out.totalChapters = book?.total_chapters ?? null;

    if (!out.apiBookId) return out;

    const listResp = await fetch(`/api/v1/books/${out.apiBookId}/chapters`, {
      headers: { Accept: "application/json" },
    });
    out.listStatus = listResp.status;
    const listBody = await listResp.json().catch(() => null);
    const chapters: any[] = Array.isArray(listBody?.data)
      ? listBody.data
      : Array.isArray(listBody?.data?.items)
        ? listBody.data.items
        : [];
    out.chapterCount = chapters.length;
    out.firstChapter = chapters[0]
      ? { id: chapters[0].id, title: chapters[0].display_title ?? chapters[0].title }
      : null;
    out.lastChapter = chapters[chapters.length - 1]
      ? {
          id: chapters[chapters.length - 1].id,
          title:
            chapters[chapters.length - 1].display_title ??
            chapters[chapters.length - 1].title,
        }
      : null;
    // 目录顺序：规则直接按接口返回顺序编号
    out.ascending = chapters.every(
      (c: any, i: number) =>
        i === 0 ||
        Number(chapters[i - 1].chapter_index ?? 0) <= Number(c.chapter_index ?? 0)
    );

    if (!chapters[0]?.id) return out;

    // ── 正文接口（复刻 chapterParse） ──
    const detailResp = await fetch(`/api/v1/chapters/${chapters[0].id}`, {
      headers: { Accept: "application/json" },
    });
    out.detailStatus = detailResp.status;
    const detailBody = await detailResp.json().catch(() => null);
    const detail = detailBody?.data ?? null;
    out.canRead = detail?.can_read ?? null;
    const content: string = detail?.content ?? "";
    out.contentLength = content.length;
    out.contentParagraphs = content
      .split("\n")
      .filter((s: string) => s.trim()).length;
    out.contentHead = content.split("\n").find((s: string) => s.trim()) ?? "";
    // 站点会在正文里插零宽字符水印，规则必须剥掉
    out.hasZeroWidth = /[\u200B-\u200F\u202A-\u202F\u2060-\u2064\u206A-\u206F\uFEFF]/.test(content);

    return out;
  });

  if (!result.bookNo) {
    issues.push("无法从 URL 解析 book_no");
  }
  if (!result.bookname || String(result.bookname).length < 2) {
    issues.push(`书名异常: "${result.bookname || "(空)"}"`);
  }
  if (!result.author) {
    issues.push("作者为空（作者/分类元信息行没取到）");
  }
  if (!result.category) {
    issues.push("分类为空（说明元信息行定位错了）");
  }
  if (!result.intro || String(result.intro).length < 5) {
    issues.push(`简介异常: "${result.intro || "(空)"}"`);
  }
  if (!result.coverUrl || !String(result.coverUrl).includes("/api/v1/media/")) {
    issues.push(`封面URL异常: "${result.coverUrl || "(空)"}"`);
  }
  if (result.ssrChapterRows < 1) {
    issues.push(`书页目录行为 0: ${result.ssrChapterRows}`);
  }
  if (result.byNoStatus !== 200) {
    issues.push(`作品接口异常: HTTP ${result.byNoStatus}`);
  }
  if (result.listStatus !== 200) {
    issues.push(`目录接口异常: HTTP ${result.listStatus}`);
  }
  if (!result.chapterCount || result.chapterCount < 10) {
    issues.push(`目录章节数不足: ${result.chapterCount}`);
  }
  if (result.totalChapters && result.chapterCount < result.totalChapters) {
    issues.push(
      `目录不完整: ${result.chapterCount} < total_chapters ${result.totalChapters}`
    );
  }
  if (!result.ascending) {
    issues.push("目录未按 chapter_index 升序返回");
  }
  if (result.detailStatus !== 200) {
    issues.push(`正文接口异常: HTTP ${result.detailStatus}`);
  }
  if (!result.canRead) {
    issues.push("首章 can_read 为 false");
  }
  if (!result.contentLength || result.contentLength < 100) {
    issues.push(`正文长度异常: ${result.contentLength}`);
  }
  if (result.contentParagraphs < 3) {
    issues.push(`正文段落数不足: ${result.contentParagraphs}`);
  }
  if (result.hasZeroWidth) {
    notes.push("正文仍含零宽字符水印（规则必须剥离）");
  }
  if (result.staleSelectors?.novelTitle || result.staleSelectors?.muluList) {
    notes.push("页面上仍存在旧版 diyquge 选择器（改版可能回滚了）");
  }

  const passed = issues.length === 0;
  const details = passed
    ? `书名="${result.bookname}", 作者="${result.author}", 分类="${result.category}", ` +
      `目录=${result.chapterCount}/${result.totalChapters ?? "?"}(SSR ${result.ssrChapterRows}), ` +
      `正文=${result.contentLength}字/${result.contentParagraphs}段, ` +
      `简介="${String(result.intro).slice(0, 20)}…", ` +
      `封面="${String(result.coverUrl).slice(-40)}"` +
      (notes.length ? ` [${notes.join("; ")}]` : "")
    : issues.join("; ");

  return { passed, details };
}

// ─── 工具函数 ─────────────────────────────────────────────
function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

async function checkDevServer(): Promise<boolean> {
  // webpack.localhost is a custom domain only resolvable by browsers;
  // use localhost:11944 to reach the same dev server from Node.js.
  try {
    const resp = await fetch(DEV_PROXY_URL_LOCALHOST, { method: "HEAD" });
    return resp.ok;
  } catch {
    return false;
  }
}

/**
 * 预热：刷新 E2E profile 中 Tampermonkey 的 @require 缓存。
 *
 * 背景：dev proxy 脚本没有 @updateURL，TM 不会自动更新 @require 的
 * bundle.user.js；导航到 .user.js URL 也不会触发安装拦截。若不刷新，
 * E2E 会静默地一直运行旧代码（表现为代码修改时而生效、时而无效）。
 * 做法：在 TM options page 的存储里按资源 URL 找到 bundle 缓存条目，
 * 用 dev server 的最新内容覆盖，再 chrome.runtime.reload() 让 TM 重读。
 */
async function refreshTampermonkeyBundle(
  context: BrowserContext
): Promise<boolean> {
  const tmExtId = "dhdgffkkebhmkfjojejmpbldmpobfkfo";
  const bundleUrl = "http://webpack.localhost:11944/bundle.user.js";

  let freshProxy: string;
  let freshBundleB64: string;
  try {
    const [proxyResp, bundleResp] = await Promise.all([
      fetch(DEV_PROXY_URL_LOCALHOST),
      fetch("http://localhost:11944/bundle.user.js"),
    ]);
    if (!proxyResp.ok || !bundleResp.ok) return false;
    freshProxy = await proxyResp.text();
    freshBundleB64 = Buffer.from(
      await bundleResp.arrayBuffer()
    ).toString("base64");
  } catch {
    return false;
  }

  const page = await context.newPage();
  try {
    await page.goto(`chrome-extension://${tmExtId}/options.html`, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    await page.waitForTimeout(2500);

    const result = (await page.evaluate(
      async (payload: {
        bundleUrl: string;
        freshProxy: string;
        freshBundleB64: string;
      }) => {
        const ch = (window as any).chrome;
        const all = await ch.storage.local.get(null);

        // 通过 @source 中包含 dev server 的 bundle URL 定位代理脚本
        let uuid: string | null = null;
        for (const k of Object.keys(all)) {
          if (!k.startsWith("!extdb.@source#")) continue;
          const src = typeof all[k]?.value === "string" ? all[k].value : "";
          if (src.includes("bundle.user.js")) {
            uuid = k.split("#")[1];
            break;
          }
        }
        if (!uuid) {
          return { found: false, sourceChanged: false, bundleChanged: false };
        }

        let sourceChanged = false;
        let bundleChanged = false;

        const sourceKey = `!extdb.@source#${uuid}`;
        if (all[sourceKey] && all[sourceKey].value !== payload.freshProxy) {
          all[sourceKey].value = payload.freshProxy;
          await ch.storage.local.set({ [sourceKey]: all[sourceKey] });
          sourceChanged = true;
        }

        for (const k of Object.keys(all)) {
          if (!k.startsWith(`!extdb.@ext#${uuid}:`)) continue;
          const entry = all[k];
          if (entry?.value?.url !== payload.bundleUrl) continue;
          if (entry.value.resource?.base !== payload.freshBundleB64) {
            entry.value.resource.base = payload.freshBundleB64;
            entry.value.ts = Date.now();
            await ch.storage.local.set({ [k]: entry });
            bundleChanged = true;
          }
        }
        return { found: true, sourceChanged, bundleChanged };
      },
      { bundleUrl, freshProxy, freshBundleB64 }
    )) as { found: boolean; sourceChanged: boolean; bundleChanged: boolean };

    if (!result.found) {
      console.log(
        "  ⚠️ TM 中未找到开发版代理脚本：需先在 E2E profile 手动安装一次（见 .claude/skills/site-rule-dev）"
      );
      return false;
    }

    if (result.bundleChanged || result.sourceChanged) {
      console.log(
        `  🔄 已更新 TM 缓存 (bundle:${result.bundleChanged} source:${result.sourceChanged})，重载扩展…`
      );
      // 扩展重载会终止当前页上下文，调用本身报错属正常
      await page
        .evaluate(() => (window as any).chrome.runtime.reload())
        .catch(() => {});
      await new Promise((r) => setTimeout(r, 5000));
    } else {
      console.log("  ✅ TM 脚本缓存已是最新");
    }
    return true;
  } catch (e) {
    console.log(`  (TM 缓存刷新失败: ${String(e).slice(0, 120)})`);
    return false;
  } finally {
    await page.close().catch(() => {});
  }
}

// ─── 核心逻辑 ─────────────────────────────────────────────
async function runTests() {
  console.log("╔══════════════════════════════════════════════════╗");
  console.log("║  Tampermonkey E2E 自动化验证                     ║");
  console.log("╚══════════════════════════════════════════════════╝");
  console.log();

  // 可选：按名称子串过滤用例，如 `npx tsx test/e2e-validate.ts duread`
  const nameFilter = process.argv[2]?.toLowerCase();
  const casesToRun = nameFilter
    ? TEST_CASES.filter((tc) => tc.name.toLowerCase().includes(nameFilter))
    : TEST_CASES;
  if (nameFilter) {
    if (casesToRun.length === 0) {
      console.error(`❌ 没有匹配 "${process.argv[2]}" 的测试用例`);
      process.exit(1);
    }
    console.log(`🎯 过滤: "${process.argv[2]}" → ${casesToRun.length} 个用例`);
    console.log();
  }

  // 1. 检查 Profile 目录
  if (!fs.existsSync(PROFILE_DIR)) {
    console.error(`❌ Chrome Profile 不存在: ${PROFILE_DIR}`);
    console.error("   请先运行初始化脚本：powershell tools/dev/init-profile.ps1");
    process.exit(1);
  }
  console.log(`✅ Chrome Profile: ${PROFILE_DIR}`);

  // 2. 检查 dev server
  const devServerOk = await checkDevServer();
  if (!devServerOk) {
    console.error("❌ Dev server 未运行！");
    console.error("   请先启动：yarn dev");
    process.exit(1);
  }
  console.log("✅ Dev server 已运行");

  // 3. 准备截图目录
  ensureDir(SCREENSHOT_DIR);
  console.log(`✅ 截图目录: ${SCREENSHOT_DIR}`);
  console.log();

  // 4. 启动 Chrome（手动启动 + CDP 连接，更稳定）
  console.log("🚀 启动 Chrome（加载 Tampermonkey Profile）...");
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let chromeProcess: ReturnType<typeof spawn> | null = null;

  const CDP_PORT = Number(process.env.E2E_CDP_PORT) || 9222;

  // 查找 Chrome
  const chromePaths = [
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
  ];
  const chromeExe = chromePaths.find((p) => p && fs.existsSync(p));
  if (!chromeExe) {
    console.error("❌ 未找到 Chrome！");
    process.exit(1);
  }

  try {
    // 手动启动 Chrome，保留所有扩展
    chromeProcess = spawn(
      chromeExe,
      [
        `--user-data-dir=${PROFILE_DIR}`,
        `--remote-debugging-port=${CDP_PORT}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "about:blank",
      ],
      { detached: false, stdio: "ignore" }
    );

    // 等待 Chrome 启动并开启 CDP
    console.log("  等待 Chrome CDP 端口就绪...");
    let cdpReady = false;
    for (let i = 0; i < 20; i++) {
      try {
        const resp = await fetch(`http://localhost:${CDP_PORT}/json/version`);
        if (resp.ok) {
          cdpReady = true;
          break;
        }
      } catch {
        // 还没准备好
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    if (!cdpReady) {
      throw new Error("Chrome CDP 端口未就绪（超时 10s）");
    }

    // 通过 CDP 连接
    browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`);
    context = browser.contexts()[0] || await browser.newContext();
    console.log("✅ Chrome 已启动并连接");
    console.log();

    // 5. 运行测试用例
    let passed = 0;
    let failed = 0;

    // 预热：刷新 Tampermonkey 的 @require 缓存（否则 E2E 会静默运行旧代码）
    console.log("🔄 预热：刷新 Tampermonkey 开发版脚本缓存...");
    await refreshTampermonkeyBundle(context);
    console.log("✅ 预热完成");
    console.log();

    for (const tc of casesToRun) {
      console.log(`▶ 运行测试: ${tc.name}`);
      console.log(`  URL: ${tc.url}`);

      const page: Page = await context.newPage();
      const screenshotPath = path.join(SCREENSHOT_DIR, `${tc.name}.png`);
      let testPassed = true;

      try {
        // booktoki 等有 Cloudflare 保护的站点需要更长的加载时间
        const isCloudflareSite = tc.url.includes("booktoki");
        if (isCloudflareSite) {
          console.log("  ⚠️ Cloudflare 站点，等待验证通过...");
        }

        await page.goto(tc.url, {
          waitUntil: "domcontentloaded",
          timeout: tc.timeout || 10000,
        });

        // 对 Cloudflare 站点，先等待页面真正加载（通过 CF 验证）
        if (isCloudflareSite) {
          // 等待 Cloudflare challenge 完成
          await page.waitForFunction(
            () => !document.title.includes("Just a moment"),
            { timeout: 60000 }
          ).catch(() => {
            console.log("  ⚠️ Cloudflare 验证可能未通过，继续尝试...");
          });
          // 额外等待页面内容加载
          await page.waitForTimeout(3000);
        }

        // ─── 检查项 1: 脚本注入 ───
        if (tc.waitForSelector) {
          console.log(`  等待选择器: ${tc.waitForSelector}`);
          await page.waitForSelector(tc.waitForSelector, {
            timeout: tc.timeout || 10000,
            state: "attached",
          });
        }
        if (tc.expectScriptInjected) {
          const ndButton = await page.$("#nd-button");
          if (ndButton) {
            console.log("  ✅ [注入] 小说下载器 UI 已注入");
          } else {
            console.log("  ❌ [注入] 未检测到小说下载器 UI");
            testPassed = false;
          }
        }

        // ─── 检查项 2: 元数据验证 ───
        if (tc.validateMetadata) {
          console.log("  📋 [元数据] 验证中...");
          const metaResult = await tc.validateMetadata(page);
          if (metaResult.passed) {
            console.log(`  ✅ [元数据] ${metaResult.details}`);
          } else {
            console.log(`  ❌ [元数据] ${metaResult.details}`);
            testPassed = false;
          }
        }

        // ─── 检查项 3: 章节下载验证 ───
        if (tc.validateChapterDownload) {
          console.log("  📥 [下载] 验证中...");
          const dlResult = await tc.validateChapterDownload(page);
          if (dlResult.passed) {
            console.log(`  ✅ [下载] ${dlResult.details}`);
          } else {
            console.log(`  ❌ [下载] ${dlResult.details}`);
            testPassed = false;
          }
        }

        // 截图
        await page.screenshot({ path: screenshotPath, fullPage: true });
        console.log(`  📸 截图已保存: ${screenshotPath}`);

        if (testPassed) {
          console.log(`  ✅ PASSED`);
          passed++;
        } else {
          console.log(`  ❌ FAILED`);
          failed++;
        }
      } catch (error) {
        const errMsg = (error as Error).message;
        console.log(`  ❌ FAILED: ${errMsg.substring(0, 200)}`);

        // 诊断信息：检查页面状态
        try {
          const title = await page.title();
          const url = page.url();
          console.log(`  📋 页面标题: ${title}`);
          console.log(`  📋 实际URL: ${url}`);
          const hasNdButton = await page.$("#nd-button");
          const hasCFChallenge = await page.$("#challenge-running");
          console.log(`  📋 #nd-button 存在: ${!!hasNdButton}`);
          console.log(`  📋 CF challenge: ${!!hasCFChallenge}`);
        } catch {
          // 忽略诊断失败
        }

        // 即使失败也截图
        try {
          await page.screenshot({ path: screenshotPath, fullPage: true });
          console.log(`  📸 失败截图: ${screenshotPath}`);
        } catch {
          // 忽略截图失败
        }
        failed++;
      } finally {
        await page.close();
      }
      console.log();
    }

    // 6. 输出结果
    console.log("══════════════════════════════════════════════════");
    console.log(`总计: ${casesToRun.length} | 通过: ${passed} | 失败: ${failed}`);
    console.log("══════════════════════════════════════════════════");

    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    if (chromeProcess && !chromeProcess.killed) {
      chromeProcess.kill();
    }
  }
}

// ─── 入口 ─────────────────────────────────────────────────
runTests().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
