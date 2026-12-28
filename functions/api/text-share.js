import { timingSafeEqual } from "node:crypto";
import { getUserOrThrow, dbConfigured } from "../_lib/auth.js";
import {
  addTextShareId,
  ensureSchema,
  listTextShareIds,
  removeTextShareIds,
} from "../_lib/db.js";
import { hashPassword, verifyPassword } from "../_lib/passwords.js";
import { clientIp, json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import {
  TEXT_SHARE_CREATE_LIMIT,
  TEXT_SHARE_CREATE_WINDOW_MS,
  TEXT_SHARE_ID_RE,
  TEXT_SHARE_MAX_ACCOUNT_SHARES,
  TEXT_SHARE_MAX_BYTES,
  TEXT_SHARE_TTL_MS,
  TEXT_SHARE_UNLOCK_LIMIT,
  TEXT_SHARE_UNLOCK_WINDOW_MS,
  hashTextShareEditToken,
  isTextShareEditToken,
  makeTextShareEditToken,
  makeTextShareId,
  textShareRepository,
  textShareUtf8Bytes,
} from "../_lib/text-share.js";

const MAX_REQUEST_BYTES = TEXT_SHARE_MAX_BYTES * 6 + 16_384;
const MIN_PASSWORD_CHARS = 8;
const MAX_PASSWORD_CHARS = 256;
const MAX_IDS_PER_CLEANUP = 100;

function errorResponse(message, status = 503, code = "TEXT_SHARE_UNAVAILABLE", headers = {}) {
  return json({ ok: false, error: message, code }, status, { "cache-control": "no-store, max-age=0", ...headers });
}

function requestAllowed(request) {
  const fetchSite = String(request.headers.get("sec-fetch-site") || "").toLowerCase();
  return fetchSite !== "cross-site" && sameOrigin(request);
}

function shareIdFrom(params = {}) {
  const id = String(params.id || "");
  return TEXT_SHARE_ID_RE.test(id) ? id : "";
}

function publicShare(record, includeContent = false) {
  const share = {
    id: String(record.id),
    createdAt: record.created_at,
    expiresAt: record.expires_at,
    updatedAt: record.updated_at,
    requiresPassword: Boolean(record.password_hash),
  };
  if (includeContent) share.content = String(record.content ?? "");
  return share;
}

function expired(record, nowMs) {
  const expiry = Date.parse(String(record?.expires_at || ""));
  return !Number.isFinite(expiry) || expiry <= nowMs;
}

function safeTokenHashEquals(token, expectedHash) {
  if (!isTextShareEditToken(token) || !/^[a-f0-9]{64}$/i.test(String(expectedHash || ""))) return false;
  const actual = Buffer.from(hashTextShareEditToken(token), "hex");
  const expected = Buffer.from(String(expectedHash), "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function parseContent(value) {
  if (typeof value !== "string") return { error: "Enter text to share.", status: 400 };
  if (!value.trim()) return { error: "Enter text to share.", status: 400 };
  const bytes = textShareUtf8Bytes(value);
  if (bytes > TEXT_SHARE_MAX_BYTES) return { error: `Text must be ${TEXT_SHARE_MAX_BYTES.toLocaleString("en-US")} bytes or less.`, status: 413 };
  return { content: value };
}

function parsePassword(value, { optional = true } = {}) {
  if (value == null || value === "") return optional ? { password: "" } : { error: "Enter the password for this text.", status: 400 };
  if (typeof value !== "string" || value.length < MIN_PASSWORD_CHARS || value.length > MAX_PASSWORD_CHARS) {
    return { error: `Passwords must be ${MIN_PASSWORD_CHARS}–${MAX_PASSWORD_CHARS} characters.`, status: 400 };
  }
  return { password: value };
}

async function parseJsonBody(request, maxBytes = MAX_REQUEST_BYTES) {
  let raw;
  try { raw = await readLimitedBody(request, maxBytes); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    return { error: errorResponse(tooLarge ? "This request is too large." : "This request could not be read.", tooLarge ? 413 : 400, "TEXT_SHARE_REQUEST_INVALID") };
  }
  try { return { body: JSON.parse(raw) }; }
  catch { return { error: errorResponse("Enter a valid text-share request.", 400, "TEXT_SHARE_REQUEST_INVALID") }; }
}

function cleanupWaitUntil(context, task) {
  if (typeof context?.waitUntil !== "function") return;
  try { context.waitUntil(task); } catch {}
}

export async function cleanupExpiredTextShares(env, {
  repository = textShareRepository,
  accountReferences = { remove: removeTextShareIds },
  ensureAccountSchemaImpl = ensureSchema,
  accountStoreConfigured = dbConfigured,
  now = Date.now(),
} = {}) {
  const nowMs = Number(now);
  const nowIso = new Date(nowMs).toISOString();
  const expiredIds = [...new Set(await repository.expiredIds(nowIso, env))].slice(0, MAX_IDS_PER_CLEANUP);
  if (expiredIds.length) {
    // Remove account references before physical deletion. If the account store
    // is temporarily unavailable, leave the expired rows for the next cleanup
    // pass; their expiry is still enforced by every read path.
    if (accountStoreConfigured(env)) {
      await ensureAccountSchemaImpl(env);
      await accountReferences.remove(expiredIds, env);
    }
    await repository.deleteExpired(expiredIds, nowIso, env);
  }
  if (typeof repository.pruneRateLimits === "function") {
    await repository.pruneRateLimits(nowMs - (repository.rateLimitRetentionMs || 24 * 60 * 60 * 1_000), env);
  }
  return expiredIds;
}

export function createTextShareHandlers({
  getUserImpl = getUserOrThrow,
  ensureAccountSchemaImpl = ensureSchema,
  accountReferences = { list: listTextShareIds, add: addTextShareId, remove: removeTextShareIds },
  accountStoreConfigured = dbConfigured,
  repository = textShareRepository,
  hashPasswordImpl = hashPassword,
  verifyPasswordImpl = verifyPassword,
  makeIdImpl = makeTextShareId,
  makeEditTokenImpl = makeTextShareEditToken,
  clientIpImpl = clientIp,
  nowImpl = () => Date.now(),
} = {}) {
  async function prepare(context) {
    const { request, env } = context;
    if (!requestAllowed(request)) return { response: errorResponse("Request blocked.", 403, "TEXT_SHARE_ORIGIN_BLOCKED") };
    try { await repository.ensure(env); }
    catch { return { response: errorResponse("Text sharing is not ready right now.") }; }

    if (typeof context.waitUntil === "function") {
      const cleanup = cleanupExpiredTextShares(env, {
        repository,
        accountReferences,
        ensureAccountSchemaImpl,
        accountStoreConfigured,
        now: nowImpl(),
      }).catch(() => {});
      cleanupWaitUntil(context, cleanup);
    }
    return { request, env };
  }

  async function currentUser(request, env) {
    try { return { user: await getUserImpl(request, env) }; }
    catch { return { unavailable: true }; }
  }

  async function ownerAccess(request, env, id, record) {
    const editToken = String(request.headers.get("x-text-share-edit-token") || "");
    const tokenOwner = safeTokenHashEquals(editToken, record.edit_token_hash);
    const account = await currentUser(request, env);
    if (account.unavailable) {
      // Possession of the independent, high-entropy anonymous edit token is
      // sufficient even while an unrelated signed-in session cannot be read.
      return tokenOwner ? { owner: true, accountOwned: false, user: null } : { unavailable: true };
    }
    if (account.user?.id) {
      try {
        await ensureAccountSchemaImpl(env);
        const ids = await accountReferences.list(account.user.id, env);
        if (ids.includes(id)) return { owner: true, accountOwned: true, user: account.user };
      } catch {
        return tokenOwner ? { owner: true, accountOwned: false, user: null } : { unavailable: true };
      }
    }
    return tokenOwner ? { owner: true, accountOwned: false, user: null } : { owner: false };
  }

  async function purgeOneExpired(id, env, nowMs = nowImpl()) {
    const nowIso = new Date(nowMs).toISOString();
    try {
      if (accountStoreConfigured(env)) {
        await ensureAccountSchemaImpl(env);
        await accountReferences.remove([id], env);
      }
      await repository.deleteExpired([id], nowIso, env);
    } catch { /* Keep inaccessible expired rows available for a later cleanup pass. */ }
  }

  async function getRecord(id, env) {
    return repository.get(id, env);
  }

  async function limitCreate(request, env, user, nowMs) {
    const ip = String(clientIpImpl(request, env, nowMs) || "local").slice(0, 128);
    const buckets = [
      { key: `text-share:create:ip:${ip}`, limit: TEXT_SHARE_CREATE_LIMIT, windowMs: TEXT_SHARE_CREATE_WINDOW_MS },
    ];
    if (user?.id) buckets.push({ key: `text-share:create:account:${user.id}`, limit: TEXT_SHARE_CREATE_LIMIT, windowMs: TEXT_SHARE_CREATE_WINDOW_MS });
    try {
      const results = await Promise.all(buckets.map(bucket => repository.consumeRateLimit(bucket.key, bucket.limit, bucket.windowMs, nowMs, env)));
      const limited = results.filter(result => result.limited);
      if (!limited.length) return null;
      const retryAfter = Math.max(...limited.map(result => result.retryAfterSeconds || 1));
      return errorResponse("Too many shares have been created recently. Try again after the short cooldown.", 429, "TEXT_SHARE_RATE_LIMITED", { "retry-after": String(retryAfter) });
    } catch { return errorResponse("Text sharing is not ready right now."); }
  }

  async function getShare(context) {
    const setup = await prepare(context);
    if (setup.response) return setup.response;
    const { request, env } = setup;
    const id = shareIdFrom(context.params);
    if (!id) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const record = await getRecord(id, env);
    if (!record) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const nowMs = nowImpl();
    if (expired(record, nowMs)) {
      await purgeOneExpired(id, env, nowMs);
      return errorResponse("This text share has expired.", 410, "TEXT_SHARE_EXPIRED");
    }

    const owner = await ownerAccess(request, env, id, record);
    if (owner.unavailable) return errorResponse("Account access could not be verified right now.");
    if (owner.owner) return json({ ok: true, owner: true, share: publicShare(record, true) });
    if (record.password_hash) return json({ ok: true, owner: false, share: publicShare(record, false) });
    return json({ ok: true, owner: false, share: publicShare(record, true) });
  }

  async function listShares(context) {
    const setup = await prepare(context);
    if (setup.response) return setup.response;
    const { request, env } = setup;
    const account = await currentUser(request, env);
    if (account.unavailable) return errorResponse("Account access could not be verified right now.");
    if (!account.user?.id) return json({ ok: true, authenticated: false, shares: [] });
    try {
      await ensureAccountSchemaImpl(env);
      const ids = await accountReferences.list(account.user.id, env);
      const nowIso = new Date(nowImpl()).toISOString();
      const shares = await repository.listByIds(ids, nowIso, env);
      const activeIds = new Set(shares.map(share => share.id));
      const staleIds = ids.filter(id => !activeIds.has(id));
      if (staleIds.length) await accountReferences.remove(staleIds, env);
      return json({ ok: true, authenticated: true, shares: shares.map(share => publicShare(share, true)) });
    } catch { return errorResponse("Your shared-text list is temporarily unavailable."); }
  }

  async function createShare(context) {
    const setup = await prepare(context);
    if (setup.response) return setup.response;
    const { request, env } = setup;
    const parsed = await parseJsonBody(request);
    if (parsed.error) return parsed.error;
    const content = parseContent(parsed.body?.content);
    if (content.error) return errorResponse(content.error, content.status, "TEXT_SHARE_CONTENT_INVALID");
    const passwordInput = parsePassword(parsed.body?.password);
    if (passwordInput.error) return errorResponse(passwordInput.error, passwordInput.status, "TEXT_SHARE_PASSWORD_INVALID");

    const account = await currentUser(request, env);
    if (account.unavailable) return errorResponse("Account access could not be verified right now.");
    const user = account.user?.id ? account.user : null;
    if (user) {
      try { await ensureAccountSchemaImpl(env); }
      catch { return errorResponse("Account sharing is temporarily unavailable."); }
    }

    const nowMs = nowImpl();
    const limitedResponse = await limitCreate(request, env, user, nowMs);
    if (limitedResponse) return limitedResponse;

    let passwordHash = null;
    let editToken = null;
    try {
      if (passwordInput.password) passwordHash = await hashPasswordImpl(passwordInput.password);
      if (!user) editToken = makeEditTokenImpl();
    } catch { return errorResponse("Text sharing is not ready right now."); }

    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + TEXT_SHARE_TTL_MS).toISOString();
    let id = "";
    let inserted = false;
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = makeIdImpl();
        if (!TEXT_SHARE_ID_RE.test(candidate)) continue;
        const record = {
          id: candidate,
          content: content.content,
          created_at: createdAt,
          expires_at: expiresAt,
          password_hash: passwordHash,
          edit_token_hash: editToken ? hashTextShareEditToken(editToken) : null,
          updated_at: createdAt,
        };
        if (await repository.insert(record, env)) {
          id = candidate;
          inserted = true;
          break;
        }
      }
    } catch { return errorResponse("Text sharing is not ready right now."); }
    if (!inserted) return errorResponse("A unique share link could not be created. Please try again.", 503, "TEXT_SHARE_ID_UNAVAILABLE");

    if (user) {
      try {
        const accountShareIds = await accountReferences.add(user.id, id, env, TEXT_SHARE_MAX_ACCOUNT_SHARES);
        if (accountShareIds === null) {
          await repository.expire(id, new Date(nowImpl()).toISOString(), env).catch(() => {});
          await repository.delete(id, env).catch(() => {});
          return errorResponse("Your account could not be verified. Sign in again and try once more.", 401, "TEXT_SHARE_ACCOUNT_REQUIRED");
        }
      } catch (error) {
        await repository.expire(id, new Date(nowImpl()).toISOString(), env).catch(() => {});
        if (error?.code === "TEXT_SHARE_ACCOUNT_LIMIT") {
          await repository.delete(id, env).catch(() => {});
          return errorResponse(`An account can keep up to ${TEXT_SHARE_MAX_ACCOUNT_SHARES} active shares. Delete one before creating another.`, 409, "TEXT_SHARE_ACCOUNT_LIMIT");
        }
        return errorResponse("Your share was not added to the account list. Please try again.");
      }
    }

    const share = {
      id,
      createdAt,
      expiresAt,
      updatedAt: createdAt,
      requiresPassword: Boolean(passwordHash),
      url: `/nish1/text-share/text/${id}`,
    };
    if (editToken) share.editToken = editToken;
    return json({ ok: true, share }, 201);
  }

  async function updateShare(context) {
    const setup = await prepare(context);
    if (setup.response) return setup.response;
    const { request, env } = setup;
    const id = shareIdFrom(context.params);
    if (!id) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const record = await getRecord(id, env);
    if (!record) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const nowMs = nowImpl();
    if (expired(record, nowMs)) {
      await purgeOneExpired(id, env, nowMs);
      return errorResponse("This text share has expired.", 410, "TEXT_SHARE_EXPIRED");
    }
    const owner = await ownerAccess(request, env, id, record);
    if (owner.unavailable) return errorResponse("Account access could not be verified right now.");
    if (!owner.owner) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");

    const parsed = await parseJsonBody(request);
    if (parsed.error) return parsed.error;
    const content = parseContent(parsed.body?.content);
    if (content.error) return errorResponse(content.error, content.status, "TEXT_SHARE_CONTENT_INVALID");

    let passwordHash = record.password_hash;
    if (parsed.body?.clearPassword === true) passwordHash = null;
    else if (Object.hasOwn(parsed.body || {}, "password") && parsed.body.password !== "") {
      const password = parsePassword(parsed.body.password, { optional: false });
      if (password.error) return errorResponse(password.error, password.status, "TEXT_SHARE_PASSWORD_INVALID");
      try { passwordHash = await hashPasswordImpl(password.password); }
      catch { return errorResponse("Text sharing is not ready right now."); }
    }

    try {
      const updated = await repository.update(id, {
        content: content.content,
        passwordHash,
        updatedAt: new Date(nowMs).toISOString(),
        nowIso: new Date(nowMs).toISOString(),
      }, env);
      if (!updated) return errorResponse("This text share has expired.", 410, "TEXT_SHARE_EXPIRED");
      return json({ ok: true, share: publicShare(updated, true) });
    } catch { return errorResponse("This text share could not be updated right now."); }
  }

  async function removeShare(context, { expireNow = false } = {}) {
    const setup = await prepare(context);
    if (setup.response) return setup.response;
    const { request, env } = setup;
    const id = shareIdFrom(context.params);
    if (!id) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const record = await getRecord(id, env);
    if (!record) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const nowMs = nowImpl();
    if (expired(record, nowMs)) {
      await purgeOneExpired(id, env, nowMs);
      return errorResponse("This text share has expired.", 410, "TEXT_SHARE_EXPIRED");
    }
    const owner = await ownerAccess(request, env, id, record);
    if (owner.unavailable) return errorResponse("Account access could not be verified right now.");
    if (!owner.owner) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");

    const nowIso = new Date(nowMs).toISOString();
    try {
      const expiredRow = await repository.expire(id, nowIso, env);
      if (!expiredRow) return errorResponse("This text share has expired.", 410, "TEXT_SHARE_EXPIRED");
      if (owner.accountOwned) {
        await ensureAccountSchemaImpl(env);
        await accountReferences.remove([id], env);
      }
      await repository.delete(id, env);
      return json({ ok: true, expiredNow: Boolean(expireNow) });
    } catch { return errorResponse("This text share is no longer available and will be removed shortly."); }
  }

  async function unlockShare(context) {
    const setup = await prepare(context);
    if (setup.response) return setup.response;
    const { request, env } = setup;
    const id = shareIdFrom(context.params);
    if (!id) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const record = await getRecord(id, env);
    if (!record) return errorResponse("Text share not found.", 404, "TEXT_SHARE_NOT_FOUND");
    const nowMs = nowImpl();
    if (expired(record, nowMs)) {
      await purgeOneExpired(id, env, nowMs);
      return errorResponse("This text share has expired.", 410, "TEXT_SHARE_EXPIRED");
    }
    const owner = await ownerAccess(request, env, id, record);
    if (owner.unavailable) return errorResponse("Account access could not be verified right now.");
    if (owner.owner) return json({ ok: true, share: publicShare(record, true) });

    const parsed = await parseJsonBody(request, 4_096);
    if (parsed.error) return parsed.error;
    const password = parsed.body?.password;
    if (typeof password !== "string" || !password || password.length > MAX_PASSWORD_CHARS) {
      return errorResponse("Enter the password for this text.", 400, "TEXT_SHARE_PASSWORD_INVALID");
    }
    const ip = String(clientIpImpl(request, env, nowMs) || "local").slice(0, 128);
    try {
      const rate = await repository.consumeRateLimit(`text-share:unlock:${id}:${ip}`, TEXT_SHARE_UNLOCK_LIMIT, TEXT_SHARE_UNLOCK_WINDOW_MS, nowMs, env);
      if (rate.limited) return errorResponse("Too many password attempts. Please wait before trying again.", 429, "TEXT_SHARE_PASSWORD_RATE_LIMITED", { "retry-after": String(rate.retryAfterSeconds) });
    } catch { return errorResponse("Text sharing is not ready right now."); }

    const passwordMatches = !record.password_hash || await verifyPasswordImpl(password, record.password_hash).catch(() => false);
    if (!passwordMatches) return errorResponse("That password is not correct.", 401, "TEXT_SHARE_PASSWORD_INCORRECT");
    return json({ ok: true, share: publicShare(record, true) });
  }

  return Object.freeze({
    list: listShares,
    create: createShare,
    get: getShare,
    update: updateShare,
    delete: context => removeShare(context, { expireNow: false }),
    expire: context => removeShare(context, { expireNow: true }),
    unlock: unlockShare,
    cleanupExpired: (env, now = nowImpl()) => cleanupExpiredTextShares(env, {
      repository,
      accountReferences,
      ensureAccountSchemaImpl,
      accountStoreConfigured,
      now,
    }),
  });
}

const handlers = createTextShareHandlers();
export const onRequestGet = context => handlers.list(context);
export const onRequestPost = context => handlers.create(context);
