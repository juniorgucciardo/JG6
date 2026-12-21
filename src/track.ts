import * as THREE from 'three';
import type { RampDef, TrackSample } from './types';

export const ROAD_HALF_WIDTH = 17.2; // 34.4m wide 4-lane divided coastal boulevard (subtly widened)
export const MEDIAN_HALF_WIDTH = 1.2; // 2.4m raised central median (canteiro central)
export const SIDEWALK_WIDTH = 5.4; // 5.4m rideable beachfront & city promenade (calçada)
export const CARRIAGEWAY_CENTER = (ROAD_HALF_WIDTH + MEDIAN_HALF_WIDTH) * 0.5; // 9.2m
export const START_GANTRY_S = 48; // Overhead JUNIORS MOTO RACING gantry just ahead of the starting grid
export const SUNSET_FOG_COLOR = 0xd86248; // Harmonized warm sunset coral-amber horizon fog
export const SUNSET_FOG_DENSITY = 0.0021;

export class TrackSystem {
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly totalLength: number;
  public readonly ramps: RampDef[] = [];
  public readonly worldGroup = new THREE.Group();

  private readonly samplesCount = 1200;
  private readonly samples: TrackSample[] = [];
  private oceanMesh: THREE.Mesh | null = null;
  private oceanMat: THREE.ShaderMaterial | null = null;
  private readonly medianGaps: Array<{ start: number; end: number }> = [];
  private startLightMats: THREE.MeshStandardMaterial[] = [];

  constructor() {
    // Sweeping closed coastal sunset circuit (~2,350m loop) with subtle rolling hills (subidas e descidas):
    // Oceanfront palm boulevard -> gentle coastal rise -> sweeping scenic overpass ->
    // rolling downtown avenue -> sunset beach undulations -> return to start straight
    const pts = [
      new THREE.Vector3(0, 0.5, 0),
      new THREE.Vector3(0, 2.2, 160),
      new THREE.Vector3(24, 0.9, 320),
      new THREE.Vector3(110, 5.4, 460),
      new THREE.Vector3(250, 9.2, 530),
      new THREE.Vector3(410, 4.8, 510),
      new THREE.Vector3(530, 1.4, 410),
      new THREE.Vector3(580, 4.6, 240),
      new THREE.Vector3(550, 1.1, 60),
      new THREE.Vector3(480, 3.8, -110),
      new THREE.Vector3(360, 8.6, -240),
      new THREE.Vector3(200, 4.2, -310),
      new THREE.Vector3(65, 6.0, -260),
      new THREE.Vector3(-15, 1.6, -135),
    ];

    this.curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.45);
    this.totalLength = this.curve.getLength();

