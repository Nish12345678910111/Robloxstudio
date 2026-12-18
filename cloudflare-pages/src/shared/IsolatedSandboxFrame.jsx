import { useId } from "react";
import { isolatedSandboxUrl, submitIsolatedDocument } from "./isolated-sandbox.js";

function contentRevision(value) {
  const text = String(value || "");
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16_777_619);
  }
  return `${text.length}-${(hash >>> 0).toString(36)}`;
}

export default function IsolatedSandboxFrame({
  html = "",
  mode = "preview",
  title,
  className,
  style,
  referrerPolicy = "no-referrer",
  reloadKey = "",
  ...props
}) {
  const reactId = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const frameName = `ncp-isolated-${reactId}`;
  const source = String(html || "");
  const sandboxMode = mode === "run" ? "run" : "preview";
  const revision = contentRevision(`${sandboxMode}\n${reloadKey}\n${source}`);

  return <iframe
    key={revision}
    name={frameName}
    title={title}
    className={className}
    style={style}
    referrerPolicy={referrerPolicy}
    sandbox={sandboxMode === "run" ? "allow-scripts allow-forms" : "allow-forms"}
    src={isolatedSandboxUrl(sandboxMode, revision)}
    onLoad={event => {
      const frame = event.currentTarget;
      if (frame.dataset.isolatedDocumentSubmitted === "true") return;
      frame.dataset.isolatedDocumentSubmitted = "true";
      submitIsolatedDocument(frame, source, sandboxMode);
    }}
    {...props}
  />;
}
