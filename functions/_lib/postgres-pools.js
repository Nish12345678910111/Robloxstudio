const root = globalThis;

/**
 * Return one warm-isolate pool registry shared by server-side modules that use
 * the same PostgreSQL target. This caps a Pages/Vercel isolate at one pool even
 * when account auth and Auto Pinger code both touch that database.
 */
export function getPostgresPoolRegistry(name = "server") {
  const registryName = String(name || "");
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(registryName)) throw new Error("Invalid PostgreSQL pool registry name.");
  // Preserve the database module's pre-registry global during warm code reloads.
  const key = registryName === "server" ? "__ncpPagesPools" : `__ncpPostgresPools_${registryName}`;
  if (!(root[key] instanceof Map)) root[key] = new Map();
  return root[key];
}
