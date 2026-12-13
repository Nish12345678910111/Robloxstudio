import test from "node:test";
import assert from "node:assert/strict";
import { runNishAIClientTool, safeVirtualPath, validateJsonSchemaSubset } from "../cloudflare-pages/src/shared/nish-ai-virtual-tools.js";
import { EXTRA_BROWSER_TOOL_IDS, EXTRA_BROWSER_TOOLS, sanitizeClientToolArguments } from "../cloudflare-pages/src/shared/nish-ai-browser-tools.js";

const mapFiles = files => Object.fromEntries(files.map(file => [file.filename, file.content]));

test("virtual CLI adds and lists browser files, and reads only named workspace paths", async () => {
  let savedFiles = [];
  const added = await runNishAIClientTool("run_virtual_cli", {
    command: "ls",
    files: JSON.stringify({ "src/main.lua": "print('hello')", "README.md": "A browser-only project." }),
  }, { saveWorkspace: async files => { savedFiles = files; } });
  assert.match(added.content, /README\.md/);
  assert.match(added.content, /src\//);
  assert.equal(savedFiles.length, 2);

  const read = await runNishAIClientTool("run_virtual_cli", { command: "cat", path: "src/main.lua" }, { workspaceFiles: savedFiles });
  assert.match(read.content, /print\('hello'\)/);
  const grep = await runNishAIClientTool("run_virtual_cli", { command: "grep hello", query: "hello" }, { workspaceFiles: savedFiles });
  assert.match(grep.content, /src\/main\.lua:print\('hello'\)/);
  const missing = await runNishAIClientTool("run_virtual_cli", { command: "cat", path: "missing.txt" }, { workspaceFiles: savedFiles });
  assert.equal(missing.ok, false);
  assert.match(missing.content, /not found/);
  const chained = await runNishAIClientTool("run_virtual_cli", { command: "ls; cat README.md" }, { workspaceFiles: savedFiles });
  assert.notEqual(chained.ok, false);
  assert.match(chained.content, /A browser-only project/);
});

test("path aliases resolve nested text and binary artifacts for CLI, sandbox, read, and verify", async () => {
  const workspaceFiles = [
    { filename: "js_project/index.js", content: "console.log('saved')" },
    { filename: "preview.png", content: "base64:iVBORw0KGgo=" },
  ];
  let sandboxInput;
  const script = await runNishAIClientTool("run_virtual_cli", {
    command: "node -e \"console.log(require('fs').readFileSync('./js_project/index.js'))\"",
  }, {
    workspaceFiles,
    workspaceId: "path-alias-sandbox-test",
    runJavaScript: async (_source, options) => { sandboxInput = options.input.files; return sandboxInput["js_project/index.js"]; },
  });
  assert.match(script.content, /console\.log\('saved'\)/);
  assert.equal(sandboxInput["js_project/index.js"], "console.log('saved')");

  const read = await runNishAIClientTool("read_workspace_file", { path: "/index.js" }, { workspaceFiles });
  assert.match(read.content, /console\.log\('saved'\)/);
  const verify = await runNishAIClientTool("verify_output", { filename: "./index.js", checks: [{ kind: "contains", value: "saved" }] }, { workspaceFiles });
  assert.match(verify.content, /Verification passed/);

  const binaryRead = await runNishAIClientTool("read_workspace_file", { path: "./preview.png" }, { workspaceFiles });
  assert.match(binaryRead.content, /binary artifact/);
  const binaryVerify = await runNishAIClientTool("verify_output", { filename: "/preview.png" }, { workspaceFiles });
  assert.match(binaryVerify.content, /binary artifact exists/);
  const cat = await runNishAIClientTool("run_virtual_cli", { command: "cat ./preview.png" }, { workspaceFiles, workspaceId: "path-alias-cat-test" });
  assert.match(cat.content, /base64 content is not printed/);
});

test("JavaScript CLI execution receives only a read-only virtual file map", async () => {
  let execution;
  const result = await runNishAIClientTool("run_virtual_cli", {
    command: "node src/main.js",
  }, {
    workspaceFiles: [{ filename: "src/main.js", content: "console.log(require('fs').readFileSync('data.txt'))" }, { filename: "data.txt", content: "workspace data" }],
    runJavaScript: async (source, options) => {
      execution = { source, options };
      return "workspace data";
    },
  });
  assert.match(result.content, /workspace data/);
  assert.equal(execution.options.virtualNode, true);
  assert.equal(execution.options.input.files["data.txt"], "workspace data");
  assert.match(execution.source, /readFileSync/);
});

test("output checks validate text, JSON schemas, and bounded isolated assertions", async () => {
  const content = JSON.stringify({ name: "Garden", beds: 3 });
  let assertionInput;
  const passed = await runNishAIClientTool("verify_output", {
    content,
    checks: [{ kind: "valid_json" }, { kind: "contains", value: "Garden" }],
    schema: JSON.stringify({
      type: "object",
      required: ["name", "beds"],
      properties: { name: { type: "string", minLength: 1 }, beds: { type: "integer", minimum: 1, maximum: 8 } },
      additionalProperties: false,
    }),
    tests: "assert.equal(input.parsedJson.beds, 3); assert.ok(input.text.includes('Garden'));",
  }, {
    runJavaScript: async (_source, options) => { assertionInput = options.input; return "assertions complete"; },
  });
  assert.match(passed.content, /Verification passed/);
  assert.match(passed.content, /JSON Schema/);
  assert.equal(assertionInput.parsedJson.name, "Garden");
  assert.match(validateJsonSchemaSubset({ count: -1 }, { type: "object", properties: { count: { type: "integer", minimum: 0 } } })[0], /less than 0/);
  await assert.rejects(runNishAIClientTool("verify_output", {
    content: "{\"count\":-1}",
    schema: JSON.stringify({ type: "object", properties: { count: { type: "integer", minimum: 0 } } }),
  }), /Verification failed.*less than 0/);
});

test("queued workspace steps persist edits in order and package only after all checks pass", async () => {
  const snapshots = [];
  let zipArgs;
  const result = await runNishAIClientTool("queue_agent_steps", {
    steps: [
      { action: "write", filename: "src/main.js", content: "console.log('before')" },
      { action: "replace", filename: "src/main.js", find: "before", replacement: "after" },
      { action: "assert_contains", filename: "src/main.js", text: "after" },
      { action: "lint", filename: "src/main.js" },
    ],
    zip: true,
    zipFilename: "garden-project.zip",
  }, {
    saveWorkspace: async files => snapshots.push(structuredClone(files)),
    runJavaScript: async source => {
      assert.match(source, /new Function/);
      return "JavaScript syntax check passed.";
    },
    runTool: async (name, args) => {
      assert.equal(name, "zip");
      zipArgs = args;
      return { content: "ZIP packaged", artifacts: [{ id: "zip-1", filename: "garden-project.zip", mediaType: "application/zip" }] };
    },
  });
  assert.match(result.content, /Step 4:/);
  assert.match(result.content, /Packaged 1 virtual files/);
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots.at(-1)[0].content, "console.log('after')");
  assert.equal(zipArgs.filename, "garden-project.zip");
  assert.equal(JSON.parse(zipArgs.files)["src/main.js"], "console.log('after')");
});

