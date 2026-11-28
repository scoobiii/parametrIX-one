import { ShapeUtils, Vector2 } from 'three';
import { computeBounds, computeCreaseNormals } from './cadFormats';
import {
  classifyComponentFamily,
  resolveComponentManufacturingProcess,
} from './componentClassifier';
import type {
  ApplicationSegment,
  CadComponentPart,
  ImportedCadModel,
  MaterialFinish,
  PartEngineeringProfile,
} from '../types/cad';

type Vec3 = [number, number, number];
type Vec2 = [number, number];

const TAU = Math.PI * 2;

class PrecisionCadBuilder {
  private coords: number[] = [];

  pushTri(a: Vec3, b: Vec3, c: Vec3): void {
    this.coords.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  }

  pushQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
    this.pushTri(a, b, c);
    this.pushTri(a, c, d);
  }

  /**
   * Closed chamfered plate centered at (cx, cy, cz) in Y-up coordinates (mm).
   */
  addChamferedPlate(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    bevelMm = 2.0
  ): void {
    const hx = Math.max(1, sx * 0.5);
    const hy = Math.max(0.6, sy * 0.5);
    const hz = Math.max(1, sz * 0.5);
    const b = Math.min(bevelMm, hx * 0.25, hy * 0.35, hz * 0.25);

    const ringOuter: Vec2[] = [
      [-hx + b, -hz],
      [hx - b, -hz],
      [hx, -hz + b],
      [hx, hz - b],
      [hx - b, hz],
      [-hx + b, hz],
      [-hx, hz - b],
      [-hx, -hz + b],
    ];
    const ringInner: Vec2[] = ringOuter.map(([x, z]) => [x * 0.96, z * 0.96]);

    const rings: Array<{ y: number; pts: Vec2[] }> = [
      { y: cy - hy, pts: ringInner },
      { y: cy - hy + b * 0.65, pts: ringOuter },
      { y: cy + hy - b * 0.65, pts: ringOuter },
      { y: cy + hy, pts: ringInner },
    ];

    const n = ringOuter.length;
    for (let r = 0; r < rings.length - 1; r++) {
      const r0 = rings[r];
      const r1 = rings[r + 1];
      for (let i = 0; i < n; i++) {
        const ni = (i + 1) % n;
        const a: Vec3 = [cx + r0.pts[i][0], r0.y, cz + r0.pts[i][1]];
        const bPt: Vec3 = [cx + r0.pts[ni][0], r0.y, cz + r0.pts[ni][1]];
        const cPt: Vec3 = [cx + r1.pts[ni][0], r1.y, cz + r1.pts[ni][1]];
        const dPt: Vec3 = [cx + r1.pts[i][0], r1.y, cz + r1.pts[i][1]];
        this.pushQuad(a, bPt, cPt, dPt);
      }
    }

    const botCenter: Vec3 = [cx, cy - hy, cz];
    const topCenter: Vec3 = [cx, cy + hy, cz];
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      this.pushTri(
        botCenter,
        [cx + ringInner[ni][0], cy - hy, cz + ringInner[ni][1]],
        [cx + ringInner[i][0], cy - hy, cz + ringInner[i][1]]
      );
      this.pushTri(
        topCenter,
        [cx + ringInner[i][0], cy + hy, cz + ringInner[i][1]],
        [cx + ringInner[ni][0], cy + hy, cz + ringInner[ni][1]]
      );
    }
  }

  /**
   * Extruded 2D polygon with optional inner hole contours along Y [yMin..yMax].
   * Outer loop must be CCW, holes must be CW in XZ (converted cleanly to ShapeUtils).
   */
  addExtrudedShapeY(
    outerXZ: Vec2[],
    holesXZ: Vec2[][],
    yMin: number,
    yMax: number
  ): void {
    const contour = outerXZ.map(([x, z]) => new Vector2(x, z));
    const holePaths = holesXZ.map((h) => h.map(([x, z]) => new Vector2(x, z)));
    const capTriangles = ShapeUtils.triangulateShape(contour, holePaths);
    const capVerts: Vec2[] = outerXZ.concat(...holesXZ);

    for (const [i, j, k] of capTriangles) {
      const a = capVerts[i];
      const b = capVerts[j];
      const c = capVerts[k];
      // Top cap (+Y) & bottom cap (-Y)
      this.pushTri([a[0], yMax, -a[1]], [b[0], yMax, -b[1]], [c[0], yMax, -c[1]]);
      this.pushTri([c[0], yMin, -c[1]], [b[0], yMin, -b[1]], [a[0], yMin, -a[1]]);
    }

    const loops = [outerXZ, ...holesXZ];
    for (const loop of loops) {
      for (let idx = 0; idx < loop.length; idx++) {
        const [x0, y0] = loop[idx];
        const [x1, y1] = loop[(idx + 1) % loop.length];
        this.pushQuad(
          [x0, yMin, -y0],
          [x1, yMin, -y1],
          [x1, yMax, -y1],
          [x0, yMax, -y0]
        );
      }
    }
  }

  /**
   * Closed or hollow Lathe revolution around axis 'y', 'x', or 'z'.
   * Profile points are [posAlongAxis, radius] ordered from start to end.
   * If hollowInnerProfile is omitted, caps at start/end radius.
   */
  addLathe(
    axis: 'x' | 'y' | 'z',
    cx: number,
    cy: number,
    cz: number,
    profile: Array<[number, number]>,
    radialSegs = 32
  ): void {
    const toWorld = (along: number, r: number, a: number): Vec3 => {
      const u = Math.cos(a) * r;
      const v = Math.sin(a) * r;
      if (axis === 'y') return [cx + u, cy + along, cz + v];
      if (axis === 'x') return [cx + along, cy + u, cz + v];
      return [cx + u, cy + v, cz + along];
    };

    for (let s = 0; s < radialSegs; s++) {
      const a0 = (s / radialSegs) * TAU;
      const a1 = ((s + 1) / radialSegs) * TAU;
      for (let r = 0; r < profile.length - 1; r++) {
        const [p0, rad0] = profile[r];
        const [p1, rad1] = profile[r + 1];
        const v00 = toWorld(p0, rad0, a0);
        const v10 = toWorld(p0, rad0, a1);
        const v11 = toWorld(p1, rad1, a1);
        const v01 = toWorld(p1, rad1, a0);
        this.pushQuad(v00, v10, v11, v01);
      }

      const [startPos, startRad] = profile[0];
      if (startRad > 0.05) {
        this.pushTri(
          toWorld(startPos, 0, 0),
          toWorld(startPos, startRad, a1),
          toWorld(startPos, startRad, a0)
        );
      }
      const [endPos, endRad] = profile[profile.length - 1];
      if (endRad > 0.05) {
        this.pushTri(
          toWorld(endPos, 0, 0),
          toWorld(endPos, endRad, a0),
          toWorld(endPos, endRad, a1)
        );
      }
    }
  }

  /**
   * Hollow annular lathe collar (closed ring cross-section rotated 360° around Y).
   * Loop points are [radius, y] in CCW order.
   */
  addAnnularLatheY(
    cx: number,
    cy: number,
    cz: number,
    sectionLoop: Array<[number, number]>,
    radialSegs = 40
  ): void {
    const m = sectionLoop.length;
    for (let s = 0; s < radialSegs; s++) {
      const a0 = (s / radialSegs) * TAU;
      const a1 = ((s + 1) / radialSegs) * TAU;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      for (let i = 0; i < m; i++) {
        const [r0, y0] = sectionLoop[i];
        const [r1, y1] = sectionLoop[(i + 1) % m];
        this.pushQuad(
          [cx + c0 * r0, cy + y0, cz + s0 * r0],
          [cx + c1 * r0, cy + y0, cz + s1 * r0],
          [cx + c1 * r1, cy + y1, cz + s1 * r1],
          [cx + c0 * r1, cy + y1, cz + s0 * r1]
        );
      }
    }
  }

  /**
   * Tapered / lofted rectangular or octagonal structural strut between two 3D endpoints.
   * Ensures organic truss & Y-arm connections without flat axis-aligned boxes.
   */
  addTaperedStrut(
    p0: Vec3,
    p1: Vec3,
    r0X: number,
    r0Z: number,
    r1X: number,
    r1Z: number,
    sides = 8
  ): void {
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const dir: Vec3 = [dx / len, dy / len, dz / len];

    // Pick orthogonal frame (t1, t2)
    const up: Vec3 = Math.abs(dir[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
    let t1: Vec3 = [
      up[1] * dir[2] - up[2] * dir[1],
      up[2] * dir[0] - up[0] * dir[2],
      up[0] * dir[1] - up[1] * dir[0],
    ];
    const t1Len = Math.hypot(t1[0], t1[1], t1[2]) || 1;
    t1 = [t1[0] / t1Len, t1[1] / t1Len, t1[2] / t1Len];
    const t2: Vec3 = [
      dir[1] * t1[2] - dir[2] * t1[1],
      dir[2] * t1[0] - dir[0] * t1[2],
      dir[0] * t1[1] - dir[1] * t1[0],
    ];

    const ring0: Vec3[] = [];
    const ring1: Vec3[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ring0.push([
        p0[0] + t1[0] * ca * r0X + t2[0] * sa * r0Z,
        p0[1] + t1[1] * ca * r0X + t2[1] * sa * r0Z,
        p0[2] + t1[2] * ca * r0X + t2[2] * sa * r0Z,
      ]);
      ring1.push([
        p1[0] + t1[0] * ca * r1X + t2[0] * sa * r1Z,
        p1[1] + t1[1] * ca * r1X + t2[1] * sa * r1Z,
        p1[2] + t1[2] * ca * r1X + t2[2] * sa * r1Z,
      ]);
    }

    for (let s = 0; s < sides; s++) {
      const ns = (s + 1) % sides;
      this.pushQuad(ring0[s], ring0[ns], ring1[ns], ring1[s]);
      this.pushTri(p0, ring0[ns], ring0[s]);
      this.pushTri(p1, ring1[s], ring1[ns]);
    }
  }

  /**
   * Sweeps an elliptical/circular tube along a polyline of 3D points (e.g. microfluidic channels).
   */
  addSweptTube(pts: Vec3[], radius: number, sides = 10): void {
    for (let i = 0; i < pts.length - 1; i++) {
      this.addTaperedStrut(pts[i], pts[i + 1], radius, radius, radius, radius, sides);
    }
  }

  toFloat32(): Float32Array {
    return new Float32Array(this.coords);
  }
}

function circlePointsCCW(cx: number, cy: number, r: number, segs = 40): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * TAU;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

function circlePointsCW(cx: number, cy: number, r: number, segs = 28): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (-i / segs) * TAU;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

function roundedRectCCW(hw: number, hh: number, r: number, cornerSegs = 5): Vec2[] {
  const cr = Math.min(r, hw * 0.45, hh * 0.45);
  const corners: Array<[number, number, number]> = [
    [hw - cr, hh - cr, 0],
    [-hw + cr, hh - cr, Math.PI * 0.5],
    [-hw + cr, -hh + cr, Math.PI],
    [hw - cr, -hh + cr, Math.PI * 1.5],
  ];
  const out: Vec2[] = [];
  for (const [cx, cy, startA] of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = startA + (i / cornerSegs) * (Math.PI * 0.5);
      out.push([cx + Math.cos(a) * cr, cy + Math.sin(a) * cr]);
    }
  }
  return out;
}

