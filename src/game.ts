import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  TrackSystem,
  ROAD_HALF_WIDTH,
  MEDIAN_HALF_WIDTH,
  SIDEWALK_WIDTH,
  CARRIAGEWAY_CENTER,
  SUNSET_FOG_COLOR,
  SUNSET_FOG_DENSITY,
} from './track';
import { RacingAudio } from './audio';
import { InputManager } from './input';
import { warmupShaders } from './shaderWarmup';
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
  type TrackSample,
  type TurboPickup,
} from './types';

const SHOW_RIVAL_NITRO_DEBUG = false;

type RivalNitroDebugState = 'READY' | 'NITRO!' | 'SUPER AZUL!' | 'CD' | 'HOLD';

interface RivalAgent {
  character: CharacterConfig;
  s: number;
  lateral: number;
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
  underglowMat: THREE.MeshBasicMaterial;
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
  speed: number; // positive = same dir, negative = oncoming
  nearMissed: boolean;
  mesh: THREE.Group;
}

type PoliceState = 'inactive' | 'chasing' | 'attacking' | 'evaded';

interface PoliceAgent {
  state: PoliceState;
  active: boolean;
  s: number;
  lateral: number;
  speed: number;
  attackSide: number;
  attackTimer: number;
  ramCooldown: number;
  stunTimer: number;
  mesh: THREE.Group;
  redGlow: THREE.Mesh;
  blueGlow: THREE.Mesh;
  redHalo: THREE.Mesh;
  blueHalo: THREE.Mesh;
  beacon: THREE.Object3D;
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
  onCallout: (text: string, style?: 'cyan' | 'gold' | 'warn') => void;
  onScreenChange: (screen: GameScreen) => void;
  onCrashFlash: () => void;
  onMusicChange: (genre: MusicGenre) => void;
  onCameraChange: (mode: CameraMode) => void;
  onCountdown?: (label: string | null, isGo?: boolean) => void;
  onReady: () => void;
}

