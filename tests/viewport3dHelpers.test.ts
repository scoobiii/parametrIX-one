import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DISPLAY_MODE_OPTIONS,
  MEASURE_MODE_OPTIONS,
  STANDARD_VIEW_OPTIONS,
  buildFamilyLegend,
  formatMeasurement,
} from '../src/components/viewport3dHelpers';

describe('viewport3dHelpers & Viewport3D hook invariants', () => {
  it('formats angular and linear measurements correctly', () => {
    expect(formatMeasurement(30.55, true, 'mm')).toBe('30.6°');
    expect(formatMeasurement(100, false, 'mm')).toBe('100.00 mm');
    expect(formatMeasurement(100, false, 'cm')).toBe('10.00 cm');
    expect(formatMeasurement(1000, false, 'm')).toBe('1.0000 m');
    expect(formatMeasurement(25.4, false, 'in')).toBe('1.000 in');
  });

  it('builds deduplicated family legends', () => {
    const result = buildFamilyLegend([
      {
        id: 'a',
        name: 'Hub',
        family: 'Rotor',
        subFamily: 'Core',
        sourceLayer: 'HUB',
        maskColorHex: '#f59e0b',
        inferredMaterial: 'titanium',
        triangleCount: 500,
        center: [0, 0, 0],
        size: [10, 10, 10],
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
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.processSummary).toBe('CNC 5-Eixos');
  });

  it('keeps static option catalogs complete and Viewport3D hooks top-level', () => {
    expect(DISPLAY_MODE_OPTIONS).toHaveLength(8);
    expect(MEASURE_MODE_OPTIONS).toHaveLength(6);
    expect(STANDARD_VIEW_OPTIONS).toHaveLength(7);

    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Viewport3D.tsx'),
      'utf8'
    );
    const lines = src.split('\n');
    const startIdx = lines.findIndex((l) => l.includes('export const Viewport3D:'));
    const jsxReturnIdx = lines.findIndex((l, idx) => idx > startIdx && /^  return \(/.test(l));
    expect(startIdx).toBeGreaterThan(-1);
    expect(jsxReturnIdx).toBeGreaterThan(startIdx);

    const hookRegex = /\b(useRef|useState|useEffect|useCallback|useMemo|useLayoutEffect|useReducer|useContext)\b/;
    for (let i = startIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (hookRegex.test(line)) {
        expect(i).toBeLessThan(jsxReturnIdx);
        expect(line).toMatch(
          /^  (?:const .*?=\s*)?(?:useRef|useState|useEffect|useCallback|useMemo|useLayoutEffect|useReducer|useContext)\b/
        );
      }
    }
  });
});
