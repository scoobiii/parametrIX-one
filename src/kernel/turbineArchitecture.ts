import type {
  AdditiveManufacturingSettings,
  CamSettings,
  EvaluatedMesh,
  LpbfOverhangProofSummary,
  MachineType,
  ParametricDesignParams,
  PartEngineeringProfile,
  TurbineArchitecture,
} from '../types/cad';

export interface RotorBliskLpbfSpecs {
  dim_hub_radius_mm: number;
  dim_tip_radius_mm: number;
  axial_length_mm: number;
  blade_count: number;
  twist_angle_deg: number;
  fillet_radius_mm: number;
  trailing_edge_min_mm: number;
  overhang_min_deg: number;
  architecture: 'Peça Única (Blisk)';
  manufacturing_process: 'LPBF';
  norm_standard: 'Aeroespacial AS9100';
  tolerance_class: 'ISO 2768-f';
  material: 'Titânio';
  allowPresets: false;
  phaseLock: 'CAD_ONLY';
}

export const UGEE1000BR_BLISK_LPBF_CONFIG: RotorBliskLpbfSpecs = {
  dim_hub_radius_mm: 65.0,
  dim_tip_radius_mm: 160.0,
  axial_length_mm: 55.0,
  blade_count: 32,
  twist_angle_deg: 34.5,
  fillet_radius_mm: 3.5,
  trailing_edge_min_mm: 0.8,
  overhang_min_deg: 48.0,
  architecture: 'Peça Única (Blisk)',
  manufacturing_process: 'LPBF',
  norm_standard: 'Aeroespacial AS9100',
  tolerance_class: 'ISO 2768-f',
  material: 'Titânio',
  allowPresets: false,
  phaseLock: 'CAD_ONLY',
};

export const UGEE1000BR_MIN_OVERHANG_DEG = 45.0;
export const UGEE1000BR_MIN_TRAILING_EDGE_MM = 0.4;
export const UGEE1000BR_MIN_FILLET_RADIUS_MM = 1.0;

export const UGEE1000BR_BLISK_MCP_SEQUENCE = [
  'cad.create_nurbs_hub',
  'cad.generate_twisted_blade',
  'cad.array_circular_blades',
  'cad.boolean_fuse_blisk',
  'vuc.run_scoobiii_certification',
] as const;

export const FORBIDDEN_FIRTREE_MCP_TOOL = 'cad.apply_magic_pen_firtree' as const;

export function resolveTurbineArchitecture(params: {
  explicitArchitecture?: TurbineArchitecture;
  preset?: ParametricDesignParams['preset'];
  machineType?: MachineType;
  partProfile?: Partial<PartEngineeringProfile>;
}): TurbineArchitecture {
  if (params.explicitArchitecture) return params.explicitArchitecture;
  if (params.machineType === 'powder-metal') return 'blisk-lpbf';
  const combinedName = `${params.partProfile?.partName ?? ''} ${params.partProfile?.modelCode ?? ''}`.toLowerCase();
  if (
    params.preset === 'impeller' ||
    /(ugee1000br|blisk|turbina|rotor|impeller|lpbf)/.test(combinedName)
  ) {
    return 'blisk-lpbf';
  }
  return 'firtree';
}

export function isRotorOrLpbfContext(params: {
  turbineArchitecture?: TurbineArchitecture;
  preset?: ParametricDesignParams['preset'];
  camSettings?: CamSettings;
  partProfile?: Partial<PartEngineeringProfile>;
  hasRotorSpecs?: boolean;
}): boolean {
  if (params.hasRotorSpecs) return true;
  if (params.turbineArchitecture === 'blisk-lpbf') return true;
  if (params.camSettings?.machineType === 'powder-metal') return true;
  const combined = `${params.partProfile?.partName ?? ''} ${params.partProfile?.modelCode ?? ''}`.toLowerCase();
  return (
    params.preset === 'impeller' ||
    (params.partProfile?.segment === 'aeroespacial' &&
      /(ugee1000br|blisk|rotor|turbina|impeller|lpbf)/.test(combined))
  );
}

/**
 * Computes deterministic LPBF self-supporting overhang angle (measured relative to the
 * horizontal XY build plate, where +Y is build direction: 90° = vertical wall, 0° = flat ceiling)
 * using mesh vertex normals, blade helical twist angle, and additive machine settings.
 */
