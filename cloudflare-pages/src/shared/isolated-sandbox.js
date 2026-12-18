export const ISOLATED_SANDBOX_PATH = "/__nish/sandbox";

export function isolatedSandboxUrl(mode = "preview", revision = "") {
  const safeMode = mode === "run" ? "run" : "preview";
  const url = new URL(ISOLATED_SANDBOX_PATH, globalThis.location?.origin || "https://nish.invalid");
  url.searchParams.set("mode", safeMode);
  if (revision) url.searchParams.set("rev", String(revision));
  return `${url.pathname}${url.search}`;
}

export function submitIsolatedDocument(frame, html, mode = "preview") {
  if (typeof document === "undefined" || !frame?.name) throw new Error("The isolated preview frame is not ready.");
  const safeMode = mode === "run" ? "run" : "preview";
  const form = document.createElement("form");
  form.method = "POST";
  form.action = `${ISOLATED_SANDBOX_PATH}?mode=${encodeURIComponent(safeMode)}`;
  form.target = frame.name;
  form.enctype = "application/x-www-form-urlencoded";
  form.hidden = true;

  const field = document.createElement("input");
  field.type = "hidden";
  field.name = "document";
  field.value = String(html || "");
  form.appendChild(field);
  document.body.appendChild(form);
  try { form.submit(); }
  finally { form.remove(); }
}
