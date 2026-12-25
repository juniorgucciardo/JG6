import * as THREE from 'three';
import { TRACKS, getTrackById } from './tracks';
import type {
  OverheadStructureDef,
  RampDef,
  TimeOfDayPreset,
  TollPlazaDef,
  TrackConfig,
  TrackEdgeType,
  TrackSample,
  TrackSegmentConfig,
  TunnelQuery,
} from './types';

export { TRACKS, getTrackById };

interface SegmentRange {
  index: number;
  startS: number;
  endS: number;
  length: number;
  config: TrackSegmentConfig;
}

interface MedianGapRange {
  center: number;
  halfWidth: number;
}

interface TunnelSpan {
  startS: number;
  endS: number;
  hasPhysicalTunnel: boolean;
}

interface PlazaSpan {
  startS: number;
  endS: number;
}

interface EmissiveTarget {
  mat: THREE.MeshStandardMaterial;
  base: number;
  nightMult: number;
  keepLitInDay?: boolean;
}

interface TimeOfDayPalette {
  zenith: [number, number, number];
  midSky: [number, number, number];
  horizon: [number, number, number];
  below: [number, number, number];
  sunDir: [number, number, number];
  sunGlowColor: [number, number, number];
  sunDiscColor: [number, number, number];
  fogColor: number;
  fogDensity: number;
  hemisphereSky: number;
  hemisphereGround: number;
  hemisphereIntensity: number;
  sunColor: number;
  sunIntensity: number;
  toneMappingExposure: number;
  oceanDeep: [number, number, number];
  oceanReflect: [number, number, number];
  oceanSun: [number, number, number];
  nightFactor: number;
  dayFactor: number;
}

