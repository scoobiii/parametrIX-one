import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  ShieldAlert,
  Sliders,
  Zap,
} from 'lucide-react';
import { getDefaultAdditiveSettings, resolveAdditiveSettings } from '../kernel/camRobotics';
import {
  BLISK_FAST_SIM_DENSITY_SCALE,
  buildNurbsSurfaceFromParams,
  tessellateNurbsSurface,
} from '../kernel/nurbs';
import {
  UGEE1000BR_BLISK_LPBF_CONFIG,
  UGEE1000BR_MIN_OVERHANG_DEG,
  buildBliskLpbfAdditiveSettings,
  evaluateBliskLpbfAdditiveCompliance,
} from '../kernel/turbineArchitecture';
import type {
  AdditiveManufacturingSettings,
  AdditiveProcessKind,
  AdditiveSinteringAtmosphere,
  AdditiveSupportPattern,
  CamSettings,
  EvaluatedMesh,
  NurbsSurfaceData,
  ParametricDesignParams,
  ToolpathResult,
} from '../types/cad';

interface AdditiveCamConfigPanelProps {
  settings: CamSettings;
  onChangeSettings: (patch: Partial<CamSettings>) => void;
  toolpath: ToolpathResult;
  surface?: NurbsSurfaceData;
  designParams?: Pick<ParametricDesignParams, 'ribCountU' | 'ribCountV' | 'ribHeightMm'>;
  tessellationDensity?: number;
  triangleCount?: number;
  onTessellateReducedDensity?: (densityScale: number, evaluatedMesh?: EvaluatedMesh) => void;
}

const SUPPORT_PATTERNS: { id: AdditiveSupportPattern; label: string }[] = [
  { id: 'tree-branch', label: 'Árvore Orgânica' },
  { id: 'lattice-grid', label: 'Grade Lattice' },
  { id: 'linear-fin', label: 'Aletas Lineares' },
  { id: 'none', label: 'Sem Suporte' },
];

const ATMOSPHERE_OPTIONS: { id: AdditiveSinteringAtmosphere; label: string }[] = [
  { id: 'argon', label: 'Argônio Inerte (Ar)' },
  { id: 'nitrogen', label: 'Nitrogênio (N₂)' },
  { id: 'vacuum', label: 'Alto Vácuo (<10⁻³ mbar)' },
  { id: 'uv-chamber', label: 'Câmara UV 405nm' },
];

