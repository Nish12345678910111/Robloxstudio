import test from "node:test";
import assert from "node:assert/strict";
import { runNishAIClientTool, safeVirtualPath, validateJsonSchemaSubset } from "../cloudflare-pages/src/shared/nish-ai-virtual-tools.js";
import { EXTRA_BROWSER_TOOL_IDS, EXTRA_BROWSER_TOOLS, sanitizeClientToolArguments } from "../cloudflare-pages/src/shared/nish-ai-browser-tools.js";
import { AI_CLIENT_TOOLS } from "../functions/_lib/ai-client-tools.js";

const mapFiles = files => Object.fromEntries(files.map(file => [file.filename, file.content]));

test("virtual CLI tool contract discloses one-time approval and lifecycle-script restrictions", () => {
  const definition = AI_CLIENT_TOOLS.find(tool => tool.function.name === "run_virtual_cli");
  assert.match(definition.function.description, /npm package installs and npx downloads require explicit in-chat user approval/i);
  assert.match(definition.function.description, /npm lifecycle scripts are disabled/i);
});

test("project tools save, inspect, read dependencies, and clone safe virtual files", async () => {
  let savedFiles = [];
  const save = await runNishAIClientTool("project_save", {
    directory: "demo",
    files: { "package.json": JSON.stringify({ dependencies: { react: "^19.0.0" }, scripts: { build: "vite build", test: "vitest run" } }), "src/index.js": "export const answer = 42;" },
  }, { workspaceId: "project-tools-basic", saveWorkspace: async files => { savedFiles = structuredClone(files); } });
  assert.match(save.content, /Saved 2 project files/);
  assert.equal(savedFiles.length, 2);
  assert.equal(savedFiles[0].filename, "demo/package.json");
  await assert.rejects(runNishAIClientTool("project_save", {
    files: { "blocked": "file", "blocked/child.js": "nested" },
  }, { workspaceFiles: savedFiles }), /already a file/);
  await assert.rejects(runNishAIClientTool("project_save", {
    files: { "binary.zip": "base64:UEs=" },
  }, { workspaceFiles: savedFiles }), /UTF-8 text only/);

  const tree = await runNishAIClientTool("project_structure", { directory: "demo" }, { workspaceFiles: savedFiles, workspaceId: "project-tools-basic" });
  assert.match(tree.content, /demo\/Workspace tree/);
  assert.match(tree.content, /src\/index\.js/);
  assert.doesNotMatch(tree.content, /answer = 42/);

  const dependencies = await runNishAIClientTool("project_dependencies", { directory: "demo" }, { workspaceFiles: savedFiles });
  assert.match(dependencies.content, /react \^19\.0\.0/);
  assert.match(dependencies.content, /read-only; no packages installed/);
  const pythonDependencies = await runNishAIClientTool("project_dependencies", {}, {
    workspaceFiles: [{ filename: "pyproject.toml", content: [
      "[build-system]", "requires = [", "  'setuptools>=70',", "]", "[project]", "dependencies = [", "  'httpx>=0.27',", "]", "[project.optional-dependencies]", "test = ['pytest>=8']",
    ].join(String.fromCharCode(10)) }],
  });
  assert.match(pythonDependencies.content, /httpx>=0\.27/);
  assert.match(pythonDependencies.content, /pytest>=8/);

  const cloned = await runNishAIClientTool("project_clone", { sourceDirectory: "demo", destinationDirectory: "copy" }, {
    workspaceFiles: savedFiles,
    saveWorkspace: async files => { savedFiles = structuredClone(files); },
  });
  assert.match(cloned.content, /Cloned 2 virtual project text files/);
  assert.equal(savedFiles.find(file => file.filename === "copy/src/index.js").content, "export const answer = 42;");
  await assert.rejects(runNishAIClientTool("project_clone", { sourceDirectory: "demo", destinationDirectory: "demo" }, { workspaceFiles: savedFiles }), /distinct destination/);
});

