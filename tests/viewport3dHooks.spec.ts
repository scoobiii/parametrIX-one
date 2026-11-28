import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DISPLAY_MODE_OPTIONS,
  MEASURE_MODE_OPTIONS,
  STANDARD_VIEW_OPTIONS,
  buildFamilyLegend,
  formatMeasurement,
} from '../src/components/viewport3dHelpers';

test('formatMeasurement formats angles and metric/imperial units accurately', () => {
  assert.equal(formatMeasurement(45.24, true, 'mm'), '45.2°');
  assert.equal(formatMeasurement(125.5, false, 'mm'), '125.50 mm');
  assert.equal(formatMeasurement(125.5, false, 'cm'), '12.55 cm');
  assert.equal(formatMeasurement(1255, false, 'm'), '1.2550 m');
  assert.equal(formatMeasurement(25.4, false, 'in'), '1.000 in');
});

test('buildFamilyLegend aggregates component counts and process summaries per family', () => {
  const legend = buildFamilyLegend([
    {
      id: 'c1',
      name: 'Impeller Blade A',
      family: 'AeroRotor',
      subFamily: 'Blade',
      sourceLayer: 'ROTOR',
      maskColorHex: '#38bdf8',
      inferredMaterial: 'titanium',
      triangleCount: 1200,
      center: [0, 0, 0],
      size: [50, 20, 10],
      manufacturingProcess: {
        processCategory: 'usinagem-cnc',
        machineType: 'cnc-5axis',
        processLabel: 'CNC 5-Eixos',
        routingSteps: ['Desbaste', 'Acabamento'],
        toleranceSpec: 'ISO 2768-f',
        fixtureNotes: 'Fixação 5 eixos',
        isAdditive: false,
        materialLabel: 'Titânio Ti-6Al-4V',
      },
    },
    {
      id: 'c2',
      name: 'Impeller Blade B',
      family: 'AeroRotor',
      subFamily: 'Blade',
      sourceLayer: 'ROTOR',
      maskColorHex: '#38bdf8',
      inferredMaterial: 'titanium',
      triangleCount: 1200,
      center: [10, 0, 0],
      size: [50, 20, 10],
      manufacturingProcess: {
        processCategory: 'aditiva-lpbf',
        machineType: 'powder-metal',
        processLabel: 'DMLS Ti6Al4V',
        routingSteps: ['Sinterização LPBF', 'Alívio Térmico'],
        toleranceSpec: 'ISO 2768-f',
        fixtureNotes: 'Plataforma DMLS',
        isAdditive: true,
        materialLabel: 'Titânio Ti-6Al-4V',
      },
    },
  ]);

  assert.equal(legend.length, 1);
  assert.equal(legend[0].count, 2);
  assert.equal(legend[0].processSummary, 'CNC 5-Eixos · DMLS Ti6Al4V');
});

test('Viewport3D option catalogs are populated', () => {
  assert.equal(DISPLAY_MODE_OPTIONS.length, 8);
  assert.equal(MEASURE_MODE_OPTIONS.length, 6);
  assert.equal(STANDARD_VIEW_OPTIONS.length, 7);
});

test('Viewport3D keeps all React hooks strictly at top-level component scope', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Viewport3D.tsx'),
    'utf8'
  );
  const lines = src.split('\n');
  const startIdx = lines.findIndex((l) => l.includes('export const Viewport3D:'));
  assert.ok(startIdx >= 0, 'Viewport3D component export must exist');
  const jsxReturnIdx = lines.findIndex((l, idx) => idx > startIdx && /^  return \(/.test(l));
  assert.ok(jsxReturnIdx > startIdx, 'Viewport3D JSX return must exist');

  const hookRegex = /\b(useRef|useState|useEffect|useCallback|useMemo|useLayoutEffect|useReducer|useContext)\b/;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (hookRegex.test(line)) {
      assert.ok(i < jsxReturnIdx, `Hook found after JSX return on line ${i + 1}: ${line}`);
      assert.match(
        line,
        /^  (?:const .*?=\s*)?(?:useRef|useState|useEffect|useCallback|useMemo|useLayoutEffect|useReducer|useContext)\b/,
        `Hook on line ${i + 1} is not at top-level 2-space indent: ${line}`
      );
    }
  }
});

test('vite.config.ts deduplicates react, react-dom, and three', () => {
  const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.match(viteCfg, /dedupe:\s*\[\s*'react'\s*,\s*'react-dom'\s*,\s*'three'\s*\]/);
});