test("a failed queued assertion leaves earlier edits saved and skips ZIP packaging", async () => {
  let savedFiles = [];
  let zipCalled = false;
  const result = await runNishAIClientTool("queue_agent_steps", {
    steps: [
      { action: "write", filename: "notes.txt", content: "first edit" },
      { action: "assert_contains", filename: "notes.txt", text: "missing" },
    ],
    zip: true,
  }, {
    saveWorkspace: async files => { savedFiles = files; },
    runTool: async () => { zipCalled = true; return {}; },
  });
  assert.equal(result.ok, false);
  assert.match(result.content, /Earlier successful edits remain saved.*ZIP packaging were skipped/);
  assert.equal(savedFiles[0].content, "first edit");
  assert.equal(zipCalled, false);
});

test("pinned files resolve from the virtual workspace and can be listed or unpinned", async () => {
  const workspaceFiles = [{ filename: "src/main.lua", content: "print('safe')" }];
  let pinnedFiles = [];
  const options = { workspaceFiles, pinnedFiles, savePinnedFiles: async files => { pinnedFiles = files; options.pinnedFiles = files; } };
  const pinned = await runNishAIClientTool("pin_files_to_context", {
    action: "pin", files: JSON.stringify([{ filename: "src/main.lua" }]),
  }, options);
  assert.match(pinned.content, /Pinned src\/main\.lua/);
  assert.deepEqual(mapFiles(pinnedFiles), { "src/main.lua": "print('safe')" });
  const listed = await runNishAIClientTool("pin_files_to_context", { action: "list" }, options);
  assert.match(listed.content, /src\/main\.lua/);
  await runNishAIClientTool("pin_files_to_context", { action: "unpin", filename: "src/main.lua" }, options);
  assert.deepEqual(pinnedFiles, []);
  await assert.rejects(runNishAIClientTool("pin_files_to_context", { action: "pin", files: JSON.stringify([{ filename: "missing.txt" }]) }, options), /Cannot pin/);
});

