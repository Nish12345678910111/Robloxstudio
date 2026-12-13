import { useEffect } from "react";
import { applyDocumentSeo } from "./document-seo.js";

export function usePageMeta(metadata) {
  useEffect(() => applyDocumentSeo(metadata), [metadata]);
}