const TIME_OF_DAY_PALETTES: Record<TimeOfDayPreset, TimeOfDayPalette> = {
  day: {
    zenith: [0.18, 0.48, 0.88],
    midSky: [0.44, 0.72, 0.96],
    horizon: [0.84, 0.91, 0.96],
    below: [0.64, 0.74, 0.64],
    sunDir: [-0.38, 0.68, 0.62],
    sunGlowColor: [1.0, 0.96, 0.84],
    sunDiscColor: [1.0, 0.99, 0.92],
    fogColor: 0xcfe0ec,
    fogDensity: 0.00115,
    hemisphereSky: 0xdceeff,
    hemisphereGround: 0x6b7c54,
    hemisphereIntensity: 1.65,
    sunColor: 0xfff5e0,
    sunIntensity: 3.35,
    toneMappingExposure: 0.94,
    oceanDeep: [0.06, 0.34, 0.56],
    oceanReflect: [0.58, 0.78, 0.94],
    oceanSun: [1.0, 0.96, 0.85],
    nightFactor: 0.0,
    dayFactor: 1.0,
  },
  sunset: {
    zenith: [0.11, 0.06, 0.28],
    midSky: [0.64, 0.18, 0.44],
    horizon: [0.96, 0.44, 0.22],
    below: [0.22, 0.10, 0.24],
    sunDir: [-0.55, 0.14, 0.82],
    sunGlowColor: [1.0, 0.65, 0.28],
    sunDiscColor: [1.0, 0.88, 0.64],
    fogColor: 0xd86248,
    fogDensity: 0.0021,
    hemisphereSky: 0xffb88c,
    hemisphereGround: 0x3a2458,
    hemisphereIntensity: 1.92,
    sunColor: 0xffae66,
    sunIntensity: 3.05,
    toneMappingExposure: 0.98,
    oceanDeep: [0.05, 0.22, 0.34],
    oceanReflect: [0.95, 0.42, 0.44],
    oceanSun: [1.0, 0.78, 0.45],
    nightFactor: 0.0,
    dayFactor: 0.0,
  },
  dusk: {
    zenith: [0.06, 0.04, 0.20],
    midSky: [0.30, 0.10, 0.42],
    horizon: [0.64, 0.22, 0.46],
    below: [0.12, 0.06, 0.20],
    sunDir: [-0.55, 0.04, 0.82],
    sunGlowColor: [0.78, 0.26, 0.56],
    sunDiscColor: [0.95, 0.54, 0.60],
    fogColor: 0x6e3268,
    fogDensity: 0.0023,
    hemisphereSky: 0xb88cff,
    hemisphereGround: 0x281c4a,
    hemisphereIntensity: 1.48,
    sunColor: 0xe078a8,
    sunIntensity: 1.95,
    toneMappingExposure: 1.02,
    oceanDeep: [0.04, 0.12, 0.28],
    oceanReflect: [0.62, 0.22, 0.54],
    oceanSun: [0.85, 0.42, 0.62],
    nightFactor: 0.5,
    dayFactor: 0.0,
  },
  neon_night: {
    // Arcade blue-purple night sky (never pure #000000 so silhouettes & lanes stay clear)
    zenith: [0.025, 0.032, 0.15],
    midSky: [0.08, 0.055, 0.24],
    horizon: [0.22, 0.09, 0.35],
    below: [0.05, 0.035, 0.13],
    sunDir: [-0.55, -0.08, 0.82],
    sunGlowColor: [0.22, 0.08, 0.36],
    sunDiscColor: [0.34, 0.14, 0.48],
    fogColor: 0x2b1448,
    fogDensity: 0.0024,
    hemisphereSky: 0x7084ff,
    hemisphereGround: 0x221642,
    hemisphereIntensity: 1.08,
    sunColor: 0x8e9eff,
    sunIntensity: 0.98,
    toneMappingExposure: 1.06,
    oceanDeep: [0.02, 0.045, 0.16],
    oceanReflect: [0.28, 0.11, 0.44],
    oceanSun: [0.36, 0.22, 0.62],
    nightFactor: 1.0,
    dayFactor: 0.0,
  },
  pre_dawn: {
    // Deep petrol-blue pre-dawn sky (never pure #000000) with cool low early-morning mist
    zenith: [0.035, 0.075, 0.145],
    midSky: [0.065, 0.135, 0.215],
    horizon: [0.13, 0.22, 0.3],
    below: [0.05, 0.085, 0.135],
    sunDir: [0.68, -0.09, 0.72],
    sunGlowColor: [0.18, 0.24, 0.32],
    sunDiscColor: [0.24, 0.28, 0.36],
    fogColor: 0x1a3146,
    fogDensity: 0.00245,
    hemisphereSky: 0x5c8ab5,
    hemisphereGround: 0x1e2c3a,
    hemisphereIntensity: 1.18,
    sunColor: 0x8cb8e0,
    sunIntensity: 1.05,
    toneMappingExposure: 1.05,
    oceanDeep: [0.04, 0.08, 0.14],
    oceanReflect: [0.16, 0.24, 0.32],
    oceanSun: [0.6, 0.7, 0.8],
    nightFactor: 1.0,
    dayFactor: 0.0,
  },
  dawn_break: {
    // Lavender-gray clearing mist with a pale warm orange/salmon band on the horizon
    zenith: [0.1, 0.16, 0.32],
    midSky: [0.34, 0.34, 0.48],
    horizon: [0.88, 0.56, 0.44],
    below: [0.22, 0.2, 0.26],
    sunDir: [0.68, 0.02, 0.72],
    sunGlowColor: [0.96, 0.62, 0.42],
    sunDiscColor: [1.0, 0.8, 0.6],
    fogColor: 0x8e8da8,
    fogDensity: 0.00195,
    hemisphereSky: 0xc2b8d8,
    hemisphereGround: 0x423e4e,
    hemisphereIntensity: 1.52,
    sunColor: 0xffb68a,
    sunIntensity: 1.95,
    toneMappingExposure: 1.0,
    oceanDeep: [0.06, 0.12, 0.22],
    oceanReflect: [0.58, 0.46, 0.52],
    oceanSun: [0.92, 0.66, 0.52],
    nightFactor: 0.48,
    dayFactor: 0.22,
  },
  sunrise: {
    // Low warm solar disc on horizon (no blown-out bloom), cool-golden side light on silver-gray asphalt
    zenith: [0.16, 0.36, 0.66],
    midSky: [0.44, 0.58, 0.76],
    horizon: [0.96, 0.74, 0.5],
    below: [0.46, 0.48, 0.5],
    sunDir: [0.68, 0.15, 0.72],
    sunGlowColor: [0.96, 0.76, 0.48],
    sunDiscColor: [1.0, 0.9, 0.7],
    fogColor: 0xc8c0b8,
    fogDensity: 0.0014,
    hemisphereSky: 0xd6e2f2,
    hemisphereGround: 0x5c626a,
    hemisphereIntensity: 1.72,
    sunColor: 0xffd296,
    sunIntensity: 2.85,
    toneMappingExposure: 0.95,
    oceanDeep: [0.08, 0.24, 0.42],
    oceanReflect: [0.76, 0.72, 0.68],
    oceanSun: [1.0, 0.88, 0.68],
    nightFactor: 0.0,
    dayFactor: 0.85,
  },
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerpVec3Tuple(
  out: THREE.Vector3,
  a: [number, number, number],
  b: [number, number, number],
  t: number
): void {
  out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

export class TrackSystem {
  public static readonly TUNNEL_CEILING_HEIGHT = 9.5;

  public readonly config: TrackConfig;
  public readonly laps: number;
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly totalLength: number;
  public readonly ramps: RampDef[] = [];
  public readonly tollPlazas: TollPlazaDef[] = [];
  public readonly overheadStructures: OverheadStructureDef[] = [];
  public readonly worldGroup = new THREE.Group();

  private readonly samplesCount: number;
  private readonly samples: TrackSample[] = [];
  private readonly segmentRanges: SegmentRange[] = [];
  private readonly medianGaps: MedianGapRange[] = [];
  private readonly tunnelSpans: TunnelSpan[] = [];
  private readonly plazaSpans: PlazaSpan[] = [];
  private readonly hasAtmosphereOverrides: boolean;
  private skyDome: THREE.Mesh | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private oceanMesh: THREE.Mesh | null = null;
  private oceanMat: THREE.ShaderMaterial | null = null;
  private skyMat: THREE.ShaderMaterial | null = null;
  private startLightMats: THREE.MeshStandardMaterial[] = [];
  private emissiveTargets: EmissiveTarget[] = [];
  private streetlightPoolMat: THREE.MeshBasicMaterial | null = null;
  private urbanPoliceRedMat: THREE.MeshStandardMaterial | null = null;
  private urbanPoliceBlueMat: THREE.MeshStandardMaterial | null = null;
  private freewayBeaconMat: THREE.MeshStandardMaterial | null = null;
  private freewayTurbineRotors: THREE.Object3D[] = [];

  private readonly targetFogColor = new THREE.Color();
  private readonly targetSkyTint = new THREE.Color(0xffffff);
  private readonly currentSkyTint = new THREE.Color(0xffffff);
  private readonly tmpColorA = new THREE.Color();
  private readonly tmpColorB = new THREE.Color();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  constructor(trackOrId: TrackConfig | string = TRACKS[0]) {
    this.config = typeof trackOrId === 'string' ? getTrackById(trackOrId) : trackOrId;
    this.laps = this.config.laps;
    this.hasAtmosphereOverrides = this.config.segments.some(
      (s) => s.fogColor !== undefined || s.fogDensity !== undefined || s.skyTint !== undefined
    );

    const { curve, controlPoints } = this.buildCurveFromSegments(this.config);
    this.curve = curve;
    this.totalLength = this.curve.getLength();
    this.samplesCount = Math.max(600, Math.round(this.totalLength / 1.92));

    this.computeSegmentRanges(controlPoints);
    this.computeTunnelSpans();
    this.computePlazaSpans();
    this.precomputeSamples();
    this.defineMedianGaps();
    this.defineRamps();
  }

  private buildCurveFromSegments(config: TrackConfig): {
    curve: THREE.CatmullRomCurve3;
    controlPoints: THREE.Vector3[];
  } {
    const segs = config.segments;
    const pts: THREE.Vector3[] = [];
    const hasAllWaypoints = segs.every((seg) => Array.isArray(seg.waypoint) && seg.waypoint.length === 2);

    if (hasAllWaypoints) {
      for (const seg of segs) {
        const [x, z] = seg.waypoint!;
        pts.push(new THREE.Vector3(x, seg.startElevation, z));
      }
    } else {
      // Procedural closed-loop integration from segment length + curvature + startElevation
      let x = 0;
      let z = 0;
      let heading = 0; // 0 = +Z direction
      const rawPts: THREE.Vector3[] = [];
      for (const seg of segs) {
        rawPts.push(new THREE.Vector3(x, seg.startElevation, z));
        const subSteps = 8;
        const ds = seg.length / subSteps;
        for (let k = 0; k < subSteps; k++) {
          heading += seg.curvature * ds;
          x += Math.sin(heading) * ds;
          z += Math.cos(heading) * ds;
        }
      }
      // Distribute any residual closure error smoothly across waypoints so the loop closes cleanly
      const errX = x;
      const errZ = z;
      for (let i = 0; i < rawPts.length; i++) {
        const frac = i / rawPts.length;
        rawPts[i].x -= errX * frac;
        rawPts[i].z -= errZ * frac;
        pts.push(rawPts[i]);
      }
    }

    const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', config.splineTension);
    return { curve, controlPoints: pts };
  }

  private computeSegmentRanges(controlPoints: THREE.Vector3[]): void {
    const segs = this.config.segments;
    const n = segs.length;
    const probeCount = Math.max(1200, this.samplesCount * 2);
    const probePts: THREE.Vector3[] = [];
    for (let i = 0; i < probeCount; i++) {
      probePts.push(this.curve.getPointAt(i / probeCount));
    }

    const startArcs: number[] = [];
    for (let p = 0; p < n; p++) {
      const target = controlPoints[p];
      let bestI = 0;
      let bestDistSq = Infinity;
      for (let i = 0; i < probeCount; i++) {
        const dSq = probePts[i].distanceToSquared(target);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestI = i;
        }
      }
      startArcs.push((bestI / probeCount) * this.totalLength);
    }
    // Anchor segment 0 cleanly at s = 0
    startArcs[0] = 0;

    for (let p = 0; p < n; p++) {
      const startS = startArcs[p];
      const endS = p + 1 < n ? startArcs[p + 1] : this.totalLength;
      this.segmentRanges.push({
        index: p,
        startS,
        endS,
        length: Math.max(1, endS - startS),
        config: segs[p],
      });
    }
  }

  private computeTunnelSpans(): void {
    // Merge adjacent segments where hasTunnel or !allowHelicopter into contiguous spans
    for (const range of this.segmentRanges) {
      const isNoHeli = range.config.hasTunnel || !range.config.allowHelicopter || range.config.edgeType === 'tunnel_wall';
      if (!isNoHeli) continue;
      const phys = range.config.hasTunnel || range.config.edgeType === 'tunnel_wall';
      const prev = this.tunnelSpans[this.tunnelSpans.length - 1];
      if (prev && Math.abs(prev.endS - range.startS) < 0.5) {
        prev.endS = range.endS;
        prev.hasPhysicalTunnel = prev.hasPhysicalTunnel || phys;
      } else {
        this.tunnelSpans.push({
          startS: range.startS,
          endS: range.endS,
          hasPhysicalTunnel: phys,
        });
      }
    }
  }

  private computePlazaSpans(): void {
    for (const range of this.segmentRanges) {
      if (range.config.edgeType !== 'plaza') continue;
      const prev = this.plazaSpans[this.plazaSpans.length - 1];
      if (prev && Math.abs(prev.endS - range.startS) < 0.5) {
        prev.endS = range.endS;
      } else {
        this.plazaSpans.push({ startS: range.startS, endS: range.endS });
      }
    }
  }

  private findSegmentRangeAt(wrappedS: number): SegmentRange {
    const ranges = this.segmentRanges;
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = ranges[mid];
      if (wrappedS < r.startS) {
        hi = mid - 1;
      } else if (wrappedS >= r.endS && mid < ranges.length - 1) {
        lo = mid + 1;
      } else {
        return r;
      }
    }
    return ranges[ranges.length - 1];
  }

  private computeBlendedRoadWidthAt(wrappedS: number, range: SegmentRange): number {
    const curW = range.config.roadWidth;
    const n = this.segmentRanges.length;
    const blendHalf = Math.min(18, range.length * 0.25);

    const distFromStart = wrappedS - range.startS;
    if (distFromStart < blendHalf) {
      const prev = this.segmentRanges[(range.index - 1 + n) % n];
      if (Math.abs(prev.config.roadWidth - curW) > 1e-3) {
        const t = 0.5 + 0.5 * (distFromStart / blendHalf);
        const smooth = t * t * (3 - 2 * t);
        return prev.config.roadWidth + (curW - prev.config.roadWidth) * smooth;
      }
    }

    const distToEnd = range.endS - wrappedS;
    if (distToEnd < blendHalf) {
      const next = this.segmentRanges[(range.index + 1) % n];
      if (Math.abs(next.config.roadWidth - curW) > 1e-3) {
        const t = 0.5 * (1 - distToEnd / blendHalf);
        const smooth = t * t * (3 - 2 * t);
        return curW + (next.config.roadWidth - curW) * smooth;
      }
    }

    return curW;
  }

  private getSidewalkWidthForSeg(seg: TrackSegmentConfig): number {
    if (
      seg.hasTunnel ||
      seg.edgeType === 'tunnel_wall' ||
      seg.edgeType === 'guardrail' ||
      seg.edgeType === 'bridge'
    ) {
      return 1.1;
    }
    return this.config.sidewalkWidth;
  }

  private computeBlendedSidewalkWidthAt(wrappedS: number, range: SegmentRange): number {
    const curW = this.getSidewalkWidthForSeg(range.config);
    const n = this.segmentRanges.length;
    const blendHalf = Math.min(14, range.length * 0.22);

    const distFromStart = wrappedS - range.startS;
    if (distFromStart < blendHalf) {
      const prev = this.segmentRanges[(range.index - 1 + n) % n];
      const prevW = this.getSidewalkWidthForSeg(prev.config);
      if (Math.abs(prevW - curW) > 1e-3) {
        const t = 0.5 + 0.5 * (distFromStart / blendHalf);
        const smooth = t * t * (3 - 2 * t);
        return prevW + (curW - prevW) * smooth;
      }
    }

    const distToEnd = range.endS - wrappedS;
    if (distToEnd < blendHalf) {
      const next = this.segmentRanges[(range.index + 1) % n];
      const nextW = this.getSidewalkWidthForSeg(next.config);
      if (Math.abs(nextW - curW) > 1e-3) {
        const t = 0.5 * (1 - distToEnd / blendHalf);
        const smooth = t * t * (3 - 2 * t);
        return curW + (nextW - curW) * smooth;
      }
    }

    return curW;
  }

  private computePlazaFactorAt(wrappedS: number, range: SegmentRange): number {
    if (range.config.edgeType !== 'plaza') return 0;
    const span = this.plazaSpans.find((sp) => wrappedS >= sp.startS - 0.5 && wrappedS <= sp.endS + 0.5);
    const startS = span ? span.startS : range.startS;
    const len = Math.max(1, span ? span.endS - span.startS : range.length);
    const t = Math.max(0, Math.min(1, (wrappedS - startS) / len));
    const ramp = Math.min(0.26, 65 / len);
    if (t < ramp) {
      const u = t / ramp;
      return u * u * (3 - 2 * u);
    }
    if (t > 1 - ramp) {
      const u = (1 - t) / ramp;
      return u * u * (3 - 2 * u);
    }
    return 1;
  }

  private precomputeSamples(): void {
    const worldUp = new THREE.Vector3(0, 1, 0);
    const ds = this.totalLength / this.samplesCount;

    for (let i = 0; i < this.samplesCount; i++) {
      const u = i / this.samplesCount;
      const s = u * this.totalLength;
      const pos = this.curve.getPointAt(u);
      const tangent = this.curve.getTangentAt(u).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

      const uNext = ((i + 1) / this.samplesCount) % 1;
      const tNext = this.curve.getTangentAt(uNext).normalize();
      const dTangent = tNext.clone().sub(tangent);
      const curvature = dTangent.dot(right) / ds;
      const slopeAngle = Math.asin(Math.max(-0.8, Math.min(0.8, tangent.y)));

      const segRange = this.findSegmentRangeAt(s);
      const segCfg = segRange.config;
      const baseRoadWidth = this.computeBlendedRoadWidthAt(s, segRange);
      const plazaFactor = this.computePlazaFactorAt(s, segRange);
      // On 'plaza' segments, widen both the central median and outer road edges proportionally so lanes remain constant
      const extraPlazaMedian = plazaFactor * Math.min(7.2, baseRoadWidth * 0.22);
      const roadWidth = baseRoadWidth + extraPlazaMedian * 2;
      const roadHalfWidth = roadWidth * 0.5;
      const hasMed = segCfg.hasMedian || segCfg.edgeType === 'plaza';
      const medianHalfWidth = hasMed ? this.config.medianHalfWidth + extraPlazaMedian : 0;
      const sidewalkWidth = this.computeBlendedSidewalkWidthAt(s, segRange);

      this.samples.push({
        pos,
        tangent,
        right,
        up,
        curvature,
        slopeAngle,
        roadWidth,
        roadHalfWidth,
        medianHalfWidth,
        sidewalkWidth,
        hasMedian: hasMed,
        edgeType: segCfg.edgeType,
        allowHelicopter: segCfg.allowHelicopter,
        allowRamps: segCfg.allowRamps,
        hasTunnel: segCfg.hasTunnel || segCfg.edgeType === 'tunnel_wall',
        plazaFactor,
        segmentIndex: segRange.index,
      });
    }
  }

  private defineMedianGaps(): void {
    // Read all median crossing openings exclusively from segment configs in TRACKS
    for (const range of this.segmentRanges) {
      if (!range.config.hasMedian) continue;
      for (const opening of range.config.medianOpenings) {
        const center = this.wrapS(range.startS + opening.offsetMeters);
        this.medianGaps.push({
          center,
          halfWidth: opening.widthMeters * 0.5,
        });
      }
    }
  }

  private signedWrapDelta(a: number, b: number): number {
    let d = a - b;
    const half = this.totalLength * 0.5;
    if (d > half) d -= this.totalLength;
    if (d < -half) d += this.totalLength;
    return d;
  }

  public getSegmentAt(s: number): TrackSegmentConfig {
    return this.findSegmentRangeAt(this.wrapS(s)).config;
  }

  public queryTunnelAt(s: number, lookahead = 60): TunnelQuery {
    const wrapped = this.wrapS(s);
    const seg = this.findSegmentRangeAt(wrapped).config;
    const inPhysical = seg.hasTunnel || seg.edgeType === 'tunnel_wall';
    const allowHeli = seg.allowHelicopter && !inPhysical;

    if (this.tunnelSpans.length === 0) {
      return {
        inTunnel: inPhysical,
        allowHelicopter: allowHeli,
        distToEntrance: Infinity,
        entranceS: 0,
        distToExit: Infinity,
        exitS: 0,
        ceilingHeight: TrackSystem.TUNNEL_CEILING_HEIGHT,
      };
    }

    let distToEntrance = Infinity;
    let entranceS = 0;
    let distToExit = Infinity;
    let exitS = 0;

    for (const span of this.tunnelSpans) {
      if (wrapped >= span.startS && wrapped <= span.endS) {
        distToEntrance = 0;
        entranceS = span.startS;
        distToExit = Math.max(0, span.endS - wrapped);
        exitS = span.endS;
        return {
          inTunnel: true,
          allowHelicopter: false,
          distToEntrance,
          entranceS,
          distToExit,
          exitS,
          ceilingHeight: TrackSystem.TUNNEL_CEILING_HEIGHT,
        };
      }
      let ahead = span.startS - wrapped;
      if (ahead < 0) ahead += this.totalLength;
      if (ahead > 0 && ahead <= lookahead && ahead < distToEntrance) {
        distToEntrance = ahead;
        entranceS = span.startS;
        let aheadExit = span.endS - wrapped;
        if (aheadExit < 0) aheadExit += this.totalLength;
        distToExit = aheadExit;
        exitS = span.endS;
      }
    }

    return {
      inTunnel: inPhysical,
      allowHelicopter: allowHeli,
      distToEntrance,
      entranceS,
      distToExit,
      exitS,
      ceilingHeight: TrackSystem.TUNNEL_CEILING_HEIGHT,
    };
  }

  public updateAtmosphere(dt: number, s: number, scene: THREE.Scene): void {
    if (!this.hasAtmosphereOverrides) return;
    const seg = this.getSegmentAt(s);
    const baseFog = this.config.theme.fog;
    const targetFogHex = seg.fogColor ?? baseFog.color;
    const targetFogDensity = seg.fogDensity ?? baseFog.density;
    const targetSkyHex = seg.skyTint ?? 0xffffff;

    this.targetFogColor.setHex(targetFogHex);
    this.targetSkyTint.setHex(targetSkyHex);

    const alpha = Math.min(1, Math.max(0.01, dt * 1.8));
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.lerp(this.targetFogColor, alpha);
      scene.fog.density += (targetFogDensity - scene.fog.density) * alpha;
      if (this.oceanMat) {
        (this.oceanMat.uniforms.uFogColor.value as THREE.Color).copy(scene.fog.color);
        this.oceanMat.uniforms.uFogDensity.value = scene.fog.density;
      }
    }
    if (this.skyMat) {
      this.currentSkyTint.lerp(this.targetSkyTint, alpha);
      const uTint = this.skyMat.uniforms.uSkyTint.value as THREE.Vector3;
      uTint.set(this.currentSkyTint.r, this.currentSkyTint.g, this.currentSkyTint.b);
    }
  }

  public isMedianGap(s: number): boolean {
    const w = this.wrapS(s);
    const seg = this.findSegmentRangeAt(w).config;
    if (seg.edgeType === 'plaza') return false;
    if (!seg.hasMedian) return true;
    for (const g of this.medianGaps) {
      if (Math.abs(this.signedWrapDelta(w, g.center)) <= g.halfWidth) return true;
    }
    return false;
  }

  private defineRamps(): void {
    // Density-based semi-truck stunt ramp placement (spacing in meters, filtered by segment.allowRamps && !hasTunnel)
    const cfg = this.config.spawning.rampTrucks;
    const maxS = this.totalLength - cfg.endMarginMeters;
    const spacing = Math.max(80, cfg.spacingMeters);

    for (let s = cfg.startOffsetMeters; s <= maxS; s += spacing) {
      const seg = this.getSegmentAt(s);
      if (!seg.allowRamps || seg.hasTunnel || seg.edgeType === 'tunnel_wall') continue;
      this.ramps.push({
        s,
        lateral: this.normalizedToLateral(s, cfg.lateralNorm),
        lateralNorm: cfg.lateralNorm,
        width: cfg.width,
        length: cfg.length,
        height: cfg.height,
      });
    }
  }

  public wrapS(s: number): number {
    let w = s % this.totalLength;
    if (w < 0) w += this.totalLength;
    return w;
  }

  public getRoadWidthAt(s: number): number {
    const wrapped = this.wrapS(s);
    const f = (wrapped / this.totalLength) * this.samplesCount;
    const i0 = Math.floor(f) % this.samplesCount;
    const i1 = (i0 + 1) % this.samplesCount;
    const alpha = f - Math.floor(f);
    return this.samples[i0].roadWidth + (this.samples[i1].roadWidth - this.samples[i0].roadWidth) * alpha;
  }

  public getRoadHalfWidthAt(s: number): number {
    return this.getRoadWidthAt(s) * 0.5;
  }

  public getMedianHalfWidthAt(s: number): number {
    const wrapped = this.wrapS(s);
    const f = (wrapped / this.totalLength) * this.samplesCount;
    const i0 = Math.floor(f) % this.samplesCount;
    const i1 = (i0 + 1) % this.samplesCount;
    const alpha = f - Math.floor(f);
    return (
      this.samples[i0].medianHalfWidth +
      (this.samples[i1].medianHalfWidth - this.samples[i0].medianHalfWidth) * alpha
    );
  }

  public getCarriagewayCenterAt(s: number): number {
    const roadHalfW = this.getRoadHalfWidthAt(s);
    const medianHalfW = this.getMedianHalfWidthAt(s);
    return (roadHalfW + medianHalfW) * 0.5;
  }

  public normalizedToLateral(s: number, lateralNorm: number): number {
    return lateralNorm * this.getRoadHalfWidthAt(s);
  }

  public lateralToNormalized(s: number, lateralMeters: number): number {
    const halfW = Math.max(1, this.getRoadHalfWidthAt(s));
    return lateralMeters / halfW;
  }

  public sample(s: number, out?: TrackSample): TrackSample {
    const wrapped = this.wrapS(s);
    const f = (wrapped / this.totalLength) * this.samplesCount;
    const i0 = Math.floor(f) % this.samplesCount;
    const i1 = (i0 + 1) % this.samplesCount;
    const alpha = f - Math.floor(f);

    const a = this.samples[i0];
    const b = this.samples[i1];

    const res: TrackSample = out ?? {
      pos: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
      curvature: 0,
      slopeAngle: 0,
      roadWidth: a.roadWidth,
      roadHalfWidth: a.roadHalfWidth,
      medianHalfWidth: a.medianHalfWidth,
      sidewalkWidth: a.sidewalkWidth,
      hasMedian: a.hasMedian,
      edgeType: a.edgeType,
      allowHelicopter: a.allowHelicopter,
      allowRamps: a.allowRamps,
      hasTunnel: a.hasTunnel,
      plazaFactor: a.plazaFactor,
      segmentIndex: a.segmentIndex,
    };

    res.pos.lerpVectors(a.pos, b.pos, alpha);
    res.tangent.lerpVectors(a.tangent, b.tangent, alpha).normalize();
    res.right.lerpVectors(a.right, b.right, alpha).normalize();
    res.up.lerpVectors(a.up, b.up, alpha).normalize();
    res.curvature = a.curvature + (b.curvature - a.curvature) * alpha;
    res.slopeAngle = a.slopeAngle + (b.slopeAngle - a.slopeAngle) * alpha;
    res.roadWidth = a.roadWidth + (b.roadWidth - a.roadWidth) * alpha;
    res.roadHalfWidth = res.roadWidth * 0.5;
    res.medianHalfWidth = a.medianHalfWidth + (b.medianHalfWidth - a.medianHalfWidth) * alpha;
    res.sidewalkWidth = a.sidewalkWidth + (b.sidewalkWidth - a.sidewalkWidth) * alpha;
    res.hasMedian = a.hasMedian;
    res.edgeType = a.edgeType;
    res.allowHelicopter = a.allowHelicopter;
    res.allowRamps = a.allowRamps;
    res.hasTunnel = a.hasTunnel;
    res.plazaFactor = a.plazaFactor + (b.plazaFactor - a.plazaFactor) * alpha;
    res.segmentIndex = a.segmentIndex;
    return res;
  }

  public buildEnvironment(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    asphaltTex: THREE.Texture,
    buildingTex: THREE.Texture,
    palmModel: THREE.Group,
    rampTruckModel: THREE.Group,
    policeModel?: THREE.Group
  ): void {
    // 1. Sky Dome + PMREM Environment Map driven by TrackConfig.theme
    this.skyDome = this.createThemeSky(true);
    scene.add(this.skyDome);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyEnvScene = new THREE.Scene();
    const envSkyMesh = this.createThemeSky(false);
    skyEnvScene.add(envSkyMesh);
    this.envRenderTarget = pmrem.fromScene(skyEnvScene, 0.04);
    scene.environment = this.envRenderTarget.texture;
    envSkyMesh.geometry.dispose();
    (envSkyMesh.material as THREE.Material).dispose();
    pmrem.dispose();

    const isRural = this.config.theme.sceneryStyle === 'rural_countryside';
    const isFreeway = this.config.theme.sceneryStyle === 'freeway';

    // 2. Ground plane: Ocean & Beach Ground (coastal_orla), Rural Fields Ground (rural_countryside), OR Freeway Ground (freeway)
    if (isRural) {
      this.buildRuralGround();
    } else if (isFreeway) {
      this.buildFreewayGround();
    } else {
      this.buildOceanAndGround();
    }

    // 3. Road Ribbon + Rideable Sidewalk/Shoulder + Optional Outer Neon Guardrails (per-segment roadWidth)
    this.buildRoadGeometry(asphaltTex);

    // 3b. Physical & Visual Central Median (Canteiro Central OR Concrete Jersey Barrier)
    this.buildCentralMedian(palmModel);

    // 3c. Stage 2 Modular Structures (early-exit with 0 draw calls if no segment uses them)
    this.buildViaductGuardrailsAndPillars();
    this.buildTunnels();
    this.buildPlazaLandmarks(palmModel);
    this.buildUrbanBuildings(policeModel);

    // 4. Semi-Truck Car-Carrier Stunt Ramps (density-based, filtered by allowRamps)
    this.buildRamps(rampTruckModel);

    // 5. Start/Finish Arch ("JUNIORS MOTO RACING") + Checkpoint Arches + Starting Grid
    this.buildArches();

    // 6-8. Track-specific roadside & background scenery
    if (isRural) {
      this.buildRuralFieldsScenery();
      this.buildRuralFarmScenery();
    } else if (isFreeway) {
      this.buildFreewayGuardrailsAndFence();
      this.buildFreewayLightingAndCatsEyes();
      this.buildFreewayTollPlaza();
      this.buildFreewayServiceStations();
      this.buildFreewayGantries();
      this.buildFreewayRoadsideAndHorizon();
    } else {
      // Streetlights lining the outer sidewalk edge (density-based)
      this.buildStreetlights();

      // Instanced Palm Trees (density-based) outside the rideable sidewalk
      this.buildPalmTrees(palmModel);

      // Coastal City Skyline (density-based)
      this.buildCitySkyline(buildingTex);
    }

    // Optional distant horizon silhouette (e.g. low-poly serra/hills)
    if (this.config.theme.horizon === 'hills') {
      this.buildHorizonHills();
    }

    scene.add(this.worldGroup);
  }

  private registerEmissive(
    mat: THREE.MeshStandardMaterial,
    nightMult: number,
    keepLitInDay = false
  ): void {
    this.emissiveTargets.push({
      mat,
      base: mat.emissiveIntensity,
      nightMult,
      keepLitInDay,
    });
  }

  public updateSkyCenter(pos: THREE.Vector3): void {
    if (this.skyDome) {
      this.skyDome.position.set(pos.x, 0, pos.z);
    }
  }

  public updateTimeOfDay(
    lapProgress: number,
    scene: THREE.Scene,
    hemiLight: THREE.HemisphereLight,
    sunLight: THREE.DirectionalLight,
    renderer: THREE.WebGLRenderer
  ): {
    phase: TimeOfDayPreset;
    blend: number;
    nightFactor: number;
    dayFactor: number;
    sunDir: [number, number, number];
  } {
    const tod = this.config.timeOfDay;
    if (tod.mode === 'fixed') {
      const preset = tod.preset;
      const p = TIME_OF_DAY_PALETTES[preset];
      if (preset === 'sunset') {
        return {
          phase: 'sunset',
          blend: 0,
          nightFactor: p.nightFactor,
          dayFactor: p.dayFactor,
          sunDir: p.sunDir,
        };
      }
      this.applyTimeOfDayBlended(p, p, 0, p.nightFactor, p.dayFactor, scene, hemiLight, sunLight, renderer);
      return {
        phase: preset,
        blend: p.dayFactor > 0.5 ? 0 : p.nightFactor > 0.75 ? 2 : 1,
        nightFactor: p.nightFactor,
        dayFactor: p.dayFactor,
        sunDir: p.sunDir,
      };
    }

    // Continuous smooth progression across the 3 laps (zero abrupt jump at finish line):
    // Lap 1 (0..1): presets[0] -> begins easing into presets[1] near end of lap 1
    // Lap 2 (1..2): presets[1] -> eases into presets[2] toward end of lap 2
    // Lap 3 (2..3): presets[2]
    const presets: TimeOfDayPreset[] =
      tod.lapPresets && tod.lapPresets.length >= 3
        ? tod.lapPresets
        : ['sunset', 'dusk', 'neon_night'];

    const mix1 = smoothstep(0.32, 1.18, lapProgress);
    const mix2 = smoothstep(1.38, 2.18, lapProgress);
    const blend = mix1 + mix2; // 0 .. 2

    const p0 = TIME_OF_DAY_PALETTES[presets[0]];
    const p1 = TIME_OF_DAY_PALETTES[presets[1]];
    const p2 = TIME_OF_DAY_PALETTES[presets[2]];

    const a = blend <= 1 ? p0 : p1;
    const b = blend <= 1 ? p1 : p2;
    const t = blend <= 1 ? blend : blend - 1;

    const nightFactor = a.nightFactor + (b.nightFactor - a.nightFactor) * t;
    const dayFactor = a.dayFactor + (b.dayFactor - a.dayFactor) * t;
    const sunDir: [number, number, number] = [
      a.sunDir[0] + (b.sunDir[0] - a.sunDir[0]) * t,
      a.sunDir[1] + (b.sunDir[1] - a.sunDir[1]) * t,
      a.sunDir[2] + (b.sunDir[2] - a.sunDir[2]) * t,
    ];

    this.applyTimeOfDayBlended(a, b, t, nightFactor, dayFactor, scene, hemiLight, sunLight, renderer);

    const phase: TimeOfDayPreset =
      blend < 0.55 ? presets[0] : blend < 1.45 ? presets[1] : presets[2];
    return { phase, blend, nightFactor, dayFactor, sunDir };
  }

  private applyTimeOfDayBlended(
    a: TimeOfDayPalette,
    b: TimeOfDayPalette,
    t: number,
    nightFactor: number,
    dayFactor: number,
    scene: THREE.Scene,
    hemiLight: THREE.HemisphereLight,
    sunLight: THREE.DirectionalLight,
    renderer: THREE.WebGLRenderer
  ): void {
    const clampedT = Math.max(0, Math.min(1, t));

    if (this.skyMat) {
      const u = this.skyMat.uniforms;
      lerpVec3Tuple(u.uZenith.value as THREE.Vector3, a.zenith, b.zenith, clampedT);
      lerpVec3Tuple(u.uMidSky.value as THREE.Vector3, a.midSky, b.midSky, clampedT);
      lerpVec3Tuple(u.uHorizon.value as THREE.Vector3, a.horizon, b.horizon, clampedT);
      lerpVec3Tuple(u.uBelow.value as THREE.Vector3, a.below, b.below, clampedT);
      lerpVec3Tuple(this.tmpVecA, a.sunDir, b.sunDir, clampedT);
      (u.uSunDir.value as THREE.Vector3).copy(this.tmpVecA).normalize();
      lerpVec3Tuple(u.uSunGlowColor.value as THREE.Vector3, a.sunGlowColor, b.sunGlowColor, clampedT);
      lerpVec3Tuple(u.uSunDiscColor.value as THREE.Vector3, a.sunDiscColor, b.sunDiscColor, clampedT);
    }

    if (scene.fog instanceof THREE.FogExp2) {
      this.tmpColorA.setHex(a.fogColor);
      this.tmpColorB.setHex(b.fogColor);
      scene.fog.color.copy(this.tmpColorA).lerp(this.tmpColorB, clampedT);
      scene.fog.density = a.fogDensity + (b.fogDensity - a.fogDensity) * clampedT;
    }

    if (this.oceanMat) {
      const ou = this.oceanMat.uniforms;
      lerpVec3Tuple(ou.uDeepColor.value as THREE.Vector3, a.oceanDeep, b.oceanDeep, clampedT);
      lerpVec3Tuple(ou.uSkyRefl.value as THREE.Vector3, a.oceanReflect, b.oceanReflect, clampedT);
      lerpVec3Tuple(ou.uSunColor.value as THREE.Vector3, a.oceanSun, b.oceanSun, clampedT);
      lerpVec3Tuple(this.tmpVecB, a.sunDir, b.sunDir, clampedT);
      (ou.uSunDir.value as THREE.Vector3).copy(this.tmpVecB).normalize();
      if (scene.fog instanceof THREE.FogExp2) {
        (ou.uFogColor.value as THREE.Color).copy(scene.fog.color);
        ou.uFogDensity.value = scene.fog.density;
      }
    }

    this.tmpColorA.setHex(a.hemisphereSky);
    this.tmpColorB.setHex(b.hemisphereSky);
    hemiLight.color.copy(this.tmpColorA).lerp(this.tmpColorB, clampedT);

    this.tmpColorA.setHex(a.hemisphereGround);
    this.tmpColorB.setHex(b.hemisphereGround);
    hemiLight.groundColor.copy(this.tmpColorA).lerp(this.tmpColorB, clampedT);
    hemiLight.intensity = a.hemisphereIntensity + (b.hemisphereIntensity - a.hemisphereIntensity) * clampedT;

    this.tmpColorA.setHex(a.sunColor);
    this.tmpColorB.setHex(b.sunColor);
    sunLight.color.copy(this.tmpColorA).lerp(this.tmpColorB, clampedT);
    sunLight.intensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * clampedT;

    renderer.toneMappingExposure =
      a.toneMappingExposure + (b.toneMappingExposure - a.toneMappingExposure) * clampedT;

    const clampedDay = Math.max(0, Math.min(1, dayFactor));
    const dayScale = 1 - clampedDay * 0.86;
    for (const target of this.emissiveTargets) {
      const nightScale = 1 + (target.nightMult - 1) * nightFactor;
      const effDayScale = target.keepLitInDay ? 1 - clampedDay * 0.35 : dayScale;
      target.mat.emissiveIntensity = target.base * nightScale * effDayScale;
    }

    if (this.streetlightPoolMat) {
      const poolMix =
        Math.max(0, Math.min(1, (nightFactor - 0.06) / 0.94)) * (1 - clampedDay);
      this.streetlightPoolMat.opacity = poolMix * 0.30;
    }
  }

  public dispose(scene: THREE.Scene): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();

    const disposeMaterial = (mat: THREE.Material) => {
      if (disposedMats.has(mat) || mat.userData?.sharedTemplate) return;
      disposedMats.add(mat);
      const std = mat as THREE.MeshStandardMaterial;
      if (std.map && !std.map.userData?.sharedTemplate && !disposedTexs.has(std.map)) {
        disposedTexs.add(std.map);
        std.map.dispose();
      }
      if (std.emissiveMap && !std.emissiveMap.userData?.sharedTemplate && !disposedTexs.has(std.emissiveMap)) {
        disposedTexs.add(std.emissiveMap);
        std.emissiveMap.dispose();
      }
      mat.dispose();
    };

    const disposeObject = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
        if (obj instanceof THREE.Mesh) {
          const geo = obj.geometry;
          if (geo && !geo.userData?.sharedTemplate && !disposedGeos.has(geo)) {
            disposedGeos.add(geo);
            geo.dispose();
          }
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) disposeMaterial(m);
          } else if (obj.material) {
            disposeMaterial(obj.material);
          }
        }
      });
    };

    if (this.worldGroup.parent) {
      this.worldGroup.parent.remove(this.worldGroup);
    }
    disposeObject(this.worldGroup);
    this.worldGroup.clear();

    if (this.skyDome) {
      if (this.skyDome.parent) this.skyDome.parent.remove(this.skyDome);
      disposeObject(this.skyDome);
      this.skyDome = null;
    }

    if (this.envRenderTarget) {
      if (scene.environment === this.envRenderTarget.texture) {
        scene.environment = null;
      }
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    this.oceanMesh = null;
    this.oceanMat = null;
    this.skyMat = null;
    this.startLightMats = [];
    this.emissiveTargets = [];
    this.streetlightPoolMat = null;
    this.urbanPoliceRedMat = null;
    this.urbanPoliceBlueMat = null;
    this.freewayBeaconMat = null;
    this.freewayTurbineRotors = [];
    this.tollPlazas.length = 0;
    this.overheadStructures.length = 0;
  }

  public update(elapsedTime: number): void {
    if (this.oceanMat) {
      this.oceanMat.uniforms.uTime.value = elapsedTime;
    }
    if (this.urbanPoliceRedMat && this.urbanPoliceBlueMat) {
      const flash = Math.floor(elapsedTime * 11) % 2 === 0;
      this.urbanPoliceRedMat.emissiveIntensity = flash ? 2.4 : 0.3;
      this.urbanPoliceBlueMat.emissiveIntensity = flash ? 0.3 : 2.4;
    }
    if (this.freewayBeaconMat) {
      const blink = Math.sin(elapsedTime * 2.8) > 0.38;
      this.freewayBeaconMat.emissiveIntensity = blink ? 2.2 : 0.25;
    }
    if (this.freewayTurbineRotors.length > 0) {
      for (let i = 0; i < this.freewayTurbineRotors.length; i++) {
        this.freewayTurbineRotors[i].rotation.z = elapsedTime * 0.52 + i * 1.1;
      }
    }
  }

  private createThemeSky(bindPrimary = false): THREE.Mesh {
    const sky = this.config.theme.sky;
    const geo = new THREE.SphereGeometry(1600, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(...sky.sunDir).normalize() },
        uZenith: { value: new THREE.Vector3(...sky.zenith) },
        uMidSky: { value: new THREE.Vector3(...sky.midSky) },
        uHorizon: { value: new THREE.Vector3(...sky.horizon) },
        uBelow: { value: new THREE.Vector3(...sky.below) },
        uSunGlowColor: { value: new THREE.Vector3(...sky.sunGlowColor) },
        uSunDiscColor: { value: new THREE.Vector3(...sky.sunDiscColor) },
        uSkyTint: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec3 uBelow;
        uniform vec3 uSunGlowColor;
        uniform vec3 uSunDiscColor;
        uniform vec3 uSkyTint;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, -0.2, 1.0);

          vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.30, max(h, 0.0)));
          col = mix(col, uZenith, smoothstep(0.24, 0.80, max(h, 0.0)));
          if (h < 0.0) {
            col = mix(uHorizon, uBelow, smoothstep(0.0, -0.18, h));
          }

          float sunDot = max(dot(dir, uSunDir), 0.0);
          float sunGlow = pow(sunDot, 16.0) * 0.32 + pow(sunDot, 180.0) * 0.55;
          float sunDisc = smoothstep(0.9986, 0.9994, sunDot);
          col += uSunGlowColor * sunGlow;
          col = mix(col, uSunDiscColor, sunDisc);
          col *= uSkyTint;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    if (bindPrimary) {
      this.skyMat = mat;
    }
    return new THREE.Mesh(geo, mat);
  }

  private buildOceanAndGround(): void {
    const theme = this.config.theme;
    const g = theme.ground;

    // Shimmering tropical ocean (scales cleanly for larger multi-sector circuits)
    const oceanSize = Math.max(3400, g.sandRadius * 6);
    const oceanGeo = new THREE.PlaneGeometry(oceanSize, oceanSize, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);

    this.oceanMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(...theme.sky.sunDir).normalize() },
        uFogColor: { value: new THREE.Color(theme.fog.color) },
        uFogDensity: { value: theme.fog.density },
        uDeepColor: { value: new THREE.Vector3(...g.oceanColorDeep) },
        uSkyRefl: { value: new THREE.Vector3(...g.oceanColorReflect) },
        uSunColor: { value: new THREE.Vector3(...g.oceanSunColor) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform vec3 uDeepColor;
        uniform vec3 uSkyRefl;
        uniform vec3 uSunColor;
        varying vec3 vWorldPos;
        void main() {
          vec2 p = vWorldPos.xz * 0.04;
          float wave = sin(p.x * 1.7 + uTime * 1.3) * 0.5 + cos(p.y * 2.1 - uTime * 1.1) * 0.5;
          float wave2 = sin(p.x * 3.5 - p.y * 2.8 + uTime * 2.1) * 0.25;
          vec3 n = normalize(vec3((wave + wave2) * 0.12, 1.0, (wave - wave2) * 0.12));

          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);

          vec3 col = mix(uDeepColor, uSkyRefl, clamp(fresnel * 0.85 + 0.12, 0.0, 1.0));

          vec3 refl = reflect(-uSunDir, n);
          float spec = pow(max(dot(viewDir, refl), 0.0), 48.0);
          col += uSunColor * spec * 1.6;

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-dist * dist * uFogDensity * uFogDensity);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    this.oceanMesh.position.set(g.oceanPos[0], g.oceanPos[1], g.oceanPos[2]);
    this.worldGroup.add(this.oceanMesh);

    // Coastal island / golden beach landmass under the circuit
    const sandGeo = new THREE.CircleGeometry(g.sandRadius, 48);
    sandGeo.rotateX(-Math.PI / 2);
    const sandMat = new THREE.MeshStandardMaterial({
      color: g.sandColor,
      roughness: 0.92,
      metalness: 0.0,
    });
    const sand = new THREE.Mesh(sandGeo, sandMat);
    sand.position.set(g.sandPos[0], g.sandPos[1], g.sandPos[2]);
    sand.receiveShadow = true;
    this.worldGroup.add(sand);
  }

  private buildMarkedAsphaltTexture(baseTex: THREE.Texture): THREE.CanvasTexture {
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const isRuralHighway = this.config.theme.roadMaterials.asphaltStyle === 'rural_highway';
    const isFreewayHighway = this.config.theme.roadMaterials.asphaltStyle === 'freeway_highway';
    const img = baseTex.image as HTMLImageElement | HTMLCanvasElement | undefined;

    if (isFreewayHighway) {
      // Lighter worn silver-gray expressway asphalt (catches cool-golden sunrise light cleanly)
      if (img) {
        ctx.drawImage(img, 0, 0, size, size);
        ctx.fillStyle = 'rgba(134, 140, 148, 0.62)';
        ctx.fillRect(0, 0, size, size);
      } else {
        ctx.fillStyle = '#7c828a';
        ctx.fillRect(0, 0, size, size);
      }

      // Subtle darker worn tire tracks along the 3 lanes on each carriageway
      const laneCenters = [
        size * 0.105,
        size * 0.245,
        size * 0.385,
        size * 0.615,
        size * 0.755,
        size * 0.895,
      ];
      for (const lx of laneCenters) {
        const g = ctx.createLinearGradient(lx - 34, 0, lx + 34, 0);
        g.addColorStop(0, 'rgba(68, 72, 80, 0)');
        g.addColorStop(0.5, 'rgba(62, 66, 74, 0.22)');
        g.addColorStop(1, 'rgba(68, 72, 80, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(lx - 34, 0, 68, size);
      }

      // Subtle concrete/asphalt expansion joints and minor aggregate wear
      ctx.strokeStyle = 'rgba(58, 62, 70, 0.22)';
      ctx.lineWidth = 2;
      for (let y = 128; y < size; y += 256) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(size, y);
        ctx.stroke();
      }

      // Crisp continuous white outer shoulder edge lines
      ctx.fillStyle = 'rgba(244, 246, 250, 0.92)';
      ctx.fillRect(14, 0, 12, size);
      ctx.fillRect(size - 26, 0, 12, size);

      // Continuous yellow inner edge lines flanking the concrete New Jersey barrier
      const refHalfWidth = (this.config.segments[0]?.roadWidth ?? 36.0) * 0.5;
      const medianFrac = this.config.medianHalfWidth / Math.max(1, refHalfWidth);
      const innerLeftX = size * (0.5 - medianFrac * 0.5) - 12;
      const innerRightX = size * (0.5 + medianFrac * 0.5) + 3;
      ctx.fillStyle = 'rgba(242, 198, 56, 0.92)';
      ctx.fillRect(innerLeftX, 0, 9, size);
      ctx.fillRect(innerRightX, 0, 9, size);

      // 2 crisp dashed white lane dividers per carriageway (3 expressway lanes each side)
      const leftMin = 26;
      const leftMax = innerLeftX - 4;
      const rightMin = innerRightX + 12;
      const rightMax = size - 26;
      const leftSpan = leftMax - leftMin;
      const rightSpan = rightMax - rightMin;
      const dividerXs = [
        leftMin + leftSpan * (1 / 3),
        leftMin + leftSpan * (2 / 3),
        rightMin + rightSpan * (1 / 3),
        rightMin + rightSpan * (2 / 3),
      ];
      ctx.fillStyle = 'rgba(240, 244, 248, 0.86)';
      for (const dx of dividerXs) {
        for (let y = 32; y < size; y += 160) {
          ctx.fillRect(dx - 4, y, 8, 78);
        }
      }
    } else if (isRuralHighway) {
      // Medium-gray slightly worn rural highway asphalt (NO pink neon, double/dashed yellow center)
      if (img) {
        ctx.drawImage(img, 0, 0, size, size);
        ctx.fillStyle = 'rgba(116, 120, 126, 0.56)';
        ctx.fillRect(0, 0, size, size);
      } else {
        ctx.fillStyle = '#6c7078';
        ctx.fillRect(0, 0, size, size);
      }

      // Subtle weathered tire tracks & sun-baked aggregate wear along lanes
      const trackCenters = [size * 0.22, size * 0.36, size * 0.64, size * 0.78];
      for (const tx of trackCenters) {
        const g = ctx.createLinearGradient(tx - 44, 0, tx + 44, 0);
        g.addColorStop(0, 'rgba(72, 75, 82, 0)');
        g.addColorStop(0.5, 'rgba(64, 67, 74, 0.24)');
        g.addColorStop(1, 'rgba(72, 75, 82, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(tx - 44, 0, 88, size);
      }

      // Subtle tar patches & dusty shoulder edges
      ctx.fillStyle = 'rgba(154, 130, 96, 0.22)';
      ctx.fillRect(0, 0, 26, size);
      ctx.fillRect(size - 26, 0, 26, size);
      ctx.strokeStyle = 'rgba(52, 55, 62, 0.35)';
      ctx.lineWidth = 3;
      for (let i = 0; i < 14; i++) {
        const cx = 70 + ((i * 197) % (size - 140));
        const cy = (i * 233) % size;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + ((i % 3) - 1) * 18, cy + 42);
        ctx.lineTo(cx + ((i % 2) * 2 - 1) * 14, cy + 88);
        ctx.stroke();
      }

      // Solid slightly weathered white outer shoulder lines
      ctx.fillStyle = 'rgba(236, 238, 240, 0.84)';
      ctx.fillRect(24, 0, 11, size);
      ctx.fillRect(size - 35, 0, 11, size);

      // Center double yellow highway divider (left line solid, right line dashed for passing zones)
      const midX = size * 0.5;
      ctx.fillStyle = 'rgba(235, 184, 38, 0.92)';
      ctx.fillRect(midX - 15, 0, 10, size);
      for (let y = 24; y < size; y += 160) {
        ctx.fillRect(midX + 5, y, 10, 96);
      }

      // Subtle dashed white lane dividers on each side
      ctx.fillStyle = 'rgba(232, 235, 240, 0.62)';
      for (let y = 40; y < size; y += 160) {
        ctx.fillRect(size * 0.25 - 4, y, 8, 74);
        ctx.fillRect(size * 0.75 - 4, y, 8, 74);
      }
    } else {
      if (img) {
        ctx.drawImage(img, 0, 0, size, size);
        // Subtle graphite lift so asphalt reads as dark graphite gray rather than near-black
        ctx.fillStyle = 'rgba(78, 82, 94, 0.34)';
        ctx.fillRect(0, 0, size, size);
      } else {
        ctx.fillStyle = '#40434f';
        ctx.fillRect(0, 0, size, size);
      }

      // Solid white shoulder lines on outer edges
      ctx.fillStyle = 'rgba(238, 240, 245, 0.86)';
      ctx.fillRect(18, 0, 11, size);
      ctx.fillRect(size - 29, 0, 11, size);

      // Inner yellow edge lines flanking the central median (canteiro central)
      const refHalfWidth = (this.config.segments[0]?.roadWidth ?? 34.4) * 0.5;
      const medianFrac = this.config.medianHalfWidth / Math.max(1, refHalfWidth);
      const innerLeftX = size * (0.5 - medianFrac * 0.5) - 14;
      const innerRightX = size * (0.5 + medianFrac * 0.5) + 4;
      ctx.fillStyle = 'rgba(240, 192, 62, 0.88)';
      ctx.fillRect(innerLeftX, 0, 10, size);
      ctx.fillRect(innerRightX, 0, 10, size);

      // Crisp dashed white lane dividers down the center of EACH wide carriageway
      const leftCarriageCenter = size * (0.25 - medianFrac * 0.25);
      const rightCarriageCenter = size * (0.75 + medianFrac * 0.25);
      ctx.fillStyle = 'rgba(236, 238, 244, 0.82)';
      for (let y = 40; y < size; y += 160) {
        ctx.fillRect(leftCarriageCenter - 5, y, 10, 82);
        ctx.fillRect(rightCarriageCenter - 5, y, 10, 82);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildSidewalkTexture(): THREE.CanvasTexture {
    const mats = this.config.theme.roadMaterials;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    if (this.config.theme.sceneryStyle === 'freeway') {
      // Wide paved highway shoulder with subtle rumble-strip notches near the white edge line
      const grad = ctx.createLinearGradient(0, 0, size, 0);
      grad.addColorStop(0.0, '#7c828a');
      grad.addColorStop(0.75, '#727880');
      grad.addColorStop(0.92, '#5a6066');
      grad.addColorStop(1.0, '#3e483c');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      // Rumble strip indentation ticks along inner edge
      ctx.fillStyle = 'rgba(46, 50, 56, 0.42)';
      for (let y = 4; y < size; y += 16) {
        ctx.fillRect(10, y, 22, 6);
      }

      // Fine asphalt gravel grain
      for (let i = 0; i < 180; i++) {
        const x = (i * 83 + 11) % size;
        const y = (i * 131 + 23) % size;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(180, 186, 194, 0.16)' : 'rgba(42, 46, 52, 0.18)';
        ctx.fillRect(x, y, 3, 3);
      }
    } else if (this.config.theme.sceneryStyle === 'rural_countryside') {
      // Compacted dirt shoulder (u=0 near asphalt) transitioning smoothly into sunlit rural grass (u=1 outer edge)
      const grad = ctx.createLinearGradient(0, 0, size, 0);
      grad.addColorStop(0.0, '#9e7d58');
      grad.addColorStop(0.38, '#906e49');
      grad.addColorStop(0.56, '#767a42');
      grad.addColorStop(0.76, '#5c7e36');
      grad.addColorStop(1.0, '#4e732e');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      // Deterministic gravel speckles on dirt half & grass tufts on outer half
      for (let i = 0; i < 240; i++) {
        const x = (i * 73 + 17) % size;
        const y = (i * 139 + 29) % size;
        if (x < size * 0.52) {
          ctx.fillStyle = i % 2 === 0 ? 'rgba(196, 168, 130, 0.35)' : 'rgba(92, 66, 40, 0.30)';
          ctx.fillRect(x, y, 3 + (i % 4), 3 + (i % 3));
        } else {
          ctx.fillStyle = i % 3 === 0 ? 'rgba(136, 168, 66, 0.38)' : 'rgba(54, 84, 30, 0.34)';
          ctx.fillRect(x, y, 2 + (i % 3), 6 + (i % 6));
        }
      }
    } else {
      ctx.fillStyle = mats.sidewalkBaseColor;
      ctx.fillRect(0, 0, size, size);

      ctx.fillStyle = mats.sidewalkGridColor;
      for (let y = 0; y < size; y += 64) {
        ctx.fillRect(0, y, size, 4);
      }
      for (let x = 0; x < size; x += 64) {
        ctx.fillRect(x, 0, 4, size);
      }
      ctx.fillStyle = 'rgba(255, 244, 224, 0.45)';
      ctx.fillRect(16, 0, 14, size);
      ctx.fillRect(size - 30, 0, 14, size);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildRoadGeometry(asphaltTex: THREE.Texture): void {
    const mats = this.config.theme.roadMaterials;
    const showNeonRail = mats.showNeonRail !== false;
    const roadTex = this.buildMarkedAsphaltTexture(asphaltTex);
    const sidewalkTex = this.buildSidewalkTexture();

    const segs = Math.max(200, Math.round(this.totalLength / 5.0));
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const walkPositions: number[] = [];
    const walkNormals: number[] = [];
    const walkUvs: number[] = [];
    const walkIndices: number[] = [];

    const skirtPositions: number[] = [];
    const skirtNormals: number[] = [];
    const skirtIndices: number[] = [];

    const railPositions: number[] = [];
    const railNormals: number[] = [];
    const railIndices: number[] = [];

    const sTemp = this.sample(0);

    for (let i = 0; i <= segs; i++) {
      const s = (i / segs) * this.totalLength;
      this.sample(s, sTemp);
      const { pos, right, up, roadHalfWidth, sidewalkWidth } = sTemp;
      const outerEdge = roadHalfWidth + sidewalkWidth;

      const leftPt = pos.clone().addScaledVector(right, -roadHalfWidth);
      const rightPt = pos.clone().addScaledVector(right, roadHalfWidth);

      positions.push(leftPt.x, leftPt.y, leftPt.z, rightPt.x, rightPt.y, rightPt.z);
      normals.push(up.x, up.y, up.z, up.x, up.y, up.z);
      const vCoord = s / 20.0;
      uvs.push(0, vCoord, 1, vCoord);

      if (i < segs) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }

      // Rideable Sidewalks / Rural Dirt-Grass Shoulders / Freeway Paved Shoulders
      const isElevatedOrTunnel =
        sTemp.hasTunnel ||
        sTemp.edgeType === 'tunnel_wall' ||
        sTemp.edgeType === 'guardrail' ||
        sTemp.edgeType === 'bridge';
      const isRuralSeg = sTemp.edgeType === 'rural_fields' || sTemp.edgeType === 'rural_farm';
      const isFreewaySeg = sTemp.edgeType === 'freeway';
      const curbRise =
        isRuralSeg || isFreewaySeg
          ? 0.02
          : sTemp.edgeType === 'curb_buildings' || sTemp.edgeType === 'urban'
          ? 0.16
          : 0.10;
      const skirtDepth = isRuralSeg ? 8.0 : isFreewaySeg ? 6.0 : 2.8;
      const skirtSpread = isRuralSeg ? 7.5 : isFreewaySeg ? 7.0 : 2.8;

      for (const side of [-1, 1]) {
        const walkInner = pos.clone().addScaledVector(right, side * roadHalfWidth);
        walkInner.y += curbRise;
        const walkOuter = pos.clone().addScaledVector(right, side * outerEdge);
        walkOuter.y += isRuralSeg ? -0.04 : isFreewaySeg ? 0.0 : curbRise + 0.02;

        const wBase = walkPositions.length / 3;
        walkPositions.push(walkInner.x, walkInner.y, walkInner.z, walkOuter.x, walkOuter.y, walkOuter.z);
        walkNormals.push(up.x, up.y, up.z, up.x, up.y, up.z);
        walkUvs.push(0, s / 6.0, 1, s / 6.0);

        // Outer embankment skirt down to terrain/beach
        const skirtBot = pos.clone().addScaledVector(right, side * (outerEdge + skirtSpread));
        skirtBot.y -= skirtDepth;
        const sBase = skirtPositions.length / 3;
        skirtPositions.push(walkOuter.x, walkOuter.y, walkOuter.z, skirtBot.x, skirtBot.y, skirtBot.z);
        skirtNormals.push(up.x, up.y, up.z, side * right.x, 0.35, side * right.z);

        // Low outer neon guardrail at the far edge of the rideable sidewalk (omitted when showNeonRail === false)
        const rBot = pos.clone().addScaledVector(right, side * (outerEdge + 0.15));
        rBot.y += 0.12;
        const rTop = rBot.clone();
        rTop.y += 0.56;
        const rBase = railPositions.length / 3;
        railPositions.push(rBot.x, rBot.y, rBot.z, rTop.x, rTop.y, rTop.z);
        const nSide = right.clone().multiplyScalar(-side);
        railNormals.push(nSide.x, nSide.y, nSide.z, nSide.x, nSide.y, nSide.z);

        if (i < segs) {
          const nextOffset = 4; // 2 vertices per side * 2 sides
          if (side === -1) {
            walkIndices.push(wBase, wBase + nextOffset, wBase + 1, wBase + 1, wBase + nextOffset, wBase + nextOffset + 1);
            if (!isElevatedOrTunnel) {
              skirtIndices.push(sBase, sBase + nextOffset, sBase + 1, sBase + 1, sBase + nextOffset, sBase + nextOffset + 1);
              if (showNeonRail && !isRuralSeg && !isFreewaySeg) {
                railIndices.push(rBase, rBase + nextOffset, rBase + 1, rBase + 1, rBase + nextOffset, rBase + nextOffset + 1);
              }
            }
          } else {
            walkIndices.push(wBase, wBase + 1, wBase + nextOffset, wBase + 1, wBase + nextOffset + 1, wBase + nextOffset);
            if (!isElevatedOrTunnel) {
              skirtIndices.push(sBase, sBase + 1, sBase + nextOffset, sBase + 1, sBase + nextOffset + 1, sBase + nextOffset);
              if (showNeonRail && !isRuralSeg && !isFreewaySeg) {
                railIndices.push(rBase, rBase + 1, rBase + nextOffset, rBase + 1, rBase + nextOffset + 1, rBase + nextOffset);
              }
            }
          }
        }
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    roadGeo.setIndex(indices);

    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: mats.asphaltStyle === 'freeway_highway' ? 0.78 : 0.84,
      metalness: mats.asphaltStyle === 'freeway_highway' ? 0.06 : 0.03,
      side: THREE.DoubleSide,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.worldGroup.add(roadMesh);

    const walkGeo = new THREE.BufferGeometry();
    walkGeo.setAttribute('position', new THREE.Float32BufferAttribute(walkPositions, 3));
    walkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(walkNormals, 3));
    walkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(walkUvs, 2));
    walkGeo.setIndex(walkIndices);
    const walkMat = new THREE.MeshStandardMaterial({
      map: sidewalkTex,
      roughness: 0.92,
      metalness: 0.01,
      side: THREE.DoubleSide,
    });
    const walkMesh = new THREE.Mesh(walkGeo, walkMat);
    walkMesh.receiveShadow = true;
    this.worldGroup.add(walkMesh);

    if (skirtIndices.length > 0) {
      const skirtGeo = new THREE.BufferGeometry();
      skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
      skirtGeo.setAttribute('normal', new THREE.Float32BufferAttribute(skirtNormals, 3));
      skirtGeo.setIndex(skirtIndices);
      const skirtMat = new THREE.MeshStandardMaterial({
        color: mats.skirtColor,
        roughness: 0.92,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
      const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
      skirtMesh.receiveShadow = true;
      this.worldGroup.add(skirtMesh);
    }

    if (railIndices.length > 0) {
      const railGeo = new THREE.BufferGeometry();
      railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
      railGeo.setAttribute('normal', new THREE.Float32BufferAttribute(railNormals, 3));
      railGeo.setIndex(railIndices);
      const railMat = new THREE.MeshStandardMaterial({
        color: mats.railColor,
        emissive: mats.railEmissive,
        emissiveIntensity: 0.4,
        roughness: 0.48,
        metalness: 0.45,
        side: THREE.DoubleSide,
      });
      this.registerEmissive(railMat, 1.4);
      this.worldGroup.add(new THREE.Mesh(railGeo, railMat));
    }
  }

  private buildCentralMedian(palmModel: THREE.Group): void {
    if (!this.config.segments.some((s) => s.hasMedian || s.edgeType === 'plaza')) {
      return;
    }
    const mats = this.config.theme.roadMaterials;
    const sceneryCfg = this.config.spawning.scenery;
    const isConcreteBarrier = mats.medianStyle === 'concrete_barrier';
    const segs = Math.max(200, Math.round(this.totalLength / 5.0));
    const medianH = isConcreteBarrier ? 0.84 : 0.42;
    const baseWBot = this.config.medianHalfWidth;

    const curbPos: number[] = [];
    const curbNorm: number[] = [];
    const curbIdx: number[] = [];

    const turfPos: number[] = [];
    const turfNorm: number[] = [];
    const turfIdx: number[] = [];

    const sTemp = this.sample(0);
    const sNext = this.sample(0);

    const pushQuad = (
      arrPos: number[],
      arrNorm: number[],
      arrIdx: number[],
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      d: THREE.Vector3,
      n: THREE.Vector3
    ) => {
      const base = arrPos.length / 3;
      arrPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      arrNorm.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
      arrIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    for (let i = 0; i < segs; i++) {
      const s0 = (i / segs) * this.totalLength;
      const s1 = ((i + 1) / segs) * this.totalLength;
      const sMid = (s0 + s1) * 0.5;
      if (this.isMedianGap(sMid)) continue;

      this.sample(s0, sTemp);
      this.sample(s1, sNext);
      const wBot0 = Math.max(0.25, sTemp.medianHalfWidth);
      const wTop0 = isConcreteBarrier ? Math.max(0.16, wBot0 * 0.36) : Math.max(0.15, wBot0 - 0.16);
      const wBot1 = Math.max(0.25, sNext.medianHalfWidth);
      const wTop1 = isConcreteBarrier ? Math.max(0.16, wBot1 * 0.36) : Math.max(0.15, wBot1 - 0.16);

      const lb0 = sTemp.pos.clone().addScaledVector(sTemp.right, -wBot0);
      const rb0 = sTemp.pos.clone().addScaledVector(sTemp.right, wBot0);
      const lt0 = sTemp.pos.clone().addScaledVector(sTemp.right, -wTop0).addScaledVector(sTemp.up, medianH);
      const rt0 = sTemp.pos.clone().addScaledVector(sTemp.right, wTop0).addScaledVector(sTemp.up, medianH);

      const lb1 = sNext.pos.clone().addScaledVector(sNext.right, -wBot1);
      const rb1 = sNext.pos.clone().addScaledVector(sNext.right, wBot1);
      const lt1 = sNext.pos.clone().addScaledVector(sNext.right, -wTop1).addScaledVector(sNext.up, medianH);
      const rt1 = sNext.pos.clone().addScaledVector(sNext.right, wTop1).addScaledVector(sNext.up, medianH);

      const nLeft = sTemp.right.clone().negate().addScaledVector(sTemp.up, 0.35).normalize();
      pushQuad(curbPos, curbNorm, curbIdx, lb0, lt0, lt1, lb1, nLeft);

      const nRight = sTemp.right.clone().addScaledVector(sTemp.up, 0.35).normalize();
      pushQuad(curbPos, curbNorm, curbIdx, rb0, rb1, rt1, rt0, nRight);

      pushQuad(turfPos, turfNorm, turfIdx, lt0, rt0, rt1, lt1, sTemp.up);

      const prevGap = this.isMedianGap(s0 - this.totalLength / segs);
      if (prevGap) {
        const nBack = sTemp.tangent.clone().negate();
        pushQuad(curbPos, curbNorm, curbIdx, lb0, rb0, rt0, lt0, nBack);
      }
      const nextGap = this.isMedianGap(s1 + this.totalLength / segs);
      if (nextGap) {
        pushQuad(curbPos, curbNorm, curbIdx, rb1, lb1, lt1, rt1, sNext.tangent);
      }
    }

    if (curbIdx.length > 0) {
      const curbGeo = new THREE.BufferGeometry();
      curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
      curbGeo.setAttribute('normal', new THREE.Float32BufferAttribute(curbNorm, 3));
      curbGeo.setIndex(curbIdx);
      const curbMat = new THREE.MeshStandardMaterial({
        color: mats.curbColor,
        roughness: 0.9,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
      const curbMesh = new THREE.Mesh(curbGeo, curbMat);
      curbMesh.receiveShadow = true;
      curbMesh.castShadow = true;
      this.worldGroup.add(curbMesh);

      const turfGeo = new THREE.BufferGeometry();
      turfGeo.setAttribute('position', new THREE.Float32BufferAttribute(turfPos, 3));
      turfGeo.setAttribute('normal', new THREE.Float32BufferAttribute(turfNorm, 3));
      turfGeo.setIndex(turfIdx);
      const turfMat = new THREE.MeshStandardMaterial({
        color: mats.turfColor,
        roughness: 0.9,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
      const turfMesh = new THREE.Mesh(turfGeo, turfMat);
      turfMesh.receiveShadow = true;
      this.worldGroup.add(turfMesh);
    }

    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();

    // Visual amber crossover markers on the asphalt inside each median gap
    const crossGeo = new THREE.PlaneGeometry(baseWBot * 1.9, 1.8);
    crossGeo.rotateX(-Math.PI / 2);
    const crossMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const crossMats: THREE.Matrix4[] = [];
    for (const g of this.medianGaps) {
      const maxOff = Math.min(14, Math.max(0, g.halfWidth - 6));
      for (let offset = -maxOff; offset <= maxOff; offset += 7) {
        const sc = this.wrapS(g.center + offset);
        this.sample(sc, sTemp);
        dummy.position.copy(sTemp.pos).addScaledVector(sTemp.up, 0.04);
        basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        crossMats.push(dummy.matrix.clone());
      }
    }
    if (crossMats.length > 0) {
      const crossInst = new THREE.InstancedMesh(crossGeo, crossMat, crossMats.length);
      crossMats.forEach((m, i) => crossInst.setMatrixAt(i, m));
      crossInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(crossInst);
    }

    // Concrete New Jersey barrier (Freeway) has NO bollards or median palms
    if (isConcreteBarrier) {
      return;
    }

    // Instanced glowing warm-amber divider bollards along solid central median segments (density-based)
    const bollardGeo = new THREE.BoxGeometry(0.18, 0.42, 0.18);
    bollardGeo.translate(0, 0.21, 0);
    const bollardMat = new THREE.MeshStandardMaterial({
      color: 0x262030,
      roughness: 0.55,
      metalness: 0.4,
    });
    const capGeo = new THREE.BoxGeometry(0.22, 0.10, 0.22);
    capGeo.translate(0, 0.44, 0);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xffd266,
      emissive: 0xffa822,
      emissiveIntensity: 0.95,
    });
    this.registerEmissive(capMat, 1.25);

    const bollardMatrices: THREE.Matrix4[] = [];
    const bollardCount = Math.max(1, Math.round(this.totalLength / Math.max(5, sceneryCfg.medianBollardSpacingMeters)));
    for (let i = 0; i < bollardCount; i++) {
      const s = (i / bollardCount) * this.totalLength;
      if (this.isMedianGap(s)) continue;
      this.sample(s, sTemp);
      if (sTemp.edgeType === 'plaza') continue;
      dummy.position.copy(sTemp.pos).addScaledVector(sTemp.up, medianH);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      dummy.quaternion.setFromRotationMatrix(basis);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardMatrices.push(dummy.matrix.clone());
    }

    if (bollardMatrices.length > 0) {
      const bollardInst = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardMatrices.length);
      const capInst = new THREE.InstancedMesh(capGeo, capMat, bollardMatrices.length);
      bollardMatrices.forEach((m, i) => {
        bollardInst.setMatrixAt(i, m);
        capInst.setMatrixAt(i, m);
      });
      bollardInst.instanceMatrix.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(bollardInst, capInst);
    }

    // Ornamental compact tropical palms spaced cleanly along solid central median segments (density-based)
    const palmMeshes: THREE.Mesh[] = [];
    palmModel.traverse((obj) => {
      if (obj instanceof THREE.Mesh) palmMeshes.push(obj);
    });
    if (palmMeshes.length > 0) {
      const mPalmMats: THREE.Matrix4[] = [];
      const medianPalmSlots = Math.max(
        1,
        Math.round(this.totalLength / Math.max(15, sceneryCfg.medianPalmSpacingMeters))
      );
      const archAvoidS = [
        this.config.startGrid.gantryS,
        0,
        ...this.config.checkpoints.map((cp) => cp.fraction * this.totalLength),
      ];
      for (let i = 0; i < medianPalmSlots; i++) {
        const s = ((i + 0.5) / medianPalmSlots) * this.totalLength;
        if (this.isMedianGap(s)) continue;
        const nearArch = archAvoidS.some((as) => Math.abs(this.signedWrapDelta(s, as)) < 46);
        if (nearArch) continue;

        this.sample(s, sTemp);
        if (sTemp.hasTunnel || sTemp.edgeType === 'plaza' || sTemp.edgeType === 'tunnel_wall') continue;
        dummy.position.copy(sTemp.pos).addScaledVector(sTemp.up, medianH - 0.05);
        dummy.rotation.set(0, (i * 2.3) % 6.28, 0);
        const sc = 0.44 + (i % 3) * 0.04;
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        mPalmMats.push(dummy.matrix.clone());
      }
      if (mPalmMats.length > 0) {
        for (const srcMesh of palmMeshes) {
          const inst = new THREE.InstancedMesh(srcMesh.geometry, srcMesh.material, mPalmMats.length);
          mPalmMats.forEach((m, idx) => inst.setMatrixAt(idx, m));
          inst.instanceMatrix.needsUpdate = true;
          this.worldGroup.add(inst);
        }
      }
    }
  }

  private buildRamps(rampTruckModel: THREE.Group): void {
    for (const r of this.ramps) {
      const sample = this.sample(r.s);
      const truck = rampTruckModel.clone(true);
      truck.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });

      const worldPos = sample.pos
        .clone()
        .addScaledVector(sample.right, r.lateral)
        .addScaledVector(sample.tangent, 2.1);
      truck.position.copy(worldPos);
      const basis = new THREE.Matrix4().makeBasis(sample.right.clone().negate(), sample.up, sample.tangent);
      truck.quaternion.setFromRotationMatrix(basis);
      this.worldGroup.add(truck);
    }
  }

  public setStartLights(phase: 'idle' | '3' | '2' | '1' | 'go'): void {
    if (this.startLightMats.length === 0) return;
    for (let i = 0; i < this.startLightMats.length; i++) {
      const m = this.startLightMats[i];
      if (phase === 'go') {
        m.color.setHex(0x22ff88);
        m.emissive.setHex(0x14ff72);
        m.emissiveIntensity = 1.6;
      } else if (phase === '3') {
        const lit = i === 0;
        m.color.setHex(lit ? 0xff2244 : 0x2a141c);
        m.emissive.setHex(lit ? 0xff1a33 : 0x22080e);
        m.emissiveIntensity = lit ? 1.45 : 0.2;
      } else if (phase === '2') {
        const lit = i <= 1;
        m.color.setHex(lit ? 0xff2244 : 0x2a141c);
        m.emissive.setHex(lit ? 0xff1a33 : 0x22080e);
        m.emissiveIntensity = lit ? 1.45 : 0.2;
      } else if (phase === '1') {
        const lit = i <= 2;
        m.color.setHex(lit ? 0xff2244 : 0x2a141c);
        m.emissive.setHex(lit ? 0xff1a33 : 0x22080e);
        m.emissiveIntensity = lit ? 1.55 : 0.2;
      } else {
        m.color.setHex(0x3a1c28);
        m.emissive.setHex(0x551226);
        m.emissiveIntensity = 0.45;
      }
    }
  }

  private createStartBannerTexture(): THREE.CanvasTexture {
    const startGrid = this.config.startGrid;
    const w = 1024;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Deep midnight sunset panel backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, '#160c28');
    bgGrad.addColorStop(0.5, '#27123d');
    bgGrad.addColorStop(1, '#160c28');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Top & bottom neon accent bars
    const barGrad = ctx.createLinearGradient(0, 0, w, 0);
    barGrad.addColorStop(0, '#00f0ff');
    barGrad.addColorStop(0.5, '#ffbe55');
    barGrad.addColorStop(1, '#ff2e93');
    ctx.fillStyle = barGrad;
    ctx.fillRect(0, 0, w, 14);
    ctx.fillRect(0, h - 14, w, 14);

    // Checkered racing strips on left and right edges
    const sq = 22;
    for (let row = 0; row < 10; row++) {
      for (let col = 0; col < 3; col++) {
        const isWhite = (row + col) % 2 === 0;
        ctx.fillStyle = isWhite ? 'rgba(255,255,255,0.9)' : 'rgba(18,12,30,0.9)';
        ctx.fillRect(14 + col * sq, 20 + row * sq, sq, sq);
        ctx.fillRect(w - 14 - (col + 1) * sq, 20 + row * sq, sq, sq);
      }
    }

    // Subtle speed lines behind text
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.22)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(96, 54);
    ctx.lineTo(w - 96, 54);
    ctx.moveTo(96, h - 54);
    ctx.lineTo(w - 96, h - 54);
    ctx.stroke();

    // Main bold headline from TrackConfig.startGrid.bannerTitle
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 72px ChakraPetch, system-ui, sans-serif';
    ctx.shadowColor = 'rgba(255, 46, 147, 0.85)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#fff5da';
    ctx.fillText(startGrid.bannerTitle, w * 0.5, h * 0.48);

    // Subtle sub-stripe from TrackConfig.startGrid.bannerSubtitle
    ctx.shadowBlur = 8;
    ctx.shadowColor = 'rgba(0, 240, 255, 0.8)';
    ctx.font = '700 22px ChakraPetch, system-ui, sans-serif';
    ctx.fillStyle = '#00f0ff';
    ctx.fillText(startGrid.bannerSubtitle, w * 0.5, h * 0.78);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildStartingGridMarkings(): void {
    const startGrid = this.config.startGrid;

    // 1. Crisp checkered start/finish line across the right carriageway just beneath the gantry
    const checkCanvas = document.createElement('canvas');
    checkCanvas.width = 256;
    checkCanvas.height = 64;
    const cctx = checkCanvas.getContext('2d')!;
    const cols = 16;
    const rows = 4;
    const cw = checkCanvas.width / cols;
    const ch = checkCanvas.height / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        cctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#14111c';
        cctx.fillRect(c * cw, r * ch, cw, ch);
      }
    }
    const checkTex = new THREE.CanvasTexture(checkCanvas);
    checkTex.colorSpace = THREE.SRGBColorSpace;

    const lineS = startGrid.gantryS - 3.0;
    const lineSample = this.sample(lineS);
    const lineW = Math.max(4, lineSample.roadHalfWidth - lineSample.medianHalfWidth - 0.6);
    const lineCenter = (lineSample.roadHalfWidth + lineSample.medianHalfWidth) * 0.5;
    const lineGeo = new THREE.PlaneGeometry(lineW, 2.2);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshBasicMaterial({
      map: checkTex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const lineMesh = new THREE.Mesh(lineGeo, lineMat);
    lineMesh.position
      .copy(lineSample.pos)
      .addScaledVector(lineSample.right, lineCenter)
      .addScaledVector(lineSample.up, 0.04);
    const lineBasis = new THREE.Matrix4().makeBasis(
      lineSample.right.clone().negate(),
      lineSample.up,
      lineSample.tangent
    );
    lineMesh.quaternion.setFromRotationMatrix(lineBasis);
    this.worldGroup.add(lineMesh);

    // 2. Painted white MotoGP-style starting grid boxes read from TrackConfig.startGrid.slots
    const boxCanvas = document.createElement('canvas');
    boxCanvas.width = 128;
    boxCanvas.height = 192;
    const bctx = boxCanvas.getContext('2d')!;
    bctx.clearRect(0, 0, 128, 192);
    bctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    bctx.fillRect(10, 8, 108, 14);
    bctx.fillRect(10, 8, 12, 130);
    bctx.fillRect(106, 8, 12, 130);
    const boxTex = new THREE.CanvasTexture(boxCanvas);
    boxTex.colorSpace = THREE.SRGBColorSpace;

    const boxGeo = new THREE.PlaneGeometry(2.6, 3.8);
    boxGeo.rotateX(-Math.PI / 2);
    boxGeo.rotateY(Math.PI);
    const boxMat = new THREE.MeshBasicMaterial({
      map: boxTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });

    for (const slot of startGrid.slots) {
      const gs = this.sample(slot.s + 0.5);
      const latMeters = slot.lateralNorm * gs.roadHalfWidth;
      const bm = new THREE.Mesh(boxGeo, boxMat);
      bm.position
        .copy(gs.pos)
        .addScaledVector(gs.right, latMeters)
        .addScaledVector(gs.up, 0.038);
      const bBasis = new THREE.Matrix4().makeBasis(gs.right.clone().negate(), gs.up, gs.tangent);
      bm.quaternion.setFromRotationMatrix(bBasis);
      this.worldGroup.add(bm);
    }
  }

  private buildArches(): void {
    const mats = this.config.theme.roadMaterials;
    const isRural = this.config.theme.sceneryStyle === 'rural_countryside';
    const pillarMat = new THREE.MeshStandardMaterial({
      color: isRural ? 0x525c66 : 0x1a1428,
      metalness: isRural ? 0.52 : 0.7,
      roughness: isRural ? 0.45 : 0.25,
    });
    const neonStart = new THREE.MeshStandardMaterial({
      color: mats.startArchNeonColor,
      emissive: mats.startArchNeonColor,
      emissiveIntensity: isRural ? 0.12 : 0.95,
      roughness: isRural ? 0.55 : 0.3,
    });
    const neonCheckpoint = new THREE.MeshStandardMaterial({
      color: mats.checkpointArchNeonColor,
      emissive: mats.checkpointArchNeonColor,
      emissiveIntensity: isRural ? 0.1 : 0.95,
      roughness: isRural ? 0.55 : 0.3,
    });
    this.registerEmissive(neonStart, 1.25);
    this.registerEmissive(neonCheckpoint, 1.25);

    const archPositions = [
      this.config.startGrid.gantryS,
      ...this.config.checkpoints.map((cp) => cp.fraction * this.totalLength),
    ];

    const pillarGeo = new THREE.BoxGeometry(0.95, 11.2, 0.95);

    archPositions.forEach((archS, idx) => {
      const sample = this.sample(archS);
      const outerSpan = (sample.roadHalfWidth + sample.sidewalkWidth) * 2 + 2.4;
      const topBeamGeo = new THREE.BoxGeometry(outerSpan + 1.2, 1.4, 1.15);
      const neonStripGeo = new THREE.BoxGeometry(outerSpan + 0.4, 0.38, 1.28);

      const g = new THREE.Group();

      const leftP = new THREE.Mesh(pillarGeo, pillarMat);
      leftP.position.set(-outerSpan * 0.5, 5.6, 0);
      const rightP = new THREE.Mesh(pillarGeo, pillarMat);
      rightP.position.set(outerSpan * 0.5, 5.6, 0);

      const topBeam = new THREE.Mesh(topBeamGeo, pillarMat);
      topBeam.position.set(0, 10.9, 0);

      const neonStrip = new THREE.Mesh(neonStripGeo, idx === 0 ? neonStart : neonCheckpoint);
      neonStrip.position.set(0, 10.25, 0);

      g.add(leftP, rightP, topBeam, neonStrip);

      // Starting gantry overhead sign ("JUNIORS MOTO RACING") + 4 launch lights centered over the right carriageway
      if (idx === 0) {
        const signTex = this.createStartBannerTexture();
        const signW = 16.4;
        const signH = 3.2;
        const carriagewayCenter = (sample.roadHalfWidth + sample.medianHalfWidth) * 0.5;
        // Local -X maps to +sample.right (right carriageway where the grid lines up)
        const signCenterX = -carriagewayCenter;

        const signFrame = new THREE.Mesh(
          new THREE.BoxGeometry(signW + 0.45, signH + 0.35, 0.6),
          pillarMat
        );
        signFrame.position.set(signCenterX, 8.8, 0);
        g.add(signFrame);

        const signMat = new THREE.MeshStandardMaterial({
          map: signTex,
          emissive: 0xffffff,
          emissiveMap: signTex,
          emissiveIntensity: 0.65,
          roughness: 0.45,
          metalness: 0.08,
        });
        this.registerEmissive(signMat, 1.15);
        const signPlaneGeo = new THREE.PlaneGeometry(signW, signH);

        const frontFace = new THREE.Mesh(signPlaneGeo, signMat);
        frontFace.position.set(signCenterX, 8.8, -0.34);
        frontFace.rotation.y = Math.PI;
        g.add(frontFace);

        const backFace = new THREE.Mesh(signPlaneGeo, signMat);
        backFace.position.set(signCenterX, 8.8, 0.34);
        g.add(backFace);

        const podHousing = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.82, 0.5), pillarMat);
        podHousing.position.set(signCenterX, 6.65, -0.18);
        g.add(podHousing);

        const bulbGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.16, 16);
        bulbGeo.rotateX(Math.PI / 2);
        this.startLightMats = [];
        for (let li = 0; li < 4; li++) {
          const lightMat = new THREE.MeshStandardMaterial({
            color: 0x3a1c28,
            emissive: 0x551226,
            emissiveIntensity: 0.45,
            roughness: 0.28,
          });
          this.startLightMats.push(lightMat);
          const bulb = new THREE.Mesh(bulbGeo, lightMat);
          const offsetX = (1.5 - li) * 1.05;
          bulb.position.set(signCenterX + offsetX, 6.65, -0.45);
          g.add(bulb);
        }
      }

      g.position.copy(sample.pos);
      const basis = new THREE.Matrix4().makeBasis(sample.right.clone().negate(), sample.up, sample.tangent);
      g.quaternion.setFromRotationMatrix(basis);
      this.worldGroup.add(g);
    });

    this.buildStartingGridMarkings();
  }

  private createStreetlightPoolTexture(): THREE.CanvasTexture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 224, 156, 0.95)');
    grad.addColorStop(0.28, 'rgba(255, 194, 102, 0.55)');
    grad.addColorStop(0.58, 'rgba(255, 166, 68, 0.16)');
    grad.addColorStop(0.84, 'rgba(255, 148, 48, 0.0)');
    grad.addColorStop(1.0, 'rgba(255, 148, 48, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildStreetlights(): void {
    const spacing = Math.max(8, this.config.spawning.scenery.streetlightSpacingMeters);
    const count = Math.max(1, Math.round(this.totalLength / spacing));
    const poleGeo = new THREE.CylinderGeometry(0.12, 0.18, 9.2, 6);
    poleGeo.translate(0, 4.6, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262234, metalness: 0.7, roughness: 0.35 });

    const lampGeo = new THREE.BoxGeometry(1.5, 0.24, 0.45);
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffebc2,
      emissive: 0xffa838,
      emissiveIntensity: 1.05,
    });
    this.registerEmissive(lampMat, 2.25);

    const poolGeo = new THREE.PlaneGeometry(1, 1);
    poolGeo.rotateX(-Math.PI / 2);
    const poolTex = this.createStreetlightPoolTexture();
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xffb84d,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.streetlightPoolMat = poolMat;

    const poleMats: THREE.Matrix4[] = [];
    const lampMats: THREE.Matrix4[] = [];
    const poolMats: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();

    for (let i = 0; i < count; i++) {
      const s = (i / count) * this.totalLength;
      this.sample(s, sTemp);
      if (sTemp.hasTunnel || sTemp.edgeType === 'tunnel_wall') continue;
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      const poleDist = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 0.7;
      const poolLat = Math.max(2.0, sTemp.roadHalfWidth - 1.45);

      for (const side of [-1, 1]) {
        const basePos = sTemp.pos.clone().addScaledVector(sTemp.right, side * poleDist);
        dummy.position.copy(basePos);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleMats.push(dummy.matrix.clone());

        const lampPos = basePos.clone().addScaledVector(sTemp.right, -side * 1.1);
        lampPos.y += 9.0;
        dummy.position.copy(lampPos);
        dummy.updateMatrix();
        lampMats.push(dummy.matrix.clone());

        // Soft amber light pool projected on the asphalt edge directly beneath the streetlamp
        dummy.position
          .copy(sTemp.pos)
          .addScaledVector(sTemp.right, side * poolLat)
          .addScaledVector(sTemp.up, 0.048);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(6.4, 1, 7.8);
        dummy.updateMatrix();
        poolMats.push(dummy.matrix.clone());
      }
    }
    if (poleMats.length === 0) return;
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, poleMats.length);
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, lampMats.length);
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, poolMats.length);
    for (let i = 0; i < poleMats.length; i++) {
      poles.setMatrixAt(i, poleMats[i]);
      lamps.setMatrixAt(i, lampMats[i]);
      pools.setMatrixAt(i, poolMats[i]);
    }
    poles.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;
    pools.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(poles, lamps, pools);
  }

  private buildPalmTrees(palmModel: THREE.Group): void {
    const meshes: THREE.Mesh[] = [];
    palmModel.traverse((obj) => {
      if (obj instanceof THREE.Mesh) meshes.push(obj);
    });
    if (meshes.length === 0) return;

    const placements: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const spacing = Math.max(8, this.config.spawning.scenery.palmSpacingMeters);
    const count = Math.max(1, Math.round(this.totalLength / spacing));

    for (let i = 0; i < count; i++) {
      const s = (i / count) * this.totalLength + 7.0;
      this.sample(s, sTemp);
      if (sTemp.edgeType !== 'beach_stalls' || sTemp.hasTunnel) continue;
      const minDist = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 3.2;

      for (const side of [-1, 1]) {
        if (side === -1 && i % 3 === 1) continue;
        const dist = minDist + ((i * 37) % 10) * 0.7;
        const pos = sTemp.pos.clone().addScaledVector(sTemp.right, side * dist);
        pos.y = Math.max(-0.35, pos.y - 0.6);

        dummy.position.copy(pos);
        dummy.rotation.set(0, (i * 1.7 + side) % 6.28, 0);
        const sc = 0.85 + ((i * 19) % 10) * 0.045;
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        placements.push(dummy.matrix.clone());
      }
    }

    if (placements.length === 0) return;
    for (const srcMesh of meshes) {
      const inst = new THREE.InstancedMesh(srcMesh.geometry, srcMesh.material, placements.length);
      for (let i = 0; i < placements.length; i++) {
        inst.setMatrixAt(i, placements[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = false;
      this.worldGroup.add(inst);
    }
  }

  private buildCitySkyline(_buildingTex: THREE.Texture): void {
    const placements: Array<{ pos: THREE.Vector3; sx: number; sy: number; sz: number; yaw: number; color: THREE.Color }> = [];
    const sTemp = this.sample(0);
    // 3 restrained architectural facade tints
    const palette = [
      new THREE.Color(0xcfd4df),
      new THREE.Color(0xd8cfc7),
      new THREE.Color(0xc4cedb),
    ];

    const spacing = Math.max(12, this.config.spawning.scenery.skylineSpacingMeters);
    const slots = Math.max(1, Math.round(this.totalLength / spacing));
    for (let i = 0; i < slots; i++) {
      const s = (i / slots) * this.totalLength;
      this.sample(s, sTemp);
      if (sTemp.edgeType !== 'beach_stalls' || sTemp.hasTunnel) continue;
      const side = -1;
      const baseOffset = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 20;
      const offset = baseOffset + ((i * 29) % 32);
      const pos = sTemp.pos.clone().addScaledVector(sTemp.right, side * offset);
      pos.y = -0.6;

      const sx = 14 + ((i * 13) % 14);
      const sz = 14 + ((i * 17) % 14);
      const sy = 24 + ((i * 31) % 68);
      const yaw = Math.atan2(sTemp.tangent.x, sTemp.tangent.z);
      placements.push({
        pos,
        sx,
        sy,
        sz,
        yaw,
        color: palette[i % palette.length],
      });
    }

    if (placements.length === 0) return;

    const skylineTex = this.buildUrbanWindowTextures('slate');

    const bldgGeo = new THREE.BoxGeometry(1, 1, 1);
    bldgGeo.translate(0, 0.5, 0);

    const bldgMat = new THREE.MeshStandardMaterial({
      map: skylineTex.map,
      roughness: 0.44,
      metalness: 0.28,
      emissive: 0xffffff,
      emissiveMap: skylineTex.emissiveMap,
      emissiveIntensity: 0.62,
    });
    this.registerEmissive(bldgMat, 1.35);

    const neonRoofGeo = new THREE.BoxGeometry(1.03, 0.7, 1.03);
    const neonRoofMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xff4596,
      emissiveIntensity: 0.85,
    });
    this.registerEmissive(neonRoofMat, 1.25);

    const bldgInst = new THREE.InstancedMesh(bldgGeo, bldgMat, placements.length);
    const roofInst = new THREE.InstancedMesh(neonRoofGeo, neonRoofMat, placements.length);
    const dummy = new THREE.Object3D();

    const neonColors = [
      new THREE.Color(0xff2e93),
      new THREE.Color(0x00f0ff),
      new THREE.Color(0xffaa33),
    ];

    placements.forEach((p, i) => {
      dummy.position.copy(p.pos);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      bldgInst.setMatrixAt(i, dummy.matrix);
      bldgInst.setColorAt(i, p.color);

      dummy.position.set(p.pos.x, p.pos.y + p.sy - 0.35, p.pos.z);
      dummy.scale.set(p.sx, 1, p.sz);
      dummy.updateMatrix();
      roofInst.setMatrixAt(i, dummy.matrix);
      roofInst.setColorAt(i, neonColors[i % neonColors.length]);
    });

    bldgInst.instanceMatrix.needsUpdate = true;
    if (bldgInst.instanceColor) bldgInst.instanceColor.needsUpdate = true;
    roofInst.instanceMatrix.needsUpdate = true;
    if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true;

    this.worldGroup.add(bldgInst, roofInst);
  }

  // ==================== STAGE 2 MODULAR SCENERY & STRUCTURES ====================

  private buildUrbanWindowTextures(variant: 'warm' | 'cool' | 'slate'): {
    map: THREE.CanvasTexture;
    emissiveMap: THREE.CanvasTexture;
  } {
    const size = 256;
    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const actx = albedoCanvas.getContext('2d')!;

    const emCanvas = document.createElement('canvas');
    emCanvas.width = size;
    emCanvas.height = size;
    const ectx = emCanvas.getContext('2d')!;

    // Dark glass facade base (3 restrained architectural palettes)
    const facadeBase =
      variant === 'warm' ? '#1c1b26' : variant === 'cool' ? '#141c2b' : '#181a24';
    const floorLine =
      variant === 'warm' ? '#2c2938' : variant === 'cool' ? '#212e42' : '#262936';
    const unlitGlass =
      variant === 'warm' ? '#10111a' : variant === 'cool' ? '#0c121e' : '#0f121b';

    actx.fillStyle = facadeBase;
    actx.fillRect(0, 0, size, size);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, size, size);

    const cols = variant === 'cool' ? 8 : 6;
    const rows = 12;
    const cw = size / cols;
    const ch = size / rows;
    const tones =
      variant === 'warm'
        ? ['#d8b47c', '#c89b6a', '#e0cfa6']
        : variant === 'cool'
        ? ['#8db4d0', '#a6c4da', '#c2d3e0']
        : ['#cbb89d', '#98adc2', '#d2c2ad'];

    // Subtle horizontal floor divider lines
    actx.fillStyle = floorLine;
    for (let r = 0; r < rows; r++) {
      actx.fillRect(0, r * ch, size, 2);
    }

    const seedOffset = variant === 'warm' ? 3 : variant === 'cool' ? 17 : 29;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const hash = (r * 41 + c * 19 + r * c * 7 + seedOffset) % 100;
        const padX = 5;
        const padY = 5;
        const wx = c * cw + padX;
        const wy = r * ch + padY;
        const ww = cw - padX * 2;
        const wh = ch - padY * 2;

        // ~30% lit windows (hash >= 70), ~70% dark glass background
        if (hash < 70) {
          actx.fillStyle = unlitGlass;
          actx.fillRect(wx, wy, ww, wh);
          actx.fillStyle = 'rgba(255, 255, 255, 0.04)';
          actx.fillRect(wx, wy, ww, 1);
        } else {
          const col = tones[(r * 3 + c * 5) % tones.length];
          actx.fillStyle = col;
          actx.globalAlpha = hash > 88 ? 0.84 : 0.56;
          actx.fillRect(wx, wy, ww, wh);

          ectx.fillStyle = col;
          ectx.globalAlpha = hash > 88 ? 0.82 : 0.48;
          ectx.fillRect(wx, wy, ww, wh);
        }
      }
    }
    actx.globalAlpha = 1;
    ectx.globalAlpha = 1;

    const map = new THREE.CanvasTexture(albedoCanvas);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    map.repeat.set(2, 3);
    map.anisotropy = 4;

    const emissiveMap = new THREE.CanvasTexture(emCanvas);
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.repeat.set(2, 3);
    emissiveMap.anisotropy = 4;

    return { map, emissiveMap };
  }

  private buildChevronArrowTexture(direction: 'right' | 'left'): THREE.CanvasTexture {
    const w = 256;
    const h = 64;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#140c22';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#ffbe55';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);

    ctx.font = '700 44px ChakraPetch, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#00f0ff';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#00f0ff';
    ctx.fillText(direction === 'right' ? '>>>   >>>' : '<<<   <<<', w * 0.5, h * 0.54);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildUrbanBuildings(policeModel?: THREE.Group): void {
    const urbanRanges = this.segmentRanges.filter(
      (r) => r.config.edgeType === 'curb_buildings' || r.config.edgeType === 'urban'
    );
    if (urbanRanges.length === 0) return;

    const warmTex = this.buildUrbanWindowTextures('warm');
    const coolTex = this.buildUrbanWindowTextures('cool');
    const slateTex = this.buildUrbanWindowTextures('slate');

    const bldgMatWarm = new THREE.MeshStandardMaterial({
      map: warmTex.map,
      emissive: 0xffffff,
      emissiveMap: warmTex.emissiveMap,
      emissiveIntensity: 0.65,
      roughness: 0.48,
      metalness: 0.24,
    });
    const bldgMatCool = new THREE.MeshStandardMaterial({
      map: coolTex.map,
      emissive: 0xffffff,
      emissiveMap: coolTex.emissiveMap,
      emissiveIntensity: 0.68,
      roughness: 0.36,
      metalness: 0.38,
    });
    const bldgMatSlate = new THREE.MeshStandardMaterial({
      map: slateTex.map,
      emissive: 0xffffff,
      emissiveMap: slateTex.emissiveMap,
      emissiveIntensity: 0.62,
      roughness: 0.44,
      metalness: 0.3,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1e1a2b,
      roughness: 0.62,
      metalness: 0.35,
    });
    const neonSignMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.88,
      roughness: 0.35,
    });
    this.registerEmissive(bldgMatWarm, 1.35);
    this.registerEmissive(bldgMatCool, 1.35);
    this.registerEmissive(bldgMatSlate, 1.35);
    this.registerEmissive(neonSignMat, 1.2);

    // Shared unit geometries (all bottom-anchored at y = 0)
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    boxGeo.translate(0, 0.5, 0);
    const signGeo = new THREE.BoxGeometry(1, 1, 0.35);

    const warmMatrices: THREE.Matrix4[] = [];
    const warmColors: THREE.Color[] = [];
    const coolMatrices: THREE.Matrix4[] = [];
    const coolColors: THREE.Color[] = [];
    const slateMatrices: THREE.Matrix4[] = [];
    const slateColors: THREE.Color[] = [];
    const trimMatrices: THREE.Matrix4[] = [];
    const neonMatrices: THREE.Matrix4[] = [];
    const neonColors: THREE.Color[] = [];

    // Scenic cross-street blockade lists
    const barrierMatrices: THREE.Matrix4[] = [];
    const chevronRightMatrices: THREE.Matrix4[] = [];
    const chevronLeftMatrices: THREE.Matrix4[] = [];
    const crossStreetPoliceSlots: Array<{ pos: THREE.Vector3; quat: THREE.Quaternion }> = [];

    const facadePaletteWarm = [
      new THREE.Color(0xd2cddc),
      new THREE.Color(0xd8ccc2),
    ];
    const facadePaletteCool = [
      new THREE.Color(0xc2d5e3),
      new THREE.Color(0xc8cce0),
    ];
    const facadePaletteSlate = [
      new THREE.Color(0xcacdd8),
      new THREE.Color(0xd2cdd6),
    ];
    const neonPalette = [
      new THREE.Color(0xff2e93),
      new THREE.Color(0x00f0ff),
      new THREE.Color(0xffbe55),
      new THREE.Color(0x38ff9c),
    ];

    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();
    const lotSpacing = 20.0;
    let lotCounter = 0;

    for (const range of urbanRanges) {
      const steps = Math.max(2, Math.floor(range.length / lotSpacing));
      for (let k = 0; k < steps; k++) {
        const s = range.startS + (k + 0.5) * (range.length / steps);
        this.sample(s, sTemp);
        const edgeBase = sTemp.roadHalfWidth + sTemp.sidewalkWidth;
        basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);

        // Occasional scenic cross-street gap every ~5th lot (skipping segment borders)
        const isCrossStreet = k >= 1 && k <= steps - 2 && k % 5 === 2;

        for (const side of [-1, 1]) {
          lotCounter++;
          if (isCrossStreet) {
            // Place visual blockade right behind the sidewalk outer edge (non-playable scenic cross-street)
            const blockCenter = sTemp.pos
              .clone()
              .addScaledVector(sTemp.right, side * (edgeBase + 2.8));
            const usePoliceBlockade = (lotCounter % 2 === 0) && Boolean(policeModel);

            if (usePoliceBlockade) {
              // Two angled police cruisers blocking the side street entrance
              for (const offZ of [-3.2, 3.2]) {
                const pPos = blockCenter.clone().addScaledVector(sTemp.tangent, offZ);
                const q = new THREE.Quaternion().setFromRotationMatrix(basis);
                const yawTurn = new THREE.Quaternion().setFromAxisAngle(
                  new THREE.Vector3(0, 1, 0),
                  side * 0.55 + (offZ > 0 ? 0.3 : -0.3)
                );
                q.multiply(yawTurn);
                crossStreetPoliceSlots.push({ pos: pPos, quat: q });
              }
            } else {
              // Concrete Jersey barriers + glowing neon chevron sign (>>> / <<<)
              for (const offZ of [-4.6, 0, 4.6]) {
                dummy.position.copy(blockCenter).addScaledVector(sTemp.tangent, offZ);
                dummy.quaternion.setFromRotationMatrix(basis);
                dummy.scale.set(1.1, 1.15, 3.8);
                dummy.updateMatrix();
                barrierMatrices.push(dummy.matrix.clone());
              }
              // Overhead/mounted neon chevron board facing the road
              dummy.position
                .copy(blockCenter)
                .addScaledVector(sTemp.right, -side * 0.4)
                .addScaledVector(sTemp.up, 2.5);
              dummy.quaternion.setFromRotationMatrix(basis);
              dummy.rotateY(side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              if (side > 0) chevronRightMatrices.push(dummy.matrix.clone());
              else chevronLeftMatrices.push(dummy.matrix.clone());
            }
            continue;
          }

          // 4 distinct low-poly urban building archetypes
          const archetype = lotCounter % 4;
          const depth = 14 + (lotCounter % 3) * 3;
          const width = 15.5 + (lotCounter % 2) * 2.2;
          const baseCenter = sTemp.pos
            .clone()
            .addScaledVector(sTemp.right, side * (edgeBase + depth * 0.5 + 1.2));
          baseCenter.y -= 0.4;
          const qBase = new THREE.Quaternion().setFromRotationMatrix(basis);
          const neonCol = neonPalette[lotCounter % neonPalette.length];

          if (archetype === 0) {
            // Archetype 0: Torre Espelhada (tall modern glass tower + rooftop crown + vertical neon trim)
            const h = 34 + (lotCounter % 4) * 9;
            dummy.position.copy(baseCenter);
            dummy.quaternion.copy(qBase);
            dummy.scale.set(depth, h, width);
            dummy.updateMatrix();
            coolMatrices.push(dummy.matrix.clone());
            coolColors.push(facadePaletteCool[lotCounter % facadePaletteCool.length]);

            // Rooftop mechanical crown
            dummy.position.copy(baseCenter).addScaledVector(sTemp.up, h);
            dummy.scale.set(depth * 0.62, 4.2, width * 0.62);
            dummy.updateMatrix();
            trimMatrices.push(dummy.matrix.clone());

            // Vertical neon accent strip on street-facing facade
            dummy.position
              .copy(baseCenter)
              .addScaledVector(sTemp.right, -side * (depth * 0.5 + 0.25))
              .addScaledVector(sTemp.up, h * 0.52);
            dummy.quaternion.copy(qBase);
            dummy.rotateY(Math.PI * 0.5);
            dummy.scale.set(1.1, h * 0.72, 1);
            dummy.updateMatrix();
            neonMatrices.push(dummy.matrix.clone());
            neonColors.push(neonCol);
          } else if (archetype === 1) {
            // Archetype 1: Edifício Art-Déco Escalonado (wide podium + narrower upper tower + glowing rooftop band)
            const podiumH = 12 + (lotCounter % 3) * 2;
            const upperH = 22 + (lotCounter % 4) * 7;
            dummy.position.copy(baseCenter);
            dummy.quaternion.copy(qBase);
            dummy.scale.set(depth, podiumH, width);
            dummy.updateMatrix();
            warmMatrices.push(dummy.matrix.clone());
            warmColors.push(facadePaletteWarm[lotCounter % facadePaletteWarm.length]);

            dummy.position.copy(baseCenter).addScaledVector(sTemp.up, podiumH);
            dummy.scale.set(depth * 0.72, upperH, width * 0.72);
            dummy.updateMatrix();
            warmMatrices.push(dummy.matrix.clone());
            warmColors.push(facadePaletteWarm[(lotCounter + 1) % facadePaletteWarm.length]);

            // Glowing neon cornice band at podium top
            dummy.position
              .copy(baseCenter)
              .addScaledVector(sTemp.right, -side * (depth * 0.5 + 0.2))
              .addScaledVector(sTemp.up, podiumH - 0.6);
            dummy.quaternion.copy(qBase);
            dummy.rotateY(Math.PI * 0.5);
            dummy.scale.set(width * 0.92, 0.9, 1);
            dummy.updateMatrix();
            neonMatrices.push(dummy.matrix.clone());
            neonColors.push(neonCol);
          } else if (archetype === 2) {
            // Archetype 2: Galeria Comercial (mid-rise wide block + glowing marquee awning + rooftop billboard)
            const h = 16 + (lotCounter % 3) * 5;
            dummy.position.copy(baseCenter);
            dummy.quaternion.copy(qBase);
            dummy.scale.set(depth, h, width + 1.4);
            dummy.updateMatrix();
            warmMatrices.push(dummy.matrix.clone());
            warmColors.push(facadePaletteWarm[lotCounter % facadePaletteWarm.length]);

            // Street-level projecting awning/marquee
            dummy.position
              .copy(baseCenter)
              .addScaledVector(sTemp.right, -side * (depth * 0.5 + 1.0))
              .addScaledVector(sTemp.up, 4.2);
            dummy.scale.set(2.2, 0.7, width * 0.95);
            dummy.updateMatrix();
            trimMatrices.push(dummy.matrix.clone());

            // Rooftop glowing neon billboard
            dummy.position
              .copy(baseCenter)
              .addScaledVector(sTemp.right, -side * (depth * 0.35))
              .addScaledVector(sTemp.up, h + 2.8);
            dummy.quaternion.copy(qBase);
            dummy.rotateY(Math.PI * 0.5);
            dummy.scale.set(width * 0.78, 3.2, 1);
            dummy.updateMatrix();
            neonMatrices.push(dummy.matrix.clone());
            neonColors.push(neonCol);
          } else {
            // Archetype 3: Torre Residencial Moderna (slim tall tower + penthouse frame + side neon blade sign)
            const h = 28 + (lotCounter % 4) * 8;
            dummy.position.copy(baseCenter);
            dummy.quaternion.copy(qBase);
            dummy.scale.set(depth * 0.85, h, width * 0.82);
            dummy.updateMatrix();
            slateMatrices.push(dummy.matrix.clone());
            slateColors.push(facadePaletteSlate[lotCounter % facadePaletteSlate.length]);

            // Rooftop terrace parapet
            dummy.position.copy(baseCenter).addScaledVector(sTemp.up, h);
            dummy.scale.set(depth * 0.88, 1.4, width * 0.85);
            dummy.updateMatrix();
            trimMatrices.push(dummy.matrix.clone());

            // Projecting vertical neon blade sign
            dummy.position
              .copy(baseCenter)
              .addScaledVector(sTemp.right, -side * (depth * 0.42 + 1.2))
              .addScaledVector(sTemp.up, 9.5);
            dummy.quaternion.copy(qBase);
            dummy.scale.set(2.0, 5.8, 1);
            dummy.updateMatrix();
            neonMatrices.push(dummy.matrix.clone());
            neonColors.push(neonCol);
          }
        }
      }
    }

    const emitInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
      colors?: THREE.Color[]
    ) => {
      if (mats.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, mats.length);
      for (let i = 0; i < mats.length; i++) {
        inst.setMatrixAt(i, mats[i]);
        if (colors && colors[i]) inst.setColorAt(i, colors[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.worldGroup.add(inst);
    };

    emitInst(boxGeo, bldgMatWarm, warmMatrices, warmColors);
    emitInst(boxGeo, bldgMatCool, coolMatrices, coolColors);
    emitInst(boxGeo, bldgMatSlate, slateMatrices, slateColors);
    emitInst(boxGeo, trimMat, trimMatrices);
    emitInst(signGeo, neonSignMat, neonMatrices, neonColors);

    // Cross-street concrete barriers
    if (barrierMatrices.length > 0) {
      const barrierMat = new THREE.MeshStandardMaterial({
        color: 0x8e929e,
        roughness: 0.88,
        metalness: 0.04,
      });
      emitInst(boxGeo, barrierMat, barrierMatrices);
    }

    // Cross-street neon chevron boards (>>> / <<<)
    const chevGeo = new THREE.PlaneGeometry(8.5, 2.2);
    if (chevronRightMatrices.length > 0) {
      const texR = this.buildChevronArrowTexture('right');
      const matR = new THREE.MeshStandardMaterial({
        map: texR,
        emissive: 0xffffff,
        emissiveMap: texR,
        emissiveIntensity: 0.85,
        side: THREE.DoubleSide,
      });
      this.registerEmissive(matR, 1.2);
      emitInst(chevGeo, matR, chevronRightMatrices);
    }
    if (chevronLeftMatrices.length > 0) {
      const texL = this.buildChevronArrowTexture('left');
      const matL = new THREE.MeshStandardMaterial({
        map: texL,
        emissive: 0xffffff,
        emissiveMap: texL,
        emissiveIntensity: 0.85,
        side: THREE.DoubleSide,
      });
      this.registerEmissive(matL, 1.2);
      emitInst(chevGeo, matL, chevronLeftMatrices);
    }

    // Cross-street visual police blockade cruisers with flashing giroflex (no physics/AI)
    if (crossStreetPoliceSlots.length > 0 && policeModel) {
      for (const slot of crossStreetPoliceSlots) {
        const cruiser = policeModel.clone(true);
        cruiser.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const mat = o.material as THREE.MeshStandardMaterial;
            if (!mat || !mat.name) return;
            if (mat.name === 'LightBarRed') {
              if (!this.urbanPoliceRedMat) this.urbanPoliceRedMat = mat.clone();
              o.material = this.urbanPoliceRedMat;
            } else if (mat.name === 'LightBarBlue') {
              if (!this.urbanPoliceBlueMat) this.urbanPoliceBlueMat = mat.clone();
              o.material = this.urbanPoliceBlueMat;
            }
          }
        });
        cruiser.position.copy(slot.pos);
        cruiser.quaternion.copy(slot.quat);
        this.worldGroup.add(cruiser);
      }
    }
  }

  private buildPlazaLandmarks(palmModel: THREE.Group): void {
    if (this.plazaSpans.length === 0) return;

    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xd6cfc5,
      roughness: 0.82,
      metalness: 0.04,
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x00d8ff,
      emissive: 0x00c8ff,
      emissiveIntensity: 0.75,
      roughness: 0.22,
      metalness: 0.18,
    });
    const monumentMat = new THREE.MeshStandardMaterial({
      color: 0xf4eee6,
      roughness: 0.55,
      metalness: 0.2,
    });
    const accentGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffd266,
      emissive: 0xffae33,
      emissiveIntensity: 0.95,
    });
    this.registerEmissive(waterMat, 1.25);
    this.registerEmissive(accentGlowMat, 1.25);

    const basinOuterGeo = new THREE.CylinderGeometry(4.4, 4.8, 0.9, 18);
    basinOuterGeo.translate(0, 0.45, 0);
    const waterDiscGeo = new THREE.CylinderGeometry(3.85, 3.85, 0.18, 18);
    waterDiscGeo.translate(0, 0.78, 0);
    const obeliskGeo = new THREE.CylinderGeometry(0.45, 1.15, 7.6, 6);
    obeliskGeo.translate(0, 4.6, 0);
    const ringGeo = new THREE.TorusGeometry(1.5, 0.14, 8, 20);
    ringGeo.rotateX(Math.PI / 2);

    const palmMeshes: THREE.Mesh[] = [];
    palmModel.traverse((o) => {
      if (o instanceof THREE.Mesh) palmMeshes.push(o);
    });
    const treeMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);

    for (const span of this.plazaSpans) {
      const spanLen = Math.max(20, span.endS - span.startS);
      const sMid = (span.startS + span.endS) * 0.5;
      this.sample(sMid, sTemp);

      // Central illuminated fountain + monument on the widened plaza roundabout
      const plazaGroup = new THREE.Group();
      plazaGroup.position.copy(sTemp.pos).addScaledVector(sTemp.up, 0.42);
      const basin = new THREE.Mesh(basinOuterGeo, stoneMat);
      const water = new THREE.Mesh(waterDiscGeo, waterMat);
      const obelisk = new THREE.Mesh(obeliskGeo, monumentMat);
      const glowRingLow = new THREE.Mesh(ringGeo, accentGlowMat);
      glowRingLow.position.y = 2.6;
      const glowRingHigh = new THREE.Mesh(ringGeo, waterMat);
      glowRingHigh.position.y = 6.2;
      glowRingHigh.scale.setScalar(0.55);
      plazaGroup.add(basin, water, obelisk, glowRingLow, glowRingHigh);
      this.worldGroup.add(plazaGroup);

      // Landscaped trees along the widened roundabout island + outer plaza border
      const islandHalfLen = Math.max(28, spanLen * 0.38);
      const treeStep = 28;
      for (let offsetS = -islandHalfLen; offsetS <= islandHalfLen; offsetS += treeStep) {
        if (Math.abs(offsetS) < 12) continue; // Keep space clear around the central fountain
        const ts = this.sample(this.wrapS(sMid + offsetS));
        const latOff = Math.max(1.4, ts.medianHalfWidth - 2.2);
        for (const side of [-1, 1]) {
          dummy.position
            .copy(ts.pos)
            .addScaledVector(ts.right, side * latOff)
            .addScaledVector(ts.up, 0.38);
          dummy.rotation.set(0, (offsetS * 0.7 + side) % 6.28, 0);
          dummy.scale.setScalar(0.58);
          dummy.updateMatrix();
          treeMatrices.push(dummy.matrix.clone());
        }
        // Outer plaza park trees framing the sweeping curve
        const outerLat = ts.roadHalfWidth + ts.sidewalkWidth + 3.4;
        for (const side of [-1, 1]) {
          dummy.position
            .copy(ts.pos)
            .addScaledVector(ts.right, side * outerLat)
            .addScaledVector(ts.up, -0.1);
          dummy.rotation.set(0, (offsetS * 1.1 + side * 2) % 6.28, 0);
          dummy.scale.setScalar(0.82);
          dummy.updateMatrix();
          treeMatrices.push(dummy.matrix.clone());
        }
      }
    }

    if (treeMatrices.length > 0 && palmMeshes.length > 0) {
      for (const srcMesh of palmMeshes) {
        const inst = new THREE.InstancedMesh(srcMesh.geometry, srcMesh.material, treeMatrices.length);
        treeMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
        inst.instanceMatrix.needsUpdate = true;
        this.worldGroup.add(inst);
      }
    }
  }

  private buildViaductGuardrailsAndPillars(): void {
    const viaductRanges = this.segmentRanges.filter(
      (r) => r.config.edgeType === 'guardrail' || r.config.edgeType === 'bridge'
    );
    if (viaductRanges.length === 0) return;

    const railPos: number[] = [];
    const railNorm: number[] = [];
    const railIdx: number[] = [];

    const deckPos: number[] = [];
    const deckNorm: number[] = [];
    const deckIdx: number[] = [];

    const postMatrices: THREE.Matrix4[] = [];
    const reflectorMatrices: THREE.Matrix4[] = [];
    const pillarMatrices: THREE.Matrix4[] = [];
    const capMatrices: THREE.Matrix4[] = [];

    const pushQuad = (
      arrPos: number[],
      arrNorm: number[],
      arrIdx: number[],
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      d: THREE.Vector3,
      n: THREE.Vector3
    ) => {
      const base = arrPos.length / 3;
      arrPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      arrNorm.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
      arrIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const s0 = this.sample(0);
    const s1 = this.sample(0);
    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();

    for (const range of viaductRanges) {
      const steps = Math.max(8, Math.round(range.length / 5.0));
      const isElevated = range.config.startElevation > 1.0 || range.config.endElevation > 1.0;

      for (let i = 0; i < steps; i++) {
        const aS = range.startS + (i / steps) * range.length;
        const bS = range.startS + ((i + 1) / steps) * range.length;
        this.sample(aS, s0);
        this.sample(bS, s1);

        const edge0 = s0.roadHalfWidth + s0.sidewalkWidth;
        const edge1 = s1.roadHalfWidth + s1.sidewalkWidth;

        for (const side of [-1, 1]) {
          // Metallic W-beam guardrail ribbon (height 0.42m .. 1.05m)
          const rBot0 = s0.pos.clone().addScaledVector(s0.right, side * (edge0 + 0.06)).addScaledVector(s0.up, 0.42);
          const rTop0 = s0.pos.clone().addScaledVector(s0.right, side * (edge0 + 0.06)).addScaledVector(s0.up, 1.05);
          const rBot1 = s1.pos.clone().addScaledVector(s1.right, side * (edge1 + 0.06)).addScaledVector(s1.up, 0.42);
          const rTop1 = s1.pos.clone().addScaledVector(s1.right, side * (edge1 + 0.06)).addScaledVector(s1.up, 1.05);
          const nIn = s0.right.clone().multiplyScalar(-side);
          pushQuad(railPos, railNorm, railIdx, rBot0, rTop0, rTop1, rBot1, nIn);

          // Concrete viaduct deck edge girder underneath asphalt
          const dTop0 = s0.pos.clone().addScaledVector(s0.right, side * (edge0 + 0.25)).addScaledVector(s0.up, 0.14);
          const dBot0 = s0.pos.clone().addScaledVector(s0.right, side * (edge0 - 0.35)).addScaledVector(s0.up, -1.65);
          const dTop1 = s1.pos.clone().addScaledVector(s1.right, side * (edge1 + 0.25)).addScaledVector(s1.up, 0.14);
          const dBot1 = s1.pos.clone().addScaledVector(s1.right, side * (edge1 - 0.35)).addScaledVector(s1.up, -1.65);
          const nOut = s0.right.clone().multiplyScalar(side);
          pushQuad(deckPos, deckNorm, deckIdx, dTop0, dBot0, dBot1, dTop1, nOut);
        }

        // Guardrail vertical steel posts + reflective cat-eye markers every ~5m
        basis.makeBasis(s0.right.clone().negate(), s0.up, s0.tangent);
        for (const side of [-1, 1]) {
          const pPos = s0.pos.clone().addScaledVector(s0.right, side * (edge0 + 0.14));
          dummy.position.copy(pPos);
          dummy.quaternion.setFromRotationMatrix(basis);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          postMatrices.push(dummy.matrix.clone());

          if (i % 2 === 0) {
            dummy.position
              .copy(s0.pos)
              .addScaledVector(s0.right, side * (edge0 - 0.02))
              .addScaledVector(s0.up, 0.86);
            dummy.updateMatrix();
            reflectorMatrices.push(dummy.matrix.clone());
          }
        }
      }

      // Support pillars & concrete pier caps below elevated viaduct segments
      const pillarSpacing = 24.0;
      const pillarCount = Math.max(1, Math.floor(range.length / pillarSpacing));
      for (let p = 0; p < pillarCount; p++) {
        const ps = range.startS + (p + 0.5) * (range.length / pillarCount);
        this.sample(ps, s0);
        if (!isElevated && s0.pos.y < 1.2) continue;

        const deckBottomY = s0.pos.y - 1.5;
        const groundY = -2.2;
        const colH = Math.max(1.5, deckBottomY - groundY);
        basis.makeBasis(s0.right.clone().negate(), s0.up, s0.tangent);

        // Concrete crosshead cap spanning under the deck
        dummy.position.set(s0.pos.x, deckBottomY - 0.6, s0.pos.z);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(s0.roadWidth * 0.88, 1.2, 2.2);
        dummy.updateMatrix();
        capMatrices.push(dummy.matrix.clone());

        // Twin cylindrical/square support columns down to ground
        const colOffset = s0.roadHalfWidth * 0.52;
        for (const side of [-1, 1]) {
          const cPos = s0.pos.clone().addScaledVector(s0.right, side * colOffset);
          dummy.position.set(cPos.x, groundY + colH * 0.5, cPos.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(2.1, colH, 2.1);
          dummy.updateMatrix();
          pillarMatrices.push(dummy.matrix.clone());
        }
      }
    }

    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xbac4d0,
      roughness: 0.32,
      metalness: 0.78,
      side: THREE.DoubleSide,
    });
    if (railIdx.length > 0) {
      const railGeo = new THREE.BufferGeometry();
      railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
      railGeo.setAttribute('normal', new THREE.Float32BufferAttribute(railNorm, 3));
      railGeo.setIndex(railIdx);
      this.worldGroup.add(new THREE.Mesh(railGeo, metalMat));
    }

    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x626674,
      roughness: 0.86,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    if (deckIdx.length > 0) {
      const deckGeo = new THREE.BufferGeometry();
      deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
      deckGeo.setAttribute('normal', new THREE.Float32BufferAttribute(deckNorm, 3));
      deckGeo.setIndex(deckIdx);
      this.worldGroup.add(new THREE.Mesh(deckGeo, concreteMat));
    }

    if (postMatrices.length > 0) {
      const postGeo = new THREE.BoxGeometry(0.16, 1.15, 0.16);
      postGeo.translate(0, 0.575, 0);
      const postInst = new THREE.InstancedMesh(postGeo, metalMat, postMatrices.length);
      postMatrices.forEach((m, i) => postInst.setMatrixAt(i, m));
      postInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(postInst);
    }

    if (reflectorMatrices.length > 0) {
      const refGeo = new THREE.BoxGeometry(0.12, 0.14, 0.42);
      const refMat = new THREE.MeshStandardMaterial({
        color: 0xffd266,
        emissive: 0xffaa22,
        emissiveIntensity: 0.95,
      });
      this.registerEmissive(refMat, 1.25);
      const refInst = new THREE.InstancedMesh(refGeo, refMat, reflectorMatrices.length);
      reflectorMatrices.forEach((m, i) => refInst.setMatrixAt(i, m));
      refInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(refInst);
    }

    if (pillarMatrices.length > 0) {
      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      const pilInst = new THREE.InstancedMesh(unitBox, concreteMat, pillarMatrices.length);
      pillarMatrices.forEach((m, i) => pilInst.setMatrixAt(i, m));
      pilInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(pilInst);
    }
    if (capMatrices.length > 0) {
      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      const capInst = new THREE.InstancedMesh(unitBox, concreteMat, capMatrices.length);
      capMatrices.forEach((m, i) => capInst.setMatrixAt(i, m));
      capInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(capInst);
    }
  }

  private buildTunnels(): void {
    const physicalSpans = this.tunnelSpans.filter((sp) => sp.hasPhysicalTunnel);
    if (physicalSpans.length === 0) return;

    const ceilH = TrackSystem.TUNNEL_CEILING_HEIGHT;
    const wallH = ceilH * 0.64;

    const shellPos: number[] = [];
    const shellNorm: number[] = [];
    const shellIdx: number[] = [];

    const stripePos: number[] = [];
    const stripeNorm: number[] = [];
    const stripeIdx: number[] = [];

    const lightMatrices: THREE.Matrix4[] = [];
    const ribMatrices: THREE.Matrix4[] = [];
    const portalMatrices: THREE.Matrix4[] = [];

    const pushQuad = (
      arrPos: number[],
      arrNorm: number[],
      arrIdx: number[],
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      d: THREE.Vector3,
      n: THREE.Vector3
    ) => {
      const base = arrPos.length / 3;
      arrPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      arrNorm.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
      arrIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const s0 = this.sample(0);
    const s1 = this.sample(0);
    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();

    for (const span of physicalSpans) {
      const spanLen = Math.max(10, span.endS - span.startS);
      const steps = Math.max(8, Math.round(spanLen / 5.0));

      for (let i = 0; i < steps; i++) {
        const aS = span.startS + (i / steps) * spanLen;
        const bS = span.startS + ((i + 1) / steps) * spanLen;
        this.sample(aS, s0);
        this.sample(bS, s1);

        const w0 = s0.roadHalfWidth + s0.sidewalkWidth + 0.15;
        const w1 = s1.roadHalfWidth + s1.sidewalkWidth + 0.15;
        const topW0 = w0 * 0.78;
        const topW1 = w1 * 0.78;

        // Profile points (left floor -> left knee -> left ceiling -> right ceiling -> right knee -> right floor)
        const p0L0 = s0.pos.clone().addScaledVector(s0.right, -w0);
        const p0L1 = s0.pos.clone().addScaledVector(s0.right, -w0).addScaledVector(s0.up, wallH);
        const p0L2 = s0.pos.clone().addScaledVector(s0.right, -topW0).addScaledVector(s0.up, ceilH);
        const p0R2 = s0.pos.clone().addScaledVector(s0.right, topW0).addScaledVector(s0.up, ceilH);
        const p0R1 = s0.pos.clone().addScaledVector(s0.right, w0).addScaledVector(s0.up, wallH);
        const p0R0 = s0.pos.clone().addScaledVector(s0.right, w0);

        const p1L0 = s1.pos.clone().addScaledVector(s1.right, -w1);
        const p1L1 = s1.pos.clone().addScaledVector(s1.right, -w1).addScaledVector(s1.up, wallH);
        const p1L2 = s1.pos.clone().addScaledVector(s1.right, -topW1).addScaledVector(s1.up, ceilH);
        const p1R2 = s1.pos.clone().addScaledVector(s1.right, topW1).addScaledVector(s1.up, ceilH);
        const p1R1 = s1.pos.clone().addScaledVector(s1.right, w1).addScaledVector(s1.up, wallH);
        const p1R0 = s1.pos.clone().addScaledVector(s1.right, w1);

        const nRight = s0.right.clone();
        const nLeft = s0.right.clone().negate();
        const nDown = s0.up.clone().negate();
        const nChamL = nRight.clone().add(nDown).normalize();
        const nChamR = nLeft.clone().add(nDown).normalize();

        pushQuad(shellPos, shellNorm, shellIdx, p0L0, p0L1, p1L1, p1L0, nRight);
        pushQuad(shellPos, shellNorm, shellIdx, p0L1, p0L2, p1L2, p1L1, nChamL);
        pushQuad(shellPos, shellNorm, shellIdx, p0L2, p0R2, p1R2, p1L2, nDown);
        pushQuad(shellPos, shellNorm, shellIdx, p0R2, p0R1, p1R1, p1R2, nChamR);
        pushQuad(shellPos, shellNorm, shellIdx, p0R1, p0R0, p1R0, p1R1, nLeft);

        // Emissive safety curb stripe along lower tunnel walls for clear edge readability
        for (const side of [-1, 1]) {
          const stBot0 = s0.pos.clone().addScaledVector(s0.right, side * (w0 - 0.08)).addScaledVector(s0.up, 0.75);
          const stTop0 = s0.pos.clone().addScaledVector(s0.right, side * (w0 - 0.08)).addScaledVector(s0.up, 1.05);
          const stBot1 = s1.pos.clone().addScaledVector(s1.right, side * (w1 - 0.08)).addScaledVector(s1.up, 0.75);
          const stTop1 = s1.pos.clone().addScaledVector(s1.right, side * (w1 - 0.08)).addScaledVector(s1.up, 1.05);
          pushQuad(stripePos, stripeNorm, stripeIdx, stBot0, stTop0, stTop1, stBot1, s0.right.clone().multiplyScalar(-side));
        }
      }

      // Fast-paced emissive ceiling light strips every ~9.5m
      const lightSpacing = 9.5;
      const lightCount = Math.max(2, Math.floor(spanLen / lightSpacing));
      for (let li = 0; li < lightCount; li++) {
        const ls = span.startS + (li + 0.5) * (spanLen / lightCount);
        this.sample(ls, s0);
        basis.makeBasis(s0.right.clone().negate(), s0.up, s0.tangent);
        for (const laneOff of [-s0.roadHalfWidth * 0.48, s0.roadHalfWidth * 0.48]) {
          dummy.position
            .copy(s0.pos)
            .addScaledVector(s0.right, laneOff)
            .addScaledVector(s0.up, ceilH - 0.22);
          dummy.quaternion.setFromRotationMatrix(basis);
          dummy.scale.set(1.1, 0.16, 4.4);
          dummy.updateMatrix();
          lightMatrices.push(dummy.matrix.clone());
        }
      }

      // Structural interior arch ribs every ~14m
      const ribSpacing = 14.0;
      const ribCount = Math.max(2, Math.floor(spanLen / ribSpacing));
      for (let ri = 0; ri <= ribCount; ri++) {
        const rs = span.startS + (ri / ribCount) * spanLen;
        this.sample(rs, s0);
        basis.makeBasis(s0.right.clone().negate(), s0.up, s0.tangent);
        const w = s0.roadHalfWidth + s0.sidewalkWidth;
        // Top beam rib
        dummy.position.copy(s0.pos).addScaledVector(s0.up, ceilH - 0.32);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(w * 1.62, 0.55, 0.72);
        dummy.updateMatrix();
        ribMatrices.push(dummy.matrix.clone());
      }

      // Entrance & exit concrete portal headers
      for (const portalS of [span.startS, span.endS]) {
        this.sample(portalS, s0);
        basis.makeBasis(s0.right.clone().negate(), s0.up, s0.tangent);
        const w = s0.roadHalfWidth + s0.sidewalkWidth + 1.4;
        dummy.position.copy(s0.pos).addScaledVector(s0.up, ceilH + 0.9);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(w * 2.1, 2.4, 2.2);
        dummy.updateMatrix();
        portalMatrices.push(dummy.matrix.clone());
      }
    }

    const shellGeo = new THREE.BufferGeometry();
    shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(shellPos, 3));
    shellGeo.setAttribute('normal', new THREE.Float32BufferAttribute(shellNorm, 3));
    shellGeo.setIndex(shellIdx);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x35394a,
      roughness: 0.78,
      metalness: 0.14,
      side: THREE.DoubleSide,
    });
    this.worldGroup.add(new THREE.Mesh(shellGeo, shellMat));

    const stripeGeo = new THREE.BufferGeometry();
    stripeGeo.setAttribute('position', new THREE.Float32BufferAttribute(stripePos, 3));
    stripeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(stripeNorm, 3));
    stripeGeo.setIndex(stripeIdx);
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xffb844,
      emissive: 0xff8c22,
      emissiveIntensity: 0.85,
      side: THREE.DoubleSide,
    });
    this.registerEmissive(stripeMat, 1.2);
    this.worldGroup.add(new THREE.Mesh(stripeGeo, stripeMat));

    const unitBox = new THREE.BoxGeometry(1, 1, 1);

    if (lightMatrices.length > 0) {
      const lightMat = new THREE.MeshStandardMaterial({
        color: 0xf4fbff,
        emissive: 0xd8f2ff,
        emissiveIntensity: 1.2,
      });
      this.registerEmissive(lightMat, 1.2);
      const lightInst = new THREE.InstancedMesh(unitBox, lightMat, lightMatrices.length);
      lightMatrices.forEach((m, i) => lightInst.setMatrixAt(i, m));
      lightInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(lightInst);
    }

    if (ribMatrices.length > 0) {
      const ribMat = new THREE.MeshStandardMaterial({
        color: 0x222533,
        roughness: 0.65,
        metalness: 0.35,
      });
      const ribInst = new THREE.InstancedMesh(unitBox, ribMat, ribMatrices.length);
      ribMatrices.forEach((m, i) => ribInst.setMatrixAt(i, m));
      ribInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(ribInst);
    }

    if (portalMatrices.length > 0) {
      const portalMat = new THREE.MeshStandardMaterial({
        color: 0x4b5060,
        roughness: 0.82,
        metalness: 0.12,
      });
      const portalInst = new THREE.InstancedMesh(unitBox, portalMat, portalMatrices.length);
      portalMatrices.forEach((m, i) => portalInst.setMatrixAt(i, m));
      portalInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(portalInst);
    }
  }

  // ==================== RURAL COUNTRYSIDE MODULAR SCENERY ====================

  private buildRuralFieldsTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Sunlit green pasture base
    ctx.fillStyle = '#6c8d3f';
    ctx.fillRect(0, 0, size, size);

    // Patchwork of green & golden agricultural crop fields
    const patches = [
      { x: 0, y: 0, w: 256, h: 256, base: '#6f9241', stripe: '#5f8035', horizontal: true },
      { x: 256, y: 0, w: 256, h: 256, base: '#b9a24b', stripe: '#a68e3b', horizontal: false },
      { x: 0, y: 256, w: 256, h: 256, base: '#8da143', stripe: '#7a8e36', horizontal: false },
      { x: 256, y: 256, w: 256, h: 256, base: '#5f843a', stripe: '#527430', horizontal: true },
    ];
    for (const p of patches) {
      ctx.fillStyle = p.base;
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.fillStyle = p.stripe;
      if (p.horizontal) {
        for (let y = p.y; y < p.y + p.h; y += 16) {
          ctx.fillRect(p.x, y, p.w, 6);
        }
      } else {
        for (let x = p.x; x < p.x + p.w; x += 16) {
          ctx.fillRect(x, p.y, 6, p.h);
        }
      }
    }

    // Subtle dusty dirt farm lanes dividing fields
    ctx.fillStyle = 'rgba(148, 122, 82, 0.42)';
    ctx.fillRect(252, 0, 8, size);
    ctx.fillRect(0, 252, size, 8);

    // Organic grass/soil dabs for natural variation
    for (let i = 0; i < 420; i++) {
      const x = (i * 97 + 13) % size;
      const y = (i * 151 + 41) % size;
      const w = 8 + (i % 18);
      const h = 6 + ((i * 3) % 14);
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(188, 168, 78, 0.14)'
          : i % 3 === 1
          ? 'rgba(66, 98, 38, 0.16)'
          : 'rgba(128, 152, 68, 0.14)';
      ctx.fillRect(x, y, w, h);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(24, 24);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildRuralGround(): void {
    const g = this.config.theme.ground;
    const fieldsTex = this.buildRuralFieldsTexture();
    const groundSize = Math.max(4200, g.sandRadius * 4);
    const groundGeo = new THREE.PlaneGeometry(groundSize, groundSize, 1, 1);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      map: fieldsTex,
      roughness: 0.94,
      metalness: 0.0,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.set(g.sandPos[0], g.sandPos[1], g.sandPos[2]);
    groundMesh.receiveShadow = true;
    this.worldGroup.add(groundMesh);
  }

  private buildRuralFieldsScenery(): void {
    const hasRural = this.segmentRanges.some(
      (r) => r.config.edgeType === 'rural_fields' || r.config.edgeType === 'rural_farm'
    );
    if (!hasRural) return;

    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const sNext = this.sample(0);
    const basis = new THREE.Matrix4();
    const segDir = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);

    // 1. Wooden fences (mourões + travessas) along both sides of rural segments
    const fencePostMatrices: THREE.Matrix4[] = [];
    const fenceRailMatrices: THREE.Matrix4[] = [];
    const fenceSpacing = 6.0;
    const fenceCount = Math.max(20, Math.round(this.totalLength / fenceSpacing));

    for (let i = 0; i < fenceCount; i++) {
      const s0 = (i / fenceCount) * this.totalLength;
      const s1 = ((i + 1) / fenceCount) * this.totalLength;
      this.sample(s0, sTemp);
      if (sTemp.edgeType !== 'rural_fields' && sTemp.edgeType !== 'rural_farm') continue;
      this.sample(s1, sNext);
      const nextIsRural = sNext.edgeType === 'rural_fields' || sNext.edgeType === 'rural_farm';

      const fenceOff0 = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 1.15;
      const fenceOff1 = sNext.roadHalfWidth + sNext.sidewalkWidth + 1.15;
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);

      for (const side of [-1, 1]) {
        const p0 = sTemp.pos.clone().addScaledVector(sTemp.right, side * fenceOff0);
        p0.y -= 0.14;

        dummy.position.copy(p0);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        fencePostMatrices.push(dummy.matrix.clone());

        if (nextIsRural) {
          const p1 = sNext.pos.clone().addScaledVector(sNext.right, side * fenceOff1);
          p1.y -= 0.14;
          segDir.subVectors(p1, p0);
          const spanLen = segDir.length();
          if (spanLen > 0.5 && spanLen < 14) {
            const mid = p0.clone().addScaledVector(segDir, 0.5);
            const fwd = segDir.clone().normalize();
            const rgt = new THREE.Vector3().crossVectors(fwd, upVec).normalize();
            const locUp = new THREE.Vector3().crossVectors(rgt, fwd).normalize();
            basis.makeBasis(rgt.negate(), locUp, fwd);

            for (const railY of [0.54, 1.04]) {
              dummy.position.copy(mid);
              dummy.position.y += railY;
              dummy.quaternion.setFromRotationMatrix(basis);
              dummy.scale.set(1, 1, spanLen + 0.12);
              dummy.updateMatrix();
              fenceRailMatrices.push(dummy.matrix.clone());
            }
          }
        }
      }
    }

    const woodPostMat = new THREE.MeshStandardMaterial({
      color: 0x7a593a,
      roughness: 0.92,
      metalness: 0.02,
    });
    const woodRailMat = new THREE.MeshStandardMaterial({
      color: 0x916c48,
      roughness: 0.9,
      metalness: 0.02,
    });

    if (fencePostMatrices.length > 0) {
      const postGeo = new THREE.BoxGeometry(0.18, 1.38, 0.18);
      postGeo.translate(0, 0.69, 0);
      const postInst = new THREE.InstancedMesh(postGeo, woodPostMat, fencePostMatrices.length);
      fencePostMatrices.forEach((m, i) => postInst.setMatrixAt(i, m));
      postInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(postInst);
    }
    if (fenceRailMatrices.length > 0) {
      const railGeo = new THREE.BoxGeometry(0.08, 0.13, 1.0);
      const railInst = new THREE.InstancedMesh(railGeo, woodRailMat, fenceRailMatrices.length);
      fenceRailMatrices.forEach((m, i) => railInst.setMatrixAt(i, m));
      railInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(railInst);
    }

    // 2. Simple wooden utility poles along the shoulder (no night light pools / neon)
    const poleMatrices: THREE.Matrix4[] = [];
    const crossarmMatrices: THREE.Matrix4[] = [];
    const poleSpacing = Math.max(24, this.config.spawning.scenery.streetlightSpacingMeters);
    const poleCount = Math.max(10, Math.round(this.totalLength / poleSpacing));
    for (let i = 0; i < poleCount; i++) {
      const s = (i / poleCount) * this.totalLength + 12;
      this.sample(s, sTemp);
      if (sTemp.edgeType !== 'rural_fields' && sTemp.edgeType !== 'rural_farm') continue;
      // Place wooden utility poles cleanly along the right shoulder (alternating occasionally)
      const side = 1;
      const poleDist = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 2.35;
      const basePos = sTemp.pos.clone().addScaledVector(sTemp.right, side * poleDist);
      basePos.y -= 0.4;
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);

      dummy.position.copy(basePos);
      dummy.quaternion.setFromRotationMatrix(basis);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleMatrices.push(dummy.matrix.clone());

      dummy.position.copy(basePos);
      dummy.position.y += 7.6;
      dummy.updateMatrix();
      crossarmMatrices.push(dummy.matrix.clone());
    }

    if (poleMatrices.length > 0) {
      const poleGeo = new THREE.CylinderGeometry(0.12, 0.2, 8.4, 6);
      poleGeo.translate(0, 4.2, 0);
      const poleMat = new THREE.MeshStandardMaterial({
        color: 0x6b5038,
        roughness: 0.94,
        metalness: 0.02,
      });
      const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, poleMatrices.length);
      poleMatrices.forEach((m, i) => poleInst.setMatrixAt(i, m));
      poleInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(poleInst);

      const armGeo = new THREE.BoxGeometry(2.1, 0.16, 0.16);
      const armInst = new THREE.InstancedMesh(armGeo, woodRailMat, crossarmMatrices.length);
      crossarmMatrices.forEach((m, i) => armInst.setMatrixAt(i, m));
      armInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(armInst);
    }

    // 3. Grouped low-poly trees (broad deciduous + cypress/pine) & bushes outside the fence line
    const trunkMatrices: THREE.Matrix4[] = [];
    const deciduousMatrices: THREE.Matrix4[] = [];
    const deciduousColors: THREE.Color[] = [];
    const pineMatrices: THREE.Matrix4[] = [];
    const pineColors: THREE.Color[] = [];
    const bushMatrices: THREE.Matrix4[] = [];
    const bushColors: THREE.Color[] = [];

    const foliagePalette = [
      new THREE.Color(0x4c7c32),
      new THREE.Color(0x5c8c38),
      new THREE.Color(0x3f6b2c),
      new THREE.Color(0x6d963e),
      new THREE.Color(0x88993c),
      new THREE.Color(0x9e8c34),
    ];

    const groveSpacing = 32;
    const groveCount = Math.max(12, Math.round(this.totalLength / groveSpacing));
    for (let i = 0; i < groveCount; i++) {
      const s = (i / groveCount) * this.totalLength + 9;
      this.sample(s, sTemp);
      if (sTemp.edgeType !== 'rural_fields' && sTemp.edgeType !== 'rural_farm') continue;

      const edgeClear = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 5.2;
      for (const side of [-1, 1]) {
        // Leave occasional open vistas over the golden/green fields & farm landmarks
        const seed = i * 17 + (side > 0 ? 7 : 3);
        if (sTemp.edgeType === 'rural_farm' && seed % 3 === 0) continue;
        if (seed % 4 === 1) continue;

        const baseOff = edgeClear + 3.5 + ((seed * 13) % 26);
        const clusterSize = 2 + (seed % 3);

        for (let t = 0; t < clusterSize; t++) {
          const latJitter = ((t * 7 + seed) % 11) - 4.0;
          const sJitter = (((t * 11 + seed) % 13) - 6.0) * 1.1;
          const dist = Math.max(edgeClear, baseOff + latJitter);
          const pos = sTemp.pos
            .clone()
            .addScaledVector(sTemp.right, side * dist)
            .addScaledVector(sTemp.tangent, sJitter);
          pos.y = Math.min(pos.y - 0.5, this.config.theme.ground.sandPos[1] + 0.05);

          const sc = 0.85 + ((seed + t * 5) % 9) * 0.09;
          const isPine = (seed + t) % 3 === 0;
          const yaw = ((seed * 1.3 + t * 2.1) % 6.28);

          // Trunk
          dummy.position.copy(pos);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(sc, sc * (isPine ? 1.0 : 1.15), sc);
          dummy.updateMatrix();
          trunkMatrices.push(dummy.matrix.clone());

          const col = foliagePalette[(seed + t * 2) % foliagePalette.length];
          if (isPine) {
            dummy.position.set(pos.x, pos.y + 3.2 * sc, pos.z);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(sc * 1.05, sc * 1.25, sc * 1.05);
            dummy.updateMatrix();
            pineMatrices.push(dummy.matrix.clone());
            pineColors.push(col);
          } else {
            dummy.position.set(pos.x, pos.y + 4.4 * sc, pos.z);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(sc * 1.35, sc * 1.05, sc * 1.35);
            dummy.updateMatrix();
            deciduousMatrices.push(dummy.matrix.clone());
            deciduousColors.push(col);
          }
        }

        // Low-poly bushes clustered around the grove base
        for (let b = 0; b < 2; b++) {
          const bDist = Math.max(edgeClear - 1.2, baseOff - 2.2 + ((seed + b * 7) % 9));
          const bPos = sTemp.pos
            .clone()
            .addScaledVector(sTemp.right, side * bDist)
            .addScaledVector(sTemp.tangent, (b === 0 ? -3.4 : 3.6));
          bPos.y = Math.min(bPos.y - 0.35, this.config.theme.ground.sandPos[1] + 0.1);
          const bSc = 0.85 + ((seed + b * 3) % 5) * 0.16;
          dummy.position.copy(bPos);
          dummy.rotation.set(0, (seed + b) * 1.4, 0);
          dummy.scale.set(bSc * 1.35, bSc * 0.82, bSc * 1.25);
          dummy.updateMatrix();
          bushMatrices.push(dummy.matrix.clone());
          bushColors.push(foliagePalette[(seed + b + 1) % foliagePalette.length]);
        }
      }
    }

    const emitColoredInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
      colors?: THREE.Color[]
    ) => {
      if (mats.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, mats.length);
      for (let i = 0; i < mats.length; i++) {
        inst.setMatrixAt(i, mats[i]);
        if (colors && colors[i]) inst.setColorAt(i, colors[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.worldGroup.add(inst);
    };

    const trunkGeo = new THREE.CylinderGeometry(0.24, 0.42, 3.6, 6);
    trunkGeo.translate(0, 1.8, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4c32, roughness: 0.94, metalness: 0.0 });
    emitColoredInst(trunkGeo, trunkMat, trunkMatrices);

    const canopyGeo = new THREE.DodecahedronGeometry(2.35, 0);
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      flatShading: true,
    });
    emitColoredInst(canopyGeo, foliageMat, deciduousMatrices, deciduousColors);

    const pineGeo = new THREE.ConeGeometry(2.4, 6.4, 6);
    pineGeo.translate(0, 2.2, 0);
    emitColoredInst(pineGeo, foliageMat, pineMatrices, pineColors);

    const bushGeo = new THREE.DodecahedronGeometry(1.35, 0);
    bushGeo.translate(0, 0.72, 0);
    emitColoredInst(bushGeo, foliageMat, bushMatrices, bushColors);
  }

  private buildRuralFarmScenery(): void {
    const farmRanges = this.segmentRanges.filter((r) => r.config.edgeType === 'rural_farm');
    if (farmRanges.length === 0) return;

    const barnBodyMatrices: THREE.Matrix4[] = [];
    const barnBodyColors: THREE.Color[] = [];
    const barnRoofMatrices: THREE.Matrix4[] = [];
    const barnTrimMatrices: THREE.Matrix4[] = [];
    const siloBodyMatrices: THREE.Matrix4[] = [];
    const siloRoofMatrices: THREE.Matrix4[] = [];
    const hayBaleMatrices: THREE.Matrix4[] = [];

    const barnPalette = [
      new THREE.Color(0x9e3528), // Classic rustic red barn
      new THREE.Color(0x8a5b3c), // Weathered timber shed
      new THREE.Color(0xa64632), // Warm terracotta barn
    ];

    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();
    const groundY = this.config.theme.ground.sandPos[1];
    let farmIdx = 0;

    for (const range of farmRanges) {
      // Place 1–2 farmsteads (barn + silo + hay bales) per rural_farm segment, safely set back from the road
      const slots = Math.max(1, Math.floor(range.length / 135));
      for (let k = 0; k < slots; k++) {
        farmIdx++;
        const s = range.startS + (k + 0.5) * (range.length / slots);
        this.sample(s, sTemp);
        const side = farmIdx % 2 === 0 ? 1 : -1;
        const safeOffset = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 24 + (farmIdx % 3) * 5;
        const basePos = sTemp.pos.clone().addScaledVector(sTemp.right, side * safeOffset);
        basePos.y = Math.min(basePos.y - 0.6, groundY + 0.05);

        basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
        const qRoad = new THREE.Quaternion().setFromRotationMatrix(basis);

        // Low-poly barn / shed body
        const bw = 12.5 + (farmIdx % 2) * 3.0;
        const bh = 6.8 + (farmIdx % 2) * 1.2;
        const bd = 18.0 + (farmIdx % 3) * 3.0;
        dummy.position.copy(basePos);
        dummy.quaternion.copy(qRoad);
        dummy.scale.set(bw, bh, bd);
        dummy.updateMatrix();
        barnBodyMatrices.push(dummy.matrix.clone());
        barnBodyColors.push(barnPalette[farmIdx % barnPalette.length]);

        // Pitched gable roof prism sitting on top of the barn
        dummy.position.set(basePos.x, basePos.y + bh, basePos.z);
        dummy.quaternion.copy(qRoad);
        dummy.scale.set(bw + 1.2, 3.6, bd + 1.2);
        dummy.updateMatrix();
        barnRoofMatrices.push(dummy.matrix.clone());

        // White barn door trim facing the road
        dummy.position
          .copy(basePos)
          .addScaledVector(sTemp.right, -side * (bw * 0.5 + 0.14));
        dummy.position.y = basePos.y + bh * 0.34;
        dummy.quaternion.copy(qRoad);
        dummy.scale.set(0.24, bh * 0.64, 4.2);
        dummy.updateMatrix();
        barnTrimMatrices.push(dummy.matrix.clone());

        // Cylindrical metallic silo positioned beside the barn
        const siloPos = basePos
          .clone()
          .addScaledVector(sTemp.tangent, bd * 0.5 + 5.2)
          .addScaledVector(sTemp.right, side * 1.5);
        const siloH = 13.5 + (farmIdx % 3) * 2.2;
        dummy.position.set(siloPos.x, basePos.y, siloPos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(3.2, siloH, 3.2);
        dummy.updateMatrix();
        siloBodyMatrices.push(dummy.matrix.clone());

        dummy.position.set(siloPos.x, basePos.y + siloH, siloPos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(3.45, 2.8, 3.45);
        dummy.updateMatrix();
        siloRoofMatrices.push(dummy.matrix.clone());

        // Cluster of golden hay bales nearer the pasture fence (still well outside the shoulder)
        const hayAnchor = sTemp.pos
          .clone()
          .addScaledVector(sTemp.right, side * (sTemp.roadHalfWidth + sTemp.sidewalkWidth + 10.5))
          .addScaledVector(sTemp.tangent, -12);
        hayAnchor.y = Math.min(hayAnchor.y - 0.35, groundY + 0.05);
        const baleOffsets: Array<[number, number, number, number]> = [
          [0, 0.95, 0, 0.2],
          [2.2, 0.95, 1.4, -0.4],
          [-2.1, 0.95, 1.8, 0.6],
          [0.9, 2.75, 0.8, 0.1],
        ];
        for (const [ox, oy, oz, yawOff] of baleOffsets) {
          dummy.position
            .copy(hayAnchor)
            .addScaledVector(sTemp.right, side * ox)
            .addScaledVector(sTemp.tangent, oz);
          dummy.position.y = hayAnchor.y + oy;
          dummy.quaternion.copy(qRoad);
          dummy.rotateY(yawOff);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          hayBaleMatrices.push(dummy.matrix.clone());
        }
      }
    }

    const emitInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
      colors?: THREE.Color[]
    ) => {
      if (mats.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, mats.length);
      for (let i = 0; i < mats.length; i++) {
        inst.setMatrixAt(i, mats[i]);
        if (colors && colors[i]) inst.setColorAt(i, colors[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.worldGroup.add(inst);
    };

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0.5, 0);
    const barnBodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.04,
    });
    emitInst(unitBox, barnBodyMat, barnBodyMatrices, barnBodyColors);

    // Gable roof triangular prism (width=1 along X, height=1 along Y, length=1 along Z)
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-0.5, 0);
    roofShape.lineTo(0.5, 0);
    roofShape.lineTo(0, 1);
    roofShape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 1, bevelEnabled: false });
    gableGeo.translate(0, 0, -0.5);
    const barnRoofMat = new THREE.MeshStandardMaterial({
      color: 0x454a52,
      roughness: 0.62,
      metalness: 0.35,
    });
    emitInst(gableGeo, barnRoofMat, barnRoofMatrices);

    const barnTrimMat = new THREE.MeshStandardMaterial({
      color: 0xe8e2d6,
      roughness: 0.85,
      metalness: 0.02,
    });
    const trimBox = new THREE.BoxGeometry(1, 1, 1);
    emitInst(trimBox, barnTrimMat, barnTrimMatrices);

    // Metallic silos
    const siloCylGeo = new THREE.CylinderGeometry(1, 1, 1, 12);
    siloCylGeo.translate(0, 0.5, 0);
    const siloMat = new THREE.MeshStandardMaterial({
      color: 0xbcc4cc,
      roughness: 0.36,
      metalness: 0.68,
    });
    emitInst(siloCylGeo, siloMat, siloBodyMatrices);

    const siloRoofGeo = new THREE.ConeGeometry(1, 1, 12);
    siloRoofGeo.translate(0, 0.5, 0);
    const siloRoofMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4ae,
      roughness: 0.42,
      metalness: 0.62,
    });
    emitInst(siloRoofGeo, siloRoofMat, siloRoofMatrices);

    // Golden cylindrical hay bales lying on their side
    const hayGeo = new THREE.CylinderGeometry(0.95, 0.95, 1.75, 10);
    hayGeo.rotateZ(Math.PI / 2);
    const hayMat = new THREE.MeshStandardMaterial({
      color: 0xd8b24c,
      roughness: 0.96,
      metalness: 0.0,
    });
    emitInst(hayGeo, hayMat, hayBaleMatrices);
  }

  private buildHorizonHills(): void {
    // Compute circuit centroid & max radius so the distant serra ring cleanly frames the entire track
    let cx = 0;
    let cz = 0;
    for (const s of this.samples) {
      cx += s.pos.x;
      cz += s.pos.z;
    }
    cx /= Math.max(1, this.samples.length);
    cz /= Math.max(1, this.samples.length);

    let maxR = 420;
    for (const s of this.samples) {
      const r = Math.hypot(s.pos.x - cx, s.pos.z - cz);
      if (r > maxR) maxR = r;
    }

    const baseY = this.config.theme.ground.sandPos[1] - 4.0;
    const layers = [
      { radius: maxR + 280, minH: 38, ampH: 48, segs: 64, color: 0x6f9688, phase: 0.4 },
      { radius: maxR + 460, minH: 76, ampH: 74, segs: 72, color: 0x7ea0ac, phase: 2.1 },
    ];

    for (const layer of layers) {
      const positions: number[] = [];
      const indices: number[] = [];
      const { radius, minH, ampH, segs, color, phase } = layer;

      for (let i = 0; i <= segs; i++) {
        const angle = (i / segs) * Math.PI * 2;
        const rJitter = radius + Math.sin(angle * 3 + phase) * 38 + Math.cos(angle * 5 - phase) * 24;
        const x = cx + Math.cos(angle) * rJitter;
        const z = cz + Math.sin(angle) * rJitter;

        // Smooth rolling serra profile using layered sine harmonics
        const ridge =
          0.5 +
          0.26 * Math.sin(angle * 4 + phase) +
          0.16 * Math.sin(angle * 7 - phase * 1.4) +
          0.08 * Math.cos(angle * 11 + phase * 0.7);
        const topY = baseY + minH + Math.max(0, ridge) * ampH;

        // Bottom vertex & crest vertex
        positions.push(x, baseY, z);
        positions.push(x, topY, z);

        if (i < segs) {
          const b = i * 2;
          indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.96,
        metalness: 0.0,
        flatShading: true,
        side: THREE.DoubleSide,
        fog: true,
      });
      this.worldGroup.add(new THREE.Mesh(geo, mat));
    }
  }

  // ==================== FREEWAY MODULAR SCENERY (ISOLATED) ====================

  private buildFreewayGround(): void {
    const g = this.config.theme.ground;
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Muted dark early-morning grass & scrubland base (no ocean, no beach sand, no farm patchwork)
    ctx.fillStyle = '#253127';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 480; i++) {
      const x = (i * 97 + 19) % size;
      const y = (i * 151 + 37) % size;
      const w = 10 + (i % 24);
      const h = 8 + ((i * 5) % 18);
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(46, 62, 46, 0.34)'
          : i % 3 === 1
          ? 'rgba(26, 36, 30, 0.38)'
          : 'rgba(56, 64, 48, 0.24)';
      ctx.fillRect(x, y, w, h);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(32, 32);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;

    const groundSize = Math.max(4800, g.sandRadius * 3.6);
    const groundGeo = new THREE.PlaneGeometry(groundSize, groundSize, 1, 1);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.96,
      metalness: 0.0,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.set(g.sandPos[0], g.sandPos[1], g.sandPos[2]);
    groundMesh.receiveShadow = true;
    this.worldGroup.add(groundMesh);
  }

  private buildFreewayGuardrailsAndFence(): void {
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const sNext = this.sample(0);
    const basis = new THREE.Matrix4();
    const segDir = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);

    // 1. Metallic W-beam guardrail along outer shoulder edges (InstancedMesh)
    const grPostMats: THREE.Matrix4[] = [];
    const grBeamMats: THREE.Matrix4[] = [];
    const fencePostMats: THREE.Matrix4[] = [];
    const fencePanelMats: THREE.Matrix4[] = [];

    const step = 6.5;
    const count = Math.max(40, Math.round(this.totalLength / step));

    // Skip guardrail on the toll plaza apron so booths/canopy sit cleanly
    const tollRange = this.segmentRanges[6];
    const tollCenterS = tollRange ? tollRange.startS + tollRange.length * 0.5 : -9999;

    for (let i = 0; i < count; i++) {
      const s0 = (i / count) * this.totalLength;
      const s1 = ((i + 1) / count) * this.totalLength;
      if (Math.abs(this.signedWrapDelta(s0, tollCenterS)) < 26) continue;

      this.sample(s0, sTemp);
      this.sample(s1, sNext);
      const off0 = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 0.28;
      const off1 = sNext.roadHalfWidth + sNext.sidewalkWidth + 0.28;
      const fenceOff0 = off0 + 6.4;
      const fenceOff1 = off1 + 6.4;
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);

      for (const side of [-1, 1]) {
        const p0 = sTemp.pos.clone().addScaledVector(sTemp.right, side * off0);
        const p1 = sNext.pos.clone().addScaledVector(sNext.right, side * off1);

        // Guardrail post
        dummy.position.copy(p0);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        grPostMats.push(dummy.matrix.clone());

        // Guardrail beam span
        segDir.subVectors(p1, p0);
        const spanLen = segDir.length();
        if (spanLen > 0.5 && spanLen < 16) {
          const mid = p0.clone().addScaledVector(segDir, 0.5);
          const fwd = segDir.clone().normalize();
          const rgt = new THREE.Vector3().crossVectors(fwd, upVec).normalize();
          const locUp = new THREE.Vector3().crossVectors(rgt, fwd).normalize();
          basis.makeBasis(rgt.negate(), locUp, fwd);

          dummy.position.copy(mid);
          dummy.position.y += 0.62;
          dummy.quaternion.setFromRotationMatrix(basis);
          dummy.scale.set(1, 1, spanLen + 0.08);
          dummy.updateMatrix();
          grBeamMats.push(dummy.matrix.clone());
        }

        // Perimeter wire-mesh fence (tela metálica) every 2nd step outside the grass embankment
        if (i % 2 === 0) {
          const f0 = sTemp.pos.clone().addScaledVector(sTemp.right, side * fenceOff0);
          f0.y = Math.min(f0.y - 1.1, this.config.theme.ground.sandPos[1] + 0.15);
          const f1 = sNext.pos.clone().addScaledVector(sNext.right, side * fenceOff1);
          f1.y = Math.min(f1.y - 1.1, this.config.theme.ground.sandPos[1] + 0.15);

          dummy.position.copy(f0);
          dummy.quaternion.setFromRotationMatrix(basis);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          fencePostMats.push(dummy.matrix.clone());

          segDir.subVectors(f1, f0);
          const fSpan = segDir.length();
          if (fSpan > 0.5 && fSpan < 20) {
            const fMid = f0.clone().addScaledVector(segDir, 0.5);
            const fFwd = segDir.clone().normalize();
            const fRgt = new THREE.Vector3().crossVectors(fFwd, upVec).normalize();
            const fUp = new THREE.Vector3().crossVectors(fRgt, fFwd).normalize();
            basis.makeBasis(fRgt.negate(), fUp, fFwd);

            dummy.position.copy(fMid);
            dummy.position.y += 0.95;
            dummy.quaternion.setFromRotationMatrix(basis);
            dummy.scale.set(1, 1, fSpan * 2.02);
            dummy.updateMatrix();
            fencePanelMats.push(dummy.matrix.clone());
          }
        }
      }
    }

    const metalPostMat = new THREE.MeshStandardMaterial({
      color: 0x6e7680,
      metalness: 0.68,
      roughness: 0.42,
    });
    const metalBeamMat = new THREE.MeshStandardMaterial({
      color: 0xaab2bc,
      metalness: 0.72,
      roughness: 0.34,
    });

    if (grPostMats.length > 0) {
      const postGeo = new THREE.BoxGeometry(0.14, 0.92, 0.14);
      postGeo.translate(0, 0.46, 0);
      const postInst = new THREE.InstancedMesh(postGeo, metalPostMat, grPostMats.length);
      grPostMats.forEach((m, i) => postInst.setMatrixAt(i, m));
      postInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(postInst);
    }

    if (grBeamMats.length > 0) {
      const beamGeo = new THREE.BoxGeometry(0.16, 0.34, 1.0);
      const beamInst = new THREE.InstancedMesh(beamGeo, metalBeamMat, grBeamMats.length);
      grBeamMats.forEach((m, i) => beamInst.setMatrixAt(i, m));
      beamInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(beamInst);
    }

    // Wire-mesh fence texture (Canvas 2D diamond mesh)
    if (fencePostMats.length > 0 && fencePanelMats.length > 0) {
      const fPostGeo = new THREE.CylinderGeometry(0.05, 0.06, 2.0, 5);
      fPostGeo.translate(0, 1.0, 0);
      const fPostInst = new THREE.InstancedMesh(fPostGeo, metalPostMat, fencePostMats.length);
      fencePostMats.forEach((m, i) => fPostInst.setMatrixAt(i, m));
      fPostInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(fPostInst);

      const meshCanvas = document.createElement('canvas');
      meshCanvas.width = 64;
      meshCanvas.height = 64;
      const mctx = meshCanvas.getContext('2d')!;
      mctx.clearRect(0, 0, 64, 64);
      mctx.strokeStyle = 'rgba(170, 180, 190, 0.62)';
      mctx.lineWidth = 2;
      for (let d = -64; d <= 128; d += 16) {
        mctx.beginPath();
        mctx.moveTo(d, 0);
        mctx.lineTo(d + 64, 64);
        mctx.moveTo(d + 64, 0);
        mctx.lineTo(d, 64);
        mctx.stroke();
      }
      const meshTex = new THREE.CanvasTexture(meshCanvas);
      meshTex.wrapS = THREE.RepeatWrapping;
      meshTex.wrapT = THREE.RepeatWrapping;
      meshTex.repeat.set(6, 2);
      meshTex.colorSpace = THREE.SRGBColorSpace;

      const panelGeo = new THREE.PlaneGeometry(1.0, 1.85);
      panelGeo.rotateY(Math.PI / 2);
      const panelMat = new THREE.MeshBasicMaterial({
        map: meshTex,
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const panelInst = new THREE.InstancedMesh(panelGeo, panelMat, fencePanelMats.length);
      fencePanelMats.forEach((m, i) => panelInst.setMatrixAt(i, m));
      panelInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(panelInst);
    }
  }

  private buildFreewayLightingAndCatsEyes(): void {
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();

    // 1. Tall curved-arm highway light poles (wider spacing) + soft additive asphalt pools
    const spacing = Math.max(36, this.config.spawning.scenery.streetlightSpacingMeters);
    const poleCount = Math.max(12, Math.round(this.totalLength / spacing));

    const poleGeo = new THREE.CylinderGeometry(0.11, 0.2, 11.2, 6);
    poleGeo.translate(0, 5.6, 0);
    const armGeo = new THREE.BoxGeometry(3.2, 0.14, 0.14);
    const armElbowGeo = new THREE.BoxGeometry(0.18, 1.2, 0.16);
    const lampGeo = new THREE.BoxGeometry(1.35, 0.2, 0.48);
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x626c78,
      metalness: 0.72,
      roughness: 0.34,
    });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff0d4,
      emissive: 0xffc66e,
      emissiveIntensity: 1.25,
    });
    this.registerEmissive(lampMat, 2.2);

    const poolGeo = new THREE.PlaneGeometry(1, 1);
    poolGeo.rotateX(-Math.PI / 2);
    const poolTex = this.createStreetlightPoolTexture();
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xffca78,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.streetlightPoolMat = poolMat;

    const poleMats: THREE.Matrix4[] = [];
    const elbowMats: THREE.Matrix4[] = [];
    const armMats: THREE.Matrix4[] = [];
    const lampMats: THREE.Matrix4[] = [];
    const poolMats: THREE.Matrix4[] = [];

    const tollRange = this.segmentRanges[6];
    const tollCenterS = tollRange ? tollRange.startS + tollRange.length * 0.5 : -9999;

    for (let i = 0; i < poleCount; i++) {
      const s = (i / poleCount) * this.totalLength + 18;
      if (Math.abs(this.signedWrapDelta(s, tollCenterS)) < 36) continue;
      this.sample(s, sTemp);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      const poleDist = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 0.85;
      const poolLat = Math.max(2.5, sTemp.roadHalfWidth - 2.2);

      for (const side of [-1, 1]) {
        const basePos = sTemp.pos.clone().addScaledVector(sTemp.right, side * poleDist);

        // Main tall vertical shaft
        dummy.position.copy(basePos);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleMats.push(dummy.matrix.clone());

        // Curved elbow angled inward toward road
        dummy.position
          .copy(basePos)
          .addScaledVector(sTemp.right, -side * 0.35)
          .addScaledVector(sTemp.up, 11.45);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.rotateZ(side * 0.55);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        elbowMats.push(dummy.matrix.clone());

        // Reaching curved-tip horizontal arm over shoulder/edge lane
        dummy.position
          .copy(basePos)
          .addScaledVector(sTemp.right, -side * 1.95)
          .addScaledVector(sTemp.up, 12.15);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.rotateZ(side * 0.08);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        armMats.push(dummy.matrix.clone());

        // Emissive highway luminaire head
        dummy.position
          .copy(basePos)
          .addScaledVector(sTemp.right, -side * 3.35)
          .addScaledVector(sTemp.up, 12.22);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lampMats.push(dummy.matrix.clone());

        // Soft warm asphalt pool beneath luminaire
        dummy.position
          .copy(sTemp.pos)
          .addScaledVector(sTemp.right, side * poolLat)
          .addScaledVector(sTemp.up, 0.048);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(8.2, 1, 10.5);
        dummy.updateMatrix();
        poolMats.push(dummy.matrix.clone());
      }
    }

    if (poleMats.length > 0) {
      const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => {
        const inst = new THREE.InstancedMesh(geo, mat, mats.length);
        for (let i = 0; i < mats.length; i++) inst.setMatrixAt(i, mats[i]);
        inst.instanceMatrix.needsUpdate = true;
        this.worldGroup.add(inst);
      };
      makeInst(poleGeo, poleMat, poleMats);
      makeInst(armElbowGeo, poleMat, elbowMats);
      makeInst(armGeo, poleMat, armMats);
      makeInst(lampGeo, lampMat, lampMats);
      makeInst(poolGeo, poolMat, poolMats);
    }

    // 2. "Olhos de gato" (tiny emissive road studs in InstancedMesh: amber on edges/median, white between lanes)
    const amberMats: THREE.Matrix4[] = [];
    const whiteMats: THREE.Matrix4[] = [];
    const studSpacing = 18.0;
    const studCount = Math.max(40, Math.round(this.totalLength / studSpacing));

    for (let i = 0; i < studCount; i++) {
      const s = (i / studCount) * this.totalLength;
      this.sample(s, sTemp);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);

      const hw = sTemp.roadHalfWidth;
      const mw = Math.max(0.85, sTemp.medianHalfWidth);
      const span = hw - mw;

      // Amber edge studs (outer white lines & inner concrete barrier lines)
      const amberLats = [-(hw - 0.35), -(mw + 0.32), mw + 0.32, hw - 0.35];
      for (const lat of amberLats) {
        dummy.position
          .copy(sTemp.pos)
          .addScaledVector(sTemp.right, lat)
          .addScaledVector(sTemp.up, 0.045);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        amberMats.push(dummy.matrix.clone());
      }

      // White lane-divider studs (between the 3 lanes on each carriageway)
      const whiteLats = [
        -(mw + span * (1 / 3)),
        -(mw + span * (2 / 3)),
        mw + span * (1 / 3),
        mw + span * (2 / 3),
      ];
      for (const lat of whiteLats) {
        dummy.position
          .copy(sTemp.pos)
          .addScaledVector(sTemp.right, lat)
          .addScaledVector(sTemp.up, 0.045);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        whiteMats.push(dummy.matrix.clone());
      }
    }

    const studGeo = new THREE.BoxGeometry(0.18, 0.06, 0.24);
    const amberStudMat = new THREE.MeshStandardMaterial({
      color: 0xffcc44,
      emissive: 0xff9d1a,
      emissiveIntensity: 1.55,
      roughness: 0.3,
    });
    const whiteStudMat = new THREE.MeshStandardMaterial({
      color: 0xf4f9ff,
      emissive: 0xdcf0ff,
      emissiveIntensity: 1.4,
      roughness: 0.3,
    });
    this.registerEmissive(amberStudMat, 1.5);
    this.registerEmissive(whiteStudMat, 1.45);

    if (amberMats.length > 0) {
      const amberInst = new THREE.InstancedMesh(studGeo, amberStudMat, amberMats.length);
      amberMats.forEach((m, i) => amberInst.setMatrixAt(i, m));
      amberInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(amberInst);
    }
    if (whiteMats.length > 0) {
      const whiteInst = new THREE.InstancedMesh(studGeo, whiteStudMat, whiteMats.length);
      whiteMats.forEach((m, i) => whiteInst.setMatrixAt(i, m));
      whiteInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(whiteInst);
    }
  }

  private createTollSignalTexture(open: boolean): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#0c1218';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#34404e';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, size - 8, size - 8);

    if (open) {
      // Bright green downward arrow indicating OPEN lane
      ctx.fillStyle = '#18ff72';
      ctx.shadowColor = '#18ff72';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(size * 0.5, size * 0.84);
      ctx.lineTo(size * 0.2, size * 0.48);
      ctx.lineTo(size * 0.38, size * 0.48);
      ctx.lineTo(size * 0.38, size * 0.16);
      ctx.lineTo(size * 0.62, size * 0.16);
      ctx.lineTo(size * 0.62, size * 0.48);
      ctx.lineTo(size * 0.8, size * 0.48);
      ctx.closePath();
      ctx.fill();
    } else {
      // Bright red X indicating CLOSED lane
      ctx.strokeStyle = '#ff2840';
      ctx.shadowColor = '#ff2840';
      ctx.shadowBlur = 14;
      ctx.lineWidth = 18;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(28, 28);
      ctx.lineTo(size - 28, size - 28);
      ctx.moveTo(size - 28, 28);
      ctx.lineTo(28, size - 28);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createTollFasciaTexture(): THREE.CanvasTexture {
    const w = 1024;
    const h = 160;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#153a54';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#20a868';
    ctx.fillRect(0, 0, w, 16);
    ctx.fillRect(0, h - 16, w, 16);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 66px ChakraPetch, system-ui, sans-serif';
    ctx.fillStyle = '#f4f9ff';
    ctx.fillText('PRAÇA DE PEDÁGIO  •  VIA EXPRESSA', w * 0.5, h * 0.52);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildFreewayTollPlaza(): void {
    // 1 Toll Plaza per lap on the wide, straight segment 6
    const tollRange = this.segmentRanges[6];
    if (!tollRange) return;

    const tollS = tollRange.startS + tollRange.length * 0.5;
    const sample = this.sample(tollS);
    const totalSpan = (sample.roadHalfWidth + sample.sidewalkWidth) * 2 + 2.4;
    const canopyY = 7.6;
    const canopyDepth = 10.5;

    const g = new THREE.Group();

    // Concrete islands & colored booths:
    // On right carriageway (player side): 2 wide OPEN lanes (~6.3m clear each!) at lat = 6.4m and 15.0m;
    // concrete islands + colored booths at lat = 2.0m, 10.6m, 19.3m (and symmetrical on left carriageway).
    const islandLats = [-19.3, -10.6, -2.0, 2.0, 10.6, 19.3];
    const openRightLats = [6.4, 15.0];
    const openLeftLats = [-6.4, -15.0];
    const islandHalfW = 1.1;

    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x9aa2aa,
      roughness: 0.88,
      metalness: 0.04,
    });
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x263544,
      roughness: 0.45,
      metalness: 0.42,
    });
    const canopyGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf4fbff,
      emissive: 0xcceaff,
      emissiveIntensity: 1.35,
      roughness: 0.25,
    });
    this.registerEmissive(canopyGlowMat, 1.45);

    const boothColors = [0x1f7a8c, 0xd97724, 0x2b6cb0, 0x2f855a, 0xc05621, 0x2b6cb0];
    const boothWinMat = new THREE.MeshStandardMaterial({
      color: 0xfff2cc,
      emissive: 0xffd27a,
      emissiveIntensity: 1.15,
      roughness: 0.2,
    });
    this.registerEmissive(boothWinMat, 1.45);

    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      metalness: 0.6,
      roughness: 0.35,
    });

    // Wide overhead canopy roof spanning full highway
    const canopyMesh = new THREE.Mesh(new THREE.BoxGeometry(totalSpan, 1.35, canopyDepth), canopyMat);
    canopyMesh.position.set(0, canopyY, 0);
    g.add(canopyMesh);

    // Bright underside light strip under canopy
    const underLight = new THREE.Mesh(
      new THREE.BoxGeometry(totalSpan - 1.6, 0.14, canopyDepth * 0.42),
      canopyGlowMat
    );
    underLight.position.set(0, canopyY - 0.72, 0);
    g.add(underLight);

    // Front & back "PRAÇA DE PEDÁGIO" fascia banners
    const fasciaTex = this.createTollFasciaTexture();
    const fasciaMat = new THREE.MeshStandardMaterial({
      map: fasciaTex,
      emissive: 0xffffff,
      emissiveMap: fasciaTex,
      emissiveIntensity: 0.72,
      roughness: 0.42,
    });
    this.registerEmissive(fasciaMat, 1.3, true);
    const fasciaGeo = new THREE.PlaneGeometry(totalSpan * 0.86, 1.25);
    const fasciaFront = new THREE.Mesh(fasciaGeo, fasciaMat);
    fasciaFront.position.set(0, canopyY + 0.05, -canopyDepth * 0.5 - 0.06);
    fasciaFront.rotation.y = Math.PI;
    const fasciaBack = new THREE.Mesh(fasciaGeo, fasciaMat);
    fasciaBack.position.set(0, canopyY + 0.05, canopyDepth * 0.5 + 0.06);
    g.add(fasciaFront, fasciaBack);

    // Outer structural support columns (outside shoulder)
    const colGeo = new THREE.BoxGeometry(0.95, canopyY, 1.1);
    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(colGeo, pillarMat);
      col.position.set(side * (totalSpan * 0.5 - 0.6), canopyY * 0.5, 0);
      g.add(col);
    }

    // Concrete islands + colored toll booths (note: local -X maps to +sample.right)
    const islandGeo = new THREE.BoxGeometry(islandHalfW * 2, 0.85, 11.5);
    const boothBodyGeo = new THREE.BoxGeometry(1.75, 3.1, 4.2);
    const boothWinGeo = new THREE.BoxGeometry(1.82, 1.05, 3.3);
    const boothColGeo = new THREE.BoxGeometry(0.55, canopyY - 3.0, 0.55);

    islandLats.forEach((lat, idx) => {
      const lx = -lat;
      const island = new THREE.Mesh(islandGeo, concreteMat);
      island.position.set(lx, 0.42, 0);
      g.add(island);

      const boothMat = new THREE.MeshStandardMaterial({
        color: boothColors[idx % boothColors.length],
        roughness: 0.52,
        metalness: 0.16,
      });
      const booth = new THREE.Mesh(boothBodyGeo, boothMat);
      booth.position.set(lx, 2.3, 0);
      g.add(booth);

      const win = new THREE.Mesh(boothWinGeo, boothWinMat);
      win.position.set(lx, 2.75, 0);
      g.add(win);

      const support = new THREE.Mesh(boothColGeo, pillarMat);
      support.position.set(lx, 3.8 + (canopyY - 3.8) * 0.5, 0);
      g.add(support);
    });

    // Overhead luminous lane signs (green arrow over OPEN lanes, red X over CLOSED booths)
    const openTex = this.createTollSignalTexture(true);
    const closedTex = this.createTollSignalTexture(false);
    const openMat = new THREE.MeshStandardMaterial({
      map: openTex,
      emissive: 0xffffff,
      emissiveMap: openTex,
      emissiveIntensity: 1.5,
      roughness: 0.3,
    });
    const closedMat = new THREE.MeshStandardMaterial({
      map: closedTex,
      emissive: 0xffffff,
      emissiveMap: closedTex,
      emissiveIntensity: 1.5,
      roughness: 0.3,
    });
    this.registerEmissive(openMat, 1.35, true);
    this.registerEmissive(closedMat, 1.35, true);

    const signGeo = new THREE.PlaneGeometry(1.65, 1.65);
    const addLaneSign = (lat: number, isOpen: boolean) => {
      const lx = -lat;
      const mat = isOpen ? openMat : closedMat;
      const front = new THREE.Mesh(signGeo, mat);
      front.position.set(lx, canopyY - 1.55, -canopyDepth * 0.5 - 0.08);
      front.rotation.y = Math.PI;
      const back = new THREE.Mesh(signGeo, mat);
      back.position.set(lx, canopyY - 1.55, canopyDepth * 0.5 + 0.08);
      g.add(front, back);
    };

    for (const lat of openRightLats) addLaneSign(lat, true);
    for (const lat of openLeftLats) addLaneSign(lat, true);
    for (const lat of islandLats) addLaneSign(lat, false);

    g.position.copy(sample.pos);
    const basis = new THREE.Matrix4().makeBasis(sample.right.clone().negate(), sample.up, sample.tangent);
    g.quaternion.setFromRotationMatrix(basis);
    this.worldGroup.add(g);

    // Register toll plaza collision & AI guidance data
    this.tollPlazas.push({
      s: tollS,
      halfLength: 6.0,
      canopyHeight: canopyY + 1.2,
      openLanesRight: openRightLats.map((centerLat) => ({ centerLat, halfWidth: 2.9 })),
      openLanesLeft: openLeftLats.map((centerLat) => ({ centerLat, halfWidth: 2.9 })),
      islands: islandLats.map((centerLat) => ({ centerLat, halfWidth: islandHalfW })),
    });

    // Register overhead clearance for helicopter
    this.overheadStructures.push({
      s: tollS,
      halfLength: 18,
      clearanceHeight: canopyY + 4.5,
    });
  }

  private createPriceTotemTexture(): THREE.CanvasTexture {
    const w = 256;
    const h = 512;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#0e1d2b';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    // Header badge
    ctx.fillStyle = '#15803d';
    ctx.fillRect(14, 14, w - 28, 92);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 34px ChakraPetch, system-ui, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('AUTO POSTO', w * 0.5, 48);
    ctx.font = '700 22px ChakraPetch, system-ui, sans-serif';
    ctx.fillStyle = '#fde047';
    ctx.fillText('24 HORAS', w * 0.5, 82);

    const rows: Array<[string, string, string]> = [
      ['GASOLINA', '5.89', '#ff6b4a'],
      ['ETANOL', '3.99', '#4ade80'],
      ['DIESEL', '6.15', '#fbbf24'],
    ];
    rows.forEach(([label, price, col], idx) => {
      const y = 148 + idx * 112;
      ctx.fillStyle = '#070f18';
      ctx.fillRect(22, y, w - 44, 88);
      ctx.textAlign = 'left';
      ctx.font = '700 20px ChakraPetch, system-ui, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(label, 34, y + 24);
      ctx.textAlign = 'right';
      ctx.font = '700 44px ChakraPetch, system-ui, sans-serif';
      ctx.fillStyle = col;
      ctx.fillText(price, w - 34, y + 58);
    });

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildFreewayServiceStations(): void {
    // 2 fuel stations / rest stops set well back outside the paved shoulder & guardrail
    const stationFractions = [0.22, 0.74];
    const totemTex = this.createPriceTotemTexture();

    const canopyRoofMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.42,
      metalness: 0.28,
    });
    const canopyAccentMat = new THREE.MeshStandardMaterial({
      color: 0x16a34a,
      emissive: 0x15803d,
      emissiveIntensity: 0.9,
      roughness: 0.35,
    });
    const underGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe0f4ff,
      emissiveIntensity: 1.55,
      roughness: 0.2,
    });
    const shopWallMat = new THREE.MeshStandardMaterial({
      color: 0x3b4654,
      roughness: 0.72,
    });
    const shopWinMat = new THREE.MeshStandardMaterial({
      color: 0xfff4d6,
      emissive: 0xffd480,
      emissiveIntensity: 1.25,
      roughness: 0.22,
    });
    const pumpMat = new THREE.MeshStandardMaterial({
      color: 0xd9483b,
      roughness: 0.48,
      metalness: 0.2,
    });
    const totemFaceMat = new THREE.MeshStandardMaterial({
      map: totemTex,
      emissive: 0xffffff,
      emissiveMap: totemTex,
      emissiveIntensity: 1.15,
      roughness: 0.3,
    });
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.45,
      metalness: 0.4,
    });
    const groundPadMat = new THREE.MeshStandardMaterial({
      color: 0x4a5058,
      roughness: 0.92,
    });

    this.registerEmissive(canopyAccentMat, 1.35);
    this.registerEmissive(underGlowMat, 1.5);
    this.registerEmissive(shopWinMat, 1.45);
    this.registerEmissive(totemFaceMat, 1.45, true);

    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();

    stationFractions.forEach((frac, idx) => {
      const s = frac * this.totalLength;
      this.sample(s, sTemp);
      const side = idx % 2 === 0 ? 1 : -1;
      const offset = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 19.5;
      const basePos = sTemp.pos.clone().addScaledVector(sTemp.right, side * offset);
      basePos.y = Math.min(basePos.y - 0.35, this.config.theme.ground.sandPos[1] + 0.15);

      const st = new THREE.Group();

      // Concrete service apron
      const pad = new THREE.Mesh(new THREE.BoxGeometry(22, 0.25, 36), groundPadMat);
      pad.position.set(0, 0.1, 0);
      st.add(pad);

      // Illuminated fuel canopy
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(11.5, 1.0, 20), canopyRoofMat);
      canopy.position.set(side * -1.8, 5.8, 0);
      st.add(canopy);

      const fascia = new THREE.Mesh(new THREE.BoxGeometry(11.8, 0.45, 20.3), canopyAccentMat);
      fascia.position.set(side * -1.8, 6.2, 0);
      st.add(fascia);

      const underLight = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.12, 17.5), underGlowMat);
      underLight.position.set(side * -1.8, 5.26, 0);
      st.add(underLight);

      // 4 canopy columns + 3 fuel pumps
      const colGeo = new THREE.BoxGeometry(0.45, 5.4, 0.45);
      for (const cz of [-6.5, 6.5]) {
        for (const cx of [-3.4, 3.4]) {
          const col = new THREE.Mesh(colGeo, pillarMat);
          col.position.set(side * -1.8 + cx, 2.7, cz);
          st.add(col);
        }
      }
      const pumpGeo = new THREE.BoxGeometry(0.9, 1.75, 1.3);
      for (const pz of [-5.0, 0, 5.0]) {
        const pump = new THREE.Mesh(pumpGeo, pumpMat);
        pump.position.set(side * -1.8, 1.0, pz);
        st.add(pump);
      }

      // Simple low-poly convenience store behind canopy
      const shop = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.2, 14.5), shopWallMat);
      shop.position.set(side * 6.8, 2.2, 0);
      st.add(shop);

      const shopWin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.9, 10.8), shopWinMat);
      shopWin.position.set(side * 3.16, 2.1, 0);
      st.add(shopWin);

      // Tall glowing price totem near highway shoulder (shining through pre-dawn mist)
      const totemPole = new THREE.Mesh(new THREE.BoxGeometry(0.55, 12.0, 0.55), pillarMat);
      totemPole.position.set(side * -8.8, 6.0, -14.0);
      st.add(totemPole);

      const totemBox = new THREE.Mesh(new THREE.BoxGeometry(0.5, 5.6, 2.8), canopyRoofMat);
      totemBox.position.set(side * -8.8, 10.2, -14.0);
      st.add(totemBox);

      const totemFaceGeo = new THREE.PlaneGeometry(2.6, 5.2);
      const tf1 = new THREE.Mesh(totemFaceGeo, totemFaceMat);
      tf1.position.set(side * -8.8, 10.2, -12.54);
      const tf2 = new THREE.Mesh(totemFaceGeo, totemFaceMat);
      tf2.position.set(side * -8.8, 10.2, -15.46);
      tf2.rotation.y = Math.PI;
      st.add(tf1, tf2);

      st.position.copy(basePos);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      st.quaternion.setFromRotationMatrix(basis);
      this.worldGroup.add(st);
    });
  }

  private createHighwaySignTexture(line1: string, line2: string): THREE.CanvasTexture {
    const w = 512;
    const h = 192;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Classic Brazilian green highway sign plate with crisp white border
    ctx.fillStyle = '#0f6a3b';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 54px ChakraPetch, system-ui, sans-serif';
    ctx.fillText(line1, w * 0.5, h * 0.38);

    ctx.font = '700 32px ChakraPetch, system-ui, sans-serif';
    ctx.fillStyle = '#e2f5ea';
    ctx.fillText(line2, w * 0.5, h * 0.72);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildFreewayGantries(): void {
    const tollRange = this.segmentRanges[6];
    const tollS = tollRange ? tollRange.startS + tollRange.length * 0.5 : this.totalLength * 0.42;

    const gantryDefs: Array<{ s: number; line1: string; line2: string }> = [
      { s: 310, line1: 'LITORAL →', line2: 'VIA EXPRESSA · KM 42' },
      { s: this.wrapS(tollS - 500), line1: 'PEDÁGIO 500M', line2: 'FAIXAS CENTRAIS LIVRES ↓' },
      { s: this.totalLength * 0.62, line1: 'KM 42', line2: 'POSTO 600M →' },
      { s: this.totalLength * 0.86, line1: 'CENTRO / LARGADA', line2: 'SAÍDA 18 →' },
    ];

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x7c8692,
      metalness: 0.7,
      roughness: 0.36,
    });
    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();

    for (const def of gantryDefs) {
      this.sample(def.s, sTemp);
      const span = (sTemp.roadHalfWidth + sTemp.sidewalkWidth) * 2 + 2.2;
      const gantryH = 9.4;

      const g = new THREE.Group();

      // Twin side lattice-style posts + double horizontal truss beams
      const postGeo = new THREE.BoxGeometry(0.65, gantryH, 0.65);
      const leftPost = new THREE.Mesh(postGeo, steelMat);
      leftPost.position.set(-span * 0.5, gantryH * 0.5, 0);
      const rightPost = new THREE.Mesh(postGeo, steelMat);
      rightPost.position.set(span * 0.5, gantryH * 0.5, 0);

      const beamGeo = new THREE.BoxGeometry(span + 0.8, 0.36, 0.45);
      const topBeam = new THREE.Mesh(beamGeo, steelMat);
      topBeam.position.set(0, gantryH - 0.3, 0);
      const botBeam = new THREE.Mesh(beamGeo, steelMat);
      botBeam.position.set(0, gantryH - 1.5, 0);
      g.add(leftPost, rightPost, topBeam, botBeam);

      // Green highway sign mounted over the right carriageway (local -X maps to +sample.right)
      const signCenterX = -(sTemp.roadHalfWidth + sTemp.medianHalfWidth) * 0.5;
      const signTex = this.createHighwaySignTexture(def.line1, def.line2);
      const signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        emissive: 0xffffff,
        emissiveMap: signTex,
        emissiveIntensity: 0.42,
        roughness: 0.45,
      });
      this.registerEmissive(signMat, 1.35, true);

      const signBack = new THREE.Mesh(new THREE.BoxGeometry(9.8, 3.3, 0.22), steelMat);
      signBack.position.set(signCenterX, gantryH - 0.85, 0);
      g.add(signBack);

      const signFace = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 3.15), signMat);
      signFace.position.set(signCenterX, gantryH - 0.85, -0.14);
      signFace.rotation.y = Math.PI;
      g.add(signFace);

      g.position.copy(sTemp.pos);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      g.quaternion.setFromRotationMatrix(basis);
      this.worldGroup.add(g);

      this.overheadStructures.push({
        s: def.s,
        halfLength: 14,
        clearanceHeight: gantryH + 3.2,
      });
    }
  }

  private buildFreewayRoadsideAndHorizon(): void {
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const groundY = this.config.theme.ground.sandPos[1];

    // 1. Grouped eucalyptus & pine trees outside the highway fence (InstancedMesh)
    const trunkMatrices: THREE.Matrix4[] = [];
    const pineMatrices: THREE.Matrix4[] = [];
    const pineColors: THREE.Color[] = [];
    const eucMatrices: THREE.Matrix4[] = [];
    const eucColors: THREE.Color[] = [];

    const foliagePalette = [
      new THREE.Color(0x284032),
      new THREE.Color(0x2e4a38),
      new THREE.Color(0x22362a),
      new THREE.Color(0x365240),
    ];

    const tollRange = this.segmentRanges[6];
    const tollS = tollRange ? tollRange.startS + tollRange.length * 0.5 : -9999;
    const stationS = [this.totalLength * 0.22, this.totalLength * 0.74];

    const groveSpacing = 44;
    const groveCount = Math.max(18, Math.round(this.totalLength / groveSpacing));
    for (let i = 0; i < groveCount; i++) {
      const s = (i / groveCount) * this.totalLength + 12;
      if (Math.abs(this.signedWrapDelta(s, tollS)) < 48) continue;
      if (stationS.some((ss) => Math.abs(this.signedWrapDelta(s, ss)) < 55)) continue;

      this.sample(s, sTemp);
      const edgeClear = sTemp.roadHalfWidth + sTemp.sidewalkWidth + 11.5;

      for (const side of [-1, 1]) {
        const seed = i * 23 + (side > 0 ? 11 : 5);
        if (seed % 3 === 0) continue; // Keep open vistas toward distant towers/wind turbines

        const baseOff = edgeClear + 4.0 + ((seed * 17) % 34);
        const cluster = 2 + (seed % 3);
        for (let t = 0; t < cluster; t++) {
          const latJitter = ((t * 9 + seed) % 13) - 5.0;
          const sJitter = (((t * 13 + seed) % 15) - 7.0) * 1.2;
          const dist = Math.max(edgeClear, baseOff + latJitter);
          const pos = sTemp.pos
            .clone()
            .addScaledVector(sTemp.right, side * dist)
            .addScaledVector(sTemp.tangent, sJitter);
          pos.y = Math.min(pos.y - 0.6, groundY + 0.05);

          const sc = 0.95 + ((seed + t * 7) % 8) * 0.12;
          const isPine = (seed + t) % 2 === 0;
          const yaw = (seed * 1.1 + t * 2.3) % 6.28;

          dummy.position.copy(pos);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(sc * 0.85, sc * (isPine ? 1.1 : 1.55), sc * 0.85);
          dummy.updateMatrix();
          trunkMatrices.push(dummy.matrix.clone());

          const col = foliagePalette[(seed + t) % foliagePalette.length];
          if (isPine) {
            dummy.position.set(pos.x, pos.y + 3.6 * sc, pos.z);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(sc * 1.0, sc * 1.45, sc * 1.0);
            dummy.updateMatrix();
            pineMatrices.push(dummy.matrix.clone());
            pineColors.push(col);
          } else {
            // Tall slender eucalyptus crown
            dummy.position.set(pos.x, pos.y + 6.4 * sc, pos.z);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(sc * 1.15, sc * 1.65, sc * 1.15);
            dummy.updateMatrix();
            eucMatrices.push(dummy.matrix.clone());
            eucColors.push(col);
          }
        }
      }
    }

    const emitInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
      colors?: THREE.Color[]
    ) => {
      if (mats.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, mats.length);
      for (let i = 0; i < mats.length; i++) {
        inst.setMatrixAt(i, mats[i]);
        if (colors && colors[i]) inst.setColorAt(i, colors[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.worldGroup.add(inst);
    };

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 4.2, 5);
    trunkGeo.translate(0, 2.1, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3f36, roughness: 0.94 });
    emitInst(trunkGeo, trunkMat, trunkMatrices);

    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      flatShading: true,
    });
    const pineGeo = new THREE.ConeGeometry(2.1, 7.2, 6);
    pineGeo.translate(0, 2.5, 0);
    emitInst(pineGeo, foliageMat, pineMatrices, pineColors);

    const eucGeo = new THREE.DodecahedronGeometry(2.1, 0);
    emitInst(eucGeo, foliageMat, eucMatrices, eucColors);

    // 2. Distant high-voltage transmission towers & wind turbines with discreet blinking red beacons
    let cx = 0;
    let cz = 0;
    for (const s of this.samples) {
      cx += s.pos.x;
      cz += s.pos.z;
    }
    cx /= Math.max(1, this.samples.length);
    cz /= Math.max(1, this.samples.length);

    let maxR = 560;
    for (const s of this.samples) {
      const r = Math.hypot(s.pos.x - cx, s.pos.z - cz);
      if (r > maxR) maxR = r;
    }

    const towerMastMats: THREE.Matrix4[] = [];
    const towerArmMats: THREE.Matrix4[] = [];
    const beaconMats: THREE.Matrix4[] = [];

    // 14 distant transmission towers spaced around the outer ring
    const towerCount = 14;
    for (let i = 0; i < towerCount; i++) {
      const ang = (i / towerCount) * Math.PI * 2 + 0.18;
      const dist = maxR + 145 + (i % 3) * 45;
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const h = 42 + (i % 3) * 8;

      dummy.position.set(x, groundY, z);
      dummy.rotation.set(0, ang, 0);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      towerMastMats.push(dummy.matrix.clone());

      // Upper & lower crossarms
      for (const armFrac of [0.68, 0.86]) {
        dummy.position.set(x, groundY + h * armFrac, z);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.set(armFrac > 0.8 ? 14 : 18, 1.1, 1.1);
        dummy.updateMatrix();
        towerArmMats.push(dummy.matrix.clone());
      }

      // Discreet blinking red warning light at tower tip
      dummy.position.set(x, groundY + h + 0.8, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beaconMats.push(dummy.matrix.clone());
    }

    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x3b4450,
      roughness: 0.72,
      metalness: 0.45,
    });
    const mastGeo = new THREE.CylinderGeometry(0.6, 2.8, 1.0, 4);
    mastGeo.translate(0, 0.5, 0);
    emitInst(mastGeo, towerMat, towerMastMats);

    const crossGeo = new THREE.BoxGeometry(1, 1, 1);
    emitInst(crossGeo, towerMat, towerArmMats);

    // 8 distant wind turbines (aerogeradores) with slowly spinning 3-blade rotors + blinking red nacelle lights
    const turbinePoleMat = new THREE.MeshStandardMaterial({
      color: 0xb8c2cc,
      roughness: 0.55,
      metalness: 0.25,
    });
    const turbinePoleGeo = new THREE.CylinderGeometry(0.65, 1.6, 56, 7);
    turbinePoleGeo.translate(0, 28, 0);
    const nacelleGeo = new THREE.BoxGeometry(2.4, 2.2, 5.2);
    const bladeGeo = new THREE.BoxGeometry(0.95, 22, 0.28);
    bladeGeo.translate(0, 11, 0);

    const turbineCount = 8;
    for (let i = 0; i < turbineCount; i++) {
      const ang = (i / turbineCount) * Math.PI * 2 + 0.52;
      const dist = maxR + 230 + (i % 2) * 75;
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;

      const tGroup = new THREE.Group();
      const pole = new THREE.Mesh(turbinePoleGeo, turbinePoleMat);
      const nacelle = new THREE.Mesh(nacelleGeo, turbinePoleMat);
      nacelle.position.set(0, 56.2, 0);
      tGroup.add(pole, nacelle);

      const rotor = new THREE.Group();
      rotor.position.set(0, 56.2, 2.8);
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(bladeGeo, turbinePoleMat);
        blade.rotation.z = (b * Math.PI * 2) / 3;
        rotor.add(blade);
      }
      tGroup.add(rotor);
      this.freewayTurbineRotors.push(rotor);

      tGroup.position.set(x, groundY, z);
      tGroup.rotation.y = ang + Math.PI * 0.5;
      this.worldGroup.add(tGroup);

      // Blinking red aviation beacon on top of nacelle
      dummy.position.set(x, groundY + 58.2, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beaconMats.push(dummy.matrix.clone());
    }

    // Shared discreet blinking red aviation warning beacons (InstancedMesh)
    const beaconGeo = new THREE.SphereGeometry(0.95, 6, 6);
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xff2a3c,
      emissive: 0xff1e2e,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    });
    this.freewayBeaconMat = beaconMat;
    emitInst(beaconGeo, beaconMat, beaconMats);
  }
}
