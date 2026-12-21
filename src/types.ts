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

export interface TrackSample {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  slopeAngle: number;
}

export interface RampDef {
  s: number;
  lateral: number;
  width: number;
  length: number;
  height: number;
}

export interface TurboPickup {
  id: number;
  s: number;
  lateral: number;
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
  wanted: number;
  wantedLevel: number;
  activePoliceCount: number;
  airborne: boolean;
  policeActive: boolean;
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
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}
