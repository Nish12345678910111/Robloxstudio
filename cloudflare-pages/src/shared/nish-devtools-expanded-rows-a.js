const defineRows = (category, workspace, source) => source.trim().split(/\r?\n/).filter(Boolean).map(line => {
  const [slug, title, description] = line.split("|");
  return { slug, title, description, category, workspace };
});

export const EXPANDED_ROWS_A = Object.freeze([
  ...defineRows("Text & Fonts", "code", `
title-case-converter|Title Case Converter|Capitalize headings in headline style while keeping short connector words readable.
sentence-case-converter|Sentence Case Converter|Turn pasted text into clean sentence case while preserving line breaks.
alternating-case-converter|Alternating Case Text Maker|Alternate upper and lowercase characters for playful captions and usernames.
inverse-case-converter|Inverse Case Text Converter|Swap uppercase and lowercase letters without changing punctuation or spacing.
slug-generator|URL Slug Generator|Create clean lowercase URL slugs from titles with configurable separators.
filename-sanitizer|Safe Filename Cleaner|Replace unsafe filename characters and remove duplicate spaces before saving a file.
accent-remover|Accent & Diacritic Remover|Create ASCII-friendly text by removing combining marks from accented letters.
smart-quotes-converter|Smart Quotes Converter|Swap straight quotes for curly typography marks or normalize curly quotes back.
quote-normalizer|Quotation Mark Formatter|Convert mixed quotation marks to a consistent single- or double-quote style.
emoji-remover|Emoji Remover|Remove emoji symbols from pasted text while preserving words, punctuation, and line breaks.
emoji-finder|Emoji Finder & Counter|List emoji characters found in text and show their counts and character positions.
unicode-inspector|Unicode Character Inspector|Inspect each character's code point, category, UTF-8 size, and visible whitespace.
unicode-escape-codec|Unicode Escape Encoder & Decoder|Convert Unicode characters to JavaScript escape sequences and decode them locally.
character-frequency-analyzer|Character Frequency Analyzer|Count letters, digits, spaces, and punctuation and sort the most common characters.
word-frequency-analyzer|Word Frequency Analyzer|Rank repeated words in a passage while ignoring case and optional stop words.
reading-time-estimator|Reading Time Estimator|Estimate reading time from the word count and an adjustable reading speed.
flesch-readability-checker|Flesch Readability Checker|Estimate Flesch reading ease and grade level from plain text in this tab.
syllable-counter|Syllable Counter|Estimate syllables per word and show a compact breakdown for a passage.
line-wrap-formatter|Line Wrap Formatter|Wrap paragraphs at a chosen column width without splitting long words.
paragraph-joiner|Paragraph Joiner|Join selected lines into paragraphs using a chosen separator and blank-line policy.
paragraph-splitter|Paragraph Splitter|Split pasted prose into numbered paragraphs using blank lines or sentence boundaries.
line-break-normalizer|Line Break Converter|Normalize Windows, Unix, or classic Mac line endings for consistent text files.
blank-line-compressor|Blank Line Compressor|Collapse repeated blank lines while keeping a chosen amount of paragraph spacing.
line-reverser|Reverse Line Order|Reverse a list from bottom to top without changing the text inside each line.
word-order-reverser|Reverse Word Order|Reverse the order of words in each sentence while keeping punctuation attached.
duplicate-word-cleaner|Repeated Word Cleaner|Find and remove accidental adjacent repeated words such as “the the”.
repeated-line-counter|Repeated Line Counter|Group identical lines and report how often each appears in a list.
text-repeat-generator|Text Repeater|Repeat a phrase a chosen number of times with a custom separator.
random-word-picker|Random Word Picker|Pick one or more words from a pasted list using browser randomness.
word-shuffler|Word Order Shuffler|Shuffle words within each line to make a quick randomized word exercise.
character-shuffler|Character Shuffler|Reorder characters in a short phrase while keeping whitespace positions stable.
palindrome-checker|Palindrome Checker|Check whether text reads the same forward and backward after optional cleanup.
anagram-checker|Anagram Checker|Compare two phrases by normalized letter counts to test whether they are anagrams.
character-remapper|Character Mapping Replacer|Replace selected characters using a clear source-to-target mapping table.
inline-text-diff|Inline Text Diff Viewer|Compare two short passages and highlight changed, added, and removed words.
markdown-table-builder|Markdown Table Builder|Turn rows of pasted tab- or comma-separated values into a Markdown table.
bullet-list-formatter|Bullet List Formatter|Clean a list and apply consistent bullet characters and indentation.
numbered-list-formatter|Numbered List Formatter|Convert lines into a numbered list with configurable starting number and style.
blockquote-formatter|Markdown Blockquote Formatter|Prefix each non-empty line with Markdown quote markers for notes and drafts.
template-variable-filler|Text Template Variable Filler|Replace {{variable}} placeholders with values from a small local key-value form.
ascii-art-text-renderer|ASCII Text Banner Renderer|Render short text with a block-letter font and preview the fixed-width result.
ascii-table-reference|ASCII Table Explorer|Browse printable ASCII characters by decimal, hexadecimal, and keyboard notation.
unicode-escape-converter|HTML & Unicode Escape Converter|Convert special characters to numeric HTML entities or decode entities to readable text.
mojibake-repair-tool|Mojibake Text Repair|Repair common UTF-8 text that was mistakenly decoded as Western Latin characters.
number-to-words-converter|Number to Words Converter|Spell out whole numbers and decimal amounts in English for forms and invoices.
paragraph-readability-analyzer|Paragraph Readability Analyzer|Summarize sentence length, paragraph balance, and long-word density.
line-length-analyzer|Line Length Analyzer|Measure line widths and flag rows that exceed a chosen editor column limit.
pii-text-scrubber|Personal Data Text Scrubber|Mask email addresses, phone numbers, and payment-card-like strings before sharing notes.
email-obfuscator|Email Address Obfuscator|Turn email addresses into safe HTML entities or a readable anti-spam display string.
phone-number-formatter|Phone Number Formatter|Normalize a phone number's spacing and optional country prefix without contacting a service.
markup-to-plain-text|Markup to Plain Text Extractor|Remove common Markdown and lightweight markup while keeping headings and list text.
html-to-plain-text-cleaner|HTML Snippet to Plain Text|Strip tags and decode common entities from a pasted HTML fragment without rendering it.
json-string-escaper|JSON String Escaper|Escape a plain string for safe inclusion inside a JSON string literal.
json-string-unescaper|JSON String Unescaper|Decode a quoted JSON string literal into readable text with validation.
text-citation-formatter|Text Citation Formatter|Format author, title, date, and source fields into a compact citation template.
`),
  ...defineRows("Code & Data", "code", `
html-formatter|HTML Formatter & Indenter|Indent nested HTML tags and normalize whitespace for easier source review.
html-minifier|HTML Minifier|Remove safe comments and unnecessary whitespace from a pasted HTML fragment.
xml-formatter|XML Pretty Printer|Format XML-like markup with readable indentation and clear nesting.
xml-validator|XML Structure Checker|Check basic XML tag pairing and report the line where a structure appears malformed.
html-attribute-escaper|HTML Attribute Escaper|Escape a string for safe use as an HTML attribute value.
html-to-jsx|HTML to JSX Converter|Convert common HTML attributes and self-closing tags to JSX conventions.
json-path-explorer|JSON Path Explorer|Enter a JSONPath-style key path and inspect the matching local values.
json-flattener|JSON Object Flattener|Flatten nested JSON objects into dotted-key records for spreadsheet-friendly review.
json-unflattener|Dotted JSON Key Unflattener|Rebuild nested JSON objects from dotted paths and scalar values.
json-array-sorter|JSON Array Sorter|Sort an array of JSON objects by a selected property and value type.
json-key-renamer|JSON Key Renamer|Rename one object property throughout a JSON document without changing its values.
json-value-replacer|JSON Value Replacer|Replace exact JSON scalar values while preserving the surrounding data structure.
json-type-report|JSON Type & Shape Report|Summarize object keys, array sizes, data types, and nesting depth in JSON.
jsonl-prettifier|JSON Lines Formatter|Validate and pretty-print each JSON Lines record independently with row numbers.
jsonl-to-csv|JSON Lines to CSV|Convert JSON Lines records into a quoted CSV table with a unified header.
csv-transposer|CSV Row and Column Transposer|Swap rows and columns in a small CSV or TSV grid while preserving quoted cells.
csv-column-selector|CSV Column Picker|Choose a subset of table columns by header and export the selected fields.
csv-summary-stats|CSV Summary Statistics|Calculate row counts, empty-cell totals, distinct values, and numeric summaries by column.
csv-duplicate-remover|CSV Duplicate Row Remover|Remove duplicate table rows using selected columns or a whole-row comparison.
csv-delimiter-converter|CSV Delimiter Converter|Convert quoted delimited text between commas, tabs, semicolons, and pipes.
csv-to-markdown-table|CSV to Markdown Table|Create a readable Markdown table from a quoted CSV or tab-separated file.
csv-formula-escaper|Spreadsheet Formula Injection Guard|Prefix risky spreadsheet cells so imported CSV values stay plain text in common spreadsheet apps.
sql-insert-generator|SQL INSERT Statement Generator|Turn a CSV header and row set into bounded SQL INSERT statements.
sql-in-list-builder|SQL IN Clause Builder|Format a pasted list as a safely quoted SQL IN clause for review.
sql-literal-escaper|SQL String Literal Escaper|Escape quotes and control characters for a SQL text literal; it does not execute SQL.
sql-schema-summary|SQL Schema Summarizer|Extract table and column names from simple CREATE TABLE statements.
css-variable-extractor|CSS Custom Property Extractor|List CSS custom properties and their values from a local stylesheet snippet.
css-variable-builder|CSS Variable Palette Builder|Build a reusable :root block from named colors and spacing tokens.
css-grid-playground|CSS Grid Layout Playground|Adjust columns, gaps, and alignment in a live visual grid preview and copy its CSS.
flexbox-playground|Flexbox Layout Playground|Change direction, wrapping, and alignment in an interactive flex layout preview.
css-clamp-calculator|CSS Fluid Type Clamp Calculator|Calculate a responsive clamp() expression from viewport and font-size bounds.
css-shadow-builder|CSS Box Shadow Visual Builder|Tune blur, spread, offsets, and color on a live shadow preview.
border-radius-builder|Border Radius Shape Studio|Set each corner independently and preview the resulting CSS shape.
css-animation-generator|CSS Keyframe Animation Builder|Configure a simple loop, duration, and easing then export CSS keyframes.
media-query-builder|Responsive CSS Breakpoint Builder|Choose a device-width range and generate a readable media query block.
html-meta-generator|HTML Meta Tag Composer|Create escaped title, description, and viewport tags for a page head.
open-graph-tag-generator|Open Graph Preview & Tag Builder|Preview a social share card and export its Open Graph meta tags.
robots-txt-builder|Robots.txt Rule Builder|Compose crawl allow and disallow rules with a validation preview.
sitemap-xml-builder|XML Sitemap Entry Builder|Build a small sitemap from a pasted list of public URLs with safe XML escaping.
markdown-toc-generator|Markdown Table of Contents Generator|Create anchor links from Markdown headings and preview the generated list.
markdown-link-auditor|Markdown Link Inventory|List HTTP links and local references from Markdown without making network requests.
gitignore-builder|Gitignore Rule Builder|Combine common project ignore presets and custom patterns into a .gitignore file.
env-file-scrubber|Environment File Secret Masker|Mask likely credential values in a pasted .env file before sharing examples.
semver-comparator|Semantic Version Comparator|Compare two semantic version strings and explain their major, minor, and patch order.
semver-bumper|Semantic Version Bumper|Increase the major, minor, patch, or prerelease part of a semantic version.
http-header-analyzer|HTTP Header Text Inspector|Inspect a pasted header block and group repeated, malformed, and security-related fields.
query-string-parser|URL Query String Inspector|Parse query parameters from a URL and show duplicate keys and decoded values.
query-string-builder|URL Query String Builder|Build an encoded query string from key-value rows with repeatable parameters.
url-component-inspector|URL Component Inspector|Break a URL into protocol, host, path, query, and fragment components locally.
code-metrics-counter|Code Metrics Counter|Count lines, tokens, comments, and approximate source size for pasted code.
code-comment-stripper|Code Comment Stripper|Remove common single-line and block comments from source text while preserving strings.
code-line-numberer|Code Line Numbering Tool|Add stable line numbers and export a readable source listing.
shell-quote-escaper|Shell Argument Quoter|Quote one value for POSIX shell display without executing any command.
regex-pattern-explainer|Regex Pattern Explainer|Break down common JavaScript regex tokens into a readable, non-executing explanation.
typescript-interface-generator|JSON to TypeScript Interface|Infer TypeScript interface declarations from a JSON example.
json-schema-type-generator|JSON Shape to Type Alias|Infer a TypeScript type alias from a JSON sample, including optional fields.
json-diff-viewer|Structured JSON Diff Viewer|Compare two JSON values and list paths whose values were added, removed, or changed.
json-pointer-inspector|JSON Pointer Explorer|Resolve an RFC 6901-style pointer against a JSON document and show the selected value.
js-string-escaper|JavaScript String Literal Builder|Escape text into a single- or double-quoted JavaScript string literal.
js-regex-literal-builder|JavaScript Regex Literal Builder|Validate a pattern and flags, then format a safe JavaScript regular-expression literal.
`),
  ...defineRows("Images & Design", "image", `
image-crop-studio|Image Crop Studio|Select a crop ratio and position, preview a local photo, and export the cropped image.
photo-rotation-studio|Photo Rotation Studio|Rotate a local image by a chosen angle and save a new PNG copy.
image-mirror-studio|Image Mirror Studio|Flip a photo horizontally or vertically with a live preview and local export.
image-grayscale-filter|Grayscale Photo Filter|Preview and export a black-and-white version of a local image.
image-sepia-filter|Sepia Photo Filter|Apply an adjustable warm sepia tone to a local photo in the browser.
image-negative-filter|Image Negative Filter|Invert image colors on a live canvas and export the result locally.
image-pixelation-studio|Pixelation Effect Studio|Choose a pixel block size and preview a mosaic effect on a local image.
image-posterize-filter|Posterize Image Filter|Reduce a photo to a chosen number of tonal bands for a poster effect.
image-hue-shift-studio|Image Hue Shift Studio|Adjust hue and saturation sliders and preview the color shift before export.
image-tone-adjuster|Image Brightness & Contrast|Tune brightness and contrast on a local image with instant visual feedback.
image-saturation-adjuster|Image Saturation Adjuster|Increase or mute color saturation with a browser-side image preview.
image-gaussian-blur-studio|Image Blur Studio|Choose a blur radius and preview a softened copy of an uploaded image.
image-border-designer|Image Border Designer|Choose a border color and thickness and preview a framed image.
image-rounded-corner-maker|Rounded Corner Image Maker|Set corner radius and background transparency before exporting a rounded PNG.
image-background-matte|Image Background Matte Tool|Place a transparent image on a selected solid-color canvas background.
image-drop-shadow-maker|Image Drop Shadow Maker|Adjust shadow blur, offset, and color around a local image preview.
image-duotone-studio|Duotone Photo Studio|Map image shadows and highlights to two colors and preview the duotone result.
image-halftone-maker|Halftone Image Maker|Convert a local image into a coarse dot-screen effect with an adjustable cell size.
photo-vintage-studio|Vintage Photo Studio|Tune a local photo with a warm vintage tint, faded contrast, and fine grain.
photo-sketch-effect|Pencil Sketch Photo Effect|Create a lightweight grayscale edge-sketch approximation from a local image.
photo-film-grain-effect|Film Grain Photo Effect|Add adjustable monochrome grain over a local photo preview.
photo-glow-effect|Soft Glow Photo Effect|Blend a blurred image layer back into a local photo for a soft glow look.
image-color-overlay|Image Color Overlay Studio|Blend a chosen tint over a local photo and export a new image.
image-grid-overlay|Image Grid Overlay Preview|Overlay a configurable alignment grid on an image and export a reference copy.
image-watermark-pattern|Repeating Image Watermark|Tile a short text watermark across an image with adjustable spacing and opacity.
photo-strip-builder|Photo Strip Maker|Arrange several uploaded photos in a vertical strip with captions and spacing.
polaroid-frame-studio|Polaroid Frame Studio|Place a photo in a printable instant-film frame with a custom caption.
photo-contact-sheet-maker|Photo Contact Sheet Maker|Create a labeled contact sheet from multiple local images in chosen rows and columns.
image-before-after-reviewer|Before and After Image Comparison|Load two images into a draggable split-view comparison and export a side-by-side proof.
image-transparency-checker|PNG Transparency Checker|Preview transparency against a checkerboard and report alpha-channel coverage.
image-dimensions-inspector|Image Dimensions & Size Inspector|Read local image dimensions, aspect ratio, file size, and estimated print size.
color-shades-generator|Color Shades Generator|Create a set of lighter and darker color swatches from a chosen base color.
color-tint-shade-mixer|Color Tint & Shade Mixer|Mix a base color with white or black and preview the resulting palette.
color-harmony-wheel|Color Harmony Wheel|Explore complementary, analogous, triadic, and split-complementary color combinations.
gradient-palette-maker|Gradient Palette Maker|Choose two or more colors and preview evenly spaced intermediate swatches.
css-color-token-builder|CSS Color Token Builder|Name a small color palette and export CSS custom properties with swatches.
contrast-pair-finder|Accessible Contrast Pair Finder|Adjust foreground and background colors and inspect their WCAG contrast ratio.
brand-color-planner|Brand Color Planner|Assemble primary, secondary, accent, and neutral colors in a live brand board.
design-system-color-scale|Design System Color Scale|Generate numbered light-to-dark color tokens for a design-system palette.
web-safe-color-browser|Web Safe Color Explorer|Browse a compact color grid and copy a selected hexadecimal color.
gradient-background-studio|CSS Gradient Background Studio|Build a multi-stop gradient with interactive color stops and copy the CSS.
pattern-background-designer|CSS Pattern Background Designer|Create a subtle repeating stripe or dot background and preview its CSS.
typography-scale-planner|Responsive Typography Scale Planner|Choose a base size and ratio to preview a responsive heading scale.
font-pairing-preview|Font Pairing Preview Board|Compare browser-installed font pairings in a live heading and body-text preview.
social-post-resizer|Social Post Canvas Resizer|Choose a common square or landscape post canvas and preview safe content margins.
story-canvas-studio|Vertical Story Canvas Studio|Design a 9:16 story canvas with safe zones and a downloadable blank PNG template.
poster-layout-preview|Poster Layout Previewer|Preview title, subtitle, and date hierarchy on a printable poster canvas.
presentation-slide-grid|Presentation Slide Grid Planner|Build a visual slide grid and export a simple layout guide as SVG.
favicon-svg-maker|Text Favicon SVG Maker|Choose initials, color, and shape to create a compact standalone SVG favicon.
pixel-art-studio|Pixel Art Photo Converter|Reduce a local photo to a small pixel-art canvas with adjustable block size.
aspect-ratio-crop-planner|Aspect Ratio Crop Planner|Preview common landscape, portrait, and square crops before saving an image.
safe-area-overlay-preview|Social Image Safe-Area Overlay|Display platform-style safe margins over a local image for text placement checks.
palette-contrast-matrix|Palette Contrast Matrix|Compare each color in a small palette against the others in an accessible matrix.
svg-shape-maker|SVG Shape Generator|Compose a simple circle, rectangle, polygon, or star and export a clean SVG file.
svg-icon-composer|SVG Icon Composer|Combine basic geometric strokes into a small reusable monochrome SVG icon.
`),
  ...defineRows("PDF & Documents", "document", `
pdf-page-counter|PDF Page Counter|Open a local PDF and report page count, dimensions, and document metadata.
pdf-page-numberer|PDF Page Number Stamper|Add page numbers to a new copy of a local PDF with position and format controls.
pdf-header-footer-stamper|PDF Header and Footer Stamper|Place short header and footer text on each page of a local PDF copy.
pdf-text-watermarker|PDF Text Watermark Stamper|Add a diagonal text watermark to pages of a local PDF without changing the original.
pdf-selected-page-rotator|Selected PDF Page Rotator|Rotate chosen PDF pages by 90, 180, or 270 degrees and export a new copy.
pdf-page-deleter|PDF Page Deleter|Remove selected page numbers from a PDF and export the remaining pages.
pdf-page-reorder-planner|PDF Page Reorder Tool|Arrange PDF pages in a typed order and preview the new page sequence.
pdf-page-duplicator|PDF Page Duplicator|Duplicate selected pages in a new PDF copy for handouts or print sets.
pdf-blank-page-inserter|PDF Blank Page Inserter|Insert blank pages before chosen page numbers in a local PDF copy.
pdf-metadata-editor|PDF Metadata Editor|Update title, author, subject, and keywords in a local PDF file.
pdf-page-size-report|PDF Page Size Report|List page dimensions and orientation for every page in a local PDF.
pdf-odd-even-rotator|PDF Odd and Even Page Rotator|Apply separate rotations to odd and even PDF pages for scanning corrections.
pdf-booklet-imposer|PDF Booklet Imposer|Reorder an even-sized PDF page set into printer-friendly booklet spreads.
pdf-size-estimator|PDF File Size Inspector|Report the local PDF byte size and page count with an estimated per-page average.
pdf-page-range-planner|PDF Page Range Planner|Validate a list of page ranges and show the pages that would be selected.
pdf-merge-order-planner|PDF Merge Order Planner|Arrange multiple PDF filenames in a merge queue and save an order manifest.
text-to-pdf-maker|Text to PDF Maker|Create a paginated PDF from plain text with selectable page size and margins.
markdown-to-printable-pdf|Markdown Print Sheet Maker|Turn basic Markdown headings and paragraphs into a printable local PDF.
receipt-pdf-maker|Receipt PDF Maker|Create a clean printable receipt PDF from seller, date, and line-item details.
quotation-pdf-maker|Quotation PDF Maker|Generate a printable quote with item quantities, rates, and a calculated total.
resume-pdf-builder|Resume PDF Builder|Arrange contact, experience, and skills fields into a simple one-page resume PDF.
cover-letter-builder|Cover Letter Document Builder|Fill a structured cover-letter form and export a polished PDF or text copy.
meeting-minutes-pdf|Meeting Minutes PDF Builder|Create a printable meeting record with attendees, decisions, and action items.
checklist-pdf-maker|Printable Checklist Maker|Create a checkbox-style printable PDF checklist from a local list of tasks.
packing-slip-pdf-maker|Packing Slip PDF Maker|Build a packing slip with order details and item quantities for printing.
purchase-order-pdf|Purchase Order PDF Builder|Generate a purchase order with vendor, item, quantity, and reference fields.
expense-report-pdf|Expense Report PDF Builder|Summarize expense rows and export a printable local PDF report.
label-sheet-maker|Printable Label Sheet Designer|Arrange short labels in a printable grid and export a simple PDF sheet.
certificate-pdf-maker|Certificate PDF Maker|Create a printable award certificate with recipient, title, and date fields.
printable-calendar-pdf|Printable Monthly Calendar|Choose a month and year to create a local printable monthly calendar PDF.
document-paginator|Text Document Page Break Preview|Preview how a text document wraps across pages at a selected paper size.
page-margin-planner|Print Page Margin Planner|Preview printable margins and text area for common page sizes.
text-page-break-preview|Text Page Break Planner|Estimate page breaks from font size, line spacing, and page-height settings.
reading-log-pdf|Reading Log PDF Maker|Create a printable book-reading log with dates, pages, and notes columns.
weekly-report-pdf|Weekly Report PDF Builder|Collect weekly highlights, blockers, and next steps into a one-page PDF report.
`),
]);
