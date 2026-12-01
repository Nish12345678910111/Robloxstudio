export default function robots() {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/home"],
      disallow: ["/api", "/cloudphone", "/chat", "/login", "/terms", "/privacy"],
    },
  };
}