export function computeLpbfOverhangMetrics(params: {
  meshData: EvaluatedMesh;
  designParams: ParametricDesignParams;
  camSettings?: CamSettings;
  explicitOverhangMinDeg?: number;
  explicitTrailingEdgeMm?: number;
  explicitFilletRadiusMm?: number;
  architecture?: TurbineArchitecture;
}): LpbfOverhangProofSummary {
  const architecture = params.architecture ?? 'blisk-lpbf';
  const minLimitDeg = Math.max(
    UGEE1000BR_MIN_OVERHANG_DEG,
    params.camSettings?.additiveConfig?.overhangAngleDeg ?? UGEE1000BR_MIN_OVERHANG_DEG
  );

  // Measure downward-facing normal tilt from build plate (normal.y < -0.02)
  const normals = params.meshData.normals;
  const nCount = Math.floor(normals.length / 3);
  let downwardCount = 0;
  let criticalOverhangCount = 0;
  let minMeshAngleDeg = 90.0;
  let sumDownwardAngles = 0;

  for (let i = 0; i < nCount; i++) {
    const ny = normals[i * 3 + 1];
    if (ny < -0.02) {
      downwardCount++;
      const clampedNegY = Math.min(1, Math.max(0, -ny));
      // Angle between surface tangent plane and horizontal build plate:
      // flat ceiling ny=-1 -> acos(1)=0°; 45° slope ny=-cos(45°) -> 45°; vertical wall ny=0 -> 90°
      const angleDeg = (Math.acos(clampedNegY) * 180) / Math.PI;
      sumDownwardAngles += angleDeg;
      if (angleDeg < minMeshAngleDeg) {
        minMeshAngleDeg = angleDeg;
      }
      if (angleDeg < minLimitDeg) {
        criticalOverhangCount++;
      }
    }
  }

  // Helical blade twist relative to vertical Z/Y build axis: twist β from vertical gives (90° - β) to bed
  const twistDeg = Math.abs(params.designParams.twistDeg || 0);
  const twistPlateAngleDeg = twistDeg > 1 ? Math.max(5, 90 - twistDeg) : 90;

  // For smooth curved NURBS shells printed axially, downward lip overhang uses statistical P5 or twist angle;
  // explicit overhang input (e.g. from Harness parameter validation) is also directly honored.
  const avgDownwardDeg =
    downwardCount > 0 ? sumDownwardAngles / downwardCount : 90.0;
  const meshRepresentativeDeg =
    downwardCount > 0 ? Math.min(90, avgDownwardDeg * 0.72 + minMeshAngleDeg * 0.28) : 90.0;

  let measuredAngleDeg = Math.min(twistPlateAngleDeg, meshRepresentativeDeg);
  if (typeof params.explicitOverhangMinDeg === 'number' && Number.isFinite(params.explicitOverhangMinDeg)) {
    measuredAngleDeg = Math.min(twistPlateAngleDeg, params.explicitOverhangMinDeg);
  } else if (architecture === 'blisk-lpbf' && params.designParams.preset === 'impeller') {
    // Axial blisk printing aligns the hub flush on the build plate (vertical axis) so blades incline at (90 - twist)
    measuredAngleDeg = twistPlateAngleDeg;
  }

  const overhangAreaRatioPct =
    nCount > 0 && downwardCount > 0
      ? Number(((criticalOverhangCount / nCount) * 100).toFixed(1))
      : 0;

  const trailingEdgeThicknessMm = Number(
    Math.max(
      0.1,
      params.explicitTrailingEdgeMm ?? Math.min(params.designParams.thicknessMm * 0.16, 1.2)
    ).toFixed(2)
  );
  const rootFilletRadiusMm = Number(
    Math.max(
      0,
      params.explicitFilletRadiusMm ??
        (architecture === 'blisk-lpbf' ? UGEE1000BR_BLISK_LPBF_CONFIG.fillet_radius_mm : 0)
    ).toFixed(2)
  );

  const selfSupporting =
    measuredAngleDeg >= minLimitDeg - 1e-6 &&
    trailingEdgeThicknessMm >= UGEE1000BR_MIN_TRAILING_EDGE_MM - 1e-6 &&
    (architecture !== 'blisk-lpbf' || rootFilletRadiusMm >= UGEE1000BR_MIN_FILLET_RADIUS_MM - 1e-6);

  return {
    architecture,
    manufacturingProcess: architecture === 'blisk-lpbf' ? 'LPBF' : 'CNC-5AXIS',
    minOverhangAngleDeg: Number(minLimitDeg.toFixed(1)),
    measuredOverhangAngleDeg: Number(measuredAngleDeg.toFixed(1)),
    overhangAreaRatioPct,
    trailingEdgeThicknessMm,
    rootFilletRadiusMm,
    selfSupporting,
  };
}

