import * as THREE from 'three';

export type CharacterArchetype = 'agressivo' | 'tecnico' | 'constante';
export type CharacterId = 'lucas' | 'maya' | 'thiago' | 'marina' | 'rafa' | 'bia';
export type RiderId = 'lucas' | 'maya' | 'thiago';

export type SpecialPerkKind =
  | 'driftNitro'
  | 'nearMissNitro'
  | 'curveGrip'
  | 'turboBoost'
  | 'earlyDodge'
  | 'steadyPace';

export interface CharacterColors {
  shirtHex: number;
  helmetHex: number;
  accentHex: number;
  bikeHex: number;
  avatarBg?: string;
}

export interface CharacterSpecialPerk {
  kind: SpecialPerkKind;
  description: string;
  value: number;
}

export interface CharacterConfig {
  id: CharacterId;
  name: string;
  playable: boolean;
  tagline: string;
  iconUrl?: string;
  colors: CharacterColors;
  archetype: CharacterArchetype;
  topSpeedMod: number; // 0.96 .. 1.05
  accelMod: number; // 0.95 .. 1.07
  handlingMod: number; // 0.95 .. 1.08
  nitroChargeMod: number; // 0.95 .. 1.15
  preferredLaneOffset: number; // -1 .. 1
  laneChangeRate: number;
  specialPerk: CharacterSpecialPerk;
}

export const CHARACTERS: CharacterConfig[] = [
  {
    id: 'lucas',
    name: 'Lucas',
    playable: true,
    tagline: 'Praiano Ágil',
    iconUrl: 'assets/icons/rider_lucas.png',
    colors: {
      shirtHex: 0x1e88e5,
      helmetHex: 0xf0f4f8,
      accentHex: 0x00f0ff,
      bikeHex: 0x00c6ff,
      avatarBg: 'linear-gradient(135deg, #00c6ff, #0072ff)',
    },
    archetype: 'constante',
    topSpeedMod: 1.0,
    accelMod: 1.02,
    handlingMod: 1.04,
    nitroChargeMod: 1.05,
    preferredLaneOffset: 0.35,
    laneChangeRate: 1.05,
    specialPerk: {
      kind: 'driftNitro',
      description: '+12% recarga de nitro no drift',
      value: 1.12,
    },
  },
  {
    id: 'maya',
    name: 'Maya',
    playable: true,
    tagline: 'Veloz Neon',
    iconUrl: 'assets/icons/rider_maya.png',
    colors: {
      shirtHex: 0xff2e93,
      helmetHex: 0xff4da6,
      accentHex: 0xffbe55,
      bikeHex: 0xff2e93,
      avatarBg: 'linear-gradient(135deg, #ff2e93, #ff758c)',
    },
    archetype: 'agressivo',
    topSpeedMod: 1.04,
    accelMod: 1.05,
    handlingMod: 0.98,
    nitroChargeMod: 1.08,
    preferredLaneOffset: -0.65,
    laneChangeRate: 1.25,
    specialPerk: {
      kind: 'nearMissNitro',
      description: '+15% nitro em finos no trânsito',
      value: 1.15,
    },
  },
  {
    id: 'thiago',
    name: 'Thiago',
    playable: true,
    tagline: 'Rei do Drift',
    iconUrl: 'assets/icons/rider_thiago.png',
    colors: {
      shirtHex: 0xffa726,
      helmetHex: 0x22202b,
      accentHex: 0xffe066,
      bikeHex: 0xffa200,
      avatarBg: 'linear-gradient(135deg, #ffbe55, #ff5e62)',
    },
    archetype: 'tecnico',
    topSpeedMod: 1.01,
    accelMod: 1.03,
    handlingMod: 1.08,
    nitroChargeMod: 1.12,
    preferredLaneOffset: 0.0,
    laneChangeRate: 1.18,
    specialPerk: {
      kind: 'curveGrip',
      description: '+10% controle em curvas',
      value: 1.1,
    },
  },
  {
    id: 'marina',
    name: 'Marina',
    playable: false,
    tagline: 'Caçadora de Espaço',
    colors: {
      shirtHex: 0x00bcd4,
      helmetHex: 0x00f0ff,
      accentHex: 0x00f0ff,
      bikeHex: 0x00f0ff,
    },
    archetype: 'agressivo',
    topSpeedMod: 1.05,
    accelMod: 1.06,
    handlingMod: 0.99,
    nitroChargeMod: 1.1,
    preferredLaneOffset: -0.8,
    laneChangeRate: 1.32,
    specialPerk: {
      kind: 'turboBoost',
      description: '+8% potência no nitro',
      value: 1.08,
    },
  },
  {
    id: 'rafa',
    name: 'Rafa',
    playable: false,
    tagline: 'Linha Perfeita',
    colors: {
      shirtHex: 0x8cff26,
      helmetHex: 0x1b2b18,
      accentHex: 0x8cff26,
      bikeHex: 0x8cff26,
    },
    archetype: 'tecnico',
    topSpeedMod: 1.02,
    accelMod: 1.01,
    handlingMod: 1.06,
    nitroChargeMod: 1.06,
    preferredLaneOffset: 0.65,
    laneChangeRate: 1.15,
    specialPerk: {
      kind: 'earlyDodge',
      description: '+15% antecipação de desvio',
      value: 1.15,
    },
  },
  {
    id: 'bia',
    name: 'Bia',
    playable: false,
    tagline: 'Ritmo de Aço',
    colors: {
      shirtHex: 0xe040fb,
      helmetHex: 0x3b124d,
      accentHex: 0xe040fb,
      bikeHex: 0xe040fb,
    },
    archetype: 'constante',
    topSpeedMod: 0.98,
    accelMod: 0.97,
    handlingMod: 1.02,
    nitroChargeMod: 0.98,
    preferredLaneOffset: -0.2,
    laneChangeRate: 0.88,
    specialPerk: {
      kind: 'steadyPace',
      description: '-15% perda de velocidade em curvas',
      value: 0.85,
    },
  },
];

