import test from 'node:test';
import assert from 'node:assert/strict';
import { WORKSPACE_PROJECT_PRESETS } from '../src/kernel/workspacePresets';
import { LIBRARY_CATALOG_ITEMS } from '../src/kernel/libraryCatalog';
import { buildNurbsSurfaceFromParams, tessellateNurbsSurface } from '../src/kernel/nurbs';
import {
  buildParametricComponentParts,
  resolvePartEngineeringProfile,
} from '../src/kernel/componentClassifier';
import { evaluateStructuralFea } from '../src/kernel/structuralFea';
import { computeScoobiiiVucProof } from '../src/kernel/scoobiiiVuc';
import {
  evaluateLayerToleranceCompliance,
  inferDefaultLayerSpecs,
} from '../src/kernel/layerTolerances';
import {
  executeQwenSimpleToolHarness,
  listHarnessDynamicProjects,
} from '../src/kernel/qwenSimpleToolHarness';

test('All 10 library products have non-lego normalized 3D CAD geometry, valid bounding boxes, and finite normals', () => {
  assert.equal(WORKSPACE_PROJECT_PRESETS.length, 10);
  assert.equal(LIBRARY_CATALOG_ITEMS.length, 10);

  for (const preset of WORKSPACE_PROJECT_PRESETS) {
    assert.equal(preset.showMachine, false, `${preset.id} should open cleanly in CAD without spindle clutter`);
    assert.equal(preset.showToolpath, false, `${preset.id} should hide toolpath until CAM starts`);

    const surface = buildNurbsSurfaceFromParams(preset.designParams);
    const meshData = tessellateNurbsSurface(
      surface,
      preset.designParams.ribCountU,
      preset.designParams.ribCountV,
      preset.designParams.ribHeightMm
    );

    if (preset.id === 'preset-aero-titanium') {
      assert.equal(surface.id, 'nurbs-impeller');
      assert.equal(meshData.bimElements.length, 0);
      assert.ok(meshData.triangleCount >= 1000, 'Blisk must have full NURBS blade mesh');
    } else if (preset.id === 'preset-bim-dome') {
      assert.equal(preset.designParams.preset, 'diagrid');
      assert.ok(meshData.bimElements.length > 0, 'Architectural BIM dome keeps waffle elements');
    } else {
      assert.ok(
        typeof preset.buildImportedModel === 'function',
        `${preset.id} must define buildImportedModel instead of falling back to generic square BIM roof`
      );
      const model = preset.buildImportedModel!();
      assert.ok(model.triangleCount >= 200, `${preset.id} triangleCount (${model.triangleCount}) too low`);
      assert.ok(model.positions.length === model.triangleCount * 9, `${preset.id} positions length mismatch`);
      assert.ok(model.normals.length === model.positions.length, `${preset.id} normals length mismatch`);

      for (let i = 0; i < model.positions.length; i++) {
        assert.ok(Number.isFinite(model.positions[i]), `${preset.id} non-finite vertex at ${i}`);
        assert.ok(Number.isFinite(model.normals[i]), `${preset.id} non-finite normal at ${i}`);
      }

      const bb = model.boundingBox;
      assert.ok(bb.size[0] > 10 && bb.size[1] > 5 && bb.size[2] > 10, `${preset.id} degenerate bounds`);
      assert.ok(bb.min[1] >= -10, `${preset.id} shifted too far below ground Y=0`);

      const comps = model.components ?? [];
      assert.ok(comps.length >= 1, `${preset.id} must have >=1 CAD component`);
      if (preset.id !== 'preset-gear-m2-z24') {
        assert.ok(comps.length >= 4, `${preset.id} expected multi-component assembly (>=4), got ${comps.length}`);
      }
    }
  }
});

