import "./browser-tools.css";

export default function BrowserToolGuidance({ route }) {
  if (!route) return null;
  return <section className="browser-tool-guidance" aria-label={`${route.title} usage and privacy`}>
    <div className="browser-tool-guidance-badges"><span>Browser-based workspace</span><span>No Nish data-processing proxy</span><span>External requests are tool-specific</span></div>
    <details className="browser-tool-guidance-details">
      <summary>How to use {route.shortTitle}</summary>
      <ol>{route.guide.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol>
    </details>
    <div className="browser-tool-faqs"><h2>Quick answers</h2>
      {route.faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
    </div>
  </section>;
}