export type GameScreen = 'title' | 'playing' | 'paused' | 'gameover';
export type MusicGenre = 'eletronica' | 'rock' | 'hiphop';
export type CameraMode = 'padrao' | 'distante' | 'baixa';
export type MobileControlMode = 'botoes' | 'giroscopio';
export type BikeId = 'scooter' | 'esportiva' | 'cross';

export interface BikeConfig {
  id: BikeId;
  name: string;
  subtitle: string;
  bodyHex: number;
  accentHex: number;
  baseSpeedStat: number; // 1..10
  baseHandlingStat: number; // 1..10
  maxSpeedMult: number;
  accelMult: number;
  steerMult: number;
  sidewalkGrip: number;
  iconUrl: string;
}

export const PLAYABLE_CHARACTERS: CharacterConfig[] = CHARACTERS.filter((c) => c.playable);

export const BIKES: BikeConfig[] = [
  {
    id: 'scooter',
    name: 'Scooter Retrô',
    subtitle: 'Ágil nas curvas',
    bodyHex: 0xf0f2f6,
    accentHex: 0x00f0ff,
    baseSpeedStat: 7,
    baseHandlingStat: 9,
    maxSpeedMult: 0.98,
    accelMult: 1.06,
    steerMult: 1.12,
    sidewalkGrip: 0.99,
    iconUrl: 'assets/icons/bike_scooter.png',
  },
  {
    id: 'esportiva',
    name: 'Esportiva Neon',
    subtitle: 'Velocidade máxima',
    bodyHex: 0xff2e7a,
    accentHex: 0x00f0ff,
    baseSpeedStat: 10,
    baseHandlingStat: 7,
    maxSpeedMult: 1.08,
    accelMult: 1.02,
    steerMult: 0.94,
    sidewalkGrip: 0.96,
    iconUrl: 'assets/icons/bike_esportiva.png',
  },
  {
    id: 'cross',
    name: 'Cross Praiana',
    subtitle: 'Domina a calçada',
    bodyHex: 0xff7315,
    accentHex: 0xffd244,
    baseSpeedStat: 8,
    baseHandlingStat: 8,
    maxSpeedMult: 1.02,
    accelMult: 1.05,
    steerMult: 1.04,
    sidewalkGrip: 1.02,
    iconUrl: 'assets/icons/bike_cross.png',
  },
];

export const CAMERA_LABELS: Record<CameraMode, string> = {
  padrao: 'PADRÃO',
  distante: 'DISTANTE',
  baixa: 'BAIXA',
};

export type TrackEdgeType =
  | 'beach_stalls'
  | 'curb_buildings'
  | 'plaza'
  | 'guardrail'
  | 'tunnel_wall'
  | 'urban'
  | 'bridge'
  | 'rural_fields'
  | 'rural_farm'
  | 'freeway'
  | 'none';
export type TrackSceneryStyle = 'coastal_orla' | 'rural_countryside' | 'freeway';

export interface TrackMedianOpening {
  /** Longitudinal offset in meters from the start of this segment */
  offsetMeters: number;
  /** Total opening width in meters */
  widthMeters: number;
}