interface AssemblyComponentSpec {
  name: string;
  sourceLayer: string;
  material: MaterialFinish;
  maskColorHex?: string;
  build: (b: PrecisionCadBuilder) => void;
}

function assembleImportedModel(params: {
  id: string;
  filename: string;
  format: ImportedCadModel['format'];
  segment: ApplicationSegment;
  partName: string;
  manufacturer: string;
  modelCode: string;
  primaryMaterial: MaterialFinish;
  specifications: string[];
  certifications: string[];
  intendedUse: string;
  safetyCriteria: PartEngineeringProfile['safetyCriteria'];
  notes: string;
  parts: AssemblyComponentSpec[];
}): ImportedCadModel {
  const allPos: number[] = [];
  const allNorm: number[] = [];
  const components: CadComponentPart[] = [];
  const layers: string[] = [];

  params.parts.forEach((spec, idx) => {
    const b = new PrecisionCadBuilder();
    spec.build(b);
    const pos = b.toFloat32();
    if (pos.length < 9) return;
    const norm = computeCreaseNormals(pos, 42);
    const bbox = computeBounds(pos);
    const cls = classifyComponentFamily(spec.name, idx);
    layers.push(spec.sourceLayer);

    for (let i = 0; i < pos.length; i++) allPos.push(pos[i]);
    for (let i = 0; i < norm.length; i++) allNorm.push(norm[i]);

    components.push({
      id: `COMP-${components.length + 1}`,
      name: spec.name,
      family: cls.family,
      subFamily: cls.subFamily,
      maskColorHex: spec.maskColorHex ?? cls.maskColorHex,
      inferredMaterial: spec.material,
      manufacturingProcess: resolveComponentManufacturingProcess(
        spec.name,
        cls.subFamily,
        spec.material,
        params.segment
      ),
      center: [
        (bbox.min[0] + bbox.max[0]) / 2,
        (bbox.min[1] + bbox.max[1]) / 2,
        (bbox.min[2] + bbox.max[2]) / 2,
      ],
      size: bbox.size,
      positions: pos,
      normals: norm,
      triangleCount: Math.floor(pos.length / 9),
      sourceLayer: spec.sourceLayer,
    });
  });

  const positions = new Float32Array(allPos);
  const normals = new Float32Array(allNorm);
  const boundingBox = computeBounds(positions);

  const detectedProfile: PartEngineeringProfile = {
    partName: params.partName,
    manufacturer: params.manufacturer,
    modelCode: params.modelCode,
    segment: params.segment,
    primaryMaterial: params.primaryMaterial,
    specifications: params.specifications,
    certifications: params.certifications,
    intendedUse: params.intendedUse,
    safetyCriteria: params.safetyCriteria,
    detectedFrom: `Kernel ParametrIX (${params.filename})`,
  };

  return {
    id: params.id,
    filename: params.filename,
    format: params.format,
    positions,
    normals,
    triangleCount: Math.floor(positions.length / 9),
    entityCount: components.length,
    layers,
    boundingBox,
    notes: `${params.notes} (${components.length} sub-componentes · ${Math.floor(positions.length / 9)} triângulos)`,
    components,
    detectedProfile,
  };
}

