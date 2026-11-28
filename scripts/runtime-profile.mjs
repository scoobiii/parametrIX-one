#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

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
const totalMemoryGb = Number((os.totalmem() / 1024 ** 3).toFixed(2));
const commandAvailable = (command, args = ['--help']) => {
  try {
    return spawnSync(command, args, { stdio: 'ignore', timeout: 1500 }).status === 0;
  } catch {
    return false;
  }
};
const acceleratorCandidates = [
  { id: 'nvidia-cuda', kind: 'gpu', commands: [['nvidia-smi', ['--query-gpu=name', '--format=csv,noheader']]] },
  { id: 'amd-rocm', kind: 'gpu', commands: [['rocminfo', []]] },
  { id: 'apple-metal', kind: 'gpu', commands: [['system_profiler', ['SPDisplaysDataType']]] },
  { id: 'intel-xpu', kind: 'gpu', commands: [['xpu-smi', ['discovery']]] },
  { id: 'huawei-npu', kind: 'npu', commands: [['npu-smi', ['info']]] },
  { id: 'intel-npu', kind: 'npu', commands: [['intel_npu_top', ['-h']]] },
  { id: 'google-tpu', kind: 'tpu', commands: [['tpu-info', []]] },
  { id: 'google-tpu-env', kind: 'tpu', commands: [[process.env.TPU_NAME ? 'true' : '__missing__', []]] },
  { id: 'bend-hvm2', kind: 'hvm2', commands: [[process.env.PARAMETRIX_HVM2 === '1' ? 'true' : '__missing__', []]] },
];
const accelerators = acceleratorCandidates
  .filter(({ commands }) => commands.some(([command, args]) => commandAvailable(command, args)))
  .map(({ id, kind }) => ({ id, kind }));
const acceleratorKind = accelerators.find(({ kind }) => kind === 'gpu')?.kind
  ?? accelerators.find(({ kind }) => kind === 'npu')?.kind
  ?? accelerators.find(({ kind }) => kind === 'tpu')?.kind
  ?? (accelerators.some(({ kind }) => kind === 'hvm2') ? 'hvm2' : 'cpu');
const qwenModelTier = (acceleratorKind !== 'cpu' && totalMemoryGb >= 16) || totalMemoryGb >= 32
  ? '7b'
  : totalMemoryGb >= 8 ? '3b' : totalMemoryGb >= 6 ? '1.5b' : '0.5b';
const qwenModelCatalog = {
  '0.5b': { modelId: 'qwen2.5-0.5b-instruct-q4', repo: 'Qwen/Qwen2.5-0.5B-Instruct-GGUF', file: 'qwen2.5-0.5b-instruct-q4_k_m.gguf', minMemoryGb: 2 },
  '1.5b': { modelId: 'qwen2.5-1.5b-instruct-q4', repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF', file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf', minMemoryGb: 6 },
  '3b': { modelId: 'qwen2.5-3b-instruct-q4', repo: 'Qwen/Qwen2.5-3B-Instruct-GGUF', file: 'qwen2.5-3b-instruct-q4_k_m.gguf', minMemoryGb: 8 },
  '7b': { modelId: 'qwen2.5-7b-instruct-q4', repo: 'Qwen/Qwen2.5-7B-Instruct-GGUF', file: 'qwen2.5-7b-instruct-q4_k_m.gguf', minMemoryGb: 16 },
};
const selectedQwenModel = qwenModelCatalog[qwenModelTier];
const qwenBinaryCandidates = [
  path.join(rootDir, 'models', 'llama-bin', 'llama-completion'),
  path.join(rootDir, 'models', 'llama-bin', 'llama-cli'),
];
const qwenModelCandidates = [selectedQwenModel.file, ...Object.values(qwenModelCatalog).map((model) => model.file)];
const qwenModelPath = qwenModelCandidates.map((file) => path.join(rootDir, 'models', 'qwen', file)).find((candidate) => existsSync(candidate));
const qwenBinaryPath = qwenBinaryCandidates.find((candidate) => existsSync(candidate)) ?? null;
const qwenModelReady = Boolean(qwenModelPath && statSync(qwenModelPath).size > 100_000_000);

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
    totalMemoryGb,
  },
  target: osSupported && archSupported ? `${process.platform}-${process.arch}` : 'unsupported',
  execution: {
    desktopOrVm64: process.arch === 'x64',
    arm64: process.arch === 'arm64',
    nativeQwenSupported: linuxNativeQwenSupported,
    nativeQwenReady: Boolean(qwenBinaryPath && qwenModelReady),
    selectedQwenModel,
    qwenModelTier,
    accelerators,
    acceleratorKind,
    executionThreads: Math.max(1, Math.min(16, os.cpus().length)),
    parallelBackend: acceleratorKind === 'cpu' ? 'cpu-threads' : acceleratorKind,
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
