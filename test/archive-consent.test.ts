import assert from "node:assert/strict";
import test from "node:test";

(globalThis as any).GM_info = {};
const { getCustomEnableSaveToArchiveOrg } = await import("../src/setting");

function stubStoredValue(value: string | undefined) {
  const deleted: string[] = [];
  (globalThis as any).GM_getValue = async () => value;
  (globalThis as any).GM_deleteValue = async (key: string) => {
    deleted.push(key);
  };
  return deleted;
}

for (const [stored, expected] of [
  ["true", true],
  ["false", false],
] as const) {
  test(`archive consent accepts the stored boolean ${stored}`, async () => {
    const deleted = stubStoredValue(stored);
    assert.equal(await getCustomEnableSaveToArchiveOrg(), expected);
    assert.deepEqual(deleted, []);
  });
}

for (const stored of ['"false"', '"true"', "{}", "null", "1", "not-json"]) {
  test(`archive consent rejects non-boolean stored value ${stored}`, async () => {
    const deleted = stubStoredValue(stored);
    assert.equal(await getCustomEnableSaveToArchiveOrg(), false);
    assert.deepEqual(deleted, ["novel-downloader-enableSaveToArchiveOrg"]);
  });
}

test("archive consent disclosure includes detail and directory URLs", async () => {
  stubStoredValue(undefined);
  let disclosure = "";
  let storedValue = "";
  (globalThis as any).confirm = (message: string) => {
    disclosure = message;
    return false;
  };
  (globalThis as any).GM_setValue = async (_key: string, value: string) => {
    storedValue = value;
  };

  assert.equal(await getCustomEnableSaveToArchiveOrg(), false);
  assert.equal(storedValue, "false");
  assert.match(
    disclosure,
    /IP地址、User-Agent、Referer、当前书籍详情页URL、当前书籍目录页URL/,
  );
});