/**
 * 1. Flange Industrial ISO 2768-f / ASME Y14.5 com Furo Central Ø64mm, Rasgo de Chaveta DIN 6885 e 4x Parafusos M8
 */
export function buildCncFlangeModel(): ImportedCadModel {
  const outerR = 92;
  const boreR = 32;
  const boltPcdR = 65;
  const boltHoleR = 4.8; // M8 clearance Ø9.6mm

  return assembleImportedModel({
    id: 'imp-cnc-flange-iso2768',
    filename: 'Flange_ISO2768_M8_Chaveta.step',
    format: 'STEP',
    segment: 'industrial-cnc',
    partName: 'Flange Industrial ISO 2768-f + 4× Parafusos M8 + Chaveta DIN 6885',
    manufacturer: 'Parametrix Usinagem CNC',
    modelCode: 'PX-FLG-184-M8-DIN6885',
    primaryMaterial: 'aluminum',
    specifications: [
      'Diâmetro Externo Ø184 mm · Espessura do Disco 14 mm · Altura Total 32 mm',
      'Furo Central Ø64 mm H7 com Rasgo de Chaveta 12×6 mm (DIN 6885-A)',
      '4× Furos Passantes Ø9,6 mm em PCD Ø130 mm com Parafusos Allen M8 ISO 4762',
      'Tolerância Geral ISO 2768-fH · Al 6061-T6 / Aço Inox A2-70',
    ],
    certifications: ['ASME Y14.5 GD&T', 'ISO 2768-fH', 'DIN EN 1092-1'],
    intendedUse: 'Acoplamento mecânico industrial sob torque de eixo, cisalhamento M8 e carga axial.',
    safetyCriteria: {
      recommendedLoadN: 6500,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      minSafetyFactor: 2.8,
      maxDeflectionMm: 0.8,
      criticalInspectionNote: 'Verificar concentricidade do cubo Ø64 H7 e tensão na chaveta DIN 6885.',
    },
    notes: 'Flange industrial usinado multi-peça ISO 2768-f',
    parts: [
      {
        name: 'Flange_Disco_ISO2768',
        sourceLayer: 'PERFIL_EXTERNO_CNC',
        material: 'aluminum',
        maskColorHex: '#38bdf8',
        build: (b) => {
          const outer = circlePointsCCW(0, 0, outerR, 48);
          // Central bore with integrated DIN 6885 keyway slot along +Z (y in 2D)
          const borePts: Vec2[] = [];
          const boreSegs = 40;
          const kwHalf = 6.0;
          const kwAng = Math.asin(kwHalf / boreR);
          // CW hole order for ShapeUtils.triangulateShape
          borePts.push([-kwHalf, boreR + 5.5]);
          borePts.push([kwHalf, boreR + 5.5]);
          for (let i = 0; i <= boreSegs; i++) {
            const a = (Math.PI * 0.5 - kwAng) - ((TAU - 2 * kwAng) * i) / boreSegs;
            borePts.push([Math.cos(a) * boreR, Math.sin(a) * boreR]);
          }

          const holes: Vec2[][] = [borePts];
          for (let k = 0; k < 4; k++) {
            const a = (k * Math.PI) / 2;
            holes.push(
              circlePointsCW(Math.cos(a) * boltPcdR, Math.sin(a) * boltPcdR, boltHoleR, 20)
            );
          }
          b.addExtrudedShapeY(outer, holes, 0, 14);
        },
      },
      {
        name: 'Colarinho_Cubo_Mancal',
        sourceLayer: 'CUBO_TORNEADO_CNC',
        material: 'aluminum',
        maskColorHex: '#a855f7',
        build: (b) => {
          b.addAnnularLatheY(
            0,
            0,
            0,
            [
              [boreR, 14],
              [48, 14],
              [44, 17],
              [42, 30],
              [39.5, 32],
              [boreR + 1.5, 32],
              [boreR, 30.5],
            ],
            48
          );
        },
      },
      {
        name: 'Parafusos_M8_ISO4762',
        sourceLayer: 'FURACAO_M8',
        material: 'titanium',
        maskColorHex: '#ef4444',
        build: (b) => {
          for (let k = 0; k < 4; k++) {
            const a = (k * Math.PI) / 2;
            const bx = Math.cos(a) * boltPcdR;
            const bz = -Math.sin(a) * boltPcdR;
            // Socket-head cap screw + washer + threaded shank
            b.addLathe(
              'y',
              bx,
              0,
              bz,
              [
                [-4, 3.8],
                [0, 3.8],
                [0, 4.0],
                [14, 4.0],
                [14, 8.2],
                [15.6, 8.2],
                [15.6, 6.8],
                [23.0, 6.8],
                [23.8, 6.0],
              ],
              20
            );
          }
        },
      },
      {
        name: 'Chaveta_DIN6885_A12',
        sourceLayer: 'CHAVETA_DIN6885',
        material: 'titanium',
        maskColorHex: '#f59e0b',
        build: (b) => {
          b.addChamferedPlate(0, 15.5, -(boreR + 1.6), 11.6, 29, 7.6, 1.2);
        },
      },
    ],
  });
}

