import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

const NAMED_FIRESTORE_DB_ID =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-parametricforge-ac5fa4c1-e94e-4093-bf82-d61cfafbd0bd';

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        ignoreUndefinedProperties: true,
      },
      NAMED_FIRESTORE_DB_ID
    );
  } catch {
    return getFirestore(app, NAMED_FIRESTORE_DB_ID);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

// Google Sign-In Provider (Firebase Authentication)
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// Dedicated Google Drive Provider when user explicitly links Drive CAD files
export const googleDriveProvider = new GoogleAuthProvider();
googleDriveProvider.addScope('https://www.googleapis.com/auth/drive.file');
googleDriveProvider.addScope('https://www.googleapis.com/auth/drive.readonly');
googleDriveProvider.setCustomParameters({
  prompt: 'select_account',
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('the client is offline')) {
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        console.error('Please check your Firebase configuration.');
      }
      return;
    }
  }
}

void testConnection();

export const FIRESTORE_TARGET_INFO = {
  projectId:
    (firebaseConfig as { projectId?: string }).projectId || 'project-c9eff962-a15a-4d0c-a50',
  databaseId: NAMED_FIRESTORE_DB_ID,
};

export interface FirestoreProbeResult {
  reachable: boolean;
  status: 'reachable' | 'offline' | 'error';
  latencyMs: number;
  detail: string;
  checkedAt: string;
}

export async function probeFirestoreConnectivity(): Promise<FirestoreProbeResult> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const checkedAt = new Date().toISOString();
  try {
    await getDocFromServer(doc(db, 'system_health_probes', 'ping'));
    const elapsed = Math.max(
      1,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started)
    );
    return {
      reachable: true,
      status: 'reachable',
      latencyMs: elapsed,
      detail: 'Conexão com Firestore bem-sucedida (getDocFromServer).',
      checkedAt,
    };
  } catch (err) {
    const elapsed = Math.max(
      1,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started)
    );
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
      return {
        reachable: true,
        status: 'reachable',
        latencyMs: elapsed,
        detail: 'Firestore alcançável, mas requisições exigem autenticação de usuário.',
        checkedAt,
      };
    }
    return {
      reachable: false,
      status: 'error',
      latencyMs: elapsed,
      detail: `Falha ao sondar Firestore: ${msg}`,
      checkedAt,
    };
  }
}

