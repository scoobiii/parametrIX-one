import { describe, expect, it } from 'vitest';
import {
  BLISK_FAST_SIM_DENSITY_SCALE,
  buildNurbsSurfaceFromParams,
  tessellateNurbsSurface,
} from '../src/kernel/nurbs';
import { resolvePartEngineeringProfile } from '../src/kernel/componentClassifier';
import { evaluateStructuralFea } from '../src/kernel/structuralFea';
import { computeScoobiiiVucProof } from '../src/kernel/scoobiiiVuc';
import {
  FORBIDDEN_FIRTREE_MCP_TOOL,
  UGEE1000BR_BLISK_LPBF_CONFIG,
  UGEE1000BR_BLISK_MCP_SEQUENCE,
  buildBliskLpbfAdditiveSettings,
  evaluateBliskLpbfAdditiveCompliance,
} from '../src/kernel/turbineArchitecture';
import {
  executeQwenSimpleToolHarness,
  listHarnessDynamicProjects,
} from '../src/kernel/qwenSimpleToolHarness';
import {
  canApplyMagicPenOpForArchitecture,
  computeLpbfOverhangColors,
  resolveMagicPenTabsForArchitecture,
} from '../src/components/viewport3dHelpers';
import type { ParametricDesignParams, PartEngineeringProfile } from '../src/types/cad';

const BLISK_PARAMS: ParametricDesignParams = {
  preset: 'impeller',
  spanX: 320,
  spanY: 320,
  archHeight: 55,
  waveAmplitude: 16,
  twistDeg: 34.5,
  thicknessMm: 5.0,
  uDivisions: 24,
  vDivisions: 20,
  ribCountU: 6,
  ribCountV: 4,
  ribHeightMm: 14,
  attractorStrength: 0,
};

const AERO_PROFILE: PartEngineeringProfile = resolvePartEngineeringProfile({
  filename: 'UGEE1000BR-BLISK-LPBF.nurbs',
  rawText: 'Rotor UGEE1000BR Blisk LPBF Peça Única Titânio AS9100',
  preset: 'impeller',
  segmentOverride: 'aeroespacial',
});

