import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanLegacyArtifacts, writeLegacyManifest } from './legacyRegistry.ts';

const tempDirs: string[] = [];

function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-legacy-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('legacyRegistry', () => {
  it('handles missing legacy and proof directories', () => {
    const root = makeTempRoot();
    const report = scanLegacyArtifacts(root);
    expect(report).toEqual({
      legacyDirExists: false,
      files: [],
      manifestFiles: [],
    });

    const manifestPath = writeLegacyManifest(root);
    expect(fs.readFileSync(manifestPath, 'utf8')).toContain('NENHUM ARQUIVO LEGADO');
  });

  it('hashes nested legacy files and detects vuc-legacy-*.txt manifests', () => {
    const root = makeTempRoot();
    fs.mkdirSync(path.join(root, 'legacy/v1'), { recursive: true });
    fs.writeFileSync(path.join(root, 'legacy/old.ts'), 'export const old = 1;\n');
    fs.writeFileSync(path.join(root, 'legacy/v1/schema.json'), '{}');
    fs.symlinkSync(path.join(root, 'legacy/old.ts'), path.join(root, 'legacy/old-link.ts'));
    fs.mkdirSync(path.join(root, 'proof'), { recursive: true });
    fs.writeFileSync(path.join(root, 'proof/other.txt'), 'ignore');

    const manifestPath = writeLegacyManifest(root, 'vuc-legacy-v1.txt');
    const manifestText = fs.readFileSync(manifestPath, 'utf8');
    expect(manifestText).toContain('legacy/old.ts');
    expect(manifestText).toContain('legacy/v1/schema.json');

    const report = scanLegacyArtifacts(root);
    expect(report.legacyDirExists).toBe(true);
    expect(report.files).toHaveLength(2);
    expect(report.manifestFiles).toEqual(['proof/vuc-legacy-v1.txt']);
  });
});
