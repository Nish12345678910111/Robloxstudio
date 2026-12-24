export const SPA_NAVIGATION_EVENT = "nish:locationchange";

export function pushSpaRoute(state, url) {
  window.history.pushState(state, "", url);
  window.dispatchEvent(new Event(SPA_NAVIGATION_EVENT));
}