describe('UGEE1000BR Peça Única (Blisk) LPBF Architecture', () => {
  it('excludes cad.apply_magic_pen_firtree and requires cad.boolean_fuse_blisk', () => {
    expect(UGEE1000BR_BLISK_MCP_SEQUENCE).not.toContain(FORBIDDEN_FIRTREE_MCP_TOOL);
    expect(UGEE1000BR_BLISK_MCP_SEQUENCE).toContain('cad.boolean_fuse_blisk');
  });

  it('validates self-supporting LPBF overhang >= 45° and monolithic Kt = 1.0 in scoobiiiVuc', () => {
    const surface = buildNurbsSurfaceFromParams(BLISK_PARAMS);
    const meshData = tessellateNurbsSurface(surface, 6, 4, 14);
    const feaResult = evaluateStructuralFea(
      surface,
      meshData,
      BLISK_PARAMS,
      'titanium',
      {
        loadNewtons: 4500,
        supportMode: 'edge-clamped',
        loadPattern: 'center-point',
        targetSafetyFactor: 1.5,
      },
      'all',
      AERO_PROFILE,
      null,
      []
    );
    const report = computeScoobiiiVucProof({
      surface,
      meshData,
      designParams: BLISK_PARAMS,
      materialFinish: 'titanium',
      feaSettings: {
        loadNewtons: 4500,
        supportMode: 'edge-clamped',
        loadPattern: 'center-point',
        targetSafetyFactor: 1.5,
      },
      feaResult,
      partProfile: AERO_PROFILE,
      featureOps: [],
      turbineArchitecture: 'blisk-lpbf',
    });

    expect(report.turbineArchitecture).toBe('blisk-lpbf');
    expect(report.lpbfProof?.selfSupporting).toBe(true);
    expect(report.lpbfProof?.measuredOverhangAngleDeg).toBeGreaterThanOrEqual(45);
    expect(report.physicsProof.stressConcentrationKt).toBe(1);
    expect(report.checks.find((c) => c.id === 'vuc-lpbf-overhang')?.passed).toBe(true);
    expect(report.checks.find((c) => c.id === 'vuc-blisk-monolithic')?.passed).toBe(true);
  });

  it('rejects fir-tree slot tabs/operations in Viewport3D helpers and routes Qwen harness to Blisk', () => {
    const tabs = resolveMagicPenTabsForArchitecture('blisk-lpbf');
    expect(tabs.some((t) => t.id === 'blisk')).toBe(true);
    expect(tabs.some((t) => t.id === 'slot')).toBe(false);
    expect(canApplyMagicPenOpForArchitecture('slot-cutout', 'blisk-lpbf').allowed).toBe(false);

    const harness = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'Rotor UGEE1000BR Peça Única Blisk LPBF',
      projects: listHarnessDynamicProjects(),
      context: {
        activeProjectId: 'preset-aero-titanium',
        activeProjectTitle: 'Rotor UGEE1000BR',
        partName: 'Rotor UGEE1000BR Blisk LPBF',
        segment: 'aeroespacial',
        machineType: 'powder-metal',
        triangleCount: 1800,
        volumeCm3: 245,
        batchQty: 1,
        marginPct: 28,
        taxRegime: 'presumido',
        vucHash: 'vuc_test_blisk_lpbf',
      },
    });
    const bliskStep = harness.trajectory.find((s) => s.toolName === 'cad.boolean_fuse_blisk');
    expect(bliskStep).toBeDefined();
    expect(bliskStep?.args.allowPresets).toBe(false);
    expect(harness.trajectory.some((s) => s.toolName === FORBIDDEN_FIRTREE_MCP_TOOL)).toBe(false);

    const colors = computeLpbfOverhangColors(new Float32Array([0, -1, 0, 0, 1, 0]), 45);
    expect(colors[0]).toBeGreaterThan(0.9);
    expect(colors[4]).toBeGreaterThan(0.65);
  });

  it('builds and validates Blisk LPBF additive settings (0% support, 45° overhang) bound to UGEE1000BR_BLISK_LPBF_CONFIG', () => {
    const additive = buildBliskLpbfAdditiveSettings();
    expect(additive.supportDensityPct).toBe(0);
    expect(additive.supportPattern).toBe('none');
    expect(additive.overhangAngleDeg).toBe(45);

    const ok = evaluateBliskLpbfAdditiveCompliance({
      machineType: 'powder-metal',
      additiveConfig: additive,
      config: UGEE1000BR_BLISK_LPBF_CONFIG,
    });
    expect(ok.allCompliant).toBe(true);
    expect(ok.bladeInclinationDeg).toBe(55.5);

    const invalidOverhang = evaluateBliskLpbfAdditiveCompliance({
      machineType: 'powder-metal',
      additiveConfig: { ...additive, overhangAngleDeg: 38, supportDensityPct: 16 },
    });
    expect(invalidOverhang.allCompliant).toBe(false);
    expect(invalidOverhang.isZeroSupport).toBe(false);
    expect(invalidOverhang.isOverhangCompliant).toBe(false);
  });

  it('reduces Blisk triangle count via tessellateNurbsSurface densityScale for fast simulation', () => {
    const surface = buildNurbsSurfaceFromParams({
      ...BLISK_PARAMS,
      uDivisions: 34,
      vDivisions: 34,
    });
    const fullMesh = tessellateNurbsSurface(surface, 6, 4, 14, 1.0);
    const fastMesh = tessellateNurbsSurface(
      surface,
      6,
      4,
      14,
      BLISK_FAST_SIM_DENSITY_SCALE
    );
    expect(fastMesh.triangleCount).toBeLessThan(fullMesh.triangleCount * 0.3);
    expect(fastMesh.vertexCount).toBeGreaterThan(0);
    expect(fastMesh.indices.length).toBe(fastMesh.triangleCount * 3);
  });

  it('emits switch-project for preset-aero-titanium before switch-layer when invoked from a non-Blisk workspace', () => {
    const res = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'gerar rotor UGEE1000BR Blisk LPBF',
      projects: listHarnessDynamicProjects(),
      context: {
        activeProjectId: 'preset-bim-dome',
        activeProjectTitle: 'Casca NURBS Dupla Curvatura',
        partName: 'Casca NURBS Dupla Curvatura',
        segment: 'arquitetura-bim',
        machineType: 'cnc-5axis',
        triangleCount: 1536,
        volumeCm3: 180,
        batchQty: 1,
        marginPct: 25,
        taxRegime: 'presumido',
        vucHash: 'vuc_test_non_blisk',
      },
    });

    expect(res.activeProject.id).toBe('preset-aero-titanium');
    expect(res.actionsToApply).toEqual([
      expect.objectContaining({
        type: 'switch-project',
        presetId: 'preset-aero-titanium',
      }),
      {
        type: 'switch-layer',
        layer: 'cad',
        targetTab: 'viewport',
      },
    ]);
  });
});


