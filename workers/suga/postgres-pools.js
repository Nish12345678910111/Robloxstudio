const root = globalThis;

/**
 * Standalone copy for the Suga image, whose Docker build context is
 * workers/suga rather than the repository root. Keep the key contract aligned
 * with functions/_lib/postgres-pools.js for in-repository test/runtime parity.
 */
export function getPostgresPoolRegistry(name = "server") {
  const registryName = String(name || "");
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(registryName)) throw new Error("Invalid PostgreSQL pool registry name.");
  const key = registryName === "server" ? "__ncpPagesPools" : `__ncpPostgresPools_${registryName}`;
  if (!(root[key] instanceof Map)) root[key] = new Map();
  return root[key];
}
