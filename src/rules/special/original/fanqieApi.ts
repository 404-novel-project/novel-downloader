export interface FanqieChapterRequestDetails {
    url: string;
    headers?: Record<string, string>;
    timeout: number;
}

export type FanqieChapterRequest = (
    details: FanqieChapterRequestDetails
) => Promise<string>;

interface FanqieChapterApiSource {
    name: string;
    buildUrl: (chapterId: string) => string;
    headers?: Record<string, string>;
    timeout: number;
}

const FANQIE_CHAPTER_API_SOURCES: FanqieChapterApiSource[] = [
    {
        name: "rain",
        buildUrl: (chapterId) =>
            `https://v3.rain.ink/fanqie/?apikey=b35a409d7459828256baac070dd0a133ab501d8b1ff546c5a2802321194d3b5c&type=4&itemid=${encodeURIComponent(chapterId)}`,
        headers: {
            Referer: "https://v3.rain.ink/",
        },
        timeout: 15000,
    },
    {
        name: "gofq",
        buildUrl: (chapterId) =>
            `https://gofq.52dns.cc/content?item_id=${encodeURIComponent(chapterId)}`,
        headers: {
            Referer: "https://gofq.52dns.cc/",
        },
        timeout: 15000,
    },
];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseFanqieChapterResponse(response: string): string | null {
    let payload: unknown;
    try {
        payload = JSON.parse(response);
    } catch {
        return null;
    }

    if (!isRecord(payload)) {
        return null;
    }

    const code = payload.code;
    if (
        code !== undefined &&
        code !== null &&
        String(code) !== "0" &&
        String(code) !== "200"
    ) {
        return null;
    }

    const data = isRecord(payload.data) ? payload.data : payload;
    if (
        data.need_pay === true ||
        data.need_pay === 1 ||
        data.need_pay === "true"
    ) {
        return null;
    }

    const content = data.content;
    if (typeof content !== "string" || !content.trim()) {
        return null;
    }

    const cleanedContent = content
        .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, "")
        .trim();
    if (!cleanedContent) {
        return null;
    }

    const text = cleanedContent
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .trim();
    if (!text) {
        return null;
    }

    const errorMarkers = [
        "你没有购买SVIP",
        "请登录后阅读",
        "登录后阅读",
        "购买本章",
        "订阅本章",
        "内容不存在",
        "章节不存在",
        "获取章节内容失败",
        "未知的 action",
    ];
    if (errorMarkers.some((marker) => text.includes(marker))) {
        return null;
    }

    return cleanedContent;
}

export async function fetchFanqieChapterContent(
    chapterId: string,
    request: FanqieChapterRequest
): Promise<{ content: string; source: string } | null> {
    if (!/^\d{15,20}$/.test(chapterId)) {
        return null;
    }

    for (const source of FANQIE_CHAPTER_API_SOURCES) {
        try {
            const response = await request({
                url: source.buildUrl(chapterId),
                headers: source.headers,
                timeout: source.timeout,
            });
            const content = parseFanqieChapterResponse(response);
            if (content) {
                return { content, source: source.name };
            }
        } catch {
            // Try the next independent source.
        }
    }

    return null;
}

export async function getFanqieVipChapterContent(
    chapterUrl: string,
    request: FanqieChapterRequest
): Promise<{ content: string; source: string }> {
    const chapterId = chapterUrl.match(/\/reader\/(\d{15,20})(?:[/?#]|$)/)?.[1];
    if (!chapterId) {
        throw new Error("无法从章节地址中解析章节 ID");
    }

    const result = await fetchFanqieChapterContent(chapterId, request);
    if (!result) {
        throw new Error("第三方 API 获取章节内容失败");
    }

    return result;
}

export function getFanqieLoginState(state: unknown): boolean | null {
    if (!isRecord(state) || !isRecord(state.common)) {
        return null;
    }

    const common = state.common;
    if (typeof common.hasAuthentication === "boolean") {
        return common.hasAuthentication;
    }
    if (typeof common.id === "string") {
        return common.id.trim().length > 0;
    }
    return null;
}
