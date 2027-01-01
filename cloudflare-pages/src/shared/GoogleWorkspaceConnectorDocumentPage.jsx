import React from "react";
import setupGuideMarkdown from "../../../docs/google-workspace-connector-setup.md?raw";
import googleDriveIcon from "../../../icons/assets/google-drive.svg";
import { NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META } from "./nish-ai-seo.js";
import { usePageMeta } from "./usePageMeta.js";
import "./free-ai.css";
import "./vercel-connector-document.css";

const SOURCE_LINK = "https://github.com/Nish12345678910111/Robloxstudio/blob/main/docs/google-workspace-connector-setup.md";
const INLINE_TOKEN = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*)/g;

function inlineContent(value, keyPrefix) {
  return String(value).split(INLINE_TOKEN).filter(Boolean).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (link) {
      let href = "";
      try {
        const url = new URL(link[2]);
        if (url.protocol === "https:" || url.protocol === "http:") href = url.href;
      } catch {}
      return href ? <a href={href} key={key} target="_blank" rel="noreferrer">{link[1]}</a> : link[1];
    }
    if (part.startsWith("`") && part.endsWith("`")) return <code key={key}>{part.slice(1, -1)}</code>;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={key}>{part.slice(2, -2)}</strong>;
    return part;
  });
}

function tableCells(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
}

function isBlockStart(line) {
  return /^(#{1,3}\s+|\s*[-*]\s+|\s*\d+\.\s+|\|)/.test(line.trimStart());
}

function renderGuide(markdown) {
  const lines = String(markdown || "").replace(/\r/g, "").split("\n");
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) { index++; continue; }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const Tag = heading[1].length === 1 ? "h1" : heading[1].length === 2 ? "h2" : "h3";
      blocks.push(<Tag key={`heading-${index}`}>{inlineContent(heading[2], `heading-${index}`)}</Tag>);
      index++;
      continue;
    }
    if (line.startsWith("|")) {
      const tableLines = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) tableLines.push(lines[index++].trim());
      const parsed = tableLines.map(tableCells).filter(cells => !cells.every(cell => /^:?-{3,}:?$/.test(cell)));
      if (parsed.length) {
        const [headers, ...rows] = parsed;
        blocks.push(<div className="vercel-doc-table-scroll" key={`table-${index}`} role="region" aria-label="Google OAuth environment variables" tabIndex="0"><table>
          <thead><tr>{headers.map((cell, cellIndex) => <th scope="col" key={`head-${cellIndex}`}>{inlineContent(cell, `head-${index}-${cellIndex}`)}</th>)}</tr></thead>
          <tbody>{rows.map((row, rowIndex) => <tr key={`row-${rowIndex}`}>{headers.map((_, cellIndex) => <td key={`cell-${cellIndex}`}>{inlineContent(row[cellIndex] || "", `cell-${index}-${rowIndex}-${cellIndex}`)}</td>)}</tr>)}</tbody>
        </table></div>);
      }
      continue;
    }
    const listMatch = line.match(/^([-*]|\d+\.)\s+(.+)$/);
    if (listMatch) {
      const ordered = /^\d+\.$/.test(listMatch[1]);
      const items = [];
      while (index < lines.length) {
        const current = lines[index].trim();
        const match = current.match(/^([-*]|\d+\.)\s+(.+)$/);
        if (!match || /^\d+\.$/.test(match[1]) !== ordered) break;
        items.push(<li key={`item-${index}`}>{inlineContent(match[2], `item-${index}`)}</li>);
        index++;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(<List key={`list-${index}`}>{items}</List>);
      continue;
    }
    const paragraph = [line];
    index++;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) paragraph.push(lines[index++].trim());
    blocks.push(<p key={`paragraph-${index}`}>{inlineContent(paragraph.join(" "), `paragraph-${index}`)}</p>);
  }
  return blocks;
}

export default function GoogleWorkspaceConnectorDocumentPage() {
  usePageMeta(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META);
  return <main id="top" className="free-ai-page free-ai-models-page vercel-doc-page">
    <header className="free-ai-nav">
      <a className="free-ai-brand" href="/nishaichat" aria-label="Nish AI Chat"><span className="free-ai-mark"><img src={googleDriveIcon} alt="" /></span><span>Nish AI Chat<small>Google Workspace setup</small></span></a>
      <a className="free-ai-nav-link" href="/nishaichat">Back to Nish AI Chat <span aria-hidden="true">↗</span></a>
    </header>
    <section className="vercel-doc-intro" aria-label="Documentation overview">
      <span className="free-ai-kicker">NISH AI CHAT · GOOGLE WORKSPACE CONNECTOR</span>
      <p>Register the Google OAuth web client, set the exact server environment values, and enable approval-gated creation of new Google Docs, Sheets, and Slides alongside read-only access to existing files.</p>
      <a className="free-ai-button" href={SOURCE_LINK} target="_blank" rel="noreferrer">Open the GitHub Markdown source <span aria-hidden="true">↗</span></a>
    </section>
    <article className="vercel-doc-markdown" aria-label="Google Workspace connector setup documentation">{renderGuide(setupGuideMarkdown)}</article>
    <footer className="free-ai-footer vercel-doc-footer">
      <a href="/home">Nish Productions</a>
      <span>Google Workspace connector documentation</span>
      <a href={SOURCE_LINK} target="_blank" rel="noreferrer">GitHub source ↗</a>
      <a href="#top">Back to top ↑</a>
    </footer>
  </main>;
}
