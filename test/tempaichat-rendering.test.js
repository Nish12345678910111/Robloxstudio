import test from "node:test";
import assert from "node:assert/strict";
import { parseFencedBlocks } from "../cloudflare-pages/src/shared/tempaichat-markdown.js";

test("fenced code is split into copyable language-labelled blocks without losing surrounding prose", () => {
  assert.deepEqual(parseFencedBlocks("Here is the script:\n```lua\nprint('hello')\n```\nThat is all."), [
    { type: "text", text: "Here is the script:" },
    { type: "code", language: "lua", text: "print('hello')" },
    { type: "text", text: "That is all." },
  ]);
});

test("open streaming code fences and tildes remain visible as code until the response completes", () => {
  assert.deepEqual(parseFencedBlocks("```js\nconst x = 1;"), [
    { type: "code", language: "js", text: "const x = 1;" },
  ]);
  assert.deepEqual(parseFencedBlocks("~~~python\nprint(2)\n~~~"), [
    { type: "code", language: "python", text: "print(2)" },
  ]);
});
