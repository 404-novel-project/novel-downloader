import assert from "node:assert/strict";
import test from "node:test";

import {
    fetchFanqieChapterContent,
    getFanqieLoginState,
    getFanqieVipChapterContent,
    parseFanqieChapterResponse,
    type FanqieChapterRequest,
} from "../src/rules/special/original/fanqieApi";

test("parses the fanqietc plain-text response", () => {
    const response = JSON.stringify({
        data: { content: "第一段\n第二段" },
    });

    assert.equal(parseFanqieChapterResponse(response), "第一段\n第二段");
});

test("parses the biek.top HTML response", () => {
    const response = JSON.stringify({
        code: 0,
        content: "<p>第一段</p><p>第二段</p>",
    });

    assert.equal(
        parseFanqieChapterResponse(response),
        "<p>第一段</p><p>第二段</p>"
    );
});

test("rejects paid, empty, and error responses", () => {
    assert.equal(
        parseFanqieChapterResponse(
            JSON.stringify({ data: { content: "试读", need_pay: true } })
        ),
        null
    );
    assert.equal(
        parseFanqieChapterResponse(JSON.stringify({ data: { content: "" } })),
        null
    );
    assert.equal(
        parseFanqieChapterResponse(
            JSON.stringify({ code: -1, message: "未知的 action" })
        ),
        null
    );
});

test("falls back to the second source when the first request fails", async () => {
    const requests: string[] = [];
    const request: FanqieChapterRequest = async ({ url }) => {
        requests.push(url);
        if (url.includes("fanqietc")) {
            throw new Error("HTTP 502");
        }
        return JSON.stringify({ code: 0, content: "<p>正文</p>" });
    };

    const result = await fetchFanqieChapterContent(
        "7290485058534965760",
        request
    );

    assert.deepEqual(result, { content: "<p>正文</p>", source: "biek" });
    assert.equal(requests.length, 2);
    assert.match(requests[0], /fanqietc/);
    assert.match(requests[1], /biek\.top/);
});

test("stops after the first source returns usable content", async () => {
    let calls = 0;
    const request: FanqieChapterRequest = async () => {
        calls++;
        return JSON.stringify({ data: { content: "正文" } });
    };

    const result = await fetchFanqieChapterContent(
        "7290485058534965760",
        request
    );

    assert.deepEqual(result, { content: "正文", source: "fanqietc" });
    assert.equal(calls, 1);
});

test("returns VIP content and source for a valid chapter URL", async () => {
    const request: FanqieChapterRequest = async () =>
        JSON.stringify({ data: { content: "正文" } });

    const result = await getFanqieVipChapterContent(
        "https://fanqienovel.com/reader/7290485058534965760",
        request
    );

    assert.deepEqual(result, { content: "正文", source: "fanqietc" });
});

test("rejects without requesting when the chapter URL is invalid", async () => {
    let called = false;
    const request: FanqieChapterRequest = async () => {
        called = true;
        return JSON.stringify({ data: { content: "正文" } });
    };

    await assert.rejects(
        getFanqieVipChapterContent(
            "https://fanqienovel.com/page/7290485058534965760",
            request
        ),
        /章节 ID/
    );
    assert.equal(called, false);
});

test("rejects after every API source fails instead of returning placeholder content", async () => {
    const request: FanqieChapterRequest = async () => {
        throw new Error("HTTP 502");
    };

    await assert.rejects(
        getFanqieVipChapterContent(
            "https://fanqienovel.com/reader/7290485058534965760",
            request
        ),
        /第三方 API 获取章节内容失败/
    );
});

test("reads the Fanqie login state from the page initial state", () => {
    assert.equal(
        getFanqieLoginState({
            common: { hasAuthentication: false, id: "" },
        }),
        false
    );
    assert.equal(
        getFanqieLoginState({
            common: { hasAuthentication: true, id: "123" },
        }),
        true
    );
    assert.equal(getFanqieLoginState(undefined), null);
});
