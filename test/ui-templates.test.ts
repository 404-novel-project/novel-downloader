import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { compile, type CompilerError } from "@vue/compiler-dom";

const { minify } = createRequire(import.meta.url)("html-minifier-terser") as {
  minify(source: string, options: { removeComments: boolean }): Promise<string>;
};

const templates = [
  "button.html",
  "ChapterList.html",
  "DownloadPanel.html",
  "FilterTab.html",
  "setting.html",
  "TestUI.html",
];

for (const template of templates) {
  test(`${template} compiles after production HTML minification`, async () => {
    const source = await minify(
      readFileSync(new URL(`../src/ui/${template}`, import.meta.url), "utf8"),
      { removeComments: false },
    );
    const errors: CompilerError[] = [];
    compile(source, {
      isCustomElement: (tag) => tag.startsWith("mdui-"),
      onError: (error) => errors.push(error),
    });
    assert.deepEqual(
      errors.map((error) => ({
        code: error.code,
        message: error.message,
        start: error.loc?.start,
      })),
      [],
    );
  });
}
