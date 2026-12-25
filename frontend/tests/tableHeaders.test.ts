import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

/* Design.md, "Tables": glass.css owns how a table header looks. Everything else may only set width, side padding and alignment. */
const src = new URL("../src/", import.meta.url);
const files = (ext: string) => (readdirSync(src, { recursive: true }) as string[])
  .filter((name) => name.endsWith(ext)).map((name) => ({ name, text: readFileSync(new URL(name, src), "utf8") }));

test("only glass.css styles table headers", () => {
  const themed = /(^|[;{\s])(font|font-size|font-weight|letter-spacing|text-transform|color|background|background-color|position|padding-block)\s*:/;
  const strays = files(".css").filter(({ name }) => !name.endsWith("design/glass.css")).flatMap(({ name, text }) =>
    [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      // Row headers, totals and the sort button's own layout are not column headers.
      .filter(([, selector, body]) => /\bth\b/.test(selector) && !/tbody|tfoot|button|\.sort|data-density/.test(selector) && themed.test(body))
      .map(([, selector]) => `${name}: ${selector.trim()}`));
  assert.deepEqual(strays, []);
});

test("every header cell has a scope and a name", () => {
  const bad = files(".tsx").flatMap(({ name, text }) => [...text.matchAll(/<th(?=[\s>/])[^>]*>/g)]
    .filter(([tag]) => !tag.includes("scope=") || (tag.endsWith("/>") && !tag.includes("aria-label")))
    .map(([tag]) => `${name}: ${tag}`));
  assert.deepEqual(bad, []);
});
