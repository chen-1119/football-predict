"use strict";

const { parentPort, workerData } = require("node:worker_threads");
const {
  acquireGenerationReadLease,
  acquireCommittedPostgresPublicationReadLease,
  validateGenerationBundle,
  resolveServingPublication,
  resolveCommittedPostgresPublication,
  resolveServingPublicationForSqliteIdentity,
  sqlitePublicationMatches,
} = require("./dataGenerationBundle.cjs");
const { readSqlitePublicationIdentity } = require("./sqliteStore.cjs");
const {
  createPostgresPool,
  postgresEnabled,
} = require("./postgresStore.cjs");
const {
  readPostgresPublicationIdentity,
} = require("./postgresProjectionStore.cjs");

let lease = null;

const resolvePrimaryPairedPublication = async () => {
  if (workerData.requirePostgresPair) {
    if (!postgresEnabled()) {
      const error = new Error("PostgreSQL publication identity is unavailable");
      error.code = "POSTGRES_PUBLICATION_IDENTITY_UNAVAILABLE";
      throw error;
    }
    const pool = createPostgresPool({
      max: 1,
      min: 0,
      applicationName: "football-publication-resolver",
    });
    try {
      const postgres = await readPostgresPublicationIdentity(pool);
      if (postgres?.available !== true) {
        const error = new Error(postgres?.reason || "PostgreSQL publication identity is unavailable");
        error.code = "POSTGRES_PUBLICATION_IDENTITY_UNAVAILABLE";
        throw error;
      }
      if (workerData.cachedPostgresIdentity
        && sqlitePublicationMatches(postgres.publication, workerData.cachedPostgresIdentity)) {
        return null;
      }
      if (workerData.cachedPostgresIdentity) {
        // The native path validates the exact committed files and acquires
        // their lease in one critical section, instead of hashing the entire
        // directory again for a separate lease. Keep expensive semantic reads
        // outside the pointer lock. No message is sent before both checks.
        const paired = acquireCommittedPostgresPublicationReadLease({
          storeDir: workerData.storeDir,
          publicDataDir: workerData.publicDataDir,
          postgresIdentity: postgres.publication,
          owner: `football-server:${workerData.ownerPid}:publication-worker`,
          validatePayloadSemantics: false,
        });
        lease = paired.lease;
        validateGenerationBundle(paired.publication.context);
        const confirmed = await readPostgresPublicationIdentity(pool);
        if (!confirmed?.available || !sqlitePublicationMatches(confirmed.publication, paired.publication.identity)) {
          const error = new Error("Committed publication changed during validation");
          error.code = "POSTGRES_PUBLICATION_MOVED";
          throw error;
        }
        return paired.publication;
      }
      // Read only the generation named by the committed primary projection,
      // even if more than two raw file generations have since been published.
      return resolveCommittedPostgresPublication({
        storeDir: workerData.storeDir,
        publicDataDir: workerData.publicDataDir,
        postgresIdentity: postgres.publication,
      });
    } finally {
      await pool.end();
    }
  }

  const sqlite = workerData.requireSqlitePair
    ? readSqlitePublicationIdentity(workerData.sqliteDbPath)
    : null;
  if (workerData.requireSqlitePair && sqlite?.available !== true) {
    const error = new Error(sqlite?.reason || "SQLite publication identity is unavailable");
    error.code = "SQLITE_PUBLICATION_IDENTITY_UNAVAILABLE";
    throw error;
  }
  return workerData.requireSqlitePair
    ? resolveServingPublicationForSqliteIdentity({
        storeDir: workerData.storeDir,
        publicDataDir: workerData.publicDataDir,
        sqliteIdentity: sqlite.publication,
        allowPrevious: true,
      })
    : resolveServingPublication({
        storeDir: workerData.storeDir,
        publicDataDir: workerData.publicDataDir,
        allowPrevious: true,
      });
};

const main = async () => {
  const publication = await resolvePrimaryPairedPublication();
  if (publication === null) {
    parentPort.postMessage({ ok: true, unchangedPostgresIdentity: true });
    return;
  }
  if (lease) {
    if (lease.generationId !== publication.identity.generationId || !(Date.parse(lease.expiresAt) > Date.now())) {
      const error = new Error("Validated publication lease is no longer usable");
      error.code = "POSTGRES_PUBLICATION_LEASE_INVALID";
      throw error;
    }
  } else if (publication.context) {
    lease = acquireGenerationReadLease({
      storeDir: workerData.storeDir,
      generationId: publication.context.generationId,
      context: publication.context,
      owner: `football-server:${workerData.ownerPid}:publication-worker`,
    });
  }
  parentPort.postMessage({
    ok: true,
    publication,
    lease: lease ? {
      version: lease.version,
      leaseId: lease.leaseId,
      generationId: lease.generationId,
      owner: lease.owner,
      acquiredAt: lease.acquiredAt,
      expiresAt: lease.expiresAt,
      path: lease.path,
    } : null,
  });
};

main().catch((error) => {
  try { lease?.release?.(); } catch { /* best-effort worker cleanup */ }
  parentPort.postMessage({
    ok: false,
    error: {
      code: error?.code || null,
      message: error?.message || String(error),
    },
  });
});
