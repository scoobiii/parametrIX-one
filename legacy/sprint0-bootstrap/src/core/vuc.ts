import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nacl from 'tweetnacl';

export type VucStatus = 'VERIFIED' | 'FAILED';

export interface VucKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export interface VucProofRecord {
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
  status: VucStatus;
  timestamp: string;
}

export interface VucVerifyResult {
  valid: boolean;
  reason: string;
  expectedPayload: string;
}

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function encodePem(label: string, der: Buffer): string {
  const b64 = der.toString('base64');
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

function decodePem(pem: string): Buffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  return Buffer.from(body, 'base64');
}

export function extractRawPublicKey(publicKeyPem: string): Uint8Array {
  const der = decodePem(publicKeyPem);
  if (
    der.length !== SPKI_ED25519_PREFIX.length + nacl.sign.publicKeyLength ||
    !der.subarray(0, SPKI_ED25519_PREFIX.length).equals(SPKI_ED25519_PREFIX)
  ) {
    throw new Error('Chave pública Ed25519 SPKI PEM inválida.');
  }
  return new Uint8Array(der.subarray(SPKI_ED25519_PREFIX.length));
}

export function extractSeedFromPkcs8Pem(privateKeyPem: string): Uint8Array {
  const der = decodePem(privateKeyPem);
  if (
    der.length !== PKCS8_ED25519_PREFIX.length + nacl.sign.seedLength ||
    !der.subarray(0, PKCS8_ED25519_PREFIX.length).equals(PKCS8_ED25519_PREFIX)
  ) {
    throw new Error('Chave privada Ed25519 PKCS#8 PEM inválida.');
  }
  return new Uint8Array(der.subarray(PKCS8_ED25519_PREFIX.length));
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries = keys
    .filter((k) => record[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`);
  return `{${entries.join(',')}}`;
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function buildProcessHash(nodeVersion: string, commit: string, timestamp: string): string {
  return sha256Hex(`${nodeVersion}|${commit}|${timestamp}`);
}

export function loadOrCreateEd25519KeyPair(
  privateKeyPath: string,
  publicKeyPath: string,
): VucKeyPair {
  if (fs.existsSync(privateKeyPath) && fs.existsSync(publicKeyPath)) {
    const privateKeyPem = fs.readFileSync(privateKeyPath, 'utf8');
    const publicKeyPem = fs.readFileSync(publicKeyPath, 'utf8');
    const seed = extractSeedFromPkcs8Pem(privateKeyPem);
    const keyPair = nacl.sign.keyPair.fromSeed(seed);
    return {
      privateKeyPem,
      publicKeyPem,
      publicKey: keyPair.publicKey,
      secretKey: keyPair.secretKey,
    };
  }

  fs.mkdirSync(path.dirname(privateKeyPath), { recursive: true });
  fs.mkdirSync(path.dirname(publicKeyPath), { recursive: true });

  const seed = new Uint8Array(randomBytes(nacl.sign.seedLength));
  const keyPair = nacl.sign.keyPair.fromSeed(seed);
  const privateKeyPem = encodePem(
    'PRIVATE KEY',
    Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seed)]),
  );
  const publicKeyPem = encodePem(
    'PUBLIC KEY',
    Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(keyPair.publicKey)]),
  );

  fs.writeFileSync(privateKeyPath, privateKeyPem, { mode: 0o600 });
  fs.writeFileSync(publicKeyPath, publicKeyPem, { mode: 0o644 });

  return {
    privateKeyPem,
    publicKeyPem,
    publicKey: keyPair.publicKey,
    secretKey: keyPair.secretKey,
  };
}

export interface SignVucParams {
  operation: string;
  input: unknown;
  output: unknown;
  commit: string;
  runner: string;
  nodeVersion: string;
  duracaoMs: number;
  timestamp: string;
  keyPair: VucKeyPair;
}

export function signVucProof(params: SignVucParams): VucProofRecord {
  const hashInput = sha256Hex(canonicalJson(params.input));
  const hashOutput = sha256Hex(canonicalJson(params.output));
  const hashProcesso = buildProcessHash(params.nodeVersion, params.commit, params.timestamp);
  const payloadAssinado = `${hashInput}:${hashOutput}:${hashProcesso}`;
  const messageBytes = new Uint8Array(Buffer.from(payloadAssinado, 'utf8'));
  const signatureBytes = nacl.sign.detached(messageBytes, params.keyPair.secretKey);
  const signature = Buffer.from(signatureBytes).toString('base64');
  const vucId = `vuc-${sha256Hex(`${payloadAssinado}:${signature}`).slice(0, 16)}`;

  return {
    vuc_id: vucId,
    operation: params.operation,
    hash_input: hashInput,
    hash_output: hashOutput,
    hash_processo: hashProcesso,
    payload_assinado: payloadAssinado,
    signature,
    public_key_pem: params.keyPair.publicKeyPem,
    algorithm: 'Ed25519',
    commit: params.commit,
    runner: params.runner,
    duracao_ms: Math.max(0, Math.round(params.duracaoMs)),
    status: 'VERIFIED',
    timestamp: params.timestamp,
  };
}

export function verifyVucProof(proof: VucProofRecord): VucVerifyResult {
  const expectedPayload = `${proof.hash_input}:${proof.hash_output}:${proof.hash_processo}`;
  if (proof.algorithm !== 'Ed25519') {
    return { valid: false, reason: 'Algoritmo inválido (esperado Ed25519)', expectedPayload };
  }
  if (proof.payload_assinado !== expectedPayload) {
    return { valid: false, reason: 'Payload assinado diverge dos hashes informados', expectedPayload };
  }
  try {
    const publicKey = extractRawPublicKey(proof.public_key_pem);
    const signatureBuf = Buffer.from(proof.signature, 'base64');
    if (signatureBuf.length !== nacl.sign.signatureLength) {
      return { valid: false, reason: 'Assinatura Ed25519 inválida (comprimento != 64 bytes)', expectedPayload };
    }
    const messageBytes = new Uint8Array(Buffer.from(expectedPayload, 'utf8'));
    const isValid = nacl.sign.detached.verify(
      messageBytes,
      new Uint8Array(signatureBuf),
      publicKey,
    );
    if (!isValid) {
      return { valid: false, reason: 'Assinatura Ed25519 inválida', expectedPayload };
    }
    return { valid: true, reason: 'Assinatura Ed25519 (tweetnacl) validada com sucesso', expectedPayload };
  } catch (err) {
    return { valid: false, reason: `Falha na verificação criptográfica: ${String(err)}`, expectedPayload };
  }
}

export function writeVucProofFile(proofPath: string, proof: VucProofRecord): void {
  fs.mkdirSync(path.dirname(proofPath), { recursive: true });
  fs.writeFileSync(proofPath, `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
}

export function readVucProofFile(proofPath: string): VucProofRecord | null {
  if (!fs.existsSync(proofPath)) {
    return null;
  }
  const raw = fs.readFileSync(proofPath, 'utf8');
  return JSON.parse(raw) as VucProofRecord;
}