test("project ZIP export omits binary files, import preserves conflicts, and unsafe ZIP paths are rejected", async () => {
  const workspaceFiles = [
    { filename: "web/index.html", content: "<h1>Project</h1>" },
    { filename: "web/asset.png", content: "base64:UEs=" },
    { filename: "web/style.css", content: "h1 { color: teal; }" },
  ];
  let zipped;
  const exported = await runNishAIClientTool("project_export", { directory: "web", filename: "website" }, {
    workspaceFiles,
    runTool: async (name, args) => {
      zipped = { name, filename: args.filename, files: JSON.parse(args.files) };
      return { content: "ZIP prepared", artifacts: [{ filename: args.filename, mediaType: "application/zip", content: "UEs=" }] };
    },
  });
  assert.equal(zipped.name, "zip");
  assert.equal(zipped.filename, "website.zip");
  assert.deepEqual(Object.keys(zipped.files).sort(), ["index.html", "style.css"]);
  assert.equal(exported.artifacts[0].filename, "website.zip");

  let savedFiles = [];
  const imported = await runNishAIClientTool("project_import", { archivePath: "incoming.zip", destinationDirectory: "imported" }, {
    workspaceFiles: [...workspaceFiles, { filename: "incoming.zip", content: "base64:UEs=" }],
    unzipArchive: async () => [["src/app.js", "console.log('imported')"], ["README.md", "Imported text only."]],
    saveWorkspace: async files => { savedFiles = structuredClone(files); },
  });
  assert.match(imported.content, /No imported code was run/);
  assert.equal(savedFiles.find(file => file.filename === "imported/src/app.js").content, "console.log('imported')");

  await assert.rejects(runNishAIClientTool("project_import", { archivePath: "incoming.zip" }, {
    workspaceFiles: [{ filename: "incoming.zip", content: "base64:UEs=" }],
    unzipArchive: async () => [["../escape.js", "bad"]],
  }), /cannot escape/);
});

test("project and one-off previews use the existing isolated HTML sandbox", async () => {
  let previews = [];
  const options = {
    workspaceFiles: [
      { filename: "site/index.html", content: "<main>saved page</main>" },
      { filename: "site/style.css", content: "main { color: teal; }" },
      { filename: "site/script.js", content: "console.log('preview')" },
      { filename: "site/pages/detail.html", content: "<main>nested page</main>" },
      { filename: "site/pages/style.css", content: "main { color: purple; }" },
    ],
    runTool: async (name, args) => {
      previews.push({ name, args });
      return { content: "sandbox ready", artifacts: [{ filename: "live-component.html", content: "<!doctype html>" }] };
    },
  };
  const project = await runNishAIClientTool("project_preview", { directory: "site" }, options);
  assert.equal(project.openPreview, true);
  assert.equal(previews[0].name, "html_sandbox");
  assert.match(previews[0].args.html, /saved page/);
  assert.match(previews[0].args.css, /color: teal/);
  assert.match(previews[0].args.javascript, /preview/);

  const custom = await runNishAIClientTool("html_preview", { html: "<h1>custom</h1>" }, options);
  assert.equal(custom.openPreview, true);
  assert.match(previews[1].args.html, /custom/);

  const nested = await runNishAIClientTool("project_preview", { directory: "site", htmlPath: "pages/detail.html" }, options);
  assert.equal(nested.query, "site/pages/detail.html");
  assert.match(previews[2].args.html, /nested page/);
  assert.match(previews[2].args.css, /color: purple/);
});

test("project build and npm install run only in the approved browser WebContainer", async () => {
  const workspaceFiles = [{ filename: "app/package.json", content: JSON.stringify({ scripts: { build: "vite build", test: "vitest run" } }) }];
  let execution;
  const baseOptions = {
    workspaceFiles,
    workspaceId: "project-webcontainer-test",
    webContainerSupported: () => true,
    runWebContainer: async (command, args, options) => {
      execution = { command, args, options };
      return { exitCode: 0, output: "command complete" };
    },
  };
  const build = await runNishAIClientTool("project_build", { directory: "app" }, baseOptions);
  assert.equal(build.exitCode, 0);
  assert.equal(execution.command, "npm");
  assert.ok(execution.args.includes("--prefix"));
  assert.ok(execution.args.includes("app"));
  assert.ok(execution.args.includes("run"));
  assert.ok(execution.args.includes("build"));
  await assert.rejects(runNishAIClientTool("build_run", { script: "toString" }, {
    workspaceFiles: [{ filename: "package.json", content: '{"scripts":{}}' }],
  }), /No existing npm script named toString/);
  await assert.rejects(runNishAIClientTool("npm_install", { packages: ["lodash@^"] }, {
    requestNpmInstallApproval: async () => { throw new Error("validation should fail before approval"); },
  }), /registry package names/);

  let approval;
  let webContainerCalls = 0;
  const denied = await runNishAIClientTool("npm_install", { directory: "app", packages: ["vite@6.2.0"] }, {
    ...baseOptions,
    requestNpmInstallApproval: async request => { approval = request; return false; },
    runWebContainer: async () => { webContainerCalls++; return { exitCode: 0, output: "unexpected" }; },
  });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /declined/i);
  assert.deepEqual(approval.operations, [{ operation: "install", command: "npm --prefix app install vite@6.2.0" }]);
  assert.equal(webContainerCalls, 0);

  const installed = await runNishAIClientTool("npm_install", { packages: ["vite@6.2.0"] }, {
    ...baseOptions,
    requestNpmInstallApproval: async () => true,
    runWebContainer: async (command, args, options) => {
      execution = { command, args, options };
      return { exitCode: 0, output: "added vite" };
    },
  });
  assert.equal(installed.exitCode, 0);
  assert.ok(execution.args.includes("--ignore-scripts"));
});

