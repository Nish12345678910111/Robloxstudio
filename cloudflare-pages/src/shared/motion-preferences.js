const REDUCE_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function isLowPowerDevice() {
  if (typeof navigator === "undefined") return false;
  const cores = Number(navigator.hardwareConcurrency || 0);
  const memory = Number(navigator.deviceMemory || 0);
  const saveData = navigator.connection?.saveData === true;
  return saveData || (cores > 0 && cores <= 4) || (memory > 0 && memory <= 4);
}

/** Apply one site-wide motion mode and keep it in sync with OS preference changes. */
export function configureMotionPreference() {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const root = document.documentElement;
  const media = typeof window.matchMedia === "function" ? window.matchMedia(REDUCE_MOTION_QUERY) : null;
  const lowPower = isLowPowerDevice();
  const update = () => {
    const mode = media?.matches ? "reduced" : lowPower ? "limited" : "full";
    root.dataset.motion = mode;
    root.classList.toggle("motion-reduced", mode === "reduced");
    root.classList.toggle("motion-limited", mode === "limited");
  };
  update();
  if (media?.addEventListener) media.addEventListener("change", update);
  else media?.addListener?.(update);
  return () => {
    if (media?.removeEventListener) media.removeEventListener("change", update);
    else media?.removeListener?.(update);
    delete root.dataset.motion;
    root.classList.remove("motion-reduced", "motion-limited");
  };
}