test("virtual workspace paths normalize common roots while rejecting traversal and host drive paths", () => {
  assert.equal(safeVirtualPath("assets\\icons\\logo.svg"), "assets/icons/logo.svg");
  assert.equal(safeVirtualPath("./main.js"), "main.js");
  assert.equal(safeVirtualPath("/index.js"), "index.js");
  assert.equal(safeVirtualPath("src//main.js"), "src/main.js");
  for (const path of ["../secret.txt", "src/../../secret.txt", "C:\\users\\private.txt"]) assert.throws(() => safeVirtualPath(path));
  assert.deepEqual(validateJsonSchemaSubset({ ok: true }, { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } }, additionalProperties: false }), []);
  assert.throws(() => validateJsonSchemaSubset({ ok: true }, { type: "object", allOf: [] }), /unsupported keyword/);
});

test("virtual CLI command failures preserve a bounded diagnostic and nonzero exit status", async () => {
  const result = await runNishAIClientTool("run_virtual_cli", { command: "cat missing.txt" }, { workspaceId: "virtual-cli-structured-error-test" });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /not found/i);
  assert.match(result.stderr, /not found/i);
  assert.match(result.content, /stderr:/i);
});

test("Python virtual CLI failures preserve the NameError traceback and partial stdout for recovery", async () => {
  const traceback = ["Traceback (most recent call last):", "  File <string>, line 1", "NameError: name 'u' is not defined"].join("\n");
  const runPython = async () => {
    const error = new Error("Python execution failed");
    error.stdout = "started before the error";
    error.stderr = traceback;
    throw error;
  };
  const result = await runNishAIClientTool("run_virtual_cli", { command: "python3 -c 'print(u)'" }, {
    workspaceId: "virtual-cli-python-diagnostic-test", runPython,
  });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 1);
  assert.equal(result.stdout, "started before the error");
  assert.match(result.stderr, /Traceback/);
  assert.match(result.error, /name 'u' is not defined/);
  assert.match(result.content, /stdout:\nstarted before the error/);
  assert.match(result.content, /NameError: name 'u' is not defined/);
});

test("clear_workspace_files is an explicit extra browser tool and resets the active virtual workspace", async () => {
  assert.ok(EXTRA_BROWSER_TOOL_IDS.includes("clear_workspace_files"));
  const definition = EXTRA_BROWSER_TOOLS.find(tool => tool.function.name === "clear_workspace_files");
  assert.match(definition.function.description, /only when the user clearly asks/i);
  assert.deepEqual(Object.keys(sanitizeClientToolArguments("clear_workspace_files", {}, EXTRA_BROWSER_TOOLS)), []);

  const workspaceId = "clear-workspace-virtual-tools-test";
  let savedFiles = [{ filename: "src/main.js", content: "console.log('safe')" }, { filename: "README.md", content: "Example project" }];
  const options = { workspaceId, get workspaceFiles() { return savedFiles; }, saveWorkspace: async files => { savedFiles = structuredClone(files); } };
  const changedDirectory = await runNishAIClientTool("run_virtual_cli", { command: "cd src" }, options);
  assert.match(changedDirectory.content, /\/src/);
  const before = await runNishAIClientTool("run_virtual_cli", { command: "pwd" }, options);
  assert.match(before.content, /\/src/);

  const cleared = await runNishAIClientTool("clear_workspace_files", {}, options);
  assert.match(cleared.content, /Cleared 2 files/);
  assert.deepEqual(savedFiles, []);
  const after = await runNishAIClientTool("run_virtual_cli", { command: "pwd" }, options);
  assert.match(after.content, /\n\/\s*$/);
});
