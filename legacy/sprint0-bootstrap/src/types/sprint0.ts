export type ActiveSection = 'overview' | 'vuc' | 'persistence' | 'legacy';

export type AuthProviderName = 'Google' | 'Microsoft' | 'Oracle' | 'Zoho' | 'Apple' | 'Email';

export interface UserProfile {
  id: string;
  email: string;
  provider: AuthProviderName;
  displayName: string;
  gadConsent20Pct: boolean;
  gadConsentAt: string;
}

export interface VucProof {
  vuc_id: string;
  operation: string;
  hash_input: string;
  hash_output: string;
  hash_processo: string;
  payload_assinado: string;
  signature: string;
  public_key_pem: string;
  algorithm: 'Ed25519';
  commit: string;
  runner: string;
  duracao_ms: number;
  status: 'VERIFIED' | 'FAILED';
  timestamp: string;
}

export interface VucVerification {
  valid: boolean;
  reason: string;
  expectedPayload: string;
}

export interface VucLatestResponse {
  proof: VucProof;
  verification: VucVerification;
  history: VucProof[];
}

export interface PersistenceStatus {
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
  gitignoreLock: {
    gitignoreExists: boolean;
    ignoresDb: boolean;
    ignoresSqlite: boolean;
    compliant: boolean;
  };
  firestore: {
    configured: boolean;
    status: 'CONNECTED' | 'NÃO CONFIGURADO';
    projectId: string;
    region: string;
    databaseId: string;
    note: string;
  };
}

export interface LegacyAudit {
  legacyDirExists: boolean;
  files: Array<{
    relativePath: string;
    sha256: string;
    sizeBytes: number;
  }>;
  manifestFiles: string[];
}
