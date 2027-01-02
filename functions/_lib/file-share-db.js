import { createHash } from "node:crypto";
import { dbConfigured, withDatabaseClient } from "./db.js";
import { FILE_SHARE_MAX_FILE_BYTES, FILE_SHARE_UPLOAD_CHUNK_BYTES } from "./file-limits.js";

const ROOT = globalThis;
const schemaTasks = ROOT.__ncpFileShareSchemaTasks || (ROOT.__ncpFileShareSchemaTasks = new Map());

const FILE_SHARE_SCHEMA = Object.freeze([
  `CREATE TABLE IF NOT EXISTS nish_file_share_provider_folders (
    owner_user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('buzzheavier','gofile')),
    provider_key TEXT NOT NULL,
    username TEXT NOT NULL,
    folder_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('creating','ready')),
    lease_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(owner_user_id,provider,provider_key),
    CHECK ((status='ready' AND folder_id IS NOT NULL AND lease_expires_at IS NULL)
      OR (status='creating' AND folder_id IS NULL AND lease_expires_at IS NOT NULL))
  )`,
  "ALTER TABLE nish_file_share_provider_folders ADD COLUMN IF NOT EXISTS provider_key TEXT",
  `UPDATE nish_file_share_provider_folders SET provider_key=CASE WHEN provider='gofile' THEN 'gofile.io' ELSE 'buzzheavier' END
    WHERE provider_key IS NULL OR provider_key=''`,
  "ALTER TABLE nish_file_share_provider_folders ALTER COLUMN provider_key SET NOT NULL",
  `DO $$
    DECLARE
      existing_name TEXT;
      existing_definition TEXT;
    BEGIN
      SELECT conname,pg_get_constraintdef(oid) INTO existing_name,existing_definition
        FROM pg_constraint
        WHERE conrelid='nish_file_share_provider_folders'::regclass AND contype='p';
      IF existing_definition IS DISTINCT FROM 'PRIMARY KEY (owner_user_id, provider, provider_key)' THEN
        IF existing_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE nish_file_share_provider_folders DROP CONSTRAINT %I',existing_name);
        END IF;
        ALTER TABLE nish_file_share_provider_folders
          ADD CONSTRAINT nish_file_share_provider_folders_pkey PRIMARY KEY(owner_user_id,provider,provider_key);
      END IF;
    END;
  $$`,
  `CREATE TABLE IF NOT EXISTS nish_file_share_uploads (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('buzzheavier','gofile')),
    provider_key TEXT NOT NULL,
    provider_folder_id TEXT NOT NULL,
    username TEXT NOT NULL,
    filename TEXT NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 255),
    byte_size BIGINT NOT NULL CHECK (byte_size BETWEEN 1 AND ${FILE_SHARE_MAX_FILE_BYTES}),
    content_type TEXT NOT NULL,
    total_chunks INTEGER NOT NULL CHECK (total_chunks BETWEEN 1 AND ${Math.ceil(FILE_SHARE_MAX_FILE_BYTES / FILE_SHARE_UPLOAD_CHUNK_BYTES)}),
    chunk_manifest JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(chunk_manifest)='array'),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleting')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
  )`,
  "ALTER TABLE nish_file_share_uploads ADD COLUMN IF NOT EXISTS provider_key TEXT",
  `UPDATE nish_file_share_uploads SET provider_key=CASE WHEN provider='gofile' THEN 'gofile.io' ELSE 'buzzheavier' END
    WHERE provider_key IS NULL OR provider_key=''`,
  "ALTER TABLE nish_file_share_uploads ALTER COLUMN provider_key SET NOT NULL",
  "CREATE INDEX IF NOT EXISTS nish_file_share_uploads_owner_idx ON nish_file_share_uploads(owner_user_id,created_at DESC)",
  "CREATE INDEX IF NOT EXISTS nish_file_share_uploads_expiry_idx ON nish_file_share_uploads(expires_at)",
  `CREATE TABLE IF NOT EXISTS nish_file_share_files (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('buzzheavier','gofile')),
    provider_key TEXT NOT NULL,
    provider_folder_id TEXT NOT NULL,
    filename TEXT NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 255),
    byte_size BIGINT NOT NULL CHECK (byte_size BETWEEN 1 AND ${FILE_SHARE_MAX_FILE_BYTES}),
    content_type TEXT NOT NULL,
    chunk_manifest JSONB NOT NULL CHECK (jsonb_typeof(chunk_manifest)='array'),
    status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','deleting')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "ALTER TABLE nish_file_share_files ADD COLUMN IF NOT EXISTS provider_key TEXT",
  `UPDATE nish_file_share_files SET provider_key=CASE WHEN provider='gofile' THEN 'gofile.io' ELSE 'buzzheavier' END
    WHERE provider_key IS NULL OR provider_key=''`,
  "ALTER TABLE nish_file_share_files ALTER COLUMN provider_key SET NOT NULL",
  "CREATE INDEX IF NOT EXISTS nish_file_share_files_owner_idx ON nish_file_share_files(owner_user_id,created_at DESC,id)",
  `CREATE TABLE IF NOT EXISTS nish_file_share_links (
    id TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{24}$'),
    file_id UUID NOT NULL REFERENCES nish_file_share_files(id) ON DELETE CASCADE,
    owner_user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    password_hash TEXT,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
  )`,
  "CREATE INDEX IF NOT EXISTS nish_file_share_links_file_idx ON nish_file_share_links(file_id,created_at DESC,id)",
  "CREATE INDEX IF NOT EXISTS nish_file_share_links_expiry_idx ON nish_file_share_links(expires_at)",
]);

function databaseKey(env) {
  return createHash("sha256").update(String(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || ""), "utf8").digest("hex");
}

export async function ensureFileShareSchema(env, withDatabaseClientImpl = withDatabaseClient) {
  if (!dbConfigured(env)) throw new Error("File Share database is not configured.");
  const key = databaseKey(env);
  let task = schemaTasks.get(key);
  if (!task) {
    task = withDatabaseClientImpl(env, async client => {
      for (const sql of FILE_SHARE_SCHEMA) await client.query(sql);
    }).catch(error => {
      if (schemaTasks.get(key) === task) schemaTasks.delete(key);
      throw error;
    });
    schemaTasks.set(key, task);
  }
  await task;
}

function parseManifest(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; }
    catch { return []; }
  }
  return [];
}

function safeDate(value, now) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : new Date(now);
}

function validateProviderFolderId(value) {
  const id = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error("The provider folder ID is invalid.");
  return id;
}

export function createFileShareRepository({
  withDatabaseClientImpl = withDatabaseClient,
  databaseConfiguredImpl = dbConfigured,
  nowImpl = () => Date.now(),
  sleepImpl = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
} = {}) {
  async function ensure(env) {
    if (!databaseConfiguredImpl(env)) throw new Error("File Share database is not configured.");
    await ensureFileShareSchema(env, withDatabaseClientImpl);
  }

  async function withDb(env, operation) {
    await ensure(env);
    return withDatabaseClientImpl(env, operation);
  }

  async function ensureProviderFolder({ ownerId, provider, providerKey, username, createRemoteFolder }, env) {
    const now = Number(nowImpl());
    const leaseMs = 120_000;
    const deadline = now + 20_000;
    while (true) {
      const state = await withDb(env, async client => {
        const existing = await client.query(`SELECT folder_id,status,lease_expires_at
          FROM nish_file_share_provider_folders WHERE owner_user_id=$1 AND provider=$2 AND provider_key=$3`, [ownerId, provider, providerKey]);
        const row = existing.rows?.[0];
        if (row?.status === "ready" && row.folder_id) return { folderId: String(row.folder_id) };
        const currentNow = Number(nowImpl());
        const leaseExpiresAt = row?.lease_expires_at instanceof Date
          ? row.lease_expires_at.getTime()
          : Date.parse(String(row?.lease_expires_at || ""));
        if (!row) {
          const inserted = await client.query(`INSERT INTO nish_file_share_provider_folders
              (owner_user_id,provider,provider_key,username,folder_id,status,lease_expires_at,created_at,updated_at)
            VALUES($1,$2,$3,$4,NULL,'creating',$5,$6,$6)
            ON CONFLICT(owner_user_id,provider,provider_key) DO NOTHING
            RETURNING status`, [ownerId, provider, providerKey, username, new Date(currentNow + leaseMs), new Date(currentNow)]);
          return inserted.rows?.length ? { create: true } : { wait: true };
        }
        if (!Number.isFinite(leaseExpiresAt) || leaseExpiresAt <= currentNow) {
          const claimed = await client.query(`UPDATE nish_file_share_provider_folders
            SET username=$4,status='creating',folder_id=NULL,lease_expires_at=$5,updated_at=$6
            WHERE owner_user_id=$1 AND provider=$2 AND provider_key=$3 AND status='creating'
              AND (lease_expires_at IS NULL OR lease_expires_at<=$6)
            RETURNING status`, [ownerId, provider, providerKey, username, new Date(currentNow + leaseMs), new Date(currentNow)]);
          return claimed.rows?.length ? { create: true } : { wait: true };
        }
        return { wait: true };
      });

      if (state.folderId) return state.folderId;
      if (state.create) {
        try {
          const folderId = validateProviderFolderId(await createRemoteFolder());
          const updated = await withDb(env, client => client.query(`UPDATE nish_file_share_provider_folders
            SET folder_id=$4,status='ready',lease_expires_at=NULL,updated_at=$5
            WHERE owner_user_id=$1 AND provider=$2 AND provider_key=$3 AND status='creating'`,
          [ownerId, provider, providerKey, folderId, new Date(Number(nowImpl()))]));
          if (Number(updated.rowCount) !== 1) throw new Error("Provider folder reservation was lost.");
          return folderId;
        } catch (error) {
          await withDb(env, client => client.query(`UPDATE nish_file_share_provider_folders
            SET lease_expires_at=$4,updated_at=$4
            WHERE owner_user_id=$1 AND provider=$2 AND provider_key=$3 AND status='creating'`,
          [ownerId, provider, providerKey, new Date(Number(nowImpl()) - 1)])).catch(() => {});
          throw error;
        }
      }
      if (Number(nowImpl()) >= deadline) throw new Error("Provider folder setup is still in progress.");
      await sleepImpl(250);
    }
  }

  async function createUpload(record, env) {
    return withDb(env, async client => {
      const result = await client.query(`INSERT INTO nish_file_share_uploads
        (id,owner_user_id,provider,provider_key,provider_folder_id,username,filename,byte_size,content_type,total_chunks,
          chunk_manifest,status,created_at,updated_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'[]'::jsonb,'active',$11,$11,$12)
        RETURNING *`, [record.id, record.ownerId, record.provider, record.providerKey, record.folderId, record.username,
        record.filename, record.byteSize, record.contentType, record.totalChunks, new Date(record.createdAt), new Date(record.expiresAt)]);
      return result.rows?.[0] || null;
    });
  }

  async function getOwnedUpload(uploadId, ownerId, env) {
    return withDb(env, async client => {
      const result = await client.query(`SELECT * FROM nish_file_share_uploads
        WHERE id=$1 AND owner_user_id=$2`, [uploadId, ownerId]);
      return result.rows?.[0] || null;
    });
  }

  async function reserveChunk({ uploadId, ownerId, index, byteSize, sha256, now }, env) {
    return withDb(env, async client => {
      await client.query("BEGIN");
      try {
        const result = await client.query(`SELECT * FROM nish_file_share_uploads
          WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`, [uploadId, ownerId]);
        const session = result.rows?.[0];
        if (!session || session.status !== "active") {
          await client.query("ROLLBACK");
          return { missing: true };
        }
        const expiresAt = safeDate(session.expires_at, now).getTime();
        if (expiresAt <= Number(now)) {
          await client.query("ROLLBACK");
          return { expired: true };
        }
        const totalChunks = Number(session.total_chunks);
        const fileSize = Number(session.byte_size);
        const chunkSize = Number(byteSize);
        const chunkIndex = Number(index);
        const expected = Math.min(FILE_SHARE_UPLOAD_CHUNK_BYTES, fileSize - chunkIndex * FILE_SHARE_UPLOAD_CHUNK_BYTES);
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks
          || !Number.isSafeInteger(chunkSize) || chunkSize !== expected) {
          await client.query("ROLLBACK");
          return { invalid: true };
        }
        const manifest = parseManifest(session.chunk_manifest);
        const old = manifest.find(item => Number(item?.index) === chunkIndex);
        if (old?.status === "ready") {
          await client.query("COMMIT");
          return old.sha256 === sha256 && Number(old.byteSize) === chunkSize
            ? { alreadyStored: true, chunk: old }
            : { conflict: true };
        }
        const leaseUntil = Number(old?.leaseUntil || 0);
        if (old?.status === "uploading" && leaseUntil > Number(now)) {
          await client.query("ROLLBACK");
          return { inProgress: true };
        }
        const reservation = {
          index: chunkIndex,
          byteSize: chunkSize,
          sha256,
          status: "uploading",
          leaseUntil: Number(now) + 120_000,
        };
        const next = manifest.filter(item => Number(item?.index) !== chunkIndex);
        next.push(reservation);
        next.sort((a, b) => Number(a.index) - Number(b.index));
        await client.query(`UPDATE nish_file_share_uploads SET chunk_manifest=$3::jsonb,updated_at=$4
          WHERE id=$1 AND owner_user_id=$2`, [uploadId, ownerId, JSON.stringify(next), new Date(Number(now))]);
        await client.query("COMMIT");
        return { session, reservation };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    });
  }

  async function finishChunk({ uploadId, ownerId, index, sha256, providerObject, now }, env) {
    return withDb(env, async client => {
      await client.query("BEGIN");
      try {
        const result = await client.query(`SELECT chunk_manifest,status FROM nish_file_share_uploads
          WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`, [uploadId, ownerId]);
        const row = result.rows?.[0];
        if (!row || row.status !== "active") {
          await client.query("ROLLBACK");
          return false;
        }
        const manifest = parseManifest(row.chunk_manifest);
        const position = manifest.findIndex(item => Number(item?.index) === Number(index));
        if (position < 0 || manifest[position]?.status !== "uploading" || manifest[position]?.sha256 !== sha256) {
          await client.query("ROLLBACK");
          return false;
        }
        manifest[position] = {
          ...manifest[position],
          status: "ready",
          leaseUntil: undefined,
          providerId: String(providerObject.providerId),
          objectName: String(providerObject.objectName),
          ...(providerObject.directUrlCipher ? { directUrlCipher: String(providerObject.directUrlCipher) } : {}),
          ...(providerObject.directLinkId ? { directLinkId: String(providerObject.directLinkId) } : {}),
        };
        await client.query(`UPDATE nish_file_share_uploads SET chunk_manifest=$3::jsonb,updated_at=$4
          WHERE id=$1 AND owner_user_id=$2`, [uploadId, ownerId, JSON.stringify(manifest), new Date(Number(now))]);
        await client.query("COMMIT");
        return true;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    });
  }

  async function releaseChunk({ uploadId, ownerId, index, sha256, now }, env) {
    return withDb(env, async client => {
      await client.query("BEGIN");
      try {
        const result = await client.query(`SELECT chunk_manifest FROM nish_file_share_uploads
          WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`, [uploadId, ownerId]);
        const row = result.rows?.[0];
        if (!row) { await client.query("ROLLBACK"); return false; }
        const manifest = parseManifest(row.chunk_manifest);
        const next = manifest.filter(item => !(Number(item?.index) === Number(index)
          && item?.status === "uploading" && item?.sha256 === sha256));
        if (next.length === manifest.length) { await client.query("COMMIT"); return false; }
        await client.query(`UPDATE nish_file_share_uploads SET chunk_manifest=$3::jsonb,updated_at=$4
          WHERE id=$1 AND owner_user_id=$2`, [uploadId, ownerId, JSON.stringify(next), new Date(Number(now))]);
        await client.query("COMMIT");
        return true;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    });
  }

  async function completeUpload({ uploadId, ownerId, fileId, now }, env) {
    return withDb(env, async client => {
      await client.query("BEGIN");
      try {
        const result = await client.query(`SELECT * FROM nish_file_share_uploads
          WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`, [uploadId, ownerId]);
        const session = result.rows?.[0];
        if (!session || session.status !== "active") {
          await client.query("ROLLBACK");
          return { missing: true };
        }
        if (safeDate(session.expires_at, now).getTime() <= Number(now)) {
          await client.query("ROLLBACK");
          return { expired: true };
        }
        const manifest = parseManifest(session.chunk_manifest)
          .filter(item => item?.status === "ready")
          .sort((a, b) => Number(a.index) - Number(b.index));
        if (manifest.length !== Number(session.total_chunks)
          || manifest.some((item, index) => Number(item.index) !== index)
          || manifest.reduce((sum, item) => sum + Number(item.byteSize || 0), 0) !== Number(session.byte_size)) {
          await client.query("ROLLBACK");
          return { incomplete: true };
        }
        const insert = await client.query(`INSERT INTO nish_file_share_files
          (id,owner_user_id,username,provider,provider_key,provider_folder_id,filename,byte_size,content_type,chunk_manifest,status,created_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,'ready',$11)
          RETURNING *`, [fileId, ownerId, session.username, session.provider, session.provider_key, session.provider_folder_id,
          session.filename, session.byte_size, session.content_type, JSON.stringify(manifest), new Date(Number(now))]);
        await client.query("DELETE FROM nish_file_share_uploads WHERE id=$1 AND owner_user_id=$2", [uploadId, ownerId]);
        await client.query("COMMIT");
        return { file: insert.rows?.[0] || null };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    });
  }

  async function deleteUpload(uploadId, ownerId, env) {
    return withDb(env, async client => {
      const result = await client.query("DELETE FROM nish_file_share_uploads WHERE id=$1 AND owner_user_id=$2 RETURNING id", [uploadId, ownerId]);
      return Boolean(result.rows?.length);
    });
  }

  async function getOwnerFile(fileId, ownerId, env) {
    return withDb(env, async client => {
      const result = await client.query(`SELECT id,owner_user_id,provider,provider_key,provider_folder_id,
          filename,byte_size,content_type,chunk_manifest,status,created_at
        FROM nish_file_share_files
        WHERE id=$1 AND owner_user_id=$2 AND status='ready'`, [fileId, ownerId]);
      return result.rows?.[0] || null;
    });
  }

  async function listFiles(ownerId, env) {
    return withDb(env, async client => {
      const result = await client.query(`SELECT f.id,f.owner_user_id,f.username,f.provider,f.provider_key,f.provider_folder_id,
          f.filename,f.byte_size,f.content_type,f.chunk_manifest,f.status,f.created_at,
          COALESCE(json_agg(json_build_object('id',s.id,'created_at',s.created_at,'expires_at',s.expires_at,
            'revoked_at',s.revoked_at,'requires_password',(s.password_hash IS NOT NULL))
            ORDER BY s.created_at DESC,s.id DESC) FILTER (WHERE s.id IS NOT NULL),'[]'::json) AS shares
        FROM nish_file_share_files f
        LEFT JOIN nish_file_share_links s ON s.file_id=f.id
        WHERE f.owner_user_id=$1
        GROUP BY f.id ORDER BY f.created_at DESC,f.id DESC`, [ownerId]);
      return result.rows || [];
    });
  }

  async function createShare(record, env) {
    return withDb(env, async client => {
      await client.query("BEGIN");
      try {
        const file = await client.query(`SELECT id FROM nish_file_share_files
          WHERE id=$1 AND owner_user_id=$2 AND status='ready' FOR UPDATE`, [record.fileId, record.ownerId]);
        if (!file.rows?.length) { await client.query("ROLLBACK"); return null; }
        const result = await client.query(`INSERT INTO nish_file_share_links
          (id,file_id,owner_user_id,password_hash,created_at,expires_at)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING id,file_id,created_at,expires_at,password_hash,revoked_at`,
        [record.id, record.fileId, record.ownerId, record.passwordHash, new Date(record.createdAt), new Date(record.expiresAt)]);
        await client.query("COMMIT");
        return result.rows?.[0] || null;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    });
  }

  async function getPublicShare(shareId, env) {
    return withDb(env, async client => {
      const result = await client.query(`SELECT s.id AS share_id,s.file_id,s.owner_user_id,s.password_hash,
          s.created_at AS share_created_at,s.expires_at AS share_expires_at,s.revoked_at,
          f.id AS file_record_id,f.provider,f.provider_key,f.provider_folder_id,f.filename,f.byte_size,f.content_type,
          f.chunk_manifest,f.status AS file_status
        FROM nish_file_share_links s JOIN nish_file_share_files f ON f.id=s.file_id
        WHERE s.id=$1`, [shareId]);
      return result.rows?.[0] || null;
    });
  }

  async function revokeShare(shareId, ownerId, now, env) {
    return withDb(env, async client => {
      const result = await client.query(`UPDATE nish_file_share_links SET revoked_at=COALESCE(revoked_at,$3)
        WHERE id=$1 AND owner_user_id=$2 RETURNING id,revoked_at`, [shareId, ownerId, new Date(Number(now))]);
      return result.rows?.[0] || null;
    });
  }

  async function beginDeleteFile(fileId, ownerId, now, env) {
    return withDb(env, async client => {
      const result = await client.query(`UPDATE nish_file_share_files SET status='deleting'
        WHERE id=$1 AND owner_user_id=$2 RETURNING *`, [fileId, ownerId]);
      return result.rows?.[0] || null;
    });
  }

  async function finishDeleteFile(fileId, ownerId, env) {
    return withDb(env, async client => {
      const result = await client.query("DELETE FROM nish_file_share_files WHERE id=$1 AND owner_user_id=$2 RETURNING id", [fileId, ownerId]);
      return Boolean(result.rows?.length);
    });
  }

  return Object.freeze({
    ensure,
    ensureProviderFolder,
    createUpload,
    getOwnedUpload,
    reserveChunk,
    finishChunk,
    releaseChunk,
    completeUpload,
    deleteUpload,
    getOwnerFile,
    listFiles,
    createShare,
    getPublicShare,
    revokeShare,
    beginDeleteFile,
    finishDeleteFile,
  });
}

export const fileShareRepository = createFileShareRepository();
export const FILE_SHARE_SCHEMA_STATEMENTS = FILE_SHARE_SCHEMA;