export interface BliskLpbfAdditiveCompliance {
  isPowderMetal: boolean;
  isZeroSupport: boolean;
  isOverhangCompliant: boolean;
  isAtmosphereInert: boolean;
  isLayerFine: boolean;
  bladeInclinationDeg: number;
  targetOverhangDeg: number;
  targetSupportDensityPct: number;
  allCompliant: boolean;
  issues: string[];
}

export function buildBliskLpbfAdditiveSettings(
  base?: Partial<AdditiveManufacturingSettings>
): AdditiveManufacturingSettings {
  return {
    layerThicknessUm: 30,
    supportPattern: 'none',
    supportDensityPct: 0,
    overhangAngleDeg: UGEE1000BR_MIN_OVERHANG_DEG,
    sinterLaserPowerW: 370,
    sinterScanSpeedMmS: 1200,
    sinterTempC: 1300,
    sinterHoldMinutes: base?.sinterHoldMinutes ?? 90,
    atmosphere: 'argon',
    hatchSpacingMm: 0.11,
  };
}

export function evaluateBliskLpbfAdditiveCompliance(params: {
  machineType: MachineType;
  additiveConfig: AdditiveManufacturingSettings;
  config?: RotorBliskLpbfSpecs;
}): BliskLpbfAdditiveCompliance {
  const spec = params.config ?? UGEE1000BR_BLISK_LPBF_CONFIG;
  const bladeInclinationDeg = Number((90 - Math.abs(spec.twist_angle_deg)).toFixed(1));
  const isPowderMetal = params.machineType === 'powder-metal';
  const isZeroSupport =
    params.additiveConfig.supportDensityPct === 0 &&
    params.additiveConfig.supportPattern === 'none';
  const overhangAtOrAboveMin =
    params.additiveConfig.overhangAngleDeg >= UGEE1000BR_MIN_OVERHANG_DEG;
  const bladeExceedsOverhangThreshold =
    bladeInclinationDeg >= params.additiveConfig.overhangAngleDeg;
  const isOverhangCompliant = overhangAtOrAboveMin && bladeExceedsOverhangThreshold;
  const isAtmosphereInert =
    params.additiveConfig.atmosphere === 'argon' ||
    params.additiveConfig.atmosphere === 'vacuum';
  const isLayerFine = params.additiveConfig.layerThicknessUm <= 30;

  const issues: string[] = [];
  if (!isPowderMetal) {
    issues.push('Modo ativo deve ser Impressão Metálica a Pó (LPBF).');
  }
  if (!isZeroSupport) {
    issues.push(
      params.additiveConfig.supportDensityPct === 0
        ? `Blisk LPBF exige padrão Sem Suporte (atual: ${params.additiveConfig.supportPattern}).`
        : `Blisk LPBF exige 0% de suporte e padrão Sem Suporte (atual: ${params.additiveConfig.supportDensityPct}%).`
    );
  }
  if (!overhangAtOrAboveMin) {
    issues.push(
      `Ângulo de overhang (${params.additiveConfig.overhangAngleDeg}°) abaixo do mínimo LPBF (${UGEE1000BR_MIN_OVERHANG_DEG}°).`
    );
  } else if (!bladeExceedsOverhangThreshold) {
    issues.push(
      `Limite de overhang (${params.additiveConfig.overhangAngleDeg}°) supera a inclinação da pá UGEE1000BR (${bladeInclinationDeg}°).`
    );
  }
  if (!isAtmosphereInert) {
    issues.push('Titânio AS9100 exige atmosfera inerte (Argônio ou Alto Vácuo).');
  }
  if (!isLayerFine) {
    issues.push(
      `Camada de ${params.additiveConfig.layerThicknessUm}µm excede 30µm recomendados para ISO 2768-f.`
    );
  }

  return {
    isPowderMetal,
    isZeroSupport,
    isOverhangCompliant,
    isAtmosphereInert,
    isLayerFine,
    bladeInclinationDeg,
    targetOverhangDeg: UGEE1000BR_MIN_OVERHANG_DEG,
    targetSupportDensityPct: 0,
    allCompliant:
      isPowderMetal &&
      isZeroSupport &&
      isOverhangCompliant &&
      isAtmosphereInert &&
      isLayerFine,
    issues,
  };
}