const TOTAL_LAPS = 3;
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
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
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

  // Player state
  private pS = 10;
  private pLateral = 12.6;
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
  private pWanted = 0; // 0..100
  private pWantedDecayDelay = 0;
  private policeSpawnTimer = 12;
  private policeCalloutCooldown = 0;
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

  // Starting grid countdown state
  private countdownTimer = 0;
  private lastCountdownStage = '';
  private goBannerTimer = 0;

  // Player visuals
  private playerRoot = new THREE.Group();
  private playerBlobShadow: THREE.Mesh;
  private playerBikeModel: THREE.Group | null = null;
  private playerWheelF: THREE.Object3D | null = null;
  private playerWheelR: THREE.Object3D | null = null;
  private flameLeft: THREE.Group | null = null;
  private flameRight: THREE.Group | null = null;
  private flameOuterMat: THREE.MeshBasicMaterial | null = null;
  private flameInnerMat: THREE.MeshBasicMaterial | null = null;

  // Shared lightweight geometries & emissive/shadow materials (zero per-instance duplication)
  private blobShadowTex: THREE.CanvasTexture;
  private blobShadowGeo: THREE.PlaneGeometry;
  private blobShadowMat: THREE.MeshBasicMaterial;
  private sharedHeadlightMat: THREE.MeshStandardMaterial;
  private sharedTaillightMat: THREE.MeshStandardMaterial;
  private sharedTaillightAmberMat: THREE.MeshStandardMaterial;
  private playerFlameOuterGeo: THREE.ConeGeometry;
  private playerFlameInnerGeo: THREE.ConeGeometry;
  private rivalUnderglowGeo: THREE.CircleGeometry;
  private rivalTrailGeo: THREE.BoxGeometry;
  private rivalNitroTrailGeo: THREE.BoxGeometry;
  private rivalMarkerConeGeo: THREE.ConeGeometry;
  private rivalMarkerRingGeo: THREE.RingGeometry;
  private rivalFlameOuterGeo: THREE.ConeGeometry;
  private rivalFlameInnerGeo: THREE.ConeGeometry;
  private policeRedMat: THREE.MeshStandardMaterial | null = null;
  private policeBlueMat: THREE.MeshStandardMaterial | null = null;
  private policeWhiteMat: THREE.MeshStandardMaterial | null = null;
  private policeBeaconMat: THREE.MeshBasicMaterial | null = null;
  private flareSmokeMats: [THREE.MeshBasicMaterial[], THREE.MeshBasicMaterial[]] = [[], []];

  // AI & World entities
  private rivals: RivalAgent[] = [];
  private traffic: TrafficAgent[] = [];
  private police: PoliceAgent[] = [];
  private pickups: TurboPickup[] = [];
  private flares: FlareHazard[] = [];
  private flareSmoke: FlareSmokePuff[] = [];
  private sidewalkProps: SidewalkProp[] = [];
  private sparks: SparkParticle[] = [];
  private energyParticles: EnergyParticle[] = [];
  private energyMatCyan: THREE.MeshBasicMaterial | null = null;
  private energyMatRed: THREE.MeshBasicMaterial | null = null;
  private energyMatBlue: THREE.MeshBasicMaterial | null = null;

  // Helicopter
  private heliGroup: THREE.Group | null = null;
  private heliMainRotor: THREE.Object3D | null = null;
  private heliTailRotor: THREE.Object3D | null = null;
  private heliSpotCone: THREE.Mesh | null = null;
  private heliFlareTimer = 3.2;

  // Reusable math temporaries (zero per-frame GC)
  private tmpSample: TrackSample = {
    pos: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    right: new THREE.Vector3(),
    up: new THREE.Vector3(),
    curvature: 0,
    slopeAngle: 0,
  };
  private tmpBasis = new THREE.Matrix4();
  private tmpCamPos = new THREE.Vector3();
  private tmpCamLook = new THREE.Vector3();
  private tmpVec = new THREE.Vector3();
  private tmpNegRight = new THREE.Vector3();
  private currentCamPos = new THREE.Vector3(0, 4, -10);
  private currentCamLook = new THREE.Vector3(0, 1.5, 20);

  private hudEmitTimer = 0;

  constructor(canvas: HTMLCanvasElement, callbacks: HudCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Mobile optimization: cap pixel ratio to 1.5 across all devices
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    // Lightweight lighting: disable heavy real-time shadow map passes in favor of soft asphalt blob shadows
    this.renderer.shadowMap.enabled = false;

    this.scene = new THREE.Scene();
    // Exponential sunset horizon fog harmonized with the warm golden-coral horizon
    this.scene.fog = new THREE.FogExp2(SUNSET_FOG_COLOR, SUNSET_FOG_DENSITY);

    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / Math.max(1, window.innerHeight), 0.25, 2000);

    // Post-processing (half-res subtle bloom for neon, emissive lights & sunset glow)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5)),
      0.26,
      0.4,
      0.92
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Lightweight sunset lighting: warm tropical sky/ground hemisphere + non-shadow-casting directional sun
    const hemi = new THREE.HemisphereLight(0xffb88c, 0x3a2458, 1.92);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffae66, 3.05);
    this.sunLight.castShadow = false;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Shared soft circular blob shadow texture, geometry & material
    this.blobShadowTex = this.createBlobShadowTexture();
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

    // Shared emissive vehicle light materials (headlights & taillights without dynamic PointLights/SpotLights)
    this.sharedHeadlightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8e6,
      emissive: 0xfff0c2,
      emissiveIntensity: 3.2,
      roughness: 0.15,
      metalness: 0.1,
    });
    this.sharedTaillightMat = new THREE.MeshStandardMaterial({
      color: 0xff2233,
      emissive: 0xff1122,
      emissiveIntensity: 3.4,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.sharedTaillightAmberMat = new THREE.MeshStandardMaterial({
      color: 0xff9911,
      emissive: 0xff7700,
      emissiveIntensity: 2.2,
      roughness: 0.2,
      metalness: 0.1,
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

    this.rivalUnderglowGeo = new THREE.CircleGeometry(1.18, 18);
    this.rivalUnderglowGeo.rotateX(-Math.PI / 2);
    this.rivalTrailGeo = new THREE.BoxGeometry(0.08, 0.08, 2.2);
    this.rivalNitroTrailGeo = new THREE.BoxGeometry(0.36, 0.14, 3.0);
    this.rivalNitroTrailGeo.translate(0, 0, -1.5);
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
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(Math.floor(w * 0.5), Math.floor(h * 0.5));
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

    this.bikeTemplates = {
      scooter: scooterGltf.scene,
      esportiva: bikeGltf.scene,
      cross: crossGltf.scene,
    };

    // Build coastal world with wide boulevard, frequent median crossovers, rideable sidewalks & ramp trucks
    this.track.buildEnvironment(
      this.scene,
      this.renderer,
      asphaltTex,
      buildingTex,
      palmGltf.scene,
      rampTruckGltf.scene
    );

    // Setup Player Bike & Rider (live-swappable on start screen!) + soft asphalt blob shadow
    this.scene.add(this.playerRoot);
    this.scene.add(this.playerBlobShadow);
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
      composer: this.composer,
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
          m.emissiveIntensity = 1.6;
          o.material = m;
        }
      }
    });

    this.playerBikeModel = bike;
    this.playerWheelF = bike.getObjectByName('WheelFront') ?? null;
    this.playerWheelR = bike.getObjectByName('WheelRear') ?? null;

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

    // Remove previous rival meshes, blob shadows & dispose debug textures if roster is being rebuilt
    for (const prev of this.rivals) {
      if (prev.debugLabelTex) prev.debugLabelTex.dispose();
      this.scene.remove(prev.mesh);
      this.scene.remove(prev.blobShadow);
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
            tinted.emissiveIntensity = 0.38;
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
            acc.emissiveIntensity = 2.4;
            o.material = acc;
          }
        }
      });

      // 1. Vibrant neon underglow pool beneath the rival bike
      const glowMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const underglow = new THREE.Mesh(this.rivalUnderglowGeo, glowMat);
      underglow.position.set(0, 0.06, 0);
      underglow.scale.set(0.85, 1, 1.55);
      clone.add(underglow);

      // 2. Twin glowing neon taillight ribbons trailing behind the bike
      const trailMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      for (const tx of [-0.18, 0.18]) {
        const trail = new THREE.Mesh(this.rivalTrailGeo, trailMat);
        trail.position.set(tx, 0.88, -2.05);
        clone.add(trail);
      }

      // 2b. Dedicated luminous nitro trail ribbon behind exhaust (red-orange for N1, electric blue for N2)
      const nitroTrailMat = new THREE.MeshBasicMaterial({
        color: 0xff5500,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const nitroTrailMesh = new THREE.Mesh(this.rivalNitroTrailGeo, nitroTrailMat);
      nitroTrailMesh.position.set(0, 0.56, -1.15);
      nitroTrailMesh.visible = false;
      clone.add(nitroTrailMesh);

      // 3. Floating overhead Rival Marker (inverted glowing chevron + ring)
      const markerGroup = new THREE.Group();
      const markerMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.92,
      });
      const cone = new THREE.Mesh(this.rivalMarkerConeGeo, markerMat);
      const ring = new THREE.Mesh(this.rivalMarkerRingGeo, glowMat);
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
      this.rivals.push({
        character: char,
        s: 20,
        lateral: CARRIAGEWAY_CENTER + char.preferredLaneOffset * 4.8,
        targetLateral: CARRIAGEWAY_CENTER + char.preferredLaneOffset * 4.8,
        height: 0,
        vy: 0,
        airborne: false,
        airPitch: 0,
        speed: 0,
        lean: 0,
        laneTimer: 0.8 + idx * 0.35,
        linePhase: idx * 1.37,
        oncoming: false,
        oncomingTimer: 0,
        rubberBandMult: 1.0,
        inFarAheadBand: false,
        nitro: 35,
        turboActive: false,
        nitroMode: 'none',
        turboTimer: 0,
        turboCooldown: 2.5 + idx * 0.9,
        landingBoostTimer: 0,
        boostVisualTimer: 0,
        recentDodgeTimer: 0,
        recentCurveTimer: 0,
        seekingTarget: 'none',
        pickupCooldowns: new Map(),
        rampCooldowns: new Map(),
        mistakeTimer: 0,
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
        underglowMat: glowMat,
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
    // Grid start for 5 rivals lined up in wider, more spaced-out MotoGP-style boxes ahead of the player
    const gridSlots = [
      { s: 40, lat: 5.8 },
      { s: 34, lat: 12.6 },
      { s: 28, lat: 5.8 },
      { s: 22, lat: 12.6 },
      { s: 16, lat: 5.8 },
    ];
    this.rivals.forEach((r, i) => {
      const slot = gridSlots[i] ?? { s: 16 + i * 6, lat: CARRIAGEWAY_CENTER };
      r.s = slot.s;
      r.lateral = slot.lat;
      r.targetLateral = CARRIAGEWAY_CENTER + r.character.preferredLaneOffset * 4.8;
      r.height = 0;
      r.vy = 0;
      r.airborne = false;
      r.airPitch = 0;
      r.speed = 0;
      r.lean = 0;
      r.laneTimer = 0.7 + i * 0.3;
      r.oncoming = false;
      r.oncomingTimer = 0;
      r.rubberBandMult = 1.0;
      r.inFarAheadBand = false;
      r.nitro = 35;
      r.turboActive = false;
      r.nitroMode = 'none';
      r.turboTimer = 0;
      r.turboCooldown = 2.5 + i * 0.9;
      r.landingBoostTimer = 0;
      r.boostVisualTimer = 0;
      r.recentDodgeTimer = 0;
      r.recentCurveTimer = 0;
      r.seekingTarget = 'none';
      r.pickupCooldowns.clear();
      r.rampCooldowns.clear();
      r.mistakeTimer = 0;
      r.flameLeft.visible = false;
      r.flameRight.visible = false;
      r.nitroTrailMesh.visible = false;
      r.trailMat.color.setHex(r.character.colors.accentHex);
      r.trailMat.opacity = 0.65;
      r.underglowMat.color.setHex(r.character.colors.accentHex);
      r.underglowMat.opacity = 0.52;
      r.debugLabelLastKey = '';
      if (r.debugLabelSprite) {
        r.debugLabelSprite.visible = false;
      }
    });
  }

  private setupTraffic(template: THREE.Group): void {
    // High-contrast bright white, pearl, silver, and light grey civilian car finishes so silhouettes pop clearly against dark asphalt
    const colors = [0xffffff, 0xf1f5f9, 0xe2e8f0, 0xd8e1eb, 0xf8fafc, 0xcbd5e1, 0xe6ecf4];
    // Reduced traffic count (10 cars total: 5 oncoming on left carriageway, 5 forward on right carriageway)
    const count = 10;
    const lanes = [-13.0, -5.4, 5.4, 13.0];

    // Reuse shared materials across all civilian traffic cars (zero duplicate per-car material allocations)
    const bodyMatCache = new Map<number, THREE.MeshStandardMaterial>();
    let sharedTrimMat: THREE.MeshStandardMaterial | null = null;
    let sharedGlassMat: THREE.MeshStandardMaterial | null = null;

    for (let i = 0; i < count; i++) {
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
              tinted.color.setHex(hex);
              tinted.metalness = 0.22;
              tinted.roughness = 0.28;
              tinted.emissive.setHex(hex);
              tinted.emissiveIntensity = 0.16;
              bodyMatCache.set(hex, tinted);
            }
            o.material = tinted;
          } else if (mat.name === 'CarTrim') {
            if (!sharedTrimMat) {
              sharedTrimMat = mat.clone();
              sharedTrimMat.color.setHex(0x525a68);
              sharedTrimMat.roughness = 0.45;
            }
            o.material = sharedTrimMat;
          } else if (mat.name === 'CarGlass') {
            if (!sharedGlassMat) {
              sharedGlassMat = mat.clone();
              sharedGlassMat.color.setHex(0x2c3e5a);
              sharedGlassMat.metalness = 0.35;
              sharedGlassMat.roughness = 0.12;
              sharedGlassMat.emissive.setHex(0x261d38);
              sharedGlassMat.emissiveIntensity = 0.18;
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

      const laneIdx = i % lanes.length;
      const oncoming = laneIdx < 2; // Left two lanes oncoming, right two lanes forward
      this.scene.add(clone);
      this.traffic.push({
        s: 140 + (i / count) * (this.track.totalLength - 180),
        lateral: lanes[laneIdx],
        speed: oncoming ? -(17.5 + (i % 3) * 2.5) : 20.0 + (i % 3) * 2.5,
        nearMissed: false,
        mesh: clone,
      });
    }
  }

  private setupPolice(template: THREE.Group): void {
    // Pool of 3 rear-pursuit police interceptors sharing geometries & synchronized siren materials
    const groundGlowGeo = new THREE.CircleGeometry(3.4, 20);
    groundGlowGeo.rotateX(-Math.PI / 2);
    const haloGeo = new THREE.SphereGeometry(0.68, 12, 10);
    const beaconGeo = new THREE.OctahedronGeometry(0.34, 0);

    const redGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff1a33,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const blueGlowMat = new THREE.MeshBasicMaterial({
      color: 0x1a75ff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const redHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff2244,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const blueHaloMat = new THREE.MeshBasicMaterial({
      color: 0x2288ff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.policeBeaconMat = new THREE.MeshBasicMaterial({
      color: 0xff2244,
      transparent: true,
      opacity: 0.9,
    });

    for (let i = 0; i < 3; i++) {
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

      // Soft asphalt blob shadow beneath each police interceptor (shared geometry & material)
      const blobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
      blobShadow.position.set(0, 0.035, 0);
      blobShadow.scale.set(3.1, 1, 5.8);
      clone.add(blobShadow);

      // Alternating red & blue siren light pools projected on the asphalt
      const redGlow = new THREE.Mesh(groundGlowGeo, redGlowMat);
      redGlow.position.set(-1.1, 0.08, -0.2);
      clone.add(redGlow);

      const blueGlow = new THREE.Mesh(groundGlowGeo, blueGlowMat);
      blueGlow.position.set(1.1, 0.08, -0.2);
      clone.add(blueGlow);

      // Bright volumetric halo orbs over the roof lightbar so cruisers stand out
      const redHalo = new THREE.Mesh(haloGeo, redHaloMat);
      redHalo.position.set(-0.46, 1.66, -0.14);
      clone.add(redHalo);

      const blueHalo = new THREE.Mesh(haloGeo, blueHaloMat);
      blueHalo.position.set(0.46, 1.66, -0.14);
      clone.add(blueHalo);

      // Floating flashing police diamond beacon above cruiser
      const beacon = new THREE.Mesh(beaconGeo, this.policeBeaconMat);
      beacon.position.set(0, 2.75, -0.14);
      clone.add(beacon);

      clone.visible = false;
      this.scene.add(clone);
      this.police.push({
        state: 'inactive',
        active: false,
        s: -200,
        lateral: i % 2 === 0 ? 5.4 : 13.0,
        speed: 60,
        attackSide: i % 2 === 0 ? -1 : 1,
        attackTimer: 0,
        ramCooldown: 0,
        stunTimer: 0,
        mesh: clone,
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

    // Visible volumetric-style spotlight cone pointing downward onto the highway
    const coneGeo = new THREE.ConeGeometry(6.8, 24, 20, 1, true);
    coneGeo.translate(0, -12, 0);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xfff2cc,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.heliSpotCone = new THREE.Mesh(coneGeo, coneMat);
    this.heliSpotCone.position.set(0, 0.5, 1.8);
    heli.add(this.heliSpotCone);

    this.scene.add(heli);

    // Pool of 6 glowing red helicopter flares with bright ember tip & pulsing ground ring
    const flareGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.68, 8);
    const flareMat = new THREE.MeshStandardMaterial({
      color: 0xff2244,
      emissive: 0xff1e3c,
      emissiveIntensity: 5.2,
    });
    const tipGeo = new THREE.SphereGeometry(0.28, 8, 8);
    const tipMat = new THREE.MeshBasicMaterial({
      color: 0xffa8b8,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringGeo = new THREE.RingGeometry(0.45, 1.55, 18);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff3b58,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (let i = 0; i < 6; i++) {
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

  private emitFlareSmoke(worldPos: THREE.Vector3): void {
    for (const p of this.flareSmoke) {
      if (p.life <= 0) {
        p.maxLife = 0.85 + Math.random() * 0.32;
        p.life = p.maxLife;
        p.baseScale = 0.72 + Math.random() * 0.48;
        p.mesh.position.set(
          worldPos.x + (Math.random() - 0.5) * 0.24,
          worldPos.y + 0.62,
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
    const count = 18;
    // Place pickups cleanly across wider lanes + occasional oncoming & beachfront sidewalk bonuses
    const lanes = [5.0, 9.2, 13.4, 5.4, 12.8, -9.2, 19.4];
    const haloGeo = new THREE.SphereGeometry(0.52, 12, 10);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x44f4ff,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < count; i++) {
      const clone = template.clone(true);
      const pulseHalo = new THREE.Mesh(haloGeo, haloMat);
      pulseHalo.visible = false;
      clone.add(pulseHalo);
      this.scene.add(clone);
      this.pickups.push({
        id: i,
        s: 65 + (i / count) * (this.track.totalLength - 85),
        lateral: lanes[i % lanes.length],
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

    const makePropMesh = (kind: SidewalkPropKind, colorIdx: number): THREE.Group => {
      const g = new THREE.Group();
      const cMat = canopyMats[colorIdx % canopyMats.length];

      if (kind === 'barraca') {
        // Beach kiosk / stall (barraca de praia) with counter, 4 bamboo posts & striped awning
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
        // Beach umbrella (guarda-sol)
        const pole = new THREE.Mesh(umbPoleGeo, metalMat);
        pole.position.set(0, 1.12, 0);
        g.add(pole);
        const top = new THREE.Mesh(umbTopGeo, cMat);
        top.position.set(0, 2.22, 0);
        top.castShadow = true;
        g.add(top);
      } else if (kind === 'cadeira') {
        // Beach lounge chair (cadeira de praia)
        const base = new THREE.Mesh(chairBaseGeo, cMat);
        base.position.set(0, 0.30, 0);
        const back = new THREE.Mesh(chairBackGeo, whiteMat);
        back.position.set(0, 0.62, -0.62);
        back.rotation.x = -0.35;
        g.add(base, back);
      } else {
        // Traffic cone (cone)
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

    const kindsRight: SidewalkPropKind[] = ['barraca', 'guardasol', 'cadeira', 'guardasol', 'cone'];
    const sTemp = this.track.sample(0);
    const basis = new THREE.Matrix4();
    let id = 0;

    // 40 props along the right beachfront sidewalk (calçada da praia)
    const rightCount = 40;
    for (let i = 0; i < rightCount; i++) {
      const s = 48 + (i / rightCount) * (this.track.totalLength - 65);
      const kind = kindsRight[i % kindsRight.length];
      const lateral =
        kind === 'barraca'
          ? ROAD_HALF_WIDTH + 3.4
          : kind === 'cone'
          ? ROAD_HALF_WIDTH + 1.3
          : ROAD_HALF_WIDTH + 2.2 + ((i * 7) % 3) * 0.9;
      const radius = kind === 'barraca' ? 1.85 : kind === 'guardasol' ? 1.35 : 1.05;

      const mesh = makePropMesh(kind, i);
      this.track.sample(s, sTemp);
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
    }

    // 16 cones & umbrellas along the left (city) sidewalk
    const leftCount = 16;
    for (let i = 0; i < leftCount; i++) {
      const s = 90 + (i / leftCount) * (this.track.totalLength - 110);
      const kind: SidewalkPropKind = i % 3 === 0 ? 'guardasol' : 'cone';
      const lateral = -(ROAD_HALF_WIDTH + (kind === 'cone' ? 1.4 : 2.9));
      const radius = kind === 'guardasol' ? 1.35 : 1.05;

      const mesh = makePropMesh(kind, i + 2);
      this.track.sample(s, sTemp);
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

  private resetRaceState(activeRace: boolean): void {
    // Player lines up in slot 6 of the staggered starting grid facing the JUNIORS MOTO RACING gantry
    this.pS = 10;
    this.pLateral = 12.6;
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
    this.pWanted = 0;
    this.pWantedDecayDelay = 0;
    this.policeSpawnTimer = 14.0;
    this.policeCalloutCooldown = 0;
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
    this.heliFlareTimer = 3.5;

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
      p.active = false;
      p.s = this.pS - 120;
      p.lateral = i % 2 === 0 ? 5.4 : 13.0;
      p.speed = 54;
      p.attackSide = i % 2 === 0 ? -1 : 1;
      p.attackTimer = 0;
      p.ramCooldown = 0;
      p.stunTimer = 0;
      p.mesh.visible = false;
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
      f.smokeTimer = 0;
      f.mesh.visible = false;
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

  private addWanted(amount: number): void {
    const prevLevel = this.getWantedLevel();
    this.pWanted = Math.min(100, this.pWanted + amount);
    this.pWantedDecayDelay = 8.0;
    // Speed up next police spawn when wanted spikes
    const wantedNorm = this.pWanted / 100;
    const targetMaxWait = 16.0 - wantedNorm * 12.5;
    if (this.policeSpawnTimer > targetMaxWait) {
      this.policeSpawnTimer = Math.max(1.2, targetMaxWait * 0.65);
    }
    const newLevel = this.getWantedLevel();
    if (newLevel > prevLevel && newLevel >= 2 && this.policeCalloutCooldown <= 0) {
      this.callbacks.onCallout(`PROCURADO ★${newLevel}!`, 'warn');
      this.policeCalloutCooldown = 2.0;
    }
  }

  private getWantedLevel(): number {
    if (this.pWanted <= 0.5) return 0;
    return Math.min(5, Math.ceil(this.pWanted / 20));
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

      // Keep shadow frustum centered on player bike
      this.sunLight.position.set(
        this.playerRoot.position.x - 36,
        this.playerRoot.position.y + 24,
        this.playerRoot.position.z + 42
      );
      this.sunLight.target.position.copy(this.playerRoot.position);
      this.sunLight.target.updateMatrixWorld();

      this.composer.render();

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
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  private stepAmbientWorld(dt: number): void {
    for (const t of this.traffic) {
      t.s = this.track.wrapS(t.s + t.speed * dt);
    }
    this.syncVisuals(dt);
  }

  private triggerFullNitro(availablePool: number): void {
    if (this.pAirborne || availablePool < 5) return;
    this.pTurbo = 0;
    this.audio.playTurboBurst();
    if (availablePool > 50) {
      // Super Nitro (>50%): stronger, longer-lasting acceleration + blue exhaust fire!
      this.pNitroMode = 'blue';
      this.nitroBurstTimer = 1.85 + (availablePool / 100) * 1.45;
      this.pTurboActive = true;
      this.pSpeed += 12.5;
      this.pShake = Math.max(this.pShake, 0.25);
      this.callbacks.onCallout('SUPER NITRO AZUL!', 'cyan');
    } else {
      // Standard full drain (<=50%): standard red exhaust boost
      this.pNitroMode = 'red';
      this.nitroBurstTimer = 1.1 + (availablePool / 50) * 0.65;
      this.pTurboActive = true;
      this.pSpeed += 7.5;
      this.callbacks.onCallout('NITRO TOTAL!', 'gold');
    }
  }

  private stepSimulation(dt: number): void {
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
            r.speed = PLAYER_LAUNCH_SPEED * (0.90 + 0.12 * r.character.accelMod);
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
    if (this.pShake > 0) this.pShake = Math.max(0, this.pShake - dt * 3.5);

    const riderCfg = this.getActiveRider();
    const bikeCfg = this.getActiveBike();
    const speedStatMult = bikeCfg.maxSpeedMult * riderCfg.topSpeedMod;
    const handlingStatMult = bikeCfg.steerMult * riderCfg.handlingMod;
    const onSidewalk = Math.abs(this.pLateral) > ROAD_HALF_WIDTH;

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
        if (!this.pAirborne && this.pTurbo >= 5) {
          this.nitroPreTapAmount = this.pTurbo;
          this.nitroLastTapTime = this.pRaceTime;
          this.pTurbo = Math.max(0, this.pTurbo - 25);
          this.pNitroMode = 'red';
          this.nitroBurstTimer = 1.05;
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
    const curSample = this.track.sample(this.pS, this.tmpSample);
    const slopeSin = Math.sin(curSample.slopeAngle); // >0 uphill (subida), <0 downhill (descida)
    const slopeTopSpeedMult = this.pAirborne ? 1.0 : 1.0 - slopeSin * 1.45;

    const sidewalkSpeedMult = onSidewalk ? bikeCfg.sidewalkGrip : 1.0;
    const baseMaxSpeed = this.pNitroMode === 'blue' ? 85 : this.pNitroMode === 'red' ? 71 : PLAYER_BASE_NORMAL_SPEED;
    const baseAccel = this.pNitroMode === 'blue' ? 51 : this.pNitroMode === 'red' ? 36 : PLAYER_BASE_NORMAL_ACCEL;
    const maxSpeed = baseMaxSpeed * speedStatMult * sidewalkSpeedMult * slopeTopSpeedMult;
    const accel = baseAccel * bikeCfg.accelMult * riderCfg.accelMod;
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

    const prevLateral = this.pLateral;
    const baseSteerRate = this.pAirborne ? 6.5 : this.pDrifting ? 20.5 : 15.2;
    const steerRate = baseSteerRate * handlingStatMult;
    const curveGripDiv = riderCfg.specialPerk.kind === 'curveGrip' ? riderCfg.specialPerk.value : 1.0;
    const centrifugal = (-curSample.curvature * this.pSpeed * this.pSpeed * 0.017) / curveGripDiv;
    const targetLatVel = inp.steer * steerRate * speedFactor + (this.pAirborne ? 0 : centrifugal);
    this.pLatVel += (targetLatVel - this.pLatVel) * Math.min(1, dt * (this.pDrifting ? 7.8 : 11.0));
    this.pLateral += this.pLatVel * dt;

    // Accentuated motorcycle + rider lean into steering and sweeping curves (visual-only)
    const steerLean = -inp.steer * (this.pDrifting ? 0.68 : 0.54) * Math.max(0.35, speedFactor);
    const curveLean = Math.max(-0.16, Math.min(0.16, -curSample.curvature * this.pSpeed * 0.42)) * speedFactor;
    const targetLean = Math.max(-0.74, Math.min(0.74, steerLean + curveLean));
    this.pLean += (targetLean - this.pLean) * Math.min(1, dt * 12.0);
    const targetDrift = this.pDrifting ? -inp.steer * 0.30 : 0;
    this.pDriftAngle += (targetDrift - this.pDriftAngle) * Math.min(1, dt * 9);

    // Advance along track spline
    this.pS += this.pSpeed * dt;

    // 4. Outer sidewalk guardrails (allow riding freely onto both sidewalks!) & Central Median bounce
    const maxLat = ROAD_HALF_WIDTH + SIDEWALK_WIDTH - 0.85;
    if (this.pLateral < -maxLat) {
      this.pLateral = -maxLat;
      if (this.pLatVel < -1.5) {
        this.pLatVel = Math.max(4.5, -this.pLatVel * 0.55);
        this.pSpeed *= 0.95;
        this.pShake = 0.3;
        this.emitSparks(this.playerRoot.position, 6, 6);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.25;
        }
      }
    } else if (this.pLateral > maxLat) {
      this.pLateral = maxLat;
      if (this.pLatVel > 1.5) {
        this.pLatVel = Math.min(-4.5, -this.pLatVel * 0.55);
        this.pSpeed *= 0.95;
        this.pShake = 0.3;
        this.emitSparks(this.playerRoot.position, 6, 6);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.25;
        }
      }
    }

    // Physical central median bounce when grounded and not in a crossing gap
    const medianBound = MEDIAN_HALF_WIDTH + 0.65;
    if (!this.pAirborne && this.pHeight < 0.48 && !this.track.isMedianGap(this.pS)) {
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
      const scrapingMedian = !this.track.isMedianGap(this.pS) && absLat <= medianBound + 0.55;
      const scrapingSidewalkCurb = Math.abs(absLat - ROAD_HALF_WIDTH) < 0.42;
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
          .addScaledVector(curSample.right, sparkSide)
          .addScaledVector(curSample.up, 0.22);
        this.emitSparks(this.tmpVec, 2, 4.2);
      }
    }

    // 5. Semi-Truck Stunt Ramps & Sidewalk Ground Elevation + Mid-Air Pitching Mechanic
    const wrappedS = this.track.wrapS(this.pS);
    let rampFloor = Math.abs(this.pLateral) > ROAD_HALF_WIDTH ? 0.11 : 0;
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
        this.addWanted(pr.kind === 'barraca' ? 12 : pr.kind === 'guardasol' ? 10 : 8);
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
    const minRivalLat = MEDIAN_HALF_WIDTH + 1.6;
    const maxRivalLat = ROAD_HALF_WIDTH - 1.6;
    const rightLanes = [4.4, 7.6, 10.8, 14.0];
    const leftLanes = [-13.4, -9.2, -5.0];

    const clampRivalToSide = (lat: number, oncoming: boolean, allowMedianCross: boolean): number => {
      if (allowMedianCross) {
        return Math.max(-maxRivalLat, Math.min(maxRivalLat, lat));
      }
      return oncoming
        ? Math.max(-maxRivalLat, Math.min(-minRivalLat, lat))
        : Math.max(minRivalLat, Math.min(maxRivalLat, lat));
    };

    for (let ri = 0; ri < this.rivals.length; ri++) {
      const r = this.rivals[ri];
      const ch = r.character;
      const arch = ch.archetype;
      const prevS = r.s;
      const prevLat = r.lateral;
      const rWrapped = this.track.wrapS(r.s);
      const gap = this.pS - r.s; // >0 rival behind player, <0 rival ahead of player

      if (r.mistakeTimer > 0) r.mistakeTimer = Math.max(0, r.mistakeTimer - dt);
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

      const lookSample = this.track.sample(r.s + 24, this.tmpSample);
      const absCurv = Math.abs(lookSample.curvature);
      if (absCurv > 0.0022) {
        r.recentCurveTimer = 1.6;
      }

      // 7a. Obstacle & rival scanning (archetype-tuned lookahead & oncoming awareness)
      // Note: ramps are rideable stunt targets, not obstacles; airborne rivals clear traffic beneath them
      const baseLookDist = arch === 'tecnico' ? 74 : arch === 'constante' ? 60 : 50;
      const dodgeLookDist =
        ch.specialPerk.kind === 'earlyDodge' ? baseLookDist * ch.specialPerk.value : baseLookDist;
      const clearancePad = arch === 'tecnico' ? 1.45 : arch === 'constante' ? 1.25 : 1.05;
      const airborneOverTraffic = r.airborne && r.height >= 1.2;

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
        const effLook = oncomingTraffic ? lookDist + 26 : lookDist;
        if (ahead > 1.2 && ahead < effLook) {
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
        scanObstacle(t.s, t.lateral, 1.35, dodgeLookDist, t.speed < 0, true);
        // Subtle near-miss nitro bonus for rivals with nearMissNitro perk
        if (ch.specialPerk.kind === 'nearMissNitro' && r.height < 1.45) {
          const dsT = Math.abs(this.signedTrackDelta(t.s, rWrapped));
          const dlT = Math.abs(r.lateral - t.lateral);
          if (dsT < 2.2 && dlT > 1.5 && dlT < 2.9) {
            r.nitro = Math.min(100, r.nitro + 6 * ch.nitroChargeMod * ch.specialPerk.value * dt);
          }
        }
      }
      for (const p of this.police) {
        if (p.active) scanObstacle(this.track.wrapS(p.s), p.lateral, 1.5, dodgeLookDist, false, true);
      }
      for (let rj = 0; rj < this.rivals.length; rj++) {
        if (ri === rj) continue;
        const other = this.rivals[rj];
        const diffS = other.s - r.s;
        if (diffS > 0.8 && diffS < 28 && Math.abs(other.height - r.height) < 1.3) {
          scanObstacle(this.track.wrapS(other.s), other.lateral, 1.35, 30);
          if (Math.abs(other.lateral - r.lateral) < 2.2 && other.speed < r.speed + 2.0) {
            slowerRivalAhead = true;
          }
        }
      }

      // 7c. 3-tier smooth, discreet rubber-banding (0% near player; +5%..+12% far behind; -5%..-10% far ahead)
      let targetRubberBand = 1.0;
      if (gap > 55) {
        if (gap < 80) {
          targetRubberBand = 1.0 + 0.05 * ((gap - 55) / 25);
        } else {
          const t = Math.min(1, (gap - 80) / 120);
          targetRubberBand = 1.05 + 0.07 * t;
        }
      } else if (gap < -75) {
        const lead = -gap;
        if (lead < 105) {
          targetRubberBand = 1.0 - 0.05 * ((lead - 75) / 30);
        } else {
          const t = Math.min(1, (lead - 105) / 125);
          targetRubberBand = 0.95 - 0.05 * t;
        }
      }
      r.rubberBandMult += (targetRubberBand - r.rubberBandMult) * Math.min(1, dt * 1.4);

      const baseCruiseSpeed = PLAYER_BASE_NORMAL_SPEED * ch.topSpeedMod;
      const inFarAheadBand = gap < -75 || r.rubberBandMult < 0.995;
      r.inFarAheadBand = inFarAheadBand;
      const rivalLap = Math.floor(r.s / this.track.totalLength) + 1;

      // 7b. Rival 2-level nitro charging & archetype-driven firing (Level 1: 25% red; Level 2: >50% full blue)
      if (r.turboActive) {
        r.turboTimer -= dt;
        // Cut off nitro if rival pushes deep into the "far ahead" band so they never disappear off the map
        if (r.turboTimer <= 0 || gap < -88) {
          const wasBlue = r.nitroMode === 'blue';
          r.turboActive = false;
          r.nitroMode = 'none';
          r.turboCooldown =
            arch === 'agressivo'
              ? wasBlue
                ? 5.5
                : 3.2
              : arch === 'tecnico'
              ? wasBlue
                ? 6.5
                : 4.5
              : wasBlue
              ? 7.2
              : 5.2;
        }
      } else {
        r.turboCooldown = Math.max(0, r.turboCooldown - dt);
        let nitroGain = 1.8 * ch.nitroChargeMod;
        if (ch.specialPerk.kind === 'driftNitro' && absCurv > 0.0018) {
          nitroGain *= ch.specialPerk.value;
        }
        r.nitro = Math.min(100, r.nitro + nitroGain * dt);

        // Never fire nitro while in the "far ahead" rubber-banding band, airborne, or blocked
        if (r.turboCooldown <= 0 && !inFarAheadBand && !r.airborne && !currentPathBlocked && absCurv < 0.0026) {
          let fireLevel: 0 | 1 | 2 = 0;
          if (arch === 'agressivo') {
            // Prioritizes quick 25% red bursts as soon as reaching 25%; fires blue if >50% gained rapidly via ramps/items
            if (r.nitro > 50) fireLevel = 2;
            else if (r.nitro >= 25) fireLevel = 1;
          } else if (arch === 'tecnico') {
            // Saves bar for Super Nitro blue (>50%) on speed recoveries or final lap (3/3); uses 25% only if far behind
            const needsRecovery =
              (r.recentCurveTimer > 0 || r.recentDodgeTimer > 0) && r.speed < baseCruiseSpeed * 0.96;
            const finalLapPush = rivalLap >= TOTAL_LAPS;
            const farBehind = gap > 55;
            if (r.nitro > 50 && (needsRecovery || finalLapPush || farBehind || r.nitro >= 92)) {
              fireLevel = 2;
            } else if (r.nitro >= 25 && farBehind) {
              fireLevel = 1;
            }
          } else {
            // 'constante': regular 25% bursts at cadenced intervals; uses blue if exceeding 50% without spending
            if (r.nitro > 50) fireLevel = 2;
            else if (r.nitro >= 25) fireLevel = 1;
          }

          if (fireLevel === 1) {
            const before = r.nitro;
            r.nitro = Math.max(0, r.nitro - 25);
            r.turboActive = true;
            r.nitroMode = 'red';
            // ~72% of player's short-tap duration (1.05s) and ~69% of impulse (6.5)
            r.turboTimer = 0.76;
            r.speed += 4.5;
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
            r.turboTimer = 0.70 * (1.85 + (before / 100) * 1.45);
            r.speed += 8.8;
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
          ? 1.0 + 0.39 * perkTurboMult
          : 1.0 + 0.21 * perkTurboMult
        : r.landingBoostTimer > 0
        ? 1.08
        : 1.0;
      const effectivePaceMult =
        r.rubberBandMult > 1.0 ? Math.max(turboMult, r.rubberBandMult) : turboMult * r.rubberBandMult;
      const slopeMult = r.airborne ? 1.0 : 1.0 - Math.sin(lookSample.slopeAngle) * 1.15;

      const archCurveFactor = arch === 'tecnico' ? 0.65 : arch === 'constante' ? 0.80 : 0.95;
      let curveDragPct = (Math.min(0.08, absCurv * 2.8) * archCurveFactor) / ch.handlingMod;
      if (ch.specialPerk.kind === 'curveGrip') {
        curveDragPct /= ch.specialPerk.value;
      } else if (ch.specialPerk.kind === 'steadyPace') {
        curveDragPct *= ch.specialPerk.value;
      }

      const mistakeMult = r.mistakeTimer > 0 ? 0.96 : 1.0;
      const targetSpeed =
        baseCruiseSpeed * effectivePaceMult * slopeMult * (1 - curveDragPct) * mistakeMult;

      const accelBoost = r.turboActive ? (r.nitroMode === 'blue' ? 2.08 : 1.56) : 1.0;
      const maxAccelRate = PLAYER_BASE_NORMAL_ACCEL * ch.accelMod * accelBoost;
      const maxDecelRate = PLAYER_BASE_NORMAL_ACCEL * 1.25;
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
      const nearGap = inGapNow || this.track.isMedianGap(r.s + 12);
      const rightBlockedCount = rightBlocked.filter(Boolean).length;
      const leftBlockedCount = leftBlocked.filter(Boolean).length;

      if (!r.airborne) {
        if (r.oncoming) {
          r.oncomingTimer -= dt;
          // Return to right carriageway at a median gap when timer ends or oncoming gets crowded
          if (nearGap && (r.oncomingTimer <= 0 || leftBlockedCount >= 2)) {
            r.oncoming = false;
          }
        } else if (nearGap && leftBlockedCount < leftLanes.length) {
          // Archetype decision to cross into oncoming lane ("contramão") for open overtaking space
          const wantsOncoming =
            (arch === 'agressivo' &&
              (currentPathBlocked ||
                slowerRivalAhead ||
                rightBlockedCount >= 2 ||
                (r.laneTimer <= 0 && leftBlockedCount === 0 && Math.random() < 0.35))) ||
            (arch === 'tecnico' && rightBlockedCount >= rightLanes.length) ||
            (arch === 'constante' && rightBlockedCount >= rightLanes.length && leftBlockedCount === 0);

          if (wantsOncoming) {
            r.oncoming = true;
            r.oncomingTimer = arch === 'agressivo' ? 4.2 + Math.random() * 2.4 : 2.5;
          }
        }
      }

      // Compute rival's personal preferred cruising lateral position (prevents single-file trains)
      const swayAmp = arch === 'constante' ? 0.45 : arch === 'tecnico' ? 0.75 : 1.05;
      const swayFreq = arch === 'constante' ? 0.35 : arch === 'tecnico' ? 0.48 : 0.62;
      const subtleVariation = Math.sin(this.pRaceTime * swayFreq + r.linePhase) * swayAmp;
      const apexBias =
        Math.max(-2.1, Math.min(2.1, lookSample.curvature * 520)) *
        (arch === 'tecnico' ? 1.15 : arch === 'constante' ? 0.65 : 0.9);

      const prefLat = r.oncoming
        ? -CARRIAGEWAY_CENTER + ch.preferredLaneOffset * 3.8 + subtleVariation
        : CARRIAGEWAY_CENTER + ch.preferredLaneOffset * 4.8 + subtleVariation + apexBias;
      const clampedPrefLat = clampRivalToSide(prefLat, r.oncoming, false);

      const activeLanes = r.oncoming ? leftLanes : rightLanes;
      const activeBlocked = r.oncoming ? leftBlocked : rightBlocked;

      const pickBestLane = (preferCloseToCurrent: boolean): number => {
        let bestLane = clampedPrefLat;
        let bestScore = -1e9;
        for (let li = 0; li < activeLanes.length; li++) {
          const lane = activeLanes[li];
          const score =
            (activeBlocked[li] ? -120 : 12) -
            Math.abs(lane - clampedPrefLat) * (preferCloseToCurrent ? 0.55 : 1.0) -
            Math.abs(lane - r.lateral) * (preferCloseToCurrent ? 0.65 : 0.25);
          if (score > bestScore) {
            bestScore = score;
            bestLane = lane;
          }
        }
        return bestLane;
      };

      const maxLatVel = 6.2 * ch.laneChangeRate * ch.handlingMod;
      const latGain = 2.8 * ch.laneChangeRate;

      // Safe corridor check for seeking pickups or ramps without robotic snapping or traffic crashes
      const isPathClearToTarget = (aheadDist: number, targetLat: number, corridorPad: number): boolean => {
        const minSpan = Math.min(r.lateral, targetLat);
        const maxSpan = Math.max(r.lateral, targetLat);

        for (const t of this.traffic) {
          const obsAhead = this.signedTrackDelta(t.s, rWrapped);
          const extra = t.speed < 0 ? 24 : 12;
          if (obsAhead > -1.0 && obsAhead < aheadDist + extra) {
            const inCorridor = t.lateral >= minSpan - (1.35 + corridorPad) && t.lateral <= maxSpan + (1.35 + corridorPad);
            const blocksDest = Math.abs(t.lateral - targetLat) < 1.35 + corridorPad;
            if (inCorridor || blocksDest) return false;
          }
        }
        for (const p of this.police) {
          if (!p.active) continue;
          const obsAhead = this.signedTrackDelta(this.track.wrapS(p.s), rWrapped);
          if (obsAhead > -1.0 && obsAhead < aheadDist + 14) {
            if (p.lateral >= minSpan - (1.5 + corridorPad) && p.lateral <= maxSpan + (1.5 + corridorPad)) {
              return false;
            }
          }
        }
        for (let rj = 0; rj < this.rivals.length; rj++) {
          if (ri === rj) continue;
          const other = this.rivals[rj];
          const diffS = other.s - r.s;
          if (diffS > 0.5 && diffS < Math.min(aheadDist + 6, 32) && Math.abs(other.height - r.height) < 1.2) {
            if (Math.abs(other.lateral - targetLat) < 1.55) return false;
          }
        }
        for (const fl of this.flares) {
          if (!fl.active || fl.y > 1.2) continue;
          const obsAhead = this.signedTrackDelta(fl.s, rWrapped);
          if (obsAhead > 0 && obsAhead < aheadDist + 6 && Math.abs(fl.lateral - targetLat) < 1.8) {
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
          if (Math.abs(dsRm) <= rm.length * 0.55 && Math.abs(r.lateral - rm.lateral) <= rm.width * 0.55) {
            onRampLat = rm.lateral;
            break;
          }
        }
      }

      // Scan ahead for nitro pickups and ramps based on archetype personality
      let desiredTargetLat: number | null = null;
      let desiredTargetKind: 'none' | 'pickup' | 'ramp' = 'none';

      if (!r.airborne && !currentPathBlocked && !slowerRivalAhead && onRampLat === null) {
        const targetLookDist = arch === 'agressivo' ? 86 : arch === 'tecnico' ? 74 : 60;
        const maxDevFromCurrent = arch === 'agressivo' ? 6.8 : arch === 'tecnico' ? 4.8 : 3.0;
        const maxDevFromPref = arch === 'agressivo' ? 7.6 : arch === 'tecnico' ? 5.2 : 3.4;
        const corridorPad = arch === 'tecnico' ? 1.95 : arch === 'constante' ? 1.65 : 1.25;
        let bestTargetScore = 0;

        // 1. Scan stunt ramps ahead (on right carriageway)
        if (!r.oncoming && (arch !== 'tecnico' || absCurv < 0.0024)) {
          for (const rm of this.track.ramps) {
            const ahead = this.signedTrackDelta(rm.s, rWrapped);
            if (ahead < 8 || ahead > targetLookDist + 14) continue;
            const devCurr = Math.abs(rm.lateral - r.lateral);
            const devPref = Math.abs(rm.lateral - clampedPrefLat);
            if (devCurr > maxDevFromCurrent || devPref > maxDevFromPref) continue;

            const timeToReach = Math.max(0.18, ahead / Math.max(20, r.speed));
            if (devCurr > maxLatVel * timeToReach * 0.72) continue;
            if (!isPathClearToTarget(ahead, rm.lateral, corridorPad)) continue;

            const rampBase = arch === 'agressivo' ? 1.6 : arch === 'tecnico' ? 1.0 : 0.78;
            const score = rampBase * (1 - devCurr / (maxDevFromCurrent + 2.5)) * (1 - ahead / (targetLookDist + 35));
            if (score > bestTargetScore) {
              bestTargetScore = score;
              desiredTargetLat = rm.lateral;
              desiredTargetKind = 'ramp';
            }
          }
        }

        // 2. Scan active nitro pickups ahead (within rival's carriageway bounds)
        const needsNitro = r.nitro < 92;
        if (needsNitro && (arch !== 'tecnico' || absCurv < 0.003)) {
          for (const pk of this.pickups) {
            if (!pk.active || r.pickupCooldowns.has(pk.id)) continue;
            const sameSide = r.oncoming
              ? pk.lateral <= -minRivalLat && pk.lateral >= -maxRivalLat
              : pk.lateral >= minRivalLat && pk.lateral <= maxRivalLat;
            if (!sameSide) continue;

            const ahead = this.signedTrackDelta(pk.s, rWrapped);
            if (ahead < 6 || ahead > targetLookDist) continue;
            const devCurr = Math.abs(pk.lateral - r.lateral);
            const devPref = Math.abs(pk.lateral - clampedPrefLat);
            if (devCurr > maxDevFromCurrent || devPref > maxDevFromPref) continue;

            const timeToReach = Math.max(0.15, ahead / Math.max(20, r.speed));
            if (devCurr > maxLatVel * timeToReach * 0.72) continue;
            if (!isPathClearToTarget(ahead, pk.lateral, corridorPad)) continue;

            const nitroNeedMult = r.nitro < 55 ? 1.25 : 0.92;
            const pickupBase = (arch === 'agressivo' ? 1.38 : arch === 'tecnico' ? 1.1 : 0.88) * nitroNeedMult;
            const score = pickupBase * (1 - devCurr / (maxDevFromCurrent + 2.0)) * (1 - ahead / (targetLookDist + 25));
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
      } else if (onRampLat !== null) {
        // Stay aligned with the ramp deck until launch
        r.targetLateral = onRampLat;
        r.seekingTarget = 'ramp';
      } else if (currentPathBlocked || slowerRivalAhead) {
        r.targetLateral = pickBestLane(true);
        r.laneTimer = arch === 'tecnico' ? 0.45 : 0.6;
        r.recentDodgeTimer = 2.0;
        // Archetype mistake sensitivity: tecnico almost never slips, agressivo may slightly scrub speed on late dodges
        if (currentPathBlocked && r.mistakeTimer <= 0) {
          const mistakeProb = arch === 'tecnico' ? 0.004 : arch === 'constante' ? 0.012 : 0.025;
          if (Math.random() < mistakeProb) {
            r.mistakeTimer = 0.45;
          }
        }
      } else if (desiredTargetLat !== null) {
        r.targetLateral = desiredTargetLat;
      } else if (
        !r.oncoming &&
        gap < -2 &&
        gap > -16 &&
        Math.abs(this.pLateral - r.lateral) < 2.2 &&
        this.pLateral > minRivalLat &&
        this.pLateral < maxRivalLat
      ) {
        // Give the player clean racing room instead of aggressively cutting across their nose
        const yieldDir = r.lateral >= this.pLateral ? 1 : -1;
        r.targetLateral = clampRivalToSide(r.lateral + yieldDir * 2.2, false, false);
        r.laneTimer = 0.55;
      } else if (r.laneTimer <= 0) {
        r.laneTimer = (arch === 'constante' ? 1.45 : arch === 'tecnico' ? 1.05 : 0.85) + Math.random() * 0.7;
        // Seek preferredLaneOffset with subtle racing-line variation (never collapses into single file)
        const targetBlocked = activeLanes.some(
          (lane, li) => activeBlocked[li] && Math.abs(lane - clampedPrefLat) < 1.8
        );
        r.targetLateral = targetBlocked ? pickBestLane(false) : clampedPrefLat;
      }

      r.targetLateral = clampRivalToSide(r.targetLateral, r.oncoming, false);

      const dLat = r.targetLateral - r.lateral;
      const effMaxLatVel = r.airborne ? maxLatVel * 0.15 : maxLatVel;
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

      const targetLean = r.airborne ? 0 : Math.max(-0.56, Math.min(0.56, -latVel * 0.072));
      r.lean += (targetLean - r.lean) * Math.min(1, dt * 10);

      // 7f. Rival Continuous Sweep Pickup Collection (+25% independent) & Semi-Truck Ramp Elevation/Jump (+25%)
      for (const pk of this.pickups) {
        if (!pk.active || r.pickupCooldowns.has(pk.id) || r.height >= 2.2) continue;
        if (this.sweepTrackBox(prevS, r.s, prevLat, r.lateral, pk.s, pk.lateral, 2.8, 2.0)) {
          r.pickupCooldowns.set(pk.id, 2.5);
          r.nitro = Math.min(100, r.nitro + 25);
          r.boostVisualTimer = Math.max(r.boostVisualTimer, 0.38);
          pk.pulseTimer = 0.42;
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
        if (Math.abs(dsRm) <= rm.length * 0.52 && Math.abs(r.lateral - rm.lateral) <= rm.width * 0.52) {
          const u = Math.max(0, Math.min(1, (dsRm + rm.length * 0.5) / rm.length));
          rivalRampFloor = Math.max(rivalRampFloor, u * rm.height);
          rampSlopePitch = Math.atan2(rm.height, rm.length);
          if (u > 0.80) launched = true;
        }
        // Continuous sweep against ramp launch lip so high-speed rivals never tunnel past the ramp trigger
        if (!launched && !r.airborne && r.speed > 20) {
          const launchS = this.track.wrapS(rm.s + rm.length * 0.36);
          if (
            this.sweepTrackBox(prevS, r.s, prevLat, r.lateral, launchS, rm.lateral, rm.length * 0.22, rm.width * 0.55)
          ) {
            launched = true;
          }
        }
        if (launched && !r.airborne && r.speed > 20 && !r.rampCooldowns.has(rmIdx)) {
          r.rampCooldowns.set(rmIdx, 3.5);
          r.airborne = true;
          r.vy = Math.max(10.0, r.speed * 0.25);
          r.airPitch = 0.28;
          r.nitro = Math.min(100, r.nitro + 25);
          r.boostVisualTimer = Math.max(r.boostVisualTimer, 0.55);
          this.emitEnergyParticles(r.mesh.position, 8, 'cyan', 5.5);
          if (SHOW_RIVAL_NITRO_DEBUG) {
            console.log(
              `[Rival Nitro] ${ch.name} (${arch}) +25% RAMPA #${rmIdx} -> ${Math.round(r.nitro)}%`
            );
          }
        }
      }

      if (r.airborne) {
        r.vy -= 22.0 * dt;
        r.height += r.vy * dt;
        const targetAirPitch = Math.max(-0.22, Math.min(0.32, r.vy * 0.028));
        r.airPitch += (targetAirPitch - r.airPitch) * Math.min(1, dt * 6);

        if (r.height <= rivalRampFloor) {
          r.height = rivalRampFloor;
          r.airborne = false;
          r.vy = 0;
          r.airPitch = 0;
          // Slight landing boost (~65% of player's perfect landing impulse), held if far ahead
          if (!inFarAheadBand) {
            r.speed = Math.min(baseCruiseSpeed * 1.2, r.speed + 7.0);
            r.landingBoostTimer = 0.85;
          }
          r.boostVisualTimer = Math.max(r.boostVisualTimer, 0.85);
          this.emitSparks(r.mesh.position, 6, 5);
        }
      } else {
        r.height += (rivalRampFloor - r.height) * Math.min(1, dt * 18);
        r.airPitch += (rampSlopePitch - r.airPitch) * Math.min(1, dt * 12);
      }

      // Gentle rival-to-rival lateral separation if two ever get close side-by-side on the same carriageway
      for (let rj = ri + 1; rj < this.rivals.length; rj++) {
        const other = this.rivals[rj];
        if (
          Math.abs(r.s - other.s) < 3.8 &&
          Math.abs(r.lateral - other.lateral) < 2.0 &&
          Math.abs(r.height - other.height) < 1.2
        ) {
          const sep = r.lateral >= other.lateral ? 1 : -1;
          r.lateral = clampRivalToSide(r.lateral + sep * 2.4 * dt, r.oncoming, inGapNow);
          other.lateral = clampRivalToSide(
            other.lateral - sep * 2.4 * dt,
            other.oncoming,
            this.track.isMedianGap(other.s)
          );
        }
      }

      // Player vs Rival light elastic bounce (cleaner, less punishing contact)
      const ds = this.pS - r.s;
      const dl = this.pLateral - r.lateral;
      if (Math.abs(ds) < 2.25 && Math.abs(dl) < 1.2 && Math.abs(this.pHeight - r.height) < 1.2) {
        const pushDir = dl >= 0 ? 1 : -1;
        const archPush = arch === 'agressivo' ? 1.5 : arch === 'tecnico' ? 0.9 : 1.1;
        this.pLatVel = pushDir * (5.2 + archPush);
        this.pLateral += pushDir * 0.42;
        r.lateral = clampRivalToSide(r.lateral - pushDir * 0.48, r.oncoming, inGapNow);
        this.pSpeed *= 0.98;
        this.pShake = 0.22;
        this.emitSparks(this.playerRoot.position, 6, 5);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.28;
        }
      }
    }

    // 8. Civilian Traffic: Near-Miss, Graze (slowdown + wanted), Direct Collision (respawn + wanted)
    for (const t of this.traffic) {
      t.s = this.track.wrapS(t.s + t.speed * dt);
      const ds = this.signedTrackDelta(wrappedS, t.s);
      const absDs = Math.abs(ds);
      const dl = this.pLateral - t.lateral;
      const absDl = Math.abs(dl);

      if (absDs > 12) {
        t.nearMissed = false;
      }

      if (this.pHeight < 1.45 && this.pInvuln <= 0) {
        if (absDs < 2.75 && absDl < 1.15) {
          this.addWanted(22);
          this.triggerDirectCrash();
        } else if (absDs < 2.9 && absDl < 1.78) {
          const push = dl >= 0 ? 1 : -1;
          this.pLateral += push * 0.7;
          this.pLatVel = push * 8.0;
          this.pSpeed *= 0.72;
          this.pShake = 0.55;
          this.pInvuln = 0.45;
          this.addWanted(14);
          this.audio.playGraze();
          this.emitSparks(this.playerRoot.position, 10, 7);
          this.callbacks.onCallout('RASPÃO NO TRÂNSITO! +PROCURADO', 'warn');
        } else if (!t.nearMissed && absDs < 3.4 && absDl < 2.65 && this.pSpeed > 28) {
          t.nearMissed = true;
          this.pNearMisses++;
          const nearMissPerkMult =
            riderCfg.specialPerk.kind === 'nearMissNitro' ? riderCfg.specialPerk.value : 1.0;
          this.pTurbo = Math.min(100, this.pTurbo + 10 * riderCfg.nitroChargeMod * nearMissPerkMult);
          this.pScore += 150;
          this.audio.playNearMiss();
          this.tmpVec
            .copy(this.playerRoot.position)
            .addScaledVector(curSample.right, dl >= 0 ? -0.55 : 0.55)
            .addScaledVector(curSample.up, 0.45);
          this.emitSparks(this.tmpVec, 8, 5.5);
          this.callbacks.onCallout('FINO! +NITRO', 'cyan');
        }
      }
    }

    // 9. Rear-Pursuit Police Interceptors scaled by Wanted Level
    // Gentle wanted decay when driving cleanly with no active close pursuit
    if (this.pWantedDecayDelay > 0) {
      this.pWantedDecayDelay = Math.max(0, this.pWantedDecayDelay - dt);
    } else if (this.pWanted > 0) {
      this.pWanted = Math.max(0, this.pWanted - 0.85 * dt);
    }

    const wantedNorm = this.pWanted / 100;
    const aggressiveness = 0.20 + wantedNorm * 0.55; // 0.20..0.75 (more balanced, less unfair cut-offs)
    const maxActivePolice = this.pWanted >= 75 ? 3 : this.pWanted >= 35 ? 2 : 1;
    const spawnInterval = Math.max(5.5, 19.0 - wantedNorm * 12.0);

    let activePoliceCount = 0;
    for (const p of this.police) {
      if (p.active) activePoliceCount++;
    }

    this.policeSpawnTimer -= dt;
    if (this.policeSpawnTimer <= 0 && activePoliceCount < maxActivePolice && this.pSpeed > 20) {
      const slot = this.police.find((p) => !p.active);
      if (slot) {
        slot.active = true;
        slot.state = 'chasing';
        // Spawn behind the player, always travelling forward in the same direction!
        slot.s = this.pS - (46 + Math.random() * 18);
        const onRight = this.pLateral >= 0;
        const minL = onRight ? MEDIAN_HALF_WIDTH + 2.2 : -(ROAD_HALF_WIDTH - 2.2);
        const maxL = onRight ? ROAD_HALF_WIDTH - 2.2 : -(MEDIAN_HALF_WIDTH + 2.2);
        slot.attackSide = Math.random() < 0.5 ? -1 : 1;
        const spawnLat = this.pLateral + slot.attackSide * 3.8;
        slot.lateral = Math.max(minL, Math.min(maxL, spawnLat));
        slot.speed = Math.max(this.pSpeed + 10 + aggressiveness * 7, 52);
        slot.attackTimer = 0;
        slot.ramCooldown = 0;
        slot.stunTimer = 0;
        slot.mesh.visible = true;
        this.policeSpawnTimer = spawnInterval * (0.85 + Math.random() * 0.3);
        if (this.policeCalloutCooldown <= 0) {
          this.callbacks.onCallout('VIATURA NA COLA!', 'warn');
          this.policeCalloutCooldown = 3.5;
        }
      }
    }

    let nearestPoliceDist = 999;
    const minPolLatRight = MEDIAN_HALF_WIDTH + 2.1;
    const maxPolLatRight = ROAD_HALF_WIDTH - 2.1;

    for (let i = 0; i < this.police.length; i++) {
      const p = this.police[i];
      if (!p.active) continue;
      if (p.ramCooldown > 0) p.ramCooldown = Math.max(0, p.ramCooldown - dt);
      if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - dt);

      const relS = p.s - this.pS; // < 0 means behind player, > 0 means ahead of player
      const absDist = Math.abs(relS);
      if (absDist < nearestPoliceDist) nearestPoliceDist = absDist;

      // Stay on the active carriageway (usually right-hand forward carriageway, or follow player if on left)
      const followLeft = this.pLateral < -MEDIAN_HALF_WIDTH;
      const minLat = followLeft ? -(ROAD_HALF_WIDTH - 2.1) : minPolLatRight;
      const maxLat = followLeft ? -(MEDIAN_HALF_WIDTH + 2.1) : maxPolLatRight;

      let targetSpeed = this.pSpeed;
      let desiredLat = p.lateral;
      let latResponsiveness = 2.4;

      if (p.stunTimer > 0) {
        // Recently collided with traffic or a rival: slowed & disoriented so player escapes cleanly
        targetSpeed = Math.max(16, this.pSpeed - 26);
        desiredLat = p.lateral;
        latResponsiveness = 1.2;
      } else if (p.state === 'chasing') {
        // Catch up steadily from behind with a fairer speed margin
        targetSpeed = Math.min(78, this.pSpeed + 9 + aggressiveness * 9);
        desiredLat = Math.max(minLat, Math.min(maxLat, this.pLateral + p.attackSide * 3.0));
        latResponsiveness = 2.4 + aggressiveness * 1.8;
        if (relS >= -5) {
          p.state = 'attacking';
          p.attackTimer = 2.0 + aggressiveness * 1.8;
        }
      } else if (p.state === 'attacking') {
        p.attackTimer -= dt;
        if (relS <= 5) {
          // Pull alongside and apply measured lateral pressure without snapping straight onto the player
          targetSpeed = Math.min(77, this.pSpeed + 2.0 + aggressiveness * 4.0);
          desiredLat = Math.max(minLat, Math.min(maxLat, this.pLateral + p.attackSide * 0.85));
          latResponsiveness = 2.6 + aggressiveness * 2.8;
        } else {
          // Slightly ahead: gentler lane blocking so the player has room to weave past
          targetSpeed = Math.max(32, this.pSpeed - (1.2 - aggressiveness * 0.8));
          desiredLat = Math.max(minLat, Math.min(maxLat, this.pLateral + p.attackSide * 0.6));
          latResponsiveness = 2.5 + aggressiveness * 3.0;
        }

        // If player survives the attack or pulls away with Nitro/weaving, cruiser loses momentum and falls back
        if (p.attackTimer <= 0 || relS < -18 || relS > 28) {
          p.state = 'evaded';
          if (absDist < 28 && this.policeCalloutCooldown <= 0) {
            this.pScore += 250;
            this.callbacks.onCallout('DESPISTOU A VIATURA!', 'cyan');
            this.policeCalloutCooldown = 2.5;
          }
        }
      } else if (p.state === 'evaded') {
        // Fall behind and despawn cleanly
        targetSpeed = Math.max(18, this.pSpeed - 22);
        desiredLat = followLeft ? -CARRIAGEWAY_CENTER : CARRIAGEWAY_CENTER;
        latResponsiveness = 1.8;
        if (relS < -68 || relS > 95) {
          p.state = 'inactive';
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
      }

      // Avoid stacking two active police cars on the exact same spot
      for (let j = 0; j < this.police.length; j++) {
        if (i === j || !this.police[j].active) continue;
        const other = this.police[j];
        if (Math.abs(p.s - other.s) < 12 && Math.abs(desiredLat - other.lateral) < 3.6) {
          desiredLat += p.lateral >= other.lateral ? 2.8 : -2.8;
        }
      }

      p.speed += (targetSpeed - p.speed) * Math.min(1, dt * 2.8);
      p.s += p.speed * dt;

      const latDiff = desiredLat - p.lateral;
      const maxLatStep = 2.8 + aggressiveness * 2.6;
      p.lateral += Math.max(-maxLatStep, Math.min(maxLatStep, latDiff * latResponsiveness)) * dt;
      p.lateral = Math.max(minLat, Math.min(maxLat, p.lateral));

      // Police vs Civilian Traffic collisions (deflects & slows police car, freeing the player!)
      const pWrapped = this.track.wrapS(p.s);
      if (p.stunTimer <= 0) {
        for (const t of this.traffic) {
          const dsT = Math.abs(this.signedTrackDelta(pWrapped, t.s));
          const dlT = Math.abs(p.lateral - t.lateral);
          if (dsT < 4.2 && dlT < 2.15) {
            const push = p.lateral >= t.lateral ? 1 : -1;
            p.lateral = Math.max(minLat, Math.min(maxLat, p.lateral + push * 1.9));
            p.speed = Math.max(14, p.speed * 0.45);
            p.s -= 2.0;
            p.state = 'evaded';
            p.stunTimer = 1.6;
            p.ramCooldown = 2.4;
            this.emitSparks(p.mesh.position, 14, 8);
            if (absDist < 55) {
              this.audio.playBounce();
              this.pScore += 150;
              if (this.policeCalloutCooldown <= 0) {
                this.callbacks.onCallout('VIATURA BATEU NO TRÂNSITO!', 'cyan');
                this.policeCalloutCooldown = 2.2;
              }
            }
            break;
          }
        }
      }

      // Police vs Rival Racers collisions (deflects/slows police and bumps rival, helping free the player!)
      if (p.stunTimer <= 0) {
        for (const r of this.rivals) {
          if (r.height >= 1.45) continue;
          const dsR = Math.abs(this.signedTrackDelta(pWrapped, this.track.wrapS(r.s)));
          const dlR = Math.abs(p.lateral - r.lateral);
          if (dsR < 3.2 && dlR < 1.85) {
            const push = r.lateral >= p.lateral ? 1 : -1;
            r.lateral = Math.max(minRivalLat, Math.min(maxRivalLat, r.lateral + push * 1.35));
            r.speed *= 0.88;
            p.lateral = Math.max(minLat, Math.min(maxLat, p.lateral - push * 1.25));
            p.speed = Math.max(18, p.speed * 0.62);
            p.stunTimer = 1.1;
            p.ramCooldown = 1.8;
            p.state = 'evaded';
            this.emitSparks(p.mesh.position, 10, 7);
            if (absDist < 55) {
              this.audio.playBounce();
              if (this.policeCalloutCooldown <= 0) {
                this.callbacks.onCallout('VIATURA COLIDIU COM RIVAL!', 'cyan');
                this.policeCalloutCooldown = 2.2;
              }
            }
            break;
          }
        }
      }

      // Police collision with player (ramming / cutting off)
      if (this.pHeight < 1.5 && this.pInvuln <= 0 && p.ramCooldown <= 0 && p.stunTimer <= 0) {
        const absDl = Math.abs(this.pLateral - p.lateral);
        if (absDist < 2.45 && absDl < 0.95) {
          p.state = 'evaded';
          p.ramCooldown = 2.2;
          this.triggerDirectCrash('VIATURA TE FECHOU!');
        } else if (absDist < 3.05 && absDl < 1.85) {
          // Survivable lateral slam / sideswipe
          const nearMedian = this.pLateral >= 0 && this.pLateral < MEDIAN_HALF_WIDTH + 2.4;
          const push = nearMedian ? 1 : this.pLateral >= p.lateral ? 1 : -1;
          this.pLatVel = push * (8.5 + aggressiveness * 2.8);
          this.pLateral += push * 0.72;
          this.pSpeed *= 0.82;
          this.pInvuln = 0.7;
          this.pShake = 0.5;
          p.ramCooldown = 1.1;
          p.attackTimer = Math.min(p.attackTimer, 0.6);
          this.audio.playGraze();
          this.emitSparks(this.playerRoot.position, 10, 7);
          this.callbacks.onCallout('INVESTIDA POLICIAL!', 'warn');
        }
      }
    }

    // 10. Helicopter Flare Drops (-25% Nitro on hit!) with rising/fading smoke trail
    this.heliFlareTimer -= dt;
    if (this.heliFlareTimer <= 0 && this.pSpeed > 22) {
      this.heliFlareTimer = 5.2 + Math.random() * 2.4;
      this.dropHelicopterFlare(wrappedS);
    }

    for (const fl of this.flares) {
      if (!fl.active) continue;
      fl.life -= dt;
      if (fl.y > 0) {
        fl.vy -= 18 * dt;
        fl.y = Math.max(0, fl.y + fl.vy * dt);
      }
      if (fl.life <= 0) {
        fl.active = false;
        fl.mesh.visible = false;
        continue;
      }

      // Emit a light stylized smoke puff rising from the flare that gradually shrinks & fades
      fl.smokeTimer -= dt;
      if (fl.smokeTimer <= 0) {
        fl.smokeTimer = fl.y > 0.2 ? 0.055 : 0.09;
        const fs = this.track.sample(fl.s, this.tmpSample);
        const worldPos = fs.pos
          .clone()
          .addScaledVector(fs.right, fl.lateral)
          .addScaledVector(fs.up, fl.y);
        this.emitFlareSmoke(worldPos);
      }

      if (fl.y < 0.6 && this.pHeight < 1.2 && this.pInvuln <= 0) {
        const ds = Math.abs(this.signedTrackDelta(wrappedS, fl.s));
        const dl = Math.abs(this.pLateral - fl.lateral);
        if (ds < 1.8 && dl < 1.45) {
          fl.active = false;
          fl.mesh.visible = false;
          this.pTurbo = Math.max(0, this.pTurbo - 25);
          this.pSpeed *= 0.82;
          this.pShake = 0.5;
          this.pInvuln = 0.5;
          this.audio.playGraze();
          this.emitSparks(this.playerRoot.position, 12, 8);
          this.callbacks.onCallout('SINALIZADOR! -25% NITRO', 'warn');
        }
      }
    }

    // 11. Race Position, Laps, Finish check
    const speedKmh = Math.round(this.pSpeed * 3.6);
    if (speedKmh > this.pTopSpeedKmh) this.pTopSpeedKmh = speedKmh;
    this.pScore += Math.round(this.pSpeed * dt * 0.5);

    let aheadCount = 0;
    for (const r of this.rivals) {
      if (r.s > this.pS) aheadCount++;
    }
    this.pPos = 1 + aheadCount;

    const currentLap = Math.floor(this.pS / this.track.totalLength) + 1;
    if (currentLap > this.pLastLapAnnounced && currentLap <= TOTAL_LAPS) {
      this.pLastLapAnnounced = currentLap;
      if (currentLap === TOTAL_LAPS) {
        this.callbacks.onCallout('ÚLTIMA VOLTA!', 'gold');
      } else {
        this.callbacks.onCallout(`VOLTA ${currentLap} / ${TOTAL_LAPS}`, 'cyan');
      }
    }

    if (this.pS >= this.track.totalLength * TOTAL_LAPS) {
      this.screen = 'gameover';
      this.audio.updateContinuous(dt, false, 0, false, false, 0);
      this.callbacks.onScreenChange('gameover');
      this.callbacks.onHudUpdate(this.getSnapshot());
      return;
    }

    // 12. Continuous Engine, Drift, and Siren Audio
    const policeProx = Math.max(0, Math.min(1, 1 - nearestPoliceDist / 110));
    this.audio.updateContinuous(
      dt,
      true,
      Math.min(1, this.pSpeed / 76),
      this.pDrifting,
      this.pTurboActive,
      policeProx
    );

    // 13. Sync 3D transforms & sparks
    this.syncVisuals(dt);
  }

  private triggerDirectCrash(label = 'COLISÃO! REINICIANDO NA PISTA'): void {
    // Respawn player in center of the wider right-hand carriageway at the exact collision point s
    this.pLateral = CARRIAGEWAY_CENTER;
    this.pLatVel = 0;
    this.pHeight = 0;
    this.pVy = 0;
    this.pAirborne = false;
    this.pTurboActive = false;
    this.pNitroMode = 'none';
    this.nitroBurstTimer = 0;
    this.pSpeed = 14;
    this.pInvuln = 1.6;
    this.pShake = 0.85;
    this.audio.playCrash();
    this.callbacks.onCrashFlash();
    this.callbacks.onCallout(label, 'warn');
    this.emitSparks(this.playerRoot.position, 16, 9);
    if (navigator.vibrate) navigator.vibrate(45);
  }

  private dropHelicopterFlare(playerWrappedS: number): void {
    const slot = this.flares.find((f) => !f.active);
    if (!slot) return;
    slot.active = true;
    slot.s = this.track.wrapS(playerWrappedS + 68 + Math.random() * 22);
    // Drop on the player's current carriageway (never inside the central median)
    const onRightSide = this.pLateral >= 0;
    const minL = onRightSide ? MEDIAN_HALF_WIDTH + 1.6 : -ROAD_HALF_WIDTH + 2.2;
    const maxL = onRightSide ? ROAD_HALF_WIDTH - 2.2 : -(MEDIAN_HALF_WIDTH + 1.6);
    slot.lateral = Math.max(minL, Math.min(maxL, this.pLateral + (Math.random() - 0.5) * 4.2));
    slot.y = 14;
    slot.vy = -4;
    slot.life = 9.0;
    slot.smokeTimer = 0;
    slot.mesh.visible = true;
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
    const pGroundY = Math.abs(this.pLateral) > ROAD_HALF_WIDTH ? 0.11 : 0;
    const pAirOffset = Math.max(0, this.pHeight - pGroundY);
    const pShadowScale = 1 / (1 + pAirOffset * 0.25);
    this.playerBlobShadow.position
      .copy(ps.pos)
      .addScaledVector(ps.right, this.pLateral)
      .addScaledVector(ps.up, pGroundY + 0.035);
    this.playerBlobShadow.quaternion.copy(this.playerRoot.quaternion);
    this.playerBlobShadow.scale.set(1.65 * pShadowScale, 1, 2.85 * pShadowScale);

    if (this.playerBikeModel) {
      this.playerBikeModel.rotation.set(
        -this.pAirPitch,
        this.pDriftAngle,
        -this.pLean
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

    // Rivals + grounded blob shadows, floating neon markers, jump arcs, 2-level boost flames/trails & optional debug labels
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

      r.mesh.rotateX(-r.airPitch);
      r.mesh.rotateZ(-r.lean);
      const rSpin = r.speed * dt * 2.8;
      if (r.wheelFront) r.wheelFront.rotation.x += rSpin;
      if (r.wheelRear) r.wheelRear.rotation.x += rSpin;

      // Bob & spin overhead rival marker so rivals are immediately recognizable
      r.marker.position.y = 2.35 + Math.sin(this.elapsedTime * 4.5 + i) * 0.14;
      r.marker.rotation.y = this.elapsedTime * 2.8 + i;

      // Two-level rival turbo exhaust flames + luminous trail behind bike (red/yellow for N1, electric blue for N2)
      const isBlueNitro = r.turboActive && r.nitroMode === 'blue';
      const isRedNitro = r.turboActive && r.nitroMode === 'red';
      const showBoostVfx = isBlueNitro || isRedNitro || r.boostVisualTimer > 0;
      r.flameLeft.visible = showBoostVfx;
      r.flameRight.visible = showBoostVfx;

      if (isBlueNitro) {
        r.flameOuterMat.color.setHex(0x0077ff);
        r.flameInnerMat.color.setHex(0xb0f8ff);
        const wScale = 1.62;
        const zPulse = 1.85 + Math.random() * 0.85;
        r.flameLeft.scale.set(wScale, wScale, zPulse);
        r.flameRight.scale.set(wScale, wScale, zPulse);
        r.nitroTrailMesh.visible = true;
        r.nitroTrailMat.color.setHex(0x18d4ff);
        r.nitroTrailMat.opacity = 0.88;
        r.nitroTrailMesh.scale.set(1.45, 1.25, 1.9 + Math.random() * 0.35);
        r.trailMat.color.setHex(0x48e8ff);
        r.trailMat.opacity = 1.0;
        r.underglowMat.color.setHex(0x00ccff);
        r.underglowMat.opacity = r.airborne ? 0.35 : 0.92;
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
        r.nitroTrailMat.opacity = 0.72;
        r.nitroTrailMesh.scale.set(1.05, 1.0, 1.25 + Math.random() * 0.25);
        r.trailMat.color.setHex(0xff8822);
        r.trailMat.opacity = 0.96;
        r.underglowMat.color.setHex(r.character.colors.accentHex);
        r.underglowMat.opacity = r.airborne ? 0.25 : 0.82;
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
        r.trailMat.opacity = 0.88;
        r.underglowMat.color.setHex(r.character.colors.accentHex);
        r.underglowMat.opacity = r.airborne ? 0.25 : 0.74;
      } else {
        r.nitroTrailMesh.visible = false;
        r.trailMat.color.setHex(r.character.colors.accentHex);
        r.trailMat.opacity = 0.65;
        r.underglowMat.color.setHex(r.character.colors.accentHex);
        r.underglowMat.opacity = r.airborne ? 0.2 : 0.52;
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
    if (this.policeRedMat) this.policeRedMat.emissiveIntensity = flash ? 14.0 : 0.4;
    if (this.policeBlueMat) this.policeBlueMat.emissiveIntensity = flash ? 0.4 : 14.0;
    if (this.policeWhiteMat) this.policeWhiteMat.emissiveIntensity = strobe ? 11.0 : 0.6;
    if (this.policeBeaconMat) this.policeBeaconMat.color.setHex(flash ? 0xff1e3c : 0x1e88ff);

    for (const p of this.police) {
      if (!p.active) continue;
      const pcs = this.track.sample(p.s, this.tmpSample);
      p.mesh.position.copy(pcs.pos).addScaledVector(pcs.right, p.lateral);
      this.tmpNegRight.copy(pcs.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, pcs.up, pcs.tangent);
      p.mesh.quaternion.setFromRotationMatrix(this.tmpBasis);
      if (p.stunTimer > 0) {
        p.mesh.rotateY(Math.sin(this.elapsedTime * 18) * 0.22 * Math.min(1, p.stunTimer));
      }

      p.redGlow.visible = flash;
      p.blueGlow.visible = !flash;
      p.redHalo.visible = flash;
      p.blueHalo.visible = !flash;
      p.beacon.position.y = 2.75 + Math.sin(this.elapsedTime * 6.0) * 0.12;
      p.beacon.rotation.y = this.elapsedTime * 4.0;
    }

    // Helicopter hovering ahead of the player
    if (this.heliGroup) {
      const hs = this.track.sample(this.pS + 34, this.tmpSample);
      const sway = Math.sin(this.elapsedTime * 1.1) * 7.5;
      this.heliGroup.position
        .copy(hs.pos)
        .addScaledVector(hs.right, sway)
        .addScaledVector(hs.up, 17.5 + Math.sin(this.elapsedTime * 2.1) * 1.2);
      this.tmpNegRight.copy(hs.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, hs.up, hs.tangent);
      this.heliGroup.quaternion.setFromRotationMatrix(this.tmpBasis);
      this.heliGroup.rotateX(0.14); // Slight forward pitch

      if (this.heliMainRotor) this.heliMainRotor.rotation.y += dt * 26;
      if (this.heliTailRotor) this.heliTailRotor.rotation.x += dt * 32;
      if (this.heliSpotCone) {
        this.heliSpotCone.rotation.z = Math.sin(this.elapsedTime * 1.6) * 0.25;
      }
    }

    // Flares + pulsing warning ring
    for (let i = 0; i < this.flares.length; i++) {
      const fl = this.flares[i];
      if (!fl.active) continue;
      const fs = this.track.sample(fl.s, this.tmpSample);
      fl.mesh.position
        .copy(fs.pos)
        .addScaledVector(fs.right, fl.lateral)
        .addScaledVector(fs.up, fl.y);
      const pulse = 0.88 + Math.sin(this.elapsedTime * 9.0 + i) * 0.22;
      fl.ring.scale.set(pulse, pulse, 1);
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

    // Dynamic FOV widens smoothly during NITRO (+10°) / SUPER NITRO (+16°) and eases back to base FOV
    const nitroFov = this.pNitroMode === 'blue' ? 16 : this.pNitroMode === 'red' ? 10 : 0;
    const targetFov = cam.baseFov + speedRatio * 12 + nitroFov;
    const fovLerpRate = targetFov > this.camera.fov ? 7.5 : 4.5;
    const prevFov = this.camera.fov;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * fovLerpRate);
    if (Math.abs(this.camera.fov - prevFov) > 0.005) {
      this.camera.updateProjectionMatrix();
    }

    const nitroBack = this.pNitroMode === 'blue' ? 1.25 : this.pNitroMode === 'red' ? 0.75 : 0;
    const backDist = cam.back + speedRatio * 1.1 + nitroBack;
    const heightOff = cam.height + (this.pAirborne ? 0.55 : 0);

    this.tmpCamPos
      .copy(this.playerRoot.position)
      .addScaledVector(ps.tangent, -backDist)
      .addScaledVector(ps.up, heightOff)
      .addScaledVector(ps.right, -this.pLean * 0.85);

    this.tmpCamLook
      .copy(this.playerRoot.position)
      .addScaledVector(ps.tangent, cam.lookAhead)
      .addScaledVector(ps.up, cam.lookUp);

    const smooth = Math.min(1, dt * 11);
    this.currentCamPos.lerp(this.tmpCamPos, smooth);
    this.currentCamLook.lerp(this.tmpCamLook, smooth);

    if (this.pShake > 0.01) {
      const mag = this.pShake * 0.28;
      this.camera.position.set(
        this.currentCamPos.x + (Math.random() - 0.5) * mag,
        this.currentCamPos.y + (Math.random() - 0.5) * mag,
        this.currentCamPos.z + (Math.random() - 0.5) * mag
      );
    } else {
      this.camera.position.copy(this.currentCamPos);
    }
    this.camera.lookAt(this.currentCamLook);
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
    const totalDist = this.track.totalLength * TOTAL_LAPS;
    const progressPct = Math.max(0, Math.min(100, Math.round((this.pS / totalDist) * 100)));
    const lap = Math.min(TOTAL_LAPS, Math.floor(this.pS / this.track.totalLength) + 1);

    let activePoliceCount = 0;
    let policeActive = false;
    for (const p of this.police) {
      if (!p.active) continue;
      activePoliceCount++;
      if (Math.abs(p.s - this.pS) < 110) {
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
      totalLaps: TOTAL_LAPS,
      progressPct,
      speedKmh: Math.round(this.pSpeed * 3.6),
      turbo: Math.round(this.pTurbo),
      turboActive: this.pTurboActive,
      nitroMode: this.pNitroMode,
      wanted: Math.round(this.pWanted),
      wantedLevel: this.getWantedLevel(),
      activePoliceCount,
      airborne: this.pAirborne,
      policeActive,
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
    this.input.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
