export default function SiteAccessibilityFrame({ children }) {
  return (
    <>
      <a className="site-skip-link" href="#site-content">Skip to main content</a>
      <div id="site-content" tabIndex={-1}>{children}</div>
    </>
  );
}