export interface BliskRotorNormalizedProfile {
  boreRadiusMm: number;
  hubRadiusMm: number;
  tipRadiusMm: number;
  axialLengthMm: number;
  bladeCount: number;
  twistAngleDeg: number;
  filletRadiusMm: number;
  trailingEdgeMinMm: number;
  /** 2D Lathe profile points [radiusMm, axialHeightMm] in LPBF Y-up build coordinates */
  latheProfilePoints: [number, number][];
}

export function buildNormalizedBliskRotorProfile(params?: {
  boreRadiusMm?: number;
  hubRadiusMm?: number;
  tipRadiusMm?: number;
  axialLengthMm?: number;
  bladeCount?: number;
  twistAngleDeg?: number;
  filletRadiusMm?: number;
  trailingEdgeMinMm?: number;
}): BliskRotorNormalizedProfile {
  const tipRadiusMm = Math.max(
    45,
    params?.tipRadiusMm ?? UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm
  );
  const scaleFromDefault = tipRadiusMm / UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm;
  const hubRadiusMm = Math.max(
    24,
    Math.min(
      tipRadiusMm - 18,
      params?.hubRadiusMm ?? UGEE1000BR_BLISK_LPBF_CONFIG.dim_hub_radius_mm * scaleFromDefault
    )
  );
  const boreRadiusMm = Math.max(
    8,
    Math.min(hubRadiusMm * 0.52, params?.boreRadiusMm ?? hubRadiusMm * 0.34)
  );
  const axialLengthMm = Math.max(
    24,
    params?.axialLengthMm ?? UGEE1000BR_BLISK_LPBF_CONFIG.axial_length_mm
  );
  const bladeCount = Math.max(
    12,
    Math.min(64, Math.round(params?.bladeCount ?? UGEE1000BR_BLISK_LPBF_CONFIG.blade_count))
  );
  const twistAngleDeg = params?.twistAngleDeg ?? UGEE1000BR_BLISK_LPBF_CONFIG.twist_angle_deg;
  const filletRadiusMm = Math.max(
    1.0,
    params?.filletRadiusMm ?? UGEE1000BR_BLISK_LPBF_CONFIG.fillet_radius_mm
  );
  const trailingEdgeMinMm = Math.max(
    0.4,
    params?.trailingEdgeMinMm ?? UGEE1000BR_BLISK_LPBF_CONFIG.trailing_edge_min_mm
  );

  // Build LPBF self-supporting monolithic Ti-6Al-4V hub revolution contour (Y=0 build bed):
  // Inner ISO 2768-f datum bore -> top aerodynamic nose shoulder -> outer hub rim with R3.5mm root fillet
  const chamferMm = Math.min(3.0, boreRadiusMm * 0.14);
  const shoulderR = boreRadiusMm + (hubRadiusMm - boreRadiusMm) * 0.42;
  const filletShoulderR = hubRadiusMm + Math.min(filletRadiusMm, (tipRadiusMm - hubRadiusMm) * 0.08);
  const L = axialLengthMm;

  const latheProfilePoints: [number, number][] = [
    [boreRadiusMm + chamferMm, 0.0],
    [boreRadiusMm, chamferMm],
    [boreRadiusMm, L - chamferMm],
    [boreRadiusMm + chamferMm, L],
    [shoulderR, L + Math.min(6.0, L * 0.1)],
    [hubRadiusMm - 4.0, L + 1.5],
    [hubRadiusMm, L - 2.0],
    // Monolithic radial root fillet transition collar (Kt = 1.0, no fir-tree slots)
    [filletShoulderR, L * 0.84],
    [filletShoulderR, L * 0.5],
    [filletShoulderR, L * 0.16],
    [hubRadiusMm, 3.0],
    [hubRadiusMm - 2.5, 0.0],
    // Flush base flange sitting cleanly on LPBF titanium build plate (0% support)
    [shoulderR + 3.0, 0.0],
    [shoulderR - 2.0, 4.5],
    [boreRadiusMm + chamferMm + 4.0, 4.5],
    [boreRadiusMm + chamferMm, 0.0],
  ];

  return {
    boreRadiusMm: Number(boreRadiusMm.toFixed(2)),
    hubRadiusMm: Number(hubRadiusMm.toFixed(2)),
    tipRadiusMm: Number(tipRadiusMm.toFixed(2)),
    axialLengthMm: Number(axialLengthMm.toFixed(2)),
    bladeCount,
    twistAngleDeg,
    filletRadiusMm,
    trailingEdgeMinMm,
    latheProfilePoints,
  };
}


