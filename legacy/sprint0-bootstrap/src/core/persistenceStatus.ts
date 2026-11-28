import fs from 'node:fs';
import path from 'node:path';
import {
  verifyDatabaseGitignoreLock,
  type GitignoreLockCheck,
  type SqliteMetadataStore,
} from '../lib/persistence/sqlite.ts';
import type { DualSqliteStore } from './sqliteStore.ts';

export interface FirebaseConfigSummary {
  configured: boolean;
  status: 'CONNECTED' | 'NÃO CONFIGURADO';
  projectId: string;
  region: string;
  databaseId: string;
  note: string;
}

export interface PersistenceStatusReport {
  sqlite: {
    primaryPath: string;
    primaryExists: boolean;
    mirrorPath: string;
    mirrorExists: boolean;
    mirrorParityOk: boolean;
    usersCount: number;
    vucProofsCount: number;
    pendingOutboxCount: number;
    metadataCount: number;
    integrityCheck: string;
  };
  gitignoreLock: GitignoreLockCheck;
  firestore: FirebaseConfigSummary;
}

export const TARGET_FIREBASE_SPEC = {
  projectId: 'gen-lang-client-0641169743',
  region: 'us-east1',
  databaseId: 'ai-studio-parametricforge-ac5fa4c1-e94e-4093-bf82-d61cfafbd0bd',
} as const;

export function inspectPersistenceStatus(
  rootDir: string,
  store: DualSqliteStore,
  metadataStore: SqliteMetadataStore,
): PersistenceStatusReport {
  const stats = store.getStats();
  const gitignoreLock = verifyDatabaseGitignoreLock(rootDir);
  const firebaseConfigPath = path.join(rootDir, 'firebase-applet-config.json');

  let firestore: FirebaseConfigSummary;
  if (fs.existsSync(firebaseConfigPath)) {
    const parsed = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    firestore = {
      configured: Boolean(parsed.projectId && parsed.firestoreDatabaseId),
      status: parsed.projectId && parsed.firestoreDatabaseId ? 'CONNECTED' : 'NÃO CONFIGURADO',
      projectId: parsed.projectId ?? TARGET_FIREBASE_SPEC.projectId,
      region: TARGET_FIREBASE_SPEC.region,
      databaseId: parsed.firestoreDatabaseId ?? TARGET_FIREBASE_SPEC.databaseId,
      note: 'Configuração Firestore carregada de firebase-applet-config.json.',
    };
  } else {
    firestore = {
      configured: false,
      status: 'NÃO CONFIGURADO',
      projectId: TARGET_FIREBASE_SPEC.projectId,
      region: TARGET_FIREBASE_SPEC.region,
      databaseId: TARGET_FIREBASE_SPEC.databaseId,
      note: 'Aguardando permissão/provisionamento Firebase para o projeto especificado (RPC ProvisionFirebase retornou: The caller does not have permission).',
    };
  }

  return {
    sqlite: {
      primaryPath: 'data/parametrix.db',
      primaryExists: fs.existsSync(store.paths.primaryDbPath),
      mirrorPath: 'data/parametrix.sqlite',
      mirrorExists: fs.existsSync(store.paths.mirrorSqlitePath),
      mirrorParityOk: stats.mirrorParityOk,
      usersCount: stats.usersCount,
      vucProofsCount: stats.vucProofsCount,
      pendingOutboxCount: stats.pendingOutboxCount,
      metadataCount: metadataStore.countMetadata(),
      integrityCheck: metadataStore.checkIntegrity(),
    },
    gitignoreLock,
    firestore,
  };
}
