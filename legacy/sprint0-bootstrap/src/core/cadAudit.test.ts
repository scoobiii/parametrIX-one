import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runSprint0Audit } from './cadAudit.ts';
import { loadOrCreateEd25519KeyPair, signVucProof, writeVucProofFile } from './vuc.ts';

const tempDirs: string[] = [];

function makeTempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-audit-'));
  tempDirs.push(root);
  return root;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('cadAudit Sprint 0', () => {
  it('fails gates on empty directory and passes 26/26 when all Sprint 0 artifacts are present', () => {
    const root = makeTempRoot();
    const emptyAudit = runSprint0Audit(root, 20);
    expect(emptyAudit.total).toBe(26);
    expect(emptyAudit.passed).toBe(0);
    expect(emptyAudit.failed).toBe(26);

    fs.writeFileSync(path.join(root, '.gitignore'), '*.db\n*.sqlite\n.env*\n!.env.example\n');
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        scripts: {
          predev: 'bash scripts/onboard.sh --fast',
          onboard: 'bash scripts/onboard.sh',
          'vuc:proof': 'tsx scripts/vuc-proof.ts',
          'audit:cad': 'tsx scripts/audit-cad.ts',
          lint: 'tsc --noEmit',
        },
      }),
    );
    fs.writeFileSync(
      path.join(root, 'vitest.config.ts'),
      'lines: 100, functions: 100, branches: 100, statements: 100',
    );
    for (const rel of [
      'scripts/onboard.sh',
      'scripts/vuc-proof.ts',
      'src/core/vuc.ts',
      'src/core/sqliteStore.ts',
      'src/core/authGad.ts',
      'src/core/legacyRegistry.ts',
      'proof/vuc-legacy-manifest.txt',
      'data/parametrix.db',
      'data/parametrix.sqlite',
    ]) {
      fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), 'ok');
    }
    fs.mkdirSync(path.join(root, 'legacy'), { recursive: true });

    const keyPair = loadOrCreateEd25519KeyPair(
      path.join(root, 'data/vuc-ed25519-private.pem'),
      path.join(root, 'proof/vuc-ed25519-public.pem'),
    );
    const proof = signVucProof({
      operation: 'audit-test',
      input: { a: 1 },
      output: { b: 2 },
      commit: 'main',
      runner: 'vitest',
      nodeVersion: 'v22.23.2',
      duracaoMs: 1,
      timestamp: '2026-11-20T00:00:00.000Z',
      keyPair,
    });
    writeVucProofFile(path.join(root, 'proof/vuc-latest.json'), proof);

    const fullAudit = runSprint0Audit(root, 22);
    expect(fullAudit.total).toBe(26);
    expect(fullAudit.passed).toBe(26);
    expect(fullAudit.failed).toBe(0);
  });
});
