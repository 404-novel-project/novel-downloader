import assert from "node:assert/strict";
import test from "node:test";

import {
    extractQidianContentText,
    findQidianFockScriptUrls,
    getQidianMobileChapterUrl,
    isQidianMobileContentEncrypted,
    isQidianMobileContentUsable,
    parseQidianFkp,
    parseQidianMobileChapterState,
    QIDIAN_FOCK_SCRIPT_URL,
} from "../src/rules/special/original/qidianMobile";

function makePageHtml(options: {
    chapterInfo: Record<string, unknown>;
    userGuid?: number | string;
    isLogin?: number | boolean;
    mainHtml?: string;
}) {
    const state = {
        pageContext: {
            pageProps: {
                pageData: {
                    chapterInfo: options.chapterInfo,
                    user: { guid: options.userGuid ?? 0 },
                    isLogin: options.isLogin ?? 0,
                },
            },
        },
    };
    return `<!DOCTYPE html><html><body><main id="c-767738678" data-v-f233f990>${options.mainHtml ?? ""}</main><script id="vite-plugin-ssr_pageContext" type="application/json">${JSON.stringify(state)}</script></body></html>`;
}

test("converts desktop chapter URLs to mobile chapter URLs", () => {
    assert.equal(
        getQidianMobileChapterUrl(
            "https://www.qidian.com/chapter/1037745390/767738678/"
        ),
        "https://m.qidian.com/chapter/1037745390/767738678/"
    );
    assert.equal(
        getQidianMobileChapterUrl(
            "https://m.qidian.com/chapter/1037745390/767738678/"
        ),
        "https://m.qidian.com/chapter/1037745390/767738678/"
    );
    assert.equal(
        getQidianMobileChapterUrl("https://www.qidian.com/book/1037745390/"),
        null
    );
});

test("parses chapter info from the mobile SSR state script", () => {
    const html = makePageHtml({
        chapterInfo: {
            chapterId: 767738678,
            chapterName: "第九十七章 江大郎",
            content: "9XoUxx==",
            fkp: "ZmFr",
            fEnS: 1,
            isBuy: 1,
            vipStatus: 1,
            limitFree: 0,
        },
        userGuid: 120477153187,
        isLogin: 1,
        mainHtml: "",
    });

    const state = parseQidianMobileChapterState(html);
    assert.ok(state);
    assert.equal(state.chapterInfo.chapterId, 767738678);
    assert.equal(state.chapterInfo.chapterName, "第九十七章 江大郎");
    assert.equal(state.chapterInfo.fEnS, 1);
    assert.equal(state.userGuid, "120477153187");
    assert.equal(state.isLogin, true);
    assert.equal(state.mainHtml, "");
});

test("falls back to SSR main HTML when the state script has no chapter info", () => {
    const html =
        '<html><body><main id="c-762734738"><p>第一段</p><p>第二段</p></main></body></html>';

    const state = parseQidianMobileChapterState(html);
    assert.ok(state);
    assert.equal(state.chapterInfo.content, "<p>第一段</p><p>第二段</p>");
    assert.equal(state.mainHtml, "<p>第一段</p><p>第二段</p>");
});

test("returns null when neither state nor main content exists", () => {
    assert.equal(parseQidianMobileChapterState("<html><body>empty</body></html>"), null);
});

test("accepts free, purchased and limited-free content but rejects previews", () => {
    assert.equal(
        isQidianMobileContentUsable({
            content: "<p>正文</p>",
            vipStatus: 0,
            isBuy: 0,
        }),
        true
    );
    assert.equal(
        isQidianMobileContentUsable({
            content: "9XoUxx==",
            vipStatus: 1,
            isBuy: 1,
        }),
        true
    );
    assert.equal(
        isQidianMobileContentUsable({
            content: "9XoUxx==",
            vipStatus: 1,
            isBuy: 0,
            limitFree: 1,
        }),
        true
    );
    assert.equal(
        isQidianMobileContentUsable({
            content: "<p>试读...</p>",
            vipStatus: 1,
            isBuy: 0,
            fEnS: 0,
        }),
        false
    );
    assert.equal(isQidianMobileContentUsable({ content: "" }), false);
});

test("detects encrypted payloads by content shape", () => {
    assert.equal(
        isQidianMobileContentEncrypted({
            content: "<p>正文</p>",
            fEnS: 0,
        }),
        false
    );
    assert.equal(
        isQidianMobileContentEncrypted({
            content: "9XoUxzuDpCNgihlX",
            fEnS: 1,
        }),
        true
    );
    assert.equal(isQidianMobileContentEncrypted({ content: "" }), false);
});

test("decodes the Fock key pool descriptor without eval", () => {
    const fkp = Buffer.from(
        'window.onkeyfocus("/SIjIqRWi+abc=", 1635757421)',
        "utf8"
    ).toString("base64");

    assert.deepEqual(parseQidianFkp(fkp), {
        key: "/SIjIqRWi+abc=",
        version: "1635757421",
    });
    assert.equal(parseQidianFkp("not-base64!"), null);
    assert.equal(parseQidianFkp(""), null);
});

test("extracts Fock script URLs from mobile page preload links", () => {
    const html = `<html><head>
        <link rel="preload" as="script" href="https://cdn.example.com/fock.js">
        <link rel="preload" as="script" href="https://cdn.example.com/other.js">
        <link rel="stylesheet" href="https://cdn.example.com/style.css">
      </head></html>`;

    assert.deepEqual(findQidianFockScriptUrls(html), [
        "https://cdn.example.com/fock.js",
        "https://cdn.example.com/other.js",
    ]);
    assert.deepEqual(findQidianFockScriptUrls("<html></html>"), [
        QIDIAN_FOCK_SCRIPT_URL,
    ]);
});

test("strips mobile chapter HTML for content sanity checks", () => {
    assert.equal(
        extractQidianContentText("<p>第一段</p><p>第二段&nbsp;结尾</p>"),
        "第一段\n第二段 结尾"
    );
});
