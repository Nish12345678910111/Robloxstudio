import { strToU8, zipSync } from "fflate";

const XML_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const APP_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
const CORE_REL = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";
const APP_PROPS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties";

function cleanText(value, maximum, label) {
  if (typeof value !== "string" || value.length > maximum) throw new Error(`${label} must be text up to ${maximum.toLocaleString()} characters.`);
  return value.replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, " ")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, " ");
}

function xmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]);
}

function textBlocks(content) {
  const lines = content.split("\n");
  if (lines.length > 5_000) throw new Error("Generated documents are limited to 5,000 text lines.");
  return lines.map(line => {
    const heading = line.match(/^\s*(#{1,3})\s+(.+)$/);
    if (heading) return { type: `h${heading[1].length}`, text: heading[2].trim() };
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    if (bullet) return { type: "bullet", text: bullet[1].trim() };
    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (numbered) return { type: "numbered", text: numbered[1].trim() };
    return { type: line.trim() ? "p" : "blank", text: line.trim() };
  });
}

function packageFiles(entries) {
  const data = {};
  for (const [filename, value] of entries) data[filename] = strToU8(value);
  const bytes = zipSync(data, { level: 6 });
  if (!bytes.byteLength || bytes.byteLength > 2 * 1024 * 1024) throw new Error("This generated document exceeds the 2 MiB file limit.");
  return bytes;
}

function xmlFile(content) { return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`; }

function coreProperties(title, creator = "") {
  const safeTitle = xmlEscape(title);
  const safeCreator = xmlEscape(creator);
  return xmlFile(`<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${safeTitle}</dc:title>${safeCreator ? `<dc:creator>${safeCreator}</dc:creator>` : ""}<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created></cp:coreProperties>`);
}

function packageRels(target, extras = "") {
  return xmlFile(`<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${APP_REL}" Target="${target}"/>${extras}</Relationships>`);
}

function headingStyle(type) {
  return type === "h1" ? "Heading1" : type === "h2" ? "Heading2" : type === "h3" ? "Heading3" : "";
}

function docxParagraph(block) {
  if (block.type === "blank") return "<w:p/>";
  let text = block.text;
  if (block.type === "bullet") text = `• ${text}`;
  if (block.type === "numbered") text = `1. ${text}`;
  const style = headingStyle(block.type);
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
  return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
}

const DOCX_STYLES = xmlFile(`<w:styles xmlns:w="${XML_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="1D3557"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:keepNext/><w:rPr><w:b/><w:sz w:val="30"/><w:color w:val="1D3557"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:keepNext/><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="2C5F7C"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:keepNext/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style></w:styles>`);

export function createDocxFile({ title = "Document", content, creator = "" } = {}) {
  const safeTitle = cleanText(title, 160, "Document title").trim() || "Document";
  const safeCreator = cleanText(creator, 100, "Document creator");
  const safeContent = cleanText(content, 100_000, "Document content");
  const body = [
    `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(safeTitle)}</w:t></w:r></w:p>`,
    ...textBlocks(safeContent).map(docxParagraph),
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>',
  ].join("");
  const documentXml = xmlFile(`<w:document xmlns:w="${XML_NS}"><w:body>${body}</w:body></w:document>`);
  const contentTypes = xmlFile(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
  const rels = packageRels("word/document.xml", `<Relationship Id="rId2" Type="${CORE_REL}" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${APP_PROPS_REL}" Target="docProps/app.xml"/>`);
  const documentRels = xmlFile(`<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  const app = xmlFile(`<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Office Open XML</Application><Pages>1</Pages></Properties>`);
  return packageFiles([["[Content_Types].xml", contentTypes], ["_rels/.rels", rels], ["word/document.xml", documentXml], ["word/styles.xml", DOCX_STYLES], ["word/_rels/document.xml.rels", documentRels], ["docProps/core.xml", coreProperties(safeTitle, safeCreator)], ["docProps/app.xml", app]]);
}

function odtBlock(block) {
  if (block.type === "blank") return "<text:p/>";
  if (block.type === "bullet") return `<text:list text:style-name="Bullets"><text:list-item><text:p>${xmlEscape(block.text)}</text:p></text:list-item></text:list>`;
  if (block.type === "numbered") return `<text:list text:style-name="Numbered"><text:list-item><text:p>${xmlEscape(block.text)}</text:p></text:list-item></text:list>`;
  if (block.type.startsWith("h")) return `<text:h text:outline-level="${block.type.slice(1)}">${xmlEscape(block.text)}</text:h>`;
  return `<text:p>${xmlEscape(block.text)}</text:p>`;
}

export function createOdtFile({ title = "Document", content, creator = "" } = {}) {
  const safeTitle = cleanText(title, 160, "Document title").trim() || "Document";
  const safeCreator = cleanText(creator, 100, "Document creator");
  const safeContent = cleanText(content, 100_000, "Document content");
  const body = `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" office:version="1.3"><office:automatic-styles><text:list-style style:name="Bullets"><text:list-level-style-bullet text:level="1" text:bullet-char="•"/></text:list-style><text:list-style style:name="Numbered"><text:list-level-style-number text:level="1" style:num-format="1"/></text:list-style></office:automatic-styles><office:body><office:text><text:h text:outline-level="1">${xmlEscape(safeTitle)}</text:h>${textBlocks(safeContent).map(odtBlock).join("")}</office:text></office:body></office:document-content>`;
  const manifest = xmlFile(`<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`);
  const styles = xmlFile(`<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.3"><office:styles><style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.08in"/><style:text-properties style:font-name="Liberation Sans" fo:font-size="11pt"/></style:default-style></office:styles><office:automatic-styles/><office:master-styles/></office:document-styles>`);
  const meta = xmlFile(`<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.3"><office:meta><dc:title>${xmlEscape(safeTitle)}</dc:title>${safeCreator ? `<dc:creator>${xmlEscape(safeCreator)}</dc:creator>` : ""}</office:meta></office:document-meta>`);
  const mimetype = strToU8("application/vnd.oasis.opendocument.text");
  const bytes = zipSync({ mimetype: [mimetype, { level: 0 }], "META-INF/manifest.xml": strToU8(manifest), "content.xml": strToU8(xmlFile(body)), "styles.xml": strToU8(styles), "meta.xml": strToU8(meta) }, { level: 6 });
  if (bytes.byteLength > 2 * 1024 * 1024) throw new Error("This generated document exceeds the 2 MiB file limit.");
  return bytes;
}

function pptxTextShape(id, name, x, y, cx, cy, text, { title = false, bullet = false, color = "243449" } = {}) {
  const paragraphs = String(text || "").split("\n").map((line, index) => `<a:p>${bullet ? "<a:pPr lvl=\"0\"><a:buChar char=\"•\"/></a:pPr>" : ""}<a:r><a:rPr lang="en-US" sz="${title ? "2800" : "1800"}" b="${title ? "1" : "0"}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Aptos"/></a:rPr><a:t xml:space="preserve">${xmlEscape(line)}</a:t></a:r><a:endParaRPr lang="en-US" sz="${title ? "2800" : "1800"}"/></a:p>`).join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xmlEscape(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="t"/><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}

function pptxSlide(slide, index, accent) {
  const title = cleanText(typeof slide?.title === "string" && slide.title.trim() ? slide.title : `Slide ${index + 1}`, 300, `Slide ${index + 1} title`);
  const content = cleanText(typeof slide?.content === "string" ? slide.content : "", 3_000, `Slide ${index + 1} content`);
  const bullets = Array.isArray(slide?.bullets) ? slide.bullets : [];
  if (bullets.length > 10) throw new Error("Each presentation slide can contain at most 10 bullet points.");
  const bulletText = bullets.map((bullet, bulletIndex) => cleanText(bullet, 500, `Slide ${index + 1} bullet ${bulletIndex + 1}`)).join("\n");
  const contentShape = content ? pptxTextShape(3, "Slide content", 780000, 1_650_000, 7_800_000, bullets.length ? 2_150_000 : 3_300_000, content, { color: "243449" }) : "";
  const bulletShape = bulletText ? pptxTextShape(4, "Slide bullets", 780000, content ? 3_900_000 : 1_650_000, 7_800_000, content ? 1_250_000 : 3_300_000, bulletText, { bullet: true, color: "243449" }) : "";
  const shapeTree = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${pptxTextShape(2, "Slide title", 640000, 360000, 8_040_000, 1_100_000, title, { title: true, color: accent })}${contentShape}${bulletShape}`;
  const slideXml = xmlFile(`<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${shapeTree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
  const rels = xmlFile(`<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`);
  return { xml: slideXml, rels };
}

export function createPptxFile({ title = "Presentation", slides, accentColor = "315E8A" } = {}) {
  const safeTitle = cleanText(title, 160, "Presentation title").trim() || "Presentation";
  if (!Array.isArray(slides) || slides.length < 1 || slides.length > 30) throw new Error("A presentation must contain 1 to 30 slides.");
  const accent = /^#?[0-9a-f]{6}$/i.test(String(accentColor || "")) ? String(accentColor).replace(/^#/, "").toUpperCase() : "315E8A";
  const entries = [];
  const slideContentOverrides = slides.map((_, index) => `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("");
  const contentTypes = xmlFile(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${slideContentOverrides}</Types>`);
  const rootRels = packageRels("ppt/presentation.xml", `<Relationship Id="rId2" Type="${CORE_REL}" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${APP_PROPS_REL}" Target="docProps/app.xml"/>`);
  const sldIds = slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`).join("");
  const presentation = xmlFile(`<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="9144000" cy="5143500" type="wide"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  const presentationRels = xmlFile(`<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slides.map((_, index) => `<Relationship Id="rId${index + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index + 1}.xml"/>`).join("")}</Relationships>`);
  const master = xmlFile(`<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/><p:sldLayoutIdLst><p:sldLayoutId id="1" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`);
  const masterRels = xmlFile(`<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`);
  const layout = xmlFile(`<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  const layoutRels = xmlFile(`<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`);
  const theme = xmlFile(`<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Nish Simple"><a:themeElements><a:clrScheme name="Nish"><a:dk1><a:srgbClr val="243449"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="425466"/></a:dk2><a:lt2><a:srgbClr val="F4F7FA"/></a:lt2><a:accent1><a:srgbClr val="${accent}"/></a:accent1><a:accent2><a:srgbClr val="4D9B8A"/></a:accent2><a:accent3><a:srgbClr val="E6A84B"/></a:accent3><a:accent4><a:srgbClr val="7456A6"/></a:accent4><a:accent5><a:srgbClr val="C85757"/></a:accent5><a:accent6><a:srgbClr val="5A7DA6"/></a:accent6><a:hlink><a:srgbClr val="315E8A"/></a:hlink><a:folHlink><a:srgbClr val="7456A6"/></a:folHlink></a:clrScheme><a:fontScheme name="Aptos"><a:majorFont><a:latin typeface="Aptos Display"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Simple"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:lumMod val="95000"/><a:lumOff val="5000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:lumMod val="90000"/><a:lumOff val="10000"/></a:schemeClr></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln><a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:lumMod val="95000"/><a:lumOff val="5000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:lumMod val="90000"/><a:lumOff val="10000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`);
  entries.push(["[Content_Types].xml", contentTypes], ["_rels/.rels", rootRels], ["ppt/presentation.xml", presentation], ["ppt/_rels/presentation.xml.rels", presentationRels], ["ppt/slideMasters/slideMaster1.xml", master], ["ppt/slideMasters/_rels/slideMaster1.xml.rels", masterRels], ["ppt/slideLayouts/slideLayout1.xml", layout], ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", layoutRels], ["ppt/theme/theme1.xml", theme], ["docProps/core.xml", coreProperties(safeTitle)], ["docProps/app.xml", xmlFile(`<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Office Open XML</Application><Slides>${slides.length}</Slides></Properties>`)]);
  slides.forEach((slide, index) => {
    const generated = pptxSlide(slide, index, accent);
    entries.push([`ppt/slides/slide${index + 1}.xml`, generated.xml], [`ppt/slides/_rels/slide${index + 1}.xml.rels`, generated.rels]);
  });
  return packageFiles(entries);
}

function htmlBlocks(content) {
  return textBlocks(content).map(block => {
    if (block.type === "blank") return "";
    if (block.type === "bullet") return `<p class="bullet">• ${xmlEscape(block.text)}</p>`;
    if (block.type === "numbered") return `<p class="bullet">${xmlEscape(block.text)}</p>`;
    if (block.type.startsWith("h")) return `<h${Number(block.type.slice(1)) + 1}>${xmlEscape(block.text)}</h${Number(block.type.slice(1)) + 1}>`;
    return `<p>${xmlEscape(block.text)}</p>`;
  }).join("\n");
}

export function createEpubFile({ title = "Book", author = "", language = "en", chapters } = {}) {
  const safeTitle = cleanText(title, 160, "Book title").trim() || "Book";
  const safeAuthor = cleanText(author, 100, "Author");
  const safeLanguage = /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(String(language || "")) ? String(language) : "en";
  if (!Array.isArray(chapters) || chapters.length < 1 || chapters.length > 20) throw new Error("An EPUB must contain 1 to 20 chapters.");
  const safeChapters = chapters.map((chapter, index) => ({
    title: cleanText(typeof chapter?.title === "string" && chapter.title.trim() ? chapter.title : `Chapter ${index + 1}`, 160, `Chapter ${index + 1} title`).trim(),
    content: cleanText(chapter?.content, 20_000, `Chapter ${index + 1} content`),
  }));
  const uuid = `urn:uuid:${crypto.randomUUID()}`;
  const manifest = safeChapters.map((_, index) => `<item id="chapter${index + 1}" href="chapter${index + 1}.xhtml" media-type="application/xhtml+xml"/>`).join("");
  const spine = safeChapters.map((_, index) => `<itemref idref="chapter${index + 1}"/>`).join("");
  const navItems = safeChapters.map((chapter, index) => `<li><a href="chapter${index + 1}.xhtml">${xmlEscape(chapter.title)}</a></li>`).join("");
  const chapterFiles = safeChapters.map((chapter, index) => [`EPUB/chapter${index + 1}.xhtml`, xmlFile(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${safeLanguage}"><head><title>${xmlEscape(chapter.title)}</title><link rel="stylesheet" type="text/css" href="styles.css"/></head><body><h1>${xmlEscape(chapter.title)}</h1>${htmlBlocks(chapter.content)}</body></html>`)]);
  const contentOpf = xmlFile(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${safeLanguage}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">${uuid}</dc:identifier><dc:title>${xmlEscape(safeTitle)}</dc:title><dc:language>${safeLanguage}</dc:language>${safeAuthor ? `<dc:creator>${xmlEscape(safeAuthor)}</dc:creator>` : ""}<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}</meta></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="css" href="styles.css" media-type="text/css"/>${manifest}</manifest><spine>${spine}</spine></package>`);
  const nav = xmlFile(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${safeLanguage}"><head><title>${xmlEscape(safeTitle)} contents</title></head><body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${navItems}</ol></nav></body></html>`);
  const container = xmlFile(`<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const style = "body{font-family:serif;line-height:1.55;margin:5%;}h1,h2,h3{font-family:sans-serif;color:#243449;}p{margin:0 0 1em}.bullet{margin-left:1.2em}";
  const mimetype = strToU8("application/epub+zip");
  const entries = { mimetype: [mimetype, { level: 0 }], "META-INF/container.xml": strToU8(container), "EPUB/content.opf": strToU8(contentOpf), "EPUB/nav.xhtml": strToU8(nav), "EPUB/styles.css": strToU8(style) };
  for (const [path, content] of chapterFiles) entries[path] = strToU8(content);
  const bytes = zipSync(entries, { level: 6 });
  if (bytes.byteLength > 2 * 1024 * 1024) throw new Error("This generated document exceeds the 2 MiB file limit.");
  return bytes;
}
