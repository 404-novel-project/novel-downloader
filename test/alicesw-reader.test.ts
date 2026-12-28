import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { chromium, type Browser } from "playwright";

import { readAliceSwBookInfo } from "../src/rules/onePageWithMultiIndexPage/original/aliceswBook";
import { mkSaveFileNameBase } from "../src/save/misc";
import {
  readAliceSwChapter,
  resolveAliceSwChapterApi,
} from "../src/rules/onePageWithMultiIndexPage/original/aliceswReader";

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => browser.close());

async function bookPage(t: TestContext, bookNo = "123") {
  const page = await browser.newPage();
  const requests: string[] = [];
  await page.route("**/*", (route) => {
    requests.push(new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: "text/html", body: "<body></body>" });
  });
  await page.goto(`https://www.alicesw.com/books/${bookNo}`);
  t.after(async () => {
    await page.close();
    assert.deepEqual(requests, [`/books/${bookNo}`]);
  });
  return page;
}

test("书页缺少题名和作者时用当前作品详情补全文件名", async (t) => {
  const bookNo = "723335";
  const page = await bookPage(t, bookNo);
  const loadDetail = await page.evaluateHandle(() => async () => ({
    book_no: 723335,
    title: "测试作品",
    author: { pen_name: "笔名" },
  }));
  const info = await page.evaluate(readAliceSwBookInfo, { bookNo, loadDetail });
  assert.deepEqual(info, { bookname: "测试作品", author: "笔名" });
  assert.equal(
    mkSaveFileNameBase(info.author, info.bookname),
    "[笔名]测试作品",
  );
});

test("书名和作者已加载时不重复请求作品详情", async (t) => {
  const page = await bookPage(t);
  await page.setContent(`
    <link rel="canonical" href="https://www.alicesw.com/books/123">
    <h1 class="page_title__a">书页标题</h1>
    <div class="page_credit__b"><span>作者</span><a>书页作者</a></div>`);
  const loadDetail = await page.evaluateHandle(() => async () => {
    throw new Error("书页信息已完整");
  });
  const info = await page.evaluate(readAliceSwBookInfo, {
    bookNo: "123",
    loadDetail,
  });
  assert.deepEqual(info, { bookname: "书页标题", author: "书页作者" });
});

test("切换书页时忽略仍指向上一本书的页面信息", async (t) => {
  const page = await bookPage(t);
  await page.setContent(`
    <link rel="canonical" href="https://www.alicesw.com/books/456">
    <h1 class="page_title__x">旧书名</h1>
    <div class="page_credit__z"><span>作者</span><a>旧作者</a></div>`);
  const info = await page.evaluate(readAliceSwBookInfo, { bookNo: "123" });
  assert.deepEqual(info, { bookname: "爱丽丝书屋-123", author: "" });
});

test("空书名、占位标题和其他作品的详情不能生成 txt.txt 或错误书名", async (t) => {
  const page = await bookPage(t);
  const loadDetail = await page.evaluateHandle(() => async () => ({
    book_no: 456,
    title: "其他作品",
  }));
  for (const title of ["", "text", "txt.txt"]) {
    await page.setContent(`<h1 class="page_title__a">${title}</h1>`);
    const info = await page.evaluate(readAliceSwBookInfo, {
      bookNo: "123",
      loadDetail,
    });
    assert.equal(
      mkSaveFileNameBase(info.author, info.bookname),
      "爱丽丝书屋-123",
    );
  }
});

test("只解析一次书页客户端，连续读取两章不加载阅读页或调用写操作", async (t) => {
  const page = await bookPage(t);
  // 随构建变化的模块 ID 和导出名不参与匹配。
  await page.addScriptTag({
    content: `
      window.calls = [];
      const http = {
        async get(path) {
          calls.push(path);
          const chapter_no = Number(path.split("/").at(-1));
          return {can_read: true, chapter_no, content: "正文" + chapter_no};
        }
      };
      const client = {
        async read(n) {
          const data = await http.get("/chapters/".concat(n));
          return data.can_read ? data : { ...data, content: "" };
        },
        async unlock(n) {
          calls.push("写操作");
          return http.post("/chapters/".concat(n, "/unlock"));
        }
      };
      window.webpackChunk_N_E = [[[1], {91: () => ["/books/by-no/", "/chapters/"]}]];
      webpackChunk_N_E.push = ([, , init]) => init(id => {
        calls.push("load:" + id);
        return client;
      });
    `,
  });
  const api = await page.evaluateHandle(resolveAliceSwChapterApi);
  for (const no of [85784945, 91234567]) {
    const result = await page.evaluate(readAliceSwChapter, {
      url: "/read/" + no,
      api,
    });
    assert.deepEqual(result, { paragraphs: ["正文" + no] });
  }
  assert.deepEqual(await page.evaluate("window.calls"), [
    "load:91",
    "/chapters/85784945",
    "/chapters/91234567",
  ]);
});

