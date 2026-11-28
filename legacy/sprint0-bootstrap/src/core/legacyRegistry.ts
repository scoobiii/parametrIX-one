import fs from 'node:fs';
import path from 'node:path';
import { sha256Hex } from './vuc.ts';

export interface LegacyFileEntry {
  relativePath: string;
  sha256: string;
  sizeBytes: number;
}

export interface LegacyAuditReport {
  legacyDirExists: boolean;
  files: LegacyFileEntry[];
  manifestFiles: string[];
}

function collectFilesRecursive(dir: string, baseDir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full, baseDir));
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

export function scanLegacyArtifacts(rootDir: string): LegacyAuditReport {
  const legacyDir = path.join(rootDir, 'legacy');
  const proofDir = path.join(rootDir, 'proof');
  const legacyDirExists = fs.existsSync(legacyDir);

  const relPaths = collectFilesRecursive(legacyDir, legacyDir);
  const files: LegacyFileEntry[] = relPaths.map((relPath) => {
    const fullPath = path.join(legacyDir, relPath);
    const content = fs.readFileSync(fullPath);
    return {
      relativePath: `legacy/${relPath}`,
      sha256: sha256Hex(content),
      sizeBytes: content.byteLength,
    };
  });

  const manifestFiles = fs.existsSync(proofDir)
    ? fs
        .readdirSync(proofDir)
        .filter((name) => /^vuc-legacy-.*\.txt$/.test(name))
        .sort()
        .map((name) => `proof/${name}`)
    : [];

  return {
    legacyDirExists,
    files,
    manifestFiles,
  };
}

export function writeLegacyManifest(rootDir: string, manifestName = 'vuc-legacy-manifest.txt'): string {
  const report = scanLegacyArtifacts(rootDir);
  const proofDir = path.join(rootDir, 'proof');
  fs.mkdirSync(proofDir, { recursive: true });
  const manifestPath = path.join(proofDir, manifestName);

  const lines =
    report.files.length === 0
      ? ['# NENHUM ARQUIVO LEGADO REGISTRADO EM legacy/']
      : report.files.map((item) => `${item.sha256}  ${item.relativePath}`);

  fs.writeFileSync(manifestPath, `${lines.join('\n')}\n`, 'utf8');
  return manifestPath;
}