    this.precomputeSamples();
    this.defineMedianGaps();
    this.defineRamps();
  }

  private precomputeSamples(): void {
    const worldUp = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < this.samplesCount; i++) {
      const u = i / this.samplesCount;
      const pos = this.curve.getPointAt(u);
      const tangent = this.curve.getTangentAt(u).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

      const uNext = (i + 1) / this.samplesCount;
      const tNext = this.curve.getTangentAt(uNext % 1).normalize();
      const dTangent = tNext.clone().sub(tangent);
      const ds = this.totalLength / this.samplesCount;
      const curvature = dTangent.dot(right) / ds;
      const slopeAngle = Math.asin(Math.max(-0.8, Math.min(0.8, tangent.y)));

      this.samples.push({ pos, tangent, right, up, curvature, slopeAngle });
    }
  }

  private defineMedianGaps(): void {
    // Frequent, generous crossing openings (12 per lap, 48m wide each) so riders can freely switch between directions
    const gapCenters = [0.06, 0.14, 0.22, 0.30, 0.38, 0.46, 0.54, 0.62, 0.70, 0.78, 0.86, 0.94];
    const halfGap = 24; // 48m wide opening
    for (const frac of gapCenters) {
      const c = frac * this.totalLength;
      this.medianGaps.push({ start: c - halfGap, end: c + halfGap });
    }
  }

  public isMedianGap(s: number): boolean {
    const w = this.wrapS(s);
    for (const g of this.medianGaps) {
      if (w >= g.start && w <= g.end) return true;
    }
    return false;
  }

  private defineRamps(): void {
    // 2 iconic semi-truck stunt ramps per lap centered on the wider right carriageway
    const placements: Array<{ frac: number; lateral: number }> = [
      { frac: 0.20, lateral: CARRIAGEWAY_CENTER },
      { frac: 0.67, lateral: CARRIAGEWAY_CENTER },
    ];
    for (const p of placements) {
      this.ramps.push({
        s: p.frac * this.totalLength,
        lateral: p.lateral,
        width: 3.8,
        length: 14.2,
        height: 3.05,
      });
    }
  }

  public wrapS(s: number): number {
    let w = s % this.totalLength;
    if (w < 0) w += this.totalLength;
    return w;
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
    };

    res.pos.lerpVectors(a.pos, b.pos, alpha);
    res.tangent.lerpVectors(a.tangent, b.tangent, alpha).normalize();
    res.right.lerpVectors(a.right, b.right, alpha).normalize();
    res.up.lerpVectors(a.up, b.up, alpha).normalize();
    res.curvature = a.curvature + (b.curvature - a.curvature) * alpha;
    res.slopeAngle = a.slopeAngle + (b.slopeAngle - a.slopeAngle) * alpha;
    return res;
  }

  public buildEnvironment(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    asphaltTex: THREE.Texture,
    buildingTex: THREE.Texture,
    palmModel: THREE.Group,
    rampTruckModel: THREE.Group
  ): void {
    // 1. Sunset Sky Dome + PMREM Environment Map for realistic coastal reflections
    const skyDome = this.createSunsetSky();
    scene.add(skyDome);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyEnvScene = new THREE.Scene();
    skyEnvScene.add(this.createSunsetSky());
    scene.environment = pmrem.fromScene(skyEnvScene, 0.04).texture;
    pmrem.dispose();

    // 2. Ocean & Golden Tropical Beach Ground
    this.buildOceanAndGround();

    // 3. Wide Road Ribbon + Rideable Coastal Sidewalk (Calçada) + Outer Neon Guardrails
    this.buildRoadGeometry(asphaltTex);

    // 3b. Physical & Visual Central Median (Canteiro Central) with frequent crossovers
    this.buildCentralMedian(palmModel);

    // 4. Semi-Truck Car-Carrier Stunt Ramps
    this.buildRamps(rampTruckModel);

    // 5. Start/Finish Neon Arch + Checkpoint Arches
    this.buildArches();

    // 6. Streetlights lining the outer sidewalk edge
    this.buildStreetlights();

    // 7. Instanced Palm Trees (from Blender GLB) outside the rideable sidewalk
    this.buildPalmTrees(palmModel);

    // 8. Tropical Art-Deco & Glass Coastal City Skyline
    this.buildCitySkyline(buildingTex);

    scene.add(this.worldGroup);
  }

  public update(elapsedTime: number): void {
    if (this.oceanMat) {
      this.oceanMat.uniforms.uTime.value = elapsedTime;
    }
  }

  private createSunsetSky(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(1600, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(-0.55, 0.14, 0.82).normalize() },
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
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, -0.2, 1.0);

          vec3 zenith = vec3(0.11, 0.06, 0.28);     // Deep twilight violet
          vec3 midSky = vec3(0.64, 0.18, 0.44);     // Rich sunset magenta-rose
          vec3 horizon = vec3(0.96, 0.44, 0.22);    // Warm golden-coral sunset
          vec3 below = vec3(0.22, 0.10, 0.24);

          vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.30, max(h, 0.0)));
          col = mix(col, zenith, smoothstep(0.24, 0.80, max(h, 0.0)));
          if (h < 0.0) {
            col = mix(horizon, below, smoothstep(0.0, -0.18, h));
          }

          float sunDot = max(dot(dir, uSunDir), 0.0);
          float sunGlow = pow(sunDot, 16.0) * 0.32 + pow(sunDot, 180.0) * 0.55;
          float sunDisc = smoothstep(0.9986, 0.9994, sunDot);
          col += vec3(1.0, 0.65, 0.28) * sunGlow;
          col = mix(col, vec3(1.0, 0.88, 0.64), sunDisc);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    return new THREE.Mesh(geo, mat);
  }

  private buildOceanAndGround(): void {
    // Shimmering tropical ocean at y = -1.6
    const oceanGeo = new THREE.PlaneGeometry(3400, 3400, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);

    this.oceanMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(-0.55, 0.14, 0.82).normalize() },
        uFogColor: { value: new THREE.Color(SUNSET_FOG_COLOR) },
        uFogDensity: { value: SUNSET_FOG_DENSITY },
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
        varying vec3 vWorldPos;
        void main() {
          vec2 p = vWorldPos.xz * 0.04;
          float wave = sin(p.x * 1.7 + uTime * 1.3) * 0.5 + cos(p.y * 2.1 - uTime * 1.1) * 0.5;
          float wave2 = sin(p.x * 3.5 - p.y * 2.8 + uTime * 2.1) * 0.25;
          vec3 n = normalize(vec3((wave + wave2) * 0.12, 1.0, (wave - wave2) * 0.12));

          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);

          vec3 deepCol = vec3(0.05, 0.22, 0.34);
          vec3 skyRefl = vec3(0.95, 0.42, 0.44);
          vec3 col = mix(deepCol, skyRefl, clamp(fresnel * 0.85 + 0.12, 0.0, 1.0));

          vec3 refl = reflect(-uSunDir, n);
          float spec = pow(max(dot(viewDir, refl), 0.0), 48.0);
          col += vec3(1.0, 0.78, 0.45) * spec * 1.6;

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-dist * dist * uFogDensity * uFogDensity);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    this.oceanMesh.position.set(250, -1.6, 120);
    this.worldGroup.add(this.oceanMesh);

    // Coastal island / golden beach landmass under the circuit
    const sandGeo = new THREE.CircleGeometry(430, 48);
    sandGeo.rotateX(-Math.PI / 2);
    const sandMat = new THREE.MeshStandardMaterial({
      color: 0xd9a875,
      roughness: 0.92,
      metalness: 0.0,
    });
    const sand = new THREE.Mesh(sandGeo, sandMat);
    sand.position.set(310, -0.95, 115);
    sand.receiveShadow = true;
    this.worldGroup.add(sand);
  }

  private buildMarkedAsphaltTexture(baseTex: THREE.Texture): THREE.CanvasTexture {
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const img = baseTex.image as HTMLImageElement | HTMLCanvasElement | undefined;
    if (img) {
      ctx.drawImage(img, 0, 0, size, size);
      ctx.fillStyle = 'rgba(26, 24, 34, 0.22)';
      ctx.fillRect(0, 0, size, size);
    } else {
      ctx.fillStyle = '#363442';
      ctx.fillRect(0, 0, size, size);
    }

    // Solid white shoulder lines on outer edges
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(18, 0, 11, size);
    ctx.fillRect(size - 29, 0, 11, size);

    // Inner yellow edge lines flanking the central median (canteiro central)
    const medianFrac = MEDIAN_HALF_WIDTH / ROAD_HALF_WIDTH; // ~0.077
    const innerLeftX = size * (0.5 - medianFrac * 0.5) - 14;
    const innerRightX = size * (0.5 + medianFrac * 0.5) + 4;
    ctx.fillStyle = 'rgba(255, 204, 58, 0.95)';
    ctx.fillRect(innerLeftX, 0, 10, size);
    ctx.fillRect(innerRightX, 0, 10, size);

    // Crisp dashed white lane dividers down the center of EACH wide carriageway
    const leftCarriageCenter = size * (0.25 - medianFrac * 0.25);
    const rightCarriageCenter = size * (0.75 + medianFrac * 0.25);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    for (let y = 40; y < size; y += 160) {
      ctx.fillRect(leftCarriageCenter - 5, y, 10, 82);
      ctx.fillRect(rightCarriageCenter - 5, y, 10, 82);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private buildSidewalkTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Warm tropical promenade tiles (Copacabana / Miami boardwalk inspired)
    ctx.fillStyle = '#c8b39a';
    ctx.fillRect(0, 0, size, size);

    // Subtle wavy mosaic bands & tile grid
    ctx.fillStyle = '#b49b80';
    for (let y = 0; y < size; y += 64) {
      ctx.fillRect(0, y, size, 4);
    }
    for (let x = 0; x < size; x += 64) {
      ctx.fillRect(x, 0, 4, size);
    }
    // Decorative coastal stripe near outer edge
    ctx.fillStyle = 'rgba(255, 244, 224, 0.45)';
    ctx.fillRect(16, 0, 14, size);
    ctx.fillRect(size - 30, 0, 14, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildRoadGeometry(asphaltTex: THREE.Texture): void {
    const roadTex = this.buildMarkedAsphaltTexture(asphaltTex);
    const sidewalkTex = this.buildSidewalkTexture();

    const segs = 460;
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
    const outerEdge = ROAD_HALF_WIDTH + SIDEWALK_WIDTH;

    for (let i = 0; i <= segs; i++) {
      const s = (i / segs) * this.totalLength;
      this.sample(s, sTemp);
      const { pos, right, up } = sTemp;

      const leftPt = pos.clone().addScaledVector(right, -ROAD_HALF_WIDTH);
      const rightPt = pos.clone().addScaledVector(right, ROAD_HALF_WIDTH);

      positions.push(leftPt.x, leftPt.y, leftPt.z, rightPt.x, rightPt.y, rightPt.z);
      normals.push(up.x, up.y, up.z, up.x, up.y, up.z);
      const vCoord = s / 20.0;
      uvs.push(0, vCoord, 1, vCoord);

      if (i < segs) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }

      // Rideable Sidewalks (Calçada) on both sides + outer skirt & outer neon boundary rail
      for (const side of [-1, 1]) {
        const walkInner = pos.clone().addScaledVector(right, side * ROAD_HALF_WIDTH);
        walkInner.y += 0.10;
        const walkOuter = pos.clone().addScaledVector(right, side * outerEdge);
        walkOuter.y += 0.12;

        const wBase = walkPositions.length / 3;
        walkPositions.push(walkInner.x, walkInner.y, walkInner.z, walkOuter.x, walkOuter.y, walkOuter.z);
        walkNormals.push(up.x, up.y, up.z, up.x, up.y, up.z);
        walkUvs.push(0, s / 6.0, 1, s / 6.0);

        // Outer embankment skirt down to beach/ocean
        const skirtBot = pos.clone().addScaledVector(right, side * (outerEdge + 2.8));
        skirtBot.y -= 2.8;
        const sBase = skirtPositions.length / 3;
        skirtPositions.push(walkOuter.x, walkOuter.y, walkOuter.z, skirtBot.x, skirtBot.y, skirtBot.z);
        skirtNormals.push(up.x, up.y, up.z, side * right.x, 0.3, side * right.z);

        // Low outer neon guardrail at the far edge of the rideable sidewalk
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
            skirtIndices.push(sBase, sBase + nextOffset, sBase + 1, sBase + 1, sBase + nextOffset, sBase + nextOffset + 1);
            railIndices.push(rBase, rBase + nextOffset, rBase + 1, rBase + 1, rBase + nextOffset, rBase + nextOffset + 1);
          } else {
            walkIndices.push(wBase, wBase + 1, wBase + nextOffset, wBase + 1, wBase + nextOffset + 1, wBase + nextOffset);
            skirtIndices.push(sBase, sBase + 1, sBase + nextOffset, sBase + 1, sBase + nextOffset + 1, sBase + nextOffset);
            railIndices.push(rBase, rBase + 1, rBase + nextOffset, rBase + 1, rBase + nextOffset + 1, rBase + nextOffset);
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
      roughness: 0.34,
      metalness: 0.22,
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
      roughness: 0.78,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const walkMesh = new THREE.Mesh(walkGeo, walkMat);
    walkMesh.receiveShadow = true;
    this.worldGroup.add(walkMesh);

    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
    skirtGeo.setAttribute('normal', new THREE.Float32BufferAttribute(skirtNormals, 3));
    skirtGeo.setIndex(skirtIndices);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: 0x3a3244,
      roughness: 0.82,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.receiveShadow = true;
    this.worldGroup.add(skirtMesh);

    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
    railGeo.setAttribute('normal', new THREE.Float32BufferAttribute(railNormals, 3));
    railGeo.setIndex(railIndices);
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x221b2e,
      emissive: 0xff2e93,
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.6,
      side: THREE.DoubleSide,
    });
    this.worldGroup.add(new THREE.Mesh(railGeo, railMat));
  }

  private buildCentralMedian(palmModel: THREE.Group): void {
    const segs = 460;
    const medianH = 0.42;
    const wBot = MEDIAN_HALF_WIDTH;
    const wTop = MEDIAN_HALF_WIDTH - 0.16;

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

      const lb0 = sTemp.pos.clone().addScaledVector(sTemp.right, -wBot);
      const rb0 = sTemp.pos.clone().addScaledVector(sTemp.right, wBot);
      const lt0 = sTemp.pos.clone().addScaledVector(sTemp.right, -wTop).addScaledVector(sTemp.up, medianH);
      const rt0 = sTemp.pos.clone().addScaledVector(sTemp.right, wTop).addScaledVector(sTemp.up, medianH);

      const lb1 = sNext.pos.clone().addScaledVector(sNext.right, -wBot);
      const rb1 = sNext.pos.clone().addScaledVector(sNext.right, wBot);
      const lt1 = sNext.pos.clone().addScaledVector(sNext.right, -wTop).addScaledVector(sNext.up, medianH);
      const rt1 = sNext.pos.clone().addScaledVector(sNext.right, wTop).addScaledVector(sNext.up, medianH);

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

    const curbGeo = new THREE.BufferGeometry();
    curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
    curbGeo.setAttribute('normal', new THREE.Float32BufferAttribute(curbNorm, 3));
    curbGeo.setIndex(curbIdx);
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xd8cfc4,
      roughness: 0.72,
      metalness: 0.08,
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
      color: 0x1f5c34,
      roughness: 0.9,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const turfMesh = new THREE.Mesh(turfGeo, turfMat);
    turfMesh.receiveShadow = true;
    this.worldGroup.add(turfMesh);

    // Instanced glowing warm-amber divider bollards along the central median
    const bollardGeo = new THREE.BoxGeometry(0.18, 0.42, 0.18);
    bollardGeo.translate(0, 0.21, 0);
    const bollardMat = new THREE.MeshStandardMaterial({
      color: 0x262030,
      roughness: 0.4,
      metalness: 0.6,
    });
    const capGeo = new THREE.BoxGeometry(0.22, 0.10, 0.22);
    capGeo.translate(0, 0.44, 0);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xffd266,
      emissive: 0xffa822,
      emissiveIntensity: 3.0,
    });

    const bollardMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();
    const bollardCount = 84;
    for (let i = 0; i < bollardCount; i++) {
      const s = (i / bollardCount) * this.totalLength;
      if (this.isMedianGap(s)) continue;
      this.sample(s, sTemp);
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

    // Visual cyan/amber crossover markers on the asphalt inside each median gap so players spot openings from afar
    const crossGeo = new THREE.PlaneGeometry(MEDIAN_HALF_WIDTH * 1.9, 1.8);
    crossGeo.rotateX(-Math.PI / 2);
    const crossMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const crossMats: THREE.Matrix4[] = [];
    for (const g of this.medianGaps) {
      for (let offset = -14; offset <= 14; offset += 7) {
        const sc = (g.start + g.end) * 0.5 + offset;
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

    // Ornamental compact tropical palms spaced cleanly along the solid central median segments
    const palmMeshes: THREE.Mesh[] = [];
    palmModel.traverse((obj) => {
      if (obj instanceof THREE.Mesh) palmMeshes.push(obj);
    });
    if (palmMeshes.length > 0) {
      const mPalmMats: THREE.Matrix4[] = [];
      const medianPalmSlots = 28;
      for (let i = 0; i < medianPalmSlots; i++) {
        const s = ((i + 0.5) / medianPalmSlots) * this.totalLength;
        if (this.isMedianGap(s)) continue;
        const frac = s / this.totalLength;
        if (Math.abs(frac - 0.0) < 0.02 || Math.abs(frac - 0.33) < 0.02 || Math.abs(frac - 0.66) < 0.02 || frac > 0.98) {
          continue;
        }
        this.sample(s, sTemp);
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
        m.emissiveIntensity = 4.6;
      } else if (phase === '3') {
        const lit = i === 0;
        m.color.setHex(lit ? 0xff2244 : 0x2a141c);
        m.emissive.setHex(lit ? 0xff1a33 : 0x22080e);
        m.emissiveIntensity = lit ? 4.2 : 0.25;
      } else if (phase === '2') {
        const lit = i <= 1;
        m.color.setHex(lit ? 0xff2244 : 0x2a141c);
        m.emissive.setHex(lit ? 0xff1a33 : 0x22080e);
        m.emissiveIntensity = lit ? 4.2 : 0.25;
      } else if (phase === '1') {
        const lit = i <= 2;
        m.color.setHex(lit ? 0xff2244 : 0x2a141c);
        m.emissive.setHex(lit ? 0xff1a33 : 0x22080e);
        m.emissiveIntensity = lit ? 4.4 : 0.25;
      } else {
        m.color.setHex(0x3a1c28);
        m.emissive.setHex(0x551226);
        m.emissiveIntensity = 0.55;
      }
    }
  }

  private createStartBannerTexture(): THREE.CanvasTexture {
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

    // Main bold headline: JUNIORS MOTO RACING
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 72px ChakraPetch, system-ui, sans-serif';
    ctx.shadowColor = 'rgba(255, 46, 147, 0.85)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#fff5da';
    ctx.fillText('JUNIORS MOTO RACING', w * 0.5, h * 0.48);

    // Subtle sub-stripe
    ctx.shadowBlur = 8;
    ctx.shadowColor = 'rgba(0, 240, 255, 0.8)';
    ctx.font = '700 22px ChakraPetch, system-ui, sans-serif';
    ctx.fillStyle = '#00f0ff';
    ctx.fillText('LARGADA OFICIAL  •  CIRCUITO COSTEIRO', w * 0.5, h * 0.78);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private buildStartingGridMarkings(): void {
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

    const lineW = ROAD_HALF_WIDTH - MEDIAN_HALF_WIDTH - 0.6;
    const lineGeo = new THREE.PlaneGeometry(lineW, 2.2);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshBasicMaterial({
      map: checkTex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const lineSample = this.sample(START_GANTRY_S - 3.0);
    const lineMesh = new THREE.Mesh(lineGeo, lineMat);
    lineMesh.position
      .copy(lineSample.pos)
      .addScaledVector(lineSample.right, CARRIAGEWAY_CENTER)
      .addScaledVector(lineSample.up, 0.04);
    const lineBasis = new THREE.Matrix4().makeBasis(
      lineSample.right.clone().negate(),
      lineSample.up,
      lineSample.tangent
    );
    lineMesh.quaternion.setFromRotationMatrix(lineBasis);
    this.worldGroup.add(lineMesh);

    // 2. Painted white MotoGP-style starting grid boxes (6 staggered slots on right carriageway)
    const boxCanvas = document.createElement('canvas');
    boxCanvas.width = 128;
    boxCanvas.height = 192;
    const bctx = boxCanvas.getContext('2d')!;
    bctx.clearRect(0, 0, 128, 192);
    bctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    // Front bar + side brackets forming a clean racing grid box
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

    const gridSlots = [
      { s: 40, lat: 5.8 },
      { s: 34, lat: 12.6 },
      { s: 28, lat: 5.8 },
      { s: 22, lat: 12.6 },
      { s: 16, lat: 5.8 },
      { s: 10, lat: 12.6 },
    ];
    for (const slot of gridSlots) {
      const gs = this.sample(slot.s + 0.5);
      const bm = new THREE.Mesh(boxGeo, boxMat);
      bm.position
        .copy(gs.pos)
        .addScaledVector(gs.right, slot.lat)
        .addScaledVector(gs.up, 0.038);
      const bBasis = new THREE.Matrix4().makeBasis(gs.right.clone().negate(), gs.up, gs.tangent);
      bm.quaternion.setFromRotationMatrix(bBasis);
      this.worldGroup.add(bm);
    }
  }

  private buildArches(): void {
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1a1428,
      metalness: 0.7,
      roughness: 0.25,
    });
    const neonCyan = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 2.6,
    });
    const neonPink = new THREE.MeshStandardMaterial({
      color: 0xff2e93,
      emissive: 0xff2e93,
      emissiveIntensity: 2.6,
    });

    const archPositions = [START_GANTRY_S, 0.33 * this.totalLength, 0.66 * this.totalLength];
    const outerSpan = (ROAD_HALF_WIDTH + SIDEWALK_WIDTH) * 2 + 2.4;

    const pillarGeo = new THREE.BoxGeometry(0.95, 11.2, 0.95);
    const topBeamGeo = new THREE.BoxGeometry(outerSpan + 1.2, 1.4, 1.15);
    const neonStripGeo = new THREE.BoxGeometry(outerSpan + 0.4, 0.38, 1.28);

    archPositions.forEach((archS, idx) => {
      const sample = this.sample(archS);
      const g = new THREE.Group();

      const leftP = new THREE.Mesh(pillarGeo, pillarMat);
      leftP.position.set(-outerSpan * 0.5, 5.6, 0);
      const rightP = new THREE.Mesh(pillarGeo, pillarMat);
      rightP.position.set(outerSpan * 0.5, 5.6, 0);

      const topBeam = new THREE.Mesh(topBeamGeo, pillarMat);
      topBeam.position.set(0, 10.9, 0);

      const neonStrip = new THREE.Mesh(
        neonStripGeo,
        idx === 0 ? neonPink : neonCyan
      );
      neonStrip.position.set(0, 10.25, 0);

      g.add(leftP, rightP, topBeam, neonStrip);

      // Starting gantry overhead sign ("JUNIORS MOTO RACING") + 4 launch lights centered over the right carriageway
      if (idx === 0) {
        const signTex = this.createStartBannerTexture();
        const signW = 16.4;
        const signH = 3.2;
        // Local -X maps to +sample.right (right carriageway where the grid lines up)
        const signCenterX = -CARRIAGEWAY_CENTER;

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
          emissiveIntensity: 0.95,
          roughness: 0.35,
          metalness: 0.1,
        });
        const signPlaneGeo = new THREE.PlaneGeometry(signW, signH);

        // Front face facing -Z (directly toward the bikes lined up on the starting grid)
        const frontFace = new THREE.Mesh(signPlaneGeo, signMat);
        frontFace.position.set(signCenterX, 8.8, -0.34);
        frontFace.rotation.y = Math.PI;
        g.add(frontFace);

        // Back face facing +Z
        const backFace = new THREE.Mesh(signPlaneGeo, signMat);
        backFace.position.set(signCenterX, 8.8, 0.34);
        g.add(backFace);

        // 4 Starting light pods suspended just below the sign board
        const podHousing = new THREE.Mesh(
          new THREE.BoxGeometry(4.6, 0.82, 0.5),
          pillarMat
        );
        podHousing.position.set(signCenterX, 6.65, -0.18);
        g.add(podHousing);

        const bulbGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.16, 16);
        bulbGeo.rotateX(Math.PI / 2);
        this.startLightMats = [];
        for (let li = 0; li < 4; li++) {
          const lightMat = new THREE.MeshStandardMaterial({
            color: 0x3a1c28,
            emissive: 0x551226,
            emissiveIntensity: 0.55,
            roughness: 0.2,
          });
          this.startLightMats.push(lightMat);
          const bulb = new THREE.Mesh(bulbGeo, lightMat);
          // Arrange left-to-right from player's viewpoint (remember local -X is player's right)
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

  private buildStreetlights(): void {
    const count = 72;
    const poleGeo = new THREE.CylinderGeometry(0.12, 0.18, 9.2, 6);
    poleGeo.translate(0, 4.6, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262234, metalness: 0.7, roughness: 0.35 });

    const lampGeo = new THREE.BoxGeometry(1.5, 0.24, 0.45);
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffe4b5,
      emissive: 0xffaa44,
      emissiveIntensity: 3.4,
    });

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, count * 2);
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, count * 2);
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();
    const poleDist = ROAD_HALF_WIDTH + SIDEWALK_WIDTH + 0.7;

    let idx = 0;
    for (let i = 0; i < count; i++) {
      const s = (i / count) * this.totalLength;
      this.sample(s, sTemp);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);

      for (const side of [-1, 1]) {
        const basePos = sTemp.pos.clone().addScaledVector(sTemp.right, side * poleDist);
        dummy.position.copy(basePos);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(idx, dummy.matrix);

        const lampPos = basePos.clone().addScaledVector(sTemp.right, -side * 1.1);
        lampPos.y += 9.0;
        dummy.position.copy(lampPos);
        dummy.updateMatrix();
        lamps.setMatrixAt(idx, dummy.matrix);
        idx++;
      }
    }
    poles.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(poles, lamps);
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
    const minDist = ROAD_HALF_WIDTH + SIDEWALK_WIDTH + 3.2;

    const count = 95;
    for (let i = 0; i < count; i++) {
      const s = (i / count) * this.totalLength + 7.0;
      this.sample(s, sTemp);
      for (const side of [-1, 1]) {
        if (side === -1 && i % 3 === 1) continue;
        const dist = minDist + ((i * 37) % 10) * 0.7;
        const pos = sTemp.pos.clone().addScaledVector(sTemp.right, side * dist);
        pos.y = Math.max(-0.35, pos.y - 0.6);

        dummy.position.copy(pos);
        dummy.rotation.set(0, ((i * 1.7 + side) % 6.28), 0);
        const sc = 0.85 + ((i * 19) % 10) * 0.045;
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        placements.push(dummy.matrix.clone());
      }
    }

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

  private buildBuildingWindowEmissiveMap(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);

    const cols = 8;
    const rows = 12;
    const cellW = size / cols;
    const cellH = size / rows;
    const tones = ['#ffcf78', '#ffe4a8', '#ff9b6a', '#8cf0ff', '#ffc4d6'];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        // Deterministic lively pattern of lit vs unlit windows
        const hash = (r * 37 + c * 17 + r * c * 13) % 100;
        if (hash < 46) continue;
        ctx.fillStyle = tones[(r + c * 3) % tones.length];
        ctx.globalAlpha = hash > 78 ? 0.95 : 0.62;
        ctx.fillRect(c * cellW + 5, r * cellH + 4, cellW - 10, cellH - 8);
      }
    }
    ctx.globalAlpha = 1;

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 3);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildCitySkyline(buildingTex: THREE.Texture): void {
    buildingTex.wrapS = THREE.RepeatWrapping;
    buildingTex.wrapT = THREE.RepeatWrapping;
    buildingTex.colorSpace = THREE.SRGBColorSpace;
    buildingTex.repeat.set(2, 3);

    const windowEmissiveTex = this.buildBuildingWindowEmissiveMap();

    const bldgGeo = new THREE.BoxGeometry(1, 1, 1);
    bldgGeo.translate(0, 0.5, 0);

    const bldgMat = new THREE.MeshStandardMaterial({
      map: buildingTex,
      roughness: 0.34,
      metalness: 0.32,
      emissive: 0xffd2a6,
      emissiveMap: windowEmissiveTex,
      emissiveIntensity: 1.15,
    });

    const neonRoofGeo = new THREE.BoxGeometry(1.03, 0.7, 1.03);
    const neonRoofMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xff4596,
      emissiveIntensity: 2.2,
    });

    const placements: Array<{ pos: THREE.Vector3; sx: number; sy: number; sz: number; yaw: number; color: THREE.Color }> = [];
    const sTemp = this.sample(0);
    const palette = [
      new THREE.Color(0xffe0d2),
      new THREE.Color(0xd2f4ff),
      new THREE.Color(0xffcde8),
      new THREE.Color(0xffe8b8),
      new THREE.Color(0xd8d0ff),
    ];

    const slots = 68;
    const baseOffset = ROAD_HALF_WIDTH + SIDEWALK_WIDTH + 20;
    for (let i = 0; i < slots; i++) {
      const s = (i / slots) * this.totalLength;
      this.sample(s, sTemp);
      const side = -1;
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
}
