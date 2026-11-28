import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  buildNormalizedBliskRotorProfile,
  computeLpbfOverhangMetrics,
  evaluateBliskLpbfAdditiveCompliance,
} from '../src/kernel/turbineArchitecture';
import {
  executeQwenSimpleToolHarness,
  listHarnessDynamicProjects,
} from '../src/kernel/qwenSimpleToolHarness';
import { handleAeroCadMcpToolCall } from '../src/server/mcpAeroCadHandler';
import {
  canApplyMagicPenOpForArchitecture,
  computeLpbfOverhangColors,
  resolveMagicPenTabsForArchitecture,
} from '../src/components/viewport3dHelpers';
import type { ParametricDesignParams, PartEngineeringProfile } from '../src/types/cad';

const BLISK_DESIGN_PARAMS: ParametricDesignParams = {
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

const AERO_PART_PROFILE: PartEngineeringProfile = resolvePartEngineeringProfile({
  filename: 'UGEE1000BR-BLISK-LPBF.nurbs',
  rawText: 'Rotor UGEE1000BR Blisk LPBF Peça Única Titânio AS9100',
  preset: 'impeller',
  segmentOverride: 'aeroespacial',
});

test('UGEE1000BR sequence excludes cad.apply_magic_pen_firtree and uses cad.boolean_fuse_blisk', () => {
  assert.equal(UGEE1000BR_BLISK_LPBF_CONFIG.architecture, 'Peça Única (Blisk)');
  assert.equal(UGEE1000BR_BLISK_LPBF_CONFIG.manufacturing_process, 'LPBF');
  assert.equal(UGEE1000BR_BLISK_LPBF_CONFIG.allowPresets, false);
  assert.equal(UGEE1000BR_BLISK_LPBF_CONFIG.phaseLock, 'CAD_ONLY');
  assert.ok(!UGEE1000BR_BLISK_MCP_SEQUENCE.includes(FORBIDDEN_FIRTREE_MCP_TOOL as never));
  assert.ok(UGEE1000BR_BLISK_MCP_SEQUENCE.includes('cad.boolean_fuse_blisk'));
});

test('computeScoobiiiVucProof certifies Blisk LPBF rotor with overhang >= 45 deg and Kt = 1.0', () => {
  const surface = buildNurbsSurfaceFromParams(BLISK_DESIGN_PARAMS);
  const meshData = tessellateNurbsSurface(surface, 6, 4, 14);
  const feaResult = evaluateStructuralFea(
    surface,
    meshData,
    BLISK_DESIGN_PARAMS,
    'titanium',
    {
      loadNewtons: 4500,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      targetSafetyFactor: 1.5,
    },
    'all',
    AERO_PART_PROFILE,
    null,
    []
  );

  const proof = computeScoobiiiVucProof({
    surface,
    meshData,
    designParams: BLISK_DESIGN_PARAMS,
    materialFinish: 'titanium',
    feaSettings: {
      loadNewtons: 4500,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      targetSafetyFactor: 1.5,
    },
    feaResult,
    partProfile: AERO_PART_PROFILE,
    featureOps: [],
    importedModel: null,
    turbineArchitecture: 'blisk-lpbf',
    rotorSpecs: {
      hubRadiusMm: 65,
      tipRadiusMm: 160,
      axialLengthMm: 55,
      bladeCount: 32,
      twistAngleDeg: 34.5,
      filletRadiusMm: 3.5,
      trailingEdgeMm: 0.8,
      overhangMinDeg: 48,
    },
  });

  assert.equal(proof.turbineArchitecture, 'blisk-lpbf');
  assert.ok(proof.lpbfProof);
  assert.equal(proof.lpbfProof.selfSupporting, true);
  assert.ok(proof.lpbfProof.measuredOverhangAngleDeg >= 45);
  assert.ok(proof.lpbfProof.trailingEdgeThicknessMm >= 0.4);
  assert.equal(proof.physicsProof.stressConcentrationKt, 1);

  const overhangCheck = proof.checks.find((c) => c.id === 'vuc-lpbf-overhang');
  const bliskCheck = proof.checks.find((c) => c.id === 'vuc-blisk-monolithic');
  assert.ok(overhangCheck && overhangCheck.passed);
  assert.ok(bliskCheck && bliskCheck.passed);
});

test('computeScoobiiiVucProof rejects overhang < 45 deg and Fir-Tree slots in Blisk LPBF mode', () => {
  const steepParams: ParametricDesignParams = {
    ...BLISK_DESIGN_PARAMS,
    twistDeg: 55,
  };
  const surface = buildNurbsSurfaceFromParams(steepParams);
  const meshData = tessellateNurbsSurface(surface, 6, 4, 14);
  const feaResult = evaluateStructuralFea(
    surface,
    meshData,
    steepParams,
    'titanium',
    {
      loadNewtons: 4500,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      targetSafetyFactor: 1.5,
    },
    'all',
    AERO_PART_PROFILE,
    null,
    []
  );

  const lowOverhangProof = computeScoobiiiVucProof({
    surface,
    meshData,
    designParams: steepParams,
    materialFinish: 'titanium',
    feaSettings: {
      loadNewtons: 4500,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      targetSafetyFactor: 1.5,
    },
    feaResult,
    partProfile: AERO_PART_PROFILE,
    featureOps: [
      {
        id: 'op-firtree-illegal',
        kind: 'slot-cutout',
        label: 'Encaixe Fir-Tree Proibido',
        targetComponentId: 'shell',
        point: [65, 0, 0],
        normal: [0, 1, 0],
        widthMm: 8,
        lengthMm: 20,
        diameterMm: 8,
        depthMm: 6,
        createdAt: '00:00:00',
      },
    ],
    turbineArchitecture: 'blisk-lpbf',
  });

  const overhangCheck = lowOverhangProof.checks.find((c) => c.id === 'vuc-lpbf-overhang');
  const bliskCheck = lowOverhangProof.checks.find((c) => c.id === 'vuc-blisk-monolithic');
  assert.equal(overhangCheck?.passed, false);
  assert.equal(bliskCheck?.passed, false);
  assert.equal(lowOverhangProof.allPassed, false);

  const lowEdgeMetrics = computeLpbfOverhangMetrics({
    meshData,
    designParams: BLISK_DESIGN_PARAMS,
    explicitOverhangMinDeg: 52,
    explicitTrailingEdgeMm: 0.25,
    explicitFilletRadiusMm: 3.5,
    architecture: 'blisk-lpbf',
  });
  assert.equal(lowEdgeMetrics.selfSupporting, false);
});

test('handleAeroCadMcpToolCall rejects cad.apply_magic_pen_firtree, allowPresets, and overhang < 45 deg', async () => {
  const prevCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-mcp-'));
  process.chdir(tmpDir);
  try {
    const firtreeReject = await handleAeroCadMcpToolCall(FORBIDDEN_FIRTREE_MCP_TOOL, {
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
    });
    assert.equal(firtreeReject.ok, false);
    if (!firtreeReject.ok) {
      assert.equal(firtreeReject.code, -32601);
      assert.match(firtreeReject.message, /VUC_REJECT/);
    }

    const presetReject = await handleAeroCadMcpToolCall('cad.create_nurbs_hub', {
      allowPresets: true,
      phaseLock: 'CAD_ONLY',
    });
    assert.equal(presetReject.ok, false);
    if (!presetReject.ok) {
      assert.equal(presetReject.code, -32001);
    }

    const lowOverhangReject = await handleAeroCadMcpToolCall('cad.generate_twisted_blade', {
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
      architecture: 'Peça Única (Blisk)',
      manufacturing_process: 'LPBF',
      overhang_min_deg: 38.0,
      twist_angle_deg: 52.0,
    });
    assert.equal(lowOverhangReject.ok, false);
    if (!lowOverhangReject.ok) {
      assert.equal(lowOverhangReject.code, -32003);
      assert.match(lowOverhangReject.message, /VUC_REJECT/);
    }

    for (const methodName of UGEE1000BR_BLISK_MCP_SEQUENCE) {
      const res = await handleAeroCadMcpToolCall(methodName, {
        allowPresets: false,
        phaseLock: 'CAD_ONLY',
        architecture: 'Peça Única (Blisk)',
        manufacturing_process: 'LPBF',
        dim_hub_radius_mm: 65,
        dim_tip_radius_mm: 160,
        axial_length_mm: 55,
        blade_count: 32,
        twist_angle_deg: 34.5,
        fillet_radius_mm: 3.5,
        trailing_edge_min_mm: 0.8,
        overhang_min_deg: 48.0,
      });
      assert.equal(res.ok, true, `Step ${methodName} should pass VUC`);
    }
  } finally {
    process.chdir(prevCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Qwen harness and Viewport3D helpers enforce Blisk LPBF without Fir-Tree', () => {
  const projects = listHarnessDynamicProjects();
  const harness = executeQwenSimpleToolHarness({
    layer: 'cad',
    prompt: 'Criar turbina UGEE1000BR Blisk LPBF 1 MW sem fir-tree',
    projects,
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
  assert.ok(bliskStep, 'Should emit cad.boolean_fuse_blisk trajectory step');
  assert.equal(bliskStep.args.allowPresets, false);
  assert.equal(bliskStep.args.turbineArchitecture, 'Peça Única (Blisk)');
  assert.ok(!harness.trajectory.some((s) => s.toolName === FORBIDDEN_FIRTREE_MCP_TOOL));

  const bliskTabs = resolveMagicPenTabsForArchitecture('blisk-lpbf');
  assert.ok(bliskTabs.some((t) => t.id === 'blisk'));
  assert.ok(!bliskTabs.some((t) => t.id === 'slot'));

  const blocked = canApplyMagicPenOpForArchitecture('slot-cutout', 'blisk-lpbf');
  assert.equal(blocked.allowed, false);

  const allowed = canApplyMagicPenOpForArchitecture('chamfer-fillet', 'blisk-lpbf');
  assert.equal(allowed.allowed, true);

  const normals = new Float32Array([0, -1, 0, 0, 1, 0]);
  const colors = computeLpbfOverhangColors(normals, 45);
  assert.ok(colors[0] > 0.9 && colors[1] < 0.3, 'Flat ceiling overhang should render crimson');
  assert.ok(colors[4] > 0.65 && colors[3] < 0.2, 'Upward surface should render safe emerald');
});

test('Blisk LPBF additive config helper enforces 0% support density and 45 deg overhang bound to UGEE1000BR_BLISK_LPBF_CONFIG', () => {
  const bliskAdditive = buildBliskLpbfAdditiveSettings();
  assert.equal(bliskAdditive.supportDensityPct, 0);
  assert.equal(bliskAdditive.supportPattern, 'none');
  assert.equal(bliskAdditive.overhangAngleDeg, 45);
  assert.equal(bliskAdditive.atmosphere, 'argon');
  assert.equal(bliskAdditive.layerThicknessUm, 30);

  const compliant = evaluateBliskLpbfAdditiveCompliance({
    machineType: 'powder-metal',
    additiveConfig: bliskAdditive,
    config: UGEE1000BR_BLISK_LPBF_CONFIG,
  });
  assert.equal(compliant.allCompliant, true);
  assert.equal(compliant.isZeroSupport, true);
  assert.equal(compliant.isOverhangCompliant, true);
  assert.equal(compliant.bladeInclinationDeg, 55.5);
  assert.equal(compliant.issues.length, 0);

  const nonZeroSupport = evaluateBliskLpbfAdditiveCompliance({
    machineType: 'powder-metal',
    additiveConfig: { ...bliskAdditive, supportDensityPct: 22, supportPattern: 'lattice-grid' },
  });
  assert.equal(nonZeroSupport.allCompliant, false);
  assert.equal(nonZeroSupport.isZeroSupport, false);
  assert.ok(nonZeroSupport.issues.some((i) => i.includes('0%')));

  const lowOverhang = evaluateBliskLpbfAdditiveCompliance({
    machineType: 'powder-metal',
    additiveConfig: { ...bliskAdditive, overhangAngleDeg: 35 },
  });
  assert.equal(lowOverhang.allCompliant, false);
  assert.equal(lowOverhang.isOverhangCompliant, false);
  assert.ok(lowOverhang.issues.some((i) => i.includes('45°')));
});

test('tessellateNurbsSurface with reduced densityScale optimizes Blisk triangle count for fast simulation', () => {
  const surface = buildNurbsSurfaceFromParams({
    ...BLISK_DESIGN_PARAMS,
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

  assert.equal(fullMesh.triangleCount, 4896);
  assert.ok(
    fastMesh.triangleCount < fullMesh.triangleCount * 0.3,
    `Expected >70% triangle reduction (${fullMesh.triangleCount} -> ${fastMesh.triangleCount})`
  );
  assert.ok(fastMesh.triangleCount > 0 && fastMesh.vertexCount > 0);
  assert.ok(Math.abs(fastMesh.volumeCm3 - fullMesh.volumeCm3) / fullMesh.volumeCm3 < 0.05);

  // Density scale clamps safely to [0.25, 1.0]
  const minClamped = tessellateNurbsSurface(surface, 6, 4, 14, 0.01);
  const exactFloor = tessellateNurbsSurface(surface, 6, 4, 14, 0.25);
  assert.equal(minClamped.triangleCount, exactFloor.triangleCount);
});

test('buildNormalizedBliskRotorProfile and nurbs-impeller generate radial 360° Titanium Blisk without BIM waffle beams', () => {
  const profile = buildNormalizedBliskRotorProfile({
    axialLengthMm: BLISK_DESIGN_PARAMS.archHeight,
    twistAngleDeg: BLISK_DESIGN_PARAMS.twistDeg,
  });
  assert.equal(profile.boreRadiusMm, 22.1);
  assert.equal(profile.hubRadiusMm, 65);
  assert.equal(profile.tipRadiusMm, 160);
  assert.equal(profile.bladeCount, 32);
  assert.equal(profile.filletRadiusMm, 3.5);
  assert.ok(profile.latheProfilePoints.length >= 10);
  for (const [r, y] of profile.latheProfilePoints) {
    assert.ok(r >= profile.boreRadiusMm - 1e-6, `Lathe radius ${r} must be >= boreRadiusMm`);
    assert.ok(y >= -1e-6 && y <= profile.axialLengthMm + 6.5, `Lathe Y ${y} within axial bounds`);
  }

  const surface = buildNurbsSurfaceFromParams(BLISK_DESIGN_PARAMS);
  const mesh = tessellateNurbsSurface(surface, 6, 4, 14, 1.0);
  assert.equal(surface.id, 'nurbs-impeller');
  assert.equal(mesh.bimElements.length, 0, 'Blisk impeller must not emit architectural waffle beams');
  assert.ok(mesh.boundingBox.min[0] <= -159.9 && mesh.boundingBox.max[0] >= 159.9);
  assert.ok(mesh.boundingBox.min[2] <= -159.9 && mesh.boundingBox.max[2] >= 159.9);
  assert.ok(mesh.boundingBox.min[1] >= -0.01 && mesh.boundingBox.max[1] <= 56);
});