test('All 10 library products pass deterministic FEA, SCOOBIII VUC (Jacobian > 0, Partition of Unity), and GD&T Layer Compliance', () => {
  for (const preset of WORKSPACE_PROJECT_PRESETS) {
    const importedModel = preset.buildImportedModel ? preset.buildImportedModel() : null;
    const surface = buildNurbsSurfaceFromParams(preset.designParams);
    const meshData = tessellateNurbsSurface(
      surface,
      preset.designParams.ribCountU,
      preset.designParams.ribCountV,
      preset.designParams.ribHeightMm
    );

    const baseProfile = importedModel?.detectedProfile
      ? importedModel.detectedProfile
      : resolvePartEngineeringProfile({
          filename: importedModel?.filename,
          layers: importedModel?.layers,
          preset: preset.designParams.preset,
          segmentOverride: preset.segment,
          surfaceName: surface.name,
        });
    const partProfile = {
      ...baseProfile,
      ...(preset.partProfileOverride ?? {}),
      segment: preset.segment,
    };

    const feaResult = evaluateStructuralFea(
      surface,
      meshData,
      preset.designParams,
      preset.materialFinish,
      preset.feaSettings,
      'all',
      partProfile,
      importedModel,
      preset.initialFeatures ?? []
    );
    assert.ok(Number.isFinite(feaResult.safetyFactor) && feaResult.safetyFactor > 0, `${preset.id} invalid SF`);
    assert.ok(Number.isFinite(feaResult.maxStressMpa) && feaResult.maxStressMpa > 0, `${preset.id} invalid stress`);

    const vucReport = computeScoobiiiVucProof({
      surface,
      meshData,
      designParams: preset.designParams,
      materialFinish: preset.materialFinish,
      feaSettings: preset.feaSettings,
      feaResult,
      partProfile,
      featureOps: preset.initialFeatures ?? [],
      importedModel,
    });
    assert.equal(vucReport.nurbsProof.clampedKnotsValid, true, `${preset.id} clamped knots invalid`);
    assert.ok(vucReport.nurbsProof.minJacobian > 0, `${preset.id} minJacobian must be > 0`);
    assert.ok(
      vucReport.nurbsProof.maxPartitionUnityResidual < 1e-6,
      `${preset.id} partition of unity residual too high`
    );

    const components =
      importedModel?.components && importedModel.components.length > 0
        ? importedModel.components
        : buildParametricComponentParts(surface, meshData, partProfile);
    const specs = inferDefaultLayerSpecs({ importedModel, components, partProfile });
    assert.ok(specs.length >= 1, `${preset.id} must infer >=1 tolerance specs`);

    const compliance = evaluateLayerToleranceCompliance({
      surface,
      specs,
      feaResult,
      partProfile,
    });
    assert.equal(compliance.results.length, specs.length, `${preset.id} compliance count mismatch`);
  }
});

test('Qwen SimpleTool Harness routes and builds across all 10 library products with allowPresets=false', () => {
  const projects = listHarnessDynamicProjects([]);
  assert.equal(projects.length, 10);

  const promptsByPreset: Array<[string, string]> = [
    ['preset-dh-fork', 'desenha garfo rockshox downhill'],
    ['preset-aero-titanium', 'desenha rotor blisk ugee1000br titanio'],
    ['preset-cnc-flange', 'desenha flange iso 2768 m8'],
    ['preset-gear-m2-z24', 'desenha engrenagem m2 z24'],
    ['preset-bim-dome', 'desenha cobertura abobada bim waffle'],
    ['preset-robot-6axis', 'desenha efetuador kuka 6 eixos'],
    ['preset-frostbite-rack', 'desenha rack frostbite 800vdc'],
    ['preset-soc-hybrid', 'desenha soc chiplet interposer 7nm'],
    ['preset-metal-powder', 'desenha suporte lpbf po metalico'],
    ['preset-resin-sla', 'desenha molde microfluidico resina sla'],
  ];

  for (const [expectedPresetId, prompt] of promptsByPreset) {
    const res = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt,
      projects,
      context: {
        activeProjectId: 'preset-gear-m2-z24',
        activeProjectTitle: 'Gear',
        segment: 'industrial-cnc',
        partName: 'Gear',
        triangleCount: 1000,
        volumeCm3: 20,
        machineType: 'cnc-3axis',
        batchQty: 10,
        marginPct: 28,
        taxRegime: 'simples',
        vucHash: 'VUC-TEST',
      },
    });
    assert.equal(res.activeProject.id, expectedPresetId, `Prompt "${prompt}" resolved to ${res.activeProject.id}`);
    assert.ok(res.actionsToApply.some((a) => a.type === 'switch-project' && a.presetId === expectedPresetId));
    const step2 = res.trajectory.find((s) => s.stepIndex === 2);
    assert.ok(step2, `Missing step 2 for ${expectedPresetId}`);
    assert.equal(step2!.args.allowPresets, false, `${expectedPresetId} must enforce allowPresets=false`);
  }
});
