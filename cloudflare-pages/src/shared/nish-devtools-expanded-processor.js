import { NISH_DEVTOOL_BY_SLUG } from "./nish-devtools-catalog.js";
import { EXPANDED_NISH_DEVTOOL_BY_SLUG } from "./nish-devtools-expanded-catalog.js";
import { runExpandedCalculatorTool } from "./nish-devtools-expanded-calculators.js";
import { runExpandedDesignTool } from "./nish-devtools-expanded-design.js";
import { runExpandedMediaTool } from "./nish-devtools-expanded-media.js";
import { runExpandedCodeTool, runExpandedTextTool } from "./nish-devtools-expanded-text.js";
import { runExpandedDocumentTool } from "./nish-devtools-expanded-documents.js";
import { runExpandedSecurityTool } from "./nish-devtools-expanded-security.js";
import { runExpandedDeviceTool, runExpandedGameTool, runExpandedPlannerTool } from "./nish-devtools-expanded-planning.js";
import { runExpandedLocalMediaTool } from "./nish-devtools-expanded-local-media.js";
import { runRequestedExpandedTool, REQUESTED_DEVTOOL_SLUGS } from "./nish-devtools-requested-tools.js";
import { textResult } from "./nish-devtools-expanded-utils.js";
import { REPLACEMENT_TOOL_SLUGS, runReplacementTool } from "./nish-devtools-replacement-processor.js";

const ARRAY=Array.isArray;
const asFiles=files=>(ARRAY(files)?files:files?[files]:[]).filter(Boolean);
const TEXT_SLUGS=new Set(["roman-tajweed-phonetic-reader"]);
const PLANNER_SLUGS=new Set(["breathing-box-calm-guide","flashcard-spaced-deck","habit-streak-heatmap","packing-travel-checklist","wedding-event-budget-planner","gift-wishlist-organizer"]);
const GAME_SLUGS=new Set(["big-o-algorithm-visualizer","regex-crossword-daily-puzzle"]);
const LOCAL_MEDIA_SLUGS=new Set(["coffee-tea-brew-timer","pomodoro-ambient-soundscape","hearing-frequency-sweep","bpm-tap-tempo-analyzer","guitar-piano-chord-finder","youtube-chapter-timestamp-editor","podcast-audiogram-wave-maker","voice-recorder-trimmer-local","text-to-speech-reader-local"]);
const SECURITY_SLUGS=new Set(["jwt-debugger-signer","web-crypto-hash-hmac","rsa-ecdsa-keypair-generator","ssl-cert-pem-decoder","uuid-ulid-nanoid-generator"]);
const DEVICE_SLUGS=new Set(["screen-ruler-protractor","user-agent-browser-fingerprint","webrtc-mic-camera-diagnostics","localstorage-indexeddb-inspector","keyboard-keycode-event-debugger"]);
const DOC_SLUGS=new Set(["resume-cv-clean-builder","invoice-receipt-generator","pdf-merge-split-reorder","pdf-watermark-page-numbers","citation-apa-mla-builder","table-csv-markdown-excel-studio"]);
const CODE_SLUGS=new Set([
  "cron-expression-visual-builder","regex-visual-railroad-tester","diff-side-by-side-merge","sql-formatter-schema-builder","graphql-query-schema-formatter","openapi-swagger-previewer","docker-compose-visual-builder","nginx-caddy-config-generator","github-actions-workflow-maker","tsconfig-packagejson-builder","tailwind-class-sorter-converter","unicode-utf8-hex-inspector","binary-hex-float-ieee754","endianness-bitwise-playground","mock-json-fake-data-factory","json-schema-validator-gen","yaml-toml-ini-json-studio","url-query-parser-builder","websocket-sse-stream-tester","cors-csp-header-builder","html-entity-xss-sanitizer","javascript-ast-minifier-beautifier","markdown-github-readme-builder","conventional-commit-changelog","semver-range-tester","ascii-table-control-chars","http-curl-har-inspector","sqlite-wasm-csv-query","robots-llms-txt-generator"
]);
const IMAGE_SLUGS=new Set(["image-collage-grid-maker","mockup-browser-window-framer","image-exif-metadata-wiper","color-blindness-simulator","ascii-braille-image-art","base64-image-data-uri-studio"]);
const DESIGN_SLUGS=new Set(["mind-map-visual-node","math-equation-grapher","certificate-award-maker","qr-art-styled-customizer","signature-pad-transparent-png","wcag-contrast-palette-fixer","pixel-art-sprite-editor","meme-comic-strip-maker","social-link-in-bio-preview","word-cloud-visual-generator","timeline-infographic-maker","comparison-vs-table-card","flowchart-mermaid-live","css-grid-template-area-draw","css-animation-keyframes-studio","svg-path-visualizer-optimizer","color-space-oklch-lab-p3","easing-spring-physics-sim","canvas-particle-shader-sandbox","favicon-app-icon-manifest-pack"]);
const DESIGN_CODE_SLUGS=new Set(["css-grid-playground","flexbox-playground","css-clamp-calculator","css-shadow-builder","border-radius-builder","css-animation-generator","media-query-builder"]);

