import { execSync } from 'node:child_process';
import path from 'node:path';
import { DualSqliteStore } from '../src/core/sqliteStore.ts';
import { writeLegacyManifest } from '../src/core/legacyRegistry.ts';
import {
  loadOrCreateEd25519KeyPair,
  signVucProof,
  verifyVucProof,
  writeVucProofFile,
} from '../src/core/vuc.ts';

function resolveGitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .trim() || 'uncommitted';
  } catch {
    return 'uncommitted';
  }
}

const started = Date.now();
const rootDir = process.cwd();
const operationArg = process.argv.find((a) => a.startsWith('--operation='));
const operation = operationArg ? operationArg.slice('--operation='.length) : 'vuc-cli-proof';

writeLegacyManifest(rootDir);

const keyPair = loadOrCreateEd25519KeyPair(
  path.join(rootDir, 'data/vuc-ed25519-private.pem'),
  path.join(rootDir, 'proof/vuc-ed25519-public.pem'),
);

const store = new DualSqliteStore({
  primaryDbPath: path.join(rootDir, 'data/parametrix.db'),
  mirrorSqlitePath: path.join(rootDir, 'data/parametrix.sqlite'),
});

const timestamp = new Date().toISOString();
const commit = resolveGitCommit();
const statsBefore = store.getStats();

const proof = signVucProof({
  operation,
  input: {
    operation,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    usersCount: statsBefore.usersCount,
  },
  output: {
    primaryDb: 'data/parametrix.db',
    mirrorSqlite: 'data/parametrix.sqlite',
    mirrorParityOk: statsBefore.mirrorParityOk,
  },
  commit,
  runner: `${process.platform}-${process.arch}`,
  nodeVersion: process.version,
  duracaoMs: Date.now() - started,
  timestamp,
  keyPair,
});

const verifyResult = verifyVucProof(proof);
if (!verifyResult.valid) {
  proof.status = 'FAILED';
  writeVucProofFile(path.join(rootDir, 'proof/vuc-latest.json'), proof);
  store.close();
  console.error(`VUC FAILED: ${verifyResult.reason}`);
  process.exit(1);
}

writeVucProofFile(path.join(rootDir, 'proof/vuc-latest.json'), proof);
store.saveVucProof(proof);
store.close();

console.log(`VUC ${proof.status}: ${proof.vuc_id}`);
console.log(`hash_input=${proof.hash_input}`);
console.log(`hash_output=${proof.hash_output}`);
console.log(`hash_processo=${proof.hash_processo}`);
