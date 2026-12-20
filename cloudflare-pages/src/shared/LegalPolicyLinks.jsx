import "./legal-policy-links.css";

export default function LegalPolicyLinks({ className = "" }) {
  const classes = ["legal-policy-links", className].filter(Boolean).join(" ");
  return (
    <nav className={classes} aria-label="Legal policies">
      <a href="/terms">Terms of Service</a>
      <a href="/privacy">Privacy Policy</a>
    </nav>
  );
}
