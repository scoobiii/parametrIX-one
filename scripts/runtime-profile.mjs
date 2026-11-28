#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';

const rootDir = process.env.PARAMETRIX_ROOT_DIR
  ? path.resolve(process.env.PARAMETRIX_ROOT_DIR)
  : process.cwd();

const archLabels = {
  arm64: 'ARM64',
  x64: 'x64',
};

const osLabels = {
  linux: 'Linux',
  darwin: 'macOS',
  win32: 'Windows',
};

const archSupported = Object.hasOwn(archLabels, process.arch);
const osSupported = Object.hasOwn(osLabels, process.platform);
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
const nodeSupported = nodeMajor > 24 || (nodeMajor === 24 && nodeMinor >= 12);
const linuxNativeQwenSupported = process.platform === 'linux' && archSupported;
const qwenBinaryCandidates = [
  path.join(rootDir, 'models', 'llama-bin', 'llama-completion'),
  path.join(rootDir, 'models', 'llama-bin', 'llama-cli'),
];
const qwenModelPath = path.join(rootDir, 'models', 'qwen', 'qwen2.5-0.5b-instruct-q4_k_m.gguf');
const qwenBinaryPath = qwenBinaryCandidates.find((candidate) => existsSync(candidate)) ?? null;
const qwenModelReady = existsSync(qwenModelPath) && statSync(qwenModelPath).size > 100_000_000;

const profile = {
  schema: 'parametrix.runtime-profile.v1',
  rootDir,
  platform: {
    os: process.platform,
    osLabel: osLabels[process.platform] ?? process.platform,
    arch: process.arch,
    archLabel: archLabels[process.arch] ?? process.arch,
    node: process.version,
    nodeMajor,
    nodeMinor,
    cpus: os.cpus().length,
    totalMemoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
  },
  target: osSupported && archSupported ? `${process.platform}-${process.arch}` : 'unsupported',
  execution: {
    desktopOrVm64: process.arch === 'x64',
    arm64: process.arch === 'arm64',
    nativeQwenSupported: linuxNativeQwenSupported,
    nativeQwenReady: Boolean(qwenBinaryPath && qwenModelReady),
    qwenBinaryPath: qwenBinaryPath ? path.relative(rootDir, qwenBinaryPath) : null,
    qwenModelPath: qwenModelReady ? path.relative(rootDir, qwenModelPath) : null,
  },
  requirements: {
    node: '>=24.12.0',
    supportedArchitectures: ['arm64', 'x64'],
    supportedPlatforms: ['linux', 'darwin', 'win32'],
    nativeQwenInstallerTargets: ['linux-arm64', 'linux-x64'],
  },
  status: osSupported && archSupported && nodeSupported ? 'SUPPORTED' : 'BLOCKED',
};

export function detectRuntimeProfile() {
  return profile;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify(profile, null, 2));
  process.exit(profile.status === 'SUPPORTED' ? 0 : 1);
}
