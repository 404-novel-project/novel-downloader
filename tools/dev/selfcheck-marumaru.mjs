/**
 * marumaru (마루마루) 规则算法自测 —— 不需要浏览器。
 *
 * 站点是 Vite SPA，规则完全走 JSON API，所以算法正确性可以在 Node 里直接验证。
 * 下面 isBodyUrl / getEpisodeApiUrl / toParagraphs / stripLeadingTitle / decodeEntities
 * 与 src/rules/special/original/marumaru.ts 保持一致，跑在 curl 抓下来的真实响应上。
 *
 * 用法：
 *   node tools/dev/selfcheck-marumaru.mjs --offline   # 只用已抓取的样本
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const SCRATCH = path.join(os.tmpdir(), "marumaru-selfcheck");

// ─── 与规则保持一致的纯逻辑 ───

function isBodyUrl(url) {
  return (
    typeof url === "string" &&
    /^https?:\/\//i.test(url) &&
    !/\/api\/v1\/reader\//.test(url)
  );
}

function getEpisodeApiUrl(episodesUrl, episodeId) {
  const replaced = episodesUrl.replace(/\/works\/\d+$/, `/episodes/${episodeId}`);
  if (replaced === episodesUrl) throw new Error(`bad episodesUrl: ${episodesUrl}`);
  return replaced;
}

const HTML_ENTITIES = {
  quot: '"',
  apos: "'",
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

function decodeEntities(text) {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (matched, entity) => HTML_ENTITIES[entity] ?? matched
  );
}

function toParagraphs(blocks) {
  const paragraphs = [];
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

function stripLeadingTitle(paragraphs, episodeNumber) {
  const out = paragraphs.slice();
  const first = out[0];
  if (!first || episodeNumber === null || first.length > 100) return out;
  const matched = first.match(/^#?\s*(\d+)\s*[.화회]\s+\S/);
  if (matched && Number(matched[1]) === episodeNumber) out.shift();
  return out;
}

// ─── 断言 ───

let failures = 0;
function check(label, cond, extra = "") {
  if (!cond) failures++;
  console.log(`  ${cond ? "✅" : "❌"} ${label}${extra ? " — " + extra : ""}`);
}

const CASES = [
  { workId: "48581", expectAuthor: null, label: "나 혼자만 솔플러（作者为 null）" },
  { workId: "24754", expectAuthor: "몽쉐르", label: "전능의 뇌를 얻었다（119 章正文内联在 body）" },
  { workId: "51666", expectAuthor: null, label: "최면을 잘못 걸었다.（adult，1174 话全 CDN）" },
];

for (const c of CASES) {
  console.log(`\n=== work ${c.workId} — ${c.label} ===`);
  const dir = path.join(SCRATCH, c.workId);
  const workData = JSON.parse(fs.readFileSync(path.join(dir, "work.json"), "utf8"));
  const work = workData.work ?? {};

  check("书名非空", typeof work.title === "string" && work.title.length > 0, work.title);
  check("作者与预期一致", (work.author ?? null) === c.expectAuthor, `got=${JSON.stringify(work.author)}`);
  check("封面URL是 CDN", /storagewebtoon/.test(work.coverUrl ?? ""), work.coverUrl);
  check("简介长度>5", (workData.synopsis ?? "").length > 5, workData.synopsis);
  check("genres 可切出 tags", decodeEntities(work.genres ?? "").split(",").filter((t) => t.trim()).length > 0);
  check("episodesUrl 含 /api/v1/reader/", /\/api\/v1\/reader\//.test(workData.episodesUrl ?? ""), workData.episodesUrl);

  const episodes = (JSON.parse(fs.readFileSync(path.join(dir, "episodes.json"), "utf8")).episodes ?? [])
    .slice()
    .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  check("章节数 > 100", episodes.length > 100, `count=${episodes.length}`);
  const numbers = episodes.map((e) => Number(e.number) || 0);
  check("按 number 升序后严格有序", numbers.every((n, i) => i === 0 || numbers[i - 1] < n), `${numbers[0]}..${numbers[numbers.length - 1]}`);
  check("话数无重复", numbers.length === new Set(numbers).size);

  // 分类：CDN 快路 / 需要问单章接口 / 构建目录时就直接跳过
  const cdn = episodes.filter((e) => isBodyUrl(e.embed_url));
  const apiHosted = episodes.filter((e) => !isBodyUrl(e.embed_url));
  const apiReady = apiHosted.filter((e) => e.ready !== false);
  const preSkipped = apiHosted.filter((e) => e.ready === false);
  check("有可下载章节", cdn.length + apiReady.length > 0, `cdn=${cdn.length}, apiReady=${apiReady.length}, 预跳过=${preSkipped.length}`);
  check("单章地址可推导", episodes.every((e) => Number.isInteger(e.id) && e.id > 0) && getEpisodeApiUrl(workData.episodesUrl, episodes[0].id).endsWith(`/episodes/${episodes[0].id}`));
  // 预跳过的信号必须可靠：ready===false 的章节 reader 接口必须既无 body 也无 CDN 地址
  const preSkipSamples = preSkipped.slice(0, 2);
  for (const ep of preSkipSamples) {
    const file = path.join(dir, `episode-${ep.id}.json`);
    if (!fs.existsSync(file)) {
      check(`预跳过样本存在 (${ep.number}화)`, false, file);
      continue;
    }
    const item = JSON.parse(fs.readFileSync(file, "utf8")).item ?? {};
    const empty = !(Array.isArray(item.body) && item.body.length > 0) && !isBodyUrl(item.embed_url);
    check(`${ep.number}화 ready===false → 预跳过成立（reader 接口无正文）`, empty);
  }

  // 逐章跑一遍 chapterParse 的取正文逻辑
  const sample = [
    ...cdn.slice(0, 3),
    ...cdn.slice(-1),
    ...apiReady.slice(0, 3),
    ...apiReady.slice(-1),
  ].filter(Boolean);

  let parsed = 0;
  let aborted = 0;
  for (const ep of sample) {
    const epNum = ep.number ?? null;
    let blocks = null;
    let source = "";
    if (isBodyUrl(ep.embed_url)) {
      const file = path.join(dir, `body-${ep.id}.txt`);
      if (!fs.existsSync(file)) {
        check(`CDN 样本存在 (${epNum}화)`, false, file);
        continue;
      }
      blocks = [{ text: fs.readFileSync(file, "utf8") }];
      source = "cdn";
    } else {
      const file = path.join(dir, `episode-${ep.id}.json`);
      if (!fs.existsSync(file)) {
        check(`单章样本存在 (${epNum}화)`, false, file);
        continue;
      }
      const item = JSON.parse(fs.readFileSync(file, "utf8")).item ?? {};
      if (Array.isArray(item.body) && item.body.length > 0) {
        blocks = item.body;
        source = "api:body";
      } else if (isBodyUrl(item.embed_url)) {
        const bf = path.join(dir, `body-${ep.id}.txt`);
        if (!fs.existsSync(bf)) {
          check(`CDN 样本存在 (${epNum}화)`, false, bf);
          continue;
        }
        blocks = [{ text: fs.readFileSync(bf, "utf8") }];
        source = "api:embed";
      }
    }

    if (!blocks) {
      aborted++;
      check(`${epNum}화 无正文 → 走跳过（ready=${ep.ready}）`, ep.ready !== true);
      continue;
    }

    const paragraphs = toParagraphs(blocks);
    const cleaned = stripLeadingTitle(paragraphs, epNum);
    parsed++;
    check(
      `正文解析 ${epNum}화「${(ep.title ?? "").slice(0, 20)}」[${source}]`,
      cleaned.length >= 3,
      `段落 ${paragraphs.length}→${cleaned.length}`
    );
    check(
      `  首段已非标题行`,
      !(cleaned[0] && /^#?\s*\d+\s*[.화회]\s+\S/.test(cleaned[0]) && Number(cleaned[0].match(/^#?\s*(\d+)/)[1]) === epNum),
      `首段="${(cleaned[0] ?? "").slice(0, 34)}"`
    );
    const joined = cleaned.join("\n");
    check("  无残留 CR / BOM", !joined.includes("\r") && !joined.startsWith("\uFEFF"));
    check("  无未解码的 &quot;/&apos;", !/&(quot|apos|amp|lt|gt);/.test(joined));
    check("  无空段落", cleaned.every((p) => p.length > 0));
  }
  check(`本作品解析出 ${parsed} 章正文`, parsed >= 3 && parsed === sample.length, `parsed=${parsed}, aborted=${aborted}`);
}

console.log(`\n${failures === 0 ? "✅ 全部通过" : `❌ ${failures} 项失败`}`);
process.exit(failures === 0 ? 0 : 1);