/**
 * 2. Efetuador / Garra Paralela CFRP Robô KUKA 6-Eixos (ISO 9409-1-50-4-M6)
 */
export function buildKukaEndEffectorModel(): ImportedCadModel {
  return assembleImportedModel({
    id: 'imp-kuka-6axis-effector',
    filename: 'Kuka_Efetuador_ISO9409_CFRP.step',
    format: 'STEP',
    segment: 'robotica',
    partName: 'Efetuador Paralelo CFRP Robô KUKA 6-Eixos (ISO 9409-1)',
    manufacturer: 'Parametrix Robotics Automation',
    modelCode: 'PX-KRL-EE6X-ISO9409',
    primaryMaterial: 'carbon-fiber',
    specifications: [
      'Flange de Acoplamento Normalizado ISO 9409-1-50-4-M6 (Al 7075-T6)',
      'Torre de Punho Servo-Pneumático + Trilho Linear Duplo Ø12 mm',
      'Garras Paralelas em Compósito CFRP com Sela em V Anti-Deslizamento',
      'Manifold Pneumático/Vácuo Integrado · Pós-Processamento KUKA KRL',
    ],
    certifications: ['ISO 10218-1', 'ISO 9409-1-50-4-M6', 'ISO/TS 15066'],
    intendedUse: 'Efetuador terminal de alta rigidez/baixa inércia para manipulação e fresagem em robô 6-eixos KUKA.',
    safetyCriteria: {
      recommendedLoadN: 3600,
      supportMode: 'four-corner-pins',
      loadPattern: 'center-point',
      minSafetyFactor: 2.3,
      maxDeflectionMm: 1.5,
      criticalInspectionNote: 'Avaliar cisalhamento nos pinos M6 da flange ISO 9409 e flexão das garras CFRP.',
    },
    notes: 'Efetuador robótico KUKA 6-eixos ISO 9409-1',
    parts: [
      {
        name: 'Flange_ISO9409_KUKA',
        sourceLayer: 'FLANGE_ISO9409',
        material: 'aluminum',
        maskColorHex: '#a855f7',
        build: (b) => {
          b.addAnnularLatheY(
            0,
            0,
            0,
            [
              [15.8, 0],
              [44, 0],
              [44, 10],
              [41, 13],
              [34, 13],
              [34, 22],
              [15.8, 22],
            ],
            40
          );
          // 4× M6 flange bolt bosses
          for (let k = 0; k < 4; k++) {
            const a = (k * Math.PI) / 2 + Math.PI / 4;
            b.addLathe(
              'y',
              Math.cos(a) * 28,
              12,
              Math.sin(a) * 28,
              [
                [0, 5.2],
                [6, 5.2],
                [7, 4.0],
              ],
              16
            );
          }
        },
      },
      {
        name: 'Torre_Punho_Atuador',
        sourceLayer: 'PUNHO_SERVO',
        material: 'carbon-fiber',
        maskColorHex: '#0ea5e9',
        build: (b) => {
          b.addLathe(
            'y',
            0,
            22,
            0,
            [
              [0, 32],
              [10, 34],
              [34, 30],
              [40, 26],
            ],
            28
          );
          b.addChamferedPlate(0, 72, 0, 76, 22, 54, 3.0);
        },
      },
      {
        name: 'Trilho_Guia_Linear',
        sourceLayer: 'GUIA_LINEAR',
        material: 'aluminum',
        maskColorHex: '#22c55e',
        build: (b) => {
          b.addChamferedPlate(0, 92, 0, 152, 20, 44, 2.5);
          // Twin precision linear guide shafts along X
          b.addLathe('x', -78, 104, -12, [[0, 5.5], [156, 5.5]], 20);
          b.addLathe('x', -78, 104, 12, [[0, 5.5], [156, 5.5]], 20);
        },
      },
      {
        name: 'Garras_Paralelas_CFRP',
        sourceLayer: 'GARRAS_CFRP',
        material: 'carbon-fiber',
        maskColorHex: '#38bdf8',
        build: (b) => {
          for (const side of [-1, 1]) {
            const xBase = side * 48;
            const xTip = side * 34;
            // Slider carriage block + angled tapered CFRP gripper jaw
            b.addChamferedPlate(xBase, 114, 0, 30, 22, 38, 2.5);
            b.addTaperedStrut(
              [xBase, 122, 0],
              [xTip, 168, 0],
              11,
              15,
              7.5,
              11,
              8
            );
            b.addChamferedPlate(xTip - side * 4, 174, 0, 14, 20, 28, 2.0);
          }
        },
      },
      {
        name: 'Manifold_Pneumatico_KRL',
        sourceLayer: 'MANIFOLD_PNEUMATICO',
        material: 'titanium',
        maskColorHex: '#ef4444',
        build: (b) => {
          b.addChamferedPlate(0, 68, 36, 46, 24, 18, 2.0);
          for (const px of [-14, 0, 14]) {
            b.addLathe(
              'z',
              px,
              68,
              44,
              [
                [0, 4.5],
                [8, 4.5],
                [9, 3.2],
                [14, 3.2],
              ],
              16
            );
          }
        },
      },
    ],
  });
}