export const AdditiveCamConfigPanel: React.FC<AdditiveCamConfigPanelProps> = ({
  settings,
  onChangeSettings,
  toolpath,
  surface,
  designParams,
  tessellationDensity,
  triangleCount,
  onTessellateReducedDensity,
}) => {
  const isAdditiveActive =
    settings.machineType === 'powder-metal' || settings.machineType === 'resin-sla';
  const selectedKind: AdditiveProcessKind =
    settings.machineType === 'resin-sla' ? 'resin-sla' : 'powder-metal';
  const cfg = resolveAdditiveSettings(settings);
  const isPowder = selectedKind === 'powder-metal';
  const summary = toolpath.additiveSummary;
  const bliskCompliance = evaluateBliskLpbfAdditiveCompliance({
    machineType: settings.machineType,
    additiveConfig: cfg,
  });

  const [localDensity, setLocalDensity] = useState(1.0);
  const [meshStats, setMeshStats] = useState<{
    baselineTris: number;
    currentTris: number;
    density: number;
  } | null>(null);
  const activeDensity = tessellationDensity ?? localDensity;
  const isFastSimMesh = activeDensity < 0.99;

  const [sidePanelOpen, setSidePanelOpen] = useState(true);
  const [perProcessThermalLayer, setPerProcessThermalLayer] = useState<
    Record<AdditiveProcessKind, { sinterTempC: number; layerThicknessUm: number }>
  >(() => ({
    'powder-metal': {
      sinterTempC:
        selectedKind === 'powder-metal'
          ? cfg.sinterTempC
          : getDefaultAdditiveSettings('powder-metal').sinterTempC,
      layerThicknessUm:
        selectedKind === 'powder-metal'
          ? cfg.layerThicknessUm
          : getDefaultAdditiveSettings('powder-metal').layerThicknessUm,
    },
    'resin-sla': {
      sinterTempC:
        selectedKind === 'resin-sla'
          ? cfg.sinterTempC
          : getDefaultAdditiveSettings('resin-sla').sinterTempC,
      layerThicknessUm:
        selectedKind === 'resin-sla'
          ? cfg.layerThicknessUm
          : getDefaultAdditiveSettings('resin-sla').layerThicknessUm,
    },
  }));

  useEffect(() => {
    setPerProcessThermalLayer((prev) => ({
      ...prev,
      [selectedKind]: {
        sinterTempC: cfg.sinterTempC,
        layerThicknessUm: cfg.layerThicknessUm,
      },
    }));
  }, [selectedKind, cfg.sinterTempC, cfg.layerThicknessUm]);

  const handleSelectProcess = (kind: AdditiveProcessKind) => {
    const saved = perProcessThermalLayer[kind];
    const nextDefaults = {
      ...getDefaultAdditiveSettings(kind),
      sinterTempC: saved.sinterTempC,
      layerThicknessUm: saved.layerThicknessUm,
    };
    onChangeSettings({
      machineType: kind,
      postFormat: kind === 'powder-metal' ? 'slm-powder' : 'sla-resin',
      additiveConfig: nextDefaults,
    });
  };

  const updateAdditive = (
    patch: Partial<AdditiveManufacturingSettings>,
    targetKind: AdditiveProcessKind = selectedKind
  ) => {
    const baseForKind =
      targetKind === selectedKind
        ? cfg
        : {
            ...getDefaultAdditiveSettings(targetKind),
            ...perProcessThermalLayer[targetKind],
          };
    const nextCfg: AdditiveManufacturingSettings = {
      ...baseForKind,
      ...patch,
    };
    setPerProcessThermalLayer((prev) => ({
      ...prev,
      [targetKind]: {
        sinterTempC: nextCfg.sinterTempC,
        layerThicknessUm: nextCfg.layerThicknessUm,
      },
    }));
    onChangeSettings({
      machineType: targetKind,
      postFormat: targetKind === 'powder-metal' ? 'slm-powder' : 'sla-resin',
      additiveConfig: nextCfg,
    });
  };

  const handleApplyBliskLpbfProfile = () => {
    const bliskCfg = buildBliskLpbfAdditiveSettings(cfg);
    updateAdditive(bliskCfg, 'powder-metal');
  };

  const handleToggleFastBliskTessellation = () => {
    const nextDensity = isFastSimMesh ? 1.0 : BLISK_FAST_SIM_DENSITY_SCALE;
    const ribU = designParams?.ribCountU ?? 6;
    const ribV = designParams?.ribCountV ?? 4;
    const ribH = designParams?.ribHeightMm ?? 14;
    const targetSurface =
      surface ??
      buildNurbsSurfaceFromParams({
        preset: 'impeller',
        spanX: UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm * 2,
        spanY: UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm * 2,
        archHeight: UGEE1000BR_BLISK_LPBF_CONFIG.axial_length_mm,
        waveAmplitude: 16,
        twistDeg: UGEE1000BR_BLISK_LPBF_CONFIG.twist_angle_deg,
        thicknessMm: 5.0,
        uDivisions: 34,
        vDivisions: 34,
        ribCountU: ribU,
        ribCountV: ribV,
        ribHeightMm: ribH,
        attractorStrength: 0,
      });
    const baselineMesh = tessellateNurbsSurface(targetSurface, ribU, ribV, ribH, 1.0);
    const optimizedMesh = tessellateNurbsSurface(
      targetSurface,
      ribU,
      ribV,
      ribH,
      nextDensity
    );
    setLocalDensity(nextDensity);
    setMeshStats({
      baselineTris: baselineMesh.triangleCount,
      currentTris: optimizedMesh.triangleCount,
      density: nextDensity,
    });
    onTessellateReducedDensity?.(nextDensity, optimizedMesh);
  };

  const tempBounds = isPowder
    ? { min: 400, max: 1450, step: 25, presets: [850, 1150, 1300] }
    : { min: 30, max: 120, step: 5, presets: [45, 60, 85] };
  const layerBounds = isPowder
    ? { min: 15, max: 120, step: 5, presets: [20, 30, 60] }
    : { min: 15, max: 100, step: 5, presets: [20, 25, 50] };

  return (
    <section
      aria-label="Configuração de Fabricação Aditiva"
      className={`p-3 rounded-lg border transition-colors space-y-2.5 ${
        isAdditiveActive
          ? 'bg-[#0c1017] border-sky-400/50'
          : 'bg-[#0c1017]/80 border-white/10'
      }`}
    >
      {/* Top Header + Lateral Panel Toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="w-4 h-4 text-sky-400 shrink-0" />
          <h3 className="text-xs font-semibold text-slate-100 truncate">
            Fabricação Aditiva (Suporte & Sinterização)
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setSidePanelOpen((v) => !v)}
          aria-expanded={sidePanelOpen}
          title={sidePanelOpen ? 'Recolher painel lateral' : 'Expandir painel lateral'}
          className="px-2 py-1 text-[10px] font-medium bg-[#111620] border border-white/15 hover:border-sky-400/60 text-sky-300 rounded flex items-center gap-1 shrink-0 cursor-pointer"
        >
          {sidePanelOpen ? (
            <PanelRightClose className="w-3 h-3" />
          ) : (
            <PanelRightOpen className="w-3 h-3" />
          )}
          <span>Lateral</span>
        </button>
      </div>

      {/* Main Column + Docked Lateral Side Panel */}
      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch">
        {/* Primary Additive Controls */}
        <div className="flex-1 min-w-0 space-y-2.5">
          {/* Explicit Mode Selector: Impressão Metálica a Pó vs Resina SLA */}
          <div
            className="grid grid-cols-2 gap-1.5"
            role="group"
            aria-label="Tipo de Impressão Aditiva"
          >
            <button
              type="button"
              onClick={() => handleSelectProcess('powder-metal')}
              className={`min-h-[42px] px-2 py-1.5 text-[11px] font-semibold rounded-md border text-left transition-colors cursor-pointer ${
                settings.machineType === 'powder-metal'
                  ? 'border-amber-400/80 bg-amber-500/15 text-amber-100'
                  : 'border-white/10 bg-[#111620] text-slate-300 hover:border-white/20'
              }`}
            >
              <div className="truncate">Impressão Metálica a Pó</div>
              <div className="text-[10px] font-normal text-slate-400 truncate">LPBF / Sinter</div>
            </button>
            <button
              type="button"
              onClick={() => handleSelectProcess('resin-sla')}
              className={`min-h-[42px] px-2 py-1.5 text-[11px] font-semibold rounded-md border text-left transition-colors cursor-pointer ${
                settings.machineType === 'resin-sla'
                  ? 'border-violet-400/80 bg-violet-500/15 text-violet-100'
                  : 'border-white/10 bg-[#111620] text-slate-300 hover:border-white/20'
              }`}
            >
              <div className="truncate">Resina SLA</div>
              <div className="text-[10px] font-normal text-slate-400 truncate">UV 405nm</div>
            </button>
          </div>

          {/* Blisk LPBF Monolithic Profile Linked to UGEE1000BR_BLISK_LPBF_CONFIG */}
          <div
            data-testid="blisk-lpbf-config-card"
            className={`p-2 rounded-md border space-y-1.5 ${
              bliskCompliance.allCompliant
                ? 'bg-emerald-500/10 border-emerald-400/45'
                : 'bg-[#111620] border-amber-400/35'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-1">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-slate-100 leading-tight">
                  {UGEE1000BR_BLISK_LPBF_CONFIG.architecture} · UGEE1000BR
                </div>
                <div className="text-[10px] text-slate-400 leading-tight">
                  {UGEE1000BR_BLISK_LPBF_CONFIG.norm_standard} ·{' '}
                  {UGEE1000BR_BLISK_LPBF_CONFIG.tolerance_class} ·{' '}
                  {UGEE1000BR_BLISK_LPBF_CONFIG.material}
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold rounded border shrink-0 ${
                  bliskCompliance.allCompliant
                    ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                    : 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                }`}
              >
                {bliskCompliance.allCompliant ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" />
                    <span>0% · ≥{UGEE1000BR_MIN_OVERHANG_DEG}° OK</span>
                  </>
                ) : (
                  <span>LPBF Pendente</span>
                )}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono-tabular text-slate-300">
              <div>
                Rotor: R{UGEE1000BR_BLISK_LPBF_CONFIG.dim_hub_radius_mm}–
                {UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm} mm
              </div>
              <div>
                Pás: {UGEE1000BR_BLISK_LPBF_CONFIG.blade_count} · Torção{' '}
                {UGEE1000BR_BLISK_LPBF_CONFIG.twist_angle_deg}°
              </div>
              <div>
                Fillet raiz: {UGEE1000BR_BLISK_LPBF_CONFIG.fillet_radius_mm} mm
              </div>
              <div>
                Inclinação pá: {bliskCompliance.bladeInclinationDeg}° mesa
              </div>
            </div>

            <button
              type="button"
              onClick={handleApplyBliskLpbfProfile}
              className={`w-full py-1.5 px-2 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                bliskCompliance.allCompliant
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                  : 'border-amber-400/70 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100'
              }`}
            >
              {bliskCompliance.allCompliant
                ? `Perfil Blisk LPBF Ativo (0% Suporte · ${cfg.overhangAngleDeg}° Overhang)`
                : `Aplicar Perfil Blisk LPBF (0% · ${UGEE1000BR_MIN_OVERHANG_DEG}°)`}
            </button>

            <button
              type="button"
              data-testid="blisk-fast-tessellation-btn"
              onClick={handleToggleFastBliskTessellation}
              className={`w-full py-1.5 px-2 text-[11px] font-semibold rounded border transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                isFastSimMesh
                  ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/30'
                  : 'border-sky-400/50 bg-[#0c1017] text-sky-200 hover:border-sky-400/80 hover:bg-sky-500/10'
              }`}
            >
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isFastSimMesh
                  ? `Simulação Rápida Blisk (${Math.round(activeDensity * 100)}%) · Restaurar 100%`
                  : `Otimizar Malha Blisk · Simulação Rápida (${Math.round(
                      BLISK_FAST_SIM_DENSITY_SCALE * 100
                    )}%)`}
              </span>
            </button>

            {(meshStats || typeof triangleCount === 'number') && (
              <div
                data-testid="blisk-mesh-density-readout"
                className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono-tabular text-slate-300 px-1"
              >
                <span>
                  Malha:{' '}
                  {(triangleCount ?? meshStats?.currentTris ?? 0).toLocaleString('pt-BR')} tri
                </span>
                {meshStats && meshStats.density < 0.99 ? (
                  <span className="text-cyan-300">
                    -{Math.round(
                      ((meshStats.baselineTris - meshStats.currentTris) /
                        Math.max(1, meshStats.baselineTris)) *
                        100
                    )}
                    % ({meshStats.baselineTris.toLocaleString('pt-BR')} →{' '}
                    {meshStats.currentTris.toLocaleString('pt-BR')})
                  </span>
                ) : (
                  <span className="text-slate-400">
                    Densidade {Math.round(activeDensity * 100)}%
                  </span>
                )}
              </div>
            )}

            {!bliskCompliance.allCompliant && isPowder && bliskCompliance.issues.length > 0 && (
              <ul className="space-y-0.5 text-[10px] text-amber-200/90 list-disc pl-3.5">
                {bliskCompliance.issues.slice(0, 2).map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Support Parameters */}
          <div className="space-y-2 pt-2 border-t border-white/8">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-medium text-slate-300">
              <div className="flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Parâmetros de Suporte</span>
              </div>
              <span className="text-[10px] font-mono-tabular text-slate-400">
                Meta Blisk: 0% · ≥45°
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1">
              {SUPPORT_PATTERNS.map((pat) => (
                <button
                  key={pat.id}
                  type="button"
                  onClick={() =>
                    updateAdditive(
                      pat.id === 'none'
                        ? { supportPattern: 'none', supportDensityPct: 0 }
                        : {
                            supportPattern: pat.id,
                            supportDensityPct:
                              cfg.supportDensityPct === 0 ? 16 : cfg.supportDensityPct,
                          }
                    )
                  }
                  className={`px-1.5 py-1 text-[10px] font-medium rounded border transition-colors cursor-pointer truncate ${
                    cfg.supportPattern === pat.id
                      ? 'border-sky-400/70 bg-sky-500/15 text-sky-100'
                      : 'border-white/8 bg-[#111620] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {pat.label}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-300">Densidade de Suporte</span>
                <span className="font-mono-tabular text-slate-100">{cfg.supportDensityPct}%</span>
              </div>
              <input
                aria-label="Densidade de Suporte"
                type="range"
                className="cad-slider w-full"
                min={0}
                max={50}
                step={2}
                value={cfg.supportDensityPct}
                onChange={(e) => {
                  const nextDensity = parseInt(e.target.value, 10);
                  updateAdditive({
                    supportDensityPct: nextDensity,
                    supportPattern:
                      nextDensity === 0
                        ? 'none'
                        : cfg.supportPattern === 'none'
                        ? 'lattice-grid'
                        : cfg.supportPattern,
                  });
                }}
              />
              <div className="grid grid-cols-3 gap-1">
                {[
                  { pct: 0, label: '0% Blisk' },
                  { pct: 16, label: '16%' },
                  { pct: 22, label: '22%' },
                ].map((opt) => (
                  <button
                    key={opt.pct}
                    type="button"
                    onClick={() =>
                      updateAdditive({
                        supportDensityPct: opt.pct,
                        supportPattern:
                          opt.pct === 0
                            ? 'none'
                            : cfg.supportPattern === 'none'
                            ? 'lattice-grid'
                            : cfg.supportPattern,
                      })
                    }
                    className={`py-0.5 text-[9px] font-mono-tabular rounded border cursor-pointer ${
                      cfg.supportDensityPct === opt.pct
                        ? opt.pct === 0
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                          : 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                        : 'border-white/10 bg-[#111620] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-300">Overhang Crítico</span>
                <span className="font-mono-tabular text-slate-100">{cfg.overhangAngleDeg}°</span>
              </div>
              <input
                aria-label="Ângulo Crítico de Overhang"
                type="range"
                className="cad-slider w-full"
                min={20}
                max={70}
                step={1}
                value={cfg.overhangAngleDeg}
                onChange={(e) =>
                  updateAdditive({ overhangAngleDeg: parseInt(e.target.value, 10) })
                }
              />
              <div className="grid grid-cols-3 gap-1">
                {[
                  { deg: 35, label: '35°' },
                  { deg: 45, label: '45° Blisk' },
                  { deg: 55, label: '55°' },
                ].map((opt) => (
                  <button
                    key={opt.deg}
                    type="button"
                    onClick={() => updateAdditive({ overhangAngleDeg: opt.deg })}
                    className={`py-0.5 text-[9px] font-mono-tabular rounded border cursor-pointer ${
                      cfg.overhangAngleDeg === opt.deg
                        ? opt.deg === 45
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                          : 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                        : 'border-white/10 bg-[#111620] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Scan, Laser & Atmosphere Parameters */}
          <div className="space-y-2 pt-2 border-t border-white/8">
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-0.5 text-[10px] text-slate-300">
                <span>{isPowder ? 'Laser (W)' : 'UV (W)'}</span>
                <input
                  type="number"
                  min={isPowder ? 50 : 0.05}
                  max={isPowder ? 1000 : 5}
                  step={isPowder ? 10 : 0.05}
                  value={cfg.sinterLaserPowerW}
                  onChange={(e) =>
                    updateAdditive({ sinterLaserPowerW: parseFloat(e.target.value) || 0.1 })
                  }
                  className="w-full px-1.5 py-1 text-[11px] font-mono-tabular bg-[#111620] border border-white/12 rounded text-slate-100 outline-none focus:border-sky-400"
                />
              </label>
              <label className="space-y-0.5 text-[10px] text-slate-300">
                <span>Varredura (mm/s)</span>
                <input
                  type="number"
                  min={150}
                  max={4500}
                  step={50}
                  value={cfg.sinterScanSpeedMmS}
                  onChange={(e) =>
                    updateAdditive({ sinterScanSpeedMmS: parseInt(e.target.value, 10) || 400 })
                  }
                  className="w-full px-1.5 py-1 text-[11px] font-mono-tabular bg-[#111620] border border-white/12 rounded text-slate-100 outline-none focus:border-sky-400"
                />
              </label>
              <label className="space-y-0.5 text-[10px] text-slate-300">
                <span>Patamar (min)</span>
                <input
                  type="number"
                  min={10}
                  max={300}
                  step={5}
                  value={cfg.sinterHoldMinutes}
                  onChange={(e) =>
                    updateAdditive({ sinterHoldMinutes: parseInt(e.target.value, 10) || 30 })
                  }
                  className="w-full px-1.5 py-1 text-[11px] font-mono-tabular bg-[#111620] border border-white/12 rounded text-slate-100 outline-none focus:border-sky-400"
                />
              </label>
              <label className="space-y-0.5 text-[10px] text-slate-300">
                <span>Hachura (mm)</span>
                <input
                  type="number"
                  min={0.04}
                  max={0.3}
                  step={0.01}
                  value={cfg.hatchSpacingMm}
                  onChange={(e) =>
                    updateAdditive({ hatchSpacingMm: parseFloat(e.target.value) || 0.1 })
                  }
                  className="w-full px-1.5 py-1 text-[11px] font-mono-tabular bg-[#111620] border border-white/12 rounded text-slate-100 outline-none focus:border-sky-400"
                />
              </label>
            </div>

            <label className="block space-y-0.5 text-[10px] text-slate-300">
              <span>Atmosfera de Câmara</span>
              <select
                aria-label="Atmosfera de Sinterização"
                value={cfg.atmosphere}
                onChange={(e) =>
                  updateAdditive({ atmosphere: e.target.value as AdditiveSinteringAtmosphere })
                }
                className="w-full px-2 py-1 text-[11px] bg-[#111620] border border-white/12 rounded text-slate-100 outline-none cursor-pointer"
              >
                {ATMOSPHERE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Dedicated Lateral Side Panel: Sintering Temp + Layer Thickness for Pó Metálico & Resina SLA */}
        {sidePanelOpen && (
          <aside
            aria-label="Painel Lateral: Sinterização e Espessura de Camada"
            className="sm:w-[156px] shrink-0 p-2.5 bg-[#111620] border border-amber-400/35 rounded-md flex flex-col justify-between gap-2.5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-white/10">
                <div className="flex items-center gap-1 min-w-0">
                  <Sliders className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="text-[10px] font-semibold text-amber-200 truncate">
                    Painel Lateral CAM
                  </span>
                </div>
                <span className="text-[9px] font-mono-tabular text-sky-400 shrink-0">
                  {isPowder ? 'PÓ' : 'SLA'}
                </span>
              </div>

              {/* Process Quick Switcher inside Lateral Panel */}
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => handleSelectProcess('powder-metal')}
                  className={`px-1.5 py-1 text-[10px] font-medium rounded border cursor-pointer truncate ${
                    selectedKind === 'powder-metal'
                      ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                      : 'border-white/10 bg-[#0c1017] text-slate-400'
                  }`}
                >
                  Pó Metálico
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectProcess('resin-sla')}
                  className={`px-1.5 py-1 text-[10px] font-medium rounded border cursor-pointer truncate ${
                    selectedKind === 'resin-sla'
                      ? 'border-violet-400/70 bg-violet-500/20 text-violet-100'
                      : 'border-white/10 bg-[#0c1017] text-slate-400'
                  }`}
                >
                  Resina SLA
                </button>
              </div>

              {/* Sintering Temperature Control */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center gap-1 text-[10px] font-medium text-orange-300">
                  <Flame className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {isPowder ? 'Temp. Sinterização' : 'Temp. Pós-Sinter/Cura'}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    aria-label="Temperatura de Sinterização (°C)"
                    type="number"
                    min={tempBounds.min}
                    max={tempBounds.max}
                    step={tempBounds.step}
                    value={cfg.sinterTempC}
                    onChange={(e) =>
                      updateAdditive({
                        sinterTempC: parseInt(e.target.value, 10) || tempBounds.min,
                      })
                    }
                    className="w-full px-1.5 py-1 text-xs font-mono-tabular bg-[#0c1017] border border-white/15 rounded text-slate-100 outline-none focus:border-amber-400"
                  />
                  <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">°C</span>
                </div>
                <input
                  aria-label="Controle Deslizante Temperatura de Sinterização"
                  type="range"
                  className="cad-slider w-full"
                  min={tempBounds.min}
                  max={tempBounds.max}
                  step={tempBounds.step}
                  value={cfg.sinterTempC}
                  onChange={(e) =>
                    updateAdditive({ sinterTempC: parseInt(e.target.value, 10) })
                  }
                />
                <div className="grid grid-cols-3 gap-1">
                  {tempBounds.presets.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => updateAdditive({ sinterTempC: t })}
                      className={`py-0.5 text-[9px] font-mono-tabular rounded border cursor-pointer ${
                        cfg.sinterTempC === t
                          ? 'border-orange-400/70 bg-orange-500/20 text-orange-200'
                          : 'border-white/10 bg-[#0c1017] text-slate-400'
                      }`}
                    >
                      {t}°
                    </button>
                  ))}
                </div>
              </div>

              {/* Layer Thickness Control */}
              <div className="space-y-1.5 pt-2 border-t border-white/8">
                <div className="flex items-center gap-1 text-[10px] font-medium text-sky-300">
                  <Layers className="w-3 h-3 shrink-0" />
                  <span className="truncate">Espessura da Camada</span>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    aria-label="Espessura da Camada (µm)"
                    type="number"
                    min={layerBounds.min}
                    max={layerBounds.max}
                    step={layerBounds.step}
                    value={cfg.layerThicknessUm}
                    onChange={(e) =>
                      updateAdditive({
                        layerThicknessUm: parseInt(e.target.value, 10) || layerBounds.min,
                      })
                    }
                    className="w-full px-1.5 py-1 text-xs font-mono-tabular bg-[#0c1017] border border-white/15 rounded text-slate-100 outline-none focus:border-sky-400"
                  />
                  <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">µm</span>
                </div>
                <input
                  aria-label="Controle Deslizante Espessura da Camada"
                  type="range"
                  className="cad-slider w-full"
                  min={layerBounds.min}
                  max={layerBounds.max}
                  step={layerBounds.step}
                  value={cfg.layerThicknessUm}
                  onChange={(e) =>
                    updateAdditive({ layerThicknessUm: parseInt(e.target.value, 10) })
                  }
                />
                <div className="grid grid-cols-3 gap-1">
                  {layerBounds.presets.map((um) => (
                    <button
                      key={um}
                      type="button"
                      onClick={() => updateAdditive({ layerThicknessUm: um })}
                      className={`py-0.5 text-[9px] font-mono-tabular rounded border cursor-pointer ${
                        cfg.layerThicknessUm === um
                          ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                          : 'border-white/10 bg-[#0c1017] text-slate-400'
                      }`}
                    >
                      {um}µm
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Direct CAM Engine Feedback */}
            <div className="p-2 bg-[#0c1017] border border-white/8 rounded text-[10px] space-y-0.5 font-mono-tabular">
              <div className="text-slate-400">Saída Motor CAM:</div>
              <div className="text-slate-100">
                {summary ? `${summary.layerCount} camadas` : 'Ative aditiva'}
              </div>
              {summary && (
                <>
                  <div className="text-amber-300">{summary.energyDensityJMm3} J/mm³</div>
                  <div className="text-emerald-400">{summary.totalCycleMinutes} min ciclo</div>
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Integrated CAM Calculation Readout */}
      {summary && (
        <div className="grid grid-cols-2 gap-2 p-2 bg-[#111620] border border-sky-400/25 rounded text-[11px]">
          <div>
            <div className="text-[10px] text-slate-400">Camadas / Suportes</div>
            <div className="font-mono-tabular text-slate-100 font-semibold">
              {summary.layerCount} cam. · {summary.supportVolumeCm3} cm³ ({summary.supportMassGrams} g)
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Densidade Energia (VED)</div>
            <div className="font-mono-tabular text-amber-300 font-semibold">
              {summary.energyDensityJMm3} J/mm³
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Impressão + Sinterização</div>
            <div className="font-mono-tabular text-emerald-400 font-semibold">
              {summary.buildMinutes} + {summary.sinteringOrPostCureMinutes} min
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Ciclo CAM Total</div>
            <div className="font-mono-tabular text-sky-300 font-semibold">
              {summary.totalCycleMinutes} min ({summary.sinteringTempC}°C)
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
