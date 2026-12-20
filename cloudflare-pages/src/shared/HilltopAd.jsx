import { useEffect, useRef, useState } from "react";
import "./HilltopAd.css";

const HILLTOP_ZONE_7656109 = "https://juvenilechoice.com/bzXoVXs.dAGcld0nYvWpce/Wenmh9/u/Z/UEl/kcPDTnc/2MNSTBYqxCM/DSkgtNNWznYv1GN/jME_xfMYwa";

export default function HilltopAd() {
  const slotRef = useRef(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return undefined;

    // Equivalent to HilltopAds' Zone 7656109 loader, mounted only in the
    // Cloudflare login/signup and dashboard views.
    const script = document.createElement("script");
    script.settings = {};
    script.src = HILLTOP_ZONE_7656109;
    script.async = true;
    script.referrerPolicy = "no-referrer-when-downgrade";
    const handleError = () => setUnavailable(true);
    script.addEventListener("error", handleError, { once: true });
    slot.appendChild(script);

    return () => {
      script.removeEventListener("error", handleError);
      script.remove();
    };
  }, []);

  return (
    <aside className="hilltopAd" aria-label="Advertisement">
      <span className="hilltopAdLabel">Advertisement</span>
      <div className="hilltopAdContent" ref={slotRef}>
        {unavailable && <span className="hilltopAdFallback" role="status">Ad unavailable. You can continue using the service.</span>}
      </div>
    </aside>
  );
}