/**
 * 3. SoC CPU/GPU Silício 7nm + Interposer Óptico/Híbrido (CPO / WDM)
 */
export function buildSocHybridInterposerModel(): ImportedCadModel {
  return assembleImportedModel({
    id: 'imp-soc-cpo-7nm',
    filename: 'SoC_CPO_Interposer_7nm.step',
    format: 'STEP',
    segment: 'aeroespacial',
    partName: 'SoC CPU/GPU Silício 7nm + Interposer Óptico Híbrido (CPO)',
    manufacturer: 'Parametrix Semiconductor Lab',
    modelCode: 'SOC-CPO-7NM-H',
    primaryMaterial: 'titanium',
    specifications: [
      'Substrato Orgânico ABF Multicamadas 152×152 mm com Fiduciais BGA',
      'Interposer de Silício 2.5D 98×98 mm + 2× Dies Lógicos CPU/GPU 7nm',
      '4× Pilhas HBM3E + 2× Guias de Onda Ópticos WDM / Acopladores CPO',
      'Anel Enrijecedor IHS em Alumínio Usinado · Inspeção Laser Sub-Micrométrica',
    ],
    certifications: ['AS9100 Rev D', 'JEDEC JESD235 (HBM3E)', 'ISO 2768-f'],
    intendedUse: 'Módulo de computação heterogênea pré-silício com interconexão óptica co-empacotada (CPO).',
    safetyCriteria: {
      recommendedLoadN: 1800,
      supportMode: 'edge-clamped',
      loadPattern: 'uniform-pressure',
      minSafetyFactor: 3.0,
      maxDeflectionMm: 0.4,
      criticalInspectionNote: 'Monitorar empenamento térmico do interposer 2.5D e alinhamento das fibras CPO.',
    },
    notes: 'Pacote SoC Silício 7nm + Interposer Óptico CPO',
    parts: [
      {
        name: 'Substrato_ABF_Multicamadas',
        sourceLayer: 'SUBSTRATO_ABF',
        material: 'carbon-fiber',
        maskColorHex: '#22c55e',
        build: (b) => {
          b.addChamferedPlate(0, 4, 0, 152, 8, 152, 2.2);
          for (const sx of [-66, 66]) {
            for (const sz of [-66, 66]) {
              b.addLathe('y', sx, 8, sz, [[0, 3.8], [2.5, 3.8], [3.2, 2.6]], 16);
            }
          }
        },
      },
      {
        name: 'Anel_Reforco_IHS_Stiffener',
        sourceLayer: 'IHS_STIFFENER',
        material: 'aluminum',
        maskColorHex: '#a855f7',
        build: (b) => {
          const outer = roundedRectCCW(72, 72, 6, 4);
          const inner = roundedRectCCW(53, 53, 4, 4).reverse();
          b.addExtrudedShapeY(outer, [inner], 8, 17);
        },
      },
      {
        name: 'Interposer_Silicio_2_5D',
        sourceLayer: 'INTERPOSER_SI',
        material: 'titanium',
        maskColorHex: '#6366f1',
        build: (b) => {
          b.addChamferedPlate(0, 10.5, 0, 96, 5, 96, 1.2);
        },
      },
      {
        name: 'Chiplets_CPU_GPU_7nm',
        sourceLayer: 'CHIPLETS_LOGICOS',
        material: 'aluminum',
        maskColorHex: '#0ea5e9',
        build: (b) => {
          // Twin monolithic compute dies + central IO die
          b.addChamferedPlate(-18, 16, 0, 26, 6, 44, 1.0);
          b.addChamferedPlate(18, 16, 0, 26, 6, 44, 1.0);
          b.addChamferedPlate(0, 15.2, 0, 8, 4.4, 36, 0.8);
        },
      },
      {
        name: 'Memorias_HBM3E_Stack',
        sourceLayer: 'HBM3E_STACK',
        material: 'titanium',
        maskColorHex: '#f59e0b',
        build: (b) => {
          for (const sx of [-18, 18]) {
            for (const sz of [-34, 34]) {
              b.addChamferedPlate(sx, 16.5, sz, 22, 7, 15, 0.9);
            }
          }
        },
      },
      {
        name: 'Acopladores_Opticos_CPO_WDM',
        sourceLayer: 'OPTICAL_CPO_WDM',
        material: 'glass',
        maskColorHex: '#38bdf8',
        build: (b) => {
          // Left & right optical waveguide engines + protruding fiber ferrule arrays
          for (const side of [-1, 1]) {
            b.addChamferedPlate(side * 42, 16, 0, 11, 6, 56, 1.0);
            for (const fz of [-18, -6, 6, 18]) {
              b.addLathe(
                'x',
                side > 0 ? 47 : -82,
                16,
                fz,
                [
                  [0, 2.2],
                  [35, 2.2],
                ],
                14
              );
            }
          }
        },
      },
    ],
  });
}

