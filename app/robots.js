export default function robots() {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/home"],
      disallow: ["/api", "/cloudphone", "/chat", "/tempaichat", "/login", "/terms", "/privacy"],
    },
  };
}