export interface TrackSegmentConfig {
  /** Segment length in meters */
  length: number;
  /** Signed horizontal curvature (rad/m) */
  curvature: number;
  /** Full asphalt road width in meters (both carriageways + central median) */
  roadWidth: number;
  /** Starting elevation (Y in meters) */
  startElevation: number;
  /** Ending elevation (Y in meters) */
  endElevation: number;
  /** Whether this segment has a physical raised central median */
  hasMedian: boolean;
  /** Crossing openings cut into the central median along this segment */
  medianOpenings: TrackMedianOpening[];
  /** Lateral edge / sidewalk prop style */
  edgeType: TrackEdgeType;
  /** Whether the pursuit helicopter may operate/drop flares over this segment */
  allowHelicopter: boolean;
  /** Whether semi-truck stunt ramps may be placed on this segment */
  allowRamps: boolean;
  /** Whether this segment is enclosed in a tunnel */
  hasTunnel: boolean;
  /** Optional per-segment FogExp2 color override (hex) for smooth area transitions */
  fogColor?: number;
  /** Optional per-segment FogExp2 density override */
  fogDensity?: number;
  /** Optional per-segment sky tint multiplier (hex) for smooth area transitions */
  skyTint?: number;
  /** Optional explicit 2D [x, z] waypoint for exact closed-circuit reproduction */
  waypoint?: [number, number];
}

export interface TrackThemeConfig {
  sky: {
    zenith: [number, number, number];
    midSky: [number, number, number];
    horizon: [number, number, number];
    below: [number, number, number];
    sunDir: [number, number, number];
    sunGlowColor: [number, number, number];
    sunDiscColor: [number, number, number];
  };
  fog: {
    color: number;
    density: number;
  };
  lighting: {
    hemisphereSky: number;
    hemisphereGround: number;
    hemisphereIntensity: number;
    sunColor: number;
    sunIntensity: number;
    toneMappingExposure: number;
  };
  sceneryStyle: TrackSceneryStyle;
  /** Optional distant horizon silhouette style (e.g. 'hills' for low-poly serra/morros) */
  horizon?: 'none' | 'hills';
  ground: {
    oceanColorDeep: [number, number, number];
    oceanColorReflect: [number, number, number];
    oceanSunColor: [number, number, number];
    oceanPos: [number, number, number];
    sandColor: number;
    sandRadius: number;
    sandPos: [number, number, number];
  };
  roadMaterials: {
    asphaltStyle?: 'urban_divided' | 'rural_highway' | 'freeway_highway';
    medianStyle?: 'curb_turf' | 'concrete_barrier';
    showNeonRail?: boolean;
    sidewalkBaseColor: string;
    sidewalkGridColor: string;
    skirtColor: number;
    railColor: number;
    railEmissive: number;
    curbColor: number;
    turfColor: number;
    startArchNeonColor: number;
    checkpointArchNeonColor: number;
  };
}

export interface TrackStartGridSlot {
  /** Longitudinal position s in meters */
  s: number;
  /** Normalized lateral offset (-1 = left road edge, +1 = right road edge) */
  lateralNorm: number;
}

export interface TrackStartGridConfig {
  gantryS: number;
  bannerTitle: string;
  bannerSubtitle: string;
  slots: TrackStartGridSlot[];
}

export interface TrackCheckpointConfig {
  /** Fractional lap progress (0..1) */
  fraction: number;
}

export interface TrackSpawningConfig {
  nitroPickups: {
    spacingMeters: number;
    startOffsetMeters: number;
    endMarginMeters: number;
    lanePatternNorm: number[];
  };
  rampTrucks: {
    spacingMeters: number;
    startOffsetMeters: number;
    endMarginMeters: number;
    lateralNorm: number;
    width: number;
    length: number;
    height: number;
  };
  sidewalkProps: {
    rightSpacingMeters: number;
    rightStartOffsetMeters: number;
    rightEndMarginMeters: number;
    leftSpacingMeters: number;
    leftStartOffsetMeters: number;
    leftEndMarginMeters: number;
  };
  traffic: {
    spacingMeters: number;
    startOffsetMeters: number;
    endMarginMeters: number;
    lanePatternNorm: number[];
    /** Optional traffic density multiplier (default 1.0) */
    trafficDensity?: number;
    /** Optional box trucks enabled in traffic (default false) */
    allowTrucks?: boolean;
  };
  scenery: {
    streetlightSpacingMeters: number;
    palmSpacingMeters: number;
    skylineSpacingMeters: number;
    medianBollardSpacingMeters: number;
    medianPalmSpacingMeters: number;
  };
}

export type TimeOfDayPreset =
  | 'day'
  | 'sunset'
  | 'dusk'
  | 'neon_night'
  | 'pre_dawn'
  | 'dawn_break'
  | 'sunrise';

export interface TrackTimeOfDayConfig {
  mode: 'fixed' | 'by_lap';
  preset: TimeOfDayPreset;
  /** Ordered per-lap presets when mode === 'by_lap' (e.g. ['sunset', 'dusk', 'neon_night']) */
  lapPresets?: TimeOfDayPreset[];
}

