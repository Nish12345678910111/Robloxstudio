import { json } from "./http.js";

export function adminOnlyResponse(user) {
  if (!user) return json({ error: "unauthorized" }, 401);
  if (user.role !== "admin") {
    return json({ error: "This production service is restricted to the administrator.", code: "ADMIN_ONLY" }, 403);
  }
  return null;
}
