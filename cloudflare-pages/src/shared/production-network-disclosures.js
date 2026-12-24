export const PRODUCTION_NETWORK_DISCLOSURES = Object.freeze({
  "api-tester": "When you press Send, your browser sends the HTTPS URL (including its path and query), selected method, optional custom request headers, and—only for POST, PUT, or PATCH—the body you entered (up to 200,000 characters) directly to that server. The destination can see your network address and standard request metadata. Browser-managed cookies and the referrer are omitted; redirects are blocked and the destination's CORS policy applies. No Nish proxy is used. Custom headers or bodies can contain secrets, so send them only to a server you trust.",
  "api-response-viewer": "When you press Send, your browser makes a direct GET request to the HTTPS URL (including its path and query), with no request body or custom headers. The destination can see your network address and standard request metadata. Browser-managed cookies and the referrer are omitted; redirects are blocked and the destination's CORS policy applies. No Nish proxy is used.",
  "youtube-thumbnail": "After you generate a preview, your browser loads the selected public thumbnail directly from img.youtube.com. The video ID is part of the image URL, and the image host can see your network address and standard request metadata. The referrer is omitted; browser privacy settings govern any cookies for that external host. No Nish proxy is used.",
});

export function getProductionNetworkDisclosure(kind) {
  return PRODUCTION_NETWORK_DISCLOSURES[kind] || "This tool's calculations and selected-file operations run in your browser. Review any optional external request or handoff before sending information.";
}
