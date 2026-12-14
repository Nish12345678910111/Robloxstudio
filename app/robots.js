export default function robots() {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/home"],
      disallow: ["/api", "/cloudphone", "/chat", "/nishaichat", "/tempaichat", "/login", "/terms", "/privacy"],
    },
  };
}