test("script runners dispatch to isolated workers and terminal aliases stay virtual", async () => {
  let jsCode = "";
  let pythonCode = "";
  const js = await runNishAIClientTool("javascript_run", { code: "console.log(40 + 2)" }, {
    workspaceId: "project-js-worker-test",
    runJavaScript: async code => { jsCode = code; return "42"; },
  });
  assert.match(js.content, /42/);
  assert.match(jsCode, /40 \+ 2/);
  const python = await runNishAIClientTool("python_run", { code: "print(6 * 7)" }, {
    workspaceId: "project-python-worker-test",
    runPython: async code => { pythonCode = code; return "42"; },
  });
  assert.match(python.content, /42/);
  assert.match(pythonCode, /6 \* 7/);
  const terminal = await runNishAIClientTool("terminal_execute", { command: "echo virtual-only" });
  assert.match(terminal.content, /virtual-only/);
});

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

test("npm package downloads fail closed without approval and a declined approval runs no sequence commands", async () => {
  let webContainerCalled = false;
  const denied = await runNishAIClientTool("run_virtual_cli", { command: "echo before; npm install lodash; echo after" }, {
    workspaceId: "npm-install-no-approval-test",
    webContainerSupported: () => true,
    runWebContainer: async () => { webContainerCalled = true; return { exitCode: 0, output: "unexpected" }; },
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.exitCode, 1);
  assert.match(denied.error, /explicit browser-chat approval/i);
  assert.match(denied.content, /no virtual CLI commands were run/i);
  assert.equal(webContainerCalled, false);

  let approvalRequest;
  const declined = await runNishAIClientTool("run_virtual_cli", { command: "echo before; npx --yes cowsay hello; echo after" }, {
    workspaceId: "npm-install-declined-test",
    requestNpmInstallApproval: async request => { approvalRequest = request; return false; },
    webContainerSupported: () => true,
    runWebContainer: async () => { webContainerCalled = true; return { exitCode: 0, output: "unexpected" }; },
  });
  assert.equal(declined.ok, false);
  assert.match(declined.error, /declined/i);
  assert.deepEqual(approvalRequest.operations, [{ operation: "npx", command: "npx --yes cowsay hello" }]);
  assert.equal(webContainerCalled, false);
});

test("approved npm installs run only in WebContainer with lifecycle scripts disabled", async () => {
  let approvalRequest;
  let execution;
  const result = await runNishAIClientTool("run_virtual_cli", { command: "npm --prefix app install lodash" }, {
    workspaceId: "npm-install-approved-test",
    requestNpmInstallApproval: async request => { approvalRequest = request; return true; },
    webContainerSupported: () => true,
    runWebContainer: async (command, args, options) => {
      execution = { command, args, options };
      return { exitCode: 0, output: "added lodash", files: options.files };
    },
  });
  assert.notEqual(result.ok, false);
  assert.deepEqual(approvalRequest.operations, [{ operation: "install", command: "npm --prefix app install lodash" }]);
  assert.equal(execution.command, "npm");
  assert.ok(execution.args.includes("--ignore-scripts"));
  assert.equal(execution.options.timeoutMs, 120_000);
});

test("npm lifecycle-script flags cannot opt back in and local npm run commands remain available", async () => {
  let webContainerCalled = false;
  const unsafe = await runNishAIClientTool("run_virtual_cli", { command: "npm install lodash --ignore-scripts=false" }, {
    workspaceId: "npm-ignore-scripts-test",
    requestNpmInstallApproval: async () => true,
    webContainerSupported: () => true,
    runWebContainer: async () => { webContainerCalled = true; return { exitCode: 0, output: "unexpected" }; },
  });
  assert.equal(unsafe.ok, false);
  assert.match(unsafe.error, /lifecycle scripts/i);
  assert.equal(webContainerCalled, false);

  const local = await runNishAIClientTool("run_virtual_cli", { command: "npm run test" }, {
    workspaceId: "npm-run-no-approval-test",
    webContainerSupported: () => true,
    runWebContainer: async (command, args) => { webContainerCalled = true; assert.equal(command, "npm"); assert.deepEqual(args, ["run", "test"]); return { exitCode: 0, output: "tests passed" }; },
  });
  assert.notEqual(local.ok, false);
  assert.equal(webContainerCalled, true);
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