/**
 * 4. Suporte Aeroespacial Ti-6Al-4V — Manufatura Aditiva Pó Metálico (LPBF)
 * Auto-suportável >=45° overhang (0% suporte), base furada + treliça Y + olhal clevis com furo Ø24mm.
 */
export function buildMetalPowderBracketModel(): ImportedCadModel {
  return assembleImportedModel({
    id: 'imp-lpbf-ti6al4v-bracket',
    filename: 'Suporte_LPBF_Ti6Al4V_Clevis.step',
    format: 'STEP',
    segment: 'aeroespacial',
    partName: 'Suporte Aeroespacial Ti-6Al-4V Topológico (LPBF · Overhang ≥45°)',
    manufacturer: 'Parametrix Aditiva LPBF',
    modelCode: 'PX-LPBF-TI64-CLEVIS',
    primaryMaterial: 'titanium',
    specifications: [
      'Liga Ti-6Al-4V Grau 23 (AMS 4911) · Camada 30 µm sob Argônio (Feixe 400 W)',
      '4× Braços em Treliça Topológica Y com Ângulo ≥52° (0% Suporte Interno)',
      'Base Furada 150×104 mm com Alívio Central + 4× Buchas Flangeadas AS9100',
      'Olhal Clevis Duplo com Furo Passante Ø24 mm H7 · ISO 2768-f',
    ],
    certifications: ['AS9100 Rev D', 'AMS 4911 (Ti-6Al-4V)', 'ISO 2768-f'],
    intendedUse: 'Suporte estrutural de atuação aeroespacial otimizado para sinterização a laser sem suportes.',
    safetyCriteria: {
      recommendedLoadN: 5200,
      supportMode: 'four-corner-pins',
      loadPattern: 'center-point',
      minSafetyFactor: 2.4,
      maxDeflectionMm: 1.6,
      criticalInspectionNote: 'Validar ângulo de overhang ≥45° nas hastes Y e integridade do olhal Ø24 H7.',
    },
    notes: 'Suporte topológico Ti-6Al-4V LPBF 0% suporte',
    parts: [
      {
        name: 'Placa_Base_Montagem_LPBF',
        sourceLayer: 'BASE_LPBF_TI64',
        material: 'titanium',
        maskColorHex: '#22c55e',
        build: (b) => {
          const outer = roundedRectCCW(78, 56, 12, 6);
          const holes: Vec2[][] = [
            // Central elliptical weight-relief pocket (CW)
            circlePointsCW(0, 0, 18, 28),
            // 4× M8 mounting bores (CW)
            circlePointsCW(-54, -34, 5.2, 20),
            circlePointsCW(54, -34, 5.2, 20),
            circlePointsCW(54, 34, 5.2, 20),
            circlePointsCW(-54, 34, 5.2, 20),
          ];
          b.addExtrudedShapeY(outer, holes, 0, 10);
        },
      },
      {
        name: 'Trelica_Topologica_Y_45deg',
        sourceLayer: 'TRELICA_LPBF_OVERHANG',
        material: 'titanium',
        maskColorHex: '#0ea5e9',
        build: (b) => {
          // 4 primary Y-struts rising at ~56° (exceeding 45° LPBF overhang threshold)
          const anchors: Vec3[] = [
            [-46, 8, -28],
            [46, 8, -28],
            [-46, 8, 28],
            [46, 8, 28],
          ];
          const midNodes: Vec3[] = [
            [-24, 48, -14],
            [24, 48, -14],
            [-24, 48, 14],
            [24, 48, 14],
          ];
          const upperTargets: Vec3[] = [
            [-20, 74, 0],
            [20, 74, 0],
            [-20, 74, 0],
            [20, 74, 0],
          ];

          for (let i = 0; i < 4; i++) {
            b.addTaperedStrut(anchors[i], midNodes[i], 10.5, 9.5, 8.8, 8.2, 10);
            b.addTaperedStrut(midNodes[i], upperTargets[i], 8.8, 8.2, 9.5, 11.0, 10);
          }
          // Self-supporting diamond cross-braces at steep >=50° pitch
          b.addTaperedStrut([-24, 48, -14], [0, 72, 0], 6.5, 6.5, 7.5, 7.5, 8);
          b.addTaperedStrut([24, 48, -14], [0, 72, 0], 6.5, 6.5, 7.5, 7.5, 8);
          b.addTaperedStrut([-24, 48, 14], [0, 72, 0], 6.5, 6.5, 7.5, 7.5, 8);
          b.addTaperedStrut([24, 48, 14], [0, 72, 0], 6.5, 6.5, 7.5, 7.5, 8);
        },
      },
      {
        name: 'Olhal_Clevis_Mancal_Superior',
        sourceLayer: 'OLHAL_CLEVIS_H7',
        material: 'titanium',
        maskColorHex: '#a855f7',
        build: (b) => {
          // Twin clevis ears rotated around X axis (bore along X)
          for (const side of [-1, 1]) {
            const xStart = side > 0 ? 11 : -28;
            const xEnd = side > 0 ? 28 : -11;
            // Build hollow ring along X via outer/inner cylinder collar
            const segs = 36;
            const rIn = 12;
            const rOut = 24;
            for (let s = 0; s < segs; s++) {
              const a0 = (s / segs) * TAU;
              const a1 = ((s + 1) / segs) * TAU;
              const c0 = Math.cos(a0), s0 = Math.sin(a0);
              const c1 = Math.cos(a1), s1 = Math.sin(a1);
              const cy = 86;
              // Outer barrel
              b.pushQuad(
                [xStart, cy + c0 * rOut, s0 * rOut],
                [xStart, cy + c1 * rOut, s1 * rOut],
                [xEnd, cy + c1 * rOut, s1 * rOut],
                [xEnd, cy + c0 * rOut, s0 * rOut]
              );
              // Inner bore
              b.pushQuad(
                [xStart, cy + c1 * rIn, s1 * rIn],
                [xStart, cy + c0 * rIn, s0 * rIn],
                [xEnd, cy + c0 * rIn, s0 * rIn],
                [xEnd, cy + c1 * rIn, s1 * rIn]
              );
              // Side faces
              b.pushQuad(
                [xStart, cy + c0 * rIn, s0 * rIn],
                [xStart, cy + c1 * rIn, s1 * rIn],
                [xStart, cy + c1 * rOut, s1 * rOut],
                [xStart, cy + c0 * rOut, s0 * rOut]
              );
              b.pushQuad(
                [xEnd, cy + c1 * rIn, s1 * rIn],
                [xEnd, cy + c0 * rIn, s0 * rIn],
                [xEnd, cy + c0 * rOut, s0 * rOut],
                [xEnd, cy + c1 * rOut, s1 * rOut]
              );
            }
          }
          // Bridge saddle between clevis ears below bore
          b.addChamferedPlate(0, 66, 0, 32, 12, 28, 2.5);
        },
      },
      {
        name: 'Buchas_Fixacao_AS9100',
        sourceLayer: 'BUCHAS_MONTAGEM',
        material: 'aluminum',
        maskColorHex: '#f59e0b',
        build: (b) => {
          for (const [bx, bz] of [
            [-54, -34],
            [54, -34],
            [54, 34],
            [-54, 34],
          ] as Array<[number, number]>) {
            b.addAnnularLatheY(
              bx,
              0,
              bz,
              [
                [4.6, 0.25],
                [5.05, 0.25],
                [5.05, 10.2],
                [9.8, 10.2],
                [9.8, 13.4],
                [7.8, 15.5],
                [4.6, 15.5],
              ],
              24
            );
          }
        },
      },
    ],
  });
}

