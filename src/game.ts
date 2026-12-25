import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TrackSystem } from './track';
import { RacingAudio } from './audio';
import { InputManager } from './input';
import { warmupShaders } from './shaderWarmup';
import {
  HELICOPTER_BALANCE,
  POLICE_BALANCE,
  RACE_PRESSURE_BALANCE,
  RIVALS_BALANCE,
  WHEELIE_BALANCE,
  getHelicopterIntensity,
  getHelicopterPlayerTargetChance,
  getPoliceAggression,
  getPoliceBand,
  getPoliceBandConfig,
  getPoliceBandFraction,
  getPoliceStarReactionSec,
  getRivalTargetRubberBand,
  getWantedNorm,
  getWantedStars,
  getWheelieNitroRate,
} from './balance';
import {
  BIKES,
  CAMERA_LABELS,
  CHARACTERS,
  type BikeId,
  type CameraMode,
  type CharacterConfig,
  type FlareHazard,
  type GameScreen,
  type GameSnapshot,
  type MobileControlMode,
  type MusicGenre,
  type NitroMode,
  type RiderId,
  type SidewalkProp,
  type SidewalkPropKind,
  type TimeOfDayPreset,
  type TrackSample,
  type TurboPickup,
} from './types';

const SHOW_RIVAL_NITRO_DEBUG = false;

type RivalNitroDebugState = 'READY' | 'NITRO!' | 'SUPER AZUL!' | 'CD' | 'HOLD';

interface RivalAgent {
  character: CharacterConfig;
  s: number;
  lateral: number;
  lateralNorm: number;
  targetLateral: number;
  height: number;
  vy: number;
  airborne: boolean;
  airPitch: number;
  speed: number;
  lean: number;
  laneTimer: number;
  linePhase: number;
  oncoming: boolean;
  oncomingTimer: number;
  rubberBandMult: number;
  inFarAheadBand: boolean;
  nitro: number; // 0..100
  turboActive: boolean;
  nitroMode: NitroMode;
  turboTimer: number;
  turboCooldown: number;
  landingBoostTimer: number;
  boostVisualTimer: number;
  recentDodgeTimer: number;
  recentCurveTimer: number;
  seekingTarget: 'none' | 'pickup' | 'ramp';
  pickupCooldowns: Map<number, number>;
  rampCooldowns: Map<number, number>;
  mistakeTimer: number;
  flareSlowTimer: number;
  flareCooldown: number;
  mesh: THREE.Group;
  wheelFront: THREE.Object3D | null;
  wheelRear: THREE.Object3D | null;
  marker: THREE.Object3D;
  flameLeft: THREE.Group;
  flameRight: THREE.Group;
  flameOuterMat: THREE.MeshBasicMaterial;
  flameInnerMat: THREE.MeshBasicMaterial;
  nitroTrailMesh: THREE.Mesh;
  nitroTrailMat: THREE.MeshBasicMaterial;
  trailMat: THREE.MeshBasicMaterial;
  underglow: THREE.Mesh;
  underglowMat: THREE.MeshBasicMaterial;
  headlightBeam: THREE.Mesh;
  taillightPool: THREE.Mesh;
  blobShadow: THREE.Mesh;
  debugLabelSprite: THREE.Sprite | null;
  debugLabelCanvas: HTMLCanvasElement | null;
  debugLabelCtx: CanvasRenderingContext2D | null;
  debugLabelTex: THREE.CanvasTexture | null;
  debugLabelLastKey: string;
}

interface TrafficAgent {
  s: number;
  lateral: number;
  lateralNorm: number;
  speed: number; // positive = same dir, negative = oncoming
  baseSpeed: number;
  nearMissed: boolean;
  isTruck: boolean;
  halfLength: number;
  halfWidth: number;
  grazeHalfL: number;
  grazeHalfW: number;
  nearMissHalfL: number;
  nearMissHalfW: number;
  height: number;
  mesh: THREE.Group;
}

type PoliceState = 'inactive' | 'chasing' | 'attacking' | 'evaded';
type PoliceAttackPhase = 'none' | 'telegraph' | 'lunge' | 'recover';

interface PoliceAgent {
  state: PoliceState;
  attackPhase: PoliceAttackPhase;
  active: boolean;
  s: number;
  lateral: number;
  lateralNorm: number;
  latVel: number;
  visualYaw: number;
  holdLaneLat: number;
  speed: number;
  height: number;
  vy: number;
  airPitch: number;
  airborne: boolean;
  rampCooldown: number;
  jumpingRampIdx: number;
  attackSide: number;
  committedSide: 1 | -1;
  targetSide: 1 | -1;
  sideLockTimer: number;
  laneReactionTimer: number;
  laneCrossCooldown: number;
  pendingPlayerSide: 1 | -1 | 0;
  targetLaneLat: number;
  laneAdjustCooldown: number;
  telegraphTimer: number;
  attackTimer: number;
  ramCooldown: number;
  contactHitCooldown: number;
  trafficCalloutCooldown: number;
  stunTimer: number;
  evadeProgressTimer: number;
  obstacleDelayTimer: number;
  mesh: THREE.Group;
  blobShadow: THREE.Mesh;
  redGlow: THREE.Mesh;
  blueGlow: THREE.Mesh;
  redHalo: THREE.Sprite;
  blueHalo: THREE.Sprite;
  beacon: THREE.Sprite;
}

interface RuntimeFlare extends FlareHazard {
  inFlight: boolean;
  flightTime: number;
  flightDuration: number;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  worldPos: THREE.Vector3;
  targetS: number;
  targetLat: number;
  warningMarker: THREE.Mesh;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface EnergyParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface FlareSmokePuff {
  mesh: THREE.Mesh;
  tone: 0 | 1;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
}

export interface HudCallbacks {
  onHudUpdate: (snap: GameSnapshot) => void;
  onCallout: (text: string, style?: 'cyan' | 'gold' | 'warn' | 'danger') => void;
  onScreenChange: (screen: GameScreen) => void;
  onCrashFlash: (severity?: 'crash' | 'takedown') => void;
  onMusicChange: (genre: MusicGenre) => void;
  onCameraChange: (mode: CameraMode) => void;
  onCountdown?: (label: string | null, isGo?: boolean) => void;
  onReady: () => void;
}

const FIXED_DT = 1 / 60;
const CAMERA_ORDER: CameraMode[] = ['distante', 'padrao', 'baixa'];
const PLAYER_BASE_NORMAL_SPEED = 54.5;
const PLAYER_BASE_NORMAL_ACCEL = 20.0;
const PLAYER_LAUNCH_SPEED = 14.0;

export class MotoFugaGame {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;

  private track = new TrackSystem();
  public readonly audio = new RacingAudio();
  public readonly input: InputManager;
  private callbacks: HudCallbacks;

  private screen: GameScreen = 'title';
  private timer = new THREE.Timer();
  private accumulator = 0;
  private elapsedTime = 0;
  private rafId = 0;
  private disposed = false;

  // Player selection & camera preferences
  private riderId: RiderId = 'lucas';
  private bikeId: BikeId = 'scooter';
  private cameraMode: CameraMode = 'distante';
  private bikeTemplates: Partial<Record<BikeId, THREE.Group>> = {};
  private rivalTemplate: THREE.Group | null = null;
  private rivalRosterRiderId: RiderId | null = null;
  private loadedAssets: {
    asphaltTex: THREE.Texture;
    buildingTex: THREE.Texture;
    palmScene: THREE.Group;
    rampTruckScene: THREE.Group;
    policeScene: THREE.Group;
    carScene: THREE.Group;
    turboScene: THREE.Group;
  } | null = null;
  private timeOfDayPhase: TimeOfDayPreset = 'sunset';
  private timeOfDayBlend = 0;
  private timeOfDayNightFactor = 0;
  private timeOfDayDayFactor = 0;
  private timeOfDaySunDir: [number, number, number] = [-0.55, 0.14, 0.82];
  private trafficBodyMats: THREE.MeshStandardMaterial[] = [];
  private trafficExtraMats: THREE.Material[] = [];
  private trafficExtraGeos: THREE.BufferGeometry[] = [];
  private trafficExtraTexs: THREE.Texture[] = [];
  private pickupHaloGeo: THREE.BufferGeometry | null = null;
  private pickupHaloMat: THREE.Material | null = null;
  private sidewalkPropGeos: THREE.BufferGeometry[] = [];
  private sidewalkPropMats: THREE.Material[] = [];

  // Player state
  private pS = 10;
  private pLateral = 12.6;
  private pLateralNorm = 12.6 / 17.2;
  private pLatVel = 0;
  private pHeight = 0;
  private pVy = 0;
  private pSpeed = 0;
  private pLean = 0;
  private pDriftAngle = 0;
  private pAirPitch = 0;
  private pTurbo = 35; // 0..100
  private pTurboActive = false;
  private pNitroMode: NitroMode = 'none';
  private nitroBtnWasDown = false;
  private nitroHoldTime = 0;
  private nitroLastTapTime = -10;
  private nitroPreTapAmount = 0;
  private nitroLongTriggered = false;
  private nitroBurstTimer = 0;
  private recentNitroTimer = 0;
  private recentSuperNitroTimer = 0;
  private pWanted = 0; // 0..100
  private pWantedDecayDelay = 0;
  private policeSpawnTimer: number = POLICE_BALANCE.spawn.initialFieldTimerSec;
  private policeEvadeCooldown = 0;
  private policeCalloutCooldown = 0;
  private policeHits = 0;
  private policeHitResetTimer = 0;
  private pWobbleTimer = 0;
  private pWobbleDir = 1;
  private pCrashCalmTimer = 0;
  private pHitStopTimer = 0;
  private pCrashGlitchTimer = 0;
  private pCrashRecoveryTimer = 0;
  private pFlareCooldown = 0;
  private pDrifting = false;
  private pAirborne = false;
  private pInvuln = 0;
  private pBounceCooldown = 0;
  private pPropCalloutCooldown = 0;
  private pShake = 0;
  private pScore = 0;
  private pRaceTime = 0;
  private pTopSpeedKmh = 0;
  private pNearMisses = 0;
  private pLastLapAnnounced = 1;
  private pPos = 1;

  // Optional Wheelie ("GRAU") primitive state (zero allocation per frame)
  private wheelieActive = false;
  private wheelieAngle = 0; // 0..1 normalized
  private wheelieHoldTime = 0;
  private wheeliePendingNitro = 0;
  private wheelieEnteredRamp = false;
  private wheelieAirStyled = false;
  private wheelieCooldown = 0;
  private wheelieWarningActive = false;
  private wheelieGraceTimer = 0;
  private wheelieFlipGraceTimer = 0;
  private wheelieOscPhase = 0;
  private wheelieSparkTimer = 0;
  private wheelieKickTimer = 0;
  private wheelieWobbleRoll = 0;
  private wheelieCamBlend = 0;
  private wheelieMicroShake = 0;
  private wheelieHapticCooldown = 0;
  private wheelieWasWarning = false;
  private playerRearPivotZ = 0.68;
  private playerRearPivotY = 0.28;

  // Starting grid countdown state
  private countdownTimer = 0;
  private lastCountdownStage = '';
  private goBannerTimer = 0;

  // Player visuals
  private playerRoot = new THREE.Group();
  private playerBlobShadow: THREE.Mesh;
  private playerHeadlightPool: THREE.Mesh;
  private playerHeadlightMat: THREE.MeshBasicMaterial;
  private playerHeadlightCorePool: THREE.Mesh;
  private playerHeadlightCoreMat: THREE.MeshBasicMaterial;
  private playerTaillightPool: THREE.Mesh;
  private playerTaillightMat: THREE.MeshBasicMaterial;
  private playerBikeModel: THREE.Group | null = null;
  private playerWheelF: THREE.Object3D | null = null;
  private playerWheelR: THREE.Object3D | null = null;
  private flameLeft: THREE.Group | null = null;
  private flameRight: THREE.Group | null = null;
  private flameOuterMat: THREE.MeshBasicMaterial | null = null;
  private flameInnerMat: THREE.MeshBasicMaterial | null = null;

  // Shared lightweight geometries & emissive/shadow materials (zero per-instance duplication)
  private blobShadowTex: THREE.CanvasTexture;
  private softRadialGlowTex: THREE.CanvasTexture;
  private sirenHaloTex: THREE.CanvasTexture;
  private headlightConeTex: THREE.CanvasTexture;
  private headlightCoreTex: THREE.CanvasTexture;
  private spotlightConeTex: THREE.CanvasTexture;
  private blobShadowGeo: THREE.PlaneGeometry;
  private blobShadowMat: THREE.MeshBasicMaterial;
  private sharedHeadlightMat: THREE.MeshStandardMaterial;
  private sharedTaillightMat: THREE.MeshStandardMaterial;
  private sharedTaillightAmberMat: THREE.MeshStandardMaterial;
  private trafficHeadlightBeamMat: THREE.MeshBasicMaterial;
  private trafficHeadlightSpriteMat: THREE.SpriteMaterial;
  private trafficTaillightPoolMat: THREE.MeshBasicMaterial;
  private trafficTaillightSpriteMat: THREE.SpriteMaterial;
  private rivalHeadlightBeamMat: THREE.MeshBasicMaterial;
  private rivalTaillightPoolMat: THREE.MeshBasicMaterial;
  private rivalTaillightSpriteMat: THREE.SpriteMaterial;
  private playerFlameOuterGeo: THREE.ConeGeometry;
  private playerFlameInnerGeo: THREE.ConeGeometry;
  private rivalUnderglowGeo: THREE.PlaneGeometry;
  private rivalTrailGeo: THREE.BoxGeometry;
  private rivalNitroTrailGeo: THREE.BoxGeometry;
  private rivalMarkerConeGeo: THREE.ConeGeometry;
  private rivalMarkerRingGeo: THREE.RingGeometry;
  private rivalFlameOuterGeo: THREE.ConeGeometry;
  private rivalFlameInnerGeo: THREE.ConeGeometry;
  private policeRedMat: THREE.MeshStandardMaterial | null = null;
  private policeBlueMat: THREE.MeshStandardMaterial | null = null;
  private policeWhiteMat: THREE.MeshStandardMaterial | null = null;
  private policeGroundRedMat: THREE.MeshBasicMaterial | null = null;
  private policeGroundBlueMat: THREE.MeshBasicMaterial | null = null;
  private policeRedHaloMat: THREE.SpriteMaterial | null = null;
  private policeBlueHaloMat: THREE.SpriteMaterial | null = null;
  private policeBeaconMat: THREE.SpriteMaterial | null = null;
  private flareSmokeMats: [THREE.MeshBasicMaterial[], THREE.MeshBasicMaterial[]] = [[], []];

  // AI & World entities
  private rivals: RivalAgent[] = [];
  private traffic: TrafficAgent[] = [];
  private police: PoliceAgent[] = [];
  private pickups: TurboPickup[] = [];
  private flares: RuntimeFlare[] = [];
  private flareSmoke: FlareSmokePuff[] = [];
  private sidewalkProps: SidewalkProp[] = [];
  private sparks: SparkParticle[] = [];
  private energyParticles: EnergyParticle[] = [];
  private energyMatCyan: THREE.MeshBasicMaterial | null = null;
  private energyMatRed: THREE.MeshBasicMaterial | null = null;
  private energyMatBlue: THREE.MeshBasicMaterial | null = null;

  // Helicopter & tunnel state
  private heliGroup: THREE.Group | null = null;
  private heliMainRotor: THREE.Object3D | null = null;
  private heliTailRotor: THREE.Object3D | null = null;
  private heliSpotCone: THREE.Mesh | null = null;
  private heliSpotMat: THREE.MeshBasicMaterial | null = null;
  private heliPatrolOffset: number = HELICOPTER_BALANCE.patrol.initialOffset;
  private heliPatrolPhase: number = HELICOPTER_BALANCE.patrol.initialPhase;
  private heliSpotMode: 'searching' | 'locking' = 'searching';
  private heliSpotTimer: number = HELICOPTER_BALANCE.spotlightAndCadence.initialFieldTimerSec;
  private heliSpotSweepPhase = 0;
  private heliLockDuration: number = HELICOPTER_BALANCE.spotlightAndCadence.defaultLockDurationSec;
  private heliTargetKind: 'player' | 'rival' | 'none' = 'none';
  private heliTargetRivalIdx = -1;
  private heliSpotGroundS = 34;
  private heliSpotGroundLat = 0;
  private heliTunnelState: 'pursuing' | 'approaching' | 'in_tunnel' | 'exiting' = 'pursuing';
  private heliExitTimer = 0;
  private heliAudioLevel: number = HELICOPTER_BALANCE.patrol.initialAudioLevel;
  private tunnelAudioMix = 0;
  private playerInTunnel = false;
  private playerTunnelVisualMix = 0;

  // Reusable math temporaries (zero per-frame GC)
  private tmpSample: TrackSample = this.track.sample(0);
  private tmpSample2: TrackSample = this.track.sample(0);
  private tmpSample3: TrackSample = this.track.sample(0);
  private tmpSample4: TrackSample = this.track.sample(0);
  private tmpBasis = new THREE.Matrix4();
  private tmpCamPos = new THREE.Vector3();
  private tmpCamLook = new THREE.Vector3();
  private tmpVec = new THREE.Vector3();
  private tmpVec2 = new THREE.Vector3();
  private tmpVec3 = new THREE.Vector3();
  private tmpVec4 = new THREE.Vector3();
  private tmpNegRight = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpDown = new THREE.Vector3(0, -1, 0);
  private currentCamPos = new THREE.Vector3(0, 4, -10);
  private currentCamLook = new THREE.Vector3(0, 1.5, 20);

  private hudEmitTimer = 0;

  constructor(canvas: HTMLCanvasElement, callbacks: HudCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    const theme = this.track.config.theme;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Mobile optimization: cap pixel ratio to 1.5 across all devices, direct ACESFilmicToneMapping without EffectComposer overhead
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme.lighting.toneMappingExposure;
    // Lightweight lighting: disable heavy real-time shadow map passes in favor of soft asphalt blob shadows
    this.renderer.shadowMap.enabled = false;

    this.scene = new THREE.Scene();
    // Exponential horizon fog driven by TrackConfig.theme.fog
    this.scene.fog = new THREE.FogExp2(theme.fog.color, theme.fog.density);

    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / Math.max(1, window.innerHeight), 0.25, 2000);

    // Track-themed lighting: hemisphere + non-shadow-casting directional sun
    this.hemiLight = new THREE.HemisphereLight(
      theme.lighting.hemisphereSky,
      theme.lighting.hemisphereGround,
      theme.lighting.hemisphereIntensity
    );
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(theme.lighting.sunColor, theme.lighting.sunIntensity);
    this.sunLight.castShadow = false;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Shared soft procedural Canvas 2D textures (zero extra downloads)
    this.blobShadowTex = this.createBlobShadowTexture();
    this.softRadialGlowTex = this.createSoftRadialGlowTexture();
    this.sirenHaloTex = this.createSirenHaloTexture();
    this.headlightConeTex = this.createHeadlightConeTexture();
    this.headlightCoreTex = this.createHeadlightCoreTexture();
    this.spotlightConeTex = this.createSpotlightConeTexture();

    this.blobShadowGeo = new THREE.PlaneGeometry(1, 1);
    this.blobShadowGeo.rotateX(-Math.PI / 2);
    this.blobShadowMat = new THREE.MeshBasicMaterial({
      map: this.blobShadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.playerBlobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
    this.playerBlobShadow.scale.set(1.65, 1, 2.85);

    // Two-layer additive ground headlight cone (outer wide/long soft beam + tighter brighter core ahead of wheel) & red taillight glow
    this.playerHeadlightMat = new THREE.MeshBasicMaterial({
      map: this.headlightConeTex,
      color: 0xffeec2,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.playerHeadlightPool = new THREE.Mesh(this.blobShadowGeo, this.playerHeadlightMat);
    this.playerHeadlightPool.scale.set(8.2, 1, 20.5);

    this.playerHeadlightCoreMat = new THREE.MeshBasicMaterial({
      map: this.headlightCoreTex,
      color: 0xfff6dc,
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.playerHeadlightCorePool = new THREE.Mesh(this.blobShadowGeo, this.playerHeadlightCoreMat);
    this.playerHeadlightCorePool.scale.set(3.8, 1, 9.2);

    this.playerTaillightMat = new THREE.MeshBasicMaterial({
      map: this.softRadialGlowTex,
      color: 0xff2233,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.playerTaillightPool = new THREE.Mesh(this.blobShadowGeo, this.playerTaillightMat);
    this.playerTaillightPool.scale.set(2.0, 1, 2.8);

    // Shared emissive vehicle light materials (headlights & taillights without dynamic PointLights/SpotLights)
    this.sharedHeadlightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8e6,
      emissive: 0xfff0c2,
      emissiveIntensity: 1.25,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.sharedTaillightMat = new THREE.MeshStandardMaterial({
      color: 0xff2233,
      emissive: 0xff1628,
      emissiveIntensity: 1.3,
      roughness: 0.25,
      metalness: 0.1,
    });
    this.sharedTaillightAmberMat = new THREE.MeshStandardMaterial({
      color: 0xff9911,
      emissive: 0xff7700,
      emissiveIntensity: 1.0,
      roughness: 0.25,
      metalness: 0.1,
    });

    // Shared additive glow planes & sprites for traffic and rival night/tunnel legibility (zero extra PointLights)
    this.trafficHeadlightBeamMat = new THREE.MeshBasicMaterial({
      map: this.headlightConeTex,
      color: 0xffe8a8,
      transparent: true,
      opacity: 0.10,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.trafficHeadlightSpriteMat = new THREE.SpriteMaterial({
      map: this.softRadialGlowTex,
      color: 0xffefba,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trafficTaillightPoolMat = new THREE.MeshBasicMaterial({
      map: this.softRadialGlowTex,
      color: 0xff2030,
      transparent: true,
      opacity: 0.10,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.trafficTaillightSpriteMat = new THREE.SpriteMaterial({
      map: this.softRadialGlowTex,
      color: 0xff2233,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.rivalHeadlightBeamMat = new THREE.MeshBasicMaterial({
      map: this.headlightConeTex,
      color: 0xfff0c8,
      transparent: true,
      opacity: 0.10,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.rivalTaillightPoolMat = new THREE.MeshBasicMaterial({
      map: this.softRadialGlowTex,
      color: 0xff1e30,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.rivalTaillightSpriteMat = new THREE.SpriteMaterial({
      map: this.softRadialGlowTex,
      color: 0xff2233,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Shared player & rival VFX geometries (reused across bike/rider swaps)
    this.playerFlameOuterGeo = new THREE.ConeGeometry(0.15, 1.35, 10);
    this.playerFlameOuterGeo.rotateX(-Math.PI / 2);
    this.playerFlameOuterGeo.translate(0, 0, -0.55);

    this.playerFlameInnerGeo = new THREE.ConeGeometry(0.08, 0.85, 8);
    this.playerFlameInnerGeo.rotateX(-Math.PI / 2);
    this.playerFlameInnerGeo.translate(0, 0, -0.34);

    this.flameOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff2200,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.flameInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffbb33,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.rivalUnderglowGeo = new THREE.PlaneGeometry(2.35, 2.35);
    this.rivalUnderglowGeo.rotateX(-Math.PI / 2);
    this.rivalTrailGeo = new THREE.BoxGeometry(0.07, 0.07, 1.15);
    this.rivalNitroTrailGeo = new THREE.BoxGeometry(0.32, 0.12, 2.8);
    this.rivalNitroTrailGeo.translate(0, 0, -1.4);
    this.rivalMarkerConeGeo = new THREE.ConeGeometry(0.28, 0.52, 4);
    this.rivalMarkerConeGeo.rotateX(Math.PI);
    this.rivalMarkerRingGeo = new THREE.RingGeometry(0.24, 0.36, 16);
    this.rivalMarkerRingGeo.rotateX(-Math.PI / 2);
    this.rivalFlameOuterGeo = new THREE.ConeGeometry(0.18, 1.55, 10);
    this.rivalFlameOuterGeo.rotateX(-Math.PI / 2);
    this.rivalFlameOuterGeo.translate(0, 0, -0.64);
    this.rivalFlameInnerGeo = new THREE.ConeGeometry(0.10, 1.0, 8);
    this.rivalFlameInnerGeo.rotateX(-Math.PI / 2);
    this.rivalFlameInnerGeo.translate(0, 0, -0.40);

    this.input = new InputManager({
      onCycleMusic: () => {
        this.audio.unlock();
        const g = this.audio.cycleGenre();
        this.callbacks.onMusicChange(g);
        this.callbacks.onCallout(`RÁDIO: ${g === 'eletronica' ? 'ELETRÔNICA' : g === 'rock' ? 'ROCK' : 'HIP-HOP'}`, 'cyan');
      },
      onCycleCamera: () => {
        if (this.screen === 'playing') {
          this.cycleCamera();
        }
      },
      onTogglePause: () => {
        if (this.screen === 'playing') this.pause();
        else if (this.screen === 'paused') this.resume();
      },
      onAnyGesture: () => {
        this.audio.unlock();
      },
    });

    this.handleResize();
    window.addEventListener('resize', this.onResizeBound);
    canvas.addEventListener('webglcontextlost', this.onContextLostBound, false);
  }

  private createBlobShadowTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, size * 0.06, half, half, half);
    grad.addColorStop(0.0, 'rgba(8, 5, 16, 0.66)');
    grad.addColorStop(0.45, 'rgba(10, 6, 20, 0.44)');
    grad.addColorStop(0.78, 'rgba(12, 8, 22, 0.14)');
    grad.addColorStop(1.0, 'rgba(12, 8, 22, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSoftRadialGlowTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.94)');
    grad.addColorStop(0.24, 'rgba(255, 255, 255, 0.58)');
    grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.18)');
    grad.addColorStop(0.84, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSirenHaloTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(0.16, 'rgba(255, 255, 255, 0.68)');
    grad.addColorStop(0.42, 'rgba(255, 255, 255, 0.24)');
    grad.addColorStop(0.68, 'rgba(255, 255, 255, 0.05)');
    grad.addColorStop(0.82, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createHeadlightConeTexture(): THREE.CanvasTexture {
    const w = 128;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // After PlaneGeometry.rotateX(-PI/2), canvas top (y=0) points toward -Z (near vehicle)
    // and canvas bottom (y=h) points toward +Z (far ahead on the road).
    const imgData = ctx.createImageData(w, h);
    const data = imgData.data;
    for (let y = 0; y < h; y++) {
      const v = y / (h - 1); // 0 = near vehicle, 1 = far ahead
      // Smooth fade-in near nose and smooth fade-out reaching 0 well before far edge (v=0.95)
      const tNear = Math.max(0, Math.min(1, v / 0.14));
      const nearFade = tNear * tNear * (3 - 2 * tNear);
      const tFar = Math.max(0, Math.min(1, (0.95 - v) / 0.85));
      const farFade = Math.pow(tFar, 1.15);
      // Fans out wide & smoothly, staying within 0.86 of half-width so edges reach 0 cleanly
      const halfCone = 0.18 + Math.pow(v, 0.72) * 0.68;
      for (let x = 0; x < w; x++) {
        const u = Math.abs((x / (w - 1)) * 2 - 1); // 0 = center, 1 = edge
        const edgeRatio = u / Math.max(0.001, halfCone);
        let horiz = 0;
        if (edgeRatio < 1) {
          const t = 1 - edgeRatio;
          const s = t * t * (3 - 2 * t);
          horiz = s * (0.40 + 0.60 * s);
        }
        const alpha = Math.max(0, Math.min(1, nearFade * farFade * horiz * 0.94));
        const idx = (y * w + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 246;
        data[idx + 2] = 222;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createHeadlightCoreTexture(): THREE.CanvasTexture {
    const w = 128;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Brighter, tighter warm-white inner headlight core right ahead of the front wheel
    const imgData = ctx.createImageData(w, h);
    const data = imgData.data;
    for (let y = 0; y < h; y++) {
      const v = y / (h - 1);
      const tNear = Math.max(0, Math.min(1, v / 0.16));
      const nearFade = tNear * tNear * (3 - 2 * tNear);
      const tFar = Math.max(0, Math.min(1, (0.92 - v) / 0.78));
      const farFade = Math.pow(tFar, 1.6);
      const halfCone = 0.14 + Math.pow(v, 0.82) * 0.50;
      for (let x = 0; x < w; x++) {
        const u = Math.abs((x / (w - 1)) * 2 - 1);
        const edgeRatio = u / Math.max(0.001, halfCone);
        let horiz = 0;
        if (edgeRatio < 1) {
          const t = 1 - edgeRatio;
          horiz = Math.pow(t * t * (3 - 2 * t), 1.4);
        }
        const alpha = Math.max(0, Math.min(1, nearFade * farFade * horiz * 0.92));
        const idx = (y * w + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 250;
        data[idx + 2] = 234;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSpotlightConeTexture(): THREE.CanvasTexture {
    const w = 64;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    // Smooth vertical beam gradient: soft origin at top, smooth falloff to 0 at bottom (no harsh ring or banding)
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, 'rgba(255, 246, 214, 0.0)');
    grad.addColorStop(0.08, 'rgba(255, 246, 214, 0.62)');
    grad.addColorStop(0.32, 'rgba(255, 246, 214, 0.34)');
    grad.addColorStop(0.68, 'rgba(255, 246, 214, 0.11)');
    grad.addColorStop(0.90, 'rgba(255, 246, 214, 0.02)');
    grad.addColorStop(1.0, 'rgba(255, 246, 214, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private onResizeBound = () => this.handleResize();
  private onContextLostBound = (e: Event) => {
    e.preventDefault();
  };

  public handleResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public async init(): Promise<void> {
    const gltfLoader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();

    const [
      scooterGltf,
      bikeGltf,
      crossGltf,
      rampTruckGltf,
      carGltf,
      policeGltf,
      heliGltf,
      palmGltf,
      turboGltf,
      asphaltTex,
      buildingTex,
    ] = await Promise.all([
      gltfLoader.loadAsync('assets/models/player_scooter.glb'),
      gltfLoader.loadAsync('assets/models/sportbike.glb'),
      gltfLoader.loadAsync('assets/models/cross_bike.glb'),
      gltfLoader.loadAsync('assets/models/ramp_truck.glb'),
      gltfLoader.loadAsync('assets/models/civilian_car.glb'),
      gltfLoader.loadAsync('assets/models/police_car.glb'),
      gltfLoader.loadAsync('assets/models/helicopter.glb'),
      gltfLoader.loadAsync('assets/models/palm_tree.glb'),
      gltfLoader.loadAsync('assets/models/turbo_pickup.glb'),
      texLoader.loadAsync('assets/textures/asphalt_albedo.jpg'),
      texLoader.loadAsync('assets/textures/building_facade.jpg'),
      this.audio.preload(),
    ]);

    const markSharedTemplate = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.geometry) obj.geometry.userData.sharedTemplate = true;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m) continue;
            m.userData.sharedTemplate = true;
            const std = m as THREE.MeshStandardMaterial;
            if (std.map) std.map.userData.sharedTemplate = true;
            if (std.emissiveMap) std.emissiveMap.userData.sharedTemplate = true;
          }
        }
      });
    };
    [
      scooterGltf.scene,
      bikeGltf.scene,
      crossGltf.scene,
      rampTruckGltf.scene,
      carGltf.scene,
      policeGltf.scene,
      heliGltf.scene,
      palmGltf.scene,
      turboGltf.scene,
    ].forEach(markSharedTemplate);
    asphaltTex.userData.sharedTemplate = true;
    buildingTex.userData.sharedTemplate = true;

    this.loadedAssets = {
      asphaltTex,
      buildingTex,
      palmScene: palmGltf.scene,
      rampTruckScene: rampTruckGltf.scene,
      policeScene: policeGltf.scene,
      carScene: carGltf.scene,
      turboScene: turboGltf.scene,
    };

    this.bikeTemplates = {
      scooter: scooterGltf.scene,
      esportiva: bikeGltf.scene,
      cross: crossGltf.scene,
    };

    // Build world with modular segments, sidewalks, ramp trucks & optional scenic urban police blockades
    this.track.buildEnvironment(
      this.scene,
      this.renderer,
      asphaltTex,
      buildingTex,
      palmGltf.scene,
      rampTruckGltf.scene,
      policeGltf.scene
    );

    // Setup Player Bike & Rider (live-swappable on start screen!) + soft asphalt blob shadow & dual-layer ground lights
    this.scene.add(this.playerRoot);
    this.scene.add(this.playerBlobShadow);
    this.scene.add(this.playerHeadlightPool);
    this.scene.add(this.playerHeadlightCorePool);
    this.scene.add(this.playerTaillightPool);
    this.rebuildPlayerBike();

    // Setup 5 Competitive Visually-Highlighted Rival Racers
    this.setupRivals(bikeGltf.scene);

    // Setup Reduced Two-Way Civilian Traffic
    this.setupTraffic(carGltf.scene);

    // Setup Well-Spaced Police Interceptors
    this.setupPolice(policeGltf.scene);

    // Setup Pursuit Helicopter + Flare Pool
    this.setupHelicopter(heliGltf.scene);

    // Setup Turbo Pickups
    this.setupPickups(turboGltf.scene);

    // Setup Destructible Beachfront & Sidewalk Props (barracas, guarda-sóis, cadeiras, cones)
    this.setupSidewalkProps();

    // Setup Spark Particle Pool
    this.setupSparks();

    // Reset positions & place camera for opening title vista
    this.resetRaceState(false);
    this.updateTitleCamera(0);

    // Warm up WebGL2 shaders (include all 3 bike templates so swapping never hitches)
    await warmupShaders({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      deferredObjects: [scooterGltf.scene, bikeGltf.scene, crossGltf.scene],
      textures: [asphaltTex, buildingTex],
    });

    this.callbacks.onReady();
    this.callbacks.onHudUpdate(this.getSnapshot());
    this.startLoop();
  }

  private getActiveRider(): CharacterConfig {
    return CHARACTERS.find((c) => c.id === this.riderId && c.playable) ?? CHARACTERS[0];
  }

  private getActiveBike() {
    return BIKES.find((b) => b.id === this.bikeId) ?? BIKES[0];
  }

  private rebuildPlayerBike(): void {
    if (this.playerBikeModel) {
      this.playerRoot.remove(this.playerBikeModel);
      this.playerBikeModel = null;
    }

    const template = this.bikeTemplates[this.bikeId] ?? this.bikeTemplates.scooter;
    if (!template) return;

    const riderCfg = this.getActiveRider();
    const bikeCfg = this.getActiveBike();

    const bike = template.clone(true);
    bike.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const mat = o.material as THREE.MeshStandardMaterial;
        if (!mat || !mat.name) return;

        if (mat.name === 'Headlight') {
          o.material = this.sharedHeadlightMat;
        } else if (mat.name === 'Taillight') {
          o.material = this.sharedTaillightMat;
        } else if (mat.name === 'TaillightAmber') {
          o.material = this.sharedTaillightAmberMat;
        } else if (mat.name === 'BodyPaint' || mat.name === 'ScooterWhite') {
          const m = mat.clone();
          m.color.setHex(bikeCfg.bodyHex);
          o.material = m;
        } else if (mat.name === 'RiderJacket') {
          const m = mat.clone();
          m.color.setHex(riderCfg.colors.shirtHex);
          o.material = m;
        } else if (mat.name === 'HawaiianShirt') {
          // Keep Lucas's iconic floral print untinted; tint subtly for Maya/Thiago so each rider is visually distinct
          if (riderCfg.id !== 'lucas') {
            const m = mat.clone();
            m.color.setHex(riderCfg.colors.shirtHex);
            o.material = m;
          }
        } else if (mat.name === 'Helmet' || mat.name === 'RiderHelmet') {
          const m = mat.clone();
          m.color.setHex(riderCfg.colors.helmetHex);
          o.material = m;
        } else if (mat.name === 'RiderAccent') {
          const m = mat.clone();
          m.color.setHex(riderCfg.colors.accentHex);
          m.emissive.setHex(riderCfg.colors.accentHex);
          m.emissiveIntensity = 0.9;
          o.material = m;
        }
      }
    });

    this.playerBikeModel = bike;
    this.playerWheelF = bike.getObjectByName('WheelFront') ?? null;
    this.playerWheelR = bike.getObjectByName('WheelRear') ?? null;
    if (this.playerWheelR && this.playerWheelR.position.z < -0.1) {
      this.playerRearPivotZ = Math.abs(this.playerWheelR.position.z);
      this.playerRearPivotY = Math.max(0.22, this.playerWheelR.position.y);
    } else {
      this.playerRearPivotZ = 0.68;
      this.playerRearPivotY = 0.28;
    }

    // Dual-layer Turbo Exhaust Flame reusing shared geometries & materials
    const makeFlameGroup = () => {
      const g = new THREE.Group();
      const outer = new THREE.Mesh(this.playerFlameOuterGeo, this.flameOuterMat!);
      const inner = new THREE.Mesh(this.playerFlameInnerGeo, this.flameInnerMat!);
      g.add(outer, inner);
      g.visible = false;
      return g;
    };

    this.flameLeft = makeFlameGroup();
    this.flameRight = makeFlameGroup();

    if (this.bikeId === 'esportiva') {
      this.flameLeft.position.set(-0.20, 0.56, -0.95);
      this.flameRight.position.set(0.20, 0.56, -0.95);
    } else if (this.bikeId === 'cross') {
      this.flameLeft.position.set(-0.22, 0.78, -0.92);
      this.flameRight.position.set(-0.22, 0.78, -0.84);
      this.flameRight.scale.set(0.68, 0.68, 0.72);
    } else {
      this.flameLeft.position.set(-0.23, 0.27, -0.88);
      this.flameRight.position.set(-0.23, 0.27, -0.80);
      this.flameRight.scale.set(0.68, 0.68, 0.72);
    }

    bike.add(this.flameLeft, this.flameRight);
    this.playerRoot.add(bike);
  }

  private setupRivals(template: THREE.Group): void {
    this.rivalTemplate = template;
    this.rebuildRivals();
  }

  private drawRivalDebugLabel(r: RivalAgent, pct: number, state: RivalNitroDebugState): void {
    if (!r.debugLabelCtx || !r.debugLabelCanvas || !r.debugLabelTex) return;
    const key = `${pct}|${state}`;
    if (r.debugLabelLastKey === key) return;
    r.debugLabelLastKey = key;

    const ctx = r.debugLabelCtx;
    const w = r.debugLabelCanvas.width;
    const h = r.debugLabelCanvas.height;
    ctx.clearRect(0, 0, w, h);

    let borderCol = 'rgba(130, 240, 175, 0.9)';
    let textCol = '#e6fff0';
    let bgCol = 'rgba(10, 14, 24, 0.78)';
    if (state === 'SUPER AZUL!') {
      borderCol = 'rgba(40, 215, 255, 0.98)';
      textCol = '#8af5ff';
      bgCol = 'rgba(6, 24, 48, 0.86)';
    } else if (state === 'NITRO!') {
      borderCol = 'rgba(255, 132, 42, 0.98)';
      textCol = '#ffcf70';
      bgCol = 'rgba(44, 14, 8, 0.86)';
    } else if (state === 'HOLD') {
      borderCol = 'rgba(255, 206, 92, 0.85)';
      textCol = '#ffe199';
      bgCol = 'rgba(28, 22, 12, 0.76)';
    } else if (state === 'CD') {
      borderCol = 'rgba(148, 163, 184, 0.7)';
      textCol = '#cbd5e1';
      bgCol = 'rgba(14, 18, 28, 0.72)';
    }

    const pad = 6;
    const radius = 14;
    ctx.beginPath();
    ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, radius);
    ctx.fillStyle = bgCol;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = borderCol;
    ctx.stroke();

    ctx.font = 'bold 26px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = textCol;
    ctx.fillText(`${pct}% ${state}`, w / 2, h / 2 + 1);

    r.debugLabelTex.needsUpdate = true;
  }

  private rebuildRivals(): void {
    if (!this.rivalTemplate) return;

    // Remove previous rival meshes, blob shadows, grounded lights & dispose debug textures if roster is being rebuilt
    for (const prev of this.rivals) {
      if (prev.debugLabelTex) prev.debugLabelTex.dispose();
      this.scene.remove(prev.mesh);
      this.scene.remove(prev.blobShadow);
      this.scene.remove(prev.underglow);
      this.scene.remove(prev.headlightBeam);
      this.scene.remove(prev.taillightPool);
      this.scene.remove(prev.nitroTrailMesh);
    }
    this.rivals = [];
    this.rivalRosterRiderId = this.riderId;

    // Single source of truth: the 5 characters from CHARACTERS that the player did not pick
    const rivalCharacters = CHARACTERS.filter((c) => c.id !== this.riderId);

    rivalCharacters.forEach((char, idx) => {
      const clone = this.rivalTemplate!.clone(true);
      const { bikeHex, shirtHex, helmetHex, accentHex } = char.colors;

      clone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const mat = o.material as THREE.MeshStandardMaterial;
          if (!mat || !mat.name) return;

          if (mat.name === 'Headlight') {
            o.material = this.sharedHeadlightMat;
          } else if (mat.name === 'Taillight') {
            o.material = this.sharedTaillightMat;
          } else if (mat.name === 'BodyPaint' || mat.name === 'ScooterWhite') {
            const tinted = mat.clone();
            tinted.color.setHex(bikeHex);
            tinted.emissive.setHex(bikeHex);
            tinted.emissiveIntensity = 0.28;
            o.material = tinted;
          } else if (mat.name === 'RiderJacket' || mat.name === 'HawaiianShirt') {
            const jMat = mat.clone();
            jMat.color.setHex(shirtHex);
            o.material = jMat;
          } else if (mat.name === 'Helmet' || mat.name === 'RiderHelmet') {
            const hMat = mat.clone();
            hMat.color.setHex(helmetHex);
            o.material = hMat;
          } else if (mat.name === 'RiderAccent') {
            const acc = mat.clone();
            acc.color.setHex(accentHex);
            acc.emissive.setHex(accentHex);
            acc.emissiveIntensity = 1.0;
            o.material = acc;
          }
        }
      });

      // 1. Soft radial gradient underglow pool grounded on the asphalt beneath the rival bike (never tilts with lean)
      const glowMat = new THREE.MeshBasicMaterial({
        map: this.softRadialGlowTex,
        color: accentHex,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const underglow = new THREE.Mesh(this.rivalUnderglowGeo, glowMat);
      underglow.scale.set(0.95, 1, 1.6);
      this.scene.add(underglow);

      // 1b. Soft additive front headlight cone & red taillight reflection grounded on the asphalt (shared materials)
      const headlightBeam = new THREE.Mesh(this.blobShadowGeo, this.rivalHeadlightBeamMat);
      headlightBeam.scale.set(4.2, 1, 10.6);
      this.scene.add(headlightBeam);

      const taillightPool = new THREE.Mesh(this.blobShadowGeo, this.rivalTaillightPoolMat);
      taillightPool.scale.set(2.2, 1, 3.0);
      this.scene.add(taillightPool);

      // Soft red additive taillight glow sprite on the bike's tail for long-distance dark readability
      const tailSprite = new THREE.Sprite(this.rivalTaillightSpriteMat);
      tailSprite.position.set(0, 0.96, -1.10);
      tailSprite.scale.set(0.85, 0.62, 1);
      clone.add(tailSprite);

      // 2. Twin compact glowing neon taillight ribbons tucked closely behind the bike tail
      const trailMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      for (const tx of [-0.16, 0.16]) {
        const trail = new THREE.Mesh(this.rivalTrailGeo, trailMat);
        trail.position.set(tx, 0.86, -1.52);
        clone.add(trail);
      }

      // 2b. Dedicated luminous nitro trail ribbon aligned to the track curve behind exhaust (red-orange for N1, electric blue for N2)
      const nitroTrailMat = new THREE.MeshBasicMaterial({
        color: 0xff5500,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const nitroTrailMesh = new THREE.Mesh(this.rivalNitroTrailGeo, nitroTrailMat);
      nitroTrailMesh.visible = false;
      this.scene.add(nitroTrailMesh);

      // 3. Floating overhead Rival Marker (inverted glowing chevron + ring)
      const markerGroup = new THREE.Group();
      const markerMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.88,
      });
      const markerRingMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const cone = new THREE.Mesh(this.rivalMarkerConeGeo, markerMat);
      const ring = new THREE.Mesh(this.rivalMarkerRingGeo, markerRingMat);
      ring.position.y = 0.24;
      markerGroup.add(cone, ring);
      markerGroup.position.set(0, 2.35, 0);
      clone.add(markerGroup);

      // 4. Twin Rival Turbo Exhaust Flames (independent materials per rival for simultaneous Level 1 red & Level 2 blue)
      const flameOuterMat = new THREE.MeshBasicMaterial({
        color: 0xff2a00,
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flameInnerMat = new THREE.MeshBasicMaterial({
        color: 0xffdd44,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const makeRivalFlameGroup = () => {
        const g = new THREE.Group();
        g.add(
          new THREE.Mesh(this.rivalFlameOuterGeo, flameOuterMat),
          new THREE.Mesh(this.rivalFlameInnerGeo, flameInnerMat)
        );
        g.visible = false;
        return g;
      };
      const flameLeft = makeRivalFlameGroup();
      const flameRight = makeRivalFlameGroup();
      flameLeft.position.set(-0.20, 0.56, -0.95);
      flameRight.position.set(0.20, 0.56, -0.95);
      clone.add(flameLeft, flameRight);

      // 5. Optional floating nitro debug label above rival (controlled by SHOW_RIVAL_NITRO_DEBUG)
      let debugLabelSprite: THREE.Sprite | null = null;
      let debugLabelCanvas: HTMLCanvasElement | null = null;
      let debugLabelCtx: CanvasRenderingContext2D | null = null;
      let debugLabelTex: THREE.CanvasTexture | null = null;
      if (SHOW_RIVAL_NITRO_DEBUG) {
        debugLabelCanvas = document.createElement('canvas');
        debugLabelCanvas.width = 256;
        debugLabelCanvas.height = 64;
        debugLabelCtx = debugLabelCanvas.getContext('2d');
        debugLabelTex = new THREE.CanvasTexture(debugLabelCanvas);
        debugLabelTex.colorSpace = THREE.SRGBColorSpace;
        const spMat = new THREE.SpriteMaterial({
          map: debugLabelTex,
          transparent: true,
          depthWrite: false,
          depthTest: false,
        });
        debugLabelSprite = new THREE.Sprite(spMat);
        debugLabelSprite.position.set(0, 3.25, 0);
        debugLabelSprite.scale.set(2.5, 0.62, 1);
        debugLabelSprite.renderOrder = 20;
        debugLabelSprite.visible = false;
        clone.add(debugLabelSprite);
      }

      // 6. Soft asphalt blob shadow reusing shared geometry & material
      const blobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
      blobShadow.scale.set(1.65, 1, 2.85);
      this.scene.add(blobShadow);

      this.scene.add(clone);
      const initS = 20;
      const initCarriageCenter = this.track.getCarriagewayCenterAt(initS);
      const initHalfSpan =
        (this.track.getRoadHalfWidthAt(initS) - this.track.getMedianHalfWidthAt(initS)) *
        RIVALS_BALANCE.steeringAndDodge.preferredSpanNormal;
      const initLat = initCarriageCenter + char.preferredLaneOffset * initHalfSpan;
      this.rivals.push({
        character: char,
        s: initS,
        lateral: initLat,
        lateralNorm: this.track.lateralToNormalized(initS, initLat),
        targetLateral: initLat,
        height: 0,
        vy: 0,
        airborne: false,
        airPitch: 0,
        speed: 0,
        lean: 0,
        laneTimer:
          RIVALS_BALANCE.gridAndLaunch.initLaneTimerBaseSec +
          idx * RIVALS_BALANCE.gridAndLaunch.initLaneTimerStepSec,
        linePhase: idx * RIVALS_BALANCE.gridAndLaunch.initLinePhaseStep,
        oncoming: false,
        oncomingTimer: 0,
        rubberBandMult: 1.0,
        inFarAheadBand: false,
        nitro: RIVALS_BALANCE.gridAndLaunch.initialNitro,
        turboActive: false,
        nitroMode: 'none',
        turboTimer: 0,
        turboCooldown:
          RIVALS_BALANCE.gridAndLaunch.initialTurboCooldownBaseSec +
          idx * RIVALS_BALANCE.gridAndLaunch.initialTurboCooldownStepSec,
        landingBoostTimer: 0,
        boostVisualTimer: 0,
        recentDodgeTimer: 0,
        recentCurveTimer: 0,
        seekingTarget: 'none',
        pickupCooldowns: new Map(),
        rampCooldowns: new Map(),
        mistakeTimer: 0,
        flareSlowTimer: 0,
        flareCooldown: 0,
        mesh: clone,
        wheelFront: clone.getObjectByName('WheelFront') ?? null,
        wheelRear: clone.getObjectByName('WheelRear') ?? null,
        marker: markerGroup,
        flameLeft,
        flameRight,
        flameOuterMat,
        flameInnerMat,
        nitroTrailMesh,
        nitroTrailMat,
        trailMat,
        underglow,
        underglowMat: glowMat,
        headlightBeam,
        taillightPool,
        blobShadow,
        debugLabelSprite,
        debugLabelCanvas,
        debugLabelCtx,
        debugLabelTex,
        debugLabelLastKey: '',
      });
    });
  }

  private placeRivalsOnGrid(): void {
    // Grid start for 5 rivals read exclusively from TrackConfig.startGrid.slots
    const gridSlots = this.track.config.startGrid.slots;
    this.rivals.forEach((r, i) => {
      const slot = gridSlots[i];
      const s = slot ? slot.s : 16 + i * 6;
      const latNorm = slot
        ? slot.lateralNorm
        : this.track.lateralToNormalized(s, this.track.getCarriagewayCenterAt(s));
      const lat = this.track.normalizedToLateral(s, latNorm);
      const carriageCenter = this.track.getCarriagewayCenterAt(s);
      const halfSpan =
        (this.track.getRoadHalfWidthAt(s) - this.track.getMedianHalfWidthAt(s)) *
        RIVALS_BALANCE.steeringAndDodge.preferredSpanNormal;

      r.s = s;
      r.lateralNorm = latNorm;
      r.lateral = lat;
      r.targetLateral = carriageCenter + r.character.preferredLaneOffset * halfSpan;
      r.height = 0;
      r.vy = 0;
      r.airborne = false;
      r.airPitch = 0;
      r.speed = 0;
      r.lean = 0;
      r.laneTimer =
        RIVALS_BALANCE.gridAndLaunch.gridLaneTimerBaseSec +
        i * RIVALS_BALANCE.gridAndLaunch.gridLaneTimerStepSec;
      r.oncoming = false;
      r.oncomingTimer = 0;
      r.rubberBandMult = 1.0;
      r.inFarAheadBand = false;
      r.nitro = RIVALS_BALANCE.gridAndLaunch.initialNitro;
      r.turboActive = false;
      r.nitroMode = 'none';
      r.turboTimer = 0;
      r.turboCooldown =
        RIVALS_BALANCE.gridAndLaunch.initialTurboCooldownBaseSec +
        i * RIVALS_BALANCE.gridAndLaunch.initialTurboCooldownStepSec;
      r.landingBoostTimer = 0;
      r.boostVisualTimer = 0;
      r.recentDodgeTimer = 0;
      r.recentCurveTimer = 0;
      r.seekingTarget = 'none';
      r.pickupCooldowns.clear();
      r.rampCooldowns.clear();
      r.mistakeTimer = 0;
      r.flareSlowTimer = 0;
      r.flareCooldown = 0;
      r.flameLeft.visible = false;
      r.flameRight.visible = false;
      r.nitroTrailMesh.visible = false;
      r.trailMat.color.setHex(r.character.colors.accentHex);
      r.trailMat.opacity = 0.52;
      r.underglowMat.color.setHex(r.character.colors.accentHex);
      r.underglowMat.opacity = 0.26;
      r.debugLabelLastKey = '';
      if (r.debugLabelSprite) {
        r.debugLabelSprite.visible = false;
      }
    });
  }

  private createBoxTruckSideTexture(baseHex: string, stripeTone: string): THREE.CanvasTexture {
    const w = 256;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);

    // Subtle metallic horizontal corrugation ribs along the cargo box
    for (let y = 8; y < h - 14; y += 8) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(0, y, w, 2);
      ctx.fillStyle = 'rgba(24, 30, 38, 0.16)';
      ctx.fillRect(0, y + 3, w, 2);
    }

    // Top & bottom metallic frame rails
    ctx.fillStyle = 'rgba(220, 226, 234, 0.45)';
    ctx.fillRect(0, 0, w, 6);
    ctx.fillStyle = 'rgba(42, 48, 56, 0.45)';
    ctx.fillRect(0, h - 8, w, 8);

    // Subtle horizontal livery stripe
    ctx.fillStyle = stripeTone;
    ctx.fillRect(0, h * 0.56, w, 10);

    // Red & white reflective conspicuity safety tape along lower side edge
    for (let x = 6; x < w - 6; x += 24) {
      ctx.fillStyle = '#ef233c';
      ctx.fillRect(x, h - 18, 12, 7);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x + 12, h - 18, 10, 7);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.trafficExtraTexs.push(tex);
    return tex;
  }

  private createBoxTruckRearTexture(baseHex: string): THREE.CanvasTexture {
    const w = 128;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);

    // Rear double-door frame & vertical seam
    ctx.strokeStyle = 'rgba(38, 44, 52, 0.55)';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, w - 16, h - 22);
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 8);
    ctx.lineTo(w * 0.5, h - 14);
    ctx.stroke();

    // Door locking bars
    ctx.fillStyle = 'rgba(180, 188, 198, 0.72)';
    ctx.fillRect(w * 0.42, 14, 3, h - 32);
    ctx.fillRect(w * 0.56, 14, 3, h - 32);

    // High-visibility red/white reflective rear chevron bar
    for (let x = 8; x < w - 8; x += 20) {
      ctx.fillStyle = '#ff2a3c';
      ctx.fillRect(x, h - 20, 10, 9);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x + 10, h - 20, 10, 9);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.trafficExtraTexs.push(tex);
    return tex;
  }

  private setupTraffic(template: THREE.Group): void {
    // High-contrast bright white, pearl, silver, and light grey civilian car finishes so silhouettes pop clearly against dark asphalt
    const colors = [0xffffff, 0xf1f5f9, 0xe2e8f0, 0xd8e1eb, 0xf8fafc, 0xcbd5e1, 0xe6ecf4];
    // Density-based civilian traffic spacing read from TrackConfig.spawning.traffic
    const cfg = this.track.config.spawning.traffic;
    const trafficDensity = cfg.trafficDensity ?? 1.0;
    const allowTrucks = cfg.allowTrucks === true;
    const usableLen = Math.max(100, this.track.totalLength - cfg.startOffsetMeters - cfg.endMarginMeters);
    const effectiveSpacing = Math.max(40, cfg.spacingMeters / Math.max(0.5, trafficDensity));
    const count = Math.max(4, Math.round(usableLen / effectiveSpacing));
    const lanesNorm = cfg.lanePatternNorm;

    // Reuse shared materials across all civilian traffic cars (zero duplicate per-car material allocations)
    const bodyMatCache = new Map<number, THREE.MeshStandardMaterial>();
    let sharedTrimMat: THREE.MeshStandardMaterial | null = null;
    let sharedGlassMat: THREE.MeshStandardMaterial | null = null;

    // Optional procedural box truck shared geometries & materials (only allocated when allowTrucks === true)
    let truckShared: {
      boxGeo: THREE.BoxGeometry;
      cabGeo: THREE.BoxGeometry;
      fairingGeo: THREE.BoxGeometry;
      windshieldGeo: THREE.BoxGeometry;
      bumperGeo: THREE.BoxGeometry;
      wheelGeo: THREE.CylinderGeometry;
      headlightGeo: THREE.BoxGeometry;
      taillightGeo: THREE.BoxGeometry;
      darkMat: THREE.MeshStandardMaterial;
      glassMat: THREE.MeshStandardMaterial;
      tireMat: THREE.MeshStandardMaterial;
      variants: Array<{
        cabMat: THREE.MeshStandardMaterial;
        boxMats: THREE.MeshStandardMaterial[];
      }>;
    } | null = null;

    if (allowTrucks) {
      const boxGeo = new THREE.BoxGeometry(2.58, 2.55, 6.7);
      const cabGeo = new THREE.BoxGeometry(2.34, 1.98, 2.25);
      const fairingGeo = new THREE.BoxGeometry(2.26, 0.58, 1.55);
      const windshieldGeo = new THREE.BoxGeometry(2.12, 0.84, 0.14);
      const bumperGeo = new THREE.BoxGeometry(2.56, 0.42, 0.34);
      const wheelGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.36, 10);
      wheelGeo.rotateZ(Math.PI / 2);
      const headlightGeo = new THREE.BoxGeometry(0.42, 0.24, 0.12);
      const taillightGeo = new THREE.BoxGeometry(0.46, 0.22, 0.12);

      this.trafficExtraGeos.push(
        boxGeo,
        cabGeo,
        fairingGeo,
        windshieldGeo,
        bumperGeo,
        wheelGeo,
        headlightGeo,
        taillightGeo
      );

      const darkMat = new THREE.MeshStandardMaterial({ color: 0x363d48, roughness: 0.6, metalness: 0.35 });
      const glassMat = new THREE.MeshStandardMaterial({
        color: 0x1e2e44,
        roughness: 0.18,
        metalness: 0.4,
        emissive: 0x162234,
        emissiveIntensity: 0.14,
      });
      const tireMat = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.88 });
      this.trafficExtraMats.push(darkMat, glassMat, tireMat);

      const palette: Array<{ hex: number; css: string; stripe: string; cabHex: number }> = [
        { hex: 0xeef2f6, css: '#eef2f6', stripe: 'rgba(30, 80, 140, 0.62)', cabHex: 0xf4f7fa }, // White
        { hex: 0xcfd6df, css: '#cfd6df', stripe: 'rgba(62, 74, 90, 0.55)', cabHex: 0xd8dfe8 }, // Silver
        { hex: 0x4a6b8a, css: '#4a6b8a', stripe: 'rgba(220, 232, 245, 0.52)', cabHex: 0x3c5975 }, // Sober blue
        { hex: 0xc96a34, css: '#c96a34', stripe: 'rgba(245, 224, 198, 0.52)', cabHex: 0xb85c2a }, // Matte orange
      ];

      const variants = palette.map((p) => {
        const sideTex = this.createBoxTruckSideTexture(p.css, p.stripe);
        const rearTex = this.createBoxTruckRearTexture(p.css);
        const sideMat = new THREE.MeshStandardMaterial({
          map: sideTex,
          roughness: 0.52,
          metalness: 0.22,
          emissive: p.hex,
          emissiveIntensity: 0.14,
        });
        const rearMat = new THREE.MeshStandardMaterial({
          map: rearTex,
          roughness: 0.54,
          metalness: 0.2,
          emissive: p.hex,
          emissiveIntensity: 0.16,
        });
        const plainMat = new THREE.MeshStandardMaterial({
          color: p.hex,
          roughness: 0.58,
          metalness: 0.18,
          emissive: p.hex,
          emissiveIntensity: 0.12,
        });
        const cabMat = new THREE.MeshStandardMaterial({
          color: p.cabHex,
          roughness: 0.42,
          metalness: 0.25,
          emissive: p.cabHex,
          emissiveIntensity: 0.14,
        });
        this.trafficBodyMats.push(sideMat, rearMat, plainMat, cabMat);
        // BoxGeometry material order: +x, -x, +y, -y, +z (front), -z (rear)
        return {
          cabMat,
          boxMats: [sideMat, sideMat, plainMat, darkMat, plainMat, rearMat],
        };
      });

      truckShared = {
        boxGeo,
        cabGeo,
        fairingGeo,
        windshieldGeo,
        bumperGeo,
        wheelGeo,
        headlightGeo,
        taillightGeo,
        darkMat,
        glassMat,
        tireMat,
        variants,
      };
    }

    const buildBoxTruckGroup = (variantIdx: number, oncoming: boolean): THREE.Group => {
      const ts = truckShared!;
      const v = ts.variants[variantIdx % ts.variants.length];
      const g = new THREE.Group();

      // Rectangular cargo box (baú) centered slightly toward rear (-Z)
      const cargoBox = new THREE.Mesh(ts.boxGeo, v.boxMats);
      cargoBox.position.set(0, 2.18, -1.15);
      g.add(cargoBox);

      // Low-poly forward cab (+Z)
      const cab = new THREE.Mesh(ts.cabGeo, v.cabMat);
      cab.position.set(0, 1.56, 3.38);
      g.add(cab);

      // Aerodynamic roof fairing blending cab into tall box
      const fairing = new THREE.Mesh(ts.fairingGeo, v.cabMat);
      fairing.position.set(0, 2.82, 3.02);
      fairing.rotation.x = -0.22;
      g.add(fairing);

      // Front windshield
      const windshield = new THREE.Mesh(ts.windshieldGeo, ts.glassMat);
      windshield.position.set(0, 1.92, 4.48);
      g.add(windshield);

      // Front & rear bumpers
      const frontBumper = new THREE.Mesh(ts.bumperGeo, ts.darkMat);
      frontBumper.position.set(0, 0.56, 4.48);
      const rearBumper = new THREE.Mesh(ts.bumperGeo, ts.darkMat);
      rearBumper.position.set(0, 0.58, -4.48);
      g.add(frontBumper, rearBumper);

      // 6 wheels (front steer axle + twin rear axles)
      const wheelZ = [3.45, -2.05, -3.35];
      for (const wz of wheelZ) {
        for (const wx of [-1.18, 1.18]) {
          const w = new THREE.Mesh(ts.wheelGeo, ts.tireMat);
          w.position.set(wx, 0.48, wz);
          g.add(w);
        }
      }

      // Emissive front headlights & distinct red rear taillights
      for (const lx of [-0.88, 0.88]) {
        const hl = new THREE.Mesh(ts.headlightGeo, this.sharedHeadlightMat);
        hl.position.set(lx, 0.88, 4.52);
        g.add(hl);

        const tl = new THREE.Mesh(ts.taillightGeo, this.sharedTaillightMat);
        tl.position.set(lx, 0.92, -4.52);
        g.add(tl);
      }

      // Soft grounded blob shadow scaled to box truck footprint
      const blobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
      blobShadow.position.set(0, 0.036, 0);
      blobShadow.scale.set(3.8, 1, 10.4);
      g.add(blobShadow);

      // Additive asphalt light reflections & glow sprites (zero extra PointLights)
      if (oncoming) {
        for (const sx of [-0.88, 0.88]) {
          const hlSprite = new THREE.Sprite(this.trafficHeadlightSpriteMat);
          hlSprite.position.set(sx, 0.9, 4.62);
          hlSprite.scale.set(1.85, 1.25, 1);
          g.add(hlSprite);

          const beam = new THREE.Mesh(this.blobShadowGeo, this.trafficHeadlightBeamMat);
          beam.position.set(sx * 1.05, 0.045, 11.4);
          beam.scale.set(4.3, 1, 15.2);
          g.add(beam);
        }
      } else {
        for (const sx of [-0.88, 0.88]) {
          const tlSprite = new THREE.Sprite(this.trafficTaillightSpriteMat);
          tlSprite.position.set(sx, 0.92, -4.6);
          tlSprite.scale.set(1.25, 0.82, 1);
          g.add(tlSprite);
        }
        const tlPool = new THREE.Mesh(this.blobShadowGeo, this.trafficTaillightPoolMat);
        tlPool.position.set(0, 0.045, -5.8);
        tlPool.scale.set(3.6, 1, 4.0);
        g.add(tlPool);
      }

      return g;
    };

    const forwardLanes = lanesNorm.filter((l) => l > 0).sort((a, b) => a - b); // left-fast -> right-slow
    const oncomingLanes = lanesNorm.filter((l) => l < 0).sort((a, b) => a - b); // outer-right-oncoming -> inner
    const spawnedForward: Array<{ s: number; laneIdx: number }> = [];

    for (let i = 0; i < count; i++) {
      const laneIdx = i % lanesNorm.length;
      const lateralNorm = lanesNorm[laneIdx];
      const oncoming = lateralNorm < 0;

      // Decide if this vehicle is a box truck (only on tracks with allowTrucks === true)
      // Prefer rightmost forward lane(s) for trucks, keeping left/center lanes for faster cars
      let isTruck = false;
      if (allowTrucks && truckShared) {
        if (!oncoming) {
          const fwdIdx = forwardLanes.indexOf(lateralNorm);
          const isRightmost = fwdIdx === forwardLanes.length - 1;
          const isCenter = forwardLanes.length >= 3 && fwdIdx === forwardLanes.length - 2;
          if (isRightmost) {
            isTruck = i % 3 !== 2; // ~66% of rightmost lane are slow box trucks
          } else if (isCenter) {
            isTruck = i % 7 === 0; // occasional truck in center lane
          }
        } else {
          const onIdx = oncomingLanes.indexOf(lateralNorm);
          if (onIdx === 0 && i % 4 === 0) {
            isTruck = true; // occasional oncoming truck in outer oncoming lane
          }
        }
      }

      let mesh: THREE.Group;
      if (isTruck) {
        mesh = buildBoxTruckGroup(i, oncoming);
      } else {
        const clone = template.clone(true);
        const hex = colors[i % colors.length];
        clone.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const mat = o.material as THREE.MeshStandardMaterial;
            if (!mat || !mat.name) return;
            if (mat.name === 'Headlight') {
              o.material = this.sharedHeadlightMat;
            } else if (mat.name === 'Taillight') {
              o.material = this.sharedTaillightMat;
            } else if (mat.name === 'CarBody') {
              let tinted = bodyMatCache.get(hex);
              if (!tinted) {
                tinted = mat.clone();
                tinted.userData.sharedTemplate = false;
                tinted.color.setHex(hex);
                tinted.metalness = 0.22;
                tinted.roughness = 0.28;
                tinted.emissive.setHex(hex);
                tinted.emissiveIntensity = 0.16;
                bodyMatCache.set(hex, tinted);
                this.trafficBodyMats.push(tinted);
              }
              o.material = tinted;
            } else if (mat.name === 'CarTrim') {
              if (!sharedTrimMat) {
                sharedTrimMat = mat.clone();
                sharedTrimMat.userData.sharedTemplate = false;
                sharedTrimMat.color.setHex(0x525a68);
                sharedTrimMat.roughness = 0.45;
                this.trafficExtraMats.push(sharedTrimMat);
              }
              o.material = sharedTrimMat;
            } else if (mat.name === 'CarGlass') {
              if (!sharedGlassMat) {
                sharedGlassMat = mat.clone();
                sharedGlassMat.userData.sharedTemplate = false;
                sharedGlassMat.color.setHex(0x2c3e5a);
                sharedGlassMat.metalness = 0.35;
                sharedGlassMat.roughness = 0.12;
                sharedGlassMat.emissive.setHex(0x261d38);
                sharedGlassMat.emissiveIntensity = 0.18;
                this.trafficExtraMats.push(sharedGlassMat);
              }
              o.material = sharedGlassMat;
            }
          }
        });

        // Soft circular/oval asphalt blob shadow beneath each traffic car (shared geometry & material)
        const blobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
        blobShadow.position.set(0, 0.035, 0);
        blobShadow.scale.set(3.0, 1, 5.6);
        clone.add(blobShadow);

        if (oncoming) {
          for (const sx of [-0.64, 0.64]) {
            const hlSprite = new THREE.Sprite(this.trafficHeadlightSpriteMat);
            hlSprite.position.set(sx, 0.64, 2.24);
            hlSprite.scale.set(1.55, 1.08, 1);
            clone.add(hlSprite);

            const beam = new THREE.Mesh(this.blobShadowGeo, this.trafficHeadlightBeamMat);
            beam.position.set(sx * 1.08, 0.045, 8.4);
            beam.scale.set(3.8, 1, 13.5);
            clone.add(beam);
          }
        } else {
          for (const sx of [-0.64, 0.64]) {
            const tlSprite = new THREE.Sprite(this.trafficTaillightSpriteMat);
            tlSprite.position.set(sx, 0.72, -2.22);
            tlSprite.scale.set(1.05, 0.68, 1);
            clone.add(tlSprite);
          }
          const tlPool = new THREE.Mesh(this.blobShadowGeo, this.trafficTaillightPoolMat);
          tlPool.position.set(0, 0.045, -3.2);
          tlPool.scale.set(2.8, 1, 3.2);
          clone.add(tlPool);
        }
        mesh = clone;
      }

      let s = cfg.startOffsetMeters + (i / count) * usableLen;

      // Open-corridor spawn rule: never spawn forward vehicles across all forward lanes at the same s
      if (!oncoming && forwardLanes.length >= 2) {
        const fwdLaneIdx = forwardLanes.indexOf(lateralNorm);
        let attempts = 0;
        while (attempts < 4) {
          const occupied = new Set<number>([fwdLaneIdx]);
          for (const prev of spawnedForward) {
            if (Math.abs(this.signedTrackDelta(s, prev.s)) < 34) {
              occupied.add(prev.laneIdx);
            }
          }
          if (occupied.size < forwardLanes.length) break;
          s = this.track.wrapS(s + 38);
          attempts++;
        }
        spawnedForward.push({ s, laneIdx: fwdLaneIdx });
      }

      // Speed distribution: slower box trucks in right lane, faster cars in left/center lanes
      let speed: number;
      if (allowTrucks) {
        if (oncoming) {
          speed = isTruck ? -(13.5 + (i % 2) * 1.8) : -(20.5 + (i % 3) * 2.5);
        } else if (isTruck) {
          speed = 13.8 + (i % 3) * 1.1; // Slower trucks on the right
        } else {
          const fwdIdx = Math.max(0, forwardLanes.indexOf(lateralNorm));
          // Leftmost lane fastest, center medium-fast, right lane calmer
          const laneBonus = fwdIdx === 0 ? 5.5 : fwdIdx === 1 ? 2.5 : 0;
          speed = 21.0 + laneBonus + (i % 3) * 1.6;
        }
      } else {
        speed = oncoming ? -(17.5 + (i % 3) * 2.5) : 20.0 + (i % 3) * 2.5;
      }

      this.scene.add(mesh);
      this.traffic.push({
        s,
        lateralNorm,
        lateral: this.track.normalizedToLateral(s, lateralNorm),
        speed,
        baseSpeed: speed,
        nearMissed: false,
        isTruck,
        halfLength: isTruck ? 4.65 : 2.75,
        halfWidth: isTruck ? 1.48 : 1.15,
        grazeHalfL: isTruck ? 4.9 : 2.9,
        grazeHalfW: isTruck ? 2.15 : 1.78,
        nearMissHalfL: isTruck ? 5.4 : 3.4,
        nearMissHalfW: isTruck ? 3.1 : 2.65,
        height: isTruck ? 3.55 : 1.45,
        mesh,
      });
    }
  }

  private setupPolice(template: THREE.Group): void {
    // Pool of 3 rear-pursuit police interceptors sharing geometries & synchronized soft-gradient siren materials
    const groundGlowGeo = new THREE.PlaneGeometry(6.8, 6.8);
    groundGlowGeo.rotateX(-Math.PI / 2);

    const redGlowMat = new THREE.MeshBasicMaterial({
      map: this.softRadialGlowTex,
      color: 0xff1a33,
      transparent: true,
      opacity: 0.30,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const blueGlowMat = new THREE.MeshBasicMaterial({
      map: this.softRadialGlowTex,
      color: 0x1a75ff,
      transparent: true,
      opacity: 0.30,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const redHaloMat = new THREE.SpriteMaterial({
      map: this.sirenHaloTex,
      color: 0xff2244,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const blueHaloMat = new THREE.SpriteMaterial({
      map: this.sirenHaloTex,
      color: 0x1e88ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beaconMat = new THREE.SpriteMaterial({
      map: this.sirenHaloTex,
      color: 0xff2244,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.policeGroundRedMat = redGlowMat;
    this.policeGroundBlueMat = blueGlowMat;
    this.policeRedHaloMat = redHaloMat;
    this.policeBlueHaloMat = blueHaloMat;
    this.policeBeaconMat = beaconMat;

    for (let i = 0; i < POLICE_BALANCE.poolSize; i++) {
      const clone = template.clone(true);

      clone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const mat = o.material as THREE.MeshStandardMaterial;
          if (!mat || !mat.name) return;
          if (mat.name === 'Headlight') {
            o.material = this.sharedHeadlightMat;
          } else if (mat.name === 'Taillight') {
            o.material = this.sharedTaillightMat;
          } else if (mat.name === 'TaillightAmber') {
            o.material = this.sharedTaillightAmberMat;
          } else if (mat.name === 'LightBarRed') {
            if (!this.policeRedMat) this.policeRedMat = mat.clone();
            o.material = this.policeRedMat;
          } else if (mat.name === 'LightBarBlue') {
            if (!this.policeBlueMat) this.policeBlueMat = mat.clone();
            o.material = this.policeBlueMat;
          } else if (mat.name === 'LightBarWhite') {
            if (!this.policeWhiteMat) this.policeWhiteMat = mat.clone();
            o.material = this.policeWhiteMat;
          }
        }
      });

      // Soft asphalt blob shadow beneath each police interceptor (shared geometry & material, grounded in scene so it stays on asphalt during jumps)
      const blobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
      blobShadow.position.set(0, 0.035, 0);
      blobShadow.scale.set(3.1, 1, 5.8);
      blobShadow.visible = false;
      this.scene.add(blobShadow);

      // Alternating red & blue siren light pools projected on the asphalt
      const redGlow = new THREE.Mesh(groundGlowGeo, redGlowMat);
      redGlow.position.set(-1.1, 0.06, -0.2);
      clone.add(redGlow);

      const blueGlow = new THREE.Mesh(groundGlowGeo, blueGlowMat);
      blueGlow.position.set(1.1, 0.06, -0.2);
      clone.add(blueGlow);

      // Soft radial-gradient additive siren glow sprites over the roof lightbar (zero hard dome/sphere edges)
      const redHalo = new THREE.Sprite(redHaloMat);
      redHalo.position.set(-0.46, 1.68, -0.14);
      redHalo.scale.set(1.85, 1.85, 1);
      clone.add(redHalo);

      const blueHalo = new THREE.Sprite(blueHaloMat);
      blueHalo.position.set(0.46, 1.68, -0.14);
      blueHalo.scale.set(1.85, 1.85, 1);
      clone.add(blueHalo);

      // Soft atmospheric overhead siren flare sprite (replaces hard octahedron diamond)
      const beacon = new THREE.Sprite(beaconMat);
      beacon.position.set(0, 1.92, -0.14);
      beacon.scale.set(2.35, 1.35, 1);
      clone.add(beacon);

      clone.visible = false;
      this.scene.add(clone);
      const polInitNorm =
        i % 2 === 0 ? POLICE_BALANCE.poolInit.laneNormEven : POLICE_BALANCE.poolInit.laneNormOdd;
      const polInitLat = this.track.normalizedToLateral(POLICE_BALANCE.poolInit.setupOffsetS, polInitNorm);
      this.police.push({
        state: 'inactive',
        attackPhase: 'none',
        active: false,
        s: POLICE_BALANCE.poolInit.setupOffsetS,
        lateralNorm: polInitNorm,
        lateral: polInitLat,
        latVel: 0,
        visualYaw: 0,
        holdLaneLat: polInitLat,
        speed: POLICE_BALANCE.poolInit.setupSpeed,
        height: 0,
        vy: 0,
        airPitch: 0,
        airborne: false,
        rampCooldown: 0,
        jumpingRampIdx: -1,
        attackSide: i % 2 === 0 ? -1 : 1,
        committedSide: 1,
        targetSide: 1,
        sideLockTimer: 0,
        laneReactionTimer: 0,
        laneCrossCooldown: 0,
        pendingPlayerSide: 0,
        targetLaneLat: polInitLat,
        laneAdjustCooldown: 0,
        telegraphTimer: 0,
        attackTimer: 0,
        ramCooldown: 0,
        contactHitCooldown: 0,
        trafficCalloutCooldown: 0,
        stunTimer: 0,
        evadeProgressTimer: 0,
        obstacleDelayTimer: 0,
        mesh: clone,
        blobShadow,
        redGlow,
        blueGlow,
        redHalo,
        blueHalo,
        beacon,
      });
    }
  }

  private setupHelicopter(template: THREE.Group): void {
    const heli = template.clone(true);
    this.heliGroup = heli;
    this.heliMainRotor = heli.getObjectByName('MainRotor') ?? null;
    this.heliTailRotor = heli.getObjectByName('TailRotor') ?? null;

    // Smooth volumetric-style spotlight cone pointing downward onto the highway (soft gradient, no banding/hard edge)
    const coneGeo = new THREE.ConeGeometry(6.8, 24, 32, 1, true);
    coneGeo.translate(0, -12, 0);
    const coneMat = new THREE.MeshBasicMaterial({
      map: this.spotlightConeTex,
      color: 0xfff2cc,
      transparent: true,
      opacity: 0.24,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.heliSpotMat = coneMat;
    this.heliSpotCone = new THREE.Mesh(coneGeo, coneMat);
    this.heliSpotCone.position.set(0, 0.5, 1.8);
    heli.add(this.heliSpotCone);

    this.scene.add(heli);

    // Pool of 6 glowing red helicopter flares with bright ember tip, pulsing ground ring & airborne asphalt warning marker
    const flareGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.68, 8);
    const flareMat = new THREE.MeshStandardMaterial({
      color: 0xff2244,
      emissive: 0xff1e3c,
      emissiveIntensity: 1.8,
    });
    const tipGeo = new THREE.SphereGeometry(0.28, 8, 8);
    const tipMat = new THREE.MeshBasicMaterial({
      color: 0xffa8b8,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringGeo = new THREE.RingGeometry(0.45, 1.55, 18);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff3b58,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    // Discreet predicted-impact asphalt warning marker reusing lightweight radial texture (zero extra PointLights)
    const warnGeo = new THREE.PlaneGeometry(4.2, 4.2);
    warnGeo.rotateX(-Math.PI / 2);
    const warnMat = new THREE.MeshBasicMaterial({
      map: this.softRadialGlowTex,
      color: 0xff3b4e,
      transparent: true,
      opacity: 0.54,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const warnRingGeo = new THREE.RingGeometry(1.35, 1.72, 20);
    warnRingGeo.rotateX(-Math.PI / 2);
    const warnRingMat = new THREE.MeshBasicMaterial({
      color: 0xff5a6e,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    for (let i = 0; i < HELICOPTER_BALANCE.flarePoolSize; i++) {
      const g = new THREE.Group();
      const stick = new THREE.Mesh(flareGeo, flareMat);
      stick.position.y = 0.34;
      const tip = new THREE.Mesh(tipGeo, tipMat);
      tip.position.y = 0.68;
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.08;
      g.add(stick, tip, ring);
      g.visible = false;
      this.scene.add(g);

      const warningMarker = new THREE.Mesh(warnGeo, warnMat);
      const warningRing = new THREE.Mesh(warnRingGeo, warnRingMat);
      warningRing.position.y = 0.015;
      warningMarker.add(warningRing);
      warningMarker.visible = false;
      this.scene.add(warningMarker);

      this.flares.push({
        active: false,
        s: 0,
        lateral: 0,
        y: 0,
        vy: 0,
        life: 0,
        smokeTimer: 0,
        mesh: g,
        ring,
        inFlight: false,
        flightTime: 0,
        flightDuration: HELICOPTER_BALANCE.flare.flightDurationSec,
        startPos: new THREE.Vector3(),
        targetPos: new THREE.Vector3(),
        worldPos: new THREE.Vector3(),
        targetS: 0,
        targetLat: 0,
        warningMarker,
      });
    }

    // Pool of 56 stylized rising & fading smoke puffs sharing 2x6 opacity-bucketed materials (12 total vs 56)
    const smokeGeo = new THREE.IcosahedronGeometry(0.32, 1);
    const smokeColors = [0xffcfd8, 0xf4edf2];
    const opacitySteps = [0.10, 0.20, 0.30, 0.42, 0.52, 0.62];
    this.flareSmokeMats = [
      opacitySteps.map(
        (opacity) =>
          new THREE.MeshBasicMaterial({
            color: smokeColors[0],
            transparent: true,
            opacity,
            depthWrite: false,
          })
      ),
      opacitySteps.map(
        (opacity) =>
          new THREE.MeshBasicMaterial({
            color: smokeColors[1],
            transparent: true,
            opacity,
            depthWrite: false,
          })
      ),
    ];
    for (let i = 0; i < 56; i++) {
      const tone: 0 | 1 = i % 3 === 0 ? 0 : 1;
      const puff = new THREE.Mesh(smokeGeo, this.flareSmokeMats[tone][opacitySteps.length - 1]);
      puff.visible = false;
      this.scene.add(puff);
      this.flareSmoke.push({
        mesh: puff,
        tone,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.0,
        baseScale: 1.0,
      });
    }
  }

  private emitFlareSmoke(worldPos: THREE.Vector3, yOffset = 0.62): void {
    for (const p of this.flareSmoke) {
      if (p.life <= 0) {
        p.maxLife = 0.85 + Math.random() * 0.32;
        p.life = p.maxLife;
        p.baseScale = 0.72 + Math.random() * 0.48;
        p.mesh.position.set(
          worldPos.x + (Math.random() - 0.5) * 0.24,
          worldPos.y + yOffset,
          worldPos.z + (Math.random() - 0.5) * 0.24
        );
        p.vel.set(
          (Math.random() - 0.5) * 1.15,
          2.3 + Math.random() * 1.35,
          (Math.random() - 0.5) * 1.15
        );
        p.mesh.scale.setScalar(0.38 * p.baseScale);
        const buckets = this.flareSmokeMats[p.tone];
        p.mesh.material = buckets[buckets.length - 1];
        p.mesh.visible = true;
        return;
      }
    }
  }

  private setupPickups(template: THREE.Group): void {
    // Tone down nitro pickup emissiveIntensity once on the shared template to prevent blown-out white squares
    template.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          if (!std || typeof std.emissiveIntensity !== 'number') continue;
          if (std.name === 'TurboGlow') {
            std.emissiveIntensity = 1.05;
          } else if (std.name === 'TurboCap') {
            std.emissiveIntensity = 0.55;
          } else if (std.emissiveIntensity > 1.2) {
            std.emissiveIntensity = 1.0;
          }
        }
      }
    });

    // Density-based nitro pickup distribution read from TrackConfig.spawning.nitroPickups
    const cfg = this.track.config.spawning.nitroPickups;
    const usableLen = Math.max(100, this.track.totalLength - cfg.startOffsetMeters - cfg.endMarginMeters);
    const count = Math.max(4, Math.round(usableLen / Math.max(30, cfg.spacingMeters)));
    const lanesNorm = cfg.lanePatternNorm;
    const haloGeo = new THREE.SphereGeometry(0.52, 12, 10);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x44f4ff,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.pickupHaloGeo = haloGeo;
    this.pickupHaloMat = haloMat;
    for (let i = 0; i < count; i++) {
      const clone = template.clone(true);
      const pulseHalo = new THREE.Mesh(haloGeo, haloMat);
      pulseHalo.visible = false;
      clone.add(pulseHalo);
      this.scene.add(clone);
      const s = cfg.startOffsetMeters + (i / count) * usableLen;
      const sample = this.track.sample(s, this.tmpSample);
      const lateralNorm = lanesNorm[i % lanesNorm.length];
      const maxAllowedLat = sample.roadHalfWidth + sample.sidewalkWidth - 1.2;
      const lateral = Math.max(-maxAllowedLat, Math.min(maxAllowedLat, lateralNorm * sample.roadHalfWidth));
      this.pickups.push({
        id: i,
        s,
        lateral,
        lateralNorm: lateral / Math.max(1, sample.roadHalfWidth),
        active: true,
        respawnTimer: 0,
        pulseTimer: 0,
        mesh: clone,
        pulseHalo,
      });
    }
  }

  private setupSidewalkProps(): void {
    // Shared materials & geometries for lightweight, colorful destructible beachfront & sidewalk props
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x9c6b43, roughness: 0.8 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf7f5f0, roughness: 0.55 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xd0d6de, metalness: 0.7, roughness: 0.3 });
    const coneOrangeMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      emissive: 0xff3b00,
      emissiveIntensity: 0.28,
      roughness: 0.45,
    });

    const canopyPalette = [0xff2e93, 0x00d2ff, 0xffb300, 0x00e676, 0xff5e62];
    const canopyMats = canopyPalette.map(
      (hex) =>
        new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.62,
          side: THREE.DoubleSide,
        })
    );

    const postGeo = new THREE.CylinderGeometry(0.06, 0.06, 2.3, 6);
    const counterGeo = new THREE.BoxGeometry(2.1, 0.95, 1.0);
    const roofGeo = new THREE.BoxGeometry(2.5, 0.14, 1.8);
    const stripeGeo = new THREE.BoxGeometry(2.52, 0.16, 0.35);

    const umbPoleGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.25, 6);
    const umbTopGeo = new THREE.ConeGeometry(1.45, 0.52, 8);

    const chairBaseGeo = new THREE.BoxGeometry(0.76, 0.24, 1.55);
    const chairBackGeo = new THREE.BoxGeometry(0.76, 0.72, 0.14);

    const coneBaseGeo = new THREE.BoxGeometry(0.54, 0.08, 0.54);
    const coneBodyGeo = new THREE.ConeGeometry(0.22, 0.78, 8);
    const coneStripeGeo = new THREE.CylinderGeometry(0.11, 0.16, 0.18, 8);

    this.sidewalkPropMats.push(woodMat, whiteMat, metalMat, coneOrangeMat, ...canopyMats);
    this.sidewalkPropGeos.push(
      postGeo,
      counterGeo,
      roofGeo,
      stripeGeo,
      umbPoleGeo,
      umbTopGeo,
      chairBaseGeo,
      chairBackGeo,
      coneBaseGeo,
      coneBodyGeo,
      coneStripeGeo
    );

    const makePropMesh = (kind: SidewalkPropKind, colorIdx: number): THREE.Group => {
      const g = new THREE.Group();
      const cMat = canopyMats[colorIdx % canopyMats.length];

      if (kind === 'barraca') {
        const counter = new THREE.Mesh(counterGeo, woodMat);
        counter.position.set(0, 0.48, 0);
        counter.castShadow = true;
        g.add(counter);

        for (const px of [-1.0, 1.0]) {
          for (const pz of [-0.65, 0.65]) {
            const p = new THREE.Mesh(postGeo, woodMat);
            p.position.set(px, 1.15, pz);
            g.add(p);
          }
        }
        const roof = new THREE.Mesh(roofGeo, cMat);
        roof.position.set(0, 2.34, 0);
        roof.rotation.x = 0.08;
        roof.castShadow = true;
        g.add(roof);

        const stripe = new THREE.Mesh(stripeGeo, whiteMat);
        stripe.position.set(0, 2.36, 0);
        stripe.rotation.x = 0.08;
        g.add(stripe);
      } else if (kind === 'guardasol') {
        const pole = new THREE.Mesh(umbPoleGeo, metalMat);
        pole.position.set(0, 1.12, 0);
        g.add(pole);
        const top = new THREE.Mesh(umbTopGeo, cMat);
        top.position.set(0, 2.22, 0);
        top.castShadow = true;
        g.add(top);
      } else if (kind === 'cadeira') {
        const base = new THREE.Mesh(chairBaseGeo, cMat);
        base.position.set(0, 0.30, 0);
        const back = new THREE.Mesh(chairBackGeo, whiteMat);
        back.position.set(0, 0.62, -0.62);
        back.rotation.x = -0.35;
        g.add(base, back);
      } else {
        const cBase = new THREE.Mesh(coneBaseGeo, coneOrangeMat);
        cBase.position.set(0, 0.04, 0);
        const cBody = new THREE.Mesh(coneBodyGeo, coneOrangeMat);
        cBody.position.set(0, 0.42, 0);
        const cStripe = new THREE.Mesh(coneStripeGeo, whiteMat);
        cStripe.position.set(0, 0.48, 0);
        g.add(cBase, cBody, cStripe);
      }
      return g;
    };

    // Density-based sidewalk props read from TrackConfig.spawning.sidewalkProps (filtered by edgeType === 'beach_stalls')
    const cfg = this.track.config.spawning.sidewalkProps;
    const kindsRight: SidewalkPropKind[] = ['barraca', 'guardasol', 'cadeira', 'guardasol', 'cone'];
    const sTemp = this.track.sample(0);
    const basis = new THREE.Matrix4();
    let id = 0;

    // Right beachfront sidewalk props spaced by rightSpacingMeters
    const rightStep = Math.max(15, cfg.rightSpacingMeters);
    const rightMaxS = this.track.totalLength - cfg.rightEndMarginMeters;
    let rightIdx = 0;
    for (let s = cfg.rightStartOffsetMeters; s < rightMaxS; s += rightStep) {
      this.track.sample(s, sTemp);
      if (sTemp.edgeType !== 'beach_stalls' || sTemp.hasTunnel) {
        rightIdx++;
        continue;
      }
      const kind = kindsRight[rightIdx % kindsRight.length];
      const lateral =
        kind === 'barraca'
          ? sTemp.roadHalfWidth + 3.4
          : kind === 'cone'
          ? sTemp.roadHalfWidth + 1.3
          : sTemp.roadHalfWidth + 2.2 + ((rightIdx * 7) % 3) * 0.9;
      const radius = kind === 'barraca' ? 1.85 : kind === 'guardasol' ? 1.35 : 1.05;

      const mesh = makePropMesh(kind, rightIdx);
      const homePos = sTemp.pos
        .clone()
        .addScaledVector(sTemp.right, lateral)
        .addScaledVector(sTemp.up, 0.11);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      const homeQuat = new THREE.Quaternion().setFromRotationMatrix(basis);

      mesh.position.copy(homePos);
      mesh.quaternion.copy(homeQuat);
      this.scene.add(mesh);

      this.sidewalkProps.push({
        id: id++,
        kind,
        s,
        lateral,
        radius,
        hit: false,
        respawnTimer: 0,
        mesh,
        homePos,
        homeQuat,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
      });
      rightIdx++;
    }

    // Left (city) sidewalk cones & umbrellas spaced by leftSpacingMeters
    const leftStep = Math.max(25, cfg.leftSpacingMeters);
    const leftMaxS = this.track.totalLength - cfg.leftEndMarginMeters;
    let leftIdx = 0;
    for (let s = cfg.leftStartOffsetMeters; s < leftMaxS; s += leftStep) {
      this.track.sample(s, sTemp);
      if (sTemp.edgeType !== 'beach_stalls' || sTemp.hasTunnel) {
        leftIdx++;
        continue;
      }
      const kind: SidewalkPropKind = leftIdx % 3 === 0 ? 'guardasol' : 'cone';
      const lateral = -(sTemp.roadHalfWidth + (kind === 'cone' ? 1.4 : 2.9));
      const radius = kind === 'guardasol' ? 1.35 : 1.05;

      const mesh = makePropMesh(kind, leftIdx + 2);
      const homePos = sTemp.pos
        .clone()
        .addScaledVector(sTemp.right, lateral)
        .addScaledVector(sTemp.up, 0.11);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      const homeQuat = new THREE.Quaternion().setFromRotationMatrix(basis);

      mesh.position.copy(homePos);
      mesh.quaternion.copy(homeQuat);
      this.scene.add(mesh);

      this.sidewalkProps.push({
        id: id++,
        kind,
        s,
        lateral,
        radius,
        hit: false,
        respawnTimer: 0,
        mesh,
        homePos,
        homeQuat,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
      });
      leftIdx++;
    }
  }

  private setupSparks(): void {
    const geo = new THREE.BoxGeometry(0.12, 0.12, 0.45);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffcc44,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 42; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      this.scene.add(m);
      this.sparks.push({
        mesh: m,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
      });
    }

    // Pool of 48 additive energy particles for rival pickup pulses & rival nitro trails
    const eGeo = new THREE.IcosahedronGeometry(0.15, 0);
    this.energyMatCyan = new THREE.MeshBasicMaterial({
      color: 0x48f5ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.energyMatRed = new THREE.MeshBasicMaterial({
      color: 0xff7722,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.energyMatBlue = new THREE.MeshBasicMaterial({
      color: 0x38b6ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 48; i++) {
      const em = new THREE.Mesh(eGeo, this.energyMatCyan);
      em.visible = false;
      this.scene.add(em);
      this.energyParticles.push({
        mesh: em,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.45,
      });
    }
  }

  private emitSparks(worldPos: THREE.Vector3, count: number, spread = 5): void {
    let spawned = 0;
    for (const sp of this.sparks) {
      if (sp.life <= 0) {
        sp.life = 0.25 + Math.random() * 0.22;
        sp.maxLife = sp.life;
        sp.mesh.position.copy(worldPos);
        sp.vel.set(
          (Math.random() - 0.5) * spread,
          1.5 + Math.random() * 4.5,
          (Math.random() - 0.5) * spread
        );
        sp.mesh.visible = true;
        spawned++;
        if (spawned >= count) break;
      }
    }
  }

  private emitEnergyParticles(
    worldPos: THREE.Vector3,
    count: number,
    tone: 'cyan' | 'red' | 'blue',
    spread = 5.5
  ): void {
    const mat =
      tone === 'blue' ? this.energyMatBlue : tone === 'red' ? this.energyMatRed : this.energyMatCyan;
    if (!mat) return;
    let spawned = 0;
    for (const ep of this.energyParticles) {
      if (ep.life <= 0) {
        ep.life = 0.28 + Math.random() * 0.24;
        ep.maxLife = ep.life;
        ep.mesh.material = mat;
        ep.mesh.position.copy(worldPos);
        ep.mesh.scale.setScalar(1.0);
        ep.vel.set(
          (Math.random() - 0.5) * spread,
          1.6 + Math.random() * 3.8,
          (Math.random() - 0.5) * spread
        );
        ep.mesh.visible = true;
        spawned++;
        if (spawned >= count) break;
      }
    }
  }

  public startRace(): void {
    this.audio.unlock();
    this.resetRaceState(true);
    this.screen = 'playing';
    this.callbacks.onScreenChange('playing');
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  public pause(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.resetWheelieState(0);
    for (const sp of this.sparks) {
      sp.life = 0;
      sp.mesh.visible = false;
    }
    this.syncVisuals(0);
    this.snapChaseCamera();
    this.audio.stopWheelieScrape();
    this.audio.updateContinuous(0, false, 0, false, false, 0);
    this.callbacks.onScreenChange('paused');
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  public resume(): void {
    if (this.screen !== 'paused') return;
    this.audio.unlock();
    this.screen = 'playing';
    this.callbacks.onScreenChange('playing');
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  public returnToMenu(): void {
    this.audio.stopWheelieScrape();
    this.audio.updateContinuous(0, false, 0, false, false, 0);
    this.resetRaceState(false);
    this.screen = 'title';
    this.elapsedTime = 0;
    this.updateTitleCamera(0);
    this.callbacks.onScreenChange('title');
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  public loadTrackAndStart(trackId: string): void {
    this.audio.updateContinuous(0, false, 0, false, false, 0);
    this.setTrack(trackId);
    this.startRace();
  }

  public setMusicGenre(genre: MusicGenre): void {
    this.audio.setGenre(genre);
    this.callbacks.onMusicChange(genre);
  }

  public cycleCamera(): CameraMode {
    const idx = CAMERA_ORDER.indexOf(this.cameraMode);
    const next = CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    this.setCameraMode(next);
    this.callbacks.onCallout(`CÂMERA: ${CAMERA_LABELS[next]}`, 'cyan');
    return next;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.callbacks.onCameraChange(mode);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  public setMobileControlMode(mode: MobileControlMode): void {
    this.input.setMobileControlMode(mode);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  public setRider(riderId: RiderId): void {
    const valid = CHARACTERS.some((c) => c.id === riderId && c.playable);
    if (!valid || this.riderId === riderId) return;
    this.riderId = riderId;
    this.rebuildPlayerBike();
    if (this.screen !== 'playing') {
      this.rebuildRivals();
      this.placeRivalsOnGrid();
      this.syncVisuals(0);
    }
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  public setBike(bikeId: BikeId): void {
    if (this.bikeId === bikeId) return;
    this.bikeId = bikeId;
    this.rebuildPlayerBike();
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  private clearTrackEntities(): void {
    // 1. Dispose previous track 3D worldGroup, InstancedMeshes, skyDome & PMREM environment
    this.track.dispose(this.scene);

    // 2. Remove traffic cars/trucks and dispose their non-template cloned materials, geometries & textures
    for (const t of this.traffic) {
      this.scene.remove(t.mesh);
    }
    this.traffic = [];
    for (const mat of this.trafficBodyMats) mat.dispose();
    this.trafficBodyMats = [];
    for (const mat of this.trafficExtraMats) mat.dispose();
    this.trafficExtraMats = [];
    for (const geo of this.trafficExtraGeos) geo.dispose();
    this.trafficExtraGeos = [];
    for (const tex of this.trafficExtraTexs) tex.dispose();
    this.trafficExtraTexs = [];

    // 3. Remove nitro pickups and dispose shared halo geometry/material
    for (const pk of this.pickups) {
      this.scene.remove(pk.mesh);
    }
    this.pickups = [];
    if (this.pickupHaloGeo) {
      this.pickupHaloGeo.dispose();
      this.pickupHaloGeo = null;
    }
    if (this.pickupHaloMat) {
      this.pickupHaloMat.dispose();
      this.pickupHaloMat = null;
    }

    // 4. Remove destructible sidewalk props and dispose their geometries & materials
    for (const pr of this.sidewalkProps) {
      this.scene.remove(pr.mesh);
    }
    this.sidewalkProps = [];
    for (const geo of this.sidewalkPropGeos) geo.dispose();
    this.sidewalkPropGeos = [];
    for (const mat of this.sidewalkPropMats) mat.dispose();
    this.sidewalkPropMats = [];
  }

  private applyBaseTheme(): void {
    const theme = this.track.config.theme;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(theme.fog.color);
      this.scene.fog.density = theme.fog.density;
    }
    this.hemiLight.color.setHex(theme.lighting.hemisphereSky);
    this.hemiLight.groundColor.setHex(theme.lighting.hemisphereGround);
    this.hemiLight.intensity = theme.lighting.hemisphereIntensity;
    this.sunLight.color.setHex(theme.lighting.sunColor);
    this.sunLight.intensity = theme.lighting.sunIntensity;
    this.renderer.toneMappingExposure = theme.lighting.toneMappingExposure;
  }

  private applyTimeOfDay(lapProgress: number): void {
    const state = this.track.updateTimeOfDay(
      lapProgress,
      this.scene,
      this.hemiLight,
      this.sunLight,
      this.renderer
    );
    this.timeOfDayPhase = state.phase;
    this.timeOfDayBlend = state.blend;
    this.timeOfDayNightFactor = state.nightFactor;
    this.timeOfDayDayFactor = state.dayFactor;
    this.timeOfDaySunDir = state.sunDir;

    // Boost vehicle headlights, taillights, and subtle traffic body fill for pre_dawn/dusk/night/tunnel legibility;
    // smoothly dim headlight cones & night emissives during 'day' and 'sunrise' while keeping brake lights clearly visible
    const nf = state.nightFactor;
    const envDark = Math.max(nf, this.playerTunnelVisualMix);
    const dayDim = state.dayFactor * (1 - this.playerTunnelVisualMix);
    const hlScale = 1 - dayDim;
    this.sharedHeadlightMat.emissiveIntensity = 0.18 + (1.07 + envDark * 1.15) * hlScale;
    this.sharedTaillightMat.emissiveIntensity = 1.3 + envDark * 1.15;
    this.sharedTaillightAmberMat.emissiveIntensity = 1.0 + envDark * 0.65;
    this.trafficHeadlightSpriteMat.opacity = (0.20 + envDark * 0.66) * hlScale;
    this.trafficHeadlightBeamMat.opacity = (0.12 + envDark * 0.54) * hlScale;
    this.rivalHeadlightBeamMat.opacity = (0.10 + envDark * 0.48) * hlScale;
    this.playerHeadlightMat.opacity = (0.14 + envDark * 0.64) * hlScale;
    this.playerHeadlightCoreMat.opacity = (0.12 + envDark * 0.56) * hlScale;
    const bodyEmissive = 0.03 + (0.13 + nf * 0.16) * (1 - state.dayFactor);
    for (const mat of this.trafficBodyMats) {
      mat.emissiveIntensity = bodyEmissive;
    }
  }

  public setTrack(trackId: string): void {
    if (!this.loadedAssets) return;
    const nextTrack = new TrackSystem(trackId);
    if (nextTrack.config.id === this.track.config.id) {
      nextTrack.dispose(this.scene);
      return;
    }

    // Safely clean up previous track 3D groups, InstancedMeshes, pickups, props, traffic, fog & lighting
    this.clearTrackEntities();
    this.track = nextTrack;
    this.applyBaseTheme();

    const assets = this.loadedAssets;
    this.track.buildEnvironment(
      this.scene,
      this.renderer,
      assets.asphaltTex,
      assets.buildingTex,
      assets.palmScene,
      assets.rampTruckScene,
      assets.policeScene
    );
    this.setupTraffic(assets.carScene);
    this.setupPickups(assets.turboScene);
    this.setupSidewalkProps();

    this.resetRaceState(false);
    this.updateTitleCamera(this.elapsedTime);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  private resetRaceState(activeRace: boolean): void {
    // Restore base theme & time-of-day to lap 1 start (prevents leftover night fog/lighting after restart)
    this.applyBaseTheme();
    this.applyTimeOfDay(0);

    // Player lines up in the final slot of the staggered starting grid read from TrackConfig.startGrid
    const slots = this.track.config.startGrid.slots;
    const playerSlot = slots[slots.length - 1] ?? { s: 10, lateralNorm: 12.6 / 17.2 };
    this.pS = playerSlot.s;
    this.pLateralNorm = playerSlot.lateralNorm;
    this.pLateral = this.track.normalizedToLateral(this.pS, this.pLateralNorm);
    this.pLatVel = 0;
    this.pHeight = 0;
    this.pVy = 0;
    this.pSpeed = 0;
    this.pLean = 0;
    this.pDriftAngle = 0;
    this.pAirPitch = 0;
    this.pTurbo = 35;
    this.pTurboActive = false;
    this.pNitroMode = 'none';
    this.nitroBtnWasDown = false;
    this.nitroHoldTime = 0;
    this.nitroLastTapTime = -10;
    this.nitroPreTapAmount = 0;
    this.nitroLongTriggered = false;
    this.nitroBurstTimer = 0;
    this.recentNitroTimer = 0;
    this.recentSuperNitroTimer = 0;
    this.pWanted = 0;
    this.pWantedDecayDelay = 0;
    this.policeSpawnTimer =
      POLICE_BALANCE.spawn.delayMinSec + Math.random() * POLICE_BALANCE.spawn.delaySpanSec;
    this.policeEvadeCooldown = 0;
    this.policeCalloutCooldown = 0;
    this.policeHits = 0;
    this.policeHitResetTimer = 0;
    this.pWobbleTimer = 0;
    this.pWobbleDir = 1;
    this.pCrashCalmTimer = 0;
    this.pHitStopTimer = 0;
    this.pCrashGlitchTimer = 0;
    this.pCrashRecoveryTimer = 0;
    this.pFlareCooldown = 0;
    this.pDrifting = false;
    this.pAirborne = false;
    this.pInvuln = 0;
    this.pBounceCooldown = 0;
    this.pPropCalloutCooldown = 0;
    this.pShake = 0;
    this.pScore = 0;
    this.pRaceTime = 0;
    this.pTopSpeedKmh = 0;
    this.pNearMisses = 0;
    this.pLastLapAnnounced = 1;
    this.pPos = 6;
    this.resetWheelieState(0);
    this.heliPatrolOffset = HELICOPTER_BALANCE.patrol.initialOffset;
    this.heliPatrolPhase = HELICOPTER_BALANCE.patrol.initialPhase;
    this.heliSpotMode = 'searching';
    this.heliSpotTimer =
      HELICOPTER_BALANCE.spotlightAndCadence.initialDelayMinSec +
      Math.random() * HELICOPTER_BALANCE.spotlightAndCadence.initialDelaySpanSec;
    this.heliSpotSweepPhase = 0;
    this.heliLockDuration = HELICOPTER_BALANCE.spotlightAndCadence.defaultLockDurationSec;
    this.heliTargetKind = 'none';
    this.heliTargetRivalIdx = -1;
    this.heliSpotGroundS = this.pS + HELICOPTER_BALANCE.spotlightAndCadence.initialGroundOffsetS;
    this.heliSpotGroundLat = this.pLateral;
    this.heliTunnelState = 'pursuing';
    this.heliExitTimer = 0;
    this.heliAudioLevel = HELICOPTER_BALANCE.patrol.initialAudioLevel;
    this.tunnelAudioMix = 0;
    this.playerInTunnel = false;
    this.playerTunnelVisualMix = 0;
    if (this.heliGroup) this.heliGroup.visible = true;
    if (this.heliSpotCone) this.heliSpotCone.visible = true;
    if (this.heliSpotMat) {
      this.heliSpotMat.opacity = 0.24;
      this.heliSpotMat.color.setHex(0xfff2cc);
    }

    // Starting grid countdown (brief 3-2-1-JÁ! sequence)
    this.countdownTimer = activeRace ? 2.4 : 0;
    this.lastCountdownStage = '';
    this.goBannerTimer = 0;
    this.track.setStartLights(activeRace ? '3' : 'idle');
    this.callbacks.onCountdown?.(activeRace ? '3' : null, false);

    // Ensure the 5 rivals always match the other 5 characters in CHARACTERS
    if (this.rivalRosterRiderId !== this.riderId) {
      this.rebuildRivals();
    }
    this.placeRivalsOnGrid();

    // Reset police pool (all inactive until spawned behind player during pursuit)
    this.police.forEach((p, i) => {
      p.state = 'inactive';
      p.attackPhase = 'none';
      p.active = false;
      p.s = this.pS + POLICE_BALANCE.poolInit.resetOffsetS;
      p.lateralNorm =
        i % 2 === 0 ? POLICE_BALANCE.poolInit.laneNormEven : POLICE_BALANCE.poolInit.laneNormOdd;
      p.lateral = this.track.normalizedToLateral(p.s, p.lateralNorm);
      p.latVel = 0;
      p.visualYaw = 0;
      p.holdLaneLat = p.lateral;
      p.speed = POLICE_BALANCE.poolInit.resetSpeed;
      p.height = 0;
      p.vy = 0;
      p.airPitch = 0;
      p.airborne = false;
      p.rampCooldown = 0;
      p.jumpingRampIdx = -1;
      p.attackSide = i % 2 === 0 ? -1 : 1;
      p.committedSide = 1;
      p.targetSide = 1;
      p.sideLockTimer = 0;
      p.laneReactionTimer = 0;
      p.laneCrossCooldown = 0;
      p.pendingPlayerSide = 0;
      p.targetLaneLat = p.lateral;
      p.laneAdjustCooldown = 0;
      p.telegraphTimer = 0;
      p.attackTimer = 0;
      p.ramCooldown = 0;
      p.contactHitCooldown = 0;
      p.trafficCalloutCooldown = 0;
      p.stunTimer = 0;
      p.evadeProgressTimer = 0;
      p.obstacleDelayTimer = 0;
      p.mesh.visible = false;
      p.blobShadow.visible = false;
    });

    // Reset pickups
    for (const p of this.pickups) {
      p.active = true;
      p.respawnTimer = 0;
      p.pulseTimer = 0;
      p.mesh.visible = true;
      p.mesh.scale.setScalar(1);
      if (p.pulseHalo) p.pulseHalo.visible = false;
    }

    for (const sp of this.sparks) {
      sp.life = 0;
      sp.mesh.visible = false;
    }

    for (const ep of this.energyParticles) {
      ep.life = 0;
      ep.mesh.visible = false;
    }

    // Reset sidewalk props
    for (const pr of this.sidewalkProps) {
      pr.hit = false;
      pr.respawnTimer = 0;
      pr.vel.set(0, 0, 0);
      pr.angVel.set(0, 0, 0);
      pr.mesh.position.copy(pr.homePos);
      pr.mesh.quaternion.copy(pr.homeQuat);
      pr.mesh.visible = true;
    }

    // Reset flares & smoke puffs
    for (const f of this.flares) {
      f.active = false;
      f.inFlight = false;
      f.flightTime = 0;
      f.smokeTimer = 0;
      f.mesh.visible = false;
      f.warningMarker.visible = false;
    }
    for (const sm of this.flareSmoke) {
      sm.life = 0;
      sm.mesh.visible = false;
    }

    // Sync visuals immediately
    this.syncVisuals(0);
    if (activeRace) {
      this.snapChaseCamera();
    }
  }

  private getRaceProgressNorm(): number {
    const totalRaceDist = this.track.totalLength * this.track.laps;
    if (totalRaceDist > 1) {
      return Math.max(0, Math.min(1, this.pS / totalRaceDist));
    }
    return Math.max(0, Math.min(1, this.pRaceTime / RACE_PRESSURE_BALANCE.fallbackRaceDurationSec));
  }

  private deactivatePoliceAgent(p: PoliceAgent): void {
    p.state = 'inactive';
    p.attackPhase = 'none';
    p.active = false;
    p.height = 0;
    p.vy = 0;
    p.airPitch = 0;
    p.airborne = false;
    p.rampCooldown = 0;
    p.jumpingRampIdx = -1;
    p.attackSide = 1;
    p.committedSide = 1;
    p.targetSide = 1;
    p.sideLockTimer = 0;
    p.laneReactionTimer = 0;
    p.laneCrossCooldown = 0;
    p.pendingPlayerSide = 0;
    p.targetLaneLat = 0;
    p.laneAdjustCooldown = 0;
    p.telegraphTimer = 0;
    p.attackTimer = 0;
    p.ramCooldown = 0;
    p.contactHitCooldown = 0;
    p.trafficCalloutCooldown = 0;
    p.stunTimer = 0;
    p.evadeProgressTimer = 0;
    p.obstacleDelayTimer = 0;
    p.latVel = 0;
    p.visualYaw = 0;
    p.mesh.visible = false;
    p.blobShadow.visible = false;
  }

  private addWanted(amount: number): void {
    const prevLevel = this.getWantedLevel();
    const rate = this.track.config.wantedGainRate ?? 1.0;
    const progressMult = 1.0 + RACE_PRESSURE_BALANCE.wantedGainProgressBonus * this.getRaceProgressNorm();
    this.pWanted = Math.min(
      RACE_PRESSURE_BALANCE.maxWanted,
      this.pWanted + amount * rate * progressMult
    );
    this.pWantedDecayDelay = RACE_PRESSURE_BALANCE.wantedDecayDelaySec;
    // Ensure rapid cruiser spawn (1.0s..1.8s) as soon as wantedMinChase is reached without active cooldown
    if (
      this.pWanted >= RACE_PRESSURE_BALANCE.wantedMinChase &&
      this.policeEvadeCooldown <= 0 &&
      this.policeSpawnTimer > POLICE_BALANCE.spawn.delayMaxSec
    ) {
      this.policeSpawnTimer =
        POLICE_BALANCE.spawn.delayMinSec + Math.random() * POLICE_BALANCE.spawn.delaySpanSec;
    }
    const newLevel = this.getWantedLevel();
    if (
      newLevel > prevLevel &&
      newLevel >= RACE_PRESSURE_BALANCE.calloutMinStars &&
      this.policeCalloutCooldown <= 0
    ) {
      this.callbacks.onCallout(`PROCURADO ★${newLevel}!`, 'warn');
      this.policeCalloutCooldown = RACE_PRESSURE_BALANCE.calloutCooldownSec;
    }
  }

  private getWantedLevel(): number {
    return getWantedStars(this.pWanted);
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      this.timer.update(now);
      const rawDt = Math.min(this.timer.getDelta(), 0.05);
      this.elapsedTime += rawDt;
      this.track.update(this.elapsedTime);

      if (this.screen === 'playing') {
        this.accumulator += rawDt;
        while (this.accumulator >= FIXED_DT) {
          this.stepSimulation(FIXED_DT);
          this.accumulator -= FIXED_DT;
        }
        this.updateChaseCamera(rawDt);
      } else if (this.screen === 'title') {
        // Gentle ambient traffic & helicopter motion on title screen
        this.stepAmbientWorld(rawDt);
        this.updateTitleCamera(this.elapsedTime);
      } else if (this.screen === 'gameover') {
        this.stepAmbientWorld(rawDt);
        this.updateTitleCamera(this.elapsedTime * 0.65);
      }

      // Keep sky dome centered on camera so large circuits never clip the sky sphere
      this.track.updateSkyCenter(this.camera.position);

      // Keep directional sun centered on player bike (use low side-angle sunrise direction on Freeway)
      if (this.track.config.theme.sceneryStyle === 'freeway') {
        const [sx, sy, sz] = this.timeOfDaySunDir;
        this.sunLight.position.set(
          this.playerRoot.position.x + sx * 65,
          this.playerRoot.position.y + Math.max(12, sy * 65 + 14),
          this.playerRoot.position.z + sz * 65
        );
      } else {
        this.sunLight.position.set(
          this.playerRoot.position.x - 36,
          this.playerRoot.position.y + 24,
          this.playerRoot.position.z + 42
        );
      }
      this.sunLight.target.position.copy(this.playerRoot.position);
      this.sunLight.target.updateMatrixWorld();

      this.renderer.render(this.scene, this.camera);

      this.hudEmitTimer += rawDt;
      if (this.hudEmitTimer >= 0.05) {
        this.hudEmitTimer = 0;
        this.callbacks.onHudUpdate(this.getSnapshot());
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public sim(seconds: number): void {
    const steps = Math.max(1, Math.round(seconds / FIXED_DT));
    for (let i = 0; i < steps; i++) {
      if (this.screen === 'playing') {
        this.stepSimulation(FIXED_DT);
      } else {
        this.stepAmbientWorld(FIXED_DT);
      }
    }
    if (this.screen === 'playing') {
      this.snapChaseCamera();
    }
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  private stepAmbientWorld(dt: number): void {
    for (const t of this.traffic) {
      t.s = this.track.wrapS(t.s + t.speed * dt);
      t.lateral = this.track.normalizedToLateral(t.s, t.lateralNorm);
    }
    this.syncVisuals(dt);
  }

  private triggerFullNitro(availablePool: number): void {
    if (this.pAirborne || availablePool < 5 || this.pCrashRecoveryTimer > 0.6) return;
    this.pTurbo = 0;
    this.audio.playTurboBurst();
    if (availablePool > 50) {
      // Super Nitro (>50%): stronger, longer-lasting acceleration + blue exhaust fire!
      this.pNitroMode = 'blue';
      this.nitroBurstTimer = 1.85 + (availablePool / 100) * 1.45;
      this.recentNitroTimer = Math.max(this.recentNitroTimer, this.nitroBurstTimer + 4.4);
      this.recentSuperNitroTimer = Math.max(this.recentSuperNitroTimer, this.nitroBurstTimer + 4.8);
      this.pTurboActive = true;
      this.pSpeed += 12.5;
      this.pShake = Math.max(this.pShake, 0.25);
      this.callbacks.onCallout('SUPER NITRO AZUL!', 'cyan');
    } else {
      // Standard full drain (<=50%): standard red exhaust boost
      this.pNitroMode = 'red';
      this.nitroBurstTimer = 1.1 + (availablePool / 50) * 0.65;
      this.recentNitroTimer = Math.max(this.recentNitroTimer, this.nitroBurstTimer + 3.6);
      this.pTurboActive = true;
      this.pSpeed += 7.5;
      this.callbacks.onCallout('NITRO TOTAL!', 'gold');
    }
  }

  private stepSimulation(dt: number): void {
    // Brief impact hit-stop on 4th-ram takedown (~0.15s freeze-frame with heavy shake/glitch)
    if (this.pHitStopTimer > 0) {
      this.pHitStopTimer = Math.max(0, this.pHitStopTimer - dt);
      if (this.pCrashGlitchTimer > 0) {
        this.pCrashGlitchTimer = Math.max(0, this.pCrashGlitchTimer - dt * 0.5);
      }
      this.syncVisuals(0);
      return;
    }

    const inp = this.input.sample();

    // Hide brief "JÁ!" launch badge after race starts
    if (this.goBannerTimer > 0) {
      this.goBannerTimer = Math.max(0, this.goBannerTimer - dt);
      if (this.goBannerTimer <= 0) {
        this.callbacks.onCountdown?.(null, false);
      }
    }

    // Starting Grid 3-2-1-JÁ! Countdown Sequence
    if (this.countdownTimer > 0) {
      this.countdownTimer = Math.max(0, this.countdownTimer - dt);
      let stage: '3' | '2' | '1' | 'go' = '3';
      if (this.countdownTimer > 1.6) stage = '3';
      else if (this.countdownTimer > 0.8) stage = '2';
      else if (this.countdownTimer > 0) stage = '1';
      else stage = 'go';

      if (stage !== this.lastCountdownStage) {
        this.lastCountdownStage = stage;
        if (stage === 'go') {
          // Launch all bikes off the grid!
          this.track.setStartLights('go');
          this.audio.playCountdownBeep(true);
          this.callbacks.onCountdown?.('JÁ!', true);
          this.callbacks.onCallout('LARGADA! ACELERE!', 'gold');
          this.goBannerTimer = 0.68;
          this.pSpeed = PLAYER_LAUNCH_SPEED;
          this.rivals.forEach((r) => {
            r.speed =
              PLAYER_LAUNCH_SPEED *
              (RIVALS_BALANCE.gridAndLaunch.launchSpeedBaseMult +
                RIVALS_BALANCE.gridAndLaunch.launchSpeedAccelModWeight * r.character.accelMod);
          });
        } else {
          this.track.setStartLights(stage);
          this.audio.playCountdownBeep(false);
          this.callbacks.onCountdown?.(stage, false);
        }
      }

      // Allow gentle engine revving while waiting on the grid
      const revNorm = inp.throttle > 0.05 ? 0.34 : 0.12;
      this.audio.updateContinuous(dt, true, revNorm, false, false, 0);
      this.syncVisuals(dt);
      return;
    }

    this.pRaceTime += dt;

    if (this.pInvuln > 0) this.pInvuln = Math.max(0, this.pInvuln - dt);
    if (this.pBounceCooldown > 0) this.pBounceCooldown = Math.max(0, this.pBounceCooldown - dt);
    if (this.pPropCalloutCooldown > 0) this.pPropCalloutCooldown = Math.max(0, this.pPropCalloutCooldown - dt);
    if (this.policeCalloutCooldown > 0) this.policeCalloutCooldown = Math.max(0, this.policeCalloutCooldown - dt);
    if (this.pFlareCooldown > 0) this.pFlareCooldown = Math.max(0, this.pFlareCooldown - dt);
    if (this.pCrashCalmTimer > 0) this.pCrashCalmTimer = Math.max(0, this.pCrashCalmTimer - dt);
    if (this.pCrashGlitchTimer > 0) this.pCrashGlitchTimer = Math.max(0, this.pCrashGlitchTimer - dt);
    if (this.pCrashRecoveryTimer > 0) this.pCrashRecoveryTimer = Math.max(0, this.pCrashRecoveryTimer - dt);
    if (this.recentNitroTimer > 0) this.recentNitroTimer = Math.max(0, this.recentNitroTimer - dt);
    if (this.recentSuperNitroTimer > 0) this.recentSuperNitroTimer = Math.max(0, this.recentSuperNitroTimer - dt);
    if (this.pWobbleTimer > 0) this.pWobbleTimer = Math.max(0, this.pWobbleTimer - dt);
    if (this.pShake > 0) {
      const shakeDecay = this.pShake > 1.0 ? 2.6 : 3.5;
      this.pShake = Math.max(0, this.pShake - dt * shakeDecay);
    }

    const riderCfg = this.getActiveRider();
    const bikeCfg = this.getActiveBike();
    const speedStatMult = bikeCfg.maxSpeedMult * riderCfg.topSpeedMod;
    const handlingStatMult = bikeCfg.steerMult * riderCfg.handlingMod;
    const curSample = this.track.sample(this.pS, this.tmpSample);
    this.pLateral = this.pLateralNorm * curSample.roadHalfWidth;
    const onSidewalk = Math.abs(this.pLateral) > curSample.roadHalfWidth;

    // 1. Two-Tier Nitro activation (Short tap = 25% red burst; Double-tap or Long press = all nitro, >50% blue super boost)
    const LONG_PRESS_SEC = 0.28;
    const DOUBLE_TAP_WINDOW = 0.36;

    if (inp.turbo && !this.nitroBtnWasDown) {
      // Fresh press down
      this.nitroHoldTime = 0;
      this.nitroLongTriggered = false;
      const sinceLastTap = this.pRaceTime - this.nitroLastTapTime;
      if (sinceLastTap <= DOUBLE_TAP_WINDOW) {
        // Double tap detected: drain all remaining nitro using pre-tap pool so >50% grants blue super nitro
        this.nitroLongTriggered = true;
        this.nitroLastTapTime = -10;
        const effectivePool = Math.max(this.pTurbo, this.nitroPreTapAmount);
        this.triggerFullNitro(effectivePool);
      }
    } else if (inp.turbo && this.nitroBtnWasDown) {
      // Holding nitro button
      if (!this.nitroLongTriggered) {
        this.nitroHoldTime += dt;
        if (this.nitroHoldTime >= LONG_PRESS_SEC) {
          this.nitroLongTriggered = true;
          this.nitroLastTapTime = -10;
          this.triggerFullNitro(this.pTurbo);
        }
      }
    } else if (!inp.turbo && this.nitroBtnWasDown) {
      // Released nitro button
      if (!this.nitroLongTriggered && this.nitroHoldTime < LONG_PRESS_SEC) {
        // Short tap: spend ~25% nitro for short red-flame burst
        if (!this.pAirborne && this.pTurbo >= 5 && this.pCrashRecoveryTimer <= 0.6) {
          this.nitroPreTapAmount = this.pTurbo;
          this.nitroLastTapTime = this.pRaceTime;
          this.pTurbo = Math.max(0, this.pTurbo - 25);
          this.pNitroMode = 'red';
          this.nitroBurstTimer = 1.05;
          this.recentNitroTimer = Math.max(this.recentNitroTimer, this.nitroBurstTimer + 2.4);
          this.pTurboActive = true;
          this.pSpeed += 6.5;
          this.audio.playTurboBurst();
          this.callbacks.onCallout('NITRO CURTO!', 'gold');
        }
      }
      this.nitroHoldTime = 0;
    }
    this.nitroBtnWasDown = inp.turbo;

    if (this.nitroBurstTimer > 0) {
      this.nitroBurstTimer = Math.max(0, this.nitroBurstTimer - dt);
      this.pTurboActive = true;
      this.recentNitroTimer = Math.max(this.recentNitroTimer, 3.2);
      if (this.pNitroMode === 'blue') {
        this.recentSuperNitroTimer = Math.max(this.recentSuperNitroTimer, 4.0);
      }
      if (this.nitroBurstTimer <= 0) {
        this.pTurboActive = false;
        this.pNitroMode = 'none';
      }
    } else {
      this.pTurboActive = false;
      this.pNitroMode = 'none';
      if (this.pSpeed > 28) {
        // Modest passive nitro charge from clean high-speed riding
        this.pTurbo = Math.min(100, this.pTurbo + 2.2 * riderCfg.nitroChargeMod * dt);
      }
    }

    // 2. Longitudinal speed & acceleration (subtly calmer pace + gentle uphill/downhill slope physics)
    const slopeSin = Math.sin(curSample.slopeAngle); // >0 uphill (subida), <0 downhill (descida)
    const slopeTopSpeedMult = this.pAirborne ? 1.0 : 1.0 - slopeSin * 1.45;
    const polRamHit = POLICE_BALANCE.combatAndTakedown.ramHit;
    const polTakedown = POLICE_BALANCE.combatAndTakedown.takedown;
    const wobbleFrac = this.pWobbleTimer > 0 ? Math.min(1, this.pWobbleTimer / polRamHit.wobbleDurationSec) : 0;
    const wobbleSpeedMult = 1.0 - wobbleFrac * polRamHit.wobbleSpeedPenalty;
    // Takedown recovery pacing (~1.55s real time loss before full acceleration returns)
    const crashRecAccelMult =
      this.pCrashRecoveryTimer > polTakedown.recoveryPhase1ThresholdSec
        ? polTakedown.recoveryPhase1AccelMult
        : this.pCrashRecoveryTimer > 0
        ? polTakedown.recoveryPhase2AccelBase +
          (polTakedown.recoveryPhase1ThresholdSec - this.pCrashRecoveryTimer) * polTakedown.recoveryPhase2AccelSpan
        : 1.0;
    const crashRecSpeedMult =
      this.pCrashRecoveryTimer > polTakedown.recoveryPhase1ThresholdSec
        ? polTakedown.recoveryPhase1SpeedMult
        : this.pCrashRecoveryTimer > 0
        ? polTakedown.recoveryPhase2SpeedBase +
          (polTakedown.recoveryPhase1ThresholdSec - this.pCrashRecoveryTimer) * polTakedown.recoveryPhase2SpeedSpan
        : 1.0;

    const sidewalkSpeedMult =
      onSidewalk && curSample.edgeType === 'beach_stalls' ? bikeCfg.sidewalkGrip : 1.0;
    const wheelieSpeedMult =
      WHEELIE_BALANCE.enabled && this.wheelieActive && !this.pAirborne && this.pNitroMode === 'none'
        ? this.wheelieAngle >= WHEELIE_BALANCE.highZoneWarning
          ? WHEELIE_BALANCE.dangerZoneSpeedMultiplier
          : this.wheelieAngle >= WHEELIE_BALANCE.sweetSpotMin
          ? WHEELIE_BALANCE.sweetSpotSpeedMultiplier
          : 1.0
        : 1.0;
    const baseMaxSpeed = this.pNitroMode === 'blue' ? 85 : this.pNitroMode === 'red' ? 71 : PLAYER_BASE_NORMAL_SPEED;
    const baseAccel = this.pNitroMode === 'blue' ? 51 : this.pNitroMode === 'red' ? 36 : PLAYER_BASE_NORMAL_ACCEL;
    const maxSpeed =
      baseMaxSpeed *
      speedStatMult *
      sidewalkSpeedMult *
      wheelieSpeedMult *
      slopeTopSpeedMult *
      wobbleSpeedMult *
      crashRecSpeedMult;
    const accel = baseAccel * bikeCfg.accelMult * riderCfg.accelMod * crashRecAccelMult;
    const straightBraking = !this.pAirborne && !this.pTurboActive && inp.drift && Math.abs(inp.steer) <= 0.15;
    if (straightBraking) {
      // Smooth brake when holding FREIO / DRIFT in a straight line (weave traffic, exit oncoming, evade spotlight)
      if (this.pSpeed > 12) {
        this.pSpeed = Math.max(12, this.pSpeed - 24.0 * dt);
      }
    } else if (inp.throttle > 0.05 || this.pTurboActive) {
      const effThrottle = this.pTurboActive ? 1 : inp.throttle;
      this.pSpeed += accel * effThrottle * dt;
    } else if (inp.brake > 0.05 && !this.pAirborne) {
      this.pSpeed -= 38 * inp.brake * dt;
    } else {
      // Gentle rolling drag
      this.pSpeed -= 8.4 * dt;
    }

    // Subtle gravity effect on uphills (loses slight speed) and downhills (gains slight speed)
    if (!this.pAirborne && this.pSpeed > 5) {
      this.pSpeed -= slopeSin * 26.0 * dt;
    }

    this.pSpeed = Math.max(0, Math.min(maxSpeed, this.pSpeed));

    // Track curvature centrifugal pull
    const speedFactor = Math.min(1, this.pSpeed / 38);

    // 3. Drifting & Steering (FREIO / DRIFT while steering triggers controlled slide + light SUPER NITRO charge)
    this.pDrifting = !this.pAirborne && inp.drift && Math.abs(inp.steer) > 0.15 && this.pSpeed > 22;
    if (this.pDrifting) {
      const driftPerkMult = riderCfg.specialPerk.kind === 'driftNitro' ? riderCfg.specialPerk.value : 1.0;
      this.pTurbo = Math.min(100, this.pTurbo + 14.5 * riderCfg.nitroChargeMod * driftPerkMult * dt);
      this.pScore += Math.round(45 * dt);
      if (Math.random() < 0.55) {
        this.emitSparks(this.playerRoot.position, 1, 3.2);
      }
    }

    // 3b. Optional Wheelie ("GRAU") balance physics (100% bypassed when WHEELIE_BALANCE.enabled === false)
    if (WHEELIE_BALANCE.enabled) {
      if (this.wheelieCooldown > 0) {
        this.wheelieCooldown = Math.max(0, this.wheelieCooldown - dt);
      }
      if (this.wheelieKickTimer > 0) {
        this.wheelieKickTimer = Math.max(0, this.wheelieKickTimer - dt);
      }
      if (this.wheelieHapticCooldown > 0) {
        this.wheelieHapticCooldown = Math.max(0, this.wheelieHapticCooldown - dt);
      }
      const speedNorm = this.pSpeed / PLAYER_BASE_NORMAL_SPEED;
      const canPumpGround =
        this.wheelieCooldown <= 0 &&
        this.pCrashRecoveryTimer <= 0.15 &&
        this.pNitroMode === 'none' &&
        !this.pDrifting &&
        speedNorm >= WHEELIE_BALANCE.minSpeedNorm;

      if (this.pNitroMode !== 'none') {
        // Active nitro: do not accumulate pending nitro and lower the front wheel smoothly
        this.wheelieMicroShake = 0;
        this.wheelieWobbleRoll = 0;
        this.wheelieFlipGraceTimer = 0;
        this.wheelieWasWarning = false;
        if (this.wheelieActive || this.wheelieAngle > 0) {
          this.wheelieAngle = Math.max(0, this.wheelieAngle - WHEELIE_BALANCE.nitroLowerRate * dt);
          this.wheelieWarningActive = false;
          if (this.wheelieAngle <= WHEELIE_BALANCE.settleThreshold) {
            this.resetWheelieState(0);
          }
        }
      } else if (this.pAirborne) {
        // Airborne: freeze continuous nitro charge and allow gentle pitch/leveling control
        this.wheelieMicroShake = 0;
        this.wheelieWobbleRoll = 0;
        this.wheelieFlipGraceTimer = 0;
        this.wheelieWasWarning = false;
        if (this.wheelieActive) {
          const airDelta = inp.wheelie
            ? WHEELIE_BALANCE.riseRate * WHEELIE_BALANCE.airControlMultiplier
            : -WHEELIE_BALANCE.fallRate * WHEELIE_BALANCE.airControlMultiplier;
          this.wheelieAngle = Math.max(
            0,
            Math.min(WHEELIE_BALANCE.flipThreshold - 0.05, this.wheelieAngle + airDelta * dt)
          );
          this.wheelieWarningActive = this.wheelieAngle >= WHEELIE_BALANCE.highZoneWarning;
          if (!WHEELIE_BALANCE.freezeChargeWhileAirborne && this.wheelieAngle >= WHEELIE_BALANCE.sweetSpotMin) {
            this.wheelieHoldTime += dt;
            this.wheeliePendingNitro = Math.min(
              WHEELIE_BALANCE.maxRewardPerWheelie,
              this.wheeliePendingNitro + getWheelieNitroRate(this.wheelieHoldTime) * dt
            );
          }
        }
      } else {
        // Grounded pump-to-balance control with progressive damping near sweetSpot
        if (inp.wheelie && canPumpGround) {
          if (!this.wheelieActive) {
            this.wheelieActive = true;
            this.wheelieKickTimer = 0.18;
          }
          let riseMult = 1.0;
          if (this.wheelieAngle < WHEELIE_BALANCE.sweetSpotMin) {
            riseMult = 1.0 - (this.wheelieAngle / Math.max(0.01, WHEELIE_BALANCE.sweetSpotMin)) * 0.18;
          } else if (this.wheelieAngle < WHEELIE_BALANCE.sweetSpotMax) {
            const t =
              (this.wheelieAngle - WHEELIE_BALANCE.sweetSpotMin) /
              Math.max(0.01, WHEELIE_BALANCE.sweetSpotMax - WHEELIE_BALANCE.sweetSpotMin);
            riseMult = 0.82 - t * (0.82 - WHEELIE_BALANCE.sweetSpotRiseDamping);
          } else {
            riseMult = WHEELIE_BALANCE.sweetSpotRiseDamping;
          }
          this.wheelieAngle += WHEELIE_BALANCE.riseRate * riseMult * dt;
        } else if (this.wheelieActive) {
          this.wheelieAngle -= WHEELIE_BALANCE.fallRate * dt;
        }

        if (this.wheelieActive) {
          // Progressive instability, gentle oscillation & subtle curve torque
          this.wheelieOscPhase += dt * (4.0 + Math.min(3.2, this.wheelieHoldTime * 0.55));
          const speedExcess = Math.max(0, speedNorm - WHEELIE_BALANCE.minSpeedNorm);
          const instability =
            WHEELIE_BALANCE.instabilityBase +
            this.wheelieHoldTime * WHEELIE_BALANCE.instabilityTimeScale +
            speedExcess * WHEELIE_BALANCE.highSpeedInstabilityBonus;
          const osc = Math.sin(this.wheelieOscPhase) * instability;
          const tipBias =
            this.wheelieAngle > WHEELIE_BALANCE.sweetSpotMax
              ? (this.wheelieAngle - WHEELIE_BALANCE.sweetSpotMax) * 1.05
              : 0;
          const curveTorque =
            Math.abs(curSample.curvature) * this.pSpeed * WHEELIE_BALANCE.curveTorqueFactor * dt;
          this.wheelieAngle += (osc + tipBias) * dt + curveTorque;
          if (this.wheelieAngle < 0) this.wheelieAngle = 0;

          // Top flip grace window (allows clutch saves by releasing before flipGraceSec expires)
          if (this.wheelieAngle >= WHEELIE_BALANCE.flipThreshold) {
            this.wheelieAngle = Math.min(1.0, this.wheelieAngle);
            this.wheelieFlipGraceTimer += dt;
            if (this.wheelieFlipGraceTimer >= WHEELIE_BALANCE.flipGraceSec) {
              this.triggerWheelieFail();
            }
          } else if (this.wheelieFlipGraceTimer > 0) {
            this.wheelieFlipGraceTimer = Math.max(0, this.wheelieFlipGraceTimer - dt * 2.5);
          }

          if (this.wheelieActive) {
            if (this.wheelieAngle <= WHEELIE_BALANCE.settleThreshold && !inp.wheelie) {
              // Front wheel touched down smoothly: pay out only if held past minHoldForRewardSec
              if (
                this.wheelieHoldTime >= WHEELIE_BALANCE.minHoldForRewardSec &&
                this.wheeliePendingNitro >= 1
              ) {
                const reward = Math.min(
                  WHEELIE_BALANCE.maxRewardPerWheelie,
                  Math.round(this.wheeliePendingNitro)
                );
                this.pTurbo = Math.min(100, this.pTurbo + reward);
                this.pScore += reward * 10;
                const label = this.wheelieAirStyled
                  ? `GRAU AÉREO! +${reward}%`
                  : `GRAU! +${reward}% NITRO`;
                this.callbacks.onCallout(label, this.wheelieAirStyled ? 'cyan' : 'gold');
              }
              this.resetWheelieState(0);
            } else {
              // Accumulate pending nitro only inside the safe sweetSpot..flipThreshold zone
              if (
                this.wheelieAngle >= WHEELIE_BALANCE.sweetSpotMin &&
                this.wheelieAngle < WHEELIE_BALANCE.flipThreshold
              ) {
                this.wheelieHoldTime += dt;
                this.wheelieGraceTimer = WHEELIE_BALANCE.landingGraceSec;
                this.wheeliePendingNitro = Math.min(
                  WHEELIE_BALANCE.maxRewardPerWheelie,
                  this.wheeliePendingNitro + getWheelieNitroRate(this.wheelieHoldTime) * dt
                );
                if (WHEELIE_BALANCE.wantedGainPerSec > 0) {
                  this.addWanted(WHEELIE_BALANCE.wantedGainPerSec * dt);
                }
              } else if (this.wheelieGraceTimer > 0) {
                this.wheelieGraceTimer = Math.max(0, this.wheelieGraceTimer - dt);
              }

              // Subtle roll/wobble that intensifies as angle approaches highZoneWarning -> flipThreshold
              const wobbleStart = WHEELIE_BALANCE.sweetSpotMax * 0.72;
              const wobbleT =
                this.wheelieAngle > wobbleStart
                  ? Math.min(
                      1,
                      (this.wheelieAngle - wobbleStart) /
                        Math.max(0.01, WHEELIE_BALANCE.flipThreshold - wobbleStart)
                    )
                  : 0;
              this.wheelieWobbleRoll =
                wobbleT > 0 ? Math.sin(this.wheelieOscPhase * 1.9) * (0.02 + wobbleT * 0.07) : 0;

              this.wheelieWarningActive = this.wheelieAngle >= WHEELIE_BALANCE.highZoneWarning;
              if (this.wheelieWarningActive) {
                const dangerT = Math.max(
                  0,
                  Math.min(
                    1,
                    (this.wheelieAngle - WHEELIE_BALANCE.highZoneWarning) /
                      Math.max(0.01, 1.0 - WHEELIE_BALANCE.highZoneWarning)
                  )
                );
                this.wheelieMicroShake = 0.035 + dangerT * 0.11;

                // One-shot crisp mobile haptic pulse on entering danger zone (cooldown ~0.35s)
                if (!this.wheelieWasWarning && this.wheelieHapticCooldown <= 0) {
                  this.wheelieHapticCooldown = 0.35;
                  try {
                    navigator.vibrate?.(12);
                  } catch {
                    // ignore unsupported or blocked haptics
                  }
                }

                // Intensify tail-scrape sparks from fixed sparks(42) pool as angle approaches 1.0
                this.wheelieSparkTimer -= dt;
                if (this.wheelieSparkTimer <= 0) {
                  this.wheelieSparkTimer = 0.075 - dangerT * 0.05;
                  this.tmpVec
                    .copy(this.playerRoot.position)
                    .addScaledVector(curSample.tangent, -1.18)
                    .addScaledVector(curSample.up, 0.08);
                  this.emitSparks(this.tmpVec, dangerT > 0.55 ? 3 : 2, 3.6 + dangerT * 1.6);
                }
              } else {
                this.wheelieMicroShake = 0;
              }
              this.wheelieWasWarning = this.wheelieWarningActive;
            }
          }
        } else {
          this.wheelieMicroShake = 0;
          this.wheelieWobbleRoll = 0;
          this.wheelieWasWarning = false;
        }
      }
    }

    const prevLateral = this.pLateral;
    const baseSteerRate = this.pAirborne ? 6.5 : this.pDrifting ? 20.5 : 15.2;
    const wheelieLatMult =
      WHEELIE_BALANCE.enabled && this.wheelieActive && !this.pAirborne
        ? WHEELIE_BALANCE.lateralControlMultiplier
        : 1.0;
    const steerRate = baseSteerRate * handlingStatMult * wheelieLatMult;
    const curveGripDiv = riderCfg.specialPerk.kind === 'curveGrip' ? riderCfg.specialPerk.value : 1.0;
    const centrifugal = (-curSample.curvature * this.pSpeed * this.pSpeed * 0.017) / curveGripDiv;
    const wheelieCurvePull =
      WHEELIE_BALANCE.enabled && this.wheelieActive && !this.pAirborne
        ? centrifugal * WHEELIE_BALANCE.curveLateralPullFactor
        : 0;
    const wobbleOsc =
      wobbleFrac > 0 && !this.pAirborne
        ? Math.sin(this.pWobbleTimer * polRamHit.wobbleOscFreq) * wobbleFrac * this.pWobbleDir
        : 0;
    const targetLatVel =
      inp.steer * steerRate * speedFactor +
      (this.pAirborne ? 0 : centrifugal + wheelieCurvePull) +
      wobbleOsc * polRamHit.wobbleLatVelAmp;
    this.pLatVel += (targetLatVel - this.pLatVel) * Math.min(1, dt * (this.pDrifting ? 7.8 : 11.0));
    this.pLateral += this.pLatVel * dt;

    // Accentuated motorcycle + rider lean into steering and sweeping curves (visual-only)
    const steerLean = -inp.steer * (this.pDrifting ? 0.68 : 0.54) * Math.max(0.35, speedFactor);
    const curveLean = Math.max(-0.16, Math.min(0.16, -curSample.curvature * this.pSpeed * 0.42)) * speedFactor;
    const wobbleLean = wobbleOsc * polRamHit.wobbleLeanAmp;
    const targetLean = Math.max(-0.74, Math.min(0.74, steerLean + curveLean + wobbleLean));
    this.pLean += (targetLean - this.pLean) * Math.min(1, dt * 12.0);
    const targetDrift = this.pDrifting ? -inp.steer * 0.30 : 0;
    this.pDriftAngle += (targetDrift - this.pDriftAngle) * Math.min(1, dt * 9);

    // Advance along track spline & sample current segment width at new s
    this.pS += this.pSpeed * dt;
    const pSampleAfter = this.track.sample(this.pS, this.tmpSample);
    const pRoadHalfW = pSampleAfter.roadHalfWidth;
    const pMedianHalfW = pSampleAfter.medianHalfWidth;
    const pSidewalkW = pSampleAfter.sidewalkWidth;

    // 4. Outer sidewalk guardrails (sliding collision on viaducts/tunnels; standard bounce on beach rails) & Central Median bounce
    const isSlidingRail =
      pSampleAfter.edgeType === 'guardrail' ||
      pSampleAfter.edgeType === 'bridge' ||
      pSampleAfter.edgeType === 'tunnel_wall' ||
      pSampleAfter.hasTunnel;
    const maxLat = pRoadHalfW + pSidewalkW - 0.85;
    if (this.pLateral < -maxLat) {
      this.pLateral = -maxLat;
      if (this.pLatVel < -1.5) {
        this.pLatVel = isSlidingRail
          ? Math.max(1.8, -this.pLatVel * 0.25)
          : Math.max(4.5, -this.pLatVel * 0.55);
        this.pSpeed *= isSlidingRail ? 0.975 : 0.95;
        this.pShake = isSlidingRail ? 0.18 : 0.3;
        this.emitSparks(this.playerRoot.position, 6, 6);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.25;
        }
      }
    } else if (this.pLateral > maxLat) {
      this.pLateral = maxLat;
      if (this.pLatVel > 1.5) {
        this.pLatVel = isSlidingRail
          ? Math.min(-1.8, -this.pLatVel * 0.25)
          : Math.min(-4.5, -this.pLatVel * 0.55);
        this.pSpeed *= isSlidingRail ? 0.975 : 0.95;
        this.pShake = isSlidingRail ? 0.18 : 0.3;
        this.emitSparks(this.playerRoot.position, 6, 6);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.25;
        }
      }
    }

    // Physical central median bounce when grounded and not in a crossing gap
    const medianBound = pSampleAfter.hasMedian ? pMedianHalfW + 0.65 : 0;
    if (medianBound > 0 && !this.pAirborne && this.pHeight < 0.48 && !this.track.isMedianGap(this.pS)) {
      if (Math.abs(this.pLateral) < medianBound) {
        const pushRight = prevLateral >= 0;
        this.pLateral = pushRight ? medianBound : -medianBound;
        this.pLatVel = pushRight
          ? Math.max(4.8, Math.abs(this.pLatVel) * 0.55)
          : -Math.max(4.8, Math.abs(this.pLatVel) * 0.55);
        this.pSpeed *= 0.95;
        this.pShake = 0.28;
        this.emitSparks(this.playerRoot.position, 6, 5);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.25;
        }
      }
    }

    // Lightweight visual-only scrape sparks when grinding along central median, sidewalk curb, or outer guardrail
    if (!this.pAirborne && this.pSpeed > 18) {
      const absLat = Math.abs(this.pLateral);
      const scrapingMedian = medianBound > 0 && !this.track.isMedianGap(this.pS) && absLat <= medianBound + 0.55;
      const scrapingSidewalkCurb = Math.abs(absLat - pRoadHalfW) < 0.42;
      const scrapingRail = absLat >= maxLat - 0.35;
      if ((scrapingMedian || scrapingSidewalkCurb || scrapingRail) && Math.random() < 0.5) {
        const sparkSide = scrapingMedian
          ? this.pLateral >= 0
            ? -0.45
            : 0.45
          : this.pLateral >= 0
          ? 0.45
          : -0.45;
        this.tmpVec
          .copy(this.playerRoot.position)
          .addScaledVector(pSampleAfter.right, sparkSide)
          .addScaledVector(pSampleAfter.up, 0.22);
        this.emitSparks(this.tmpVec, 2, 4.2);
      }
    }

    // 5. Semi-Truck Stunt Ramps & Sidewalk Ground Elevation + Mid-Air Pitching Mechanic
    const wrappedS = this.track.wrapS(this.pS);
    let rampFloor = Math.abs(this.pLateral) > pRoadHalfW ? 0.11 : 0;
    for (const r of this.track.ramps) {
      const ds = this.signedTrackDelta(wrappedS, r.s);
      if (Math.abs(ds) <= r.length * 0.52 && Math.abs(this.pLateral - r.lateral) <= r.width * 0.52) {
        const u = Math.max(0, Math.min(1, (ds + r.length * 0.5) / r.length));
        rampFloor = Math.max(rampFloor, u * r.height);
        if (u > 0.80 && !this.pAirborne && this.pSpeed > 20) {
          this.pAirborne = true;
          this.pVy = Math.max(10.5, this.pSpeed * 0.26);
          this.pAirPitch = 0.30;
          this.pTurbo = Math.min(100, this.pTurbo + 25);
          if (WHEELIE_BALANCE.enabled && this.wheelieActive) {
            this.wheelieEnteredRamp = true;
          }
          this.callbacks.onCallout('SALTO INSANO! +25% NITRO', 'cyan');
        }
      }
    }

    if (this.pAirborne) {
      this.pVy -= 22.0 * dt;
      this.pHeight += this.pVy * dt;
      this.pAirPitch += inp.airPitch * 1.65 * dt;
      this.pAirPitch = Math.max(-0.75, Math.min(0.85, this.pAirPitch));

      if (this.pHeight <= rampFloor) {
        this.pHeight = rampFloor;
        this.pAirborne = false;
        this.pVy = 0;
        let wheelieFailedLanding = false;
        if (WHEELIE_BALANCE.enabled && this.wheelieActive) {
          if (this.wheelieAngle > WHEELIE_BALANCE.airFlipPitchTolerance) {
            this.triggerWheelieFail();
            wheelieFailedLanding = true;
          } else if (this.wheelieEnteredRamp) {
            this.wheeliePendingNitro = Math.min(
              WHEELIE_BALANCE.maxRewardPerWheelie,
              this.wheeliePendingNitro + WHEELIE_BALANCE.airLandingStyleBonus
            );
            this.wheelieHoldTime = Math.max(this.wheelieHoldTime, WHEELIE_BALANCE.minHoldForRewardSec);
            this.wheelieAirStyled = true;
            this.wheelieEnteredRamp = false;
          }
        }
        if (!wheelieFailedLanding) {
          const pitchErr = Math.abs(this.pAirPitch - curSample.slopeAngle);
          if (pitchErr < 0.26) {
            this.pSpeed = Math.min(80 * speedStatMult, this.pSpeed + 11);
            this.pTurbo = Math.min(100, this.pTurbo + 20);
            this.pScore += 350;
            this.audio.playPerfectLand();
            this.callbacks.onCallout('POUSO PERFEITO! +VELOCIDADE', 'gold');
            this.emitSparks(this.playerRoot.position, 10, 7);
          } else {
            this.pSpeed *= 0.86;
            this.pShake = 0.45;
            this.audio.playBounce();
            this.callbacks.onCallout('POUSO DESALINHADO', 'warn');
          }
        }
        this.pAirPitch = 0;
      }
    } else {
      this.pHeight += (rampFloor - this.pHeight) * Math.min(1, dt * 18);
      this.pAirPitch *= 0.85;
    }

    // 5b. Destructible Sidewalk Props (barracas de praia, guarda-sóis, cadeiras, cones)
    for (const pr of this.sidewalkProps) {
      if (pr.hit) {
        pr.respawnTimer -= dt;
        // Arcade flying & spinning debris physics
        pr.vel.y -= 20 * dt;
        pr.mesh.position.addScaledVector(pr.vel, dt);
        pr.mesh.rotation.x += pr.angVel.x * dt;
        pr.mesh.rotation.y += pr.angVel.y * dt;
        pr.mesh.rotation.z += pr.angVel.z * dt;
        if (pr.mesh.position.y < pr.homePos.y - 6) {
          pr.mesh.visible = false;
        }
        if (pr.respawnTimer <= 0) {
          pr.hit = false;
          pr.vel.set(0, 0, 0);
          pr.angVel.set(0, 0, 0);
          pr.mesh.position.copy(pr.homePos);
          pr.mesh.quaternion.copy(pr.homeQuat);
          pr.mesh.visible = true;
        }
        continue;
      }

      const ds = Math.abs(this.signedTrackDelta(wrappedS, pr.s));
      const dl = Math.abs(this.pLateral - pr.lateral);
      if (ds < pr.radius + 1.25 && dl < pr.radius + 0.75 && this.pHeight < 2.2) {
        // Knock the prop flying without stopping or slowing the motorcycle!
        pr.hit = true;
        pr.respawnTimer = 12;
        const sideSign = pr.lateral >= 0 ? 1 : -1;
        const launchSpeed = Math.max(18, this.pSpeed * 0.75);
        pr.vel
          .copy(curSample.tangent)
          .multiplyScalar(launchSpeed)
          .addScaledVector(curSample.right, sideSign * (6 + Math.random() * 6))
          .addScaledVector(curSample.up, 8 + Math.random() * 5);
        pr.angVel.set(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 14
        );

        this.pScore += 75;
        this.pTurbo = Math.min(100, this.pTurbo + 4.5);
        this.addWanted(
          pr.kind === 'barraca'
            ? RACE_PRESSURE_BALANCE.wantedGains.propBarraca
            : pr.kind === 'guardasol'
            ? RACE_PRESSURE_BALANCE.wantedGains.propGuardasol
            : RACE_PRESSURE_BALANCE.wantedGains.propOther
        );
        this.pShake = Math.max(this.pShake, 0.22);
        this.emitSparks(pr.mesh.position, 10, 8);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.16;
        }
        if (this.pPropCalloutCooldown <= 0) {
          const msg =
            pr.kind === 'barraca'
              ? 'BARRACA VOANDO! +PROCURADO'
              : pr.kind === 'guardasol'
              ? 'GUARDA-SOL PELOS ARES!'
              : 'CAOS NA CALÇADA!';
          this.callbacks.onCallout(msg, 'gold');
          this.pPropCalloutCooldown = 1.6;
        }
        if (navigator.vibrate) navigator.vibrate(15);
      }
    }

    // 6. Nitro Pickups (+25% nitro each, capped at 100%)
    for (const pk of this.pickups) {
      if (!pk.active) {
        pk.respawnTimer -= dt;
        if (pk.respawnTimer <= 0) {
          pk.active = true;
          pk.mesh.visible = true;
        }
        continue;
      }
      const ds = Math.abs(this.signedTrackDelta(wrappedS, pk.s));
      const dl = Math.abs(this.pLateral - pk.lateral);
      if (ds < 2.8 && dl < 1.95 && this.pHeight < 2.2) {
        pk.active = false;
        pk.respawnTimer = 10;
        pk.mesh.visible = false;
        this.pTurbo = Math.min(100, this.pTurbo + 25);
        this.pScore += 200;
        this.audio.playPickup();
        this.callbacks.onCallout('+25% NITRO!', 'cyan');
      }
    }

    // 7. Update Rival Racers (relative speed, archetype-driven overtaking/dodging, pickup/ramp seeking, nitro & ramp jumps, 3-tier smooth rubber-banding)
    const rightLanes = [0, 0, 0, 0];
    const leftLanes = [0, 0, 0];
    const rbCfg = RIVALS_BALANCE.rubberBand;
    const rPaceCfg = RIVALS_BALANCE.paceAndPhysics;
    const rNitroCfg = RIVALS_BALANCE.nitro;
    const rSteerCfg = RIVALS_BALANCE.steeringAndDodge;
    const rFlareCfg = RIVALS_BALANCE.flareReaction;
    const rSeekCfg = RIVALS_BALANCE.targetSeeking;
    const rActCfg = RIVALS_BALANCE.pickupsRampsAndContact;

    for (let ri = 0; ri < this.rivals.length; ri++) {
      const r = this.rivals[ri];
      const ch = r.character;
      const arch = ch.archetype;
      const rSample = this.track.sample(r.s, this.tmpSample2);
      const rRoadHalfW = rSample.roadHalfWidth;
      const rMedianHalfW = rSample.medianHalfWidth;
      const rCarriageCenter = (rRoadHalfW + rMedianHalfW) * 0.5;
      const minRivalLat = rMedianHalfW + rSteerCfg.medianEdgePad;
      const maxRivalLat = Math.max(minRivalLat + 1.0, rRoadHalfW - rSteerCfg.roadOuterPad);
      for (let li = 0; li < RIVALS_BALANCE.rightLaneNorms.length; li++) {
        rightLanes[li] = Math.max(
          minRivalLat,
          Math.min(maxRivalLat, RIVALS_BALANCE.rightLaneNorms[li] * rRoadHalfW)
        );
      }
      for (let li = 0; li < RIVALS_BALANCE.leftLaneNorms.length; li++) {
        leftLanes[li] = Math.max(
          -maxRivalLat,
          Math.min(-minRivalLat, RIVALS_BALANCE.leftLaneNorms[li] * rRoadHalfW)
        );
      }
      const clampRivalToSide = (lat: number, oncoming: boolean, allowMedianCross: boolean): number => {
        if (allowMedianCross) {
          return Math.max(-maxRivalLat, Math.min(maxRivalLat, lat));
        }
        return oncoming
          ? Math.max(-maxRivalLat, Math.min(-minRivalLat, lat))
          : Math.max(minRivalLat, Math.min(maxRivalLat, lat));
      };

      r.lateral = r.lateralNorm * rRoadHalfW;
      const prevS = r.s;
      const prevLat = r.lateral;
      const rWrapped = this.track.wrapS(r.s);
      const gap = this.pS - r.s; // >0 rival behind player, <0 rival ahead of player

      if (r.mistakeTimer > 0) r.mistakeTimer = Math.max(0, r.mistakeTimer - dt);
      if (r.flareSlowTimer > 0) r.flareSlowTimer = Math.max(0, r.flareSlowTimer - dt);
      if (r.flareCooldown > 0) r.flareCooldown = Math.max(0, r.flareCooldown - dt);
      if (r.landingBoostTimer > 0) r.landingBoostTimer = Math.max(0, r.landingBoostTimer - dt);
      if (r.boostVisualTimer > 0) r.boostVisualTimer = Math.max(0, r.boostVisualTimer - dt);
      if (r.recentDodgeTimer > 0) r.recentDodgeTimer = Math.max(0, r.recentDodgeTimer - dt);
      if (r.recentCurveTimer > 0) r.recentCurveTimer = Math.max(0, r.recentCurveTimer - dt);

      // Tick per-rival pickup & ramp cooldowns (prevents double-counting on a single crossing)
      if (r.pickupCooldowns.size > 0) {
        for (const [pkId, cd] of r.pickupCooldowns) {
          const nextCd = cd - dt;
          if (nextCd <= 0) r.pickupCooldowns.delete(pkId);
          else r.pickupCooldowns.set(pkId, nextCd);
        }
      }
      if (r.rampCooldowns.size > 0) {
        for (const [rmId, cd] of r.rampCooldowns) {
          const nextCd = cd - dt;
          if (nextCd <= 0) r.rampCooldowns.delete(rmId);
          else r.rampCooldowns.set(rmId, nextCd);
        }
      }

      const lookSample = this.track.sample(r.s + rPaceCfg.curveLookahead, this.tmpSample);
      const absCurv = Math.abs(lookSample.curvature);
      if (absCurv > rPaceCfg.recentCurveThreshold) {
        r.recentCurveTimer = rPaceCfg.recentCurveDurationSec;
      }

      // 7a. Obstacle & rival scanning (archetype-tuned lookahead & oncoming awareness)
      // Note: ramps are rideable stunt targets, not obstacles; airborne rivals clear traffic beneath them
      const baseLookDist = rSteerCfg.lookDist[arch];
      const dodgeLookDist =
        ch.specialPerk.kind === 'earlyDodge' ? baseLookDist * ch.specialPerk.value : baseLookDist;
      const clearancePad = rSteerCfg.clearancePad[arch];
      const airborneOverTraffic = r.airborne && r.height >= rSteerCfg.airborneClearHeight;

      const rightBlocked = [false, false, false, false];
      const leftBlocked = [false, false, false];
      let currentPathBlocked = false;
      let slowerRivalAhead = false;

      const scanObstacle = (
        obsS: number,
        obsLat: number,
        halfW: number,
        lookDist: number,
        oncomingTraffic = false,
        ignoreIfAirborne = false
      ) => {
        if (ignoreIfAirborne && airborneOverTraffic) return;
        const ahead = this.signedTrackDelta(obsS, rWrapped);
        const effLook = oncomingTraffic ? lookDist + rSteerCfg.oncomingExtraLookDist : lookDist;
        if (ahead > rSteerCfg.scanMinAhead && ahead < effLook) {
          if (Math.abs(r.lateral - obsLat) < halfW + clearancePad) {
            currentPathBlocked = true;
          }
          if (obsLat >= 0) {
            for (let li = 0; li < rightLanes.length; li++) {
              if (Math.abs(rightLanes[li] - obsLat) < halfW + clearancePad) {
                rightBlocked[li] = true;
              }
            }
          } else {
            for (let li = 0; li < leftLanes.length; li++) {
              if (Math.abs(leftLanes[li] - obsLat) < halfW + clearancePad) {
                leftBlocked[li] = true;
              }
            }
          }
        }
      };

      for (const t of this.traffic) {
        const effHalfW = t.isTruck ? t.halfWidth + rSteerCfg.truckExtraHalfW : rSteerCfg.carHalfW;
        const effLook = t.isTruck ? dodgeLookDist + rSteerCfg.truckExtraLookDist : dodgeLookDist;
        scanObstacle(t.s, t.lateral, effHalfW, effLook, t.speed < 0, !t.isTruck);
        // Subtle near-miss nitro bonus for rivals with nearMissNitro perk
        if (ch.specialPerk.kind === 'nearMissNitro' && r.height < t.height) {
          const dsT = Math.abs(this.signedTrackDelta(t.s, rWrapped));
          const dlT = Math.abs(r.lateral - t.lateral);
          if (
            dsT < t.halfLength &&
            dlT > t.halfWidth + rSteerCfg.nearMissMarginPad &&
            dlT < t.nearMissHalfW + rSteerCfg.nearMissMarginPad
          ) {
            r.nitro = Math.min(
              100,
              r.nitro + rSteerCfg.nearMissNitroRate * ch.nitroChargeMod * ch.specialPerk.value * dt
            );
          }
        }
      }
      // Toll plaza guidance: scan closed-lane concrete islands and pick nearest open toll lane
      let tollGuideLat: number | null = null;
      for (const plaza of this.track.tollPlazas) {
        const aheadPlaza = this.signedTrackDelta(plaza.s, rWrapped);
        if (aheadPlaza > -plaza.halfLength - 2 && aheadPlaza < rSteerCfg.tollScanAhead) {
          for (const island of plaza.islands) {
            scanObstacle(
              plaza.s,
              island.centerLat,
              island.halfWidth + rSteerCfg.tollIslandHalfWPad,
              rSteerCfg.tollScanAhead,
              false,
              false
            );
          }
          const openList = r.oncoming ? plaza.openLanesLeft : plaza.openLanesRight;
          if (openList.length > 0) {
            let bestOpen = openList[0].centerLat;
            let bestDist = Infinity;
            for (const ol of openList) {
              const d = Math.abs(ol.centerLat - r.lateral);
              if (d < bestDist) {
                bestDist = d;
                bestOpen = ol.centerLat;
              }
            }
            tollGuideLat = bestOpen;
          }
        }
      }
      for (const p of this.police) {
        if (p.active) scanObstacle(this.track.wrapS(p.s), p.lateral, rSteerCfg.policeHalfW, dodgeLookDist, false, true);
      }
      for (let rj = 0; rj < this.rivals.length; rj++) {
        if (ri === rj) continue;
        const other = this.rivals[rj];
        const diffS = other.s - r.s;
        if (
          diffS > rSteerCfg.otherRivalScanMinS &&
          diffS < rSteerCfg.otherRivalScanMaxS &&
          Math.abs(other.height - r.height) < rSteerCfg.otherRivalHeightDiff
        ) {
          scanObstacle(this.track.wrapS(other.s), other.lateral, rSteerCfg.otherRivalHalfW, rSteerCfg.otherRivalScanLook);
          if (
            Math.abs(other.lateral - r.lateral) < rSteerCfg.slowerRivalLatTol &&
            other.speed < r.speed + rSteerCfg.slowerRivalSpeedTol
          ) {
            slowerRivalAhead = true;
          }
        }
      }
      let flareEvadeThreat = false;
      for (const fl of this.flares) {
        if (!fl.active) continue;
        const flWrappedS = this.track.wrapS(fl.targetS);
        const aheadFl = this.signedTrackDelta(flWrappedS, rWrapped);
        if (aheadFl <= rFlareCfg.minAhead) continue;
        // Deterministic per-(rival, flare) reaction roll so rivals mostly dodge smoothly but occasionally react late
        const reactRoll = Math.abs(Math.sin(flWrappedS * rFlareCfg.rollFreqS + ri * rFlareCfg.rollRivalStep));
        const reactThreshold = rFlareCfg.reactChance[arch];
        const fullReactDist = rFlareCfg.fullReactDist[arch];
        const reactDist = reactRoll < reactThreshold ? fullReactDist : rFlareCfg.lateReactDist;
        if (aheadFl < reactDist) {
          if (fl.targetLat >= 0) {
            for (let li = 0; li < rightLanes.length; li++) {
              if (Math.abs(rightLanes[li] - fl.targetLat) < rFlareCfg.laneBlockDist) {
                rightBlocked[li] = true;
              }
            }
          } else {
            for (let li = 0; li < leftLanes.length; li++) {
              if (Math.abs(leftLanes[li] - fl.targetLat) < rFlareCfg.laneBlockDist) {
                leftBlocked[li] = true;
              }
            }
          }
          if (Math.abs(r.lateral - fl.targetLat) < rFlareCfg.evadeThreatDist) {
            flareEvadeThreat = true;
          }
        }
      }

      // 7c. 3-tier smooth, discreet rubber-banding (0% near player; +5%..+12% far behind; -5%..-10% far ahead)
      const targetRubberBand = getRivalTargetRubberBand(gap);
      r.rubberBandMult += (targetRubberBand - r.rubberBandMult) * Math.min(1, dt * rbCfg.lerpRate);

      const baseCruiseSpeed = PLAYER_BASE_NORMAL_SPEED * ch.topSpeedMod;
      const inFarAheadBand = gap < rbCfg.farAheadGapThreshold || r.rubberBandMult < rbCfg.farAheadMultThreshold;
      r.inFarAheadBand = inFarAheadBand;
      const rivalLap = Math.floor(r.s / this.track.totalLength) + 1;

      // 7b. Rival 2-level nitro charging & archetype-driven firing (Level 1: 25% red; Level 2: >50% full blue)
      if (r.turboActive) {
        r.turboTimer -= dt;
        // Cut off nitro if rival pushes deep into the "far ahead" band so they never disappear off the map
        if (r.turboTimer <= 0 || gap < rbCfg.nitroCutoffGap) {
          const wasBlue = r.nitroMode === 'blue';
          r.turboActive = false;
          r.nitroMode = 'none';
          const archCooldown = rNitroCfg.cooldowns[arch];
          r.turboCooldown = wasBlue ? archCooldown.blue : archCooldown.red;
        }
      } else {
        r.turboCooldown = Math.max(0, r.turboCooldown - dt);
        let nitroGain = rNitroCfg.passiveChargeRate * ch.nitroChargeMod;
        if (ch.specialPerk.kind === 'driftNitro' && absCurv > rNitroCfg.driftPerkMinCurv) {
          nitroGain *= ch.specialPerk.value;
        }
        r.nitro = Math.min(100, r.nitro + nitroGain * dt);

        // Never fire nitro while in the "far ahead" rubber-banding band, airborne, or blocked
        if (
          r.turboCooldown <= 0 &&
          !inFarAheadBand &&
          !r.airborne &&
          !currentPathBlocked &&
          absCurv < rNitroCfg.maxFireCurv
        ) {
          let fireLevel: 0 | 1 | 2 = 0;
          if (arch === 'agressivo') {
            // Prioritizes quick 25% red bursts as soon as reaching 25%; fires blue if >50% gained rapidly via ramps/items
            if (r.nitro > rNitroCfg.level2MinNitro) fireLevel = 2;
            else if (r.nitro >= rNitroCfg.level1MinNitro) fireLevel = 1;
          } else if (arch === 'tecnico') {
            // Saves bar for Super Nitro blue (>50%) on speed recoveries or final lap (3/3); uses 25% only if far behind
            const needsRecovery =
              (r.recentCurveTimer > 0 || r.recentDodgeTimer > 0) &&
              r.speed < baseCruiseSpeed * rNitroCfg.tecnicoRecoverySpeedMult;
            const finalLapPush = rivalLap >= this.track.laps;
            const farBehind = gap > rbCfg.behindStartGap;
            if (
              r.nitro > rNitroCfg.level2MinNitro &&
              (needsRecovery || finalLapPush || farBehind || r.nitro >= rNitroCfg.tecnicoFullBarThreshold)
            ) {
              fireLevel = 2;
            } else if (r.nitro >= rNitroCfg.level1MinNitro && farBehind) {
              fireLevel = 1;
            }
          } else {
            // 'constante': regular 25% bursts at cadenced intervals; uses blue if exceeding 50% without spending
            if (r.nitro > rNitroCfg.level2MinNitro) fireLevel = 2;
            else if (r.nitro >= rNitroCfg.level1MinNitro) fireLevel = 1;
          }

          if (fireLevel === 1) {
            const before = r.nitro;
            r.nitro = Math.max(0, r.nitro - rNitroCfg.level1Cost);
            r.turboActive = true;
            r.nitroMode = 'red';
            // ~72% of player's short-tap duration (1.05s) and ~69% of impulse (6.5)
            r.turboTimer = rNitroCfg.level1DurationSec;
            r.speed += rNitroCfg.level1SpeedImpulse;
            if (SHOW_RIVAL_NITRO_DEBUG) {
              console.log(
                `[Rival Nitro] ${ch.name} (${arch}) N1 NITRO (-25%) | ${Math.round(before)}% -> ${Math.round(r.nitro)}% | ${r.turboTimer.toFixed(2)}s`
              );
            }
          } else if (fireLevel === 2) {
            const before = r.nitro;
            r.nitro = 0;
            r.turboActive = true;
            r.nitroMode = 'blue';
            // 70% of player's Super Nitro duration and ~70% of impulse (12.5)
            r.turboTimer =
              rNitroCfg.level2DurationScale *
              (rNitroCfg.level2DurationBaseSec + (before / 100) * rNitroCfg.level2DurationPoolSec);
            r.speed += rNitroCfg.level2SpeedImpulse;
            if (SHOW_RIVAL_NITRO_DEBUG) {
              console.log(
                `[Rival Nitro] ${ch.name} (${arch}) N2 SUPER AZUL (${Math.round(before)}% -> 0%) | ${r.turboTimer.toFixed(2)}s`
              );
            }
          }
        }
      }

      // 7d. Relative speed & acceleration (purely relative to PLAYER_BASE_NORMAL_SPEED & PLAYER_BASE_NORMAL_ACCEL)
      // Rival nitro speed gain (~70% of player's Level 1 red / Level 2 blue) never stacks on top of recovery rubber-banding
      const perkTurboMult = ch.specialPerk.kind === 'turboBoost' ? ch.specialPerk.value : 1.0;
      const turboMult = r.turboActive
        ? r.nitroMode === 'blue'
          ? 1.0 + rPaceCfg.blueSpeedBonus * perkTurboMult
          : 1.0 + rPaceCfg.redSpeedBonus * perkTurboMult
        : r.landingBoostTimer > 0
        ? rPaceCfg.landingBoostSpeedMult
        : 1.0;
      const effectivePaceMult =
        r.rubberBandMult > 1.0 ? Math.max(turboMult, r.rubberBandMult) : turboMult * r.rubberBandMult;
      const slopeMult = r.airborne ? 1.0 : 1.0 - Math.sin(lookSample.slopeAngle) * rPaceCfg.slopeMultWeight;

      const archCurveFactor = rPaceCfg.curveFactor[arch];
      let curveDragPct =
        (Math.min(rPaceCfg.curveDragCap, absCurv * rPaceCfg.curveDragSlope) * archCurveFactor) / ch.handlingMod;
      if (ch.specialPerk.kind === 'curveGrip') {
        curveDragPct /= ch.specialPerk.value;
      } else if (ch.specialPerk.kind === 'steadyPace') {
        curveDragPct *= ch.specialPerk.value;
      }

      const mistakeMult = r.mistakeTimer > 0 ? rPaceCfg.mistakeSpeedMult : 1.0;
      const flareSlowMult = r.flareSlowTimer > 0 ? rPaceCfg.flareSlowSpeedMult : 1.0;
      const targetSpeed =
        baseCruiseSpeed * effectivePaceMult * slopeMult * (1 - curveDragPct) * mistakeMult * flareSlowMult;

      const accelBoost = r.turboActive
        ? r.nitroMode === 'blue'
          ? rPaceCfg.accelBoostBlue
          : rPaceCfg.accelBoostRed
        : 1.0;
      const maxAccelRate = PLAYER_BASE_NORMAL_ACCEL * ch.accelMod * accelBoost;
      const maxDecelRate = PLAYER_BASE_NORMAL_ACCEL * rPaceCfg.decelMult;
      const speedDiff = targetSpeed - r.speed;
      const dv =
        speedDiff >= 0
          ? Math.min(speedDiff, maxAccelRate * dt)
          : Math.max(speedDiff, -maxDecelRate * dt);
      r.speed = Math.max(0, r.speed + dv);
      r.s += r.speed * dt;

      // 7e. Anti-single-file racing line, archetype target seeking (pickups & ramps), oncoming overtaking & obstacle dodging
      r.laneTimer -= dt;
      const inGapNow = this.track.isMedianGap(r.s);
      const nearGap = inGapNow || this.track.isMedianGap(r.s + rSteerCfg.nearGapLookahead);
      const rightBlockedCount = rightBlocked.filter(Boolean).length;
      const leftBlockedCount = leftBlocked.filter(Boolean).length;

      if (!r.airborne) {
        if (r.oncoming) {
          r.oncomingTimer -= dt;
          // Return to right carriageway at a median gap when timer ends or oncoming gets crowded
          if (nearGap && (r.oncomingTimer <= 0 || leftBlockedCount >= rSteerCfg.oncomingExitBlockedCount)) {
            r.oncoming = false;
          }
        } else if (nearGap && leftBlockedCount < leftLanes.length) {
          // Archetype decision to cross into oncoming lane ("contramão") for open overtaking space
          const wantsOncoming =
            (arch === 'agressivo' &&
              (currentPathBlocked ||
                slowerRivalAhead ||
                rightBlockedCount >= rSteerCfg.agressivoOncomingBlockedCount ||
                (r.laneTimer <= 0 &&
                  leftBlockedCount === 0 &&
                  Math.random() < rSteerCfg.agressivoOncomingRandomChance))) ||
            (arch === 'tecnico' && rightBlockedCount >= rightLanes.length) ||
            (arch === 'constante' && rightBlockedCount >= rightLanes.length && leftBlockedCount === 0);

          if (wantsOncoming) {
            r.oncoming = true;
            r.oncomingTimer =
              arch === 'agressivo'
                ? rSteerCfg.agressivoOncomingTimerMinSec +
                  Math.random() * rSteerCfg.agressivoOncomingTimerSpanSec
                : rSteerCfg.otherOncomingTimerSec;
          }
        }
      }

      // Compute rival's personal preferred cruising lateral position (prevents single-file trains)
      const swayAmp = rSteerCfg.swayAmp[arch];
      const swayFreq = rSteerCfg.swayFreq[arch];
      const subtleVariation = Math.sin(this.pRaceTime * swayFreq + r.linePhase) * swayAmp;
      const apexBias =
        Math.max(-rSteerCfg.apexClamp, Math.min(rSteerCfg.apexClamp, lookSample.curvature * rSteerCfg.apexCurvScale)) *
        rSteerCfg.apexMult[arch];

      const carriageSpan = Math.max(4, rRoadHalfW - rMedianHalfW);
      const prefLat = r.oncoming
        ? -rCarriageCenter + ch.preferredLaneOffset * (carriageSpan * rSteerCfg.preferredSpanOncoming) + subtleVariation
        : rCarriageCenter +
          ch.preferredLaneOffset * (carriageSpan * rSteerCfg.preferredSpanNormal) +
          subtleVariation +
          apexBias;
      const clampedPrefLat = clampRivalToSide(prefLat, r.oncoming, false);

      const activeLanes = r.oncoming ? leftLanes : rightLanes;
      const activeBlocked = r.oncoming ? leftBlocked : rightBlocked;

      const pickBestLane = (preferCloseToCurrent: boolean): number => {
        let bestLane = clampedPrefLat;
        let bestScore = -1e9;
        for (let li = 0; li < activeLanes.length; li++) {
          const lane = activeLanes[li];
          const score =
            (activeBlocked[li] ? rSteerCfg.laneScoreBlocked : rSteerCfg.laneScoreOpen) -
            Math.abs(lane - clampedPrefLat) *
              (preferCloseToCurrent ? rSteerCfg.laneScorePrefWeightClose : rSteerCfg.laneScorePrefWeightNormal) -
            Math.abs(lane - r.lateral) *
              (preferCloseToCurrent ? rSteerCfg.laneScoreCurrWeightClose : rSteerCfg.laneScoreCurrWeightNormal);
          if (score > bestScore) {
            bestScore = score;
            bestLane = lane;
          }
        }
        return bestLane;
      };

      const maxLatVel = rSteerCfg.maxLatVelBase * ch.laneChangeRate * ch.handlingMod;
      const latGain = rSteerCfg.latGainBase * ch.laneChangeRate;

      // Safe corridor check for seeking pickups or ramps without robotic snapping or traffic crashes
      const isPathClearToTarget = (aheadDist: number, targetLat: number, corridorPad: number): boolean => {
        const minSpan = Math.min(r.lateral, targetLat);
        const maxSpan = Math.max(r.lateral, targetLat);

        for (const t of this.traffic) {
          const obsAhead = this.signedTrackDelta(t.s, rWrapped);
          const extra =
            t.speed < 0 ? rSeekCfg.corridorTrafficExtraOncoming : rSeekCfg.corridorTrafficExtraSame;
          if (obsAhead > -1.0 && obsAhead < aheadDist + extra) {
            const inCorridor =
              t.lateral >= minSpan - (rSteerCfg.carHalfW + corridorPad) &&
              t.lateral <= maxSpan + (rSteerCfg.carHalfW + corridorPad);
            const blocksDest = Math.abs(t.lateral - targetLat) < rSteerCfg.carHalfW + corridorPad;
            if (inCorridor || blocksDest) return false;
          }
        }
        for (const p of this.police) {
          if (!p.active) continue;
          const obsAhead = this.signedTrackDelta(this.track.wrapS(p.s), rWrapped);
          if (obsAhead > -1.0 && obsAhead < aheadDist + rSeekCfg.corridorPoliceExtra) {
            if (
              p.lateral >= minSpan - (rSteerCfg.policeHalfW + corridorPad) &&
              p.lateral <= maxSpan + (rSteerCfg.policeHalfW + corridorPad)
            ) {
              return false;
            }
          }
        }
        for (let rj = 0; rj < this.rivals.length; rj++) {
          if (ri === rj) continue;
          const other = this.rivals[rj];
          const diffS = other.s - r.s;
          if (
            diffS > 0.5 &&
            diffS < Math.min(aheadDist + rSeekCfg.corridorRivalExtra, rSeekCfg.corridorRivalMax) &&
            Math.abs(other.height - r.height) < rSteerCfg.airborneClearHeight
          ) {
            if (Math.abs(other.lateral - targetLat) < rSeekCfg.corridorRivalLatTol) return false;
          }
        }
        for (const fl of this.flares) {
          if (!fl.active) continue;
          const obsAhead = this.signedTrackDelta(this.track.wrapS(fl.targetS), rWrapped);
          if (
            obsAhead > 0 &&
            obsAhead < aheadDist + rSeekCfg.corridorFlareExtra &&
            Math.abs(fl.targetLat - targetLat) < rSeekCfg.corridorFlareLatTol
          ) {
            return false;
          }
        }
        return true;
      };

      // Check if rival is currently riding on a ramp so steering stays locked straight through launch
      let onRampLat: number | null = null;
      if (!r.airborne) {
        for (const rm of this.track.ramps) {
          const dsRm = this.signedTrackDelta(rWrapped, rm.s);
          if (
            Math.abs(dsRm) <= rm.length * rSeekCfg.onRampMarginMult &&
            Math.abs(r.lateral - rm.lateral) <= rm.width * rSeekCfg.onRampMarginMult
          ) {
            onRampLat = rm.lateral;
            break;
          }
        }
      }

      // Scan ahead for nitro pickups and ramps based on archetype personality
      let desiredTargetLat: number | null = null;
      let desiredTargetKind: 'none' | 'pickup' | 'ramp' = 'none';

      if (!r.airborne && !currentPathBlocked && !slowerRivalAhead && onRampLat === null) {
        const targetLookDist = rSeekCfg.lookDist[arch];
        const maxDevFromCurrent = rSeekCfg.maxDevFromCurrent[arch];
        const maxDevFromPref = rSeekCfg.maxDevFromPref[arch];
        const corridorPad = rSeekCfg.corridorPad[arch];
        let bestTargetScore = 0;

        // 1. Scan stunt ramps ahead (on right carriageway)
        if (!r.oncoming && (arch !== 'tecnico' || absCurv < rSeekCfg.ramp.tecnicoMaxCurv)) {
          for (const rm of this.track.ramps) {
            const ahead = this.signedTrackDelta(rm.s, rWrapped);
            if (ahead < rSeekCfg.ramp.minAhead || ahead > targetLookDist + rSeekCfg.ramp.extraLookDist) continue;
            const devCurr = Math.abs(rm.lateral - r.lateral);
            const devPref = Math.abs(rm.lateral - clampedPrefLat);
            if (devCurr > maxDevFromCurrent || devPref > maxDevFromPref) continue;

            const timeToReach = Math.max(rSeekCfg.ramp.minTimeToReachSec, ahead / Math.max(20, r.speed));
            if (devCurr > maxLatVel * timeToReach * rSeekCfg.reachLatMargin) continue;
            if (!isPathClearToTarget(ahead, rm.lateral, corridorPad)) continue;

            const rampBase = rSeekCfg.ramp.baseScore[arch];
            const score =
              rampBase *
              (1 - devCurr / (maxDevFromCurrent + rSeekCfg.ramp.scoreDevPad)) *
              (1 - ahead / (targetLookDist + rSeekCfg.ramp.scoreAheadPad));
            if (score > bestTargetScore) {
              bestTargetScore = score;
              desiredTargetLat = rm.lateral;
              desiredTargetKind = 'ramp';
            }
          }
        }

        // 2. Scan active nitro pickups ahead (within rival's carriageway bounds)
        const needsNitro = r.nitro < rSeekCfg.pickup.maxNitroToSeek;
        if (needsNitro && (arch !== 'tecnico' || absCurv < rSeekCfg.pickup.tecnicoMaxCurv)) {
          for (const pk of this.pickups) {
            if (!pk.active || r.pickupCooldowns.has(pk.id)) continue;
            const sameSide = r.oncoming
              ? pk.lateral <= -minRivalLat && pk.lateral >= -maxRivalLat
              : pk.lateral >= minRivalLat && pk.lateral <= maxRivalLat;
            if (!sameSide) continue;

            const ahead = this.signedTrackDelta(pk.s, rWrapped);
            if (ahead < rSeekCfg.pickup.minAhead || ahead > targetLookDist) continue;
            const devCurr = Math.abs(pk.lateral - r.lateral);
            const devPref = Math.abs(pk.lateral - clampedPrefLat);
            if (devCurr > maxDevFromCurrent || devPref > maxDevFromPref) continue;

            const timeToReach = Math.max(rSeekCfg.pickup.minTimeToReachSec, ahead / Math.max(20, r.speed));
            if (devCurr > maxLatVel * timeToReach * rSeekCfg.reachLatMargin) continue;
            if (!isPathClearToTarget(ahead, pk.lateral, corridorPad)) continue;

            const nitroNeedMult =
              r.nitro < rSeekCfg.pickup.lowNitroThreshold
                ? rSeekCfg.pickup.lowNitroMult
                : rSeekCfg.pickup.highNitroMult;
            const pickupBase = rSeekCfg.pickup.baseScore[arch] * nitroNeedMult;
            const score =
              pickupBase *
              (1 - devCurr / (maxDevFromCurrent + rSeekCfg.pickup.scoreDevPad)) *
              (1 - ahead / (targetLookDist + rSeekCfg.pickup.scoreAheadPad));
            if (score > bestTargetScore) {
              bestTargetScore = score;
              desiredTargetLat = pk.lateral;
              desiredTargetKind = 'pickup';
            }
          }
        }
      }

      r.seekingTarget = desiredTargetKind;

      if (r.airborne) {
        // Hold steady trajectory while airborne off a ramp
        r.targetLateral = r.lateral;
      } else if (tollGuideLat !== null) {
        // Thread the nearest open green-arrow toll lane cleanly without clipping booths
        r.targetLateral = tollGuideLat;
      } else if (onRampLat !== null) {
        // Stay aligned with the ramp deck until launch
        r.targetLateral = onRampLat;
        r.seekingTarget = 'ramp';
      } else if (currentPathBlocked || slowerRivalAhead) {
        r.targetLateral = pickBestLane(true);
        r.laneTimer = arch === 'tecnico' ? rSteerCfg.dodgeLaneTimerTecnicoSec : rSteerCfg.dodgeLaneTimerOtherSec;
        r.recentDodgeTimer = rSteerCfg.recentDodgeDurationSec;
        // Archetype mistake sensitivity: tecnico almost never slips, agressivo may slightly scrub speed on late dodges
        if (currentPathBlocked && r.mistakeTimer <= 0) {
          const mistakeProb = rSteerCfg.mistakeProb[arch];
          if (Math.random() < mistakeProb) {
            r.mistakeTimer = rSteerCfg.mistakeDurationSec;
          }
        }
      } else if (flareEvadeThreat) {
        const evadeLane = pickBestLane(true);
        r.targetLateral += (evadeLane - r.targetLateral) * Math.min(1, dt * rFlareCfg.evadeLerpRate);
        r.laneTimer = Math.max(r.laneTimer, rFlareCfg.evadeMinLaneTimerSec);
      } else if (desiredTargetLat !== null) {
        r.targetLateral = desiredTargetLat;
      } else if (
        !r.oncoming &&
        gap < rSteerCfg.yieldGapMax &&
        gap > rSteerCfg.yieldGapMin &&
        Math.abs(this.pLateral - r.lateral) < rSteerCfg.yieldLatThreshold &&
        this.pLateral > minRivalLat &&
        this.pLateral < maxRivalLat
      ) {
        // Give the player clean racing room instead of aggressively cutting across their nose
        const yieldDir = r.lateral >= this.pLateral ? 1 : -1;
        r.targetLateral = clampRivalToSide(r.lateral + yieldDir * rSteerCfg.yieldOffset, false, false);
        r.laneTimer = rSteerCfg.yieldLaneTimerSec;
      } else if (r.laneTimer <= 0) {
        r.laneTimer = rSteerCfg.cruiseLaneTimerBase[arch] + Math.random() * rSteerCfg.cruiseLaneTimerSpanSec;
        // Seek preferredLaneOffset with subtle racing-line variation (never collapses into single file)
        const targetBlocked = activeLanes.some(
          (lane, li) => activeBlocked[li] && Math.abs(lane - clampedPrefLat) < rSteerCfg.prefBlockedTol
        );
        r.targetLateral = targetBlocked ? pickBestLane(false) : clampedPrefLat;
      }

      r.targetLateral = clampRivalToSide(r.targetLateral, r.oncoming, false);

      const dLat = r.targetLateral - r.lateral;
      const effMaxLatVel = r.airborne ? maxLatVel * rSteerCfg.airborneLatVelMult : maxLatVel;
      const latVel = Math.max(-effMaxLatVel, Math.min(effMaxLatVel, dLat * latGain));

      const crossingAllowed =
        inGapNow ||
        (r.oncoming && r.lateral > -minRivalLat && nearGap) ||
        (!r.oncoming && r.lateral < minRivalLat && nearGap);

      r.lateral = clampRivalToSide(r.lateral + latVel * dt, r.oncoming, crossingAllowed);

      // Guard against lingering inside the raised concrete median after a gap ends
      if (!inGapNow && Math.abs(r.lateral) < minRivalLat) {
        r.lateral = r.oncoming ? -minRivalLat : minRivalLat;
      }

      const targetLean = r.airborne
        ? 0
        : Math.max(-rSteerCfg.leanMax, Math.min(rSteerCfg.leanMax, -latVel * rSteerCfg.leanVelScale));
      r.lean += (targetLean - r.lean) * Math.min(1, dt * rSteerCfg.leanLerp);

      // 7f. Rival Continuous Sweep Pickup Collection (+25% independent) & Semi-Truck Ramp Elevation/Jump (+25%)
      for (const pk of this.pickups) {
        if (!pk.active || r.pickupCooldowns.has(pk.id) || r.height >= rActCfg.pickupMaxHeight) continue;
        if (
          this.sweepTrackBox(
            prevS,
            r.s,
            prevLat,
            r.lateral,
            pk.s,
            pk.lateral,
            rActCfg.pickupSweepHalfS,
            rActCfg.pickupSweepHalfLat
          )
        ) {
          r.pickupCooldowns.set(pk.id, rActCfg.pickupCooldownSec);
          r.nitro = Math.min(100, r.nitro + rActCfg.pickupNitroGain);
          r.boostVisualTimer = Math.max(r.boostVisualTimer, rActCfg.pickupBoostVisualSec);
          pk.pulseTimer = rActCfg.pickupPulseTimerSec;
          this.emitEnergyParticles(pk.mesh.position, 8, 'cyan', 5.5);
          if (SHOW_RIVAL_NITRO_DEBUG) {
            console.log(
              `[Rival Nitro] ${ch.name} (${arch}) +25% ITEM #${pk.id} -> ${Math.round(r.nitro)}%`
            );
          }
        }
      }

      const rWrappedAfter = this.track.wrapS(r.s);
      let rivalRampFloor = 0;
      let rampSlopePitch = 0;
      for (let rmIdx = 0; rmIdx < this.track.ramps.length; rmIdx++) {
        const rm = this.track.ramps[rmIdx];
        const dsRm = this.signedTrackDelta(rWrappedAfter, rm.s);
        let launched = false;
        if (
          Math.abs(dsRm) <= rm.length * rActCfg.rampDeckMarginMult &&
          Math.abs(r.lateral - rm.lateral) <= rm.width * rActCfg.rampDeckMarginMult
        ) {
          const u = Math.max(0, Math.min(1, (dsRm + rm.length * 0.5) / rm.length));
          rivalRampFloor = Math.max(rivalRampFloor, u * rm.height);
          rampSlopePitch = Math.atan2(rm.height, rm.length);
          if (u > rActCfg.rampLaunchU) launched = true;
        }
        // Continuous sweep against ramp launch lip so high-speed rivals never tunnel past the ramp trigger
        if (!launched && !r.airborne && r.speed > rActCfg.rampLaunchMinSpeed) {
          const launchS = this.track.wrapS(rm.s + rm.length * rActCfg.rampSweepLaunchOffsetMult);
          if (
            this.sweepTrackBox(
              prevS,
              r.s,
              prevLat,
              r.lateral,
              launchS,
              rm.lateral,
              rm.length * rActCfg.rampSweepLaunchHalfLMult,
              rm.width * rActCfg.rampSweepLaunchHalfWMult
            )
          ) {
            launched = true;
          }
        }
        if (launched && !r.airborne && r.speed > rActCfg.rampLaunchMinSpeed && !r.rampCooldowns.has(rmIdx)) {
          r.rampCooldowns.set(rmIdx, rActCfg.rampCooldownSec);
          r.airborne = true;
          r.vy = Math.max(rActCfg.rampLaunchVyMin, r.speed * rActCfg.rampLaunchVySpeedMult);
          r.airPitch = rActCfg.rampLaunchAirPitch;
          r.nitro = Math.min(100, r.nitro + rActCfg.rampNitroGain);
          r.boostVisualTimer = Math.max(r.boostVisualTimer, rActCfg.rampBoostVisualSec);
          this.emitEnergyParticles(r.mesh.position, 8, 'cyan', 5.5);
          if (SHOW_RIVAL_NITRO_DEBUG) {
            console.log(
              `[Rival Nitro] ${ch.name} (${arch}) +25% RAMPA #${rmIdx} -> ${Math.round(r.nitro)}%`
            );
          }
        }
      }

      if (r.airborne) {
        r.vy -= rActCfg.gravity * dt;
        r.height += r.vy * dt;
        const targetAirPitch = Math.max(
          rActCfg.airPitchMin,
          Math.min(rActCfg.airPitchMax, r.vy * rActCfg.airPitchVyMult)
        );
        r.airPitch += (targetAirPitch - r.airPitch) * Math.min(1, dt * rActCfg.airPitchLerp);

        if (r.height <= rivalRampFloor) {
          r.height = rivalRampFloor;
          r.airborne = false;
          r.vy = 0;
          r.airPitch = 0;
          // Slight landing boost (~65% of player's perfect landing impulse), held if far ahead
          if (!inFarAheadBand) {
            r.speed = Math.min(
              baseCruiseSpeed * rActCfg.landingSpeedCapMult,
              r.speed + rActCfg.landingSpeedBonus
            );
            r.landingBoostTimer = rActCfg.landingBoostDurationSec;
          }
          r.boostVisualTimer = Math.max(r.boostVisualTimer, rActCfg.landingBoostDurationSec);
          this.emitSparks(r.mesh.position, 6, 5);
        }
      } else {
        r.height += (rivalRampFloor - r.height) * Math.min(1, dt * rActCfg.groundHeightLerp);
        r.airPitch += (rampSlopePitch - r.airPitch) * Math.min(1, dt * rActCfg.groundPitchLerp);
      }

      // Gentle rival-to-rival lateral separation if two ever get close side-by-side on the same carriageway
      for (let rj = ri + 1; rj < this.rivals.length; rj++) {
        const other = this.rivals[rj];
        if (
          Math.abs(r.s - other.s) < rActCfg.rivalSepDistS &&
          Math.abs(r.lateral - other.lateral) < rActCfg.rivalSepDistLat &&
          Math.abs(r.height - other.height) < rActCfg.rivalSepDistHeight
        ) {
          const sep = r.lateral >= other.lateral ? 1 : -1;
          r.lateral = clampRivalToSide(r.lateral + sep * rActCfg.rivalSepSpeed * dt, r.oncoming, inGapNow);
          other.lateral = clampRivalToSide(
            other.lateral - sep * rActCfg.rivalSepSpeed * dt,
            other.oncoming,
            this.track.isMedianGap(other.s)
          );
          other.lateralNorm = this.track.lateralToNormalized(other.s, other.lateral);
        }
      }

      // Player vs Rival light elastic bounce (cleaner, less punishing contact)
      const ds = this.pS - r.s;
      const dl = this.pLateral - r.lateral;
      if (
        Math.abs(ds) < rActCfg.playerBounceDistS &&
        Math.abs(dl) < rActCfg.playerBounceDistLat &&
        Math.abs(this.pHeight - r.height) < rActCfg.playerBounceDistHeight
      ) {
        const pushDir = dl >= 0 ? 1 : -1;
        const archPush = rActCfg.playerBounceArchPush[arch];
        this.pLatVel = pushDir * (rActCfg.playerBouncePushBase + archPush);
        this.pLateral += pushDir * rActCfg.playerBouncePlayerLat;
        r.lateral = clampRivalToSide(r.lateral - pushDir * rActCfg.playerBounceRivalLat, r.oncoming, inGapNow);
        this.pSpeed *= rActCfg.playerBouncePlayerSpeedMult;
        this.pShake = rActCfg.playerBounceShake;
        this.emitSparks(this.playerRoot.position, 6, 5);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = rActCfg.playerBounceCooldownSec;
        }
      }

      r.lateralNorm = this.track.lateralToNormalized(r.s, r.lateral);
    }

    // 8. Civilian Traffic: Open-corridor fairness, Toll Plaza routing, Near-Miss, Graze & Direct Collision
    const hasTrucksOrToll =
      this.track.config.spawning.traffic.allowTrucks === true || this.track.tollPlazas.length > 0;
    if (hasTrucksOrToll && this.traffic.length > 1) {
      // Keep same-lane spacing clean and prevent rolling roadblocks across all forward lanes
      for (let ti = 0; ti < this.traffic.length; ti++) {
        const a = this.traffic[ti];
        let targetSpeed = a.baseSpeed;
        if (a.speed > 0) {
          let adjacentBlocked = 0;
          for (let tj = 0; tj < this.traffic.length; tj++) {
            if (ti === tj) continue;
            const b = this.traffic[tj];
            if (b.speed <= 0) continue;
            const aheadB = this.signedTrackDelta(b.s, a.s);
            const sameLane = Math.abs(a.lateralNorm - b.lateralNorm) < 0.08;
            if (sameLane && aheadB > 0 && aheadB < a.halfLength + b.halfLength + 14) {
              targetSpeed = Math.min(targetSpeed, Math.max(11, b.speed - 0.5));
            } else if (!sameLane && Math.abs(aheadB) < 22) {
              adjacentBlocked++;
            }
          }
          // If 2+ other forward lanes are occupied beside this vehicle, speed up fast lane / ease slow lane to keep a corridor open
          if (adjacentBlocked >= 2) {
            targetSpeed = a.isTruck ? Math.max(10.5, a.baseSpeed - 4.0) : a.baseSpeed + 5.5;
          }
        }
        a.speed += (targetSpeed - a.speed) * Math.min(1, dt * 2.5);
      }
    }

    for (const t of this.traffic) {
      t.s = this.track.wrapS(t.s + t.speed * dt);
      let lat = this.track.normalizedToLateral(t.s, t.lateralNorm);

      // Guide traffic smoothly through open toll plaza lanes so vehicles never clip toll booths
      if (this.track.tollPlazas.length > 0) {
        for (const plaza of this.track.tollPlazas) {
          const distPlaza = Math.abs(this.signedTrackDelta(t.s, plaza.s));
          if (distPlaza < 46) {
            const openList = t.lateralNorm >= 0 ? plaza.openLanesRight : plaza.openLanesLeft;
            if (openList.length > 0) {
              let nearestOpen = openList[0].centerLat;
              let bestD = Infinity;
              for (const ol of openList) {
                const d = Math.abs(ol.centerLat - lat);
                if (d < bestD) {
                  bestD = d;
                  nearestOpen = ol.centerLat;
                }
              }
              const blend = Math.max(0, Math.min(1, 1 - Math.max(0, distPlaza - 14) / 32));
              const smooth = blend * blend * (3 - 2 * blend);
              lat = lat + (nearestOpen - lat) * smooth;
            }
          }
        }
      }

      t.lateral = lat;
      const ds = this.signedTrackDelta(wrappedS, t.s);
      const absDs = Math.abs(ds);
      const dl = this.pLateral - t.lateral;
      const absDl = Math.abs(dl);

      if (absDs > t.nearMissHalfL + 9) {
        t.nearMissed = false;
      }

      if (this.pHeight < t.height && this.pInvuln <= 0) {
        if (absDs < t.halfLength && absDl < t.halfWidth) {
          this.addWanted(RACE_PRESSURE_BALANCE.wantedGains.trafficDirectCrash);
          this.triggerDirectCrash();
        } else if (absDs < t.grazeHalfL && absDl < t.grazeHalfW) {
          this.cancelWheelieOnExternalImpact();
          const push = dl >= 0 ? 1 : -1;
          this.pLateral += push * 0.7;
          this.pLatVel = push * 8.0;
          this.pSpeed *= 0.72;
          this.pShake = 0.55;
          this.pInvuln = 0.45;
          this.addWanted(RACE_PRESSURE_BALANCE.wantedGains.trafficGraze);
          this.audio.playGraze();
          this.emitSparks(this.playerRoot.position, 10, 7);
          this.callbacks.onCallout('RASPÃO NO TRÂNSITO! +PROCURADO', 'warn');
        } else if (!t.nearMissed && absDs < t.nearMissHalfL && absDl < t.nearMissHalfW && this.pSpeed > 28) {
          t.nearMissed = true;
          this.pNearMisses++;
          const nearMissPerkMult =
            riderCfg.specialPerk.kind === 'nearMissNitro' ? riderCfg.specialPerk.value : 1.0;
          this.pTurbo = Math.min(100, this.pTurbo + 10 * riderCfg.nitroChargeMod * nearMissPerkMult);
          this.pScore += 150;
          this.audio.playNearMiss();
          this.tmpVec
            .copy(this.playerRoot.position)
            .addScaledVector(pSampleAfter.right, dl >= 0 ? -0.55 : 0.55)
            .addScaledVector(pSampleAfter.up, 0.45);
          this.emitSparks(this.tmpVec, 8, 5.5);
          this.callbacks.onCallout('FINO! +NITRO', 'cyan');
        }
      }
    }

    // 8b. Fair Toll Plaza concrete island & booth collision (open green-arrow lanes have zero invisible walls)
    if (this.track.tollPlazas.length > 0 && this.pHeight < 3.4 && this.pInvuln <= 0) {
      for (const plaza of this.track.tollPlazas) {
        const absDs = Math.abs(this.signedTrackDelta(wrappedS, plaza.s));
        if (absDs > plaza.halfLength) continue;
        for (const island of plaza.islands) {
          const dl = this.pLateral - island.centerLat;
          const absDl = Math.abs(dl);
          if (absDl < island.halfWidth + 0.15) {
            // Direct hit on concrete toll island / booth -> respawn in nearest open lane
            this.triggerDirectCrash('BATEU NA CABINE DO PEDÁGIO!');
            const openList = this.pLateral >= 0 ? plaza.openLanesRight : plaza.openLanesLeft;
            if (openList.length > 0) {
              this.pLateral = openList[0].centerLat;
              this.pLateralNorm = this.track.lateralToNormalized(this.pS, this.pLateral);
            }
            break;
          } else if (absDl < island.halfWidth + 0.62) {
            // Forgiving side scrape off concrete island edge
            this.cancelWheelieOnExternalImpact();
            const push = dl >= 0 ? 1 : -1;
            this.pLateral = island.centerLat + push * (island.halfWidth + 0.68);
            this.pLatVel = push * 7.2;
            this.pSpeed *= 0.84;
            this.pShake = 0.42;
            this.pInvuln = 0.35;
            this.emitSparks(this.playerRoot.position, 8, 6);
            if (this.pBounceCooldown <= 0) {
              this.audio.playBounce();
              this.pBounceCooldown = 0.25;
            }
            break;
          }
        }
      }
    }

    // 9. Rear-Pursuit Police Interceptors scaled by Wanted Level & Race Progress
    const raceProgressNorm = this.getRaceProgressNorm();
    // Gentle wanted decay when driving cleanly (subtly slower up to ~30% by end of final lap)
    if (this.pWantedDecayDelay > 0) {
      this.pWantedDecayDelay = Math.max(0, this.pWantedDecayDelay - dt);
    } else if (this.pWanted > 0) {
      const wantedDecayMult = 1.0 - RACE_PRESSURE_BALANCE.decayProgressReduction * raceProgressNorm;
      this.pWanted = Math.max(
        0,
        this.pWanted - RACE_PRESSURE_BALANCE.decayRatePerSec * wantedDecayMult * dt
      );
      if (this.pWanted < RACE_PRESSURE_BALANCE.wantedMinChase) {
        this.pWanted = 0;
      }
    }

    const wantedNorm = getWantedNorm(this.pWanted);
    const policeAggression = getPoliceAggression(wantedNorm, raceProgressNorm);
    const policeBand = getPoliceBand(policeAggression);
    const bandFrac = getPoliceBandFraction(policeAggression, policeBand);
    const bandCfg = getPoliceBandConfig(policeBand);

    const polSpawnCfg = POLICE_BALANCE.spawn;
    const polLaneCfg = POLICE_BALANCE.laneAndMedian;
    const polLatCfg = POLICE_BALANCE.lateralKinematics;
    const polPursuitCfg = POLICE_BALANCE.pursuitAndAttack;
    const polEvadeCfg = POLICE_BALANCE.evasion;
    const polCombatCfg = POLICE_BALANCE.combatAndTakedown;
    const polTrafficCfg = POLICE_BALANCE.trafficImpact;
    const polRivalCfg = POLICE_BALANCE.rivalImpact;
    const polRampCfg = POLICE_BALANCE.rampJump;
    const polPairCfg = POLICE_BALANCE.pairSeparation;
    const heliSpotCfg = HELICOPTER_BALANCE.spotlightAndCadence;

    const aggressiveness =
      POLICE_BALANCE.aggression.derivedBase + policeAggression * POLICE_BALANCE.aggression.derivedSpan;
    const maxActivePolice =
      this.pWanted < RACE_PRESSURE_BALANCE.wantedMinChase ? 0 : POLICE_BALANCE.maxActive;

    // Aggression-scaled pursuit parameters for the single active police interceptor (POLICE_BALANCE.maxActive = 1)
    // Low (1★): clearly on player's tail, 0.62–0.68s telegraph, 2.8–3.4s interval, easy escape with normal turbo
    // Med (2★–3★): firm catch-up, 0.48–0.55s telegraph, 1.8–2.3s interval, sustained distance to evade
    // High (4★–5★): insistent pursuit, fast recovery, 0.35–0.44s telegraph, 1.1–1.5s interval, needs long/super nitro
    const tierTelegraphSec = bandCfg.telegraphBaseSec - bandFrac * bandCfg.telegraphFracReductionSec;
    const tierAttackIntervalMin = bandCfg.attackIntervalMinSec;
    const tierAttackIntervalSpan = bandCfg.attackIntervalSpanSec;
    const tierCatchupBonus = bandCfg.catchupBonusBase + bandFrac * bandCfg.catchupBonusSpan;
    const tierCatchupCap = bandCfg.catchupCapBase + bandFrac * bandCfg.catchupCapSpan;
    const tierFlankGap = bandCfg.flankGap;
    const evadeDistThreshold = bandCfg.evadeDistance;
    const evadeHoldSec = bandCfg.evadeHoldTimeSec;
    const playerBaseSpeed = PLAYER_BASE_NORMAL_SPEED * speedStatMult;

    if (this.policeEvadeCooldown > 0) {
      this.policeEvadeCooldown = Math.max(0, this.policeEvadeCooldown - dt);
    }

    let activePoliceCount = 0;
    let pursuingPoliceCount = 0;
    for (const p of this.police) {
      if (!p.active) continue;
      activePoliceCount++;
      if (p.state === 'chasing' || p.state === 'attacking') {
        pursuingPoliceCount++;
      }
    }

    // Only reset policeHits if player genuinely evades the pursuit or goes ~16s+ without a ram
    if (this.policeHits > 0) {
      const decayRate = pursuingPoliceCount === 0 ? polCombatCfg.hitResetNoPursuitDecayMult : 1.0;
      this.policeHitResetTimer = Math.max(0, this.policeHitResetTimer - dt * decayRate);
      if (this.policeHitResetTimer <= 0) {
        this.policeHits = 0;
      }
    }

    const playerCalmMode = this.pInvuln > 0 || this.pCrashCalmTimer > 0;
    const wrappedPlayerS = this.track.wrapS(this.pS);

    // Always tick down policeSpawnTimer during 'playing' even when the single cruiser is 'inactive'
    if (this.policeSpawnTimer > 0) {
      this.policeSpawnTimer = Math.max(0, this.policeSpawnTimer - dt);
    }
    if (
      this.pWanted < RACE_PRESSURE_BALANCE.wantedMinChase &&
      activePoliceCount === 0 &&
      this.policeEvadeCooldown <= 0
    ) {
      // Keep timer primed in 1.0s..1.8s so the first star always triggers a prompt spawn
      if (this.policeSpawnTimer < polSpawnCfg.delayMinSec || this.policeSpawnTimer > polSpawnCfg.delayMaxSec) {
        this.policeSpawnTimer = polSpawnCfg.delayMinSec + Math.random() * polSpawnCfg.delaySpanSec;
      }
    } else if (
      this.pWanted >= RACE_PRESSURE_BALANCE.wantedMinChase &&
      activePoliceCount === 0 &&
      !playerCalmMode &&
      this.policeEvadeCooldown <= 0 &&
      this.policeSpawnTimer > polSpawnCfg.delayMaxSec
    ) {
      // Never leave residual long timer blocking a 1★+ spawn when no cooldown is active
      this.policeSpawnTimer = polSpawnCfg.delayMinSec + Math.random() * polSpawnCfg.delaySpanSec;
    }

    const wantedStars = this.getWantedLevel();
    const pickLockedAttackSide = (
      p: PoliceAgent,
      sideMin: number,
      sideMax: number
    ): number => {
      const relLat = p.lateral - this.pLateral;
      const roomRight = sideMax - this.pLateral;
      const roomLeft = this.pLateral - sideMin;
      // Prioritize the side the cruiser is already on if it has enough room without squeezing the player off asphalt
      if (Math.abs(relLat) > polLaneCfg.keepSideRelLatThreshold) {
        const curSide = relLat >= 0 ? 1 : -1;
        const curRoom = curSide > 0 ? roomRight : roomLeft;
        if (curRoom >= polLaneCfg.keepSideMinRoom) {
          return curSide;
        }
      }
      return roomRight >= roomLeft ? 1 : -1;
    };

    if (
      this.pWanted >= RACE_PRESSURE_BALANCE.wantedMinChase &&
      this.policeSpawnTimer <= 0 &&
      this.policeEvadeCooldown <= 0 &&
      activePoliceCount < maxActivePolice &&
      activePoliceCount < POLICE_BALANCE.maxActive &&
      this.pSpeed > polSpawnCfg.minPlayerSpeed &&
      !playerCalmMode
    ) {
      const slot = this.police.find((p) => !p.active);
      if (slot) {
        slot.active = true;
        slot.state = 'chasing';
        slot.attackPhase = 'none';
        // Spawn behind the player, always travelling forward in the same direction
        slot.s = this.pS - (polSpawnCfg.behindMinDist + Math.random() * polSpawnCfg.behindSpanDist);
        const polRoadHalfW = this.track.getRoadHalfWidthAt(slot.s);
        const polMedianHalfW = this.track.getMedianHalfWidthAt(slot.s);
        const spawnCenterDeadZone = Math.max(polLaneCfg.centerDeadZoneMin, polMedianHalfW);
        const spawnSide: 1 | -1 =
          Math.abs(this.pLateral) <= spawnCenterDeadZone ? 1 : this.pLateral >= 0 ? 1 : -1;
        const roadOuter = Math.max(polLaneCfg.roadOuterMin, polRoadHalfW - polLaneCfg.roadOuterMargin);
        const medMargin = Math.min(
          roadOuter - polLaneCfg.medianOuterGap,
          polMedianHalfW + polSpawnCfg.medianMarginOffset
        );
        const minL = spawnSide > 0 ? medMargin : -roadOuter;
        const maxL = spawnSide > 0 ? roadOuter : -medMargin;
        const roomRight = maxL - this.pLateral;
        const roomLeft = this.pLateral - minL;
        slot.committedSide = spawnSide;
        slot.targetSide = spawnSide;
        slot.attackSide =
          Math.abs(roomRight - roomLeft) > polSpawnCfg.attackSideRoomDiff
            ? roomRight >= roomLeft
              ? 1
              : -1
            : Math.random() < 0.5
            ? -1
            : 1;
        const spawnLat = this.pLateral + slot.attackSide * polSpawnCfg.lateralOffset;
        slot.lateral = Math.max(minL, Math.min(maxL, spawnLat));
        slot.holdLaneLat = slot.lateral;
        slot.targetLaneLat = slot.lateral;
        slot.latVel = 0;
        slot.visualYaw = 0;
        slot.lateralNorm = this.track.lateralToNormalized(slot.s, slot.lateral);
        slot.speed = Math.min(tierCatchupCap, Math.max(this.pSpeed, playerBaseSpeed) + tierCatchupBonus);
        slot.height = 0;
        slot.vy = 0;
        slot.airPitch = 0;
        slot.airborne = false;
        slot.rampCooldown = 0;
        slot.jumpingRampIdx = -1;
        slot.sideLockTimer = polSpawnCfg.sideLockMinSec + Math.random() * polSpawnCfg.sideLockSpanSec;
        slot.laneReactionTimer = 0;
        slot.laneCrossCooldown = polSpawnCfg.laneCrossCooldownSec;
        slot.pendingPlayerSide = 0;
        slot.laneAdjustCooldown =
          wantedStars < polLaneCfg.crossMedianMinStars
            ? polSpawnCfg.laneAdjustLowStarsSec
            : polSpawnCfg.laneAdjustHighStarsSec;
        slot.telegraphTimer = 0;
        slot.attackTimer = 0;
        slot.ramCooldown = 0;
        slot.contactHitCooldown = 0;
        slot.trafficCalloutCooldown = 0;
        slot.stunTimer = 0;
        slot.evadeProgressTimer = 0;
        slot.obstacleDelayTimer = 0;
        slot.mesh.visible = true;
        slot.blobShadow.visible = true;
        this.policeSpawnTimer = polSpawnCfg.delayMinSec + Math.random() * polSpawnCfg.delaySpanSec;
        if (this.policeCalloutCooldown <= 0) {
          this.callbacks.onCallout(
            policeBand === 3 ? 'PERSEGUIÇÃO INTENSA!' : 'VIATURA NA COLA!',
            'warn'
          );
          this.policeCalloutCooldown = polSpawnCfg.calloutCooldownSec;
        }
      }
    }

    const POLICE_SOLID_HALF_L = POLICE_BALANCE.collider.solidHalfLength;
    const POLICE_SOLID_HALF_W = POLICE_BALANCE.collider.solidHalfWidth;
    let nearestPoliceDist = 999;

    for (let i = 0; i < this.police.length; i++) {
      const p = this.police[i];
      if (!p.active) continue;
      if (p.ramCooldown > 0) p.ramCooldown = Math.max(0, p.ramCooldown - dt);
      if (p.contactHitCooldown > 0) p.contactHitCooldown = Math.max(0, p.contactHitCooldown - dt);
      if (p.trafficCalloutCooldown > 0) p.trafficCalloutCooldown = Math.max(0, p.trafficCalloutCooldown - dt);
      if (p.rampCooldown > 0) p.rampCooldown = Math.max(0, p.rampCooldown - dt);
      if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - dt);
      if (p.obstacleDelayTimer > 0) p.obstacleDelayTimer = Math.max(0, p.obstacleDelayTimer - dt);
      if (p.sideLockTimer > 0) p.sideLockTimer = Math.max(0, p.sideLockTimer - dt);
      if (p.laneCrossCooldown > 0) p.laneCrossCooldown = Math.max(0, p.laneCrossCooldown - dt);
      if (p.laneAdjustCooldown > 0) p.laneAdjustCooldown = Math.max(0, p.laneAdjustCooldown - dt);

      const pPolRoadHalfW = this.track.getRoadHalfWidthAt(p.s);
      const pPolMedianHalfW = this.track.getMedianHalfWidthAt(p.s);
      const pPolCarriageCenter = (pPolRoadHalfW + pPolMedianHalfW) * 0.5;
      const roadOuterLimit = Math.max(polLaneCfg.roadOuterMin, pPolRoadHalfW - polLaneCfg.roadOuterMargin);
      const medianSafeMargin = Math.min(
        roadOuterLimit - polLaneCfg.medianOuterGap,
        pPolMedianHalfW + polLaneCfg.medianSafeMarginOffset
      );
      const centerDeadZone = Math.max(polLaneCfg.centerDeadZoneMin, pPolMedianHalfW);
      const firmSideMargin = Math.max(
        polLaneCfg.firmSideMarginMin,
        pPolMedianHalfW + polLaneCfg.firmSideMarginMedianOffset
      );

      // Continuous track lateral space: keep p.lateral directly in meters without normalized jumps
      const playerSide: 1 | -1 | 0 =
        Math.abs(this.pLateral) <= centerDeadZone ? 0 : this.pLateral > 0 ? 1 : -1;

      // Wrap-safe track delta: deltaS > 0 means player is ahead of police; relS = -deltaS (< 0 behind player)
      const pWrappedPre = this.track.wrapS(p.s);
      const deltaS = this.signedTrackDelta(wrappedPlayerS, pWrappedPre);
      const relS = -deltaS;
      const absDist = Math.abs(deltaS);
      if (absDist < nearestPoliceDist) nearestPoliceDist = absDist;

      // Star-gated carriageway commitment & delayed cross-median reaction (3★–5★ only)
      const starReactionSec = getPoliceStarReactionSec(wantedStars);

      if (playerCalmMode || p.state === 'evaded') {
        p.targetSide = p.committedSide;
        p.laneReactionTimer = 0;
        p.pendingPlayerSide = 0;
      } else if (wantedStars < polLaneCfg.crossMedianMinStars) {
        // 1★–2★: NEVER cross center/median to chase into the opposite side
        p.targetSide = p.committedSide;
        p.laneReactionTimer = 0;
        p.pendingPlayerSide = 0;
      } else {
        // 3★–5★: may cross center/median, strictly respecting reaction delay + cross cooldown
        if (playerSide === 0) {
          // Player is on the center axis/median: side undefined, hold steady on current targetSide
          p.laneReactionTimer = Math.max(
            0,
            p.laneReactionTimer - dt * polLaneCfg.centerDeadZoneReactionDecayMult
          );
        } else if (playerSide === p.targetSide) {
          p.laneReactionTimer = 0;
          p.pendingPlayerSide = 0;
        } else if (p.laneCrossCooldown <= 0) {
          if (p.pendingPlayerSide === playerSide) {
            p.laneReactionTimer += dt;
          } else {
            p.pendingPlayerSide = playerSide;
            p.laneReactionTimer = dt;
          }
          if (p.laneReactionTimer >= starReactionSec) {
            p.targetSide = playerSide;
            p.laneReactionTimer = 0;
            p.pendingPlayerSide = 0;
            p.laneCrossCooldown =
              polLaneCfg.laneCrossCooldownMinSec + Math.random() * polLaneCfg.laneCrossCooldownSpanSec;
            const newSideMin = p.targetSide > 0 ? medianSafeMargin : -roadOuterLimit;
            const newSideMax = p.targetSide > 0 ? roadOuterLimit : -medianSafeMargin;
            p.attackSide = pickLockedAttackSide(p, newSideMin, newSideMax);
            p.sideLockTimer = Math.max(
              p.sideLockTimer,
              polLaneCfg.sideLockMinSec + Math.random() * polLaneCfg.sideLockSpanSec
            );
            p.targetLaneLat = Math.max(
              newSideMin,
              Math.min(newSideMax, this.pLateral + p.attackSide * tierFlankGap)
            );
            p.laneAdjustCooldown = starReactionSec;
            if (p.state === 'attacking' && p.attackPhase !== 'recover') {
              p.state = 'chasing';
              p.attackPhase = 'none';
              p.telegraphTimer = 0;
            }
          }
        } else {
          // Still on laneCrossCooldown: stay committed to current side
          p.laneReactionTimer = 0;
          p.pendingPlayerSide = 0;
        }
      }

      // Carriageway bounds for desired lateral target (based on targetSide)
      const sideMinLat = p.targetSide > 0 ? medianSafeMargin : -roadOuterLimit;
      const sideMaxLat = p.targetSide > 0 ? roadOuterLimit : -medianSafeMargin;

      // Continuous physical clamp for p.lateral (never flips sign in one frame)
      let physMinLat = -roadOuterLimit;
      let physMaxLat = roadOuterLimit;
      if (wantedStars < polLaneCfg.crossMedianMinStars || playerCalmMode || p.state === 'evaded') {
        if (p.committedSide > 0 && p.lateral >= medianSafeMargin - polLaneCfg.physClampEdgeTolerance) {
          physMinLat = medianSafeMargin;
        } else if (
          p.committedSide < 0 &&
          p.lateral <= -(medianSafeMargin - polLaneCfg.physClampEdgeTolerance)
        ) {
          physMaxLat = -medianSafeMargin;
        }
      }

      const crossingMedian = p.committedSide !== p.targetSide;
      const playerOnOppositeSide = playerSide !== 0 && playerSide !== p.committedSide;

      let targetSpeed = this.pSpeed;
      let desiredLat = p.lateral;
      let latResponsiveness: number = polLatCfg.defaultResp;
      let maxLatSpeed = polLatCfg.defaultMaxSpeedBase + aggressiveness * polLatCfg.defaultMaxSpeedAggr;
      let maxLatAccel = polLatCfg.defaultMaxAccelBase + aggressiveness * polLatCfg.defaultMaxAccelAggr;

      // Real evasion check (high-speed nitro/distance escape OR 1★–2★ contramão escape)
      if (!playerCalmMode && (p.state === 'chasing' || p.state === 'attacking')) {
        const highSpeedEscape =
          policeBand === 3
            ? this.pSpeed >= playerBaseSpeed * bandCfg.escapeSpeedMult &&
              (this.recentSuperNitroTimer > 0 ||
                (this.pTurboActive && this.pNitroMode === 'blue') ||
                p.obstacleDelayTimer > 0 ||
                (this.recentNitroTimer > 0 && deltaS > bandCfg.escapeRecentNitroDeltaS))
            : policeBand === 2
            ? this.pSpeed >= playerBaseSpeed * bandCfg.escapeSpeedMult &&
              (this.pTurboActive || this.recentNitroTimer > 0 || p.obstacleDelayTimer > 0)
            : this.pSpeed >= playerBaseSpeed * bandCfg.escapeSpeedMult &&
              (this.pTurboActive ||
                this.recentNitroTimer > 0 ||
                p.obstacleDelayTimer > 0 ||
                (this.pWanted < RACE_PRESSURE_BALANCE.wantedMinChase &&
                  deltaS > bandCfg.escapeUnwantedDeltaS));

        const distanceEvade = deltaS > evadeDistThreshold && highSpeedEscape;
        const contramaoEvade =
          wantedStars < polLaneCfg.crossMedianMinStars &&
          playerOnOppositeSide &&
          this.pSpeed >= playerBaseSpeed * polEvadeCfg.contramaoMinSpeedMult &&
          deltaS > polEvadeCfg.contramaoMinDeltaS;

        if (distanceEvade || contramaoEvade) {
          p.evadeProgressTimer += dt * (distanceEvade ? 1.0 : polEvadeCfg.contramaoProgressRateMult);
          if (p.evadeProgressTimer >= evadeHoldSec) {
            p.state = 'evaded';
            p.attackPhase = 'none';
            p.telegraphTimer = 0;
            p.evadeProgressTimer = 0;
            p.laneReactionTimer = 0;
            p.laneCrossCooldown = 0;
            p.sideLockTimer = 0;
            p.pendingPlayerSide = 0;
            p.laneAdjustCooldown = 0;
            this.pScore += polEvadeCfg.scoreBonus;

            // Reduce pWanted by evadeWantedDrop (snap to 0 if < wantedMinChase), reset policeHits and decay delay
            this.pWanted = Math.max(0, this.pWanted - polEvadeCfg.evadeWantedDrop);
            if (this.pWanted < RACE_PRESSURE_BALANCE.wantedMinChase) {
              this.pWanted = 0;
            }
            this.policeHits = 0;
            this.policeHitResetTimer = 0;
            this.pWantedDecayDelay = 0;

            // Moderate respawn cooldown (5.5s..6.5s) before cruiser can reappear if pWanted >= wantedMinChase
            const evadeCooldown =
              polEvadeCfg.respawnCooldownMinSec + Math.random() * polEvadeCfg.respawnCooldownSpanSec;
            this.policeEvadeCooldown = Math.max(this.policeEvadeCooldown, evadeCooldown);
            this.policeSpawnTimer = Math.max(this.policeSpawnTimer, evadeCooldown);

            // Cancel any active helicopter lock and grant a shorter breather (4.5s..5.5s) after evasion
            this.heliSpotMode = 'searching';
            this.heliTargetKind = 'none';
            this.heliTargetRivalIdx = -1;
            this.heliSpotTimer = heliSpotCfg.breatherMinSec + Math.random() * heliSpotCfg.breatherSpanSec;

            this.callbacks.onCallout('DESPISTOU!', 'cyan');
            this.policeCalloutCooldown = polEvadeCfg.calloutCooldownSec;
            this.callbacks.onHudUpdate(this.getSnapshot());
          }
        } else if (p.evadeProgressTimer > 0) {
          if (wantedStars < polLaneCfg.crossMedianMinStars && playerSide === p.committedSide) {
            // Player returned to the cruiser's side before finishing contramão evade: interrupt cleanly
            p.evadeProgressTimer = 0;
          } else {
            const decayMult =
              this.pSpeed < playerBaseSpeed * polEvadeCfg.decayFastSpeedMult ||
              deltaS < evadeDistThreshold * polEvadeCfg.decayFastDistMult
                ? polEvadeCfg.decayFastRate
                : polEvadeCfg.decayNormalRate;
            p.evadeProgressTimer = Math.max(0, p.evadeProgressTimer - dt * decayMult);
          }
        }
      }

      if (p.stunTimer > 0) {
        // Recently collided with traffic or a rival: slowed & disoriented, stays in 'chasing' so player must capitalize to evade
        targetSpeed = Math.max(polPursuitCfg.stunMinSpeed, this.pSpeed - polPursuitCfg.stunSpeedOffset);
        desiredLat = p.lateral;
        latResponsiveness = polLatCfg.stunResp;
        maxLatSpeed = polLatCfg.stunMaxSpeed;
        maxLatAccel = polLatCfg.stunMaxAccel;
      } else if (playerCalmMode) {
        // Calm containment mode during player crash/flash/respawn: hold own lane, keep safe distance, no attackSide flip
        p.attackPhase = 'none';
        p.telegraphTimer = 0;
        p.evadeProgressTimer = 0;
        const calmMin = p.committedSide > 0 ? medianSafeMargin : -roadOuterLimit;
        const calmMax = p.committedSide > 0 ? roadOuterLimit : -medianSafeMargin;
        desiredLat = Math.max(calmMin, Math.min(calmMax, p.holdLaneLat));
        if (p.state === 'evaded') {
          // Keep retreating smoothly behind player after takedown or evasion
          targetSpeed = Math.max(
            polPursuitCfg.calmEvadedMinSpeed,
            Math.min(polPursuitCfg.calmEvadedMaxSpeed, this.pSpeed - polPursuitCfg.calmEvadedSpeedOffset)
          );
        } else {
          targetSpeed =
            relS > polPursuitCfg.calmNearRelS
              ? Math.max(
                  polPursuitCfg.calmNearMinSpeed,
                  Math.min(p.speed, this.pSpeed - polPursuitCfg.calmNearSpeedOffset)
                )
              : Math.max(
                  polPursuitCfg.calmFarMinSpeed,
                  Math.min(polPursuitCfg.calmFarMaxSpeed, this.pSpeed - polPursuitCfg.calmFarSpeedOffset)
                );
        }
        latResponsiveness = polLatCfg.calmResp;
        maxLatSpeed = polLatCfg.calmMaxSpeed;
        maxLatAccel = polLatCfg.calmMaxAccel;
        if (p.state === 'attacking') {
          p.state = 'chasing';
        }
        if (
          p.state === 'evaded' &&
          (deltaS > polPursuitCfg.evadedDespawnDist || deltaS < -polPursuitCfg.evadedDespawnDist)
        ) {
          this.deactivatePoliceAgent(p);
          continue;
        }
      } else if (p.state === 'chasing') {
        // Persistent rubber-banding scaled by policeAggression: always recovers into pursuit zone at normal player speed
        if (relS > polPursuitCfg.overshootRelS) {
          // Overshot ahead of player: ease smoothly back into flank position instead of despawning
          const overshootBrake = Math.min(
            polPursuitCfg.overshootBrakeMax,
            polPursuitCfg.overshootBrakeBase +
              (relS - polPursuitCfg.overshootRelS) * polPursuitCfg.overshootBrakeSlope
          );
          targetSpeed = Math.max(polPursuitCfg.overshootMinSpeed, this.pSpeed - overshootBrake);
        } else {
          const distGap = Math.max(0, deltaS);
          const distBoost = Math.min(
            polPursuitCfg.distBoostMax,
            Math.max(
              0,
              (distGap - polPursuitCfg.distBoostStartGap) *
                (polPursuitCfg.distBoostBaseSlope + policeAggression * polPursuitCfg.distBoostAggrSlope)
            )
          );
          const strandedBoost =
            deltaS > polPursuitCfg.strandedGap && p.evadeProgressTimer <= polPursuitCfg.strandedEvadeTimerMax
              ? polPursuitCfg.strandedBoost
              : 0;
          const refSpeed = Math.max(this.pSpeed, playerBaseSpeed);
          const rawCatchup = refSpeed + tierCatchupBonus + distBoost + strandedBoost;
          // At normal player speed (no nitro), never let cap drop below playerBaseSpeed + tierCatchupBonus
          const effCap = Math.max(tierCatchupCap, playerBaseSpeed + tierCatchupBonus);
          targetSpeed = Math.min(effCap, rawCatchup);
        }

        if (wantedStars < polLaneCfg.crossMedianMinStars && playerOnOppositeSide) {
          // 1★–2★ with player on opposite side: cruise straight & steady on own carriageway (never hug/stuck on median)
          const cruiseInner =
            p.committedSide > 0
              ? medianSafeMargin + polLatCfg.oppositeSideInnerOffset
              : -(roadOuterLimit - polLatCfg.oppositeSideOuterInset);
          const cruiseOuter =
            p.committedSide > 0
              ? roadOuterLimit - polLatCfg.oppositeSideOuterInset
              : -(medianSafeMargin + polLatCfg.oppositeSideInnerOffset);
          const stableMin = Math.min(cruiseInner, cruiseOuter);
          const stableMax = Math.max(cruiseInner, cruiseOuter);
          p.targetLaneLat = Math.max(stableMin, Math.min(stableMax, p.targetLaneLat));
          desiredLat = p.targetLaneLat;
          latResponsiveness = polLatCfg.oppositeSideCruiseResp;
          maxLatSpeed = polLatCfg.oppositeSideCruiseMaxSpeed;
          maxLatAccel = polLatCfg.oppositeSideCruiseMaxAccel;
        } else if (crossingMedian) {
          // 3★–5★ smoothly crossing the center/median into targetSide
          desiredLat = Math.max(
            sideMinLat,
            Math.min(sideMaxLat, p.targetLaneLat)
          );
          latResponsiveness = polLatCfg.crossingMedianRespBase + aggressiveness * polLatCfg.crossingMedianRespAggr;
          maxLatSpeed =
            polLatCfg.crossingMedianMaxSpeedBase + aggressiveness * polLatCfg.crossingMedianMaxSpeedAggr;
          maxLatAccel =
            polLatCfg.crossingMedianMaxAccelBase + aggressiveness * polLatCfg.crossingMedianMaxAccelAggr;
        } else {
          // Same carriageway pursuit: update targetLaneLat only on reaction cadence (never mirror every frame)
          if (playerSide === p.committedSide && p.laneAdjustCooldown <= 0) {
            if (p.sideLockTimer <= 0) {
              p.attackSide = pickLockedAttackSide(p, sideMinLat, sideMaxLat);
              p.sideLockTimer = polLaneCfg.sideLockMinSec + Math.random() * polLaneCfg.sideLockSpanSec;
            }
            const canAdjustLane =
              wantedStars >= polLaneCfg.crossMedianMinStars ||
              p.ramCooldown <= polLaneCfg.lowStarsRamAdjustThresholdSec;
            if (canAdjustLane) {
              p.targetLaneLat = Math.max(
                sideMinLat,
                Math.min(sideMaxLat, this.pLateral + p.attackSide * tierFlankGap)
              );
              p.laneAdjustCooldown =
                wantedStars < polLaneCfg.crossMedianMinStars
                  ? polLaneCfg.lowStarsLaneAdjustMinSec +
                    Math.random() * polLaneCfg.lowStarsLaneAdjustSpanSec
                  : starReactionSec;
            }
          }
          desiredLat = Math.max(sideMinLat, Math.min(sideMaxLat, p.targetLaneLat));
          latResponsiveness =
            wantedStars < polLaneCfg.crossMedianMinStars
              ? polLatCfg.sameSideLowStarsResp
              : polLatCfg.sameSideHighStarsRespBase + aggressiveness * polLatCfg.sameSideHighStarsRespAggr;
          maxLatSpeed =
            wantedStars < polLaneCfg.crossMedianMinStars
              ? polLatCfg.sameSideLowStarsMaxSpeedBase + aggressiveness * polLatCfg.sameSideLowStarsMaxSpeedAggr
              : polLatCfg.sameSideHighStarsMaxSpeedBase + aggressiveness * polLatCfg.sameSideHighStarsMaxSpeedAggr;
          maxLatAccel =
            wantedStars < polLaneCfg.crossMedianMinStars
              ? polLatCfg.sameSideLowStarsMaxAccel
              : polLatCfg.sameSideHighStarsMaxAccelBase + aggressiveness * polLatCfg.sameSideHighStarsMaxAccelAggr;
        }

        p.holdLaneLat = p.lateral;

        if (
          !crossingMedian &&
          playerSide === p.committedSide &&
          relS >= polPursuitCfg.attackTriggerRelSMin &&
          relS <= polPursuitCfg.attackTriggerRelSMax &&
          p.ramCooldown <= 0
        ) {
          p.state = 'attacking';
          p.attackPhase = 'telegraph';
          p.telegraphTimer = tierTelegraphSec;
          p.attackTimer =
            polPursuitCfg.attackTimerBaseSec + aggressiveness * polPursuitCfg.attackTimerAggrSec;
          // Lock attackSide for the entire attack & recovery (only re-evaluate if sideLockTimer expired)
          if (p.sideLockTimer <= 0) {
            p.attackSide = pickLockedAttackSide(p, sideMinLat, sideMaxLat);
          }
          p.sideLockTimer = Math.max(
            p.sideLockTimer,
            polSpawnCfg.sideLockMinSec + Math.random() * polSpawnCfg.sideLockSpanSec
          );
          p.targetLaneLat = Math.max(
            sideMinLat,
            Math.min(sideMaxLat, this.pLateral + p.attackSide * (tierFlankGap - polPursuitCfg.telegraphFlankInset))
          );
        }
      } else if (p.state === 'attacking') {
        if (wantedStars < polLaneCfg.crossMedianMinStars && playerOnOppositeSide) {
          // Player escaped to contramão at 1★–2★: abort attack cleanly without crossing center
          p.state = 'chasing';
          p.attackPhase = 'none';
          p.telegraphTimer = 0;
          desiredLat = Math.max(sideMinLat, Math.min(sideMaxLat, p.targetLaneLat));
        } else if (p.attackPhase === 'telegraph') {
          // Clear warning alignment alongside player with attackSide strictly locked
          p.telegraphTimer -= dt;
          const catchAdj = Math.max(
            polPursuitCfg.telegraphCatchAdjMin,
            Math.min(polPursuitCfg.telegraphCatchAdjMax, -relS * polPursuitCfg.telegraphCatchAdjSlope)
          );
          targetSpeed = Math.min(tierCatchupCap, Math.max(polPursuitCfg.telegraphMinSpeed, this.pSpeed + catchAdj));
          if (playerSide === p.committedSide) {
            p.targetLaneLat = Math.max(
              sideMinLat,
              Math.min(sideMaxLat, this.pLateral + p.attackSide * (tierFlankGap - polPursuitCfg.telegraphFlankInset))
            );
          }
          desiredLat = Math.max(sideMinLat, Math.min(sideMaxLat, p.targetLaneLat));
          latResponsiveness = polLatCfg.telegraphResp;
          maxLatSpeed = polLatCfg.telegraphMaxSpeed;
          maxLatAccel = polLatCfg.telegraphMaxAccel;
          if (p.telegraphTimer <= 0) {
            p.attackPhase = 'lunge';
          }
        } else if (p.attackPhase === 'lunge') {
          p.attackTimer -= dt;
          if (relS <= polPursuitCfg.lungeBehindRelSMax) {
            // Smooth, damped lateral lunge keeping attackSide locked (if player cuts across, stay committed)
            targetSpeed = Math.min(
              tierCatchupCap,
              Math.max(this.pSpeed, playerBaseSpeed) +
                polPursuitCfg.lungeSpeedBonusBase +
                aggressiveness * polPursuitCfg.lungeSpeedBonusAggr
            );
            if (playerSide === p.committedSide) {
              const playerStillOnTargetSide =
                (p.lateral - this.pLateral) * p.attackSide >= polPursuitCfg.lungeTargetSideTolerance;
              if (playerStillOnTargetSide) {
                p.targetLaneLat = Math.max(
                  sideMinLat,
                  Math.min(sideMaxLat, this.pLateral + p.attackSide * polPursuitCfg.lungeTargetGap)
                );
              }
            }
            desiredLat = Math.max(sideMinLat, Math.min(sideMaxLat, p.targetLaneLat));
            latResponsiveness = polLatCfg.lungeBehindRespBase + aggressiveness * polLatCfg.lungeBehindRespAggr;
            maxLatSpeed =
              polLatCfg.lungeBehindMaxSpeedBase + aggressiveness * polLatCfg.lungeBehindMaxSpeedAggr;
            maxLatAccel =
              polLatCfg.lungeBehindMaxAccelBase + aggressiveness * polLatCfg.lungeBehindMaxAccelAggr;
          } else {
            // Slightly ahead: measured lane pressure with room to weave past
            targetSpeed = Math.max(
              polPursuitCfg.lungeAheadMinSpeed,
              this.pSpeed - (polPursuitCfg.lungeAheadBrakeBase - aggressiveness * polPursuitCfg.lungeAheadBrakeAggr)
            );
            if (playerSide === p.committedSide && p.laneAdjustCooldown <= 0) {
              p.targetLaneLat = Math.max(
                sideMinLat,
                Math.min(sideMaxLat, this.pLateral + p.attackSide * polPursuitCfg.lungeAheadTargetGap)
              );
              p.laneAdjustCooldown = polPursuitCfg.lungeAheadLaneAdjustSec;
            }
            desiredLat = Math.max(sideMinLat, Math.min(sideMaxLat, p.targetLaneLat));
            latResponsiveness = polLatCfg.lungeAheadRespBase + aggressiveness * polLatCfg.lungeAheadRespAggr;
            maxLatSpeed =
              polLatCfg.lungeAheadMaxSpeedBase + aggressiveness * polLatCfg.lungeAheadMaxSpeedAggr;
            maxLatAccel =
              polLatCfg.lungeAheadMaxAccelBase + aggressiveness * polLatCfg.lungeAheadMaxAccelAggr;
          }
        } else {
          // 'recover': brief backoff after landing a ram hit so cruiser separates cleanly, keeping attackSide locked
          p.attackTimer -= dt;
          targetSpeed = Math.max(polPursuitCfg.recoverMinSpeed, this.pSpeed - polPursuitCfg.recoverSpeedOffset);
          desiredLat = Math.max(
            sideMinLat,
            Math.min(sideMaxLat, p.targetLaneLat + p.attackSide * polPursuitCfg.recoverLateralOffset)
          );
          latResponsiveness = polLatCfg.recoverResp;
          maxLatSpeed = polLatCfg.recoverMaxSpeed;
          maxLatAccel = polLatCfg.recoverMaxAccel;
          if (p.attackTimer <= 0) {
            p.state = 'chasing';
            p.attackPhase = 'none';
            p.sideLockTimer = Math.max(
              p.sideLockTimer,
              polLaneCfg.sideLockMinSec + Math.random() * polLaneCfg.sideLockSpanSec
            );
          }
        }

        p.holdLaneLat = p.lateral;
        // If lunge finishes or misses, return to 'chasing' with tier-scaled cooldown (DO NOT despawn/evade on a single dodge!)
        if (
          p.state === 'attacking' &&
          p.attackPhase !== 'recover' &&
          (p.attackTimer <= 0 ||
            relS < polPursuitCfg.attackMissRelSMin ||
            relS > polPursuitCfg.attackMissRelSMax)
        ) {
          p.state = 'chasing';
          p.attackPhase = 'none';
          p.telegraphTimer = 0;
          p.ramCooldown = tierAttackIntervalMin + Math.random() * tierAttackIntervalSpan;
          p.sideLockTimer = Math.max(
            p.sideLockTimer,
            polLaneCfg.sideLockMinSec + Math.random() * polLaneCfg.sideLockSpanSec
          );
        }
      } else if (p.state === 'evaded') {
        // Genuinely evaded or pursuit ended: drop back smoothly on own committedSide and exit scene naturally
        p.attackPhase = 'none';
        p.evadeProgressTimer = 0;
        targetSpeed = Math.max(polPursuitCfg.evadedMinSpeed, this.pSpeed - polPursuitCfg.evadedSpeedOffset);
        desiredLat = p.committedSide < 0 ? -pPolCarriageCenter : pPolCarriageCenter;
        latResponsiveness = polLatCfg.evadedResp;
        maxLatSpeed = polLatCfg.evadedMaxSpeed;
        maxLatAccel = polLatCfg.evadedMaxAccel;
        if (deltaS > polPursuitCfg.evadedDespawnDist || deltaS < -polPursuitCfg.evadedDespawnDist) {
          this.deactivatePoliceAgent(p);
          continue;
        }
      }

      // Police <-> Police steering separation & open-gap guarantee on the asphalt (wrap-safe via signedTrackDelta)
      const usableCarriageW = Math.max(polPairCfg.usableCarriageMin, sideMaxLat - sideMinLat);
      const minCenterGap = Math.min(usableCarriageW * polPairCfg.minCenterGapRatio, polPairCfg.minCenterGapMax);
      for (let j = 0; j < this.police.length; j++) {
        if (i === j || !this.police[j].active) continue;
        const other = this.police[j];
        const dsOther = this.signedTrackDelta(pWrappedPre, this.track.wrapS(other.s));
        if (Math.abs(dsOther) < polPairCfg.steerLongDist) {
          const curDiff = desiredLat - other.lateral;
          if (Math.abs(curDiff) < minCenterGap) {
            const sepDir =
              (p.state === 'chasing' || p.state === 'attacking') && p.attackSide !== other.attackSide
                ? p.attackSide
                : Math.abs(p.lateral - other.lateral) > 0.1
                ? Math.sign(p.lateral - other.lateral)
                : i < j
                ? -1
                : 1;
            desiredLat = Math.max(sideMinLat, Math.min(sideMaxLat, other.lateral + sepDir * minCenterGap));
            // If road edge prevents full lateral gap, stagger longitudinally so they never form an impassable wall
            if (
              Math.abs(desiredLat - other.lateral) < minCenterGap - polPairCfg.steerMarginTol &&
              dsOther <= polPairCfg.steerStaggerRelS
            ) {
              targetSpeed = Math.min(
                targetSpeed,
                Math.max(polPairCfg.steerMinSpeed, other.speed - polPairCfg.steerSpeedDrop)
              );
            }
          }
        }
      }

      const prevPolS = p.s;
      const prevPolLat = p.lateral;
      const accelLerpRate =
        p.state === 'chasing'
          ? polPursuitCfg.accelLerpChasingBase + aggressiveness * polPursuitCfg.accelLerpChasingAggr
          : polPursuitCfg.accelLerpOther;
      p.speed += (targetSpeed - p.speed) * Math.min(1, dt * accelLerpRate);
      p.s += p.speed * dt;

      // Continuous acceleration- and speed-limited lateral movement (zero teleport/snapping)
      const airLatMult = p.airborne ? polLatCfg.airLatSpeedMult : 1.0;
      const latDiff = desiredLat - p.lateral;
      const targetPolLatVel = Math.max(
        -maxLatSpeed * airLatMult,
        Math.min(maxLatSpeed * airLatMult, latDiff * latResponsiveness)
      );
      const maxDeltaVel = maxLatAccel * (p.airborne ? polLatCfg.airLatAccelMult : 1.0) * dt;
      const velDiff = targetPolLatVel - p.latVel;
      p.latVel += Math.max(-maxDeltaVel, Math.min(maxDeltaVel, velDiff));
      p.lateral += p.latVel * dt;
      p.lateral = Math.max(physMinLat, Math.min(physMaxLat, p.lateral));
      if ((p.lateral <= physMinLat + 0.001 && p.latVel < 0) || (p.lateral >= physMaxLat - 0.001 && p.latVel > 0)) {
        p.latVel *= polLatCfg.edgeLatVelDamp;
      }

      // Smoothly update committedSide only once cruiser has actually crossed center and settled on targetSide
      if (p.targetSide === 1 && p.lateral >= firmSideMargin) {
        p.committedSide = 1;
      } else if (p.targetSide === -1 && p.lateral <= -firmSideMargin) {
        p.committedSide = -1;
      }

      // Smooth visual yaw aligned continuously to lateral velocity (no sudden frame-to-frame snap)
      const speedForYaw = Math.max(polLatCfg.yawMinSpeed, p.speed);
      const targetVisualYaw = Math.max(
        -polLatCfg.yawMax,
        Math.min(polLatCfg.yawMax, -Math.atan2(p.latVel, speedForYaw) * polLatCfg.yawScale)
      );
      p.visualYaw += (targetVisualYaw - p.visualYaw) * Math.min(1, dt * polLatCfg.yawLerpRate);

      // Shared solid traffic / misaligned ramp-truck collision resolver (prevents clipping + applies stun & callout)
      const resolvePoliceTrafficImpact = (
        obsS: number,
        obsLat: number,
        obsHalfL: number,
        obsHalfW: number
      ): boolean => {
        const curWrapped = this.track.wrapS(p.s);
        const dsObs = this.signedTrackDelta(curWrapped, obsS);
        const absDsObs = Math.abs(dsObs);
        const dlObs = p.lateral - obsLat;
        const absDlObs = Math.abs(dlObs);
        const combinedHalfL = obsHalfL + POLICE_BALANCE.collider.halfLength;
        const combinedHalfW = obsHalfW + POLICE_BALANCE.collider.halfWidth;
        if (absDsObs >= combinedHalfL || absDlObs >= combinedHalfW) return false;

        const penW = combinedHalfW - absDlObs;
        const penL = combinedHalfL - absDsObs;
        const pushLat =
          Math.abs(dlObs) > 0.05 ? Math.sign(dlObs) : p.lateral >= pPolCarriageCenter ? -1 : 1;
        const pushS = dsObs >= 0 ? 1 : -1;

        // Solid physical separation (always enforced so police never clips through vehicles)
        if (penW <= penL * polTrafficCfg.penRatio) {
          p.lateral = Math.max(
            physMinLat,
            Math.min(physMaxLat, obsLat + pushLat * (combinedHalfW + polTrafficCfg.latSepPad))
          );
          if (Math.abs(p.lateral - obsLat) < combinedHalfW - 0.05) {
            p.s += pushS * (penL + polTrafficCfg.lonSepPad);
          }
        } else {
          p.s += pushS * (penL + polTrafficCfg.lonSepPadAlt);
          p.lateral = Math.max(
            physMinLat,
            Math.min(physMaxLat, p.lateral + pushLat * polTrafficCfg.latNudgeAlt)
          );
        }

        if (p.stunTimer <= 0) {
          p.latVel = pushLat * polTrafficCfg.impactLatVel;
          p.targetLaneLat = Math.max(sideMinLat, Math.min(sideMaxLat, p.lateral));
          p.speed = Math.max(polTrafficCfg.minSpeed, p.speed * polTrafficCfg.speedMult);
          if (pushS < 0) {
            p.s -= polTrafficCfg.backPushS;
          }
          if (p.state === 'attacking') p.state = 'chasing';
          p.attackPhase = 'none';
          p.telegraphTimer = 0;
          p.stunTimer = polTrafficCfg.stunSec;
          p.obstacleDelayTimer = polTrafficCfg.obstacleDelaySec;
          p.ramCooldown = Math.max(p.ramCooldown, polTrafficCfg.ramCooldownMinSec);

          // Impact sparks at contact point (reusing tmpSample & tmpVec, zero allocation)
          const impactS = p.s - pushS * (POLICE_BALANCE.collider.halfLength * 0.5);
          const impactLat = (p.lateral + obsLat) * 0.5;
          const impSample = this.track.sample(impactS, this.tmpSample);
          this.tmpVec
            .copy(impSample.pos)
            .addScaledVector(impSample.right, impactLat)
            .addScaledVector(impSample.up, 0.65);
          this.emitSparks(this.tmpVec, 14, 8);

          if (absDist < polTrafficCfg.shakeDist) {
            this.pShake = Math.max(this.pShake, polTrafficCfg.shakeMag);
          }
          if (absDist < polTrafficCfg.audioDist) {
            this.audio.playBounce();
            this.pScore += polTrafficCfg.scoreBonus;
            if (p.trafficCalloutCooldown <= 0) {
              this.callbacks.onCallout('VIATURA COLIDIU NO TRÂNSITO!', 'cyan');
              p.trafficCalloutCooldown = polTrafficCfg.calloutCooldownSec;
            }
          }
        } else {
          p.speed = Math.min(p.speed, polTrafficCfg.stunnedMaxSpeed);
          p.latVel *= polTrafficCfg.stunnedLatVelDamp;
        }
        return true;
      };

      // 1. Police vs Ramp Truck (jump smoothly when approaching aligned from behind; solid traffic crash if misaligned)
      let pWrapped = this.track.wrapS(p.s);
      let polRampFloor = 0;
      let polRampSlopePitch = 0;
      for (let rmIdx = 0; rmIdx < this.track.ramps.length; rmIdx++) {
        const rm = this.track.ramps[rmIdx];
        const dsRm = this.signedTrackDelta(pWrapped, rm.s);
        const dlRm = p.lateral - rm.lateral;
        const absDlRm = Math.abs(dlRm);
        const rampHalfL = rm.length * 0.5;
        const rampHalfW = rm.width * 0.5;
        const alignedHalfW = rm.width * polRampCfg.alignedWidthMult;

        if (p.airborne) {
          // Ignore horizontal collision with the ramp currently being jumped
          if (rmIdx === p.jumpingRampIdx) continue;
          if (Math.abs(dsRm) <= rm.length * polRampCfg.airDeckLengthMult && absDlRm <= alignedHalfW) {
            const u = Math.max(0, Math.min(1, (dsRm + rampHalfL) / rm.length));
            polRampFloor = Math.max(polRampFloor, u * rm.height);
          }
          continue;
        }

        const canUseRamp =
          (p.state === 'chasing' || p.state === 'attacking') &&
          p.rampCooldown <= 0 &&
          p.stunTimer <= 0;
        const u = Math.max(0, Math.min(1, (dsRm + rampHalfL) / rm.length));
        const alignedOnDeck =
          canUseRamp &&
          absDlRm <= alignedHalfW &&
          dsRm >= rm.length * polRampCfg.deckStartMult &&
          dsRm <= rm.length * polRampCfg.deckEndMult &&
          (p.height >= u * rm.height - polRampCfg.deckHeightTol ||
            dsRm <= rm.length * polRampCfg.rearApproachCutMult);

        if (alignedOnDeck) {
          polRampFloor = Math.max(polRampFloor, u * rm.height);
          polRampSlopePitch = Math.atan2(rm.height, rm.length);

          let shouldLaunch = u > polRampCfg.launchU;
          if (!shouldLaunch && p.speed > polRampCfg.launchMinSpeed) {
            const launchS = this.track.wrapS(rm.s + rm.length * polRampCfg.sweepLaunchOffsetMult);
            if (
              this.sweepTrackBox(
                prevPolS,
                p.s,
                prevPolLat,
                p.lateral,
                launchS,
                rm.lateral,
                rm.length * polRampCfg.sweepLaunchHalfLMult,
                alignedHalfW
              )
            ) {
              shouldLaunch = true;
            }
          }

          if (shouldLaunch && p.speed > polRampCfg.launchMinSpeed) {
            p.airborne = true;
            p.height = Math.max(p.height, rm.height * polRampCfg.launchHeightMult);
            p.vy = Math.max(polRampCfg.launchVyMin, p.speed * polRampCfg.launchVySpeedMult);
            p.airPitch = polRampCfg.launchAirPitch;
            p.speed = Math.min(
              tierCatchupCap + polRampCfg.launchCapBonus,
              p.speed + polRampCfg.launchSpeedBonus
            );
            p.rampCooldown = polRampCfg.cooldownSec;
            p.jumpingRampIdx = rmIdx;
          }
        } else {
          // Do not false-crash when approaching the rear ramp entry cleanly aligned from behind
          const approachingRearAligned =
            canUseRamp && absDlRm <= alignedHalfW && dsRm < rm.length * polRampCfg.rearApproachCutMult;
          if (!approachingRearAligned && rmIdx !== p.jumpingRampIdx) {
            if (
              resolvePoliceTrafficImpact(
                rm.s,
                rm.lateral,
                rampHalfL * polRampCfg.misalignedHalfLMult,
                rampHalfW * polRampCfg.misalignedHalfWMult
              )
            ) {
              pWrapped = this.track.wrapS(p.s);
              break;
            }
          }
        }
      }

      // Vertical aerial gravity & smooth landing for PoliceAgent (same 22.0 gravity as player/rivals)
      if (p.airborne) {
        p.vy -= polRampCfg.gravity * dt;
        p.height += p.vy * dt;
        const targetAirPitch = Math.max(
          polRampCfg.airPitchMin,
          Math.min(polRampCfg.airPitchMax, p.vy * polRampCfg.airPitchVyMult)
        );
        p.airPitch += (targetAirPitch - p.airPitch) * Math.min(1, dt * polRampCfg.airPitchLerp);

        if (p.height <= polRampFloor) {
          p.height = polRampFloor;
          p.airborne = false;
          p.vy = 0;
          p.airPitch = 0;
          p.jumpingRampIdx = -1;
          const landSample = this.track.sample(p.s, this.tmpSample);
          this.tmpVec
            .copy(landSample.pos)
            .addScaledVector(landSample.right, p.lateral)
            .addScaledVector(landSample.up, 0.2);
          this.emitSparks(this.tmpVec, 5, 4.5);
        }
      } else {
        p.height += (polRampFloor - p.height) * Math.min(1, dt * polRampCfg.groundHeightLerp);
        if (polRampFloor === 0 && p.height < 0.01) {
          p.height = 0;
        }
        p.airPitch += (polRampSlopePitch - p.airPitch) * Math.min(1, dt * polRampCfg.groundPitchLerp);
      }

      // 2. Police vs Civilian Traffic solid collisions (cars & box trucks using real hitboxes)
      for (const t of this.traffic) {
        if (p.airborne && p.height >= t.height + polTrafficCfg.airborneClearHeightPad) continue;
        if (resolvePoliceTrafficImpact(t.s, t.lateral, t.halfLength, t.halfWidth)) {
          pWrapped = this.track.wrapS(p.s);
          break;
        }
      }

      // Police vs Rival Racers collisions (deflects/slows police and bumps rival)
      if (p.stunTimer <= 0 && (!p.airborne || p.height < polRivalCfg.maxHeight)) {
        for (const r of this.rivals) {
          if (r.height >= polRivalCfg.maxHeight) continue;
          const dsR = Math.abs(this.signedTrackDelta(pWrapped, this.track.wrapS(r.s)));
          const dlR = Math.abs(p.lateral - r.lateral);
          if (dsR < polRivalCfg.hitDistS && dlR < polRivalCfg.hitDistLat) {
            const push = r.lateral >= p.lateral ? 1 : -1;
            const rMin = this.track.getMedianHalfWidthAt(r.s) + rSteerCfg.medianEdgePad;
            const rMax = Math.max(rMin + 1.0, this.track.getRoadHalfWidthAt(r.s) - rSteerCfg.roadOuterPad);
            r.lateral = Math.max(rMin, Math.min(rMax, r.lateral + push * polRivalCfg.rivalPushLat));
            r.lateralNorm = this.track.lateralToNormalized(r.s, r.lateral);
            r.speed *= polRivalCfg.rivalSpeedMult;
            p.lateral = Math.max(physMinLat, Math.min(physMaxLat, p.lateral - push * polRivalCfg.policePushLat));
            p.latVel = -push * polRivalCfg.policeLatVel;
            p.targetLaneLat = Math.max(sideMinLat, Math.min(sideMaxLat, p.lateral));
            p.speed = Math.max(polRivalCfg.policeMinSpeed, p.speed * polRivalCfg.policeSpeedMult);
            p.stunTimer = polRivalCfg.stunSec;
            p.obstacleDelayTimer = polRivalCfg.obstacleDelaySec;
            p.ramCooldown = Math.max(p.ramCooldown, polRivalCfg.ramCooldownMinSec);
            if (p.state === 'attacking') p.state = 'chasing';
            p.attackPhase = 'none';
            p.telegraphTimer = 0;
            this.emitSparks(p.mesh.position, 10, 7);
            if (absDist < polRivalCfg.audioDist) {
              this.audio.playBounce();
              if (this.policeCalloutCooldown <= 0) {
                this.callbacks.onCallout('VIATURA COLIDIU COM RIVAL!', 'cyan');
                this.policeCalloutCooldown = polRivalCfg.calloutCooldownSec;
              }
            }
            break;
          }
        }
      }

      // 3. Solid Player <-> Police Collision (any solid contact = ram + takedown on 3rd hit)
      if (Math.abs(this.pHeight - p.height) < POLICE_BALANCE.collider.maxHeightDiff) {
        const dsPlayer = this.signedTrackDelta(wrappedPlayerS, this.track.wrapS(p.s));
        const absDsPol = Math.abs(dsPlayer);
        const dlPol = this.pLateral - p.lateral;
        const absDlPol = Math.abs(dlPol);

        if (absDsPol < POLICE_SOLID_HALF_L && absDlPol < POLICE_SOLID_HALF_W) {
          const penW = POLICE_SOLID_HALF_W - absDlPol;
          const penL = POLICE_SOLID_HALF_L - absDsPol;

          if (this.pInvuln > 0) {
            // During brief post-crash invulnerability: avoid hit-loops AND prevent cruiser from sticking on top of player
            const sepDir =
              Math.abs(dlPol) > 0.08 ? -Math.sign(dlPol) : p.lateral >= pPolCarriageCenter ? 1 : -1;
            if (penW <= penL) {
              p.lateral = Math.max(
                physMinLat,
                Math.min(physMaxLat, this.pLateral + sepDir * (POLICE_SOLID_HALF_W + polCombatCfg.invulnSepPad))
              );
              p.holdLaneLat = p.lateral;
              p.targetLaneLat = p.lateral;
              p.latVel = 0;
            } else {
              p.s = this.pS - (dsPlayer >= 0 ? 1 : -1) * (POLICE_SOLID_HALF_L + polCombatCfg.invulnSepPad);
            }
          } else {
            // Solid physical resolution (never pass through the police car model)
            const lateralImpact =
              penW <= penL * polCombatCfg.lateralImpactPenRatio ||
              absDlPol > polCombatCfg.lateralImpactAbsDl;
            const pushDir =
              Math.abs(dlPol) > 0.08
                ? Math.sign(dlPol)
                : p.lateral >= pPolCarriageCenter
                ? -1
                : 1;

            if (lateralImpact) {
              // Separate player outside the cruiser's real width, clamped to continuous road/median bounds
              const playerRoadLimit = Math.max(polLaneCfg.roadOuterMin, pPolRoadHalfW - polCombatCfg.playerRoadMargin);
              let nextPlayerLat = p.lateral + pushDir * (POLICE_SOLID_HALF_W + polCombatCfg.solidSepPad);
              nextPlayerLat = Math.max(-playerRoadLimit, Math.min(playerRoadLimit, nextPlayerLat));
              if (medianBound > 0 && !this.track.isMedianGap(this.pS) && Math.abs(nextPlayerLat) < medianBound) {
                nextPlayerLat = nextPlayerLat >= 0 ? medianBound : -medianBound;
              }
              this.pLateral = nextPlayerLat;
              // If player was pinned against wall/median, push cruiser out the remaining distance so models never overlap
              const remainingDl = Math.abs(this.pLateral - p.lateral);
              if (remainingDl < POLICE_SOLID_HALF_W + 0.04) {
                const shortfall = POLICE_SOLID_HALF_W + polCombatCfg.solidSepPad - remainingDl;
                p.lateral = Math.max(physMinLat, Math.min(physMaxLat, p.lateral - pushDir * shortfall));
              }
              p.latVel = -pushDir * polCombatCfg.lateralPoliceLatVel;
              this.pLatVel =
                pushDir *
                Math.max(Math.abs(this.pLatVel) * polCombatCfg.lateralPlayerLatVelKeep, polCombatCfg.lateralPlayerLatVelMin);
            } else {
              // Longitudinal bumper separation + momentum exchange
              const pushS = dsPlayer >= 0 ? 1 : -1;
              this.pS = p.s + pushS * (POLICE_SOLID_HALF_L + polCombatCfg.solidSepPad);
              if (pushS < 0) {
                // Player ran into rear of police car
                this.pSpeed = Math.min(
                  this.pSpeed,
                  Math.max(polCombatCfg.rearHitPlayerMinSpeed, p.speed * polCombatCfg.rearHitPlayerSpeedMult)
                );
                p.speed = Math.max(p.speed, this.pSpeed + polCombatCfg.rearHitPoliceBonus);
              } else {
                // Police car bumped rear of player
                this.pSpeed = Math.max(this.pSpeed, p.speed * polCombatCfg.bumpedPlayerSpeedMult);
                p.speed = Math.min(
                  p.speed,
                  Math.max(polCombatCfg.bumpedPoliceMinSpeed, this.pSpeed * polCombatCfg.bumpedPoliceSpeedMult)
                );
              }
            }

            // Any solid physical contact with an active, non-stunned, grounded police car counts as a ram hit (3rd = takedown)
            if (
              (p.state === 'chasing' || p.state === 'attacking') &&
              p.stunTimer <= 0 &&
              p.height < polCombatCfg.ramMaxPoliceHeight &&
              this.pCrashCalmTimer <= 0 &&
              p.contactHitCooldown <= 0
            ) {
              this.policeHits++;
              this.policeHitResetTimer = polCombatCfg.hitResetTimeSec;
              p.contactHitCooldown = polCombatCfg.contactHitCooldownSec;
              p.evadeProgressTimer = 0;

              if (this.policeHits >= POLICE_BALANCE.hitsToTakedown) {
                // 3rd Contact: Heavy Takedown! Reset wanted to 0, end active pursuit, hit-stop + red flash + real time loss
                this.policeHits = 0;
                this.policeHitResetTimer = 0;
                this.pWanted = 0;
                this.pWantedDecayDelay = 0;
                this.policeEvadeCooldown = Math.max(
                  this.policeEvadeCooldown,
                  polTakedown.respawnCooldownSec
                );
                this.policeSpawnTimer = Math.max(this.policeSpawnTimer, polTakedown.respawnCooldownSec);
                this.pWobbleTimer = 0;
                this.pTurbo = 0;
                this.pNitroMode = 'none';
                this.pTurboActive = false;
                this.nitroBurstTimer = 0;
                this.recentNitroTimer = 0;
                this.recentSuperNitroTimer = 0;

                // Cancel any active helicopter lock and grant a shorter breather (4.5s..5.5s) after takedown
                this.heliSpotMode = 'searching';
                this.heliTargetKind = 'none';
                this.heliTargetRivalIdx = -1;
                this.heliSpotTimer = heliSpotCfg.breatherMinSec + Math.random() * heliSpotCfg.breatherSpanSec;

                // Reposition rider further back in a clear right-carriageway lane
                this.pS = Math.max(0, this.pS - polTakedown.playerBackOffsetS);
                const respWrappedS = this.track.wrapS(this.pS);
                const respCenter = this.track.getCarriagewayCenterAt(this.pS);
                const respRoadHalfW = this.track.getRoadHalfWidthAt(this.pS);
                const respMedHalfW = this.track.getMedianHalfWidthAt(this.pS);
                const respMinL = respMedHalfW + polTakedown.respawnLaneMargin;
                const respMaxL = Math.max(respMinL + 0.5, respRoadHalfW - polTakedown.respawnLaneMargin);
                let bestLat = respCenter;
                let bestClearance = -1;
                for (let c = 0; c < 3; c++) {
                  const candLat = Math.max(
                    respMinL,
                    Math.min(
                      respMaxL,
                      respCenter +
                        (c === 0
                          ? 0
                          : c === 1
                          ? -polTakedown.respawnLaneProbeOffset
                          : polTakedown.respawnLaneProbeOffset)
                    )
                  );
                  let minDist = 999;
                  for (const t of this.traffic) {
                    const dsT = Math.abs(this.signedTrackDelta(respWrappedS, t.s));
                    if (dsT < polTakedown.respawnTrafficCheckDist) {
                      const dLat = Math.abs(candLat - t.lateral);
                      if (dLat < minDist) minDist = dLat;
                    }
                  }
                  if (minDist > bestClearance) {
                    bestClearance = minDist;
                    bestLat = candLat;
                  }
                }

                this.triggerDirectCrash('DERRUBADO!', polTakedown.calmDurationSec, 'takedown', bestLat);
                this.pSpeed = polTakedown.respawnSpeed;
                this.pInvuln = polTakedown.invulnSec;
                this.pHitStopTimer = polTakedown.hitStopSec;
                this.pCrashGlitchTimer = polTakedown.crashGlitchSec;
                this.pCrashRecoveryTimer = polTakedown.crashRecoverySec;
                this.pShake = polTakedown.shake;

                // End active pursuit: all active cruisers retreat smoothly behind player and deactivate
                let polIdx = 0;
                for (const pol of this.police) {
                  if (!pol.active) continue;
                  pol.state = 'evaded';
                  pol.attackPhase = 'none';
                  pol.height = 0;
                  pol.vy = 0;
                  pol.airPitch = 0;
                  pol.airborne = false;
                  pol.rampCooldown = 0;
                  pol.jumpingRampIdx = -1;
                  pol.telegraphTimer = 0;
                  pol.evadeProgressTimer = 0;
                  pol.laneReactionTimer = 0;
                  pol.laneCrossCooldown = 0;
                  pol.sideLockTimer = 0;
                  pol.pendingPlayerSide = 0;
                  pol.laneAdjustCooldown = 0;
                  pol.ramCooldown = polTakedown.retreatRamCooldownSec;
                  pol.contactHitCooldown = polTakedown.retreatContactCooldownSec;
                  pol.latVel = 0;
                  pol.speed = polTakedown.retreatSpeed;
                  // Place safely behind the respawned player so there is zero respawn hit-loop
                  const safeBackDist = polTakedown.retreatBackBase + polIdx * polTakedown.retreatBackStep;
                  if (pol.s > this.pS - safeBackDist || pol.s < this.pS - polTakedown.retreatBackMax) {
                    pol.s = this.pS - safeBackDist;
                  }
                  pol.holdLaneLat = pol.lateral;
                  pol.targetLaneLat = pol.lateral;
                  pol.lateralNorm = this.track.lateralToNormalized(pol.s, pol.lateral);
                  polIdx++;
                }

                // Immediately reflect pWanted = 0 on the HUD
                this.callbacks.onHudUpdate(this.getSnapshot());
                break;
              } else {
                // Contacts 1 & 2: solid lateral push, sparks, screen shake, cancel nitro & zero pTurbo, brief wobble
                this.cancelWheelieOnExternalImpact();
                this.pLatVel = pushDir * (polRamHit.pushLatVelBase + aggressiveness * polRamHit.pushLatVelAggr);
                this.pSpeed *= polRamHit.playerSpeedMult;
                this.pNitroMode = 'none';
                this.pTurboActive = false;
                this.nitroBurstTimer = 0;
                this.pTurbo = 0;
                this.pWobbleTimer = polRamHit.wobbleDurationSec;
                this.pWobbleDir = pushDir;
                this.pShake = Math.max(this.pShake, polRamHit.shake);
                p.ramCooldown = tierAttackIntervalMin + Math.random() * tierAttackIntervalSpan;
                p.sideLockTimer = Math.max(
                  p.sideLockTimer,
                  polLaneCfg.sideLockMinSec + Math.random() * polLaneCfg.sideLockSpanSec
                );
                p.state = 'attacking';
                p.attackPhase = 'recover';
                p.attackTimer = polPursuitCfg.recoverDurationSec;
                p.speed = Math.min(
                  p.speed,
                  Math.max(polRamHit.policeRecoverMinSpeed, this.pSpeed - polRamHit.policeRecoverSpeedOffset)
                );
                this.audio.playGraze();
                this.emitSparks(this.playerRoot.position, 12, 7.5);
                this.callbacks.onCallout(
                  `INVESTIDA! (${this.policeHits}/${POLICE_BALANCE.hitsToTakedown})`,
                  'warn'
                );
                if (navigator.vibrate) navigator.vibrate(25);
              }
            } else {
              // Normal solid body bump (during brief contact cooldown or while cruiser is stunned): physical bounce without extra ram hit
              this.pSpeed *= polCombatCfg.softBump.playerSpeedMult;
              this.pShake = Math.max(this.pShake, polCombatCfg.softBump.shake);
              this.emitSparks(this.playerRoot.position, 6, 5);
              if (this.pBounceCooldown <= 0) {
                this.audio.playBounce();
                this.pBounceCooldown = polCombatCfg.softBump.bounceCooldownSec;
              }
            }
          }
        }
      }

      p.lateralNorm = this.track.lateralToNormalized(p.s, p.lateral);
    }

    // Physical Police <-> Police separation pass (prevents model clipping/stacking on all road widths)
    const POLICE_PAIR_MIN_L = polPairCfg.physMinL;
    const POLICE_PAIR_MIN_W = polPairCfg.physMinW;
    for (let i = 0; i < this.police.length; i++) {
      const a = this.police[i];
      if (!a.active) continue;
      for (let j = i + 1; j < this.police.length; j++) {
        const b = this.police[j];
        if (!b.active) continue;
        const dsPair = this.signedTrackDelta(this.track.wrapS(a.s), this.track.wrapS(b.s));
        const absDs = Math.abs(dsPair);
        const dlPair = a.lateral - b.lateral;
        const absDl = Math.abs(dlPair);
        if (absDs < POLICE_PAIR_MIN_L && absDl < POLICE_PAIR_MIN_W) {
          const roadHalfA = this.track.getRoadHalfWidthAt(a.s);
          const medHalfA = this.track.getMedianHalfWidthAt(a.s);
          const leftA = a.lateral < 0;
          const minA = leftA ? -(roadHalfA - polLaneCfg.roadOuterMargin) : medHalfA + polLaneCfg.medianSafeMarginOffset;
          const maxA = leftA ? -(medHalfA + polLaneCfg.medianSafeMarginOffset) : roadHalfA - polLaneCfg.roadOuterMargin;

          const roadHalfB = this.track.getRoadHalfWidthAt(b.s);
          const medHalfB = this.track.getMedianHalfWidthAt(b.s);
          const leftB = b.lateral < 0;
          const minB = leftB ? -(roadHalfB - polLaneCfg.roadOuterMargin) : medHalfB + polLaneCfg.medianSafeMarginOffset;
          const maxB = leftB ? -(medHalfB + polLaneCfg.medianSafeMarginOffset) : roadHalfB - polLaneCfg.roadOuterMargin;

          const pushLatDir =
            Math.abs(dlPair) > 0.08 ? Math.sign(dlPair) : a.attackSide !== b.attackSide ? a.attackSide : 1;
          const latOverlap = POLICE_PAIR_MIN_W - absDl;
          a.lateral = Math.max(minA, Math.min(maxA, a.lateral + pushLatDir * (latOverlap * 0.5 + polPairCfg.physLatExtra)));
          b.lateral = Math.max(minB, Math.min(maxB, b.lateral - pushLatDir * (latOverlap * 0.5 + polPairCfg.physLatExtra)));

          // If road boundary clamp prevented full lateral separation, stagger longitudinally in s
          if (Math.abs(a.lateral - b.lateral) < POLICE_PAIR_MIN_W - polPairCfg.physLatTol) {
            const lonPush = POLICE_PAIR_MIN_L - absDs + polPairCfg.physLonExtra;
            if (dsPair >= 0) {
              b.s -= lonPush;
              b.speed = Math.min(b.speed, Math.max(polPairCfg.physMinSpeed, a.speed - polPairCfg.physSpeedDrop));
            } else {
              a.s -= lonPush;
              a.speed = Math.min(a.speed, Math.max(polPairCfg.physMinSpeed, b.speed - polPairCfg.physSpeedDrop));
            }
          }

          a.lateralNorm = this.track.lateralToNormalized(a.s, a.lateral);
          b.lateralNorm = this.track.lateralToNormalized(b.s, b.lateral);
        }
      }
    }

    // 10. Helicopter Spotlight Sweep / Target Lock & Parabolic Flares from Helicopter
    // Patrols, sweeps, and fires sporadic flares outside tunnels (including at pWanted === 0), scaling with pWanted & race progress
    const heliPatrolCfg = HELICOPTER_BALANCE.patrol;
    const heliTargetCfg = HELICOPTER_BALANCE.targeting;
    const heliFlareCfg = HELICOPTER_BALANCE.flare;
    const heliPlayerHitCfg = HELICOPTER_BALANCE.playerImpact;
    const heliRivalHitCfg = HELICOPTER_BALANCE.rivalImpact;

    const tunnelInfo = this.track.queryTunnelAt(this.pS, heliPatrolCfg.tunnelQueryLookahead);
    this.playerInTunnel = tunnelInfo.inTunnel;

    const heliOutsideTunnel =
      this.heliGroup !== null &&
      this.heliGroup.visible &&
      this.heliTunnelState === 'pursuing' &&
      pSampleAfter.allowHelicopter &&
      !tunnelInfo.inTunnel &&
      tunnelInfo.distToEntrance > heliPatrolCfg.tunnelMinEntranceDistToFire;

    const heliWantedNorm = getWantedNorm(this.pWanted);
    const heliIntensity = getHelicopterIntensity(heliWantedNorm, raceProgressNorm);

    if (!heliOutsideTunnel) {
      this.heliSpotMode = 'searching';
      this.heliTargetKind = 'none';
      this.heliTargetRivalIdx = -1;
      this.heliSpotTimer = Math.max(this.heliSpotTimer, heliPatrolCfg.tunnelBlockedTimerMinSec);
    } else if (this.heliSpotMode === 'searching') {
      // Smoothly sweep spotlight across track width scanning for player and nearby rivals
      this.heliSpotSweepPhase += dt * heliSpotCfg.sweepSpeedPlaying;
      const sweepS =
        this.pS +
        Math.max(
          heliSpotCfg.sweepOffsetMin,
          this.heliPatrolOffset * heliSpotCfg.sweepOffsetPatrolMult + heliSpotCfg.sweepOffsetBase
        );
      const sweepRoadHalfW = this.track.getRoadHalfWidthAt(sweepS);
      const sweepLat =
        Math.sin(this.heliSpotSweepPhase) * (sweepRoadHalfW * heliSpotCfg.sweepWidthRoadHalfMultPlaying);
      this.heliSpotGroundS += (sweepS - this.heliSpotGroundS) * Math.min(1, dt * heliSpotCfg.sweepGroundLerpPlaying);
      this.heliSpotGroundLat +=
        (sweepLat - this.heliSpotGroundLat) * Math.min(1, dt * heliSpotCfg.sweepGroundLerpPlaying);

      this.heliSpotTimer -= dt;
      if (this.heliSpotTimer <= 0 && this.pSpeed > heliSpotCfg.minPlayerSpeedToFire) {
        let hasFreeFlareSlot = false;
        for (let fi = 0; fi < this.flares.length; fi++) {
          if (!this.flares[fi].active) {
            hasFreeFlareSlot = true;
            break;
          }
        }
        if (!hasFreeFlareSlot) {
          // Pool of 6 flares is full: reschedule check without allocating or cutting active flares
          this.heliSpotTimer = heliSpotCfg.poolFullRetrySec;
        } else {
          // Choose target: player probability scales from 0.45 (early race, wanted=0) to 0.90 (late race, high wanted)
          const playerTargetChance = getHelicopterPlayerTargetChance(heliWantedNorm, raceProgressNorm);
          let chosenRivalIdx = -1;
          let eligibleCount = 0;
          for (let ri = 0; ri < this.rivals.length; ri++) {
            const r = this.rivals[ri];
            const rRel = r.s - this.pS;
            if (rRel > heliTargetCfg.eligibleRivalRelSMin && rRel < heliTargetCfg.eligibleRivalRelSMax) {
              const rSeg = this.track.getSegmentAt(this.track.wrapS(r.s));
              if (rSeg.allowHelicopter && !rSeg.hasTunnel && rSeg.edgeType !== 'tunnel_wall') {
                eligibleCount++;
                if (Math.random() < 1 / eligibleCount) {
                  chosenRivalIdx = ri;
                }
              }
            }
          }

          if (chosenRivalIdx >= 0 && Math.random() >= playerTargetChance) {
            this.heliTargetKind = 'rival';
            this.heliTargetRivalIdx = chosenRivalIdx;
          } else {
            this.heliTargetKind = 'player';
            this.heliTargetRivalIdx = -1;
          }
          this.heliSpotMode = 'locking';
          this.heliLockDuration =
            heliSpotCfg.lockDurationMinSec + Math.random() * heliSpotCfg.lockDurationSpanSec;
          this.heliSpotTimer = this.heliLockDuration;
        }
      }
    } else {
      // 'locking': track chosen target tightly before launching flare from helicopter
      let trackS = this.pS;
      let trackLat = this.pLateral;
      if (
        this.heliTargetKind === 'rival' &&
        this.heliTargetRivalIdx >= 0 &&
        this.heliTargetRivalIdx < this.rivals.length
      ) {
        const tr = this.rivals[this.heliTargetRivalIdx];
        if (Math.abs(tr.s - this.pS) < heliTargetCfg.lockedRivalMaxDist) {
          trackS = tr.s;
          trackLat = tr.lateral;
        } else {
          this.heliTargetKind = 'player';
          this.heliTargetRivalIdx = -1;
        }
      }
      this.heliSpotGroundS += (trackS - this.heliSpotGroundS) * Math.min(1, dt * heliSpotCfg.lockTrackLerpRate);
      this.heliSpotGroundLat +=
        (trackLat - this.heliSpotGroundLat) * Math.min(1, dt * heliSpotCfg.lockTrackLerpRate);

      this.heliSpotTimer -= dt;
      if (this.heliSpotTimer <= 0) {
        const launchResult = this.launchHelicopterFlare();
        this.heliSpotMode = 'searching';
        this.heliTargetKind = 'none';
        this.heliTargetRivalIdx = -1;
        if (launchResult === 'pool_full') {
          this.heliSpotTimer = heliSpotCfg.poolFullRetrySec;
        } else {
          // Scale flare interval smoothly from ~6.0s (heliIntensity=0) down to ~2.3s (heliIntensity=1), ±10%, floor 2.0s
          const baseInterval =
            heliSpotCfg.fireIntervalBaseSec - heliIntensity * heliSpotCfg.fireIntervalIntensityDropSec;
          const jitteredInterval =
            baseInterval *
            (heliSpotCfg.fireIntervalJitterMin + Math.random() * heliSpotCfg.fireIntervalJitterSpan);
          this.heliSpotTimer = Math.max(heliSpotCfg.fireIntervalMinSec, jitteredInterval);
        }
      }
    }

    // Update active parabolic & grounded flares
    const FLARE_GRAVITY = heliFlareCfg.gravity;
    for (const fl of this.flares) {
      if (!fl.active) continue;
      fl.life -= dt;
      if (fl.life <= 0) {
        fl.active = false;
        fl.inFlight = false;
        fl.mesh.visible = false;
        fl.warningMarker.visible = false;
        continue;
      }

      if (fl.inFlight) {
        fl.flightTime += dt;
        const u = Math.min(1, fl.flightTime / Math.max(0.05, fl.flightDuration));
        fl.worldPos.lerpVectors(fl.startPos, fl.targetPos, u);
        // Smooth gravity arc above the chord from helicopter to predicted asphalt impact point
        const arcOffset = 0.5 * FLARE_GRAVITY * fl.flightTime * Math.max(0, fl.flightDuration - fl.flightTime);
        fl.worldPos.y += arcOffset;
        fl.y = Math.max(0, fl.worldPos.y - fl.targetPos.y);

        fl.smokeTimer -= dt;
        if (fl.smokeTimer <= 0) {
          fl.smokeTimer = heliFlareCfg.smokeIntervalFlightSec;
          this.emitFlareSmoke(fl.worldPos, 0.12);
        }

        if (u >= 1) {
          fl.inFlight = false;
          fl.s = this.track.wrapS(fl.targetS);
          fl.lateral = fl.targetLat;
          fl.y = 0;
          fl.worldPos.copy(fl.targetPos);
          fl.warningMarker.visible = false;
          fl.ring.visible = true;
          this.emitSparks(fl.targetPos, 5, 4);
        }
      } else {
        // Burn on asphalt with rising smoke trail
        fl.smokeTimer -= dt;
        if (fl.smokeTimer <= 0) {
          fl.smokeTimer = heliFlareCfg.smokeIntervalGroundSec;
          this.emitFlareSmoke(fl.worldPos, 0.62);
        }
      }

      const flWrappedS = this.track.wrapS(fl.targetS);
      if (!fl.inFlight && this.signedTrackDelta(flWrappedS, wrappedS) < heliFlareCfg.despawnBehindDist) {
        fl.active = false;
        fl.inFlight = false;
        fl.mesh.visible = false;
        fl.warningMarker.visible = false;
        continue;
      }

      // Impact detection (grounded or right at touchdown)
      const nearGround =
        !fl.inFlight ||
        (fl.flightTime / fl.flightDuration > heliFlareCfg.touchdownFlightFrac &&
          fl.y < heliFlareCfg.touchdownMaxHeight);
      if (nearGround) {
        // 1. Player impact (-35% nitro, cancel active nitro, +11 wanted scaled by race progress, brief jolt/slowdown, cooldown)
        if (this.pHeight < heliPlayerHitCfg.maxHeight && this.pInvuln <= 0 && this.pFlareCooldown <= 0) {
          const ds = Math.abs(this.signedTrackDelta(wrappedS, flWrappedS));
          const dl = Math.abs(this.pLateral - fl.targetLat);
          if (ds < heliPlayerHitCfg.hitHalfS && dl < heliPlayerHitCfg.hitHalfLat) {
            fl.active = false;
            fl.inFlight = false;
            fl.mesh.visible = false;
            fl.warningMarker.visible = false;
            this.cancelWheelieOnExternalImpact();
            this.pNitroMode = 'none';
            this.pTurboActive = false;
            this.nitroBurstTimer = 0;
            this.pTurbo = Math.max(0, this.pTurbo - heliPlayerHitCfg.turboLoss);
            this.pSpeed *= heliPlayerHitCfg.speedMult;
            this.pShake = Math.max(this.pShake, heliPlayerHitCfg.shake);
            this.addWanted(heliPlayerHitCfg.wantedGain);
            this.pFlareCooldown = heliPlayerHitCfg.cooldownSec;
            this.audio.playGraze();
            this.emitSparks(this.playerRoot.position, 12, 8);
            this.callbacks.onCallout('SINALIZADOR! -35% NITRO', 'warn');
            if (navigator.vibrate) navigator.vibrate(25);
            continue;
          }
        }

        // 2. Rival impact (brief slowdown + cut rival active nitro)
        for (const r of this.rivals) {
          if (r.height >= heliRivalHitCfg.maxHeight || r.flareCooldown > 0) continue;
          const dsR = Math.abs(this.signedTrackDelta(this.track.wrapS(r.s), flWrappedS));
          const dlR = Math.abs(r.lateral - fl.targetLat);
          if (dsR < heliRivalHitCfg.hitHalfS && dlR < heliRivalHitCfg.hitHalfLat) {
            fl.active = false;
            fl.inFlight = false;
            fl.mesh.visible = false;
            fl.warningMarker.visible = false;
            r.speed *= heliRivalHitCfg.speedMult;
            r.flareSlowTimer = heliRivalHitCfg.slowDurationSec;
            r.flareCooldown = heliRivalHitCfg.cooldownSec;
            r.turboActive = false;
            r.nitroMode = 'none';
            r.turboTimer = 0;
            r.nitro = Math.max(0, r.nitro - heliRivalHitCfg.nitroLoss);
            this.emitSparks(r.mesh.position, 8, 6);
            break;
          }
        }
      }
    }

    // Keep player's normalized lateral coordinate synced after all collision/bounce adjustments
    this.pLateralNorm = this.track.lateralToNormalized(this.pS, this.pLateral);

    // Smooth per-segment atmosphere transition (FogExp2 & skyTint) when configured
    this.track.updateAtmosphere(dt, this.pS, this.scene);

    // Continuous timeOfDay progression across laps (fixed sunset on Track 1, sunset -> dusk -> neon_night on Track 2)
    this.applyTimeOfDay(this.pS / Math.max(1, this.track.totalLength));

    // 11. Race Position, Laps, Finish check
    const speedKmh = Math.round(this.pSpeed * 3.6);
    if (speedKmh > this.pTopSpeedKmh) this.pTopSpeedKmh = speedKmh;
    this.pScore += Math.round(this.pSpeed * dt * 0.5);

    let aheadCount = 0;
    for (const r of this.rivals) {
      if (r.s > this.pS) aheadCount++;
    }
    this.pPos = 1 + aheadCount;

    const totalLaps = this.track.laps;
    const currentLap = Math.floor(this.pS / this.track.totalLength) + 1;
    if (currentLap > this.pLastLapAnnounced && currentLap <= totalLaps) {
      this.pLastLapAnnounced = currentLap;
      if (currentLap === totalLaps) {
        this.callbacks.onCallout('ÚLTIMA VOLTA!', 'gold');
      } else {
        this.callbacks.onCallout(`VOLTA ${currentLap} / ${totalLaps}`, 'cyan');
      }
    }

    if (this.pS >= this.track.totalLength * totalLaps) {
      this.screen = 'gameover';
      this.resetWheelieState(0);
      this.audio.stopWheelieScrape();
      this.audio.updateContinuous(dt, false, 0, false, false, 0);
      this.callbacks.onScreenChange('gameover');
      this.callbacks.onHudUpdate(this.getSnapshot());
      return;
    }

    // 12. Continuous Engine, Drift, Siren & Helicopter Rotor Audio (with smooth tunnel muffling)
    const targetTunnelMix = tunnelInfo.inTunnel ? 1 : 0;
    this.tunnelAudioMix += (targetTunnelMix - this.tunnelAudioMix) * Math.min(1, dt * 5.0);

    let targetHeliAudio = 0.85;
    if (this.heliTunnelState === 'in_tunnel') {
      targetHeliAudio = 0.08;
    } else if (this.heliTunnelState === 'approaching') {
      const tApp = 1 - Math.max(0, Math.min(1, tunnelInfo.distToEntrance / heliPatrolCfg.visualTunnelLookahead));
      targetHeliAudio = 0.85 - tApp * 0.6;
    } else if (this.heliTunnelState === 'exiting') {
      const tEx = Math.min(1, (heliPatrolCfg.exitDiveDurationSec - this.heliExitTimer) / 0.5);
      targetHeliAudio = 0.15 + tEx * 0.7;
    }
    this.heliAudioLevel += (targetHeliAudio - this.heliAudioLevel) * Math.min(1, dt * 4.5);

    const policeProx = Math.max(0, Math.min(1, 1 - nearestPoliceDist / POLICE_BALANCE.proximity.sirenMaxDist));
    const wheelieScrape =
      WHEELIE_BALANCE.enabled && this.wheelieActive && !this.pAirborne && this.wheelieWarningActive
        ? Math.max(
            0.15,
            Math.min(
              1,
              (this.wheelieAngle - WHEELIE_BALANCE.highZoneWarning) /
                Math.max(0.01, 1.0 - WHEELIE_BALANCE.highZoneWarning)
            )
          )
        : 0;
    this.audio.updateContinuous(
      dt,
      true,
      Math.min(1, this.pSpeed / 76),
      this.pDrifting,
      this.pTurboActive,
      policeProx,
      this.tunnelAudioMix,
      this.heliAudioLevel,
      wheelieScrape
    );

    // 13. Sync 3D transforms & sparks
    this.syncVisuals(dt);
  }

  private triggerDirectCrash(
    label = 'COLISÃO! REINICIANDO NA PISTA',
    calmDuration = 2.2,
    flashSeverity: 'crash' | 'takedown' = 'crash',
    overrideLat?: number
  ): void {
    // Respawn player in center of the right-hand carriageway (or chosen clear lane) at the current point s
    this.pLateral = overrideLat !== undefined ? overrideLat : this.track.getCarriagewayCenterAt(this.pS);
    this.pLateralNorm = this.track.lateralToNormalized(this.pS, this.pLateral);
    this.pLatVel = 0;
    this.pHeight = 0;
    this.pVy = 0;
    this.pAirborne = false;
    this.pTurboActive = false;
    this.pNitroMode = 'none';
    this.nitroBurstTimer = 0;
    this.recentNitroTimer = 0;
    this.recentSuperNitroTimer = 0;
    this.cancelWheelieOnExternalImpact();
    this.pWobbleTimer = 0;
    this.pSpeed = 14;
    this.pInvuln = 1.6;
    this.pCrashCalmTimer = Math.max(this.pCrashCalmTimer, calmDuration);
    this.pShake = Math.max(this.pShake, flashSeverity === 'takedown' ? POLICE_BALANCE.combatAndTakedown.takedown.shake : 0.85);

    // Lock active police cars into calm containment on their current lanes (no lateral teleport chase)
    for (const pol of this.police) {
      if (!pol.active) continue;
      pol.holdLaneLat = pol.lateral;
      pol.targetLaneLat = pol.lateral;
      pol.latVel = 0;
      pol.attackPhase = 'none';
      pol.telegraphTimer = 0;
      pol.evadeProgressTimer = 0;
      pol.laneReactionTimer = 0;
      pol.pendingPlayerSide = 0;
      if (pol.state === 'attacking') {
        pol.state = 'chasing';
      }
    }

    this.audio.playCrash();
    this.callbacks.onCrashFlash(flashSeverity);
    this.callbacks.onCallout(label, flashSeverity === 'takedown' ? 'danger' : 'warn');
    this.emitSparks(this.playerRoot.position, flashSeverity === 'takedown' ? 24 : 16, flashSeverity === 'takedown' ? 11 : 9);
    if (navigator.vibrate) navigator.vibrate(flashSeverity === 'takedown' ? [70, 35, 95] : 45);
  }

  private resetWheelieState(cooldown = 0): void {
    this.wheelieActive = false;
    this.wheelieAngle = 0;
    this.wheelieHoldTime = 0;
    this.wheeliePendingNitro = 0;
    this.wheelieEnteredRamp = false;
    this.wheelieAirStyled = false;
    this.wheelieCooldown = cooldown;
    this.wheelieWarningActive = false;
    this.wheelieGraceTimer = 0;
    this.wheelieFlipGraceTimer = 0;
    this.wheelieOscPhase = 0;
    this.wheelieSparkTimer = 0;
    this.wheelieKickTimer = 0;
    this.wheelieWobbleRoll = 0;
    this.wheelieCamBlend = 0;
    this.wheelieMicroShake = 0;
    this.wheelieHapticCooldown = 0;
    this.wheelieWasWarning = false;
    if (this.playerBikeModel) {
      this.playerBikeModel.scale.set(1, 1, 1);
      this.playerBikeModel.position.set(0, 0, 0);
    }
    this.playerTaillightMat.color.setHex(0xff2233);
    this.playerTaillightPool.scale.set(2.0, 1, 2.8);
    this.audio.stopWheelieScrape();
  }

  private cancelWheelieOnExternalImpact(): void {
    if (!WHEELIE_BALANCE.enabled || (!this.wheelieActive && this.wheelieAngle <= 0)) return;
    const aboveSweetSpot = this.wheelieActive && this.wheelieAngle >= WHEELIE_BALANCE.sweetSpotMin;
    if (aboveSweetSpot) {
      this.pNitroMode = 'none';
      this.pTurboActive = false;
      this.nitroBurstTimer = 0;
      if (WHEELIE_BALANCE.loseExistingNitroOnFail) {
        this.pTurbo = 0;
      }
    }
    this.resetWheelieState(aboveSweetSpot ? WHEELIE_BALANCE.crashCooldownSec : 0);
  }

  private triggerWheelieFail(): void {
    // Self-inflicted wheelie crash ("VIROU NO GRAU!"): loses pending & existing nitro, brief delay/glitch/invuln,
    // while keeping pWanted and policeHits 100% UNCHANGED.
    this.resetWheelieState(WHEELIE_BALANCE.crashCooldownSec);
    this.pNitroMode = 'none';
    this.pTurboActive = false;
    this.nitroBurstTimer = 0;
    this.recentNitroTimer = 0;
    this.recentSuperNitroTimer = 0;
    if (WHEELIE_BALANCE.loseExistingNitroOnFail) {
      this.pTurbo = 0;
    }
    this.pSpeed = Math.max(12, this.pSpeed * WHEELIE_BALANCE.crashSpeedMult);
    this.pLatVel *= 0.35;
    this.pCrashRecoveryTimer = Math.max(this.pCrashRecoveryTimer, WHEELIE_BALANCE.crashDelaySec);
    this.pCrashGlitchTimer = Math.max(this.pCrashGlitchTimer, WHEELIE_BALANCE.crashGlitchSec);
    this.pShake = Math.max(this.pShake, WHEELIE_BALANCE.crashShake);
    this.pInvuln = Math.max(this.pInvuln, WHEELIE_BALANCE.crashInvulnSec);
    this.audio.playCrash();
    this.callbacks.onCrashFlash('crash');
    this.callbacks.onCallout('VIROU NO GRAU!', 'warn');
    this.emitSparks(this.playerRoot.position, 14, 8);
    if (navigator.vibrate) navigator.vibrate(35);
  }

  private launchHelicopterFlare(): 'launched' | 'pool_full' | 'blocked' {
    if (!this.heliGroup || !this.heliGroup.visible || this.heliTunnelState !== 'pursuing') return 'blocked';
    const slot = this.flares.find((f) => !f.active);
    if (!slot) return 'pool_full';

    const flCfg = HELICOPTER_BALANCE.flare;
    // Compute longitudinal speed-compensated impact point along track s for the locked target
    const flightDuration = flCfg.flightDurationSec;
    let targetS = this.pS;
    let targetLat = this.pLateral;
    let targetSpeed = this.pSpeed;

    if (
      this.heliTargetKind === 'rival' &&
      this.heliTargetRivalIdx >= 0 &&
      this.heliTargetRivalIdx < this.rivals.length
    ) {
      const r = this.rivals[this.heliTargetRivalIdx];
      targetS = r.s;
      targetLat = r.lateral;
      targetSpeed = r.speed;
    }

    const extraLeadSec = flCfg.extraLeadSec;
    const extraLeadDist = Math.max(
      flCfg.extraLeadMinDist,
      Math.min(flCfg.extraLeadMaxDist, targetSpeed * extraLeadSec)
    );
    const leadS = targetS + targetSpeed * flightDuration + extraLeadDist;
    const wrappedLeadS = this.track.wrapS(leadS);
    const dropSeg = this.track.getSegmentAt(wrappedLeadS);
    if (!dropSeg.allowHelicopter || dropSeg.hasTunnel || dropSeg.edgeType === 'tunnel_wall') {
      return 'blocked';
    }

    // Keep targetLateral aligned to target's current lane with safe asphalt clamp (never inside median or off-road)
    const flRoadHalfW = this.track.getRoadHalfWidthAt(wrappedLeadS);
    const flMedianHalfW = this.track.getMedianHalfWidthAt(wrappedLeadS);
    const onRightSide = targetLat >= 0;
    const minL = onRightSide ? flMedianHalfW + flCfg.medianMargin : -flRoadHalfW + flCfg.roadOuterMargin;
    const maxL = onRightSide ? flRoadHalfW - flCfg.roadOuterMargin : -(flMedianHalfW + flCfg.medianMargin);
    const clampedLat = Math.max(
      minL,
      Math.min(maxL, targetLat + (Math.random() - 0.5) * flCfg.lateralJitterSpan)
    );

    // Spawn at the real position directly underneath the helicopter (small negative Y offset)
    slot.startPos.copy(this.heliGroup.position);
    slot.startPos.y -= flCfg.spawnOffsetY;

    // Sample fixed predicted impact point on the asphalt (reusing tmpSample, zero allocations; no mid-air homing)
    const impactSample = this.track.sample(wrappedLeadS, this.tmpSample);
    slot.targetPos
      .copy(impactSample.pos)
      .addScaledVector(impactSample.right, clampedLat)
      .addScaledVector(impactSample.up, flCfg.impactOffsetY);

    const burnDuration = flCfg.burnDurationSec;
    slot.active = true;
    slot.inFlight = true;
    slot.flightTime = 0;
    slot.flightDuration = flightDuration;
    slot.targetS = wrappedLeadS;
    slot.targetLat = clampedLat;
    slot.s = wrappedLeadS;
    slot.lateral = clampedLat;
    slot.y = Math.max(1, slot.startPos.y - slot.targetPos.y);
    slot.vy = 0;
    slot.life = flightDuration + burnDuration;
    slot.smokeTimer = 0;
    slot.worldPos.copy(slot.startPos);
    slot.mesh.position.copy(slot.startPos);
    slot.mesh.visible = true;
    slot.ring.visible = false;

    // Place clear warning marker on the asphalt at fixed predicted impact point from launch until landing
    slot.warningMarker.position.copy(slot.targetPos);
    this.tmpNegRight.copy(impactSample.right).negate();
    this.tmpBasis.makeBasis(this.tmpNegRight, impactSample.up, impactSample.tangent);
    slot.warningMarker.quaternion.setFromRotationMatrix(this.tmpBasis);
    slot.warningMarker.visible = true;
    return 'launched';
  }

  private signedTrackDelta(a: number, b: number): number {
    let d = a - b;
    const half = this.track.totalLength * 0.5;
    if (d > half) d -= this.track.totalLength;
    if (d < -half) d += this.track.totalLength;
    return d;
  }

  private sweepTrackBox(
    prevS: number,
    currS: number,
    prevLat: number,
    currLat: number,
    targetS: number,
    targetLat: number,
    halfS: number,
    halfLat: number
  ): boolean {
    const stepS = Math.max(0, currS - prevS);
    const dPrev = this.signedTrackDelta(targetS, this.track.wrapS(prevS));
    if (dPrev < -halfS || dPrev > stepS + halfS) return false;
    const t = stepS > 1e-4 ? Math.max(0, Math.min(1, dPrev / stepS)) : 0;
    const latAtT = prevLat + (currLat - prevLat) * t;
    if (Math.abs(latAtT - targetLat) <= halfLat) return true;
    // Also check if lateral path crossed targetLat while inside longitudinal tolerance
    const minLat = Math.min(prevLat, currLat) - halfLat;
    const maxLat = Math.max(prevLat, currLat) + halfLat;
    return targetLat >= minLat && targetLat <= maxLat && Math.abs(dPrev - t * stepS) <= halfS;
  }

  private syncVisuals(dt: number): void {
    // Player scooter transform (makeBasis(-right, up, tangent) has det = +1 so +Z faces forward along tangent!)
    const ps = this.track.sample(this.pS, this.tmpSample);
    this.playerRoot.position
      .copy(ps.pos)
      .addScaledVector(ps.right, this.pLateral)
      .addScaledVector(ps.up, this.pHeight);
    this.tmpNegRight.copy(ps.right).negate();
    this.tmpBasis.makeBasis(this.tmpNegRight, ps.up, ps.tangent);
    this.playerRoot.quaternion.setFromRotationMatrix(this.tmpBasis);

    // Grounded soft circular blob shadow directly beneath player bike (scales subtly when airborne)
    const pGroundY = Math.abs(this.pLateral) > ps.roadHalfWidth ? 0.11 : 0;
    const pAirOffset = Math.max(0, this.pHeight - pGroundY);
    const pShadowScale = 1 / (1 + pAirOffset * 0.25);
    this.playerBlobShadow.position
      .copy(ps.pos)
      .addScaledVector(ps.right, this.pLateral)
      .addScaledVector(ps.up, pGroundY + 0.035);
    this.playerBlobShadow.quaternion.copy(this.playerRoot.quaternion);
    this.playerBlobShadow.scale.set(1.65 * pShadowScale, 1, 2.85 * pShadowScale);

    // Smooth visual tunnel darkness mix (works in both live racing and deterministic sim() steps)
    const targetTunnelVis = ps.hasTunnel ? 1 : 0;
    if (dt <= 0) {
      this.playerTunnelVisualMix = targetTunnelVis;
    } else {
      this.playerTunnelVisualMix += (targetTunnelVis - this.playerTunnelVisualMix) * Math.min(1, dt * 6.5);
    }
    const envDark = Math.max(this.timeOfDayNightFactor, this.playerTunnelVisualMix);
    const dayDim = this.timeOfDayDayFactor * (1 - this.playerTunnelVisualMix);
    const hlScale = 1 - dayDim;

    // Dynamically scale shared vehicle emissives & additive glows (hidden/minimal headlights in day, subtle in sunset, present in dusk, clearly legible in neon_night & tunnels)
    this.sharedHeadlightMat.emissiveIntensity = 0.18 + (1.07 + envDark * 1.15) * hlScale;
    this.sharedTaillightMat.emissiveIntensity = 1.3 + envDark * 1.15;
    this.sharedTaillightAmberMat.emissiveIntensity = 1.0 + envDark * 0.65;
    this.trafficHeadlightSpriteMat.opacity = (0.20 + envDark * 0.66) * hlScale;
    this.trafficHeadlightBeamMat.opacity = (0.12 + envDark * 0.54) * hlScale;
    this.trafficTaillightSpriteMat.opacity = 0.16 + envDark * 0.52;
    this.trafficTaillightPoolMat.opacity = 0.10 + envDark * 0.34;
    this.rivalHeadlightBeamMat.opacity = (0.10 + envDark * 0.48) * hlScale;
    this.rivalTaillightPoolMat.opacity = 0.14 + envDark * 0.38;
    this.rivalTaillightSpriteMat.opacity = 0.22 + envDark * 0.52;

    // Dual-layer additive ground headlight cone (outer wide/long soft beam + tighter brighter core right ahead of wheel) & red taillight glow
    const airFade = 1 / (1 + Math.max(0, this.pHeight) * 0.45);
    this.playerHeadlightPool.position
      .copy(ps.pos)
      .addScaledVector(ps.right, this.pLateral)
      .addScaledVector(ps.tangent, 10.6)
      .addScaledVector(ps.up, pGroundY + 0.042);
    this.playerHeadlightPool.quaternion.copy(this.playerRoot.quaternion);
    this.playerHeadlightMat.opacity = (0.14 + envDark * 0.64) * airFade * hlScale;

    this.playerHeadlightCorePool.position
      .copy(ps.pos)
      .addScaledVector(ps.right, this.pLateral)
      .addScaledVector(ps.tangent, 5.0)
      .addScaledVector(ps.up, pGroundY + 0.048);
    this.playerHeadlightCorePool.quaternion.copy(this.playerRoot.quaternion);
    this.playerHeadlightCoreMat.opacity = (0.12 + envDark * 0.56) * airFade * hlScale;

    this.playerTaillightPool.position
      .copy(ps.pos)
      .addScaledVector(ps.right, this.pLateral)
      .addScaledVector(ps.tangent, -1.55)
      .addScaledVector(ps.up, pGroundY + 0.042);
    this.playerTaillightPool.quaternion.copy(this.playerRoot.quaternion);
    if (WHEELIE_BALANCE.enabled && this.wheelieWarningActive && !this.pAirborne) {
      const dangerT = Math.max(
        0,
        Math.min(
          1,
          (this.wheelieAngle - WHEELIE_BALANCE.highZoneWarning) /
            Math.max(0.01, 1.0 - WHEELIE_BALANCE.highZoneWarning)
        )
      );
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * 28);
      this.playerTaillightMat.color.setHex(pulse > 0.5 ? 0xff7a22 : 0xff2233);
      this.playerTaillightMat.opacity = Math.min(0.92, (0.34 + envDark * 0.24 + dangerT * 0.34 + pulse * 0.16) * airFade);
      this.playerTaillightPool.scale.set(2.15 + pulse * 0.55, 1, 3.0 + pulse * 0.75);
    } else {
      this.playerTaillightMat.color.setHex(0xff2233);
      this.playerTaillightMat.opacity = (0.18 + envDark * 0.28) * airFade;
      this.playerTaillightPool.scale.set(2.0, 1, 2.8);
    }

    if (this.playerBikeModel) {
      let wheeliePitchRad = 0;
      if (WHEELIE_BALANCE.enabled && this.wheelieAngle > 0.001) {
        const a = Math.max(0, Math.min(1, this.wheelieAngle));
        if (a < WHEELIE_BALANCE.sweetSpotMin) {
          const t = a / Math.max(0.01, WHEELIE_BALANCE.sweetSpotMin);
          wheeliePitchRad = WHEELIE_BALANCE.visualPitchSweetMinRad * (1 - (1 - t) * (1 - t));
        } else if (a < WHEELIE_BALANCE.sweetSpotMax) {
          const t =
            (a - WHEELIE_BALANCE.sweetSpotMin) /
            Math.max(0.01, WHEELIE_BALANCE.sweetSpotMax - WHEELIE_BALANCE.sweetSpotMin);
          wheeliePitchRad =
            WHEELIE_BALANCE.visualPitchSweetMinRad +
            (WHEELIE_BALANCE.visualPitchSweetMaxRad - WHEELIE_BALANCE.visualPitchSweetMinRad) * t;
        } else {
          const t =
            (a - WHEELIE_BALANCE.sweetSpotMax) /
            Math.max(0.01, 1.0 - WHEELIE_BALANCE.sweetSpotMax);
          wheeliePitchRad =
            WHEELIE_BALANCE.visualPitchSweetMaxRad +
            (WHEELIE_BALANCE.visualPitchMaxRad - WHEELIE_BALANCE.visualPitchSweetMaxRad) * Math.pow(t, 0.9);
        }
      }

      // Exact rear-wheel axle pivot compensation when grounded so rear tire stays planted on asphalt
      if (wheeliePitchRad > 0.001 && !this.pAirborne) {
        const sinP = Math.sin(wheeliePitchRad);
        const cosP = Math.cos(wheeliePitchRad);
        const pivotY = this.playerRearPivotZ * sinP + this.playerRearPivotY * (1 - cosP);
        const pivotZ = this.playerRearPivotY * sinP - this.playerRearPivotZ * (1 - cosP);
        this.playerBikeModel.position.set(0, pivotY, pivotZ);
      } else {
        this.playerBikeModel.position.set(0, 0, 0);
      }

      // Quick suspension micro-kick / squash when initiating a wheelie
      if (this.wheelieKickTimer > 0) {
        const kickT = this.wheelieKickTimer / 0.18;
        const squash = Math.sin(kickT * Math.PI) * 0.08;
        this.playerBikeModel.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.3);
      } else {
        this.playerBikeModel.scale.set(1, 1, 1);
      }

      this.playerBikeModel.rotation.set(
        -(this.pAirPitch + wheeliePitchRad),
        this.pDriftAngle,
        -this.pLean + this.wheelieWobbleRoll
      );
      // Brief blink during post-crash respawn invulnerability
      this.playerBikeModel.visible = this.pInvuln <= 0 || Math.floor(this.elapsedTime * 16) % 2 === 0;
    }

    const wheelSpin = this.pSpeed * dt * 3.4;
    if (this.playerWheelF) this.playerWheelF.rotation.x += wheelSpin;
    if (this.playerWheelR) this.playerWheelR.rotation.x += wheelSpin;

    // Two-tier Exhaust Flame VFX: fiery red-orange for short/standard nitro, intense electric blue jet for >50% Super Nitro
    if (this.flameLeft && this.flameRight && this.flameOuterMat && this.flameInnerMat) {
      const showFlame = this.pTurboActive && this.pNitroMode !== 'none';
      this.flameLeft.visible = showFlame;
      this.flameRight.visible = showFlame;
      if (showFlame) {
        const isBlue = this.pNitroMode === 'blue';
        this.flameOuterMat.color.setHex(isBlue ? 0x0066ff : 0xff2200);
        this.flameInnerMat.color.setHex(isBlue ? 0x88f4ff : 0xffbb33);
        const wScale = isBlue ? 1.32 : 1.05;
        const zPulse = isBlue ? 1.45 + Math.random() * 0.75 : 0.9 + Math.random() * 0.52;
        const secondaryMult = this.bikeId === 'esportiva' ? 1.0 : 0.72;
        this.flameLeft.scale.set(wScale, wScale, zPulse);
        this.flameRight.scale.set(wScale * secondaryMult, wScale * secondaryMult, zPulse * secondaryMult);
      }
    }

    // Rivals + grounded blob shadows, road-aligned headlight/taillight/underglow, floating neon markers, curve-aligned nitro trails & optional debug labels
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      const rs = this.track.sample(r.s, this.tmpSample);
      r.mesh.position
        .copy(rs.pos)
        .addScaledVector(rs.right, r.lateral)
        .addScaledVector(rs.up, r.height);
      this.tmpNegRight.copy(rs.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, rs.up, rs.tangent);
      r.mesh.quaternion.setFromRotationMatrix(this.tmpBasis);

      // Soft asphalt blob shadow grounded directly beneath each rival bike
      const rShadowScale = 1 / (1 + Math.max(0, r.height) * 0.25);
      r.blobShadow.position
        .copy(rs.pos)
        .addScaledVector(rs.right, r.lateral)
        .addScaledVector(rs.up, 0.035);
      r.blobShadow.quaternion.copy(r.mesh.quaternion);
      r.blobShadow.scale.set(1.65 * rShadowScale, 1, 2.85 * rShadowScale);

      // Grounded underglow & red taillight pool aligned flat to road tangent (never tilts with bike lean)
      r.underglow.position
        .copy(rs.pos)
        .addScaledVector(rs.right, r.lateral)
        .addScaledVector(rs.up, 0.044);
      r.underglow.quaternion.copy(r.blobShadow.quaternion);
      r.underglow.scale.set(0.95 * rShadowScale, 1, 1.6 * rShadowScale);

      r.taillightPool.position
        .copy(rs.pos)
        .addScaledVector(rs.right, r.lateral)
        .addScaledVector(rs.tangent, -1.55)
        .addScaledVector(rs.up, 0.042);
      r.taillightPool.quaternion.copy(r.blobShadow.quaternion);
      r.taillightPool.scale.set(2.2 * rShadowScale, 1, 3.0 * rShadowScale);

      // Soft front headlight beam grounded on asphalt and aligned to the rival's forward curve axis
      const rsAhead = this.track.sample(r.s + 6.0, this.tmpSample2);
      this.tmpVec.copy(rs.pos).addScaledVector(rs.right, r.lateral);
      this.tmpVec2.copy(rsAhead.pos).addScaledVector(rsAhead.right, r.lateral);
      this.tmpVec3.subVectors(this.tmpVec2, this.tmpVec).normalize(); // forward chord along curve
      this.tmpNegRight.crossVectors(rs.up, this.tmpVec3).normalize();
      this.tmpBasis.makeBasis(this.tmpNegRight, rs.up, this.tmpVec3);
      r.headlightBeam.position
        .copy(this.tmpVec)
        .addScaledVector(this.tmpVec3, 5.5)
        .addScaledVector(rs.up, 0.042);
      r.headlightBeam.quaternion.setFromRotationMatrix(this.tmpBasis);
      r.headlightBeam.scale.set(4.2 * rShadowScale, 1, 10.6 * rShadowScale);

      r.mesh.rotateX(-r.airPitch);
      r.mesh.rotateZ(-r.lean);
      const rSpin = r.speed * dt * 2.8;
      if (r.wheelFront) r.wheelFront.rotation.x += rSpin;
      if (r.wheelRear) r.wheelRear.rotation.x += rSpin;

      // Bob & spin overhead rival marker so rivals are immediately recognizable
      r.marker.position.y = 2.35 + Math.sin(this.elapsedTime * 4.5 + i) * 0.14;
      r.marker.rotation.y = this.elapsedTime * 2.8 + i;

      // Two-level rival turbo exhaust flames + curve-aligned luminous trail behind bike (red/yellow for N1, electric blue for N2)
      const isBlueNitro = r.turboActive && r.nitroMode === 'blue';
      const isRedNitro = r.turboActive && r.nitroMode === 'red';
      const showBoostVfx = isBlueNitro || isRedNitro || r.boostVisualTimer > 0;
      r.flameLeft.visible = showBoostVfx;
      r.flameRight.visible = showBoostVfx;

      if (isBlueNitro || isRedNitro) {
        // Align nitro trail ribbon along the curve behind the bike so it never points sideways in turns
        const rsBehind = this.track.sample(r.s - 3.2, this.tmpSample2);
        this.tmpVec
          .copy(r.mesh.position)
          .addScaledVector(rs.tangent, -1.12)
          .addScaledVector(rs.up, 0.56);
        this.tmpVec2
          .copy(rsBehind.pos)
          .addScaledVector(rsBehind.right, r.lateral)
          .addScaledVector(rsBehind.up, r.height + 0.52);
        this.tmpVec3.subVectors(this.tmpVec, this.tmpVec2).normalize();
        this.tmpNegRight.crossVectors(rs.up, this.tmpVec3).normalize();
        this.tmpBasis.makeBasis(this.tmpNegRight, rs.up, this.tmpVec3);
        r.nitroTrailMesh.position.copy(this.tmpVec);
        r.nitroTrailMesh.quaternion.setFromRotationMatrix(this.tmpBasis);
      }

      if (isBlueNitro) {
        r.flameOuterMat.color.setHex(0x0077ff);
        r.flameInnerMat.color.setHex(0xb0f8ff);
        const wScale = 1.62;
        const zPulse = 1.85 + Math.random() * 0.85;
        r.flameLeft.scale.set(wScale, wScale, zPulse);
        r.flameRight.scale.set(wScale, wScale, zPulse);
        r.nitroTrailMesh.visible = true;
        r.nitroTrailMat.color.setHex(0x18d4ff);
        r.nitroTrailMat.opacity = 0.82;
        r.nitroTrailMesh.scale.set(1.35, 1.2, 1.45 + Math.random() * 0.3);
        r.trailMat.color.setHex(0x48e8ff);
        r.trailMat.opacity = 0.85;
        r.underglowMat.color.setHex(0x00ccff);
        r.underglowMat.opacity = r.airborne ? 0.18 : 0.48;
        if (dt > 0 && Math.random() < 0.45) {
          this.emitEnergyParticles(r.mesh.position, 1, 'blue', 2.4);
        }
      } else if (isRedNitro) {
        r.flameOuterMat.color.setHex(0xff2a00);
        r.flameInnerMat.color.setHex(0xffdd44);
        const wScale = 1.28;
        const zPulse = 1.25 + Math.random() * 0.55;
        r.flameLeft.scale.set(wScale, wScale, zPulse);
        r.flameRight.scale.set(wScale, wScale, zPulse);
        r.nitroTrailMesh.visible = true;
        r.nitroTrailMat.color.setHex(0xff6a1a);
        r.nitroTrailMat.opacity = 0.68;
        r.nitroTrailMesh.scale.set(1.0, 1.0, 1.1 + Math.random() * 0.22);
        r.trailMat.color.setHex(0xff8822);
        r.trailMat.opacity = 0.78;
        r.underglowMat.color.setHex(r.character.colors.accentHex);
        r.underglowMat.opacity = r.airborne ? 0.14 : 0.42;
        if (dt > 0 && Math.random() < 0.24) {
          this.emitEnergyParticles(r.mesh.position, 1, 'red', 2.0);
        }
      } else if (r.boostVisualTimer > 0) {
        r.flameOuterMat.color.setHex(0xff4400);
        r.flameInnerMat.color.setHex(0xffdd66);
        const wScale = 0.88;
        const zPulse = 0.72 + Math.random() * 0.4;
        r.flameLeft.scale.set(wScale, wScale, zPulse);
        r.flameRight.scale.set(wScale, wScale, zPulse);
        r.nitroTrailMesh.visible = false;
        r.trailMat.color.setHex(r.character.colors.accentHex);
        r.trailMat.opacity = 0.68;
        r.underglowMat.color.setHex(r.character.colors.accentHex);
        r.underglowMat.opacity = r.airborne ? 0.14 : 0.36;
      } else {
        r.nitroTrailMesh.visible = false;
        r.trailMat.color.setHex(r.character.colors.accentHex);
        r.trailMat.opacity = 0.52;
        r.underglowMat.color.setHex(r.character.colors.accentHex);
        r.underglowMat.opacity = r.airborne ? 0.12 : 0.26;
      }

      // Temporary diagnostic label above each visible rival (controlled by SHOW_RIVAL_NITRO_DEBUG)
      if (SHOW_RIVAL_NITRO_DEBUG && r.debugLabelSprite) {
        const showDebug = this.screen === 'playing';
        r.debugLabelSprite.visible = showDebug;
        if (showDebug) {
          const pct = Math.round(r.nitro);
          let dbgState: RivalNitroDebugState = 'READY';
          if (isBlueNitro) dbgState = 'SUPER AZUL!';
          else if (isRedNitro) dbgState = 'NITRO!';
          else if (r.inFarAheadBand) dbgState = 'HOLD';
          else if (r.turboCooldown > 0) dbgState = 'CD';
          this.drawRivalDebugLabel(r, pct, dbgState);
          r.debugLabelSprite.position.y = 3.25 + Math.sin(this.elapsedTime * 4.5 + i) * 0.1;
        }
      }
    }

    // Civilian Traffic
    for (const t of this.traffic) {
      const ts = this.track.sample(t.s, this.tmpSample);
      t.mesh.position.copy(ts.pos).addScaledVector(ts.right, t.lateral);
      this.tmpNegRight.copy(ts.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, ts.up, ts.tangent);
      t.mesh.quaternion.setFromRotationMatrix(this.tmpBasis);
      if (t.speed < 0) t.mesh.rotateY(Math.PI);
    }

    // Police Interceptors (active rear-pursuit cruisers always facing forward along the track!)
    const flash = Math.floor(this.elapsedTime * 11) % 2 === 0;
    const strobe = Math.floor(this.elapsedTime * 22) % 3 === 0;
    if (this.policeRedMat) this.policeRedMat.emissiveIntensity = flash ? 2.6 : 0.3;
    if (this.policeBlueMat) this.policeBlueMat.emissiveIntensity = flash ? 0.3 : 2.6;
    if (this.policeWhiteMat) this.policeWhiteMat.emissiveIntensity = strobe ? 2.0 : 0.4;
    if (this.policeGroundRedMat) this.policeGroundRedMat.opacity = 0.24 + envDark * 0.24;
    if (this.policeGroundBlueMat) this.policeGroundBlueMat.opacity = 0.24 + envDark * 0.24;
    if (this.policeRedHaloMat) this.policeRedHaloMat.opacity = 0.56 + envDark * 0.28;
    if (this.policeBlueHaloMat) this.policeBlueHaloMat.opacity = 0.56 + envDark * 0.28;
    if (this.policeBeaconMat) {
      this.policeBeaconMat.color.setHex(flash ? 0xff1e3c : 0x1e88ff);
      this.policeBeaconMat.opacity = 0.40 + envDark * 0.24;
    }

    const beaconPulse = 1.0 + Math.sin(this.elapsedTime * 16.0) * 0.12;
    for (const p of this.police) {
      if (!p.active) continue;
      const pcs = this.track.sample(p.s, this.tmpSample);
      p.mesh.position
        .copy(pcs.pos)
        .addScaledVector(pcs.right, p.lateral)
        .addScaledVector(pcs.up, p.height);
      this.tmpNegRight.copy(pcs.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, pcs.up, pcs.tangent);
      p.mesh.quaternion.setFromRotationMatrix(this.tmpBasis);

      // Soft asphalt blob shadow always projected on asphalt at y ≈ 0 (scales subtly when airborne)
      const polShadowScale = 1 / (1 + Math.max(0, p.height) * 0.22);
      p.blobShadow.position
        .copy(pcs.pos)
        .addScaledVector(pcs.right, p.lateral)
        .addScaledVector(pcs.up, 0.035);
      p.blobShadow.quaternion.copy(p.mesh.quaternion);
      p.blobShadow.rotateY(p.visualYaw);
      p.blobShadow.scale.set(3.1 * polShadowScale, 1, 5.8 * polShadowScale);

      if (p.airPitch !== 0) {
        p.mesh.rotateX(-p.airPitch);
      }
      if (p.stunTimer > 0) {
        const stunAmt = Math.min(1, p.stunTimer);
        p.mesh.rotateY(p.visualYaw + Math.sin(this.elapsedTime * 18) * 0.22 * stunAmt);
        p.mesh.rotateZ(Math.sin(this.elapsedTime * 24) * 0.09 * stunAmt);
      } else {
        p.mesh.rotateY(p.visualYaw);
        p.mesh.rotateZ(p.visualYaw * 0.16);
      }

      const showGroundGlow = p.height < 0.75;
      p.redGlow.visible = flash && showGroundGlow;
      p.blueGlow.visible = !flash && showGroundGlow;
      p.redHalo.visible = flash;
      p.blueHalo.visible = !flash;
      const telegraphBoost = p.state === 'attacking' && p.attackPhase === 'telegraph' ? 1.24 : 1.0;
      p.beacon.scale.set(2.35 * beaconPulse * telegraphBoost, 1.35 * beaconPulse * telegraphBoost, 1);
    }

    // Dynamic Helicopter patrolling smoothly (-12m..+35m) with tunnel approach / hidden / exit dive-in & overhead gantry/toll clearance
    if (this.heliGroup) {
      const hPatrol = HELICOPTER_BALANCE.patrol;
      const hSpot = HELICOPTER_BALANCE.spotlightAndCadence;
      const tq = this.track.queryTunnelAt(this.pS, hPatrol.visualTunnelLookahead);
      const baseAlt = hPatrol.baseAlt;
      const highAlt = hPatrol.highAlt;
      const baseSpotOpacity =
        (0.36 + this.timeOfDayNightFactor * 0.16) * (1 - this.timeOfDayDayFactor * 0.62);

      if (tq.inTunnel || !tq.allowHelicopter) {
        this.heliTunnelState = 'in_tunnel';
        this.heliExitTimer = 0;
        this.heliGroup.visible = false;
        if (this.heliSpotCone) this.heliSpotCone.visible = false;
        if (this.heliSpotMat) this.heliSpotMat.opacity = 0;

        // Pre-position helicopter above the tunnel exit while hidden so it dives smoothly on exit
        const exitSample = this.track.sample(tq.exitS + hPatrol.exitPreposOffsetS, this.tmpSample);
        this.heliGroup.position
          .copy(exitSample.pos)
          .addScaledVector(exitSample.up, highAlt);
        this.tmpNegRight.copy(exitSample.right).negate();
        this.tmpBasis.makeBasis(this.tmpNegRight, exitSample.up, exitSample.tangent);
        this.heliGroup.quaternion.setFromRotationMatrix(this.tmpBasis);
      } else {
        if (this.heliTunnelState === 'in_tunnel') {
          // Just exited the covered tunnel stretch: start smooth dive-in & spotlight fade-in (~0.5s)
          this.heliTunnelState = 'exiting';
          this.heliExitTimer = hPatrol.exitDiveDurationSec;
          this.heliPatrolOffset = hPatrol.exitPatrolOffset;
        } else if (this.heliTunnelState === 'exiting') {
          this.heliExitTimer = Math.max(0, this.heliExitTimer - dt);
          if (this.heliExitTimer <= 0) {
            this.heliTunnelState = 'pursuing';
          }
        } else if (tq.distToEntrance <= hPatrol.visualTunnelLookahead && tq.distToEntrance > 0) {
          this.heliTunnelState = 'approaching';
        } else {
          this.heliTunnelState = 'pursuing';
        }

        this.heliGroup.visible = true;
        if (this.heliSpotCone) this.heliSpotCone.visible = true;

        // Smooth longitudinal patrol outside tunnels: slowly oscillates between -12m and +35m relative to player
        if (dt > 0) {
          this.heliPatrolPhase +=
            dt * (this.screen === 'playing' ? hPatrol.phaseSpeedPlaying : hPatrol.phaseSpeedAmbient);
        }
        const desiredPatrolOffset =
          hPatrol.offsetCenter + Math.sin(this.heliPatrolPhase) * hPatrol.offsetAmp; // -12m .. +35m
        this.heliPatrolOffset +=
          (desiredPatrolOffset - this.heliPatrolOffset) * Math.min(1, Math.max(0.05, dt * hPatrol.offsetLerpRate));

        let targetS = this.pS + this.heliPatrolOffset;
        let alt = baseAlt + Math.sin(this.elapsedTime * hPatrol.hoverBobFreq) * hPatrol.hoverBobAmp;
        let pitchX = 0.14;
        let spotOpacity =
          this.pWanted >= RACE_PRESSURE_BALANCE.wantedMinChase ? baseSpotOpacity : baseSpotOpacity * 0.85;

        if (this.heliTunnelState === 'approaching') {
          const appT = 1 - Math.max(0, Math.min(1, tq.distToEntrance / hPatrol.visualTunnelLookahead));
          const smoothApp = appT * appT * (3 - 2 * appT);
          // Climb above the tunnel entrance and fade spotlight out before bike enters
          alt = baseAlt + smoothApp * (highAlt - baseAlt);
          pitchX = 0.14 - smoothApp * 0.24;
          spotOpacity *= 1 - smoothApp;
          targetS = this.pS + Math.min(Math.max(10, this.heliPatrolOffset), Math.max(10, tq.distToEntrance - 2));
        } else if (this.heliTunnelState === 'exiting') {
          const diveRaw = 1 - this.heliExitTimer / hPatrol.exitDiveDurationSec;
          const diveT = diveRaw * diveRaw * (3 - 2 * diveRaw);
          alt = highAlt + (baseAlt - highAlt) * diveT + Math.sin(this.elapsedTime * hPatrol.hoverBobFreq) * 0.6 * diveT;
          pitchX = 0.14 + (1 - diveT) * 0.22;
          const spotFade = Math.min(1, (hPatrol.exitDiveDurationSec - this.heliExitTimer) / 0.5);
          spotOpacity *= spotFade;
        } else if (this.track.overheadStructures.length > 0) {
          // Smoothly climb slightly when passing over Toll Plaza canopy or highway gantries
          const heliWrapped = this.track.wrapS(targetS);
          let extraClimb = 0;
          for (const ov of this.track.overheadStructures) {
            const distOv = Math.abs(this.signedTrackDelta(heliWrapped, ov.s));
            const span = ov.halfLength + hPatrol.overheadClearSpanPad;
            if (distOv < span) {
              const t = 1 - distOv / span;
              const smooth = t * t * (3 - 2 * t);
              const needed = Math.max(hPatrol.overheadMinClimb, ov.clearanceHeight - baseAlt + hPatrol.overheadClearMargin);
              extraClimb = Math.max(extraClimb, smooth * needed);
            }
          }
          alt += extraClimb;
        }

        const hs = this.track.sample(targetS, this.tmpSample);
        // Keep lateral hover safely inside the roadway corridor so helicopter never clips buildings/trees on tight curves
        const sway =
          Math.sin(this.elapsedTime * hPatrol.lateralSwayFreq) *
          (hs.roadHalfWidth * hPatrol.lateralSwayRoadHalfMult);
        this.heliGroup.position
          .copy(hs.pos)
          .addScaledVector(hs.right, sway)
          .addScaledVector(hs.up, alt);
        this.tmpNegRight.copy(hs.right).negate();
        this.tmpBasis.makeBasis(this.tmpNegRight, hs.up, hs.tangent);
        this.heliGroup.quaternion.setFromRotationMatrix(this.tmpBasis);
        this.heliGroup.rotateX(pitchX);

        if (this.heliMainRotor) this.heliMainRotor.rotation.y += dt * 26;
        if (this.heliTailRotor) this.heliTailRotor.rotation.x += dt * 32;

        // Keep spotlight gently sweeping during start-line countdown and title/ambient view
        if (
          this.heliSpotMode === 'searching' &&
          this.heliTunnelState === 'pursuing' &&
          dt > 0 &&
          (this.screen !== 'playing' || this.countdownTimer > 0)
        ) {
          this.heliSpotSweepPhase += dt * hSpot.sweepSpeedAmbient;
          const sweepS =
            this.pS +
            Math.max(
              hSpot.sweepOffsetMin,
              this.heliPatrolOffset * hSpot.sweepOffsetPatrolMult + hSpot.sweepOffsetBase
            );
          const sweepRoadHalfW = this.track.getRoadHalfWidthAt(sweepS);
          const sweepLat =
            Math.sin(this.heliSpotSweepPhase) * (sweepRoadHalfW * hSpot.sweepWidthRoadHalfMultAmbient);
          this.heliSpotGroundS += (sweepS - this.heliSpotGroundS) * Math.min(1, dt * hSpot.sweepGroundLerpAmbient);
          this.heliSpotGroundLat +=
            (sweepLat - this.heliSpotGroundLat) * Math.min(1, dt * hSpot.sweepGroundLerpAmbient);
        }

        // Aim spotlight cone toward current sweep or locked target with visual intensification during lock
        if (this.heliSpotCone && this.heliSpotMat) {
          const isLocking =
            this.heliSpotMode === 'locking' &&
            this.heliTunnelState === 'pursuing';
          const spotSample = this.track.sample(this.heliSpotGroundS, this.tmpSample2);
          this.tmpVec
            .copy(spotSample.pos)
            .addScaledVector(spotSample.right, this.heliSpotGroundLat);
          this.tmpVec2
            .set(0, 0.5, 1.8)
            .applyQuaternion(this.heliGroup.quaternion)
            .add(this.heliGroup.position);
          this.tmpVec3.subVectors(this.tmpVec, this.tmpVec2);
          const beamDist = Math.max(8, Math.min(54, this.tmpVec3.length()));
          if (beamDist > 0.01) {
            this.tmpVec3.normalize();
            this.tmpQuat.copy(this.heliGroup.quaternion).invert();
            this.tmpVec4.copy(this.tmpVec3).applyQuaternion(this.tmpQuat).normalize();
            this.heliSpotCone.quaternion.setFromUnitVectors(this.tmpDown, this.tmpVec4);
          }

          const yScale = Math.max(0.75, Math.min(2.15, (beamDist + 3.0) / 24.0));
          if (isLocking) {
            const lockT = 1 - Math.max(0, Math.min(1, this.heliSpotTimer / Math.max(0.1, this.heliLockDuration)));
            const lockPulse = 1.0 + Math.sin(this.elapsedTime * 22.0) * 0.14;
            this.heliSpotCone.scale.set(0.78, yScale, 0.78);
            this.heliSpotMat.color.setHex(0xffd2a6);
            this.heliSpotMat.opacity = Math.min(0.78, spotOpacity * (1.35 + lockT * 0.35) * lockPulse);
          } else {
            this.heliSpotCone.scale.set(1.0, yScale, 1.0);
            this.heliSpotMat.color.setHex(0xfff2cc);
            this.heliSpotMat.opacity = spotOpacity;
          }
        }
      }
    }

    // Flares (parabolic flight from helicopter -> burning on asphalt) + discreet asphalt warning marker while airborne
    for (let i = 0; i < this.flares.length; i++) {
      const fl = this.flares[i];
      if (!fl.active) continue;
      if (fl.inFlight) {
        fl.mesh.position.copy(fl.worldPos);
        fl.mesh.rotation.x += dt * 7.5;
        fl.mesh.rotation.z += dt * 5.0;
        const warnPulse = 0.85 + Math.sin(this.elapsedTime * 14.0 + i) * 0.18;
        fl.warningMarker.scale.set(warnPulse, 1, warnPulse);
      } else {
        fl.mesh.position.copy(fl.worldPos);
        fl.mesh.rotation.set(0, 0, 0);
        const pulse = 0.88 + Math.sin(this.elapsedTime * 9.0 + i) * 0.22;
        fl.ring.scale.set(pulse, 1, pulse);
      }
    }

    // Flare Smoke Trail Puffs (rise, briefly swell, then shrink & fade out smoothly via shared opacity buckets)
    for (const sm of this.flareSmoke) {
      if (sm.life <= 0) continue;
      sm.life -= dt;
      if (sm.life <= 0) {
        sm.mesh.visible = false;
        continue;
      }
      const t = 1 - sm.life / sm.maxLife; // 0 at spawn -> 1 at death
      sm.mesh.position.addScaledVector(sm.vel, dt);
      sm.vel.x *= Math.max(0, 1 - dt * 1.4);
      sm.vel.z *= Math.max(0, 1 - dt * 1.4);
      sm.vel.y = Math.max(0.6, sm.vel.y - dt * 1.1);
      // Swell quickly in first 25% of life, then gradually shrink away
      const envelope = t < 0.25 ? 0.4 + (t / 0.25) * 0.75 : 1.15 * (1 - ((t - 0.25) / 0.75) * 0.78);
      sm.mesh.scale.setScalar(Math.max(0.12, envelope * sm.baseScale));
      const buckets = this.flareSmokeMats[sm.tone];
      const bucketIdx = Math.max(0, Math.min(buckets.length - 1, Math.floor((1 - t) * (1 - t) * buckets.length)));
      sm.mesh.material = buckets[bucketIdx];
    }

    // Turbo Pickups spin, hover & pulse brightly when a rival crosses them (staying active for player)
    for (const pk of this.pickups) {
      if (!pk.active) continue;
      const pks = this.track.sample(pk.s, this.tmpSample);
      pk.mesh.position
        .copy(pks.pos)
        .addScaledVector(pks.right, pk.lateral)
        .addScaledVector(pks.up, 0.45 + Math.sin(this.elapsedTime * 3.5 + pk.id) * 0.2);
      if (pk.pulseTimer > 0) {
        pk.pulseTimer = Math.max(0, pk.pulseTimer - dt);
        const pulseNorm = Math.sin((pk.pulseTimer / 0.42) * Math.PI);
        pk.mesh.scale.setScalar(1.0 + pulseNorm * 0.42);
        pk.mesh.rotation.y = this.elapsedTime * 2.4 + pk.id + pulseNorm * 2.2;
        if (pk.pulseHalo) {
          pk.pulseHalo.visible = pk.pulseTimer > 0;
          pk.pulseHalo.scale.setScalar(1.0 + pulseNorm * 0.55);
        }
      } else {
        pk.mesh.scale.setScalar(1.0);
        pk.mesh.rotation.y = this.elapsedTime * 2.4 + pk.id;
        if (pk.pulseHalo && pk.pulseHalo.visible) {
          pk.pulseHalo.visible = false;
        }
      }
    }

    // Sparks (taper smoothly as they fade out)
    for (const sp of this.sparks) {
      if (sp.life <= 0) continue;
      sp.life -= dt;
      if (sp.life <= 0) {
        sp.mesh.visible = false;
        continue;
      }
      sp.vel.y -= 14 * dt;
      sp.mesh.position.addScaledVector(sp.vel, dt);
      const frac = Math.max(0.18, sp.life / sp.maxLife);
      sp.mesh.scale.set(frac, frac, frac * 1.25);
    }

    // Energy particles (rival pickup pulses & rival nitro trails)
    for (const ep of this.energyParticles) {
      if (ep.life <= 0) continue;
      ep.life -= dt;
      if (ep.life <= 0) {
        ep.mesh.visible = false;
        continue;
      }
      ep.vel.y -= 6.5 * dt;
      ep.mesh.position.addScaledVector(ep.vel, dt);
      const frac = ep.life / ep.maxLife;
      ep.mesh.scale.setScalar(Math.max(0.15, frac * 1.15));
    }
  }

  private getCameraPresetParams(): {
    back: number;
    height: number;
    lookAhead: number;
    lookUp: number;
    baseFov: number;
  } {
    if (this.cameraMode === 'distante') {
      return { back: 8.6, height: 3.9, lookAhead: 24, lookUp: 0.9, baseFov: 68 };
    }
    if (this.cameraMode === 'baixa') {
      return { back: 4.3, height: 1.45, lookAhead: 20, lookUp: 1.05, baseFov: 72 };
    }
    return { back: 5.8, height: 2.45, lookAhead: 18, lookUp: 1.05, baseFov: 64 };
  }

  private snapChaseCamera(): void {
    const ps = this.track.sample(this.pS, this.tmpSample);
    const cam = this.getCameraPresetParams();
    this.camera.fov = cam.baseFov;
    this.camera.updateProjectionMatrix();
    this.currentCamPos
      .copy(this.playerRoot.position)
      .addScaledVector(ps.tangent, -cam.back)
      .addScaledVector(ps.up, cam.height);
    this.currentCamLook
      .copy(this.playerRoot.position)
      .addScaledVector(ps.tangent, cam.lookAhead)
      .addScaledVector(ps.up, cam.lookUp);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamLook);
  }

  private updateChaseCamera(dt: number): void {
    const ps = this.track.sample(this.pS, this.tmpSample);
    const speedRatio = Math.min(1, this.pSpeed / 76);
    const cam = this.getCameraPresetParams();

    // Smooth dynamic wheelie camera framing (slightly lower, closer, slightly higher lookAt & subtle FOV boost)
    const targetWheelieCam =
      WHEELIE_BALANCE.enabled && this.wheelieActive && !this.pAirborne
        ? Math.min(1, 0.35 + this.wheelieAngle * 0.75)
        : 0;
    const wheelieCamRate = targetWheelieCam > this.wheelieCamBlend ? 5.5 : 6.5;
    this.wheelieCamBlend += (targetWheelieCam - this.wheelieCamBlend) * Math.min(1, dt * wheelieCamRate);
    if (this.wheelieCamBlend < 0.001 && targetWheelieCam === 0) this.wheelieCamBlend = 0;

    // Dynamic FOV widens smoothly during NITRO (+10°) / SUPER NITRO (+16°) and subtle wheelie (+3.2°)
    const nitroFov = this.pNitroMode === 'blue' ? 16 : this.pNitroMode === 'red' ? 10 : 0;
    const wheelieFov = this.wheelieCamBlend * 3.2;
    const glitchFov = this.pCrashGlitchTimer > 0 ? Math.sin(this.elapsedTime * 75) * 7.5 : 0;
    const targetFov = cam.baseFov + speedRatio * 12 + nitroFov + wheelieFov + glitchFov;
    const fovLerpRate = this.pCrashGlitchTimer > 0 ? 28 : targetFov > this.camera.fov ? 7.5 : 4.5;
    const prevFov = this.camera.fov;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * fovLerpRate);
    if (Math.abs(this.camera.fov - prevFov) > 0.005) {
      this.camera.updateProjectionMatrix();
    }

    const nitroBack = this.pNitroMode === 'blue' ? 1.25 : this.pNitroMode === 'red' ? 0.75 : 0;
    const wheelieBackPull = this.wheelieCamBlend * (this.cameraMode === 'baixa' ? 0.38 : 0.78);
    const wheelieHeightDrop = this.wheelieCamBlend * (this.cameraMode === 'baixa' ? 0.18 : 0.42);
    const wheelieLookLift = this.wheelieCamBlend * 0.45;
    const backDist = Math.max(2.8, cam.back + speedRatio * 1.1 + nitroBack - wheelieBackPull);
    const heightOff = cam.height + (this.pAirborne ? 0.55 : 0) - wheelieHeightDrop;

    // Sample spline behind & ahead so camera smoothly follows viaduct elevation & tight urban curvature
    const backSample = this.track.sample(this.pS - backDist, this.tmpSample3);
    const lookSample = this.track.sample(this.pS + cam.lookAhead, this.tmpSample4);

    this.tmpCamPos
      .copy(this.playerRoot.position)
      .addScaledVector(ps.tangent, -backDist)
      .addScaledVector(ps.up, heightOff)
      .addScaledVector(ps.right, -this.pLean * 0.85);

    // 1. Elevation floor protection: never sink into asphalt on viaduct crests or steep transitions
    const minGroundClearance = this.cameraMode === 'baixa' ? 1.15 : 1.75;
    const roadFloorY = Math.max(backSample.pos.y, ps.pos.y * 0.35 + backSample.pos.y * 0.65);
    if (this.tmpCamPos.y < roadFloorY + minGroundClearance) {
      this.tmpCamPos.y = roadFloorY + minGroundClearance;
    }

    // 2. Curvature & corridor protection: prevent clipping roadside buildings on tight curves or tunnel walls
    const inConfinedCorridor =
      ps.hasTunnel ||
      backSample.hasTunnel ||
      ps.edgeType === 'curb_buildings' ||
      backSample.edgeType === 'curb_buildings' ||
      ps.edgeType === 'urban' ||
      backSample.edgeType === 'urban' ||
      ps.edgeType === 'tunnel_wall' ||
      backSample.edgeType === 'tunnel_wall';
    if (inConfinedCorridor || Math.abs(ps.curvature) > 0.0032) {
      const relX = this.tmpCamPos.x - backSample.pos.x;
      const relY = this.tmpCamPos.y - backSample.pos.y;
      const relZ = this.tmpCamPos.z - backSample.pos.z;
      const camLat = relX * backSample.right.x + relY * backSample.right.y + relZ * backSample.right.z;
      const maxCorridorLat = Math.max(
        2.5,
        backSample.roadHalfWidth + backSample.sidewalkWidth - (ps.hasTunnel || backSample.hasTunnel ? 1.45 : 1.1)
      );
      if (Math.abs(camLat) > maxCorridorLat) {
        const clampedLat = Math.sign(camLat) * maxCorridorLat;
        const deltaLat = clampedLat - camLat;
        this.tmpCamPos.addScaledVector(backSample.right, deltaLat);
      }
    }

    // 3. Tunnel ceiling clamp: prevent camera from penetrating the tunnel roof
    const inAnyTunnel = ps.hasTunnel || backSample.hasTunnel;
    if (inAnyTunnel) {
      const maxCamY = Math.min(ps.pos.y, backSample.pos.y) + TrackSystem.TUNNEL_CEILING_HEIGHT - 1.85;
      if (this.tmpCamPos.y > maxCamY) {
        this.tmpCamPos.y = maxCamY;
      }
    }

    this.tmpCamLook
      .copy(this.playerRoot.position)
      .addScaledVector(ps.tangent, cam.lookAhead)
      .addScaledVector(ps.up, cam.lookUp + wheelieLookLift);

    // Gently blend look target height with upcoming road slope so viaduct climbs/descents frame cleanly
    if (Math.abs(ps.slopeAngle) > 0.025 || Math.abs(lookSample.slopeAngle) > 0.025) {
      const targetLookY = lookSample.pos.y + cam.lookUp + wheelieLookLift + this.pHeight * 0.3;
      this.tmpCamLook.y = this.tmpCamLook.y * 0.65 + targetLookY * 0.35;
    }
    if (inAnyTunnel) {
      const maxLookY = lookSample.pos.y + TrackSystem.TUNNEL_CEILING_HEIGHT - 2.0;
      if (this.tmpCamLook.y > maxLookY) {
        this.tmpCamLook.y = maxLookY;
      }
    }

    const smooth = Math.min(1, dt * 11);
    this.currentCamPos.lerp(this.tmpCamPos, smooth);
    this.currentCamLook.lerp(this.tmpCamLook, smooth);

    const crashMag = this.pShake > 0.01 ? this.pShake * (this.pShake > 1.0 ? 0.36 : 0.28) : 0;
    const totalShakeMag = crashMag + this.wheelieMicroShake;
    if (totalShakeMag > 0.004) {
      this.camera.position.set(
        this.currentCamPos.x + (Math.random() - 0.5) * totalShakeMag,
        this.currentCamPos.y + (Math.random() - 0.5) * totalShakeMag,
        this.currentCamPos.z + (Math.random() - 0.5) * totalShakeMag
      );
    } else {
      this.camera.position.copy(this.currentCamPos);
    }
    this.camera.lookAt(this.currentCamLook);
    if (this.pCrashGlitchTimer > 0) {
      const glitchRoll = Math.sin(this.elapsedTime * 88) * 0.095 * Math.min(1, this.pCrashGlitchTimer / 0.24);
      this.camera.rotateZ(glitchRoll);
    }
  }

  private updateTitleCamera(t: number): void {
    // Cinematic sunset orbit around hero motorcycle on the wider coastal boulevard
    const ang = t * 0.28 + 2.35;
    const rad = 5.2;
    const target = this.playerRoot.position;
    this.camera.fov = 56;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(
      target.x + Math.sin(ang) * rad,
      target.y + 1.75 + Math.sin(t * 0.5) * 0.22,
      target.z + Math.cos(ang) * rad
    );
    this.camera.lookAt(target.x, target.y + 0.9, target.z + 1.2);
  }

  public getSnapshot(): GameSnapshot {
    const totalLaps = this.track.laps;
    const totalDist = this.track.totalLength * totalLaps;
    const progressPct = Math.max(0, Math.min(100, Math.round((this.pS / totalDist) * 100)));
    const lap = Math.min(totalLaps, Math.floor(this.pS / this.track.totalLength) + 1);

    let activePoliceCount = 0;
    let policeActive = false;
    for (const p of this.police) {
      if (!p.active) continue;
      activePoliceCount++;
      if (Math.abs(p.s - this.pS) < POLICE_BALANCE.proximity.hudActiveDist) {
        policeActive = true;
      }
    }

    return {
      screen: this.screen,
      score: this.pScore,
      lives: 1,
      position: this.pPos,
      totalRacers: 1 + this.rivals.length,
      lap,
      totalLaps,
      progressPct,
      speedKmh: Math.round(this.pSpeed * 3.6),
      turbo: Math.round(this.pTurbo),
      turboActive: this.pTurboActive,
      nitroMode: this.pNitroMode,
      wheelieEnabled: WHEELIE_BALANCE.enabled,
      wheelieActive: WHEELIE_BALANCE.enabled && this.wheelieActive,
      wheelieAngle: WHEELIE_BALANCE.enabled ? Math.round(this.wheelieAngle * 1000) / 1000 : 0,
      wheelieWarning: WHEELIE_BALANCE.enabled && this.wheelieWarningActive,
      wheeliePendingNitro: WHEELIE_BALANCE.enabled ? Math.round(this.wheeliePendingNitro) : 0,
      wanted: Math.round(this.pWanted),
      wantedLevel: this.getWantedLevel(),
      activePoliceCount,
      airborne: this.pAirborne,
      policeActive,
      inTunnel: this.playerInTunnel,
      offRadar: this.playerInTunnel && this.pWanted >= RACE_PRESSURE_BALANCE.wantedMinChase,
      trackId: this.track.config.id,
      trackName: this.track.config.name,
      timeOfDayPhase: this.timeOfDayPhase,
      timeOfDayBlend: Math.round(this.timeOfDayBlend * 1000) / 1000,
      musicGenre: this.audio.getGenre(),
      cameraMode: this.cameraMode,
      mobileControlMode: this.input.getMobileControlMode(),
      riderId: this.riderId,
      bikeId: this.bikeId,
      raceTime: this.pRaceTime,
      countdown: Math.ceil(Math.max(0, this.countdownTimer)),
      topSpeedKmh: this.pTopSpeedKmh,
      nearMisses: this.pNearMisses,
      player: {
        s: this.pS,
        lateral: this.pLateral,
        height: this.pHeight,
        speed: this.pSpeed,
        lean: this.pLean,
        pitch: this.pAirPitch,
      },
      rivals: this.rivals.map((r) => ({
        id: r.character.id,
        name: r.character.name,
        archetype: r.character.archetype,
        s: Math.round(r.s * 10) / 10,
        lateral: Math.round(r.lateral * 100) / 100,
        height: Math.round(r.height * 100) / 100,
        airborne: r.airborne,
        speed: Math.round(r.speed * 100) / 100,
        nitro: Math.round(r.nitro),
        turboActive: r.turboActive,
        nitroMode: r.nitroMode,
        seekingTarget: r.seekingTarget,
        oncoming: r.oncoming,
        rubberBandMult: Math.round(r.rubberBandMult * 1000) / 1000,
        preferredLaneOffset: r.character.preferredLaneOffset,
      })),
    };
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResizeBound);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.clearTrackEntities();
    this.input.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