export interface TrackConfig {
  id: string;
  name: string;
  summary: string;
  laps: number;
  wantedGainRate: number;
  timeOfDay: TrackTimeOfDayConfig;
  splineTension: number;
  medianHalfWidth: number;
  sidewalkWidth: number;
  theme: TrackThemeConfig;
  startGrid: TrackStartGridConfig;
  checkpoints: TrackCheckpointConfig[];
  spawning: TrackSpawningConfig;
  segments: TrackSegmentConfig[];
}

export interface TrackSample {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  slopeAngle: number;
  roadWidth: number;
  roadHalfWidth: number;
  medianHalfWidth: number;
  sidewalkWidth: number;
  hasMedian: boolean;
  edgeType: TrackEdgeType;
  allowHelicopter: boolean;
  allowRamps: boolean;
  hasTunnel: boolean;
  plazaFactor: number;
  segmentIndex: number;
}

export interface TunnelQuery {
  inTunnel: boolean;
  allowHelicopter: boolean;
  distToEntrance: number;
  entranceS: number;
  distToExit: number;
  exitS: number;
  ceilingHeight: number;
}

export interface TollIslandCollider {
  centerLat: number;
  halfWidth: number;
}

export interface TollOpenLane {
  centerLat: number;
  halfWidth: number;
}

export interface TollPlazaDef {
  s: number;
  halfLength: number;
  canopyHeight: number;
  openLanesRight: TollOpenLane[];
  openLanesLeft: TollOpenLane[];
  islands: TollIslandCollider[];
}

export interface OverheadStructureDef {
  s: number;
  halfLength: number;
  clearanceHeight: number;
}

export interface RampDef {
  s: number;
  lateral: number;
  lateralNorm: number;
  width: number;
  length: number;
  height: number;
}

export interface TurboPickup {
  id: number;
  s: number;
  lateral: number;
  lateralNorm: number;
  active: boolean;
  respawnTimer: number;
  pulseTimer: number;
  mesh: THREE.Object3D;
  pulseHalo?: THREE.Mesh;
}

export interface FlareHazard {
  active: boolean;
  s: number;
  lateral: number;
  y: number;
  vy: number;
  life: number;
  smokeTimer: number;
  mesh: THREE.Object3D;
  ring: THREE.Mesh;
}

export type SidewalkPropKind = 'barraca' | 'guardasol' | 'cadeira' | 'cone';

export interface SidewalkProp {
  id: number;
  kind: SidewalkPropKind;
  s: number;
  lateral: number;
  radius: number;
  hit: boolean;
  respawnTimer: number;
  mesh: THREE.Object3D;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
}

export interface InputState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  drift: boolean;
  turbo: boolean;
  wheelie: boolean;
  airPitch: number; // -1 (nose down) .. +1 (nose up)
}

export type NitroMode = 'none' | 'red' | 'blue';

export interface GameSnapshot {
  screen: GameScreen;
  score: number;
  lives: number;
  position: number;
  totalRacers: number;
  lap: number;
  totalLaps: number;
  progressPct: number;
  speedKmh: number;
  turbo: number;
  turboActive: boolean;
  nitroMode: NitroMode;
  wheelieEnabled: boolean;
  wheelieActive: boolean;
  wheelieAngle: number;
  wheelieWarning: boolean;
  wheeliePendingNitro: number;
  wanted: number;
  wantedLevel: number;
  activePoliceCount: number;
  airborne: boolean;
  policeActive: boolean;
  inTunnel?: boolean;
  offRadar?: boolean;
  trackId: string;
  trackName: string;
  timeOfDayPhase?: TimeOfDayPreset;
  timeOfDayBlend?: number;
  musicGenre: MusicGenre;
  cameraMode: CameraMode;
  mobileControlMode: MobileControlMode;
  riderId: RiderId;
  bikeId: BikeId;
  raceTime: number;
  countdown: number;
  topSpeedKmh: number;
  nearMisses: number;
  player: {
    s: number;
    lateral: number;
    height: number;
    speed: number;
    lean: number;
    pitch: number;
  };
  rivals?: Array<{
    id: CharacterId;
    name: string;
    archetype: CharacterArchetype;
    s: number;
    lateral: number;
    height?: number;
    airborne?: boolean;
    speed: number;
    nitro?: number;
    turboActive?: boolean;
    nitroMode?: NitroMode;
    seekingTarget?: 'none' | 'pickup' | 'ramp';
    oncoming: boolean;
    rubberBandMult: number;
    preferredLaneOffset: number;
  }>;
}

export interface GameHandle {
  state: GameSnapshot;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  startRace(): void;
  setMusicGenre(genre: MusicGenre): void;
  cycleCamera(): CameraMode;
  setCameraMode(mode: CameraMode): void;
  setMobileControlMode(mode: MobileControlMode): void;
  setRider(riderId: RiderId): void;
  setBike(bikeId: BikeId): void;
  setTrack(trackId: string): void;
  returnToMenu(): void;
  loadTrackAndStart(trackId: string): void;
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}
