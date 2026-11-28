import type {
  CadComponentPart,
  CameraPreset,
  DisplayMode,
  MagicPenOperationKind,
  TurbineArchitecture,
} from '../types/cad';

export type IxMenuTab = 'none' | 'models' | 'section' | 'explode' | 'measure';
export type MagicPenMenuTab =
  | 'blisk'
  | 'slot'
  | 'hole'
  | 'bolt'
  | 'rib'
  | 'rhino'
  | 'blender'
  | 'bim'
  | 'part';
export type MeasureToolMode =
  | 'edge-length'
  | 'edge-radius'
  | 'edge-diameter'
  | 'face-distance'
  | 'point-distance'
  | 'face-angle';
export type MeasureUnit = 'mm' | 'cm' | 'm' | 'in';

export interface FamilyLegendEntry {
  family: string;
  color: string;
  count: number;
  processSummary: string;
}

export const DISPLAY_MODE_OPTIONS: { id: DisplayMode; label: string }[] = [
  { id: 'component-pbr', label: 'PBR p/ Peça' },
  { id: 'object-mask', label: 'Máscara Obj' },
  { id: 'solid', label: 'Sólido' },
  { id: 'stress-heatmap', label: 'Estresse FEA' },
  { id: 'wireframe', label: 'Malha' },
  { id: 'zebra', label: 'Zebra' },
  { id: 'curvature', label: 'Curvatura' },
  { id: 'xray', label: 'Raio-X' },
];

export const MEASURE_MODE_OPTIONS: { id: MeasureToolMode; label: string; hint: string }[] = [
  { id: 'edge-length', label: 'Comp. de aresta', hint: 'Clique em 1 aresta/face' },
  { id: 'edge-radius', label: 'Raio de aresta', hint: 'Clique no componente curvo' },
  { id: 'edge-diameter', label: 'Diâmetro', hint: 'Clique no tubo/furo' },
  { id: 'face-distance', label: 'Dist. entre faces', hint: 'Clique em 2 faces' },
  { id: 'point-distance', label: 'Dist. entre pontos', hint: 'Clique em 2 pontos 3D' },
  { id: 'face-angle', label: 'Ângulo entre faces', hint: 'Clique em 2 planos/faces' },
];

export const STANDARD_VIEW_OPTIONS: { id: CameraPreset; label: string; full?: boolean }[] = [
  { id: 'front', label: 'FRONT' },
  { id: 'back', label: 'BACK' },
  { id: 'left', label: 'LEFT' },
  { id: 'right', label: 'RIGHT' },
  { id: 'top', label: 'TOP' },
  { id: 'bottom', label: 'BOTTOM' },
  { id: 'isometric', label: 'ISOMETRIC', full: true },
];

export function resolveMagicPenTabsForArchitecture(
  arch: TurbineArchitecture
): { id: MagicPenMenuTab; label: string }[] {
  const firstTab: { id: MagicPenMenuTab; label: string } =
    arch === 'blisk-lpbf'
      ? { id: 'blisk', label: 'Blisk LPBF' }
      : { id: 'slot', label: 'Rasgo' };
  return [
    firstTab,
    { id: 'hole', label: 'Furo' },
    { id: 'bolt', label: 'Rosca' },
    { id: 'rib', label: 'Nervura' },
    { id: 'rhino', label: 'Rhino' },
    { id: 'blender', label: 'Blender' },
    { id: 'bim', label: 'BIM/IFC' },
    { id: 'part', label: 'Peça' },
  ];
}

export function canApplyMagicPenOpForArchitecture(
  kind: MagicPenOperationKind,
  arch: TurbineArchitecture
): { allowed: true } | { allowed: false; reason: string } {
  if (arch === 'blisk-lpbf' && kind === 'slot-cutout') {
    return {
      allowed: false,
      reason:
        'VUC_REJECT: cad.apply_magic_pen_firtree e rasgos Fir-Tree estão bloqueados na arquitetura Peça Única (Blisk) LPBF.',
    };
  }
  return { allowed: true };
}

/**
 * Generates vertex RGB colors for LPBF self-supporting overhang inspection:
 * - Downward angles < minAngleDeg (e.g. 45°): red/amber support-warning zone
 * - Marginal angles [minAngleDeg, minAngleDeg + 12°]: amber-cyan transition
 * - Self-supporting angles >= minAngleDeg + 12° or upward faces: emerald/slate titanium
 */
export function computeLpbfOverhangColors(
  normals: Float32Array,
  minAngleDeg = 45
): Float32Array {
  const vertexCount = Math.floor(normals.length / 3);
  const colors = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    const ny = normals[i * 3 + 1];
    let r = 0.08;
    let g = 0.72;
    let b = 0.56;
    if (ny < -0.02) {
      const angleDeg = (Math.acos(Math.min(1, Math.max(0, -ny))) * 180) / Math.PI;
      if (angleDeg < minAngleDeg) {
        // Critical unsupported overhang (< 45°) -> crimson-orange alert
        const severity = 1 - Math.max(0, angleDeg) / Math.max(1, minAngleDeg);
        r = 0.94;
        g = 0.2 + (1 - severity) * 0.25;
        b = 0.14;
      } else if (angleDeg < minAngleDeg + 12) {
        // Near-threshold boundary zone [45°, 57°) -> amber warning
        r = 0.92;
        g = 0.68;
        b = 0.16;
      } else {
        // Safe downward slope (>= 57°) -> cyan-emerald
        r = 0.12;
        g = 0.66;
        b = 0.72;
      }
    }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  return colors;
}

export function formatMeasurement(val: number, isAngle: boolean, unit: MeasureUnit): string {
  if (isAngle) return `${val.toFixed(1)}°`;
  switch (unit) {
    case 'cm':
      return `${(val / 10).toFixed(2)} cm`;
    case 'm':
      return `${(val / 1000).toFixed(4)} m`;
    case 'in':
      return `${(val / 25.4).toFixed(3)} in`;
    default:
      return `${val.toFixed(2)} mm`;
  }
}

export function buildFamilyLegend(components: CadComponentPart[]): FamilyLegendEntry[] {
  const map = new Map<
    string,
    { family: string; color: string; count: number; processLabels: Set<string> }
  >();
  for (const c of components) {
    const prev = map.get(c.family);
    const procLabel = c.manufacturingProcess?.processLabel;
    if (prev) {
      prev.count += 1;
      if (procLabel) prev.processLabels.add(procLabel);
    } else {
      map.set(c.family, {
        family: c.family,
        color: c.maskColorHex,
        count: 1,
        processLabels: new Set(procLabel ? [procLabel] : []),
      });
    }
  }
  return Array.from(map.values()).map((v) => ({
    family: v.family,
    color: v.color,
    count: v.count,
    processSummary: Array.from(v.processLabels).slice(0, 2).join(' · '),
  }));
}