async function legacyFallback(slug,input,files,options){
  try{
    const mod=await import("./nish-devtools-extra.js");
    if(typeof mod.runExpandedLegacyNishDevTool==="function")return await mod.runExpandedLegacyNishDevTool(slug,input,files,options);
  }catch(error){
    if(!/not available|not registered|not implemented/i.test(error?.message||""))throw error;
  }
  throw new Error(`The browser-only processor for “${slug}” is not available yet.`);
}
function isPlaceholder(result){return !result||result.filename==="design-output.txt"||result.filename==="planner.json"&&result.text==="";}

export async function runExpandedNishDevTool(slug,input="",files=[],options={}){
  const tool=EXPANDED_NISH_DEVTOOL_BY_SLUG.get(slug);
  if(!tool)throw new Error(`Unknown expanded tool: ${slug}`);
  const fileList=asFiles(files),workspace=tool.workspace;
  if(tool.userToolGroup){
    const processor=tool.userToolProcessor||tool.processor||slug;
    if(tool.userToolGroup==="video"){const module=await import("./nish-devtools-user-av.js");return module.runUserMediaTool(processor,input,fileList,options);}
    if(tool.userToolGroup==="design"){const module=await import("./nish-devtools-user-media.js");return module.runUserDesignTool(processor,input,fileList,options);}
    if(tool.userToolGroup==="everyday"){const module=await import("./nish-devtools-user-everyday.js");return module.runUserEverydayTool(processor,input,options);}
    if(tool.userToolGroup==="developer"){const module=await import("./nish-devtools-user-developer.js");return module.runUserDeveloperTool(processor,input,fileList,options);}
    throw new Error(`Unknown draft tool group “${tool.userToolGroup}”.`);
  }
  if(REQUESTED_DEVTOOL_SLUGS.has(slug))return runRequestedExpandedTool(slug,input,fileList,options,{signal:options?.signal});
  if(REPLACEMENT_TOOL_SLUGS.has(slug))return runReplacementTool(slug,input,fileList,options);
  if(TEXT_SLUGS.has(slug)||tool.category==="Text & Fonts")return runExpandedTextTool(slug,input,options);
  if(LOCAL_MEDIA_SLUGS.has(slug))return runExpandedLocalMediaTool(slug,input,fileList,options);
  if(DOC_SLUGS.has(slug)||workspace==="document"){
    try{return await runExpandedDocumentTool(slug,input,fileList,options);}catch(error){if(!String(error?.message||"").startsWith("No document processor is registered"))throw error;return legacyFallback(slug,input,fileList,options);}
  }
  if(SECURITY_SLUGS.has(slug)||workspace==="security"){
    try{return await runExpandedSecurityTool(slug,input,fileList,options);}catch(error){if(!String(error?.message||"").startsWith("No browser-local security processor is registered"))throw error;return legacyFallback(slug,input,fileList,options);}
  }
  if(workspace==="calculator")return runExpandedCalculatorTool(slug,input,fileList,options);
  if(DESIGN_CODE_SLUGS.has(slug))return runExpandedCodeTool(slug,input,options,fileList);
  if(PLANNER_SLUGS.has(slug)||workspace==="planner"){
    try{return await runExpandedPlannerTool(slug,input,options);}catch(error){if(!String(error?.message||"").startsWith("No local planner processor is registered"))throw error;return legacyFallback(slug,input,fileList,options);}
  }
  if(GAME_SLUGS.has(slug)||workspace==="game")return runExpandedGameTool(slug,input,options);
  if(DEVICE_SLUGS.has(slug)||workspace==="device"){
    try{return await runExpandedDeviceTool(slug,input,fileList,options);}catch(error){if(!String(error?.message||"").startsWith("No browser-local device processor is registered"))throw error;return legacyFallback(slug,input,fileList,options);}
  }
  if(IMAGE_SLUGS.has(slug)||slug==="palette-contrast-matrix")return runExpandedDesignTool(slug,input,fileList,options);
  if(workspace==="image")return runExpandedMediaTool(slug,fileList,options);
  if(DESIGN_SLUGS.has(slug)||workspace==="design"){
    const result=await runExpandedDesignTool(slug,input,fileList,options);
    if(isPlaceholder(result))return legacyFallback(slug,input,fileList,options);
    return result;
  }
  if(workspace==="media")return runExpandedMediaTool(slug,fileList,options);
  if(workspace==="code"){
    const result=await runExpandedCodeTool(slug,input,options,fileList);
    if(result?.filename&&result.filename!=="design-output.txt")return result;
    return legacyFallback(slug,input,fileList,options);
  }
  const meta=NISH_DEVTOOL_BY_SLUG.get(slug);
  if(meta)return legacyFallback(slug,input,fileList,options);
  return textResult(JSON.stringify({tool:slug,workspace,options},null,2),`${slug}-report.json`,"application/json");
}