test("站点模块缺失或候选不唯一时不尝试其他请求", async (t) => {
  const page = await bookPage(t);
  assert.equal(await page.evaluate(resolveAliceSwChapterApi), null);
  await page.addScriptTag({
    content: `
      const moduleFactory = () => ["/books/by-no/", "/chapters/"];
      window.webpackChunk_N_E = [[[1], {5: moduleFactory, 6: moduleFactory}]];
      webpackChunk_N_E.push = () => { throw Error("不应加载候选模块"); };
    `,
  });
  const api = await page.evaluateHandle(resolveAliceSwChapterApi);
  const result = await page.evaluate(readAliceSwChapter, {
    url: "/read/42",
    api,
  });
  assert.ok("unavailable" in result && result.stop);
});

test("同一函数既获取正文又写入章节时不调用", async (t) => {
  const page = await bookPage(t);
  await page.addScriptTag({
    content: `
      window.webpackChunk_N_E = [[[1], {12: () => ["/books/by-no/", "/chapters/"]}]];
      webpackChunk_N_E.push = ([, , init]) => init(() => ({
        async mixed(n) {
          const chapter = await http.get("/chapters/".concat(n));
          if (!chapter.can_read) await http.post("/chapters/".concat(n,"/unlock"));
          return chapter.content;
        }
      }));
    `,
  });
  const api = await page.evaluateHandle(resolveAliceSwChapterApi);
  assert.equal(await api.evaluate((method) => method === null), true);
});

test("保留纯文本和富文本的换行，清理零宽字符和非正文节点", async (t) => {
  const page = await bookPage(t);
  for (const [content, expected] of [
    ["甲\u200b乙\r\n丙 & <丁>", ["甲乙", "丙 & <丁>"]],
    ["开头<div>第二段</div>末段", ["开头", "第二段", "末段"]],
    [
      "<p>甲<strong>乙</strong></p><p>丙<br>丁 &amp; 戊</p><script>bad()</script>",
      ["甲乙", "丙", "丁 & 戊"],
    ],
  ] as const) {
    const api = await page.evaluateHandle(
      (text) => async () => ({
        can_read: true,
        content: text,
      }),
      content,
    );
    const result = await page.evaluate(readAliceSwChapter, {
      url: "/read/42",
      api,
    });
    assert.deepEqual(result, { paragraphs: expected });
  }
});

test("未解锁章节不保存试读，编号不符、缺少权限字段或空正文均不能记为成功", async (t) => {
  const page = await bookPage(t);
  const url = "/read/42";
  const locked = await page.evaluateHandle(() => async () => ({
    can_read: false,
    content: "试读",
  }));
  const result = await page.evaluate(readAliceSwChapter, { url, api: locked });
  assert.ok("unavailable" in result && !result.stop);
  for (const [body, message] of [
    [{ can_read: true, content: "另一章", chapter_no: 43 }, /编号/],
    [{ content: "不确定" }, /格式/],
    [{ can_read: true, content: " \u200b " }, /为空/],
  ] as const) {
    const api = await page.evaluateHandle((detail) => async () => detail, body);
    await assert.rejects(
      page.evaluate(readAliceSwChapter, { url, api }),
      message,
    );
  }
});

test("站点拒绝、限流与年龄确认时停止，临时错误及超时不泄露原始异常", async (t) => {
  const page = await bookPage(t);
  const url = "/read/42";
  for (const status of [401, 403, 429, 503]) {
    const api = await page.evaluateHandle(
      (s) => async () => {
        throw { response: { status: s }, message: "private-data" };
      },
      status,
    );
    if (status === 503) {
      await assert.rejects(
        page.evaluate(readAliceSwChapter, { url, api }),
        (err: Error) =>
          /请求失败/.test(err.message) && !err.message.includes("private-data"),
      );
    } else {
      const result = await page.evaluate(readAliceSwChapter, { url, api });
      assert.ok(
        "unavailable" in result &&
          result.stop &&
          !result.unavailable.includes("private-data"),
      );
    }
  }
  const api = await page.evaluateHandle(
    () => () => new Promise<never>(() => {}),
  );
  await assert.rejects(
    page.evaluate(readAliceSwChapter, { url, api, timeoutMs: 50 }),
    /超时/,
  );
  await page.setContent(
    '<div class="AdultNotice_dialog__stub">请确认年龄</div>',
  );
  const blocked = await page.evaluate(readAliceSwChapter, {
    url,
    api,
    timeoutMs: 50,
  });
  assert.ok("unavailable" in blocked && blocked.stop);
});
