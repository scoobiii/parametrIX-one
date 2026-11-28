import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildProcessHash,
  canonicalJson,
  extractRawPublicKey,
  extractSeedFromPkcs8Pem,
  loadOrCreateEd25519KeyPair,
  readVucProofFile,
  sha256Hex,
  signVucProof,
  verifyVucProof,
  writeVucProofFile,
} from './vuc.ts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-vuc-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('vuc Ed25519 engine (tweetnacl)', () => {
  it('serializes canonical JSON deterministically across key orders and arrays', () => {
    const a = canonicalJson({ b: 2, a: 1, ignored: undefined, list: [null, { d: 4, c: 3 }] });
    const b = canonicalJson({ a: 1, list: [null, { c: 3, d: 4 }], b: 2 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":1,"b":2,"list":[null,{"c":3,"d":4}]}');
  });

  it('computes sha256 and process hash deterministically', () => {
    expect(sha256Hex('parametrix')).toHaveLength(64);
    expect(buildProcessHash('v22.23.2', 'abc1234', '2026-11-20T00:00:00.000Z')).toBe(
      buildProcessHash('v22.23.2', 'abc1234', '2026-11-20T00:00:00.000Z'),
    );
  });

  it('creates, reloads, and deterministically signs/verifies Ed25519 proofs', () => {
    const dir = makeTempDir();
    const priv = path.join(dir, 'keys/private.pem');
    const pub = path.join(dir, 'keys/public.pem');

    const created = loadOrCreateEd25519KeyPair(priv, pub);
    const reloaded = loadOrCreateEd25519KeyPair(priv, pub);
    expect(reloaded.privateKeyPem).toBe(created.privateKeyPem);
    expect(reloaded.publicKeyPem).toBe(created.publicKeyPem);
    expect(Buffer.from(reloaded.publicKey).equals(Buffer.from(created.publicKey))).toBe(true);

    const signParams = {
      operation: 'unit-test',
      input: { x: 1 },
      output: { y: 2 },
      commit: 'deadbeef',
      runner: 'vitest',
      nodeVersion: 'v22.23.2',
      duracaoMs: -5,
      timestamp: '2026-11-20T00:00:00.000Z',
      keyPair: created,
    };

    const proof = signVucProof(signParams);
    const proofDeterministic = signVucProof(signParams);
    expect(proof.signature).toBe(proofDeterministic.signature);
    expect(proof.vuc_id).toBe(proofDeterministic.vuc_id);
    expect(proof.duracao_ms).toBe(0);
    expect(proof.status).toBe('VERIFIED');
    expect(verifyVucProof(proof).valid).toBe(true);

    const proofFile = path.join(dir, 'proof/vuc-latest.json');
    expect(readVucProofFile(proofFile)).toBeNull();
    writeVucProofFile(proofFile, proof);
    expect(readVucProofFile(proofFile)).toEqual(proof);
  });

  it('rejects tampered algorithm, payload, signature length, forged signature, and malformed PEMs', () => {
    const dir = makeTempDir();
    const keyPair = loadOrCreateEd25519KeyPair(
      path.join(dir, 'priv.pem'),
      path.join(dir, 'pub.pem'),
    );
    const proof = signVucProof({
      operation: 'tamper-test',
      input: { a: 1 },
      output: { b: 2 },
      commit: 'main',
      runner: 'vitest',
      nodeVersion: 'v22.23.2',
      duracaoMs: 12,
      timestamp: '2026-11-20T00:00:00.000Z',
      keyPair,
    });

    expect(verifyVucProof({ ...proof, algorithm: 'RSA' as unknown as 'Ed25519' }).valid).toBe(false);
    expect(verifyVucProof({ ...proof, payload_assinado: 'tampered' }).valid).toBe(false);
    expect(verifyVucProof({ ...proof, signature: Buffer.from('bad').toString('base64') }).valid).toBe(false);
    expect(
      verifyVucProof({
        ...proof,
        signature: Buffer.alloc(64, 7).toString('base64'),
      }).valid,
    ).toBe(false);
    expect(verifyVucProof({ ...proof, public_key_pem: 'NOT-A-PEM' }).valid).toBe(false);
    expect(() => extractRawPublicKey('NOT-A-PEM')).toThrow('SPKI PEM inválida');
    expect(() => extractSeedFromPkcs8Pem('NOT-A-PEM')).toThrow('PKCS#8 PEM inválida');
  });
});