/**
 * 5. Molde Óptico Asférico & Microfluídico Serpentina — Resina UV (SLA 405 nm)
 */
export function buildResinSlaMicrofluidicMoldModel(): ImportedCadModel {
  return assembleImportedModel({
    id: 'imp-sla-microfluidic-optical',
    filename: 'Molde_Microfluidico_Optico_SLA.stl',
    format: 'STL',
    segment: 'medico',
    partName: 'Molde Óptico & Microfluídico Serpentina — Resina UV 405nm (SLA)',
    manufacturer: 'Parametrix BioMed & Óptica',
    modelCode: 'PX-SLA-OPT-MF405',
    primaryMaterial: 'glass',
    specifications: [
      'Bloco Óptico Translúcido SLA 405 nm (Camada 50 µm · Pós-Cura UV 60 °C)',
      '2× Lentes Asféricas Convexas de Precisão Ø32 mm com Anéis de Alívio',
      'Rede Microfluídica Serpentina Contínua + Câmaras de Mistura em Gota',
      '4× Pinos-Guia H7 Inox + 4× Portas Fluídicas Luer-Lock Cônicas',
    ],
    certifications: ['ISO 13485', 'ISO 2768-m', 'ANVISA RDC 751'],
    intendedUse: 'Ferramental médico/óptico para replicação PDMS microfluídica e lentes em resina transparente SLA.',
    safetyCriteria: {
      recommendedLoadN: 1200,
      supportMode: 'edge-clamped',
      loadPattern: 'uniform-pressure',
      minSafetyFactor: 2.2,
      maxDeflectionMm: 0.6,
      criticalInspectionNote: 'Inspecionar rugosidade óptica Ra ≤ 0.4 µm nas cúpulas e vedação dos canais.',
    },
    notes: 'Molde óptico e microfluídico SLA 405nm',
    parts: [
      {
        name: 'Bloco_Base_Optico_SLA',
        sourceLayer: 'BLOCO_OPTICO_UV',
        material: 'glass',
        maskColorHex: '#38bdf8',
        build: (b) => {
          const outer = roundedRectCCW(70, 52, 8, 5);
          const holes: Vec2[][] = [
            circlePointsCW(-58, -40, 3.6, 18),
            circlePointsCW(58, -40, 3.6, 18),
            circlePointsCW(58, 40, 3.6, 18),
            circlePointsCW(-58, 40, 3.6, 18),
          ];
          b.addExtrudedShapeY(outer, holes, 0, 14);
          // Optical containment rim lip around top perimeter
          const rimOuter = roundedRectCCW(66, 48, 6, 5);
          const rimInner = roundedRectCCW(58, 40, 5, 5).reverse();
          b.addExtrudedShapeY(rimOuter, [rimInner], 14, 18);
        },
      },
      {
        name: 'Lentes_Asfericas_Domo_UV',
        sourceLayer: 'LENTES_ASFERICAS',
        material: 'glass',
        maskColorHex: '#0ea5e9',
        build: (b) => {
          for (const lx of [-34, 34]) {
            const prof: Array<[number, number]> = [
              [14, 19],
              [16.5, 19],
              [17, 16.5],
            ];
            const steps = 10;
            for (let s = 1; s <= steps; s++) {
              const t = s / steps;
              const r = 16 * Math.cos((t * Math.PI) / 2);
              const y = 17 + 9.5 * Math.sin((t * Math.PI) / 2);
              prof.push([y, Math.max(0.1, r)]);
            }
            b.addLathe('y', lx, 0, -14, prof, 36);
          }
        },
      },
      {
        name: 'Canais_Microfluidicos_Serpentina',
        sourceLayer: 'MICROFLUIDICA_CANAIS',
        material: 'titanium',
        maskColorHex: '#a855f7',
        build: (b) => {
          // Continuous serpentine microfluidic mixer path connecting left/right Luer chambers
          const pathPts: Vec3[] = [
            [-46, 16, 22],
            [-36, 16, 22],
            [-30, 16, 12],
            [-22, 16, 12],
            [-18, 16, 28],
            [-10, 16, 28],
            [-6, 16, 12],
            [2, 16, 12],
            [6, 16, 28],
            [14, 16, 28],
            [18, 16, 12],
            [26, 16, 12],
            [32, 16, 22],
            [46, 16, 22],
          ];
          b.addSweptTube(pathPts, 2.2, 12);
          // Central teardrop mixing chamber node + optical bridge manifolds
          b.addLathe('y', 0, 14, 20, [[0, 7.5], [4.5, 7.5], [5.5, 5.5]], 24);
          b.addSweptTube(
            [
              [-34, 16.2, -14],
              [0, 16.2, 4],
              [34, 16.2, -14],
            ],
            1.8,
            10
          );
        },
      },
      {
        name: 'Pinos_Alinhamento_Luer_Inox',
        sourceLayer: 'PINOS_LUER_INOX',
        material: 'aluminum',
        maskColorHex: '#f59e0b',
        build: (b) => {
          // 4× H7 alignment dowel pins
          for (const [px, pz] of [
            [-58, -40],
            [58, -40],
            [58, 40],
            [-58, 40],
          ] as Array<[number, number]>) {
            b.addLathe(
              'y',
              px,
              0,
              pz,
              [
                [0, 3.6],
                [19, 3.6],
                [21, 2.6],
              ],
              18
            );
          }
          // 2× Tapered Luer-Lock inlet/outlet ports
          for (const lx of [-46, 46]) {
            b.addLathe(
              'y',
              lx,
              14,
              22,
              [
                [0, 5.5],
                [3, 5.5],
                [4, 4.2],
                [10, 3.2],
                [12, 4.0],
                [14, 3.0],
              ],
              20
            );
          }
        },
      },
    ],
  });
}
