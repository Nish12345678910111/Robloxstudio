import { timingSafeEqual } from "node:crypto";

export const MIN_DATABASE_CONNECTION_KEY_BYTES = 32;

export function hasValidDatabaseConnectionKey(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  const providedBytes = Buffer.from(provided, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  if (expectedBytes.length < MIN_DATABASE_CONNECTION_KEY_BYTES || providedBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(providedBytes, expectedBytes);
}
