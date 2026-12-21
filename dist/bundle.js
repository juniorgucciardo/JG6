// src/game.ts
import * as THREE3 from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// src/track.ts
import * as THREE from "three";
var ROAD_HALF_WIDTH = 17.2;
var MEDIAN_HALF_WIDTH = 1.2;
var SIDEWALK_WIDTH = 5.4;
var CARRIAGEWAY_CENTER = (ROAD_HALF_WIDTH + MEDIAN_HALF_WIDTH) * 0.5;
var START_GANTRY_S = 48;
var SUNSET_FOG_COLOR = 14180936;
var SUNSET_FOG_DENSITY = 21e-4;
var TrackSystem = class {
  curve;
  totalLength;
  ramps = [];
  worldGroup = new THREE.Group();
  samplesCount = 1200;
  samples = [];
  oceanMesh = null;
  oceanMat = null;
  medianGaps = [];
  startLightMats = [];
  constructor() {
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
      new THREE.Vector3(65, 6, -260),
      new THREE.Vector3(-15, 1.6, -135)
    ];
    this.curve = new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.45);
    this.totalLength = this.curve.getLength();
    this.precomputeSamples();
    this.defineMedianGaps();
    this.defineRamps();
  }
  precomputeSamples() {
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
  defineMedianGaps() {
    const gapCenters = [0.06, 0.14, 0.22, 0.3, 0.38, 0.46, 0.54, 0.62, 0.7, 0.78, 0.86, 0.94];
    const halfGap = 24;
    for (const frac of gapCenters) {
      const c = frac * this.totalLength;
      this.medianGaps.push({ start: c - halfGap, end: c + halfGap });
    }
  }
  isMedianGap(s) {
    const w = this.wrapS(s);
    for (const g of this.medianGaps) {
      if (w >= g.start && w <= g.end) return true;
    }
    return false;
  }
  defineRamps() {
    const placements = [
      { frac: 0.2, lateral: CARRIAGEWAY_CENTER },
      { frac: 0.67, lateral: CARRIAGEWAY_CENTER }
    ];
    for (const p of placements) {
      this.ramps.push({
        s: p.frac * this.totalLength,
        lateral: p.lateral,
        width: 3.8,
        length: 14.2,
        height: 3.05
      });
    }
  }
  wrapS(s) {
    let w = s % this.totalLength;
    if (w < 0) w += this.totalLength;
    return w;
  }
  sample(s, out) {
    const wrapped = this.wrapS(s);
    const f = wrapped / this.totalLength * this.samplesCount;
    const i0 = Math.floor(f) % this.samplesCount;
    const i1 = (i0 + 1) % this.samplesCount;
    const alpha = f - Math.floor(f);
    const a = this.samples[i0];
    const b = this.samples[i1];
    const res = out ?? {
      pos: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
      curvature: 0,
      slopeAngle: 0
    };
    res.pos.lerpVectors(a.pos, b.pos, alpha);
    res.tangent.lerpVectors(a.tangent, b.tangent, alpha).normalize();
    res.right.lerpVectors(a.right, b.right, alpha).normalize();
    res.up.lerpVectors(a.up, b.up, alpha).normalize();
    res.curvature = a.curvature + (b.curvature - a.curvature) * alpha;
    res.slopeAngle = a.slopeAngle + (b.slopeAngle - a.slopeAngle) * alpha;
    return res;
  }
  buildEnvironment(scene, renderer, asphaltTex, buildingTex, palmModel, rampTruckModel) {
    const skyDome = this.createSunsetSky();
    scene.add(skyDome);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyEnvScene = new THREE.Scene();
    skyEnvScene.add(this.createSunsetSky());
    scene.environment = pmrem.fromScene(skyEnvScene, 0.04).texture;
    pmrem.dispose();
    this.buildOceanAndGround();
    this.buildRoadGeometry(asphaltTex);
    this.buildCentralMedian(palmModel);
    this.buildRamps(rampTruckModel);
    this.buildArches();
    this.buildStreetlights();
    this.buildPalmTrees(palmModel);
    this.buildCitySkyline(buildingTex);
    scene.add(this.worldGroup);
  }
  update(elapsedTime) {
    if (this.oceanMat) {
      this.oceanMat.uniforms.uTime.value = elapsedTime;
    }
  }
  createSunsetSky() {
    const geo = new THREE.SphereGeometry(1600, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(-0.55, 0.14, 0.82).normalize() }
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
      `
    });
    return new THREE.Mesh(geo, mat);
  }
  buildOceanAndGround() {
    const oceanGeo = new THREE.PlaneGeometry(3400, 3400, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);
    this.oceanMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(-0.55, 0.14, 0.82).normalize() },
        uFogColor: { value: new THREE.Color(SUNSET_FOG_COLOR) },
        uFogDensity: { value: SUNSET_FOG_DENSITY }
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
      `
    });
    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    this.oceanMesh.position.set(250, -1.6, 120);
    this.worldGroup.add(this.oceanMesh);
    const sandGeo = new THREE.CircleGeometry(430, 48);
    sandGeo.rotateX(-Math.PI / 2);
    const sandMat = new THREE.MeshStandardMaterial({
      color: 14264437,
      roughness: 0.92,
      metalness: 0
    });
    const sand = new THREE.Mesh(sandGeo, sandMat);
    sand.position.set(310, -0.95, 115);
    sand.receiveShadow = true;
    this.worldGroup.add(sand);
  }
  buildMarkedAsphaltTexture(baseTex) {
    const size = 1024;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const img = baseTex.image;
    if (img) {
      ctx.drawImage(img, 0, 0, size, size);
      ctx.fillStyle = "rgba(26, 24, 34, 0.22)";
      ctx.fillRect(0, 0, size, size);
    } else {
      ctx.fillStyle = "#363442";
      ctx.fillRect(0, 0, size, size);
    }
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fillRect(18, 0, 11, size);
    ctx.fillRect(size - 29, 0, 11, size);
    const medianFrac = MEDIAN_HALF_WIDTH / ROAD_HALF_WIDTH;
    const innerLeftX = size * (0.5 - medianFrac * 0.5) - 14;
    const innerRightX = size * (0.5 + medianFrac * 0.5) + 4;
    ctx.fillStyle = "rgba(255, 204, 58, 0.95)";
    ctx.fillRect(innerLeftX, 0, 10, size);
    ctx.fillRect(innerRightX, 0, 10, size);
    const leftCarriageCenter = size * (0.25 - medianFrac * 0.25);
    const rightCarriageCenter = size * (0.75 + medianFrac * 0.25);
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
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
  buildSidewalkTexture() {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#c8b39a";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#b49b80";
    for (let y = 0; y < size; y += 64) {
      ctx.fillRect(0, y, size, 4);
    }
    for (let x = 0; x < size; x += 64) {
      ctx.fillRect(x, 0, 4, size);
    }
    ctx.fillStyle = "rgba(255, 244, 224, 0.45)";
    ctx.fillRect(16, 0, 14, size);
    ctx.fillRect(size - 30, 0, 14, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }
  buildRoadGeometry(asphaltTex) {
    const roadTex = this.buildMarkedAsphaltTexture(asphaltTex);
    const sidewalkTex = this.buildSidewalkTexture();
    const segs = 460;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const walkPositions = [];
    const walkNormals = [];
    const walkUvs = [];
    const walkIndices = [];
    const skirtPositions = [];
    const skirtNormals = [];
    const skirtIndices = [];
    const railPositions = [];
    const railNormals = [];
    const railIndices = [];
    const sTemp = this.sample(0);
    const outerEdge = ROAD_HALF_WIDTH + SIDEWALK_WIDTH;
    for (let i = 0; i <= segs; i++) {
      const s = i / segs * this.totalLength;
      this.sample(s, sTemp);
      const { pos, right, up } = sTemp;
      const leftPt = pos.clone().addScaledVector(right, -ROAD_HALF_WIDTH);
      const rightPt = pos.clone().addScaledVector(right, ROAD_HALF_WIDTH);
      positions.push(leftPt.x, leftPt.y, leftPt.z, rightPt.x, rightPt.y, rightPt.z);
      normals.push(up.x, up.y, up.z, up.x, up.y, up.z);
      const vCoord = s / 20;
      uvs.push(0, vCoord, 1, vCoord);
      if (i < segs) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
      for (const side of [-1, 1]) {
        const walkInner = pos.clone().addScaledVector(right, side * ROAD_HALF_WIDTH);
        walkInner.y += 0.1;
        const walkOuter = pos.clone().addScaledVector(right, side * outerEdge);
        walkOuter.y += 0.12;
        const wBase = walkPositions.length / 3;
        walkPositions.push(walkInner.x, walkInner.y, walkInner.z, walkOuter.x, walkOuter.y, walkOuter.z);
        walkNormals.push(up.x, up.y, up.z, up.x, up.y, up.z);
        walkUvs.push(0, s / 6, 1, s / 6);
        const skirtBot = pos.clone().addScaledVector(right, side * (outerEdge + 2.8));
        skirtBot.y -= 2.8;
        const sBase = skirtPositions.length / 3;
        skirtPositions.push(walkOuter.x, walkOuter.y, walkOuter.z, skirtBot.x, skirtBot.y, skirtBot.z);
        skirtNormals.push(up.x, up.y, up.z, side * right.x, 0.3, side * right.z);
        const rBot = pos.clone().addScaledVector(right, side * (outerEdge + 0.15));
        rBot.y += 0.12;
        const rTop = rBot.clone();
        rTop.y += 0.56;
        const rBase = railPositions.length / 3;
        railPositions.push(rBot.x, rBot.y, rBot.z, rTop.x, rTop.y, rTop.z);
        const nSide = right.clone().multiplyScalar(-side);
        railNormals.push(nSide.x, nSide.y, nSide.z, nSide.x, nSide.y, nSide.z);
        if (i < segs) {
          const nextOffset = 4;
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
    roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    roadGeo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    roadGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    roadGeo.setIndex(indices);
    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: 0.34,
      metalness: 0.22,
      side: THREE.DoubleSide
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.worldGroup.add(roadMesh);
    const walkGeo = new THREE.BufferGeometry();
    walkGeo.setAttribute("position", new THREE.Float32BufferAttribute(walkPositions, 3));
    walkGeo.setAttribute("normal", new THREE.Float32BufferAttribute(walkNormals, 3));
    walkGeo.setAttribute("uv", new THREE.Float32BufferAttribute(walkUvs, 2));
    walkGeo.setIndex(walkIndices);
    const walkMat = new THREE.MeshStandardMaterial({
      map: sidewalkTex,
      roughness: 0.78,
      metalness: 0.05,
      side: THREE.DoubleSide
    });
    const walkMesh = new THREE.Mesh(walkGeo, walkMat);
    walkMesh.receiveShadow = true;
    this.worldGroup.add(walkMesh);
    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute("position", new THREE.Float32BufferAttribute(skirtPositions, 3));
    skirtGeo.setAttribute("normal", new THREE.Float32BufferAttribute(skirtNormals, 3));
    skirtGeo.setIndex(skirtIndices);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: 3813956,
      roughness: 0.82,
      metalness: 0.08,
      side: THREE.DoubleSide
    });
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.receiveShadow = true;
    this.worldGroup.add(skirtMesh);
    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute("position", new THREE.Float32BufferAttribute(railPositions, 3));
    railGeo.setAttribute("normal", new THREE.Float32BufferAttribute(railNormals, 3));
    railGeo.setIndex(railIndices);
    const railMat = new THREE.MeshStandardMaterial({
      color: 2235182,
      emissive: 16723603,
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.6,
      side: THREE.DoubleSide
    });
    this.worldGroup.add(new THREE.Mesh(railGeo, railMat));
  }
  buildCentralMedian(palmModel) {
    const segs = 460;
    const medianH = 0.42;
    const wBot = MEDIAN_HALF_WIDTH;
    const wTop = MEDIAN_HALF_WIDTH - 0.16;
    const curbPos = [];
    const curbNorm = [];
    const curbIdx = [];
    const turfPos = [];
    const turfNorm = [];
    const turfIdx = [];
    const sTemp = this.sample(0);
    const sNext = this.sample(0);
    const pushQuad = (arrPos, arrNorm, arrIdx, a, b, c, d, n) => {
      const base = arrPos.length / 3;
      arrPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      arrNorm.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
      arrIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (let i = 0; i < segs; i++) {
      const s0 = i / segs * this.totalLength;
      const s1 = (i + 1) / segs * this.totalLength;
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
    curbGeo.setAttribute("position", new THREE.Float32BufferAttribute(curbPos, 3));
    curbGeo.setAttribute("normal", new THREE.Float32BufferAttribute(curbNorm, 3));
    curbGeo.setIndex(curbIdx);
    const curbMat = new THREE.MeshStandardMaterial({
      color: 14208964,
      roughness: 0.72,
      metalness: 0.08,
      side: THREE.DoubleSide
    });
    const curbMesh = new THREE.Mesh(curbGeo, curbMat);
    curbMesh.receiveShadow = true;
    curbMesh.castShadow = true;
    this.worldGroup.add(curbMesh);
    const turfGeo = new THREE.BufferGeometry();
    turfGeo.setAttribute("position", new THREE.Float32BufferAttribute(turfPos, 3));
    turfGeo.setAttribute("normal", new THREE.Float32BufferAttribute(turfNorm, 3));
    turfGeo.setIndex(turfIdx);
    const turfMat = new THREE.MeshStandardMaterial({
      color: 2055220,
      roughness: 0.9,
      metalness: 0.02,
      side: THREE.DoubleSide
    });
    const turfMesh = new THREE.Mesh(turfGeo, turfMat);
    turfMesh.receiveShadow = true;
    this.worldGroup.add(turfMesh);
    const bollardGeo = new THREE.BoxGeometry(0.18, 0.42, 0.18);
    bollardGeo.translate(0, 0.21, 0);
    const bollardMat = new THREE.MeshStandardMaterial({
      color: 2498608,
      roughness: 0.4,
      metalness: 0.6
    });
    const capGeo = new THREE.BoxGeometry(0.22, 0.1, 0.22);
    capGeo.translate(0, 0.44, 0);
    const capMat = new THREE.MeshStandardMaterial({
      color: 16765542,
      emissive: 16754722,
      emissiveIntensity: 3
    });
    const bollardMatrices = [];
    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();
    const bollardCount = 84;
    for (let i = 0; i < bollardCount; i++) {
      const s = i / bollardCount * this.totalLength;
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
    const crossGeo = new THREE.PlaneGeometry(MEDIAN_HALF_WIDTH * 1.9, 1.8);
    crossGeo.rotateX(-Math.PI / 2);
    const crossMat = new THREE.MeshBasicMaterial({
      color: 16766287,
      transparent: true,
      opacity: 0.55,
      depthWrite: false
    });
    const crossMats = [];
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
    const palmMeshes = [];
    palmModel.traverse((obj) => {
      if (obj instanceof THREE.Mesh) palmMeshes.push(obj);
    });
    if (palmMeshes.length > 0) {
      const mPalmMats = [];
      const medianPalmSlots = 28;
      for (let i = 0; i < medianPalmSlots; i++) {
        const s = (i + 0.5) / medianPalmSlots * this.totalLength;
        if (this.isMedianGap(s)) continue;
        const frac = s / this.totalLength;
        if (Math.abs(frac - 0) < 0.02 || Math.abs(frac - 0.33) < 0.02 || Math.abs(frac - 0.66) < 0.02 || frac > 0.98) {
          continue;
        }
        this.sample(s, sTemp);
        dummy.position.copy(sTemp.pos).addScaledVector(sTemp.up, medianH - 0.05);
        dummy.rotation.set(0, i * 2.3 % 6.28, 0);
        const sc = 0.44 + i % 3 * 0.04;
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
  buildRamps(rampTruckModel) {
    for (const r of this.ramps) {
      const sample = this.sample(r.s);
      const truck = rampTruckModel.clone(true);
      truck.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      const worldPos = sample.pos.clone().addScaledVector(sample.right, r.lateral).addScaledVector(sample.tangent, 2.1);
      truck.position.copy(worldPos);
      const basis = new THREE.Matrix4().makeBasis(sample.right.clone().negate(), sample.up, sample.tangent);
      truck.quaternion.setFromRotationMatrix(basis);
      this.worldGroup.add(truck);
    }
  }
  setStartLights(phase) {
    if (this.startLightMats.length === 0) return;
    for (let i = 0; i < this.startLightMats.length; i++) {
      const m = this.startLightMats[i];
      if (phase === "go") {
        m.color.setHex(2293640);
        m.emissive.setHex(1376114);
        m.emissiveIntensity = 4.6;
      } else if (phase === "3") {
        const lit = i === 0;
        m.color.setHex(lit ? 16720452 : 2757660);
        m.emissive.setHex(lit ? 16718387 : 2230286);
        m.emissiveIntensity = lit ? 4.2 : 0.25;
      } else if (phase === "2") {
        const lit = i <= 1;
        m.color.setHex(lit ? 16720452 : 2757660);
        m.emissive.setHex(lit ? 16718387 : 2230286);
        m.emissiveIntensity = lit ? 4.2 : 0.25;
      } else if (phase === "1") {
        const lit = i <= 2;
        m.color.setHex(lit ? 16720452 : 2757660);
        m.emissive.setHex(lit ? 16718387 : 2230286);
        m.emissiveIntensity = lit ? 4.4 : 0.25;
      } else {
        m.color.setHex(3808296);
        m.emissive.setHex(5575206);
        m.emissiveIntensity = 0.55;
      }
    }
  }
  createStartBannerTexture() {
    const w = 1024;
    const h = 256;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, "#160c28");
    bgGrad.addColorStop(0.5, "#27123d");
    bgGrad.addColorStop(1, "#160c28");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);
    const barGrad = ctx.createLinearGradient(0, 0, w, 0);
    barGrad.addColorStop(0, "#00f0ff");
    barGrad.addColorStop(0.5, "#ffbe55");
    barGrad.addColorStop(1, "#ff2e93");
    ctx.fillStyle = barGrad;
    ctx.fillRect(0, 0, w, 14);
    ctx.fillRect(0, h - 14, w, 14);
    const sq = 22;
    for (let row = 0; row < 10; row++) {
      for (let col = 0; col < 3; col++) {
        const isWhite = (row + col) % 2 === 0;
        ctx.fillStyle = isWhite ? "rgba(255,255,255,0.9)" : "rgba(18,12,30,0.9)";
        ctx.fillRect(14 + col * sq, 20 + row * sq, sq, sq);
        ctx.fillRect(w - 14 - (col + 1) * sq, 20 + row * sq, sq, sq);
      }
    }
    ctx.strokeStyle = "rgba(0, 240, 255, 0.22)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(96, 54);
    ctx.lineTo(w - 96, 54);
    ctx.moveTo(96, h - 54);
    ctx.lineTo(w - 96, h - 54);
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 72px ChakraPetch, system-ui, sans-serif";
    ctx.shadowColor = "rgba(255, 46, 147, 0.85)";
    ctx.shadowBlur = 18;
    ctx.fillStyle = "#fff5da";
    ctx.fillText("JUNIORS MOTO RACING", w * 0.5, h * 0.48);
    ctx.shadowBlur = 8;
    ctx.shadowColor = "rgba(0, 240, 255, 0.8)";
    ctx.font = "700 22px ChakraPetch, system-ui, sans-serif";
    ctx.fillStyle = "#00f0ff";
    ctx.fillText("LARGADA OFICIAL  \u2022  CIRCUITO COSTEIRO", w * 0.5, h * 0.78);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }
  buildStartingGridMarkings() {
    const checkCanvas = document.createElement("canvas");
    checkCanvas.width = 256;
    checkCanvas.height = 64;
    const cctx = checkCanvas.getContext("2d");
    const cols = 16;
    const rows = 4;
    const cw = checkCanvas.width / cols;
    const ch = checkCanvas.height / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        cctx.fillStyle = (r + c) % 2 === 0 ? "#f8fafc" : "#14111c";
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
      depthWrite: false
    });
    const lineSample = this.sample(START_GANTRY_S - 3);
    const lineMesh = new THREE.Mesh(lineGeo, lineMat);
    lineMesh.position.copy(lineSample.pos).addScaledVector(lineSample.right, CARRIAGEWAY_CENTER).addScaledVector(lineSample.up, 0.04);
    const lineBasis = new THREE.Matrix4().makeBasis(
      lineSample.right.clone().negate(),
      lineSample.up,
      lineSample.tangent
    );
    lineMesh.quaternion.setFromRotationMatrix(lineBasis);
    this.worldGroup.add(lineMesh);
    const boxCanvas = document.createElement("canvas");
    boxCanvas.width = 128;
    boxCanvas.height = 192;
    const bctx = boxCanvas.getContext("2d");
    bctx.clearRect(0, 0, 128, 192);
    bctx.fillStyle = "rgba(255, 255, 255, 0.88)";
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
      depthWrite: false
    });
    const gridSlots = [
      { s: 40, lat: 5.8 },
      { s: 34, lat: 12.6 },
      { s: 28, lat: 5.8 },
      { s: 22, lat: 12.6 },
      { s: 16, lat: 5.8 },
      { s: 10, lat: 12.6 }
    ];
    for (const slot of gridSlots) {
      const gs = this.sample(slot.s + 0.5);
      const bm = new THREE.Mesh(boxGeo, boxMat);
      bm.position.copy(gs.pos).addScaledVector(gs.right, slot.lat).addScaledVector(gs.up, 0.038);
      const bBasis = new THREE.Matrix4().makeBasis(gs.right.clone().negate(), gs.up, gs.tangent);
      bm.quaternion.setFromRotationMatrix(bBasis);
      this.worldGroup.add(bm);
    }
  }
  buildArches() {
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 1709096,
      metalness: 0.7,
      roughness: 0.25
    });
    const neonCyan = new THREE.MeshStandardMaterial({
      color: 61695,
      emissive: 61695,
      emissiveIntensity: 2.6
    });
    const neonPink = new THREE.MeshStandardMaterial({
      color: 16723603,
      emissive: 16723603,
      emissiveIntensity: 2.6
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
      if (idx === 0) {
        const signTex = this.createStartBannerTexture();
        const signW = 16.4;
        const signH = 3.2;
        const signCenterX = -CARRIAGEWAY_CENTER;
        const signFrame = new THREE.Mesh(
          new THREE.BoxGeometry(signW + 0.45, signH + 0.35, 0.6),
          pillarMat
        );
        signFrame.position.set(signCenterX, 8.8, 0);
        g.add(signFrame);
        const signMat = new THREE.MeshStandardMaterial({
          map: signTex,
          emissive: 16777215,
          emissiveMap: signTex,
          emissiveIntensity: 0.95,
          roughness: 0.35,
          metalness: 0.1
        });
        const signPlaneGeo = new THREE.PlaneGeometry(signW, signH);
        const frontFace = new THREE.Mesh(signPlaneGeo, signMat);
        frontFace.position.set(signCenterX, 8.8, -0.34);
        frontFace.rotation.y = Math.PI;
        g.add(frontFace);
        const backFace = new THREE.Mesh(signPlaneGeo, signMat);
        backFace.position.set(signCenterX, 8.8, 0.34);
        g.add(backFace);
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
            color: 3808296,
            emissive: 5575206,
            emissiveIntensity: 0.55,
            roughness: 0.2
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
  buildStreetlights() {
    const count = 72;
    const poleGeo = new THREE.CylinderGeometry(0.12, 0.18, 9.2, 6);
    poleGeo.translate(0, 4.6, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 2499124, metalness: 0.7, roughness: 0.35 });
    const lampGeo = new THREE.BoxGeometry(1.5, 0.24, 0.45);
    const lampMat = new THREE.MeshStandardMaterial({
      color: 16770229,
      emissive: 16755268,
      emissiveIntensity: 3.4
    });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, count * 2);
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, count * 2);
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const basis = new THREE.Matrix4();
    const poleDist = ROAD_HALF_WIDTH + SIDEWALK_WIDTH + 0.7;
    let idx = 0;
    for (let i = 0; i < count; i++) {
      const s = i / count * this.totalLength;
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
        lampPos.y += 9;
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
  buildPalmTrees(palmModel) {
    const meshes = [];
    palmModel.traverse((obj) => {
      if (obj instanceof THREE.Mesh) meshes.push(obj);
    });
    if (meshes.length === 0) return;
    const placements = [];
    const dummy = new THREE.Object3D();
    const sTemp = this.sample(0);
    const minDist = ROAD_HALF_WIDTH + SIDEWALK_WIDTH + 3.2;
    const count = 95;
    for (let i = 0; i < count; i++) {
      const s = i / count * this.totalLength + 7;
      this.sample(s, sTemp);
      for (const side of [-1, 1]) {
        if (side === -1 && i % 3 === 1) continue;
        const dist = minDist + i * 37 % 10 * 0.7;
        const pos = sTemp.pos.clone().addScaledVector(sTemp.right, side * dist);
        pos.y = Math.max(-0.35, pos.y - 0.6);
        dummy.position.copy(pos);
        dummy.rotation.set(0, (i * 1.7 + side) % 6.28, 0);
        const sc = 0.85 + i * 19 % 10 * 0.045;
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
  buildBuildingWindowEmissiveMap() {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, size, size);
    const cols = 8;
    const rows = 12;
    const cellW = size / cols;
    const cellH = size / rows;
    const tones = ["#ffcf78", "#ffe4a8", "#ff9b6a", "#8cf0ff", "#ffc4d6"];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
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
  buildCitySkyline(buildingTex) {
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
      emissive: 16765606,
      emissiveMap: windowEmissiveTex,
      emissiveIntensity: 1.15
    });
    const neonRoofGeo = new THREE.BoxGeometry(1.03, 0.7, 1.03);
    const neonRoofMat = new THREE.MeshStandardMaterial({
      color: 16777215,
      emissive: 16729494,
      emissiveIntensity: 2.2
    });
    const placements = [];
    const sTemp = this.sample(0);
    const palette = [
      new THREE.Color(16769234),
      new THREE.Color(13825279),
      new THREE.Color(16764392),
      new THREE.Color(16771256),
      new THREE.Color(14209279)
    ];
    const slots = 68;
    const baseOffset = ROAD_HALF_WIDTH + SIDEWALK_WIDTH + 20;
    for (let i = 0; i < slots; i++) {
      const s = i / slots * this.totalLength;
      this.sample(s, sTemp);
      const side = -1;
      const offset = baseOffset + i * 29 % 32;
      const pos = sTemp.pos.clone().addScaledVector(sTemp.right, side * offset);
      pos.y = -0.6;
      const sx = 14 + i * 13 % 14;
      const sz = 14 + i * 17 % 14;
      const sy = 24 + i * 31 % 68;
      const yaw = Math.atan2(sTemp.tangent.x, sTemp.tangent.z);
      placements.push({
        pos,
        sx,
        sy,
        sz,
        yaw,
        color: palette[i % palette.length]
      });
    }
    const bldgInst = new THREE.InstancedMesh(bldgGeo, bldgMat, placements.length);
    const roofInst = new THREE.InstancedMesh(neonRoofGeo, neonRoofMat, placements.length);
    const dummy = new THREE.Object3D();
    const neonColors = [
      new THREE.Color(16723603),
      new THREE.Color(61695),
      new THREE.Color(16755251)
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
};

// ../opt/pillowfort/web-kit/platform.ts
var HOST_STORAGE_TIMEOUT_MS = 2e3;
var timedOutStorages = /* @__PURE__ */ new WeakSet();
function getPillowfort() {
  return globalThis.pillowfort;
}
function callHostStorage(storage, fn) {
  if (timedOutStorages.has(storage)) {
    return Promise.reject(new Error("Host storage timed out"));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      timedOutStorages.add(storage);
      console.warn(
        "[web-kit] host storage timed out; falling back to localStorage for this session."
      );
      reject(new Error("Host storage timed out"));
    }, HOST_STORAGE_TIMEOUT_MS);
    Promise.resolve().then(fn).then(
      (value) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(value);
        }
      },
      (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    );
  });
}
function readLocalStorage(key, defaultValue) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw === null || raw === void 0) return defaultValue;
    return JSON.parse(raw);
  } catch {
    return defaultValue;
  }
}
function writeLocalStorage(key, value) {
  try {
    if (value === void 0) {
      globalThis.localStorage?.removeItem(key);
      return;
    }
    const serialized = JSON.stringify(value);
    if (serialized !== void 0) {
      globalThis.localStorage?.setItem(key, serialized);
    }
  } catch {
  }
}
async function loadState(key, defaultValue) {
  const storage = getPillowfort()?.storage;
  if (storage?.get) {
    try {
      const value = await callHostStorage(
        storage,
        () => storage.get(key, defaultValue)
      );
      return value === null || value === void 0 ? defaultValue : value;
    } catch {
    }
  }
  return readLocalStorage(key, defaultValue);
}
async function saveState(key, value) {
  const storage = getPillowfort()?.storage;
  if (storage?.set) {
    try {
      return await callHostStorage(storage, () => storage.set(key, value));
    } catch {
    }
  }
  writeLocalStorage(key, value);
  return value;
}

// ../opt/pillowfort/web-kit/audio.ts
function clamp01(v) {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}
async function readSavedMute(key) {
  const val = await loadState(key, null);
  return typeof val === "boolean" ? val : null;
}
function writeSavedMute(key, muted) {
  void saveState(key, muted);
}
function createAudio(options = {}) {
  let bgmVolume = clamp01(options.bgmVolume ?? 0.5);
  let sfxVolume = clamp01(options.sfxVolume ?? 0.8);
  let muted = Boolean(options.muted ?? false);
  const muteStorageKey = options.muteStorageKey;
  const defaultSfxMinGapMs = Math.max(0, options.defaultSfxMinGapMs ?? 40);
  const now = options.now ?? (() => performance.now());
  let ctx = null;
  let masterGain = null;
  let bgmGain = null;
  let sfxGain = null;
  let disposed = false;
  let muteExplicitlySet = false;
  const rawBytes = /* @__PURE__ */ new Map();
  const decoded = /* @__PURE__ */ new Map();
  const pendingLoads = /* @__PURE__ */ new Map();
  const registeredKeys = /* @__PURE__ */ new Set();
  const pendingDecodes = /* @__PURE__ */ new Map();
  const lastSfxAt = /* @__PURE__ */ new Map();
  let currentBgm = null;
  let pendingBgm = null;
  let loadingBgmKey = null;
  let bgmGeneration = 0;
  if (muteStorageKey) {
    void readSavedMute(muteStorageKey).then((saved) => {
      if (!disposed && !muteExplicitlySet && saved !== null) {
        muted = saved;
        syncGains();
      }
    });
  }
  function syncGains() {
    if (masterGain) masterGain.gain.value = muted ? 0 : 1;
    if (bgmGain) bgmGain.gain.value = bgmVolume;
    if (sfxGain) sfxGain.gain.value = sfxVolume;
  }
  function ensureContext() {
    if (disposed) return null;
    if (ctx) return ctx;
    const ctor = options.createContext ?? (() => {
      const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!AudioCtx) throw new Error("AudioContext unavailable");
      return new AudioCtx();
    });
    try {
      ctx = ctor();
      masterGain = ctx.createGain();
      bgmGain = ctx.createGain();
      sfxGain = ctx.createGain();
      bgmGain.connect(masterGain);
      sfxGain.connect(masterGain);
      masterGain.connect(ctx.destination);
      syncGains();
      return ctx;
    } catch {
      ctx = null;
      return null;
    }
  }
  async function fetchBytes(url) {
    try {
      const res = await fetch(String(url));
      if (!res.ok) return null;
      return await res.arrayBuffer();
    } catch {
      return null;
    }
  }
  async function resolveBuffer(keyOrUrl) {
    if (disposed) return null;
    const cached = decoded.get(keyOrUrl);
    if (cached) return cached;
    const inflight = pendingDecodes.get(keyOrUrl);
    if (inflight) return inflight;
    const task = (async () => {
      try {
        const pendingLoad = pendingLoads.get(keyOrUrl);
        if (pendingLoad) {
          await pendingLoad;
          if (disposed) return null;
          const afterLoad = decoded.get(keyOrUrl);
          if (afterLoad) return afterLoad;
        }
        const audioCtx = ensureContext();
        if (!audioCtx) return null;
        let bytes = rawBytes.get(keyOrUrl);
        if (!bytes) {
          if (registeredKeys.has(keyOrUrl)) return null;
          const fetched = await fetchBytes(keyOrUrl);
          if (!fetched || disposed) return null;
          bytes = fetched;
        }
        const buf = await audioCtx.decodeAudioData(bytes.slice(0));
        if (disposed) return null;
        rawBytes.delete(keyOrUrl);
        decoded.set(keyOrUrl, buf);
        return buf;
      } catch {
        rawBytes.delete(keyOrUrl);
        return null;
      } finally {
        pendingDecodes.delete(keyOrUrl);
      }
    })();
    pendingDecodes.set(keyOrUrl, task);
    return task;
  }
  function stopBgm(fadeMs = 0) {
    bgmGeneration++;
    pendingBgm = null;
    loadingBgmKey = null;
    if (!currentBgm) return;
    const active = currentBgm;
    currentBgm = null;
    try {
      if (fadeMs > 0 && ctx && active.gain.gain.linearRampToValueAtTime) {
        const t = ctx.currentTime;
        active.gain.gain.cancelScheduledValues?.(t);
        active.gain.gain.setValueAtTime?.(active.gain.gain.value, t);
        active.gain.gain.linearRampToValueAtTime(0, t + fadeMs / 1e3);
        active.source.stop(t + fadeMs / 1e3);
      } else {
        active.source.stop();
      }
    } catch {
    }
  }
  function startBgmNow(key, opts, gen) {
    loadingBgmKey = key;
    void resolveBuffer(key).then((buffer) => {
      if (gen === bgmGeneration && loadingBgmKey === key) {
        loadingBgmKey = null;
      }
      if (disposed || gen !== bgmGeneration || !buffer || !ctx || !bgmGain) {
        return;
      }
      if (ctx.state === "suspended") {
        pendingBgm = { key, opts };
        return;
      }
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      const targetVol = clamp01(opts.volume ?? 1);
      source.buffer = buffer;
      source.loop = opts.loop ?? true;
      source.connect(gain);
      gain.connect(bgmGain);
      const fadeMs = Math.max(0, opts.fadeMs ?? 0);
      if (fadeMs > 0 && gain.gain.linearRampToValueAtTime) {
        const t = ctx.currentTime;
        gain.gain.setValueAtTime?.(0, t);
        gain.gain.linearRampToValueAtTime(targetVol, t + fadeMs / 1e3);
      } else {
        gain.gain.value = targetVol;
      }
      source.onended = () => {
        if (currentBgm?.source === source) {
          currentBgm = null;
        }
      };
      source.start();
      currentBgm = { key, source, gain };
    });
  }
  function playBgm(keyOrUrl, opts = {}) {
    if (disposed) return;
    if (currentBgm?.key === keyOrUrl || loadingBgmKey === keyOrUrl) return;
    stopBgm(opts.fadeMs ?? 0);
    const gen = ++bgmGeneration;
    const audioCtx = ensureContext();
    if (!audioCtx || audioCtx.state === "suspended") {
      pendingBgm = { key: keyOrUrl, opts };
      return;
    }
    startBgmNow(keyOrUrl, opts, gen);
  }
  async function unlock() {
    if (disposed) return;
    const audioCtx = ensureContext();
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") {
      try {
        await audioCtx.resume();
      } catch {
        return;
      }
    }
    if (audioCtx.state === "running") {
      abort.abort();
      if (pendingBgm && !disposed) {
        const { key, opts } = pendingBgm;
        pendingBgm = null;
        startBgmNow(key, opts, bgmGeneration);
      }
    }
  }
  const abort = new AbortController();
  const win = globalThis.window;
  if (win?.addEventListener) {
    const onGesture = () => {
      void unlock();
    };
    win.addEventListener("pointerdown", onGesture, { signal: abort.signal });
    win.addEventListener("keydown", onGesture, { signal: abort.signal });
  }
  return {
    get context() {
      return ctx;
    },
    get bgmGain() {
      return bgmGain;
    },
    get sfxGain() {
      return sfxGain;
    },
    unlock,
    async load(tracks) {
      if (disposed) return { loaded: [], failed: Object.keys(tracks) };
      const loaded = [];
      const failed = [];
      await Promise.all(
        Object.entries(tracks).map(([key, url]) => {
          registeredKeys.add(key);
          const task = (async () => {
            const bytes = await fetchBytes(url);
            if (!bytes || disposed) {
              failed.push(key);
              return;
            }
            if (ctx) {
              try {
                const buf = await ctx.decodeAudioData(bytes.slice(0));
                if (disposed) {
                  failed.push(key);
                  return;
                }
                decoded.set(key, buf);
                loaded.push(key);
                return;
              } catch {
                failed.push(key);
                return;
              }
            }
            rawBytes.set(key, bytes);
            loaded.push(key);
          })();
          const tracked = task.finally(() => {
            if (pendingLoads.get(key) === tracked) {
              pendingLoads.delete(key);
            }
          });
          pendingLoads.set(key, tracked);
          return tracked;
        })
      );
      return { loaded, failed };
    },
    playBgm,
    stopBgm,
    playSfx(keyOrUrl, opts = {}) {
      if (disposed || muted) return;
      const audioCtx = ensureContext();
      if (!audioCtx || audioCtx.state === "suspended" || !sfxGain) return;
      const minGap = opts.minGapMs ?? defaultSfxMinGapMs;
      const t = now();
      const prev = lastSfxAt.get(keyOrUrl);
      if (minGap > 0 && prev !== void 0 && t - prev < minGap) return;
      lastSfxAt.set(keyOrUrl, t);
      void resolveBuffer(keyOrUrl).then((buffer) => {
        if (disposed || muted || !buffer || !ctx || !sfxGain) return;
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        source.buffer = buffer;
        const baseRate = opts.rate ?? 1;
        const jitter = opts.jitter ?? 0;
        if (source.playbackRate) {
          source.playbackRate.value = jitter > 0 ? Math.max(0.25, baseRate + (Math.random() * 2 - 1) * jitter) : baseRate;
        }
        gain.gain.value = clamp01(opts.volume ?? 1);
        source.connect(gain);
        gain.connect(sfxGain);
        source.start();
      });
    },
    setMuted(next) {
      muteExplicitlySet = true;
      muted = Boolean(next);
      syncGains();
      if (muteStorageKey) writeSavedMute(muteStorageKey, muted);
    },
    toggleMute() {
      muteExplicitlySet = true;
      muted = !muted;
      syncGains();
      if (muteStorageKey) writeSavedMute(muteStorageKey, muted);
      return muted;
    },
    isMuted: () => muted,
    setBgmVolume(volume) {
      bgmVolume = clamp01(volume);
      syncGains();
    },
    setSfxVolume(volume) {
      sfxVolume = clamp01(volume);
      syncGains();
    },
    dispose() {
      disposed = true;
      stopBgm();
      abort.abort();
      const toClose = ctx;
      ctx = null;
      masterGain = null;
      bgmGain = null;
      sfxGain = null;
      void toClose?.close?.().catch(() => {
      });
    }
  };
}

// src/audio.ts
var GENRE_TRACKS = {
  eletronica: "assets/audio/bgm_eletronica.mp3",
  rock: "assets/audio/bgm_rock.mp3",
  hiphop: "assets/audio/bgm_hiphop.mp3"
};
var GENRE_LABELS = {
  eletronica: "ELETR\xD4NICA",
  rock: "ROCK",
  hiphop: "HIP-HOP"
};
var RacingAudio = class {
  manager;
  genre = "eletronica";
  loaded = false;
  synthsReady = false;
  bgmStarted = false;
  // Continuous synth nodes
  engineOsc1 = null;
  engineOsc2 = null;
  engineFilter = null;
  engineGain = null;
  driftGain = null;
  driftFilter = null;
  sirenOsc = null;
  sirenGain = null;
  sirenPhase = 0;
  noiseBuffer = null;
  constructor() {
    this.manager = createAudio({
      bgmVolume: 0.48,
      sfxVolume: 0.65,
      muteStorageKey: "asfalto_quente_mute"
    });
  }
  async preload() {
    if (this.loaded) return;
    await this.manager.load(GENRE_TRACKS);
    this.loaded = true;
  }
  unlock() {
    this.manager.unlock();
    if (!this.synthsReady && this.manager.context && this.manager.sfxGain) {
      this.initContinuousSynths(this.manager.context, this.manager.sfxGain);
    }
    if (!this.bgmStarted && this.loaded) {
      this.playCurrentGenre();
    }
  }
  getGenre() {
    return this.genre;
  }
  setGenre(genre) {
    this.genre = genre;
    if (this.manager.context && this.loaded) {
      this.playCurrentGenre();
    }
  }
  cycleGenre() {
    const order = ["eletronica", "rock", "hiphop"];
    const idx = (order.indexOf(this.genre) + 1) % order.length;
    this.setGenre(order[idx]);
    return this.genre;
  }
  playCurrentGenre() {
    this.bgmStarted = true;
    this.manager.playBgm(this.genre, { loop: true, volume: 0.52, fadeMs: 350 });
  }
  isMuted() {
    return this.manager.isMuted();
  }
  toggleMute() {
    this.manager.toggleMute();
    return this.manager.isMuted();
  }
  initContinuousSynths(ctx, dest) {
    this.synthsReady = true;
    const len = ctx.sampleRate * 2;
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 320;
    this.engineFilter.Q.value = 3.2;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 1e-4;
    this.engineOsc1 = ctx.createOscillator();
    this.engineOsc1.type = "sawtooth";
    this.engineOsc1.frequency.value = 72;
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = "triangle";
    this.engineOsc2.frequency.value = 144;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;
    this.engineOsc1.connect(this.engineFilter);
    this.engineOsc2.connect(subGain);
    subGain.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(dest);
    this.engineOsc1.start();
    this.engineOsc2.start();
    const driftSrc = ctx.createBufferSource();
    driftSrc.buffer = this.noiseBuffer;
    driftSrc.loop = true;
    this.driftFilter = ctx.createBiquadFilter();
    this.driftFilter.type = "bandpass";
    this.driftFilter.frequency.value = 1550;
    this.driftFilter.Q.value = 6.5;
    this.driftGain = ctx.createGain();
    this.driftGain.gain.value = 1e-4;
    driftSrc.connect(this.driftFilter);
    this.driftFilter.connect(this.driftGain);
    this.driftGain.connect(dest);
    driftSrc.start();
    this.sirenOsc = ctx.createOscillator();
    this.sirenOsc.type = "triangle";
    this.sirenOsc.frequency.value = 740;
    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 1e-4;
    this.sirenOsc.connect(this.sirenGain);
    this.sirenGain.connect(dest);
    this.sirenOsc.start();
  }
  updateContinuous(dt, active, speedNorm, drifting, turboActive, policeProximity) {
    const ctx = this.manager.context;
    if (!ctx || !this.synthsReady || !this.engineGain || !this.engineOsc1 || !this.engineOsc2 || !this.engineFilter) {
      return;
    }
    const now = ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(1e-4, now, 0.08);
      this.driftGain?.gain.setTargetAtTime(1e-4, now, 0.05);
      this.sirenGain?.gain.setTargetAtTime(1e-4, now, 0.08);
      return;
    }
    const gearPos = speedNorm * 4.4 % 1;
    const baseFreq = 68 + speedNorm * 135 + gearPos * 55 + (turboActive ? 45 : 0);
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.99, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(
      280 + speedNorm * 1200 + (turboActive ? 900 : 0),
      now,
      0.05
    );
    this.engineGain.gain.setTargetAtTime(
      0.065 + speedNorm * 0.075 + (turboActive ? 0.04 : 0),
      now,
      0.05
    );
    if (this.driftGain && this.driftFilter) {
      const targetDrift = drifting && speedNorm > 0.25 ? 0.095 : 1e-4;
      this.driftGain.gain.setTargetAtTime(targetDrift, now, 0.04);
      this.driftFilter.frequency.setTargetAtTime(1400 + speedNorm * 480, now, 0.05);
    }
    if (this.sirenOsc && this.sirenGain) {
      this.sirenPhase += dt * 4.2;
      const wail = 690 + Math.sin(this.sirenPhase) * 240;
      this.sirenOsc.frequency.setTargetAtTime(wail, now, 0.03);
      const targetSiren = policeProximity > 0.05 ? policeProximity * 0.055 : 1e-4;
      this.sirenGain.gain.setTargetAtTime(targetSiren, now, 0.08);
    }
  }
  playTurboBurst() {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(2200, now + 0.35);
    filter.Q.value = 1.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(1e-3, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.06);
    g.gain.exponentialRampToValueAtTime(1e-3, now + 0.55);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.58);
  }
  playPickup() {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;
    const now = ctx.currentTime;
    const notes = [587.33, 880, 1174.66];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + i * 0.045);
      g.gain.setValueAtTime(0.14, now + i * 0.045);
      g.gain.exponentialRampToValueAtTime(1e-3, now + i * 0.045 + 0.16);
      osc.connect(g);
      g.connect(dest);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.18);
    });
  }
  playPerfectLand() {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.04);
      g.gain.setValueAtTime(0.16, now + i * 0.04);
      g.gain.exponentialRampToValueAtTime(1e-3, now + i * 0.04 + 0.24);
      osc.connect(g);
      g.connect(dest);
      osc.start(now + i * 0.04);
      osc.stop(now + i * 0.04 + 0.26);
    });
  }
  playNearMiss() {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.22);
    filter.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(1e-3, now + 0.24);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.26);
  }
  playBounce() {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(1e-3, now + 0.16);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.18);
  }
  playGraze() {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(1e-3, now + 0.2);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.22);
  }
  playCrash() {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.38);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(1e-3, now + 0.42);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.45);
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.26, now);
      ng.gain.exponentialRampToValueAtTime(1e-3, now + 0.34);
      src.connect(ng);
      ng.connect(dest);
      src.start(now);
      src.stop(now + 0.36);
    }
  }
  playCountdownBeep(isGo) {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = isGo ? "sawtooth" : "triangle";
    const freq = isGo ? 880 : 440;
    const dur = isGo ? 0.36 : 0.16;
    osc.frequency.setValueAtTime(freq, now);
    if (isGo) {
      osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.08);
    }
    g.gain.setValueAtTime(1e-3, now);
    g.gain.linearRampToValueAtTime(isGo ? 0.2 : 0.15, now + 0.015);
    g.gain.exponentialRampToValueAtTime(1e-3, now + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
  dispose() {
    this.manager.dispose();
  }
};

// src/input.ts
var InputManager = class {
  keys = /* @__PURE__ */ new Set();
  touchSteer = 0;
  // -1..+1 continuous slide steering
  touchDrift = false;
  touchTurbo = false;
  touchActive = false;
  steerPointerId = null;
  driftPointers = /* @__PURE__ */ new Set();
  turboPointers = /* @__PURE__ */ new Set();
  callbacks;
  mobileControlMode = "botoes";
  gyroSteer = 0;
  gyroListening = false;
  gyroSupported = typeof window !== "undefined" && "DeviceOrientationEvent" in window;
  onKeyDownBound;
  onKeyUpBound;
  onBlurBound;
  onOrientationBound;
  resetTouchVisuals = () => {
  };
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.onKeyDownBound = (e) => {
      this.callbacks.onAnyGesture();
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === "KeyM") this.callbacks.onCycleMusic();
        if (e.code === "KeyC") this.callbacks.onCycleCamera();
        if (e.code === "KeyP" || e.code === "Escape") this.callbacks.onTogglePause();
      }
      this.keys.add(e.code);
    };
    this.onKeyUpBound = (e) => {
      this.keys.delete(e.code);
    };
    this.onBlurBound = () => {
      this.keys.clear();
      this.steerPointerId = null;
      this.driftPointers.clear();
      this.turboPointers.clear();
      this.touchSteer = 0;
      this.touchDrift = false;
      this.touchTurbo = false;
      this.gyroSteer = 0;
      this.resetTouchVisuals();
    };
    this.onOrientationBound = (e) => {
      if (this.mobileControlMode !== "giroscopio") return;
      const gamma = e.gamma;
      const beta = e.beta;
      if (gamma === null && beta === null) return;
      let angle = 0;
      if (screen.orientation && typeof screen.orientation.angle === "number") {
        angle = screen.orientation.angle;
      } else if (typeof window.orientation === "number") {
        angle = window.orientation;
      }
      let tiltDeg = 0;
      if (angle === 90) {
        tiltDeg = beta ?? 0;
      } else if (angle === -90 || angle === 270) {
        tiltDeg = -(beta ?? 0);
      } else {
        tiltDeg = gamma ?? 0;
      }
      const deadzone = 3.5;
      const maxTilt = 26;
      if (Math.abs(tiltDeg) < deadzone) {
        this.gyroSteer = 0;
      } else {
        const sign = tiltDeg >= 0 ? 1 : -1;
        const norm = (Math.abs(tiltDeg) - deadzone) / (maxTilt - deadzone);
        this.gyroSteer = sign * Math.max(0, Math.min(1, norm));
      }
    };
    window.addEventListener("keydown", this.onKeyDownBound, { passive: false });
    window.addEventListener("keyup", this.onKeyUpBound);
    window.addEventListener("blur", this.onBlurBound);
    this.setupTouchControls();
  }
  isCoarsePointer() {
    return this.touchActive || window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
  }
  getMobileControlMode() {
    return this.mobileControlMode;
  }
  setMobileControlMode(mode) {
    this.mobileControlMode = mode;
    if (mode === "giroscopio") {
      this.steerPointerId = null;
      this.touchSteer = 0;
      this.resetTouchVisuals();
      this.attachGyroListener();
    } else {
      this.gyroSteer = 0;
    }
  }
  async requestGyroPermission() {
    if (!this.gyroSupported) return false;
    const ctor = window.DeviceOrientationEvent;
    if (ctor && typeof ctor.requestPermission === "function") {
      try {
        const res = await ctor.requestPermission();
        if (res === "granted") {
          this.attachGyroListener();
          return true;
        }
        return false;
      } catch {
        return false;
      }
    }
    this.attachGyroListener();
    return true;
  }
  attachGyroListener() {
    if (this.gyroListening || !this.gyroSupported) return;
    window.addEventListener("deviceorientation", this.onOrientationBound);
    this.gyroListening = true;
  }
  setupTouchControls() {
    const steerPad = document.getElementById("steer-pad");
    const steerThumb = document.getElementById("steer-thumb");
    const steerLeftHalf = steerPad?.querySelector(".steer-pad-left") ?? null;
    const steerRightHalf = steerPad?.querySelector(".steer-pad-right") ?? null;
    const driftBtn = document.getElementById("t-drift");
    const turboBtn = document.getElementById("t-turbo");
    const updateSteerVisual = (value, active) => {
      if (!steerPad) return;
      steerPad.classList.toggle("pressed", active);
      steerPad.setAttribute("aria-valuenow", String(Math.round(value * 100)));
      if (steerLeftHalf) steerLeftHalf.classList.toggle("active", active && value < -0.05);
      if (steerRightHalf) steerRightHalf.classList.toggle("active", active && value > 0.05);
      if (steerThumb) {
        const pct = 50 + value * 38;
        steerThumb.style.left = `${pct}%`;
        steerThumb.classList.toggle("active", active);
      }
    };
    const computePadSteer = (clientX) => {
      if (!steerPad) return 0;
      const rect = steerPad.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const rel = (clientX - rect.left) / rect.width;
      const centered = Math.max(-1, Math.min(1, (rel - 0.5) * 2));
      const deadzone = 0.08;
      const fullLock = 0.72;
      const absC = Math.abs(centered);
      if (absC <= deadzone) return 0;
      const norm = Math.min(1, (absC - deadzone) / (fullLock - deadzone));
      const curved = Math.pow(norm, 0.82);
      return centered >= 0 ? curved : -curved;
    };
    if (steerPad) {
      const onSteerDown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.touchActive = true;
        this.callbacks.onAnyGesture();
        this.steerPointerId = e.pointerId;
        try {
          steerPad.setPointerCapture(e.pointerId);
        } catch {
        }
        this.touchSteer = computePadSteer(e.clientX);
        updateSteerVisual(this.touchSteer, true);
      };
      const onSteerMove = (e) => {
        if (e.pointerId !== this.steerPointerId) return;
        e.preventDefault();
        this.touchSteer = computePadSteer(e.clientX);
        updateSteerVisual(this.touchSteer, true);
      };
      const onSteerEnd = (e) => {
        if (e.pointerId !== this.steerPointerId) return;
        e.preventDefault();
        this.steerPointerId = null;
        this.touchSteer = 0;
        updateSteerVisual(0, false);
        try {
          if (steerPad.hasPointerCapture(e.pointerId)) {
            steerPad.releasePointerCapture(e.pointerId);
          }
        } catch {
        }
      };
      steerPad.addEventListener("pointerdown", onSteerDown, { passive: false });
      steerPad.addEventListener("pointermove", onSteerMove, { passive: false });
      steerPad.addEventListener("pointerup", onSteerEnd, { passive: false });
      steerPad.addEventListener("pointercancel", onSteerEnd, { passive: false });
      steerPad.addEventListener("lostpointercapture", onSteerEnd);
    }
    const bindMultiTouchBtn = (el, pointerSet, setter) => {
      if (!el) return;
      const down = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.touchActive = true;
        this.callbacks.onAnyGesture();
        pointerSet.add(e.pointerId);
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
        }
        setter(true);
        el.classList.add("pressed");
      };
      const up = (e) => {
        if (!pointerSet.has(e.pointerId)) return;
        e.preventDefault();
        pointerSet.delete(e.pointerId);
        const stillDown = pointerSet.size > 0;
        setter(stillDown);
        el.classList.toggle("pressed", stillDown);
        try {
          if (el.hasPointerCapture(e.pointerId)) {
            el.releasePointerCapture(e.pointerId);
          }
        } catch {
        }
      };
      el.addEventListener("pointerdown", down, { passive: false });
      el.addEventListener("pointerup", up, { passive: false });
      el.addEventListener("pointercancel", up, { passive: false });
      el.addEventListener("lostpointercapture", up);
    };
    bindMultiTouchBtn(driftBtn, this.driftPointers, (v) => {
      this.touchDrift = v;
    });
    bindMultiTouchBtn(turboBtn, this.turboPointers, (v) => {
      this.touchTurbo = v;
    });
    this.resetTouchVisuals = () => {
      updateSteerVisual(0, false);
      driftBtn?.classList.remove("pressed");
      turboBtn?.classList.remove("pressed");
    };
  }
  sample() {
    let throttle = 0;
    let brake = 0;
    let steer = 0;
    let drift = false;
    let turbo = false;
    let airPitch = 0;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) {
      throttle = 1;
      airPitch -= 1;
    }
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) {
      brake = 1;
      airPitch += 1;
    }
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) steer -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) steer += 1;
    if (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight")) {
      drift = true;
    }
    if (this.keys.has("Space") || this.keys.has("KeyX")) {
      turbo = true;
    }
    if (this.isCoarsePointer()) {
      if (throttle === 0 && brake === 0) throttle = 1;
      if (this.mobileControlMode === "giroscopio") {
        steer += this.gyroSteer;
      } else {
        steer += this.touchSteer;
      }
      if (this.touchDrift) drift = true;
      if (this.touchTurbo) turbo = true;
    }
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax0 = gp.axes[0] ?? 0;
      if (Math.abs(ax0) > 0.15) steer = Math.max(-1, Math.min(1, steer + ax0));
      const ay1 = gp.axes[1] ?? 0;
      if (Math.abs(ay1) > 0.2) airPitch = Math.max(-1, Math.min(1, airPitch + ay1));
      const rt = gp.buttons[7]?.value ?? 0;
      const lt = gp.buttons[6]?.value ?? 0;
      if (rt > 0.1 || gp.buttons[0]?.pressed) throttle = Math.max(throttle, Math.max(rt, 1));
      if (lt > 0.1 || gp.buttons[2]?.pressed) brake = Math.max(brake, Math.max(lt, 1));
      if (gp.buttons[1]?.pressed || gp.buttons[4]?.pressed) drift = true;
      if (gp.buttons[3]?.pressed || gp.buttons[5]?.pressed) turbo = true;
      break;
    }
    return {
      throttle: Math.max(0, Math.min(1, throttle)),
      brake: Math.max(0, Math.min(1, brake)),
      steer: Math.max(-1, Math.min(1, steer)),
      drift,
      turbo,
      airPitch: Math.max(-1, Math.min(1, airPitch))
    };
  }
  dispose() {
    window.removeEventListener("keydown", this.onKeyDownBound);
    window.removeEventListener("keyup", this.onKeyUpBound);
    window.removeEventListener("blur", this.onBlurBound);
    if (this.gyroListening) {
      window.removeEventListener("deviceorientation", this.onOrientationBound);
      this.gyroListening = false;
    }
  }
};

// src/shaderWarmup.ts
import * as THREE2 from "three";
async function warmupShaders({
  renderer,
  scene,
  camera,
  composer,
  deferredObjects = [],
  textures = []
}) {
  const savedState = [];
  const liveVisibleLights = /* @__PURE__ */ new Set();
  scene.traverseVisible((obj) => {
    if (obj instanceof THREE2.Light) liveVisibleLights.add(obj);
  });
  const stagingGroup = new THREE2.Group();
  stagingGroup.name = "_ShaderWarmupStaging";
  for (const obj of deferredObjects) {
    if (!obj.parent) stagingGroup.add(obj);
  }
  if (stagingGroup.children.length > 0) scene.add(stagingGroup);
  const prevTarget = renderer.getRenderTarget();
  const usesOffscreenPass = composer !== void 0 && composer.passes.filter((pass) => pass.enabled).length > 1;
  try {
    scene.traverse((obj) => {
      if (obj instanceof THREE2.Light) {
        if (obj.visible && !liveVisibleLights.has(obj)) {
          savedState.push({
            obj,
            visible: obj.visible,
            frustumCulled: obj.frustumCulled
          });
          obj.visible = false;
        }
        return;
      }
      if (obj instanceof THREE2.Camera) return;
      if (!obj.visible || obj.frustumCulled) {
        savedState.push({
          obj,
          visible: obj.visible,
          frustumCulled: obj.frustumCulled
        });
        obj.visible = true;
        obj.frustumCulled = false;
      }
    });
    for (const tex of textures) renderer.initTexture(tex);
    if (usesOffscreenPass && composer) {
      renderer.setRenderTarget(composer.readBuffer);
    }
    await renderer.compileAsync(scene, camera);
    if (usesOffscreenPass) renderer.setRenderTarget(prevTarget);
    if (composer) composer.render();
    else renderer.render(scene, camera);
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  } finally {
    if (usesOffscreenPass) renderer.setRenderTarget(prevTarget);
    for (const entry of savedState) {
      entry.obj.visible = entry.visible;
      entry.obj.frustumCulled = entry.frustumCulled;
    }
    if (stagingGroup.parent) {
      for (const child of [...stagingGroup.children]) stagingGroup.remove(child);
      scene.remove(stagingGroup);
    }
  }
}

// src/types.ts
var CHARACTERS = [
  {
    id: "lucas",
    name: "Lucas",
    playable: true,
    tagline: "Praiano \xC1gil",
    iconUrl: "assets/icons/rider_lucas.png",
    colors: {
      shirtHex: 2001125,
      helmetHex: 15791352,
      accentHex: 61695,
      bikeHex: 50943,
      avatarBg: "linear-gradient(135deg, #00c6ff, #0072ff)"
    },
    archetype: "constante",
    topSpeedMod: 1,
    accelMod: 1.02,
    handlingMod: 1.04,
    nitroChargeMod: 1.05,
    preferredLaneOffset: 0.35,
    laneChangeRate: 1.05,
    specialPerk: {
      kind: "driftNitro",
      description: "+12% recarga de nitro no drift",
      value: 1.12
    }
  },
  {
    id: "maya",
    name: "Maya",
    playable: true,
    tagline: "Veloz Neon",
    iconUrl: "assets/icons/rider_maya.png",
    colors: {
      shirtHex: 16723603,
      helmetHex: 16731558,
      accentHex: 16760405,
      bikeHex: 16723603,
      avatarBg: "linear-gradient(135deg, #ff2e93, #ff758c)"
    },
    archetype: "agressivo",
    topSpeedMod: 1.04,
    accelMod: 1.05,
    handlingMod: 0.98,
    nitroChargeMod: 1.08,
    preferredLaneOffset: -0.65,
    laneChangeRate: 1.25,
    specialPerk: {
      kind: "nearMissNitro",
      description: "+15% nitro em finos no tr\xE2nsito",
      value: 1.15
    }
  },
  {
    id: "thiago",
    name: "Thiago",
    playable: true,
    tagline: "Rei do Drift",
    iconUrl: "assets/icons/rider_thiago.png",
    colors: {
      shirtHex: 16754470,
      helmetHex: 2236459,
      accentHex: 16769126,
      bikeHex: 16753152,
      avatarBg: "linear-gradient(135deg, #ffbe55, #ff5e62)"
    },
    archetype: "tecnico",
    topSpeedMod: 1.01,
    accelMod: 1.03,
    handlingMod: 1.08,
    nitroChargeMod: 1.12,
    preferredLaneOffset: 0,
    laneChangeRate: 1.18,
    specialPerk: {
      kind: "curveGrip",
      description: "+10% controle em curvas",
      value: 1.1
    }
  },
  {
    id: "marina",
    name: "Marina",
    playable: false,
    tagline: "Ca\xE7adora de Espa\xE7o",
    colors: {
      shirtHex: 48340,
      helmetHex: 61695,
      accentHex: 61695,
      bikeHex: 61695
    },
    archetype: "agressivo",
    topSpeedMod: 1.05,
    accelMod: 1.06,
    handlingMod: 0.99,
    nitroChargeMod: 1.1,
    preferredLaneOffset: -0.8,
    laneChangeRate: 1.32,
    specialPerk: {
      kind: "turboBoost",
      description: "+8% pot\xEAncia no nitro",
      value: 1.08
    }
  },
  {
    id: "rafa",
    name: "Rafa",
    playable: false,
    tagline: "Linha Perfeita",
    colors: {
      shirtHex: 9240358,
      helmetHex: 1780504,
      accentHex: 9240358,
      bikeHex: 9240358
    },
    archetype: "tecnico",
    topSpeedMod: 1.02,
    accelMod: 1.01,
    handlingMod: 1.06,
    nitroChargeMod: 1.06,
    preferredLaneOffset: 0.65,
    laneChangeRate: 1.15,
    specialPerk: {
      kind: "earlyDodge",
      description: "+15% antecipa\xE7\xE3o de desvio",
      value: 1.15
    }
  },
  {
    id: "bia",
    name: "Bia",
    playable: false,
    tagline: "Ritmo de A\xE7o",
    colors: {
      shirtHex: 14696699,
      helmetHex: 3871309,
      accentHex: 14696699,
      bikeHex: 14696699
    },
    archetype: "constante",
    topSpeedMod: 0.98,
    accelMod: 0.97,
    handlingMod: 1.02,
    nitroChargeMod: 0.98,
    preferredLaneOffset: -0.2,
    laneChangeRate: 0.88,
    specialPerk: {
      kind: "steadyPace",
      description: "-15% perda de velocidade em curvas",
      value: 0.85
    }
  }
];
var PLAYABLE_CHARACTERS = CHARACTERS.filter((c) => c.playable);
var BIKES = [
  {
    id: "scooter",
    name: "Scooter Retr\xF4",
    subtitle: "\xC1gil nas curvas",
    bodyHex: 15790838,
    accentHex: 61695,
    baseSpeedStat: 7,
    baseHandlingStat: 9,
    maxSpeedMult: 0.98,
    accelMult: 1.06,
    steerMult: 1.12,
    sidewalkGrip: 0.99,
    iconUrl: "assets/icons/bike_scooter.png"
  },
  {
    id: "esportiva",
    name: "Esportiva Neon",
    subtitle: "Velocidade m\xE1xima",
    bodyHex: 16723578,
    accentHex: 61695,
    baseSpeedStat: 10,
    baseHandlingStat: 7,
    maxSpeedMult: 1.08,
    accelMult: 1.02,
    steerMult: 0.94,
    sidewalkGrip: 0.96,
    iconUrl: "assets/icons/bike_esportiva.png"
  },
  {
    id: "cross",
    name: "Cross Praiana",
    subtitle: "Domina a cal\xE7ada",
    bodyHex: 16741141,
    accentHex: 16765508,
    baseSpeedStat: 8,
    baseHandlingStat: 8,
    maxSpeedMult: 1.02,
    accelMult: 1.05,
    steerMult: 1.04,
    sidewalkGrip: 1.02,
    iconUrl: "assets/icons/bike_cross.png"
  }
];
var CAMERA_LABELS = {
  padrao: "PADR\xC3O",
  distante: "DISTANTE",
  baixa: "BAIXA"
};

// src/game.ts
var SHOW_RIVAL_NITRO_DEBUG = true;
var TOTAL_LAPS = 3;
var FIXED_DT = 1 / 60;
var CAMERA_ORDER = ["distante", "padrao", "baixa"];
var PLAYER_BASE_NORMAL_SPEED = 54.5;
var PLAYER_BASE_NORMAL_ACCEL = 20;
var PLAYER_LAUNCH_SPEED = 14;
var MotoFugaGame = class {
  canvas;
  renderer;
  scene;
  camera;
  composer;
  bloomPass;
  sunLight;
  track = new TrackSystem();
  audio = new RacingAudio();
  input;
  callbacks;
  screen = "title";
  timer = new THREE3.Timer();
  accumulator = 0;
  elapsedTime = 0;
  rafId = 0;
  disposed = false;
  // Player selection & camera preferences
  riderId = "lucas";
  bikeId = "scooter";
  cameraMode = "distante";
  bikeTemplates = {};
  rivalTemplate = null;
  rivalRosterRiderId = null;
  // Player state
  pS = 10;
  pLateral = 12.6;
  pLatVel = 0;
  pHeight = 0;
  pVy = 0;
  pSpeed = 0;
  pLean = 0;
  pDriftAngle = 0;
  pAirPitch = 0;
  pTurbo = 35;
  // 0..100
  pTurboActive = false;
  pNitroMode = "none";
  nitroBtnWasDown = false;
  nitroHoldTime = 0;
  nitroLastTapTime = -10;
  nitroPreTapAmount = 0;
  nitroLongTriggered = false;
  nitroBurstTimer = 0;
  pWanted = 0;
  // 0..100
  pWantedDecayDelay = 0;
  policeSpawnTimer = 12;
  policeCalloutCooldown = 0;
  pDrifting = false;
  pAirborne = false;
  pInvuln = 0;
  pBounceCooldown = 0;
  pPropCalloutCooldown = 0;
  pShake = 0;
  pScore = 0;
  pRaceTime = 0;
  pTopSpeedKmh = 0;
  pNearMisses = 0;
  pLastLapAnnounced = 1;
  pPos = 1;
  // Starting grid countdown state
  countdownTimer = 0;
  lastCountdownStage = "";
  goBannerTimer = 0;
  // Player visuals
  playerRoot = new THREE3.Group();
  playerBlobShadow;
  playerBikeModel = null;
  playerWheelF = null;
  playerWheelR = null;
  flameLeft = null;
  flameRight = null;
  flameOuterMat = null;
  flameInnerMat = null;
  // Shared lightweight geometries & emissive/shadow materials (zero per-instance duplication)
  blobShadowTex;
  blobShadowGeo;
  blobShadowMat;
  sharedHeadlightMat;
  sharedTaillightMat;
  sharedTaillightAmberMat;
  playerFlameOuterGeo;
  playerFlameInnerGeo;
  rivalUnderglowGeo;
  rivalTrailGeo;
  rivalNitroTrailGeo;
  rivalMarkerConeGeo;
  rivalMarkerRingGeo;
  rivalFlameOuterGeo;
  rivalFlameInnerGeo;
  policeRedMat = null;
  policeBlueMat = null;
  policeWhiteMat = null;
  policeBeaconMat = null;
  flareSmokeMats = [[], []];
  // AI & World entities
  rivals = [];
  traffic = [];
  police = [];
  pickups = [];
  flares = [];
  flareSmoke = [];
  sidewalkProps = [];
  sparks = [];
  energyParticles = [];
  energyMatCyan = null;
  energyMatRed = null;
  energyMatBlue = null;
  // Helicopter
  heliGroup = null;
  heliMainRotor = null;
  heliTailRotor = null;
  heliSpotCone = null;
  heliFlareTimer = 3.2;
  // Reusable math temporaries (zero per-frame GC)
  tmpSample = {
    pos: new THREE3.Vector3(),
    tangent: new THREE3.Vector3(),
    right: new THREE3.Vector3(),
    up: new THREE3.Vector3(),
    curvature: 0,
    slopeAngle: 0
  };
  tmpBasis = new THREE3.Matrix4();
  tmpCamPos = new THREE3.Vector3();
  tmpCamLook = new THREE3.Vector3();
  tmpVec = new THREE3.Vector3();
  tmpNegRight = new THREE3.Vector3();
  currentCamPos = new THREE3.Vector3(0, 4, -10);
  currentCamLook = new THREE3.Vector3(0, 1.5, 20);
  hudEmitTimer = 0;
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.renderer = new THREE3.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance"
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE3.SRGBColorSpace;
    this.renderer.toneMapping = THREE3.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = false;
    this.scene = new THREE3.Scene();
    this.scene.fog = new THREE3.FogExp2(SUNSET_FOG_COLOR, SUNSET_FOG_DENSITY);
    this.camera = new THREE3.PerspectiveCamera(64, window.innerWidth / Math.max(1, window.innerHeight), 0.25, 2e3);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE3.Vector2(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5)),
      0.26,
      0.4,
      0.92
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    const hemi = new THREE3.HemisphereLight(16758924, 3810392, 1.92);
    this.scene.add(hemi);
    this.sunLight = new THREE3.DirectionalLight(16756326, 3.05);
    this.sunLight.castShadow = false;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.blobShadowTex = this.createBlobShadowTexture();
    this.blobShadowGeo = new THREE3.PlaneGeometry(1, 1);
    this.blobShadowGeo.rotateX(-Math.PI / 2);
    this.blobShadowMat = new THREE3.MeshBasicMaterial({
      map: this.blobShadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    this.playerBlobShadow = new THREE3.Mesh(this.blobShadowGeo, this.blobShadowMat);
    this.playerBlobShadow.scale.set(1.65, 1, 2.85);
    this.sharedHeadlightMat = new THREE3.MeshStandardMaterial({
      color: 16775398,
      emissive: 16773314,
      emissiveIntensity: 3.2,
      roughness: 0.15,
      metalness: 0.1
    });
    this.sharedTaillightMat = new THREE3.MeshStandardMaterial({
      color: 16720435,
      emissive: 16716066,
      emissiveIntensity: 3.4,
      roughness: 0.2,
      metalness: 0.1
    });
    this.sharedTaillightAmberMat = new THREE3.MeshStandardMaterial({
      color: 16750865,
      emissive: 16742144,
      emissiveIntensity: 2.2,
      roughness: 0.2,
      metalness: 0.1
    });
    this.playerFlameOuterGeo = new THREE3.ConeGeometry(0.15, 1.35, 10);
    this.playerFlameOuterGeo.rotateX(-Math.PI / 2);
    this.playerFlameOuterGeo.translate(0, 0, -0.55);
    this.playerFlameInnerGeo = new THREE3.ConeGeometry(0.08, 0.85, 8);
    this.playerFlameInnerGeo.rotateX(-Math.PI / 2);
    this.playerFlameInnerGeo.translate(0, 0, -0.34);
    this.flameOuterMat = new THREE3.MeshBasicMaterial({
      color: 16720384,
      transparent: true,
      opacity: 0.9,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    this.flameInnerMat = new THREE3.MeshBasicMaterial({
      color: 16759603,
      transparent: true,
      opacity: 0.96,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    this.rivalUnderglowGeo = new THREE3.CircleGeometry(1.18, 18);
    this.rivalUnderglowGeo.rotateX(-Math.PI / 2);
    this.rivalTrailGeo = new THREE3.BoxGeometry(0.08, 0.08, 2.2);
    this.rivalNitroTrailGeo = new THREE3.BoxGeometry(0.36, 0.14, 3);
    this.rivalNitroTrailGeo.translate(0, 0, -1.5);
    this.rivalMarkerConeGeo = new THREE3.ConeGeometry(0.28, 0.52, 4);
    this.rivalMarkerConeGeo.rotateX(Math.PI);
    this.rivalMarkerRingGeo = new THREE3.RingGeometry(0.24, 0.36, 16);
    this.rivalMarkerRingGeo.rotateX(-Math.PI / 2);
    this.rivalFlameOuterGeo = new THREE3.ConeGeometry(0.18, 1.55, 10);
    this.rivalFlameOuterGeo.rotateX(-Math.PI / 2);
    this.rivalFlameOuterGeo.translate(0, 0, -0.64);
    this.rivalFlameInnerGeo = new THREE3.ConeGeometry(0.1, 1, 8);
    this.rivalFlameInnerGeo.rotateX(-Math.PI / 2);
    this.rivalFlameInnerGeo.translate(0, 0, -0.4);
    this.input = new InputManager({
      onCycleMusic: () => {
        this.audio.unlock();
        const g = this.audio.cycleGenre();
        this.callbacks.onMusicChange(g);
        this.callbacks.onCallout(`R\xC1DIO: ${g === "eletronica" ? "ELETR\xD4NICA" : g === "rock" ? "ROCK" : "HIP-HOP"}`, "cyan");
      },
      onCycleCamera: () => {
        if (this.screen === "playing") {
          this.cycleCamera();
        }
      },
      onTogglePause: () => {
        if (this.screen === "playing") this.pause();
        else if (this.screen === "paused") this.resume();
      },
      onAnyGesture: () => {
        this.audio.unlock();
      }
    });
    this.handleResize();
    window.addEventListener("resize", this.onResizeBound);
    canvas.addEventListener("webglcontextlost", this.onContextLostBound, false);
  }
  createBlobShadowTexture() {
    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, size * 0.06, half, half, half);
    grad.addColorStop(0, "rgba(8, 5, 16, 0.66)");
    grad.addColorStop(0.45, "rgba(10, 6, 20, 0.44)");
    grad.addColorStop(0.78, "rgba(12, 8, 22, 0.14)");
    grad.addColorStop(1, "rgba(12, 8, 22, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE3.CanvasTexture(canvas);
    tex.colorSpace = THREE3.SRGBColorSpace;
    return tex;
  }
  onResizeBound = () => this.handleResize();
  onContextLostBound = (e) => {
    e.preventDefault();
  };
  handleResize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(Math.floor(w * 0.5), Math.floor(h * 0.5));
  }
  async init() {
    const gltfLoader = new GLTFLoader();
    const texLoader = new THREE3.TextureLoader();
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
      buildingTex
    ] = await Promise.all([
      gltfLoader.loadAsync("assets/models/player_scooter.glb"),
      gltfLoader.loadAsync("assets/models/sportbike.glb"),
      gltfLoader.loadAsync("assets/models/cross_bike.glb"),
      gltfLoader.loadAsync("assets/models/ramp_truck.glb"),
      gltfLoader.loadAsync("assets/models/civilian_car.glb"),
      gltfLoader.loadAsync("assets/models/police_car.glb"),
      gltfLoader.loadAsync("assets/models/helicopter.glb"),
      gltfLoader.loadAsync("assets/models/palm_tree.glb"),
      gltfLoader.loadAsync("assets/models/turbo_pickup.glb"),
      texLoader.loadAsync("assets/textures/asphalt_albedo.jpg"),
      texLoader.loadAsync("assets/textures/building_facade.jpg"),
      this.audio.preload()
    ]);
    this.bikeTemplates = {
      scooter: scooterGltf.scene,
      esportiva: bikeGltf.scene,
      cross: crossGltf.scene
    };
    this.track.buildEnvironment(
      this.scene,
      this.renderer,
      asphaltTex,
      buildingTex,
      palmGltf.scene,
      rampTruckGltf.scene
    );
    this.scene.add(this.playerRoot);
    this.scene.add(this.playerBlobShadow);
    this.rebuildPlayerBike();
    this.setupRivals(bikeGltf.scene);
    this.setupTraffic(carGltf.scene);
    this.setupPolice(policeGltf.scene);
    this.setupHelicopter(heliGltf.scene);
    this.setupPickups(turboGltf.scene);
    this.setupSidewalkProps();
    this.setupSparks();
    this.resetRaceState(false);
    this.updateTitleCamera(0);
    await warmupShaders({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      composer: this.composer,
      deferredObjects: [scooterGltf.scene, bikeGltf.scene, crossGltf.scene],
      textures: [asphaltTex, buildingTex]
    });
    this.callbacks.onReady();
    this.callbacks.onHudUpdate(this.getSnapshot());
    this.startLoop();
  }
  getActiveRider() {
    return CHARACTERS.find((c) => c.id === this.riderId && c.playable) ?? CHARACTERS[0];
  }
  getActiveBike() {
    return BIKES.find((b) => b.id === this.bikeId) ?? BIKES[0];
  }
  rebuildPlayerBike() {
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
      if (o instanceof THREE3.Mesh) {
        const mat = o.material;
        if (!mat || !mat.name) return;
        if (mat.name === "Headlight") {
          o.material = this.sharedHeadlightMat;
        } else if (mat.name === "Taillight") {
          o.material = this.sharedTaillightMat;
        } else if (mat.name === "TaillightAmber") {
          o.material = this.sharedTaillightAmberMat;
        } else if (mat.name === "BodyPaint" || mat.name === "ScooterWhite") {
          const m = mat.clone();
          m.color.setHex(bikeCfg.bodyHex);
          o.material = m;
        } else if (mat.name === "RiderJacket") {
          const m = mat.clone();
          m.color.setHex(riderCfg.colors.shirtHex);
          o.material = m;
        } else if (mat.name === "HawaiianShirt") {
          if (riderCfg.id !== "lucas") {
            const m = mat.clone();
            m.color.setHex(riderCfg.colors.shirtHex);
            o.material = m;
          }
        } else if (mat.name === "Helmet" || mat.name === "RiderHelmet") {
          const m = mat.clone();
          m.color.setHex(riderCfg.colors.helmetHex);
          o.material = m;
        } else if (mat.name === "RiderAccent") {
          const m = mat.clone();
          m.color.setHex(riderCfg.colors.accentHex);
          m.emissive.setHex(riderCfg.colors.accentHex);
          m.emissiveIntensity = 1.6;
          o.material = m;
        }
      }
    });
    this.playerBikeModel = bike;
    this.playerWheelF = bike.getObjectByName("WheelFront") ?? null;
    this.playerWheelR = bike.getObjectByName("WheelRear") ?? null;
    const makeFlameGroup = () => {
      const g = new THREE3.Group();
      const outer = new THREE3.Mesh(this.playerFlameOuterGeo, this.flameOuterMat);
      const inner = new THREE3.Mesh(this.playerFlameInnerGeo, this.flameInnerMat);
      g.add(outer, inner);
      g.visible = false;
      return g;
    };
    this.flameLeft = makeFlameGroup();
    this.flameRight = makeFlameGroup();
    if (this.bikeId === "esportiva") {
      this.flameLeft.position.set(-0.2, 0.56, -0.95);
      this.flameRight.position.set(0.2, 0.56, -0.95);
    } else if (this.bikeId === "cross") {
      this.flameLeft.position.set(-0.22, 0.78, -0.92);
      this.flameRight.position.set(-0.22, 0.78, -0.84);
      this.flameRight.scale.set(0.68, 0.68, 0.72);
    } else {
      this.flameLeft.position.set(-0.23, 0.27, -0.88);
      this.flameRight.position.set(-0.23, 0.27, -0.8);
      this.flameRight.scale.set(0.68, 0.68, 0.72);
    }
    bike.add(this.flameLeft, this.flameRight);
    this.playerRoot.add(bike);
  }
  setupRivals(template) {
    this.rivalTemplate = template;
    this.rebuildRivals();
  }
  drawRivalDebugLabel(r, pct, state) {
    if (!r.debugLabelCtx || !r.debugLabelCanvas || !r.debugLabelTex) return;
    const key = `${pct}|${state}`;
    if (r.debugLabelLastKey === key) return;
    r.debugLabelLastKey = key;
    const ctx = r.debugLabelCtx;
    const w = r.debugLabelCanvas.width;
    const h = r.debugLabelCanvas.height;
    ctx.clearRect(0, 0, w, h);
    let borderCol = "rgba(130, 240, 175, 0.9)";
    let textCol = "#e6fff0";
    let bgCol = "rgba(10, 14, 24, 0.78)";
    if (state === "SUPER AZUL!") {
      borderCol = "rgba(40, 215, 255, 0.98)";
      textCol = "#8af5ff";
      bgCol = "rgba(6, 24, 48, 0.86)";
    } else if (state === "NITRO!") {
      borderCol = "rgba(255, 132, 42, 0.98)";
      textCol = "#ffcf70";
      bgCol = "rgba(44, 14, 8, 0.86)";
    } else if (state === "HOLD") {
      borderCol = "rgba(255, 206, 92, 0.85)";
      textCol = "#ffe199";
      bgCol = "rgba(28, 22, 12, 0.76)";
    } else if (state === "CD") {
      borderCol = "rgba(148, 163, 184, 0.7)";
      textCol = "#cbd5e1";
      bgCol = "rgba(14, 18, 28, 0.72)";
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
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = textCol;
    ctx.fillText(`${pct}% ${state}`, w / 2, h / 2 + 1);
    r.debugLabelTex.needsUpdate = true;
  }
  rebuildRivals() {
    if (!this.rivalTemplate) return;
    for (const prev of this.rivals) {
      if (prev.debugLabelTex) prev.debugLabelTex.dispose();
      this.scene.remove(prev.mesh);
      this.scene.remove(prev.blobShadow);
    }
    this.rivals = [];
    this.rivalRosterRiderId = this.riderId;
    const rivalCharacters = CHARACTERS.filter((c) => c.id !== this.riderId);
    rivalCharacters.forEach((char, idx) => {
      const clone = this.rivalTemplate.clone(true);
      const { bikeHex, shirtHex, helmetHex, accentHex } = char.colors;
      clone.traverse((o) => {
        if (o instanceof THREE3.Mesh) {
          const mat = o.material;
          if (!mat || !mat.name) return;
          if (mat.name === "Headlight") {
            o.material = this.sharedHeadlightMat;
          } else if (mat.name === "Taillight") {
            o.material = this.sharedTaillightMat;
          } else if (mat.name === "BodyPaint" || mat.name === "ScooterWhite") {
            const tinted = mat.clone();
            tinted.color.setHex(bikeHex);
            tinted.emissive.setHex(bikeHex);
            tinted.emissiveIntensity = 0.38;
            o.material = tinted;
          } else if (mat.name === "RiderJacket" || mat.name === "HawaiianShirt") {
            const jMat = mat.clone();
            jMat.color.setHex(shirtHex);
            o.material = jMat;
          } else if (mat.name === "Helmet" || mat.name === "RiderHelmet") {
            const hMat = mat.clone();
            hMat.color.setHex(helmetHex);
            o.material = hMat;
          } else if (mat.name === "RiderAccent") {
            const acc = mat.clone();
            acc.color.setHex(accentHex);
            acc.emissive.setHex(accentHex);
            acc.emissiveIntensity = 2.4;
            o.material = acc;
          }
        }
      });
      const glowMat = new THREE3.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.52,
        blending: THREE3.AdditiveBlending,
        depthWrite: false
      });
      const underglow = new THREE3.Mesh(this.rivalUnderglowGeo, glowMat);
      underglow.position.set(0, 0.06, 0);
      underglow.scale.set(0.85, 1, 1.55);
      clone.add(underglow);
      const trailMat = new THREE3.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.65,
        blending: THREE3.AdditiveBlending,
        depthWrite: false
      });
      for (const tx of [-0.18, 0.18]) {
        const trail = new THREE3.Mesh(this.rivalTrailGeo, trailMat);
        trail.position.set(tx, 0.88, -2.05);
        clone.add(trail);
      }
      const nitroTrailMat = new THREE3.MeshBasicMaterial({
        color: 16733440,
        transparent: true,
        opacity: 0.78,
        blending: THREE3.AdditiveBlending,
        depthWrite: false
      });
      const nitroTrailMesh = new THREE3.Mesh(this.rivalNitroTrailGeo, nitroTrailMat);
      nitroTrailMesh.position.set(0, 0.56, -1.15);
      nitroTrailMesh.visible = false;
      clone.add(nitroTrailMesh);
      const markerGroup = new THREE3.Group();
      const markerMat = new THREE3.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.92
      });
      const cone = new THREE3.Mesh(this.rivalMarkerConeGeo, markerMat);
      const ring = new THREE3.Mesh(this.rivalMarkerRingGeo, glowMat);
      ring.position.y = 0.24;
      markerGroup.add(cone, ring);
      markerGroup.position.set(0, 2.35, 0);
      clone.add(markerGroup);
      const flameOuterMat = new THREE3.MeshBasicMaterial({
        color: 16722432,
        transparent: true,
        opacity: 0.94,
        blending: THREE3.AdditiveBlending,
        depthWrite: false
      });
      const flameInnerMat = new THREE3.MeshBasicMaterial({
        color: 16768324,
        transparent: true,
        opacity: 0.98,
        blending: THREE3.AdditiveBlending,
        depthWrite: false
      });
      const makeRivalFlameGroup = () => {
        const g = new THREE3.Group();
        g.add(
          new THREE3.Mesh(this.rivalFlameOuterGeo, flameOuterMat),
          new THREE3.Mesh(this.rivalFlameInnerGeo, flameInnerMat)
        );
        g.visible = false;
        return g;
      };
      const flameLeft = makeRivalFlameGroup();
      const flameRight = makeRivalFlameGroup();
      flameLeft.position.set(-0.2, 0.56, -0.95);
      flameRight.position.set(0.2, 0.56, -0.95);
      clone.add(flameLeft, flameRight);
      let debugLabelSprite = null;
      let debugLabelCanvas = null;
      let debugLabelCtx = null;
      let debugLabelTex = null;
      if (SHOW_RIVAL_NITRO_DEBUG) {
        debugLabelCanvas = document.createElement("canvas");
        debugLabelCanvas.width = 256;
        debugLabelCanvas.height = 64;
        debugLabelCtx = debugLabelCanvas.getContext("2d");
        debugLabelTex = new THREE3.CanvasTexture(debugLabelCanvas);
        debugLabelTex.colorSpace = THREE3.SRGBColorSpace;
        const spMat = new THREE3.SpriteMaterial({
          map: debugLabelTex,
          transparent: true,
          depthWrite: false,
          depthTest: false
        });
        debugLabelSprite = new THREE3.Sprite(spMat);
        debugLabelSprite.position.set(0, 3.25, 0);
        debugLabelSprite.scale.set(2.5, 0.62, 1);
        debugLabelSprite.renderOrder = 20;
        debugLabelSprite.visible = false;
        clone.add(debugLabelSprite);
      }
      const blobShadow = new THREE3.Mesh(this.blobShadowGeo, this.blobShadowMat);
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
        rubberBandMult: 1,
        inFarAheadBand: false,
        nitro: 35,
        turboActive: false,
        nitroMode: "none",
        turboTimer: 0,
        turboCooldown: 2.5 + idx * 0.9,
        landingBoostTimer: 0,
        boostVisualTimer: 0,
        recentDodgeTimer: 0,
        recentCurveTimer: 0,
        seekingTarget: "none",
        pickupCooldowns: /* @__PURE__ */ new Map(),
        rampCooldowns: /* @__PURE__ */ new Map(),
        mistakeTimer: 0,
        mesh: clone,
        wheelFront: clone.getObjectByName("WheelFront") ?? null,
        wheelRear: clone.getObjectByName("WheelRear") ?? null,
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
        debugLabelLastKey: ""
      });
    });
  }
  placeRivalsOnGrid() {
    const gridSlots = [
      { s: 40, lat: 5.8 },
      { s: 34, lat: 12.6 },
      { s: 28, lat: 5.8 },
      { s: 22, lat: 12.6 },
      { s: 16, lat: 5.8 }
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
      r.rubberBandMult = 1;
      r.inFarAheadBand = false;
      r.nitro = 35;
      r.turboActive = false;
      r.nitroMode = "none";
      r.turboTimer = 0;
      r.turboCooldown = 2.5 + i * 0.9;
      r.landingBoostTimer = 0;
      r.boostVisualTimer = 0;
      r.recentDodgeTimer = 0;
      r.recentCurveTimer = 0;
      r.seekingTarget = "none";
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
      r.debugLabelLastKey = "";
      if (r.debugLabelSprite) {
        r.debugLabelSprite.visible = false;
      }
    });
  }
  setupTraffic(template) {
    const colors = [16777215, 15857145, 14870768, 14213611, 16317180, 13358561, 15133940];
    const count = 10;
    const lanes = [-13, -5.4, 5.4, 13];
    const bodyMatCache = /* @__PURE__ */ new Map();
    let sharedTrimMat = null;
    let sharedGlassMat = null;
    for (let i = 0; i < count; i++) {
      const clone = template.clone(true);
      const hex = colors[i % colors.length];
      clone.traverse((o) => {
        if (o instanceof THREE3.Mesh) {
          const mat = o.material;
          if (!mat || !mat.name) return;
          if (mat.name === "Headlight") {
            o.material = this.sharedHeadlightMat;
          } else if (mat.name === "Taillight") {
            o.material = this.sharedTaillightMat;
          } else if (mat.name === "CarBody") {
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
          } else if (mat.name === "CarTrim") {
            if (!sharedTrimMat) {
              sharedTrimMat = mat.clone();
              sharedTrimMat.color.setHex(5397096);
              sharedTrimMat.roughness = 0.45;
            }
            o.material = sharedTrimMat;
          } else if (mat.name === "CarGlass") {
            if (!sharedGlassMat) {
              sharedGlassMat = mat.clone();
              sharedGlassMat.color.setHex(2899546);
              sharedGlassMat.metalness = 0.35;
              sharedGlassMat.roughness = 0.12;
              sharedGlassMat.emissive.setHex(2497848);
              sharedGlassMat.emissiveIntensity = 0.18;
            }
            o.material = sharedGlassMat;
          }
        }
      });
      const blobShadow = new THREE3.Mesh(this.blobShadowGeo, this.blobShadowMat);
      blobShadow.position.set(0, 0.035, 0);
      blobShadow.scale.set(3, 1, 5.6);
      clone.add(blobShadow);
      const laneIdx = i % lanes.length;
      const oncoming = laneIdx < 2;
      this.scene.add(clone);
      this.traffic.push({
        s: 140 + i / count * (this.track.totalLength - 180),
        lateral: lanes[laneIdx],
        speed: oncoming ? -(17.5 + i % 3 * 2.5) : 20 + i % 3 * 2.5,
        nearMissed: false,
        mesh: clone
      });
    }
  }
  setupPolice(template) {
    const groundGlowGeo = new THREE3.CircleGeometry(3.4, 20);
    groundGlowGeo.rotateX(-Math.PI / 2);
    const haloGeo = new THREE3.SphereGeometry(0.68, 12, 10);
    const beaconGeo = new THREE3.OctahedronGeometry(0.34, 0);
    const redGlowMat = new THREE3.MeshBasicMaterial({
      color: 16718387,
      transparent: true,
      opacity: 0.45,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    const blueGlowMat = new THREE3.MeshBasicMaterial({
      color: 1734143,
      transparent: true,
      opacity: 0.45,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    const redHaloMat = new THREE3.MeshBasicMaterial({
      color: 16720452,
      transparent: true,
      opacity: 0.55,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    const blueHaloMat = new THREE3.MeshBasicMaterial({
      color: 2263295,
      transparent: true,
      opacity: 0.55,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    this.policeBeaconMat = new THREE3.MeshBasicMaterial({
      color: 16720452,
      transparent: true,
      opacity: 0.9
    });
    for (let i = 0; i < 3; i++) {
      const clone = template.clone(true);
      clone.traverse((o) => {
        if (o instanceof THREE3.Mesh) {
          const mat = o.material;
          if (!mat || !mat.name) return;
          if (mat.name === "Headlight") {
            o.material = this.sharedHeadlightMat;
          } else if (mat.name === "Taillight") {
            o.material = this.sharedTaillightMat;
          } else if (mat.name === "TaillightAmber") {
            o.material = this.sharedTaillightAmberMat;
          } else if (mat.name === "LightBarRed") {
            if (!this.policeRedMat) this.policeRedMat = mat.clone();
            o.material = this.policeRedMat;
          } else if (mat.name === "LightBarBlue") {
            if (!this.policeBlueMat) this.policeBlueMat = mat.clone();
            o.material = this.policeBlueMat;
          } else if (mat.name === "LightBarWhite") {
            if (!this.policeWhiteMat) this.policeWhiteMat = mat.clone();
            o.material = this.policeWhiteMat;
          }
        }
      });
      const blobShadow = new THREE3.Mesh(this.blobShadowGeo, this.blobShadowMat);
      blobShadow.position.set(0, 0.035, 0);
      blobShadow.scale.set(3.1, 1, 5.8);
      clone.add(blobShadow);
      const redGlow = new THREE3.Mesh(groundGlowGeo, redGlowMat);
      redGlow.position.set(-1.1, 0.08, -0.2);
      clone.add(redGlow);
      const blueGlow = new THREE3.Mesh(groundGlowGeo, blueGlowMat);
      blueGlow.position.set(1.1, 0.08, -0.2);
      clone.add(blueGlow);
      const redHalo = new THREE3.Mesh(haloGeo, redHaloMat);
      redHalo.position.set(-0.46, 1.66, -0.14);
      clone.add(redHalo);
      const blueHalo = new THREE3.Mesh(haloGeo, blueHaloMat);
      blueHalo.position.set(0.46, 1.66, -0.14);
      clone.add(blueHalo);
      const beacon = new THREE3.Mesh(beaconGeo, this.policeBeaconMat);
      beacon.position.set(0, 2.75, -0.14);
      clone.add(beacon);
      clone.visible = false;
      this.scene.add(clone);
      this.police.push({
        state: "inactive",
        active: false,
        s: -200,
        lateral: i % 2 === 0 ? 5.4 : 13,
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
        beacon
      });
    }
  }
  setupHelicopter(template) {
    const heli = template.clone(true);
    this.heliGroup = heli;
    this.heliMainRotor = heli.getObjectByName("MainRotor") ?? null;
    this.heliTailRotor = heli.getObjectByName("TailRotor") ?? null;
    const coneGeo = new THREE3.ConeGeometry(6.8, 24, 20, 1, true);
    coneGeo.translate(0, -12, 0);
    const coneMat = new THREE3.MeshBasicMaterial({
      color: 16773836,
      transparent: true,
      opacity: 0.14,
      side: THREE3.DoubleSide,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    this.heliSpotCone = new THREE3.Mesh(coneGeo, coneMat);
    this.heliSpotCone.position.set(0, 0.5, 1.8);
    heli.add(this.heliSpotCone);
    this.scene.add(heli);
    const flareGeo = new THREE3.CylinderGeometry(0.18, 0.22, 0.68, 8);
    const flareMat = new THREE3.MeshStandardMaterial({
      color: 16720452,
      emissive: 16719420,
      emissiveIntensity: 5.2
    });
    const tipGeo = new THREE3.SphereGeometry(0.28, 8, 8);
    const tipMat = new THREE3.MeshBasicMaterial({
      color: 16754872,
      transparent: true,
      opacity: 0.92,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    const ringGeo = new THREE3.RingGeometry(0.45, 1.55, 18);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE3.MeshBasicMaterial({
      color: 16726872,
      transparent: true,
      opacity: 0.68,
      side: THREE3.DoubleSide,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    for (let i = 0; i < 6; i++) {
      const g = new THREE3.Group();
      const stick = new THREE3.Mesh(flareGeo, flareMat);
      stick.position.y = 0.34;
      const tip = new THREE3.Mesh(tipGeo, tipMat);
      tip.position.y = 0.68;
      const ring = new THREE3.Mesh(ringGeo, ringMat);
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
        ring
      });
    }
    const smokeGeo = new THREE3.IcosahedronGeometry(0.32, 1);
    const smokeColors = [16764888, 16051698];
    const opacitySteps = [0.1, 0.2, 0.3, 0.42, 0.52, 0.62];
    this.flareSmokeMats = [
      opacitySteps.map(
        (opacity) => new THREE3.MeshBasicMaterial({
          color: smokeColors[0],
          transparent: true,
          opacity,
          depthWrite: false
        })
      ),
      opacitySteps.map(
        (opacity) => new THREE3.MeshBasicMaterial({
          color: smokeColors[1],
          transparent: true,
          opacity,
          depthWrite: false
        })
      )
    ];
    for (let i = 0; i < 56; i++) {
      const tone = i % 3 === 0 ? 0 : 1;
      const puff = new THREE3.Mesh(smokeGeo, this.flareSmokeMats[tone][opacitySteps.length - 1]);
      puff.visible = false;
      this.scene.add(puff);
      this.flareSmoke.push({
        mesh: puff,
        tone,
        vel: new THREE3.Vector3(),
        life: 0,
        maxLife: 1,
        baseScale: 1
      });
    }
  }
  emitFlareSmoke(worldPos) {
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
  setupPickups(template) {
    const count = 18;
    const lanes = [5, 9.2, 13.4, 5.4, 12.8, -9.2, 19.4];
    const haloGeo = new THREE3.SphereGeometry(0.52, 12, 10);
    const haloMat = new THREE3.MeshBasicMaterial({
      color: 4519167,
      transparent: true,
      opacity: 0.48,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    for (let i = 0; i < count; i++) {
      const clone = template.clone(true);
      const pulseHalo = new THREE3.Mesh(haloGeo, haloMat);
      pulseHalo.visible = false;
      clone.add(pulseHalo);
      this.scene.add(clone);
      this.pickups.push({
        id: i,
        s: 65 + i / count * (this.track.totalLength - 85),
        lateral: lanes[i % lanes.length],
        active: true,
        respawnTimer: 0,
        pulseTimer: 0,
        mesh: clone,
        pulseHalo
      });
    }
  }
  setupSidewalkProps() {
    const woodMat = new THREE3.MeshStandardMaterial({ color: 10251075, roughness: 0.8 });
    const whiteMat = new THREE3.MeshStandardMaterial({ color: 16250352, roughness: 0.55 });
    const metalMat = new THREE3.MeshStandardMaterial({ color: 13686494, metalness: 0.7, roughness: 0.3 });
    const coneOrangeMat = new THREE3.MeshStandardMaterial({
      color: 16734751,
      emissive: 16726784,
      emissiveIntensity: 0.28,
      roughness: 0.45
    });
    const canopyPalette = [16723603, 54015, 16757504, 58998, 16735842];
    const canopyMats = canopyPalette.map(
      (hex) => new THREE3.MeshStandardMaterial({
        color: hex,
        roughness: 0.62,
        side: THREE3.DoubleSide
      })
    );
    const postGeo = new THREE3.CylinderGeometry(0.06, 0.06, 2.3, 6);
    const counterGeo = new THREE3.BoxGeometry(2.1, 0.95, 1);
    const roofGeo = new THREE3.BoxGeometry(2.5, 0.14, 1.8);
    const stripeGeo = new THREE3.BoxGeometry(2.52, 0.16, 0.35);
    const umbPoleGeo = new THREE3.CylinderGeometry(0.04, 0.04, 2.25, 6);
    const umbTopGeo = new THREE3.ConeGeometry(1.45, 0.52, 8);
    const chairBaseGeo = new THREE3.BoxGeometry(0.76, 0.24, 1.55);
    const chairBackGeo = new THREE3.BoxGeometry(0.76, 0.72, 0.14);
    const coneBaseGeo = new THREE3.BoxGeometry(0.54, 0.08, 0.54);
    const coneBodyGeo = new THREE3.ConeGeometry(0.22, 0.78, 8);
    const coneStripeGeo = new THREE3.CylinderGeometry(0.11, 0.16, 0.18, 8);
    const makePropMesh = (kind, colorIdx) => {
      const g = new THREE3.Group();
      const cMat = canopyMats[colorIdx % canopyMats.length];
      if (kind === "barraca") {
        const counter = new THREE3.Mesh(counterGeo, woodMat);
        counter.position.set(0, 0.48, 0);
        counter.castShadow = true;
        g.add(counter);
        for (const px of [-1, 1]) {
          for (const pz of [-0.65, 0.65]) {
            const p = new THREE3.Mesh(postGeo, woodMat);
            p.position.set(px, 1.15, pz);
            g.add(p);
          }
        }
        const roof = new THREE3.Mesh(roofGeo, cMat);
        roof.position.set(0, 2.34, 0);
        roof.rotation.x = 0.08;
        roof.castShadow = true;
        g.add(roof);
        const stripe = new THREE3.Mesh(stripeGeo, whiteMat);
        stripe.position.set(0, 2.36, 0);
        stripe.rotation.x = 0.08;
        g.add(stripe);
      } else if (kind === "guardasol") {
        const pole = new THREE3.Mesh(umbPoleGeo, metalMat);
        pole.position.set(0, 1.12, 0);
        g.add(pole);
        const top = new THREE3.Mesh(umbTopGeo, cMat);
        top.position.set(0, 2.22, 0);
        top.castShadow = true;
        g.add(top);
      } else if (kind === "cadeira") {
        const base = new THREE3.Mesh(chairBaseGeo, cMat);
        base.position.set(0, 0.3, 0);
        const back = new THREE3.Mesh(chairBackGeo, whiteMat);
        back.position.set(0, 0.62, -0.62);
        back.rotation.x = -0.35;
        g.add(base, back);
      } else {
        const cBase = new THREE3.Mesh(coneBaseGeo, coneOrangeMat);
        cBase.position.set(0, 0.04, 0);
        const cBody = new THREE3.Mesh(coneBodyGeo, coneOrangeMat);
        cBody.position.set(0, 0.42, 0);
        const cStripe = new THREE3.Mesh(coneStripeGeo, whiteMat);
        cStripe.position.set(0, 0.48, 0);
        g.add(cBase, cBody, cStripe);
      }
      return g;
    };
    const kindsRight = ["barraca", "guardasol", "cadeira", "guardasol", "cone"];
    const sTemp = this.track.sample(0);
    const basis = new THREE3.Matrix4();
    let id = 0;
    const rightCount = 40;
    for (let i = 0; i < rightCount; i++) {
      const s = 48 + i / rightCount * (this.track.totalLength - 65);
      const kind = kindsRight[i % kindsRight.length];
      const lateral = kind === "barraca" ? ROAD_HALF_WIDTH + 3.4 : kind === "cone" ? ROAD_HALF_WIDTH + 1.3 : ROAD_HALF_WIDTH + 2.2 + i * 7 % 3 * 0.9;
      const radius = kind === "barraca" ? 1.85 : kind === "guardasol" ? 1.35 : 1.05;
      const mesh = makePropMesh(kind, i);
      this.track.sample(s, sTemp);
      const homePos = sTemp.pos.clone().addScaledVector(sTemp.right, lateral).addScaledVector(sTemp.up, 0.11);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      const homeQuat = new THREE3.Quaternion().setFromRotationMatrix(basis);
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
        vel: new THREE3.Vector3(),
        angVel: new THREE3.Vector3()
      });
    }
    const leftCount = 16;
    for (let i = 0; i < leftCount; i++) {
      const s = 90 + i / leftCount * (this.track.totalLength - 110);
      const kind = i % 3 === 0 ? "guardasol" : "cone";
      const lateral = -(ROAD_HALF_WIDTH + (kind === "cone" ? 1.4 : 2.9));
      const radius = kind === "guardasol" ? 1.35 : 1.05;
      const mesh = makePropMesh(kind, i + 2);
      this.track.sample(s, sTemp);
      const homePos = sTemp.pos.clone().addScaledVector(sTemp.right, lateral).addScaledVector(sTemp.up, 0.11);
      basis.makeBasis(sTemp.right.clone().negate(), sTemp.up, sTemp.tangent);
      const homeQuat = new THREE3.Quaternion().setFromRotationMatrix(basis);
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
        vel: new THREE3.Vector3(),
        angVel: new THREE3.Vector3()
      });
    }
  }
  setupSparks() {
    const geo = new THREE3.BoxGeometry(0.12, 0.12, 0.45);
    const mat = new THREE3.MeshBasicMaterial({
      color: 16763972,
      transparent: true,
      opacity: 0.9,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    for (let i = 0; i < 42; i++) {
      const m = new THREE3.Mesh(geo, mat);
      m.visible = false;
      this.scene.add(m);
      this.sparks.push({
        mesh: m,
        vel: new THREE3.Vector3(),
        life: 0,
        maxLife: 0.4
      });
    }
    const eGeo = new THREE3.IcosahedronGeometry(0.15, 0);
    this.energyMatCyan = new THREE3.MeshBasicMaterial({
      color: 4781567,
      transparent: true,
      opacity: 0.92,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    this.energyMatRed = new THREE3.MeshBasicMaterial({
      color: 16742178,
      transparent: true,
      opacity: 0.92,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    this.energyMatBlue = new THREE3.MeshBasicMaterial({
      color: 3716863,
      transparent: true,
      opacity: 0.95,
      blending: THREE3.AdditiveBlending,
      depthWrite: false
    });
    for (let i = 0; i < 48; i++) {
      const em = new THREE3.Mesh(eGeo, this.energyMatCyan);
      em.visible = false;
      this.scene.add(em);
      this.energyParticles.push({
        mesh: em,
        vel: new THREE3.Vector3(),
        life: 0,
        maxLife: 0.45
      });
    }
  }
  emitSparks(worldPos, count, spread = 5) {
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
  emitEnergyParticles(worldPos, count, tone, spread = 5.5) {
    const mat = tone === "blue" ? this.energyMatBlue : tone === "red" ? this.energyMatRed : this.energyMatCyan;
    if (!mat) return;
    let spawned = 0;
    for (const ep of this.energyParticles) {
      if (ep.life <= 0) {
        ep.life = 0.28 + Math.random() * 0.24;
        ep.maxLife = ep.life;
        ep.mesh.material = mat;
        ep.mesh.position.copy(worldPos);
        ep.mesh.scale.setScalar(1);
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
  startRace() {
    this.audio.unlock();
    this.resetRaceState(true);
    this.screen = "playing";
    this.callbacks.onScreenChange("playing");
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  pause() {
    if (this.screen !== "playing") return;
    this.screen = "paused";
    this.audio.updateContinuous(0, false, 0, false, false, 0);
    this.callbacks.onScreenChange("paused");
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  resume() {
    if (this.screen !== "paused") return;
    this.audio.unlock();
    this.screen = "playing";
    this.callbacks.onScreenChange("playing");
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  setMusicGenre(genre) {
    this.audio.setGenre(genre);
    this.callbacks.onMusicChange(genre);
  }
  cycleCamera() {
    const idx = CAMERA_ORDER.indexOf(this.cameraMode);
    const next = CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    this.setCameraMode(next);
    this.callbacks.onCallout(`C\xC2MERA: ${CAMERA_LABELS[next]}`, "cyan");
    return next;
  }
  setCameraMode(mode) {
    this.cameraMode = mode;
    this.callbacks.onCameraChange(mode);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  setMobileControlMode(mode) {
    this.input.setMobileControlMode(mode);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  setRider(riderId) {
    const valid = CHARACTERS.some((c) => c.id === riderId && c.playable);
    if (!valid || this.riderId === riderId) return;
    this.riderId = riderId;
    this.rebuildPlayerBike();
    if (this.screen !== "playing") {
      this.rebuildRivals();
      this.placeRivalsOnGrid();
      this.syncVisuals(0);
    }
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  setBike(bikeId) {
    if (this.bikeId === bikeId) return;
    this.bikeId = bikeId;
    this.rebuildPlayerBike();
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  resetRaceState(activeRace) {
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
    this.pNitroMode = "none";
    this.nitroBtnWasDown = false;
    this.nitroHoldTime = 0;
    this.nitroLastTapTime = -10;
    this.nitroPreTapAmount = 0;
    this.nitroLongTriggered = false;
    this.nitroBurstTimer = 0;
    this.pWanted = 0;
    this.pWantedDecayDelay = 0;
    this.policeSpawnTimer = 14;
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
    this.countdownTimer = activeRace ? 2.4 : 0;
    this.lastCountdownStage = "";
    this.goBannerTimer = 0;
    this.track.setStartLights(activeRace ? "3" : "idle");
    this.callbacks.onCountdown?.(activeRace ? "3" : null, false);
    if (this.rivalRosterRiderId !== this.riderId) {
      this.rebuildRivals();
    }
    this.placeRivalsOnGrid();
    this.police.forEach((p, i) => {
      p.state = "inactive";
      p.active = false;
      p.s = this.pS - 120;
      p.lateral = i % 2 === 0 ? 5.4 : 13;
      p.speed = 54;
      p.attackSide = i % 2 === 0 ? -1 : 1;
      p.attackTimer = 0;
      p.ramCooldown = 0;
      p.stunTimer = 0;
      p.mesh.visible = false;
    });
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
    for (const pr of this.sidewalkProps) {
      pr.hit = false;
      pr.respawnTimer = 0;
      pr.vel.set(0, 0, 0);
      pr.angVel.set(0, 0, 0);
      pr.mesh.position.copy(pr.homePos);
      pr.mesh.quaternion.copy(pr.homeQuat);
      pr.mesh.visible = true;
    }
    for (const f of this.flares) {
      f.active = false;
      f.smokeTimer = 0;
      f.mesh.visible = false;
    }
    for (const sm of this.flareSmoke) {
      sm.life = 0;
      sm.mesh.visible = false;
    }
    this.syncVisuals(0);
    if (activeRace) {
      this.snapChaseCamera();
    }
  }
  addWanted(amount) {
    const prevLevel = this.getWantedLevel();
    this.pWanted = Math.min(100, this.pWanted + amount);
    this.pWantedDecayDelay = 8;
    const wantedNorm = this.pWanted / 100;
    const targetMaxWait = 16 - wantedNorm * 12.5;
    if (this.policeSpawnTimer > targetMaxWait) {
      this.policeSpawnTimer = Math.max(1.2, targetMaxWait * 0.65);
    }
    const newLevel = this.getWantedLevel();
    if (newLevel > prevLevel && newLevel >= 2 && this.policeCalloutCooldown <= 0) {
      this.callbacks.onCallout(`PROCURADO \u2605${newLevel}!`, "warn");
      this.policeCalloutCooldown = 2;
    }
  }
  getWantedLevel() {
    if (this.pWanted <= 0.5) return 0;
    return Math.min(5, Math.ceil(this.pWanted / 20));
  }
  startLoop() {
    const tick = (now) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      this.timer.update(now);
      const rawDt = Math.min(this.timer.getDelta(), 0.05);
      this.elapsedTime += rawDt;
      this.track.update(this.elapsedTime);
      if (this.screen === "playing") {
        this.accumulator += rawDt;
        while (this.accumulator >= FIXED_DT) {
          this.stepSimulation(FIXED_DT);
          this.accumulator -= FIXED_DT;
        }
        this.updateChaseCamera(rawDt);
      } else if (this.screen === "title") {
        this.stepAmbientWorld(rawDt);
        this.updateTitleCamera(this.elapsedTime);
      } else if (this.screen === "gameover") {
        this.stepAmbientWorld(rawDt);
        this.updateTitleCamera(this.elapsedTime * 0.65);
      }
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
  sim(seconds) {
    const steps = Math.max(1, Math.round(seconds / FIXED_DT));
    for (let i = 0; i < steps; i++) {
      if (this.screen === "playing") {
        this.stepSimulation(FIXED_DT);
      } else {
        this.stepAmbientWorld(FIXED_DT);
      }
    }
    this.callbacks.onHudUpdate(this.getSnapshot());
  }
  stepAmbientWorld(dt) {
    for (const t of this.traffic) {
      t.s = this.track.wrapS(t.s + t.speed * dt);
    }
    this.syncVisuals(dt);
  }
  triggerFullNitro(availablePool) {
    if (this.pAirborne || availablePool < 5) return;
    this.pTurbo = 0;
    this.audio.playTurboBurst();
    if (availablePool > 50) {
      this.pNitroMode = "blue";
      this.nitroBurstTimer = 1.85 + availablePool / 100 * 1.45;
      this.pTurboActive = true;
      this.pSpeed += 12.5;
      this.pShake = Math.max(this.pShake, 0.25);
      this.callbacks.onCallout("SUPER NITRO AZUL!", "cyan");
    } else {
      this.pNitroMode = "red";
      this.nitroBurstTimer = 1.1 + availablePool / 50 * 0.65;
      this.pTurboActive = true;
      this.pSpeed += 7.5;
      this.callbacks.onCallout("NITRO TOTAL!", "gold");
    }
  }
  stepSimulation(dt) {
    const inp = this.input.sample();
    if (this.goBannerTimer > 0) {
      this.goBannerTimer = Math.max(0, this.goBannerTimer - dt);
      if (this.goBannerTimer <= 0) {
        this.callbacks.onCountdown?.(null, false);
      }
    }
    if (this.countdownTimer > 0) {
      this.countdownTimer = Math.max(0, this.countdownTimer - dt);
      let stage = "3";
      if (this.countdownTimer > 1.6) stage = "3";
      else if (this.countdownTimer > 0.8) stage = "2";
      else if (this.countdownTimer > 0) stage = "1";
      else stage = "go";
      if (stage !== this.lastCountdownStage) {
        this.lastCountdownStage = stage;
        if (stage === "go") {
          this.track.setStartLights("go");
          this.audio.playCountdownBeep(true);
          this.callbacks.onCountdown?.("J\xC1!", true);
          this.callbacks.onCallout("LARGADA! ACELERE!", "gold");
          this.goBannerTimer = 0.68;
          this.pSpeed = PLAYER_LAUNCH_SPEED;
          this.rivals.forEach((r) => {
            r.speed = PLAYER_LAUNCH_SPEED * (0.9 + 0.12 * r.character.accelMod);
          });
        } else {
          this.track.setStartLights(stage);
          this.audio.playCountdownBeep(false);
          this.callbacks.onCountdown?.(stage, false);
        }
      }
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
    const LONG_PRESS_SEC = 0.28;
    const DOUBLE_TAP_WINDOW = 0.36;
    if (inp.turbo && !this.nitroBtnWasDown) {
      this.nitroHoldTime = 0;
      this.nitroLongTriggered = false;
      const sinceLastTap = this.pRaceTime - this.nitroLastTapTime;
      if (sinceLastTap <= DOUBLE_TAP_WINDOW) {
        this.nitroLongTriggered = true;
        this.nitroLastTapTime = -10;
        const effectivePool = Math.max(this.pTurbo, this.nitroPreTapAmount);
        this.triggerFullNitro(effectivePool);
      }
    } else if (inp.turbo && this.nitroBtnWasDown) {
      if (!this.nitroLongTriggered) {
        this.nitroHoldTime += dt;
        if (this.nitroHoldTime >= LONG_PRESS_SEC) {
          this.nitroLongTriggered = true;
          this.nitroLastTapTime = -10;
          this.triggerFullNitro(this.pTurbo);
        }
      }
    } else if (!inp.turbo && this.nitroBtnWasDown) {
      if (!this.nitroLongTriggered && this.nitroHoldTime < LONG_PRESS_SEC) {
        if (!this.pAirborne && this.pTurbo >= 5) {
          this.nitroPreTapAmount = this.pTurbo;
          this.nitroLastTapTime = this.pRaceTime;
          this.pTurbo = Math.max(0, this.pTurbo - 25);
          this.pNitroMode = "red";
          this.nitroBurstTimer = 1.05;
          this.pTurboActive = true;
          this.pSpeed += 6.5;
          this.audio.playTurboBurst();
          this.callbacks.onCallout("NITRO CURTO!", "gold");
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
        this.pNitroMode = "none";
      }
    } else {
      this.pTurboActive = false;
      this.pNitroMode = "none";
      if (this.pSpeed > 28) {
        this.pTurbo = Math.min(100, this.pTurbo + 2.2 * riderCfg.nitroChargeMod * dt);
      }
    }
    const curSample = this.track.sample(this.pS, this.tmpSample);
    const slopeSin = Math.sin(curSample.slopeAngle);
    const slopeTopSpeedMult = this.pAirborne ? 1 : 1 - slopeSin * 1.45;
    const sidewalkSpeedMult = onSidewalk ? bikeCfg.sidewalkGrip : 1;
    const baseMaxSpeed = this.pNitroMode === "blue" ? 85 : this.pNitroMode === "red" ? 71 : PLAYER_BASE_NORMAL_SPEED;
    const baseAccel = this.pNitroMode === "blue" ? 51 : this.pNitroMode === "red" ? 36 : PLAYER_BASE_NORMAL_ACCEL;
    const maxSpeed = baseMaxSpeed * speedStatMult * sidewalkSpeedMult * slopeTopSpeedMult;
    const accel = baseAccel * bikeCfg.accelMult * riderCfg.accelMod;
    const straightBraking = !this.pAirborne && !this.pTurboActive && inp.drift && Math.abs(inp.steer) <= 0.15;
    if (straightBraking) {
      if (this.pSpeed > 12) {
        this.pSpeed = Math.max(12, this.pSpeed - 24 * dt);
      }
    } else if (inp.throttle > 0.05 || this.pTurboActive) {
      const effThrottle = this.pTurboActive ? 1 : inp.throttle;
      this.pSpeed += accel * effThrottle * dt;
    } else if (inp.brake > 0.05 && !this.pAirborne) {
      this.pSpeed -= 38 * inp.brake * dt;
    } else {
      this.pSpeed -= 8.4 * dt;
    }
    if (!this.pAirborne && this.pSpeed > 5) {
      this.pSpeed -= slopeSin * 26 * dt;
    }
    this.pSpeed = Math.max(0, Math.min(maxSpeed, this.pSpeed));
    const speedFactor = Math.min(1, this.pSpeed / 38);
    this.pDrifting = !this.pAirborne && inp.drift && Math.abs(inp.steer) > 0.15 && this.pSpeed > 22;
    if (this.pDrifting) {
      const driftPerkMult = riderCfg.specialPerk.kind === "driftNitro" ? riderCfg.specialPerk.value : 1;
      this.pTurbo = Math.min(100, this.pTurbo + 14.5 * riderCfg.nitroChargeMod * driftPerkMult * dt);
      this.pScore += Math.round(45 * dt);
      if (Math.random() < 0.55) {
        this.emitSparks(this.playerRoot.position, 1, 3.2);
      }
    }
    const prevLateral = this.pLateral;
    const baseSteerRate = this.pAirborne ? 6.5 : this.pDrifting ? 20.5 : 15.2;
    const steerRate = baseSteerRate * handlingStatMult;
    const curveGripDiv = riderCfg.specialPerk.kind === "curveGrip" ? riderCfg.specialPerk.value : 1;
    const centrifugal = -curSample.curvature * this.pSpeed * this.pSpeed * 0.017 / curveGripDiv;
    const targetLatVel = inp.steer * steerRate * speedFactor + (this.pAirborne ? 0 : centrifugal);
    this.pLatVel += (targetLatVel - this.pLatVel) * Math.min(1, dt * (this.pDrifting ? 7.8 : 11));
    this.pLateral += this.pLatVel * dt;
    const steerLean = -inp.steer * (this.pDrifting ? 0.68 : 0.54) * Math.max(0.35, speedFactor);
    const curveLean = Math.max(-0.16, Math.min(0.16, -curSample.curvature * this.pSpeed * 0.42)) * speedFactor;
    const targetLean = Math.max(-0.74, Math.min(0.74, steerLean + curveLean));
    this.pLean += (targetLean - this.pLean) * Math.min(1, dt * 12);
    const targetDrift = this.pDrifting ? -inp.steer * 0.3 : 0;
    this.pDriftAngle += (targetDrift - this.pDriftAngle) * Math.min(1, dt * 9);
    this.pS += this.pSpeed * dt;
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
    const medianBound = MEDIAN_HALF_WIDTH + 0.65;
    if (!this.pAirborne && this.pHeight < 0.48 && !this.track.isMedianGap(this.pS)) {
      if (Math.abs(this.pLateral) < medianBound) {
        const pushRight = prevLateral >= 0;
        this.pLateral = pushRight ? medianBound : -medianBound;
        this.pLatVel = pushRight ? Math.max(4.8, Math.abs(this.pLatVel) * 0.55) : -Math.max(4.8, Math.abs(this.pLatVel) * 0.55);
        this.pSpeed *= 0.95;
        this.pShake = 0.28;
        this.emitSparks(this.playerRoot.position, 6, 5);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.25;
        }
      }
    }
    if (!this.pAirborne && this.pSpeed > 18) {
      const absLat = Math.abs(this.pLateral);
      const scrapingMedian = !this.track.isMedianGap(this.pS) && absLat <= medianBound + 0.55;
      const scrapingSidewalkCurb = Math.abs(absLat - ROAD_HALF_WIDTH) < 0.42;
      const scrapingRail = absLat >= maxLat - 0.35;
      if ((scrapingMedian || scrapingSidewalkCurb || scrapingRail) && Math.random() < 0.5) {
        const sparkSide = scrapingMedian ? this.pLateral >= 0 ? -0.45 : 0.45 : this.pLateral >= 0 ? 0.45 : -0.45;
        this.tmpVec.copy(this.playerRoot.position).addScaledVector(curSample.right, sparkSide).addScaledVector(curSample.up, 0.22);
        this.emitSparks(this.tmpVec, 2, 4.2);
      }
    }
    const wrappedS = this.track.wrapS(this.pS);
    let rampFloor = Math.abs(this.pLateral) > ROAD_HALF_WIDTH ? 0.11 : 0;
    for (const r of this.track.ramps) {
      const ds = this.signedTrackDelta(wrappedS, r.s);
      if (Math.abs(ds) <= r.length * 0.52 && Math.abs(this.pLateral - r.lateral) <= r.width * 0.52) {
        const u = Math.max(0, Math.min(1, (ds + r.length * 0.5) / r.length));
        rampFloor = Math.max(rampFloor, u * r.height);
        if (u > 0.8 && !this.pAirborne && this.pSpeed > 20) {
          this.pAirborne = true;
          this.pVy = Math.max(10.5, this.pSpeed * 0.26);
          this.pAirPitch = 0.3;
          this.pTurbo = Math.min(100, this.pTurbo + 25);
          this.callbacks.onCallout("SALTO INSANO! +25% NITRO", "cyan");
        }
      }
    }
    if (this.pAirborne) {
      this.pVy -= 22 * dt;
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
          this.callbacks.onCallout("POUSO PERFEITO! +VELOCIDADE", "gold");
          this.emitSparks(this.playerRoot.position, 10, 7);
        } else {
          this.pSpeed *= 0.86;
          this.pShake = 0.45;
          this.audio.playBounce();
          this.callbacks.onCallout("POUSO DESALINHADO", "warn");
        }
        this.pAirPitch = 0;
      }
    } else {
      this.pHeight += (rampFloor - this.pHeight) * Math.min(1, dt * 18);
      this.pAirPitch *= 0.85;
    }
    for (const pr of this.sidewalkProps) {
      if (pr.hit) {
        pr.respawnTimer -= dt;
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
        pr.hit = true;
        pr.respawnTimer = 12;
        const sideSign = pr.lateral >= 0 ? 1 : -1;
        const launchSpeed = Math.max(18, this.pSpeed * 0.75);
        pr.vel.copy(curSample.tangent).multiplyScalar(launchSpeed).addScaledVector(curSample.right, sideSign * (6 + Math.random() * 6)).addScaledVector(curSample.up, 8 + Math.random() * 5);
        pr.angVel.set(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 14
        );
        this.pScore += 75;
        this.pTurbo = Math.min(100, this.pTurbo + 4.5);
        this.addWanted(pr.kind === "barraca" ? 12 : pr.kind === "guardasol" ? 10 : 8);
        this.pShake = Math.max(this.pShake, 0.22);
        this.emitSparks(pr.mesh.position, 10, 8);
        if (this.pBounceCooldown <= 0) {
          this.audio.playBounce();
          this.pBounceCooldown = 0.16;
        }
        if (this.pPropCalloutCooldown <= 0) {
          const msg = pr.kind === "barraca" ? "BARRACA VOANDO! +PROCURADO" : pr.kind === "guardasol" ? "GUARDA-SOL PELOS ARES!" : "CAOS NA CAL\xC7ADA!";
          this.callbacks.onCallout(msg, "gold");
          this.pPropCalloutCooldown = 1.6;
        }
        if (navigator.vibrate) navigator.vibrate(15);
      }
    }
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
        this.callbacks.onCallout("+25% NITRO!", "cyan");
      }
    }
    const minRivalLat = MEDIAN_HALF_WIDTH + 1.6;
    const maxRivalLat = ROAD_HALF_WIDTH - 1.6;
    const rightLanes = [4.4, 7.6, 10.8, 14];
    const leftLanes = [-13.4, -9.2, -5];
    const clampRivalToSide = (lat, oncoming, allowMedianCross) => {
      if (allowMedianCross) {
        return Math.max(-maxRivalLat, Math.min(maxRivalLat, lat));
      }
      return oncoming ? Math.max(-maxRivalLat, Math.min(-minRivalLat, lat)) : Math.max(minRivalLat, Math.min(maxRivalLat, lat));
    };
    for (let ri = 0; ri < this.rivals.length; ri++) {
      const r = this.rivals[ri];
      const ch = r.character;
      const arch = ch.archetype;
      const prevS = r.s;
      const prevLat = r.lateral;
      const rWrapped = this.track.wrapS(r.s);
      const gap = this.pS - r.s;
      if (r.mistakeTimer > 0) r.mistakeTimer = Math.max(0, r.mistakeTimer - dt);
      if (r.landingBoostTimer > 0) r.landingBoostTimer = Math.max(0, r.landingBoostTimer - dt);
      if (r.boostVisualTimer > 0) r.boostVisualTimer = Math.max(0, r.boostVisualTimer - dt);
      if (r.recentDodgeTimer > 0) r.recentDodgeTimer = Math.max(0, r.recentDodgeTimer - dt);
      if (r.recentCurveTimer > 0) r.recentCurveTimer = Math.max(0, r.recentCurveTimer - dt);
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
      if (absCurv > 22e-4) {
        r.recentCurveTimer = 1.6;
      }
      const baseLookDist = arch === "tecnico" ? 74 : arch === "constante" ? 60 : 50;
      const dodgeLookDist = ch.specialPerk.kind === "earlyDodge" ? baseLookDist * ch.specialPerk.value : baseLookDist;
      const clearancePad = arch === "tecnico" ? 1.45 : arch === "constante" ? 1.25 : 1.05;
      const airborneOverTraffic = r.airborne && r.height >= 1.2;
      const rightBlocked = [false, false, false, false];
      const leftBlocked = [false, false, false];
      let currentPathBlocked = false;
      let slowerRivalAhead = false;
      const scanObstacle = (obsS, obsLat, halfW, lookDist, oncomingTraffic = false, ignoreIfAirborne = false) => {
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
        if (ch.specialPerk.kind === "nearMissNitro" && r.height < 1.45) {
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
          if (Math.abs(other.lateral - r.lateral) < 2.2 && other.speed < r.speed + 2) {
            slowerRivalAhead = true;
          }
        }
      }
      let targetRubberBand = 1;
      if (gap > 55) {
        if (gap < 80) {
          targetRubberBand = 1 + 0.05 * ((gap - 55) / 25);
        } else {
          const t = Math.min(1, (gap - 80) / 120);
          targetRubberBand = 1.05 + 0.07 * t;
        }
      } else if (gap < -75) {
        const lead = -gap;
        if (lead < 105) {
          targetRubberBand = 1 - 0.05 * ((lead - 75) / 30);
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
      if (r.turboActive) {
        r.turboTimer -= dt;
        if (r.turboTimer <= 0 || gap < -88) {
          const wasBlue = r.nitroMode === "blue";
          r.turboActive = false;
          r.nitroMode = "none";
          r.turboCooldown = arch === "agressivo" ? wasBlue ? 5.5 : 3.2 : arch === "tecnico" ? wasBlue ? 6.5 : 4.5 : wasBlue ? 7.2 : 5.2;
        }
      } else {
        r.turboCooldown = Math.max(0, r.turboCooldown - dt);
        let nitroGain = 1.8 * ch.nitroChargeMod;
        if (ch.specialPerk.kind === "driftNitro" && absCurv > 18e-4) {
          nitroGain *= ch.specialPerk.value;
        }
        r.nitro = Math.min(100, r.nitro + nitroGain * dt);
        if (r.turboCooldown <= 0 && !inFarAheadBand && !r.airborne && !currentPathBlocked && absCurv < 26e-4) {
          let fireLevel = 0;
          if (arch === "agressivo") {
            if (r.nitro > 50) fireLevel = 2;
            else if (r.nitro >= 25) fireLevel = 1;
          } else if (arch === "tecnico") {
            const needsRecovery = (r.recentCurveTimer > 0 || r.recentDodgeTimer > 0) && r.speed < baseCruiseSpeed * 0.96;
            const finalLapPush = rivalLap >= TOTAL_LAPS;
            const farBehind = gap > 55;
            if (r.nitro > 50 && (needsRecovery || finalLapPush || farBehind || r.nitro >= 92)) {
              fireLevel = 2;
            } else if (r.nitro >= 25 && farBehind) {
              fireLevel = 1;
            }
          } else {
            if (r.nitro > 50) fireLevel = 2;
            else if (r.nitro >= 25) fireLevel = 1;
          }
          if (fireLevel === 1) {
            const before = r.nitro;
            r.nitro = Math.max(0, r.nitro - 25);
            r.turboActive = true;
            r.nitroMode = "red";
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
            r.nitroMode = "blue";
            r.turboTimer = 0.7 * (1.85 + before / 100 * 1.45);
            r.speed += 8.8;
            if (SHOW_RIVAL_NITRO_DEBUG) {
              console.log(
                `[Rival Nitro] ${ch.name} (${arch}) N2 SUPER AZUL (${Math.round(before)}% -> 0%) | ${r.turboTimer.toFixed(2)}s`
              );
            }
          }
        }
      }
      const perkTurboMult = ch.specialPerk.kind === "turboBoost" ? ch.specialPerk.value : 1;
      const turboMult = r.turboActive ? r.nitroMode === "blue" ? 1 + 0.39 * perkTurboMult : 1 + 0.21 * perkTurboMult : r.landingBoostTimer > 0 ? 1.08 : 1;
      const effectivePaceMult = r.rubberBandMult > 1 ? Math.max(turboMult, r.rubberBandMult) : turboMult * r.rubberBandMult;
      const slopeMult = r.airborne ? 1 : 1 - Math.sin(lookSample.slopeAngle) * 1.15;
      const archCurveFactor = arch === "tecnico" ? 0.65 : arch === "constante" ? 0.8 : 0.95;
      let curveDragPct = Math.min(0.08, absCurv * 2.8) * archCurveFactor / ch.handlingMod;
      if (ch.specialPerk.kind === "curveGrip") {
        curveDragPct /= ch.specialPerk.value;
      } else if (ch.specialPerk.kind === "steadyPace") {
        curveDragPct *= ch.specialPerk.value;
      }
      const mistakeMult = r.mistakeTimer > 0 ? 0.96 : 1;
      const targetSpeed = baseCruiseSpeed * effectivePaceMult * slopeMult * (1 - curveDragPct) * mistakeMult;
      const accelBoost = r.turboActive ? r.nitroMode === "blue" ? 2.08 : 1.56 : 1;
      const maxAccelRate = PLAYER_BASE_NORMAL_ACCEL * ch.accelMod * accelBoost;
      const maxDecelRate = PLAYER_BASE_NORMAL_ACCEL * 1.25;
      const speedDiff = targetSpeed - r.speed;
      const dv = speedDiff >= 0 ? Math.min(speedDiff, maxAccelRate * dt) : Math.max(speedDiff, -maxDecelRate * dt);
      r.speed = Math.max(0, r.speed + dv);
      r.s += r.speed * dt;
      r.laneTimer -= dt;
      const inGapNow = this.track.isMedianGap(r.s);
      const nearGap = inGapNow || this.track.isMedianGap(r.s + 12);
      const rightBlockedCount = rightBlocked.filter(Boolean).length;
      const leftBlockedCount = leftBlocked.filter(Boolean).length;
      if (!r.airborne) {
        if (r.oncoming) {
          r.oncomingTimer -= dt;
          if (nearGap && (r.oncomingTimer <= 0 || leftBlockedCount >= 2)) {
            r.oncoming = false;
          }
        } else if (nearGap && leftBlockedCount < leftLanes.length) {
          const wantsOncoming = arch === "agressivo" && (currentPathBlocked || slowerRivalAhead || rightBlockedCount >= 2 || r.laneTimer <= 0 && leftBlockedCount === 0 && Math.random() < 0.35) || arch === "tecnico" && rightBlockedCount >= rightLanes.length || arch === "constante" && rightBlockedCount >= rightLanes.length && leftBlockedCount === 0;
          if (wantsOncoming) {
            r.oncoming = true;
            r.oncomingTimer = arch === "agressivo" ? 4.2 + Math.random() * 2.4 : 2.5;
          }
        }
      }
      const swayAmp = arch === "constante" ? 0.45 : arch === "tecnico" ? 0.75 : 1.05;
      const swayFreq = arch === "constante" ? 0.35 : arch === "tecnico" ? 0.48 : 0.62;
      const subtleVariation = Math.sin(this.pRaceTime * swayFreq + r.linePhase) * swayAmp;
      const apexBias = Math.max(-2.1, Math.min(2.1, lookSample.curvature * 520)) * (arch === "tecnico" ? 1.15 : arch === "constante" ? 0.65 : 0.9);
      const prefLat = r.oncoming ? -CARRIAGEWAY_CENTER + ch.preferredLaneOffset * 3.8 + subtleVariation : CARRIAGEWAY_CENTER + ch.preferredLaneOffset * 4.8 + subtleVariation + apexBias;
      const clampedPrefLat = clampRivalToSide(prefLat, r.oncoming, false);
      const activeLanes = r.oncoming ? leftLanes : rightLanes;
      const activeBlocked = r.oncoming ? leftBlocked : rightBlocked;
      const pickBestLane = (preferCloseToCurrent) => {
        let bestLane = clampedPrefLat;
        let bestScore = -1e9;
        for (let li = 0; li < activeLanes.length; li++) {
          const lane = activeLanes[li];
          const score = (activeBlocked[li] ? -120 : 12) - Math.abs(lane - clampedPrefLat) * (preferCloseToCurrent ? 0.55 : 1) - Math.abs(lane - r.lateral) * (preferCloseToCurrent ? 0.65 : 0.25);
          if (score > bestScore) {
            bestScore = score;
            bestLane = lane;
          }
        }
        return bestLane;
      };
      const maxLatVel = 6.2 * ch.laneChangeRate * ch.handlingMod;
      const latGain = 2.8 * ch.laneChangeRate;
      const isPathClearToTarget = (aheadDist, targetLat, corridorPad) => {
        const minSpan = Math.min(r.lateral, targetLat);
        const maxSpan = Math.max(r.lateral, targetLat);
        for (const t of this.traffic) {
          const obsAhead = this.signedTrackDelta(t.s, rWrapped);
          const extra = t.speed < 0 ? 24 : 12;
          if (obsAhead > -1 && obsAhead < aheadDist + extra) {
            const inCorridor = t.lateral >= minSpan - (1.35 + corridorPad) && t.lateral <= maxSpan + (1.35 + corridorPad);
            const blocksDest = Math.abs(t.lateral - targetLat) < 1.35 + corridorPad;
            if (inCorridor || blocksDest) return false;
          }
        }
        for (const p of this.police) {
          if (!p.active) continue;
          const obsAhead = this.signedTrackDelta(this.track.wrapS(p.s), rWrapped);
          if (obsAhead > -1 && obsAhead < aheadDist + 14) {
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
      let onRampLat = null;
      if (!r.airborne) {
        for (const rm of this.track.ramps) {
          const dsRm = this.signedTrackDelta(rWrapped, rm.s);
          if (Math.abs(dsRm) <= rm.length * 0.55 && Math.abs(r.lateral - rm.lateral) <= rm.width * 0.55) {
            onRampLat = rm.lateral;
            break;
          }
        }
      }
      let desiredTargetLat = null;
      let desiredTargetKind = "none";
      if (!r.airborne && !currentPathBlocked && !slowerRivalAhead && onRampLat === null) {
        const targetLookDist = arch === "agressivo" ? 86 : arch === "tecnico" ? 74 : 60;
        const maxDevFromCurrent = arch === "agressivo" ? 6.8 : arch === "tecnico" ? 4.8 : 3;
        const maxDevFromPref = arch === "agressivo" ? 7.6 : arch === "tecnico" ? 5.2 : 3.4;
        const corridorPad = arch === "tecnico" ? 1.95 : arch === "constante" ? 1.65 : 1.25;
        let bestTargetScore = 0;
        if (!r.oncoming && (arch !== "tecnico" || absCurv < 24e-4)) {
          for (const rm of this.track.ramps) {
            const ahead = this.signedTrackDelta(rm.s, rWrapped);
            if (ahead < 8 || ahead > targetLookDist + 14) continue;
            const devCurr = Math.abs(rm.lateral - r.lateral);
            const devPref = Math.abs(rm.lateral - clampedPrefLat);
            if (devCurr > maxDevFromCurrent || devPref > maxDevFromPref) continue;
            const timeToReach = Math.max(0.18, ahead / Math.max(20, r.speed));
            if (devCurr > maxLatVel * timeToReach * 0.72) continue;
            if (!isPathClearToTarget(ahead, rm.lateral, corridorPad)) continue;
            const rampBase = arch === "agressivo" ? 1.6 : arch === "tecnico" ? 1 : 0.78;
            const score = rampBase * (1 - devCurr / (maxDevFromCurrent + 2.5)) * (1 - ahead / (targetLookDist + 35));
            if (score > bestTargetScore) {
              bestTargetScore = score;
              desiredTargetLat = rm.lateral;
              desiredTargetKind = "ramp";
            }
          }
        }
        const needsNitro = r.nitro < 92;
        if (needsNitro && (arch !== "tecnico" || absCurv < 3e-3)) {
          for (const pk of this.pickups) {
            if (!pk.active || r.pickupCooldowns.has(pk.id)) continue;
            const sameSide = r.oncoming ? pk.lateral <= -minRivalLat && pk.lateral >= -maxRivalLat : pk.lateral >= minRivalLat && pk.lateral <= maxRivalLat;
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
            const pickupBase = (arch === "agressivo" ? 1.38 : arch === "tecnico" ? 1.1 : 0.88) * nitroNeedMult;
            const score = pickupBase * (1 - devCurr / (maxDevFromCurrent + 2)) * (1 - ahead / (targetLookDist + 25));
            if (score > bestTargetScore) {
              bestTargetScore = score;
              desiredTargetLat = pk.lateral;
              desiredTargetKind = "pickup";
            }
          }
        }
      }
      r.seekingTarget = desiredTargetKind;
      if (r.airborne) {
        r.targetLateral = r.lateral;
      } else if (onRampLat !== null) {
        r.targetLateral = onRampLat;
        r.seekingTarget = "ramp";
      } else if (currentPathBlocked || slowerRivalAhead) {
        r.targetLateral = pickBestLane(true);
        r.laneTimer = arch === "tecnico" ? 0.45 : 0.6;
        r.recentDodgeTimer = 2;
        if (currentPathBlocked && r.mistakeTimer <= 0) {
          const mistakeProb = arch === "tecnico" ? 4e-3 : arch === "constante" ? 0.012 : 0.025;
          if (Math.random() < mistakeProb) {
            r.mistakeTimer = 0.45;
          }
        }
      } else if (desiredTargetLat !== null) {
        r.targetLateral = desiredTargetLat;
      } else if (!r.oncoming && gap < -2 && gap > -16 && Math.abs(this.pLateral - r.lateral) < 2.2 && this.pLateral > minRivalLat && this.pLateral < maxRivalLat) {
        const yieldDir = r.lateral >= this.pLateral ? 1 : -1;
        r.targetLateral = clampRivalToSide(r.lateral + yieldDir * 2.2, false, false);
        r.laneTimer = 0.55;
      } else if (r.laneTimer <= 0) {
        r.laneTimer = (arch === "constante" ? 1.45 : arch === "tecnico" ? 1.05 : 0.85) + Math.random() * 0.7;
        const targetBlocked = activeLanes.some(
          (lane, li) => activeBlocked[li] && Math.abs(lane - clampedPrefLat) < 1.8
        );
        r.targetLateral = targetBlocked ? pickBestLane(false) : clampedPrefLat;
      }
      r.targetLateral = clampRivalToSide(r.targetLateral, r.oncoming, false);
      const dLat = r.targetLateral - r.lateral;
      const effMaxLatVel = r.airborne ? maxLatVel * 0.15 : maxLatVel;
      const latVel = Math.max(-effMaxLatVel, Math.min(effMaxLatVel, dLat * latGain));
      const crossingAllowed = inGapNow || r.oncoming && r.lateral > -minRivalLat && nearGap || !r.oncoming && r.lateral < minRivalLat && nearGap;
      r.lateral = clampRivalToSide(r.lateral + latVel * dt, r.oncoming, crossingAllowed);
      if (!inGapNow && Math.abs(r.lateral) < minRivalLat) {
        r.lateral = r.oncoming ? -minRivalLat : minRivalLat;
      }
      const targetLean2 = r.airborne ? 0 : Math.max(-0.56, Math.min(0.56, -latVel * 0.072));
      r.lean += (targetLean2 - r.lean) * Math.min(1, dt * 10);
      for (const pk of this.pickups) {
        if (!pk.active || r.pickupCooldowns.has(pk.id) || r.height >= 2.2) continue;
        if (this.sweepTrackBox(prevS, r.s, prevLat, r.lateral, pk.s, pk.lateral, 2.8, 2)) {
          r.pickupCooldowns.set(pk.id, 2.5);
          r.nitro = Math.min(100, r.nitro + 25);
          r.boostVisualTimer = Math.max(r.boostVisualTimer, 0.38);
          pk.pulseTimer = 0.42;
          this.emitEnergyParticles(pk.mesh.position, 8, "cyan", 5.5);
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
          if (u > 0.8) launched = true;
        }
        if (!launched && !r.airborne && r.speed > 20) {
          const launchS = this.track.wrapS(rm.s + rm.length * 0.36);
          if (this.sweepTrackBox(prevS, r.s, prevLat, r.lateral, launchS, rm.lateral, rm.length * 0.22, rm.width * 0.55)) {
            launched = true;
          }
        }
        if (launched && !r.airborne && r.speed > 20 && !r.rampCooldowns.has(rmIdx)) {
          r.rampCooldowns.set(rmIdx, 3.5);
          r.airborne = true;
          r.vy = Math.max(10, r.speed * 0.25);
          r.airPitch = 0.28;
          r.nitro = Math.min(100, r.nitro + 25);
          r.boostVisualTimer = Math.max(r.boostVisualTimer, 0.55);
          this.emitEnergyParticles(r.mesh.position, 8, "cyan", 5.5);
          if (SHOW_RIVAL_NITRO_DEBUG) {
            console.log(
              `[Rival Nitro] ${ch.name} (${arch}) +25% RAMPA #${rmIdx} -> ${Math.round(r.nitro)}%`
            );
          }
        }
      }
      if (r.airborne) {
        r.vy -= 22 * dt;
        r.height += r.vy * dt;
        const targetAirPitch = Math.max(-0.22, Math.min(0.32, r.vy * 0.028));
        r.airPitch += (targetAirPitch - r.airPitch) * Math.min(1, dt * 6);
        if (r.height <= rivalRampFloor) {
          r.height = rivalRampFloor;
          r.airborne = false;
          r.vy = 0;
          r.airPitch = 0;
          if (!inFarAheadBand) {
            r.speed = Math.min(baseCruiseSpeed * 1.2, r.speed + 7);
            r.landingBoostTimer = 0.85;
          }
          r.boostVisualTimer = Math.max(r.boostVisualTimer, 0.85);
          this.emitSparks(r.mesh.position, 6, 5);
        }
      } else {
        r.height += (rivalRampFloor - r.height) * Math.min(1, dt * 18);
        r.airPitch += (rampSlopePitch - r.airPitch) * Math.min(1, dt * 12);
      }
      for (let rj = ri + 1; rj < this.rivals.length; rj++) {
        const other = this.rivals[rj];
        if (Math.abs(r.s - other.s) < 3.8 && Math.abs(r.lateral - other.lateral) < 2 && Math.abs(r.height - other.height) < 1.2) {
          const sep = r.lateral >= other.lateral ? 1 : -1;
          r.lateral = clampRivalToSide(r.lateral + sep * 2.4 * dt, r.oncoming, inGapNow);
          other.lateral = clampRivalToSide(
            other.lateral - sep * 2.4 * dt,
            other.oncoming,
            this.track.isMedianGap(other.s)
          );
        }
      }
      const ds = this.pS - r.s;
      const dl = this.pLateral - r.lateral;
      if (Math.abs(ds) < 2.25 && Math.abs(dl) < 1.2 && Math.abs(this.pHeight - r.height) < 1.2) {
        const pushDir = dl >= 0 ? 1 : -1;
        const archPush = arch === "agressivo" ? 1.5 : arch === "tecnico" ? 0.9 : 1.1;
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
          this.pLatVel = push * 8;
          this.pSpeed *= 0.72;
          this.pShake = 0.55;
          this.pInvuln = 0.45;
          this.addWanted(14);
          this.audio.playGraze();
          this.emitSparks(this.playerRoot.position, 10, 7);
          this.callbacks.onCallout("RASP\xC3O NO TR\xC2NSITO! +PROCURADO", "warn");
        } else if (!t.nearMissed && absDs < 3.4 && absDl < 2.65 && this.pSpeed > 28) {
          t.nearMissed = true;
          this.pNearMisses++;
          const nearMissPerkMult = riderCfg.specialPerk.kind === "nearMissNitro" ? riderCfg.specialPerk.value : 1;
          this.pTurbo = Math.min(100, this.pTurbo + 10 * riderCfg.nitroChargeMod * nearMissPerkMult);
          this.pScore += 150;
          this.audio.playNearMiss();
          this.tmpVec.copy(this.playerRoot.position).addScaledVector(curSample.right, dl >= 0 ? -0.55 : 0.55).addScaledVector(curSample.up, 0.45);
          this.emitSparks(this.tmpVec, 8, 5.5);
          this.callbacks.onCallout("FINO! +NITRO", "cyan");
        }
      }
    }
    if (this.pWantedDecayDelay > 0) {
      this.pWantedDecayDelay = Math.max(0, this.pWantedDecayDelay - dt);
    } else if (this.pWanted > 0) {
      this.pWanted = Math.max(0, this.pWanted - 0.85 * dt);
    }
    const wantedNorm = this.pWanted / 100;
    const aggressiveness = 0.2 + wantedNorm * 0.55;
    const maxActivePolice = this.pWanted >= 75 ? 3 : this.pWanted >= 35 ? 2 : 1;
    const spawnInterval = Math.max(5.5, 19 - wantedNorm * 12);
    let activePoliceCount = 0;
    for (const p of this.police) {
      if (p.active) activePoliceCount++;
    }
    this.policeSpawnTimer -= dt;
    if (this.policeSpawnTimer <= 0 && activePoliceCount < maxActivePolice && this.pSpeed > 20) {
      const slot = this.police.find((p) => !p.active);
      if (slot) {
        slot.active = true;
        slot.state = "chasing";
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
          this.callbacks.onCallout("VIATURA NA COLA!", "warn");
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
      const relS = p.s - this.pS;
      const absDist = Math.abs(relS);
      if (absDist < nearestPoliceDist) nearestPoliceDist = absDist;
      const followLeft = this.pLateral < -MEDIAN_HALF_WIDTH;
      const minLat = followLeft ? -(ROAD_HALF_WIDTH - 2.1) : minPolLatRight;
      const maxLat2 = followLeft ? -(MEDIAN_HALF_WIDTH + 2.1) : maxPolLatRight;
      let targetSpeed = this.pSpeed;
      let desiredLat = p.lateral;
      let latResponsiveness = 2.4;
      if (p.stunTimer > 0) {
        targetSpeed = Math.max(16, this.pSpeed - 26);
        desiredLat = p.lateral;
        latResponsiveness = 1.2;
      } else if (p.state === "chasing") {
        targetSpeed = Math.min(78, this.pSpeed + 9 + aggressiveness * 9);
        desiredLat = Math.max(minLat, Math.min(maxLat2, this.pLateral + p.attackSide * 3));
        latResponsiveness = 2.4 + aggressiveness * 1.8;
        if (relS >= -5) {
          p.state = "attacking";
          p.attackTimer = 2 + aggressiveness * 1.8;
        }
      } else if (p.state === "attacking") {
        p.attackTimer -= dt;
        if (relS <= 5) {
          targetSpeed = Math.min(77, this.pSpeed + 2 + aggressiveness * 4);
          desiredLat = Math.max(minLat, Math.min(maxLat2, this.pLateral + p.attackSide * 0.85));
          latResponsiveness = 2.6 + aggressiveness * 2.8;
        } else {
          targetSpeed = Math.max(32, this.pSpeed - (1.2 - aggressiveness * 0.8));
          desiredLat = Math.max(minLat, Math.min(maxLat2, this.pLateral + p.attackSide * 0.6));
          latResponsiveness = 2.5 + aggressiveness * 3;
        }
        if (p.attackTimer <= 0 || relS < -18 || relS > 28) {
          p.state = "evaded";
          if (absDist < 28 && this.policeCalloutCooldown <= 0) {
            this.pScore += 250;
            this.callbacks.onCallout("DESPISTOU A VIATURA!", "cyan");
            this.policeCalloutCooldown = 2.5;
          }
        }
      } else if (p.state === "evaded") {
        targetSpeed = Math.max(18, this.pSpeed - 22);
        desiredLat = followLeft ? -CARRIAGEWAY_CENTER : CARRIAGEWAY_CENTER;
        latResponsiveness = 1.8;
        if (relS < -68 || relS > 95) {
          p.state = "inactive";
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
      }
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
      p.lateral = Math.max(minLat, Math.min(maxLat2, p.lateral));
      const pWrapped = this.track.wrapS(p.s);
      if (p.stunTimer <= 0) {
        for (const t of this.traffic) {
          const dsT = Math.abs(this.signedTrackDelta(pWrapped, t.s));
          const dlT = Math.abs(p.lateral - t.lateral);
          if (dsT < 4.2 && dlT < 2.15) {
            const push = p.lateral >= t.lateral ? 1 : -1;
            p.lateral = Math.max(minLat, Math.min(maxLat2, p.lateral + push * 1.9));
            p.speed = Math.max(14, p.speed * 0.45);
            p.s -= 2;
            p.state = "evaded";
            p.stunTimer = 1.6;
            p.ramCooldown = 2.4;
            this.emitSparks(p.mesh.position, 14, 8);
            if (absDist < 55) {
              this.audio.playBounce();
              this.pScore += 150;
              if (this.policeCalloutCooldown <= 0) {
                this.callbacks.onCallout("VIATURA BATEU NO TR\xC2NSITO!", "cyan");
                this.policeCalloutCooldown = 2.2;
              }
            }
            break;
          }
        }
      }
      if (p.stunTimer <= 0) {
        for (const r of this.rivals) {
          if (r.height >= 1.45) continue;
          const dsR = Math.abs(this.signedTrackDelta(pWrapped, this.track.wrapS(r.s)));
          const dlR = Math.abs(p.lateral - r.lateral);
          if (dsR < 3.2 && dlR < 1.85) {
            const push = r.lateral >= p.lateral ? 1 : -1;
            r.lateral = Math.max(minRivalLat, Math.min(maxRivalLat, r.lateral + push * 1.35));
            r.speed *= 0.88;
            p.lateral = Math.max(minLat, Math.min(maxLat2, p.lateral - push * 1.25));
            p.speed = Math.max(18, p.speed * 0.62);
            p.stunTimer = 1.1;
            p.ramCooldown = 1.8;
            p.state = "evaded";
            this.emitSparks(p.mesh.position, 10, 7);
            if (absDist < 55) {
              this.audio.playBounce();
              if (this.policeCalloutCooldown <= 0) {
                this.callbacks.onCallout("VIATURA COLIDIU COM RIVAL!", "cyan");
                this.policeCalloutCooldown = 2.2;
              }
            }
            break;
          }
        }
      }
      if (this.pHeight < 1.5 && this.pInvuln <= 0 && p.ramCooldown <= 0 && p.stunTimer <= 0) {
        const absDl = Math.abs(this.pLateral - p.lateral);
        if (absDist < 2.45 && absDl < 0.95) {
          p.state = "evaded";
          p.ramCooldown = 2.2;
          this.triggerDirectCrash("VIATURA TE FECHOU!");
        } else if (absDist < 3.05 && absDl < 1.85) {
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
          this.callbacks.onCallout("INVESTIDA POLICIAL!", "warn");
        }
      }
    }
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
      fl.smokeTimer -= dt;
      if (fl.smokeTimer <= 0) {
        fl.smokeTimer = fl.y > 0.2 ? 0.055 : 0.09;
        const fs = this.track.sample(fl.s, this.tmpSample);
        const worldPos = fs.pos.clone().addScaledVector(fs.right, fl.lateral).addScaledVector(fs.up, fl.y);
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
          this.callbacks.onCallout("SINALIZADOR! -25% NITRO", "warn");
        }
      }
    }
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
        this.callbacks.onCallout("\xDALTIMA VOLTA!", "gold");
      } else {
        this.callbacks.onCallout(`VOLTA ${currentLap} / ${TOTAL_LAPS}`, "cyan");
      }
    }
    if (this.pS >= this.track.totalLength * TOTAL_LAPS) {
      this.screen = "gameover";
      this.audio.updateContinuous(dt, false, 0, false, false, 0);
      this.callbacks.onScreenChange("gameover");
      this.callbacks.onHudUpdate(this.getSnapshot());
      return;
    }
    const policeProx = Math.max(0, Math.min(1, 1 - nearestPoliceDist / 110));
    this.audio.updateContinuous(
      dt,
      true,
      Math.min(1, this.pSpeed / 76),
      this.pDrifting,
      this.pTurboActive,
      policeProx
    );
    this.syncVisuals(dt);
  }
  triggerDirectCrash(label = "COLIS\xC3O! REINICIANDO NA PISTA") {
    this.pLateral = CARRIAGEWAY_CENTER;
    this.pLatVel = 0;
    this.pHeight = 0;
    this.pVy = 0;
    this.pAirborne = false;
    this.pTurboActive = false;
    this.pNitroMode = "none";
    this.nitroBurstTimer = 0;
    this.pSpeed = 14;
    this.pInvuln = 1.6;
    this.pShake = 0.85;
    this.audio.playCrash();
    this.callbacks.onCrashFlash();
    this.callbacks.onCallout(label, "warn");
    this.emitSparks(this.playerRoot.position, 16, 9);
    if (navigator.vibrate) navigator.vibrate(45);
  }
  dropHelicopterFlare(playerWrappedS) {
    const slot = this.flares.find((f) => !f.active);
    if (!slot) return;
    slot.active = true;
    slot.s = this.track.wrapS(playerWrappedS + 68 + Math.random() * 22);
    const onRightSide = this.pLateral >= 0;
    const minL = onRightSide ? MEDIAN_HALF_WIDTH + 1.6 : -ROAD_HALF_WIDTH + 2.2;
    const maxL = onRightSide ? ROAD_HALF_WIDTH - 2.2 : -(MEDIAN_HALF_WIDTH + 1.6);
    slot.lateral = Math.max(minL, Math.min(maxL, this.pLateral + (Math.random() - 0.5) * 4.2));
    slot.y = 14;
    slot.vy = -4;
    slot.life = 9;
    slot.smokeTimer = 0;
    slot.mesh.visible = true;
  }
  signedTrackDelta(a, b) {
    let d = a - b;
    const half = this.track.totalLength * 0.5;
    if (d > half) d -= this.track.totalLength;
    if (d < -half) d += this.track.totalLength;
    return d;
  }
  sweepTrackBox(prevS, currS, prevLat, currLat, targetS, targetLat, halfS, halfLat) {
    const stepS = Math.max(0, currS - prevS);
    const dPrev = this.signedTrackDelta(targetS, this.track.wrapS(prevS));
    if (dPrev < -halfS || dPrev > stepS + halfS) return false;
    const t = stepS > 1e-4 ? Math.max(0, Math.min(1, dPrev / stepS)) : 0;
    const latAtT = prevLat + (currLat - prevLat) * t;
    if (Math.abs(latAtT - targetLat) <= halfLat) return true;
    const minLat = Math.min(prevLat, currLat) - halfLat;
    const maxLat = Math.max(prevLat, currLat) + halfLat;
    return targetLat >= minLat && targetLat <= maxLat && Math.abs(dPrev - t * stepS) <= halfS;
  }
  syncVisuals(dt) {
    const ps = this.track.sample(this.pS, this.tmpSample);
    this.playerRoot.position.copy(ps.pos).addScaledVector(ps.right, this.pLateral).addScaledVector(ps.up, this.pHeight);
    this.tmpNegRight.copy(ps.right).negate();
    this.tmpBasis.makeBasis(this.tmpNegRight, ps.up, ps.tangent);
    this.playerRoot.quaternion.setFromRotationMatrix(this.tmpBasis);
    const pGroundY = Math.abs(this.pLateral) > ROAD_HALF_WIDTH ? 0.11 : 0;
    const pAirOffset = Math.max(0, this.pHeight - pGroundY);
    const pShadowScale = 1 / (1 + pAirOffset * 0.25);
    this.playerBlobShadow.position.copy(ps.pos).addScaledVector(ps.right, this.pLateral).addScaledVector(ps.up, pGroundY + 0.035);
    this.playerBlobShadow.quaternion.copy(this.playerRoot.quaternion);
    this.playerBlobShadow.scale.set(1.65 * pShadowScale, 1, 2.85 * pShadowScale);
    if (this.playerBikeModel) {
      this.playerBikeModel.rotation.set(
        -this.pAirPitch,
        this.pDriftAngle,
        -this.pLean
      );
      this.playerBikeModel.visible = this.pInvuln <= 0 || Math.floor(this.elapsedTime * 16) % 2 === 0;
    }
    const wheelSpin = this.pSpeed * dt * 3.4;
    if (this.playerWheelF) this.playerWheelF.rotation.x += wheelSpin;
    if (this.playerWheelR) this.playerWheelR.rotation.x += wheelSpin;
    if (this.flameLeft && this.flameRight && this.flameOuterMat && this.flameInnerMat) {
      const showFlame = this.pTurboActive && this.pNitroMode !== "none";
      this.flameLeft.visible = showFlame;
      this.flameRight.visible = showFlame;
      if (showFlame) {
        const isBlue = this.pNitroMode === "blue";
        this.flameOuterMat.color.setHex(isBlue ? 26367 : 16720384);
        this.flameInnerMat.color.setHex(isBlue ? 8975615 : 16759603);
        const wScale = isBlue ? 1.32 : 1.05;
        const zPulse = isBlue ? 1.45 + Math.random() * 0.75 : 0.9 + Math.random() * 0.52;
        const secondaryMult = this.bikeId === "esportiva" ? 1 : 0.72;
        this.flameLeft.scale.set(wScale, wScale, zPulse);
        this.flameRight.scale.set(wScale * secondaryMult, wScale * secondaryMult, zPulse * secondaryMult);
      }
    }
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      const rs = this.track.sample(r.s, this.tmpSample);
      r.mesh.position.copy(rs.pos).addScaledVector(rs.right, r.lateral).addScaledVector(rs.up, r.height);
      this.tmpNegRight.copy(rs.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, rs.up, rs.tangent);
      r.mesh.quaternion.setFromRotationMatrix(this.tmpBasis);
      const rShadowScale = 1 / (1 + Math.max(0, r.height) * 0.25);
      r.blobShadow.position.copy(rs.pos).addScaledVector(rs.right, r.lateral).addScaledVector(rs.up, 0.035);
      r.blobShadow.quaternion.copy(r.mesh.quaternion);
      r.blobShadow.scale.set(1.65 * rShadowScale, 1, 2.85 * rShadowScale);
      r.mesh.rotateX(-r.airPitch);
      r.mesh.rotateZ(-r.lean);
      const rSpin = r.speed * dt * 2.8;
      if (r.wheelFront) r.wheelFront.rotation.x += rSpin;
      if (r.wheelRear) r.wheelRear.rotation.x += rSpin;
      r.marker.position.y = 2.35 + Math.sin(this.elapsedTime * 4.5 + i) * 0.14;
      r.marker.rotation.y = this.elapsedTime * 2.8 + i;
      const isBlueNitro = r.turboActive && r.nitroMode === "blue";
      const isRedNitro = r.turboActive && r.nitroMode === "red";
      const showBoostVfx = isBlueNitro || isRedNitro || r.boostVisualTimer > 0;
      r.flameLeft.visible = showBoostVfx;
      r.flameRight.visible = showBoostVfx;
      if (isBlueNitro) {
        r.flameOuterMat.color.setHex(30719);
        r.flameInnerMat.color.setHex(11598079);
        const wScale = 1.62;
        const zPulse = 1.85 + Math.random() * 0.85;
        r.flameLeft.scale.set(wScale, wScale, zPulse);
        r.flameRight.scale.set(wScale, wScale, zPulse);
        r.nitroTrailMesh.visible = true;
        r.nitroTrailMat.color.setHex(1627391);
        r.nitroTrailMat.opacity = 0.88;
        r.nitroTrailMesh.scale.set(1.45, 1.25, 1.9 + Math.random() * 0.35);
        r.trailMat.color.setHex(4778239);
        r.trailMat.opacity = 1;
        r.underglowMat.color.setHex(52479);
        r.underglowMat.opacity = r.airborne ? 0.35 : 0.92;
        if (dt > 0 && Math.random() < 0.45) {
          this.emitEnergyParticles(r.mesh.position, 1, "blue", 2.4);
        }
      } else if (isRedNitro) {
        r.flameOuterMat.color.setHex(16722432);
        r.flameInnerMat.color.setHex(16768324);
        const wScale = 1.28;
        const zPulse = 1.25 + Math.random() * 0.55;
        r.flameLeft.scale.set(wScale, wScale, zPulse);
        r.flameRight.scale.set(wScale, wScale, zPulse);
        r.nitroTrailMesh.visible = true;
        r.nitroTrailMat.color.setHex(16738842);
        r.nitroTrailMat.opacity = 0.72;
        r.nitroTrailMesh.scale.set(1.05, 1, 1.25 + Math.random() * 0.25);
        r.trailMat.color.setHex(16746530);
        r.trailMat.opacity = 0.96;
        r.underglowMat.color.setHex(r.character.colors.accentHex);
        r.underglowMat.opacity = r.airborne ? 0.25 : 0.82;
        if (dt > 0 && Math.random() < 0.24) {
          this.emitEnergyParticles(r.mesh.position, 1, "red", 2);
        }
      } else if (r.boostVisualTimer > 0) {
        r.flameOuterMat.color.setHex(16729088);
        r.flameInnerMat.color.setHex(16768358);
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
      if (SHOW_RIVAL_NITRO_DEBUG && r.debugLabelSprite) {
        const showDebug = this.screen === "playing";
        r.debugLabelSprite.visible = showDebug;
        if (showDebug) {
          const pct = Math.round(r.nitro);
          let dbgState = "READY";
          if (isBlueNitro) dbgState = "SUPER AZUL!";
          else if (isRedNitro) dbgState = "NITRO!";
          else if (r.inFarAheadBand) dbgState = "HOLD";
          else if (r.turboCooldown > 0) dbgState = "CD";
          this.drawRivalDebugLabel(r, pct, dbgState);
          r.debugLabelSprite.position.y = 3.25 + Math.sin(this.elapsedTime * 4.5 + i) * 0.1;
        }
      }
    }
    for (const t of this.traffic) {
      const ts = this.track.sample(t.s, this.tmpSample);
      t.mesh.position.copy(ts.pos).addScaledVector(ts.right, t.lateral);
      this.tmpNegRight.copy(ts.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, ts.up, ts.tangent);
      t.mesh.quaternion.setFromRotationMatrix(this.tmpBasis);
      if (t.speed < 0) t.mesh.rotateY(Math.PI);
    }
    const flash = Math.floor(this.elapsedTime * 11) % 2 === 0;
    const strobe = Math.floor(this.elapsedTime * 22) % 3 === 0;
    if (this.policeRedMat) this.policeRedMat.emissiveIntensity = flash ? 14 : 0.4;
    if (this.policeBlueMat) this.policeBlueMat.emissiveIntensity = flash ? 0.4 : 14;
    if (this.policeWhiteMat) this.policeWhiteMat.emissiveIntensity = strobe ? 11 : 0.6;
    if (this.policeBeaconMat) this.policeBeaconMat.color.setHex(flash ? 16719420 : 2001151);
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
      p.beacon.position.y = 2.75 + Math.sin(this.elapsedTime * 6) * 0.12;
      p.beacon.rotation.y = this.elapsedTime * 4;
    }
    if (this.heliGroup) {
      const hs = this.track.sample(this.pS + 34, this.tmpSample);
      const sway = Math.sin(this.elapsedTime * 1.1) * 7.5;
      this.heliGroup.position.copy(hs.pos).addScaledVector(hs.right, sway).addScaledVector(hs.up, 17.5 + Math.sin(this.elapsedTime * 2.1) * 1.2);
      this.tmpNegRight.copy(hs.right).negate();
      this.tmpBasis.makeBasis(this.tmpNegRight, hs.up, hs.tangent);
      this.heliGroup.quaternion.setFromRotationMatrix(this.tmpBasis);
      this.heliGroup.rotateX(0.14);
      if (this.heliMainRotor) this.heliMainRotor.rotation.y += dt * 26;
      if (this.heliTailRotor) this.heliTailRotor.rotation.x += dt * 32;
      if (this.heliSpotCone) {
        this.heliSpotCone.rotation.z = Math.sin(this.elapsedTime * 1.6) * 0.25;
      }
    }
    for (let i = 0; i < this.flares.length; i++) {
      const fl = this.flares[i];
      if (!fl.active) continue;
      const fs = this.track.sample(fl.s, this.tmpSample);
      fl.mesh.position.copy(fs.pos).addScaledVector(fs.right, fl.lateral).addScaledVector(fs.up, fl.y);
      const pulse = 0.88 + Math.sin(this.elapsedTime * 9 + i) * 0.22;
      fl.ring.scale.set(pulse, pulse, 1);
    }
    for (const sm of this.flareSmoke) {
      if (sm.life <= 0) continue;
      sm.life -= dt;
      if (sm.life <= 0) {
        sm.mesh.visible = false;
        continue;
      }
      const t = 1 - sm.life / sm.maxLife;
      sm.mesh.position.addScaledVector(sm.vel, dt);
      sm.vel.x *= Math.max(0, 1 - dt * 1.4);
      sm.vel.z *= Math.max(0, 1 - dt * 1.4);
      sm.vel.y = Math.max(0.6, sm.vel.y - dt * 1.1);
      const envelope = t < 0.25 ? 0.4 + t / 0.25 * 0.75 : 1.15 * (1 - (t - 0.25) / 0.75 * 0.78);
      sm.mesh.scale.setScalar(Math.max(0.12, envelope * sm.baseScale));
      const buckets = this.flareSmokeMats[sm.tone];
      const bucketIdx = Math.max(0, Math.min(buckets.length - 1, Math.floor((1 - t) * (1 - t) * buckets.length)));
      sm.mesh.material = buckets[bucketIdx];
    }
    for (const pk of this.pickups) {
      if (!pk.active) continue;
      const pks = this.track.sample(pk.s, this.tmpSample);
      pk.mesh.position.copy(pks.pos).addScaledVector(pks.right, pk.lateral).addScaledVector(pks.up, 0.45 + Math.sin(this.elapsedTime * 3.5 + pk.id) * 0.2);
      if (pk.pulseTimer > 0) {
        pk.pulseTimer = Math.max(0, pk.pulseTimer - dt);
        const pulseNorm = Math.sin(pk.pulseTimer / 0.42 * Math.PI);
        pk.mesh.scale.setScalar(1 + pulseNorm * 0.42);
        pk.mesh.rotation.y = this.elapsedTime * 2.4 + pk.id + pulseNorm * 2.2;
        if (pk.pulseHalo) {
          pk.pulseHalo.visible = pk.pulseTimer > 0;
          pk.pulseHalo.scale.setScalar(1 + pulseNorm * 0.55);
        }
      } else {
        pk.mesh.scale.setScalar(1);
        pk.mesh.rotation.y = this.elapsedTime * 2.4 + pk.id;
        if (pk.pulseHalo && pk.pulseHalo.visible) {
          pk.pulseHalo.visible = false;
        }
      }
    }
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
  getCameraPresetParams() {
    if (this.cameraMode === "distante") {
      return { back: 8.6, height: 3.9, lookAhead: 24, lookUp: 0.9, baseFov: 68 };
    }
    if (this.cameraMode === "baixa") {
      return { back: 4.3, height: 1.45, lookAhead: 20, lookUp: 1.05, baseFov: 72 };
    }
    return { back: 5.8, height: 2.45, lookAhead: 18, lookUp: 1.05, baseFov: 64 };
  }
  snapChaseCamera() {
    const ps = this.track.sample(this.pS, this.tmpSample);
    const cam = this.getCameraPresetParams();
    this.camera.fov = cam.baseFov;
    this.camera.updateProjectionMatrix();
    this.currentCamPos.copy(this.playerRoot.position).addScaledVector(ps.tangent, -cam.back).addScaledVector(ps.up, cam.height);
    this.currentCamLook.copy(this.playerRoot.position).addScaledVector(ps.tangent, cam.lookAhead).addScaledVector(ps.up, cam.lookUp);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamLook);
  }
  updateChaseCamera(dt) {
    const ps = this.track.sample(this.pS, this.tmpSample);
    const speedRatio = Math.min(1, this.pSpeed / 76);
    const cam = this.getCameraPresetParams();
    const nitroFov = this.pNitroMode === "blue" ? 16 : this.pNitroMode === "red" ? 10 : 0;
    const targetFov = cam.baseFov + speedRatio * 12 + nitroFov;
    const fovLerpRate = targetFov > this.camera.fov ? 7.5 : 4.5;
    const prevFov = this.camera.fov;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * fovLerpRate);
    if (Math.abs(this.camera.fov - prevFov) > 5e-3) {
      this.camera.updateProjectionMatrix();
    }
    const nitroBack = this.pNitroMode === "blue" ? 1.25 : this.pNitroMode === "red" ? 0.75 : 0;
    const backDist = cam.back + speedRatio * 1.1 + nitroBack;
    const heightOff = cam.height + (this.pAirborne ? 0.55 : 0);
    this.tmpCamPos.copy(this.playerRoot.position).addScaledVector(ps.tangent, -backDist).addScaledVector(ps.up, heightOff).addScaledVector(ps.right, -this.pLean * 0.85);
    this.tmpCamLook.copy(this.playerRoot.position).addScaledVector(ps.tangent, cam.lookAhead).addScaledVector(ps.up, cam.lookUp);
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
  updateTitleCamera(t) {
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
  getSnapshot() {
    const totalDist = this.track.totalLength * TOTAL_LAPS;
    const progressPct = Math.max(0, Math.min(100, Math.round(this.pS / totalDist * 100)));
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
        pitch: this.pAirPitch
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
        rubberBandMult: Math.round(r.rubberBandMult * 1e3) / 1e3,
        preferredLaneOffset: r.character.preferredLaneOffset
      }))
    };
  }
  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this.onResizeBound);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
    this.input.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
};

// src/main.ts
function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
async function bootstrap() {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }
  const canvas = document.getElementById("game-canvas");
  const hud = document.getElementById("hud");
  const touchControls = document.getElementById("touch-controls");
  const screenTitle = document.getElementById("screen-title");
  const screenPause = document.getElementById("screen-pause");
  const screenFinish = document.getElementById("screen-finish");
  const fxVignette = document.getElementById("fx-vignette");
  const btnStart = document.getElementById("btn-start");
  const btnResume = document.getElementById("btn-resume");
  const btnPauseRestart = document.getElementById("btn-pause-restart");
  const btnRestart = document.getElementById("btn-restart");
  const btnCameraCycle = document.getElementById("btn-camera-cycle");
  const btnMusicCycle = document.getElementById("btn-music-cycle");
  const btnMute = document.getElementById("btn-mute");
  const btnPause = document.getElementById("btn-pause");
  const hudPos = document.getElementById("hud-pos");
  const hudLap = document.getElementById("hud-lap");
  const hudPct = document.getElementById("hud-pct");
  const hudProgress = document.getElementById("hud-progress");
  const hudSpeed = document.getElementById("hud-speed");
  const hudNitroCard = document.getElementById("hud-nitro-card");
  const hudNitroLabel = document.getElementById("hud-nitro-label");
  const hudTurboPct = document.getElementById("hud-turbo-pct");
  const hudTurboFill = document.getElementById("hud-turbo-fill");
  const hudWantedCard = document.getElementById("hud-wanted-card");
  const hudWantedFill = document.getElementById("hud-wanted-fill");
  const hudWantedStars = Array.from(document.querySelectorAll("#hud-wanted-stars .wanted-star"));
  const hudCamLabel = document.getElementById("hud-cam-label");
  const hudMusicLabel = document.getElementById("hud-music-label");
  const calloutBanner = document.getElementById("callout-banner");
  const airHint = document.getElementById("air-hint");
  const countdownOverlay = document.getElementById("countdown-overlay");
  const countdownNum = document.getElementById("countdown-num");
  const controlsHint = document.getElementById("controls-hint");
  const riderListEl = document.getElementById("rider-list");
  const bikeListEl = document.getElementById("bike-list");
  const statSpeedLabel = document.getElementById("stat-speed-label");
  const statSpeedBar = document.getElementById("stat-speed-bar");
  const statHandlingLabel = document.getElementById("stat-handling-label");
  const statHandlingBar = document.getElementById("stat-handling-bar");
  const finishHeadline = document.getElementById("finish-headline");
  const finishSub = document.getElementById("finish-sub");
  const statTime = document.getElementById("stat-time");
  const statTopSpeed = document.getElementById("stat-topspeed");
  const statNearMiss = document.getElementById("stat-nearmiss");
  const isTouch = window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
  let selectedRider = "lucas";
  let selectedBike = "scooter";
  let selectedMobileMode = "botoes";
  try {
    const saved = localStorage.getItem("motofuga_mobile_ctrl");
    if (saved === "botoes" || saved === "giroscopio") {
      selectedMobileMode = saved;
    }
  } catch {
  }
  let calloutTimer = 0;
  const updateControlsHint = () => {
    if (isTouch) {
      if (selectedMobileMode === "giroscopio") {
        controlsHint.innerHTML = "<strong>INCLINE O CELULAR</strong> Virar &nbsp;\u2022&nbsp; <strong>FREIO / DRIFT</strong> Frear (reto) ou Drift (curva) &nbsp;\u2022&nbsp; <strong>NITRO</strong> Toque curto (25%) ou segure/2x (Tudo)";
      } else {
        controlsHint.innerHTML = "<strong>DESLIZE \u25C0 \u25B6</strong> Virar &nbsp;\u2022&nbsp; <strong>FREIO / DRIFT</strong> Frear (reto) ou Drift (curva) &nbsp;\u2022&nbsp; <strong>NITRO</strong> Toque curto (25%) ou segure/2x (Tudo)";
      }
    } else {
      controlsHint.innerHTML = "<strong>W/S ou \u2191/\u2193</strong> Acelerar / Frear / Ar &nbsp;\u2022&nbsp; <strong>A/D ou \u2190/\u2192</strong> Virar &nbsp;\u2022&nbsp; <strong>SHIFT</strong> Freio / Drift &nbsp;\u2022&nbsp; <strong>ESPA\xC7O</strong> Nitro (Toque 25% / Segure ou 2x Tudo) &nbsp;\u2022&nbsp; <strong>C</strong> C\xE2mera &nbsp;\u2022&nbsp; <strong>M</strong> M\xFAsica";
    }
  };
  const playableCharacters = CHARACTERS.filter((c) => c.playable);
  const updateStatsDisplay = () => {
    const r = playableCharacters.find((item) => item.id === selectedRider) ?? playableCharacters[0];
    const b = BIKES.find((item) => item.id === selectedBike) ?? BIKES[0];
    const speedBonus = Math.round((r.topSpeedMod - 1) * 30);
    const handlingBonus = Math.round((r.handlingMod - 1) * 25);
    const speedVal = Math.max(1, Math.min(10, b.baseSpeedStat + speedBonus));
    const handVal = Math.max(1, Math.min(10, b.baseHandlingStat + handlingBonus));
    statSpeedLabel.textContent = `${speedVal}/10`;
    statSpeedBar.style.width = `${speedVal * 10}%`;
    statHandlingLabel.textContent = `${handVal}/10`;
    statHandlingBar.style.width = `${handVal * 10}%`;
  };
  const updateGenreButtons = (genre) => {
    hudMusicLabel.textContent = GENRE_LABELS[genre];
    document.querySelectorAll(".genre-btn").forEach((b) => {
      b.classList.toggle("selected", b.dataset.genre === genre);
    });
  };
  const updateMobileControlButtons = (mode) => {
    selectedMobileMode = mode;
    document.querySelectorAll(".ctrl-btn").forEach((b) => {
      b.classList.toggle("selected", b.dataset.ctrl === mode);
    });
    touchControls.classList.toggle("gyro-mode", mode === "giroscopio");
    hud.classList.toggle("gyro-mode", mode === "giroscopio");
    updateControlsHint();
    try {
      localStorage.setItem("motofuga_mobile_ctrl", mode);
    } catch {
    }
  };
  const updateCameraLabel = (mode) => {
    hudCamLabel.textContent = CAMERA_LABELS[mode];
  };
  const game = new MotoFugaGame(canvas, {
    onReady: () => {
      btnStart.disabled = false;
      btnStart.textContent = "CORRER";
      btnStart.setAttribute("data-gate", "ready");
    },
    onScreenChange: (screen2) => {
      screenTitle.classList.toggle("hidden", screen2 !== "title");
      screenPause.classList.toggle("hidden", screen2 !== "paused");
      screenFinish.classList.toggle("hidden", screen2 !== "gameover");
      hud.classList.toggle("visible", screen2 === "playing" || screen2 === "paused");
      const showTouch = screen2 === "playing" && game.input.isCoarsePointer();
      const isGyro = game.input.getMobileControlMode() === "giroscopio";
      touchControls.classList.toggle("active", showTouch);
      hud.classList.toggle("touch-on", showTouch);
      touchControls.classList.toggle("gyro-mode", isGyro);
      hud.classList.toggle("gyro-mode", isGyro);
      if (screen2 === "gameover") {
        const snap = game.getSnapshot();
        finishHeadline.textContent = `${snap.position}\xBA LUGAR!`;
        finishSub.textContent = snap.position === 1 ? "Vit\xF3ria absoluta! Voc\xEA dominou a fuga costeira ao entardecer!" : snap.position <= 3 ? "P\xF3dio garantido! Use mais derrapagens e rampas para buscar o 1\xBA lugar." : "Os rivais escaparam desta vez. Colete mais nitros e corte o tr\xE2nsito!";
        statTime.textContent = formatTime(snap.raceTime);
        statTopSpeed.textContent = `${snap.topSpeedKmh} KM/H`;
        statNearMiss.textContent = String(snap.nearMisses);
      }
    },
    onHudUpdate: (snap) => {
      hudPos.textContent = `${snap.position}\xBA`;
      hudLap.textContent = `${snap.lap}/${snap.totalLaps}`;
      hudPct.textContent = `${snap.progressPct}%`;
      hudProgress.style.width = `${snap.progressPct}%`;
      hudSpeed.textContent = String(snap.speedKmh);
      hudTurboPct.textContent = `${snap.turbo}%`;
      hudTurboFill.style.width = `${snap.turbo}%`;
      const isRed = snap.nitroMode === "red";
      const isBlue = snap.nitroMode === "blue";
      const superReady = !snap.turboActive && snap.turbo > 50;
      hudNitroCard.classList.toggle("active-red", isRed);
      hudNitroCard.classList.toggle("active-blue", isBlue);
      hudNitroCard.classList.toggle("super-ready", superReady);
      hudTurboFill.classList.toggle("active-red", isRed);
      hudTurboFill.classList.toggle("active-blue", isBlue);
      hudTurboFill.classList.toggle("super-ready", superReady);
      hudNitroLabel.textContent = isBlue ? "SUPER NITRO" : isRed ? "NITRO ATIVO" : "NITRO";
      hudWantedFill.style.width = `${snap.wanted}%`;
      hudWantedCard.classList.toggle("chasing", snap.policeActive);
      for (let i = 0; i < hudWantedStars.length; i++) {
        hudWantedStars[i].classList.toggle("lit", i < snap.wantedLevel);
      }
      const showTouch = snap.screen === "playing" && game.input.isCoarsePointer();
      touchControls.classList.toggle("active", showTouch);
      hud.classList.toggle("touch-on", showTouch);
      airHint.classList.toggle("show", snap.airborne && !game.input.isCoarsePointer());
      if (window.game) {
        window.game.state = snap;
      }
    },
    onCallout: (text, style = "cyan") => {
      calloutBanner.textContent = text;
      calloutBanner.classList.remove("warn", "gold");
      if (style === "warn") calloutBanner.classList.add("warn");
      if (style === "gold") calloutBanner.classList.add("gold");
      calloutBanner.classList.add("show");
      window.clearTimeout(calloutTimer);
      calloutTimer = window.setTimeout(() => {
        calloutBanner.classList.remove("show");
      }, 1450);
    },
    onCrashFlash: () => {
      fxVignette.style.opacity = "1";
      window.setTimeout(() => {
        fxVignette.style.opacity = "0";
      }, 280);
    },
    onMusicChange: (genre) => {
      updateGenreButtons(genre);
    },
    onCameraChange: (mode) => {
      updateCameraLabel(mode);
    },
    onCountdown: (label, isGo) => {
      if (!label) {
        countdownOverlay.classList.remove("show", "go");
        return;
      }
      countdownNum.textContent = label;
      countdownOverlay.classList.toggle("go", Boolean(isGo));
      countdownOverlay.classList.add("show");
    }
  });
  const renderGarageCards = () => {
    riderListEl.innerHTML = "";
    for (const r of playableCharacters) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `choice-btn${r.id === selectedRider ? " selected" : ""}`;
      btn.dataset.rider = r.id;
      btn.innerHTML = `
        <span class="choice-avatar" style="background:rgba(255,255,255,0.08)">
          <img class="choice-icon" src="${r.iconUrl ?? ""}" alt="${r.name}" decoding="async">
        </span>
        <span class="choice-meta">
          <span class="choice-name">${r.name}</span>
          <span class="choice-sub">${r.tagline}</span>
        </span>
      `;
      btn.addEventListener("click", () => {
        selectedRider = r.id;
        game.setRider(r.id);
        riderListEl.querySelectorAll(".choice-btn").forEach((el) => {
          el.classList.toggle("selected", el.dataset.rider === r.id);
        });
        updateStatsDisplay();
      });
      riderListEl.appendChild(btn);
    }
    bikeListEl.innerHTML = "";
    for (const b of BIKES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `choice-btn${b.id === selectedBike ? " selected" : ""}`;
      btn.dataset.bike = b.id;
      btn.innerHTML = `
        <span class="choice-avatar" style="background:rgba(255,255,255,0.08)">
          <img class="choice-icon" src="${b.iconUrl}" alt="${b.name}" decoding="async">
        </span>
        <span class="choice-meta">
          <span class="choice-name">${b.name}</span>
          <span class="choice-sub">${b.subtitle}</span>
        </span>
      `;
      btn.addEventListener("click", () => {
        selectedBike = b.id;
        game.setBike(b.id);
        bikeListEl.querySelectorAll(".choice-btn").forEach((el) => {
          el.classList.toggle("selected", el.dataset.bike === b.id);
        });
        updateStatsDisplay();
      });
      bikeListEl.appendChild(btn);
    }
    updateStatsDisplay();
  };
  renderGarageCards();
  updateMobileControlButtons(selectedMobileMode);
  game.setMobileControlMode(selectedMobileMode);
  updateCameraLabel(game.getSnapshot().cameraMode);
  window.game = {
    state: game.getSnapshot(),
    sim: (seconds) => game.sim(seconds),
    pause: () => game.pause(),
    resume: () => game.resume(),
    startRace: () => game.startRace(),
    setMusicGenre: (g) => game.setMusicGenre(g),
    cycleCamera: () => game.cycleCamera(),
    setCameraMode: (m) => game.setCameraMode(m),
    setMobileControlMode: (m) => {
      updateMobileControlButtons(m);
      game.setMobileControlMode(m);
    },
    setRider: (id) => {
      selectedRider = id;
      game.setRider(id);
      renderGarageCards();
    },
    setBike: (id) => {
      selectedBike = id;
      game.setBike(id);
      renderGarageCards();
    }
  };
  btnStart.addEventListener("click", async () => {
    if (btnStart.disabled) return;
    if (selectedMobileMode === "giroscopio") {
      await game.input.requestGyroPermission();
    }
    game.startRace();
  });
  btnResume.addEventListener("click", () => game.resume());
  btnPauseRestart.addEventListener("click", () => game.startRace());
  btnRestart.addEventListener("click", () => game.startRace());
  btnPause.addEventListener("click", () => {
    if (game.getSnapshot().screen === "playing") game.pause();
    else if (game.getSnapshot().screen === "paused") game.resume();
  });
  btnCameraCycle.addEventListener("click", () => {
    game.cycleCamera();
  });
  btnMusicCycle.addEventListener("click", () => {
    game.audio.unlock();
    const g = game.audio.cycleGenre();
    updateGenreButtons(g);
  });
  btnMute.addEventListener("click", () => {
    game.audio.unlock();
    const muted = game.audio.toggleMute();
    btnMute.textContent = muted ? "MUDO" : "SOM";
  });
  document.querySelectorAll(".genre-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      game.audio.unlock();
      const g = btn.dataset.genre || "eletronica";
      game.setMusicGenre(g);
    });
  });
  document.querySelectorAll(".ctrl-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = btn.dataset.ctrl || "botoes";
      if (m === "giroscopio") {
        await game.input.requestGyroPermission();
      }
      updateMobileControlButtons(m);
      game.setMobileControlMode(m);
    });
  });
  await game.init();
}
bootstrap().catch((err) => {
  console.error("Erro ao iniciar Asfalto Quente: Moto Fuga:", err);
});
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vc3JjL2dhbWUudHMiLCAiLi4vc3JjL3RyYWNrLnRzIiwgIi4uLy4uL29wdC9waWxsb3dmb3J0L3dlYi1raXQvcGxhdGZvcm0udHMiLCAiLi4vLi4vb3B0L3BpbGxvd2ZvcnQvd2ViLWtpdC9hdWRpby50cyIsICIuLi9zcmMvYXVkaW8udHMiLCAiLi4vc3JjL2lucHV0LnRzIiwgIi4uL3NyYy9zaGFkZXJXYXJtdXAudHMiLCAiLi4vc3JjL3R5cGVzLnRzIiwgIi4uL3NyYy9tYWluLnRzIl0sCiAgInNvdXJjZXNDb250ZW50IjogWyJpbXBvcnQgKiBhcyBUSFJFRSBmcm9tICd0aHJlZSc7XG5pbXBvcnQgeyBHTFRGTG9hZGVyIH0gZnJvbSAndGhyZWUvYWRkb25zL2xvYWRlcnMvR0xURkxvYWRlci5qcyc7XG5pbXBvcnQgeyBFZmZlY3RDb21wb3NlciB9IGZyb20gJ3RocmVlL2FkZG9ucy9wb3N0cHJvY2Vzc2luZy9FZmZlY3RDb21wb3Nlci5qcyc7XG5pbXBvcnQgeyBSZW5kZXJQYXNzIH0gZnJvbSAndGhyZWUvYWRkb25zL3Bvc3Rwcm9jZXNzaW5nL1JlbmRlclBhc3MuanMnO1xuaW1wb3J0IHsgVW5yZWFsQmxvb21QYXNzIH0gZnJvbSAndGhyZWUvYWRkb25zL3Bvc3Rwcm9jZXNzaW5nL1VucmVhbEJsb29tUGFzcy5qcyc7XG5pbXBvcnQgeyBPdXRwdXRQYXNzIH0gZnJvbSAndGhyZWUvYWRkb25zL3Bvc3Rwcm9jZXNzaW5nL091dHB1dFBhc3MuanMnO1xuaW1wb3J0IHtcbiAgVHJhY2tTeXN0ZW0sXG4gIFJPQURfSEFMRl9XSURUSCxcbiAgTUVESUFOX0hBTEZfV0lEVEgsXG4gIFNJREVXQUxLX1dJRFRILFxuICBDQVJSSUFHRVdBWV9DRU5URVIsXG4gIFNVTlNFVF9GT0dfQ09MT1IsXG4gIFNVTlNFVF9GT0dfREVOU0lUWSxcbn0gZnJvbSAnLi90cmFjayc7XG5pbXBvcnQgeyBSYWNpbmdBdWRpbyB9IGZyb20gJy4vYXVkaW8nO1xuaW1wb3J0IHsgSW5wdXRNYW5hZ2VyIH0gZnJvbSAnLi9pbnB1dCc7XG5pbXBvcnQgeyB3YXJtdXBTaGFkZXJzIH0gZnJvbSAnLi9zaGFkZXJXYXJtdXAnO1xuaW1wb3J0IHtcbiAgQklLRVMsXG4gIENBTUVSQV9MQUJFTFMsXG4gIENIQVJBQ1RFUlMsXG4gIHR5cGUgQmlrZUlkLFxuICB0eXBlIENhbWVyYU1vZGUsXG4gIHR5cGUgQ2hhcmFjdGVyQ29uZmlnLFxuICB0eXBlIEZsYXJlSGF6YXJkLFxuICB0eXBlIEdhbWVTY3JlZW4sXG4gIHR5cGUgR2FtZVNuYXBzaG90LFxuICB0eXBlIE1vYmlsZUNvbnRyb2xNb2RlLFxuICB0eXBlIE11c2ljR2VucmUsXG4gIHR5cGUgTml0cm9Nb2RlLFxuICB0eXBlIFJpZGVySWQsXG4gIHR5cGUgU2lkZXdhbGtQcm9wLFxuICB0eXBlIFNpZGV3YWxrUHJvcEtpbmQsXG4gIHR5cGUgVHJhY2tTYW1wbGUsXG4gIHR5cGUgVHVyYm9QaWNrdXAsXG59IGZyb20gJy4vdHlwZXMnO1xuXG5jb25zdCBTSE9XX1JJVkFMX05JVFJPX0RFQlVHID0gdHJ1ZTtcblxudHlwZSBSaXZhbE5pdHJvRGVidWdTdGF0ZSA9ICdSRUFEWScgfCAnTklUUk8hJyB8ICdTVVBFUiBBWlVMIScgfCAnQ0QnIHwgJ0hPTEQnO1xuXG5pbnRlcmZhY2UgUml2YWxBZ2VudCB7XG4gIGNoYXJhY3RlcjogQ2hhcmFjdGVyQ29uZmlnO1xuICBzOiBudW1iZXI7XG4gIGxhdGVyYWw6IG51bWJlcjtcbiAgdGFyZ2V0TGF0ZXJhbDogbnVtYmVyO1xuICBoZWlnaHQ6IG51bWJlcjtcbiAgdnk6IG51bWJlcjtcbiAgYWlyYm9ybmU6IGJvb2xlYW47XG4gIGFpclBpdGNoOiBudW1iZXI7XG4gIHNwZWVkOiBudW1iZXI7XG4gIGxlYW46IG51bWJlcjtcbiAgbGFuZVRpbWVyOiBudW1iZXI7XG4gIGxpbmVQaGFzZTogbnVtYmVyO1xuICBvbmNvbWluZzogYm9vbGVhbjtcbiAgb25jb21pbmdUaW1lcjogbnVtYmVyO1xuICBydWJiZXJCYW5kTXVsdDogbnVtYmVyO1xuICBpbkZhckFoZWFkQmFuZDogYm9vbGVhbjtcbiAgbml0cm86IG51bWJlcjsgLy8gMC4uMTAwXG4gIHR1cmJvQWN0aXZlOiBib29sZWFuO1xuICBuaXRyb01vZGU6IE5pdHJvTW9kZTtcbiAgdHVyYm9UaW1lcjogbnVtYmVyO1xuICB0dXJib0Nvb2xkb3duOiBudW1iZXI7XG4gIGxhbmRpbmdCb29zdFRpbWVyOiBudW1iZXI7XG4gIGJvb3N0VmlzdWFsVGltZXI6IG51bWJlcjtcbiAgcmVjZW50RG9kZ2VUaW1lcjogbnVtYmVyO1xuICByZWNlbnRDdXJ2ZVRpbWVyOiBudW1iZXI7XG4gIHNlZWtpbmdUYXJnZXQ6ICdub25lJyB8ICdwaWNrdXAnIHwgJ3JhbXAnO1xuICBwaWNrdXBDb29sZG93bnM6IE1hcDxudW1iZXIsIG51bWJlcj47XG4gIHJhbXBDb29sZG93bnM6IE1hcDxudW1iZXIsIG51bWJlcj47XG4gIG1pc3Rha2VUaW1lcjogbnVtYmVyO1xuICBtZXNoOiBUSFJFRS5Hcm91cDtcbiAgd2hlZWxGcm9udDogVEhSRUUuT2JqZWN0M0QgfCBudWxsO1xuICB3aGVlbFJlYXI6IFRIUkVFLk9iamVjdDNEIHwgbnVsbDtcbiAgbWFya2VyOiBUSFJFRS5PYmplY3QzRDtcbiAgZmxhbWVMZWZ0OiBUSFJFRS5Hcm91cDtcbiAgZmxhbWVSaWdodDogVEhSRUUuR3JvdXA7XG4gIGZsYW1lT3V0ZXJNYXQ6IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsO1xuICBmbGFtZUlubmVyTWF0OiBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbDtcbiAgbml0cm9UcmFpbE1lc2g6IFRIUkVFLk1lc2g7XG4gIG5pdHJvVHJhaWxNYXQ6IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsO1xuICB0cmFpbE1hdDogVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWw7XG4gIHVuZGVyZ2xvd01hdDogVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWw7XG4gIGJsb2JTaGFkb3c6IFRIUkVFLk1lc2g7XG4gIGRlYnVnTGFiZWxTcHJpdGU6IFRIUkVFLlNwcml0ZSB8IG51bGw7XG4gIGRlYnVnTGFiZWxDYW52YXM6IEhUTUxDYW52YXNFbGVtZW50IHwgbnVsbDtcbiAgZGVidWdMYWJlbEN0eDogQ2FudmFzUmVuZGVyaW5nQ29udGV4dDJEIHwgbnVsbDtcbiAgZGVidWdMYWJlbFRleDogVEhSRUUuQ2FudmFzVGV4dHVyZSB8IG51bGw7XG4gIGRlYnVnTGFiZWxMYXN0S2V5OiBzdHJpbmc7XG59XG5cbmludGVyZmFjZSBUcmFmZmljQWdlbnQge1xuICBzOiBudW1iZXI7XG4gIGxhdGVyYWw6IG51bWJlcjtcbiAgc3BlZWQ6IG51bWJlcjsgLy8gcG9zaXRpdmUgPSBzYW1lIGRpciwgbmVnYXRpdmUgPSBvbmNvbWluZ1xuICBuZWFyTWlzc2VkOiBib29sZWFuO1xuICBtZXNoOiBUSFJFRS5Hcm91cDtcbn1cblxudHlwZSBQb2xpY2VTdGF0ZSA9ICdpbmFjdGl2ZScgfCAnY2hhc2luZycgfCAnYXR0YWNraW5nJyB8ICdldmFkZWQnO1xuXG5pbnRlcmZhY2UgUG9saWNlQWdlbnQge1xuICBzdGF0ZTogUG9saWNlU3RhdGU7XG4gIGFjdGl2ZTogYm9vbGVhbjtcbiAgczogbnVtYmVyO1xuICBsYXRlcmFsOiBudW1iZXI7XG4gIHNwZWVkOiBudW1iZXI7XG4gIGF0dGFja1NpZGU6IG51bWJlcjtcbiAgYXR0YWNrVGltZXI6IG51bWJlcjtcbiAgcmFtQ29vbGRvd246IG51bWJlcjtcbiAgc3R1blRpbWVyOiBudW1iZXI7XG4gIG1lc2g6IFRIUkVFLkdyb3VwO1xuICByZWRHbG93OiBUSFJFRS5NZXNoO1xuICBibHVlR2xvdzogVEhSRUUuTWVzaDtcbiAgcmVkSGFsbzogVEhSRUUuTWVzaDtcbiAgYmx1ZUhhbG86IFRIUkVFLk1lc2g7XG4gIGJlYWNvbjogVEhSRUUuT2JqZWN0M0Q7XG59XG5cbmludGVyZmFjZSBTcGFya1BhcnRpY2xlIHtcbiAgbWVzaDogVEhSRUUuTWVzaDtcbiAgdmVsOiBUSFJFRS5WZWN0b3IzO1xuICBsaWZlOiBudW1iZXI7XG4gIG1heExpZmU6IG51bWJlcjtcbn1cblxuaW50ZXJmYWNlIEVuZXJneVBhcnRpY2xlIHtcbiAgbWVzaDogVEhSRUUuTWVzaDtcbiAgdmVsOiBUSFJFRS5WZWN0b3IzO1xuICBsaWZlOiBudW1iZXI7XG4gIG1heExpZmU6IG51bWJlcjtcbn1cblxuaW50ZXJmYWNlIEZsYXJlU21va2VQdWZmIHtcbiAgbWVzaDogVEhSRUUuTWVzaDtcbiAgdG9uZTogMCB8IDE7XG4gIHZlbDogVEhSRUUuVmVjdG9yMztcbiAgbGlmZTogbnVtYmVyO1xuICBtYXhMaWZlOiBudW1iZXI7XG4gIGJhc2VTY2FsZTogbnVtYmVyO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIEh1ZENhbGxiYWNrcyB7XG4gIG9uSHVkVXBkYXRlOiAoc25hcDogR2FtZVNuYXBzaG90KSA9PiB2b2lkO1xuICBvbkNhbGxvdXQ6ICh0ZXh0OiBzdHJpbmcsIHN0eWxlPzogJ2N5YW4nIHwgJ2dvbGQnIHwgJ3dhcm4nKSA9PiB2b2lkO1xuICBvblNjcmVlbkNoYW5nZTogKHNjcmVlbjogR2FtZVNjcmVlbikgPT4gdm9pZDtcbiAgb25DcmFzaEZsYXNoOiAoKSA9PiB2b2lkO1xuICBvbk11c2ljQ2hhbmdlOiAoZ2VucmU6IE11c2ljR2VucmUpID0+IHZvaWQ7XG4gIG9uQ2FtZXJhQ2hhbmdlOiAobW9kZTogQ2FtZXJhTW9kZSkgPT4gdm9pZDtcbiAgb25Db3VudGRvd24/OiAobGFiZWw6IHN0cmluZyB8IG51bGwsIGlzR28/OiBib29sZWFuKSA9PiB2b2lkO1xuICBvblJlYWR5OiAoKSA9PiB2b2lkO1xufVxuXG5jb25zdCBUT1RBTF9MQVBTID0gMztcbmNvbnN0IEZJWEVEX0RUID0gMSAvIDYwO1xuY29uc3QgQ0FNRVJBX09SREVSOiBDYW1lcmFNb2RlW10gPSBbJ2Rpc3RhbnRlJywgJ3BhZHJhbycsICdiYWl4YSddO1xuY29uc3QgUExBWUVSX0JBU0VfTk9STUFMX1NQRUVEID0gNTQuNTtcbmNvbnN0IFBMQVlFUl9CQVNFX05PUk1BTF9BQ0NFTCA9IDIwLjA7XG5jb25zdCBQTEFZRVJfTEFVTkNIX1NQRUVEID0gMTQuMDtcblxuZXhwb3J0IGNsYXNzIE1vdG9GdWdhR2FtZSB7XG4gIHByaXZhdGUgY2FudmFzOiBIVE1MQ2FudmFzRWxlbWVudDtcbiAgcHJpdmF0ZSByZW5kZXJlcjogVEhSRUUuV2ViR0xSZW5kZXJlcjtcbiAgcHJpdmF0ZSBzY2VuZTogVEhSRUUuU2NlbmU7XG4gIHByaXZhdGUgY2FtZXJhOiBUSFJFRS5QZXJzcGVjdGl2ZUNhbWVyYTtcbiAgcHJpdmF0ZSBjb21wb3NlcjogRWZmZWN0Q29tcG9zZXI7XG4gIHByaXZhdGUgYmxvb21QYXNzOiBVbnJlYWxCbG9vbVBhc3M7XG4gIHByaXZhdGUgc3VuTGlnaHQ6IFRIUkVFLkRpcmVjdGlvbmFsTGlnaHQ7XG5cbiAgcHJpdmF0ZSB0cmFjayA9IG5ldyBUcmFja1N5c3RlbSgpO1xuICBwdWJsaWMgcmVhZG9ubHkgYXVkaW8gPSBuZXcgUmFjaW5nQXVkaW8oKTtcbiAgcHVibGljIHJlYWRvbmx5IGlucHV0OiBJbnB1dE1hbmFnZXI7XG4gIHByaXZhdGUgY2FsbGJhY2tzOiBIdWRDYWxsYmFja3M7XG5cbiAgcHJpdmF0ZSBzY3JlZW46IEdhbWVTY3JlZW4gPSAndGl0bGUnO1xuICBwcml2YXRlIHRpbWVyID0gbmV3IFRIUkVFLlRpbWVyKCk7XG4gIHByaXZhdGUgYWNjdW11bGF0b3IgPSAwO1xuICBwcml2YXRlIGVsYXBzZWRUaW1lID0gMDtcbiAgcHJpdmF0ZSByYWZJZCA9IDA7XG4gIHByaXZhdGUgZGlzcG9zZWQgPSBmYWxzZTtcblxuICAvLyBQbGF5ZXIgc2VsZWN0aW9uICYgY2FtZXJhIHByZWZlcmVuY2VzXG4gIHByaXZhdGUgcmlkZXJJZDogUmlkZXJJZCA9ICdsdWNhcyc7XG4gIHByaXZhdGUgYmlrZUlkOiBCaWtlSWQgPSAnc2Nvb3Rlcic7XG4gIHByaXZhdGUgY2FtZXJhTW9kZTogQ2FtZXJhTW9kZSA9ICdkaXN0YW50ZSc7XG4gIHByaXZhdGUgYmlrZVRlbXBsYXRlczogUGFydGlhbDxSZWNvcmQ8QmlrZUlkLCBUSFJFRS5Hcm91cD4+ID0ge307XG4gIHByaXZhdGUgcml2YWxUZW1wbGF0ZTogVEhSRUUuR3JvdXAgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSByaXZhbFJvc3RlclJpZGVySWQ6IFJpZGVySWQgfCBudWxsID0gbnVsbDtcblxuICAvLyBQbGF5ZXIgc3RhdGVcbiAgcHJpdmF0ZSBwUyA9IDEwO1xuICBwcml2YXRlIHBMYXRlcmFsID0gMTIuNjtcbiAgcHJpdmF0ZSBwTGF0VmVsID0gMDtcbiAgcHJpdmF0ZSBwSGVpZ2h0ID0gMDtcbiAgcHJpdmF0ZSBwVnkgPSAwO1xuICBwcml2YXRlIHBTcGVlZCA9IDA7XG4gIHByaXZhdGUgcExlYW4gPSAwO1xuICBwcml2YXRlIHBEcmlmdEFuZ2xlID0gMDtcbiAgcHJpdmF0ZSBwQWlyUGl0Y2ggPSAwO1xuICBwcml2YXRlIHBUdXJibyA9IDM1OyAvLyAwLi4xMDBcbiAgcHJpdmF0ZSBwVHVyYm9BY3RpdmUgPSBmYWxzZTtcbiAgcHJpdmF0ZSBwTml0cm9Nb2RlOiBOaXRyb01vZGUgPSAnbm9uZSc7XG4gIHByaXZhdGUgbml0cm9CdG5XYXNEb3duID0gZmFsc2U7XG4gIHByaXZhdGUgbml0cm9Ib2xkVGltZSA9IDA7XG4gIHByaXZhdGUgbml0cm9MYXN0VGFwVGltZSA9IC0xMDtcbiAgcHJpdmF0ZSBuaXRyb1ByZVRhcEFtb3VudCA9IDA7XG4gIHByaXZhdGUgbml0cm9Mb25nVHJpZ2dlcmVkID0gZmFsc2U7XG4gIHByaXZhdGUgbml0cm9CdXJzdFRpbWVyID0gMDtcbiAgcHJpdmF0ZSBwV2FudGVkID0gMDsgLy8gMC4uMTAwXG4gIHByaXZhdGUgcFdhbnRlZERlY2F5RGVsYXkgPSAwO1xuICBwcml2YXRlIHBvbGljZVNwYXduVGltZXIgPSAxMjtcbiAgcHJpdmF0ZSBwb2xpY2VDYWxsb3V0Q29vbGRvd24gPSAwO1xuICBwcml2YXRlIHBEcmlmdGluZyA9IGZhbHNlO1xuICBwcml2YXRlIHBBaXJib3JuZSA9IGZhbHNlO1xuICBwcml2YXRlIHBJbnZ1bG4gPSAwO1xuICBwcml2YXRlIHBCb3VuY2VDb29sZG93biA9IDA7XG4gIHByaXZhdGUgcFByb3BDYWxsb3V0Q29vbGRvd24gPSAwO1xuICBwcml2YXRlIHBTaGFrZSA9IDA7XG4gIHByaXZhdGUgcFNjb3JlID0gMDtcbiAgcHJpdmF0ZSBwUmFjZVRpbWUgPSAwO1xuICBwcml2YXRlIHBUb3BTcGVlZEttaCA9IDA7XG4gIHByaXZhdGUgcE5lYXJNaXNzZXMgPSAwO1xuICBwcml2YXRlIHBMYXN0TGFwQW5ub3VuY2VkID0gMTtcbiAgcHJpdmF0ZSBwUG9zID0gMTtcblxuICAvLyBTdGFydGluZyBncmlkIGNvdW50ZG93biBzdGF0ZVxuICBwcml2YXRlIGNvdW50ZG93blRpbWVyID0gMDtcbiAgcHJpdmF0ZSBsYXN0Q291bnRkb3duU3RhZ2UgPSAnJztcbiAgcHJpdmF0ZSBnb0Jhbm5lclRpbWVyID0gMDtcblxuICAvLyBQbGF5ZXIgdmlzdWFsc1xuICBwcml2YXRlIHBsYXllclJvb3QgPSBuZXcgVEhSRUUuR3JvdXAoKTtcbiAgcHJpdmF0ZSBwbGF5ZXJCbG9iU2hhZG93OiBUSFJFRS5NZXNoO1xuICBwcml2YXRlIHBsYXllckJpa2VNb2RlbDogVEhSRUUuR3JvdXAgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBwbGF5ZXJXaGVlbEY6IFRIUkVFLk9iamVjdDNEIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgcGxheWVyV2hlZWxSOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGZsYW1lTGVmdDogVEhSRUUuR3JvdXAgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBmbGFtZVJpZ2h0OiBUSFJFRS5Hcm91cCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGZsYW1lT3V0ZXJNYXQ6IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgZmxhbWVJbm5lck1hdDogVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwgfCBudWxsID0gbnVsbDtcblxuICAvLyBTaGFyZWQgbGlnaHR3ZWlnaHQgZ2VvbWV0cmllcyAmIGVtaXNzaXZlL3NoYWRvdyBtYXRlcmlhbHMgKHplcm8gcGVyLWluc3RhbmNlIGR1cGxpY2F0aW9uKVxuICBwcml2YXRlIGJsb2JTaGFkb3dUZXg6IFRIUkVFLkNhbnZhc1RleHR1cmU7XG4gIHByaXZhdGUgYmxvYlNoYWRvd0dlbzogVEhSRUUuUGxhbmVHZW9tZXRyeTtcbiAgcHJpdmF0ZSBibG9iU2hhZG93TWF0OiBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbDtcbiAgcHJpdmF0ZSBzaGFyZWRIZWFkbGlnaHRNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIHNoYXJlZFRhaWxsaWdodE1hdDogVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gIHByaXZhdGUgc2hhcmVkVGFpbGxpZ2h0QW1iZXJNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIHBsYXllckZsYW1lT3V0ZXJHZW86IFRIUkVFLkNvbmVHZW9tZXRyeTtcbiAgcHJpdmF0ZSBwbGF5ZXJGbGFtZUlubmVyR2VvOiBUSFJFRS5Db25lR2VvbWV0cnk7XG4gIHByaXZhdGUgcml2YWxVbmRlcmdsb3dHZW86IFRIUkVFLkNpcmNsZUdlb21ldHJ5O1xuICBwcml2YXRlIHJpdmFsVHJhaWxHZW86IFRIUkVFLkJveEdlb21ldHJ5O1xuICBwcml2YXRlIHJpdmFsTml0cm9UcmFpbEdlbzogVEhSRUUuQm94R2VvbWV0cnk7XG4gIHByaXZhdGUgcml2YWxNYXJrZXJDb25lR2VvOiBUSFJFRS5Db25lR2VvbWV0cnk7XG4gIHByaXZhdGUgcml2YWxNYXJrZXJSaW5nR2VvOiBUSFJFRS5SaW5nR2VvbWV0cnk7XG4gIHByaXZhdGUgcml2YWxGbGFtZU91dGVyR2VvOiBUSFJFRS5Db25lR2VvbWV0cnk7XG4gIHByaXZhdGUgcml2YWxGbGFtZUlubmVyR2VvOiBUSFJFRS5Db25lR2VvbWV0cnk7XG4gIHByaXZhdGUgcG9saWNlUmVkTWF0OiBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIHBvbGljZUJsdWVNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgcG9saWNlV2hpdGVNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgcG9saWNlQmVhY29uTWF0OiBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGZsYXJlU21va2VNYXRzOiBbVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWxbXSwgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWxbXV0gPSBbW10sIFtdXTtcblxuICAvLyBBSSAmIFdvcmxkIGVudGl0aWVzXG4gIHByaXZhdGUgcml2YWxzOiBSaXZhbEFnZW50W10gPSBbXTtcbiAgcHJpdmF0ZSB0cmFmZmljOiBUcmFmZmljQWdlbnRbXSA9IFtdO1xuICBwcml2YXRlIHBvbGljZTogUG9saWNlQWdlbnRbXSA9IFtdO1xuICBwcml2YXRlIHBpY2t1cHM6IFR1cmJvUGlja3VwW10gPSBbXTtcbiAgcHJpdmF0ZSBmbGFyZXM6IEZsYXJlSGF6YXJkW10gPSBbXTtcbiAgcHJpdmF0ZSBmbGFyZVNtb2tlOiBGbGFyZVNtb2tlUHVmZltdID0gW107XG4gIHByaXZhdGUgc2lkZXdhbGtQcm9wczogU2lkZXdhbGtQcm9wW10gPSBbXTtcbiAgcHJpdmF0ZSBzcGFya3M6IFNwYXJrUGFydGljbGVbXSA9IFtdO1xuICBwcml2YXRlIGVuZXJneVBhcnRpY2xlczogRW5lcmd5UGFydGljbGVbXSA9IFtdO1xuICBwcml2YXRlIGVuZXJneU1hdEN5YW46IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgZW5lcmd5TWF0UmVkOiBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGVuZXJneU1hdEJsdWU6IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsIHwgbnVsbCA9IG51bGw7XG5cbiAgLy8gSGVsaWNvcHRlclxuICBwcml2YXRlIGhlbGlHcm91cDogVEhSRUUuR3JvdXAgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBoZWxpTWFpblJvdG9yOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGhlbGlUYWlsUm90b3I6IFRIUkVFLk9iamVjdDNEIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgaGVsaVNwb3RDb25lOiBUSFJFRS5NZXNoIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgaGVsaUZsYXJlVGltZXIgPSAzLjI7XG5cbiAgLy8gUmV1c2FibGUgbWF0aCB0ZW1wb3JhcmllcyAoemVybyBwZXItZnJhbWUgR0MpXG4gIHByaXZhdGUgdG1wU2FtcGxlOiBUcmFja1NhbXBsZSA9IHtcbiAgICBwb3M6IG5ldyBUSFJFRS5WZWN0b3IzKCksXG4gICAgdGFuZ2VudDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICByaWdodDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICB1cDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICBjdXJ2YXR1cmU6IDAsXG4gICAgc2xvcGVBbmdsZTogMCxcbiAgfTtcbiAgcHJpdmF0ZSB0bXBCYXNpcyA9IG5ldyBUSFJFRS5NYXRyaXg0KCk7XG4gIHByaXZhdGUgdG1wQ2FtUG9zID0gbmV3IFRIUkVFLlZlY3RvcjMoKTtcbiAgcHJpdmF0ZSB0bXBDYW1Mb29rID0gbmV3IFRIUkVFLlZlY3RvcjMoKTtcbiAgcHJpdmF0ZSB0bXBWZWMgPSBuZXcgVEhSRUUuVmVjdG9yMygpO1xuICBwcml2YXRlIHRtcE5lZ1JpZ2h0ID0gbmV3IFRIUkVFLlZlY3RvcjMoKTtcbiAgcHJpdmF0ZSBjdXJyZW50Q2FtUG9zID0gbmV3IFRIUkVFLlZlY3RvcjMoMCwgNCwgLTEwKTtcbiAgcHJpdmF0ZSBjdXJyZW50Q2FtTG9vayA9IG5ldyBUSFJFRS5WZWN0b3IzKDAsIDEuNSwgMjApO1xuXG4gIHByaXZhdGUgaHVkRW1pdFRpbWVyID0gMDtcblxuICBjb25zdHJ1Y3RvcihjYW52YXM6IEhUTUxDYW52YXNFbGVtZW50LCBjYWxsYmFja3M6IEh1ZENhbGxiYWNrcykge1xuICAgIHRoaXMuY2FudmFzID0gY2FudmFzO1xuICAgIHRoaXMuY2FsbGJhY2tzID0gY2FsbGJhY2tzO1xuXG4gICAgdGhpcy5yZW5kZXJlciA9IG5ldyBUSFJFRS5XZWJHTFJlbmRlcmVyKHtcbiAgICAgIGNhbnZhcyxcbiAgICAgIGFudGlhbGlhczogdHJ1ZSxcbiAgICAgIHBvd2VyUHJlZmVyZW5jZTogJ2hpZ2gtcGVyZm9ybWFuY2UnLFxuICAgIH0pO1xuICAgIC8vIE1vYmlsZSBvcHRpbWl6YXRpb246IGNhcCBwaXhlbCByYXRpbyB0byAxLjUgYWNyb3NzIGFsbCBkZXZpY2VzXG4gICAgdGhpcy5yZW5kZXJlci5zZXRQaXhlbFJhdGlvKE1hdGgubWluKHdpbmRvdy5kZXZpY2VQaXhlbFJhdGlvIHx8IDEsIDEuNSkpO1xuICAgIHRoaXMucmVuZGVyZXIub3V0cHV0Q29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuICAgIHRoaXMucmVuZGVyZXIudG9uZU1hcHBpbmcgPSBUSFJFRS5BQ0VTRmlsbWljVG9uZU1hcHBpbmc7XG4gICAgdGhpcy5yZW5kZXJlci50b25lTWFwcGluZ0V4cG9zdXJlID0gMC45ODtcbiAgICAvLyBMaWdodHdlaWdodCBsaWdodGluZzogZGlzYWJsZSBoZWF2eSByZWFsLXRpbWUgc2hhZG93IG1hcCBwYXNzZXMgaW4gZmF2b3Igb2Ygc29mdCBhc3BoYWx0IGJsb2Igc2hhZG93c1xuICAgIHRoaXMucmVuZGVyZXIuc2hhZG93TWFwLmVuYWJsZWQgPSBmYWxzZTtcblxuICAgIHRoaXMuc2NlbmUgPSBuZXcgVEhSRUUuU2NlbmUoKTtcbiAgICAvLyBFeHBvbmVudGlhbCBzdW5zZXQgaG9yaXpvbiBmb2cgaGFybW9uaXplZCB3aXRoIHRoZSB3YXJtIGdvbGRlbi1jb3JhbCBob3Jpem9uXG4gICAgdGhpcy5zY2VuZS5mb2cgPSBuZXcgVEhSRUUuRm9nRXhwMihTVU5TRVRfRk9HX0NPTE9SLCBTVU5TRVRfRk9HX0RFTlNJVFkpO1xuXG4gICAgdGhpcy5jYW1lcmEgPSBuZXcgVEhSRUUuUGVyc3BlY3RpdmVDYW1lcmEoNjQsIHdpbmRvdy5pbm5lcldpZHRoIC8gTWF0aC5tYXgoMSwgd2luZG93LmlubmVySGVpZ2h0KSwgMC4yNSwgMjAwMCk7XG5cbiAgICAvLyBQb3N0LXByb2Nlc3NpbmcgKGhhbGYtcmVzIHN1YnRsZSBibG9vbSBmb3IgbmVvbiwgZW1pc3NpdmUgbGlnaHRzICYgc3Vuc2V0IGdsb3cpXG4gICAgdGhpcy5jb21wb3NlciA9IG5ldyBFZmZlY3RDb21wb3Nlcih0aGlzLnJlbmRlcmVyKTtcbiAgICB0aGlzLmNvbXBvc2VyLmFkZFBhc3MobmV3IFJlbmRlclBhc3ModGhpcy5zY2VuZSwgdGhpcy5jYW1lcmEpKTtcbiAgICB0aGlzLmJsb29tUGFzcyA9IG5ldyBVbnJlYWxCbG9vbVBhc3MoXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMihNYXRoLmZsb29yKHdpbmRvdy5pbm5lcldpZHRoICogMC41KSwgTWF0aC5mbG9vcih3aW5kb3cuaW5uZXJIZWlnaHQgKiAwLjUpKSxcbiAgICAgIDAuMjYsXG4gICAgICAwLjQsXG4gICAgICAwLjkyXG4gICAgKTtcbiAgICB0aGlzLmNvbXBvc2VyLmFkZFBhc3ModGhpcy5ibG9vbVBhc3MpO1xuICAgIHRoaXMuY29tcG9zZXIuYWRkUGFzcyhuZXcgT3V0cHV0UGFzcygpKTtcblxuICAgIC8vIExpZ2h0d2VpZ2h0IHN1bnNldCBsaWdodGluZzogd2FybSB0cm9waWNhbCBza3kvZ3JvdW5kIGhlbWlzcGhlcmUgKyBub24tc2hhZG93LWNhc3RpbmcgZGlyZWN0aW9uYWwgc3VuXG4gICAgY29uc3QgaGVtaSA9IG5ldyBUSFJFRS5IZW1pc3BoZXJlTGlnaHQoMHhmZmI4OGMsIDB4M2EyNDU4LCAxLjkyKTtcbiAgICB0aGlzLnNjZW5lLmFkZChoZW1pKTtcblxuICAgIHRoaXMuc3VuTGlnaHQgPSBuZXcgVEhSRUUuRGlyZWN0aW9uYWxMaWdodCgweGZmYWU2NiwgMy4wNSk7XG4gICAgdGhpcy5zdW5MaWdodC5jYXN0U2hhZG93ID0gZmFsc2U7XG4gICAgdGhpcy5zY2VuZS5hZGQodGhpcy5zdW5MaWdodCk7XG4gICAgdGhpcy5zY2VuZS5hZGQodGhpcy5zdW5MaWdodC50YXJnZXQpO1xuXG4gICAgLy8gU2hhcmVkIHNvZnQgY2lyY3VsYXIgYmxvYiBzaGFkb3cgdGV4dHVyZSwgZ2VvbWV0cnkgJiBtYXRlcmlhbFxuICAgIHRoaXMuYmxvYlNoYWRvd1RleCA9IHRoaXMuY3JlYXRlQmxvYlNoYWRvd1RleHR1cmUoKTtcbiAgICB0aGlzLmJsb2JTaGFkb3dHZW8gPSBuZXcgVEhSRUUuUGxhbmVHZW9tZXRyeSgxLCAxKTtcbiAgICB0aGlzLmJsb2JTaGFkb3dHZW8ucm90YXRlWCgtTWF0aC5QSSAvIDIpO1xuICAgIHRoaXMuYmxvYlNoYWRvd01hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBtYXA6IHRoaXMuYmxvYlNoYWRvd1RleCxcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgICBwb2x5Z29uT2Zmc2V0OiB0cnVlLFxuICAgICAgcG9seWdvbk9mZnNldEZhY3RvcjogLTIsXG4gICAgICBwb2x5Z29uT2Zmc2V0VW5pdHM6IC0yLFxuICAgIH0pO1xuICAgIHRoaXMucGxheWVyQmxvYlNoYWRvdyA9IG5ldyBUSFJFRS5NZXNoKHRoaXMuYmxvYlNoYWRvd0dlbywgdGhpcy5ibG9iU2hhZG93TWF0KTtcbiAgICB0aGlzLnBsYXllckJsb2JTaGFkb3cuc2NhbGUuc2V0KDEuNjUsIDEsIDIuODUpO1xuXG4gICAgLy8gU2hhcmVkIGVtaXNzaXZlIHZlaGljbGUgbGlnaHQgbWF0ZXJpYWxzIChoZWFkbGlnaHRzICYgdGFpbGxpZ2h0cyB3aXRob3V0IGR5bmFtaWMgUG9pbnRMaWdodHMvU3BvdExpZ2h0cylcbiAgICB0aGlzLnNoYXJlZEhlYWRsaWdodE1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhmZmY4ZTYsXG4gICAgICBlbWlzc2l2ZTogMHhmZmYwYzIsXG4gICAgICBlbWlzc2l2ZUludGVuc2l0eTogMy4yLFxuICAgICAgcm91Z2huZXNzOiAwLjE1LFxuICAgICAgbWV0YWxuZXNzOiAwLjEsXG4gICAgfSk7XG4gICAgdGhpcy5zaGFyZWRUYWlsbGlnaHRNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmYyMjMzLFxuICAgICAgZW1pc3NpdmU6IDB4ZmYxMTIyLFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDMuNCxcbiAgICAgIHJvdWdobmVzczogMC4yLFxuICAgICAgbWV0YWxuZXNzOiAwLjEsXG4gICAgfSk7XG4gICAgdGhpcy5zaGFyZWRUYWlsbGlnaHRBbWJlck1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhmZjk5MTEsXG4gICAgICBlbWlzc2l2ZTogMHhmZjc3MDAsXG4gICAgICBlbWlzc2l2ZUludGVuc2l0eTogMi4yLFxuICAgICAgcm91Z2huZXNzOiAwLjIsXG4gICAgICBtZXRhbG5lc3M6IDAuMSxcbiAgICB9KTtcblxuICAgIC8vIFNoYXJlZCBwbGF5ZXIgJiByaXZhbCBWRlggZ2VvbWV0cmllcyAocmV1c2VkIGFjcm9zcyBiaWtlL3JpZGVyIHN3YXBzKVxuICAgIHRoaXMucGxheWVyRmxhbWVPdXRlckdlbyA9IG5ldyBUSFJFRS5Db25lR2VvbWV0cnkoMC4xNSwgMS4zNSwgMTApO1xuICAgIHRoaXMucGxheWVyRmxhbWVPdXRlckdlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG4gICAgdGhpcy5wbGF5ZXJGbGFtZU91dGVyR2VvLnRyYW5zbGF0ZSgwLCAwLCAtMC41NSk7XG5cbiAgICB0aGlzLnBsYXllckZsYW1lSW5uZXJHZW8gPSBuZXcgVEhSRUUuQ29uZUdlb21ldHJ5KDAuMDgsIDAuODUsIDgpO1xuICAgIHRoaXMucGxheWVyRmxhbWVJbm5lckdlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG4gICAgdGhpcy5wbGF5ZXJGbGFtZUlubmVyR2VvLnRyYW5zbGF0ZSgwLCAwLCAtMC4zNCk7XG5cbiAgICB0aGlzLmZsYW1lT3V0ZXJNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmYyMjAwLFxuICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICBvcGFjaXR5OiAwLjksXG4gICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuICAgIHRoaXMuZmxhbWVJbm5lck1hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhmZmJiMzMsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuOTYsXG4gICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuXG4gICAgdGhpcy5yaXZhbFVuZGVyZ2xvd0dlbyA9IG5ldyBUSFJFRS5DaXJjbGVHZW9tZXRyeSgxLjE4LCAxOCk7XG4gICAgdGhpcy5yaXZhbFVuZGVyZ2xvd0dlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG4gICAgdGhpcy5yaXZhbFRyYWlsR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDAuMDgsIDAuMDgsIDIuMik7XG4gICAgdGhpcy5yaXZhbE5pdHJvVHJhaWxHZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkoMC4zNiwgMC4xNCwgMy4wKTtcbiAgICB0aGlzLnJpdmFsTml0cm9UcmFpbEdlby50cmFuc2xhdGUoMCwgMCwgLTEuNSk7XG4gICAgdGhpcy5yaXZhbE1hcmtlckNvbmVHZW8gPSBuZXcgVEhSRUUuQ29uZUdlb21ldHJ5KDAuMjgsIDAuNTIsIDQpO1xuICAgIHRoaXMucml2YWxNYXJrZXJDb25lR2VvLnJvdGF0ZVgoTWF0aC5QSSk7XG4gICAgdGhpcy5yaXZhbE1hcmtlclJpbmdHZW8gPSBuZXcgVEhSRUUuUmluZ0dlb21ldHJ5KDAuMjQsIDAuMzYsIDE2KTtcbiAgICB0aGlzLnJpdmFsTWFya2VyUmluZ0dlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG4gICAgdGhpcy5yaXZhbEZsYW1lT3V0ZXJHZW8gPSBuZXcgVEhSRUUuQ29uZUdlb21ldHJ5KDAuMTgsIDEuNTUsIDEwKTtcbiAgICB0aGlzLnJpdmFsRmxhbWVPdXRlckdlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG4gICAgdGhpcy5yaXZhbEZsYW1lT3V0ZXJHZW8udHJhbnNsYXRlKDAsIDAsIC0wLjY0KTtcbiAgICB0aGlzLnJpdmFsRmxhbWVJbm5lckdlbyA9IG5ldyBUSFJFRS5Db25lR2VvbWV0cnkoMC4xMCwgMS4wLCA4KTtcbiAgICB0aGlzLnJpdmFsRmxhbWVJbm5lckdlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG4gICAgdGhpcy5yaXZhbEZsYW1lSW5uZXJHZW8udHJhbnNsYXRlKDAsIDAsIC0wLjQwKTtcblxuICAgIHRoaXMuaW5wdXQgPSBuZXcgSW5wdXRNYW5hZ2VyKHtcbiAgICAgIG9uQ3ljbGVNdXNpYzogKCkgPT4ge1xuICAgICAgICB0aGlzLmF1ZGlvLnVubG9jaygpO1xuICAgICAgICBjb25zdCBnID0gdGhpcy5hdWRpby5jeWNsZUdlbnJlKCk7XG4gICAgICAgIHRoaXMuY2FsbGJhY2tzLm9uTXVzaWNDaGFuZ2UoZyk7XG4gICAgICAgIHRoaXMuY2FsbGJhY2tzLm9uQ2FsbG91dChgUlx1MDBDMURJTzogJHtnID09PSAnZWxldHJvbmljYScgPyAnRUxFVFJcdTAwRDROSUNBJyA6IGcgPT09ICdyb2NrJyA/ICdST0NLJyA6ICdISVAtSE9QJ31gLCAnY3lhbicpO1xuICAgICAgfSxcbiAgICAgIG9uQ3ljbGVDYW1lcmE6ICgpID0+IHtcbiAgICAgICAgaWYgKHRoaXMuc2NyZWVuID09PSAncGxheWluZycpIHtcbiAgICAgICAgICB0aGlzLmN5Y2xlQ2FtZXJhKCk7XG4gICAgICAgIH1cbiAgICAgIH0sXG4gICAgICBvblRvZ2dsZVBhdXNlOiAoKSA9PiB7XG4gICAgICAgIGlmICh0aGlzLnNjcmVlbiA9PT0gJ3BsYXlpbmcnKSB0aGlzLnBhdXNlKCk7XG4gICAgICAgIGVsc2UgaWYgKHRoaXMuc2NyZWVuID09PSAncGF1c2VkJykgdGhpcy5yZXN1bWUoKTtcbiAgICAgIH0sXG4gICAgICBvbkFueUdlc3R1cmU6ICgpID0+IHtcbiAgICAgICAgdGhpcy5hdWRpby51bmxvY2soKTtcbiAgICAgIH0sXG4gICAgfSk7XG5cbiAgICB0aGlzLmhhbmRsZVJlc2l6ZSgpO1xuICAgIHdpbmRvdy5hZGRFdmVudExpc3RlbmVyKCdyZXNpemUnLCB0aGlzLm9uUmVzaXplQm91bmQpO1xuICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCd3ZWJnbGNvbnRleHRsb3N0JywgdGhpcy5vbkNvbnRleHRMb3N0Qm91bmQsIGZhbHNlKTtcbiAgfVxuXG4gIHByaXZhdGUgY3JlYXRlQmxvYlNoYWRvd1RleHR1cmUoKTogVEhSRUUuQ2FudmFzVGV4dHVyZSB7XG4gICAgY29uc3Qgc2l6ZSA9IDEyODtcbiAgICBjb25zdCBjYW52YXMgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdjYW52YXMnKTtcbiAgICBjYW52YXMud2lkdGggPSBzaXplO1xuICAgIGNhbnZhcy5oZWlnaHQgPSBzaXplO1xuICAgIGNvbnN0IGN0eCA9IGNhbnZhcy5nZXRDb250ZXh0KCcyZCcpITtcbiAgICBjb25zdCBoYWxmID0gc2l6ZSAqIDAuNTtcbiAgICBjb25zdCBncmFkID0gY3R4LmNyZWF0ZVJhZGlhbEdyYWRpZW50KGhhbGYsIGhhbGYsIHNpemUgKiAwLjA2LCBoYWxmLCBoYWxmLCBoYWxmKTtcbiAgICBncmFkLmFkZENvbG9yU3RvcCgwLjAsICdyZ2JhKDgsIDUsIDE2LCAwLjY2KScpO1xuICAgIGdyYWQuYWRkQ29sb3JTdG9wKDAuNDUsICdyZ2JhKDEwLCA2LCAyMCwgMC40NCknKTtcbiAgICBncmFkLmFkZENvbG9yU3RvcCgwLjc4LCAncmdiYSgxMiwgOCwgMjIsIDAuMTQpJyk7XG4gICAgZ3JhZC5hZGRDb2xvclN0b3AoMS4wLCAncmdiYSgxMiwgOCwgMjIsIDAuMCknKTtcbiAgICBjdHguZmlsbFN0eWxlID0gZ3JhZDtcbiAgICBjdHguZmlsbFJlY3QoMCwgMCwgc2l6ZSwgc2l6ZSk7XG4gICAgY29uc3QgdGV4ID0gbmV3IFRIUkVFLkNhbnZhc1RleHR1cmUoY2FudmFzKTtcbiAgICB0ZXguY29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuICAgIHJldHVybiB0ZXg7XG4gIH1cblxuICBwcml2YXRlIG9uUmVzaXplQm91bmQgPSAoKSA9PiB0aGlzLmhhbmRsZVJlc2l6ZSgpO1xuICBwcml2YXRlIG9uQ29udGV4dExvc3RCb3VuZCA9IChlOiBFdmVudCkgPT4ge1xuICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgfTtcblxuICBwdWJsaWMgaGFuZGxlUmVzaXplKCk6IHZvaWQge1xuICAgIGNvbnN0IHcgPSBNYXRoLm1heCgxLCB3aW5kb3cuaW5uZXJXaWR0aCk7XG4gICAgY29uc3QgaCA9IE1hdGgubWF4KDEsIHdpbmRvdy5pbm5lckhlaWdodCk7XG4gICAgdGhpcy5yZW5kZXJlci5zZXRQaXhlbFJhdGlvKE1hdGgubWluKHdpbmRvdy5kZXZpY2VQaXhlbFJhdGlvIHx8IDEsIDEuNSkpO1xuICAgIHRoaXMuY2FtZXJhLmFzcGVjdCA9IHcgLyBoO1xuICAgIHRoaXMuY2FtZXJhLnVwZGF0ZVByb2plY3Rpb25NYXRyaXgoKTtcbiAgICB0aGlzLnJlbmRlcmVyLnNldFNpemUodywgaCwgZmFsc2UpO1xuICAgIHRoaXMuY29tcG9zZXIuc2V0U2l6ZSh3LCBoKTtcbiAgICB0aGlzLmJsb29tUGFzcy5yZXNvbHV0aW9uLnNldChNYXRoLmZsb29yKHcgKiAwLjUpLCBNYXRoLmZsb29yKGggKiAwLjUpKTtcbiAgfVxuXG4gIHB1YmxpYyBhc3luYyBpbml0KCk6IFByb21pc2U8dm9pZD4ge1xuICAgIGNvbnN0IGdsdGZMb2FkZXIgPSBuZXcgR0xURkxvYWRlcigpO1xuICAgIGNvbnN0IHRleExvYWRlciA9IG5ldyBUSFJFRS5UZXh0dXJlTG9hZGVyKCk7XG5cbiAgICBjb25zdCBbXG4gICAgICBzY29vdGVyR2x0ZixcbiAgICAgIGJpa2VHbHRmLFxuICAgICAgY3Jvc3NHbHRmLFxuICAgICAgcmFtcFRydWNrR2x0ZixcbiAgICAgIGNhckdsdGYsXG4gICAgICBwb2xpY2VHbHRmLFxuICAgICAgaGVsaUdsdGYsXG4gICAgICBwYWxtR2x0ZixcbiAgICAgIHR1cmJvR2x0ZixcbiAgICAgIGFzcGhhbHRUZXgsXG4gICAgICBidWlsZGluZ1RleCxcbiAgICBdID0gYXdhaXQgUHJvbWlzZS5hbGwoW1xuICAgICAgZ2x0ZkxvYWRlci5sb2FkQXN5bmMoJ2Fzc2V0cy9tb2RlbHMvcGxheWVyX3Njb290ZXIuZ2xiJyksXG4gICAgICBnbHRmTG9hZGVyLmxvYWRBc3luYygnYXNzZXRzL21vZGVscy9zcG9ydGJpa2UuZ2xiJyksXG4gICAgICBnbHRmTG9hZGVyLmxvYWRBc3luYygnYXNzZXRzL21vZGVscy9jcm9zc19iaWtlLmdsYicpLFxuICAgICAgZ2x0ZkxvYWRlci5sb2FkQXN5bmMoJ2Fzc2V0cy9tb2RlbHMvcmFtcF90cnVjay5nbGInKSxcbiAgICAgIGdsdGZMb2FkZXIubG9hZEFzeW5jKCdhc3NldHMvbW9kZWxzL2NpdmlsaWFuX2Nhci5nbGInKSxcbiAgICAgIGdsdGZMb2FkZXIubG9hZEFzeW5jKCdhc3NldHMvbW9kZWxzL3BvbGljZV9jYXIuZ2xiJyksXG4gICAgICBnbHRmTG9hZGVyLmxvYWRBc3luYygnYXNzZXRzL21vZGVscy9oZWxpY29wdGVyLmdsYicpLFxuICAgICAgZ2x0ZkxvYWRlci5sb2FkQXN5bmMoJ2Fzc2V0cy9tb2RlbHMvcGFsbV90cmVlLmdsYicpLFxuICAgICAgZ2x0ZkxvYWRlci5sb2FkQXN5bmMoJ2Fzc2V0cy9tb2RlbHMvdHVyYm9fcGlja3VwLmdsYicpLFxuICAgICAgdGV4TG9hZGVyLmxvYWRBc3luYygnYXNzZXRzL3RleHR1cmVzL2FzcGhhbHRfYWxiZWRvLmpwZycpLFxuICAgICAgdGV4TG9hZGVyLmxvYWRBc3luYygnYXNzZXRzL3RleHR1cmVzL2J1aWxkaW5nX2ZhY2FkZS5qcGcnKSxcbiAgICAgIHRoaXMuYXVkaW8ucHJlbG9hZCgpLFxuICAgIF0pO1xuXG4gICAgdGhpcy5iaWtlVGVtcGxhdGVzID0ge1xuICAgICAgc2Nvb3Rlcjogc2Nvb3RlckdsdGYuc2NlbmUsXG4gICAgICBlc3BvcnRpdmE6IGJpa2VHbHRmLnNjZW5lLFxuICAgICAgY3Jvc3M6IGNyb3NzR2x0Zi5zY2VuZSxcbiAgICB9O1xuXG4gICAgLy8gQnVpbGQgY29hc3RhbCB3b3JsZCB3aXRoIHdpZGUgYm91bGV2YXJkLCBmcmVxdWVudCBtZWRpYW4gY3Jvc3NvdmVycywgcmlkZWFibGUgc2lkZXdhbGtzICYgcmFtcCB0cnVja3NcbiAgICB0aGlzLnRyYWNrLmJ1aWxkRW52aXJvbm1lbnQoXG4gICAgICB0aGlzLnNjZW5lLFxuICAgICAgdGhpcy5yZW5kZXJlcixcbiAgICAgIGFzcGhhbHRUZXgsXG4gICAgICBidWlsZGluZ1RleCxcbiAgICAgIHBhbG1HbHRmLnNjZW5lLFxuICAgICAgcmFtcFRydWNrR2x0Zi5zY2VuZVxuICAgICk7XG5cbiAgICAvLyBTZXR1cCBQbGF5ZXIgQmlrZSAmIFJpZGVyIChsaXZlLXN3YXBwYWJsZSBvbiBzdGFydCBzY3JlZW4hKSArIHNvZnQgYXNwaGFsdCBibG9iIHNoYWRvd1xuICAgIHRoaXMuc2NlbmUuYWRkKHRoaXMucGxheWVyUm9vdCk7XG4gICAgdGhpcy5zY2VuZS5hZGQodGhpcy5wbGF5ZXJCbG9iU2hhZG93KTtcbiAgICB0aGlzLnJlYnVpbGRQbGF5ZXJCaWtlKCk7XG5cbiAgICAvLyBTZXR1cCA1IENvbXBldGl0aXZlIFZpc3VhbGx5LUhpZ2hsaWdodGVkIFJpdmFsIFJhY2Vyc1xuICAgIHRoaXMuc2V0dXBSaXZhbHMoYmlrZUdsdGYuc2NlbmUpO1xuXG4gICAgLy8gU2V0dXAgUmVkdWNlZCBUd28tV2F5IENpdmlsaWFuIFRyYWZmaWNcbiAgICB0aGlzLnNldHVwVHJhZmZpYyhjYXJHbHRmLnNjZW5lKTtcblxuICAgIC8vIFNldHVwIFdlbGwtU3BhY2VkIFBvbGljZSBJbnRlcmNlcHRvcnNcbiAgICB0aGlzLnNldHVwUG9saWNlKHBvbGljZUdsdGYuc2NlbmUpO1xuXG4gICAgLy8gU2V0dXAgUHVyc3VpdCBIZWxpY29wdGVyICsgRmxhcmUgUG9vbFxuICAgIHRoaXMuc2V0dXBIZWxpY29wdGVyKGhlbGlHbHRmLnNjZW5lKTtcblxuICAgIC8vIFNldHVwIFR1cmJvIFBpY2t1cHNcbiAgICB0aGlzLnNldHVwUGlja3Vwcyh0dXJib0dsdGYuc2NlbmUpO1xuXG4gICAgLy8gU2V0dXAgRGVzdHJ1Y3RpYmxlIEJlYWNoZnJvbnQgJiBTaWRld2FsayBQcm9wcyAoYmFycmFjYXMsIGd1YXJkYS1zXHUwMEYzaXMsIGNhZGVpcmFzLCBjb25lcylcbiAgICB0aGlzLnNldHVwU2lkZXdhbGtQcm9wcygpO1xuXG4gICAgLy8gU2V0dXAgU3BhcmsgUGFydGljbGUgUG9vbFxuICAgIHRoaXMuc2V0dXBTcGFya3MoKTtcblxuICAgIC8vIFJlc2V0IHBvc2l0aW9ucyAmIHBsYWNlIGNhbWVyYSBmb3Igb3BlbmluZyB0aXRsZSB2aXN0YVxuICAgIHRoaXMucmVzZXRSYWNlU3RhdGUoZmFsc2UpO1xuICAgIHRoaXMudXBkYXRlVGl0bGVDYW1lcmEoMCk7XG5cbiAgICAvLyBXYXJtIHVwIFdlYkdMMiBzaGFkZXJzIChpbmNsdWRlIGFsbCAzIGJpa2UgdGVtcGxhdGVzIHNvIHN3YXBwaW5nIG5ldmVyIGhpdGNoZXMpXG4gICAgYXdhaXQgd2FybXVwU2hhZGVycyh7XG4gICAgICByZW5kZXJlcjogdGhpcy5yZW5kZXJlcixcbiAgICAgIHNjZW5lOiB0aGlzLnNjZW5lLFxuICAgICAgY2FtZXJhOiB0aGlzLmNhbWVyYSxcbiAgICAgIGNvbXBvc2VyOiB0aGlzLmNvbXBvc2VyLFxuICAgICAgZGVmZXJyZWRPYmplY3RzOiBbc2Nvb3RlckdsdGYuc2NlbmUsIGJpa2VHbHRmLnNjZW5lLCBjcm9zc0dsdGYuc2NlbmVdLFxuICAgICAgdGV4dHVyZXM6IFthc3BoYWx0VGV4LCBidWlsZGluZ1RleF0sXG4gICAgfSk7XG5cbiAgICB0aGlzLmNhbGxiYWNrcy5vblJlYWR5KCk7XG4gICAgdGhpcy5jYWxsYmFja3Mub25IdWRVcGRhdGUodGhpcy5nZXRTbmFwc2hvdCgpKTtcbiAgICB0aGlzLnN0YXJ0TG9vcCgpO1xuICB9XG5cbiAgcHJpdmF0ZSBnZXRBY3RpdmVSaWRlcigpOiBDaGFyYWN0ZXJDb25maWcge1xuICAgIHJldHVybiBDSEFSQUNURVJTLmZpbmQoKGMpID0+IGMuaWQgPT09IHRoaXMucmlkZXJJZCAmJiBjLnBsYXlhYmxlKSA/PyBDSEFSQUNURVJTWzBdO1xuICB9XG5cbiAgcHJpdmF0ZSBnZXRBY3RpdmVCaWtlKCkge1xuICAgIHJldHVybiBCSUtFUy5maW5kKChiKSA9PiBiLmlkID09PSB0aGlzLmJpa2VJZCkgPz8gQklLRVNbMF07XG4gIH1cblxuICBwcml2YXRlIHJlYnVpbGRQbGF5ZXJCaWtlKCk6IHZvaWQge1xuICAgIGlmICh0aGlzLnBsYXllckJpa2VNb2RlbCkge1xuICAgICAgdGhpcy5wbGF5ZXJSb290LnJlbW92ZSh0aGlzLnBsYXllckJpa2VNb2RlbCk7XG4gICAgICB0aGlzLnBsYXllckJpa2VNb2RlbCA9IG51bGw7XG4gICAgfVxuXG4gICAgY29uc3QgdGVtcGxhdGUgPSB0aGlzLmJpa2VUZW1wbGF0ZXNbdGhpcy5iaWtlSWRdID8/IHRoaXMuYmlrZVRlbXBsYXRlcy5zY29vdGVyO1xuICAgIGlmICghdGVtcGxhdGUpIHJldHVybjtcblxuICAgIGNvbnN0IHJpZGVyQ2ZnID0gdGhpcy5nZXRBY3RpdmVSaWRlcigpO1xuICAgIGNvbnN0IGJpa2VDZmcgPSB0aGlzLmdldEFjdGl2ZUJpa2UoKTtcblxuICAgIGNvbnN0IGJpa2UgPSB0ZW1wbGF0ZS5jbG9uZSh0cnVlKTtcbiAgICBiaWtlLnRyYXZlcnNlKChvKSA9PiB7XG4gICAgICBpZiAobyBpbnN0YW5jZW9mIFRIUkVFLk1lc2gpIHtcbiAgICAgICAgY29uc3QgbWF0ID0gby5tYXRlcmlhbCBhcyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbDtcbiAgICAgICAgaWYgKCFtYXQgfHwgIW1hdC5uYW1lKSByZXR1cm47XG5cbiAgICAgICAgaWYgKG1hdC5uYW1lID09PSAnSGVhZGxpZ2h0Jykge1xuICAgICAgICAgIG8ubWF0ZXJpYWwgPSB0aGlzLnNoYXJlZEhlYWRsaWdodE1hdDtcbiAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ1RhaWxsaWdodCcpIHtcbiAgICAgICAgICBvLm1hdGVyaWFsID0gdGhpcy5zaGFyZWRUYWlsbGlnaHRNYXQ7XG4gICAgICAgIH0gZWxzZSBpZiAobWF0Lm5hbWUgPT09ICdUYWlsbGlnaHRBbWJlcicpIHtcbiAgICAgICAgICBvLm1hdGVyaWFsID0gdGhpcy5zaGFyZWRUYWlsbGlnaHRBbWJlck1hdDtcbiAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ0JvZHlQYWludCcgfHwgbWF0Lm5hbWUgPT09ICdTY29vdGVyV2hpdGUnKSB7XG4gICAgICAgICAgY29uc3QgbSA9IG1hdC5jbG9uZSgpO1xuICAgICAgICAgIG0uY29sb3Iuc2V0SGV4KGJpa2VDZmcuYm9keUhleCk7XG4gICAgICAgICAgby5tYXRlcmlhbCA9IG07XG4gICAgICAgIH0gZWxzZSBpZiAobWF0Lm5hbWUgPT09ICdSaWRlckphY2tldCcpIHtcbiAgICAgICAgICBjb25zdCBtID0gbWF0LmNsb25lKCk7XG4gICAgICAgICAgbS5jb2xvci5zZXRIZXgocmlkZXJDZmcuY29sb3JzLnNoaXJ0SGV4KTtcbiAgICAgICAgICBvLm1hdGVyaWFsID0gbTtcbiAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ0hhd2FpaWFuU2hpcnQnKSB7XG4gICAgICAgICAgLy8gS2VlcCBMdWNhcydzIGljb25pYyBmbG9yYWwgcHJpbnQgdW50aW50ZWQ7IHRpbnQgc3VidGx5IGZvciBNYXlhL1RoaWFnbyBzbyBlYWNoIHJpZGVyIGlzIHZpc3VhbGx5IGRpc3RpbmN0XG4gICAgICAgICAgaWYgKHJpZGVyQ2ZnLmlkICE9PSAnbHVjYXMnKSB7XG4gICAgICAgICAgICBjb25zdCBtID0gbWF0LmNsb25lKCk7XG4gICAgICAgICAgICBtLmNvbG9yLnNldEhleChyaWRlckNmZy5jb2xvcnMuc2hpcnRIZXgpO1xuICAgICAgICAgICAgby5tYXRlcmlhbCA9IG07XG4gICAgICAgICAgfVxuICAgICAgICB9IGVsc2UgaWYgKG1hdC5uYW1lID09PSAnSGVsbWV0JyB8fCBtYXQubmFtZSA9PT0gJ1JpZGVySGVsbWV0Jykge1xuICAgICAgICAgIGNvbnN0IG0gPSBtYXQuY2xvbmUoKTtcbiAgICAgICAgICBtLmNvbG9yLnNldEhleChyaWRlckNmZy5jb2xvcnMuaGVsbWV0SGV4KTtcbiAgICAgICAgICBvLm1hdGVyaWFsID0gbTtcbiAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ1JpZGVyQWNjZW50Jykge1xuICAgICAgICAgIGNvbnN0IG0gPSBtYXQuY2xvbmUoKTtcbiAgICAgICAgICBtLmNvbG9yLnNldEhleChyaWRlckNmZy5jb2xvcnMuYWNjZW50SGV4KTtcbiAgICAgICAgICBtLmVtaXNzaXZlLnNldEhleChyaWRlckNmZy5jb2xvcnMuYWNjZW50SGV4KTtcbiAgICAgICAgICBtLmVtaXNzaXZlSW50ZW5zaXR5ID0gMS42O1xuICAgICAgICAgIG8ubWF0ZXJpYWwgPSBtO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfSk7XG5cbiAgICB0aGlzLnBsYXllckJpa2VNb2RlbCA9IGJpa2U7XG4gICAgdGhpcy5wbGF5ZXJXaGVlbEYgPSBiaWtlLmdldE9iamVjdEJ5TmFtZSgnV2hlZWxGcm9udCcpID8/IG51bGw7XG4gICAgdGhpcy5wbGF5ZXJXaGVlbFIgPSBiaWtlLmdldE9iamVjdEJ5TmFtZSgnV2hlZWxSZWFyJykgPz8gbnVsbDtcblxuICAgIC8vIER1YWwtbGF5ZXIgVHVyYm8gRXhoYXVzdCBGbGFtZSByZXVzaW5nIHNoYXJlZCBnZW9tZXRyaWVzICYgbWF0ZXJpYWxzXG4gICAgY29uc3QgbWFrZUZsYW1lR3JvdXAgPSAoKSA9PiB7XG4gICAgICBjb25zdCBnID0gbmV3IFRIUkVFLkdyb3VwKCk7XG4gICAgICBjb25zdCBvdXRlciA9IG5ldyBUSFJFRS5NZXNoKHRoaXMucGxheWVyRmxhbWVPdXRlckdlbywgdGhpcy5mbGFtZU91dGVyTWF0ISk7XG4gICAgICBjb25zdCBpbm5lciA9IG5ldyBUSFJFRS5NZXNoKHRoaXMucGxheWVyRmxhbWVJbm5lckdlbywgdGhpcy5mbGFtZUlubmVyTWF0ISk7XG4gICAgICBnLmFkZChvdXRlciwgaW5uZXIpO1xuICAgICAgZy52aXNpYmxlID0gZmFsc2U7XG4gICAgICByZXR1cm4gZztcbiAgICB9O1xuXG4gICAgdGhpcy5mbGFtZUxlZnQgPSBtYWtlRmxhbWVHcm91cCgpO1xuICAgIHRoaXMuZmxhbWVSaWdodCA9IG1ha2VGbGFtZUdyb3VwKCk7XG5cbiAgICBpZiAodGhpcy5iaWtlSWQgPT09ICdlc3BvcnRpdmEnKSB7XG4gICAgICB0aGlzLmZsYW1lTGVmdC5wb3NpdGlvbi5zZXQoLTAuMjAsIDAuNTYsIC0wLjk1KTtcbiAgICAgIHRoaXMuZmxhbWVSaWdodC5wb3NpdGlvbi5zZXQoMC4yMCwgMC41NiwgLTAuOTUpO1xuICAgIH0gZWxzZSBpZiAodGhpcy5iaWtlSWQgPT09ICdjcm9zcycpIHtcbiAgICAgIHRoaXMuZmxhbWVMZWZ0LnBvc2l0aW9uLnNldCgtMC4yMiwgMC43OCwgLTAuOTIpO1xuICAgICAgdGhpcy5mbGFtZVJpZ2h0LnBvc2l0aW9uLnNldCgtMC4yMiwgMC43OCwgLTAuODQpO1xuICAgICAgdGhpcy5mbGFtZVJpZ2h0LnNjYWxlLnNldCgwLjY4LCAwLjY4LCAwLjcyKTtcbiAgICB9IGVsc2Uge1xuICAgICAgdGhpcy5mbGFtZUxlZnQucG9zaXRpb24uc2V0KC0wLjIzLCAwLjI3LCAtMC44OCk7XG4gICAgICB0aGlzLmZsYW1lUmlnaHQucG9zaXRpb24uc2V0KC0wLjIzLCAwLjI3LCAtMC44MCk7XG4gICAgICB0aGlzLmZsYW1lUmlnaHQuc2NhbGUuc2V0KDAuNjgsIDAuNjgsIDAuNzIpO1xuICAgIH1cblxuICAgIGJpa2UuYWRkKHRoaXMuZmxhbWVMZWZ0LCB0aGlzLmZsYW1lUmlnaHQpO1xuICAgIHRoaXMucGxheWVyUm9vdC5hZGQoYmlrZSk7XG4gIH1cblxuICBwcml2YXRlIHNldHVwUml2YWxzKHRlbXBsYXRlOiBUSFJFRS5Hcm91cCk6IHZvaWQge1xuICAgIHRoaXMucml2YWxUZW1wbGF0ZSA9IHRlbXBsYXRlO1xuICAgIHRoaXMucmVidWlsZFJpdmFscygpO1xuICB9XG5cbiAgcHJpdmF0ZSBkcmF3Uml2YWxEZWJ1Z0xhYmVsKHI6IFJpdmFsQWdlbnQsIHBjdDogbnVtYmVyLCBzdGF0ZTogUml2YWxOaXRyb0RlYnVnU3RhdGUpOiB2b2lkIHtcbiAgICBpZiAoIXIuZGVidWdMYWJlbEN0eCB8fCAhci5kZWJ1Z0xhYmVsQ2FudmFzIHx8ICFyLmRlYnVnTGFiZWxUZXgpIHJldHVybjtcbiAgICBjb25zdCBrZXkgPSBgJHtwY3R9fCR7c3RhdGV9YDtcbiAgICBpZiAoci5kZWJ1Z0xhYmVsTGFzdEtleSA9PT0ga2V5KSByZXR1cm47XG4gICAgci5kZWJ1Z0xhYmVsTGFzdEtleSA9IGtleTtcblxuICAgIGNvbnN0IGN0eCA9IHIuZGVidWdMYWJlbEN0eDtcbiAgICBjb25zdCB3ID0gci5kZWJ1Z0xhYmVsQ2FudmFzLndpZHRoO1xuICAgIGNvbnN0IGggPSByLmRlYnVnTGFiZWxDYW52YXMuaGVpZ2h0O1xuICAgIGN0eC5jbGVhclJlY3QoMCwgMCwgdywgaCk7XG5cbiAgICBsZXQgYm9yZGVyQ29sID0gJ3JnYmEoMTMwLCAyNDAsIDE3NSwgMC45KSc7XG4gICAgbGV0IHRleHRDb2wgPSAnI2U2ZmZmMCc7XG4gICAgbGV0IGJnQ29sID0gJ3JnYmEoMTAsIDE0LCAyNCwgMC43OCknO1xuICAgIGlmIChzdGF0ZSA9PT0gJ1NVUEVSIEFaVUwhJykge1xuICAgICAgYm9yZGVyQ29sID0gJ3JnYmEoNDAsIDIxNSwgMjU1LCAwLjk4KSc7XG4gICAgICB0ZXh0Q29sID0gJyM4YWY1ZmYnO1xuICAgICAgYmdDb2wgPSAncmdiYSg2LCAyNCwgNDgsIDAuODYpJztcbiAgICB9IGVsc2UgaWYgKHN0YXRlID09PSAnTklUUk8hJykge1xuICAgICAgYm9yZGVyQ29sID0gJ3JnYmEoMjU1LCAxMzIsIDQyLCAwLjk4KSc7XG4gICAgICB0ZXh0Q29sID0gJyNmZmNmNzAnO1xuICAgICAgYmdDb2wgPSAncmdiYSg0NCwgMTQsIDgsIDAuODYpJztcbiAgICB9IGVsc2UgaWYgKHN0YXRlID09PSAnSE9MRCcpIHtcbiAgICAgIGJvcmRlckNvbCA9ICdyZ2JhKDI1NSwgMjA2LCA5MiwgMC44NSknO1xuICAgICAgdGV4dENvbCA9ICcjZmZlMTk5JztcbiAgICAgIGJnQ29sID0gJ3JnYmEoMjgsIDIyLCAxMiwgMC43NiknO1xuICAgIH0gZWxzZSBpZiAoc3RhdGUgPT09ICdDRCcpIHtcbiAgICAgIGJvcmRlckNvbCA9ICdyZ2JhKDE0OCwgMTYzLCAxODQsIDAuNyknO1xuICAgICAgdGV4dENvbCA9ICcjY2JkNWUxJztcbiAgICAgIGJnQ29sID0gJ3JnYmEoMTQsIDE4LCAyOCwgMC43MiknO1xuICAgIH1cblxuICAgIGNvbnN0IHBhZCA9IDY7XG4gICAgY29uc3QgcmFkaXVzID0gMTQ7XG4gICAgY3R4LmJlZ2luUGF0aCgpO1xuICAgIGN0eC5yb3VuZFJlY3QocGFkLCBwYWQsIHcgLSBwYWQgKiAyLCBoIC0gcGFkICogMiwgcmFkaXVzKTtcbiAgICBjdHguZmlsbFN0eWxlID0gYmdDb2w7XG4gICAgY3R4LmZpbGwoKTtcbiAgICBjdHgubGluZVdpZHRoID0gMztcbiAgICBjdHguc3Ryb2tlU3R5bGUgPSBib3JkZXJDb2w7XG4gICAgY3R4LnN0cm9rZSgpO1xuXG4gICAgY3R4LmZvbnQgPSAnYm9sZCAyNnB4IFwiQ2hha3JhIFBldGNoXCIsIHNhbnMtc2VyaWYnO1xuICAgIGN0eC50ZXh0QWxpZ24gPSAnY2VudGVyJztcbiAgICBjdHgudGV4dEJhc2VsaW5lID0gJ21pZGRsZSc7XG4gICAgY3R4LmZpbGxTdHlsZSA9IHRleHRDb2w7XG4gICAgY3R4LmZpbGxUZXh0KGAke3BjdH0lICR7c3RhdGV9YCwgdyAvIDIsIGggLyAyICsgMSk7XG5cbiAgICByLmRlYnVnTGFiZWxUZXgubmVlZHNVcGRhdGUgPSB0cnVlO1xuICB9XG5cbiAgcHJpdmF0ZSByZWJ1aWxkUml2YWxzKCk6IHZvaWQge1xuICAgIGlmICghdGhpcy5yaXZhbFRlbXBsYXRlKSByZXR1cm47XG5cbiAgICAvLyBSZW1vdmUgcHJldmlvdXMgcml2YWwgbWVzaGVzLCBibG9iIHNoYWRvd3MgJiBkaXNwb3NlIGRlYnVnIHRleHR1cmVzIGlmIHJvc3RlciBpcyBiZWluZyByZWJ1aWx0XG4gICAgZm9yIChjb25zdCBwcmV2IG9mIHRoaXMucml2YWxzKSB7XG4gICAgICBpZiAocHJldi5kZWJ1Z0xhYmVsVGV4KSBwcmV2LmRlYnVnTGFiZWxUZXguZGlzcG9zZSgpO1xuICAgICAgdGhpcy5zY2VuZS5yZW1vdmUocHJldi5tZXNoKTtcbiAgICAgIHRoaXMuc2NlbmUucmVtb3ZlKHByZXYuYmxvYlNoYWRvdyk7XG4gICAgfVxuICAgIHRoaXMucml2YWxzID0gW107XG4gICAgdGhpcy5yaXZhbFJvc3RlclJpZGVySWQgPSB0aGlzLnJpZGVySWQ7XG5cbiAgICAvLyBTaW5nbGUgc291cmNlIG9mIHRydXRoOiB0aGUgNSBjaGFyYWN0ZXJzIGZyb20gQ0hBUkFDVEVSUyB0aGF0IHRoZSBwbGF5ZXIgZGlkIG5vdCBwaWNrXG4gICAgY29uc3Qgcml2YWxDaGFyYWN0ZXJzID0gQ0hBUkFDVEVSUy5maWx0ZXIoKGMpID0+IGMuaWQgIT09IHRoaXMucmlkZXJJZCk7XG5cbiAgICByaXZhbENoYXJhY3RlcnMuZm9yRWFjaCgoY2hhciwgaWR4KSA9PiB7XG4gICAgICBjb25zdCBjbG9uZSA9IHRoaXMucml2YWxUZW1wbGF0ZSEuY2xvbmUodHJ1ZSk7XG4gICAgICBjb25zdCB7IGJpa2VIZXgsIHNoaXJ0SGV4LCBoZWxtZXRIZXgsIGFjY2VudEhleCB9ID0gY2hhci5jb2xvcnM7XG5cbiAgICAgIGNsb25lLnRyYXZlcnNlKChvKSA9PiB7XG4gICAgICAgIGlmIChvIGluc3RhbmNlb2YgVEhSRUUuTWVzaCkge1xuICAgICAgICAgIGNvbnN0IG1hdCA9IG8ubWF0ZXJpYWwgYXMgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gICAgICAgICAgaWYgKCFtYXQgfHwgIW1hdC5uYW1lKSByZXR1cm47XG5cbiAgICAgICAgICBpZiAobWF0Lm5hbWUgPT09ICdIZWFkbGlnaHQnKSB7XG4gICAgICAgICAgICBvLm1hdGVyaWFsID0gdGhpcy5zaGFyZWRIZWFkbGlnaHRNYXQ7XG4gICAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ1RhaWxsaWdodCcpIHtcbiAgICAgICAgICAgIG8ubWF0ZXJpYWwgPSB0aGlzLnNoYXJlZFRhaWxsaWdodE1hdDtcbiAgICAgICAgICB9IGVsc2UgaWYgKG1hdC5uYW1lID09PSAnQm9keVBhaW50JyB8fCBtYXQubmFtZSA9PT0gJ1Njb290ZXJXaGl0ZScpIHtcbiAgICAgICAgICAgIGNvbnN0IHRpbnRlZCA9IG1hdC5jbG9uZSgpO1xuICAgICAgICAgICAgdGludGVkLmNvbG9yLnNldEhleChiaWtlSGV4KTtcbiAgICAgICAgICAgIHRpbnRlZC5lbWlzc2l2ZS5zZXRIZXgoYmlrZUhleCk7XG4gICAgICAgICAgICB0aW50ZWQuZW1pc3NpdmVJbnRlbnNpdHkgPSAwLjM4O1xuICAgICAgICAgICAgby5tYXRlcmlhbCA9IHRpbnRlZDtcbiAgICAgICAgICB9IGVsc2UgaWYgKG1hdC5uYW1lID09PSAnUmlkZXJKYWNrZXQnIHx8IG1hdC5uYW1lID09PSAnSGF3YWlpYW5TaGlydCcpIHtcbiAgICAgICAgICAgIGNvbnN0IGpNYXQgPSBtYXQuY2xvbmUoKTtcbiAgICAgICAgICAgIGpNYXQuY29sb3Iuc2V0SGV4KHNoaXJ0SGV4KTtcbiAgICAgICAgICAgIG8ubWF0ZXJpYWwgPSBqTWF0O1xuICAgICAgICAgIH0gZWxzZSBpZiAobWF0Lm5hbWUgPT09ICdIZWxtZXQnIHx8IG1hdC5uYW1lID09PSAnUmlkZXJIZWxtZXQnKSB7XG4gICAgICAgICAgICBjb25zdCBoTWF0ID0gbWF0LmNsb25lKCk7XG4gICAgICAgICAgICBoTWF0LmNvbG9yLnNldEhleChoZWxtZXRIZXgpO1xuICAgICAgICAgICAgby5tYXRlcmlhbCA9IGhNYXQ7XG4gICAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ1JpZGVyQWNjZW50Jykge1xuICAgICAgICAgICAgY29uc3QgYWNjID0gbWF0LmNsb25lKCk7XG4gICAgICAgICAgICBhY2MuY29sb3Iuc2V0SGV4KGFjY2VudEhleCk7XG4gICAgICAgICAgICBhY2MuZW1pc3NpdmUuc2V0SGV4KGFjY2VudEhleCk7XG4gICAgICAgICAgICBhY2MuZW1pc3NpdmVJbnRlbnNpdHkgPSAyLjQ7XG4gICAgICAgICAgICBvLm1hdGVyaWFsID0gYWNjO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgfSk7XG5cbiAgICAgIC8vIDEuIFZpYnJhbnQgbmVvbiB1bmRlcmdsb3cgcG9vbCBiZW5lYXRoIHRoZSByaXZhbCBiaWtlXG4gICAgICBjb25zdCBnbG93TWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgICAgY29sb3I6IGFjY2VudEhleCxcbiAgICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICAgIG9wYWNpdHk6IDAuNTIsXG4gICAgICAgIGJsZW5kaW5nOiBUSFJFRS5BZGRpdGl2ZUJsZW5kaW5nLFxuICAgICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICAgIH0pO1xuICAgICAgY29uc3QgdW5kZXJnbG93ID0gbmV3IFRIUkVFLk1lc2godGhpcy5yaXZhbFVuZGVyZ2xvd0dlbywgZ2xvd01hdCk7XG4gICAgICB1bmRlcmdsb3cucG9zaXRpb24uc2V0KDAsIDAuMDYsIDApO1xuICAgICAgdW5kZXJnbG93LnNjYWxlLnNldCgwLjg1LCAxLCAxLjU1KTtcbiAgICAgIGNsb25lLmFkZCh1bmRlcmdsb3cpO1xuXG4gICAgICAvLyAyLiBUd2luIGdsb3dpbmcgbmVvbiB0YWlsbGlnaHQgcmliYm9ucyB0cmFpbGluZyBiZWhpbmQgdGhlIGJpa2VcbiAgICAgIGNvbnN0IHRyYWlsTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgICAgY29sb3I6IGFjY2VudEhleCxcbiAgICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICAgIG9wYWNpdHk6IDAuNjUsXG4gICAgICAgIGJsZW5kaW5nOiBUSFJFRS5BZGRpdGl2ZUJsZW5kaW5nLFxuICAgICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICAgIH0pO1xuICAgICAgZm9yIChjb25zdCB0eCBvZiBbLTAuMTgsIDAuMThdKSB7XG4gICAgICAgIGNvbnN0IHRyYWlsID0gbmV3IFRIUkVFLk1lc2godGhpcy5yaXZhbFRyYWlsR2VvLCB0cmFpbE1hdCk7XG4gICAgICAgIHRyYWlsLnBvc2l0aW9uLnNldCh0eCwgMC44OCwgLTIuMDUpO1xuICAgICAgICBjbG9uZS5hZGQodHJhaWwpO1xuICAgICAgfVxuXG4gICAgICAvLyAyYi4gRGVkaWNhdGVkIGx1bWlub3VzIG5pdHJvIHRyYWlsIHJpYmJvbiBiZWhpbmQgZXhoYXVzdCAocmVkLW9yYW5nZSBmb3IgTjEsIGVsZWN0cmljIGJsdWUgZm9yIE4yKVxuICAgICAgY29uc3Qgbml0cm9UcmFpbE1hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICAgIGNvbG9yOiAweGZmNTUwMCxcbiAgICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICAgIG9wYWNpdHk6IDAuNzgsXG4gICAgICAgIGJsZW5kaW5nOiBUSFJFRS5BZGRpdGl2ZUJsZW5kaW5nLFxuICAgICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICAgIH0pO1xuICAgICAgY29uc3Qgbml0cm9UcmFpbE1lc2ggPSBuZXcgVEhSRUUuTWVzaCh0aGlzLnJpdmFsTml0cm9UcmFpbEdlbywgbml0cm9UcmFpbE1hdCk7XG4gICAgICBuaXRyb1RyYWlsTWVzaC5wb3NpdGlvbi5zZXQoMCwgMC41NiwgLTEuMTUpO1xuICAgICAgbml0cm9UcmFpbE1lc2gudmlzaWJsZSA9IGZhbHNlO1xuICAgICAgY2xvbmUuYWRkKG5pdHJvVHJhaWxNZXNoKTtcblxuICAgICAgLy8gMy4gRmxvYXRpbmcgb3ZlcmhlYWQgUml2YWwgTWFya2VyIChpbnZlcnRlZCBnbG93aW5nIGNoZXZyb24gKyByaW5nKVxuICAgICAgY29uc3QgbWFya2VyR3JvdXAgPSBuZXcgVEhSRUUuR3JvdXAoKTtcbiAgICAgIGNvbnN0IG1hcmtlck1hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICAgIGNvbG9yOiBhY2NlbnRIZXgsXG4gICAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgICBvcGFjaXR5OiAwLjkyLFxuICAgICAgfSk7XG4gICAgICBjb25zdCBjb25lID0gbmV3IFRIUkVFLk1lc2godGhpcy5yaXZhbE1hcmtlckNvbmVHZW8sIG1hcmtlck1hdCk7XG4gICAgICBjb25zdCByaW5nID0gbmV3IFRIUkVFLk1lc2godGhpcy5yaXZhbE1hcmtlclJpbmdHZW8sIGdsb3dNYXQpO1xuICAgICAgcmluZy5wb3NpdGlvbi55ID0gMC4yNDtcbiAgICAgIG1hcmtlckdyb3VwLmFkZChjb25lLCByaW5nKTtcbiAgICAgIG1hcmtlckdyb3VwLnBvc2l0aW9uLnNldCgwLCAyLjM1LCAwKTtcbiAgICAgIGNsb25lLmFkZChtYXJrZXJHcm91cCk7XG5cbiAgICAgIC8vIDQuIFR3aW4gUml2YWwgVHVyYm8gRXhoYXVzdCBGbGFtZXMgKGluZGVwZW5kZW50IG1hdGVyaWFscyBwZXIgcml2YWwgZm9yIHNpbXVsdGFuZW91cyBMZXZlbCAxIHJlZCAmIExldmVsIDIgYmx1ZSlcbiAgICAgIGNvbnN0IGZsYW1lT3V0ZXJNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgICBjb2xvcjogMHhmZjJhMDAsXG4gICAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgICBvcGFjaXR5OiAwLjk0LFxuICAgICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgICB9KTtcbiAgICAgIGNvbnN0IGZsYW1lSW5uZXJNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgICBjb2xvcjogMHhmZmRkNDQsXG4gICAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgICBvcGFjaXR5OiAwLjk4LFxuICAgICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgICB9KTtcbiAgICAgIGNvbnN0IG1ha2VSaXZhbEZsYW1lR3JvdXAgPSAoKSA9PiB7XG4gICAgICAgIGNvbnN0IGcgPSBuZXcgVEhSRUUuR3JvdXAoKTtcbiAgICAgICAgZy5hZGQoXG4gICAgICAgICAgbmV3IFRIUkVFLk1lc2godGhpcy5yaXZhbEZsYW1lT3V0ZXJHZW8sIGZsYW1lT3V0ZXJNYXQpLFxuICAgICAgICAgIG5ldyBUSFJFRS5NZXNoKHRoaXMucml2YWxGbGFtZUlubmVyR2VvLCBmbGFtZUlubmVyTWF0KVxuICAgICAgICApO1xuICAgICAgICBnLnZpc2libGUgPSBmYWxzZTtcbiAgICAgICAgcmV0dXJuIGc7XG4gICAgICB9O1xuICAgICAgY29uc3QgZmxhbWVMZWZ0ID0gbWFrZVJpdmFsRmxhbWVHcm91cCgpO1xuICAgICAgY29uc3QgZmxhbWVSaWdodCA9IG1ha2VSaXZhbEZsYW1lR3JvdXAoKTtcbiAgICAgIGZsYW1lTGVmdC5wb3NpdGlvbi5zZXQoLTAuMjAsIDAuNTYsIC0wLjk1KTtcbiAgICAgIGZsYW1lUmlnaHQucG9zaXRpb24uc2V0KDAuMjAsIDAuNTYsIC0wLjk1KTtcbiAgICAgIGNsb25lLmFkZChmbGFtZUxlZnQsIGZsYW1lUmlnaHQpO1xuXG4gICAgICAvLyA1LiBPcHRpb25hbCBmbG9hdGluZyBuaXRybyBkZWJ1ZyBsYWJlbCBhYm92ZSByaXZhbCAoY29udHJvbGxlZCBieSBTSE9XX1JJVkFMX05JVFJPX0RFQlVHKVxuICAgICAgbGV0IGRlYnVnTGFiZWxTcHJpdGU6IFRIUkVFLlNwcml0ZSB8IG51bGwgPSBudWxsO1xuICAgICAgbGV0IGRlYnVnTGFiZWxDYW52YXM6IEhUTUxDYW52YXNFbGVtZW50IHwgbnVsbCA9IG51bGw7XG4gICAgICBsZXQgZGVidWdMYWJlbEN0eDogQ2FudmFzUmVuZGVyaW5nQ29udGV4dDJEIHwgbnVsbCA9IG51bGw7XG4gICAgICBsZXQgZGVidWdMYWJlbFRleDogVEhSRUUuQ2FudmFzVGV4dHVyZSB8IG51bGwgPSBudWxsO1xuICAgICAgaWYgKFNIT1dfUklWQUxfTklUUk9fREVCVUcpIHtcbiAgICAgICAgZGVidWdMYWJlbENhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgICAgICBkZWJ1Z0xhYmVsQ2FudmFzLndpZHRoID0gMjU2O1xuICAgICAgICBkZWJ1Z0xhYmVsQ2FudmFzLmhlaWdodCA9IDY0O1xuICAgICAgICBkZWJ1Z0xhYmVsQ3R4ID0gZGVidWdMYWJlbENhbnZhcy5nZXRDb250ZXh0KCcyZCcpO1xuICAgICAgICBkZWJ1Z0xhYmVsVGV4ID0gbmV3IFRIUkVFLkNhbnZhc1RleHR1cmUoZGVidWdMYWJlbENhbnZhcyk7XG4gICAgICAgIGRlYnVnTGFiZWxUZXguY29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuICAgICAgICBjb25zdCBzcE1hdCA9IG5ldyBUSFJFRS5TcHJpdGVNYXRlcmlhbCh7XG4gICAgICAgICAgbWFwOiBkZWJ1Z0xhYmVsVGV4LFxuICAgICAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgICAgICAgIGRlcHRoVGVzdDogZmFsc2UsXG4gICAgICAgIH0pO1xuICAgICAgICBkZWJ1Z0xhYmVsU3ByaXRlID0gbmV3IFRIUkVFLlNwcml0ZShzcE1hdCk7XG4gICAgICAgIGRlYnVnTGFiZWxTcHJpdGUucG9zaXRpb24uc2V0KDAsIDMuMjUsIDApO1xuICAgICAgICBkZWJ1Z0xhYmVsU3ByaXRlLnNjYWxlLnNldCgyLjUsIDAuNjIsIDEpO1xuICAgICAgICBkZWJ1Z0xhYmVsU3ByaXRlLnJlbmRlck9yZGVyID0gMjA7XG4gICAgICAgIGRlYnVnTGFiZWxTcHJpdGUudmlzaWJsZSA9IGZhbHNlO1xuICAgICAgICBjbG9uZS5hZGQoZGVidWdMYWJlbFNwcml0ZSk7XG4gICAgICB9XG5cbiAgICAgIC8vIDYuIFNvZnQgYXNwaGFsdCBibG9iIHNoYWRvdyByZXVzaW5nIHNoYXJlZCBnZW9tZXRyeSAmIG1hdGVyaWFsXG4gICAgICBjb25zdCBibG9iU2hhZG93ID0gbmV3IFRIUkVFLk1lc2godGhpcy5ibG9iU2hhZG93R2VvLCB0aGlzLmJsb2JTaGFkb3dNYXQpO1xuICAgICAgYmxvYlNoYWRvdy5zY2FsZS5zZXQoMS42NSwgMSwgMi44NSk7XG4gICAgICB0aGlzLnNjZW5lLmFkZChibG9iU2hhZG93KTtcblxuICAgICAgdGhpcy5zY2VuZS5hZGQoY2xvbmUpO1xuICAgICAgdGhpcy5yaXZhbHMucHVzaCh7XG4gICAgICAgIGNoYXJhY3RlcjogY2hhcixcbiAgICAgICAgczogMjAsXG4gICAgICAgIGxhdGVyYWw6IENBUlJJQUdFV0FZX0NFTlRFUiArIGNoYXIucHJlZmVycmVkTGFuZU9mZnNldCAqIDQuOCxcbiAgICAgICAgdGFyZ2V0TGF0ZXJhbDogQ0FSUklBR0VXQVlfQ0VOVEVSICsgY2hhci5wcmVmZXJyZWRMYW5lT2Zmc2V0ICogNC44LFxuICAgICAgICBoZWlnaHQ6IDAsXG4gICAgICAgIHZ5OiAwLFxuICAgICAgICBhaXJib3JuZTogZmFsc2UsXG4gICAgICAgIGFpclBpdGNoOiAwLFxuICAgICAgICBzcGVlZDogMCxcbiAgICAgICAgbGVhbjogMCxcbiAgICAgICAgbGFuZVRpbWVyOiAwLjggKyBpZHggKiAwLjM1LFxuICAgICAgICBsaW5lUGhhc2U6IGlkeCAqIDEuMzcsXG4gICAgICAgIG9uY29taW5nOiBmYWxzZSxcbiAgICAgICAgb25jb21pbmdUaW1lcjogMCxcbiAgICAgICAgcnViYmVyQmFuZE11bHQ6IDEuMCxcbiAgICAgICAgaW5GYXJBaGVhZEJhbmQ6IGZhbHNlLFxuICAgICAgICBuaXRybzogMzUsXG4gICAgICAgIHR1cmJvQWN0aXZlOiBmYWxzZSxcbiAgICAgICAgbml0cm9Nb2RlOiAnbm9uZScsXG4gICAgICAgIHR1cmJvVGltZXI6IDAsXG4gICAgICAgIHR1cmJvQ29vbGRvd246IDIuNSArIGlkeCAqIDAuOSxcbiAgICAgICAgbGFuZGluZ0Jvb3N0VGltZXI6IDAsXG4gICAgICAgIGJvb3N0VmlzdWFsVGltZXI6IDAsXG4gICAgICAgIHJlY2VudERvZGdlVGltZXI6IDAsXG4gICAgICAgIHJlY2VudEN1cnZlVGltZXI6IDAsXG4gICAgICAgIHNlZWtpbmdUYXJnZXQ6ICdub25lJyxcbiAgICAgICAgcGlja3VwQ29vbGRvd25zOiBuZXcgTWFwKCksXG4gICAgICAgIHJhbXBDb29sZG93bnM6IG5ldyBNYXAoKSxcbiAgICAgICAgbWlzdGFrZVRpbWVyOiAwLFxuICAgICAgICBtZXNoOiBjbG9uZSxcbiAgICAgICAgd2hlZWxGcm9udDogY2xvbmUuZ2V0T2JqZWN0QnlOYW1lKCdXaGVlbEZyb250JykgPz8gbnVsbCxcbiAgICAgICAgd2hlZWxSZWFyOiBjbG9uZS5nZXRPYmplY3RCeU5hbWUoJ1doZWVsUmVhcicpID8/IG51bGwsXG4gICAgICAgIG1hcmtlcjogbWFya2VyR3JvdXAsXG4gICAgICAgIGZsYW1lTGVmdCxcbiAgICAgICAgZmxhbWVSaWdodCxcbiAgICAgICAgZmxhbWVPdXRlck1hdCxcbiAgICAgICAgZmxhbWVJbm5lck1hdCxcbiAgICAgICAgbml0cm9UcmFpbE1lc2gsXG4gICAgICAgIG5pdHJvVHJhaWxNYXQsXG4gICAgICAgIHRyYWlsTWF0LFxuICAgICAgICB1bmRlcmdsb3dNYXQ6IGdsb3dNYXQsXG4gICAgICAgIGJsb2JTaGFkb3csXG4gICAgICAgIGRlYnVnTGFiZWxTcHJpdGUsXG4gICAgICAgIGRlYnVnTGFiZWxDYW52YXMsXG4gICAgICAgIGRlYnVnTGFiZWxDdHgsXG4gICAgICAgIGRlYnVnTGFiZWxUZXgsXG4gICAgICAgIGRlYnVnTGFiZWxMYXN0S2V5OiAnJyxcbiAgICAgIH0pO1xuICAgIH0pO1xuICB9XG5cbiAgcHJpdmF0ZSBwbGFjZVJpdmFsc09uR3JpZCgpOiB2b2lkIHtcbiAgICAvLyBHcmlkIHN0YXJ0IGZvciA1IHJpdmFscyBsaW5lZCB1cCBpbiB3aWRlciwgbW9yZSBzcGFjZWQtb3V0IE1vdG9HUC1zdHlsZSBib3hlcyBhaGVhZCBvZiB0aGUgcGxheWVyXG4gICAgY29uc3QgZ3JpZFNsb3RzID0gW1xuICAgICAgeyBzOiA0MCwgbGF0OiA1LjggfSxcbiAgICAgIHsgczogMzQsIGxhdDogMTIuNiB9LFxuICAgICAgeyBzOiAyOCwgbGF0OiA1LjggfSxcbiAgICAgIHsgczogMjIsIGxhdDogMTIuNiB9LFxuICAgICAgeyBzOiAxNiwgbGF0OiA1LjggfSxcbiAgICBdO1xuICAgIHRoaXMucml2YWxzLmZvckVhY2goKHIsIGkpID0+IHtcbiAgICAgIGNvbnN0IHNsb3QgPSBncmlkU2xvdHNbaV0gPz8geyBzOiAxNiArIGkgKiA2LCBsYXQ6IENBUlJJQUdFV0FZX0NFTlRFUiB9O1xuICAgICAgci5zID0gc2xvdC5zO1xuICAgICAgci5sYXRlcmFsID0gc2xvdC5sYXQ7XG4gICAgICByLnRhcmdldExhdGVyYWwgPSBDQVJSSUFHRVdBWV9DRU5URVIgKyByLmNoYXJhY3Rlci5wcmVmZXJyZWRMYW5lT2Zmc2V0ICogNC44O1xuICAgICAgci5oZWlnaHQgPSAwO1xuICAgICAgci52eSA9IDA7XG4gICAgICByLmFpcmJvcm5lID0gZmFsc2U7XG4gICAgICByLmFpclBpdGNoID0gMDtcbiAgICAgIHIuc3BlZWQgPSAwO1xuICAgICAgci5sZWFuID0gMDtcbiAgICAgIHIubGFuZVRpbWVyID0gMC43ICsgaSAqIDAuMztcbiAgICAgIHIub25jb21pbmcgPSBmYWxzZTtcbiAgICAgIHIub25jb21pbmdUaW1lciA9IDA7XG4gICAgICByLnJ1YmJlckJhbmRNdWx0ID0gMS4wO1xuICAgICAgci5pbkZhckFoZWFkQmFuZCA9IGZhbHNlO1xuICAgICAgci5uaXRybyA9IDM1O1xuICAgICAgci50dXJib0FjdGl2ZSA9IGZhbHNlO1xuICAgICAgci5uaXRyb01vZGUgPSAnbm9uZSc7XG4gICAgICByLnR1cmJvVGltZXIgPSAwO1xuICAgICAgci50dXJib0Nvb2xkb3duID0gMi41ICsgaSAqIDAuOTtcbiAgICAgIHIubGFuZGluZ0Jvb3N0VGltZXIgPSAwO1xuICAgICAgci5ib29zdFZpc3VhbFRpbWVyID0gMDtcbiAgICAgIHIucmVjZW50RG9kZ2VUaW1lciA9IDA7XG4gICAgICByLnJlY2VudEN1cnZlVGltZXIgPSAwO1xuICAgICAgci5zZWVraW5nVGFyZ2V0ID0gJ25vbmUnO1xuICAgICAgci5waWNrdXBDb29sZG93bnMuY2xlYXIoKTtcbiAgICAgIHIucmFtcENvb2xkb3ducy5jbGVhcigpO1xuICAgICAgci5taXN0YWtlVGltZXIgPSAwO1xuICAgICAgci5mbGFtZUxlZnQudmlzaWJsZSA9IGZhbHNlO1xuICAgICAgci5mbGFtZVJpZ2h0LnZpc2libGUgPSBmYWxzZTtcbiAgICAgIHIubml0cm9UcmFpbE1lc2gudmlzaWJsZSA9IGZhbHNlO1xuICAgICAgci50cmFpbE1hdC5jb2xvci5zZXRIZXgoci5jaGFyYWN0ZXIuY29sb3JzLmFjY2VudEhleCk7XG4gICAgICByLnRyYWlsTWF0Lm9wYWNpdHkgPSAwLjY1O1xuICAgICAgci51bmRlcmdsb3dNYXQuY29sb3Iuc2V0SGV4KHIuY2hhcmFjdGVyLmNvbG9ycy5hY2NlbnRIZXgpO1xuICAgICAgci51bmRlcmdsb3dNYXQub3BhY2l0eSA9IDAuNTI7XG4gICAgICByLmRlYnVnTGFiZWxMYXN0S2V5ID0gJyc7XG4gICAgICBpZiAoci5kZWJ1Z0xhYmVsU3ByaXRlKSB7XG4gICAgICAgIHIuZGVidWdMYWJlbFNwcml0ZS52aXNpYmxlID0gZmFsc2U7XG4gICAgICB9XG4gICAgfSk7XG4gIH1cblxuICBwcml2YXRlIHNldHVwVHJhZmZpYyh0ZW1wbGF0ZTogVEhSRUUuR3JvdXApOiB2b2lkIHtcbiAgICAvLyBIaWdoLWNvbnRyYXN0IGJyaWdodCB3aGl0ZSwgcGVhcmwsIHNpbHZlciwgYW5kIGxpZ2h0IGdyZXkgY2l2aWxpYW4gY2FyIGZpbmlzaGVzIHNvIHNpbGhvdWV0dGVzIHBvcCBjbGVhcmx5IGFnYWluc3QgZGFyayBhc3BoYWx0XG4gICAgY29uc3QgY29sb3JzID0gWzB4ZmZmZmZmLCAweGYxZjVmOSwgMHhlMmU4ZjAsIDB4ZDhlMWViLCAweGY4ZmFmYywgMHhjYmQ1ZTEsIDB4ZTZlY2Y0XTtcbiAgICAvLyBSZWR1Y2VkIHRyYWZmaWMgY291bnQgKDEwIGNhcnMgdG90YWw6IDUgb25jb21pbmcgb24gbGVmdCBjYXJyaWFnZXdheSwgNSBmb3J3YXJkIG9uIHJpZ2h0IGNhcnJpYWdld2F5KVxuICAgIGNvbnN0IGNvdW50ID0gMTA7XG4gICAgY29uc3QgbGFuZXMgPSBbLTEzLjAsIC01LjQsIDUuNCwgMTMuMF07XG5cbiAgICAvLyBSZXVzZSBzaGFyZWQgbWF0ZXJpYWxzIGFjcm9zcyBhbGwgY2l2aWxpYW4gdHJhZmZpYyBjYXJzICh6ZXJvIGR1cGxpY2F0ZSBwZXItY2FyIG1hdGVyaWFsIGFsbG9jYXRpb25zKVxuICAgIGNvbnN0IGJvZHlNYXRDYWNoZSA9IG5ldyBNYXA8bnVtYmVyLCBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbD4oKTtcbiAgICBsZXQgc2hhcmVkVHJpbU1hdDogVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwgfCBudWxsID0gbnVsbDtcbiAgICBsZXQgc2hhcmVkR2xhc3NNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsIHwgbnVsbCA9IG51bGw7XG5cbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IGNvdW50OyBpKyspIHtcbiAgICAgIGNvbnN0IGNsb25lID0gdGVtcGxhdGUuY2xvbmUodHJ1ZSk7XG4gICAgICBjb25zdCBoZXggPSBjb2xvcnNbaSAlIGNvbG9ycy5sZW5ndGhdO1xuICAgICAgY2xvbmUudHJhdmVyc2UoKG8pID0+IHtcbiAgICAgICAgaWYgKG8gaW5zdGFuY2VvZiBUSFJFRS5NZXNoKSB7XG4gICAgICAgICAgY29uc3QgbWF0ID0gby5tYXRlcmlhbCBhcyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbDtcbiAgICAgICAgICBpZiAoIW1hdCB8fCAhbWF0Lm5hbWUpIHJldHVybjtcbiAgICAgICAgICBpZiAobWF0Lm5hbWUgPT09ICdIZWFkbGlnaHQnKSB7XG4gICAgICAgICAgICBvLm1hdGVyaWFsID0gdGhpcy5zaGFyZWRIZWFkbGlnaHRNYXQ7XG4gICAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ1RhaWxsaWdodCcpIHtcbiAgICAgICAgICAgIG8ubWF0ZXJpYWwgPSB0aGlzLnNoYXJlZFRhaWxsaWdodE1hdDtcbiAgICAgICAgICB9IGVsc2UgaWYgKG1hdC5uYW1lID09PSAnQ2FyQm9keScpIHtcbiAgICAgICAgICAgIGxldCB0aW50ZWQgPSBib2R5TWF0Q2FjaGUuZ2V0KGhleCk7XG4gICAgICAgICAgICBpZiAoIXRpbnRlZCkge1xuICAgICAgICAgICAgICB0aW50ZWQgPSBtYXQuY2xvbmUoKTtcbiAgICAgICAgICAgICAgdGludGVkLmNvbG9yLnNldEhleChoZXgpO1xuICAgICAgICAgICAgICB0aW50ZWQubWV0YWxuZXNzID0gMC4yMjtcbiAgICAgICAgICAgICAgdGludGVkLnJvdWdobmVzcyA9IDAuMjg7XG4gICAgICAgICAgICAgIHRpbnRlZC5lbWlzc2l2ZS5zZXRIZXgoaGV4KTtcbiAgICAgICAgICAgICAgdGludGVkLmVtaXNzaXZlSW50ZW5zaXR5ID0gMC4xNjtcbiAgICAgICAgICAgICAgYm9keU1hdENhY2hlLnNldChoZXgsIHRpbnRlZCk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBvLm1hdGVyaWFsID0gdGludGVkO1xuICAgICAgICAgIH0gZWxzZSBpZiAobWF0Lm5hbWUgPT09ICdDYXJUcmltJykge1xuICAgICAgICAgICAgaWYgKCFzaGFyZWRUcmltTWF0KSB7XG4gICAgICAgICAgICAgIHNoYXJlZFRyaW1NYXQgPSBtYXQuY2xvbmUoKTtcbiAgICAgICAgICAgICAgc2hhcmVkVHJpbU1hdC5jb2xvci5zZXRIZXgoMHg1MjVhNjgpO1xuICAgICAgICAgICAgICBzaGFyZWRUcmltTWF0LnJvdWdobmVzcyA9IDAuNDU7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBvLm1hdGVyaWFsID0gc2hhcmVkVHJpbU1hdDtcbiAgICAgICAgICB9IGVsc2UgaWYgKG1hdC5uYW1lID09PSAnQ2FyR2xhc3MnKSB7XG4gICAgICAgICAgICBpZiAoIXNoYXJlZEdsYXNzTWF0KSB7XG4gICAgICAgICAgICAgIHNoYXJlZEdsYXNzTWF0ID0gbWF0LmNsb25lKCk7XG4gICAgICAgICAgICAgIHNoYXJlZEdsYXNzTWF0LmNvbG9yLnNldEhleCgweDJjM2U1YSk7XG4gICAgICAgICAgICAgIHNoYXJlZEdsYXNzTWF0Lm1ldGFsbmVzcyA9IDAuMzU7XG4gICAgICAgICAgICAgIHNoYXJlZEdsYXNzTWF0LnJvdWdobmVzcyA9IDAuMTI7XG4gICAgICAgICAgICAgIHNoYXJlZEdsYXNzTWF0LmVtaXNzaXZlLnNldEhleCgweDI2MWQzOCk7XG4gICAgICAgICAgICAgIHNoYXJlZEdsYXNzTWF0LmVtaXNzaXZlSW50ZW5zaXR5ID0gMC4xODtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIG8ubWF0ZXJpYWwgPSBzaGFyZWRHbGFzc01hdDtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH0pO1xuXG4gICAgICAvLyBTb2Z0IGNpcmN1bGFyL292YWwgYXNwaGFsdCBibG9iIHNoYWRvdyBiZW5lYXRoIGVhY2ggdHJhZmZpYyBjYXIgKHNoYXJlZCBnZW9tZXRyeSAmIG1hdGVyaWFsKVxuICAgICAgY29uc3QgYmxvYlNoYWRvdyA9IG5ldyBUSFJFRS5NZXNoKHRoaXMuYmxvYlNoYWRvd0dlbywgdGhpcy5ibG9iU2hhZG93TWF0KTtcbiAgICAgIGJsb2JTaGFkb3cucG9zaXRpb24uc2V0KDAsIDAuMDM1LCAwKTtcbiAgICAgIGJsb2JTaGFkb3cuc2NhbGUuc2V0KDMuMCwgMSwgNS42KTtcbiAgICAgIGNsb25lLmFkZChibG9iU2hhZG93KTtcblxuICAgICAgY29uc3QgbGFuZUlkeCA9IGkgJSBsYW5lcy5sZW5ndGg7XG4gICAgICBjb25zdCBvbmNvbWluZyA9IGxhbmVJZHggPCAyOyAvLyBMZWZ0IHR3byBsYW5lcyBvbmNvbWluZywgcmlnaHQgdHdvIGxhbmVzIGZvcndhcmRcbiAgICAgIHRoaXMuc2NlbmUuYWRkKGNsb25lKTtcbiAgICAgIHRoaXMudHJhZmZpYy5wdXNoKHtcbiAgICAgICAgczogMTQwICsgKGkgLyBjb3VudCkgKiAodGhpcy50cmFjay50b3RhbExlbmd0aCAtIDE4MCksXG4gICAgICAgIGxhdGVyYWw6IGxhbmVzW2xhbmVJZHhdLFxuICAgICAgICBzcGVlZDogb25jb21pbmcgPyAtKDE3LjUgKyAoaSAlIDMpICogMi41KSA6IDIwLjAgKyAoaSAlIDMpICogMi41LFxuICAgICAgICBuZWFyTWlzc2VkOiBmYWxzZSxcbiAgICAgICAgbWVzaDogY2xvbmUsXG4gICAgICB9KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHNldHVwUG9saWNlKHRlbXBsYXRlOiBUSFJFRS5Hcm91cCk6IHZvaWQge1xuICAgIC8vIFBvb2wgb2YgMyByZWFyLXB1cnN1aXQgcG9saWNlIGludGVyY2VwdG9ycyBzaGFyaW5nIGdlb21ldHJpZXMgJiBzeW5jaHJvbml6ZWQgc2lyZW4gbWF0ZXJpYWxzXG4gICAgY29uc3QgZ3JvdW5kR2xvd0dlbyA9IG5ldyBUSFJFRS5DaXJjbGVHZW9tZXRyeSgzLjQsIDIwKTtcbiAgICBncm91bmRHbG93R2VvLnJvdGF0ZVgoLU1hdGguUEkgLyAyKTtcbiAgICBjb25zdCBoYWxvR2VvID0gbmV3IFRIUkVFLlNwaGVyZUdlb21ldHJ5KDAuNjgsIDEyLCAxMCk7XG4gICAgY29uc3QgYmVhY29uR2VvID0gbmV3IFRIUkVFLk9jdGFoZWRyb25HZW9tZXRyeSgwLjM0LCAwKTtcblxuICAgIGNvbnN0IHJlZEdsb3dNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmYxYTMzLFxuICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICBvcGFjaXR5OiAwLjQ1LFxuICAgICAgYmxlbmRpbmc6IFRIUkVFLkFkZGl0aXZlQmxlbmRpbmcsXG4gICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICB9KTtcbiAgICBjb25zdCBibHVlR2xvd01hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHgxYTc1ZmYsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuNDUsXG4gICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuICAgIGNvbnN0IHJlZEhhbG9NYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmYyMjQ0LFxuICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICBvcGFjaXR5OiAwLjU1LFxuICAgICAgYmxlbmRpbmc6IFRIUkVFLkFkZGl0aXZlQmxlbmRpbmcsXG4gICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICB9KTtcbiAgICBjb25zdCBibHVlSGFsb01hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHgyMjg4ZmYsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuNTUsXG4gICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuICAgIHRoaXMucG9saWNlQmVhY29uTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmMjI0NCxcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC45LFxuICAgIH0pO1xuXG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCAzOyBpKyspIHtcbiAgICAgIGNvbnN0IGNsb25lID0gdGVtcGxhdGUuY2xvbmUodHJ1ZSk7XG5cbiAgICAgIGNsb25lLnRyYXZlcnNlKChvKSA9PiB7XG4gICAgICAgIGlmIChvIGluc3RhbmNlb2YgVEhSRUUuTWVzaCkge1xuICAgICAgICAgIGNvbnN0IG1hdCA9IG8ubWF0ZXJpYWwgYXMgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gICAgICAgICAgaWYgKCFtYXQgfHwgIW1hdC5uYW1lKSByZXR1cm47XG4gICAgICAgICAgaWYgKG1hdC5uYW1lID09PSAnSGVhZGxpZ2h0Jykge1xuICAgICAgICAgICAgby5tYXRlcmlhbCA9IHRoaXMuc2hhcmVkSGVhZGxpZ2h0TWF0O1xuICAgICAgICAgIH0gZWxzZSBpZiAobWF0Lm5hbWUgPT09ICdUYWlsbGlnaHQnKSB7XG4gICAgICAgICAgICBvLm1hdGVyaWFsID0gdGhpcy5zaGFyZWRUYWlsbGlnaHRNYXQ7XG4gICAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ1RhaWxsaWdodEFtYmVyJykge1xuICAgICAgICAgICAgby5tYXRlcmlhbCA9IHRoaXMuc2hhcmVkVGFpbGxpZ2h0QW1iZXJNYXQ7XG4gICAgICAgICAgfSBlbHNlIGlmIChtYXQubmFtZSA9PT0gJ0xpZ2h0QmFyUmVkJykge1xuICAgICAgICAgICAgaWYgKCF0aGlzLnBvbGljZVJlZE1hdCkgdGhpcy5wb2xpY2VSZWRNYXQgPSBtYXQuY2xvbmUoKTtcbiAgICAgICAgICAgIG8ubWF0ZXJpYWwgPSB0aGlzLnBvbGljZVJlZE1hdDtcbiAgICAgICAgICB9IGVsc2UgaWYgKG1hdC5uYW1lID09PSAnTGlnaHRCYXJCbHVlJykge1xuICAgICAgICAgICAgaWYgKCF0aGlzLnBvbGljZUJsdWVNYXQpIHRoaXMucG9saWNlQmx1ZU1hdCA9IG1hdC5jbG9uZSgpO1xuICAgICAgICAgICAgby5tYXRlcmlhbCA9IHRoaXMucG9saWNlQmx1ZU1hdDtcbiAgICAgICAgICB9IGVsc2UgaWYgKG1hdC5uYW1lID09PSAnTGlnaHRCYXJXaGl0ZScpIHtcbiAgICAgICAgICAgIGlmICghdGhpcy5wb2xpY2VXaGl0ZU1hdCkgdGhpcy5wb2xpY2VXaGl0ZU1hdCA9IG1hdC5jbG9uZSgpO1xuICAgICAgICAgICAgby5tYXRlcmlhbCA9IHRoaXMucG9saWNlV2hpdGVNYXQ7XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICB9KTtcblxuICAgICAgLy8gU29mdCBhc3BoYWx0IGJsb2Igc2hhZG93IGJlbmVhdGggZWFjaCBwb2xpY2UgaW50ZXJjZXB0b3IgKHNoYXJlZCBnZW9tZXRyeSAmIG1hdGVyaWFsKVxuICAgICAgY29uc3QgYmxvYlNoYWRvdyA9IG5ldyBUSFJFRS5NZXNoKHRoaXMuYmxvYlNoYWRvd0dlbywgdGhpcy5ibG9iU2hhZG93TWF0KTtcbiAgICAgIGJsb2JTaGFkb3cucG9zaXRpb24uc2V0KDAsIDAuMDM1LCAwKTtcbiAgICAgIGJsb2JTaGFkb3cuc2NhbGUuc2V0KDMuMSwgMSwgNS44KTtcbiAgICAgIGNsb25lLmFkZChibG9iU2hhZG93KTtcblxuICAgICAgLy8gQWx0ZXJuYXRpbmcgcmVkICYgYmx1ZSBzaXJlbiBsaWdodCBwb29scyBwcm9qZWN0ZWQgb24gdGhlIGFzcGhhbHRcbiAgICAgIGNvbnN0IHJlZEdsb3cgPSBuZXcgVEhSRUUuTWVzaChncm91bmRHbG93R2VvLCByZWRHbG93TWF0KTtcbiAgICAgIHJlZEdsb3cucG9zaXRpb24uc2V0KC0xLjEsIDAuMDgsIC0wLjIpO1xuICAgICAgY2xvbmUuYWRkKHJlZEdsb3cpO1xuXG4gICAgICBjb25zdCBibHVlR2xvdyA9IG5ldyBUSFJFRS5NZXNoKGdyb3VuZEdsb3dHZW8sIGJsdWVHbG93TWF0KTtcbiAgICAgIGJsdWVHbG93LnBvc2l0aW9uLnNldCgxLjEsIDAuMDgsIC0wLjIpO1xuICAgICAgY2xvbmUuYWRkKGJsdWVHbG93KTtcblxuICAgICAgLy8gQnJpZ2h0IHZvbHVtZXRyaWMgaGFsbyBvcmJzIG92ZXIgdGhlIHJvb2YgbGlnaHRiYXIgc28gY3J1aXNlcnMgc3RhbmQgb3V0XG4gICAgICBjb25zdCByZWRIYWxvID0gbmV3IFRIUkVFLk1lc2goaGFsb0dlbywgcmVkSGFsb01hdCk7XG4gICAgICByZWRIYWxvLnBvc2l0aW9uLnNldCgtMC40NiwgMS42NiwgLTAuMTQpO1xuICAgICAgY2xvbmUuYWRkKHJlZEhhbG8pO1xuXG4gICAgICBjb25zdCBibHVlSGFsbyA9IG5ldyBUSFJFRS5NZXNoKGhhbG9HZW8sIGJsdWVIYWxvTWF0KTtcbiAgICAgIGJsdWVIYWxvLnBvc2l0aW9uLnNldCgwLjQ2LCAxLjY2LCAtMC4xNCk7XG4gICAgICBjbG9uZS5hZGQoYmx1ZUhhbG8pO1xuXG4gICAgICAvLyBGbG9hdGluZyBmbGFzaGluZyBwb2xpY2UgZGlhbW9uZCBiZWFjb24gYWJvdmUgY3J1aXNlclxuICAgICAgY29uc3QgYmVhY29uID0gbmV3IFRIUkVFLk1lc2goYmVhY29uR2VvLCB0aGlzLnBvbGljZUJlYWNvbk1hdCk7XG4gICAgICBiZWFjb24ucG9zaXRpb24uc2V0KDAsIDIuNzUsIC0wLjE0KTtcbiAgICAgIGNsb25lLmFkZChiZWFjb24pO1xuXG4gICAgICBjbG9uZS52aXNpYmxlID0gZmFsc2U7XG4gICAgICB0aGlzLnNjZW5lLmFkZChjbG9uZSk7XG4gICAgICB0aGlzLnBvbGljZS5wdXNoKHtcbiAgICAgICAgc3RhdGU6ICdpbmFjdGl2ZScsXG4gICAgICAgIGFjdGl2ZTogZmFsc2UsXG4gICAgICAgIHM6IC0yMDAsXG4gICAgICAgIGxhdGVyYWw6IGkgJSAyID09PSAwID8gNS40IDogMTMuMCxcbiAgICAgICAgc3BlZWQ6IDYwLFxuICAgICAgICBhdHRhY2tTaWRlOiBpICUgMiA9PT0gMCA/IC0xIDogMSxcbiAgICAgICAgYXR0YWNrVGltZXI6IDAsXG4gICAgICAgIHJhbUNvb2xkb3duOiAwLFxuICAgICAgICBzdHVuVGltZXI6IDAsXG4gICAgICAgIG1lc2g6IGNsb25lLFxuICAgICAgICByZWRHbG93LFxuICAgICAgICBibHVlR2xvdyxcbiAgICAgICAgcmVkSGFsbyxcbiAgICAgICAgYmx1ZUhhbG8sXG4gICAgICAgIGJlYWNvbixcbiAgICAgIH0pO1xuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgc2V0dXBIZWxpY29wdGVyKHRlbXBsYXRlOiBUSFJFRS5Hcm91cCk6IHZvaWQge1xuICAgIGNvbnN0IGhlbGkgPSB0ZW1wbGF0ZS5jbG9uZSh0cnVlKTtcbiAgICB0aGlzLmhlbGlHcm91cCA9IGhlbGk7XG4gICAgdGhpcy5oZWxpTWFpblJvdG9yID0gaGVsaS5nZXRPYmplY3RCeU5hbWUoJ01haW5Sb3RvcicpID8/IG51bGw7XG4gICAgdGhpcy5oZWxpVGFpbFJvdG9yID0gaGVsaS5nZXRPYmplY3RCeU5hbWUoJ1RhaWxSb3RvcicpID8/IG51bGw7XG5cbiAgICAvLyBWaXNpYmxlIHZvbHVtZXRyaWMtc3R5bGUgc3BvdGxpZ2h0IGNvbmUgcG9pbnRpbmcgZG93bndhcmQgb250byB0aGUgaGlnaHdheVxuICAgIGNvbnN0IGNvbmVHZW8gPSBuZXcgVEhSRUUuQ29uZUdlb21ldHJ5KDYuOCwgMjQsIDIwLCAxLCB0cnVlKTtcbiAgICBjb25lR2VvLnRyYW5zbGF0ZSgwLCAtMTIsIDApO1xuICAgIGNvbnN0IGNvbmVNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmZmMmNjLFxuICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICBvcGFjaXR5OiAwLjE0LFxuICAgICAgc2lkZTogVEhSRUUuRG91YmxlU2lkZSxcbiAgICAgIGJsZW5kaW5nOiBUSFJFRS5BZGRpdGl2ZUJsZW5kaW5nLFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgfSk7XG4gICAgdGhpcy5oZWxpU3BvdENvbmUgPSBuZXcgVEhSRUUuTWVzaChjb25lR2VvLCBjb25lTWF0KTtcbiAgICB0aGlzLmhlbGlTcG90Q29uZS5wb3NpdGlvbi5zZXQoMCwgMC41LCAxLjgpO1xuICAgIGhlbGkuYWRkKHRoaXMuaGVsaVNwb3RDb25lKTtcblxuICAgIHRoaXMuc2NlbmUuYWRkKGhlbGkpO1xuXG4gICAgLy8gUG9vbCBvZiA2IGdsb3dpbmcgcmVkIGhlbGljb3B0ZXIgZmxhcmVzIHdpdGggYnJpZ2h0IGVtYmVyIHRpcCAmIHB1bHNpbmcgZ3JvdW5kIHJpbmdcbiAgICBjb25zdCBmbGFyZUdlbyA9IG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMTgsIDAuMjIsIDAuNjgsIDgpO1xuICAgIGNvbnN0IGZsYXJlTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmMjI0NCxcbiAgICAgIGVtaXNzaXZlOiAweGZmMWUzYyxcbiAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiA1LjIsXG4gICAgfSk7XG4gICAgY29uc3QgdGlwR2VvID0gbmV3IFRIUkVFLlNwaGVyZUdlb21ldHJ5KDAuMjgsIDgsIDgpO1xuICAgIGNvbnN0IHRpcE1hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhmZmE4YjgsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuOTIsXG4gICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuICAgIGNvbnN0IHJpbmdHZW8gPSBuZXcgVEhSRUUuUmluZ0dlb21ldHJ5KDAuNDUsIDEuNTUsIDE4KTtcbiAgICByaW5nR2VvLnJvdGF0ZVgoLU1hdGguUEkgLyAyKTtcbiAgICBjb25zdCByaW5nTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmM2I1OCxcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC42OCxcbiAgICAgIHNpZGU6IFRIUkVFLkRvdWJsZVNpZGUsXG4gICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuXG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCA2OyBpKyspIHtcbiAgICAgIGNvbnN0IGcgPSBuZXcgVEhSRUUuR3JvdXAoKTtcbiAgICAgIGNvbnN0IHN0aWNrID0gbmV3IFRIUkVFLk1lc2goZmxhcmVHZW8sIGZsYXJlTWF0KTtcbiAgICAgIHN0aWNrLnBvc2l0aW9uLnkgPSAwLjM0O1xuICAgICAgY29uc3QgdGlwID0gbmV3IFRIUkVFLk1lc2godGlwR2VvLCB0aXBNYXQpO1xuICAgICAgdGlwLnBvc2l0aW9uLnkgPSAwLjY4O1xuICAgICAgY29uc3QgcmluZyA9IG5ldyBUSFJFRS5NZXNoKHJpbmdHZW8sIHJpbmdNYXQpO1xuICAgICAgcmluZy5wb3NpdGlvbi55ID0gMC4wODtcbiAgICAgIGcuYWRkKHN0aWNrLCB0aXAsIHJpbmcpO1xuICAgICAgZy52aXNpYmxlID0gZmFsc2U7XG4gICAgICB0aGlzLnNjZW5lLmFkZChnKTtcbiAgICAgIHRoaXMuZmxhcmVzLnB1c2goe1xuICAgICAgICBhY3RpdmU6IGZhbHNlLFxuICAgICAgICBzOiAwLFxuICAgICAgICBsYXRlcmFsOiAwLFxuICAgICAgICB5OiAwLFxuICAgICAgICB2eTogMCxcbiAgICAgICAgbGlmZTogMCxcbiAgICAgICAgc21va2VUaW1lcjogMCxcbiAgICAgICAgbWVzaDogZyxcbiAgICAgICAgcmluZyxcbiAgICAgIH0pO1xuICAgIH1cblxuICAgIC8vIFBvb2wgb2YgNTYgc3R5bGl6ZWQgcmlzaW5nICYgZmFkaW5nIHNtb2tlIHB1ZmZzIHNoYXJpbmcgMng2IG9wYWNpdHktYnVja2V0ZWQgbWF0ZXJpYWxzICgxMiB0b3RhbCB2cyA1NilcbiAgICBjb25zdCBzbW9rZUdlbyA9IG5ldyBUSFJFRS5JY29zYWhlZHJvbkdlb21ldHJ5KDAuMzIsIDEpO1xuICAgIGNvbnN0IHNtb2tlQ29sb3JzID0gWzB4ZmZjZmQ4LCAweGY0ZWRmMl07XG4gICAgY29uc3Qgb3BhY2l0eVN0ZXBzID0gWzAuMTAsIDAuMjAsIDAuMzAsIDAuNDIsIDAuNTIsIDAuNjJdO1xuICAgIHRoaXMuZmxhcmVTbW9rZU1hdHMgPSBbXG4gICAgICBvcGFjaXR5U3RlcHMubWFwKFxuICAgICAgICAob3BhY2l0eSkgPT5cbiAgICAgICAgICBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgICAgICAgY29sb3I6IHNtb2tlQ29sb3JzWzBdLFxuICAgICAgICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICAgICAgICBvcGFjaXR5LFxuICAgICAgICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgICAgICAgfSlcbiAgICAgICksXG4gICAgICBvcGFjaXR5U3RlcHMubWFwKFxuICAgICAgICAob3BhY2l0eSkgPT5cbiAgICAgICAgICBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgICAgICAgY29sb3I6IHNtb2tlQ29sb3JzWzFdLFxuICAgICAgICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICAgICAgICBvcGFjaXR5LFxuICAgICAgICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgICAgICAgfSlcbiAgICAgICksXG4gICAgXTtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IDU2OyBpKyspIHtcbiAgICAgIGNvbnN0IHRvbmU6IDAgfCAxID0gaSAlIDMgPT09IDAgPyAwIDogMTtcbiAgICAgIGNvbnN0IHB1ZmYgPSBuZXcgVEhSRUUuTWVzaChzbW9rZUdlbywgdGhpcy5mbGFyZVNtb2tlTWF0c1t0b25lXVtvcGFjaXR5U3RlcHMubGVuZ3RoIC0gMV0pO1xuICAgICAgcHVmZi52aXNpYmxlID0gZmFsc2U7XG4gICAgICB0aGlzLnNjZW5lLmFkZChwdWZmKTtcbiAgICAgIHRoaXMuZmxhcmVTbW9rZS5wdXNoKHtcbiAgICAgICAgbWVzaDogcHVmZixcbiAgICAgICAgdG9uZSxcbiAgICAgICAgdmVsOiBuZXcgVEhSRUUuVmVjdG9yMygpLFxuICAgICAgICBsaWZlOiAwLFxuICAgICAgICBtYXhMaWZlOiAxLjAsXG4gICAgICAgIGJhc2VTY2FsZTogMS4wLFxuICAgICAgfSk7XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBlbWl0RmxhcmVTbW9rZSh3b3JsZFBvczogVEhSRUUuVmVjdG9yMyk6IHZvaWQge1xuICAgIGZvciAoY29uc3QgcCBvZiB0aGlzLmZsYXJlU21va2UpIHtcbiAgICAgIGlmIChwLmxpZmUgPD0gMCkge1xuICAgICAgICBwLm1heExpZmUgPSAwLjg1ICsgTWF0aC5yYW5kb20oKSAqIDAuMzI7XG4gICAgICAgIHAubGlmZSA9IHAubWF4TGlmZTtcbiAgICAgICAgcC5iYXNlU2NhbGUgPSAwLjcyICsgTWF0aC5yYW5kb20oKSAqIDAuNDg7XG4gICAgICAgIHAubWVzaC5wb3NpdGlvbi5zZXQoXG4gICAgICAgICAgd29ybGRQb3MueCArIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIDAuMjQsXG4gICAgICAgICAgd29ybGRQb3MueSArIDAuNjIsXG4gICAgICAgICAgd29ybGRQb3MueiArIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIDAuMjRcbiAgICAgICAgKTtcbiAgICAgICAgcC52ZWwuc2V0KFxuICAgICAgICAgIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIDEuMTUsXG4gICAgICAgICAgMi4zICsgTWF0aC5yYW5kb20oKSAqIDEuMzUsXG4gICAgICAgICAgKE1hdGgucmFuZG9tKCkgLSAwLjUpICogMS4xNVxuICAgICAgICApO1xuICAgICAgICBwLm1lc2guc2NhbGUuc2V0U2NhbGFyKDAuMzggKiBwLmJhc2VTY2FsZSk7XG4gICAgICAgIGNvbnN0IGJ1Y2tldHMgPSB0aGlzLmZsYXJlU21va2VNYXRzW3AudG9uZV07XG4gICAgICAgIHAubWVzaC5tYXRlcmlhbCA9IGJ1Y2tldHNbYnVja2V0cy5sZW5ndGggLSAxXTtcbiAgICAgICAgcC5tZXNoLnZpc2libGUgPSB0cnVlO1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBzZXR1cFBpY2t1cHModGVtcGxhdGU6IFRIUkVFLkdyb3VwKTogdm9pZCB7XG4gICAgY29uc3QgY291bnQgPSAxODtcbiAgICAvLyBQbGFjZSBwaWNrdXBzIGNsZWFubHkgYWNyb3NzIHdpZGVyIGxhbmVzICsgb2NjYXNpb25hbCBvbmNvbWluZyAmIGJlYWNoZnJvbnQgc2lkZXdhbGsgYm9udXNlc1xuICAgIGNvbnN0IGxhbmVzID0gWzUuMCwgOS4yLCAxMy40LCA1LjQsIDEyLjgsIC05LjIsIDE5LjRdO1xuICAgIGNvbnN0IGhhbG9HZW8gPSBuZXcgVEhSRUUuU3BoZXJlR2VvbWV0cnkoMC41MiwgMTIsIDEwKTtcbiAgICBjb25zdCBoYWxvTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweDQ0ZjRmZixcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC40OCxcbiAgICAgIGJsZW5kaW5nOiBUSFJFRS5BZGRpdGl2ZUJsZW5kaW5nLFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgfSk7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCBjb3VudDsgaSsrKSB7XG4gICAgICBjb25zdCBjbG9uZSA9IHRlbXBsYXRlLmNsb25lKHRydWUpO1xuICAgICAgY29uc3QgcHVsc2VIYWxvID0gbmV3IFRIUkVFLk1lc2goaGFsb0dlbywgaGFsb01hdCk7XG4gICAgICBwdWxzZUhhbG8udmlzaWJsZSA9IGZhbHNlO1xuICAgICAgY2xvbmUuYWRkKHB1bHNlSGFsbyk7XG4gICAgICB0aGlzLnNjZW5lLmFkZChjbG9uZSk7XG4gICAgICB0aGlzLnBpY2t1cHMucHVzaCh7XG4gICAgICAgIGlkOiBpLFxuICAgICAgICBzOiA2NSArIChpIC8gY291bnQpICogKHRoaXMudHJhY2sudG90YWxMZW5ndGggLSA4NSksXG4gICAgICAgIGxhdGVyYWw6IGxhbmVzW2kgJSBsYW5lcy5sZW5ndGhdLFxuICAgICAgICBhY3RpdmU6IHRydWUsXG4gICAgICAgIHJlc3Bhd25UaW1lcjogMCxcbiAgICAgICAgcHVsc2VUaW1lcjogMCxcbiAgICAgICAgbWVzaDogY2xvbmUsXG4gICAgICAgIHB1bHNlSGFsbyxcbiAgICAgIH0pO1xuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgc2V0dXBTaWRld2Fsa1Byb3BzKCk6IHZvaWQge1xuICAgIC8vIFNoYXJlZCBtYXRlcmlhbHMgJiBnZW9tZXRyaWVzIGZvciBsaWdodHdlaWdodCwgY29sb3JmdWwgZGVzdHJ1Y3RpYmxlIGJlYWNoZnJvbnQgJiBzaWRld2FsayBwcm9wc1xuICAgIGNvbnN0IHdvb2RNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoeyBjb2xvcjogMHg5YzZiNDMsIHJvdWdobmVzczogMC44IH0pO1xuICAgIGNvbnN0IHdoaXRlTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHsgY29sb3I6IDB4ZjdmNWYwLCByb3VnaG5lc3M6IDAuNTUgfSk7XG4gICAgY29uc3QgbWV0YWxNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoeyBjb2xvcjogMHhkMGQ2ZGUsIG1ldGFsbmVzczogMC43LCByb3VnaG5lc3M6IDAuMyB9KTtcbiAgICBjb25zdCBjb25lT3JhbmdlTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmNWExZixcbiAgICAgIGVtaXNzaXZlOiAweGZmM2IwMCxcbiAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiAwLjI4LFxuICAgICAgcm91Z2huZXNzOiAwLjQ1LFxuICAgIH0pO1xuXG4gICAgY29uc3QgY2Fub3B5UGFsZXR0ZSA9IFsweGZmMmU5MywgMHgwMGQyZmYsIDB4ZmZiMzAwLCAweDAwZTY3NiwgMHhmZjVlNjJdO1xuICAgIGNvbnN0IGNhbm9weU1hdHMgPSBjYW5vcHlQYWxldHRlLm1hcChcbiAgICAgIChoZXgpID0+XG4gICAgICAgIG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICAgICAgY29sb3I6IGhleCxcbiAgICAgICAgICByb3VnaG5lc3M6IDAuNjIsXG4gICAgICAgICAgc2lkZTogVEhSRUUuRG91YmxlU2lkZSxcbiAgICAgICAgfSlcbiAgICApO1xuXG4gICAgY29uc3QgcG9zdEdlbyA9IG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMDYsIDAuMDYsIDIuMywgNik7XG4gICAgY29uc3QgY291bnRlckdlbyA9IG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgyLjEsIDAuOTUsIDEuMCk7XG4gICAgY29uc3Qgcm9vZkdlbyA9IG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgyLjUsIDAuMTQsIDEuOCk7XG4gICAgY29uc3Qgc3RyaXBlR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDIuNTIsIDAuMTYsIDAuMzUpO1xuXG4gICAgY29uc3QgdW1iUG9sZUdlbyA9IG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMDQsIDAuMDQsIDIuMjUsIDYpO1xuICAgIGNvbnN0IHVtYlRvcEdlbyA9IG5ldyBUSFJFRS5Db25lR2VvbWV0cnkoMS40NSwgMC41MiwgOCk7XG5cbiAgICBjb25zdCBjaGFpckJhc2VHZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkoMC43NiwgMC4yNCwgMS41NSk7XG4gICAgY29uc3QgY2hhaXJCYWNrR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDAuNzYsIDAuNzIsIDAuMTQpO1xuXG4gICAgY29uc3QgY29uZUJhc2VHZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkoMC41NCwgMC4wOCwgMC41NCk7XG4gICAgY29uc3QgY29uZUJvZHlHZW8gPSBuZXcgVEhSRUUuQ29uZUdlb21ldHJ5KDAuMjIsIDAuNzgsIDgpO1xuICAgIGNvbnN0IGNvbmVTdHJpcGVHZW8gPSBuZXcgVEhSRUUuQ3lsaW5kZXJHZW9tZXRyeSgwLjExLCAwLjE2LCAwLjE4LCA4KTtcblxuICAgIGNvbnN0IG1ha2VQcm9wTWVzaCA9IChraW5kOiBTaWRld2Fsa1Byb3BLaW5kLCBjb2xvcklkeDogbnVtYmVyKTogVEhSRUUuR3JvdXAgPT4ge1xuICAgICAgY29uc3QgZyA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuICAgICAgY29uc3QgY01hdCA9IGNhbm9weU1hdHNbY29sb3JJZHggJSBjYW5vcHlNYXRzLmxlbmd0aF07XG5cbiAgICAgIGlmIChraW5kID09PSAnYmFycmFjYScpIHtcbiAgICAgICAgLy8gQmVhY2gga2lvc2sgLyBzdGFsbCAoYmFycmFjYSBkZSBwcmFpYSkgd2l0aCBjb3VudGVyLCA0IGJhbWJvbyBwb3N0cyAmIHN0cmlwZWQgYXduaW5nXG4gICAgICAgIGNvbnN0IGNvdW50ZXIgPSBuZXcgVEhSRUUuTWVzaChjb3VudGVyR2VvLCB3b29kTWF0KTtcbiAgICAgICAgY291bnRlci5wb3NpdGlvbi5zZXQoMCwgMC40OCwgMCk7XG4gICAgICAgIGNvdW50ZXIuY2FzdFNoYWRvdyA9IHRydWU7XG4gICAgICAgIGcuYWRkKGNvdW50ZXIpO1xuXG4gICAgICAgIGZvciAoY29uc3QgcHggb2YgWy0xLjAsIDEuMF0pIHtcbiAgICAgICAgICBmb3IgKGNvbnN0IHB6IG9mIFstMC42NSwgMC42NV0pIHtcbiAgICAgICAgICAgIGNvbnN0IHAgPSBuZXcgVEhSRUUuTWVzaChwb3N0R2VvLCB3b29kTWF0KTtcbiAgICAgICAgICAgIHAucG9zaXRpb24uc2V0KHB4LCAxLjE1LCBweik7XG4gICAgICAgICAgICBnLmFkZChwKTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgICAgY29uc3Qgcm9vZiA9IG5ldyBUSFJFRS5NZXNoKHJvb2ZHZW8sIGNNYXQpO1xuICAgICAgICByb29mLnBvc2l0aW9uLnNldCgwLCAyLjM0LCAwKTtcbiAgICAgICAgcm9vZi5yb3RhdGlvbi54ID0gMC4wODtcbiAgICAgICAgcm9vZi5jYXN0U2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgZy5hZGQocm9vZik7XG5cbiAgICAgICAgY29uc3Qgc3RyaXBlID0gbmV3IFRIUkVFLk1lc2goc3RyaXBlR2VvLCB3aGl0ZU1hdCk7XG4gICAgICAgIHN0cmlwZS5wb3NpdGlvbi5zZXQoMCwgMi4zNiwgMCk7XG4gICAgICAgIHN0cmlwZS5yb3RhdGlvbi54ID0gMC4wODtcbiAgICAgICAgZy5hZGQoc3RyaXBlKTtcbiAgICAgIH0gZWxzZSBpZiAoa2luZCA9PT0gJ2d1YXJkYXNvbCcpIHtcbiAgICAgICAgLy8gQmVhY2ggdW1icmVsbGEgKGd1YXJkYS1zb2wpXG4gICAgICAgIGNvbnN0IHBvbGUgPSBuZXcgVEhSRUUuTWVzaCh1bWJQb2xlR2VvLCBtZXRhbE1hdCk7XG4gICAgICAgIHBvbGUucG9zaXRpb24uc2V0KDAsIDEuMTIsIDApO1xuICAgICAgICBnLmFkZChwb2xlKTtcbiAgICAgICAgY29uc3QgdG9wID0gbmV3IFRIUkVFLk1lc2godW1iVG9wR2VvLCBjTWF0KTtcbiAgICAgICAgdG9wLnBvc2l0aW9uLnNldCgwLCAyLjIyLCAwKTtcbiAgICAgICAgdG9wLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICBnLmFkZCh0b3ApO1xuICAgICAgfSBlbHNlIGlmIChraW5kID09PSAnY2FkZWlyYScpIHtcbiAgICAgICAgLy8gQmVhY2ggbG91bmdlIGNoYWlyIChjYWRlaXJhIGRlIHByYWlhKVxuICAgICAgICBjb25zdCBiYXNlID0gbmV3IFRIUkVFLk1lc2goY2hhaXJCYXNlR2VvLCBjTWF0KTtcbiAgICAgICAgYmFzZS5wb3NpdGlvbi5zZXQoMCwgMC4zMCwgMCk7XG4gICAgICAgIGNvbnN0IGJhY2sgPSBuZXcgVEhSRUUuTWVzaChjaGFpckJhY2tHZW8sIHdoaXRlTWF0KTtcbiAgICAgICAgYmFjay5wb3NpdGlvbi5zZXQoMCwgMC42MiwgLTAuNjIpO1xuICAgICAgICBiYWNrLnJvdGF0aW9uLnggPSAtMC4zNTtcbiAgICAgICAgZy5hZGQoYmFzZSwgYmFjayk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICAvLyBUcmFmZmljIGNvbmUgKGNvbmUpXG4gICAgICAgIGNvbnN0IGNCYXNlID0gbmV3IFRIUkVFLk1lc2goY29uZUJhc2VHZW8sIGNvbmVPcmFuZ2VNYXQpO1xuICAgICAgICBjQmFzZS5wb3NpdGlvbi5zZXQoMCwgMC4wNCwgMCk7XG4gICAgICAgIGNvbnN0IGNCb2R5ID0gbmV3IFRIUkVFLk1lc2goY29uZUJvZHlHZW8sIGNvbmVPcmFuZ2VNYXQpO1xuICAgICAgICBjQm9keS5wb3NpdGlvbi5zZXQoMCwgMC40MiwgMCk7XG4gICAgICAgIGNvbnN0IGNTdHJpcGUgPSBuZXcgVEhSRUUuTWVzaChjb25lU3RyaXBlR2VvLCB3aGl0ZU1hdCk7XG4gICAgICAgIGNTdHJpcGUucG9zaXRpb24uc2V0KDAsIDAuNDgsIDApO1xuICAgICAgICBnLmFkZChjQmFzZSwgY0JvZHksIGNTdHJpcGUpO1xuICAgICAgfVxuICAgICAgcmV0dXJuIGc7XG4gICAgfTtcblxuICAgIGNvbnN0IGtpbmRzUmlnaHQ6IFNpZGV3YWxrUHJvcEtpbmRbXSA9IFsnYmFycmFjYScsICdndWFyZGFzb2wnLCAnY2FkZWlyYScsICdndWFyZGFzb2wnLCAnY29uZSddO1xuICAgIGNvbnN0IHNUZW1wID0gdGhpcy50cmFjay5zYW1wbGUoMCk7XG4gICAgY29uc3QgYmFzaXMgPSBuZXcgVEhSRUUuTWF0cml4NCgpO1xuICAgIGxldCBpZCA9IDA7XG5cbiAgICAvLyA0MCBwcm9wcyBhbG9uZyB0aGUgcmlnaHQgYmVhY2hmcm9udCBzaWRld2FsayAoY2FsXHUwMEU3YWRhIGRhIHByYWlhKVxuICAgIGNvbnN0IHJpZ2h0Q291bnQgPSA0MDtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IHJpZ2h0Q291bnQ7IGkrKykge1xuICAgICAgY29uc3QgcyA9IDQ4ICsgKGkgLyByaWdodENvdW50KSAqICh0aGlzLnRyYWNrLnRvdGFsTGVuZ3RoIC0gNjUpO1xuICAgICAgY29uc3Qga2luZCA9IGtpbmRzUmlnaHRbaSAlIGtpbmRzUmlnaHQubGVuZ3RoXTtcbiAgICAgIGNvbnN0IGxhdGVyYWwgPVxuICAgICAgICBraW5kID09PSAnYmFycmFjYSdcbiAgICAgICAgICA/IFJPQURfSEFMRl9XSURUSCArIDMuNFxuICAgICAgICAgIDoga2luZCA9PT0gJ2NvbmUnXG4gICAgICAgICAgPyBST0FEX0hBTEZfV0lEVEggKyAxLjNcbiAgICAgICAgICA6IFJPQURfSEFMRl9XSURUSCArIDIuMiArICgoaSAqIDcpICUgMykgKiAwLjk7XG4gICAgICBjb25zdCByYWRpdXMgPSBraW5kID09PSAnYmFycmFjYScgPyAxLjg1IDoga2luZCA9PT0gJ2d1YXJkYXNvbCcgPyAxLjM1IDogMS4wNTtcblxuICAgICAgY29uc3QgbWVzaCA9IG1ha2VQcm9wTWVzaChraW5kLCBpKTtcbiAgICAgIHRoaXMudHJhY2suc2FtcGxlKHMsIHNUZW1wKTtcbiAgICAgIGNvbnN0IGhvbWVQb3MgPSBzVGVtcC5wb3NcbiAgICAgICAgLmNsb25lKClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihzVGVtcC5yaWdodCwgbGF0ZXJhbClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihzVGVtcC51cCwgMC4xMSk7XG4gICAgICBiYXNpcy5tYWtlQmFzaXMoc1RlbXAucmlnaHQuY2xvbmUoKS5uZWdhdGUoKSwgc1RlbXAudXAsIHNUZW1wLnRhbmdlbnQpO1xuICAgICAgY29uc3QgaG9tZVF1YXQgPSBuZXcgVEhSRUUuUXVhdGVybmlvbigpLnNldEZyb21Sb3RhdGlvbk1hdHJpeChiYXNpcyk7XG5cbiAgICAgIG1lc2gucG9zaXRpb24uY29weShob21lUG9zKTtcbiAgICAgIG1lc2gucXVhdGVybmlvbi5jb3B5KGhvbWVRdWF0KTtcbiAgICAgIHRoaXMuc2NlbmUuYWRkKG1lc2gpO1xuXG4gICAgICB0aGlzLnNpZGV3YWxrUHJvcHMucHVzaCh7XG4gICAgICAgIGlkOiBpZCsrLFxuICAgICAgICBraW5kLFxuICAgICAgICBzLFxuICAgICAgICBsYXRlcmFsLFxuICAgICAgICByYWRpdXMsXG4gICAgICAgIGhpdDogZmFsc2UsXG4gICAgICAgIHJlc3Bhd25UaW1lcjogMCxcbiAgICAgICAgbWVzaCxcbiAgICAgICAgaG9tZVBvcyxcbiAgICAgICAgaG9tZVF1YXQsXG4gICAgICAgIHZlbDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICAgICAgYW5nVmVsOiBuZXcgVEhSRUUuVmVjdG9yMygpLFxuICAgICAgfSk7XG4gICAgfVxuXG4gICAgLy8gMTYgY29uZXMgJiB1bWJyZWxsYXMgYWxvbmcgdGhlIGxlZnQgKGNpdHkpIHNpZGV3YWxrXG4gICAgY29uc3QgbGVmdENvdW50ID0gMTY7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCBsZWZ0Q291bnQ7IGkrKykge1xuICAgICAgY29uc3QgcyA9IDkwICsgKGkgLyBsZWZ0Q291bnQpICogKHRoaXMudHJhY2sudG90YWxMZW5ndGggLSAxMTApO1xuICAgICAgY29uc3Qga2luZDogU2lkZXdhbGtQcm9wS2luZCA9IGkgJSAzID09PSAwID8gJ2d1YXJkYXNvbCcgOiAnY29uZSc7XG4gICAgICBjb25zdCBsYXRlcmFsID0gLShST0FEX0hBTEZfV0lEVEggKyAoa2luZCA9PT0gJ2NvbmUnID8gMS40IDogMi45KSk7XG4gICAgICBjb25zdCByYWRpdXMgPSBraW5kID09PSAnZ3VhcmRhc29sJyA/IDEuMzUgOiAxLjA1O1xuXG4gICAgICBjb25zdCBtZXNoID0gbWFrZVByb3BNZXNoKGtpbmQsIGkgKyAyKTtcbiAgICAgIHRoaXMudHJhY2suc2FtcGxlKHMsIHNUZW1wKTtcbiAgICAgIGNvbnN0IGhvbWVQb3MgPSBzVGVtcC5wb3NcbiAgICAgICAgLmNsb25lKClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihzVGVtcC5yaWdodCwgbGF0ZXJhbClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihzVGVtcC51cCwgMC4xMSk7XG4gICAgICBiYXNpcy5tYWtlQmFzaXMoc1RlbXAucmlnaHQuY2xvbmUoKS5uZWdhdGUoKSwgc1RlbXAudXAsIHNUZW1wLnRhbmdlbnQpO1xuICAgICAgY29uc3QgaG9tZVF1YXQgPSBuZXcgVEhSRUUuUXVhdGVybmlvbigpLnNldEZyb21Sb3RhdGlvbk1hdHJpeChiYXNpcyk7XG5cbiAgICAgIG1lc2gucG9zaXRpb24uY29weShob21lUG9zKTtcbiAgICAgIG1lc2gucXVhdGVybmlvbi5jb3B5KGhvbWVRdWF0KTtcbiAgICAgIHRoaXMuc2NlbmUuYWRkKG1lc2gpO1xuXG4gICAgICB0aGlzLnNpZGV3YWxrUHJvcHMucHVzaCh7XG4gICAgICAgIGlkOiBpZCsrLFxuICAgICAgICBraW5kLFxuICAgICAgICBzLFxuICAgICAgICBsYXRlcmFsLFxuICAgICAgICByYWRpdXMsXG4gICAgICAgIGhpdDogZmFsc2UsXG4gICAgICAgIHJlc3Bhd25UaW1lcjogMCxcbiAgICAgICAgbWVzaCxcbiAgICAgICAgaG9tZVBvcyxcbiAgICAgICAgaG9tZVF1YXQsXG4gICAgICAgIHZlbDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICAgICAgYW5nVmVsOiBuZXcgVEhSRUUuVmVjdG9yMygpLFxuICAgICAgfSk7XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBzZXR1cFNwYXJrcygpOiB2b2lkIHtcbiAgICBjb25zdCBnZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkoMC4xMiwgMC4xMiwgMC40NSk7XG4gICAgY29uc3QgbWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmY2M0NCxcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC45LFxuICAgICAgYmxlbmRpbmc6IFRIUkVFLkFkZGl0aXZlQmxlbmRpbmcsXG4gICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICB9KTtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IDQyOyBpKyspIHtcbiAgICAgIGNvbnN0IG0gPSBuZXcgVEhSRUUuTWVzaChnZW8sIG1hdCk7XG4gICAgICBtLnZpc2libGUgPSBmYWxzZTtcbiAgICAgIHRoaXMuc2NlbmUuYWRkKG0pO1xuICAgICAgdGhpcy5zcGFya3MucHVzaCh7XG4gICAgICAgIG1lc2g6IG0sXG4gICAgICAgIHZlbDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICAgICAgbGlmZTogMCxcbiAgICAgICAgbWF4TGlmZTogMC40LFxuICAgICAgfSk7XG4gICAgfVxuXG4gICAgLy8gUG9vbCBvZiA0OCBhZGRpdGl2ZSBlbmVyZ3kgcGFydGljbGVzIGZvciByaXZhbCBwaWNrdXAgcHVsc2VzICYgcml2YWwgbml0cm8gdHJhaWxzXG4gICAgY29uc3QgZUdlbyA9IG5ldyBUSFJFRS5JY29zYWhlZHJvbkdlb21ldHJ5KDAuMTUsIDApO1xuICAgIHRoaXMuZW5lcmd5TWF0Q3lhbiA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHg0OGY1ZmYsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuOTIsXG4gICAgICBibGVuZGluZzogVEhSRUUuQWRkaXRpdmVCbGVuZGluZyxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuICAgIHRoaXMuZW5lcmd5TWF0UmVkID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmNzcyMixcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC45MixcbiAgICAgIGJsZW5kaW5nOiBUSFJFRS5BZGRpdGl2ZUJsZW5kaW5nLFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgfSk7XG4gICAgdGhpcy5lbmVyZ3lNYXRCbHVlID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweDM4YjZmZixcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC45NSxcbiAgICAgIGJsZW5kaW5nOiBUSFJFRS5BZGRpdGl2ZUJsZW5kaW5nLFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgfSk7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCA0ODsgaSsrKSB7XG4gICAgICBjb25zdCBlbSA9IG5ldyBUSFJFRS5NZXNoKGVHZW8sIHRoaXMuZW5lcmd5TWF0Q3lhbik7XG4gICAgICBlbS52aXNpYmxlID0gZmFsc2U7XG4gICAgICB0aGlzLnNjZW5lLmFkZChlbSk7XG4gICAgICB0aGlzLmVuZXJneVBhcnRpY2xlcy5wdXNoKHtcbiAgICAgICAgbWVzaDogZW0sXG4gICAgICAgIHZlbDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICAgICAgbGlmZTogMCxcbiAgICAgICAgbWF4TGlmZTogMC40NSxcbiAgICAgIH0pO1xuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgZW1pdFNwYXJrcyh3b3JsZFBvczogVEhSRUUuVmVjdG9yMywgY291bnQ6IG51bWJlciwgc3ByZWFkID0gNSk6IHZvaWQge1xuICAgIGxldCBzcGF3bmVkID0gMDtcbiAgICBmb3IgKGNvbnN0IHNwIG9mIHRoaXMuc3BhcmtzKSB7XG4gICAgICBpZiAoc3AubGlmZSA8PSAwKSB7XG4gICAgICAgIHNwLmxpZmUgPSAwLjI1ICsgTWF0aC5yYW5kb20oKSAqIDAuMjI7XG4gICAgICAgIHNwLm1heExpZmUgPSBzcC5saWZlO1xuICAgICAgICBzcC5tZXNoLnBvc2l0aW9uLmNvcHkod29ybGRQb3MpO1xuICAgICAgICBzcC52ZWwuc2V0KFxuICAgICAgICAgIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIHNwcmVhZCxcbiAgICAgICAgICAxLjUgKyBNYXRoLnJhbmRvbSgpICogNC41LFxuICAgICAgICAgIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIHNwcmVhZFxuICAgICAgICApO1xuICAgICAgICBzcC5tZXNoLnZpc2libGUgPSB0cnVlO1xuICAgICAgICBzcGF3bmVkKys7XG4gICAgICAgIGlmIChzcGF3bmVkID49IGNvdW50KSBicmVhaztcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGVtaXRFbmVyZ3lQYXJ0aWNsZXMoXG4gICAgd29ybGRQb3M6IFRIUkVFLlZlY3RvcjMsXG4gICAgY291bnQ6IG51bWJlcixcbiAgICB0b25lOiAnY3lhbicgfCAncmVkJyB8ICdibHVlJyxcbiAgICBzcHJlYWQgPSA1LjVcbiAgKTogdm9pZCB7XG4gICAgY29uc3QgbWF0ID1cbiAgICAgIHRvbmUgPT09ICdibHVlJyA/IHRoaXMuZW5lcmd5TWF0Qmx1ZSA6IHRvbmUgPT09ICdyZWQnID8gdGhpcy5lbmVyZ3lNYXRSZWQgOiB0aGlzLmVuZXJneU1hdEN5YW47XG4gICAgaWYgKCFtYXQpIHJldHVybjtcbiAgICBsZXQgc3Bhd25lZCA9IDA7XG4gICAgZm9yIChjb25zdCBlcCBvZiB0aGlzLmVuZXJneVBhcnRpY2xlcykge1xuICAgICAgaWYgKGVwLmxpZmUgPD0gMCkge1xuICAgICAgICBlcC5saWZlID0gMC4yOCArIE1hdGgucmFuZG9tKCkgKiAwLjI0O1xuICAgICAgICBlcC5tYXhMaWZlID0gZXAubGlmZTtcbiAgICAgICAgZXAubWVzaC5tYXRlcmlhbCA9IG1hdDtcbiAgICAgICAgZXAubWVzaC5wb3NpdGlvbi5jb3B5KHdvcmxkUG9zKTtcbiAgICAgICAgZXAubWVzaC5zY2FsZS5zZXRTY2FsYXIoMS4wKTtcbiAgICAgICAgZXAudmVsLnNldChcbiAgICAgICAgICAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiBzcHJlYWQsXG4gICAgICAgICAgMS42ICsgTWF0aC5yYW5kb20oKSAqIDMuOCxcbiAgICAgICAgICAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiBzcHJlYWRcbiAgICAgICAgKTtcbiAgICAgICAgZXAubWVzaC52aXNpYmxlID0gdHJ1ZTtcbiAgICAgICAgc3Bhd25lZCsrO1xuICAgICAgICBpZiAoc3Bhd25lZCA+PSBjb3VudCkgYnJlYWs7XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgcHVibGljIHN0YXJ0UmFjZSgpOiB2b2lkIHtcbiAgICB0aGlzLmF1ZGlvLnVubG9jaygpO1xuICAgIHRoaXMucmVzZXRSYWNlU3RhdGUodHJ1ZSk7XG4gICAgdGhpcy5zY3JlZW4gPSAncGxheWluZyc7XG4gICAgdGhpcy5jYWxsYmFja3Mub25TY3JlZW5DaGFuZ2UoJ3BsYXlpbmcnKTtcbiAgICB0aGlzLmNhbGxiYWNrcy5vbkh1ZFVwZGF0ZSh0aGlzLmdldFNuYXBzaG90KCkpO1xuICB9XG5cbiAgcHVibGljIHBhdXNlKCk6IHZvaWQge1xuICAgIGlmICh0aGlzLnNjcmVlbiAhPT0gJ3BsYXlpbmcnKSByZXR1cm47XG4gICAgdGhpcy5zY3JlZW4gPSAncGF1c2VkJztcbiAgICB0aGlzLmF1ZGlvLnVwZGF0ZUNvbnRpbnVvdXMoMCwgZmFsc2UsIDAsIGZhbHNlLCBmYWxzZSwgMCk7XG4gICAgdGhpcy5jYWxsYmFja3Mub25TY3JlZW5DaGFuZ2UoJ3BhdXNlZCcpO1xuICAgIHRoaXMuY2FsbGJhY2tzLm9uSHVkVXBkYXRlKHRoaXMuZ2V0U25hcHNob3QoKSk7XG4gIH1cblxuICBwdWJsaWMgcmVzdW1lKCk6IHZvaWQge1xuICAgIGlmICh0aGlzLnNjcmVlbiAhPT0gJ3BhdXNlZCcpIHJldHVybjtcbiAgICB0aGlzLmF1ZGlvLnVubG9jaygpO1xuICAgIHRoaXMuc2NyZWVuID0gJ3BsYXlpbmcnO1xuICAgIHRoaXMuY2FsbGJhY2tzLm9uU2NyZWVuQ2hhbmdlKCdwbGF5aW5nJyk7XG4gICAgdGhpcy5jYWxsYmFja3Mub25IdWRVcGRhdGUodGhpcy5nZXRTbmFwc2hvdCgpKTtcbiAgfVxuXG4gIHB1YmxpYyBzZXRNdXNpY0dlbnJlKGdlbnJlOiBNdXNpY0dlbnJlKTogdm9pZCB7XG4gICAgdGhpcy5hdWRpby5zZXRHZW5yZShnZW5yZSk7XG4gICAgdGhpcy5jYWxsYmFja3Mub25NdXNpY0NoYW5nZShnZW5yZSk7XG4gIH1cblxuICBwdWJsaWMgY3ljbGVDYW1lcmEoKTogQ2FtZXJhTW9kZSB7XG4gICAgY29uc3QgaWR4ID0gQ0FNRVJBX09SREVSLmluZGV4T2YodGhpcy5jYW1lcmFNb2RlKTtcbiAgICBjb25zdCBuZXh0ID0gQ0FNRVJBX09SREVSWyhpZHggKyAxKSAlIENBTUVSQV9PUkRFUi5sZW5ndGhdO1xuICAgIHRoaXMuc2V0Q2FtZXJhTW9kZShuZXh0KTtcbiAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoYENcdTAwQzJNRVJBOiAke0NBTUVSQV9MQUJFTFNbbmV4dF19YCwgJ2N5YW4nKTtcbiAgICByZXR1cm4gbmV4dDtcbiAgfVxuXG4gIHB1YmxpYyBzZXRDYW1lcmFNb2RlKG1vZGU6IENhbWVyYU1vZGUpOiB2b2lkIHtcbiAgICB0aGlzLmNhbWVyYU1vZGUgPSBtb2RlO1xuICAgIHRoaXMuY2FsbGJhY2tzLm9uQ2FtZXJhQ2hhbmdlKG1vZGUpO1xuICAgIHRoaXMuY2FsbGJhY2tzLm9uSHVkVXBkYXRlKHRoaXMuZ2V0U25hcHNob3QoKSk7XG4gIH1cblxuICBwdWJsaWMgc2V0TW9iaWxlQ29udHJvbE1vZGUobW9kZTogTW9iaWxlQ29udHJvbE1vZGUpOiB2b2lkIHtcbiAgICB0aGlzLmlucHV0LnNldE1vYmlsZUNvbnRyb2xNb2RlKG1vZGUpO1xuICAgIHRoaXMuY2FsbGJhY2tzLm9uSHVkVXBkYXRlKHRoaXMuZ2V0U25hcHNob3QoKSk7XG4gIH1cblxuICBwdWJsaWMgc2V0UmlkZXIocmlkZXJJZDogUmlkZXJJZCk6IHZvaWQge1xuICAgIGNvbnN0IHZhbGlkID0gQ0hBUkFDVEVSUy5zb21lKChjKSA9PiBjLmlkID09PSByaWRlcklkICYmIGMucGxheWFibGUpO1xuICAgIGlmICghdmFsaWQgfHwgdGhpcy5yaWRlcklkID09PSByaWRlcklkKSByZXR1cm47XG4gICAgdGhpcy5yaWRlcklkID0gcmlkZXJJZDtcbiAgICB0aGlzLnJlYnVpbGRQbGF5ZXJCaWtlKCk7XG4gICAgaWYgKHRoaXMuc2NyZWVuICE9PSAncGxheWluZycpIHtcbiAgICAgIHRoaXMucmVidWlsZFJpdmFscygpO1xuICAgICAgdGhpcy5wbGFjZVJpdmFsc09uR3JpZCgpO1xuICAgICAgdGhpcy5zeW5jVmlzdWFscygwKTtcbiAgICB9XG4gICAgdGhpcy5jYWxsYmFja3Mub25IdWRVcGRhdGUodGhpcy5nZXRTbmFwc2hvdCgpKTtcbiAgfVxuXG4gIHB1YmxpYyBzZXRCaWtlKGJpa2VJZDogQmlrZUlkKTogdm9pZCB7XG4gICAgaWYgKHRoaXMuYmlrZUlkID09PSBiaWtlSWQpIHJldHVybjtcbiAgICB0aGlzLmJpa2VJZCA9IGJpa2VJZDtcbiAgICB0aGlzLnJlYnVpbGRQbGF5ZXJCaWtlKCk7XG4gICAgdGhpcy5jYWxsYmFja3Mub25IdWRVcGRhdGUodGhpcy5nZXRTbmFwc2hvdCgpKTtcbiAgfVxuXG4gIHByaXZhdGUgcmVzZXRSYWNlU3RhdGUoYWN0aXZlUmFjZTogYm9vbGVhbik6IHZvaWQge1xuICAgIC8vIFBsYXllciBsaW5lcyB1cCBpbiBzbG90IDYgb2YgdGhlIHN0YWdnZXJlZCBzdGFydGluZyBncmlkIGZhY2luZyB0aGUgSlVOSU9SUyBNT1RPIFJBQ0lORyBnYW50cnlcbiAgICB0aGlzLnBTID0gMTA7XG4gICAgdGhpcy5wTGF0ZXJhbCA9IDEyLjY7XG4gICAgdGhpcy5wTGF0VmVsID0gMDtcbiAgICB0aGlzLnBIZWlnaHQgPSAwO1xuICAgIHRoaXMucFZ5ID0gMDtcbiAgICB0aGlzLnBTcGVlZCA9IDA7XG4gICAgdGhpcy5wTGVhbiA9IDA7XG4gICAgdGhpcy5wRHJpZnRBbmdsZSA9IDA7XG4gICAgdGhpcy5wQWlyUGl0Y2ggPSAwO1xuICAgIHRoaXMucFR1cmJvID0gMzU7XG4gICAgdGhpcy5wVHVyYm9BY3RpdmUgPSBmYWxzZTtcbiAgICB0aGlzLnBOaXRyb01vZGUgPSAnbm9uZSc7XG4gICAgdGhpcy5uaXRyb0J0bldhc0Rvd24gPSBmYWxzZTtcbiAgICB0aGlzLm5pdHJvSG9sZFRpbWUgPSAwO1xuICAgIHRoaXMubml0cm9MYXN0VGFwVGltZSA9IC0xMDtcbiAgICB0aGlzLm5pdHJvUHJlVGFwQW1vdW50ID0gMDtcbiAgICB0aGlzLm5pdHJvTG9uZ1RyaWdnZXJlZCA9IGZhbHNlO1xuICAgIHRoaXMubml0cm9CdXJzdFRpbWVyID0gMDtcbiAgICB0aGlzLnBXYW50ZWQgPSAwO1xuICAgIHRoaXMucFdhbnRlZERlY2F5RGVsYXkgPSAwO1xuICAgIHRoaXMucG9saWNlU3Bhd25UaW1lciA9IDE0LjA7XG4gICAgdGhpcy5wb2xpY2VDYWxsb3V0Q29vbGRvd24gPSAwO1xuICAgIHRoaXMucERyaWZ0aW5nID0gZmFsc2U7XG4gICAgdGhpcy5wQWlyYm9ybmUgPSBmYWxzZTtcbiAgICB0aGlzLnBJbnZ1bG4gPSAwO1xuICAgIHRoaXMucEJvdW5jZUNvb2xkb3duID0gMDtcbiAgICB0aGlzLnBQcm9wQ2FsbG91dENvb2xkb3duID0gMDtcbiAgICB0aGlzLnBTaGFrZSA9IDA7XG4gICAgdGhpcy5wU2NvcmUgPSAwO1xuICAgIHRoaXMucFJhY2VUaW1lID0gMDtcbiAgICB0aGlzLnBUb3BTcGVlZEttaCA9IDA7XG4gICAgdGhpcy5wTmVhck1pc3NlcyA9IDA7XG4gICAgdGhpcy5wTGFzdExhcEFubm91bmNlZCA9IDE7XG4gICAgdGhpcy5wUG9zID0gNjtcbiAgICB0aGlzLmhlbGlGbGFyZVRpbWVyID0gMy41O1xuXG4gICAgLy8gU3RhcnRpbmcgZ3JpZCBjb3VudGRvd24gKGJyaWVmIDMtMi0xLUpcdTAwQzEhIHNlcXVlbmNlKVxuICAgIHRoaXMuY291bnRkb3duVGltZXIgPSBhY3RpdmVSYWNlID8gMi40IDogMDtcbiAgICB0aGlzLmxhc3RDb3VudGRvd25TdGFnZSA9ICcnO1xuICAgIHRoaXMuZ29CYW5uZXJUaW1lciA9IDA7XG4gICAgdGhpcy50cmFjay5zZXRTdGFydExpZ2h0cyhhY3RpdmVSYWNlID8gJzMnIDogJ2lkbGUnKTtcbiAgICB0aGlzLmNhbGxiYWNrcy5vbkNvdW50ZG93bj8uKGFjdGl2ZVJhY2UgPyAnMycgOiBudWxsLCBmYWxzZSk7XG5cbiAgICAvLyBFbnN1cmUgdGhlIDUgcml2YWxzIGFsd2F5cyBtYXRjaCB0aGUgb3RoZXIgNSBjaGFyYWN0ZXJzIGluIENIQVJBQ1RFUlNcbiAgICBpZiAodGhpcy5yaXZhbFJvc3RlclJpZGVySWQgIT09IHRoaXMucmlkZXJJZCkge1xuICAgICAgdGhpcy5yZWJ1aWxkUml2YWxzKCk7XG4gICAgfVxuICAgIHRoaXMucGxhY2VSaXZhbHNPbkdyaWQoKTtcblxuICAgIC8vIFJlc2V0IHBvbGljZSBwb29sIChhbGwgaW5hY3RpdmUgdW50aWwgc3Bhd25lZCBiZWhpbmQgcGxheWVyIGR1cmluZyBwdXJzdWl0KVxuICAgIHRoaXMucG9saWNlLmZvckVhY2goKHAsIGkpID0+IHtcbiAgICAgIHAuc3RhdGUgPSAnaW5hY3RpdmUnO1xuICAgICAgcC5hY3RpdmUgPSBmYWxzZTtcbiAgICAgIHAucyA9IHRoaXMucFMgLSAxMjA7XG4gICAgICBwLmxhdGVyYWwgPSBpICUgMiA9PT0gMCA/IDUuNCA6IDEzLjA7XG4gICAgICBwLnNwZWVkID0gNTQ7XG4gICAgICBwLmF0dGFja1NpZGUgPSBpICUgMiA9PT0gMCA/IC0xIDogMTtcbiAgICAgIHAuYXR0YWNrVGltZXIgPSAwO1xuICAgICAgcC5yYW1Db29sZG93biA9IDA7XG4gICAgICBwLnN0dW5UaW1lciA9IDA7XG4gICAgICBwLm1lc2gudmlzaWJsZSA9IGZhbHNlO1xuICAgIH0pO1xuXG4gICAgLy8gUmVzZXQgcGlja3Vwc1xuICAgIGZvciAoY29uc3QgcCBvZiB0aGlzLnBpY2t1cHMpIHtcbiAgICAgIHAuYWN0aXZlID0gdHJ1ZTtcbiAgICAgIHAucmVzcGF3blRpbWVyID0gMDtcbiAgICAgIHAucHVsc2VUaW1lciA9IDA7XG4gICAgICBwLm1lc2gudmlzaWJsZSA9IHRydWU7XG4gICAgICBwLm1lc2guc2NhbGUuc2V0U2NhbGFyKDEpO1xuICAgICAgaWYgKHAucHVsc2VIYWxvKSBwLnB1bHNlSGFsby52aXNpYmxlID0gZmFsc2U7XG4gICAgfVxuXG4gICAgZm9yIChjb25zdCBlcCBvZiB0aGlzLmVuZXJneVBhcnRpY2xlcykge1xuICAgICAgZXAubGlmZSA9IDA7XG4gICAgICBlcC5tZXNoLnZpc2libGUgPSBmYWxzZTtcbiAgICB9XG5cbiAgICAvLyBSZXNldCBzaWRld2FsayBwcm9wc1xuICAgIGZvciAoY29uc3QgcHIgb2YgdGhpcy5zaWRld2Fsa1Byb3BzKSB7XG4gICAgICBwci5oaXQgPSBmYWxzZTtcbiAgICAgIHByLnJlc3Bhd25UaW1lciA9IDA7XG4gICAgICBwci52ZWwuc2V0KDAsIDAsIDApO1xuICAgICAgcHIuYW5nVmVsLnNldCgwLCAwLCAwKTtcbiAgICAgIHByLm1lc2gucG9zaXRpb24uY29weShwci5ob21lUG9zKTtcbiAgICAgIHByLm1lc2gucXVhdGVybmlvbi5jb3B5KHByLmhvbWVRdWF0KTtcbiAgICAgIHByLm1lc2gudmlzaWJsZSA9IHRydWU7XG4gICAgfVxuXG4gICAgLy8gUmVzZXQgZmxhcmVzICYgc21va2UgcHVmZnNcbiAgICBmb3IgKGNvbnN0IGYgb2YgdGhpcy5mbGFyZXMpIHtcbiAgICAgIGYuYWN0aXZlID0gZmFsc2U7XG4gICAgICBmLnNtb2tlVGltZXIgPSAwO1xuICAgICAgZi5tZXNoLnZpc2libGUgPSBmYWxzZTtcbiAgICB9XG4gICAgZm9yIChjb25zdCBzbSBvZiB0aGlzLmZsYXJlU21va2UpIHtcbiAgICAgIHNtLmxpZmUgPSAwO1xuICAgICAgc20ubWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgfVxuXG4gICAgLy8gU3luYyB2aXN1YWxzIGltbWVkaWF0ZWx5XG4gICAgdGhpcy5zeW5jVmlzdWFscygwKTtcbiAgICBpZiAoYWN0aXZlUmFjZSkge1xuICAgICAgdGhpcy5zbmFwQ2hhc2VDYW1lcmEoKTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGFkZFdhbnRlZChhbW91bnQ6IG51bWJlcik6IHZvaWQge1xuICAgIGNvbnN0IHByZXZMZXZlbCA9IHRoaXMuZ2V0V2FudGVkTGV2ZWwoKTtcbiAgICB0aGlzLnBXYW50ZWQgPSBNYXRoLm1pbigxMDAsIHRoaXMucFdhbnRlZCArIGFtb3VudCk7XG4gICAgdGhpcy5wV2FudGVkRGVjYXlEZWxheSA9IDguMDtcbiAgICAvLyBTcGVlZCB1cCBuZXh0IHBvbGljZSBzcGF3biB3aGVuIHdhbnRlZCBzcGlrZXNcbiAgICBjb25zdCB3YW50ZWROb3JtID0gdGhpcy5wV2FudGVkIC8gMTAwO1xuICAgIGNvbnN0IHRhcmdldE1heFdhaXQgPSAxNi4wIC0gd2FudGVkTm9ybSAqIDEyLjU7XG4gICAgaWYgKHRoaXMucG9saWNlU3Bhd25UaW1lciA+IHRhcmdldE1heFdhaXQpIHtcbiAgICAgIHRoaXMucG9saWNlU3Bhd25UaW1lciA9IE1hdGgubWF4KDEuMiwgdGFyZ2V0TWF4V2FpdCAqIDAuNjUpO1xuICAgIH1cbiAgICBjb25zdCBuZXdMZXZlbCA9IHRoaXMuZ2V0V2FudGVkTGV2ZWwoKTtcbiAgICBpZiAobmV3TGV2ZWwgPiBwcmV2TGV2ZWwgJiYgbmV3TGV2ZWwgPj0gMiAmJiB0aGlzLnBvbGljZUNhbGxvdXRDb29sZG93biA8PSAwKSB7XG4gICAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoYFBST0NVUkFETyBcdTI2MDUke25ld0xldmVsfSFgLCAnd2FybicpO1xuICAgICAgdGhpcy5wb2xpY2VDYWxsb3V0Q29vbGRvd24gPSAyLjA7XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBnZXRXYW50ZWRMZXZlbCgpOiBudW1iZXIge1xuICAgIGlmICh0aGlzLnBXYW50ZWQgPD0gMC41KSByZXR1cm4gMDtcbiAgICByZXR1cm4gTWF0aC5taW4oNSwgTWF0aC5jZWlsKHRoaXMucFdhbnRlZCAvIDIwKSk7XG4gIH1cblxuICBwcml2YXRlIHN0YXJ0TG9vcCgpOiB2b2lkIHtcbiAgICBjb25zdCB0aWNrID0gKG5vdzogbnVtYmVyKSA9PiB7XG4gICAgICBpZiAodGhpcy5kaXNwb3NlZCkgcmV0dXJuO1xuICAgICAgdGhpcy5yYWZJZCA9IHJlcXVlc3RBbmltYXRpb25GcmFtZSh0aWNrKTtcblxuICAgICAgdGhpcy50aW1lci51cGRhdGUobm93KTtcbiAgICAgIGNvbnN0IHJhd0R0ID0gTWF0aC5taW4odGhpcy50aW1lci5nZXREZWx0YSgpLCAwLjA1KTtcbiAgICAgIHRoaXMuZWxhcHNlZFRpbWUgKz0gcmF3RHQ7XG4gICAgICB0aGlzLnRyYWNrLnVwZGF0ZSh0aGlzLmVsYXBzZWRUaW1lKTtcblxuICAgICAgaWYgKHRoaXMuc2NyZWVuID09PSAncGxheWluZycpIHtcbiAgICAgICAgdGhpcy5hY2N1bXVsYXRvciArPSByYXdEdDtcbiAgICAgICAgd2hpbGUgKHRoaXMuYWNjdW11bGF0b3IgPj0gRklYRURfRFQpIHtcbiAgICAgICAgICB0aGlzLnN0ZXBTaW11bGF0aW9uKEZJWEVEX0RUKTtcbiAgICAgICAgICB0aGlzLmFjY3VtdWxhdG9yIC09IEZJWEVEX0RUO1xuICAgICAgICB9XG4gICAgICAgIHRoaXMudXBkYXRlQ2hhc2VDYW1lcmEocmF3RHQpO1xuICAgICAgfSBlbHNlIGlmICh0aGlzLnNjcmVlbiA9PT0gJ3RpdGxlJykge1xuICAgICAgICAvLyBHZW50bGUgYW1iaWVudCB0cmFmZmljICYgaGVsaWNvcHRlciBtb3Rpb24gb24gdGl0bGUgc2NyZWVuXG4gICAgICAgIHRoaXMuc3RlcEFtYmllbnRXb3JsZChyYXdEdCk7XG4gICAgICAgIHRoaXMudXBkYXRlVGl0bGVDYW1lcmEodGhpcy5lbGFwc2VkVGltZSk7XG4gICAgICB9IGVsc2UgaWYgKHRoaXMuc2NyZWVuID09PSAnZ2FtZW92ZXInKSB7XG4gICAgICAgIHRoaXMuc3RlcEFtYmllbnRXb3JsZChyYXdEdCk7XG4gICAgICAgIHRoaXMudXBkYXRlVGl0bGVDYW1lcmEodGhpcy5lbGFwc2VkVGltZSAqIDAuNjUpO1xuICAgICAgfVxuXG4gICAgICAvLyBLZWVwIHNoYWRvdyBmcnVzdHVtIGNlbnRlcmVkIG9uIHBsYXllciBiaWtlXG4gICAgICB0aGlzLnN1bkxpZ2h0LnBvc2l0aW9uLnNldChcbiAgICAgICAgdGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uLnggLSAzNixcbiAgICAgICAgdGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uLnkgKyAyNCxcbiAgICAgICAgdGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uLnogKyA0MlxuICAgICAgKTtcbiAgICAgIHRoaXMuc3VuTGlnaHQudGFyZ2V0LnBvc2l0aW9uLmNvcHkodGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uKTtcbiAgICAgIHRoaXMuc3VuTGlnaHQudGFyZ2V0LnVwZGF0ZU1hdHJpeFdvcmxkKCk7XG5cbiAgICAgIHRoaXMuY29tcG9zZXIucmVuZGVyKCk7XG5cbiAgICAgIHRoaXMuaHVkRW1pdFRpbWVyICs9IHJhd0R0O1xuICAgICAgaWYgKHRoaXMuaHVkRW1pdFRpbWVyID49IDAuMDUpIHtcbiAgICAgICAgdGhpcy5odWRFbWl0VGltZXIgPSAwO1xuICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkh1ZFVwZGF0ZSh0aGlzLmdldFNuYXBzaG90KCkpO1xuICAgICAgfVxuICAgIH07XG4gICAgdGhpcy5yYWZJZCA9IHJlcXVlc3RBbmltYXRpb25GcmFtZSh0aWNrKTtcbiAgfVxuXG4gIHB1YmxpYyBzaW0oc2Vjb25kczogbnVtYmVyKTogdm9pZCB7XG4gICAgY29uc3Qgc3RlcHMgPSBNYXRoLm1heCgxLCBNYXRoLnJvdW5kKHNlY29uZHMgLyBGSVhFRF9EVCkpO1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgc3RlcHM7IGkrKykge1xuICAgICAgaWYgKHRoaXMuc2NyZWVuID09PSAncGxheWluZycpIHtcbiAgICAgICAgdGhpcy5zdGVwU2ltdWxhdGlvbihGSVhFRF9EVCk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICB0aGlzLnN0ZXBBbWJpZW50V29ybGQoRklYRURfRFQpO1xuICAgICAgfVxuICAgIH1cbiAgICB0aGlzLmNhbGxiYWNrcy5vbkh1ZFVwZGF0ZSh0aGlzLmdldFNuYXBzaG90KCkpO1xuICB9XG5cbiAgcHJpdmF0ZSBzdGVwQW1iaWVudFdvcmxkKGR0OiBudW1iZXIpOiB2b2lkIHtcbiAgICBmb3IgKGNvbnN0IHQgb2YgdGhpcy50cmFmZmljKSB7XG4gICAgICB0LnMgPSB0aGlzLnRyYWNrLndyYXBTKHQucyArIHQuc3BlZWQgKiBkdCk7XG4gICAgfVxuICAgIHRoaXMuc3luY1Zpc3VhbHMoZHQpO1xuICB9XG5cbiAgcHJpdmF0ZSB0cmlnZ2VyRnVsbE5pdHJvKGF2YWlsYWJsZVBvb2w6IG51bWJlcik6IHZvaWQge1xuICAgIGlmICh0aGlzLnBBaXJib3JuZSB8fCBhdmFpbGFibGVQb29sIDwgNSkgcmV0dXJuO1xuICAgIHRoaXMucFR1cmJvID0gMDtcbiAgICB0aGlzLmF1ZGlvLnBsYXlUdXJib0J1cnN0KCk7XG4gICAgaWYgKGF2YWlsYWJsZVBvb2wgPiA1MCkge1xuICAgICAgLy8gU3VwZXIgTml0cm8gKD41MCUpOiBzdHJvbmdlciwgbG9uZ2VyLWxhc3RpbmcgYWNjZWxlcmF0aW9uICsgYmx1ZSBleGhhdXN0IGZpcmUhXG4gICAgICB0aGlzLnBOaXRyb01vZGUgPSAnYmx1ZSc7XG4gICAgICB0aGlzLm5pdHJvQnVyc3RUaW1lciA9IDEuODUgKyAoYXZhaWxhYmxlUG9vbCAvIDEwMCkgKiAxLjQ1O1xuICAgICAgdGhpcy5wVHVyYm9BY3RpdmUgPSB0cnVlO1xuICAgICAgdGhpcy5wU3BlZWQgKz0gMTIuNTtcbiAgICAgIHRoaXMucFNoYWtlID0gTWF0aC5tYXgodGhpcy5wU2hha2UsIDAuMjUpO1xuICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCdTVVBFUiBOSVRSTyBBWlVMIScsICdjeWFuJyk7XG4gICAgfSBlbHNlIHtcbiAgICAgIC8vIFN0YW5kYXJkIGZ1bGwgZHJhaW4gKDw9NTAlKTogc3RhbmRhcmQgcmVkIGV4aGF1c3QgYm9vc3RcbiAgICAgIHRoaXMucE5pdHJvTW9kZSA9ICdyZWQnO1xuICAgICAgdGhpcy5uaXRyb0J1cnN0VGltZXIgPSAxLjEgKyAoYXZhaWxhYmxlUG9vbCAvIDUwKSAqIDAuNjU7XG4gICAgICB0aGlzLnBUdXJib0FjdGl2ZSA9IHRydWU7XG4gICAgICB0aGlzLnBTcGVlZCArPSA3LjU7XG4gICAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoJ05JVFJPIFRPVEFMIScsICdnb2xkJyk7XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBzdGVwU2ltdWxhdGlvbihkdDogbnVtYmVyKTogdm9pZCB7XG4gICAgY29uc3QgaW5wID0gdGhpcy5pbnB1dC5zYW1wbGUoKTtcblxuICAgIC8vIEhpZGUgYnJpZWYgXCJKXHUwMEMxIVwiIGxhdW5jaCBiYWRnZSBhZnRlciByYWNlIHN0YXJ0c1xuICAgIGlmICh0aGlzLmdvQmFubmVyVGltZXIgPiAwKSB7XG4gICAgICB0aGlzLmdvQmFubmVyVGltZXIgPSBNYXRoLm1heCgwLCB0aGlzLmdvQmFubmVyVGltZXIgLSBkdCk7XG4gICAgICBpZiAodGhpcy5nb0Jhbm5lclRpbWVyIDw9IDApIHtcbiAgICAgICAgdGhpcy5jYWxsYmFja3Mub25Db3VudGRvd24/LihudWxsLCBmYWxzZSk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gU3RhcnRpbmcgR3JpZCAzLTItMS1KXHUwMEMxISBDb3VudGRvd24gU2VxdWVuY2VcbiAgICBpZiAodGhpcy5jb3VudGRvd25UaW1lciA+IDApIHtcbiAgICAgIHRoaXMuY291bnRkb3duVGltZXIgPSBNYXRoLm1heCgwLCB0aGlzLmNvdW50ZG93blRpbWVyIC0gZHQpO1xuICAgICAgbGV0IHN0YWdlOiAnMycgfCAnMicgfCAnMScgfCAnZ28nID0gJzMnO1xuICAgICAgaWYgKHRoaXMuY291bnRkb3duVGltZXIgPiAxLjYpIHN0YWdlID0gJzMnO1xuICAgICAgZWxzZSBpZiAodGhpcy5jb3VudGRvd25UaW1lciA+IDAuOCkgc3RhZ2UgPSAnMic7XG4gICAgICBlbHNlIGlmICh0aGlzLmNvdW50ZG93blRpbWVyID4gMCkgc3RhZ2UgPSAnMSc7XG4gICAgICBlbHNlIHN0YWdlID0gJ2dvJztcblxuICAgICAgaWYgKHN0YWdlICE9PSB0aGlzLmxhc3RDb3VudGRvd25TdGFnZSkge1xuICAgICAgICB0aGlzLmxhc3RDb3VudGRvd25TdGFnZSA9IHN0YWdlO1xuICAgICAgICBpZiAoc3RhZ2UgPT09ICdnbycpIHtcbiAgICAgICAgICAvLyBMYXVuY2ggYWxsIGJpa2VzIG9mZiB0aGUgZ3JpZCFcbiAgICAgICAgICB0aGlzLnRyYWNrLnNldFN0YXJ0TGlnaHRzKCdnbycpO1xuICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUNvdW50ZG93bkJlZXAodHJ1ZSk7XG4gICAgICAgICAgdGhpcy5jYWxsYmFja3Mub25Db3VudGRvd24/LignSlx1MDBDMSEnLCB0cnVlKTtcbiAgICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoJ0xBUkdBREEhIEFDRUxFUkUhJywgJ2dvbGQnKTtcbiAgICAgICAgICB0aGlzLmdvQmFubmVyVGltZXIgPSAwLjY4O1xuICAgICAgICAgIHRoaXMucFNwZWVkID0gUExBWUVSX0xBVU5DSF9TUEVFRDtcbiAgICAgICAgICB0aGlzLnJpdmFscy5mb3JFYWNoKChyKSA9PiB7XG4gICAgICAgICAgICByLnNwZWVkID0gUExBWUVSX0xBVU5DSF9TUEVFRCAqICgwLjkwICsgMC4xMiAqIHIuY2hhcmFjdGVyLmFjY2VsTW9kKTtcbiAgICAgICAgICB9KTtcbiAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICB0aGlzLnRyYWNrLnNldFN0YXJ0TGlnaHRzKHN0YWdlKTtcbiAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlDb3VudGRvd25CZWVwKGZhbHNlKTtcbiAgICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkNvdW50ZG93bj8uKHN0YWdlLCBmYWxzZSk7XG4gICAgICAgIH1cbiAgICAgIH1cblxuICAgICAgLy8gQWxsb3cgZ2VudGxlIGVuZ2luZSByZXZ2aW5nIHdoaWxlIHdhaXRpbmcgb24gdGhlIGdyaWRcbiAgICAgIGNvbnN0IHJldk5vcm0gPSBpbnAudGhyb3R0bGUgPiAwLjA1ID8gMC4zNCA6IDAuMTI7XG4gICAgICB0aGlzLmF1ZGlvLnVwZGF0ZUNvbnRpbnVvdXMoZHQsIHRydWUsIHJldk5vcm0sIGZhbHNlLCBmYWxzZSwgMCk7XG4gICAgICB0aGlzLnN5bmNWaXN1YWxzKGR0KTtcbiAgICAgIHJldHVybjtcbiAgICB9XG5cbiAgICB0aGlzLnBSYWNlVGltZSArPSBkdDtcblxuICAgIGlmICh0aGlzLnBJbnZ1bG4gPiAwKSB0aGlzLnBJbnZ1bG4gPSBNYXRoLm1heCgwLCB0aGlzLnBJbnZ1bG4gLSBkdCk7XG4gICAgaWYgKHRoaXMucEJvdW5jZUNvb2xkb3duID4gMCkgdGhpcy5wQm91bmNlQ29vbGRvd24gPSBNYXRoLm1heCgwLCB0aGlzLnBCb3VuY2VDb29sZG93biAtIGR0KTtcbiAgICBpZiAodGhpcy5wUHJvcENhbGxvdXRDb29sZG93biA+IDApIHRoaXMucFByb3BDYWxsb3V0Q29vbGRvd24gPSBNYXRoLm1heCgwLCB0aGlzLnBQcm9wQ2FsbG91dENvb2xkb3duIC0gZHQpO1xuICAgIGlmICh0aGlzLnBvbGljZUNhbGxvdXRDb29sZG93biA+IDApIHRoaXMucG9saWNlQ2FsbG91dENvb2xkb3duID0gTWF0aC5tYXgoMCwgdGhpcy5wb2xpY2VDYWxsb3V0Q29vbGRvd24gLSBkdCk7XG4gICAgaWYgKHRoaXMucFNoYWtlID4gMCkgdGhpcy5wU2hha2UgPSBNYXRoLm1heCgwLCB0aGlzLnBTaGFrZSAtIGR0ICogMy41KTtcblxuICAgIGNvbnN0IHJpZGVyQ2ZnID0gdGhpcy5nZXRBY3RpdmVSaWRlcigpO1xuICAgIGNvbnN0IGJpa2VDZmcgPSB0aGlzLmdldEFjdGl2ZUJpa2UoKTtcbiAgICBjb25zdCBzcGVlZFN0YXRNdWx0ID0gYmlrZUNmZy5tYXhTcGVlZE11bHQgKiByaWRlckNmZy50b3BTcGVlZE1vZDtcbiAgICBjb25zdCBoYW5kbGluZ1N0YXRNdWx0ID0gYmlrZUNmZy5zdGVlck11bHQgKiByaWRlckNmZy5oYW5kbGluZ01vZDtcbiAgICBjb25zdCBvblNpZGV3YWxrID0gTWF0aC5hYnModGhpcy5wTGF0ZXJhbCkgPiBST0FEX0hBTEZfV0lEVEg7XG5cbiAgICAvLyAxLiBUd28tVGllciBOaXRybyBhY3RpdmF0aW9uIChTaG9ydCB0YXAgPSAyNSUgcmVkIGJ1cnN0OyBEb3VibGUtdGFwIG9yIExvbmcgcHJlc3MgPSBhbGwgbml0cm8sID41MCUgYmx1ZSBzdXBlciBib29zdClcbiAgICBjb25zdCBMT05HX1BSRVNTX1NFQyA9IDAuMjg7XG4gICAgY29uc3QgRE9VQkxFX1RBUF9XSU5ET1cgPSAwLjM2O1xuXG4gICAgaWYgKGlucC50dXJibyAmJiAhdGhpcy5uaXRyb0J0bldhc0Rvd24pIHtcbiAgICAgIC8vIEZyZXNoIHByZXNzIGRvd25cbiAgICAgIHRoaXMubml0cm9Ib2xkVGltZSA9IDA7XG4gICAgICB0aGlzLm5pdHJvTG9uZ1RyaWdnZXJlZCA9IGZhbHNlO1xuICAgICAgY29uc3Qgc2luY2VMYXN0VGFwID0gdGhpcy5wUmFjZVRpbWUgLSB0aGlzLm5pdHJvTGFzdFRhcFRpbWU7XG4gICAgICBpZiAoc2luY2VMYXN0VGFwIDw9IERPVUJMRV9UQVBfV0lORE9XKSB7XG4gICAgICAgIC8vIERvdWJsZSB0YXAgZGV0ZWN0ZWQ6IGRyYWluIGFsbCByZW1haW5pbmcgbml0cm8gdXNpbmcgcHJlLXRhcCBwb29sIHNvID41MCUgZ3JhbnRzIGJsdWUgc3VwZXIgbml0cm9cbiAgICAgICAgdGhpcy5uaXRyb0xvbmdUcmlnZ2VyZWQgPSB0cnVlO1xuICAgICAgICB0aGlzLm5pdHJvTGFzdFRhcFRpbWUgPSAtMTA7XG4gICAgICAgIGNvbnN0IGVmZmVjdGl2ZVBvb2wgPSBNYXRoLm1heCh0aGlzLnBUdXJibywgdGhpcy5uaXRyb1ByZVRhcEFtb3VudCk7XG4gICAgICAgIHRoaXMudHJpZ2dlckZ1bGxOaXRybyhlZmZlY3RpdmVQb29sKTtcbiAgICAgIH1cbiAgICB9IGVsc2UgaWYgKGlucC50dXJibyAmJiB0aGlzLm5pdHJvQnRuV2FzRG93bikge1xuICAgICAgLy8gSG9sZGluZyBuaXRybyBidXR0b25cbiAgICAgIGlmICghdGhpcy5uaXRyb0xvbmdUcmlnZ2VyZWQpIHtcbiAgICAgICAgdGhpcy5uaXRyb0hvbGRUaW1lICs9IGR0O1xuICAgICAgICBpZiAodGhpcy5uaXRyb0hvbGRUaW1lID49IExPTkdfUFJFU1NfU0VDKSB7XG4gICAgICAgICAgdGhpcy5uaXRyb0xvbmdUcmlnZ2VyZWQgPSB0cnVlO1xuICAgICAgICAgIHRoaXMubml0cm9MYXN0VGFwVGltZSA9IC0xMDtcbiAgICAgICAgICB0aGlzLnRyaWdnZXJGdWxsTml0cm8odGhpcy5wVHVyYm8pO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfSBlbHNlIGlmICghaW5wLnR1cmJvICYmIHRoaXMubml0cm9CdG5XYXNEb3duKSB7XG4gICAgICAvLyBSZWxlYXNlZCBuaXRybyBidXR0b25cbiAgICAgIGlmICghdGhpcy5uaXRyb0xvbmdUcmlnZ2VyZWQgJiYgdGhpcy5uaXRyb0hvbGRUaW1lIDwgTE9OR19QUkVTU19TRUMpIHtcbiAgICAgICAgLy8gU2hvcnQgdGFwOiBzcGVuZCB+MjUlIG5pdHJvIGZvciBzaG9ydCByZWQtZmxhbWUgYnVyc3RcbiAgICAgICAgaWYgKCF0aGlzLnBBaXJib3JuZSAmJiB0aGlzLnBUdXJibyA+PSA1KSB7XG4gICAgICAgICAgdGhpcy5uaXRyb1ByZVRhcEFtb3VudCA9IHRoaXMucFR1cmJvO1xuICAgICAgICAgIHRoaXMubml0cm9MYXN0VGFwVGltZSA9IHRoaXMucFJhY2VUaW1lO1xuICAgICAgICAgIHRoaXMucFR1cmJvID0gTWF0aC5tYXgoMCwgdGhpcy5wVHVyYm8gLSAyNSk7XG4gICAgICAgICAgdGhpcy5wTml0cm9Nb2RlID0gJ3JlZCc7XG4gICAgICAgICAgdGhpcy5uaXRyb0J1cnN0VGltZXIgPSAxLjA1O1xuICAgICAgICAgIHRoaXMucFR1cmJvQWN0aXZlID0gdHJ1ZTtcbiAgICAgICAgICB0aGlzLnBTcGVlZCArPSA2LjU7XG4gICAgICAgICAgdGhpcy5hdWRpby5wbGF5VHVyYm9CdXJzdCgpO1xuICAgICAgICAgIHRoaXMuY2FsbGJhY2tzLm9uQ2FsbG91dCgnTklUUk8gQ1VSVE8hJywgJ2dvbGQnKTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgICAgdGhpcy5uaXRyb0hvbGRUaW1lID0gMDtcbiAgICB9XG4gICAgdGhpcy5uaXRyb0J0bldhc0Rvd24gPSBpbnAudHVyYm87XG5cbiAgICBpZiAodGhpcy5uaXRyb0J1cnN0VGltZXIgPiAwKSB7XG4gICAgICB0aGlzLm5pdHJvQnVyc3RUaW1lciA9IE1hdGgubWF4KDAsIHRoaXMubml0cm9CdXJzdFRpbWVyIC0gZHQpO1xuICAgICAgdGhpcy5wVHVyYm9BY3RpdmUgPSB0cnVlO1xuICAgICAgaWYgKHRoaXMubml0cm9CdXJzdFRpbWVyIDw9IDApIHtcbiAgICAgICAgdGhpcy5wVHVyYm9BY3RpdmUgPSBmYWxzZTtcbiAgICAgICAgdGhpcy5wTml0cm9Nb2RlID0gJ25vbmUnO1xuICAgICAgfVxuICAgIH0gZWxzZSB7XG4gICAgICB0aGlzLnBUdXJib0FjdGl2ZSA9IGZhbHNlO1xuICAgICAgdGhpcy5wTml0cm9Nb2RlID0gJ25vbmUnO1xuICAgICAgaWYgKHRoaXMucFNwZWVkID4gMjgpIHtcbiAgICAgICAgLy8gTW9kZXN0IHBhc3NpdmUgbml0cm8gY2hhcmdlIGZyb20gY2xlYW4gaGlnaC1zcGVlZCByaWRpbmdcbiAgICAgICAgdGhpcy5wVHVyYm8gPSBNYXRoLm1pbigxMDAsIHRoaXMucFR1cmJvICsgMi4yICogcmlkZXJDZmcubml0cm9DaGFyZ2VNb2QgKiBkdCk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gMi4gTG9uZ2l0dWRpbmFsIHNwZWVkICYgYWNjZWxlcmF0aW9uIChzdWJ0bHkgY2FsbWVyIHBhY2UgKyBnZW50bGUgdXBoaWxsL2Rvd25oaWxsIHNsb3BlIHBoeXNpY3MpXG4gICAgY29uc3QgY3VyU2FtcGxlID0gdGhpcy50cmFjay5zYW1wbGUodGhpcy5wUywgdGhpcy50bXBTYW1wbGUpO1xuICAgIGNvbnN0IHNsb3BlU2luID0gTWF0aC5zaW4oY3VyU2FtcGxlLnNsb3BlQW5nbGUpOyAvLyA+MCB1cGhpbGwgKHN1YmlkYSksIDwwIGRvd25oaWxsIChkZXNjaWRhKVxuICAgIGNvbnN0IHNsb3BlVG9wU3BlZWRNdWx0ID0gdGhpcy5wQWlyYm9ybmUgPyAxLjAgOiAxLjAgLSBzbG9wZVNpbiAqIDEuNDU7XG5cbiAgICBjb25zdCBzaWRld2Fsa1NwZWVkTXVsdCA9IG9uU2lkZXdhbGsgPyBiaWtlQ2ZnLnNpZGV3YWxrR3JpcCA6IDEuMDtcbiAgICBjb25zdCBiYXNlTWF4U3BlZWQgPSB0aGlzLnBOaXRyb01vZGUgPT09ICdibHVlJyA/IDg1IDogdGhpcy5wTml0cm9Nb2RlID09PSAncmVkJyA/IDcxIDogUExBWUVSX0JBU0VfTk9STUFMX1NQRUVEO1xuICAgIGNvbnN0IGJhc2VBY2NlbCA9IHRoaXMucE5pdHJvTW9kZSA9PT0gJ2JsdWUnID8gNTEgOiB0aGlzLnBOaXRyb01vZGUgPT09ICdyZWQnID8gMzYgOiBQTEFZRVJfQkFTRV9OT1JNQUxfQUNDRUw7XG4gICAgY29uc3QgbWF4U3BlZWQgPSBiYXNlTWF4U3BlZWQgKiBzcGVlZFN0YXRNdWx0ICogc2lkZXdhbGtTcGVlZE11bHQgKiBzbG9wZVRvcFNwZWVkTXVsdDtcbiAgICBjb25zdCBhY2NlbCA9IGJhc2VBY2NlbCAqIGJpa2VDZmcuYWNjZWxNdWx0ICogcmlkZXJDZmcuYWNjZWxNb2Q7XG4gICAgY29uc3Qgc3RyYWlnaHRCcmFraW5nID0gIXRoaXMucEFpcmJvcm5lICYmICF0aGlzLnBUdXJib0FjdGl2ZSAmJiBpbnAuZHJpZnQgJiYgTWF0aC5hYnMoaW5wLnN0ZWVyKSA8PSAwLjE1O1xuICAgIGlmIChzdHJhaWdodEJyYWtpbmcpIHtcbiAgICAgIC8vIFNtb290aCBicmFrZSB3aGVuIGhvbGRpbmcgRlJFSU8gLyBEUklGVCBpbiBhIHN0cmFpZ2h0IGxpbmUgKHdlYXZlIHRyYWZmaWMsIGV4aXQgb25jb21pbmcsIGV2YWRlIHNwb3RsaWdodClcbiAgICAgIGlmICh0aGlzLnBTcGVlZCA+IDEyKSB7XG4gICAgICAgIHRoaXMucFNwZWVkID0gTWF0aC5tYXgoMTIsIHRoaXMucFNwZWVkIC0gMjQuMCAqIGR0KTtcbiAgICAgIH1cbiAgICB9IGVsc2UgaWYgKGlucC50aHJvdHRsZSA+IDAuMDUgfHwgdGhpcy5wVHVyYm9BY3RpdmUpIHtcbiAgICAgIGNvbnN0IGVmZlRocm90dGxlID0gdGhpcy5wVHVyYm9BY3RpdmUgPyAxIDogaW5wLnRocm90dGxlO1xuICAgICAgdGhpcy5wU3BlZWQgKz0gYWNjZWwgKiBlZmZUaHJvdHRsZSAqIGR0O1xuICAgIH0gZWxzZSBpZiAoaW5wLmJyYWtlID4gMC4wNSAmJiAhdGhpcy5wQWlyYm9ybmUpIHtcbiAgICAgIHRoaXMucFNwZWVkIC09IDM4ICogaW5wLmJyYWtlICogZHQ7XG4gICAgfSBlbHNlIHtcbiAgICAgIC8vIEdlbnRsZSByb2xsaW5nIGRyYWdcbiAgICAgIHRoaXMucFNwZWVkIC09IDguNCAqIGR0O1xuICAgIH1cblxuICAgIC8vIFN1YnRsZSBncmF2aXR5IGVmZmVjdCBvbiB1cGhpbGxzIChsb3NlcyBzbGlnaHQgc3BlZWQpIGFuZCBkb3duaGlsbHMgKGdhaW5zIHNsaWdodCBzcGVlZClcbiAgICBpZiAoIXRoaXMucEFpcmJvcm5lICYmIHRoaXMucFNwZWVkID4gNSkge1xuICAgICAgdGhpcy5wU3BlZWQgLT0gc2xvcGVTaW4gKiAyNi4wICogZHQ7XG4gICAgfVxuXG4gICAgdGhpcy5wU3BlZWQgPSBNYXRoLm1heCgwLCBNYXRoLm1pbihtYXhTcGVlZCwgdGhpcy5wU3BlZWQpKTtcblxuICAgIC8vIFRyYWNrIGN1cnZhdHVyZSBjZW50cmlmdWdhbCBwdWxsXG4gICAgY29uc3Qgc3BlZWRGYWN0b3IgPSBNYXRoLm1pbigxLCB0aGlzLnBTcGVlZCAvIDM4KTtcblxuICAgIC8vIDMuIERyaWZ0aW5nICYgU3RlZXJpbmcgKEZSRUlPIC8gRFJJRlQgd2hpbGUgc3RlZXJpbmcgdHJpZ2dlcnMgY29udHJvbGxlZCBzbGlkZSArIGxpZ2h0IFNVUEVSIE5JVFJPIGNoYXJnZSlcbiAgICB0aGlzLnBEcmlmdGluZyA9ICF0aGlzLnBBaXJib3JuZSAmJiBpbnAuZHJpZnQgJiYgTWF0aC5hYnMoaW5wLnN0ZWVyKSA+IDAuMTUgJiYgdGhpcy5wU3BlZWQgPiAyMjtcbiAgICBpZiAodGhpcy5wRHJpZnRpbmcpIHtcbiAgICAgIGNvbnN0IGRyaWZ0UGVya011bHQgPSByaWRlckNmZy5zcGVjaWFsUGVyay5raW5kID09PSAnZHJpZnROaXRybycgPyByaWRlckNmZy5zcGVjaWFsUGVyay52YWx1ZSA6IDEuMDtcbiAgICAgIHRoaXMucFR1cmJvID0gTWF0aC5taW4oMTAwLCB0aGlzLnBUdXJibyArIDE0LjUgKiByaWRlckNmZy5uaXRyb0NoYXJnZU1vZCAqIGRyaWZ0UGVya011bHQgKiBkdCk7XG4gICAgICB0aGlzLnBTY29yZSArPSBNYXRoLnJvdW5kKDQ1ICogZHQpO1xuICAgICAgaWYgKE1hdGgucmFuZG9tKCkgPCAwLjU1KSB7XG4gICAgICAgIHRoaXMuZW1pdFNwYXJrcyh0aGlzLnBsYXllclJvb3QucG9zaXRpb24sIDEsIDMuMik7XG4gICAgICB9XG4gICAgfVxuXG4gICAgY29uc3QgcHJldkxhdGVyYWwgPSB0aGlzLnBMYXRlcmFsO1xuICAgIGNvbnN0IGJhc2VTdGVlclJhdGUgPSB0aGlzLnBBaXJib3JuZSA/IDYuNSA6IHRoaXMucERyaWZ0aW5nID8gMjAuNSA6IDE1LjI7XG4gICAgY29uc3Qgc3RlZXJSYXRlID0gYmFzZVN0ZWVyUmF0ZSAqIGhhbmRsaW5nU3RhdE11bHQ7XG4gICAgY29uc3QgY3VydmVHcmlwRGl2ID0gcmlkZXJDZmcuc3BlY2lhbFBlcmsua2luZCA9PT0gJ2N1cnZlR3JpcCcgPyByaWRlckNmZy5zcGVjaWFsUGVyay52YWx1ZSA6IDEuMDtcbiAgICBjb25zdCBjZW50cmlmdWdhbCA9ICgtY3VyU2FtcGxlLmN1cnZhdHVyZSAqIHRoaXMucFNwZWVkICogdGhpcy5wU3BlZWQgKiAwLjAxNykgLyBjdXJ2ZUdyaXBEaXY7XG4gICAgY29uc3QgdGFyZ2V0TGF0VmVsID0gaW5wLnN0ZWVyICogc3RlZXJSYXRlICogc3BlZWRGYWN0b3IgKyAodGhpcy5wQWlyYm9ybmUgPyAwIDogY2VudHJpZnVnYWwpO1xuICAgIHRoaXMucExhdFZlbCArPSAodGFyZ2V0TGF0VmVsIC0gdGhpcy5wTGF0VmVsKSAqIE1hdGgubWluKDEsIGR0ICogKHRoaXMucERyaWZ0aW5nID8gNy44IDogMTEuMCkpO1xuICAgIHRoaXMucExhdGVyYWwgKz0gdGhpcy5wTGF0VmVsICogZHQ7XG5cbiAgICAvLyBBY2NlbnR1YXRlZCBtb3RvcmN5Y2xlICsgcmlkZXIgbGVhbiBpbnRvIHN0ZWVyaW5nIGFuZCBzd2VlcGluZyBjdXJ2ZXMgKHZpc3VhbC1vbmx5KVxuICAgIGNvbnN0IHN0ZWVyTGVhbiA9IC1pbnAuc3RlZXIgKiAodGhpcy5wRHJpZnRpbmcgPyAwLjY4IDogMC41NCkgKiBNYXRoLm1heCgwLjM1LCBzcGVlZEZhY3Rvcik7XG4gICAgY29uc3QgY3VydmVMZWFuID0gTWF0aC5tYXgoLTAuMTYsIE1hdGgubWluKDAuMTYsIC1jdXJTYW1wbGUuY3VydmF0dXJlICogdGhpcy5wU3BlZWQgKiAwLjQyKSkgKiBzcGVlZEZhY3RvcjtcbiAgICBjb25zdCB0YXJnZXRMZWFuID0gTWF0aC5tYXgoLTAuNzQsIE1hdGgubWluKDAuNzQsIHN0ZWVyTGVhbiArIGN1cnZlTGVhbikpO1xuICAgIHRoaXMucExlYW4gKz0gKHRhcmdldExlYW4gLSB0aGlzLnBMZWFuKSAqIE1hdGgubWluKDEsIGR0ICogMTIuMCk7XG4gICAgY29uc3QgdGFyZ2V0RHJpZnQgPSB0aGlzLnBEcmlmdGluZyA/IC1pbnAuc3RlZXIgKiAwLjMwIDogMDtcbiAgICB0aGlzLnBEcmlmdEFuZ2xlICs9ICh0YXJnZXREcmlmdCAtIHRoaXMucERyaWZ0QW5nbGUpICogTWF0aC5taW4oMSwgZHQgKiA5KTtcblxuICAgIC8vIEFkdmFuY2UgYWxvbmcgdHJhY2sgc3BsaW5lXG4gICAgdGhpcy5wUyArPSB0aGlzLnBTcGVlZCAqIGR0O1xuXG4gICAgLy8gNC4gT3V0ZXIgc2lkZXdhbGsgZ3VhcmRyYWlscyAoYWxsb3cgcmlkaW5nIGZyZWVseSBvbnRvIGJvdGggc2lkZXdhbGtzISkgJiBDZW50cmFsIE1lZGlhbiBib3VuY2VcbiAgICBjb25zdCBtYXhMYXQgPSBST0FEX0hBTEZfV0lEVEggKyBTSURFV0FMS19XSURUSCAtIDAuODU7XG4gICAgaWYgKHRoaXMucExhdGVyYWwgPCAtbWF4TGF0KSB7XG4gICAgICB0aGlzLnBMYXRlcmFsID0gLW1heExhdDtcbiAgICAgIGlmICh0aGlzLnBMYXRWZWwgPCAtMS41KSB7XG4gICAgICAgIHRoaXMucExhdFZlbCA9IE1hdGgubWF4KDQuNSwgLXRoaXMucExhdFZlbCAqIDAuNTUpO1xuICAgICAgICB0aGlzLnBTcGVlZCAqPSAwLjk1O1xuICAgICAgICB0aGlzLnBTaGFrZSA9IDAuMztcbiAgICAgICAgdGhpcy5lbWl0U3BhcmtzKHRoaXMucGxheWVyUm9vdC5wb3NpdGlvbiwgNiwgNik7XG4gICAgICAgIGlmICh0aGlzLnBCb3VuY2VDb29sZG93biA8PSAwKSB7XG4gICAgICAgICAgdGhpcy5hdWRpby5wbGF5Qm91bmNlKCk7XG4gICAgICAgICAgdGhpcy5wQm91bmNlQ29vbGRvd24gPSAwLjI1O1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfSBlbHNlIGlmICh0aGlzLnBMYXRlcmFsID4gbWF4TGF0KSB7XG4gICAgICB0aGlzLnBMYXRlcmFsID0gbWF4TGF0O1xuICAgICAgaWYgKHRoaXMucExhdFZlbCA+IDEuNSkge1xuICAgICAgICB0aGlzLnBMYXRWZWwgPSBNYXRoLm1pbigtNC41LCAtdGhpcy5wTGF0VmVsICogMC41NSk7XG4gICAgICAgIHRoaXMucFNwZWVkICo9IDAuOTU7XG4gICAgICAgIHRoaXMucFNoYWtlID0gMC4zO1xuICAgICAgICB0aGlzLmVtaXRTcGFya3ModGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uLCA2LCA2KTtcbiAgICAgICAgaWYgKHRoaXMucEJvdW5jZUNvb2xkb3duIDw9IDApIHtcbiAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlCb3VuY2UoKTtcbiAgICAgICAgICB0aGlzLnBCb3VuY2VDb29sZG93biA9IDAuMjU7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG5cbiAgICAvLyBQaHlzaWNhbCBjZW50cmFsIG1lZGlhbiBib3VuY2Ugd2hlbiBncm91bmRlZCBhbmQgbm90IGluIGEgY3Jvc3NpbmcgZ2FwXG4gICAgY29uc3QgbWVkaWFuQm91bmQgPSBNRURJQU5fSEFMRl9XSURUSCArIDAuNjU7XG4gICAgaWYgKCF0aGlzLnBBaXJib3JuZSAmJiB0aGlzLnBIZWlnaHQgPCAwLjQ4ICYmICF0aGlzLnRyYWNrLmlzTWVkaWFuR2FwKHRoaXMucFMpKSB7XG4gICAgICBpZiAoTWF0aC5hYnModGhpcy5wTGF0ZXJhbCkgPCBtZWRpYW5Cb3VuZCkge1xuICAgICAgICBjb25zdCBwdXNoUmlnaHQgPSBwcmV2TGF0ZXJhbCA+PSAwO1xuICAgICAgICB0aGlzLnBMYXRlcmFsID0gcHVzaFJpZ2h0ID8gbWVkaWFuQm91bmQgOiAtbWVkaWFuQm91bmQ7XG4gICAgICAgIHRoaXMucExhdFZlbCA9IHB1c2hSaWdodFxuICAgICAgICAgID8gTWF0aC5tYXgoNC44LCBNYXRoLmFicyh0aGlzLnBMYXRWZWwpICogMC41NSlcbiAgICAgICAgICA6IC1NYXRoLm1heCg0LjgsIE1hdGguYWJzKHRoaXMucExhdFZlbCkgKiAwLjU1KTtcbiAgICAgICAgdGhpcy5wU3BlZWQgKj0gMC45NTtcbiAgICAgICAgdGhpcy5wU2hha2UgPSAwLjI4O1xuICAgICAgICB0aGlzLmVtaXRTcGFya3ModGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uLCA2LCA1KTtcbiAgICAgICAgaWYgKHRoaXMucEJvdW5jZUNvb2xkb3duIDw9IDApIHtcbiAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlCb3VuY2UoKTtcbiAgICAgICAgICB0aGlzLnBCb3VuY2VDb29sZG93biA9IDAuMjU7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG5cbiAgICAvLyBMaWdodHdlaWdodCB2aXN1YWwtb25seSBzY3JhcGUgc3BhcmtzIHdoZW4gZ3JpbmRpbmcgYWxvbmcgY2VudHJhbCBtZWRpYW4sIHNpZGV3YWxrIGN1cmIsIG9yIG91dGVyIGd1YXJkcmFpbFxuICAgIGlmICghdGhpcy5wQWlyYm9ybmUgJiYgdGhpcy5wU3BlZWQgPiAxOCkge1xuICAgICAgY29uc3QgYWJzTGF0ID0gTWF0aC5hYnModGhpcy5wTGF0ZXJhbCk7XG4gICAgICBjb25zdCBzY3JhcGluZ01lZGlhbiA9ICF0aGlzLnRyYWNrLmlzTWVkaWFuR2FwKHRoaXMucFMpICYmIGFic0xhdCA8PSBtZWRpYW5Cb3VuZCArIDAuNTU7XG4gICAgICBjb25zdCBzY3JhcGluZ1NpZGV3YWxrQ3VyYiA9IE1hdGguYWJzKGFic0xhdCAtIFJPQURfSEFMRl9XSURUSCkgPCAwLjQyO1xuICAgICAgY29uc3Qgc2NyYXBpbmdSYWlsID0gYWJzTGF0ID49IG1heExhdCAtIDAuMzU7XG4gICAgICBpZiAoKHNjcmFwaW5nTWVkaWFuIHx8IHNjcmFwaW5nU2lkZXdhbGtDdXJiIHx8IHNjcmFwaW5nUmFpbCkgJiYgTWF0aC5yYW5kb20oKSA8IDAuNSkge1xuICAgICAgICBjb25zdCBzcGFya1NpZGUgPSBzY3JhcGluZ01lZGlhblxuICAgICAgICAgID8gdGhpcy5wTGF0ZXJhbCA+PSAwXG4gICAgICAgICAgICA/IC0wLjQ1XG4gICAgICAgICAgICA6IDAuNDVcbiAgICAgICAgICA6IHRoaXMucExhdGVyYWwgPj0gMFxuICAgICAgICAgID8gMC40NVxuICAgICAgICAgIDogLTAuNDU7XG4gICAgICAgIHRoaXMudG1wVmVjXG4gICAgICAgICAgLmNvcHkodGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uKVxuICAgICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoY3VyU2FtcGxlLnJpZ2h0LCBzcGFya1NpZGUpXG4gICAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihjdXJTYW1wbGUudXAsIDAuMjIpO1xuICAgICAgICB0aGlzLmVtaXRTcGFya3ModGhpcy50bXBWZWMsIDIsIDQuMik7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gNS4gU2VtaS1UcnVjayBTdHVudCBSYW1wcyAmIFNpZGV3YWxrIEdyb3VuZCBFbGV2YXRpb24gKyBNaWQtQWlyIFBpdGNoaW5nIE1lY2hhbmljXG4gICAgY29uc3Qgd3JhcHBlZFMgPSB0aGlzLnRyYWNrLndyYXBTKHRoaXMucFMpO1xuICAgIGxldCByYW1wRmxvb3IgPSBNYXRoLmFicyh0aGlzLnBMYXRlcmFsKSA+IFJPQURfSEFMRl9XSURUSCA/IDAuMTEgOiAwO1xuICAgIGZvciAoY29uc3QgciBvZiB0aGlzLnRyYWNrLnJhbXBzKSB7XG4gICAgICBjb25zdCBkcyA9IHRoaXMuc2lnbmVkVHJhY2tEZWx0YSh3cmFwcGVkUywgci5zKTtcbiAgICAgIGlmIChNYXRoLmFicyhkcykgPD0gci5sZW5ndGggKiAwLjUyICYmIE1hdGguYWJzKHRoaXMucExhdGVyYWwgLSByLmxhdGVyYWwpIDw9IHIud2lkdGggKiAwLjUyKSB7XG4gICAgICAgIGNvbnN0IHUgPSBNYXRoLm1heCgwLCBNYXRoLm1pbigxLCAoZHMgKyByLmxlbmd0aCAqIDAuNSkgLyByLmxlbmd0aCkpO1xuICAgICAgICByYW1wRmxvb3IgPSBNYXRoLm1heChyYW1wRmxvb3IsIHUgKiByLmhlaWdodCk7XG4gICAgICAgIGlmICh1ID4gMC44MCAmJiAhdGhpcy5wQWlyYm9ybmUgJiYgdGhpcy5wU3BlZWQgPiAyMCkge1xuICAgICAgICAgIHRoaXMucEFpcmJvcm5lID0gdHJ1ZTtcbiAgICAgICAgICB0aGlzLnBWeSA9IE1hdGgubWF4KDEwLjUsIHRoaXMucFNwZWVkICogMC4yNik7XG4gICAgICAgICAgdGhpcy5wQWlyUGl0Y2ggPSAwLjMwO1xuICAgICAgICAgIHRoaXMucFR1cmJvID0gTWF0aC5taW4oMTAwLCB0aGlzLnBUdXJibyArIDI1KTtcbiAgICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoJ1NBTFRPIElOU0FOTyEgKzI1JSBOSVRSTycsICdjeWFuJyk7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG5cbiAgICBpZiAodGhpcy5wQWlyYm9ybmUpIHtcbiAgICAgIHRoaXMucFZ5IC09IDIyLjAgKiBkdDtcbiAgICAgIHRoaXMucEhlaWdodCArPSB0aGlzLnBWeSAqIGR0O1xuICAgICAgdGhpcy5wQWlyUGl0Y2ggKz0gaW5wLmFpclBpdGNoICogMS42NSAqIGR0O1xuICAgICAgdGhpcy5wQWlyUGl0Y2ggPSBNYXRoLm1heCgtMC43NSwgTWF0aC5taW4oMC44NSwgdGhpcy5wQWlyUGl0Y2gpKTtcblxuICAgICAgaWYgKHRoaXMucEhlaWdodCA8PSByYW1wRmxvb3IpIHtcbiAgICAgICAgdGhpcy5wSGVpZ2h0ID0gcmFtcEZsb29yO1xuICAgICAgICB0aGlzLnBBaXJib3JuZSA9IGZhbHNlO1xuICAgICAgICB0aGlzLnBWeSA9IDA7XG4gICAgICAgIGNvbnN0IHBpdGNoRXJyID0gTWF0aC5hYnModGhpcy5wQWlyUGl0Y2ggLSBjdXJTYW1wbGUuc2xvcGVBbmdsZSk7XG4gICAgICAgIGlmIChwaXRjaEVyciA8IDAuMjYpIHtcbiAgICAgICAgICB0aGlzLnBTcGVlZCA9IE1hdGgubWluKDgwICogc3BlZWRTdGF0TXVsdCwgdGhpcy5wU3BlZWQgKyAxMSk7XG4gICAgICAgICAgdGhpcy5wVHVyYm8gPSBNYXRoLm1pbigxMDAsIHRoaXMucFR1cmJvICsgMjApO1xuICAgICAgICAgIHRoaXMucFNjb3JlICs9IDM1MDtcbiAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlQZXJmZWN0TGFuZCgpO1xuICAgICAgICAgIHRoaXMuY2FsbGJhY2tzLm9uQ2FsbG91dCgnUE9VU08gUEVSRkVJVE8hICtWRUxPQ0lEQURFJywgJ2dvbGQnKTtcbiAgICAgICAgICB0aGlzLmVtaXRTcGFya3ModGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uLCAxMCwgNyk7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgdGhpcy5wU3BlZWQgKj0gMC44NjtcbiAgICAgICAgICB0aGlzLnBTaGFrZSA9IDAuNDU7XG4gICAgICAgICAgdGhpcy5hdWRpby5wbGF5Qm91bmNlKCk7XG4gICAgICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCdQT1VTTyBERVNBTElOSEFETycsICd3YXJuJyk7XG4gICAgICAgIH1cbiAgICAgICAgdGhpcy5wQWlyUGl0Y2ggPSAwO1xuICAgICAgfVxuICAgIH0gZWxzZSB7XG4gICAgICB0aGlzLnBIZWlnaHQgKz0gKHJhbXBGbG9vciAtIHRoaXMucEhlaWdodCkgKiBNYXRoLm1pbigxLCBkdCAqIDE4KTtcbiAgICAgIHRoaXMucEFpclBpdGNoICo9IDAuODU7XG4gICAgfVxuXG4gICAgLy8gNWIuIERlc3RydWN0aWJsZSBTaWRld2FsayBQcm9wcyAoYmFycmFjYXMgZGUgcHJhaWEsIGd1YXJkYS1zXHUwMEYzaXMsIGNhZGVpcmFzLCBjb25lcylcbiAgICBmb3IgKGNvbnN0IHByIG9mIHRoaXMuc2lkZXdhbGtQcm9wcykge1xuICAgICAgaWYgKHByLmhpdCkge1xuICAgICAgICBwci5yZXNwYXduVGltZXIgLT0gZHQ7XG4gICAgICAgIC8vIEFyY2FkZSBmbHlpbmcgJiBzcGlubmluZyBkZWJyaXMgcGh5c2ljc1xuICAgICAgICBwci52ZWwueSAtPSAyMCAqIGR0O1xuICAgICAgICBwci5tZXNoLnBvc2l0aW9uLmFkZFNjYWxlZFZlY3Rvcihwci52ZWwsIGR0KTtcbiAgICAgICAgcHIubWVzaC5yb3RhdGlvbi54ICs9IHByLmFuZ1ZlbC54ICogZHQ7XG4gICAgICAgIHByLm1lc2gucm90YXRpb24ueSArPSBwci5hbmdWZWwueSAqIGR0O1xuICAgICAgICBwci5tZXNoLnJvdGF0aW9uLnogKz0gcHIuYW5nVmVsLnogKiBkdDtcbiAgICAgICAgaWYgKHByLm1lc2gucG9zaXRpb24ueSA8IHByLmhvbWVQb3MueSAtIDYpIHtcbiAgICAgICAgICBwci5tZXNoLnZpc2libGUgPSBmYWxzZTtcbiAgICAgICAgfVxuICAgICAgICBpZiAocHIucmVzcGF3blRpbWVyIDw9IDApIHtcbiAgICAgICAgICBwci5oaXQgPSBmYWxzZTtcbiAgICAgICAgICBwci52ZWwuc2V0KDAsIDAsIDApO1xuICAgICAgICAgIHByLmFuZ1ZlbC5zZXQoMCwgMCwgMCk7XG4gICAgICAgICAgcHIubWVzaC5wb3NpdGlvbi5jb3B5KHByLmhvbWVQb3MpO1xuICAgICAgICAgIHByLm1lc2gucXVhdGVybmlvbi5jb3B5KHByLmhvbWVRdWF0KTtcbiAgICAgICAgICBwci5tZXNoLnZpc2libGUgPSB0cnVlO1xuICAgICAgICB9XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuXG4gICAgICBjb25zdCBkcyA9IE1hdGguYWJzKHRoaXMuc2lnbmVkVHJhY2tEZWx0YSh3cmFwcGVkUywgcHIucykpO1xuICAgICAgY29uc3QgZGwgPSBNYXRoLmFicyh0aGlzLnBMYXRlcmFsIC0gcHIubGF0ZXJhbCk7XG4gICAgICBpZiAoZHMgPCBwci5yYWRpdXMgKyAxLjI1ICYmIGRsIDwgcHIucmFkaXVzICsgMC43NSAmJiB0aGlzLnBIZWlnaHQgPCAyLjIpIHtcbiAgICAgICAgLy8gS25vY2sgdGhlIHByb3AgZmx5aW5nIHdpdGhvdXQgc3RvcHBpbmcgb3Igc2xvd2luZyB0aGUgbW90b3JjeWNsZSFcbiAgICAgICAgcHIuaGl0ID0gdHJ1ZTtcbiAgICAgICAgcHIucmVzcGF3blRpbWVyID0gMTI7XG4gICAgICAgIGNvbnN0IHNpZGVTaWduID0gcHIubGF0ZXJhbCA+PSAwID8gMSA6IC0xO1xuICAgICAgICBjb25zdCBsYXVuY2hTcGVlZCA9IE1hdGgubWF4KDE4LCB0aGlzLnBTcGVlZCAqIDAuNzUpO1xuICAgICAgICBwci52ZWxcbiAgICAgICAgICAuY29weShjdXJTYW1wbGUudGFuZ2VudClcbiAgICAgICAgICAubXVsdGlwbHlTY2FsYXIobGF1bmNoU3BlZWQpXG4gICAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihjdXJTYW1wbGUucmlnaHQsIHNpZGVTaWduICogKDYgKyBNYXRoLnJhbmRvbSgpICogNikpXG4gICAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihjdXJTYW1wbGUudXAsIDggKyBNYXRoLnJhbmRvbSgpICogNSk7XG4gICAgICAgIHByLmFuZ1ZlbC5zZXQoXG4gICAgICAgICAgKE1hdGgucmFuZG9tKCkgLSAwLjUpICogMTQsXG4gICAgICAgICAgKE1hdGgucmFuZG9tKCkgLSAwLjUpICogMTIsXG4gICAgICAgICAgKE1hdGgucmFuZG9tKCkgLSAwLjUpICogMTRcbiAgICAgICAgKTtcblxuICAgICAgICB0aGlzLnBTY29yZSArPSA3NTtcbiAgICAgICAgdGhpcy5wVHVyYm8gPSBNYXRoLm1pbigxMDAsIHRoaXMucFR1cmJvICsgNC41KTtcbiAgICAgICAgdGhpcy5hZGRXYW50ZWQocHIua2luZCA9PT0gJ2JhcnJhY2EnID8gMTIgOiBwci5raW5kID09PSAnZ3VhcmRhc29sJyA/IDEwIDogOCk7XG4gICAgICAgIHRoaXMucFNoYWtlID0gTWF0aC5tYXgodGhpcy5wU2hha2UsIDAuMjIpO1xuICAgICAgICB0aGlzLmVtaXRTcGFya3MocHIubWVzaC5wb3NpdGlvbiwgMTAsIDgpO1xuICAgICAgICBpZiAodGhpcy5wQm91bmNlQ29vbGRvd24gPD0gMCkge1xuICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUJvdW5jZSgpO1xuICAgICAgICAgIHRoaXMucEJvdW5jZUNvb2xkb3duID0gMC4xNjtcbiAgICAgICAgfVxuICAgICAgICBpZiAodGhpcy5wUHJvcENhbGxvdXRDb29sZG93biA8PSAwKSB7XG4gICAgICAgICAgY29uc3QgbXNnID1cbiAgICAgICAgICAgIHByLmtpbmQgPT09ICdiYXJyYWNhJ1xuICAgICAgICAgICAgICA/ICdCQVJSQUNBIFZPQU5ETyEgK1BST0NVUkFETydcbiAgICAgICAgICAgICAgOiBwci5raW5kID09PSAnZ3VhcmRhc29sJ1xuICAgICAgICAgICAgICA/ICdHVUFSREEtU09MIFBFTE9TIEFSRVMhJ1xuICAgICAgICAgICAgICA6ICdDQU9TIE5BIENBTFx1MDBDN0FEQSEnO1xuICAgICAgICAgIHRoaXMuY2FsbGJhY2tzLm9uQ2FsbG91dChtc2csICdnb2xkJyk7XG4gICAgICAgICAgdGhpcy5wUHJvcENhbGxvdXRDb29sZG93biA9IDEuNjtcbiAgICAgICAgfVxuICAgICAgICBpZiAobmF2aWdhdG9yLnZpYnJhdGUpIG5hdmlnYXRvci52aWJyYXRlKDE1KTtcbiAgICAgIH1cbiAgICB9XG5cbiAgICAvLyA2LiBOaXRybyBQaWNrdXBzICgrMjUlIG5pdHJvIGVhY2gsIGNhcHBlZCBhdCAxMDAlKVxuICAgIGZvciAoY29uc3QgcGsgb2YgdGhpcy5waWNrdXBzKSB7XG4gICAgICBpZiAoIXBrLmFjdGl2ZSkge1xuICAgICAgICBway5yZXNwYXduVGltZXIgLT0gZHQ7XG4gICAgICAgIGlmIChway5yZXNwYXduVGltZXIgPD0gMCkge1xuICAgICAgICAgIHBrLmFjdGl2ZSA9IHRydWU7XG4gICAgICAgICAgcGsubWVzaC52aXNpYmxlID0gdHJ1ZTtcbiAgICAgICAgfVxuICAgICAgICBjb250aW51ZTtcbiAgICAgIH1cbiAgICAgIGNvbnN0IGRzID0gTWF0aC5hYnModGhpcy5zaWduZWRUcmFja0RlbHRhKHdyYXBwZWRTLCBway5zKSk7XG4gICAgICBjb25zdCBkbCA9IE1hdGguYWJzKHRoaXMucExhdGVyYWwgLSBway5sYXRlcmFsKTtcbiAgICAgIGlmIChkcyA8IDIuOCAmJiBkbCA8IDEuOTUgJiYgdGhpcy5wSGVpZ2h0IDwgMi4yKSB7XG4gICAgICAgIHBrLmFjdGl2ZSA9IGZhbHNlO1xuICAgICAgICBway5yZXNwYXduVGltZXIgPSAxMDtcbiAgICAgICAgcGsubWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgICAgIHRoaXMucFR1cmJvID0gTWF0aC5taW4oMTAwLCB0aGlzLnBUdXJibyArIDI1KTtcbiAgICAgICAgdGhpcy5wU2NvcmUgKz0gMjAwO1xuICAgICAgICB0aGlzLmF1ZGlvLnBsYXlQaWNrdXAoKTtcbiAgICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCcrMjUlIE5JVFJPIScsICdjeWFuJyk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gNy4gVXBkYXRlIFJpdmFsIFJhY2VycyAocmVsYXRpdmUgc3BlZWQsIGFyY2hldHlwZS1kcml2ZW4gb3ZlcnRha2luZy9kb2RnaW5nLCBwaWNrdXAvcmFtcCBzZWVraW5nLCBuaXRybyAmIHJhbXAganVtcHMsIDMtdGllciBzbW9vdGggcnViYmVyLWJhbmRpbmcpXG4gICAgY29uc3QgbWluUml2YWxMYXQgPSBNRURJQU5fSEFMRl9XSURUSCArIDEuNjtcbiAgICBjb25zdCBtYXhSaXZhbExhdCA9IFJPQURfSEFMRl9XSURUSCAtIDEuNjtcbiAgICBjb25zdCByaWdodExhbmVzID0gWzQuNCwgNy42LCAxMC44LCAxNC4wXTtcbiAgICBjb25zdCBsZWZ0TGFuZXMgPSBbLTEzLjQsIC05LjIsIC01LjBdO1xuXG4gICAgY29uc3QgY2xhbXBSaXZhbFRvU2lkZSA9IChsYXQ6IG51bWJlciwgb25jb21pbmc6IGJvb2xlYW4sIGFsbG93TWVkaWFuQ3Jvc3M6IGJvb2xlYW4pOiBudW1iZXIgPT4ge1xuICAgICAgaWYgKGFsbG93TWVkaWFuQ3Jvc3MpIHtcbiAgICAgICAgcmV0dXJuIE1hdGgubWF4KC1tYXhSaXZhbExhdCwgTWF0aC5taW4obWF4Uml2YWxMYXQsIGxhdCkpO1xuICAgICAgfVxuICAgICAgcmV0dXJuIG9uY29taW5nXG4gICAgICAgID8gTWF0aC5tYXgoLW1heFJpdmFsTGF0LCBNYXRoLm1pbigtbWluUml2YWxMYXQsIGxhdCkpXG4gICAgICAgIDogTWF0aC5tYXgobWluUml2YWxMYXQsIE1hdGgubWluKG1heFJpdmFsTGF0LCBsYXQpKTtcbiAgICB9O1xuXG4gICAgZm9yIChsZXQgcmkgPSAwOyByaSA8IHRoaXMucml2YWxzLmxlbmd0aDsgcmkrKykge1xuICAgICAgY29uc3QgciA9IHRoaXMucml2YWxzW3JpXTtcbiAgICAgIGNvbnN0IGNoID0gci5jaGFyYWN0ZXI7XG4gICAgICBjb25zdCBhcmNoID0gY2guYXJjaGV0eXBlO1xuICAgICAgY29uc3QgcHJldlMgPSByLnM7XG4gICAgICBjb25zdCBwcmV2TGF0ID0gci5sYXRlcmFsO1xuICAgICAgY29uc3QgcldyYXBwZWQgPSB0aGlzLnRyYWNrLndyYXBTKHIucyk7XG4gICAgICBjb25zdCBnYXAgPSB0aGlzLnBTIC0gci5zOyAvLyA+MCByaXZhbCBiZWhpbmQgcGxheWVyLCA8MCByaXZhbCBhaGVhZCBvZiBwbGF5ZXJcblxuICAgICAgaWYgKHIubWlzdGFrZVRpbWVyID4gMCkgci5taXN0YWtlVGltZXIgPSBNYXRoLm1heCgwLCByLm1pc3Rha2VUaW1lciAtIGR0KTtcbiAgICAgIGlmIChyLmxhbmRpbmdCb29zdFRpbWVyID4gMCkgci5sYW5kaW5nQm9vc3RUaW1lciA9IE1hdGgubWF4KDAsIHIubGFuZGluZ0Jvb3N0VGltZXIgLSBkdCk7XG4gICAgICBpZiAoci5ib29zdFZpc3VhbFRpbWVyID4gMCkgci5ib29zdFZpc3VhbFRpbWVyID0gTWF0aC5tYXgoMCwgci5ib29zdFZpc3VhbFRpbWVyIC0gZHQpO1xuICAgICAgaWYgKHIucmVjZW50RG9kZ2VUaW1lciA+IDApIHIucmVjZW50RG9kZ2VUaW1lciA9IE1hdGgubWF4KDAsIHIucmVjZW50RG9kZ2VUaW1lciAtIGR0KTtcbiAgICAgIGlmIChyLnJlY2VudEN1cnZlVGltZXIgPiAwKSByLnJlY2VudEN1cnZlVGltZXIgPSBNYXRoLm1heCgwLCByLnJlY2VudEN1cnZlVGltZXIgLSBkdCk7XG5cbiAgICAgIC8vIFRpY2sgcGVyLXJpdmFsIHBpY2t1cCAmIHJhbXAgY29vbGRvd25zIChwcmV2ZW50cyBkb3VibGUtY291bnRpbmcgb24gYSBzaW5nbGUgY3Jvc3NpbmcpXG4gICAgICBpZiAoci5waWNrdXBDb29sZG93bnMuc2l6ZSA+IDApIHtcbiAgICAgICAgZm9yIChjb25zdCBbcGtJZCwgY2RdIG9mIHIucGlja3VwQ29vbGRvd25zKSB7XG4gICAgICAgICAgY29uc3QgbmV4dENkID0gY2QgLSBkdDtcbiAgICAgICAgICBpZiAobmV4dENkIDw9IDApIHIucGlja3VwQ29vbGRvd25zLmRlbGV0ZShwa0lkKTtcbiAgICAgICAgICBlbHNlIHIucGlja3VwQ29vbGRvd25zLnNldChwa0lkLCBuZXh0Q2QpO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgICBpZiAoci5yYW1wQ29vbGRvd25zLnNpemUgPiAwKSB7XG4gICAgICAgIGZvciAoY29uc3QgW3JtSWQsIGNkXSBvZiByLnJhbXBDb29sZG93bnMpIHtcbiAgICAgICAgICBjb25zdCBuZXh0Q2QgPSBjZCAtIGR0O1xuICAgICAgICAgIGlmIChuZXh0Q2QgPD0gMCkgci5yYW1wQ29vbGRvd25zLmRlbGV0ZShybUlkKTtcbiAgICAgICAgICBlbHNlIHIucmFtcENvb2xkb3ducy5zZXQocm1JZCwgbmV4dENkKTtcbiAgICAgICAgfVxuICAgICAgfVxuXG4gICAgICBjb25zdCBsb29rU2FtcGxlID0gdGhpcy50cmFjay5zYW1wbGUoci5zICsgMjQsIHRoaXMudG1wU2FtcGxlKTtcbiAgICAgIGNvbnN0IGFic0N1cnYgPSBNYXRoLmFicyhsb29rU2FtcGxlLmN1cnZhdHVyZSk7XG4gICAgICBpZiAoYWJzQ3VydiA+IDAuMDAyMikge1xuICAgICAgICByLnJlY2VudEN1cnZlVGltZXIgPSAxLjY7XG4gICAgICB9XG5cbiAgICAgIC8vIDdhLiBPYnN0YWNsZSAmIHJpdmFsIHNjYW5uaW5nIChhcmNoZXR5cGUtdHVuZWQgbG9va2FoZWFkICYgb25jb21pbmcgYXdhcmVuZXNzKVxuICAgICAgLy8gTm90ZTogcmFtcHMgYXJlIHJpZGVhYmxlIHN0dW50IHRhcmdldHMsIG5vdCBvYnN0YWNsZXM7IGFpcmJvcm5lIHJpdmFscyBjbGVhciB0cmFmZmljIGJlbmVhdGggdGhlbVxuICAgICAgY29uc3QgYmFzZUxvb2tEaXN0ID0gYXJjaCA9PT0gJ3RlY25pY28nID8gNzQgOiBhcmNoID09PSAnY29uc3RhbnRlJyA/IDYwIDogNTA7XG4gICAgICBjb25zdCBkb2RnZUxvb2tEaXN0ID1cbiAgICAgICAgY2guc3BlY2lhbFBlcmsua2luZCA9PT0gJ2Vhcmx5RG9kZ2UnID8gYmFzZUxvb2tEaXN0ICogY2guc3BlY2lhbFBlcmsudmFsdWUgOiBiYXNlTG9va0Rpc3Q7XG4gICAgICBjb25zdCBjbGVhcmFuY2VQYWQgPSBhcmNoID09PSAndGVjbmljbycgPyAxLjQ1IDogYXJjaCA9PT0gJ2NvbnN0YW50ZScgPyAxLjI1IDogMS4wNTtcbiAgICAgIGNvbnN0IGFpcmJvcm5lT3ZlclRyYWZmaWMgPSByLmFpcmJvcm5lICYmIHIuaGVpZ2h0ID49IDEuMjtcblxuICAgICAgY29uc3QgcmlnaHRCbG9ja2VkID0gW2ZhbHNlLCBmYWxzZSwgZmFsc2UsIGZhbHNlXTtcbiAgICAgIGNvbnN0IGxlZnRCbG9ja2VkID0gW2ZhbHNlLCBmYWxzZSwgZmFsc2VdO1xuICAgICAgbGV0IGN1cnJlbnRQYXRoQmxvY2tlZCA9IGZhbHNlO1xuICAgICAgbGV0IHNsb3dlclJpdmFsQWhlYWQgPSBmYWxzZTtcblxuICAgICAgY29uc3Qgc2Nhbk9ic3RhY2xlID0gKFxuICAgICAgICBvYnNTOiBudW1iZXIsXG4gICAgICAgIG9ic0xhdDogbnVtYmVyLFxuICAgICAgICBoYWxmVzogbnVtYmVyLFxuICAgICAgICBsb29rRGlzdDogbnVtYmVyLFxuICAgICAgICBvbmNvbWluZ1RyYWZmaWMgPSBmYWxzZSxcbiAgICAgICAgaWdub3JlSWZBaXJib3JuZSA9IGZhbHNlXG4gICAgICApID0+IHtcbiAgICAgICAgaWYgKGlnbm9yZUlmQWlyYm9ybmUgJiYgYWlyYm9ybmVPdmVyVHJhZmZpYykgcmV0dXJuO1xuICAgICAgICBjb25zdCBhaGVhZCA9IHRoaXMuc2lnbmVkVHJhY2tEZWx0YShvYnNTLCByV3JhcHBlZCk7XG4gICAgICAgIGNvbnN0IGVmZkxvb2sgPSBvbmNvbWluZ1RyYWZmaWMgPyBsb29rRGlzdCArIDI2IDogbG9va0Rpc3Q7XG4gICAgICAgIGlmIChhaGVhZCA+IDEuMiAmJiBhaGVhZCA8IGVmZkxvb2spIHtcbiAgICAgICAgICBpZiAoTWF0aC5hYnMoci5sYXRlcmFsIC0gb2JzTGF0KSA8IGhhbGZXICsgY2xlYXJhbmNlUGFkKSB7XG4gICAgICAgICAgICBjdXJyZW50UGF0aEJsb2NrZWQgPSB0cnVlO1xuICAgICAgICAgIH1cbiAgICAgICAgICBpZiAob2JzTGF0ID49IDApIHtcbiAgICAgICAgICAgIGZvciAobGV0IGxpID0gMDsgbGkgPCByaWdodExhbmVzLmxlbmd0aDsgbGkrKykge1xuICAgICAgICAgICAgICBpZiAoTWF0aC5hYnMocmlnaHRMYW5lc1tsaV0gLSBvYnNMYXQpIDwgaGFsZlcgKyBjbGVhcmFuY2VQYWQpIHtcbiAgICAgICAgICAgICAgICByaWdodEJsb2NrZWRbbGldID0gdHJ1ZTtcbiAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICBmb3IgKGxldCBsaSA9IDA7IGxpIDwgbGVmdExhbmVzLmxlbmd0aDsgbGkrKykge1xuICAgICAgICAgICAgICBpZiAoTWF0aC5hYnMobGVmdExhbmVzW2xpXSAtIG9ic0xhdCkgPCBoYWxmVyArIGNsZWFyYW5jZVBhZCkge1xuICAgICAgICAgICAgICAgIGxlZnRCbG9ja2VkW2xpXSA9IHRydWU7XG4gICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH07XG5cbiAgICAgIGZvciAoY29uc3QgdCBvZiB0aGlzLnRyYWZmaWMpIHtcbiAgICAgICAgc2Nhbk9ic3RhY2xlKHQucywgdC5sYXRlcmFsLCAxLjM1LCBkb2RnZUxvb2tEaXN0LCB0LnNwZWVkIDwgMCwgdHJ1ZSk7XG4gICAgICAgIC8vIFN1YnRsZSBuZWFyLW1pc3Mgbml0cm8gYm9udXMgZm9yIHJpdmFscyB3aXRoIG5lYXJNaXNzTml0cm8gcGVya1xuICAgICAgICBpZiAoY2guc3BlY2lhbFBlcmsua2luZCA9PT0gJ25lYXJNaXNzTml0cm8nICYmIHIuaGVpZ2h0IDwgMS40NSkge1xuICAgICAgICAgIGNvbnN0IGRzVCA9IE1hdGguYWJzKHRoaXMuc2lnbmVkVHJhY2tEZWx0YSh0LnMsIHJXcmFwcGVkKSk7XG4gICAgICAgICAgY29uc3QgZGxUID0gTWF0aC5hYnMoci5sYXRlcmFsIC0gdC5sYXRlcmFsKTtcbiAgICAgICAgICBpZiAoZHNUIDwgMi4yICYmIGRsVCA+IDEuNSAmJiBkbFQgPCAyLjkpIHtcbiAgICAgICAgICAgIHIubml0cm8gPSBNYXRoLm1pbigxMDAsIHIubml0cm8gKyA2ICogY2gubml0cm9DaGFyZ2VNb2QgKiBjaC5zcGVjaWFsUGVyay52YWx1ZSAqIGR0KTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICAgIGZvciAoY29uc3QgcCBvZiB0aGlzLnBvbGljZSkge1xuICAgICAgICBpZiAocC5hY3RpdmUpIHNjYW5PYnN0YWNsZSh0aGlzLnRyYWNrLndyYXBTKHAucyksIHAubGF0ZXJhbCwgMS41LCBkb2RnZUxvb2tEaXN0LCBmYWxzZSwgdHJ1ZSk7XG4gICAgICB9XG4gICAgICBmb3IgKGxldCByaiA9IDA7IHJqIDwgdGhpcy5yaXZhbHMubGVuZ3RoOyByaisrKSB7XG4gICAgICAgIGlmIChyaSA9PT0gcmopIGNvbnRpbnVlO1xuICAgICAgICBjb25zdCBvdGhlciA9IHRoaXMucml2YWxzW3JqXTtcbiAgICAgICAgY29uc3QgZGlmZlMgPSBvdGhlci5zIC0gci5zO1xuICAgICAgICBpZiAoZGlmZlMgPiAwLjggJiYgZGlmZlMgPCAyOCAmJiBNYXRoLmFicyhvdGhlci5oZWlnaHQgLSByLmhlaWdodCkgPCAxLjMpIHtcbiAgICAgICAgICBzY2FuT2JzdGFjbGUodGhpcy50cmFjay53cmFwUyhvdGhlci5zKSwgb3RoZXIubGF0ZXJhbCwgMS4zNSwgMzApO1xuICAgICAgICAgIGlmIChNYXRoLmFicyhvdGhlci5sYXRlcmFsIC0gci5sYXRlcmFsKSA8IDIuMiAmJiBvdGhlci5zcGVlZCA8IHIuc3BlZWQgKyAyLjApIHtcbiAgICAgICAgICAgIHNsb3dlclJpdmFsQWhlYWQgPSB0cnVlO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgfVxuXG4gICAgICAvLyA3Yy4gMy10aWVyIHNtb290aCwgZGlzY3JlZXQgcnViYmVyLWJhbmRpbmcgKDAlIG5lYXIgcGxheWVyOyArNSUuLisxMiUgZmFyIGJlaGluZDsgLTUlLi4tMTAlIGZhciBhaGVhZClcbiAgICAgIGxldCB0YXJnZXRSdWJiZXJCYW5kID0gMS4wO1xuICAgICAgaWYgKGdhcCA+IDU1KSB7XG4gICAgICAgIGlmIChnYXAgPCA4MCkge1xuICAgICAgICAgIHRhcmdldFJ1YmJlckJhbmQgPSAxLjAgKyAwLjA1ICogKChnYXAgLSA1NSkgLyAyNSk7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgY29uc3QgdCA9IE1hdGgubWluKDEsIChnYXAgLSA4MCkgLyAxMjApO1xuICAgICAgICAgIHRhcmdldFJ1YmJlckJhbmQgPSAxLjA1ICsgMC4wNyAqIHQ7XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSBpZiAoZ2FwIDwgLTc1KSB7XG4gICAgICAgIGNvbnN0IGxlYWQgPSAtZ2FwO1xuICAgICAgICBpZiAobGVhZCA8IDEwNSkge1xuICAgICAgICAgIHRhcmdldFJ1YmJlckJhbmQgPSAxLjAgLSAwLjA1ICogKChsZWFkIC0gNzUpIC8gMzApO1xuICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgIGNvbnN0IHQgPSBNYXRoLm1pbigxLCAobGVhZCAtIDEwNSkgLyAxMjUpO1xuICAgICAgICAgIHRhcmdldFJ1YmJlckJhbmQgPSAwLjk1IC0gMC4wNSAqIHQ7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICAgIHIucnViYmVyQmFuZE11bHQgKz0gKHRhcmdldFJ1YmJlckJhbmQgLSByLnJ1YmJlckJhbmRNdWx0KSAqIE1hdGgubWluKDEsIGR0ICogMS40KTtcblxuICAgICAgY29uc3QgYmFzZUNydWlzZVNwZWVkID0gUExBWUVSX0JBU0VfTk9STUFMX1NQRUVEICogY2gudG9wU3BlZWRNb2Q7XG4gICAgICBjb25zdCBpbkZhckFoZWFkQmFuZCA9IGdhcCA8IC03NSB8fCByLnJ1YmJlckJhbmRNdWx0IDwgMC45OTU7XG4gICAgICByLmluRmFyQWhlYWRCYW5kID0gaW5GYXJBaGVhZEJhbmQ7XG4gICAgICBjb25zdCByaXZhbExhcCA9IE1hdGguZmxvb3Ioci5zIC8gdGhpcy50cmFjay50b3RhbExlbmd0aCkgKyAxO1xuXG4gICAgICAvLyA3Yi4gUml2YWwgMi1sZXZlbCBuaXRybyBjaGFyZ2luZyAmIGFyY2hldHlwZS1kcml2ZW4gZmlyaW5nIChMZXZlbCAxOiAyNSUgcmVkOyBMZXZlbCAyOiA+NTAlIGZ1bGwgYmx1ZSlcbiAgICAgIGlmIChyLnR1cmJvQWN0aXZlKSB7XG4gICAgICAgIHIudHVyYm9UaW1lciAtPSBkdDtcbiAgICAgICAgLy8gQ3V0IG9mZiBuaXRybyBpZiByaXZhbCBwdXNoZXMgZGVlcCBpbnRvIHRoZSBcImZhciBhaGVhZFwiIGJhbmQgc28gdGhleSBuZXZlciBkaXNhcHBlYXIgb2ZmIHRoZSBtYXBcbiAgICAgICAgaWYgKHIudHVyYm9UaW1lciA8PSAwIHx8IGdhcCA8IC04OCkge1xuICAgICAgICAgIGNvbnN0IHdhc0JsdWUgPSByLm5pdHJvTW9kZSA9PT0gJ2JsdWUnO1xuICAgICAgICAgIHIudHVyYm9BY3RpdmUgPSBmYWxzZTtcbiAgICAgICAgICByLm5pdHJvTW9kZSA9ICdub25lJztcbiAgICAgICAgICByLnR1cmJvQ29vbGRvd24gPVxuICAgICAgICAgICAgYXJjaCA9PT0gJ2FncmVzc2l2bydcbiAgICAgICAgICAgICAgPyB3YXNCbHVlXG4gICAgICAgICAgICAgICAgPyA1LjVcbiAgICAgICAgICAgICAgICA6IDMuMlxuICAgICAgICAgICAgICA6IGFyY2ggPT09ICd0ZWNuaWNvJ1xuICAgICAgICAgICAgICA/IHdhc0JsdWVcbiAgICAgICAgICAgICAgICA/IDYuNVxuICAgICAgICAgICAgICAgIDogNC41XG4gICAgICAgICAgICAgIDogd2FzQmx1ZVxuICAgICAgICAgICAgICA/IDcuMlxuICAgICAgICAgICAgICA6IDUuMjtcbiAgICAgICAgfVxuICAgICAgfSBlbHNlIHtcbiAgICAgICAgci50dXJib0Nvb2xkb3duID0gTWF0aC5tYXgoMCwgci50dXJib0Nvb2xkb3duIC0gZHQpO1xuICAgICAgICBsZXQgbml0cm9HYWluID0gMS44ICogY2gubml0cm9DaGFyZ2VNb2Q7XG4gICAgICAgIGlmIChjaC5zcGVjaWFsUGVyay5raW5kID09PSAnZHJpZnROaXRybycgJiYgYWJzQ3VydiA+IDAuMDAxOCkge1xuICAgICAgICAgIG5pdHJvR2FpbiAqPSBjaC5zcGVjaWFsUGVyay52YWx1ZTtcbiAgICAgICAgfVxuICAgICAgICByLm5pdHJvID0gTWF0aC5taW4oMTAwLCByLm5pdHJvICsgbml0cm9HYWluICogZHQpO1xuXG4gICAgICAgIC8vIE5ldmVyIGZpcmUgbml0cm8gd2hpbGUgaW4gdGhlIFwiZmFyIGFoZWFkXCIgcnViYmVyLWJhbmRpbmcgYmFuZCwgYWlyYm9ybmUsIG9yIGJsb2NrZWRcbiAgICAgICAgaWYgKHIudHVyYm9Db29sZG93biA8PSAwICYmICFpbkZhckFoZWFkQmFuZCAmJiAhci5haXJib3JuZSAmJiAhY3VycmVudFBhdGhCbG9ja2VkICYmIGFic0N1cnYgPCAwLjAwMjYpIHtcbiAgICAgICAgICBsZXQgZmlyZUxldmVsOiAwIHwgMSB8IDIgPSAwO1xuICAgICAgICAgIGlmIChhcmNoID09PSAnYWdyZXNzaXZvJykge1xuICAgICAgICAgICAgLy8gUHJpb3JpdGl6ZXMgcXVpY2sgMjUlIHJlZCBidXJzdHMgYXMgc29vbiBhcyByZWFjaGluZyAyNSU7IGZpcmVzIGJsdWUgaWYgPjUwJSBnYWluZWQgcmFwaWRseSB2aWEgcmFtcHMvaXRlbXNcbiAgICAgICAgICAgIGlmIChyLm5pdHJvID4gNTApIGZpcmVMZXZlbCA9IDI7XG4gICAgICAgICAgICBlbHNlIGlmIChyLm5pdHJvID49IDI1KSBmaXJlTGV2ZWwgPSAxO1xuICAgICAgICAgIH0gZWxzZSBpZiAoYXJjaCA9PT0gJ3RlY25pY28nKSB7XG4gICAgICAgICAgICAvLyBTYXZlcyBiYXIgZm9yIFN1cGVyIE5pdHJvIGJsdWUgKD41MCUpIG9uIHNwZWVkIHJlY292ZXJpZXMgb3IgZmluYWwgbGFwICgzLzMpOyB1c2VzIDI1JSBvbmx5IGlmIGZhciBiZWhpbmRcbiAgICAgICAgICAgIGNvbnN0IG5lZWRzUmVjb3ZlcnkgPVxuICAgICAgICAgICAgICAoci5yZWNlbnRDdXJ2ZVRpbWVyID4gMCB8fCByLnJlY2VudERvZGdlVGltZXIgPiAwKSAmJiByLnNwZWVkIDwgYmFzZUNydWlzZVNwZWVkICogMC45NjtcbiAgICAgICAgICAgIGNvbnN0IGZpbmFsTGFwUHVzaCA9IHJpdmFsTGFwID49IFRPVEFMX0xBUFM7XG4gICAgICAgICAgICBjb25zdCBmYXJCZWhpbmQgPSBnYXAgPiA1NTtcbiAgICAgICAgICAgIGlmIChyLm5pdHJvID4gNTAgJiYgKG5lZWRzUmVjb3ZlcnkgfHwgZmluYWxMYXBQdXNoIHx8IGZhckJlaGluZCB8fCByLm5pdHJvID49IDkyKSkge1xuICAgICAgICAgICAgICBmaXJlTGV2ZWwgPSAyO1xuICAgICAgICAgICAgfSBlbHNlIGlmIChyLm5pdHJvID49IDI1ICYmIGZhckJlaGluZCkge1xuICAgICAgICAgICAgICBmaXJlTGV2ZWwgPSAxO1xuICAgICAgICAgICAgfVxuICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAvLyAnY29uc3RhbnRlJzogcmVndWxhciAyNSUgYnVyc3RzIGF0IGNhZGVuY2VkIGludGVydmFsczsgdXNlcyBibHVlIGlmIGV4Y2VlZGluZyA1MCUgd2l0aG91dCBzcGVuZGluZ1xuICAgICAgICAgICAgaWYgKHIubml0cm8gPiA1MCkgZmlyZUxldmVsID0gMjtcbiAgICAgICAgICAgIGVsc2UgaWYgKHIubml0cm8gPj0gMjUpIGZpcmVMZXZlbCA9IDE7XG4gICAgICAgICAgfVxuXG4gICAgICAgICAgaWYgKGZpcmVMZXZlbCA9PT0gMSkge1xuICAgICAgICAgICAgY29uc3QgYmVmb3JlID0gci5uaXRybztcbiAgICAgICAgICAgIHIubml0cm8gPSBNYXRoLm1heCgwLCByLm5pdHJvIC0gMjUpO1xuICAgICAgICAgICAgci50dXJib0FjdGl2ZSA9IHRydWU7XG4gICAgICAgICAgICByLm5pdHJvTW9kZSA9ICdyZWQnO1xuICAgICAgICAgICAgLy8gfjcyJSBvZiBwbGF5ZXIncyBzaG9ydC10YXAgZHVyYXRpb24gKDEuMDVzKSBhbmQgfjY5JSBvZiBpbXB1bHNlICg2LjUpXG4gICAgICAgICAgICByLnR1cmJvVGltZXIgPSAwLjc2O1xuICAgICAgICAgICAgci5zcGVlZCArPSA0LjU7XG4gICAgICAgICAgICBpZiAoU0hPV19SSVZBTF9OSVRST19ERUJVRykge1xuICAgICAgICAgICAgICBjb25zb2xlLmxvZyhcbiAgICAgICAgICAgICAgICBgW1JpdmFsIE5pdHJvXSAke2NoLm5hbWV9ICgke2FyY2h9KSBOMSBOSVRSTyAoLTI1JSkgfCAke01hdGgucm91bmQoYmVmb3JlKX0lIC0+ICR7TWF0aC5yb3VuZChyLm5pdHJvKX0lIHwgJHtyLnR1cmJvVGltZXIudG9GaXhlZCgyKX1zYFxuICAgICAgICAgICAgICApO1xuICAgICAgICAgICAgfVxuICAgICAgICAgIH0gZWxzZSBpZiAoZmlyZUxldmVsID09PSAyKSB7XG4gICAgICAgICAgICBjb25zdCBiZWZvcmUgPSByLm5pdHJvO1xuICAgICAgICAgICAgci5uaXRybyA9IDA7XG4gICAgICAgICAgICByLnR1cmJvQWN0aXZlID0gdHJ1ZTtcbiAgICAgICAgICAgIHIubml0cm9Nb2RlID0gJ2JsdWUnO1xuICAgICAgICAgICAgLy8gNzAlIG9mIHBsYXllcidzIFN1cGVyIE5pdHJvIGR1cmF0aW9uIGFuZCB+NzAlIG9mIGltcHVsc2UgKDEyLjUpXG4gICAgICAgICAgICByLnR1cmJvVGltZXIgPSAwLjcwICogKDEuODUgKyAoYmVmb3JlIC8gMTAwKSAqIDEuNDUpO1xuICAgICAgICAgICAgci5zcGVlZCArPSA4Ljg7XG4gICAgICAgICAgICBpZiAoU0hPV19SSVZBTF9OSVRST19ERUJVRykge1xuICAgICAgICAgICAgICBjb25zb2xlLmxvZyhcbiAgICAgICAgICAgICAgICBgW1JpdmFsIE5pdHJvXSAke2NoLm5hbWV9ICgke2FyY2h9KSBOMiBTVVBFUiBBWlVMICgke01hdGgucm91bmQoYmVmb3JlKX0lIC0+IDAlKSB8ICR7ci50dXJib1RpbWVyLnRvRml4ZWQoMil9c2BcbiAgICAgICAgICAgICAgKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH1cblxuICAgICAgLy8gN2QuIFJlbGF0aXZlIHNwZWVkICYgYWNjZWxlcmF0aW9uIChwdXJlbHkgcmVsYXRpdmUgdG8gUExBWUVSX0JBU0VfTk9STUFMX1NQRUVEICYgUExBWUVSX0JBU0VfTk9STUFMX0FDQ0VMKVxuICAgICAgLy8gUml2YWwgbml0cm8gc3BlZWQgZ2FpbiAofjcwJSBvZiBwbGF5ZXIncyBMZXZlbCAxIHJlZCAvIExldmVsIDIgYmx1ZSkgbmV2ZXIgc3RhY2tzIG9uIHRvcCBvZiByZWNvdmVyeSBydWJiZXItYmFuZGluZ1xuICAgICAgY29uc3QgcGVya1R1cmJvTXVsdCA9IGNoLnNwZWNpYWxQZXJrLmtpbmQgPT09ICd0dXJib0Jvb3N0JyA/IGNoLnNwZWNpYWxQZXJrLnZhbHVlIDogMS4wO1xuICAgICAgY29uc3QgdHVyYm9NdWx0ID0gci50dXJib0FjdGl2ZVxuICAgICAgICA/IHIubml0cm9Nb2RlID09PSAnYmx1ZSdcbiAgICAgICAgICA/IDEuMCArIDAuMzkgKiBwZXJrVHVyYm9NdWx0XG4gICAgICAgICAgOiAxLjAgKyAwLjIxICogcGVya1R1cmJvTXVsdFxuICAgICAgICA6IHIubGFuZGluZ0Jvb3N0VGltZXIgPiAwXG4gICAgICAgID8gMS4wOFxuICAgICAgICA6IDEuMDtcbiAgICAgIGNvbnN0IGVmZmVjdGl2ZVBhY2VNdWx0ID1cbiAgICAgICAgci5ydWJiZXJCYW5kTXVsdCA+IDEuMCA/IE1hdGgubWF4KHR1cmJvTXVsdCwgci5ydWJiZXJCYW5kTXVsdCkgOiB0dXJib011bHQgKiByLnJ1YmJlckJhbmRNdWx0O1xuICAgICAgY29uc3Qgc2xvcGVNdWx0ID0gci5haXJib3JuZSA/IDEuMCA6IDEuMCAtIE1hdGguc2luKGxvb2tTYW1wbGUuc2xvcGVBbmdsZSkgKiAxLjE1O1xuXG4gICAgICBjb25zdCBhcmNoQ3VydmVGYWN0b3IgPSBhcmNoID09PSAndGVjbmljbycgPyAwLjY1IDogYXJjaCA9PT0gJ2NvbnN0YW50ZScgPyAwLjgwIDogMC45NTtcbiAgICAgIGxldCBjdXJ2ZURyYWdQY3QgPSAoTWF0aC5taW4oMC4wOCwgYWJzQ3VydiAqIDIuOCkgKiBhcmNoQ3VydmVGYWN0b3IpIC8gY2guaGFuZGxpbmdNb2Q7XG4gICAgICBpZiAoY2guc3BlY2lhbFBlcmsua2luZCA9PT0gJ2N1cnZlR3JpcCcpIHtcbiAgICAgICAgY3VydmVEcmFnUGN0IC89IGNoLnNwZWNpYWxQZXJrLnZhbHVlO1xuICAgICAgfSBlbHNlIGlmIChjaC5zcGVjaWFsUGVyay5raW5kID09PSAnc3RlYWR5UGFjZScpIHtcbiAgICAgICAgY3VydmVEcmFnUGN0ICo9IGNoLnNwZWNpYWxQZXJrLnZhbHVlO1xuICAgICAgfVxuXG4gICAgICBjb25zdCBtaXN0YWtlTXVsdCA9IHIubWlzdGFrZVRpbWVyID4gMCA/IDAuOTYgOiAxLjA7XG4gICAgICBjb25zdCB0YXJnZXRTcGVlZCA9XG4gICAgICAgIGJhc2VDcnVpc2VTcGVlZCAqIGVmZmVjdGl2ZVBhY2VNdWx0ICogc2xvcGVNdWx0ICogKDEgLSBjdXJ2ZURyYWdQY3QpICogbWlzdGFrZU11bHQ7XG5cbiAgICAgIGNvbnN0IGFjY2VsQm9vc3QgPSByLnR1cmJvQWN0aXZlID8gKHIubml0cm9Nb2RlID09PSAnYmx1ZScgPyAyLjA4IDogMS41NikgOiAxLjA7XG4gICAgICBjb25zdCBtYXhBY2NlbFJhdGUgPSBQTEFZRVJfQkFTRV9OT1JNQUxfQUNDRUwgKiBjaC5hY2NlbE1vZCAqIGFjY2VsQm9vc3Q7XG4gICAgICBjb25zdCBtYXhEZWNlbFJhdGUgPSBQTEFZRVJfQkFTRV9OT1JNQUxfQUNDRUwgKiAxLjI1O1xuICAgICAgY29uc3Qgc3BlZWREaWZmID0gdGFyZ2V0U3BlZWQgLSByLnNwZWVkO1xuICAgICAgY29uc3QgZHYgPVxuICAgICAgICBzcGVlZERpZmYgPj0gMFxuICAgICAgICAgID8gTWF0aC5taW4oc3BlZWREaWZmLCBtYXhBY2NlbFJhdGUgKiBkdClcbiAgICAgICAgICA6IE1hdGgubWF4KHNwZWVkRGlmZiwgLW1heERlY2VsUmF0ZSAqIGR0KTtcbiAgICAgIHIuc3BlZWQgPSBNYXRoLm1heCgwLCByLnNwZWVkICsgZHYpO1xuICAgICAgci5zICs9IHIuc3BlZWQgKiBkdDtcblxuICAgICAgLy8gN2UuIEFudGktc2luZ2xlLWZpbGUgcmFjaW5nIGxpbmUsIGFyY2hldHlwZSB0YXJnZXQgc2Vla2luZyAocGlja3VwcyAmIHJhbXBzKSwgb25jb21pbmcgb3ZlcnRha2luZyAmIG9ic3RhY2xlIGRvZGdpbmdcbiAgICAgIHIubGFuZVRpbWVyIC09IGR0O1xuICAgICAgY29uc3QgaW5HYXBOb3cgPSB0aGlzLnRyYWNrLmlzTWVkaWFuR2FwKHIucyk7XG4gICAgICBjb25zdCBuZWFyR2FwID0gaW5HYXBOb3cgfHwgdGhpcy50cmFjay5pc01lZGlhbkdhcChyLnMgKyAxMik7XG4gICAgICBjb25zdCByaWdodEJsb2NrZWRDb3VudCA9IHJpZ2h0QmxvY2tlZC5maWx0ZXIoQm9vbGVhbikubGVuZ3RoO1xuICAgICAgY29uc3QgbGVmdEJsb2NrZWRDb3VudCA9IGxlZnRCbG9ja2VkLmZpbHRlcihCb29sZWFuKS5sZW5ndGg7XG5cbiAgICAgIGlmICghci5haXJib3JuZSkge1xuICAgICAgICBpZiAoci5vbmNvbWluZykge1xuICAgICAgICAgIHIub25jb21pbmdUaW1lciAtPSBkdDtcbiAgICAgICAgICAvLyBSZXR1cm4gdG8gcmlnaHQgY2FycmlhZ2V3YXkgYXQgYSBtZWRpYW4gZ2FwIHdoZW4gdGltZXIgZW5kcyBvciBvbmNvbWluZyBnZXRzIGNyb3dkZWRcbiAgICAgICAgICBpZiAobmVhckdhcCAmJiAoci5vbmNvbWluZ1RpbWVyIDw9IDAgfHwgbGVmdEJsb2NrZWRDb3VudCA+PSAyKSkge1xuICAgICAgICAgICAgci5vbmNvbWluZyA9IGZhbHNlO1xuICAgICAgICAgIH1cbiAgICAgICAgfSBlbHNlIGlmIChuZWFyR2FwICYmIGxlZnRCbG9ja2VkQ291bnQgPCBsZWZ0TGFuZXMubGVuZ3RoKSB7XG4gICAgICAgICAgLy8gQXJjaGV0eXBlIGRlY2lzaW9uIHRvIGNyb3NzIGludG8gb25jb21pbmcgbGFuZSAoXCJjb250cmFtXHUwMEUzb1wiKSBmb3Igb3BlbiBvdmVydGFraW5nIHNwYWNlXG4gICAgICAgICAgY29uc3Qgd2FudHNPbmNvbWluZyA9XG4gICAgICAgICAgICAoYXJjaCA9PT0gJ2FncmVzc2l2bycgJiZcbiAgICAgICAgICAgICAgKGN1cnJlbnRQYXRoQmxvY2tlZCB8fFxuICAgICAgICAgICAgICAgIHNsb3dlclJpdmFsQWhlYWQgfHxcbiAgICAgICAgICAgICAgICByaWdodEJsb2NrZWRDb3VudCA+PSAyIHx8XG4gICAgICAgICAgICAgICAgKHIubGFuZVRpbWVyIDw9IDAgJiYgbGVmdEJsb2NrZWRDb3VudCA9PT0gMCAmJiBNYXRoLnJhbmRvbSgpIDwgMC4zNSkpKSB8fFxuICAgICAgICAgICAgKGFyY2ggPT09ICd0ZWNuaWNvJyAmJiByaWdodEJsb2NrZWRDb3VudCA+PSByaWdodExhbmVzLmxlbmd0aCkgfHxcbiAgICAgICAgICAgIChhcmNoID09PSAnY29uc3RhbnRlJyAmJiByaWdodEJsb2NrZWRDb3VudCA+PSByaWdodExhbmVzLmxlbmd0aCAmJiBsZWZ0QmxvY2tlZENvdW50ID09PSAwKTtcblxuICAgICAgICAgIGlmICh3YW50c09uY29taW5nKSB7XG4gICAgICAgICAgICByLm9uY29taW5nID0gdHJ1ZTtcbiAgICAgICAgICAgIHIub25jb21pbmdUaW1lciA9IGFyY2ggPT09ICdhZ3Jlc3Npdm8nID8gNC4yICsgTWF0aC5yYW5kb20oKSAqIDIuNCA6IDIuNTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH1cblxuICAgICAgLy8gQ29tcHV0ZSByaXZhbCdzIHBlcnNvbmFsIHByZWZlcnJlZCBjcnVpc2luZyBsYXRlcmFsIHBvc2l0aW9uIChwcmV2ZW50cyBzaW5nbGUtZmlsZSB0cmFpbnMpXG4gICAgICBjb25zdCBzd2F5QW1wID0gYXJjaCA9PT0gJ2NvbnN0YW50ZScgPyAwLjQ1IDogYXJjaCA9PT0gJ3RlY25pY28nID8gMC43NSA6IDEuMDU7XG4gICAgICBjb25zdCBzd2F5RnJlcSA9IGFyY2ggPT09ICdjb25zdGFudGUnID8gMC4zNSA6IGFyY2ggPT09ICd0ZWNuaWNvJyA/IDAuNDggOiAwLjYyO1xuICAgICAgY29uc3Qgc3VidGxlVmFyaWF0aW9uID0gTWF0aC5zaW4odGhpcy5wUmFjZVRpbWUgKiBzd2F5RnJlcSArIHIubGluZVBoYXNlKSAqIHN3YXlBbXA7XG4gICAgICBjb25zdCBhcGV4QmlhcyA9XG4gICAgICAgIE1hdGgubWF4KC0yLjEsIE1hdGgubWluKDIuMSwgbG9va1NhbXBsZS5jdXJ2YXR1cmUgKiA1MjApKSAqXG4gICAgICAgIChhcmNoID09PSAndGVjbmljbycgPyAxLjE1IDogYXJjaCA9PT0gJ2NvbnN0YW50ZScgPyAwLjY1IDogMC45KTtcblxuICAgICAgY29uc3QgcHJlZkxhdCA9IHIub25jb21pbmdcbiAgICAgICAgPyAtQ0FSUklBR0VXQVlfQ0VOVEVSICsgY2gucHJlZmVycmVkTGFuZU9mZnNldCAqIDMuOCArIHN1YnRsZVZhcmlhdGlvblxuICAgICAgICA6IENBUlJJQUdFV0FZX0NFTlRFUiArIGNoLnByZWZlcnJlZExhbmVPZmZzZXQgKiA0LjggKyBzdWJ0bGVWYXJpYXRpb24gKyBhcGV4QmlhcztcbiAgICAgIGNvbnN0IGNsYW1wZWRQcmVmTGF0ID0gY2xhbXBSaXZhbFRvU2lkZShwcmVmTGF0LCByLm9uY29taW5nLCBmYWxzZSk7XG5cbiAgICAgIGNvbnN0IGFjdGl2ZUxhbmVzID0gci5vbmNvbWluZyA/IGxlZnRMYW5lcyA6IHJpZ2h0TGFuZXM7XG4gICAgICBjb25zdCBhY3RpdmVCbG9ja2VkID0gci5vbmNvbWluZyA/IGxlZnRCbG9ja2VkIDogcmlnaHRCbG9ja2VkO1xuXG4gICAgICBjb25zdCBwaWNrQmVzdExhbmUgPSAocHJlZmVyQ2xvc2VUb0N1cnJlbnQ6IGJvb2xlYW4pOiBudW1iZXIgPT4ge1xuICAgICAgICBsZXQgYmVzdExhbmUgPSBjbGFtcGVkUHJlZkxhdDtcbiAgICAgICAgbGV0IGJlc3RTY29yZSA9IC0xZTk7XG4gICAgICAgIGZvciAobGV0IGxpID0gMDsgbGkgPCBhY3RpdmVMYW5lcy5sZW5ndGg7IGxpKyspIHtcbiAgICAgICAgICBjb25zdCBsYW5lID0gYWN0aXZlTGFuZXNbbGldO1xuICAgICAgICAgIGNvbnN0IHNjb3JlID1cbiAgICAgICAgICAgIChhY3RpdmVCbG9ja2VkW2xpXSA/IC0xMjAgOiAxMikgLVxuICAgICAgICAgICAgTWF0aC5hYnMobGFuZSAtIGNsYW1wZWRQcmVmTGF0KSAqIChwcmVmZXJDbG9zZVRvQ3VycmVudCA/IDAuNTUgOiAxLjApIC1cbiAgICAgICAgICAgIE1hdGguYWJzKGxhbmUgLSByLmxhdGVyYWwpICogKHByZWZlckNsb3NlVG9DdXJyZW50ID8gMC42NSA6IDAuMjUpO1xuICAgICAgICAgIGlmIChzY29yZSA+IGJlc3RTY29yZSkge1xuICAgICAgICAgICAgYmVzdFNjb3JlID0gc2NvcmU7XG4gICAgICAgICAgICBiZXN0TGFuZSA9IGxhbmU7XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICAgIHJldHVybiBiZXN0TGFuZTtcbiAgICAgIH07XG5cbiAgICAgIGNvbnN0IG1heExhdFZlbCA9IDYuMiAqIGNoLmxhbmVDaGFuZ2VSYXRlICogY2guaGFuZGxpbmdNb2Q7XG4gICAgICBjb25zdCBsYXRHYWluID0gMi44ICogY2gubGFuZUNoYW5nZVJhdGU7XG5cbiAgICAgIC8vIFNhZmUgY29ycmlkb3IgY2hlY2sgZm9yIHNlZWtpbmcgcGlja3VwcyBvciByYW1wcyB3aXRob3V0IHJvYm90aWMgc25hcHBpbmcgb3IgdHJhZmZpYyBjcmFzaGVzXG4gICAgICBjb25zdCBpc1BhdGhDbGVhclRvVGFyZ2V0ID0gKGFoZWFkRGlzdDogbnVtYmVyLCB0YXJnZXRMYXQ6IG51bWJlciwgY29ycmlkb3JQYWQ6IG51bWJlcik6IGJvb2xlYW4gPT4ge1xuICAgICAgICBjb25zdCBtaW5TcGFuID0gTWF0aC5taW4oci5sYXRlcmFsLCB0YXJnZXRMYXQpO1xuICAgICAgICBjb25zdCBtYXhTcGFuID0gTWF0aC5tYXgoci5sYXRlcmFsLCB0YXJnZXRMYXQpO1xuXG4gICAgICAgIGZvciAoY29uc3QgdCBvZiB0aGlzLnRyYWZmaWMpIHtcbiAgICAgICAgICBjb25zdCBvYnNBaGVhZCA9IHRoaXMuc2lnbmVkVHJhY2tEZWx0YSh0LnMsIHJXcmFwcGVkKTtcbiAgICAgICAgICBjb25zdCBleHRyYSA9IHQuc3BlZWQgPCAwID8gMjQgOiAxMjtcbiAgICAgICAgICBpZiAob2JzQWhlYWQgPiAtMS4wICYmIG9ic0FoZWFkIDwgYWhlYWREaXN0ICsgZXh0cmEpIHtcbiAgICAgICAgICAgIGNvbnN0IGluQ29ycmlkb3IgPSB0LmxhdGVyYWwgPj0gbWluU3BhbiAtICgxLjM1ICsgY29ycmlkb3JQYWQpICYmIHQubGF0ZXJhbCA8PSBtYXhTcGFuICsgKDEuMzUgKyBjb3JyaWRvclBhZCk7XG4gICAgICAgICAgICBjb25zdCBibG9ja3NEZXN0ID0gTWF0aC5hYnModC5sYXRlcmFsIC0gdGFyZ2V0TGF0KSA8IDEuMzUgKyBjb3JyaWRvclBhZDtcbiAgICAgICAgICAgIGlmIChpbkNvcnJpZG9yIHx8IGJsb2Nrc0Rlc3QpIHJldHVybiBmYWxzZTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgICAgZm9yIChjb25zdCBwIG9mIHRoaXMucG9saWNlKSB7XG4gICAgICAgICAgaWYgKCFwLmFjdGl2ZSkgY29udGludWU7XG4gICAgICAgICAgY29uc3Qgb2JzQWhlYWQgPSB0aGlzLnNpZ25lZFRyYWNrRGVsdGEodGhpcy50cmFjay53cmFwUyhwLnMpLCByV3JhcHBlZCk7XG4gICAgICAgICAgaWYgKG9ic0FoZWFkID4gLTEuMCAmJiBvYnNBaGVhZCA8IGFoZWFkRGlzdCArIDE0KSB7XG4gICAgICAgICAgICBpZiAocC5sYXRlcmFsID49IG1pblNwYW4gLSAoMS41ICsgY29ycmlkb3JQYWQpICYmIHAubGF0ZXJhbCA8PSBtYXhTcGFuICsgKDEuNSArIGNvcnJpZG9yUGFkKSkge1xuICAgICAgICAgICAgICByZXR1cm4gZmFsc2U7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICAgIGZvciAobGV0IHJqID0gMDsgcmogPCB0aGlzLnJpdmFscy5sZW5ndGg7IHJqKyspIHtcbiAgICAgICAgICBpZiAocmkgPT09IHJqKSBjb250aW51ZTtcbiAgICAgICAgICBjb25zdCBvdGhlciA9IHRoaXMucml2YWxzW3JqXTtcbiAgICAgICAgICBjb25zdCBkaWZmUyA9IG90aGVyLnMgLSByLnM7XG4gICAgICAgICAgaWYgKGRpZmZTID4gMC41ICYmIGRpZmZTIDwgTWF0aC5taW4oYWhlYWREaXN0ICsgNiwgMzIpICYmIE1hdGguYWJzKG90aGVyLmhlaWdodCAtIHIuaGVpZ2h0KSA8IDEuMikge1xuICAgICAgICAgICAgaWYgKE1hdGguYWJzKG90aGVyLmxhdGVyYWwgLSB0YXJnZXRMYXQpIDwgMS41NSkgcmV0dXJuIGZhbHNlO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgICBmb3IgKGNvbnN0IGZsIG9mIHRoaXMuZmxhcmVzKSB7XG4gICAgICAgICAgaWYgKCFmbC5hY3RpdmUgfHwgZmwueSA+IDEuMikgY29udGludWU7XG4gICAgICAgICAgY29uc3Qgb2JzQWhlYWQgPSB0aGlzLnNpZ25lZFRyYWNrRGVsdGEoZmwucywgcldyYXBwZWQpO1xuICAgICAgICAgIGlmIChvYnNBaGVhZCA+IDAgJiYgb2JzQWhlYWQgPCBhaGVhZERpc3QgKyA2ICYmIE1hdGguYWJzKGZsLmxhdGVyYWwgLSB0YXJnZXRMYXQpIDwgMS44KSB7XG4gICAgICAgICAgICByZXR1cm4gZmFsc2U7XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICAgIHJldHVybiB0cnVlO1xuICAgICAgfTtcblxuICAgICAgLy8gQ2hlY2sgaWYgcml2YWwgaXMgY3VycmVudGx5IHJpZGluZyBvbiBhIHJhbXAgc28gc3RlZXJpbmcgc3RheXMgbG9ja2VkIHN0cmFpZ2h0IHRocm91Z2ggbGF1bmNoXG4gICAgICBsZXQgb25SYW1wTGF0OiBudW1iZXIgfCBudWxsID0gbnVsbDtcbiAgICAgIGlmICghci5haXJib3JuZSkge1xuICAgICAgICBmb3IgKGNvbnN0IHJtIG9mIHRoaXMudHJhY2sucmFtcHMpIHtcbiAgICAgICAgICBjb25zdCBkc1JtID0gdGhpcy5zaWduZWRUcmFja0RlbHRhKHJXcmFwcGVkLCBybS5zKTtcbiAgICAgICAgICBpZiAoTWF0aC5hYnMoZHNSbSkgPD0gcm0ubGVuZ3RoICogMC41NSAmJiBNYXRoLmFicyhyLmxhdGVyYWwgLSBybS5sYXRlcmFsKSA8PSBybS53aWR0aCAqIDAuNTUpIHtcbiAgICAgICAgICAgIG9uUmFtcExhdCA9IHJtLmxhdGVyYWw7XG4gICAgICAgICAgICBicmVhaztcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH1cblxuICAgICAgLy8gU2NhbiBhaGVhZCBmb3Igbml0cm8gcGlja3VwcyBhbmQgcmFtcHMgYmFzZWQgb24gYXJjaGV0eXBlIHBlcnNvbmFsaXR5XG4gICAgICBsZXQgZGVzaXJlZFRhcmdldExhdDogbnVtYmVyIHwgbnVsbCA9IG51bGw7XG4gICAgICBsZXQgZGVzaXJlZFRhcmdldEtpbmQ6ICdub25lJyB8ICdwaWNrdXAnIHwgJ3JhbXAnID0gJ25vbmUnO1xuXG4gICAgICBpZiAoIXIuYWlyYm9ybmUgJiYgIWN1cnJlbnRQYXRoQmxvY2tlZCAmJiAhc2xvd2VyUml2YWxBaGVhZCAmJiBvblJhbXBMYXQgPT09IG51bGwpIHtcbiAgICAgICAgY29uc3QgdGFyZ2V0TG9va0Rpc3QgPSBhcmNoID09PSAnYWdyZXNzaXZvJyA/IDg2IDogYXJjaCA9PT0gJ3RlY25pY28nID8gNzQgOiA2MDtcbiAgICAgICAgY29uc3QgbWF4RGV2RnJvbUN1cnJlbnQgPSBhcmNoID09PSAnYWdyZXNzaXZvJyA/IDYuOCA6IGFyY2ggPT09ICd0ZWNuaWNvJyA/IDQuOCA6IDMuMDtcbiAgICAgICAgY29uc3QgbWF4RGV2RnJvbVByZWYgPSBhcmNoID09PSAnYWdyZXNzaXZvJyA/IDcuNiA6IGFyY2ggPT09ICd0ZWNuaWNvJyA/IDUuMiA6IDMuNDtcbiAgICAgICAgY29uc3QgY29ycmlkb3JQYWQgPSBhcmNoID09PSAndGVjbmljbycgPyAxLjk1IDogYXJjaCA9PT0gJ2NvbnN0YW50ZScgPyAxLjY1IDogMS4yNTtcbiAgICAgICAgbGV0IGJlc3RUYXJnZXRTY29yZSA9IDA7XG5cbiAgICAgICAgLy8gMS4gU2NhbiBzdHVudCByYW1wcyBhaGVhZCAob24gcmlnaHQgY2FycmlhZ2V3YXkpXG4gICAgICAgIGlmICghci5vbmNvbWluZyAmJiAoYXJjaCAhPT0gJ3RlY25pY28nIHx8IGFic0N1cnYgPCAwLjAwMjQpKSB7XG4gICAgICAgICAgZm9yIChjb25zdCBybSBvZiB0aGlzLnRyYWNrLnJhbXBzKSB7XG4gICAgICAgICAgICBjb25zdCBhaGVhZCA9IHRoaXMuc2lnbmVkVHJhY2tEZWx0YShybS5zLCByV3JhcHBlZCk7XG4gICAgICAgICAgICBpZiAoYWhlYWQgPCA4IHx8IGFoZWFkID4gdGFyZ2V0TG9va0Rpc3QgKyAxNCkgY29udGludWU7XG4gICAgICAgICAgICBjb25zdCBkZXZDdXJyID0gTWF0aC5hYnMocm0ubGF0ZXJhbCAtIHIubGF0ZXJhbCk7XG4gICAgICAgICAgICBjb25zdCBkZXZQcmVmID0gTWF0aC5hYnMocm0ubGF0ZXJhbCAtIGNsYW1wZWRQcmVmTGF0KTtcbiAgICAgICAgICAgIGlmIChkZXZDdXJyID4gbWF4RGV2RnJvbUN1cnJlbnQgfHwgZGV2UHJlZiA+IG1heERldkZyb21QcmVmKSBjb250aW51ZTtcblxuICAgICAgICAgICAgY29uc3QgdGltZVRvUmVhY2ggPSBNYXRoLm1heCgwLjE4LCBhaGVhZCAvIE1hdGgubWF4KDIwLCByLnNwZWVkKSk7XG4gICAgICAgICAgICBpZiAoZGV2Q3VyciA+IG1heExhdFZlbCAqIHRpbWVUb1JlYWNoICogMC43MikgY29udGludWU7XG4gICAgICAgICAgICBpZiAoIWlzUGF0aENsZWFyVG9UYXJnZXQoYWhlYWQsIHJtLmxhdGVyYWwsIGNvcnJpZG9yUGFkKSkgY29udGludWU7XG5cbiAgICAgICAgICAgIGNvbnN0IHJhbXBCYXNlID0gYXJjaCA9PT0gJ2FncmVzc2l2bycgPyAxLjYgOiBhcmNoID09PSAndGVjbmljbycgPyAxLjAgOiAwLjc4O1xuICAgICAgICAgICAgY29uc3Qgc2NvcmUgPSByYW1wQmFzZSAqICgxIC0gZGV2Q3VyciAvIChtYXhEZXZGcm9tQ3VycmVudCArIDIuNSkpICogKDEgLSBhaGVhZCAvICh0YXJnZXRMb29rRGlzdCArIDM1KSk7XG4gICAgICAgICAgICBpZiAoc2NvcmUgPiBiZXN0VGFyZ2V0U2NvcmUpIHtcbiAgICAgICAgICAgICAgYmVzdFRhcmdldFNjb3JlID0gc2NvcmU7XG4gICAgICAgICAgICAgIGRlc2lyZWRUYXJnZXRMYXQgPSBybS5sYXRlcmFsO1xuICAgICAgICAgICAgICBkZXNpcmVkVGFyZ2V0S2luZCA9ICdyYW1wJztcbiAgICAgICAgICAgIH1cbiAgICAgICAgICB9XG4gICAgICAgIH1cblxuICAgICAgICAvLyAyLiBTY2FuIGFjdGl2ZSBuaXRybyBwaWNrdXBzIGFoZWFkICh3aXRoaW4gcml2YWwncyBjYXJyaWFnZXdheSBib3VuZHMpXG4gICAgICAgIGNvbnN0IG5lZWRzTml0cm8gPSByLm5pdHJvIDwgOTI7XG4gICAgICAgIGlmIChuZWVkc05pdHJvICYmIChhcmNoICE9PSAndGVjbmljbycgfHwgYWJzQ3VydiA8IDAuMDAzKSkge1xuICAgICAgICAgIGZvciAoY29uc3QgcGsgb2YgdGhpcy5waWNrdXBzKSB7XG4gICAgICAgICAgICBpZiAoIXBrLmFjdGl2ZSB8fCByLnBpY2t1cENvb2xkb3ducy5oYXMocGsuaWQpKSBjb250aW51ZTtcbiAgICAgICAgICAgIGNvbnN0IHNhbWVTaWRlID0gci5vbmNvbWluZ1xuICAgICAgICAgICAgICA/IHBrLmxhdGVyYWwgPD0gLW1pblJpdmFsTGF0ICYmIHBrLmxhdGVyYWwgPj0gLW1heFJpdmFsTGF0XG4gICAgICAgICAgICAgIDogcGsubGF0ZXJhbCA+PSBtaW5SaXZhbExhdCAmJiBway5sYXRlcmFsIDw9IG1heFJpdmFsTGF0O1xuICAgICAgICAgICAgaWYgKCFzYW1lU2lkZSkgY29udGludWU7XG5cbiAgICAgICAgICAgIGNvbnN0IGFoZWFkID0gdGhpcy5zaWduZWRUcmFja0RlbHRhKHBrLnMsIHJXcmFwcGVkKTtcbiAgICAgICAgICAgIGlmIChhaGVhZCA8IDYgfHwgYWhlYWQgPiB0YXJnZXRMb29rRGlzdCkgY29udGludWU7XG4gICAgICAgICAgICBjb25zdCBkZXZDdXJyID0gTWF0aC5hYnMocGsubGF0ZXJhbCAtIHIubGF0ZXJhbCk7XG4gICAgICAgICAgICBjb25zdCBkZXZQcmVmID0gTWF0aC5hYnMocGsubGF0ZXJhbCAtIGNsYW1wZWRQcmVmTGF0KTtcbiAgICAgICAgICAgIGlmIChkZXZDdXJyID4gbWF4RGV2RnJvbUN1cnJlbnQgfHwgZGV2UHJlZiA+IG1heERldkZyb21QcmVmKSBjb250aW51ZTtcblxuICAgICAgICAgICAgY29uc3QgdGltZVRvUmVhY2ggPSBNYXRoLm1heCgwLjE1LCBhaGVhZCAvIE1hdGgubWF4KDIwLCByLnNwZWVkKSk7XG4gICAgICAgICAgICBpZiAoZGV2Q3VyciA+IG1heExhdFZlbCAqIHRpbWVUb1JlYWNoICogMC43MikgY29udGludWU7XG4gICAgICAgICAgICBpZiAoIWlzUGF0aENsZWFyVG9UYXJnZXQoYWhlYWQsIHBrLmxhdGVyYWwsIGNvcnJpZG9yUGFkKSkgY29udGludWU7XG5cbiAgICAgICAgICAgIGNvbnN0IG5pdHJvTmVlZE11bHQgPSByLm5pdHJvIDwgNTUgPyAxLjI1IDogMC45MjtcbiAgICAgICAgICAgIGNvbnN0IHBpY2t1cEJhc2UgPSAoYXJjaCA9PT0gJ2FncmVzc2l2bycgPyAxLjM4IDogYXJjaCA9PT0gJ3RlY25pY28nID8gMS4xIDogMC44OCkgKiBuaXRyb05lZWRNdWx0O1xuICAgICAgICAgICAgY29uc3Qgc2NvcmUgPSBwaWNrdXBCYXNlICogKDEgLSBkZXZDdXJyIC8gKG1heERldkZyb21DdXJyZW50ICsgMi4wKSkgKiAoMSAtIGFoZWFkIC8gKHRhcmdldExvb2tEaXN0ICsgMjUpKTtcbiAgICAgICAgICAgIGlmIChzY29yZSA+IGJlc3RUYXJnZXRTY29yZSkge1xuICAgICAgICAgICAgICBiZXN0VGFyZ2V0U2NvcmUgPSBzY29yZTtcbiAgICAgICAgICAgICAgZGVzaXJlZFRhcmdldExhdCA9IHBrLmxhdGVyYWw7XG4gICAgICAgICAgICAgIGRlc2lyZWRUYXJnZXRLaW5kID0gJ3BpY2t1cCc7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICB9XG5cbiAgICAgIHIuc2Vla2luZ1RhcmdldCA9IGRlc2lyZWRUYXJnZXRLaW5kO1xuXG4gICAgICBpZiAoci5haXJib3JuZSkge1xuICAgICAgICAvLyBIb2xkIHN0ZWFkeSB0cmFqZWN0b3J5IHdoaWxlIGFpcmJvcm5lIG9mZiBhIHJhbXBcbiAgICAgICAgci50YXJnZXRMYXRlcmFsID0gci5sYXRlcmFsO1xuICAgICAgfSBlbHNlIGlmIChvblJhbXBMYXQgIT09IG51bGwpIHtcbiAgICAgICAgLy8gU3RheSBhbGlnbmVkIHdpdGggdGhlIHJhbXAgZGVjayB1bnRpbCBsYXVuY2hcbiAgICAgICAgci50YXJnZXRMYXRlcmFsID0gb25SYW1wTGF0O1xuICAgICAgICByLnNlZWtpbmdUYXJnZXQgPSAncmFtcCc7XG4gICAgICB9IGVsc2UgaWYgKGN1cnJlbnRQYXRoQmxvY2tlZCB8fCBzbG93ZXJSaXZhbEFoZWFkKSB7XG4gICAgICAgIHIudGFyZ2V0TGF0ZXJhbCA9IHBpY2tCZXN0TGFuZSh0cnVlKTtcbiAgICAgICAgci5sYW5lVGltZXIgPSBhcmNoID09PSAndGVjbmljbycgPyAwLjQ1IDogMC42O1xuICAgICAgICByLnJlY2VudERvZGdlVGltZXIgPSAyLjA7XG4gICAgICAgIC8vIEFyY2hldHlwZSBtaXN0YWtlIHNlbnNpdGl2aXR5OiB0ZWNuaWNvIGFsbW9zdCBuZXZlciBzbGlwcywgYWdyZXNzaXZvIG1heSBzbGlnaHRseSBzY3J1YiBzcGVlZCBvbiBsYXRlIGRvZGdlc1xuICAgICAgICBpZiAoY3VycmVudFBhdGhCbG9ja2VkICYmIHIubWlzdGFrZVRpbWVyIDw9IDApIHtcbiAgICAgICAgICBjb25zdCBtaXN0YWtlUHJvYiA9IGFyY2ggPT09ICd0ZWNuaWNvJyA/IDAuMDA0IDogYXJjaCA9PT0gJ2NvbnN0YW50ZScgPyAwLjAxMiA6IDAuMDI1O1xuICAgICAgICAgIGlmIChNYXRoLnJhbmRvbSgpIDwgbWlzdGFrZVByb2IpIHtcbiAgICAgICAgICAgIHIubWlzdGFrZVRpbWVyID0gMC40NTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSBpZiAoZGVzaXJlZFRhcmdldExhdCAhPT0gbnVsbCkge1xuICAgICAgICByLnRhcmdldExhdGVyYWwgPSBkZXNpcmVkVGFyZ2V0TGF0O1xuICAgICAgfSBlbHNlIGlmIChcbiAgICAgICAgIXIub25jb21pbmcgJiZcbiAgICAgICAgZ2FwIDwgLTIgJiZcbiAgICAgICAgZ2FwID4gLTE2ICYmXG4gICAgICAgIE1hdGguYWJzKHRoaXMucExhdGVyYWwgLSByLmxhdGVyYWwpIDwgMi4yICYmXG4gICAgICAgIHRoaXMucExhdGVyYWwgPiBtaW5SaXZhbExhdCAmJlxuICAgICAgICB0aGlzLnBMYXRlcmFsIDwgbWF4Uml2YWxMYXRcbiAgICAgICkge1xuICAgICAgICAvLyBHaXZlIHRoZSBwbGF5ZXIgY2xlYW4gcmFjaW5nIHJvb20gaW5zdGVhZCBvZiBhZ2dyZXNzaXZlbHkgY3V0dGluZyBhY3Jvc3MgdGhlaXIgbm9zZVxuICAgICAgICBjb25zdCB5aWVsZERpciA9IHIubGF0ZXJhbCA+PSB0aGlzLnBMYXRlcmFsID8gMSA6IC0xO1xuICAgICAgICByLnRhcmdldExhdGVyYWwgPSBjbGFtcFJpdmFsVG9TaWRlKHIubGF0ZXJhbCArIHlpZWxkRGlyICogMi4yLCBmYWxzZSwgZmFsc2UpO1xuICAgICAgICByLmxhbmVUaW1lciA9IDAuNTU7XG4gICAgICB9IGVsc2UgaWYgKHIubGFuZVRpbWVyIDw9IDApIHtcbiAgICAgICAgci5sYW5lVGltZXIgPSAoYXJjaCA9PT0gJ2NvbnN0YW50ZScgPyAxLjQ1IDogYXJjaCA9PT0gJ3RlY25pY28nID8gMS4wNSA6IDAuODUpICsgTWF0aC5yYW5kb20oKSAqIDAuNztcbiAgICAgICAgLy8gU2VlayBwcmVmZXJyZWRMYW5lT2Zmc2V0IHdpdGggc3VidGxlIHJhY2luZy1saW5lIHZhcmlhdGlvbiAobmV2ZXIgY29sbGFwc2VzIGludG8gc2luZ2xlIGZpbGUpXG4gICAgICAgIGNvbnN0IHRhcmdldEJsb2NrZWQgPSBhY3RpdmVMYW5lcy5zb21lKFxuICAgICAgICAgIChsYW5lLCBsaSkgPT4gYWN0aXZlQmxvY2tlZFtsaV0gJiYgTWF0aC5hYnMobGFuZSAtIGNsYW1wZWRQcmVmTGF0KSA8IDEuOFxuICAgICAgICApO1xuICAgICAgICByLnRhcmdldExhdGVyYWwgPSB0YXJnZXRCbG9ja2VkID8gcGlja0Jlc3RMYW5lKGZhbHNlKSA6IGNsYW1wZWRQcmVmTGF0O1xuICAgICAgfVxuXG4gICAgICByLnRhcmdldExhdGVyYWwgPSBjbGFtcFJpdmFsVG9TaWRlKHIudGFyZ2V0TGF0ZXJhbCwgci5vbmNvbWluZywgZmFsc2UpO1xuXG4gICAgICBjb25zdCBkTGF0ID0gci50YXJnZXRMYXRlcmFsIC0gci5sYXRlcmFsO1xuICAgICAgY29uc3QgZWZmTWF4TGF0VmVsID0gci5haXJib3JuZSA/IG1heExhdFZlbCAqIDAuMTUgOiBtYXhMYXRWZWw7XG4gICAgICBjb25zdCBsYXRWZWwgPSBNYXRoLm1heCgtZWZmTWF4TGF0VmVsLCBNYXRoLm1pbihlZmZNYXhMYXRWZWwsIGRMYXQgKiBsYXRHYWluKSk7XG5cbiAgICAgIGNvbnN0IGNyb3NzaW5nQWxsb3dlZCA9XG4gICAgICAgIGluR2FwTm93IHx8XG4gICAgICAgIChyLm9uY29taW5nICYmIHIubGF0ZXJhbCA+IC1taW5SaXZhbExhdCAmJiBuZWFyR2FwKSB8fFxuICAgICAgICAoIXIub25jb21pbmcgJiYgci5sYXRlcmFsIDwgbWluUml2YWxMYXQgJiYgbmVhckdhcCk7XG5cbiAgICAgIHIubGF0ZXJhbCA9IGNsYW1wUml2YWxUb1NpZGUoci5sYXRlcmFsICsgbGF0VmVsICogZHQsIHIub25jb21pbmcsIGNyb3NzaW5nQWxsb3dlZCk7XG5cbiAgICAgIC8vIEd1YXJkIGFnYWluc3QgbGluZ2VyaW5nIGluc2lkZSB0aGUgcmFpc2VkIGNvbmNyZXRlIG1lZGlhbiBhZnRlciBhIGdhcCBlbmRzXG4gICAgICBpZiAoIWluR2FwTm93ICYmIE1hdGguYWJzKHIubGF0ZXJhbCkgPCBtaW5SaXZhbExhdCkge1xuICAgICAgICByLmxhdGVyYWwgPSByLm9uY29taW5nID8gLW1pblJpdmFsTGF0IDogbWluUml2YWxMYXQ7XG4gICAgICB9XG5cbiAgICAgIGNvbnN0IHRhcmdldExlYW4gPSByLmFpcmJvcm5lID8gMCA6IE1hdGgubWF4KC0wLjU2LCBNYXRoLm1pbigwLjU2LCAtbGF0VmVsICogMC4wNzIpKTtcbiAgICAgIHIubGVhbiArPSAodGFyZ2V0TGVhbiAtIHIubGVhbikgKiBNYXRoLm1pbigxLCBkdCAqIDEwKTtcblxuICAgICAgLy8gN2YuIFJpdmFsIENvbnRpbnVvdXMgU3dlZXAgUGlja3VwIENvbGxlY3Rpb24gKCsyNSUgaW5kZXBlbmRlbnQpICYgU2VtaS1UcnVjayBSYW1wIEVsZXZhdGlvbi9KdW1wICgrMjUlKVxuICAgICAgZm9yIChjb25zdCBwayBvZiB0aGlzLnBpY2t1cHMpIHtcbiAgICAgICAgaWYgKCFway5hY3RpdmUgfHwgci5waWNrdXBDb29sZG93bnMuaGFzKHBrLmlkKSB8fCByLmhlaWdodCA+PSAyLjIpIGNvbnRpbnVlO1xuICAgICAgICBpZiAodGhpcy5zd2VlcFRyYWNrQm94KHByZXZTLCByLnMsIHByZXZMYXQsIHIubGF0ZXJhbCwgcGsucywgcGsubGF0ZXJhbCwgMi44LCAyLjApKSB7XG4gICAgICAgICAgci5waWNrdXBDb29sZG93bnMuc2V0KHBrLmlkLCAyLjUpO1xuICAgICAgICAgIHIubml0cm8gPSBNYXRoLm1pbigxMDAsIHIubml0cm8gKyAyNSk7XG4gICAgICAgICAgci5ib29zdFZpc3VhbFRpbWVyID0gTWF0aC5tYXgoci5ib29zdFZpc3VhbFRpbWVyLCAwLjM4KTtcbiAgICAgICAgICBway5wdWxzZVRpbWVyID0gMC40MjtcbiAgICAgICAgICB0aGlzLmVtaXRFbmVyZ3lQYXJ0aWNsZXMocGsubWVzaC5wb3NpdGlvbiwgOCwgJ2N5YW4nLCA1LjUpO1xuICAgICAgICAgIGlmIChTSE9XX1JJVkFMX05JVFJPX0RFQlVHKSB7XG4gICAgICAgICAgICBjb25zb2xlLmxvZyhcbiAgICAgICAgICAgICAgYFtSaXZhbCBOaXRyb10gJHtjaC5uYW1lfSAoJHthcmNofSkgKzI1JSBJVEVNICMke3BrLmlkfSAtPiAke01hdGgucm91bmQoci5uaXRybyl9JWBcbiAgICAgICAgICAgICk7XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICB9XG5cbiAgICAgIGNvbnN0IHJXcmFwcGVkQWZ0ZXIgPSB0aGlzLnRyYWNrLndyYXBTKHIucyk7XG4gICAgICBsZXQgcml2YWxSYW1wRmxvb3IgPSAwO1xuICAgICAgbGV0IHJhbXBTbG9wZVBpdGNoID0gMDtcbiAgICAgIGZvciAobGV0IHJtSWR4ID0gMDsgcm1JZHggPCB0aGlzLnRyYWNrLnJhbXBzLmxlbmd0aDsgcm1JZHgrKykge1xuICAgICAgICBjb25zdCBybSA9IHRoaXMudHJhY2sucmFtcHNbcm1JZHhdO1xuICAgICAgICBjb25zdCBkc1JtID0gdGhpcy5zaWduZWRUcmFja0RlbHRhKHJXcmFwcGVkQWZ0ZXIsIHJtLnMpO1xuICAgICAgICBsZXQgbGF1bmNoZWQgPSBmYWxzZTtcbiAgICAgICAgaWYgKE1hdGguYWJzKGRzUm0pIDw9IHJtLmxlbmd0aCAqIDAuNTIgJiYgTWF0aC5hYnMoci5sYXRlcmFsIC0gcm0ubGF0ZXJhbCkgPD0gcm0ud2lkdGggKiAwLjUyKSB7XG4gICAgICAgICAgY29uc3QgdSA9IE1hdGgubWF4KDAsIE1hdGgubWluKDEsIChkc1JtICsgcm0ubGVuZ3RoICogMC41KSAvIHJtLmxlbmd0aCkpO1xuICAgICAgICAgIHJpdmFsUmFtcEZsb29yID0gTWF0aC5tYXgocml2YWxSYW1wRmxvb3IsIHUgKiBybS5oZWlnaHQpO1xuICAgICAgICAgIHJhbXBTbG9wZVBpdGNoID0gTWF0aC5hdGFuMihybS5oZWlnaHQsIHJtLmxlbmd0aCk7XG4gICAgICAgICAgaWYgKHUgPiAwLjgwKSBsYXVuY2hlZCA9IHRydWU7XG4gICAgICAgIH1cbiAgICAgICAgLy8gQ29udGludW91cyBzd2VlcCBhZ2FpbnN0IHJhbXAgbGF1bmNoIGxpcCBzbyBoaWdoLXNwZWVkIHJpdmFscyBuZXZlciB0dW5uZWwgcGFzdCB0aGUgcmFtcCB0cmlnZ2VyXG4gICAgICAgIGlmICghbGF1bmNoZWQgJiYgIXIuYWlyYm9ybmUgJiYgci5zcGVlZCA+IDIwKSB7XG4gICAgICAgICAgY29uc3QgbGF1bmNoUyA9IHRoaXMudHJhY2sud3JhcFMocm0ucyArIHJtLmxlbmd0aCAqIDAuMzYpO1xuICAgICAgICAgIGlmIChcbiAgICAgICAgICAgIHRoaXMuc3dlZXBUcmFja0JveChwcmV2Uywgci5zLCBwcmV2TGF0LCByLmxhdGVyYWwsIGxhdW5jaFMsIHJtLmxhdGVyYWwsIHJtLmxlbmd0aCAqIDAuMjIsIHJtLndpZHRoICogMC41NSlcbiAgICAgICAgICApIHtcbiAgICAgICAgICAgIGxhdW5jaGVkID0gdHJ1ZTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgICAgaWYgKGxhdW5jaGVkICYmICFyLmFpcmJvcm5lICYmIHIuc3BlZWQgPiAyMCAmJiAhci5yYW1wQ29vbGRvd25zLmhhcyhybUlkeCkpIHtcbiAgICAgICAgICByLnJhbXBDb29sZG93bnMuc2V0KHJtSWR4LCAzLjUpO1xuICAgICAgICAgIHIuYWlyYm9ybmUgPSB0cnVlO1xuICAgICAgICAgIHIudnkgPSBNYXRoLm1heCgxMC4wLCByLnNwZWVkICogMC4yNSk7XG4gICAgICAgICAgci5haXJQaXRjaCA9IDAuMjg7XG4gICAgICAgICAgci5uaXRybyA9IE1hdGgubWluKDEwMCwgci5uaXRybyArIDI1KTtcbiAgICAgICAgICByLmJvb3N0VmlzdWFsVGltZXIgPSBNYXRoLm1heChyLmJvb3N0VmlzdWFsVGltZXIsIDAuNTUpO1xuICAgICAgICAgIHRoaXMuZW1pdEVuZXJneVBhcnRpY2xlcyhyLm1lc2gucG9zaXRpb24sIDgsICdjeWFuJywgNS41KTtcbiAgICAgICAgICBpZiAoU0hPV19SSVZBTF9OSVRST19ERUJVRykge1xuICAgICAgICAgICAgY29uc29sZS5sb2coXG4gICAgICAgICAgICAgIGBbUml2YWwgTml0cm9dICR7Y2gubmFtZX0gKCR7YXJjaH0pICsyNSUgUkFNUEEgIyR7cm1JZHh9IC0+ICR7TWF0aC5yb3VuZChyLm5pdHJvKX0lYFxuICAgICAgICAgICAgKTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH1cblxuICAgICAgaWYgKHIuYWlyYm9ybmUpIHtcbiAgICAgICAgci52eSAtPSAyMi4wICogZHQ7XG4gICAgICAgIHIuaGVpZ2h0ICs9IHIudnkgKiBkdDtcbiAgICAgICAgY29uc3QgdGFyZ2V0QWlyUGl0Y2ggPSBNYXRoLm1heCgtMC4yMiwgTWF0aC5taW4oMC4zMiwgci52eSAqIDAuMDI4KSk7XG4gICAgICAgIHIuYWlyUGl0Y2ggKz0gKHRhcmdldEFpclBpdGNoIC0gci5haXJQaXRjaCkgKiBNYXRoLm1pbigxLCBkdCAqIDYpO1xuXG4gICAgICAgIGlmIChyLmhlaWdodCA8PSByaXZhbFJhbXBGbG9vcikge1xuICAgICAgICAgIHIuaGVpZ2h0ID0gcml2YWxSYW1wRmxvb3I7XG4gICAgICAgICAgci5haXJib3JuZSA9IGZhbHNlO1xuICAgICAgICAgIHIudnkgPSAwO1xuICAgICAgICAgIHIuYWlyUGl0Y2ggPSAwO1xuICAgICAgICAgIC8vIFNsaWdodCBsYW5kaW5nIGJvb3N0ICh+NjUlIG9mIHBsYXllcidzIHBlcmZlY3QgbGFuZGluZyBpbXB1bHNlKSwgaGVsZCBpZiBmYXIgYWhlYWRcbiAgICAgICAgICBpZiAoIWluRmFyQWhlYWRCYW5kKSB7XG4gICAgICAgICAgICByLnNwZWVkID0gTWF0aC5taW4oYmFzZUNydWlzZVNwZWVkICogMS4yLCByLnNwZWVkICsgNy4wKTtcbiAgICAgICAgICAgIHIubGFuZGluZ0Jvb3N0VGltZXIgPSAwLjg1O1xuICAgICAgICAgIH1cbiAgICAgICAgICByLmJvb3N0VmlzdWFsVGltZXIgPSBNYXRoLm1heChyLmJvb3N0VmlzdWFsVGltZXIsIDAuODUpO1xuICAgICAgICAgIHRoaXMuZW1pdFNwYXJrcyhyLm1lc2gucG9zaXRpb24sIDYsIDUpO1xuICAgICAgICB9XG4gICAgICB9IGVsc2Uge1xuICAgICAgICByLmhlaWdodCArPSAocml2YWxSYW1wRmxvb3IgLSByLmhlaWdodCkgKiBNYXRoLm1pbigxLCBkdCAqIDE4KTtcbiAgICAgICAgci5haXJQaXRjaCArPSAocmFtcFNsb3BlUGl0Y2ggLSByLmFpclBpdGNoKSAqIE1hdGgubWluKDEsIGR0ICogMTIpO1xuICAgICAgfVxuXG4gICAgICAvLyBHZW50bGUgcml2YWwtdG8tcml2YWwgbGF0ZXJhbCBzZXBhcmF0aW9uIGlmIHR3byBldmVyIGdldCBjbG9zZSBzaWRlLWJ5LXNpZGUgb24gdGhlIHNhbWUgY2FycmlhZ2V3YXlcbiAgICAgIGZvciAobGV0IHJqID0gcmkgKyAxOyByaiA8IHRoaXMucml2YWxzLmxlbmd0aDsgcmorKykge1xuICAgICAgICBjb25zdCBvdGhlciA9IHRoaXMucml2YWxzW3JqXTtcbiAgICAgICAgaWYgKFxuICAgICAgICAgIE1hdGguYWJzKHIucyAtIG90aGVyLnMpIDwgMy44ICYmXG4gICAgICAgICAgTWF0aC5hYnMoci5sYXRlcmFsIC0gb3RoZXIubGF0ZXJhbCkgPCAyLjAgJiZcbiAgICAgICAgICBNYXRoLmFicyhyLmhlaWdodCAtIG90aGVyLmhlaWdodCkgPCAxLjJcbiAgICAgICAgKSB7XG4gICAgICAgICAgY29uc3Qgc2VwID0gci5sYXRlcmFsID49IG90aGVyLmxhdGVyYWwgPyAxIDogLTE7XG4gICAgICAgICAgci5sYXRlcmFsID0gY2xhbXBSaXZhbFRvU2lkZShyLmxhdGVyYWwgKyBzZXAgKiAyLjQgKiBkdCwgci5vbmNvbWluZywgaW5HYXBOb3cpO1xuICAgICAgICAgIG90aGVyLmxhdGVyYWwgPSBjbGFtcFJpdmFsVG9TaWRlKFxuICAgICAgICAgICAgb3RoZXIubGF0ZXJhbCAtIHNlcCAqIDIuNCAqIGR0LFxuICAgICAgICAgICAgb3RoZXIub25jb21pbmcsXG4gICAgICAgICAgICB0aGlzLnRyYWNrLmlzTWVkaWFuR2FwKG90aGVyLnMpXG4gICAgICAgICAgKTtcbiAgICAgICAgfVxuICAgICAgfVxuXG4gICAgICAvLyBQbGF5ZXIgdnMgUml2YWwgbGlnaHQgZWxhc3RpYyBib3VuY2UgKGNsZWFuZXIsIGxlc3MgcHVuaXNoaW5nIGNvbnRhY3QpXG4gICAgICBjb25zdCBkcyA9IHRoaXMucFMgLSByLnM7XG4gICAgICBjb25zdCBkbCA9IHRoaXMucExhdGVyYWwgLSByLmxhdGVyYWw7XG4gICAgICBpZiAoTWF0aC5hYnMoZHMpIDwgMi4yNSAmJiBNYXRoLmFicyhkbCkgPCAxLjIgJiYgTWF0aC5hYnModGhpcy5wSGVpZ2h0IC0gci5oZWlnaHQpIDwgMS4yKSB7XG4gICAgICAgIGNvbnN0IHB1c2hEaXIgPSBkbCA+PSAwID8gMSA6IC0xO1xuICAgICAgICBjb25zdCBhcmNoUHVzaCA9IGFyY2ggPT09ICdhZ3Jlc3Npdm8nID8gMS41IDogYXJjaCA9PT0gJ3RlY25pY28nID8gMC45IDogMS4xO1xuICAgICAgICB0aGlzLnBMYXRWZWwgPSBwdXNoRGlyICogKDUuMiArIGFyY2hQdXNoKTtcbiAgICAgICAgdGhpcy5wTGF0ZXJhbCArPSBwdXNoRGlyICogMC40MjtcbiAgICAgICAgci5sYXRlcmFsID0gY2xhbXBSaXZhbFRvU2lkZShyLmxhdGVyYWwgLSBwdXNoRGlyICogMC40OCwgci5vbmNvbWluZywgaW5HYXBOb3cpO1xuICAgICAgICB0aGlzLnBTcGVlZCAqPSAwLjk4O1xuICAgICAgICB0aGlzLnBTaGFrZSA9IDAuMjI7XG4gICAgICAgIHRoaXMuZW1pdFNwYXJrcyh0aGlzLnBsYXllclJvb3QucG9zaXRpb24sIDYsIDUpO1xuICAgICAgICBpZiAodGhpcy5wQm91bmNlQ29vbGRvd24gPD0gMCkge1xuICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUJvdW5jZSgpO1xuICAgICAgICAgIHRoaXMucEJvdW5jZUNvb2xkb3duID0gMC4yODtcbiAgICAgICAgfVxuICAgICAgfVxuICAgIH1cblxuICAgIC8vIDguIENpdmlsaWFuIFRyYWZmaWM6IE5lYXItTWlzcywgR3JhemUgKHNsb3dkb3duICsgd2FudGVkKSwgRGlyZWN0IENvbGxpc2lvbiAocmVzcGF3biArIHdhbnRlZClcbiAgICBmb3IgKGNvbnN0IHQgb2YgdGhpcy50cmFmZmljKSB7XG4gICAgICB0LnMgPSB0aGlzLnRyYWNrLndyYXBTKHQucyArIHQuc3BlZWQgKiBkdCk7XG4gICAgICBjb25zdCBkcyA9IHRoaXMuc2lnbmVkVHJhY2tEZWx0YSh3cmFwcGVkUywgdC5zKTtcbiAgICAgIGNvbnN0IGFic0RzID0gTWF0aC5hYnMoZHMpO1xuICAgICAgY29uc3QgZGwgPSB0aGlzLnBMYXRlcmFsIC0gdC5sYXRlcmFsO1xuICAgICAgY29uc3QgYWJzRGwgPSBNYXRoLmFicyhkbCk7XG5cbiAgICAgIGlmIChhYnNEcyA+IDEyKSB7XG4gICAgICAgIHQubmVhck1pc3NlZCA9IGZhbHNlO1xuICAgICAgfVxuXG4gICAgICBpZiAodGhpcy5wSGVpZ2h0IDwgMS40NSAmJiB0aGlzLnBJbnZ1bG4gPD0gMCkge1xuICAgICAgICBpZiAoYWJzRHMgPCAyLjc1ICYmIGFic0RsIDwgMS4xNSkge1xuICAgICAgICAgIHRoaXMuYWRkV2FudGVkKDIyKTtcbiAgICAgICAgICB0aGlzLnRyaWdnZXJEaXJlY3RDcmFzaCgpO1xuICAgICAgICB9IGVsc2UgaWYgKGFic0RzIDwgMi45ICYmIGFic0RsIDwgMS43OCkge1xuICAgICAgICAgIGNvbnN0IHB1c2ggPSBkbCA+PSAwID8gMSA6IC0xO1xuICAgICAgICAgIHRoaXMucExhdGVyYWwgKz0gcHVzaCAqIDAuNztcbiAgICAgICAgICB0aGlzLnBMYXRWZWwgPSBwdXNoICogOC4wO1xuICAgICAgICAgIHRoaXMucFNwZWVkICo9IDAuNzI7XG4gICAgICAgICAgdGhpcy5wU2hha2UgPSAwLjU1O1xuICAgICAgICAgIHRoaXMucEludnVsbiA9IDAuNDU7XG4gICAgICAgICAgdGhpcy5hZGRXYW50ZWQoMTQpO1xuICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUdyYXplKCk7XG4gICAgICAgICAgdGhpcy5lbWl0U3BhcmtzKHRoaXMucGxheWVyUm9vdC5wb3NpdGlvbiwgMTAsIDcpO1xuICAgICAgICAgIHRoaXMuY2FsbGJhY2tzLm9uQ2FsbG91dCgnUkFTUFx1MDBDM08gTk8gVFJcdTAwQzJOU0lUTyEgK1BST0NVUkFETycsICd3YXJuJyk7XG4gICAgICAgIH0gZWxzZSBpZiAoIXQubmVhck1pc3NlZCAmJiBhYnNEcyA8IDMuNCAmJiBhYnNEbCA8IDIuNjUgJiYgdGhpcy5wU3BlZWQgPiAyOCkge1xuICAgICAgICAgIHQubmVhck1pc3NlZCA9IHRydWU7XG4gICAgICAgICAgdGhpcy5wTmVhck1pc3NlcysrO1xuICAgICAgICAgIGNvbnN0IG5lYXJNaXNzUGVya011bHQgPVxuICAgICAgICAgICAgcmlkZXJDZmcuc3BlY2lhbFBlcmsua2luZCA9PT0gJ25lYXJNaXNzTml0cm8nID8gcmlkZXJDZmcuc3BlY2lhbFBlcmsudmFsdWUgOiAxLjA7XG4gICAgICAgICAgdGhpcy5wVHVyYm8gPSBNYXRoLm1pbigxMDAsIHRoaXMucFR1cmJvICsgMTAgKiByaWRlckNmZy5uaXRyb0NoYXJnZU1vZCAqIG5lYXJNaXNzUGVya011bHQpO1xuICAgICAgICAgIHRoaXMucFNjb3JlICs9IDE1MDtcbiAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlOZWFyTWlzcygpO1xuICAgICAgICAgIHRoaXMudG1wVmVjXG4gICAgICAgICAgICAuY29weSh0aGlzLnBsYXllclJvb3QucG9zaXRpb24pXG4gICAgICAgICAgICAuYWRkU2NhbGVkVmVjdG9yKGN1clNhbXBsZS5yaWdodCwgZGwgPj0gMCA/IC0wLjU1IDogMC41NSlcbiAgICAgICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoY3VyU2FtcGxlLnVwLCAwLjQ1KTtcbiAgICAgICAgICB0aGlzLmVtaXRTcGFya3ModGhpcy50bXBWZWMsIDgsIDUuNSk7XG4gICAgICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCdGSU5PISArTklUUk8nLCAnY3lhbicpO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gOS4gUmVhci1QdXJzdWl0IFBvbGljZSBJbnRlcmNlcHRvcnMgc2NhbGVkIGJ5IFdhbnRlZCBMZXZlbFxuICAgIC8vIEdlbnRsZSB3YW50ZWQgZGVjYXkgd2hlbiBkcml2aW5nIGNsZWFubHkgd2l0aCBubyBhY3RpdmUgY2xvc2UgcHVyc3VpdFxuICAgIGlmICh0aGlzLnBXYW50ZWREZWNheURlbGF5ID4gMCkge1xuICAgICAgdGhpcy5wV2FudGVkRGVjYXlEZWxheSA9IE1hdGgubWF4KDAsIHRoaXMucFdhbnRlZERlY2F5RGVsYXkgLSBkdCk7XG4gICAgfSBlbHNlIGlmICh0aGlzLnBXYW50ZWQgPiAwKSB7XG4gICAgICB0aGlzLnBXYW50ZWQgPSBNYXRoLm1heCgwLCB0aGlzLnBXYW50ZWQgLSAwLjg1ICogZHQpO1xuICAgIH1cblxuICAgIGNvbnN0IHdhbnRlZE5vcm0gPSB0aGlzLnBXYW50ZWQgLyAxMDA7XG4gICAgY29uc3QgYWdncmVzc2l2ZW5lc3MgPSAwLjIwICsgd2FudGVkTm9ybSAqIDAuNTU7IC8vIDAuMjAuLjAuNzUgKG1vcmUgYmFsYW5jZWQsIGxlc3MgdW5mYWlyIGN1dC1vZmZzKVxuICAgIGNvbnN0IG1heEFjdGl2ZVBvbGljZSA9IHRoaXMucFdhbnRlZCA+PSA3NSA/IDMgOiB0aGlzLnBXYW50ZWQgPj0gMzUgPyAyIDogMTtcbiAgICBjb25zdCBzcGF3bkludGVydmFsID0gTWF0aC5tYXgoNS41LCAxOS4wIC0gd2FudGVkTm9ybSAqIDEyLjApO1xuXG4gICAgbGV0IGFjdGl2ZVBvbGljZUNvdW50ID0gMDtcbiAgICBmb3IgKGNvbnN0IHAgb2YgdGhpcy5wb2xpY2UpIHtcbiAgICAgIGlmIChwLmFjdGl2ZSkgYWN0aXZlUG9saWNlQ291bnQrKztcbiAgICB9XG5cbiAgICB0aGlzLnBvbGljZVNwYXduVGltZXIgLT0gZHQ7XG4gICAgaWYgKHRoaXMucG9saWNlU3Bhd25UaW1lciA8PSAwICYmIGFjdGl2ZVBvbGljZUNvdW50IDwgbWF4QWN0aXZlUG9saWNlICYmIHRoaXMucFNwZWVkID4gMjApIHtcbiAgICAgIGNvbnN0IHNsb3QgPSB0aGlzLnBvbGljZS5maW5kKChwKSA9PiAhcC5hY3RpdmUpO1xuICAgICAgaWYgKHNsb3QpIHtcbiAgICAgICAgc2xvdC5hY3RpdmUgPSB0cnVlO1xuICAgICAgICBzbG90LnN0YXRlID0gJ2NoYXNpbmcnO1xuICAgICAgICAvLyBTcGF3biBiZWhpbmQgdGhlIHBsYXllciwgYWx3YXlzIHRyYXZlbGxpbmcgZm9yd2FyZCBpbiB0aGUgc2FtZSBkaXJlY3Rpb24hXG4gICAgICAgIHNsb3QucyA9IHRoaXMucFMgLSAoNDYgKyBNYXRoLnJhbmRvbSgpICogMTgpO1xuICAgICAgICBjb25zdCBvblJpZ2h0ID0gdGhpcy5wTGF0ZXJhbCA+PSAwO1xuICAgICAgICBjb25zdCBtaW5MID0gb25SaWdodCA/IE1FRElBTl9IQUxGX1dJRFRIICsgMi4yIDogLShST0FEX0hBTEZfV0lEVEggLSAyLjIpO1xuICAgICAgICBjb25zdCBtYXhMID0gb25SaWdodCA/IFJPQURfSEFMRl9XSURUSCAtIDIuMiA6IC0oTUVESUFOX0hBTEZfV0lEVEggKyAyLjIpO1xuICAgICAgICBzbG90LmF0dGFja1NpZGUgPSBNYXRoLnJhbmRvbSgpIDwgMC41ID8gLTEgOiAxO1xuICAgICAgICBjb25zdCBzcGF3bkxhdCA9IHRoaXMucExhdGVyYWwgKyBzbG90LmF0dGFja1NpZGUgKiAzLjg7XG4gICAgICAgIHNsb3QubGF0ZXJhbCA9IE1hdGgubWF4KG1pbkwsIE1hdGgubWluKG1heEwsIHNwYXduTGF0KSk7XG4gICAgICAgIHNsb3Quc3BlZWQgPSBNYXRoLm1heCh0aGlzLnBTcGVlZCArIDEwICsgYWdncmVzc2l2ZW5lc3MgKiA3LCA1Mik7XG4gICAgICAgIHNsb3QuYXR0YWNrVGltZXIgPSAwO1xuICAgICAgICBzbG90LnJhbUNvb2xkb3duID0gMDtcbiAgICAgICAgc2xvdC5zdHVuVGltZXIgPSAwO1xuICAgICAgICBzbG90Lm1lc2gudmlzaWJsZSA9IHRydWU7XG4gICAgICAgIHRoaXMucG9saWNlU3Bhd25UaW1lciA9IHNwYXduSW50ZXJ2YWwgKiAoMC44NSArIE1hdGgucmFuZG9tKCkgKiAwLjMpO1xuICAgICAgICBpZiAodGhpcy5wb2xpY2VDYWxsb3V0Q29vbGRvd24gPD0gMCkge1xuICAgICAgICAgIHRoaXMuY2FsbGJhY2tzLm9uQ2FsbG91dCgnVklBVFVSQSBOQSBDT0xBIScsICd3YXJuJyk7XG4gICAgICAgICAgdGhpcy5wb2xpY2VDYWxsb3V0Q29vbGRvd24gPSAzLjU7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG5cbiAgICBsZXQgbmVhcmVzdFBvbGljZURpc3QgPSA5OTk7XG4gICAgY29uc3QgbWluUG9sTGF0UmlnaHQgPSBNRURJQU5fSEFMRl9XSURUSCArIDIuMTtcbiAgICBjb25zdCBtYXhQb2xMYXRSaWdodCA9IFJPQURfSEFMRl9XSURUSCAtIDIuMTtcblxuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgdGhpcy5wb2xpY2UubGVuZ3RoOyBpKyspIHtcbiAgICAgIGNvbnN0IHAgPSB0aGlzLnBvbGljZVtpXTtcbiAgICAgIGlmICghcC5hY3RpdmUpIGNvbnRpbnVlO1xuICAgICAgaWYgKHAucmFtQ29vbGRvd24gPiAwKSBwLnJhbUNvb2xkb3duID0gTWF0aC5tYXgoMCwgcC5yYW1Db29sZG93biAtIGR0KTtcbiAgICAgIGlmIChwLnN0dW5UaW1lciA+IDApIHAuc3R1blRpbWVyID0gTWF0aC5tYXgoMCwgcC5zdHVuVGltZXIgLSBkdCk7XG5cbiAgICAgIGNvbnN0IHJlbFMgPSBwLnMgLSB0aGlzLnBTOyAvLyA8IDAgbWVhbnMgYmVoaW5kIHBsYXllciwgPiAwIG1lYW5zIGFoZWFkIG9mIHBsYXllclxuICAgICAgY29uc3QgYWJzRGlzdCA9IE1hdGguYWJzKHJlbFMpO1xuICAgICAgaWYgKGFic0Rpc3QgPCBuZWFyZXN0UG9saWNlRGlzdCkgbmVhcmVzdFBvbGljZURpc3QgPSBhYnNEaXN0O1xuXG4gICAgICAvLyBTdGF5IG9uIHRoZSBhY3RpdmUgY2FycmlhZ2V3YXkgKHVzdWFsbHkgcmlnaHQtaGFuZCBmb3J3YXJkIGNhcnJpYWdld2F5LCBvciBmb2xsb3cgcGxheWVyIGlmIG9uIGxlZnQpXG4gICAgICBjb25zdCBmb2xsb3dMZWZ0ID0gdGhpcy5wTGF0ZXJhbCA8IC1NRURJQU5fSEFMRl9XSURUSDtcbiAgICAgIGNvbnN0IG1pbkxhdCA9IGZvbGxvd0xlZnQgPyAtKFJPQURfSEFMRl9XSURUSCAtIDIuMSkgOiBtaW5Qb2xMYXRSaWdodDtcbiAgICAgIGNvbnN0IG1heExhdCA9IGZvbGxvd0xlZnQgPyAtKE1FRElBTl9IQUxGX1dJRFRIICsgMi4xKSA6IG1heFBvbExhdFJpZ2h0O1xuXG4gICAgICBsZXQgdGFyZ2V0U3BlZWQgPSB0aGlzLnBTcGVlZDtcbiAgICAgIGxldCBkZXNpcmVkTGF0ID0gcC5sYXRlcmFsO1xuICAgICAgbGV0IGxhdFJlc3BvbnNpdmVuZXNzID0gMi40O1xuXG4gICAgICBpZiAocC5zdHVuVGltZXIgPiAwKSB7XG4gICAgICAgIC8vIFJlY2VudGx5IGNvbGxpZGVkIHdpdGggdHJhZmZpYyBvciBhIHJpdmFsOiBzbG93ZWQgJiBkaXNvcmllbnRlZCBzbyBwbGF5ZXIgZXNjYXBlcyBjbGVhbmx5XG4gICAgICAgIHRhcmdldFNwZWVkID0gTWF0aC5tYXgoMTYsIHRoaXMucFNwZWVkIC0gMjYpO1xuICAgICAgICBkZXNpcmVkTGF0ID0gcC5sYXRlcmFsO1xuICAgICAgICBsYXRSZXNwb25zaXZlbmVzcyA9IDEuMjtcbiAgICAgIH0gZWxzZSBpZiAocC5zdGF0ZSA9PT0gJ2NoYXNpbmcnKSB7XG4gICAgICAgIC8vIENhdGNoIHVwIHN0ZWFkaWx5IGZyb20gYmVoaW5kIHdpdGggYSBmYWlyZXIgc3BlZWQgbWFyZ2luXG4gICAgICAgIHRhcmdldFNwZWVkID0gTWF0aC5taW4oNzgsIHRoaXMucFNwZWVkICsgOSArIGFnZ3Jlc3NpdmVuZXNzICogOSk7XG4gICAgICAgIGRlc2lyZWRMYXQgPSBNYXRoLm1heChtaW5MYXQsIE1hdGgubWluKG1heExhdCwgdGhpcy5wTGF0ZXJhbCArIHAuYXR0YWNrU2lkZSAqIDMuMCkpO1xuICAgICAgICBsYXRSZXNwb25zaXZlbmVzcyA9IDIuNCArIGFnZ3Jlc3NpdmVuZXNzICogMS44O1xuICAgICAgICBpZiAocmVsUyA+PSAtNSkge1xuICAgICAgICAgIHAuc3RhdGUgPSAnYXR0YWNraW5nJztcbiAgICAgICAgICBwLmF0dGFja1RpbWVyID0gMi4wICsgYWdncmVzc2l2ZW5lc3MgKiAxLjg7XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSBpZiAocC5zdGF0ZSA9PT0gJ2F0dGFja2luZycpIHtcbiAgICAgICAgcC5hdHRhY2tUaW1lciAtPSBkdDtcbiAgICAgICAgaWYgKHJlbFMgPD0gNSkge1xuICAgICAgICAgIC8vIFB1bGwgYWxvbmdzaWRlIGFuZCBhcHBseSBtZWFzdXJlZCBsYXRlcmFsIHByZXNzdXJlIHdpdGhvdXQgc25hcHBpbmcgc3RyYWlnaHQgb250byB0aGUgcGxheWVyXG4gICAgICAgICAgdGFyZ2V0U3BlZWQgPSBNYXRoLm1pbig3NywgdGhpcy5wU3BlZWQgKyAyLjAgKyBhZ2dyZXNzaXZlbmVzcyAqIDQuMCk7XG4gICAgICAgICAgZGVzaXJlZExhdCA9IE1hdGgubWF4KG1pbkxhdCwgTWF0aC5taW4obWF4TGF0LCB0aGlzLnBMYXRlcmFsICsgcC5hdHRhY2tTaWRlICogMC44NSkpO1xuICAgICAgICAgIGxhdFJlc3BvbnNpdmVuZXNzID0gMi42ICsgYWdncmVzc2l2ZW5lc3MgKiAyLjg7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgLy8gU2xpZ2h0bHkgYWhlYWQ6IGdlbnRsZXIgbGFuZSBibG9ja2luZyBzbyB0aGUgcGxheWVyIGhhcyByb29tIHRvIHdlYXZlIHBhc3RcbiAgICAgICAgICB0YXJnZXRTcGVlZCA9IE1hdGgubWF4KDMyLCB0aGlzLnBTcGVlZCAtICgxLjIgLSBhZ2dyZXNzaXZlbmVzcyAqIDAuOCkpO1xuICAgICAgICAgIGRlc2lyZWRMYXQgPSBNYXRoLm1heChtaW5MYXQsIE1hdGgubWluKG1heExhdCwgdGhpcy5wTGF0ZXJhbCArIHAuYXR0YWNrU2lkZSAqIDAuNikpO1xuICAgICAgICAgIGxhdFJlc3BvbnNpdmVuZXNzID0gMi41ICsgYWdncmVzc2l2ZW5lc3MgKiAzLjA7XG4gICAgICAgIH1cblxuICAgICAgICAvLyBJZiBwbGF5ZXIgc3Vydml2ZXMgdGhlIGF0dGFjayBvciBwdWxscyBhd2F5IHdpdGggTml0cm8vd2VhdmluZywgY3J1aXNlciBsb3NlcyBtb21lbnR1bSBhbmQgZmFsbHMgYmFja1xuICAgICAgICBpZiAocC5hdHRhY2tUaW1lciA8PSAwIHx8IHJlbFMgPCAtMTggfHwgcmVsUyA+IDI4KSB7XG4gICAgICAgICAgcC5zdGF0ZSA9ICdldmFkZWQnO1xuICAgICAgICAgIGlmIChhYnNEaXN0IDwgMjggJiYgdGhpcy5wb2xpY2VDYWxsb3V0Q29vbGRvd24gPD0gMCkge1xuICAgICAgICAgICAgdGhpcy5wU2NvcmUgKz0gMjUwO1xuICAgICAgICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCdERVNQSVNUT1UgQSBWSUFUVVJBIScsICdjeWFuJyk7XG4gICAgICAgICAgICB0aGlzLnBvbGljZUNhbGxvdXRDb29sZG93biA9IDIuNTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSBpZiAocC5zdGF0ZSA9PT0gJ2V2YWRlZCcpIHtcbiAgICAgICAgLy8gRmFsbCBiZWhpbmQgYW5kIGRlc3Bhd24gY2xlYW5seVxuICAgICAgICB0YXJnZXRTcGVlZCA9IE1hdGgubWF4KDE4LCB0aGlzLnBTcGVlZCAtIDIyKTtcbiAgICAgICAgZGVzaXJlZExhdCA9IGZvbGxvd0xlZnQgPyAtQ0FSUklBR0VXQVlfQ0VOVEVSIDogQ0FSUklBR0VXQVlfQ0VOVEVSO1xuICAgICAgICBsYXRSZXNwb25zaXZlbmVzcyA9IDEuODtcbiAgICAgICAgaWYgKHJlbFMgPCAtNjggfHwgcmVsUyA+IDk1KSB7XG4gICAgICAgICAgcC5zdGF0ZSA9ICdpbmFjdGl2ZSc7XG4gICAgICAgICAgcC5hY3RpdmUgPSBmYWxzZTtcbiAgICAgICAgICBwLm1lc2gudmlzaWJsZSA9IGZhbHNlO1xuICAgICAgICAgIGNvbnRpbnVlO1xuICAgICAgICB9XG4gICAgICB9XG5cbiAgICAgIC8vIEF2b2lkIHN0YWNraW5nIHR3byBhY3RpdmUgcG9saWNlIGNhcnMgb24gdGhlIGV4YWN0IHNhbWUgc3BvdFxuICAgICAgZm9yIChsZXQgaiA9IDA7IGogPCB0aGlzLnBvbGljZS5sZW5ndGg7IGorKykge1xuICAgICAgICBpZiAoaSA9PT0gaiB8fCAhdGhpcy5wb2xpY2Vbal0uYWN0aXZlKSBjb250aW51ZTtcbiAgICAgICAgY29uc3Qgb3RoZXIgPSB0aGlzLnBvbGljZVtqXTtcbiAgICAgICAgaWYgKE1hdGguYWJzKHAucyAtIG90aGVyLnMpIDwgMTIgJiYgTWF0aC5hYnMoZGVzaXJlZExhdCAtIG90aGVyLmxhdGVyYWwpIDwgMy42KSB7XG4gICAgICAgICAgZGVzaXJlZExhdCArPSBwLmxhdGVyYWwgPj0gb3RoZXIubGF0ZXJhbCA/IDIuOCA6IC0yLjg7XG4gICAgICAgIH1cbiAgICAgIH1cblxuICAgICAgcC5zcGVlZCArPSAodGFyZ2V0U3BlZWQgLSBwLnNwZWVkKSAqIE1hdGgubWluKDEsIGR0ICogMi44KTtcbiAgICAgIHAucyArPSBwLnNwZWVkICogZHQ7XG5cbiAgICAgIGNvbnN0IGxhdERpZmYgPSBkZXNpcmVkTGF0IC0gcC5sYXRlcmFsO1xuICAgICAgY29uc3QgbWF4TGF0U3RlcCA9IDIuOCArIGFnZ3Jlc3NpdmVuZXNzICogMi42O1xuICAgICAgcC5sYXRlcmFsICs9IE1hdGgubWF4KC1tYXhMYXRTdGVwLCBNYXRoLm1pbihtYXhMYXRTdGVwLCBsYXREaWZmICogbGF0UmVzcG9uc2l2ZW5lc3MpKSAqIGR0O1xuICAgICAgcC5sYXRlcmFsID0gTWF0aC5tYXgobWluTGF0LCBNYXRoLm1pbihtYXhMYXQsIHAubGF0ZXJhbCkpO1xuXG4gICAgICAvLyBQb2xpY2UgdnMgQ2l2aWxpYW4gVHJhZmZpYyBjb2xsaXNpb25zIChkZWZsZWN0cyAmIHNsb3dzIHBvbGljZSBjYXIsIGZyZWVpbmcgdGhlIHBsYXllciEpXG4gICAgICBjb25zdCBwV3JhcHBlZCA9IHRoaXMudHJhY2sud3JhcFMocC5zKTtcbiAgICAgIGlmIChwLnN0dW5UaW1lciA8PSAwKSB7XG4gICAgICAgIGZvciAoY29uc3QgdCBvZiB0aGlzLnRyYWZmaWMpIHtcbiAgICAgICAgICBjb25zdCBkc1QgPSBNYXRoLmFicyh0aGlzLnNpZ25lZFRyYWNrRGVsdGEocFdyYXBwZWQsIHQucykpO1xuICAgICAgICAgIGNvbnN0IGRsVCA9IE1hdGguYWJzKHAubGF0ZXJhbCAtIHQubGF0ZXJhbCk7XG4gICAgICAgICAgaWYgKGRzVCA8IDQuMiAmJiBkbFQgPCAyLjE1KSB7XG4gICAgICAgICAgICBjb25zdCBwdXNoID0gcC5sYXRlcmFsID49IHQubGF0ZXJhbCA/IDEgOiAtMTtcbiAgICAgICAgICAgIHAubGF0ZXJhbCA9IE1hdGgubWF4KG1pbkxhdCwgTWF0aC5taW4obWF4TGF0LCBwLmxhdGVyYWwgKyBwdXNoICogMS45KSk7XG4gICAgICAgICAgICBwLnNwZWVkID0gTWF0aC5tYXgoMTQsIHAuc3BlZWQgKiAwLjQ1KTtcbiAgICAgICAgICAgIHAucyAtPSAyLjA7XG4gICAgICAgICAgICBwLnN0YXRlID0gJ2V2YWRlZCc7XG4gICAgICAgICAgICBwLnN0dW5UaW1lciA9IDEuNjtcbiAgICAgICAgICAgIHAucmFtQ29vbGRvd24gPSAyLjQ7XG4gICAgICAgICAgICB0aGlzLmVtaXRTcGFya3MocC5tZXNoLnBvc2l0aW9uLCAxNCwgOCk7XG4gICAgICAgICAgICBpZiAoYWJzRGlzdCA8IDU1KSB7XG4gICAgICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUJvdW5jZSgpO1xuICAgICAgICAgICAgICB0aGlzLnBTY29yZSArPSAxNTA7XG4gICAgICAgICAgICAgIGlmICh0aGlzLnBvbGljZUNhbGxvdXRDb29sZG93biA8PSAwKSB7XG4gICAgICAgICAgICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCdWSUFUVVJBIEJBVEVVIE5PIFRSXHUwMEMyTlNJVE8hJywgJ2N5YW4nKTtcbiAgICAgICAgICAgICAgICB0aGlzLnBvbGljZUNhbGxvdXRDb29sZG93biA9IDIuMjtcbiAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICAgICAgYnJlYWs7XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICB9XG5cbiAgICAgIC8vIFBvbGljZSB2cyBSaXZhbCBSYWNlcnMgY29sbGlzaW9ucyAoZGVmbGVjdHMvc2xvd3MgcG9saWNlIGFuZCBidW1wcyByaXZhbCwgaGVscGluZyBmcmVlIHRoZSBwbGF5ZXIhKVxuICAgICAgaWYgKHAuc3R1blRpbWVyIDw9IDApIHtcbiAgICAgICAgZm9yIChjb25zdCByIG9mIHRoaXMucml2YWxzKSB7XG4gICAgICAgICAgaWYgKHIuaGVpZ2h0ID49IDEuNDUpIGNvbnRpbnVlO1xuICAgICAgICAgIGNvbnN0IGRzUiA9IE1hdGguYWJzKHRoaXMuc2lnbmVkVHJhY2tEZWx0YShwV3JhcHBlZCwgdGhpcy50cmFjay53cmFwUyhyLnMpKSk7XG4gICAgICAgICAgY29uc3QgZGxSID0gTWF0aC5hYnMocC5sYXRlcmFsIC0gci5sYXRlcmFsKTtcbiAgICAgICAgICBpZiAoZHNSIDwgMy4yICYmIGRsUiA8IDEuODUpIHtcbiAgICAgICAgICAgIGNvbnN0IHB1c2ggPSByLmxhdGVyYWwgPj0gcC5sYXRlcmFsID8gMSA6IC0xO1xuICAgICAgICAgICAgci5sYXRlcmFsID0gTWF0aC5tYXgobWluUml2YWxMYXQsIE1hdGgubWluKG1heFJpdmFsTGF0LCByLmxhdGVyYWwgKyBwdXNoICogMS4zNSkpO1xuICAgICAgICAgICAgci5zcGVlZCAqPSAwLjg4O1xuICAgICAgICAgICAgcC5sYXRlcmFsID0gTWF0aC5tYXgobWluTGF0LCBNYXRoLm1pbihtYXhMYXQsIHAubGF0ZXJhbCAtIHB1c2ggKiAxLjI1KSk7XG4gICAgICAgICAgICBwLnNwZWVkID0gTWF0aC5tYXgoMTgsIHAuc3BlZWQgKiAwLjYyKTtcbiAgICAgICAgICAgIHAuc3R1blRpbWVyID0gMS4xO1xuICAgICAgICAgICAgcC5yYW1Db29sZG93biA9IDEuODtcbiAgICAgICAgICAgIHAuc3RhdGUgPSAnZXZhZGVkJztcbiAgICAgICAgICAgIHRoaXMuZW1pdFNwYXJrcyhwLm1lc2gucG9zaXRpb24sIDEwLCA3KTtcbiAgICAgICAgICAgIGlmIChhYnNEaXN0IDwgNTUpIHtcbiAgICAgICAgICAgICAgdGhpcy5hdWRpby5wbGF5Qm91bmNlKCk7XG4gICAgICAgICAgICAgIGlmICh0aGlzLnBvbGljZUNhbGxvdXRDb29sZG93biA8PSAwKSB7XG4gICAgICAgICAgICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCdWSUFUVVJBIENPTElESVUgQ09NIFJJVkFMIScsICdjeWFuJyk7XG4gICAgICAgICAgICAgICAgdGhpcy5wb2xpY2VDYWxsb3V0Q29vbGRvd24gPSAyLjI7XG4gICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGJyZWFrO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgfVxuXG4gICAgICAvLyBQb2xpY2UgY29sbGlzaW9uIHdpdGggcGxheWVyIChyYW1taW5nIC8gY3V0dGluZyBvZmYpXG4gICAgICBpZiAodGhpcy5wSGVpZ2h0IDwgMS41ICYmIHRoaXMucEludnVsbiA8PSAwICYmIHAucmFtQ29vbGRvd24gPD0gMCAmJiBwLnN0dW5UaW1lciA8PSAwKSB7XG4gICAgICAgIGNvbnN0IGFic0RsID0gTWF0aC5hYnModGhpcy5wTGF0ZXJhbCAtIHAubGF0ZXJhbCk7XG4gICAgICAgIGlmIChhYnNEaXN0IDwgMi40NSAmJiBhYnNEbCA8IDAuOTUpIHtcbiAgICAgICAgICBwLnN0YXRlID0gJ2V2YWRlZCc7XG4gICAgICAgICAgcC5yYW1Db29sZG93biA9IDIuMjtcbiAgICAgICAgICB0aGlzLnRyaWdnZXJEaXJlY3RDcmFzaCgnVklBVFVSQSBURSBGRUNIT1UhJyk7XG4gICAgICAgIH0gZWxzZSBpZiAoYWJzRGlzdCA8IDMuMDUgJiYgYWJzRGwgPCAxLjg1KSB7XG4gICAgICAgICAgLy8gU3Vydml2YWJsZSBsYXRlcmFsIHNsYW0gLyBzaWRlc3dpcGVcbiAgICAgICAgICBjb25zdCBuZWFyTWVkaWFuID0gdGhpcy5wTGF0ZXJhbCA+PSAwICYmIHRoaXMucExhdGVyYWwgPCBNRURJQU5fSEFMRl9XSURUSCArIDIuNDtcbiAgICAgICAgICBjb25zdCBwdXNoID0gbmVhck1lZGlhbiA/IDEgOiB0aGlzLnBMYXRlcmFsID49IHAubGF0ZXJhbCA/IDEgOiAtMTtcbiAgICAgICAgICB0aGlzLnBMYXRWZWwgPSBwdXNoICogKDguNSArIGFnZ3Jlc3NpdmVuZXNzICogMi44KTtcbiAgICAgICAgICB0aGlzLnBMYXRlcmFsICs9IHB1c2ggKiAwLjcyO1xuICAgICAgICAgIHRoaXMucFNwZWVkICo9IDAuODI7XG4gICAgICAgICAgdGhpcy5wSW52dWxuID0gMC43O1xuICAgICAgICAgIHRoaXMucFNoYWtlID0gMC41O1xuICAgICAgICAgIHAucmFtQ29vbGRvd24gPSAxLjE7XG4gICAgICAgICAgcC5hdHRhY2tUaW1lciA9IE1hdGgubWluKHAuYXR0YWNrVGltZXIsIDAuNik7XG4gICAgICAgICAgdGhpcy5hdWRpby5wbGF5R3JhemUoKTtcbiAgICAgICAgICB0aGlzLmVtaXRTcGFya3ModGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uLCAxMCwgNyk7XG4gICAgICAgICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KCdJTlZFU1RJREEgUE9MSUNJQUwhJywgJ3dhcm4nKTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgIH1cblxuICAgIC8vIDEwLiBIZWxpY29wdGVyIEZsYXJlIERyb3BzICgtMjUlIE5pdHJvIG9uIGhpdCEpIHdpdGggcmlzaW5nL2ZhZGluZyBzbW9rZSB0cmFpbFxuICAgIHRoaXMuaGVsaUZsYXJlVGltZXIgLT0gZHQ7XG4gICAgaWYgKHRoaXMuaGVsaUZsYXJlVGltZXIgPD0gMCAmJiB0aGlzLnBTcGVlZCA+IDIyKSB7XG4gICAgICB0aGlzLmhlbGlGbGFyZVRpbWVyID0gNS4yICsgTWF0aC5yYW5kb20oKSAqIDIuNDtcbiAgICAgIHRoaXMuZHJvcEhlbGljb3B0ZXJGbGFyZSh3cmFwcGVkUyk7XG4gICAgfVxuXG4gICAgZm9yIChjb25zdCBmbCBvZiB0aGlzLmZsYXJlcykge1xuICAgICAgaWYgKCFmbC5hY3RpdmUpIGNvbnRpbnVlO1xuICAgICAgZmwubGlmZSAtPSBkdDtcbiAgICAgIGlmIChmbC55ID4gMCkge1xuICAgICAgICBmbC52eSAtPSAxOCAqIGR0O1xuICAgICAgICBmbC55ID0gTWF0aC5tYXgoMCwgZmwueSArIGZsLnZ5ICogZHQpO1xuICAgICAgfVxuICAgICAgaWYgKGZsLmxpZmUgPD0gMCkge1xuICAgICAgICBmbC5hY3RpdmUgPSBmYWxzZTtcbiAgICAgICAgZmwubWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuXG4gICAgICAvLyBFbWl0IGEgbGlnaHQgc3R5bGl6ZWQgc21va2UgcHVmZiByaXNpbmcgZnJvbSB0aGUgZmxhcmUgdGhhdCBncmFkdWFsbHkgc2hyaW5rcyAmIGZhZGVzXG4gICAgICBmbC5zbW9rZVRpbWVyIC09IGR0O1xuICAgICAgaWYgKGZsLnNtb2tlVGltZXIgPD0gMCkge1xuICAgICAgICBmbC5zbW9rZVRpbWVyID0gZmwueSA+IDAuMiA/IDAuMDU1IDogMC4wOTtcbiAgICAgICAgY29uc3QgZnMgPSB0aGlzLnRyYWNrLnNhbXBsZShmbC5zLCB0aGlzLnRtcFNhbXBsZSk7XG4gICAgICAgIGNvbnN0IHdvcmxkUG9zID0gZnMucG9zXG4gICAgICAgICAgLmNsb25lKClcbiAgICAgICAgICAuYWRkU2NhbGVkVmVjdG9yKGZzLnJpZ2h0LCBmbC5sYXRlcmFsKVxuICAgICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoZnMudXAsIGZsLnkpO1xuICAgICAgICB0aGlzLmVtaXRGbGFyZVNtb2tlKHdvcmxkUG9zKTtcbiAgICAgIH1cblxuICAgICAgaWYgKGZsLnkgPCAwLjYgJiYgdGhpcy5wSGVpZ2h0IDwgMS4yICYmIHRoaXMucEludnVsbiA8PSAwKSB7XG4gICAgICAgIGNvbnN0IGRzID0gTWF0aC5hYnModGhpcy5zaWduZWRUcmFja0RlbHRhKHdyYXBwZWRTLCBmbC5zKSk7XG4gICAgICAgIGNvbnN0IGRsID0gTWF0aC5hYnModGhpcy5wTGF0ZXJhbCAtIGZsLmxhdGVyYWwpO1xuICAgICAgICBpZiAoZHMgPCAxLjggJiYgZGwgPCAxLjQ1KSB7XG4gICAgICAgICAgZmwuYWN0aXZlID0gZmFsc2U7XG4gICAgICAgICAgZmwubWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgICAgICAgdGhpcy5wVHVyYm8gPSBNYXRoLm1heCgwLCB0aGlzLnBUdXJibyAtIDI1KTtcbiAgICAgICAgICB0aGlzLnBTcGVlZCAqPSAwLjgyO1xuICAgICAgICAgIHRoaXMucFNoYWtlID0gMC41O1xuICAgICAgICAgIHRoaXMucEludnVsbiA9IDAuNTtcbiAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlHcmF6ZSgpO1xuICAgICAgICAgIHRoaXMuZW1pdFNwYXJrcyh0aGlzLnBsYXllclJvb3QucG9zaXRpb24sIDEyLCA4KTtcbiAgICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoJ1NJTkFMSVpBRE9SISAtMjUlIE5JVFJPJywgJ3dhcm4nKTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgIH1cblxuICAgIC8vIDExLiBSYWNlIFBvc2l0aW9uLCBMYXBzLCBGaW5pc2ggY2hlY2tcbiAgICBjb25zdCBzcGVlZEttaCA9IE1hdGgucm91bmQodGhpcy5wU3BlZWQgKiAzLjYpO1xuICAgIGlmIChzcGVlZEttaCA+IHRoaXMucFRvcFNwZWVkS21oKSB0aGlzLnBUb3BTcGVlZEttaCA9IHNwZWVkS21oO1xuICAgIHRoaXMucFNjb3JlICs9IE1hdGgucm91bmQodGhpcy5wU3BlZWQgKiBkdCAqIDAuNSk7XG5cbiAgICBsZXQgYWhlYWRDb3VudCA9IDA7XG4gICAgZm9yIChjb25zdCByIG9mIHRoaXMucml2YWxzKSB7XG4gICAgICBpZiAoci5zID4gdGhpcy5wUykgYWhlYWRDb3VudCsrO1xuICAgIH1cbiAgICB0aGlzLnBQb3MgPSAxICsgYWhlYWRDb3VudDtcblxuICAgIGNvbnN0IGN1cnJlbnRMYXAgPSBNYXRoLmZsb29yKHRoaXMucFMgLyB0aGlzLnRyYWNrLnRvdGFsTGVuZ3RoKSArIDE7XG4gICAgaWYgKGN1cnJlbnRMYXAgPiB0aGlzLnBMYXN0TGFwQW5ub3VuY2VkICYmIGN1cnJlbnRMYXAgPD0gVE9UQUxfTEFQUykge1xuICAgICAgdGhpcy5wTGFzdExhcEFubm91bmNlZCA9IGN1cnJlbnRMYXA7XG4gICAgICBpZiAoY3VycmVudExhcCA9PT0gVE9UQUxfTEFQUykge1xuICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoJ1x1MDBEQUxUSU1BIFZPTFRBIScsICdnb2xkJyk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkNhbGxvdXQoYFZPTFRBICR7Y3VycmVudExhcH0gLyAke1RPVEFMX0xBUFN9YCwgJ2N5YW4nKTtcbiAgICAgIH1cbiAgICB9XG5cbiAgICBpZiAodGhpcy5wUyA+PSB0aGlzLnRyYWNrLnRvdGFsTGVuZ3RoICogVE9UQUxfTEFQUykge1xuICAgICAgdGhpcy5zY3JlZW4gPSAnZ2FtZW92ZXInO1xuICAgICAgdGhpcy5hdWRpby51cGRhdGVDb250aW51b3VzKGR0LCBmYWxzZSwgMCwgZmFsc2UsIGZhbHNlLCAwKTtcbiAgICAgIHRoaXMuY2FsbGJhY2tzLm9uU2NyZWVuQ2hhbmdlKCdnYW1lb3ZlcicpO1xuICAgICAgdGhpcy5jYWxsYmFja3Mub25IdWRVcGRhdGUodGhpcy5nZXRTbmFwc2hvdCgpKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG5cbiAgICAvLyAxMi4gQ29udGludW91cyBFbmdpbmUsIERyaWZ0LCBhbmQgU2lyZW4gQXVkaW9cbiAgICBjb25zdCBwb2xpY2VQcm94ID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgMSAtIG5lYXJlc3RQb2xpY2VEaXN0IC8gMTEwKSk7XG4gICAgdGhpcy5hdWRpby51cGRhdGVDb250aW51b3VzKFxuICAgICAgZHQsXG4gICAgICB0cnVlLFxuICAgICAgTWF0aC5taW4oMSwgdGhpcy5wU3BlZWQgLyA3NiksXG4gICAgICB0aGlzLnBEcmlmdGluZyxcbiAgICAgIHRoaXMucFR1cmJvQWN0aXZlLFxuICAgICAgcG9saWNlUHJveFxuICAgICk7XG5cbiAgICAvLyAxMy4gU3luYyAzRCB0cmFuc2Zvcm1zICYgc3BhcmtzXG4gICAgdGhpcy5zeW5jVmlzdWFscyhkdCk7XG4gIH1cblxuICBwcml2YXRlIHRyaWdnZXJEaXJlY3RDcmFzaChsYWJlbCA9ICdDT0xJU1x1MDBDM08hIFJFSU5JQ0lBTkRPIE5BIFBJU1RBJyk6IHZvaWQge1xuICAgIC8vIFJlc3Bhd24gcGxheWVyIGluIGNlbnRlciBvZiB0aGUgd2lkZXIgcmlnaHQtaGFuZCBjYXJyaWFnZXdheSBhdCB0aGUgZXhhY3QgY29sbGlzaW9uIHBvaW50IHNcbiAgICB0aGlzLnBMYXRlcmFsID0gQ0FSUklBR0VXQVlfQ0VOVEVSO1xuICAgIHRoaXMucExhdFZlbCA9IDA7XG4gICAgdGhpcy5wSGVpZ2h0ID0gMDtcbiAgICB0aGlzLnBWeSA9IDA7XG4gICAgdGhpcy5wQWlyYm9ybmUgPSBmYWxzZTtcbiAgICB0aGlzLnBUdXJib0FjdGl2ZSA9IGZhbHNlO1xuICAgIHRoaXMucE5pdHJvTW9kZSA9ICdub25lJztcbiAgICB0aGlzLm5pdHJvQnVyc3RUaW1lciA9IDA7XG4gICAgdGhpcy5wU3BlZWQgPSAxNDtcbiAgICB0aGlzLnBJbnZ1bG4gPSAxLjY7XG4gICAgdGhpcy5wU2hha2UgPSAwLjg1O1xuICAgIHRoaXMuYXVkaW8ucGxheUNyYXNoKCk7XG4gICAgdGhpcy5jYWxsYmFja3Mub25DcmFzaEZsYXNoKCk7XG4gICAgdGhpcy5jYWxsYmFja3Mub25DYWxsb3V0KGxhYmVsLCAnd2FybicpO1xuICAgIHRoaXMuZW1pdFNwYXJrcyh0aGlzLnBsYXllclJvb3QucG9zaXRpb24sIDE2LCA5KTtcbiAgICBpZiAobmF2aWdhdG9yLnZpYnJhdGUpIG5hdmlnYXRvci52aWJyYXRlKDQ1KTtcbiAgfVxuXG4gIHByaXZhdGUgZHJvcEhlbGljb3B0ZXJGbGFyZShwbGF5ZXJXcmFwcGVkUzogbnVtYmVyKTogdm9pZCB7XG4gICAgY29uc3Qgc2xvdCA9IHRoaXMuZmxhcmVzLmZpbmQoKGYpID0+ICFmLmFjdGl2ZSk7XG4gICAgaWYgKCFzbG90KSByZXR1cm47XG4gICAgc2xvdC5hY3RpdmUgPSB0cnVlO1xuICAgIHNsb3QucyA9IHRoaXMudHJhY2sud3JhcFMocGxheWVyV3JhcHBlZFMgKyA2OCArIE1hdGgucmFuZG9tKCkgKiAyMik7XG4gICAgLy8gRHJvcCBvbiB0aGUgcGxheWVyJ3MgY3VycmVudCBjYXJyaWFnZXdheSAobmV2ZXIgaW5zaWRlIHRoZSBjZW50cmFsIG1lZGlhbilcbiAgICBjb25zdCBvblJpZ2h0U2lkZSA9IHRoaXMucExhdGVyYWwgPj0gMDtcbiAgICBjb25zdCBtaW5MID0gb25SaWdodFNpZGUgPyBNRURJQU5fSEFMRl9XSURUSCArIDEuNiA6IC1ST0FEX0hBTEZfV0lEVEggKyAyLjI7XG4gICAgY29uc3QgbWF4TCA9IG9uUmlnaHRTaWRlID8gUk9BRF9IQUxGX1dJRFRIIC0gMi4yIDogLShNRURJQU5fSEFMRl9XSURUSCArIDEuNik7XG4gICAgc2xvdC5sYXRlcmFsID0gTWF0aC5tYXgobWluTCwgTWF0aC5taW4obWF4TCwgdGhpcy5wTGF0ZXJhbCArIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIDQuMikpO1xuICAgIHNsb3QueSA9IDE0O1xuICAgIHNsb3QudnkgPSAtNDtcbiAgICBzbG90LmxpZmUgPSA5LjA7XG4gICAgc2xvdC5zbW9rZVRpbWVyID0gMDtcbiAgICBzbG90Lm1lc2gudmlzaWJsZSA9IHRydWU7XG4gIH1cblxuICBwcml2YXRlIHNpZ25lZFRyYWNrRGVsdGEoYTogbnVtYmVyLCBiOiBudW1iZXIpOiBudW1iZXIge1xuICAgIGxldCBkID0gYSAtIGI7XG4gICAgY29uc3QgaGFsZiA9IHRoaXMudHJhY2sudG90YWxMZW5ndGggKiAwLjU7XG4gICAgaWYgKGQgPiBoYWxmKSBkIC09IHRoaXMudHJhY2sudG90YWxMZW5ndGg7XG4gICAgaWYgKGQgPCAtaGFsZikgZCArPSB0aGlzLnRyYWNrLnRvdGFsTGVuZ3RoO1xuICAgIHJldHVybiBkO1xuICB9XG5cbiAgcHJpdmF0ZSBzd2VlcFRyYWNrQm94KFxuICAgIHByZXZTOiBudW1iZXIsXG4gICAgY3VyclM6IG51bWJlcixcbiAgICBwcmV2TGF0OiBudW1iZXIsXG4gICAgY3VyckxhdDogbnVtYmVyLFxuICAgIHRhcmdldFM6IG51bWJlcixcbiAgICB0YXJnZXRMYXQ6IG51bWJlcixcbiAgICBoYWxmUzogbnVtYmVyLFxuICAgIGhhbGZMYXQ6IG51bWJlclxuICApOiBib29sZWFuIHtcbiAgICBjb25zdCBzdGVwUyA9IE1hdGgubWF4KDAsIGN1cnJTIC0gcHJldlMpO1xuICAgIGNvbnN0IGRQcmV2ID0gdGhpcy5zaWduZWRUcmFja0RlbHRhKHRhcmdldFMsIHRoaXMudHJhY2sud3JhcFMocHJldlMpKTtcbiAgICBpZiAoZFByZXYgPCAtaGFsZlMgfHwgZFByZXYgPiBzdGVwUyArIGhhbGZTKSByZXR1cm4gZmFsc2U7XG4gICAgY29uc3QgdCA9IHN0ZXBTID4gMWUtNCA/IE1hdGgubWF4KDAsIE1hdGgubWluKDEsIGRQcmV2IC8gc3RlcFMpKSA6IDA7XG4gICAgY29uc3QgbGF0QXRUID0gcHJldkxhdCArIChjdXJyTGF0IC0gcHJldkxhdCkgKiB0O1xuICAgIGlmIChNYXRoLmFicyhsYXRBdFQgLSB0YXJnZXRMYXQpIDw9IGhhbGZMYXQpIHJldHVybiB0cnVlO1xuICAgIC8vIEFsc28gY2hlY2sgaWYgbGF0ZXJhbCBwYXRoIGNyb3NzZWQgdGFyZ2V0TGF0IHdoaWxlIGluc2lkZSBsb25naXR1ZGluYWwgdG9sZXJhbmNlXG4gICAgY29uc3QgbWluTGF0ID0gTWF0aC5taW4ocHJldkxhdCwgY3VyckxhdCkgLSBoYWxmTGF0O1xuICAgIGNvbnN0IG1heExhdCA9IE1hdGgubWF4KHByZXZMYXQsIGN1cnJMYXQpICsgaGFsZkxhdDtcbiAgICByZXR1cm4gdGFyZ2V0TGF0ID49IG1pbkxhdCAmJiB0YXJnZXRMYXQgPD0gbWF4TGF0ICYmIE1hdGguYWJzKGRQcmV2IC0gdCAqIHN0ZXBTKSA8PSBoYWxmUztcbiAgfVxuXG4gIHByaXZhdGUgc3luY1Zpc3VhbHMoZHQ6IG51bWJlcik6IHZvaWQge1xuICAgIC8vIFBsYXllciBzY29vdGVyIHRyYW5zZm9ybSAobWFrZUJhc2lzKC1yaWdodCwgdXAsIHRhbmdlbnQpIGhhcyBkZXQgPSArMSBzbyArWiBmYWNlcyBmb3J3YXJkIGFsb25nIHRhbmdlbnQhKVxuICAgIGNvbnN0IHBzID0gdGhpcy50cmFjay5zYW1wbGUodGhpcy5wUywgdGhpcy50bXBTYW1wbGUpO1xuICAgIHRoaXMucGxheWVyUm9vdC5wb3NpdGlvblxuICAgICAgLmNvcHkocHMucG9zKVxuICAgICAgLmFkZFNjYWxlZFZlY3Rvcihwcy5yaWdodCwgdGhpcy5wTGF0ZXJhbClcbiAgICAgIC5hZGRTY2FsZWRWZWN0b3IocHMudXAsIHRoaXMucEhlaWdodCk7XG4gICAgdGhpcy50bXBOZWdSaWdodC5jb3B5KHBzLnJpZ2h0KS5uZWdhdGUoKTtcbiAgICB0aGlzLnRtcEJhc2lzLm1ha2VCYXNpcyh0aGlzLnRtcE5lZ1JpZ2h0LCBwcy51cCwgcHMudGFuZ2VudCk7XG4gICAgdGhpcy5wbGF5ZXJSb290LnF1YXRlcm5pb24uc2V0RnJvbVJvdGF0aW9uTWF0cml4KHRoaXMudG1wQmFzaXMpO1xuXG4gICAgLy8gR3JvdW5kZWQgc29mdCBjaXJjdWxhciBibG9iIHNoYWRvdyBkaXJlY3RseSBiZW5lYXRoIHBsYXllciBiaWtlIChzY2FsZXMgc3VidGx5IHdoZW4gYWlyYm9ybmUpXG4gICAgY29uc3QgcEdyb3VuZFkgPSBNYXRoLmFicyh0aGlzLnBMYXRlcmFsKSA+IFJPQURfSEFMRl9XSURUSCA/IDAuMTEgOiAwO1xuICAgIGNvbnN0IHBBaXJPZmZzZXQgPSBNYXRoLm1heCgwLCB0aGlzLnBIZWlnaHQgLSBwR3JvdW5kWSk7XG4gICAgY29uc3QgcFNoYWRvd1NjYWxlID0gMSAvICgxICsgcEFpck9mZnNldCAqIDAuMjUpO1xuICAgIHRoaXMucGxheWVyQmxvYlNoYWRvdy5wb3NpdGlvblxuICAgICAgLmNvcHkocHMucG9zKVxuICAgICAgLmFkZFNjYWxlZFZlY3Rvcihwcy5yaWdodCwgdGhpcy5wTGF0ZXJhbClcbiAgICAgIC5hZGRTY2FsZWRWZWN0b3IocHMudXAsIHBHcm91bmRZICsgMC4wMzUpO1xuICAgIHRoaXMucGxheWVyQmxvYlNoYWRvdy5xdWF0ZXJuaW9uLmNvcHkodGhpcy5wbGF5ZXJSb290LnF1YXRlcm5pb24pO1xuICAgIHRoaXMucGxheWVyQmxvYlNoYWRvdy5zY2FsZS5zZXQoMS42NSAqIHBTaGFkb3dTY2FsZSwgMSwgMi44NSAqIHBTaGFkb3dTY2FsZSk7XG5cbiAgICBpZiAodGhpcy5wbGF5ZXJCaWtlTW9kZWwpIHtcbiAgICAgIHRoaXMucGxheWVyQmlrZU1vZGVsLnJvdGF0aW9uLnNldChcbiAgICAgICAgLXRoaXMucEFpclBpdGNoLFxuICAgICAgICB0aGlzLnBEcmlmdEFuZ2xlLFxuICAgICAgICAtdGhpcy5wTGVhblxuICAgICAgKTtcbiAgICAgIC8vIEJyaWVmIGJsaW5rIGR1cmluZyBwb3N0LWNyYXNoIHJlc3Bhd24gaW52dWxuZXJhYmlsaXR5XG4gICAgICB0aGlzLnBsYXllckJpa2VNb2RlbC52aXNpYmxlID0gdGhpcy5wSW52dWxuIDw9IDAgfHwgTWF0aC5mbG9vcih0aGlzLmVsYXBzZWRUaW1lICogMTYpICUgMiA9PT0gMDtcbiAgICB9XG5cbiAgICBjb25zdCB3aGVlbFNwaW4gPSB0aGlzLnBTcGVlZCAqIGR0ICogMy40O1xuICAgIGlmICh0aGlzLnBsYXllcldoZWVsRikgdGhpcy5wbGF5ZXJXaGVlbEYucm90YXRpb24ueCArPSB3aGVlbFNwaW47XG4gICAgaWYgKHRoaXMucGxheWVyV2hlZWxSKSB0aGlzLnBsYXllcldoZWVsUi5yb3RhdGlvbi54ICs9IHdoZWVsU3BpbjtcblxuICAgIC8vIFR3by10aWVyIEV4aGF1c3QgRmxhbWUgVkZYOiBmaWVyeSByZWQtb3JhbmdlIGZvciBzaG9ydC9zdGFuZGFyZCBuaXRybywgaW50ZW5zZSBlbGVjdHJpYyBibHVlIGpldCBmb3IgPjUwJSBTdXBlciBOaXRyb1xuICAgIGlmICh0aGlzLmZsYW1lTGVmdCAmJiB0aGlzLmZsYW1lUmlnaHQgJiYgdGhpcy5mbGFtZU91dGVyTWF0ICYmIHRoaXMuZmxhbWVJbm5lck1hdCkge1xuICAgICAgY29uc3Qgc2hvd0ZsYW1lID0gdGhpcy5wVHVyYm9BY3RpdmUgJiYgdGhpcy5wTml0cm9Nb2RlICE9PSAnbm9uZSc7XG4gICAgICB0aGlzLmZsYW1lTGVmdC52aXNpYmxlID0gc2hvd0ZsYW1lO1xuICAgICAgdGhpcy5mbGFtZVJpZ2h0LnZpc2libGUgPSBzaG93RmxhbWU7XG4gICAgICBpZiAoc2hvd0ZsYW1lKSB7XG4gICAgICAgIGNvbnN0IGlzQmx1ZSA9IHRoaXMucE5pdHJvTW9kZSA9PT0gJ2JsdWUnO1xuICAgICAgICB0aGlzLmZsYW1lT3V0ZXJNYXQuY29sb3Iuc2V0SGV4KGlzQmx1ZSA/IDB4MDA2NmZmIDogMHhmZjIyMDApO1xuICAgICAgICB0aGlzLmZsYW1lSW5uZXJNYXQuY29sb3Iuc2V0SGV4KGlzQmx1ZSA/IDB4ODhmNGZmIDogMHhmZmJiMzMpO1xuICAgICAgICBjb25zdCB3U2NhbGUgPSBpc0JsdWUgPyAxLjMyIDogMS4wNTtcbiAgICAgICAgY29uc3QgelB1bHNlID0gaXNCbHVlID8gMS40NSArIE1hdGgucmFuZG9tKCkgKiAwLjc1IDogMC45ICsgTWF0aC5yYW5kb20oKSAqIDAuNTI7XG4gICAgICAgIGNvbnN0IHNlY29uZGFyeU11bHQgPSB0aGlzLmJpa2VJZCA9PT0gJ2VzcG9ydGl2YScgPyAxLjAgOiAwLjcyO1xuICAgICAgICB0aGlzLmZsYW1lTGVmdC5zY2FsZS5zZXQod1NjYWxlLCB3U2NhbGUsIHpQdWxzZSk7XG4gICAgICAgIHRoaXMuZmxhbWVSaWdodC5zY2FsZS5zZXQod1NjYWxlICogc2Vjb25kYXJ5TXVsdCwgd1NjYWxlICogc2Vjb25kYXJ5TXVsdCwgelB1bHNlICogc2Vjb25kYXJ5TXVsdCk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gUml2YWxzICsgZ3JvdW5kZWQgYmxvYiBzaGFkb3dzLCBmbG9hdGluZyBuZW9uIG1hcmtlcnMsIGp1bXAgYXJjcywgMi1sZXZlbCBib29zdCBmbGFtZXMvdHJhaWxzICYgb3B0aW9uYWwgZGVidWcgbGFiZWxzXG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCB0aGlzLnJpdmFscy5sZW5ndGg7IGkrKykge1xuICAgICAgY29uc3QgciA9IHRoaXMucml2YWxzW2ldO1xuICAgICAgY29uc3QgcnMgPSB0aGlzLnRyYWNrLnNhbXBsZShyLnMsIHRoaXMudG1wU2FtcGxlKTtcbiAgICAgIHIubWVzaC5wb3NpdGlvblxuICAgICAgICAuY29weShycy5wb3MpXG4gICAgICAgIC5hZGRTY2FsZWRWZWN0b3IocnMucmlnaHQsIHIubGF0ZXJhbClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3Rvcihycy51cCwgci5oZWlnaHQpO1xuICAgICAgdGhpcy50bXBOZWdSaWdodC5jb3B5KHJzLnJpZ2h0KS5uZWdhdGUoKTtcbiAgICAgIHRoaXMudG1wQmFzaXMubWFrZUJhc2lzKHRoaXMudG1wTmVnUmlnaHQsIHJzLnVwLCBycy50YW5nZW50KTtcbiAgICAgIHIubWVzaC5xdWF0ZXJuaW9uLnNldEZyb21Sb3RhdGlvbk1hdHJpeCh0aGlzLnRtcEJhc2lzKTtcblxuICAgICAgLy8gU29mdCBhc3BoYWx0IGJsb2Igc2hhZG93IGdyb3VuZGVkIGRpcmVjdGx5IGJlbmVhdGggZWFjaCByaXZhbCBiaWtlXG4gICAgICBjb25zdCByU2hhZG93U2NhbGUgPSAxIC8gKDEgKyBNYXRoLm1heCgwLCByLmhlaWdodCkgKiAwLjI1KTtcbiAgICAgIHIuYmxvYlNoYWRvdy5wb3NpdGlvblxuICAgICAgICAuY29weShycy5wb3MpXG4gICAgICAgIC5hZGRTY2FsZWRWZWN0b3IocnMucmlnaHQsIHIubGF0ZXJhbClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3Rvcihycy51cCwgMC4wMzUpO1xuICAgICAgci5ibG9iU2hhZG93LnF1YXRlcm5pb24uY29weShyLm1lc2gucXVhdGVybmlvbik7XG4gICAgICByLmJsb2JTaGFkb3cuc2NhbGUuc2V0KDEuNjUgKiByU2hhZG93U2NhbGUsIDEsIDIuODUgKiByU2hhZG93U2NhbGUpO1xuXG4gICAgICByLm1lc2gucm90YXRlWCgtci5haXJQaXRjaCk7XG4gICAgICByLm1lc2gucm90YXRlWigtci5sZWFuKTtcbiAgICAgIGNvbnN0IHJTcGluID0gci5zcGVlZCAqIGR0ICogMi44O1xuICAgICAgaWYgKHIud2hlZWxGcm9udCkgci53aGVlbEZyb250LnJvdGF0aW9uLnggKz0gclNwaW47XG4gICAgICBpZiAoci53aGVlbFJlYXIpIHIud2hlZWxSZWFyLnJvdGF0aW9uLnggKz0gclNwaW47XG5cbiAgICAgIC8vIEJvYiAmIHNwaW4gb3ZlcmhlYWQgcml2YWwgbWFya2VyIHNvIHJpdmFscyBhcmUgaW1tZWRpYXRlbHkgcmVjb2duaXphYmxlXG4gICAgICByLm1hcmtlci5wb3NpdGlvbi55ID0gMi4zNSArIE1hdGguc2luKHRoaXMuZWxhcHNlZFRpbWUgKiA0LjUgKyBpKSAqIDAuMTQ7XG4gICAgICByLm1hcmtlci5yb3RhdGlvbi55ID0gdGhpcy5lbGFwc2VkVGltZSAqIDIuOCArIGk7XG5cbiAgICAgIC8vIFR3by1sZXZlbCByaXZhbCB0dXJibyBleGhhdXN0IGZsYW1lcyArIGx1bWlub3VzIHRyYWlsIGJlaGluZCBiaWtlIChyZWQveWVsbG93IGZvciBOMSwgZWxlY3RyaWMgYmx1ZSBmb3IgTjIpXG4gICAgICBjb25zdCBpc0JsdWVOaXRybyA9IHIudHVyYm9BY3RpdmUgJiYgci5uaXRyb01vZGUgPT09ICdibHVlJztcbiAgICAgIGNvbnN0IGlzUmVkTml0cm8gPSByLnR1cmJvQWN0aXZlICYmIHIubml0cm9Nb2RlID09PSAncmVkJztcbiAgICAgIGNvbnN0IHNob3dCb29zdFZmeCA9IGlzQmx1ZU5pdHJvIHx8IGlzUmVkTml0cm8gfHwgci5ib29zdFZpc3VhbFRpbWVyID4gMDtcbiAgICAgIHIuZmxhbWVMZWZ0LnZpc2libGUgPSBzaG93Qm9vc3RWZng7XG4gICAgICByLmZsYW1lUmlnaHQudmlzaWJsZSA9IHNob3dCb29zdFZmeDtcblxuICAgICAgaWYgKGlzQmx1ZU5pdHJvKSB7XG4gICAgICAgIHIuZmxhbWVPdXRlck1hdC5jb2xvci5zZXRIZXgoMHgwMDc3ZmYpO1xuICAgICAgICByLmZsYW1lSW5uZXJNYXQuY29sb3Iuc2V0SGV4KDB4YjBmOGZmKTtcbiAgICAgICAgY29uc3Qgd1NjYWxlID0gMS42MjtcbiAgICAgICAgY29uc3QgelB1bHNlID0gMS44NSArIE1hdGgucmFuZG9tKCkgKiAwLjg1O1xuICAgICAgICByLmZsYW1lTGVmdC5zY2FsZS5zZXQod1NjYWxlLCB3U2NhbGUsIHpQdWxzZSk7XG4gICAgICAgIHIuZmxhbWVSaWdodC5zY2FsZS5zZXQod1NjYWxlLCB3U2NhbGUsIHpQdWxzZSk7XG4gICAgICAgIHIubml0cm9UcmFpbE1lc2gudmlzaWJsZSA9IHRydWU7XG4gICAgICAgIHIubml0cm9UcmFpbE1hdC5jb2xvci5zZXRIZXgoMHgxOGQ0ZmYpO1xuICAgICAgICByLm5pdHJvVHJhaWxNYXQub3BhY2l0eSA9IDAuODg7XG4gICAgICAgIHIubml0cm9UcmFpbE1lc2guc2NhbGUuc2V0KDEuNDUsIDEuMjUsIDEuOSArIE1hdGgucmFuZG9tKCkgKiAwLjM1KTtcbiAgICAgICAgci50cmFpbE1hdC5jb2xvci5zZXRIZXgoMHg0OGU4ZmYpO1xuICAgICAgICByLnRyYWlsTWF0Lm9wYWNpdHkgPSAxLjA7XG4gICAgICAgIHIudW5kZXJnbG93TWF0LmNvbG9yLnNldEhleCgweDAwY2NmZik7XG4gICAgICAgIHIudW5kZXJnbG93TWF0Lm9wYWNpdHkgPSByLmFpcmJvcm5lID8gMC4zNSA6IDAuOTI7XG4gICAgICAgIGlmIChkdCA+IDAgJiYgTWF0aC5yYW5kb20oKSA8IDAuNDUpIHtcbiAgICAgICAgICB0aGlzLmVtaXRFbmVyZ3lQYXJ0aWNsZXMoci5tZXNoLnBvc2l0aW9uLCAxLCAnYmx1ZScsIDIuNCk7XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSBpZiAoaXNSZWROaXRybykge1xuICAgICAgICByLmZsYW1lT3V0ZXJNYXQuY29sb3Iuc2V0SGV4KDB4ZmYyYTAwKTtcbiAgICAgICAgci5mbGFtZUlubmVyTWF0LmNvbG9yLnNldEhleCgweGZmZGQ0NCk7XG4gICAgICAgIGNvbnN0IHdTY2FsZSA9IDEuMjg7XG4gICAgICAgIGNvbnN0IHpQdWxzZSA9IDEuMjUgKyBNYXRoLnJhbmRvbSgpICogMC41NTtcbiAgICAgICAgci5mbGFtZUxlZnQuc2NhbGUuc2V0KHdTY2FsZSwgd1NjYWxlLCB6UHVsc2UpO1xuICAgICAgICByLmZsYW1lUmlnaHQuc2NhbGUuc2V0KHdTY2FsZSwgd1NjYWxlLCB6UHVsc2UpO1xuICAgICAgICByLm5pdHJvVHJhaWxNZXNoLnZpc2libGUgPSB0cnVlO1xuICAgICAgICByLm5pdHJvVHJhaWxNYXQuY29sb3Iuc2V0SGV4KDB4ZmY2YTFhKTtcbiAgICAgICAgci5uaXRyb1RyYWlsTWF0Lm9wYWNpdHkgPSAwLjcyO1xuICAgICAgICByLm5pdHJvVHJhaWxNZXNoLnNjYWxlLnNldCgxLjA1LCAxLjAsIDEuMjUgKyBNYXRoLnJhbmRvbSgpICogMC4yNSk7XG4gICAgICAgIHIudHJhaWxNYXQuY29sb3Iuc2V0SGV4KDB4ZmY4ODIyKTtcbiAgICAgICAgci50cmFpbE1hdC5vcGFjaXR5ID0gMC45NjtcbiAgICAgICAgci51bmRlcmdsb3dNYXQuY29sb3Iuc2V0SGV4KHIuY2hhcmFjdGVyLmNvbG9ycy5hY2NlbnRIZXgpO1xuICAgICAgICByLnVuZGVyZ2xvd01hdC5vcGFjaXR5ID0gci5haXJib3JuZSA/IDAuMjUgOiAwLjgyO1xuICAgICAgICBpZiAoZHQgPiAwICYmIE1hdGgucmFuZG9tKCkgPCAwLjI0KSB7XG4gICAgICAgICAgdGhpcy5lbWl0RW5lcmd5UGFydGljbGVzKHIubWVzaC5wb3NpdGlvbiwgMSwgJ3JlZCcsIDIuMCk7XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSBpZiAoci5ib29zdFZpc3VhbFRpbWVyID4gMCkge1xuICAgICAgICByLmZsYW1lT3V0ZXJNYXQuY29sb3Iuc2V0SGV4KDB4ZmY0NDAwKTtcbiAgICAgICAgci5mbGFtZUlubmVyTWF0LmNvbG9yLnNldEhleCgweGZmZGQ2Nik7XG4gICAgICAgIGNvbnN0IHdTY2FsZSA9IDAuODg7XG4gICAgICAgIGNvbnN0IHpQdWxzZSA9IDAuNzIgKyBNYXRoLnJhbmRvbSgpICogMC40O1xuICAgICAgICByLmZsYW1lTGVmdC5zY2FsZS5zZXQod1NjYWxlLCB3U2NhbGUsIHpQdWxzZSk7XG4gICAgICAgIHIuZmxhbWVSaWdodC5zY2FsZS5zZXQod1NjYWxlLCB3U2NhbGUsIHpQdWxzZSk7XG4gICAgICAgIHIubml0cm9UcmFpbE1lc2gudmlzaWJsZSA9IGZhbHNlO1xuICAgICAgICByLnRyYWlsTWF0LmNvbG9yLnNldEhleChyLmNoYXJhY3Rlci5jb2xvcnMuYWNjZW50SGV4KTtcbiAgICAgICAgci50cmFpbE1hdC5vcGFjaXR5ID0gMC44ODtcbiAgICAgICAgci51bmRlcmdsb3dNYXQuY29sb3Iuc2V0SGV4KHIuY2hhcmFjdGVyLmNvbG9ycy5hY2NlbnRIZXgpO1xuICAgICAgICByLnVuZGVyZ2xvd01hdC5vcGFjaXR5ID0gci5haXJib3JuZSA/IDAuMjUgOiAwLjc0O1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgci5uaXRyb1RyYWlsTWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgICAgIHIudHJhaWxNYXQuY29sb3Iuc2V0SGV4KHIuY2hhcmFjdGVyLmNvbG9ycy5hY2NlbnRIZXgpO1xuICAgICAgICByLnRyYWlsTWF0Lm9wYWNpdHkgPSAwLjY1O1xuICAgICAgICByLnVuZGVyZ2xvd01hdC5jb2xvci5zZXRIZXgoci5jaGFyYWN0ZXIuY29sb3JzLmFjY2VudEhleCk7XG4gICAgICAgIHIudW5kZXJnbG93TWF0Lm9wYWNpdHkgPSByLmFpcmJvcm5lID8gMC4yIDogMC41MjtcbiAgICAgIH1cblxuICAgICAgLy8gVGVtcG9yYXJ5IGRpYWdub3N0aWMgbGFiZWwgYWJvdmUgZWFjaCB2aXNpYmxlIHJpdmFsIChjb250cm9sbGVkIGJ5IFNIT1dfUklWQUxfTklUUk9fREVCVUcpXG4gICAgICBpZiAoU0hPV19SSVZBTF9OSVRST19ERUJVRyAmJiByLmRlYnVnTGFiZWxTcHJpdGUpIHtcbiAgICAgICAgY29uc3Qgc2hvd0RlYnVnID0gdGhpcy5zY3JlZW4gPT09ICdwbGF5aW5nJztcbiAgICAgICAgci5kZWJ1Z0xhYmVsU3ByaXRlLnZpc2libGUgPSBzaG93RGVidWc7XG4gICAgICAgIGlmIChzaG93RGVidWcpIHtcbiAgICAgICAgICBjb25zdCBwY3QgPSBNYXRoLnJvdW5kKHIubml0cm8pO1xuICAgICAgICAgIGxldCBkYmdTdGF0ZTogUml2YWxOaXRyb0RlYnVnU3RhdGUgPSAnUkVBRFknO1xuICAgICAgICAgIGlmIChpc0JsdWVOaXRybykgZGJnU3RhdGUgPSAnU1VQRVIgQVpVTCEnO1xuICAgICAgICAgIGVsc2UgaWYgKGlzUmVkTml0cm8pIGRiZ1N0YXRlID0gJ05JVFJPISc7XG4gICAgICAgICAgZWxzZSBpZiAoci5pbkZhckFoZWFkQmFuZCkgZGJnU3RhdGUgPSAnSE9MRCc7XG4gICAgICAgICAgZWxzZSBpZiAoci50dXJib0Nvb2xkb3duID4gMCkgZGJnU3RhdGUgPSAnQ0QnO1xuICAgICAgICAgIHRoaXMuZHJhd1JpdmFsRGVidWdMYWJlbChyLCBwY3QsIGRiZ1N0YXRlKTtcbiAgICAgICAgICByLmRlYnVnTGFiZWxTcHJpdGUucG9zaXRpb24ueSA9IDMuMjUgKyBNYXRoLnNpbih0aGlzLmVsYXBzZWRUaW1lICogNC41ICsgaSkgKiAwLjE7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG5cbiAgICAvLyBDaXZpbGlhbiBUcmFmZmljXG4gICAgZm9yIChjb25zdCB0IG9mIHRoaXMudHJhZmZpYykge1xuICAgICAgY29uc3QgdHMgPSB0aGlzLnRyYWNrLnNhbXBsZSh0LnMsIHRoaXMudG1wU2FtcGxlKTtcbiAgICAgIHQubWVzaC5wb3NpdGlvbi5jb3B5KHRzLnBvcykuYWRkU2NhbGVkVmVjdG9yKHRzLnJpZ2h0LCB0LmxhdGVyYWwpO1xuICAgICAgdGhpcy50bXBOZWdSaWdodC5jb3B5KHRzLnJpZ2h0KS5uZWdhdGUoKTtcbiAgICAgIHRoaXMudG1wQmFzaXMubWFrZUJhc2lzKHRoaXMudG1wTmVnUmlnaHQsIHRzLnVwLCB0cy50YW5nZW50KTtcbiAgICAgIHQubWVzaC5xdWF0ZXJuaW9uLnNldEZyb21Sb3RhdGlvbk1hdHJpeCh0aGlzLnRtcEJhc2lzKTtcbiAgICAgIGlmICh0LnNwZWVkIDwgMCkgdC5tZXNoLnJvdGF0ZVkoTWF0aC5QSSk7XG4gICAgfVxuXG4gICAgLy8gUG9saWNlIEludGVyY2VwdG9ycyAoYWN0aXZlIHJlYXItcHVyc3VpdCBjcnVpc2VycyBhbHdheXMgZmFjaW5nIGZvcndhcmQgYWxvbmcgdGhlIHRyYWNrISlcbiAgICBjb25zdCBmbGFzaCA9IE1hdGguZmxvb3IodGhpcy5lbGFwc2VkVGltZSAqIDExKSAlIDIgPT09IDA7XG4gICAgY29uc3Qgc3Ryb2JlID0gTWF0aC5mbG9vcih0aGlzLmVsYXBzZWRUaW1lICogMjIpICUgMyA9PT0gMDtcbiAgICBpZiAodGhpcy5wb2xpY2VSZWRNYXQpIHRoaXMucG9saWNlUmVkTWF0LmVtaXNzaXZlSW50ZW5zaXR5ID0gZmxhc2ggPyAxNC4wIDogMC40O1xuICAgIGlmICh0aGlzLnBvbGljZUJsdWVNYXQpIHRoaXMucG9saWNlQmx1ZU1hdC5lbWlzc2l2ZUludGVuc2l0eSA9IGZsYXNoID8gMC40IDogMTQuMDtcbiAgICBpZiAodGhpcy5wb2xpY2VXaGl0ZU1hdCkgdGhpcy5wb2xpY2VXaGl0ZU1hdC5lbWlzc2l2ZUludGVuc2l0eSA9IHN0cm9iZSA/IDExLjAgOiAwLjY7XG4gICAgaWYgKHRoaXMucG9saWNlQmVhY29uTWF0KSB0aGlzLnBvbGljZUJlYWNvbk1hdC5jb2xvci5zZXRIZXgoZmxhc2ggPyAweGZmMWUzYyA6IDB4MWU4OGZmKTtcblxuICAgIGZvciAoY29uc3QgcCBvZiB0aGlzLnBvbGljZSkge1xuICAgICAgaWYgKCFwLmFjdGl2ZSkgY29udGludWU7XG4gICAgICBjb25zdCBwY3MgPSB0aGlzLnRyYWNrLnNhbXBsZShwLnMsIHRoaXMudG1wU2FtcGxlKTtcbiAgICAgIHAubWVzaC5wb3NpdGlvbi5jb3B5KHBjcy5wb3MpLmFkZFNjYWxlZFZlY3RvcihwY3MucmlnaHQsIHAubGF0ZXJhbCk7XG4gICAgICB0aGlzLnRtcE5lZ1JpZ2h0LmNvcHkocGNzLnJpZ2h0KS5uZWdhdGUoKTtcbiAgICAgIHRoaXMudG1wQmFzaXMubWFrZUJhc2lzKHRoaXMudG1wTmVnUmlnaHQsIHBjcy51cCwgcGNzLnRhbmdlbnQpO1xuICAgICAgcC5tZXNoLnF1YXRlcm5pb24uc2V0RnJvbVJvdGF0aW9uTWF0cml4KHRoaXMudG1wQmFzaXMpO1xuICAgICAgaWYgKHAuc3R1blRpbWVyID4gMCkge1xuICAgICAgICBwLm1lc2gucm90YXRlWShNYXRoLnNpbih0aGlzLmVsYXBzZWRUaW1lICogMTgpICogMC4yMiAqIE1hdGgubWluKDEsIHAuc3R1blRpbWVyKSk7XG4gICAgICB9XG5cbiAgICAgIHAucmVkR2xvdy52aXNpYmxlID0gZmxhc2g7XG4gICAgICBwLmJsdWVHbG93LnZpc2libGUgPSAhZmxhc2g7XG4gICAgICBwLnJlZEhhbG8udmlzaWJsZSA9IGZsYXNoO1xuICAgICAgcC5ibHVlSGFsby52aXNpYmxlID0gIWZsYXNoO1xuICAgICAgcC5iZWFjb24ucG9zaXRpb24ueSA9IDIuNzUgKyBNYXRoLnNpbih0aGlzLmVsYXBzZWRUaW1lICogNi4wKSAqIDAuMTI7XG4gICAgICBwLmJlYWNvbi5yb3RhdGlvbi55ID0gdGhpcy5lbGFwc2VkVGltZSAqIDQuMDtcbiAgICB9XG5cbiAgICAvLyBIZWxpY29wdGVyIGhvdmVyaW5nIGFoZWFkIG9mIHRoZSBwbGF5ZXJcbiAgICBpZiAodGhpcy5oZWxpR3JvdXApIHtcbiAgICAgIGNvbnN0IGhzID0gdGhpcy50cmFjay5zYW1wbGUodGhpcy5wUyArIDM0LCB0aGlzLnRtcFNhbXBsZSk7XG4gICAgICBjb25zdCBzd2F5ID0gTWF0aC5zaW4odGhpcy5lbGFwc2VkVGltZSAqIDEuMSkgKiA3LjU7XG4gICAgICB0aGlzLmhlbGlHcm91cC5wb3NpdGlvblxuICAgICAgICAuY29weShocy5wb3MpXG4gICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoaHMucmlnaHQsIHN3YXkpXG4gICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoaHMudXAsIDE3LjUgKyBNYXRoLnNpbih0aGlzLmVsYXBzZWRUaW1lICogMi4xKSAqIDEuMik7XG4gICAgICB0aGlzLnRtcE5lZ1JpZ2h0LmNvcHkoaHMucmlnaHQpLm5lZ2F0ZSgpO1xuICAgICAgdGhpcy50bXBCYXNpcy5tYWtlQmFzaXModGhpcy50bXBOZWdSaWdodCwgaHMudXAsIGhzLnRhbmdlbnQpO1xuICAgICAgdGhpcy5oZWxpR3JvdXAucXVhdGVybmlvbi5zZXRGcm9tUm90YXRpb25NYXRyaXgodGhpcy50bXBCYXNpcyk7XG4gICAgICB0aGlzLmhlbGlHcm91cC5yb3RhdGVYKDAuMTQpOyAvLyBTbGlnaHQgZm9yd2FyZCBwaXRjaFxuXG4gICAgICBpZiAodGhpcy5oZWxpTWFpblJvdG9yKSB0aGlzLmhlbGlNYWluUm90b3Iucm90YXRpb24ueSArPSBkdCAqIDI2O1xuICAgICAgaWYgKHRoaXMuaGVsaVRhaWxSb3RvcikgdGhpcy5oZWxpVGFpbFJvdG9yLnJvdGF0aW9uLnggKz0gZHQgKiAzMjtcbiAgICAgIGlmICh0aGlzLmhlbGlTcG90Q29uZSkge1xuICAgICAgICB0aGlzLmhlbGlTcG90Q29uZS5yb3RhdGlvbi56ID0gTWF0aC5zaW4odGhpcy5lbGFwc2VkVGltZSAqIDEuNikgKiAwLjI1O1xuICAgICAgfVxuICAgIH1cblxuICAgIC8vIEZsYXJlcyArIHB1bHNpbmcgd2FybmluZyByaW5nXG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCB0aGlzLmZsYXJlcy5sZW5ndGg7IGkrKykge1xuICAgICAgY29uc3QgZmwgPSB0aGlzLmZsYXJlc1tpXTtcbiAgICAgIGlmICghZmwuYWN0aXZlKSBjb250aW51ZTtcbiAgICAgIGNvbnN0IGZzID0gdGhpcy50cmFjay5zYW1wbGUoZmwucywgdGhpcy50bXBTYW1wbGUpO1xuICAgICAgZmwubWVzaC5wb3NpdGlvblxuICAgICAgICAuY29weShmcy5wb3MpXG4gICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoZnMucmlnaHQsIGZsLmxhdGVyYWwpXG4gICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoZnMudXAsIGZsLnkpO1xuICAgICAgY29uc3QgcHVsc2UgPSAwLjg4ICsgTWF0aC5zaW4odGhpcy5lbGFwc2VkVGltZSAqIDkuMCArIGkpICogMC4yMjtcbiAgICAgIGZsLnJpbmcuc2NhbGUuc2V0KHB1bHNlLCBwdWxzZSwgMSk7XG4gICAgfVxuXG4gICAgLy8gRmxhcmUgU21va2UgVHJhaWwgUHVmZnMgKHJpc2UsIGJyaWVmbHkgc3dlbGwsIHRoZW4gc2hyaW5rICYgZmFkZSBvdXQgc21vb3RobHkgdmlhIHNoYXJlZCBvcGFjaXR5IGJ1Y2tldHMpXG4gICAgZm9yIChjb25zdCBzbSBvZiB0aGlzLmZsYXJlU21va2UpIHtcbiAgICAgIGlmIChzbS5saWZlIDw9IDApIGNvbnRpbnVlO1xuICAgICAgc20ubGlmZSAtPSBkdDtcbiAgICAgIGlmIChzbS5saWZlIDw9IDApIHtcbiAgICAgICAgc20ubWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuICAgICAgY29uc3QgdCA9IDEgLSBzbS5saWZlIC8gc20ubWF4TGlmZTsgLy8gMCBhdCBzcGF3biAtPiAxIGF0IGRlYXRoXG4gICAgICBzbS5tZXNoLnBvc2l0aW9uLmFkZFNjYWxlZFZlY3RvcihzbS52ZWwsIGR0KTtcbiAgICAgIHNtLnZlbC54ICo9IE1hdGgubWF4KDAsIDEgLSBkdCAqIDEuNCk7XG4gICAgICBzbS52ZWwueiAqPSBNYXRoLm1heCgwLCAxIC0gZHQgKiAxLjQpO1xuICAgICAgc20udmVsLnkgPSBNYXRoLm1heCgwLjYsIHNtLnZlbC55IC0gZHQgKiAxLjEpO1xuICAgICAgLy8gU3dlbGwgcXVpY2tseSBpbiBmaXJzdCAyNSUgb2YgbGlmZSwgdGhlbiBncmFkdWFsbHkgc2hyaW5rIGF3YXlcbiAgICAgIGNvbnN0IGVudmVsb3BlID0gdCA8IDAuMjUgPyAwLjQgKyAodCAvIDAuMjUpICogMC43NSA6IDEuMTUgKiAoMSAtICgodCAtIDAuMjUpIC8gMC43NSkgKiAwLjc4KTtcbiAgICAgIHNtLm1lc2guc2NhbGUuc2V0U2NhbGFyKE1hdGgubWF4KDAuMTIsIGVudmVsb3BlICogc20uYmFzZVNjYWxlKSk7XG4gICAgICBjb25zdCBidWNrZXRzID0gdGhpcy5mbGFyZVNtb2tlTWF0c1tzbS50b25lXTtcbiAgICAgIGNvbnN0IGJ1Y2tldElkeCA9IE1hdGgubWF4KDAsIE1hdGgubWluKGJ1Y2tldHMubGVuZ3RoIC0gMSwgTWF0aC5mbG9vcigoMSAtIHQpICogKDEgLSB0KSAqIGJ1Y2tldHMubGVuZ3RoKSkpO1xuICAgICAgc20ubWVzaC5tYXRlcmlhbCA9IGJ1Y2tldHNbYnVja2V0SWR4XTtcbiAgICB9XG5cbiAgICAvLyBUdXJibyBQaWNrdXBzIHNwaW4sIGhvdmVyICYgcHVsc2UgYnJpZ2h0bHkgd2hlbiBhIHJpdmFsIGNyb3NzZXMgdGhlbSAoc3RheWluZyBhY3RpdmUgZm9yIHBsYXllcilcbiAgICBmb3IgKGNvbnN0IHBrIG9mIHRoaXMucGlja3Vwcykge1xuICAgICAgaWYgKCFway5hY3RpdmUpIGNvbnRpbnVlO1xuICAgICAgY29uc3QgcGtzID0gdGhpcy50cmFjay5zYW1wbGUocGsucywgdGhpcy50bXBTYW1wbGUpO1xuICAgICAgcGsubWVzaC5wb3NpdGlvblxuICAgICAgICAuY29weShwa3MucG9zKVxuICAgICAgICAuYWRkU2NhbGVkVmVjdG9yKHBrcy5yaWdodCwgcGsubGF0ZXJhbClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3Rvcihwa3MudXAsIDAuNDUgKyBNYXRoLnNpbih0aGlzLmVsYXBzZWRUaW1lICogMy41ICsgcGsuaWQpICogMC4yKTtcbiAgICAgIGlmIChway5wdWxzZVRpbWVyID4gMCkge1xuICAgICAgICBway5wdWxzZVRpbWVyID0gTWF0aC5tYXgoMCwgcGsucHVsc2VUaW1lciAtIGR0KTtcbiAgICAgICAgY29uc3QgcHVsc2VOb3JtID0gTWF0aC5zaW4oKHBrLnB1bHNlVGltZXIgLyAwLjQyKSAqIE1hdGguUEkpO1xuICAgICAgICBway5tZXNoLnNjYWxlLnNldFNjYWxhcigxLjAgKyBwdWxzZU5vcm0gKiAwLjQyKTtcbiAgICAgICAgcGsubWVzaC5yb3RhdGlvbi55ID0gdGhpcy5lbGFwc2VkVGltZSAqIDIuNCArIHBrLmlkICsgcHVsc2VOb3JtICogMi4yO1xuICAgICAgICBpZiAocGsucHVsc2VIYWxvKSB7XG4gICAgICAgICAgcGsucHVsc2VIYWxvLnZpc2libGUgPSBway5wdWxzZVRpbWVyID4gMDtcbiAgICAgICAgICBway5wdWxzZUhhbG8uc2NhbGUuc2V0U2NhbGFyKDEuMCArIHB1bHNlTm9ybSAqIDAuNTUpO1xuICAgICAgICB9XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBway5tZXNoLnNjYWxlLnNldFNjYWxhcigxLjApO1xuICAgICAgICBway5tZXNoLnJvdGF0aW9uLnkgPSB0aGlzLmVsYXBzZWRUaW1lICogMi40ICsgcGsuaWQ7XG4gICAgICAgIGlmIChway5wdWxzZUhhbG8gJiYgcGsucHVsc2VIYWxvLnZpc2libGUpIHtcbiAgICAgICAgICBway5wdWxzZUhhbG8udmlzaWJsZSA9IGZhbHNlO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gU3BhcmtzICh0YXBlciBzbW9vdGhseSBhcyB0aGV5IGZhZGUgb3V0KVxuICAgIGZvciAoY29uc3Qgc3Agb2YgdGhpcy5zcGFya3MpIHtcbiAgICAgIGlmIChzcC5saWZlIDw9IDApIGNvbnRpbnVlO1xuICAgICAgc3AubGlmZSAtPSBkdDtcbiAgICAgIGlmIChzcC5saWZlIDw9IDApIHtcbiAgICAgICAgc3AubWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuICAgICAgc3AudmVsLnkgLT0gMTQgKiBkdDtcbiAgICAgIHNwLm1lc2gucG9zaXRpb24uYWRkU2NhbGVkVmVjdG9yKHNwLnZlbCwgZHQpO1xuICAgICAgY29uc3QgZnJhYyA9IE1hdGgubWF4KDAuMTgsIHNwLmxpZmUgLyBzcC5tYXhMaWZlKTtcbiAgICAgIHNwLm1lc2guc2NhbGUuc2V0KGZyYWMsIGZyYWMsIGZyYWMgKiAxLjI1KTtcbiAgICB9XG5cbiAgICAvLyBFbmVyZ3kgcGFydGljbGVzIChyaXZhbCBwaWNrdXAgcHVsc2VzICYgcml2YWwgbml0cm8gdHJhaWxzKVxuICAgIGZvciAoY29uc3QgZXAgb2YgdGhpcy5lbmVyZ3lQYXJ0aWNsZXMpIHtcbiAgICAgIGlmIChlcC5saWZlIDw9IDApIGNvbnRpbnVlO1xuICAgICAgZXAubGlmZSAtPSBkdDtcbiAgICAgIGlmIChlcC5saWZlIDw9IDApIHtcbiAgICAgICAgZXAubWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuICAgICAgZXAudmVsLnkgLT0gNi41ICogZHQ7XG4gICAgICBlcC5tZXNoLnBvc2l0aW9uLmFkZFNjYWxlZFZlY3RvcihlcC52ZWwsIGR0KTtcbiAgICAgIGNvbnN0IGZyYWMgPSBlcC5saWZlIC8gZXAubWF4TGlmZTtcbiAgICAgIGVwLm1lc2guc2NhbGUuc2V0U2NhbGFyKE1hdGgubWF4KDAuMTUsIGZyYWMgKiAxLjE1KSk7XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBnZXRDYW1lcmFQcmVzZXRQYXJhbXMoKToge1xuICAgIGJhY2s6IG51bWJlcjtcbiAgICBoZWlnaHQ6IG51bWJlcjtcbiAgICBsb29rQWhlYWQ6IG51bWJlcjtcbiAgICBsb29rVXA6IG51bWJlcjtcbiAgICBiYXNlRm92OiBudW1iZXI7XG4gIH0ge1xuICAgIGlmICh0aGlzLmNhbWVyYU1vZGUgPT09ICdkaXN0YW50ZScpIHtcbiAgICAgIHJldHVybiB7IGJhY2s6IDguNiwgaGVpZ2h0OiAzLjksIGxvb2tBaGVhZDogMjQsIGxvb2tVcDogMC45LCBiYXNlRm92OiA2OCB9O1xuICAgIH1cbiAgICBpZiAodGhpcy5jYW1lcmFNb2RlID09PSAnYmFpeGEnKSB7XG4gICAgICByZXR1cm4geyBiYWNrOiA0LjMsIGhlaWdodDogMS40NSwgbG9va0FoZWFkOiAyMCwgbG9va1VwOiAxLjA1LCBiYXNlRm92OiA3MiB9O1xuICAgIH1cbiAgICByZXR1cm4geyBiYWNrOiA1LjgsIGhlaWdodDogMi40NSwgbG9va0FoZWFkOiAxOCwgbG9va1VwOiAxLjA1LCBiYXNlRm92OiA2NCB9O1xuICB9XG5cbiAgcHJpdmF0ZSBzbmFwQ2hhc2VDYW1lcmEoKTogdm9pZCB7XG4gICAgY29uc3QgcHMgPSB0aGlzLnRyYWNrLnNhbXBsZSh0aGlzLnBTLCB0aGlzLnRtcFNhbXBsZSk7XG4gICAgY29uc3QgY2FtID0gdGhpcy5nZXRDYW1lcmFQcmVzZXRQYXJhbXMoKTtcbiAgICB0aGlzLmNhbWVyYS5mb3YgPSBjYW0uYmFzZUZvdjtcbiAgICB0aGlzLmNhbWVyYS51cGRhdGVQcm9qZWN0aW9uTWF0cml4KCk7XG4gICAgdGhpcy5jdXJyZW50Q2FtUG9zXG4gICAgICAuY29weSh0aGlzLnBsYXllclJvb3QucG9zaXRpb24pXG4gICAgICAuYWRkU2NhbGVkVmVjdG9yKHBzLnRhbmdlbnQsIC1jYW0uYmFjaylcbiAgICAgIC5hZGRTY2FsZWRWZWN0b3IocHMudXAsIGNhbS5oZWlnaHQpO1xuICAgIHRoaXMuY3VycmVudENhbUxvb2tcbiAgICAgIC5jb3B5KHRoaXMucGxheWVyUm9vdC5wb3NpdGlvbilcbiAgICAgIC5hZGRTY2FsZWRWZWN0b3IocHMudGFuZ2VudCwgY2FtLmxvb2tBaGVhZClcbiAgICAgIC5hZGRTY2FsZWRWZWN0b3IocHMudXAsIGNhbS5sb29rVXApO1xuICAgIHRoaXMuY2FtZXJhLnBvc2l0aW9uLmNvcHkodGhpcy5jdXJyZW50Q2FtUG9zKTtcbiAgICB0aGlzLmNhbWVyYS5sb29rQXQodGhpcy5jdXJyZW50Q2FtTG9vayk7XG4gIH1cblxuICBwcml2YXRlIHVwZGF0ZUNoYXNlQ2FtZXJhKGR0OiBudW1iZXIpOiB2b2lkIHtcbiAgICBjb25zdCBwcyA9IHRoaXMudHJhY2suc2FtcGxlKHRoaXMucFMsIHRoaXMudG1wU2FtcGxlKTtcbiAgICBjb25zdCBzcGVlZFJhdGlvID0gTWF0aC5taW4oMSwgdGhpcy5wU3BlZWQgLyA3Nik7XG4gICAgY29uc3QgY2FtID0gdGhpcy5nZXRDYW1lcmFQcmVzZXRQYXJhbXMoKTtcblxuICAgIC8vIER5bmFtaWMgRk9WIHdpZGVucyBzbW9vdGhseSBkdXJpbmcgTklUUk8gKCsxMFx1MDBCMCkgLyBTVVBFUiBOSVRSTyAoKzE2XHUwMEIwKSBhbmQgZWFzZXMgYmFjayB0byBiYXNlIEZPVlxuICAgIGNvbnN0IG5pdHJvRm92ID0gdGhpcy5wTml0cm9Nb2RlID09PSAnYmx1ZScgPyAxNiA6IHRoaXMucE5pdHJvTW9kZSA9PT0gJ3JlZCcgPyAxMCA6IDA7XG4gICAgY29uc3QgdGFyZ2V0Rm92ID0gY2FtLmJhc2VGb3YgKyBzcGVlZFJhdGlvICogMTIgKyBuaXRyb0ZvdjtcbiAgICBjb25zdCBmb3ZMZXJwUmF0ZSA9IHRhcmdldEZvdiA+IHRoaXMuY2FtZXJhLmZvdiA/IDcuNSA6IDQuNTtcbiAgICBjb25zdCBwcmV2Rm92ID0gdGhpcy5jYW1lcmEuZm92O1xuICAgIHRoaXMuY2FtZXJhLmZvdiArPSAodGFyZ2V0Rm92IC0gdGhpcy5jYW1lcmEuZm92KSAqIE1hdGgubWluKDEsIGR0ICogZm92TGVycFJhdGUpO1xuICAgIGlmIChNYXRoLmFicyh0aGlzLmNhbWVyYS5mb3YgLSBwcmV2Rm92KSA+IDAuMDA1KSB7XG4gICAgICB0aGlzLmNhbWVyYS51cGRhdGVQcm9qZWN0aW9uTWF0cml4KCk7XG4gICAgfVxuXG4gICAgY29uc3Qgbml0cm9CYWNrID0gdGhpcy5wTml0cm9Nb2RlID09PSAnYmx1ZScgPyAxLjI1IDogdGhpcy5wTml0cm9Nb2RlID09PSAncmVkJyA/IDAuNzUgOiAwO1xuICAgIGNvbnN0IGJhY2tEaXN0ID0gY2FtLmJhY2sgKyBzcGVlZFJhdGlvICogMS4xICsgbml0cm9CYWNrO1xuICAgIGNvbnN0IGhlaWdodE9mZiA9IGNhbS5oZWlnaHQgKyAodGhpcy5wQWlyYm9ybmUgPyAwLjU1IDogMCk7XG5cbiAgICB0aGlzLnRtcENhbVBvc1xuICAgICAgLmNvcHkodGhpcy5wbGF5ZXJSb290LnBvc2l0aW9uKVxuICAgICAgLmFkZFNjYWxlZFZlY3Rvcihwcy50YW5nZW50LCAtYmFja0Rpc3QpXG4gICAgICAuYWRkU2NhbGVkVmVjdG9yKHBzLnVwLCBoZWlnaHRPZmYpXG4gICAgICAuYWRkU2NhbGVkVmVjdG9yKHBzLnJpZ2h0LCAtdGhpcy5wTGVhbiAqIDAuODUpO1xuXG4gICAgdGhpcy50bXBDYW1Mb29rXG4gICAgICAuY29weSh0aGlzLnBsYXllclJvb3QucG9zaXRpb24pXG4gICAgICAuYWRkU2NhbGVkVmVjdG9yKHBzLnRhbmdlbnQsIGNhbS5sb29rQWhlYWQpXG4gICAgICAuYWRkU2NhbGVkVmVjdG9yKHBzLnVwLCBjYW0ubG9va1VwKTtcblxuICAgIGNvbnN0IHNtb290aCA9IE1hdGgubWluKDEsIGR0ICogMTEpO1xuICAgIHRoaXMuY3VycmVudENhbVBvcy5sZXJwKHRoaXMudG1wQ2FtUG9zLCBzbW9vdGgpO1xuICAgIHRoaXMuY3VycmVudENhbUxvb2subGVycCh0aGlzLnRtcENhbUxvb2ssIHNtb290aCk7XG5cbiAgICBpZiAodGhpcy5wU2hha2UgPiAwLjAxKSB7XG4gICAgICBjb25zdCBtYWcgPSB0aGlzLnBTaGFrZSAqIDAuMjg7XG4gICAgICB0aGlzLmNhbWVyYS5wb3NpdGlvbi5zZXQoXG4gICAgICAgIHRoaXMuY3VycmVudENhbVBvcy54ICsgKE1hdGgucmFuZG9tKCkgLSAwLjUpICogbWFnLFxuICAgICAgICB0aGlzLmN1cnJlbnRDYW1Qb3MueSArIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIG1hZyxcbiAgICAgICAgdGhpcy5jdXJyZW50Q2FtUG9zLnogKyAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiBtYWdcbiAgICAgICk7XG4gICAgfSBlbHNlIHtcbiAgICAgIHRoaXMuY2FtZXJhLnBvc2l0aW9uLmNvcHkodGhpcy5jdXJyZW50Q2FtUG9zKTtcbiAgICB9XG4gICAgdGhpcy5jYW1lcmEubG9va0F0KHRoaXMuY3VycmVudENhbUxvb2spO1xuICB9XG5cbiAgcHJpdmF0ZSB1cGRhdGVUaXRsZUNhbWVyYSh0OiBudW1iZXIpOiB2b2lkIHtcbiAgICAvLyBDaW5lbWF0aWMgc3Vuc2V0IG9yYml0IGFyb3VuZCBoZXJvIG1vdG9yY3ljbGUgb24gdGhlIHdpZGVyIGNvYXN0YWwgYm91bGV2YXJkXG4gICAgY29uc3QgYW5nID0gdCAqIDAuMjggKyAyLjM1O1xuICAgIGNvbnN0IHJhZCA9IDUuMjtcbiAgICBjb25zdCB0YXJnZXQgPSB0aGlzLnBsYXllclJvb3QucG9zaXRpb247XG4gICAgdGhpcy5jYW1lcmEuZm92ID0gNTY7XG4gICAgdGhpcy5jYW1lcmEudXBkYXRlUHJvamVjdGlvbk1hdHJpeCgpO1xuICAgIHRoaXMuY2FtZXJhLnBvc2l0aW9uLnNldChcbiAgICAgIHRhcmdldC54ICsgTWF0aC5zaW4oYW5nKSAqIHJhZCxcbiAgICAgIHRhcmdldC55ICsgMS43NSArIE1hdGguc2luKHQgKiAwLjUpICogMC4yMixcbiAgICAgIHRhcmdldC56ICsgTWF0aC5jb3MoYW5nKSAqIHJhZFxuICAgICk7XG4gICAgdGhpcy5jYW1lcmEubG9va0F0KHRhcmdldC54LCB0YXJnZXQueSArIDAuOSwgdGFyZ2V0LnogKyAxLjIpO1xuICB9XG5cbiAgcHVibGljIGdldFNuYXBzaG90KCk6IEdhbWVTbmFwc2hvdCB7XG4gICAgY29uc3QgdG90YWxEaXN0ID0gdGhpcy50cmFjay50b3RhbExlbmd0aCAqIFRPVEFMX0xBUFM7XG4gICAgY29uc3QgcHJvZ3Jlc3NQY3QgPSBNYXRoLm1heCgwLCBNYXRoLm1pbigxMDAsIE1hdGgucm91bmQoKHRoaXMucFMgLyB0b3RhbERpc3QpICogMTAwKSkpO1xuICAgIGNvbnN0IGxhcCA9IE1hdGgubWluKFRPVEFMX0xBUFMsIE1hdGguZmxvb3IodGhpcy5wUyAvIHRoaXMudHJhY2sudG90YWxMZW5ndGgpICsgMSk7XG5cbiAgICBsZXQgYWN0aXZlUG9saWNlQ291bnQgPSAwO1xuICAgIGxldCBwb2xpY2VBY3RpdmUgPSBmYWxzZTtcbiAgICBmb3IgKGNvbnN0IHAgb2YgdGhpcy5wb2xpY2UpIHtcbiAgICAgIGlmICghcC5hY3RpdmUpIGNvbnRpbnVlO1xuICAgICAgYWN0aXZlUG9saWNlQ291bnQrKztcbiAgICAgIGlmIChNYXRoLmFicyhwLnMgLSB0aGlzLnBTKSA8IDExMCkge1xuICAgICAgICBwb2xpY2VBY3RpdmUgPSB0cnVlO1xuICAgICAgfVxuICAgIH1cblxuICAgIHJldHVybiB7XG4gICAgICBzY3JlZW46IHRoaXMuc2NyZWVuLFxuICAgICAgc2NvcmU6IHRoaXMucFNjb3JlLFxuICAgICAgbGl2ZXM6IDEsXG4gICAgICBwb3NpdGlvbjogdGhpcy5wUG9zLFxuICAgICAgdG90YWxSYWNlcnM6IDEgKyB0aGlzLnJpdmFscy5sZW5ndGgsXG4gICAgICBsYXAsXG4gICAgICB0b3RhbExhcHM6IFRPVEFMX0xBUFMsXG4gICAgICBwcm9ncmVzc1BjdCxcbiAgICAgIHNwZWVkS21oOiBNYXRoLnJvdW5kKHRoaXMucFNwZWVkICogMy42KSxcbiAgICAgIHR1cmJvOiBNYXRoLnJvdW5kKHRoaXMucFR1cmJvKSxcbiAgICAgIHR1cmJvQWN0aXZlOiB0aGlzLnBUdXJib0FjdGl2ZSxcbiAgICAgIG5pdHJvTW9kZTogdGhpcy5wTml0cm9Nb2RlLFxuICAgICAgd2FudGVkOiBNYXRoLnJvdW5kKHRoaXMucFdhbnRlZCksXG4gICAgICB3YW50ZWRMZXZlbDogdGhpcy5nZXRXYW50ZWRMZXZlbCgpLFxuICAgICAgYWN0aXZlUG9saWNlQ291bnQsXG4gICAgICBhaXJib3JuZTogdGhpcy5wQWlyYm9ybmUsXG4gICAgICBwb2xpY2VBY3RpdmUsXG4gICAgICBtdXNpY0dlbnJlOiB0aGlzLmF1ZGlvLmdldEdlbnJlKCksXG4gICAgICBjYW1lcmFNb2RlOiB0aGlzLmNhbWVyYU1vZGUsXG4gICAgICBtb2JpbGVDb250cm9sTW9kZTogdGhpcy5pbnB1dC5nZXRNb2JpbGVDb250cm9sTW9kZSgpLFxuICAgICAgcmlkZXJJZDogdGhpcy5yaWRlcklkLFxuICAgICAgYmlrZUlkOiB0aGlzLmJpa2VJZCxcbiAgICAgIHJhY2VUaW1lOiB0aGlzLnBSYWNlVGltZSxcbiAgICAgIGNvdW50ZG93bjogTWF0aC5jZWlsKE1hdGgubWF4KDAsIHRoaXMuY291bnRkb3duVGltZXIpKSxcbiAgICAgIHRvcFNwZWVkS21oOiB0aGlzLnBUb3BTcGVlZEttaCxcbiAgICAgIG5lYXJNaXNzZXM6IHRoaXMucE5lYXJNaXNzZXMsXG4gICAgICBwbGF5ZXI6IHtcbiAgICAgICAgczogdGhpcy5wUyxcbiAgICAgICAgbGF0ZXJhbDogdGhpcy5wTGF0ZXJhbCxcbiAgICAgICAgaGVpZ2h0OiB0aGlzLnBIZWlnaHQsXG4gICAgICAgIHNwZWVkOiB0aGlzLnBTcGVlZCxcbiAgICAgICAgbGVhbjogdGhpcy5wTGVhbixcbiAgICAgICAgcGl0Y2g6IHRoaXMucEFpclBpdGNoLFxuICAgICAgfSxcbiAgICAgIHJpdmFsczogdGhpcy5yaXZhbHMubWFwKChyKSA9PiAoe1xuICAgICAgICBpZDogci5jaGFyYWN0ZXIuaWQsXG4gICAgICAgIG5hbWU6IHIuY2hhcmFjdGVyLm5hbWUsXG4gICAgICAgIGFyY2hldHlwZTogci5jaGFyYWN0ZXIuYXJjaGV0eXBlLFxuICAgICAgICBzOiBNYXRoLnJvdW5kKHIucyAqIDEwKSAvIDEwLFxuICAgICAgICBsYXRlcmFsOiBNYXRoLnJvdW5kKHIubGF0ZXJhbCAqIDEwMCkgLyAxMDAsXG4gICAgICAgIGhlaWdodDogTWF0aC5yb3VuZChyLmhlaWdodCAqIDEwMCkgLyAxMDAsXG4gICAgICAgIGFpcmJvcm5lOiByLmFpcmJvcm5lLFxuICAgICAgICBzcGVlZDogTWF0aC5yb3VuZChyLnNwZWVkICogMTAwKSAvIDEwMCxcbiAgICAgICAgbml0cm86IE1hdGgucm91bmQoci5uaXRybyksXG4gICAgICAgIHR1cmJvQWN0aXZlOiByLnR1cmJvQWN0aXZlLFxuICAgICAgICBuaXRyb01vZGU6IHIubml0cm9Nb2RlLFxuICAgICAgICBzZWVraW5nVGFyZ2V0OiByLnNlZWtpbmdUYXJnZXQsXG4gICAgICAgIG9uY29taW5nOiByLm9uY29taW5nLFxuICAgICAgICBydWJiZXJCYW5kTXVsdDogTWF0aC5yb3VuZChyLnJ1YmJlckJhbmRNdWx0ICogMTAwMCkgLyAxMDAwLFxuICAgICAgICBwcmVmZXJyZWRMYW5lT2Zmc2V0OiByLmNoYXJhY3Rlci5wcmVmZXJyZWRMYW5lT2Zmc2V0LFxuICAgICAgfSkpLFxuICAgIH07XG4gIH1cblxuICBwdWJsaWMgZGlzcG9zZSgpOiB2b2lkIHtcbiAgICB0aGlzLmRpc3Bvc2VkID0gdHJ1ZTtcbiAgICBjYW5jZWxBbmltYXRpb25GcmFtZSh0aGlzLnJhZklkKTtcbiAgICB3aW5kb3cucmVtb3ZlRXZlbnRMaXN0ZW5lcigncmVzaXplJywgdGhpcy5vblJlc2l6ZUJvdW5kKTtcbiAgICB0aGlzLmNhbnZhcy5yZW1vdmVFdmVudExpc3RlbmVyKCd3ZWJnbGNvbnRleHRsb3N0JywgdGhpcy5vbkNvbnRleHRMb3N0Qm91bmQpO1xuICAgIHRoaXMuaW5wdXQuZGlzcG9zZSgpO1xuICAgIHRoaXMuYXVkaW8uZGlzcG9zZSgpO1xuICAgIHRoaXMucmVuZGVyZXIuZGlzcG9zZSgpO1xuICB9XG59XG4iLCAiaW1wb3J0ICogYXMgVEhSRUUgZnJvbSAndGhyZWUnO1xuaW1wb3J0IHR5cGUgeyBSYW1wRGVmLCBUcmFja1NhbXBsZSB9IGZyb20gJy4vdHlwZXMnO1xuXG5leHBvcnQgY29uc3QgUk9BRF9IQUxGX1dJRFRIID0gMTcuMjsgLy8gMzQuNG0gd2lkZSA0LWxhbmUgZGl2aWRlZCBjb2FzdGFsIGJvdWxldmFyZCAoc3VidGx5IHdpZGVuZWQpXG5leHBvcnQgY29uc3QgTUVESUFOX0hBTEZfV0lEVEggPSAxLjI7IC8vIDIuNG0gcmFpc2VkIGNlbnRyYWwgbWVkaWFuIChjYW50ZWlybyBjZW50cmFsKVxuZXhwb3J0IGNvbnN0IFNJREVXQUxLX1dJRFRIID0gNS40OyAvLyA1LjRtIHJpZGVhYmxlIGJlYWNoZnJvbnQgJiBjaXR5IHByb21lbmFkZSAoY2FsXHUwMEU3YWRhKVxuZXhwb3J0IGNvbnN0IENBUlJJQUdFV0FZX0NFTlRFUiA9IChST0FEX0hBTEZfV0lEVEggKyBNRURJQU5fSEFMRl9XSURUSCkgKiAwLjU7IC8vIDkuMm1cbmV4cG9ydCBjb25zdCBTVEFSVF9HQU5UUllfUyA9IDQ4OyAvLyBPdmVyaGVhZCBKVU5JT1JTIE1PVE8gUkFDSU5HIGdhbnRyeSBqdXN0IGFoZWFkIG9mIHRoZSBzdGFydGluZyBncmlkXG5leHBvcnQgY29uc3QgU1VOU0VUX0ZPR19DT0xPUiA9IDB4ZDg2MjQ4OyAvLyBIYXJtb25pemVkIHdhcm0gc3Vuc2V0IGNvcmFsLWFtYmVyIGhvcml6b24gZm9nXG5leHBvcnQgY29uc3QgU1VOU0VUX0ZPR19ERU5TSVRZID0gMC4wMDIxO1xuXG5leHBvcnQgY2xhc3MgVHJhY2tTeXN0ZW0ge1xuICBwdWJsaWMgcmVhZG9ubHkgY3VydmU6IFRIUkVFLkNhdG11bGxSb21DdXJ2ZTM7XG4gIHB1YmxpYyByZWFkb25seSB0b3RhbExlbmd0aDogbnVtYmVyO1xuICBwdWJsaWMgcmVhZG9ubHkgcmFtcHM6IFJhbXBEZWZbXSA9IFtdO1xuICBwdWJsaWMgcmVhZG9ubHkgd29ybGRHcm91cCA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuXG4gIHByaXZhdGUgcmVhZG9ubHkgc2FtcGxlc0NvdW50ID0gMTIwMDtcbiAgcHJpdmF0ZSByZWFkb25seSBzYW1wbGVzOiBUcmFja1NhbXBsZVtdID0gW107XG4gIHByaXZhdGUgb2NlYW5NZXNoOiBUSFJFRS5NZXNoIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgb2NlYW5NYXQ6IFRIUkVFLlNoYWRlck1hdGVyaWFsIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgcmVhZG9ubHkgbWVkaWFuR2FwczogQXJyYXk8eyBzdGFydDogbnVtYmVyOyBlbmQ6IG51bWJlciB9PiA9IFtdO1xuICBwcml2YXRlIHN0YXJ0TGlnaHRNYXRzOiBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbFtdID0gW107XG5cbiAgY29uc3RydWN0b3IoKSB7XG4gICAgLy8gU3dlZXBpbmcgY2xvc2VkIGNvYXN0YWwgc3Vuc2V0IGNpcmN1aXQgKH4yLDM1MG0gbG9vcCkgd2l0aCBzdWJ0bGUgcm9sbGluZyBoaWxscyAoc3ViaWRhcyBlIGRlc2NpZGFzKTpcbiAgICAvLyBPY2VhbmZyb250IHBhbG0gYm91bGV2YXJkIC0+IGdlbnRsZSBjb2FzdGFsIHJpc2UgLT4gc3dlZXBpbmcgc2NlbmljIG92ZXJwYXNzIC0+XG4gICAgLy8gcm9sbGluZyBkb3dudG93biBhdmVudWUgLT4gc3Vuc2V0IGJlYWNoIHVuZHVsYXRpb25zIC0+IHJldHVybiB0byBzdGFydCBzdHJhaWdodFxuICAgIGNvbnN0IHB0cyA9IFtcbiAgICAgIG5ldyBUSFJFRS5WZWN0b3IzKDAsIDAuNSwgMCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMygwLCAyLjIsIDE2MCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMygyNCwgMC45LCAzMjApLFxuICAgICAgbmV3IFRIUkVFLlZlY3RvcjMoMTEwLCA1LjQsIDQ2MCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMygyNTAsIDkuMiwgNTMwKSxcbiAgICAgIG5ldyBUSFJFRS5WZWN0b3IzKDQxMCwgNC44LCA1MTApLFxuICAgICAgbmV3IFRIUkVFLlZlY3RvcjMoNTMwLCAxLjQsIDQxMCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMyg1ODAsIDQuNiwgMjQwKSxcbiAgICAgIG5ldyBUSFJFRS5WZWN0b3IzKDU1MCwgMS4xLCA2MCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMyg0ODAsIDMuOCwgLTExMCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMygzNjAsIDguNiwgLTI0MCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMygyMDAsIDQuMiwgLTMxMCksXG4gICAgICBuZXcgVEhSRUUuVmVjdG9yMyg2NSwgNi4wLCAtMjYwKSxcbiAgICAgIG5ldyBUSFJFRS5WZWN0b3IzKC0xNSwgMS42LCAtMTM1KSxcbiAgICBdO1xuXG4gICAgdGhpcy5jdXJ2ZSA9IG5ldyBUSFJFRS5DYXRtdWxsUm9tQ3VydmUzKHB0cywgdHJ1ZSwgJ2NhdG11bGxyb20nLCAwLjQ1KTtcbiAgICB0aGlzLnRvdGFsTGVuZ3RoID0gdGhpcy5jdXJ2ZS5nZXRMZW5ndGgoKTtcblxuICAgIHRoaXMucHJlY29tcHV0ZVNhbXBsZXMoKTtcbiAgICB0aGlzLmRlZmluZU1lZGlhbkdhcHMoKTtcbiAgICB0aGlzLmRlZmluZVJhbXBzKCk7XG4gIH1cblxuICBwcml2YXRlIHByZWNvbXB1dGVTYW1wbGVzKCk6IHZvaWQge1xuICAgIGNvbnN0IHdvcmxkVXAgPSBuZXcgVEhSRUUuVmVjdG9yMygwLCAxLCAwKTtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IHRoaXMuc2FtcGxlc0NvdW50OyBpKyspIHtcbiAgICAgIGNvbnN0IHUgPSBpIC8gdGhpcy5zYW1wbGVzQ291bnQ7XG4gICAgICBjb25zdCBwb3MgPSB0aGlzLmN1cnZlLmdldFBvaW50QXQodSk7XG4gICAgICBjb25zdCB0YW5nZW50ID0gdGhpcy5jdXJ2ZS5nZXRUYW5nZW50QXQodSkubm9ybWFsaXplKCk7XG4gICAgICBjb25zdCByaWdodCA9IG5ldyBUSFJFRS5WZWN0b3IzKCkuY3Jvc3NWZWN0b3JzKHRhbmdlbnQsIHdvcmxkVXApLm5vcm1hbGl6ZSgpO1xuICAgICAgY29uc3QgdXAgPSBuZXcgVEhSRUUuVmVjdG9yMygpLmNyb3NzVmVjdG9ycyhyaWdodCwgdGFuZ2VudCkubm9ybWFsaXplKCk7XG5cbiAgICAgIGNvbnN0IHVOZXh0ID0gKGkgKyAxKSAvIHRoaXMuc2FtcGxlc0NvdW50O1xuICAgICAgY29uc3QgdE5leHQgPSB0aGlzLmN1cnZlLmdldFRhbmdlbnRBdCh1TmV4dCAlIDEpLm5vcm1hbGl6ZSgpO1xuICAgICAgY29uc3QgZFRhbmdlbnQgPSB0TmV4dC5jbG9uZSgpLnN1Yih0YW5nZW50KTtcbiAgICAgIGNvbnN0IGRzID0gdGhpcy50b3RhbExlbmd0aCAvIHRoaXMuc2FtcGxlc0NvdW50O1xuICAgICAgY29uc3QgY3VydmF0dXJlID0gZFRhbmdlbnQuZG90KHJpZ2h0KSAvIGRzO1xuICAgICAgY29uc3Qgc2xvcGVBbmdsZSA9IE1hdGguYXNpbihNYXRoLm1heCgtMC44LCBNYXRoLm1pbigwLjgsIHRhbmdlbnQueSkpKTtcblxuICAgICAgdGhpcy5zYW1wbGVzLnB1c2goeyBwb3MsIHRhbmdlbnQsIHJpZ2h0LCB1cCwgY3VydmF0dXJlLCBzbG9wZUFuZ2xlIH0pO1xuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgZGVmaW5lTWVkaWFuR2FwcygpOiB2b2lkIHtcbiAgICAvLyBGcmVxdWVudCwgZ2VuZXJvdXMgY3Jvc3Npbmcgb3BlbmluZ3MgKDEyIHBlciBsYXAsIDQ4bSB3aWRlIGVhY2gpIHNvIHJpZGVycyBjYW4gZnJlZWx5IHN3aXRjaCBiZXR3ZWVuIGRpcmVjdGlvbnNcbiAgICBjb25zdCBnYXBDZW50ZXJzID0gWzAuMDYsIDAuMTQsIDAuMjIsIDAuMzAsIDAuMzgsIDAuNDYsIDAuNTQsIDAuNjIsIDAuNzAsIDAuNzgsIDAuODYsIDAuOTRdO1xuICAgIGNvbnN0IGhhbGZHYXAgPSAyNDsgLy8gNDhtIHdpZGUgb3BlbmluZ1xuICAgIGZvciAoY29uc3QgZnJhYyBvZiBnYXBDZW50ZXJzKSB7XG4gICAgICBjb25zdCBjID0gZnJhYyAqIHRoaXMudG90YWxMZW5ndGg7XG4gICAgICB0aGlzLm1lZGlhbkdhcHMucHVzaCh7IHN0YXJ0OiBjIC0gaGFsZkdhcCwgZW5kOiBjICsgaGFsZkdhcCB9KTtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgaXNNZWRpYW5HYXAoczogbnVtYmVyKTogYm9vbGVhbiB7XG4gICAgY29uc3QgdyA9IHRoaXMud3JhcFMocyk7XG4gICAgZm9yIChjb25zdCBnIG9mIHRoaXMubWVkaWFuR2Fwcykge1xuICAgICAgaWYgKHcgPj0gZy5zdGFydCAmJiB3IDw9IGcuZW5kKSByZXR1cm4gdHJ1ZTtcbiAgICB9XG4gICAgcmV0dXJuIGZhbHNlO1xuICB9XG5cbiAgcHJpdmF0ZSBkZWZpbmVSYW1wcygpOiB2b2lkIHtcbiAgICAvLyAyIGljb25pYyBzZW1pLXRydWNrIHN0dW50IHJhbXBzIHBlciBsYXAgY2VudGVyZWQgb24gdGhlIHdpZGVyIHJpZ2h0IGNhcnJpYWdld2F5XG4gICAgY29uc3QgcGxhY2VtZW50czogQXJyYXk8eyBmcmFjOiBudW1iZXI7IGxhdGVyYWw6IG51bWJlciB9PiA9IFtcbiAgICAgIHsgZnJhYzogMC4yMCwgbGF0ZXJhbDogQ0FSUklBR0VXQVlfQ0VOVEVSIH0sXG4gICAgICB7IGZyYWM6IDAuNjcsIGxhdGVyYWw6IENBUlJJQUdFV0FZX0NFTlRFUiB9LFxuICAgIF07XG4gICAgZm9yIChjb25zdCBwIG9mIHBsYWNlbWVudHMpIHtcbiAgICAgIHRoaXMucmFtcHMucHVzaCh7XG4gICAgICAgIHM6IHAuZnJhYyAqIHRoaXMudG90YWxMZW5ndGgsXG4gICAgICAgIGxhdGVyYWw6IHAubGF0ZXJhbCxcbiAgICAgICAgd2lkdGg6IDMuOCxcbiAgICAgICAgbGVuZ3RoOiAxNC4yLFxuICAgICAgICBoZWlnaHQ6IDMuMDUsXG4gICAgICB9KTtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgd3JhcFMoczogbnVtYmVyKTogbnVtYmVyIHtcbiAgICBsZXQgdyA9IHMgJSB0aGlzLnRvdGFsTGVuZ3RoO1xuICAgIGlmICh3IDwgMCkgdyArPSB0aGlzLnRvdGFsTGVuZ3RoO1xuICAgIHJldHVybiB3O1xuICB9XG5cbiAgcHVibGljIHNhbXBsZShzOiBudW1iZXIsIG91dD86IFRyYWNrU2FtcGxlKTogVHJhY2tTYW1wbGUge1xuICAgIGNvbnN0IHdyYXBwZWQgPSB0aGlzLndyYXBTKHMpO1xuICAgIGNvbnN0IGYgPSAod3JhcHBlZCAvIHRoaXMudG90YWxMZW5ndGgpICogdGhpcy5zYW1wbGVzQ291bnQ7XG4gICAgY29uc3QgaTAgPSBNYXRoLmZsb29yKGYpICUgdGhpcy5zYW1wbGVzQ291bnQ7XG4gICAgY29uc3QgaTEgPSAoaTAgKyAxKSAlIHRoaXMuc2FtcGxlc0NvdW50O1xuICAgIGNvbnN0IGFscGhhID0gZiAtIE1hdGguZmxvb3IoZik7XG5cbiAgICBjb25zdCBhID0gdGhpcy5zYW1wbGVzW2kwXTtcbiAgICBjb25zdCBiID0gdGhpcy5zYW1wbGVzW2kxXTtcblxuICAgIGNvbnN0IHJlczogVHJhY2tTYW1wbGUgPSBvdXQgPz8ge1xuICAgICAgcG9zOiBuZXcgVEhSRUUuVmVjdG9yMygpLFxuICAgICAgdGFuZ2VudDogbmV3IFRIUkVFLlZlY3RvcjMoKSxcbiAgICAgIHJpZ2h0OiBuZXcgVEhSRUUuVmVjdG9yMygpLFxuICAgICAgdXA6IG5ldyBUSFJFRS5WZWN0b3IzKCksXG4gICAgICBjdXJ2YXR1cmU6IDAsXG4gICAgICBzbG9wZUFuZ2xlOiAwLFxuICAgIH07XG5cbiAgICByZXMucG9zLmxlcnBWZWN0b3JzKGEucG9zLCBiLnBvcywgYWxwaGEpO1xuICAgIHJlcy50YW5nZW50LmxlcnBWZWN0b3JzKGEudGFuZ2VudCwgYi50YW5nZW50LCBhbHBoYSkubm9ybWFsaXplKCk7XG4gICAgcmVzLnJpZ2h0LmxlcnBWZWN0b3JzKGEucmlnaHQsIGIucmlnaHQsIGFscGhhKS5ub3JtYWxpemUoKTtcbiAgICByZXMudXAubGVycFZlY3RvcnMoYS51cCwgYi51cCwgYWxwaGEpLm5vcm1hbGl6ZSgpO1xuICAgIHJlcy5jdXJ2YXR1cmUgPSBhLmN1cnZhdHVyZSArIChiLmN1cnZhdHVyZSAtIGEuY3VydmF0dXJlKSAqIGFscGhhO1xuICAgIHJlcy5zbG9wZUFuZ2xlID0gYS5zbG9wZUFuZ2xlICsgKGIuc2xvcGVBbmdsZSAtIGEuc2xvcGVBbmdsZSkgKiBhbHBoYTtcbiAgICByZXR1cm4gcmVzO1xuICB9XG5cbiAgcHVibGljIGJ1aWxkRW52aXJvbm1lbnQoXG4gICAgc2NlbmU6IFRIUkVFLlNjZW5lLFxuICAgIHJlbmRlcmVyOiBUSFJFRS5XZWJHTFJlbmRlcmVyLFxuICAgIGFzcGhhbHRUZXg6IFRIUkVFLlRleHR1cmUsXG4gICAgYnVpbGRpbmdUZXg6IFRIUkVFLlRleHR1cmUsXG4gICAgcGFsbU1vZGVsOiBUSFJFRS5Hcm91cCxcbiAgICByYW1wVHJ1Y2tNb2RlbDogVEhSRUUuR3JvdXBcbiAgKTogdm9pZCB7XG4gICAgLy8gMS4gU3Vuc2V0IFNreSBEb21lICsgUE1SRU0gRW52aXJvbm1lbnQgTWFwIGZvciByZWFsaXN0aWMgY29hc3RhbCByZWZsZWN0aW9uc1xuICAgIGNvbnN0IHNreURvbWUgPSB0aGlzLmNyZWF0ZVN1bnNldFNreSgpO1xuICAgIHNjZW5lLmFkZChza3lEb21lKTtcblxuICAgIGNvbnN0IHBtcmVtID0gbmV3IFRIUkVFLlBNUkVNR2VuZXJhdG9yKHJlbmRlcmVyKTtcbiAgICBjb25zdCBza3lFbnZTY2VuZSA9IG5ldyBUSFJFRS5TY2VuZSgpO1xuICAgIHNreUVudlNjZW5lLmFkZCh0aGlzLmNyZWF0ZVN1bnNldFNreSgpKTtcbiAgICBzY2VuZS5lbnZpcm9ubWVudCA9IHBtcmVtLmZyb21TY2VuZShza3lFbnZTY2VuZSwgMC4wNCkudGV4dHVyZTtcbiAgICBwbXJlbS5kaXNwb3NlKCk7XG5cbiAgICAvLyAyLiBPY2VhbiAmIEdvbGRlbiBUcm9waWNhbCBCZWFjaCBHcm91bmRcbiAgICB0aGlzLmJ1aWxkT2NlYW5BbmRHcm91bmQoKTtcblxuICAgIC8vIDMuIFdpZGUgUm9hZCBSaWJib24gKyBSaWRlYWJsZSBDb2FzdGFsIFNpZGV3YWxrIChDYWxcdTAwRTdhZGEpICsgT3V0ZXIgTmVvbiBHdWFyZHJhaWxzXG4gICAgdGhpcy5idWlsZFJvYWRHZW9tZXRyeShhc3BoYWx0VGV4KTtcblxuICAgIC8vIDNiLiBQaHlzaWNhbCAmIFZpc3VhbCBDZW50cmFsIE1lZGlhbiAoQ2FudGVpcm8gQ2VudHJhbCkgd2l0aCBmcmVxdWVudCBjcm9zc292ZXJzXG4gICAgdGhpcy5idWlsZENlbnRyYWxNZWRpYW4ocGFsbU1vZGVsKTtcblxuICAgIC8vIDQuIFNlbWktVHJ1Y2sgQ2FyLUNhcnJpZXIgU3R1bnQgUmFtcHNcbiAgICB0aGlzLmJ1aWxkUmFtcHMocmFtcFRydWNrTW9kZWwpO1xuXG4gICAgLy8gNS4gU3RhcnQvRmluaXNoIE5lb24gQXJjaCArIENoZWNrcG9pbnQgQXJjaGVzXG4gICAgdGhpcy5idWlsZEFyY2hlcygpO1xuXG4gICAgLy8gNi4gU3RyZWV0bGlnaHRzIGxpbmluZyB0aGUgb3V0ZXIgc2lkZXdhbGsgZWRnZVxuICAgIHRoaXMuYnVpbGRTdHJlZXRsaWdodHMoKTtcblxuICAgIC8vIDcuIEluc3RhbmNlZCBQYWxtIFRyZWVzIChmcm9tIEJsZW5kZXIgR0xCKSBvdXRzaWRlIHRoZSByaWRlYWJsZSBzaWRld2Fsa1xuICAgIHRoaXMuYnVpbGRQYWxtVHJlZXMocGFsbU1vZGVsKTtcblxuICAgIC8vIDguIFRyb3BpY2FsIEFydC1EZWNvICYgR2xhc3MgQ29hc3RhbCBDaXR5IFNreWxpbmVcbiAgICB0aGlzLmJ1aWxkQ2l0eVNreWxpbmUoYnVpbGRpbmdUZXgpO1xuXG4gICAgc2NlbmUuYWRkKHRoaXMud29ybGRHcm91cCk7XG4gIH1cblxuICBwdWJsaWMgdXBkYXRlKGVsYXBzZWRUaW1lOiBudW1iZXIpOiB2b2lkIHtcbiAgICBpZiAodGhpcy5vY2Vhbk1hdCkge1xuICAgICAgdGhpcy5vY2Vhbk1hdC51bmlmb3Jtcy51VGltZS52YWx1ZSA9IGVsYXBzZWRUaW1lO1xuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgY3JlYXRlU3Vuc2V0U2t5KCk6IFRIUkVFLk1lc2gge1xuICAgIGNvbnN0IGdlbyA9IG5ldyBUSFJFRS5TcGhlcmVHZW9tZXRyeSgxNjAwLCAzMiwgMjApO1xuICAgIGNvbnN0IG1hdCA9IG5ldyBUSFJFRS5TaGFkZXJNYXRlcmlhbCh7XG4gICAgICBzaWRlOiBUSFJFRS5CYWNrU2lkZSxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgICAgdW5pZm9ybXM6IHtcbiAgICAgICAgdVN1bkRpcjogeyB2YWx1ZTogbmV3IFRIUkVFLlZlY3RvcjMoLTAuNTUsIDAuMTQsIDAuODIpLm5vcm1hbGl6ZSgpIH0sXG4gICAgICB9LFxuICAgICAgdmVydGV4U2hhZGVyOiBgXG4gICAgICAgIHZhcnlpbmcgdmVjMyB2V29ybGREaXI7XG4gICAgICAgIHZvaWQgbWFpbigpIHtcbiAgICAgICAgICB2ZWM0IHdwID0gbW9kZWxNYXRyaXggKiB2ZWM0KHBvc2l0aW9uLCAxLjApO1xuICAgICAgICAgIHZXb3JsZERpciA9IG5vcm1hbGl6ZShwb3NpdGlvbik7XG4gICAgICAgICAgZ2xfUG9zaXRpb24gPSBwcm9qZWN0aW9uTWF0cml4ICogdmlld01hdHJpeCAqIHdwO1xuICAgICAgICB9XG4gICAgICBgLFxuICAgICAgZnJhZ21lbnRTaGFkZXI6IGBcbiAgICAgICAgdW5pZm9ybSB2ZWMzIHVTdW5EaXI7XG4gICAgICAgIHZhcnlpbmcgdmVjMyB2V29ybGREaXI7XG4gICAgICAgIHZvaWQgbWFpbigpIHtcbiAgICAgICAgICB2ZWMzIGRpciA9IG5vcm1hbGl6ZSh2V29ybGREaXIpO1xuICAgICAgICAgIGZsb2F0IGggPSBjbGFtcChkaXIueSwgLTAuMiwgMS4wKTtcblxuICAgICAgICAgIHZlYzMgemVuaXRoID0gdmVjMygwLjExLCAwLjA2LCAwLjI4KTsgICAgIC8vIERlZXAgdHdpbGlnaHQgdmlvbGV0XG4gICAgICAgICAgdmVjMyBtaWRTa3kgPSB2ZWMzKDAuNjQsIDAuMTgsIDAuNDQpOyAgICAgLy8gUmljaCBzdW5zZXQgbWFnZW50YS1yb3NlXG4gICAgICAgICAgdmVjMyBob3Jpem9uID0gdmVjMygwLjk2LCAwLjQ0LCAwLjIyKTsgICAgLy8gV2FybSBnb2xkZW4tY29yYWwgc3Vuc2V0XG4gICAgICAgICAgdmVjMyBiZWxvdyA9IHZlYzMoMC4yMiwgMC4xMCwgMC4yNCk7XG5cbiAgICAgICAgICB2ZWMzIGNvbCA9IG1peChob3Jpem9uLCBtaWRTa3ksIHNtb290aHN0ZXAoMC4wLCAwLjMwLCBtYXgoaCwgMC4wKSkpO1xuICAgICAgICAgIGNvbCA9IG1peChjb2wsIHplbml0aCwgc21vb3Roc3RlcCgwLjI0LCAwLjgwLCBtYXgoaCwgMC4wKSkpO1xuICAgICAgICAgIGlmIChoIDwgMC4wKSB7XG4gICAgICAgICAgICBjb2wgPSBtaXgoaG9yaXpvbiwgYmVsb3csIHNtb290aHN0ZXAoMC4wLCAtMC4xOCwgaCkpO1xuICAgICAgICAgIH1cblxuICAgICAgICAgIGZsb2F0IHN1bkRvdCA9IG1heChkb3QoZGlyLCB1U3VuRGlyKSwgMC4wKTtcbiAgICAgICAgICBmbG9hdCBzdW5HbG93ID0gcG93KHN1bkRvdCwgMTYuMCkgKiAwLjMyICsgcG93KHN1bkRvdCwgMTgwLjApICogMC41NTtcbiAgICAgICAgICBmbG9hdCBzdW5EaXNjID0gc21vb3Roc3RlcCgwLjk5ODYsIDAuOTk5NCwgc3VuRG90KTtcbiAgICAgICAgICBjb2wgKz0gdmVjMygxLjAsIDAuNjUsIDAuMjgpICogc3VuR2xvdztcbiAgICAgICAgICBjb2wgPSBtaXgoY29sLCB2ZWMzKDEuMCwgMC44OCwgMC42NCksIHN1bkRpc2MpO1xuXG4gICAgICAgICAgZ2xfRnJhZ0NvbG9yID0gdmVjNChjb2wsIDEuMCk7XG4gICAgICAgIH1cbiAgICAgIGAsXG4gICAgfSk7XG4gICAgcmV0dXJuIG5ldyBUSFJFRS5NZXNoKGdlbywgbWF0KTtcbiAgfVxuXG4gIHByaXZhdGUgYnVpbGRPY2VhbkFuZEdyb3VuZCgpOiB2b2lkIHtcbiAgICAvLyBTaGltbWVyaW5nIHRyb3BpY2FsIG9jZWFuIGF0IHkgPSAtMS42XG4gICAgY29uc3Qgb2NlYW5HZW8gPSBuZXcgVEhSRUUuUGxhbmVHZW9tZXRyeSgzNDAwLCAzNDAwLCAxLCAxKTtcbiAgICBvY2Vhbkdlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG5cbiAgICB0aGlzLm9jZWFuTWF0ID0gbmV3IFRIUkVFLlNoYWRlck1hdGVyaWFsKHtcbiAgICAgIHVuaWZvcm1zOiB7XG4gICAgICAgIHVUaW1lOiB7IHZhbHVlOiAwIH0sXG4gICAgICAgIHVTdW5EaXI6IHsgdmFsdWU6IG5ldyBUSFJFRS5WZWN0b3IzKC0wLjU1LCAwLjE0LCAwLjgyKS5ub3JtYWxpemUoKSB9LFxuICAgICAgICB1Rm9nQ29sb3I6IHsgdmFsdWU6IG5ldyBUSFJFRS5Db2xvcihTVU5TRVRfRk9HX0NPTE9SKSB9LFxuICAgICAgICB1Rm9nRGVuc2l0eTogeyB2YWx1ZTogU1VOU0VUX0ZPR19ERU5TSVRZIH0sXG4gICAgICB9LFxuICAgICAgdmVydGV4U2hhZGVyOiBgXG4gICAgICAgIHZhcnlpbmcgdmVjMyB2V29ybGRQb3M7XG4gICAgICAgIHZvaWQgbWFpbigpIHtcbiAgICAgICAgICB2ZWM0IHdwID0gbW9kZWxNYXRyaXggKiB2ZWM0KHBvc2l0aW9uLCAxLjApO1xuICAgICAgICAgIHZXb3JsZFBvcyA9IHdwLnh5ejtcbiAgICAgICAgICBnbF9Qb3NpdGlvbiA9IHByb2plY3Rpb25NYXRyaXggKiB2aWV3TWF0cml4ICogd3A7XG4gICAgICAgIH1cbiAgICAgIGAsXG4gICAgICBmcmFnbWVudFNoYWRlcjogYFxuICAgICAgICB1bmlmb3JtIGZsb2F0IHVUaW1lO1xuICAgICAgICB1bmlmb3JtIHZlYzMgdVN1bkRpcjtcbiAgICAgICAgdW5pZm9ybSB2ZWMzIHVGb2dDb2xvcjtcbiAgICAgICAgdW5pZm9ybSBmbG9hdCB1Rm9nRGVuc2l0eTtcbiAgICAgICAgdmFyeWluZyB2ZWMzIHZXb3JsZFBvcztcbiAgICAgICAgdm9pZCBtYWluKCkge1xuICAgICAgICAgIHZlYzIgcCA9IHZXb3JsZFBvcy54eiAqIDAuMDQ7XG4gICAgICAgICAgZmxvYXQgd2F2ZSA9IHNpbihwLnggKiAxLjcgKyB1VGltZSAqIDEuMykgKiAwLjUgKyBjb3MocC55ICogMi4xIC0gdVRpbWUgKiAxLjEpICogMC41O1xuICAgICAgICAgIGZsb2F0IHdhdmUyID0gc2luKHAueCAqIDMuNSAtIHAueSAqIDIuOCArIHVUaW1lICogMi4xKSAqIDAuMjU7XG4gICAgICAgICAgdmVjMyBuID0gbm9ybWFsaXplKHZlYzMoKHdhdmUgKyB3YXZlMikgKiAwLjEyLCAxLjAsICh3YXZlIC0gd2F2ZTIpICogMC4xMikpO1xuXG4gICAgICAgICAgdmVjMyB2aWV3RGlyID0gbm9ybWFsaXplKGNhbWVyYVBvc2l0aW9uIC0gdldvcmxkUG9zKTtcbiAgICAgICAgICBmbG9hdCBmcmVzbmVsID0gcG93KDEuMCAtIG1heChkb3Qodmlld0RpciwgbiksIDAuMCksIDMuMCk7XG5cbiAgICAgICAgICB2ZWMzIGRlZXBDb2wgPSB2ZWMzKDAuMDUsIDAuMjIsIDAuMzQpO1xuICAgICAgICAgIHZlYzMgc2t5UmVmbCA9IHZlYzMoMC45NSwgMC40MiwgMC40NCk7XG4gICAgICAgICAgdmVjMyBjb2wgPSBtaXgoZGVlcENvbCwgc2t5UmVmbCwgY2xhbXAoZnJlc25lbCAqIDAuODUgKyAwLjEyLCAwLjAsIDEuMCkpO1xuXG4gICAgICAgICAgdmVjMyByZWZsID0gcmVmbGVjdCgtdVN1bkRpciwgbik7XG4gICAgICAgICAgZmxvYXQgc3BlYyA9IHBvdyhtYXgoZG90KHZpZXdEaXIsIHJlZmwpLCAwLjApLCA0OC4wKTtcbiAgICAgICAgICBjb2wgKz0gdmVjMygxLjAsIDAuNzgsIDAuNDUpICogc3BlYyAqIDEuNjtcblxuICAgICAgICAgIGZsb2F0IGRpc3QgPSBsZW5ndGgoY2FtZXJhUG9zaXRpb24gLSB2V29ybGRQb3MpO1xuICAgICAgICAgIGZsb2F0IGZvZ0ZhY3RvciA9IDEuMCAtIGV4cCgtZGlzdCAqIGRpc3QgKiB1Rm9nRGVuc2l0eSAqIHVGb2dEZW5zaXR5KTtcbiAgICAgICAgICBjb2wgPSBtaXgoY29sLCB1Rm9nQ29sb3IsIGNsYW1wKGZvZ0ZhY3RvciwgMC4wLCAxLjApKTtcblxuICAgICAgICAgIGdsX0ZyYWdDb2xvciA9IHZlYzQoY29sLCAxLjApO1xuICAgICAgICB9XG4gICAgICBgLFxuICAgIH0pO1xuXG4gICAgdGhpcy5vY2Vhbk1lc2ggPSBuZXcgVEhSRUUuTWVzaChvY2VhbkdlbywgdGhpcy5vY2Vhbk1hdCk7XG4gICAgdGhpcy5vY2Vhbk1lc2gucG9zaXRpb24uc2V0KDI1MCwgLTEuNiwgMTIwKTtcbiAgICB0aGlzLndvcmxkR3JvdXAuYWRkKHRoaXMub2NlYW5NZXNoKTtcblxuICAgIC8vIENvYXN0YWwgaXNsYW5kIC8gZ29sZGVuIGJlYWNoIGxhbmRtYXNzIHVuZGVyIHRoZSBjaXJjdWl0XG4gICAgY29uc3Qgc2FuZEdlbyA9IG5ldyBUSFJFRS5DaXJjbGVHZW9tZXRyeSg0MzAsIDQ4KTtcbiAgICBzYW5kR2VvLnJvdGF0ZVgoLU1hdGguUEkgLyAyKTtcbiAgICBjb25zdCBzYW5kTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGQ5YTg3NSxcbiAgICAgIHJvdWdobmVzczogMC45MixcbiAgICAgIG1ldGFsbmVzczogMC4wLFxuICAgIH0pO1xuICAgIGNvbnN0IHNhbmQgPSBuZXcgVEhSRUUuTWVzaChzYW5kR2VvLCBzYW5kTWF0KTtcbiAgICBzYW5kLnBvc2l0aW9uLnNldCgzMTAsIC0wLjk1LCAxMTUpO1xuICAgIHNhbmQucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgdGhpcy53b3JsZEdyb3VwLmFkZChzYW5kKTtcbiAgfVxuXG4gIHByaXZhdGUgYnVpbGRNYXJrZWRBc3BoYWx0VGV4dHVyZShiYXNlVGV4OiBUSFJFRS5UZXh0dXJlKTogVEhSRUUuQ2FudmFzVGV4dHVyZSB7XG4gICAgY29uc3Qgc2l6ZSA9IDEwMjQ7XG4gICAgY29uc3QgY2FudmFzID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnY2FudmFzJyk7XG4gICAgY2FudmFzLndpZHRoID0gc2l6ZTtcbiAgICBjYW52YXMuaGVpZ2h0ID0gc2l6ZTtcbiAgICBjb25zdCBjdHggPSBjYW52YXMuZ2V0Q29udGV4dCgnMmQnKSE7XG5cbiAgICBjb25zdCBpbWcgPSBiYXNlVGV4LmltYWdlIGFzIEhUTUxJbWFnZUVsZW1lbnQgfCBIVE1MQ2FudmFzRWxlbWVudCB8IHVuZGVmaW5lZDtcbiAgICBpZiAoaW1nKSB7XG4gICAgICBjdHguZHJhd0ltYWdlKGltZywgMCwgMCwgc2l6ZSwgc2l6ZSk7XG4gICAgICBjdHguZmlsbFN0eWxlID0gJ3JnYmEoMjYsIDI0LCAzNCwgMC4yMiknO1xuICAgICAgY3R4LmZpbGxSZWN0KDAsIDAsIHNpemUsIHNpemUpO1xuICAgIH0gZWxzZSB7XG4gICAgICBjdHguZmlsbFN0eWxlID0gJyMzNjM0NDInO1xuICAgICAgY3R4LmZpbGxSZWN0KDAsIDAsIHNpemUsIHNpemUpO1xuICAgIH1cblxuICAgIC8vIFNvbGlkIHdoaXRlIHNob3VsZGVyIGxpbmVzIG9uIG91dGVyIGVkZ2VzXG4gICAgY3R4LmZpbGxTdHlsZSA9ICdyZ2JhKDI1NSwgMjU1LCAyNTUsIDAuOTIpJztcbiAgICBjdHguZmlsbFJlY3QoMTgsIDAsIDExLCBzaXplKTtcbiAgICBjdHguZmlsbFJlY3Qoc2l6ZSAtIDI5LCAwLCAxMSwgc2l6ZSk7XG5cbiAgICAvLyBJbm5lciB5ZWxsb3cgZWRnZSBsaW5lcyBmbGFua2luZyB0aGUgY2VudHJhbCBtZWRpYW4gKGNhbnRlaXJvIGNlbnRyYWwpXG4gICAgY29uc3QgbWVkaWFuRnJhYyA9IE1FRElBTl9IQUxGX1dJRFRIIC8gUk9BRF9IQUxGX1dJRFRIOyAvLyB+MC4wNzdcbiAgICBjb25zdCBpbm5lckxlZnRYID0gc2l6ZSAqICgwLjUgLSBtZWRpYW5GcmFjICogMC41KSAtIDE0O1xuICAgIGNvbnN0IGlubmVyUmlnaHRYID0gc2l6ZSAqICgwLjUgKyBtZWRpYW5GcmFjICogMC41KSArIDQ7XG4gICAgY3R4LmZpbGxTdHlsZSA9ICdyZ2JhKDI1NSwgMjA0LCA1OCwgMC45NSknO1xuICAgIGN0eC5maWxsUmVjdChpbm5lckxlZnRYLCAwLCAxMCwgc2l6ZSk7XG4gICAgY3R4LmZpbGxSZWN0KGlubmVyUmlnaHRYLCAwLCAxMCwgc2l6ZSk7XG5cbiAgICAvLyBDcmlzcCBkYXNoZWQgd2hpdGUgbGFuZSBkaXZpZGVycyBkb3duIHRoZSBjZW50ZXIgb2YgRUFDSCB3aWRlIGNhcnJpYWdld2F5XG4gICAgY29uc3QgbGVmdENhcnJpYWdlQ2VudGVyID0gc2l6ZSAqICgwLjI1IC0gbWVkaWFuRnJhYyAqIDAuMjUpO1xuICAgIGNvbnN0IHJpZ2h0Q2FycmlhZ2VDZW50ZXIgPSBzaXplICogKDAuNzUgKyBtZWRpYW5GcmFjICogMC4yNSk7XG4gICAgY3R4LmZpbGxTdHlsZSA9ICdyZ2JhKDI1NSwgMjU1LCAyNTUsIDAuODgpJztcbiAgICBmb3IgKGxldCB5ID0gNDA7IHkgPCBzaXplOyB5ICs9IDE2MCkge1xuICAgICAgY3R4LmZpbGxSZWN0KGxlZnRDYXJyaWFnZUNlbnRlciAtIDUsIHksIDEwLCA4Mik7XG4gICAgICBjdHguZmlsbFJlY3QocmlnaHRDYXJyaWFnZUNlbnRlciAtIDUsIHksIDEwLCA4Mik7XG4gICAgfVxuXG4gICAgY29uc3QgdGV4ID0gbmV3IFRIUkVFLkNhbnZhc1RleHR1cmUoY2FudmFzKTtcbiAgICB0ZXgud3JhcFMgPSBUSFJFRS5SZXBlYXRXcmFwcGluZztcbiAgICB0ZXgud3JhcFQgPSBUSFJFRS5SZXBlYXRXcmFwcGluZztcbiAgICB0ZXguY29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuICAgIHRleC5hbmlzb3Ryb3B5ID0gODtcbiAgICByZXR1cm4gdGV4O1xuICB9XG5cbiAgcHJpdmF0ZSBidWlsZFNpZGV3YWxrVGV4dHVyZSgpOiBUSFJFRS5DYW52YXNUZXh0dXJlIHtcbiAgICBjb25zdCBzaXplID0gMjU2O1xuICAgIGNvbnN0IGNhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgIGNhbnZhcy53aWR0aCA9IHNpemU7XG4gICAgY2FudmFzLmhlaWdodCA9IHNpemU7XG4gICAgY29uc3QgY3R4ID0gY2FudmFzLmdldENvbnRleHQoJzJkJykhO1xuXG4gICAgLy8gV2FybSB0cm9waWNhbCBwcm9tZW5hZGUgdGlsZXMgKENvcGFjYWJhbmEgLyBNaWFtaSBib2FyZHdhbGsgaW5zcGlyZWQpXG4gICAgY3R4LmZpbGxTdHlsZSA9ICcjYzhiMzlhJztcbiAgICBjdHguZmlsbFJlY3QoMCwgMCwgc2l6ZSwgc2l6ZSk7XG5cbiAgICAvLyBTdWJ0bGUgd2F2eSBtb3NhaWMgYmFuZHMgJiB0aWxlIGdyaWRcbiAgICBjdHguZmlsbFN0eWxlID0gJyNiNDliODAnO1xuICAgIGZvciAobGV0IHkgPSAwOyB5IDwgc2l6ZTsgeSArPSA2NCkge1xuICAgICAgY3R4LmZpbGxSZWN0KDAsIHksIHNpemUsIDQpO1xuICAgIH1cbiAgICBmb3IgKGxldCB4ID0gMDsgeCA8IHNpemU7IHggKz0gNjQpIHtcbiAgICAgIGN0eC5maWxsUmVjdCh4LCAwLCA0LCBzaXplKTtcbiAgICB9XG4gICAgLy8gRGVjb3JhdGl2ZSBjb2FzdGFsIHN0cmlwZSBuZWFyIG91dGVyIGVkZ2VcbiAgICBjdHguZmlsbFN0eWxlID0gJ3JnYmEoMjU1LCAyNDQsIDIyNCwgMC40NSknO1xuICAgIGN0eC5maWxsUmVjdCgxNiwgMCwgMTQsIHNpemUpO1xuICAgIGN0eC5maWxsUmVjdChzaXplIC0gMzAsIDAsIDE0LCBzaXplKTtcblxuICAgIGNvbnN0IHRleCA9IG5ldyBUSFJFRS5DYW52YXNUZXh0dXJlKGNhbnZhcyk7XG4gICAgdGV4LndyYXBTID0gVEhSRUUuUmVwZWF0V3JhcHBpbmc7XG4gICAgdGV4LndyYXBUID0gVEhSRUUuUmVwZWF0V3JhcHBpbmc7XG4gICAgdGV4LmNvbG9yU3BhY2UgPSBUSFJFRS5TUkdCQ29sb3JTcGFjZTtcbiAgICB0ZXguYW5pc290cm9weSA9IDQ7XG4gICAgcmV0dXJuIHRleDtcbiAgfVxuXG4gIHByaXZhdGUgYnVpbGRSb2FkR2VvbWV0cnkoYXNwaGFsdFRleDogVEhSRUUuVGV4dHVyZSk6IHZvaWQge1xuICAgIGNvbnN0IHJvYWRUZXggPSB0aGlzLmJ1aWxkTWFya2VkQXNwaGFsdFRleHR1cmUoYXNwaGFsdFRleCk7XG4gICAgY29uc3Qgc2lkZXdhbGtUZXggPSB0aGlzLmJ1aWxkU2lkZXdhbGtUZXh0dXJlKCk7XG5cbiAgICBjb25zdCBzZWdzID0gNDYwO1xuICAgIGNvbnN0IHBvc2l0aW9uczogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCBub3JtYWxzOiBudW1iZXJbXSA9IFtdO1xuICAgIGNvbnN0IHV2czogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCBpbmRpY2VzOiBudW1iZXJbXSA9IFtdO1xuXG4gICAgY29uc3Qgd2Fsa1Bvc2l0aW9uczogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCB3YWxrTm9ybWFsczogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCB3YWxrVXZzOiBudW1iZXJbXSA9IFtdO1xuICAgIGNvbnN0IHdhbGtJbmRpY2VzOiBudW1iZXJbXSA9IFtdO1xuXG4gICAgY29uc3Qgc2tpcnRQb3NpdGlvbnM6IG51bWJlcltdID0gW107XG4gICAgY29uc3Qgc2tpcnROb3JtYWxzOiBudW1iZXJbXSA9IFtdO1xuICAgIGNvbnN0IHNraXJ0SW5kaWNlczogbnVtYmVyW10gPSBbXTtcblxuICAgIGNvbnN0IHJhaWxQb3NpdGlvbnM6IG51bWJlcltdID0gW107XG4gICAgY29uc3QgcmFpbE5vcm1hbHM6IG51bWJlcltdID0gW107XG4gICAgY29uc3QgcmFpbEluZGljZXM6IG51bWJlcltdID0gW107XG5cbiAgICBjb25zdCBzVGVtcCA9IHRoaXMuc2FtcGxlKDApO1xuICAgIGNvbnN0IG91dGVyRWRnZSA9IFJPQURfSEFMRl9XSURUSCArIFNJREVXQUxLX1dJRFRIO1xuXG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPD0gc2VnczsgaSsrKSB7XG4gICAgICBjb25zdCBzID0gKGkgLyBzZWdzKSAqIHRoaXMudG90YWxMZW5ndGg7XG4gICAgICB0aGlzLnNhbXBsZShzLCBzVGVtcCk7XG4gICAgICBjb25zdCB7IHBvcywgcmlnaHQsIHVwIH0gPSBzVGVtcDtcblxuICAgICAgY29uc3QgbGVmdFB0ID0gcG9zLmNsb25lKCkuYWRkU2NhbGVkVmVjdG9yKHJpZ2h0LCAtUk9BRF9IQUxGX1dJRFRIKTtcbiAgICAgIGNvbnN0IHJpZ2h0UHQgPSBwb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3IocmlnaHQsIFJPQURfSEFMRl9XSURUSCk7XG5cbiAgICAgIHBvc2l0aW9ucy5wdXNoKGxlZnRQdC54LCBsZWZ0UHQueSwgbGVmdFB0LnosIHJpZ2h0UHQueCwgcmlnaHRQdC55LCByaWdodFB0LnopO1xuICAgICAgbm9ybWFscy5wdXNoKHVwLngsIHVwLnksIHVwLnosIHVwLngsIHVwLnksIHVwLnopO1xuICAgICAgY29uc3QgdkNvb3JkID0gcyAvIDIwLjA7XG4gICAgICB1dnMucHVzaCgwLCB2Q29vcmQsIDEsIHZDb29yZCk7XG5cbiAgICAgIGlmIChpIDwgc2Vncykge1xuICAgICAgICBjb25zdCBiYXNlID0gaSAqIDI7XG4gICAgICAgIGluZGljZXMucHVzaChiYXNlLCBiYXNlICsgMSwgYmFzZSArIDIsIGJhc2UgKyAxLCBiYXNlICsgMywgYmFzZSArIDIpO1xuICAgICAgfVxuXG4gICAgICAvLyBSaWRlYWJsZSBTaWRld2Fsa3MgKENhbFx1MDBFN2FkYSkgb24gYm90aCBzaWRlcyArIG91dGVyIHNraXJ0ICYgb3V0ZXIgbmVvbiBib3VuZGFyeSByYWlsXG4gICAgICBmb3IgKGNvbnN0IHNpZGUgb2YgWy0xLCAxXSkge1xuICAgICAgICBjb25zdCB3YWxrSW5uZXIgPSBwb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3IocmlnaHQsIHNpZGUgKiBST0FEX0hBTEZfV0lEVEgpO1xuICAgICAgICB3YWxrSW5uZXIueSArPSAwLjEwO1xuICAgICAgICBjb25zdCB3YWxrT3V0ZXIgPSBwb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3IocmlnaHQsIHNpZGUgKiBvdXRlckVkZ2UpO1xuICAgICAgICB3YWxrT3V0ZXIueSArPSAwLjEyO1xuXG4gICAgICAgIGNvbnN0IHdCYXNlID0gd2Fsa1Bvc2l0aW9ucy5sZW5ndGggLyAzO1xuICAgICAgICB3YWxrUG9zaXRpb25zLnB1c2god2Fsa0lubmVyLngsIHdhbGtJbm5lci55LCB3YWxrSW5uZXIueiwgd2Fsa091dGVyLngsIHdhbGtPdXRlci55LCB3YWxrT3V0ZXIueik7XG4gICAgICAgIHdhbGtOb3JtYWxzLnB1c2godXAueCwgdXAueSwgdXAueiwgdXAueCwgdXAueSwgdXAueik7XG4gICAgICAgIHdhbGtVdnMucHVzaCgwLCBzIC8gNi4wLCAxLCBzIC8gNi4wKTtcblxuICAgICAgICAvLyBPdXRlciBlbWJhbmttZW50IHNraXJ0IGRvd24gdG8gYmVhY2gvb2NlYW5cbiAgICAgICAgY29uc3Qgc2tpcnRCb3QgPSBwb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3IocmlnaHQsIHNpZGUgKiAob3V0ZXJFZGdlICsgMi44KSk7XG4gICAgICAgIHNraXJ0Qm90LnkgLT0gMi44O1xuICAgICAgICBjb25zdCBzQmFzZSA9IHNraXJ0UG9zaXRpb25zLmxlbmd0aCAvIDM7XG4gICAgICAgIHNraXJ0UG9zaXRpb25zLnB1c2god2Fsa091dGVyLngsIHdhbGtPdXRlci55LCB3YWxrT3V0ZXIueiwgc2tpcnRCb3QueCwgc2tpcnRCb3QueSwgc2tpcnRCb3Queik7XG4gICAgICAgIHNraXJ0Tm9ybWFscy5wdXNoKHVwLngsIHVwLnksIHVwLnosIHNpZGUgKiByaWdodC54LCAwLjMsIHNpZGUgKiByaWdodC56KTtcblxuICAgICAgICAvLyBMb3cgb3V0ZXIgbmVvbiBndWFyZHJhaWwgYXQgdGhlIGZhciBlZGdlIG9mIHRoZSByaWRlYWJsZSBzaWRld2Fsa1xuICAgICAgICBjb25zdCByQm90ID0gcG9zLmNsb25lKCkuYWRkU2NhbGVkVmVjdG9yKHJpZ2h0LCBzaWRlICogKG91dGVyRWRnZSArIDAuMTUpKTtcbiAgICAgICAgckJvdC55ICs9IDAuMTI7XG4gICAgICAgIGNvbnN0IHJUb3AgPSByQm90LmNsb25lKCk7XG4gICAgICAgIHJUb3AueSArPSAwLjU2O1xuICAgICAgICBjb25zdCByQmFzZSA9IHJhaWxQb3NpdGlvbnMubGVuZ3RoIC8gMztcbiAgICAgICAgcmFpbFBvc2l0aW9ucy5wdXNoKHJCb3QueCwgckJvdC55LCByQm90LnosIHJUb3AueCwgclRvcC55LCByVG9wLnopO1xuICAgICAgICBjb25zdCBuU2lkZSA9IHJpZ2h0LmNsb25lKCkubXVsdGlwbHlTY2FsYXIoLXNpZGUpO1xuICAgICAgICByYWlsTm9ybWFscy5wdXNoKG5TaWRlLngsIG5TaWRlLnksIG5TaWRlLnosIG5TaWRlLngsIG5TaWRlLnksIG5TaWRlLnopO1xuXG4gICAgICAgIGlmIChpIDwgc2Vncykge1xuICAgICAgICAgIGNvbnN0IG5leHRPZmZzZXQgPSA0OyAvLyAyIHZlcnRpY2VzIHBlciBzaWRlICogMiBzaWRlc1xuICAgICAgICAgIGlmIChzaWRlID09PSAtMSkge1xuICAgICAgICAgICAgd2Fsa0luZGljZXMucHVzaCh3QmFzZSwgd0Jhc2UgKyBuZXh0T2Zmc2V0LCB3QmFzZSArIDEsIHdCYXNlICsgMSwgd0Jhc2UgKyBuZXh0T2Zmc2V0LCB3QmFzZSArIG5leHRPZmZzZXQgKyAxKTtcbiAgICAgICAgICAgIHNraXJ0SW5kaWNlcy5wdXNoKHNCYXNlLCBzQmFzZSArIG5leHRPZmZzZXQsIHNCYXNlICsgMSwgc0Jhc2UgKyAxLCBzQmFzZSArIG5leHRPZmZzZXQsIHNCYXNlICsgbmV4dE9mZnNldCArIDEpO1xuICAgICAgICAgICAgcmFpbEluZGljZXMucHVzaChyQmFzZSwgckJhc2UgKyBuZXh0T2Zmc2V0LCByQmFzZSArIDEsIHJCYXNlICsgMSwgckJhc2UgKyBuZXh0T2Zmc2V0LCByQmFzZSArIG5leHRPZmZzZXQgKyAxKTtcbiAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgd2Fsa0luZGljZXMucHVzaCh3QmFzZSwgd0Jhc2UgKyAxLCB3QmFzZSArIG5leHRPZmZzZXQsIHdCYXNlICsgMSwgd0Jhc2UgKyBuZXh0T2Zmc2V0ICsgMSwgd0Jhc2UgKyBuZXh0T2Zmc2V0KTtcbiAgICAgICAgICAgIHNraXJ0SW5kaWNlcy5wdXNoKHNCYXNlLCBzQmFzZSArIDEsIHNCYXNlICsgbmV4dE9mZnNldCwgc0Jhc2UgKyAxLCBzQmFzZSArIG5leHRPZmZzZXQgKyAxLCBzQmFzZSArIG5leHRPZmZzZXQpO1xuICAgICAgICAgICAgcmFpbEluZGljZXMucHVzaChyQmFzZSwgckJhc2UgKyAxLCByQmFzZSArIG5leHRPZmZzZXQsIHJCYXNlICsgMSwgckJhc2UgKyBuZXh0T2Zmc2V0ICsgMSwgckJhc2UgKyBuZXh0T2Zmc2V0KTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG5cbiAgICBjb25zdCByb2FkR2VvID0gbmV3IFRIUkVFLkJ1ZmZlckdlb21ldHJ5KCk7XG4gICAgcm9hZEdlby5zZXRBdHRyaWJ1dGUoJ3Bvc2l0aW9uJywgbmV3IFRIUkVFLkZsb2F0MzJCdWZmZXJBdHRyaWJ1dGUocG9zaXRpb25zLCAzKSk7XG4gICAgcm9hZEdlby5zZXRBdHRyaWJ1dGUoJ25vcm1hbCcsIG5ldyBUSFJFRS5GbG9hdDMyQnVmZmVyQXR0cmlidXRlKG5vcm1hbHMsIDMpKTtcbiAgICByb2FkR2VvLnNldEF0dHJpYnV0ZSgndXYnLCBuZXcgVEhSRUUuRmxvYXQzMkJ1ZmZlckF0dHJpYnV0ZSh1dnMsIDIpKTtcbiAgICByb2FkR2VvLnNldEluZGV4KGluZGljZXMpO1xuXG4gICAgY29uc3Qgcm9hZE1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBtYXA6IHJvYWRUZXgsXG4gICAgICByb3VnaG5lc3M6IDAuMzQsXG4gICAgICBtZXRhbG5lc3M6IDAuMjIsXG4gICAgICBzaWRlOiBUSFJFRS5Eb3VibGVTaWRlLFxuICAgIH0pO1xuICAgIGNvbnN0IHJvYWRNZXNoID0gbmV3IFRIUkVFLk1lc2gocm9hZEdlbywgcm9hZE1hdCk7XG4gICAgcm9hZE1lc2gucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgdGhpcy53b3JsZEdyb3VwLmFkZChyb2FkTWVzaCk7XG5cbiAgICBjb25zdCB3YWxrR2VvID0gbmV3IFRIUkVFLkJ1ZmZlckdlb21ldHJ5KCk7XG4gICAgd2Fsa0dlby5zZXRBdHRyaWJ1dGUoJ3Bvc2l0aW9uJywgbmV3IFRIUkVFLkZsb2F0MzJCdWZmZXJBdHRyaWJ1dGUod2Fsa1Bvc2l0aW9ucywgMykpO1xuICAgIHdhbGtHZW8uc2V0QXR0cmlidXRlKCdub3JtYWwnLCBuZXcgVEhSRUUuRmxvYXQzMkJ1ZmZlckF0dHJpYnV0ZSh3YWxrTm9ybWFscywgMykpO1xuICAgIHdhbGtHZW8uc2V0QXR0cmlidXRlKCd1dicsIG5ldyBUSFJFRS5GbG9hdDMyQnVmZmVyQXR0cmlidXRlKHdhbGtVdnMsIDIpKTtcbiAgICB3YWxrR2VvLnNldEluZGV4KHdhbGtJbmRpY2VzKTtcbiAgICBjb25zdCB3YWxrTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogc2lkZXdhbGtUZXgsXG4gICAgICByb3VnaG5lc3M6IDAuNzgsXG4gICAgICBtZXRhbG5lc3M6IDAuMDUsXG4gICAgICBzaWRlOiBUSFJFRS5Eb3VibGVTaWRlLFxuICAgIH0pO1xuICAgIGNvbnN0IHdhbGtNZXNoID0gbmV3IFRIUkVFLk1lc2god2Fsa0dlbywgd2Fsa01hdCk7XG4gICAgd2Fsa01lc2gucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgdGhpcy53b3JsZEdyb3VwLmFkZCh3YWxrTWVzaCk7XG5cbiAgICBjb25zdCBza2lydEdlbyA9IG5ldyBUSFJFRS5CdWZmZXJHZW9tZXRyeSgpO1xuICAgIHNraXJ0R2VvLnNldEF0dHJpYnV0ZSgncG9zaXRpb24nLCBuZXcgVEhSRUUuRmxvYXQzMkJ1ZmZlckF0dHJpYnV0ZShza2lydFBvc2l0aW9ucywgMykpO1xuICAgIHNraXJ0R2VvLnNldEF0dHJpYnV0ZSgnbm9ybWFsJywgbmV3IFRIUkVFLkZsb2F0MzJCdWZmZXJBdHRyaWJ1dGUoc2tpcnROb3JtYWxzLCAzKSk7XG4gICAgc2tpcnRHZW8uc2V0SW5kZXgoc2tpcnRJbmRpY2VzKTtcbiAgICBjb25zdCBza2lydE1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHgzYTMyNDQsXG4gICAgICByb3VnaG5lc3M6IDAuODIsXG4gICAgICBtZXRhbG5lc3M6IDAuMDgsXG4gICAgICBzaWRlOiBUSFJFRS5Eb3VibGVTaWRlLFxuICAgIH0pO1xuICAgIGNvbnN0IHNraXJ0TWVzaCA9IG5ldyBUSFJFRS5NZXNoKHNraXJ0R2VvLCBza2lydE1hdCk7XG4gICAgc2tpcnRNZXNoLnJlY2VpdmVTaGFkb3cgPSB0cnVlO1xuICAgIHRoaXMud29ybGRHcm91cC5hZGQoc2tpcnRNZXNoKTtcblxuICAgIGNvbnN0IHJhaWxHZW8gPSBuZXcgVEhSRUUuQnVmZmVyR2VvbWV0cnkoKTtcbiAgICByYWlsR2VvLnNldEF0dHJpYnV0ZSgncG9zaXRpb24nLCBuZXcgVEhSRUUuRmxvYXQzMkJ1ZmZlckF0dHJpYnV0ZShyYWlsUG9zaXRpb25zLCAzKSk7XG4gICAgcmFpbEdlby5zZXRBdHRyaWJ1dGUoJ25vcm1hbCcsIG5ldyBUSFJFRS5GbG9hdDMyQnVmZmVyQXR0cmlidXRlKHJhaWxOb3JtYWxzLCAzKSk7XG4gICAgcmFpbEdlby5zZXRJbmRleChyYWlsSW5kaWNlcyk7XG4gICAgY29uc3QgcmFpbE1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHgyMjFiMmUsXG4gICAgICBlbWlzc2l2ZTogMHhmZjJlOTMsXG4gICAgICBlbWlzc2l2ZUludGVuc2l0eTogMC40NSxcbiAgICAgIHJvdWdobmVzczogMC4zNSxcbiAgICAgIG1ldGFsbmVzczogMC42LFxuICAgICAgc2lkZTogVEhSRUUuRG91YmxlU2lkZSxcbiAgICB9KTtcbiAgICB0aGlzLndvcmxkR3JvdXAuYWRkKG5ldyBUSFJFRS5NZXNoKHJhaWxHZW8sIHJhaWxNYXQpKTtcbiAgfVxuXG4gIHByaXZhdGUgYnVpbGRDZW50cmFsTWVkaWFuKHBhbG1Nb2RlbDogVEhSRUUuR3JvdXApOiB2b2lkIHtcbiAgICBjb25zdCBzZWdzID0gNDYwO1xuICAgIGNvbnN0IG1lZGlhbkggPSAwLjQyO1xuICAgIGNvbnN0IHdCb3QgPSBNRURJQU5fSEFMRl9XSURUSDtcbiAgICBjb25zdCB3VG9wID0gTUVESUFOX0hBTEZfV0lEVEggLSAwLjE2O1xuXG4gICAgY29uc3QgY3VyYlBvczogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCBjdXJiTm9ybTogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCBjdXJiSWR4OiBudW1iZXJbXSA9IFtdO1xuXG4gICAgY29uc3QgdHVyZlBvczogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCB0dXJmTm9ybTogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCB0dXJmSWR4OiBudW1iZXJbXSA9IFtdO1xuXG4gICAgY29uc3Qgc1RlbXAgPSB0aGlzLnNhbXBsZSgwKTtcbiAgICBjb25zdCBzTmV4dCA9IHRoaXMuc2FtcGxlKDApO1xuXG4gICAgY29uc3QgcHVzaFF1YWQgPSAoXG4gICAgICBhcnJQb3M6IG51bWJlcltdLFxuICAgICAgYXJyTm9ybTogbnVtYmVyW10sXG4gICAgICBhcnJJZHg6IG51bWJlcltdLFxuICAgICAgYTogVEhSRUUuVmVjdG9yMyxcbiAgICAgIGI6IFRIUkVFLlZlY3RvcjMsXG4gICAgICBjOiBUSFJFRS5WZWN0b3IzLFxuICAgICAgZDogVEhSRUUuVmVjdG9yMyxcbiAgICAgIG46IFRIUkVFLlZlY3RvcjNcbiAgICApID0+IHtcbiAgICAgIGNvbnN0IGJhc2UgPSBhcnJQb3MubGVuZ3RoIC8gMztcbiAgICAgIGFyclBvcy5wdXNoKGEueCwgYS55LCBhLnosIGIueCwgYi55LCBiLnosIGMueCwgYy55LCBjLnosIGQueCwgZC55LCBkLnopO1xuICAgICAgYXJyTm9ybS5wdXNoKG4ueCwgbi55LCBuLnosIG4ueCwgbi55LCBuLnosIG4ueCwgbi55LCBuLnosIG4ueCwgbi55LCBuLnopO1xuICAgICAgYXJySWR4LnB1c2goYmFzZSwgYmFzZSArIDEsIGJhc2UgKyAyLCBiYXNlLCBiYXNlICsgMiwgYmFzZSArIDMpO1xuICAgIH07XG5cbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IHNlZ3M7IGkrKykge1xuICAgICAgY29uc3QgczAgPSAoaSAvIHNlZ3MpICogdGhpcy50b3RhbExlbmd0aDtcbiAgICAgIGNvbnN0IHMxID0gKChpICsgMSkgLyBzZWdzKSAqIHRoaXMudG90YWxMZW5ndGg7XG4gICAgICBjb25zdCBzTWlkID0gKHMwICsgczEpICogMC41O1xuICAgICAgaWYgKHRoaXMuaXNNZWRpYW5HYXAoc01pZCkpIGNvbnRpbnVlO1xuXG4gICAgICB0aGlzLnNhbXBsZShzMCwgc1RlbXApO1xuICAgICAgdGhpcy5zYW1wbGUoczEsIHNOZXh0KTtcblxuICAgICAgY29uc3QgbGIwID0gc1RlbXAucG9zLmNsb25lKCkuYWRkU2NhbGVkVmVjdG9yKHNUZW1wLnJpZ2h0LCAtd0JvdCk7XG4gICAgICBjb25zdCByYjAgPSBzVGVtcC5wb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3Ioc1RlbXAucmlnaHQsIHdCb3QpO1xuICAgICAgY29uc3QgbHQwID0gc1RlbXAucG9zLmNsb25lKCkuYWRkU2NhbGVkVmVjdG9yKHNUZW1wLnJpZ2h0LCAtd1RvcCkuYWRkU2NhbGVkVmVjdG9yKHNUZW1wLnVwLCBtZWRpYW5IKTtcbiAgICAgIGNvbnN0IHJ0MCA9IHNUZW1wLnBvcy5jbG9uZSgpLmFkZFNjYWxlZFZlY3RvcihzVGVtcC5yaWdodCwgd1RvcCkuYWRkU2NhbGVkVmVjdG9yKHNUZW1wLnVwLCBtZWRpYW5IKTtcblxuICAgICAgY29uc3QgbGIxID0gc05leHQucG9zLmNsb25lKCkuYWRkU2NhbGVkVmVjdG9yKHNOZXh0LnJpZ2h0LCAtd0JvdCk7XG4gICAgICBjb25zdCByYjEgPSBzTmV4dC5wb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3Ioc05leHQucmlnaHQsIHdCb3QpO1xuICAgICAgY29uc3QgbHQxID0gc05leHQucG9zLmNsb25lKCkuYWRkU2NhbGVkVmVjdG9yKHNOZXh0LnJpZ2h0LCAtd1RvcCkuYWRkU2NhbGVkVmVjdG9yKHNOZXh0LnVwLCBtZWRpYW5IKTtcbiAgICAgIGNvbnN0IHJ0MSA9IHNOZXh0LnBvcy5jbG9uZSgpLmFkZFNjYWxlZFZlY3RvcihzTmV4dC5yaWdodCwgd1RvcCkuYWRkU2NhbGVkVmVjdG9yKHNOZXh0LnVwLCBtZWRpYW5IKTtcblxuICAgICAgY29uc3QgbkxlZnQgPSBzVGVtcC5yaWdodC5jbG9uZSgpLm5lZ2F0ZSgpLmFkZFNjYWxlZFZlY3RvcihzVGVtcC51cCwgMC4zNSkubm9ybWFsaXplKCk7XG4gICAgICBwdXNoUXVhZChjdXJiUG9zLCBjdXJiTm9ybSwgY3VyYklkeCwgbGIwLCBsdDAsIGx0MSwgbGIxLCBuTGVmdCk7XG5cbiAgICAgIGNvbnN0IG5SaWdodCA9IHNUZW1wLnJpZ2h0LmNsb25lKCkuYWRkU2NhbGVkVmVjdG9yKHNUZW1wLnVwLCAwLjM1KS5ub3JtYWxpemUoKTtcbiAgICAgIHB1c2hRdWFkKGN1cmJQb3MsIGN1cmJOb3JtLCBjdXJiSWR4LCByYjAsIHJiMSwgcnQxLCBydDAsIG5SaWdodCk7XG5cbiAgICAgIHB1c2hRdWFkKHR1cmZQb3MsIHR1cmZOb3JtLCB0dXJmSWR4LCBsdDAsIHJ0MCwgcnQxLCBsdDEsIHNUZW1wLnVwKTtcblxuICAgICAgY29uc3QgcHJldkdhcCA9IHRoaXMuaXNNZWRpYW5HYXAoczAgLSB0aGlzLnRvdGFsTGVuZ3RoIC8gc2Vncyk7XG4gICAgICBpZiAocHJldkdhcCkge1xuICAgICAgICBjb25zdCBuQmFjayA9IHNUZW1wLnRhbmdlbnQuY2xvbmUoKS5uZWdhdGUoKTtcbiAgICAgICAgcHVzaFF1YWQoY3VyYlBvcywgY3VyYk5vcm0sIGN1cmJJZHgsIGxiMCwgcmIwLCBydDAsIGx0MCwgbkJhY2spO1xuICAgICAgfVxuICAgICAgY29uc3QgbmV4dEdhcCA9IHRoaXMuaXNNZWRpYW5HYXAoczEgKyB0aGlzLnRvdGFsTGVuZ3RoIC8gc2Vncyk7XG4gICAgICBpZiAobmV4dEdhcCkge1xuICAgICAgICBwdXNoUXVhZChjdXJiUG9zLCBjdXJiTm9ybSwgY3VyYklkeCwgcmIxLCBsYjEsIGx0MSwgcnQxLCBzTmV4dC50YW5nZW50KTtcbiAgICAgIH1cbiAgICB9XG5cbiAgICBjb25zdCBjdXJiR2VvID0gbmV3IFRIUkVFLkJ1ZmZlckdlb21ldHJ5KCk7XG4gICAgY3VyYkdlby5zZXRBdHRyaWJ1dGUoJ3Bvc2l0aW9uJywgbmV3IFRIUkVFLkZsb2F0MzJCdWZmZXJBdHRyaWJ1dGUoY3VyYlBvcywgMykpO1xuICAgIGN1cmJHZW8uc2V0QXR0cmlidXRlKCdub3JtYWwnLCBuZXcgVEhSRUUuRmxvYXQzMkJ1ZmZlckF0dHJpYnV0ZShjdXJiTm9ybSwgMykpO1xuICAgIGN1cmJHZW8uc2V0SW5kZXgoY3VyYklkeCk7XG4gICAgY29uc3QgY3VyYk1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhkOGNmYzQsXG4gICAgICByb3VnaG5lc3M6IDAuNzIsXG4gICAgICBtZXRhbG5lc3M6IDAuMDgsXG4gICAgICBzaWRlOiBUSFJFRS5Eb3VibGVTaWRlLFxuICAgIH0pO1xuICAgIGNvbnN0IGN1cmJNZXNoID0gbmV3IFRIUkVFLk1lc2goY3VyYkdlbywgY3VyYk1hdCk7XG4gICAgY3VyYk1lc2gucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgY3VyYk1lc2guY2FzdFNoYWRvdyA9IHRydWU7XG4gICAgdGhpcy53b3JsZEdyb3VwLmFkZChjdXJiTWVzaCk7XG5cbiAgICBjb25zdCB0dXJmR2VvID0gbmV3IFRIUkVFLkJ1ZmZlckdlb21ldHJ5KCk7XG4gICAgdHVyZkdlby5zZXRBdHRyaWJ1dGUoJ3Bvc2l0aW9uJywgbmV3IFRIUkVFLkZsb2F0MzJCdWZmZXJBdHRyaWJ1dGUodHVyZlBvcywgMykpO1xuICAgIHR1cmZHZW8uc2V0QXR0cmlidXRlKCdub3JtYWwnLCBuZXcgVEhSRUUuRmxvYXQzMkJ1ZmZlckF0dHJpYnV0ZSh0dXJmTm9ybSwgMykpO1xuICAgIHR1cmZHZW8uc2V0SW5kZXgodHVyZklkeCk7XG4gICAgY29uc3QgdHVyZk1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHgxZjVjMzQsXG4gICAgICByb3VnaG5lc3M6IDAuOSxcbiAgICAgIG1ldGFsbmVzczogMC4wMixcbiAgICAgIHNpZGU6IFRIUkVFLkRvdWJsZVNpZGUsXG4gICAgfSk7XG4gICAgY29uc3QgdHVyZk1lc2ggPSBuZXcgVEhSRUUuTWVzaCh0dXJmR2VvLCB0dXJmTWF0KTtcbiAgICB0dXJmTWVzaC5yZWNlaXZlU2hhZG93ID0gdHJ1ZTtcbiAgICB0aGlzLndvcmxkR3JvdXAuYWRkKHR1cmZNZXNoKTtcblxuICAgIC8vIEluc3RhbmNlZCBnbG93aW5nIHdhcm0tYW1iZXIgZGl2aWRlciBib2xsYXJkcyBhbG9uZyB0aGUgY2VudHJhbCBtZWRpYW5cbiAgICBjb25zdCBib2xsYXJkR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDAuMTgsIDAuNDIsIDAuMTgpO1xuICAgIGJvbGxhcmRHZW8udHJhbnNsYXRlKDAsIDAuMjEsIDApO1xuICAgIGNvbnN0IGJvbGxhcmRNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4MjYyMDMwLFxuICAgICAgcm91Z2huZXNzOiAwLjQsXG4gICAgICBtZXRhbG5lc3M6IDAuNixcbiAgICB9KTtcbiAgICBjb25zdCBjYXBHZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkoMC4yMiwgMC4xMCwgMC4yMik7XG4gICAgY2FwR2VvLnRyYW5zbGF0ZSgwLCAwLjQ0LCAwKTtcbiAgICBjb25zdCBjYXBNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmZkMjY2LFxuICAgICAgZW1pc3NpdmU6IDB4ZmZhODIyLFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDMuMCxcbiAgICB9KTtcblxuICAgIGNvbnN0IGJvbGxhcmRNYXRyaWNlczogVEhSRUUuTWF0cml4NFtdID0gW107XG4gICAgY29uc3QgZHVtbXkgPSBuZXcgVEhSRUUuT2JqZWN0M0QoKTtcbiAgICBjb25zdCBiYXNpcyA9IG5ldyBUSFJFRS5NYXRyaXg0KCk7XG4gICAgY29uc3QgYm9sbGFyZENvdW50ID0gODQ7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCBib2xsYXJkQ291bnQ7IGkrKykge1xuICAgICAgY29uc3QgcyA9IChpIC8gYm9sbGFyZENvdW50KSAqIHRoaXMudG90YWxMZW5ndGg7XG4gICAgICBpZiAodGhpcy5pc01lZGlhbkdhcChzKSkgY29udGludWU7XG4gICAgICB0aGlzLnNhbXBsZShzLCBzVGVtcCk7XG4gICAgICBkdW1teS5wb3NpdGlvbi5jb3B5KHNUZW1wLnBvcykuYWRkU2NhbGVkVmVjdG9yKHNUZW1wLnVwLCBtZWRpYW5IKTtcbiAgICAgIGJhc2lzLm1ha2VCYXNpcyhzVGVtcC5yaWdodC5jbG9uZSgpLm5lZ2F0ZSgpLCBzVGVtcC51cCwgc1RlbXAudGFuZ2VudCk7XG4gICAgICBkdW1teS5xdWF0ZXJuaW9uLnNldEZyb21Sb3RhdGlvbk1hdHJpeChiYXNpcyk7XG4gICAgICBkdW1teS5zY2FsZS5zZXQoMSwgMSwgMSk7XG4gICAgICBkdW1teS51cGRhdGVNYXRyaXgoKTtcbiAgICAgIGJvbGxhcmRNYXRyaWNlcy5wdXNoKGR1bW15Lm1hdHJpeC5jbG9uZSgpKTtcbiAgICB9XG5cbiAgICBpZiAoYm9sbGFyZE1hdHJpY2VzLmxlbmd0aCA+IDApIHtcbiAgICAgIGNvbnN0IGJvbGxhcmRJbnN0ID0gbmV3IFRIUkVFLkluc3RhbmNlZE1lc2goYm9sbGFyZEdlbywgYm9sbGFyZE1hdCwgYm9sbGFyZE1hdHJpY2VzLmxlbmd0aCk7XG4gICAgICBjb25zdCBjYXBJbnN0ID0gbmV3IFRIUkVFLkluc3RhbmNlZE1lc2goY2FwR2VvLCBjYXBNYXQsIGJvbGxhcmRNYXRyaWNlcy5sZW5ndGgpO1xuICAgICAgYm9sbGFyZE1hdHJpY2VzLmZvckVhY2goKG0sIGkpID0+IHtcbiAgICAgICAgYm9sbGFyZEluc3Quc2V0TWF0cml4QXQoaSwgbSk7XG4gICAgICAgIGNhcEluc3Quc2V0TWF0cml4QXQoaSwgbSk7XG4gICAgICB9KTtcbiAgICAgIGJvbGxhcmRJbnN0Lmluc3RhbmNlTWF0cml4Lm5lZWRzVXBkYXRlID0gdHJ1ZTtcbiAgICAgIGNhcEluc3QuaW5zdGFuY2VNYXRyaXgubmVlZHNVcGRhdGUgPSB0cnVlO1xuICAgICAgdGhpcy53b3JsZEdyb3VwLmFkZChib2xsYXJkSW5zdCwgY2FwSW5zdCk7XG4gICAgfVxuXG4gICAgLy8gVmlzdWFsIGN5YW4vYW1iZXIgY3Jvc3NvdmVyIG1hcmtlcnMgb24gdGhlIGFzcGhhbHQgaW5zaWRlIGVhY2ggbWVkaWFuIGdhcCBzbyBwbGF5ZXJzIHNwb3Qgb3BlbmluZ3MgZnJvbSBhZmFyXG4gICAgY29uc3QgY3Jvc3NHZW8gPSBuZXcgVEhSRUUuUGxhbmVHZW9tZXRyeShNRURJQU5fSEFMRl9XSURUSCAqIDEuOSwgMS44KTtcbiAgICBjcm9zc0dlby5yb3RhdGVYKC1NYXRoLlBJIC8gMik7XG4gICAgY29uc3QgY3Jvc3NNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmZkNTRmLFxuICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICBvcGFjaXR5OiAwLjU1LFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgfSk7XG4gICAgY29uc3QgY3Jvc3NNYXRzOiBUSFJFRS5NYXRyaXg0W10gPSBbXTtcbiAgICBmb3IgKGNvbnN0IGcgb2YgdGhpcy5tZWRpYW5HYXBzKSB7XG4gICAgICBmb3IgKGxldCBvZmZzZXQgPSAtMTQ7IG9mZnNldCA8PSAxNDsgb2Zmc2V0ICs9IDcpIHtcbiAgICAgICAgY29uc3Qgc2MgPSAoZy5zdGFydCArIGcuZW5kKSAqIDAuNSArIG9mZnNldDtcbiAgICAgICAgdGhpcy5zYW1wbGUoc2MsIHNUZW1wKTtcbiAgICAgICAgZHVtbXkucG9zaXRpb24uY29weShzVGVtcC5wb3MpLmFkZFNjYWxlZFZlY3RvcihzVGVtcC51cCwgMC4wNCk7XG4gICAgICAgIGJhc2lzLm1ha2VCYXNpcyhzVGVtcC5yaWdodC5jbG9uZSgpLm5lZ2F0ZSgpLCBzVGVtcC51cCwgc1RlbXAudGFuZ2VudCk7XG4gICAgICAgIGR1bW15LnF1YXRlcm5pb24uc2V0RnJvbVJvdGF0aW9uTWF0cml4KGJhc2lzKTtcbiAgICAgICAgZHVtbXkuc2NhbGUuc2V0KDEsIDEsIDEpO1xuICAgICAgICBkdW1teS51cGRhdGVNYXRyaXgoKTtcbiAgICAgICAgY3Jvc3NNYXRzLnB1c2goZHVtbXkubWF0cml4LmNsb25lKCkpO1xuICAgICAgfVxuICAgIH1cbiAgICBpZiAoY3Jvc3NNYXRzLmxlbmd0aCA+IDApIHtcbiAgICAgIGNvbnN0IGNyb3NzSW5zdCA9IG5ldyBUSFJFRS5JbnN0YW5jZWRNZXNoKGNyb3NzR2VvLCBjcm9zc01hdCwgY3Jvc3NNYXRzLmxlbmd0aCk7XG4gICAgICBjcm9zc01hdHMuZm9yRWFjaCgobSwgaSkgPT4gY3Jvc3NJbnN0LnNldE1hdHJpeEF0KGksIG0pKTtcbiAgICAgIGNyb3NzSW5zdC5pbnN0YW5jZU1hdHJpeC5uZWVkc1VwZGF0ZSA9IHRydWU7XG4gICAgICB0aGlzLndvcmxkR3JvdXAuYWRkKGNyb3NzSW5zdCk7XG4gICAgfVxuXG4gICAgLy8gT3JuYW1lbnRhbCBjb21wYWN0IHRyb3BpY2FsIHBhbG1zIHNwYWNlZCBjbGVhbmx5IGFsb25nIHRoZSBzb2xpZCBjZW50cmFsIG1lZGlhbiBzZWdtZW50c1xuICAgIGNvbnN0IHBhbG1NZXNoZXM6IFRIUkVFLk1lc2hbXSA9IFtdO1xuICAgIHBhbG1Nb2RlbC50cmF2ZXJzZSgob2JqKSA9PiB7XG4gICAgICBpZiAob2JqIGluc3RhbmNlb2YgVEhSRUUuTWVzaCkgcGFsbU1lc2hlcy5wdXNoKG9iaik7XG4gICAgfSk7XG4gICAgaWYgKHBhbG1NZXNoZXMubGVuZ3RoID4gMCkge1xuICAgICAgY29uc3QgbVBhbG1NYXRzOiBUSFJFRS5NYXRyaXg0W10gPSBbXTtcbiAgICAgIGNvbnN0IG1lZGlhblBhbG1TbG90cyA9IDI4O1xuICAgICAgZm9yIChsZXQgaSA9IDA7IGkgPCBtZWRpYW5QYWxtU2xvdHM7IGkrKykge1xuICAgICAgICBjb25zdCBzID0gKChpICsgMC41KSAvIG1lZGlhblBhbG1TbG90cykgKiB0aGlzLnRvdGFsTGVuZ3RoO1xuICAgICAgICBpZiAodGhpcy5pc01lZGlhbkdhcChzKSkgY29udGludWU7XG4gICAgICAgIGNvbnN0IGZyYWMgPSBzIC8gdGhpcy50b3RhbExlbmd0aDtcbiAgICAgICAgaWYgKE1hdGguYWJzKGZyYWMgLSAwLjApIDwgMC4wMiB8fCBNYXRoLmFicyhmcmFjIC0gMC4zMykgPCAwLjAyIHx8IE1hdGguYWJzKGZyYWMgLSAwLjY2KSA8IDAuMDIgfHwgZnJhYyA+IDAuOTgpIHtcbiAgICAgICAgICBjb250aW51ZTtcbiAgICAgICAgfVxuICAgICAgICB0aGlzLnNhbXBsZShzLCBzVGVtcCk7XG4gICAgICAgIGR1bW15LnBvc2l0aW9uLmNvcHkoc1RlbXAucG9zKS5hZGRTY2FsZWRWZWN0b3Ioc1RlbXAudXAsIG1lZGlhbkggLSAwLjA1KTtcbiAgICAgICAgZHVtbXkucm90YXRpb24uc2V0KDAsIChpICogMi4zKSAlIDYuMjgsIDApO1xuICAgICAgICBjb25zdCBzYyA9IDAuNDQgKyAoaSAlIDMpICogMC4wNDtcbiAgICAgICAgZHVtbXkuc2NhbGUuc2V0KHNjLCBzYywgc2MpO1xuICAgICAgICBkdW1teS51cGRhdGVNYXRyaXgoKTtcbiAgICAgICAgbVBhbG1NYXRzLnB1c2goZHVtbXkubWF0cml4LmNsb25lKCkpO1xuICAgICAgfVxuICAgICAgaWYgKG1QYWxtTWF0cy5sZW5ndGggPiAwKSB7XG4gICAgICAgIGZvciAoY29uc3Qgc3JjTWVzaCBvZiBwYWxtTWVzaGVzKSB7XG4gICAgICAgICAgY29uc3QgaW5zdCA9IG5ldyBUSFJFRS5JbnN0YW5jZWRNZXNoKHNyY01lc2guZ2VvbWV0cnksIHNyY01lc2gubWF0ZXJpYWwsIG1QYWxtTWF0cy5sZW5ndGgpO1xuICAgICAgICAgIG1QYWxtTWF0cy5mb3JFYWNoKChtLCBpZHgpID0+IGluc3Quc2V0TWF0cml4QXQoaWR4LCBtKSk7XG4gICAgICAgICAgaW5zdC5pbnN0YW5jZU1hdHJpeC5uZWVkc1VwZGF0ZSA9IHRydWU7XG4gICAgICAgICAgdGhpcy53b3JsZEdyb3VwLmFkZChpbnN0KTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgYnVpbGRSYW1wcyhyYW1wVHJ1Y2tNb2RlbDogVEhSRUUuR3JvdXApOiB2b2lkIHtcbiAgICBmb3IgKGNvbnN0IHIgb2YgdGhpcy5yYW1wcykge1xuICAgICAgY29uc3Qgc2FtcGxlID0gdGhpcy5zYW1wbGUoci5zKTtcbiAgICAgIGNvbnN0IHRydWNrID0gcmFtcFRydWNrTW9kZWwuY2xvbmUodHJ1ZSk7XG4gICAgICB0cnVjay50cmF2ZXJzZSgobykgPT4ge1xuICAgICAgICBpZiAobyBpbnN0YW5jZW9mIFRIUkVFLk1lc2gpIHtcbiAgICAgICAgICBvLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICAgIG8ucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgICAgIH1cbiAgICAgIH0pO1xuXG4gICAgICBjb25zdCB3b3JsZFBvcyA9IHNhbXBsZS5wb3NcbiAgICAgICAgLmNsb25lKClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihzYW1wbGUucmlnaHQsIHIubGF0ZXJhbClcbiAgICAgICAgLmFkZFNjYWxlZFZlY3RvcihzYW1wbGUudGFuZ2VudCwgMi4xKTtcbiAgICAgIHRydWNrLnBvc2l0aW9uLmNvcHkod29ybGRQb3MpO1xuICAgICAgY29uc3QgYmFzaXMgPSBuZXcgVEhSRUUuTWF0cml4NCgpLm1ha2VCYXNpcyhzYW1wbGUucmlnaHQuY2xvbmUoKS5uZWdhdGUoKSwgc2FtcGxlLnVwLCBzYW1wbGUudGFuZ2VudCk7XG4gICAgICB0cnVjay5xdWF0ZXJuaW9uLnNldEZyb21Sb3RhdGlvbk1hdHJpeChiYXNpcyk7XG4gICAgICB0aGlzLndvcmxkR3JvdXAuYWRkKHRydWNrKTtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgc2V0U3RhcnRMaWdodHMocGhhc2U6ICdpZGxlJyB8ICczJyB8ICcyJyB8ICcxJyB8ICdnbycpOiB2b2lkIHtcbiAgICBpZiAodGhpcy5zdGFydExpZ2h0TWF0cy5sZW5ndGggPT09IDApIHJldHVybjtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IHRoaXMuc3RhcnRMaWdodE1hdHMubGVuZ3RoOyBpKyspIHtcbiAgICAgIGNvbnN0IG0gPSB0aGlzLnN0YXJ0TGlnaHRNYXRzW2ldO1xuICAgICAgaWYgKHBoYXNlID09PSAnZ28nKSB7XG4gICAgICAgIG0uY29sb3Iuc2V0SGV4KDB4MjJmZjg4KTtcbiAgICAgICAgbS5lbWlzc2l2ZS5zZXRIZXgoMHgxNGZmNzIpO1xuICAgICAgICBtLmVtaXNzaXZlSW50ZW5zaXR5ID0gNC42O1xuICAgICAgfSBlbHNlIGlmIChwaGFzZSA9PT0gJzMnKSB7XG4gICAgICAgIGNvbnN0IGxpdCA9IGkgPT09IDA7XG4gICAgICAgIG0uY29sb3Iuc2V0SGV4KGxpdCA/IDB4ZmYyMjQ0IDogMHgyYTE0MWMpO1xuICAgICAgICBtLmVtaXNzaXZlLnNldEhleChsaXQgPyAweGZmMWEzMyA6IDB4MjIwODBlKTtcbiAgICAgICAgbS5lbWlzc2l2ZUludGVuc2l0eSA9IGxpdCA/IDQuMiA6IDAuMjU7XG4gICAgICB9IGVsc2UgaWYgKHBoYXNlID09PSAnMicpIHtcbiAgICAgICAgY29uc3QgbGl0ID0gaSA8PSAxO1xuICAgICAgICBtLmNvbG9yLnNldEhleChsaXQgPyAweGZmMjI0NCA6IDB4MmExNDFjKTtcbiAgICAgICAgbS5lbWlzc2l2ZS5zZXRIZXgobGl0ID8gMHhmZjFhMzMgOiAweDIyMDgwZSk7XG4gICAgICAgIG0uZW1pc3NpdmVJbnRlbnNpdHkgPSBsaXQgPyA0LjIgOiAwLjI1O1xuICAgICAgfSBlbHNlIGlmIChwaGFzZSA9PT0gJzEnKSB7XG4gICAgICAgIGNvbnN0IGxpdCA9IGkgPD0gMjtcbiAgICAgICAgbS5jb2xvci5zZXRIZXgobGl0ID8gMHhmZjIyNDQgOiAweDJhMTQxYyk7XG4gICAgICAgIG0uZW1pc3NpdmUuc2V0SGV4KGxpdCA/IDB4ZmYxYTMzIDogMHgyMjA4MGUpO1xuICAgICAgICBtLmVtaXNzaXZlSW50ZW5zaXR5ID0gbGl0ID8gNC40IDogMC4yNTtcbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIG0uY29sb3Iuc2V0SGV4KDB4M2ExYzI4KTtcbiAgICAgICAgbS5lbWlzc2l2ZS5zZXRIZXgoMHg1NTEyMjYpO1xuICAgICAgICBtLmVtaXNzaXZlSW50ZW5zaXR5ID0gMC41NTtcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGNyZWF0ZVN0YXJ0QmFubmVyVGV4dHVyZSgpOiBUSFJFRS5DYW52YXNUZXh0dXJlIHtcbiAgICBjb25zdCB3ID0gMTAyNDtcbiAgICBjb25zdCBoID0gMjU2O1xuICAgIGNvbnN0IGNhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgIGNhbnZhcy53aWR0aCA9IHc7XG4gICAgY2FudmFzLmhlaWdodCA9IGg7XG4gICAgY29uc3QgY3R4ID0gY2FudmFzLmdldENvbnRleHQoJzJkJykhO1xuXG4gICAgLy8gRGVlcCBtaWRuaWdodCBzdW5zZXQgcGFuZWwgYmFja2Ryb3BcbiAgICBjb25zdCBiZ0dyYWQgPSBjdHguY3JlYXRlTGluZWFyR3JhZGllbnQoMCwgMCwgdywgaCk7XG4gICAgYmdHcmFkLmFkZENvbG9yU3RvcCgwLCAnIzE2MGMyOCcpO1xuICAgIGJnR3JhZC5hZGRDb2xvclN0b3AoMC41LCAnIzI3MTIzZCcpO1xuICAgIGJnR3JhZC5hZGRDb2xvclN0b3AoMSwgJyMxNjBjMjgnKTtcbiAgICBjdHguZmlsbFN0eWxlID0gYmdHcmFkO1xuICAgIGN0eC5maWxsUmVjdCgwLCAwLCB3LCBoKTtcblxuICAgIC8vIFRvcCAmIGJvdHRvbSBuZW9uIGFjY2VudCBiYXJzXG4gICAgY29uc3QgYmFyR3JhZCA9IGN0eC5jcmVhdGVMaW5lYXJHcmFkaWVudCgwLCAwLCB3LCAwKTtcbiAgICBiYXJHcmFkLmFkZENvbG9yU3RvcCgwLCAnIzAwZjBmZicpO1xuICAgIGJhckdyYWQuYWRkQ29sb3JTdG9wKDAuNSwgJyNmZmJlNTUnKTtcbiAgICBiYXJHcmFkLmFkZENvbG9yU3RvcCgxLCAnI2ZmMmU5MycpO1xuICAgIGN0eC5maWxsU3R5bGUgPSBiYXJHcmFkO1xuICAgIGN0eC5maWxsUmVjdCgwLCAwLCB3LCAxNCk7XG4gICAgY3R4LmZpbGxSZWN0KDAsIGggLSAxNCwgdywgMTQpO1xuXG4gICAgLy8gQ2hlY2tlcmVkIHJhY2luZyBzdHJpcHMgb24gbGVmdCBhbmQgcmlnaHQgZWRnZXNcbiAgICBjb25zdCBzcSA9IDIyO1xuICAgIGZvciAobGV0IHJvdyA9IDA7IHJvdyA8IDEwOyByb3crKykge1xuICAgICAgZm9yIChsZXQgY29sID0gMDsgY29sIDwgMzsgY29sKyspIHtcbiAgICAgICAgY29uc3QgaXNXaGl0ZSA9IChyb3cgKyBjb2wpICUgMiA9PT0gMDtcbiAgICAgICAgY3R4LmZpbGxTdHlsZSA9IGlzV2hpdGUgPyAncmdiYSgyNTUsMjU1LDI1NSwwLjkpJyA6ICdyZ2JhKDE4LDEyLDMwLDAuOSknO1xuICAgICAgICBjdHguZmlsbFJlY3QoMTQgKyBjb2wgKiBzcSwgMjAgKyByb3cgKiBzcSwgc3EsIHNxKTtcbiAgICAgICAgY3R4LmZpbGxSZWN0KHcgLSAxNCAtIChjb2wgKyAxKSAqIHNxLCAyMCArIHJvdyAqIHNxLCBzcSwgc3EpO1xuICAgICAgfVxuICAgIH1cblxuICAgIC8vIFN1YnRsZSBzcGVlZCBsaW5lcyBiZWhpbmQgdGV4dFxuICAgIGN0eC5zdHJva2VTdHlsZSA9ICdyZ2JhKDAsIDI0MCwgMjU1LCAwLjIyKSc7XG4gICAgY3R4LmxpbmVXaWR0aCA9IDM7XG4gICAgY3R4LmJlZ2luUGF0aCgpO1xuICAgIGN0eC5tb3ZlVG8oOTYsIDU0KTtcbiAgICBjdHgubGluZVRvKHcgLSA5NiwgNTQpO1xuICAgIGN0eC5tb3ZlVG8oOTYsIGggLSA1NCk7XG4gICAgY3R4LmxpbmVUbyh3IC0gOTYsIGggLSA1NCk7XG4gICAgY3R4LnN0cm9rZSgpO1xuXG4gICAgLy8gTWFpbiBib2xkIGhlYWRsaW5lOiBKVU5JT1JTIE1PVE8gUkFDSU5HXG4gICAgY3R4LnRleHRBbGlnbiA9ICdjZW50ZXInO1xuICAgIGN0eC50ZXh0QmFzZWxpbmUgPSAnbWlkZGxlJztcbiAgICBjdHguZm9udCA9ICc3MDAgNzJweCBDaGFrcmFQZXRjaCwgc3lzdGVtLXVpLCBzYW5zLXNlcmlmJztcbiAgICBjdHguc2hhZG93Q29sb3IgPSAncmdiYSgyNTUsIDQ2LCAxNDcsIDAuODUpJztcbiAgICBjdHguc2hhZG93Qmx1ciA9IDE4O1xuICAgIGN0eC5maWxsU3R5bGUgPSAnI2ZmZjVkYSc7XG4gICAgY3R4LmZpbGxUZXh0KCdKVU5JT1JTIE1PVE8gUkFDSU5HJywgdyAqIDAuNSwgaCAqIDAuNDgpO1xuXG4gICAgLy8gU3VidGxlIHN1Yi1zdHJpcGVcbiAgICBjdHguc2hhZG93Qmx1ciA9IDg7XG4gICAgY3R4LnNoYWRvd0NvbG9yID0gJ3JnYmEoMCwgMjQwLCAyNTUsIDAuOCknO1xuICAgIGN0eC5mb250ID0gJzcwMCAyMnB4IENoYWtyYVBldGNoLCBzeXN0ZW0tdWksIHNhbnMtc2VyaWYnO1xuICAgIGN0eC5maWxsU3R5bGUgPSAnIzAwZjBmZic7XG4gICAgY3R4LmZpbGxUZXh0KCdMQVJHQURBIE9GSUNJQUwgIFx1MjAyMiAgQ0lSQ1VJVE8gQ09TVEVJUk8nLCB3ICogMC41LCBoICogMC43OCk7XG5cbiAgICBjb25zdCB0ZXggPSBuZXcgVEhSRUUuQ2FudmFzVGV4dHVyZShjYW52YXMpO1xuICAgIHRleC5jb2xvclNwYWNlID0gVEhSRUUuU1JHQkNvbG9yU3BhY2U7XG4gICAgdGV4LmFuaXNvdHJvcHkgPSA4O1xuICAgIHJldHVybiB0ZXg7XG4gIH1cblxuICBwcml2YXRlIGJ1aWxkU3RhcnRpbmdHcmlkTWFya2luZ3MoKTogdm9pZCB7XG4gICAgLy8gMS4gQ3Jpc3AgY2hlY2tlcmVkIHN0YXJ0L2ZpbmlzaCBsaW5lIGFjcm9zcyB0aGUgcmlnaHQgY2FycmlhZ2V3YXkganVzdCBiZW5lYXRoIHRoZSBnYW50cnlcbiAgICBjb25zdCBjaGVja0NhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgIGNoZWNrQ2FudmFzLndpZHRoID0gMjU2O1xuICAgIGNoZWNrQ2FudmFzLmhlaWdodCA9IDY0O1xuICAgIGNvbnN0IGNjdHggPSBjaGVja0NhbnZhcy5nZXRDb250ZXh0KCcyZCcpITtcbiAgICBjb25zdCBjb2xzID0gMTY7XG4gICAgY29uc3Qgcm93cyA9IDQ7XG4gICAgY29uc3QgY3cgPSBjaGVja0NhbnZhcy53aWR0aCAvIGNvbHM7XG4gICAgY29uc3QgY2ggPSBjaGVja0NhbnZhcy5oZWlnaHQgLyByb3dzO1xuICAgIGZvciAobGV0IHIgPSAwOyByIDwgcm93czsgcisrKSB7XG4gICAgICBmb3IgKGxldCBjID0gMDsgYyA8IGNvbHM7IGMrKykge1xuICAgICAgICBjY3R4LmZpbGxTdHlsZSA9IChyICsgYykgJSAyID09PSAwID8gJyNmOGZhZmMnIDogJyMxNDExMWMnO1xuICAgICAgICBjY3R4LmZpbGxSZWN0KGMgKiBjdywgciAqIGNoLCBjdywgY2gpO1xuICAgICAgfVxuICAgIH1cbiAgICBjb25zdCBjaGVja1RleCA9IG5ldyBUSFJFRS5DYW52YXNUZXh0dXJlKGNoZWNrQ2FudmFzKTtcbiAgICBjaGVja1RleC5jb2xvclNwYWNlID0gVEhSRUUuU1JHQkNvbG9yU3BhY2U7XG5cbiAgICBjb25zdCBsaW5lVyA9IFJPQURfSEFMRl9XSURUSCAtIE1FRElBTl9IQUxGX1dJRFRIIC0gMC42O1xuICAgIGNvbnN0IGxpbmVHZW8gPSBuZXcgVEhSRUUuUGxhbmVHZW9tZXRyeShsaW5lVywgMi4yKTtcbiAgICBsaW5lR2VvLnJvdGF0ZVgoLU1hdGguUEkgLyAyKTtcbiAgICBjb25zdCBsaW5lTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIG1hcDogY2hlY2tUZXgsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuOTQsXG4gICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICB9KTtcbiAgICBjb25zdCBsaW5lU2FtcGxlID0gdGhpcy5zYW1wbGUoU1RBUlRfR0FOVFJZX1MgLSAzLjApO1xuICAgIGNvbnN0IGxpbmVNZXNoID0gbmV3IFRIUkVFLk1lc2gobGluZUdlbywgbGluZU1hdCk7XG4gICAgbGluZU1lc2gucG9zaXRpb25cbiAgICAgIC5jb3B5KGxpbmVTYW1wbGUucG9zKVxuICAgICAgLmFkZFNjYWxlZFZlY3RvcihsaW5lU2FtcGxlLnJpZ2h0LCBDQVJSSUFHRVdBWV9DRU5URVIpXG4gICAgICAuYWRkU2NhbGVkVmVjdG9yKGxpbmVTYW1wbGUudXAsIDAuMDQpO1xuICAgIGNvbnN0IGxpbmVCYXNpcyA9IG5ldyBUSFJFRS5NYXRyaXg0KCkubWFrZUJhc2lzKFxuICAgICAgbGluZVNhbXBsZS5yaWdodC5jbG9uZSgpLm5lZ2F0ZSgpLFxuICAgICAgbGluZVNhbXBsZS51cCxcbiAgICAgIGxpbmVTYW1wbGUudGFuZ2VudFxuICAgICk7XG4gICAgbGluZU1lc2gucXVhdGVybmlvbi5zZXRGcm9tUm90YXRpb25NYXRyaXgobGluZUJhc2lzKTtcbiAgICB0aGlzLndvcmxkR3JvdXAuYWRkKGxpbmVNZXNoKTtcblxuICAgIC8vIDIuIFBhaW50ZWQgd2hpdGUgTW90b0dQLXN0eWxlIHN0YXJ0aW5nIGdyaWQgYm94ZXMgKDYgc3RhZ2dlcmVkIHNsb3RzIG9uIHJpZ2h0IGNhcnJpYWdld2F5KVxuICAgIGNvbnN0IGJveENhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgIGJveENhbnZhcy53aWR0aCA9IDEyODtcbiAgICBib3hDYW52YXMuaGVpZ2h0ID0gMTkyO1xuICAgIGNvbnN0IGJjdHggPSBib3hDYW52YXMuZ2V0Q29udGV4dCgnMmQnKSE7XG4gICAgYmN0eC5jbGVhclJlY3QoMCwgMCwgMTI4LCAxOTIpO1xuICAgIGJjdHguZmlsbFN0eWxlID0gJ3JnYmEoMjU1LCAyNTUsIDI1NSwgMC44OCknO1xuICAgIC8vIEZyb250IGJhciArIHNpZGUgYnJhY2tldHMgZm9ybWluZyBhIGNsZWFuIHJhY2luZyBncmlkIGJveFxuICAgIGJjdHguZmlsbFJlY3QoMTAsIDgsIDEwOCwgMTQpO1xuICAgIGJjdHguZmlsbFJlY3QoMTAsIDgsIDEyLCAxMzApO1xuICAgIGJjdHguZmlsbFJlY3QoMTA2LCA4LCAxMiwgMTMwKTtcbiAgICBjb25zdCBib3hUZXggPSBuZXcgVEhSRUUuQ2FudmFzVGV4dHVyZShib3hDYW52YXMpO1xuICAgIGJveFRleC5jb2xvclNwYWNlID0gVEhSRUUuU1JHQkNvbG9yU3BhY2U7XG5cbiAgICBjb25zdCBib3hHZW8gPSBuZXcgVEhSRUUuUGxhbmVHZW9tZXRyeSgyLjYsIDMuOCk7XG4gICAgYm94R2VvLnJvdGF0ZVgoLU1hdGguUEkgLyAyKTtcbiAgICBib3hHZW8ucm90YXRlWShNYXRoLlBJKTtcbiAgICBjb25zdCBib3hNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgbWFwOiBib3hUZXgsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuOSxcbiAgICAgIGRlcHRoV3JpdGU6IGZhbHNlLFxuICAgIH0pO1xuXG4gICAgY29uc3QgZ3JpZFNsb3RzID0gW1xuICAgICAgeyBzOiA0MCwgbGF0OiA1LjggfSxcbiAgICAgIHsgczogMzQsIGxhdDogMTIuNiB9LFxuICAgICAgeyBzOiAyOCwgbGF0OiA1LjggfSxcbiAgICAgIHsgczogMjIsIGxhdDogMTIuNiB9LFxuICAgICAgeyBzOiAxNiwgbGF0OiA1LjggfSxcbiAgICAgIHsgczogMTAsIGxhdDogMTIuNiB9LFxuICAgIF07XG4gICAgZm9yIChjb25zdCBzbG90IG9mIGdyaWRTbG90cykge1xuICAgICAgY29uc3QgZ3MgPSB0aGlzLnNhbXBsZShzbG90LnMgKyAwLjUpO1xuICAgICAgY29uc3QgYm0gPSBuZXcgVEhSRUUuTWVzaChib3hHZW8sIGJveE1hdCk7XG4gICAgICBibS5wb3NpdGlvblxuICAgICAgICAuY29weShncy5wb3MpXG4gICAgICAgIC5hZGRTY2FsZWRWZWN0b3IoZ3MucmlnaHQsIHNsb3QubGF0KVxuICAgICAgICAuYWRkU2NhbGVkVmVjdG9yKGdzLnVwLCAwLjAzOCk7XG4gICAgICBjb25zdCBiQmFzaXMgPSBuZXcgVEhSRUUuTWF0cml4NCgpLm1ha2VCYXNpcyhncy5yaWdodC5jbG9uZSgpLm5lZ2F0ZSgpLCBncy51cCwgZ3MudGFuZ2VudCk7XG4gICAgICBibS5xdWF0ZXJuaW9uLnNldEZyb21Sb3RhdGlvbk1hdHJpeChiQmFzaXMpO1xuICAgICAgdGhpcy53b3JsZEdyb3VwLmFkZChibSk7XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBidWlsZEFyY2hlcygpOiB2b2lkIHtcbiAgICBjb25zdCBwaWxsYXJNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4MWExNDI4LFxuICAgICAgbWV0YWxuZXNzOiAwLjcsXG4gICAgICByb3VnaG5lc3M6IDAuMjUsXG4gICAgfSk7XG4gICAgY29uc3QgbmVvbkN5YW4gPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4MDBmMGZmLFxuICAgICAgZW1pc3NpdmU6IDB4MDBmMGZmLFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDIuNixcbiAgICB9KTtcbiAgICBjb25zdCBuZW9uUGluayA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhmZjJlOTMsXG4gICAgICBlbWlzc2l2ZTogMHhmZjJlOTMsXG4gICAgICBlbWlzc2l2ZUludGVuc2l0eTogMi42LFxuICAgIH0pO1xuXG4gICAgY29uc3QgYXJjaFBvc2l0aW9ucyA9IFtTVEFSVF9HQU5UUllfUywgMC4zMyAqIHRoaXMudG90YWxMZW5ndGgsIDAuNjYgKiB0aGlzLnRvdGFsTGVuZ3RoXTtcbiAgICBjb25zdCBvdXRlclNwYW4gPSAoUk9BRF9IQUxGX1dJRFRIICsgU0lERVdBTEtfV0lEVEgpICogMiArIDIuNDtcblxuICAgIGNvbnN0IHBpbGxhckdlbyA9IG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgwLjk1LCAxMS4yLCAwLjk1KTtcbiAgICBjb25zdCB0b3BCZWFtR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KG91dGVyU3BhbiArIDEuMiwgMS40LCAxLjE1KTtcbiAgICBjb25zdCBuZW9uU3RyaXBHZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkob3V0ZXJTcGFuICsgMC40LCAwLjM4LCAxLjI4KTtcblxuICAgIGFyY2hQb3NpdGlvbnMuZm9yRWFjaCgoYXJjaFMsIGlkeCkgPT4ge1xuICAgICAgY29uc3Qgc2FtcGxlID0gdGhpcy5zYW1wbGUoYXJjaFMpO1xuICAgICAgY29uc3QgZyA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuXG4gICAgICBjb25zdCBsZWZ0UCA9IG5ldyBUSFJFRS5NZXNoKHBpbGxhckdlbywgcGlsbGFyTWF0KTtcbiAgICAgIGxlZnRQLnBvc2l0aW9uLnNldCgtb3V0ZXJTcGFuICogMC41LCA1LjYsIDApO1xuICAgICAgY29uc3QgcmlnaHRQID0gbmV3IFRIUkVFLk1lc2gocGlsbGFyR2VvLCBwaWxsYXJNYXQpO1xuICAgICAgcmlnaHRQLnBvc2l0aW9uLnNldChvdXRlclNwYW4gKiAwLjUsIDUuNiwgMCk7XG5cbiAgICAgIGNvbnN0IHRvcEJlYW0gPSBuZXcgVEhSRUUuTWVzaCh0b3BCZWFtR2VvLCBwaWxsYXJNYXQpO1xuICAgICAgdG9wQmVhbS5wb3NpdGlvbi5zZXQoMCwgMTAuOSwgMCk7XG5cbiAgICAgIGNvbnN0IG5lb25TdHJpcCA9IG5ldyBUSFJFRS5NZXNoKFxuICAgICAgICBuZW9uU3RyaXBHZW8sXG4gICAgICAgIGlkeCA9PT0gMCA/IG5lb25QaW5rIDogbmVvbkN5YW5cbiAgICAgICk7XG4gICAgICBuZW9uU3RyaXAucG9zaXRpb24uc2V0KDAsIDEwLjI1LCAwKTtcblxuICAgICAgZy5hZGQobGVmdFAsIHJpZ2h0UCwgdG9wQmVhbSwgbmVvblN0cmlwKTtcblxuICAgICAgLy8gU3RhcnRpbmcgZ2FudHJ5IG92ZXJoZWFkIHNpZ24gKFwiSlVOSU9SUyBNT1RPIFJBQ0lOR1wiKSArIDQgbGF1bmNoIGxpZ2h0cyBjZW50ZXJlZCBvdmVyIHRoZSByaWdodCBjYXJyaWFnZXdheVxuICAgICAgaWYgKGlkeCA9PT0gMCkge1xuICAgICAgICBjb25zdCBzaWduVGV4ID0gdGhpcy5jcmVhdGVTdGFydEJhbm5lclRleHR1cmUoKTtcbiAgICAgICAgY29uc3Qgc2lnblcgPSAxNi40O1xuICAgICAgICBjb25zdCBzaWduSCA9IDMuMjtcbiAgICAgICAgLy8gTG9jYWwgLVggbWFwcyB0byArc2FtcGxlLnJpZ2h0IChyaWdodCBjYXJyaWFnZXdheSB3aGVyZSB0aGUgZ3JpZCBsaW5lcyB1cClcbiAgICAgICAgY29uc3Qgc2lnbkNlbnRlclggPSAtQ0FSUklBR0VXQVlfQ0VOVEVSO1xuXG4gICAgICAgIGNvbnN0IHNpZ25GcmFtZSA9IG5ldyBUSFJFRS5NZXNoKFxuICAgICAgICAgIG5ldyBUSFJFRS5Cb3hHZW9tZXRyeShzaWduVyArIDAuNDUsIHNpZ25IICsgMC4zNSwgMC42KSxcbiAgICAgICAgICBwaWxsYXJNYXRcbiAgICAgICAgKTtcbiAgICAgICAgc2lnbkZyYW1lLnBvc2l0aW9uLnNldChzaWduQ2VudGVyWCwgOC44LCAwKTtcbiAgICAgICAgZy5hZGQoc2lnbkZyYW1lKTtcblxuICAgICAgICBjb25zdCBzaWduTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgICAgICBtYXA6IHNpZ25UZXgsXG4gICAgICAgICAgZW1pc3NpdmU6IDB4ZmZmZmZmLFxuICAgICAgICAgIGVtaXNzaXZlTWFwOiBzaWduVGV4LFxuICAgICAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiAwLjk1LFxuICAgICAgICAgIHJvdWdobmVzczogMC4zNSxcbiAgICAgICAgICBtZXRhbG5lc3M6IDAuMSxcbiAgICAgICAgfSk7XG4gICAgICAgIGNvbnN0IHNpZ25QbGFuZUdlbyA9IG5ldyBUSFJFRS5QbGFuZUdlb21ldHJ5KHNpZ25XLCBzaWduSCk7XG5cbiAgICAgICAgLy8gRnJvbnQgZmFjZSBmYWNpbmcgLVogKGRpcmVjdGx5IHRvd2FyZCB0aGUgYmlrZXMgbGluZWQgdXAgb24gdGhlIHN0YXJ0aW5nIGdyaWQpXG4gICAgICAgIGNvbnN0IGZyb250RmFjZSA9IG5ldyBUSFJFRS5NZXNoKHNpZ25QbGFuZUdlbywgc2lnbk1hdCk7XG4gICAgICAgIGZyb250RmFjZS5wb3NpdGlvbi5zZXQoc2lnbkNlbnRlclgsIDguOCwgLTAuMzQpO1xuICAgICAgICBmcm9udEZhY2Uucm90YXRpb24ueSA9IE1hdGguUEk7XG4gICAgICAgIGcuYWRkKGZyb250RmFjZSk7XG5cbiAgICAgICAgLy8gQmFjayBmYWNlIGZhY2luZyArWlxuICAgICAgICBjb25zdCBiYWNrRmFjZSA9IG5ldyBUSFJFRS5NZXNoKHNpZ25QbGFuZUdlbywgc2lnbk1hdCk7XG4gICAgICAgIGJhY2tGYWNlLnBvc2l0aW9uLnNldChzaWduQ2VudGVyWCwgOC44LCAwLjM0KTtcbiAgICAgICAgZy5hZGQoYmFja0ZhY2UpO1xuXG4gICAgICAgIC8vIDQgU3RhcnRpbmcgbGlnaHQgcG9kcyBzdXNwZW5kZWQganVzdCBiZWxvdyB0aGUgc2lnbiBib2FyZFxuICAgICAgICBjb25zdCBwb2RIb3VzaW5nID0gbmV3IFRIUkVFLk1lc2goXG4gICAgICAgICAgbmV3IFRIUkVFLkJveEdlb21ldHJ5KDQuNiwgMC44MiwgMC41KSxcbiAgICAgICAgICBwaWxsYXJNYXRcbiAgICAgICAgKTtcbiAgICAgICAgcG9kSG91c2luZy5wb3NpdGlvbi5zZXQoc2lnbkNlbnRlclgsIDYuNjUsIC0wLjE4KTtcbiAgICAgICAgZy5hZGQocG9kSG91c2luZyk7XG5cbiAgICAgICAgY29uc3QgYnVsYkdlbyA9IG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMjYsIDAuMjYsIDAuMTYsIDE2KTtcbiAgICAgICAgYnVsYkdlby5yb3RhdGVYKE1hdGguUEkgLyAyKTtcbiAgICAgICAgdGhpcy5zdGFydExpZ2h0TWF0cyA9IFtdO1xuICAgICAgICBmb3IgKGxldCBsaSA9IDA7IGxpIDwgNDsgbGkrKykge1xuICAgICAgICAgIGNvbnN0IGxpZ2h0TWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgICAgICAgIGNvbG9yOiAweDNhMWMyOCxcbiAgICAgICAgICAgIGVtaXNzaXZlOiAweDU1MTIyNixcbiAgICAgICAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiAwLjU1LFxuICAgICAgICAgICAgcm91Z2huZXNzOiAwLjIsXG4gICAgICAgICAgfSk7XG4gICAgICAgICAgdGhpcy5zdGFydExpZ2h0TWF0cy5wdXNoKGxpZ2h0TWF0KTtcbiAgICAgICAgICBjb25zdCBidWxiID0gbmV3IFRIUkVFLk1lc2goYnVsYkdlbywgbGlnaHRNYXQpO1xuICAgICAgICAgIC8vIEFycmFuZ2UgbGVmdC10by1yaWdodCBmcm9tIHBsYXllcidzIHZpZXdwb2ludCAocmVtZW1iZXIgbG9jYWwgLVggaXMgcGxheWVyJ3MgcmlnaHQpXG4gICAgICAgICAgY29uc3Qgb2Zmc2V0WCA9ICgxLjUgLSBsaSkgKiAxLjA1O1xuICAgICAgICAgIGJ1bGIucG9zaXRpb24uc2V0KHNpZ25DZW50ZXJYICsgb2Zmc2V0WCwgNi42NSwgLTAuNDUpO1xuICAgICAgICAgIGcuYWRkKGJ1bGIpO1xuICAgICAgICB9XG4gICAgICB9XG5cbiAgICAgIGcucG9zaXRpb24uY29weShzYW1wbGUucG9zKTtcbiAgICAgIGNvbnN0IGJhc2lzID0gbmV3IFRIUkVFLk1hdHJpeDQoKS5tYWtlQmFzaXMoc2FtcGxlLnJpZ2h0LmNsb25lKCkubmVnYXRlKCksIHNhbXBsZS51cCwgc2FtcGxlLnRhbmdlbnQpO1xuICAgICAgZy5xdWF0ZXJuaW9uLnNldEZyb21Sb3RhdGlvbk1hdHJpeChiYXNpcyk7XG4gICAgICB0aGlzLndvcmxkR3JvdXAuYWRkKGcpO1xuICAgIH0pO1xuXG4gICAgdGhpcy5idWlsZFN0YXJ0aW5nR3JpZE1hcmtpbmdzKCk7XG4gIH1cblxuICBwcml2YXRlIGJ1aWxkU3RyZWV0bGlnaHRzKCk6IHZvaWQge1xuICAgIGNvbnN0IGNvdW50ID0gNzI7XG4gICAgY29uc3QgcG9sZUdlbyA9IG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMTIsIDAuMTgsIDkuMiwgNik7XG4gICAgcG9sZUdlby50cmFuc2xhdGUoMCwgNC42LCAwKTtcbiAgICBjb25zdCBwb2xlTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHsgY29sb3I6IDB4MjYyMjM0LCBtZXRhbG5lc3M6IDAuNywgcm91Z2huZXNzOiAwLjM1IH0pO1xuXG4gICAgY29uc3QgbGFtcEdlbyA9IG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgxLjUsIDAuMjQsIDAuNDUpO1xuICAgIGNvbnN0IGxhbXBNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmZlNGI1LFxuICAgICAgZW1pc3NpdmU6IDB4ZmZhYTQ0LFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDMuNCxcbiAgICB9KTtcblxuICAgIGNvbnN0IHBvbGVzID0gbmV3IFRIUkVFLkluc3RhbmNlZE1lc2gocG9sZUdlbywgcG9sZU1hdCwgY291bnQgKiAyKTtcbiAgICBjb25zdCBsYW1wcyA9IG5ldyBUSFJFRS5JbnN0YW5jZWRNZXNoKGxhbXBHZW8sIGxhbXBNYXQsIGNvdW50ICogMik7XG4gICAgY29uc3QgZHVtbXkgPSBuZXcgVEhSRUUuT2JqZWN0M0QoKTtcbiAgICBjb25zdCBzVGVtcCA9IHRoaXMuc2FtcGxlKDApO1xuICAgIGNvbnN0IGJhc2lzID0gbmV3IFRIUkVFLk1hdHJpeDQoKTtcbiAgICBjb25zdCBwb2xlRGlzdCA9IFJPQURfSEFMRl9XSURUSCArIFNJREVXQUxLX1dJRFRIICsgMC43O1xuXG4gICAgbGV0IGlkeCA9IDA7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCBjb3VudDsgaSsrKSB7XG4gICAgICBjb25zdCBzID0gKGkgLyBjb3VudCkgKiB0aGlzLnRvdGFsTGVuZ3RoO1xuICAgICAgdGhpcy5zYW1wbGUocywgc1RlbXApO1xuICAgICAgYmFzaXMubWFrZUJhc2lzKHNUZW1wLnJpZ2h0LmNsb25lKCkubmVnYXRlKCksIHNUZW1wLnVwLCBzVGVtcC50YW5nZW50KTtcblxuICAgICAgZm9yIChjb25zdCBzaWRlIG9mIFstMSwgMV0pIHtcbiAgICAgICAgY29uc3QgYmFzZVBvcyA9IHNUZW1wLnBvcy5jbG9uZSgpLmFkZFNjYWxlZFZlY3RvcihzVGVtcC5yaWdodCwgc2lkZSAqIHBvbGVEaXN0KTtcbiAgICAgICAgZHVtbXkucG9zaXRpb24uY29weShiYXNlUG9zKTtcbiAgICAgICAgZHVtbXkucXVhdGVybmlvbi5zZXRGcm9tUm90YXRpb25NYXRyaXgoYmFzaXMpO1xuICAgICAgICBkdW1teS5zY2FsZS5zZXQoMSwgMSwgMSk7XG4gICAgICAgIGR1bW15LnVwZGF0ZU1hdHJpeCgpO1xuICAgICAgICBwb2xlcy5zZXRNYXRyaXhBdChpZHgsIGR1bW15Lm1hdHJpeCk7XG5cbiAgICAgICAgY29uc3QgbGFtcFBvcyA9IGJhc2VQb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3Ioc1RlbXAucmlnaHQsIC1zaWRlICogMS4xKTtcbiAgICAgICAgbGFtcFBvcy55ICs9IDkuMDtcbiAgICAgICAgZHVtbXkucG9zaXRpb24uY29weShsYW1wUG9zKTtcbiAgICAgICAgZHVtbXkudXBkYXRlTWF0cml4KCk7XG4gICAgICAgIGxhbXBzLnNldE1hdHJpeEF0KGlkeCwgZHVtbXkubWF0cml4KTtcbiAgICAgICAgaWR4Kys7XG4gICAgICB9XG4gICAgfVxuICAgIHBvbGVzLmluc3RhbmNlTWF0cml4Lm5lZWRzVXBkYXRlID0gdHJ1ZTtcbiAgICBsYW1wcy5pbnN0YW5jZU1hdHJpeC5uZWVkc1VwZGF0ZSA9IHRydWU7XG4gICAgdGhpcy53b3JsZEdyb3VwLmFkZChwb2xlcywgbGFtcHMpO1xuICB9XG5cbiAgcHJpdmF0ZSBidWlsZFBhbG1UcmVlcyhwYWxtTW9kZWw6IFRIUkVFLkdyb3VwKTogdm9pZCB7XG4gICAgY29uc3QgbWVzaGVzOiBUSFJFRS5NZXNoW10gPSBbXTtcbiAgICBwYWxtTW9kZWwudHJhdmVyc2UoKG9iaikgPT4ge1xuICAgICAgaWYgKG9iaiBpbnN0YW5jZW9mIFRIUkVFLk1lc2gpIG1lc2hlcy5wdXNoKG9iaik7XG4gICAgfSk7XG4gICAgaWYgKG1lc2hlcy5sZW5ndGggPT09IDApIHJldHVybjtcblxuICAgIGNvbnN0IHBsYWNlbWVudHM6IFRIUkVFLk1hdHJpeDRbXSA9IFtdO1xuICAgIGNvbnN0IGR1bW15ID0gbmV3IFRIUkVFLk9iamVjdDNEKCk7XG4gICAgY29uc3Qgc1RlbXAgPSB0aGlzLnNhbXBsZSgwKTtcbiAgICBjb25zdCBtaW5EaXN0ID0gUk9BRF9IQUxGX1dJRFRIICsgU0lERVdBTEtfV0lEVEggKyAzLjI7XG5cbiAgICBjb25zdCBjb3VudCA9IDk1O1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgY291bnQ7IGkrKykge1xuICAgICAgY29uc3QgcyA9IChpIC8gY291bnQpICogdGhpcy50b3RhbExlbmd0aCArIDcuMDtcbiAgICAgIHRoaXMuc2FtcGxlKHMsIHNUZW1wKTtcbiAgICAgIGZvciAoY29uc3Qgc2lkZSBvZiBbLTEsIDFdKSB7XG4gICAgICAgIGlmIChzaWRlID09PSAtMSAmJiBpICUgMyA9PT0gMSkgY29udGludWU7XG4gICAgICAgIGNvbnN0IGRpc3QgPSBtaW5EaXN0ICsgKChpICogMzcpICUgMTApICogMC43O1xuICAgICAgICBjb25zdCBwb3MgPSBzVGVtcC5wb3MuY2xvbmUoKS5hZGRTY2FsZWRWZWN0b3Ioc1RlbXAucmlnaHQsIHNpZGUgKiBkaXN0KTtcbiAgICAgICAgcG9zLnkgPSBNYXRoLm1heCgtMC4zNSwgcG9zLnkgLSAwLjYpO1xuXG4gICAgICAgIGR1bW15LnBvc2l0aW9uLmNvcHkocG9zKTtcbiAgICAgICAgZHVtbXkucm90YXRpb24uc2V0KDAsICgoaSAqIDEuNyArIHNpZGUpICUgNi4yOCksIDApO1xuICAgICAgICBjb25zdCBzYyA9IDAuODUgKyAoKGkgKiAxOSkgJSAxMCkgKiAwLjA0NTtcbiAgICAgICAgZHVtbXkuc2NhbGUuc2V0KHNjLCBzYywgc2MpO1xuICAgICAgICBkdW1teS51cGRhdGVNYXRyaXgoKTtcbiAgICAgICAgcGxhY2VtZW50cy5wdXNoKGR1bW15Lm1hdHJpeC5jbG9uZSgpKTtcbiAgICAgIH1cbiAgICB9XG5cbiAgICBmb3IgKGNvbnN0IHNyY01lc2ggb2YgbWVzaGVzKSB7XG4gICAgICBjb25zdCBpbnN0ID0gbmV3IFRIUkVFLkluc3RhbmNlZE1lc2goc3JjTWVzaC5nZW9tZXRyeSwgc3JjTWVzaC5tYXRlcmlhbCwgcGxhY2VtZW50cy5sZW5ndGgpO1xuICAgICAgZm9yIChsZXQgaSA9IDA7IGkgPCBwbGFjZW1lbnRzLmxlbmd0aDsgaSsrKSB7XG4gICAgICAgIGluc3Quc2V0TWF0cml4QXQoaSwgcGxhY2VtZW50c1tpXSk7XG4gICAgICB9XG4gICAgICBpbnN0Lmluc3RhbmNlTWF0cml4Lm5lZWRzVXBkYXRlID0gdHJ1ZTtcbiAgICAgIGluc3QuY2FzdFNoYWRvdyA9IGZhbHNlO1xuICAgICAgdGhpcy53b3JsZEdyb3VwLmFkZChpbnN0KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGJ1aWxkQnVpbGRpbmdXaW5kb3dFbWlzc2l2ZU1hcCgpOiBUSFJFRS5DYW52YXNUZXh0dXJlIHtcbiAgICBjb25zdCBzaXplID0gMjU2O1xuICAgIGNvbnN0IGNhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgIGNhbnZhcy53aWR0aCA9IHNpemU7XG4gICAgY2FudmFzLmhlaWdodCA9IHNpemU7XG4gICAgY29uc3QgY3R4ID0gY2FudmFzLmdldENvbnRleHQoJzJkJykhO1xuICAgIGN0eC5maWxsU3R5bGUgPSAnIzAwMDAwMCc7XG4gICAgY3R4LmZpbGxSZWN0KDAsIDAsIHNpemUsIHNpemUpO1xuXG4gICAgY29uc3QgY29scyA9IDg7XG4gICAgY29uc3Qgcm93cyA9IDEyO1xuICAgIGNvbnN0IGNlbGxXID0gc2l6ZSAvIGNvbHM7XG4gICAgY29uc3QgY2VsbEggPSBzaXplIC8gcm93cztcbiAgICBjb25zdCB0b25lcyA9IFsnI2ZmY2Y3OCcsICcjZmZlNGE4JywgJyNmZjliNmEnLCAnIzhjZjBmZicsICcjZmZjNGQ2J107XG5cbiAgICBmb3IgKGxldCByID0gMDsgciA8IHJvd3M7IHIrKykge1xuICAgICAgZm9yIChsZXQgYyA9IDA7IGMgPCBjb2xzOyBjKyspIHtcbiAgICAgICAgLy8gRGV0ZXJtaW5pc3RpYyBsaXZlbHkgcGF0dGVybiBvZiBsaXQgdnMgdW5saXQgd2luZG93c1xuICAgICAgICBjb25zdCBoYXNoID0gKHIgKiAzNyArIGMgKiAxNyArIHIgKiBjICogMTMpICUgMTAwO1xuICAgICAgICBpZiAoaGFzaCA8IDQ2KSBjb250aW51ZTtcbiAgICAgICAgY3R4LmZpbGxTdHlsZSA9IHRvbmVzWyhyICsgYyAqIDMpICUgdG9uZXMubGVuZ3RoXTtcbiAgICAgICAgY3R4Lmdsb2JhbEFscGhhID0gaGFzaCA+IDc4ID8gMC45NSA6IDAuNjI7XG4gICAgICAgIGN0eC5maWxsUmVjdChjICogY2VsbFcgKyA1LCByICogY2VsbEggKyA0LCBjZWxsVyAtIDEwLCBjZWxsSCAtIDgpO1xuICAgICAgfVxuICAgIH1cbiAgICBjdHguZ2xvYmFsQWxwaGEgPSAxO1xuXG4gICAgY29uc3QgdGV4ID0gbmV3IFRIUkVFLkNhbnZhc1RleHR1cmUoY2FudmFzKTtcbiAgICB0ZXgud3JhcFMgPSBUSFJFRS5SZXBlYXRXcmFwcGluZztcbiAgICB0ZXgud3JhcFQgPSBUSFJFRS5SZXBlYXRXcmFwcGluZztcbiAgICB0ZXgucmVwZWF0LnNldCgyLCAzKTtcbiAgICB0ZXguY29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuICAgIHJldHVybiB0ZXg7XG4gIH1cblxuICBwcml2YXRlIGJ1aWxkQ2l0eVNreWxpbmUoYnVpbGRpbmdUZXg6IFRIUkVFLlRleHR1cmUpOiB2b2lkIHtcbiAgICBidWlsZGluZ1RleC53cmFwUyA9IFRIUkVFLlJlcGVhdFdyYXBwaW5nO1xuICAgIGJ1aWxkaW5nVGV4LndyYXBUID0gVEhSRUUuUmVwZWF0V3JhcHBpbmc7XG4gICAgYnVpbGRpbmdUZXguY29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuICAgIGJ1aWxkaW5nVGV4LnJlcGVhdC5zZXQoMiwgMyk7XG5cbiAgICBjb25zdCB3aW5kb3dFbWlzc2l2ZVRleCA9IHRoaXMuYnVpbGRCdWlsZGluZ1dpbmRvd0VtaXNzaXZlTWFwKCk7XG5cbiAgICBjb25zdCBibGRnR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDEsIDEsIDEpO1xuICAgIGJsZGdHZW8udHJhbnNsYXRlKDAsIDAuNSwgMCk7XG5cbiAgICBjb25zdCBibGRnTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogYnVpbGRpbmdUZXgsXG4gICAgICByb3VnaG5lc3M6IDAuMzQsXG4gICAgICBtZXRhbG5lc3M6IDAuMzIsXG4gICAgICBlbWlzc2l2ZTogMHhmZmQyYTYsXG4gICAgICBlbWlzc2l2ZU1hcDogd2luZG93RW1pc3NpdmVUZXgsXG4gICAgICBlbWlzc2l2ZUludGVuc2l0eTogMS4xNSxcbiAgICB9KTtcblxuICAgIGNvbnN0IG5lb25Sb29mR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDEuMDMsIDAuNywgMS4wMyk7XG4gICAgY29uc3QgbmVvblJvb2ZNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmZmZmZmLFxuICAgICAgZW1pc3NpdmU6IDB4ZmY0NTk2LFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDIuMixcbiAgICB9KTtcblxuICAgIGNvbnN0IHBsYWNlbWVudHM6IEFycmF5PHsgcG9zOiBUSFJFRS5WZWN0b3IzOyBzeDogbnVtYmVyOyBzeTogbnVtYmVyOyBzejogbnVtYmVyOyB5YXc6IG51bWJlcjsgY29sb3I6IFRIUkVFLkNvbG9yIH0+ID0gW107XG4gICAgY29uc3Qgc1RlbXAgPSB0aGlzLnNhbXBsZSgwKTtcbiAgICBjb25zdCBwYWxldHRlID0gW1xuICAgICAgbmV3IFRIUkVFLkNvbG9yKDB4ZmZlMGQyKSxcbiAgICAgIG5ldyBUSFJFRS5Db2xvcigweGQyZjRmZiksXG4gICAgICBuZXcgVEhSRUUuQ29sb3IoMHhmZmNkZTgpLFxuICAgICAgbmV3IFRIUkVFLkNvbG9yKDB4ZmZlOGI4KSxcbiAgICAgIG5ldyBUSFJFRS5Db2xvcigweGQ4ZDBmZiksXG4gICAgXTtcblxuICAgIGNvbnN0IHNsb3RzID0gNjg7XG4gICAgY29uc3QgYmFzZU9mZnNldCA9IFJPQURfSEFMRl9XSURUSCArIFNJREVXQUxLX1dJRFRIICsgMjA7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCBzbG90czsgaSsrKSB7XG4gICAgICBjb25zdCBzID0gKGkgLyBzbG90cykgKiB0aGlzLnRvdGFsTGVuZ3RoO1xuICAgICAgdGhpcy5zYW1wbGUocywgc1RlbXApO1xuICAgICAgY29uc3Qgc2lkZSA9IC0xO1xuICAgICAgY29uc3Qgb2Zmc2V0ID0gYmFzZU9mZnNldCArICgoaSAqIDI5KSAlIDMyKTtcbiAgICAgIGNvbnN0IHBvcyA9IHNUZW1wLnBvcy5jbG9uZSgpLmFkZFNjYWxlZFZlY3RvcihzVGVtcC5yaWdodCwgc2lkZSAqIG9mZnNldCk7XG4gICAgICBwb3MueSA9IC0wLjY7XG5cbiAgICAgIGNvbnN0IHN4ID0gMTQgKyAoKGkgKiAxMykgJSAxNCk7XG4gICAgICBjb25zdCBzeiA9IDE0ICsgKChpICogMTcpICUgMTQpO1xuICAgICAgY29uc3Qgc3kgPSAyNCArICgoaSAqIDMxKSAlIDY4KTtcbiAgICAgIGNvbnN0IHlhdyA9IE1hdGguYXRhbjIoc1RlbXAudGFuZ2VudC54LCBzVGVtcC50YW5nZW50LnopO1xuICAgICAgcGxhY2VtZW50cy5wdXNoKHtcbiAgICAgICAgcG9zLFxuICAgICAgICBzeCxcbiAgICAgICAgc3ksXG4gICAgICAgIHN6LFxuICAgICAgICB5YXcsXG4gICAgICAgIGNvbG9yOiBwYWxldHRlW2kgJSBwYWxldHRlLmxlbmd0aF0sXG4gICAgICB9KTtcbiAgICB9XG5cbiAgICBjb25zdCBibGRnSW5zdCA9IG5ldyBUSFJFRS5JbnN0YW5jZWRNZXNoKGJsZGdHZW8sIGJsZGdNYXQsIHBsYWNlbWVudHMubGVuZ3RoKTtcbiAgICBjb25zdCByb29mSW5zdCA9IG5ldyBUSFJFRS5JbnN0YW5jZWRNZXNoKG5lb25Sb29mR2VvLCBuZW9uUm9vZk1hdCwgcGxhY2VtZW50cy5sZW5ndGgpO1xuICAgIGNvbnN0IGR1bW15ID0gbmV3IFRIUkVFLk9iamVjdDNEKCk7XG5cbiAgICBjb25zdCBuZW9uQ29sb3JzID0gW1xuICAgICAgbmV3IFRIUkVFLkNvbG9yKDB4ZmYyZTkzKSxcbiAgICAgIG5ldyBUSFJFRS5Db2xvcigweDAwZjBmZiksXG4gICAgICBuZXcgVEhSRUUuQ29sb3IoMHhmZmFhMzMpLFxuICAgIF07XG5cbiAgICBwbGFjZW1lbnRzLmZvckVhY2goKHAsIGkpID0+IHtcbiAgICAgIGR1bW15LnBvc2l0aW9uLmNvcHkocC5wb3MpO1xuICAgICAgZHVtbXkucm90YXRpb24uc2V0KDAsIHAueWF3LCAwKTtcbiAgICAgIGR1bW15LnNjYWxlLnNldChwLnN4LCBwLnN5LCBwLnN6KTtcbiAgICAgIGR1bW15LnVwZGF0ZU1hdHJpeCgpO1xuICAgICAgYmxkZ0luc3Quc2V0TWF0cml4QXQoaSwgZHVtbXkubWF0cml4KTtcbiAgICAgIGJsZGdJbnN0LnNldENvbG9yQXQoaSwgcC5jb2xvcik7XG5cbiAgICAgIGR1bW15LnBvc2l0aW9uLnNldChwLnBvcy54LCBwLnBvcy55ICsgcC5zeSAtIDAuMzUsIHAucG9zLnopO1xuICAgICAgZHVtbXkuc2NhbGUuc2V0KHAuc3gsIDEsIHAuc3opO1xuICAgICAgZHVtbXkudXBkYXRlTWF0cml4KCk7XG4gICAgICByb29mSW5zdC5zZXRNYXRyaXhBdChpLCBkdW1teS5tYXRyaXgpO1xuICAgICAgcm9vZkluc3Quc2V0Q29sb3JBdChpLCBuZW9uQ29sb3JzW2kgJSBuZW9uQ29sb3JzLmxlbmd0aF0pO1xuICAgIH0pO1xuXG4gICAgYmxkZ0luc3QuaW5zdGFuY2VNYXRyaXgubmVlZHNVcGRhdGUgPSB0cnVlO1xuICAgIGlmIChibGRnSW5zdC5pbnN0YW5jZUNvbG9yKSBibGRnSW5zdC5pbnN0YW5jZUNvbG9yLm5lZWRzVXBkYXRlID0gdHJ1ZTtcbiAgICByb29mSW5zdC5pbnN0YW5jZU1hdHJpeC5uZWVkc1VwZGF0ZSA9IHRydWU7XG4gICAgaWYgKHJvb2ZJbnN0Lmluc3RhbmNlQ29sb3IpIHJvb2ZJbnN0Lmluc3RhbmNlQ29sb3IubmVlZHNVcGRhdGUgPSB0cnVlO1xuXG4gICAgdGhpcy53b3JsZEdyb3VwLmFkZChibGRnSW5zdCwgcm9vZkluc3QpO1xuICB9XG59XG4iLCAiLyoqXG4gKiBAZmlsZW92ZXJ2aWV3IFBsYXRmb3JtIHN0b3JhZ2UsIGF1dG8tc2F2ZSwgYW5kIHRvdWNoLWdhbWVwYWQgaGVscGVycyBmb3JcbiAqIFBpbGxvd2ZvcnQgV2ViIGdhbWVzLlxuICpcbiAqIFdyYXBzIGB3aW5kb3cucGlsbG93Zm9ydD8uc3RvcmFnZWAgKHdpdGggYSBzYWZlIGBsb2NhbFN0b3JhZ2VgIGZhbGxiYWNrIGZvclxuICogbG9jYWwgcGxheXRlc3RzIGFuZCBzdGFuZGFsb25lIHByZXZpZXdzKSBhbmQgYHdpbmRvdy5waWxsb3dmb3J0Py5nYW1lcGFkYFxuICogc28gZ2FtZXMgZG8gbm90IG5lZWQgdG8gcmUtaW1wbGVtZW50IHBlcnNpc3RlbmNlIHBsdW1iaW5nIG9yIHJlYWQgU0RLIGAuZC50c2BcbiAqIGZpbGVzIG9uIGV2ZXJ5IGJ1aWxkLlxuICovXG5cbi8qKiBBIHRvdWNoLWdhbWVwYWQgYnV0dG9uIHNwZWMgbWF0Y2hpbmcgYHBpbGxvd2ZvcnQvZ2FtZXBhZC5kLnRzYC4gKi9cbmV4cG9ydCB0eXBlIEdhbWVwYWRCdXR0b24gPSB0cnVlIHwgc3RyaW5nIHwge2xhYmVsOiBzdHJpbmc7IGtleTogc3RyaW5nfTtcblxuLyoqIFRvdWNoLWdhbWVwYWQgY29udHJvbCBsYXlvdXQgbWF0Y2hpbmcgYHBpbGxvd2ZvcnQvZ2FtZXBhZC5kLnRzYC4gKi9cbmV4cG9ydCBpbnRlcmZhY2UgR2FtZXBhZENvbnRyb2xzIHtcbiAgZHBhZD86IHRydWUgfCAnYXJyb3dzJyB8ICd3YXNkJztcbiAgYT86IEdhbWVwYWRCdXR0b247XG4gIGI/OiBHYW1lcGFkQnV0dG9uO1xuICB4PzogR2FtZXBhZEJ1dHRvbjtcbiAgeT86IEdhbWVwYWRCdXR0b247XG4gIGxvb2s/OiAoZHg6IG51bWJlciwgZHk6IG51bWJlcikgPT4gdm9pZDtcbiAgem9vbT86IHRydWU7XG59XG5cbi8qKiBPcHRpb25zIGZvciByZWdpc3RlckF1dG9TYXZlKCksIG1hdGNoaW5nIGBwaWxsb3dmb3J0L3N0b3JhZ2UuZC50c2AuICovXG5leHBvcnQgaW50ZXJmYWNlIEF1dG9TYXZlT3B0aW9ucyB7XG4gIC8qKiBQZXJpb2RpYyBzYXZlIGludGVydmFsIGluIG1zIChkZWZhdWx0IDEwMDAwLCBtaW4gMTAwMDsgMCBkaXNhYmxlcykuICovXG4gIGludGVydmFsTXM/OiBudW1iZXI7XG4gIC8qKiBXaGVuIHNldCwgcGVyc2lzdHMgdGhlIGNhbGxiYWNrJ3MgcmV0dXJuIHZhbHVlIHVuZGVyIHRoaXMgc2luZ2xlIGtleS4gKi9cbiAga2V5Pzogc3RyaW5nO1xufVxuXG4vKiogQ2FsbGJhY2sgcGFzc2VkIHRvIHJlZ2lzdGVyQXV0b1NhdmUoKS4gKi9cbmV4cG9ydCB0eXBlIEF1dG9TYXZlQ2FsbGJhY2sgPSAoXG4gIHJlYXNvbjogc3RyaW5nLFxuKSA9PlxuICB8IFJlY29yZDxzdHJpbmcsIHVua25vd24+XG4gIHwgdW5rbm93blxuICB8IHZvaWRcbiAgfCBQcm9taXNlPFJlY29yZDxzdHJpbmcsIHVua25vd24+IHwgdW5rbm93biB8IHZvaWQ+O1xuXG5pbnRlcmZhY2UgUGlsbG93Zm9ydFN0b3JhZ2Uge1xuICBnZXQ8VCA9IHVua25vd24+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU/OiBUKTogUHJvbWlzZTxUIHwgbnVsbD47XG4gIHNldDxUPihrZXk6IHN0cmluZywgdmFsdWU6IFQpOiBQcm9taXNlPFQ+O1xuICBkZWxldGUoa2V5OiBzdHJpbmcpOiBQcm9taXNlPHZvaWQ+O1xuICBvbkF1dG9TYXZlKGNhbGxiYWNrOiBBdXRvU2F2ZUNhbGxiYWNrLCBvcHRpb25zPzogQXV0b1NhdmVPcHRpb25zKTogKCkgPT4gdm9pZDtcbn1cblxuaW50ZXJmYWNlIFBpbGxvd2ZvcnRHbG9iYWwge1xuICBzdG9yYWdlPzogUGlsbG93Zm9ydFN0b3JhZ2U7XG4gIGdhbWVwYWQ/OiB7XG4gICAgc2V0Q29udHJvbHMoY29udHJvbHM6IEdhbWVwYWRDb250cm9scyB8IG51bGwpOiB2b2lkO1xuICB9O1xufVxuXG4vKipcbiAqIE1heCB0aW1lIChtcykgdG8gd2FpdCBmb3IgdGhlIHBhcmVudC1mcmFtZSBzdG9yYWdlIGJyaWRnZSBiZWZvcmUgZmFsbGluZyBiYWNrXG4gKiB0byBgbG9jYWxTdG9yYWdlYC4gUHJldmVudHMgMTVzIGZyZWV6ZXMgd2hlbiBhIGdhbWUgaXMgZW1iZWRkZWQgaW4gYW4gaWZyYW1lXG4gKiB3aXRob3V0IFBpbGxvd2ZvcnQncyBzdG9yYWdlIGhvc3QgKGUuZy4gWmlwbGluZSBTeFMgb3IgQ3Jvd2RQaXgpLlxuICovXG5jb25zdCBIT1NUX1NUT1JBR0VfVElNRU9VVF9NUyA9IDIwMDA7XG5cbi8qKiBTdG9yYWdlIGluc3RhbmNlcyB0aGF0IHRpbWVkIG91dCB3aXRoIG5vIGhvc3QgcmVzcG9uZGVyIChjaXJjdWl0IGJyZWFrZXIpLiAqL1xuY29uc3QgdGltZWRPdXRTdG9yYWdlcyA9IG5ldyBXZWFrU2V0PFBpbGxvd2ZvcnRTdG9yYWdlPigpO1xuXG5mdW5jdGlvbiBnZXRQaWxsb3dmb3J0KCk6IFBpbGxvd2ZvcnRHbG9iYWwgfCB1bmRlZmluZWQge1xuICByZXR1cm4gKGdsb2JhbFRoaXMgYXMge3BpbGxvd2ZvcnQ/OiBQaWxsb3dmb3J0R2xvYmFsfSkucGlsbG93Zm9ydDtcbn1cblxuZnVuY3Rpb24gY2FsbEhvc3RTdG9yYWdlPFQ+KFxuICBzdG9yYWdlOiBQaWxsb3dmb3J0U3RvcmFnZSxcbiAgZm46ICgpID0+IFByb21pc2U8VD4sXG4pOiBQcm9taXNlPFQ+IHtcbiAgaWYgKHRpbWVkT3V0U3RvcmFnZXMuaGFzKHN0b3JhZ2UpKSB7XG4gICAgcmV0dXJuIFByb21pc2UucmVqZWN0KG5ldyBFcnJvcignSG9zdCBzdG9yYWdlIHRpbWVkIG91dCcpKTtcbiAgfVxuICByZXR1cm4gbmV3IFByb21pc2U8VD4oKHJlc29sdmUsIHJlamVjdCkgPT4ge1xuICAgIGxldCBzZXR0bGVkID0gZmFsc2U7XG4gICAgY29uc3QgdGltZXIgPSBzZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgIGlmIChzZXR0bGVkKSByZXR1cm47XG4gICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgIHRpbWVkT3V0U3RvcmFnZXMuYWRkKHN0b3JhZ2UpO1xuICAgICAgY29uc29sZS53YXJuKFxuICAgICAgICAnW3dlYi1raXRdIGhvc3Qgc3RvcmFnZSB0aW1lZCBvdXQ7IGZhbGxpbmcgYmFjayB0byBsb2NhbFN0b3JhZ2UgZm9yIHRoaXMgc2Vzc2lvbi4nLFxuICAgICAgKTtcbiAgICAgIHJlamVjdChuZXcgRXJyb3IoJ0hvc3Qgc3RvcmFnZSB0aW1lZCBvdXQnKSk7XG4gICAgfSwgSE9TVF9TVE9SQUdFX1RJTUVPVVRfTVMpO1xuXG4gICAgUHJvbWlzZS5yZXNvbHZlKClcbiAgICAgIC50aGVuKGZuKVxuICAgICAgLnRoZW4oXG4gICAgICAgICh2YWx1ZSkgPT4ge1xuICAgICAgICAgIGNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgICAgICAgaWYgKCFzZXR0bGVkKSB7XG4gICAgICAgICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHJlc29sdmUodmFsdWUpO1xuICAgICAgICAgIH1cbiAgICAgICAgfSxcbiAgICAgICAgKGVycikgPT4ge1xuICAgICAgICAgIGNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgICAgICAgaWYgKCFzZXR0bGVkKSB7XG4gICAgICAgICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHJlamVjdChlcnIpO1xuICAgICAgICAgIH1cbiAgICAgICAgfSxcbiAgICAgICk7XG4gIH0pO1xufVxuXG5mdW5jdGlvbiByZWFkTG9jYWxTdG9yYWdlPFQ+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU6IFQpOiBUIHtcbiAgdHJ5IHtcbiAgICBjb25zdCByYXcgPSBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8uZ2V0SXRlbShrZXkpO1xuICAgIGlmIChyYXcgPT09IG51bGwgfHwgcmF3ID09PSB1bmRlZmluZWQpIHJldHVybiBkZWZhdWx0VmFsdWU7XG4gICAgcmV0dXJuIEpTT04ucGFyc2UocmF3KSBhcyBUO1xuICB9IGNhdGNoIHtcbiAgICByZXR1cm4gZGVmYXVsdFZhbHVlO1xuICB9XG59XG5cbmZ1bmN0aW9uIHdyaXRlTG9jYWxTdG9yYWdlKGtleTogc3RyaW5nLCB2YWx1ZTogdW5rbm93bik6IHZvaWQge1xuICB0cnkge1xuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSB7XG4gICAgICBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8ucmVtb3ZlSXRlbShrZXkpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBjb25zdCBzZXJpYWxpemVkID0gSlNPTi5zdHJpbmdpZnkodmFsdWUpO1xuICAgIGlmIChzZXJpYWxpemVkICE9PSB1bmRlZmluZWQpIHtcbiAgICAgIGdsb2JhbFRoaXMubG9jYWxTdG9yYWdlPy5zZXRJdGVtKGtleSwgc2VyaWFsaXplZCk7XG4gICAgfVxuICB9IGNhdGNoIHtcbiAgICAvLyBPcGFxdWUgYmxvYjogaWZyYW1lcyBhbmQgcXVvdGEgZXJyb3JzIHRocm93OyBpZ25vcmUgc2FmZWx5LlxuICB9XG59XG5cbi8qKlxuICogUmVhZHMgcGVyc2lzdGVkIEpTT04gZm9yIGBrZXlgLCBmYWxsaW5nIGJhY2sgdG8gYGxvY2FsU3RvcmFnZWAgYW5kIHRoZW5cbiAqIGBkZWZhdWx0VmFsdWVgIHdoZW4gbWlzc2luZyBvciB1bnJlYWRhYmxlLlxuICovXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gbG9hZFN0YXRlPFQ+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU6IFQpOiBQcm9taXNlPFQ+IHtcbiAgY29uc3Qgc3RvcmFnZSA9IGdldFBpbGxvd2ZvcnQoKT8uc3RvcmFnZTtcbiAgaWYgKHN0b3JhZ2U/LmdldCkge1xuICAgIHRyeSB7XG4gICAgICBjb25zdCB2YWx1ZSA9IGF3YWl0IGNhbGxIb3N0U3RvcmFnZShzdG9yYWdlLCAoKSA9PlxuICAgICAgICBzdG9yYWdlLmdldDxUPihrZXksIGRlZmF1bHRWYWx1ZSksXG4gICAgICApO1xuICAgICAgcmV0dXJuIHZhbHVlID09PSBudWxsIHx8IHZhbHVlID09PSB1bmRlZmluZWQgPyBkZWZhdWx0VmFsdWUgOiB2YWx1ZTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIEZhbGwgdGhyb3VnaCB0byBsb2NhbFN0b3JhZ2UgZmFsbGJhY2suXG4gICAgfVxuICB9XG4gIHJldHVybiByZWFkTG9jYWxTdG9yYWdlKGtleSwgZGVmYXVsdFZhbHVlKTtcbn1cblxuLyoqXG4gKiBQZXJzaXN0cyBKU09OLXNlcmlhbGl6YWJsZSBgdmFsdWVgIHVuZGVyIGBrZXlgIHZpYSBwbGF0Zm9ybSBzdG9yYWdlLCBmYWxsaW5nXG4gKiBiYWNrIHRvIGBsb2NhbFN0b3JhZ2VgLiBOZXZlciB0aHJvd3Mgb24gc3RvcmFnZSB1bmF2YWlsYWJpbGl0eS5cbiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHNhdmVTdGF0ZTxUPihrZXk6IHN0cmluZywgdmFsdWU6IFQpOiBQcm9taXNlPFQ+IHtcbiAgY29uc3Qgc3RvcmFnZSA9IGdldFBpbGxvd2ZvcnQoKT8uc3RvcmFnZTtcbiAgaWYgKHN0b3JhZ2U/LnNldCkge1xuICAgIHRyeSB7XG4gICAgICByZXR1cm4gYXdhaXQgY2FsbEhvc3RTdG9yYWdlKHN0b3JhZ2UsICgpID0+IHN0b3JhZ2Uuc2V0KGtleSwgdmFsdWUpKTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIEZhbGwgdGhyb3VnaCB0byBsb2NhbFN0b3JhZ2UgZmFsbGJhY2suXG4gICAgfVxuICB9XG4gIHdyaXRlTG9jYWxTdG9yYWdlKGtleSwgdmFsdWUpO1xuICByZXR1cm4gdmFsdWU7XG59XG5cbi8qKiBEZWxldGVzIGBrZXlgIGZyb20gcGxhdGZvcm0gc3RvcmFnZSAob3IgYGxvY2FsU3RvcmFnZWAgZmFsbGJhY2spLiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGRlbGV0ZVN0YXRlKGtleTogc3RyaW5nKTogUHJvbWlzZTx2b2lkPiB7XG4gIGNvbnN0IHN0b3JhZ2UgPSBnZXRQaWxsb3dmb3J0KCk/LnN0b3JhZ2U7XG4gIGlmIChzdG9yYWdlPy5kZWxldGUpIHtcbiAgICB0cnkge1xuICAgICAgYXdhaXQgY2FsbEhvc3RTdG9yYWdlKHN0b3JhZ2UsICgpID0+IHN0b3JhZ2UuZGVsZXRlKGtleSkpO1xuICAgICAgcmV0dXJuO1xuICAgIH0gY2F0Y2gge1xuICAgICAgLy8gRmFsbCB0aHJvdWdoIHRvIGxvY2FsU3RvcmFnZSBmYWxsYmFjay5cbiAgICB9XG4gIH1cbiAgdHJ5IHtcbiAgICBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8ucmVtb3ZlSXRlbShrZXkpO1xuICB9IGNhdGNoIHtcbiAgICAvLyBJZ25vcmUgaW4gb3BhcXVlIGlmcmFtZXMuXG4gIH1cbn1cblxuZnVuY3Rpb24gbWlycm9yQXV0b1NhdmVUb0xvY2FsU3RvcmFnZShcbiAgZGF0YTogdW5rbm93bixcbiAgb3B0aW9uczogQXV0b1NhdmVPcHRpb25zLFxuKTogdm9pZCB7XG4gIGlmIChkYXRhID09PSB1bmRlZmluZWQgfHwgZGF0YSA9PT0gbnVsbCkgcmV0dXJuO1xuICBpZiAob3B0aW9ucy5rZXkpIHtcbiAgICB3cml0ZUxvY2FsU3RvcmFnZShvcHRpb25zLmtleSwgZGF0YSk7XG4gIH0gZWxzZSBpZiAodHlwZW9mIGRhdGEgPT09ICdvYmplY3QnICYmICFBcnJheS5pc0FycmF5KGRhdGEpKSB7XG4gICAgZm9yIChjb25zdCBbaywgdl0gb2YgT2JqZWN0LmVudHJpZXMoZGF0YSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPikpIHtcbiAgICAgIGlmICh2ICE9PSB1bmRlZmluZWQpIHdyaXRlTG9jYWxTdG9yYWdlKGssIHYpO1xuICAgIH1cbiAgfVxufVxuXG5hc3luYyBmdW5jdGlvbiBwZXJzaXN0QXV0b1NhdmVSZXN1bHQoXG4gIGRhdGE6IHVua25vd24sXG4gIG9wdGlvbnM6IEF1dG9TYXZlT3B0aW9ucyxcbik6IFByb21pc2U8dm9pZD4ge1xuICBpZiAoZGF0YSA9PT0gdW5kZWZpbmVkIHx8IGRhdGEgPT09IG51bGwpIHJldHVybjtcbiAgaWYgKG9wdGlvbnMua2V5KSB7XG4gICAgYXdhaXQgc2F2ZVN0YXRlKG9wdGlvbnMua2V5LCBkYXRhKTtcbiAgfSBlbHNlIGlmICh0eXBlb2YgZGF0YSA9PT0gJ29iamVjdCcgJiYgIUFycmF5LmlzQXJyYXkoZGF0YSkpIHtcbiAgICBhd2FpdCBQcm9taXNlLmFsbChcbiAgICAgIE9iamVjdC5lbnRyaWVzKGRhdGEgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj4pXG4gICAgICAgIC5maWx0ZXIoKFssIHZdKSA9PiB2ICE9PSB1bmRlZmluZWQpXG4gICAgICAgIC5tYXAoKFtrLCB2XSkgPT4gc2F2ZVN0YXRlKGssIHYpKSxcbiAgICApO1xuICB9XG59XG5cbi8qKlxuICogUmVnaXN0ZXJzIGFuIGF1dG8tc2F2ZSBjYWxsYmFjayB1c2luZyBgcGlsbG93Zm9ydC5zdG9yYWdlLm9uQXV0b1NhdmVgIHdoZW5cbiAqIGF2YWlsYWJsZSwgb3IgZmFsbHMgYmFjayB0byBgdmlzaWJpbGl0eWNoYW5nZWAsIGBwYWdlaGlkZWAsIGFuZCBhIHBlcmlvZGljXG4gKiB0aW1lciB3cml0aW5nIHRocm91Z2ggYHNhdmVTdGF0ZWAuIFJldHVybnMgYHVuc3Vic2NyaWJlKClgLlxuICovXG5leHBvcnQgZnVuY3Rpb24gcmVnaXN0ZXJBdXRvU2F2ZShcbiAgY2FsbGJhY2s6IEF1dG9TYXZlQ2FsbGJhY2ssXG4gIG9wdGlvbnM6IEF1dG9TYXZlT3B0aW9ucyA9IHt9LFxuKTogKCkgPT4gdm9pZCB7XG4gIGNvbnN0IHN0b3JhZ2UgPSBnZXRQaWxsb3dmb3J0KCk/LnN0b3JhZ2U7XG4gIGlmIChzdG9yYWdlPy5vbkF1dG9TYXZlICYmICF0aW1lZE91dFN0b3JhZ2VzLmhhcyhzdG9yYWdlKSkge1xuICAgIHJldHVybiBzdG9yYWdlLm9uQXV0b1NhdmUoYXN5bmMgKHJlYXNvbikgPT4ge1xuICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IGNhbGxiYWNrKHJlYXNvbik7XG4gICAgICBpZiAodGltZWRPdXRTdG9yYWdlcy5oYXMoc3RvcmFnZSkpIHtcbiAgICAgICAgYXdhaXQgcGVyc2lzdEF1dG9TYXZlUmVzdWx0KGRhdGEsIG9wdGlvbnMpO1xuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xuICAgICAgfVxuICAgICAgLy8gTWlycm9yIHRvIGxvY2FsU3RvcmFnZSAoY2F1Z2h0IG5vLW9wIGluIHJlYWwgUGlsbG93Zm9ydCBnYW1lIGlmcmFtZXMpXG4gICAgICAvLyBzbyBob3N0bGVzcyBpZnJhbWVzIHN0aWxsIHBlcnNpc3QgaWYgbm8gZWFybGllciByZWFkIHRpbWVkIG91dCwgd2hpbGVcbiAgICAgIC8vIHJldHVybmluZyBgZGF0YWAgcHJlc2VydmVzIHN0b3JhZ2UuanMncyBzZXRCYXRjaCArIGZsdXNoSW1tZWRpYXRlLlxuICAgICAgbWlycm9yQXV0b1NhdmVUb0xvY2FsU3RvcmFnZShkYXRhLCBvcHRpb25zKTtcbiAgICAgIHJldHVybiBkYXRhO1xuICAgIH0sIG9wdGlvbnMpO1xuICB9XG5cbiAgbGV0IGRpc3Bvc2VkID0gZmFsc2U7XG4gIGNvbnN0IHJ1biA9IGFzeW5jIChyZWFzb246IHN0cmluZykgPT4ge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBkYXRhID0gYXdhaXQgY2FsbGJhY2socmVhc29uKTtcbiAgICAgIGF3YWl0IHBlcnNpc3RBdXRvU2F2ZVJlc3VsdChkYXRhLCBvcHRpb25zKTtcbiAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgY29uc29sZS5lcnJvcignW3dlYi1raXRdIGF1dG8tc2F2ZTonLCBlcnJvcik7XG4gICAgfVxuICB9O1xuXG4gIGNvbnN0IGFib3J0ID0gbmV3IEFib3J0Q29udHJvbGxlcigpO1xuICBjb25zdCBsaXN0ZW5lck9wdHMgPSB7c2lnbmFsOiBhYm9ydC5zaWduYWx9O1xuICBjb25zdCBkb2MgPSAoZ2xvYmFsVGhpcyBhcyB7ZG9jdW1lbnQ/OiBEb2N1bWVudH0pLmRvY3VtZW50O1xuICBjb25zdCB3aW4gPSAoZ2xvYmFsVGhpcyBhcyB7d2luZG93PzogV2luZG93fSkud2luZG93O1xuICBkb2M/LmFkZEV2ZW50TGlzdGVuZXIoXG4gICAgJ3Zpc2liaWxpdHljaGFuZ2UnLFxuICAgICgpID0+IHtcbiAgICAgIGlmIChkb2M/LnZpc2liaWxpdHlTdGF0ZSA9PT0gJ2hpZGRlbicpIHZvaWQgcnVuKCd2aXNpYmlsaXR5Y2hhbmdlJyk7XG4gICAgfSxcbiAgICBsaXN0ZW5lck9wdHMsXG4gICk7XG4gIHdpbj8uYWRkRXZlbnRMaXN0ZW5lcigncGFnZWhpZGUnLCAoKSA9PiB2b2lkIHJ1bigncGFnZWhpZGUnKSwgbGlzdGVuZXJPcHRzKTtcblxuICBjb25zdCByYXdJbnRlcnZhbCA9IG9wdGlvbnMuaW50ZXJ2YWxNcyA/PyAxMDAwMDtcbiAgbGV0IHRpbWVyOiBSZXR1cm5UeXBlPHR5cGVvZiBzZXRJbnRlcnZhbD4gfCBudWxsID0gbnVsbDtcbiAgaWYgKE51bWJlci5pc0Zpbml0ZShyYXdJbnRlcnZhbCkgJiYgcmF3SW50ZXJ2YWwgPiAwKSB7XG4gICAgY29uc3QgY2xhbXBlZE1zID0gTWF0aC5tYXgoMTAwMCwgcmF3SW50ZXJ2YWwpO1xuICAgIHRpbWVyID0gc2V0SW50ZXJ2YWwoKCkgPT4gdm9pZCBydW4oJ2ludGVydmFsJyksIGNsYW1wZWRNcyk7XG4gIH1cblxuICByZXR1cm4gKCkgPT4ge1xuICAgIGRpc3Bvc2VkID0gdHJ1ZTtcbiAgICBhYm9ydC5hYm9ydCgpO1xuICAgIGlmICh0aW1lciAhPT0gbnVsbCkgY2xlYXJJbnRlcnZhbCh0aW1lcik7XG4gIH07XG59XG5cbi8qKlxuICogU2hvd3Mgb3IgdXBkYXRlcyB0b3VjaCBjb250cm9scyBvbiBwaG9uZXMsIG9yIGhpZGVzIHRoZW0gd2hlbiBgbnVsbGAuXG4gKiBTYWZlIG5vLW9wIHdoZW4gdGhlIHRvdWNoLWdhbWVwYWQgc2NyaXB0IGlzIG5vdCBsb2FkZWQuXG4gKi9cbmV4cG9ydCBmdW5jdGlvbiBzZXRUb3VjaENvbnRyb2xzKGNvbnRyb2xzOiBHYW1lcGFkQ29udHJvbHMgfCBudWxsKTogdm9pZCB7XG4gIHRyeSB7XG4gICAgKFxuICAgICAgZ2xvYmFsVGhpcyBhcyB7cGlsbG93Zm9ydD86IFBpbGxvd2ZvcnRHbG9iYWx9XG4gICAgKS5waWxsb3dmb3J0Py5nYW1lcGFkPy5zZXRDb250cm9scyhjb250cm9scyk7XG4gIH0gY2F0Y2gge1xuICAgIC8vIElnbm9yZSBpZiB0b3VjaC1nYW1lcGFkIGhvc3Qgc2NyaXB0IGlzIHVuYXZhaWxhYmxlLlxuICB9XG59XG4iLCAiLyoqXG4gKiBAZmlsZW92ZXJ2aWV3IEVuZ2luZS1hZ25vc3RpYyBXZWIgQXVkaW8gcGx1bWJpbmcgZm9yIFBpbGxvd2ZvcnQgV2ViIGdhbWVzLlxuICpcbiAqIEhhbmRsZXMgZmlyc3QtZ2VzdHVyZSBBdWRpb0NvbnRleHQgdW5sb2NrLCBpZnJhbWUtc2FmZSBgZmV0Y2goc3RyaW5nKWAgYXVkaW9cbiAqIGxvYWRpbmcsIGxvb3BpbmcgQkdNIHdpdGggY3Jvc3NmYWRlL3N0b3AsIHJhdGUtbGltaXRlZCBvbmUtc2hvdCBTRlgsIHZvbHVtZVxuICogYnVzZXMsIGFuZCBvcHRpb25hbCBtdXRlIHBlcnNpc3RlbmNlLiBDb250YWlucyBubyBwcmVzZXQgc291bmRzOyBleHBvc2VzXG4gKiBgY29udGV4dGAgYW5kIGBzZnhHYWluYC9gYmdtR2FpbmAgc28gZ2FtZXMgd2l0aCBjdXN0b20gV2ViIEF1ZGlvIHN5bnRocyBjYW5cbiAqIGNvbm5lY3QgaW50byB0aGUgc2FtZSB1bmxvY2tlZCwgbXV0ZS1hd2FyZSBidXMuXG4gKi9cblxuaW1wb3J0IHtsb2FkU3RhdGUsIHNhdmVTdGF0ZX0gZnJvbSAnQHBpbGxvd2ZvcnQvd2ViLWtpdC9wbGF0Zm9ybSc7XG5cbi8qKiBPcHRpb25zIGZvciBjcmVhdGVBdWRpbygpLiAqL1xuZXhwb3J0IGludGVyZmFjZSBBdWRpb09wdGlvbnMge1xuICAvKiogSW5pdGlhbCBCR00gYnVzIGdhaW4gaW4gWzAsIDFdLiBEZWZhdWx0IDAuNS4gKi9cbiAgYmdtVm9sdW1lPzogbnVtYmVyO1xuICAvKiogSW5pdGlhbCBTRlggYnVzIGdhaW4gaW4gWzAsIDFdLiBEZWZhdWx0IDAuOC4gKi9cbiAgc2Z4Vm9sdW1lPzogbnVtYmVyO1xuICAvKiogSW5pdGlhbCBtdXRlIHN0YXRlIChvdmVycmlkZGVuIGlmIGBtdXRlU3RvcmFnZUtleWAgaGFzIGEgc2F2ZWQgdmFsdWUpLiAqL1xuICBtdXRlZD86IGJvb2xlYW47XG4gIC8qKiBXaGVuIHNldCwgbG9hZHMgYW5kIHBlcnNpc3RzIHRoZSBtdXRlIGJvb2xlYW4gdW5kZXIgdGhpcyBzdG9yYWdlIGtleS4gKi9cbiAgbXV0ZVN0b3JhZ2VLZXk/OiBzdHJpbmc7XG4gIC8qKiBEZWZhdWx0IG1pbmltdW0gbXMgYmV0d2VlbiBpZGVudGljYWwgU0ZYIHBsYXlzLiBEZWZhdWx0IDQwLiAqL1xuICBkZWZhdWx0U2Z4TWluR2FwTXM/OiBudW1iZXI7XG4gIC8qKiBUZXN0IGhvb2sgZm9yIHN1cHBseWluZyBhIGZha2UgQXVkaW9Db250ZXh0LiAqL1xuICBjcmVhdGVDb250ZXh0PzogKCkgPT4gQXVkaW9Db250ZXh0O1xuICAvKiogVGVzdCBob29rIGZvciB0aGUgbW9ub3RvbmljIGNsb2NrIChtcykuIERlZmF1bHRzIHRvIGBwZXJmb3JtYW5jZS5ub3dgLiAqL1xuICBub3c/OiAoKSA9PiBudW1iZXI7XG59XG5cbi8qKiBPcHRpb25zIGZvciBwbGF5QmdtKCkuICovXG5leHBvcnQgaW50ZXJmYWNlIEJnbVBsYXlPcHRpb25zIHtcbiAgbG9vcD86IGJvb2xlYW47XG4gIC8qKiBQZXItdHJhY2sgZ2FpbiBtdWx0aXBsaWVyIGluIFswLCAxXS4gRGVmYXVsdCAxLiAqL1xuICB2b2x1bWU/OiBudW1iZXI7XG4gIC8qKiBPcHRpb25hbCBmYWRlLWluL291dCBkdXJhdGlvbiBpbiBtcy4gRGVmYXVsdCAwLiAqL1xuICBmYWRlTXM/OiBudW1iZXI7XG59XG5cbi8qKiBPcHRpb25zIGZvciBwbGF5U2Z4KCkuICovXG5leHBvcnQgaW50ZXJmYWNlIFNmeFBsYXlPcHRpb25zIHtcbiAgLyoqIFBlci1wbGF5IGdhaW4gbXVsdGlwbGllciBpbiBbMCwgMV0uIERlZmF1bHQgMS4gKi9cbiAgdm9sdW1lPzogbnVtYmVyO1xuICAvKiogQmFzZSBwbGF5YmFjayByYXRlLiBEZWZhdWx0IDEuICovXG4gIHJhdGU/OiBudW1iZXI7XG4gIC8qKiBSYW5kb20gXHUwMEIxIHBsYXliYWNrIHJhdGUgc3ByZWFkIChlLmcuIDAuMDggXHUyMTkyIFtyYXRlLTAuMDgsIHJhdGUrMC4wOF0pLiAqL1xuICBqaXR0ZXI/OiBudW1iZXI7XG4gIC8qKiBNaW5pbXVtIG1zIGJldHdlZW4gcGxheXMgb2YgdGhlIHNhbWUga2V5LiBEZWZhdWx0cyB0byBgZGVmYXVsdFNmeE1pbkdhcE1zYC4gKi9cbiAgbWluR2FwTXM/OiBudW1iZXI7XG59XG5cbi8qKiBIYW5kbGUgcmV0dXJuZWQgYnkgY3JlYXRlQXVkaW8oKS4gKi9cbmV4cG9ydCBpbnRlcmZhY2UgQXVkaW9NYW5hZ2VyIHtcbiAgLyoqIFVubG9ja2VkIEF1ZGlvQ29udGV4dCAobnVsbCBiZWZvcmUgZmlyc3QgdW5sb2NrIG9yIHdoZW4gdW5zdXBwb3J0ZWQpLiAqL1xuICByZWFkb25seSBjb250ZXh0OiBBdWRpb0NvbnRleHQgfCBudWxsO1xuICAvKiogQkdNIGdhaW4gYnVzIGZvciBjdXN0b20gcm91dGluZy4gKi9cbiAgcmVhZG9ubHkgYmdtR2FpbjogR2Fpbk5vZGUgfCBudWxsO1xuICAvKiogU0ZYIGdhaW4gYnVzIGZvciBjdXN0b20gV2ViIEF1ZGlvIHN5bnRocy4gKi9cbiAgcmVhZG9ubHkgc2Z4R2FpbjogR2Fpbk5vZGUgfCBudWxsO1xuICAvKiogTGF6aWx5IGNyZWF0ZXMgYW5kIHJlc3VtZXMgdGhlIEF1ZGlvQ29udGV4dDsgc2FmZSB0byBjYWxsIHJlcGVhdGVkbHkuICovXG4gIHVubG9jaygpOiBQcm9taXNlPHZvaWQ+O1xuICAvKiogUHJlbG9hZHMgbmFtZWQgYXVkaW8gVVJMcyBpbiBwYXJhbGxlbDsgbmV2ZXIgcmVqZWN0cyBvbiBtaXNzaW5nIGZpbGVzLiAqL1xuICBsb2FkKFxuICAgIHRyYWNrczogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgVVJMPixcbiAgKTogUHJvbWlzZTx7bG9hZGVkOiBzdHJpbmdbXTsgZmFpbGVkOiBzdHJpbmdbXX0+O1xuICAvKiogUGxheXMgYSBwcmVsb2FkZWQga2V5IG9yIFVSTCBhcyBsb29waW5nIEJHTS4gKi9cbiAgcGxheUJnbShrZXlPclVybDogc3RyaW5nLCBvcHRpb25zPzogQmdtUGxheU9wdGlvbnMpOiB2b2lkO1xuICAvKiogU3RvcHMgYWN0aXZlIEJHTSAod2l0aCBvcHRpb25hbCBmYWRlLW91dCBpbiBtcykuICovXG4gIHN0b3BCZ20oZmFkZU1zPzogbnVtYmVyKTogdm9pZDtcbiAgLyoqIFBsYXlzIGEgcHJlbG9hZGVkIGtleSBvciBVUkwgYXMgYSBvbmUtc2hvdCBTRlguICovXG4gIHBsYXlTZngoa2V5T3JVcmw6IHN0cmluZywgb3B0aW9ucz86IFNmeFBsYXlPcHRpb25zKTogdm9pZDtcbiAgc2V0TXV0ZWQobXV0ZWQ6IGJvb2xlYW4pOiB2b2lkO1xuICB0b2dnbGVNdXRlKCk6IGJvb2xlYW47XG4gIGlzTXV0ZWQoKTogYm9vbGVhbjtcbiAgc2V0QmdtVm9sdW1lKHZvbHVtZTogbnVtYmVyKTogdm9pZDtcbiAgc2V0U2Z4Vm9sdW1lKHZvbHVtZTogbnVtYmVyKTogdm9pZDtcbiAgLyoqIFN0b3BzIGF1ZGlvLCByZW1vdmVzIGdlc3R1cmUgbGlzdGVuZXJzLCBhbmQgY2xvc2VzIHRoZSBBdWRpb0NvbnRleHQuICovXG4gIGRpc3Bvc2UoKTogdm9pZDtcbn1cblxuZnVuY3Rpb24gY2xhbXAwMSh2OiBudW1iZXIpOiBudW1iZXIge1xuICByZXR1cm4gTnVtYmVyLmlzRmluaXRlKHYpID8gTWF0aC5taW4oMSwgTWF0aC5tYXgoMCwgdikpIDogMDtcbn1cblxuYXN5bmMgZnVuY3Rpb24gcmVhZFNhdmVkTXV0ZShrZXk6IHN0cmluZyk6IFByb21pc2U8Ym9vbGVhbiB8IG51bGw+IHtcbiAgY29uc3QgdmFsID0gYXdhaXQgbG9hZFN0YXRlPGJvb2xlYW4gfCBudWxsPihrZXksIG51bGwpO1xuICByZXR1cm4gdHlwZW9mIHZhbCA9PT0gJ2Jvb2xlYW4nID8gdmFsIDogbnVsbDtcbn1cblxuZnVuY3Rpb24gd3JpdGVTYXZlZE11dGUoa2V5OiBzdHJpbmcsIG11dGVkOiBib29sZWFuKTogdm9pZCB7XG4gIHZvaWQgc2F2ZVN0YXRlKGtleSwgbXV0ZWQpO1xufVxuXG4vKiogQ3JlYXRlcyBhbiBlbmdpbmUtYWdub3N0aWMgV2ViIEF1ZGlvIG1hbmFnZXIgd2l0aCBhdXRvbWF0aWMgZ2VzdHVyZSB1bmxvY2suICovXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlQXVkaW8ob3B0aW9uczogQXVkaW9PcHRpb25zID0ge30pOiBBdWRpb01hbmFnZXIge1xuICBsZXQgYmdtVm9sdW1lID0gY2xhbXAwMShvcHRpb25zLmJnbVZvbHVtZSA/PyAwLjUpO1xuICBsZXQgc2Z4Vm9sdW1lID0gY2xhbXAwMShvcHRpb25zLnNmeFZvbHVtZSA/PyAwLjgpO1xuICBsZXQgbXV0ZWQgPSBCb29sZWFuKG9wdGlvbnMubXV0ZWQgPz8gZmFsc2UpO1xuICBjb25zdCBtdXRlU3RvcmFnZUtleSA9IG9wdGlvbnMubXV0ZVN0b3JhZ2VLZXk7XG4gIGNvbnN0IGRlZmF1bHRTZnhNaW5HYXBNcyA9IE1hdGgubWF4KDAsIG9wdGlvbnMuZGVmYXVsdFNmeE1pbkdhcE1zID8/IDQwKTtcbiAgY29uc3Qgbm93ID0gb3B0aW9ucy5ub3cgPz8gKCgpID0+IHBlcmZvcm1hbmNlLm5vdygpKTtcblxuICBsZXQgY3R4OiBBdWRpb0NvbnRleHQgfCBudWxsID0gbnVsbDtcbiAgbGV0IG1hc3RlckdhaW46IEdhaW5Ob2RlIHwgbnVsbCA9IG51bGw7XG4gIGxldCBiZ21HYWluOiBHYWluTm9kZSB8IG51bGwgPSBudWxsO1xuICBsZXQgc2Z4R2FpbjogR2Fpbk5vZGUgfCBudWxsID0gbnVsbDtcbiAgbGV0IGRpc3Bvc2VkID0gZmFsc2U7XG4gIGxldCBtdXRlRXhwbGljaXRseVNldCA9IGZhbHNlO1xuXG4gIGNvbnN0IHJhd0J5dGVzID0gbmV3IE1hcDxzdHJpbmcsIEFycmF5QnVmZmVyPigpO1xuICBjb25zdCBkZWNvZGVkID0gbmV3IE1hcDxzdHJpbmcsIEF1ZGlvQnVmZmVyPigpO1xuICBjb25zdCBwZW5kaW5nTG9hZHMgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTx2b2lkPj4oKTtcbiAgY29uc3QgcmVnaXN0ZXJlZEtleXMgPSBuZXcgU2V0PHN0cmluZz4oKTtcbiAgY29uc3QgcGVuZGluZ0RlY29kZXMgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTxBdWRpb0J1ZmZlciB8IG51bGw+PigpO1xuICBjb25zdCBsYXN0U2Z4QXQgPSBuZXcgTWFwPHN0cmluZywgbnVtYmVyPigpO1xuXG4gIGxldCBjdXJyZW50QmdtOiB7XG4gICAga2V5OiBzdHJpbmc7XG4gICAgc291cmNlOiBBdWRpb0J1ZmZlclNvdXJjZU5vZGU7XG4gICAgZ2FpbjogR2Fpbk5vZGU7XG4gIH0gfCBudWxsID0gbnVsbDtcbiAgbGV0IHBlbmRpbmdCZ206IHtrZXk6IHN0cmluZzsgb3B0czogQmdtUGxheU9wdGlvbnN9IHwgbnVsbCA9IG51bGw7XG4gIGxldCBsb2FkaW5nQmdtS2V5OiBzdHJpbmcgfCBudWxsID0gbnVsbDtcbiAgbGV0IGJnbUdlbmVyYXRpb24gPSAwO1xuXG4gIGlmIChtdXRlU3RvcmFnZUtleSkge1xuICAgIHZvaWQgcmVhZFNhdmVkTXV0ZShtdXRlU3RvcmFnZUtleSkudGhlbigoc2F2ZWQpID0+IHtcbiAgICAgIGlmICghZGlzcG9zZWQgJiYgIW11dGVFeHBsaWNpdGx5U2V0ICYmIHNhdmVkICE9PSBudWxsKSB7XG4gICAgICAgIG11dGVkID0gc2F2ZWQ7XG4gICAgICAgIHN5bmNHYWlucygpO1xuICAgICAgfVxuICAgIH0pO1xuICB9XG5cbiAgZnVuY3Rpb24gc3luY0dhaW5zKCk6IHZvaWQge1xuICAgIGlmIChtYXN0ZXJHYWluKSBtYXN0ZXJHYWluLmdhaW4udmFsdWUgPSBtdXRlZCA/IDAgOiAxO1xuICAgIGlmIChiZ21HYWluKSBiZ21HYWluLmdhaW4udmFsdWUgPSBiZ21Wb2x1bWU7XG4gICAgaWYgKHNmeEdhaW4pIHNmeEdhaW4uZ2Fpbi52YWx1ZSA9IHNmeFZvbHVtZTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGVuc3VyZUNvbnRleHQoKTogQXVkaW9Db250ZXh0IHwgbnVsbCB7XG4gICAgaWYgKGRpc3Bvc2VkKSByZXR1cm4gbnVsbDtcbiAgICBpZiAoY3R4KSByZXR1cm4gY3R4O1xuICAgIGNvbnN0IGN0b3IgPVxuICAgICAgb3B0aW9ucy5jcmVhdGVDb250ZXh0ID8/XG4gICAgICAoKCkgPT4ge1xuICAgICAgICBjb25zdCBBdWRpb0N0eCA9XG4gICAgICAgICAgZ2xvYmFsVGhpcy5BdWRpb0NvbnRleHQgPz9cbiAgICAgICAgICAoZ2xvYmFsVGhpcyBhcyB7d2Via2l0QXVkaW9Db250ZXh0PzogdHlwZW9mIEF1ZGlvQ29udGV4dH0pXG4gICAgICAgICAgICAud2Via2l0QXVkaW9Db250ZXh0O1xuICAgICAgICBpZiAoIUF1ZGlvQ3R4KSB0aHJvdyBuZXcgRXJyb3IoJ0F1ZGlvQ29udGV4dCB1bmF2YWlsYWJsZScpO1xuICAgICAgICByZXR1cm4gbmV3IEF1ZGlvQ3R4KCk7XG4gICAgICB9KTtcbiAgICB0cnkge1xuICAgICAgY3R4ID0gY3RvcigpO1xuICAgICAgbWFzdGVyR2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgICBiZ21HYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIHNmeEdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgYmdtR2Fpbi5jb25uZWN0KG1hc3RlckdhaW4pO1xuICAgICAgc2Z4R2Fpbi5jb25uZWN0KG1hc3RlckdhaW4pO1xuICAgICAgbWFzdGVyR2Fpbi5jb25uZWN0KGN0eC5kZXN0aW5hdGlvbik7XG4gICAgICBzeW5jR2FpbnMoKTtcbiAgICAgIHJldHVybiBjdHg7XG4gICAgfSBjYXRjaCB7XG4gICAgICBjdHggPSBudWxsO1xuICAgICAgcmV0dXJuIG51bGw7XG4gICAgfVxuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gZmV0Y2hCeXRlcyh1cmw6IHN0cmluZyB8IFVSTCk6IFByb21pc2U8QXJyYXlCdWZmZXIgfCBudWxsPiB7XG4gICAgdHJ5IHtcbiAgICAgIC8vIFBsYWluIHN0cmluZyBmZXRjaCgpIHdvcmtzIGluc2lkZSB0aGUgYmxvYjogcHJldmlldyBpZnJhbWUgYnJpZGdlLlxuICAgICAgY29uc3QgcmVzID0gYXdhaXQgZmV0Y2goU3RyaW5nKHVybCkpO1xuICAgICAgaWYgKCFyZXMub2spIHJldHVybiBudWxsO1xuICAgICAgcmV0dXJuIGF3YWl0IHJlcy5hcnJheUJ1ZmZlcigpO1xuICAgIH0gY2F0Y2gge1xuICAgICAgcmV0dXJuIG51bGw7XG4gICAgfVxuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gcmVzb2x2ZUJ1ZmZlcihrZXlPclVybDogc3RyaW5nKTogUHJvbWlzZTxBdWRpb0J1ZmZlciB8IG51bGw+IHtcbiAgICBpZiAoZGlzcG9zZWQpIHJldHVybiBudWxsO1xuICAgIGNvbnN0IGNhY2hlZCA9IGRlY29kZWQuZ2V0KGtleU9yVXJsKTtcbiAgICBpZiAoY2FjaGVkKSByZXR1cm4gY2FjaGVkO1xuICAgIGNvbnN0IGluZmxpZ2h0ID0gcGVuZGluZ0RlY29kZXMuZ2V0KGtleU9yVXJsKTtcbiAgICBpZiAoaW5mbGlnaHQpIHJldHVybiBpbmZsaWdodDtcblxuICAgIGNvbnN0IHRhc2sgPSAoYXN5bmMgKCkgPT4ge1xuICAgICAgdHJ5IHtcbiAgICAgICAgY29uc3QgcGVuZGluZ0xvYWQgPSBwZW5kaW5nTG9hZHMuZ2V0KGtleU9yVXJsKTtcbiAgICAgICAgaWYgKHBlbmRpbmdMb2FkKSB7XG4gICAgICAgICAgYXdhaXQgcGVuZGluZ0xvYWQ7XG4gICAgICAgICAgaWYgKGRpc3Bvc2VkKSByZXR1cm4gbnVsbDtcbiAgICAgICAgICBjb25zdCBhZnRlckxvYWQgPSBkZWNvZGVkLmdldChrZXlPclVybCk7XG4gICAgICAgICAgaWYgKGFmdGVyTG9hZCkgcmV0dXJuIGFmdGVyTG9hZDtcbiAgICAgICAgfVxuICAgICAgICBjb25zdCBhdWRpb0N0eCA9IGVuc3VyZUNvbnRleHQoKTtcbiAgICAgICAgaWYgKCFhdWRpb0N0eCkgcmV0dXJuIG51bGw7XG4gICAgICAgIGxldCBieXRlcyA9IHJhd0J5dGVzLmdldChrZXlPclVybCk7XG4gICAgICAgIGlmICghYnl0ZXMpIHtcbiAgICAgICAgICBpZiAocmVnaXN0ZXJlZEtleXMuaGFzKGtleU9yVXJsKSkgcmV0dXJuIG51bGw7XG4gICAgICAgICAgY29uc3QgZmV0Y2hlZCA9IGF3YWl0IGZldGNoQnl0ZXMoa2V5T3JVcmwpO1xuICAgICAgICAgIGlmICghZmV0Y2hlZCB8fCBkaXNwb3NlZCkgcmV0dXJuIG51bGw7XG4gICAgICAgICAgYnl0ZXMgPSBmZXRjaGVkO1xuICAgICAgICB9XG4gICAgICAgIC8vIFNsaWNlIHNvIGRlY29kZUF1ZGlvRGF0YSBkZXRhY2hpbmcgdGhlIGJ1ZmZlciBkb2VzIG5vdCBjb3JydXB0IGNhY2hlLlxuICAgICAgICBjb25zdCBidWYgPSBhd2FpdCBhdWRpb0N0eC5kZWNvZGVBdWRpb0RhdGEoYnl0ZXMuc2xpY2UoMCkpO1xuICAgICAgICBpZiAoZGlzcG9zZWQpIHJldHVybiBudWxsO1xuICAgICAgICByYXdCeXRlcy5kZWxldGUoa2V5T3JVcmwpO1xuICAgICAgICBkZWNvZGVkLnNldChrZXlPclVybCwgYnVmKTtcbiAgICAgICAgcmV0dXJuIGJ1ZjtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICByYXdCeXRlcy5kZWxldGUoa2V5T3JVcmwpO1xuICAgICAgICByZXR1cm4gbnVsbDtcbiAgICAgIH0gZmluYWxseSB7XG4gICAgICAgIHBlbmRpbmdEZWNvZGVzLmRlbGV0ZShrZXlPclVybCk7XG4gICAgICB9XG4gICAgfSkoKTtcbiAgICBwZW5kaW5nRGVjb2Rlcy5zZXQoa2V5T3JVcmwsIHRhc2spO1xuICAgIHJldHVybiB0YXNrO1xuICB9XG5cbiAgZnVuY3Rpb24gc3RvcEJnbShmYWRlTXMgPSAwKTogdm9pZCB7XG4gICAgYmdtR2VuZXJhdGlvbisrO1xuICAgIHBlbmRpbmdCZ20gPSBudWxsO1xuICAgIGxvYWRpbmdCZ21LZXkgPSBudWxsO1xuICAgIGlmICghY3VycmVudEJnbSkgcmV0dXJuO1xuICAgIGNvbnN0IGFjdGl2ZSA9IGN1cnJlbnRCZ207XG4gICAgY3VycmVudEJnbSA9IG51bGw7XG4gICAgdHJ5IHtcbiAgICAgIGlmIChmYWRlTXMgPiAwICYmIGN0eCAmJiBhY3RpdmUuZ2Fpbi5nYWluLmxpbmVhclJhbXBUb1ZhbHVlQXRUaW1lKSB7XG4gICAgICAgIGNvbnN0IHQgPSBjdHguY3VycmVudFRpbWU7XG4gICAgICAgIGFjdGl2ZS5nYWluLmdhaW4uY2FuY2VsU2NoZWR1bGVkVmFsdWVzPy4odCk7XG4gICAgICAgIGFjdGl2ZS5nYWluLmdhaW4uc2V0VmFsdWVBdFRpbWU/LihhY3RpdmUuZ2Fpbi5nYWluLnZhbHVlLCB0KTtcbiAgICAgICAgYWN0aXZlLmdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSgwLCB0ICsgZmFkZU1zIC8gMTAwMCk7XG4gICAgICAgIGFjdGl2ZS5zb3VyY2Uuc3RvcCh0ICsgZmFkZU1zIC8gMTAwMCk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBhY3RpdmUuc291cmNlLnN0b3AoKTtcbiAgICAgIH1cbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIFNvdXJjZSBtYXkgYWxyZWFkeSBoYXZlIGVuZGVkLlxuICAgIH1cbiAgfVxuXG4gIGZ1bmN0aW9uIHN0YXJ0QmdtTm93KGtleTogc3RyaW5nLCBvcHRzOiBCZ21QbGF5T3B0aW9ucywgZ2VuOiBudW1iZXIpOiB2b2lkIHtcbiAgICBsb2FkaW5nQmdtS2V5ID0ga2V5O1xuICAgIHZvaWQgcmVzb2x2ZUJ1ZmZlcihrZXkpLnRoZW4oKGJ1ZmZlcikgPT4ge1xuICAgICAgaWYgKGdlbiA9PT0gYmdtR2VuZXJhdGlvbiAmJiBsb2FkaW5nQmdtS2V5ID09PSBrZXkpIHtcbiAgICAgICAgbG9hZGluZ0JnbUtleSA9IG51bGw7XG4gICAgICB9XG4gICAgICBpZiAoZGlzcG9zZWQgfHwgZ2VuICE9PSBiZ21HZW5lcmF0aW9uIHx8ICFidWZmZXIgfHwgIWN0eCB8fCAhYmdtR2Fpbikge1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgICBpZiAoY3R4LnN0YXRlID09PSAnc3VzcGVuZGVkJykge1xuICAgICAgICBwZW5kaW5nQmdtID0ge2tleSwgb3B0c307XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIGNvbnN0IHNvdXJjZSA9IGN0eC5jcmVhdGVCdWZmZXJTb3VyY2UoKTtcbiAgICAgIGNvbnN0IGdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgY29uc3QgdGFyZ2V0Vm9sID0gY2xhbXAwMShvcHRzLnZvbHVtZSA/PyAxKTtcbiAgICAgIHNvdXJjZS5idWZmZXIgPSBidWZmZXI7XG4gICAgICBzb3VyY2UubG9vcCA9IG9wdHMubG9vcCA/PyB0cnVlO1xuICAgICAgc291cmNlLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBnYWluLmNvbm5lY3QoYmdtR2Fpbik7XG4gICAgICBjb25zdCBmYWRlTXMgPSBNYXRoLm1heCgwLCBvcHRzLmZhZGVNcyA/PyAwKTtcbiAgICAgIGlmIChmYWRlTXMgPiAwICYmIGdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSkge1xuICAgICAgICBjb25zdCB0ID0gY3R4LmN1cnJlbnRUaW1lO1xuICAgICAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWU/LigwLCB0KTtcbiAgICAgICAgZ2Fpbi5nYWluLmxpbmVhclJhbXBUb1ZhbHVlQXRUaW1lKHRhcmdldFZvbCwgdCArIGZhZGVNcyAvIDEwMDApO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgZ2Fpbi5nYWluLnZhbHVlID0gdGFyZ2V0Vm9sO1xuICAgICAgfVxuICAgICAgc291cmNlLm9uZW5kZWQgPSAoKSA9PiB7XG4gICAgICAgIGlmIChjdXJyZW50QmdtPy5zb3VyY2UgPT09IHNvdXJjZSkge1xuICAgICAgICAgIGN1cnJlbnRCZ20gPSBudWxsO1xuICAgICAgICB9XG4gICAgICB9O1xuICAgICAgc291cmNlLnN0YXJ0KCk7XG4gICAgICBjdXJyZW50QmdtID0ge2tleSwgc291cmNlLCBnYWlufTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIHBsYXlCZ20oa2V5T3JVcmw6IHN0cmluZywgb3B0czogQmdtUGxheU9wdGlvbnMgPSB7fSk6IHZvaWQge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIGlmIChjdXJyZW50QmdtPy5rZXkgPT09IGtleU9yVXJsIHx8IGxvYWRpbmdCZ21LZXkgPT09IGtleU9yVXJsKSByZXR1cm47XG4gICAgc3RvcEJnbShvcHRzLmZhZGVNcyA/PyAwKTtcbiAgICBjb25zdCBnZW4gPSArK2JnbUdlbmVyYXRpb247XG4gICAgY29uc3QgYXVkaW9DdHggPSBlbnN1cmVDb250ZXh0KCk7XG4gICAgaWYgKCFhdWRpb0N0eCB8fCBhdWRpb0N0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcpIHtcbiAgICAgIHBlbmRpbmdCZ20gPSB7a2V5OiBrZXlPclVybCwgb3B0c307XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIHN0YXJ0QmdtTm93KGtleU9yVXJsLCBvcHRzLCBnZW4pO1xuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gdW5sb2NrKCk6IFByb21pc2U8dm9pZD4ge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIGNvbnN0IGF1ZGlvQ3R4ID0gZW5zdXJlQ29udGV4dCgpO1xuICAgIGlmICghYXVkaW9DdHgpIHJldHVybjtcbiAgICBpZiAoYXVkaW9DdHguc3RhdGUgPT09ICdzdXNwZW5kZWQnKSB7XG4gICAgICB0cnkge1xuICAgICAgICBhd2FpdCBhdWRpb0N0eC5yZXN1bWUoKTtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgfVxuICAgIGlmIChhdWRpb0N0eC5zdGF0ZSA9PT0gJ3J1bm5pbmcnKSB7XG4gICAgICBhYm9ydC5hYm9ydCgpO1xuICAgICAgaWYgKHBlbmRpbmdCZ20gJiYgIWRpc3Bvc2VkKSB7XG4gICAgICAgIGNvbnN0IHtrZXksIG9wdHN9ID0gcGVuZGluZ0JnbTtcbiAgICAgICAgcGVuZGluZ0JnbSA9IG51bGw7XG4gICAgICAgIHN0YXJ0QmdtTm93KGtleSwgb3B0cywgYmdtR2VuZXJhdGlvbik7XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgY29uc3QgYWJvcnQgPSBuZXcgQWJvcnRDb250cm9sbGVyKCk7XG4gIGNvbnN0IHdpbiA9IChnbG9iYWxUaGlzIGFzIHt3aW5kb3c/OiBXaW5kb3d9KS53aW5kb3c7XG4gIGlmICh3aW4/LmFkZEV2ZW50TGlzdGVuZXIpIHtcbiAgICBjb25zdCBvbkdlc3R1cmUgPSAoKSA9PiB7XG4gICAgICB2b2lkIHVubG9jaygpO1xuICAgIH07XG4gICAgd2luLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgb25HZXN0dXJlLCB7c2lnbmFsOiBhYm9ydC5zaWduYWx9KTtcbiAgICB3aW4uYWRkRXZlbnRMaXN0ZW5lcigna2V5ZG93bicsIG9uR2VzdHVyZSwge3NpZ25hbDogYWJvcnQuc2lnbmFsfSk7XG4gIH1cblxuICByZXR1cm4ge1xuICAgIGdldCBjb250ZXh0KCkge1xuICAgICAgcmV0dXJuIGN0eDtcbiAgICB9LFxuICAgIGdldCBiZ21HYWluKCkge1xuICAgICAgcmV0dXJuIGJnbUdhaW47XG4gICAgfSxcbiAgICBnZXQgc2Z4R2FpbigpIHtcbiAgICAgIHJldHVybiBzZnhHYWluO1xuICAgIH0sXG4gICAgdW5sb2NrLFxuICAgIGFzeW5jIGxvYWQodHJhY2tzKSB7XG4gICAgICBpZiAoZGlzcG9zZWQpIHJldHVybiB7bG9hZGVkOiBbXSwgZmFpbGVkOiBPYmplY3Qua2V5cyh0cmFja3MpfTtcbiAgICAgIGNvbnN0IGxvYWRlZDogc3RyaW5nW10gPSBbXTtcbiAgICAgIGNvbnN0IGZhaWxlZDogc3RyaW5nW10gPSBbXTtcbiAgICAgIGF3YWl0IFByb21pc2UuYWxsKFxuICAgICAgICBPYmplY3QuZW50cmllcyh0cmFja3MpLm1hcCgoW2tleSwgdXJsXSkgPT4ge1xuICAgICAgICAgIHJlZ2lzdGVyZWRLZXlzLmFkZChrZXkpO1xuICAgICAgICAgIGNvbnN0IHRhc2sgPSAoYXN5bmMgKCkgPT4ge1xuICAgICAgICAgICAgY29uc3QgYnl0ZXMgPSBhd2FpdCBmZXRjaEJ5dGVzKHVybCk7XG4gICAgICAgICAgICBpZiAoIWJ5dGVzIHx8IGRpc3Bvc2VkKSB7XG4gICAgICAgICAgICAgIGZhaWxlZC5wdXNoKGtleSk7XG4gICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChjdHgpIHtcbiAgICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCBidWYgPSBhd2FpdCBjdHguZGVjb2RlQXVkaW9EYXRhKGJ5dGVzLnNsaWNlKDApKTtcbiAgICAgICAgICAgICAgICBpZiAoZGlzcG9zZWQpIHtcbiAgICAgICAgICAgICAgICAgIGZhaWxlZC5wdXNoKGtleSk7XG4gICAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGRlY29kZWQuc2V0KGtleSwgYnVmKTtcbiAgICAgICAgICAgICAgICBsb2FkZWQucHVzaChrZXkpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgICAgICAgZmFpbGVkLnB1c2goa2V5KTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJhd0J5dGVzLnNldChrZXksIGJ5dGVzKTtcbiAgICAgICAgICAgIGxvYWRlZC5wdXNoKGtleSk7XG4gICAgICAgICAgfSkoKTtcbiAgICAgICAgICBjb25zdCB0cmFja2VkID0gdGFzay5maW5hbGx5KCgpID0+IHtcbiAgICAgICAgICAgIGlmIChwZW5kaW5nTG9hZHMuZ2V0KGtleSkgPT09IHRyYWNrZWQpIHtcbiAgICAgICAgICAgICAgcGVuZGluZ0xvYWRzLmRlbGV0ZShrZXkpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgIH0pO1xuICAgICAgICAgIHBlbmRpbmdMb2Fkcy5zZXQoa2V5LCB0cmFja2VkKTtcbiAgICAgICAgICByZXR1cm4gdHJhY2tlZDtcbiAgICAgICAgfSksXG4gICAgICApO1xuICAgICAgcmV0dXJuIHtsb2FkZWQsIGZhaWxlZH07XG4gICAgfSxcbiAgICBwbGF5QmdtLFxuICAgIHN0b3BCZ20sXG4gICAgcGxheVNmeChrZXlPclVybCwgb3B0cyA9IHt9KSB7XG4gICAgICBpZiAoZGlzcG9zZWQgfHwgbXV0ZWQpIHJldHVybjtcbiAgICAgIGNvbnN0IGF1ZGlvQ3R4ID0gZW5zdXJlQ29udGV4dCgpO1xuICAgICAgaWYgKCFhdWRpb0N0eCB8fCBhdWRpb0N0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcgfHwgIXNmeEdhaW4pIHJldHVybjtcbiAgICAgIGNvbnN0IG1pbkdhcCA9IG9wdHMubWluR2FwTXMgPz8gZGVmYXVsdFNmeE1pbkdhcE1zO1xuICAgICAgY29uc3QgdCA9IG5vdygpO1xuICAgICAgY29uc3QgcHJldiA9IGxhc3RTZnhBdC5nZXQoa2V5T3JVcmwpO1xuICAgICAgaWYgKG1pbkdhcCA+IDAgJiYgcHJldiAhPT0gdW5kZWZpbmVkICYmIHQgLSBwcmV2IDwgbWluR2FwKSByZXR1cm47XG4gICAgICBsYXN0U2Z4QXQuc2V0KGtleU9yVXJsLCB0KTtcblxuICAgICAgdm9pZCByZXNvbHZlQnVmZmVyKGtleU9yVXJsKS50aGVuKChidWZmZXIpID0+IHtcbiAgICAgICAgaWYgKGRpc3Bvc2VkIHx8IG11dGVkIHx8ICFidWZmZXIgfHwgIWN0eCB8fCAhc2Z4R2FpbikgcmV0dXJuO1xuICAgICAgICBjb25zdCBzb3VyY2UgPSBjdHguY3JlYXRlQnVmZmVyU291cmNlKCk7XG4gICAgICAgIGNvbnN0IGdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgICBzb3VyY2UuYnVmZmVyID0gYnVmZmVyO1xuICAgICAgICBjb25zdCBiYXNlUmF0ZSA9IG9wdHMucmF0ZSA/PyAxO1xuICAgICAgICBjb25zdCBqaXR0ZXIgPSBvcHRzLmppdHRlciA/PyAwO1xuICAgICAgICBpZiAoc291cmNlLnBsYXliYWNrUmF0ZSkge1xuICAgICAgICAgIHNvdXJjZS5wbGF5YmFja1JhdGUudmFsdWUgPVxuICAgICAgICAgICAgaml0dGVyID4gMFxuICAgICAgICAgICAgICA/IE1hdGgubWF4KDAuMjUsIGJhc2VSYXRlICsgKE1hdGgucmFuZG9tKCkgKiAyIC0gMSkgKiBqaXR0ZXIpXG4gICAgICAgICAgICAgIDogYmFzZVJhdGU7XG4gICAgICAgIH1cbiAgICAgICAgZ2Fpbi5nYWluLnZhbHVlID0gY2xhbXAwMShvcHRzLnZvbHVtZSA/PyAxKTtcbiAgICAgICAgc291cmNlLmNvbm5lY3QoZ2Fpbik7XG4gICAgICAgIGdhaW4uY29ubmVjdChzZnhHYWluKTtcbiAgICAgICAgc291cmNlLnN0YXJ0KCk7XG4gICAgICB9KTtcbiAgICB9LFxuICAgIHNldE11dGVkKG5leHQpIHtcbiAgICAgIG11dGVFeHBsaWNpdGx5U2V0ID0gdHJ1ZTtcbiAgICAgIG11dGVkID0gQm9vbGVhbihuZXh0KTtcbiAgICAgIHN5bmNHYWlucygpO1xuICAgICAgaWYgKG11dGVTdG9yYWdlS2V5KSB3cml0ZVNhdmVkTXV0ZShtdXRlU3RvcmFnZUtleSwgbXV0ZWQpO1xuICAgIH0sXG4gICAgdG9nZ2xlTXV0ZSgpIHtcbiAgICAgIG11dGVFeHBsaWNpdGx5U2V0ID0gdHJ1ZTtcbiAgICAgIG11dGVkID0gIW11dGVkO1xuICAgICAgc3luY0dhaW5zKCk7XG4gICAgICBpZiAobXV0ZVN0b3JhZ2VLZXkpIHdyaXRlU2F2ZWRNdXRlKG11dGVTdG9yYWdlS2V5LCBtdXRlZCk7XG4gICAgICByZXR1cm4gbXV0ZWQ7XG4gICAgfSxcbiAgICBpc011dGVkOiAoKSA9PiBtdXRlZCxcbiAgICBzZXRCZ21Wb2x1bWUodm9sdW1lKSB7XG4gICAgICBiZ21Wb2x1bWUgPSBjbGFtcDAxKHZvbHVtZSk7XG4gICAgICBzeW5jR2FpbnMoKTtcbiAgICB9LFxuICAgIHNldFNmeFZvbHVtZSh2b2x1bWUpIHtcbiAgICAgIHNmeFZvbHVtZSA9IGNsYW1wMDEodm9sdW1lKTtcbiAgICAgIHN5bmNHYWlucygpO1xuICAgIH0sXG4gICAgZGlzcG9zZSgpIHtcbiAgICAgIGRpc3Bvc2VkID0gdHJ1ZTtcbiAgICAgIHN0b3BCZ20oKTtcbiAgICAgIGFib3J0LmFib3J0KCk7XG4gICAgICBjb25zdCB0b0Nsb3NlID0gY3R4O1xuICAgICAgY3R4ID0gbnVsbDtcbiAgICAgIG1hc3RlckdhaW4gPSBudWxsO1xuICAgICAgYmdtR2FpbiA9IG51bGw7XG4gICAgICBzZnhHYWluID0gbnVsbDtcbiAgICAgIHZvaWQgdG9DbG9zZT8uY2xvc2U/LigpLmNhdGNoKCgpID0+IHt9KTtcbiAgICB9LFxuICB9O1xufVxuIiwgImltcG9ydCB7IGNyZWF0ZUF1ZGlvLCB0eXBlIEF1ZGlvTWFuYWdlciB9IGZyb20gJ0BwaWxsb3dmb3J0L3dlYi1raXQvYXVkaW8nO1xuaW1wb3J0IHR5cGUgeyBNdXNpY0dlbnJlIH0gZnJvbSAnLi90eXBlcyc7XG5cbmNvbnN0IEdFTlJFX1RSQUNLUzogUmVjb3JkPE11c2ljR2VucmUsIHN0cmluZz4gPSB7XG4gIGVsZXRyb25pY2E6ICdhc3NldHMvYXVkaW8vYmdtX2VsZXRyb25pY2EubXAzJyxcbiAgcm9jazogJ2Fzc2V0cy9hdWRpby9iZ21fcm9jay5tcDMnLFxuICBoaXBob3A6ICdhc3NldHMvYXVkaW8vYmdtX2hpcGhvcC5tcDMnLFxufTtcblxuZXhwb3J0IGNvbnN0IEdFTlJFX0xBQkVMUzogUmVjb3JkPE11c2ljR2VucmUsIHN0cmluZz4gPSB7XG4gIGVsZXRyb25pY2E6ICdFTEVUUlx1MDBENE5JQ0EnLFxuICByb2NrOiAnUk9DSycsXG4gIGhpcGhvcDogJ0hJUC1IT1AnLFxufTtcblxuZXhwb3J0IGNsYXNzIFJhY2luZ0F1ZGlvIHtcbiAgcHJpdmF0ZSBtYW5hZ2VyOiBBdWRpb01hbmFnZXI7XG4gIHByaXZhdGUgZ2VucmU6IE11c2ljR2VucmUgPSAnZWxldHJvbmljYSc7XG4gIHByaXZhdGUgbG9hZGVkID0gZmFsc2U7XG4gIHByaXZhdGUgc3ludGhzUmVhZHkgPSBmYWxzZTtcbiAgcHJpdmF0ZSBiZ21TdGFydGVkID0gZmFsc2U7XG5cbiAgLy8gQ29udGludW91cyBzeW50aCBub2Rlc1xuICBwcml2YXRlIGVuZ2luZU9zYzE6IE9zY2lsbGF0b3JOb2RlIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgZW5naW5lT3NjMjogT3NjaWxsYXRvck5vZGUgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBlbmdpbmVGaWx0ZXI6IEJpcXVhZEZpbHRlck5vZGUgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBlbmdpbmVHYWluOiBHYWluTm9kZSB8IG51bGwgPSBudWxsO1xuXG4gIHByaXZhdGUgZHJpZnRHYWluOiBHYWluTm9kZSB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGRyaWZ0RmlsdGVyOiBCaXF1YWRGaWx0ZXJOb2RlIHwgbnVsbCA9IG51bGw7XG5cbiAgcHJpdmF0ZSBzaXJlbk9zYzogT3NjaWxsYXRvck5vZGUgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBzaXJlbkdhaW46IEdhaW5Ob2RlIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgc2lyZW5QaGFzZSA9IDA7XG5cbiAgcHJpdmF0ZSBub2lzZUJ1ZmZlcjogQXVkaW9CdWZmZXIgfCBudWxsID0gbnVsbDtcblxuICBjb25zdHJ1Y3RvcigpIHtcbiAgICB0aGlzLm1hbmFnZXIgPSBjcmVhdGVBdWRpbyh7XG4gICAgICBiZ21Wb2x1bWU6IDAuNDgsXG4gICAgICBzZnhWb2x1bWU6IDAuNjUsXG4gICAgICBtdXRlU3RvcmFnZUtleTogJ2FzZmFsdG9fcXVlbnRlX211dGUnLFxuICAgIH0pO1xuICB9XG5cbiAgcHVibGljIGFzeW5jIHByZWxvYWQoKTogUHJvbWlzZTx2b2lkPiB7XG4gICAgaWYgKHRoaXMubG9hZGVkKSByZXR1cm47XG4gICAgYXdhaXQgdGhpcy5tYW5hZ2VyLmxvYWQoR0VOUkVfVFJBQ0tTKTtcbiAgICB0aGlzLmxvYWRlZCA9IHRydWU7XG4gIH1cblxuICBwdWJsaWMgdW5sb2NrKCk6IHZvaWQge1xuICAgIHRoaXMubWFuYWdlci51bmxvY2soKTtcbiAgICBpZiAoIXRoaXMuc3ludGhzUmVhZHkgJiYgdGhpcy5tYW5hZ2VyLmNvbnRleHQgJiYgdGhpcy5tYW5hZ2VyLnNmeEdhaW4pIHtcbiAgICAgIHRoaXMuaW5pdENvbnRpbnVvdXNTeW50aHModGhpcy5tYW5hZ2VyLmNvbnRleHQsIHRoaXMubWFuYWdlci5zZnhHYWluKTtcbiAgICB9XG4gICAgaWYgKCF0aGlzLmJnbVN0YXJ0ZWQgJiYgdGhpcy5sb2FkZWQpIHtcbiAgICAgIHRoaXMucGxheUN1cnJlbnRHZW5yZSgpO1xuICAgIH1cbiAgfVxuXG4gIHB1YmxpYyBnZXRHZW5yZSgpOiBNdXNpY0dlbnJlIHtcbiAgICByZXR1cm4gdGhpcy5nZW5yZTtcbiAgfVxuXG4gIHB1YmxpYyBzZXRHZW5yZShnZW5yZTogTXVzaWNHZW5yZSk6IHZvaWQge1xuICAgIHRoaXMuZ2VucmUgPSBnZW5yZTtcbiAgICBpZiAodGhpcy5tYW5hZ2VyLmNvbnRleHQgJiYgdGhpcy5sb2FkZWQpIHtcbiAgICAgIHRoaXMucGxheUN1cnJlbnRHZW5yZSgpO1xuICAgIH1cbiAgfVxuXG4gIHB1YmxpYyBjeWNsZUdlbnJlKCk6IE11c2ljR2VucmUge1xuICAgIGNvbnN0IG9yZGVyOiBNdXNpY0dlbnJlW10gPSBbJ2VsZXRyb25pY2EnLCAncm9jaycsICdoaXBob3AnXTtcbiAgICBjb25zdCBpZHggPSAob3JkZXIuaW5kZXhPZih0aGlzLmdlbnJlKSArIDEpICUgb3JkZXIubGVuZ3RoO1xuICAgIHRoaXMuc2V0R2VucmUob3JkZXJbaWR4XSk7XG4gICAgcmV0dXJuIHRoaXMuZ2VucmU7XG4gIH1cblxuICBwcml2YXRlIHBsYXlDdXJyZW50R2VucmUoKTogdm9pZCB7XG4gICAgdGhpcy5iZ21TdGFydGVkID0gdHJ1ZTtcbiAgICB0aGlzLm1hbmFnZXIucGxheUJnbSh0aGlzLmdlbnJlLCB7IGxvb3A6IHRydWUsIHZvbHVtZTogMC41MiwgZmFkZU1zOiAzNTAgfSk7XG4gIH1cblxuICBwdWJsaWMgaXNNdXRlZCgpOiBib29sZWFuIHtcbiAgICByZXR1cm4gdGhpcy5tYW5hZ2VyLmlzTXV0ZWQoKTtcbiAgfVxuXG4gIHB1YmxpYyB0b2dnbGVNdXRlKCk6IGJvb2xlYW4ge1xuICAgIHRoaXMubWFuYWdlci50b2dnbGVNdXRlKCk7XG4gICAgcmV0dXJuIHRoaXMubWFuYWdlci5pc011dGVkKCk7XG4gIH1cblxuICBwcml2YXRlIGluaXRDb250aW51b3VzU3ludGhzKGN0eDogQXVkaW9Db250ZXh0LCBkZXN0OiBHYWluTm9kZSk6IHZvaWQge1xuICAgIHRoaXMuc3ludGhzUmVhZHkgPSB0cnVlO1xuXG4gICAgLy8gU2hhcmVkIHdoaXRlIG5vaXNlIGJ1ZmZlciBmb3IgZHJpZnQgJiB0dXJibyB3aG9vc2hlc1xuICAgIGNvbnN0IGxlbiA9IGN0eC5zYW1wbGVSYXRlICogMjtcbiAgICB0aGlzLm5vaXNlQnVmZmVyID0gY3R4LmNyZWF0ZUJ1ZmZlcigxLCBsZW4sIGN0eC5zYW1wbGVSYXRlKTtcbiAgICBjb25zdCBkYXRhID0gdGhpcy5ub2lzZUJ1ZmZlci5nZXRDaGFubmVsRGF0YSgwKTtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IGxlbjsgaSsrKSB7XG4gICAgICBkYXRhW2ldID0gTWF0aC5yYW5kb20oKSAqIDIgLSAxO1xuICAgIH1cblxuICAgIC8vIDEuIFNwb3J0YmlrZSBFbmdpbmUgKGR1YWwgc2F3dG9vdGgvdHJpYW5nbGUgdGhyb3VnaCByZXNvbmFudCBsb3dwYXNzKVxuICAgIHRoaXMuZW5naW5lRmlsdGVyID0gY3R4LmNyZWF0ZUJpcXVhZEZpbHRlcigpO1xuICAgIHRoaXMuZW5naW5lRmlsdGVyLnR5cGUgPSAnbG93cGFzcyc7XG4gICAgdGhpcy5lbmdpbmVGaWx0ZXIuZnJlcXVlbmN5LnZhbHVlID0gMzIwO1xuICAgIHRoaXMuZW5naW5lRmlsdGVyLlEudmFsdWUgPSAzLjI7XG5cbiAgICB0aGlzLmVuZ2luZUdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgIHRoaXMuZW5naW5lR2Fpbi5nYWluLnZhbHVlID0gMC4wMDAxO1xuXG4gICAgdGhpcy5lbmdpbmVPc2MxID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICB0aGlzLmVuZ2luZU9zYzEudHlwZSA9ICdzYXd0b290aCc7XG4gICAgdGhpcy5lbmdpbmVPc2MxLmZyZXF1ZW5jeS52YWx1ZSA9IDcyO1xuXG4gICAgdGhpcy5lbmdpbmVPc2MyID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICB0aGlzLmVuZ2luZU9zYzIudHlwZSA9ICd0cmlhbmdsZSc7XG4gICAgdGhpcy5lbmdpbmVPc2MyLmZyZXF1ZW5jeS52YWx1ZSA9IDE0NDtcblxuICAgIGNvbnN0IHN1YkdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgIHN1YkdhaW4uZ2Fpbi52YWx1ZSA9IDAuNTU7XG5cbiAgICB0aGlzLmVuZ2luZU9zYzEuY29ubmVjdCh0aGlzLmVuZ2luZUZpbHRlcik7XG4gICAgdGhpcy5lbmdpbmVPc2MyLmNvbm5lY3Qoc3ViR2Fpbik7XG4gICAgc3ViR2Fpbi5jb25uZWN0KHRoaXMuZW5naW5lRmlsdGVyKTtcbiAgICB0aGlzLmVuZ2luZUZpbHRlci5jb25uZWN0KHRoaXMuZW5naW5lR2Fpbik7XG4gICAgdGhpcy5lbmdpbmVHYWluLmNvbm5lY3QoZGVzdCk7XG5cbiAgICB0aGlzLmVuZ2luZU9zYzEuc3RhcnQoKTtcbiAgICB0aGlzLmVuZ2luZU9zYzIuc3RhcnQoKTtcblxuICAgIC8vIDIuIFRpcmUgRHJpZnQgU2NyZWVjaFxuICAgIGNvbnN0IGRyaWZ0U3JjID0gY3R4LmNyZWF0ZUJ1ZmZlclNvdXJjZSgpO1xuICAgIGRyaWZ0U3JjLmJ1ZmZlciA9IHRoaXMubm9pc2VCdWZmZXI7XG4gICAgZHJpZnRTcmMubG9vcCA9IHRydWU7XG5cbiAgICB0aGlzLmRyaWZ0RmlsdGVyID0gY3R4LmNyZWF0ZUJpcXVhZEZpbHRlcigpO1xuICAgIHRoaXMuZHJpZnRGaWx0ZXIudHlwZSA9ICdiYW5kcGFzcyc7XG4gICAgdGhpcy5kcmlmdEZpbHRlci5mcmVxdWVuY3kudmFsdWUgPSAxNTUwO1xuICAgIHRoaXMuZHJpZnRGaWx0ZXIuUS52YWx1ZSA9IDYuNTtcblxuICAgIHRoaXMuZHJpZnRHYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICB0aGlzLmRyaWZ0R2Fpbi5nYWluLnZhbHVlID0gMC4wMDAxO1xuXG4gICAgZHJpZnRTcmMuY29ubmVjdCh0aGlzLmRyaWZ0RmlsdGVyKTtcbiAgICB0aGlzLmRyaWZ0RmlsdGVyLmNvbm5lY3QodGhpcy5kcmlmdEdhaW4pO1xuICAgIHRoaXMuZHJpZnRHYWluLmNvbm5lY3QoZGVzdCk7XG4gICAgZHJpZnRTcmMuc3RhcnQoKTtcblxuICAgIC8vIDMuIFBvbGljZSBTaXJlblxuICAgIHRoaXMuc2lyZW5Pc2MgPSBjdHguY3JlYXRlT3NjaWxsYXRvcigpO1xuICAgIHRoaXMuc2lyZW5Pc2MudHlwZSA9ICd0cmlhbmdsZSc7XG4gICAgdGhpcy5zaXJlbk9zYy5mcmVxdWVuY3kudmFsdWUgPSA3NDA7XG5cbiAgICB0aGlzLnNpcmVuR2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgdGhpcy5zaXJlbkdhaW4uZ2Fpbi52YWx1ZSA9IDAuMDAwMTtcblxuICAgIHRoaXMuc2lyZW5Pc2MuY29ubmVjdCh0aGlzLnNpcmVuR2Fpbik7XG4gICAgdGhpcy5zaXJlbkdhaW4uY29ubmVjdChkZXN0KTtcbiAgICB0aGlzLnNpcmVuT3NjLnN0YXJ0KCk7XG4gIH1cblxuICBwdWJsaWMgdXBkYXRlQ29udGludW91cyhcbiAgICBkdDogbnVtYmVyLFxuICAgIGFjdGl2ZTogYm9vbGVhbixcbiAgICBzcGVlZE5vcm06IG51bWJlcixcbiAgICBkcmlmdGluZzogYm9vbGVhbixcbiAgICB0dXJib0FjdGl2ZTogYm9vbGVhbixcbiAgICBwb2xpY2VQcm94aW1pdHk6IG51bWJlclxuICApOiB2b2lkIHtcbiAgICBjb25zdCBjdHggPSB0aGlzLm1hbmFnZXIuY29udGV4dDtcbiAgICBpZiAoIWN0eCB8fCAhdGhpcy5zeW50aHNSZWFkeSB8fCAhdGhpcy5lbmdpbmVHYWluIHx8ICF0aGlzLmVuZ2luZU9zYzEgfHwgIXRoaXMuZW5naW5lT3NjMiB8fCAhdGhpcy5lbmdpbmVGaWx0ZXIpIHtcbiAgICAgIHJldHVybjtcbiAgICB9XG5cbiAgICBjb25zdCBub3cgPSBjdHguY3VycmVudFRpbWU7XG4gICAgaWYgKCFhY3RpdmUpIHtcbiAgICAgIHRoaXMuZW5naW5lR2Fpbi5nYWluLnNldFRhcmdldEF0VGltZSgwLjAwMDEsIG5vdywgMC4wOCk7XG4gICAgICB0aGlzLmRyaWZ0R2Fpbj8uZ2Fpbi5zZXRUYXJnZXRBdFRpbWUoMC4wMDAxLCBub3csIDAuMDUpO1xuICAgICAgdGhpcy5zaXJlbkdhaW4/LmdhaW4uc2V0VGFyZ2V0QXRUaW1lKDAuMDAwMSwgbm93LCAwLjA4KTtcbiAgICAgIHJldHVybjtcbiAgICB9XG5cbiAgICAvLyBTaW11bGF0ZSA1LWdlYXIgUlBNIHNhd3Rvb3RoIGN1cnZlIHNvIGVuZ2luZSBzb3VuZHMgdGhyaWxsaW5nIGFzIHNwZWVkIGNsaW1ic1xuICAgIGNvbnN0IGdlYXJQb3MgPSAoc3BlZWROb3JtICogNC40KSAlIDEuMDtcbiAgICBjb25zdCBiYXNlRnJlcSA9IDY4ICsgc3BlZWROb3JtICogMTM1ICsgZ2VhclBvcyAqIDU1ICsgKHR1cmJvQWN0aXZlID8gNDUgOiAwKTtcbiAgICB0aGlzLmVuZ2luZU9zYzEuZnJlcXVlbmN5LnNldFRhcmdldEF0VGltZShiYXNlRnJlcSwgbm93LCAwLjA0KTtcbiAgICB0aGlzLmVuZ2luZU9zYzIuZnJlcXVlbmN5LnNldFRhcmdldEF0VGltZShiYXNlRnJlcSAqIDEuOTksIG5vdywgMC4wNCk7XG4gICAgdGhpcy5lbmdpbmVGaWx0ZXIuZnJlcXVlbmN5LnNldFRhcmdldEF0VGltZShcbiAgICAgIDI4MCArIHNwZWVkTm9ybSAqIDEyMDAgKyAodHVyYm9BY3RpdmUgPyA5MDAgOiAwKSxcbiAgICAgIG5vdyxcbiAgICAgIDAuMDVcbiAgICApO1xuICAgIHRoaXMuZW5naW5lR2Fpbi5nYWluLnNldFRhcmdldEF0VGltZShcbiAgICAgIDAuMDY1ICsgc3BlZWROb3JtICogMC4wNzUgKyAodHVyYm9BY3RpdmUgPyAwLjA0IDogMCksXG4gICAgICBub3csXG4gICAgICAwLjA1XG4gICAgKTtcblxuICAgIC8vIERyaWZ0IHNjcmVlY2hcbiAgICBpZiAodGhpcy5kcmlmdEdhaW4gJiYgdGhpcy5kcmlmdEZpbHRlcikge1xuICAgICAgY29uc3QgdGFyZ2V0RHJpZnQgPSBkcmlmdGluZyAmJiBzcGVlZE5vcm0gPiAwLjI1ID8gMC4wOTUgOiAwLjAwMDE7XG4gICAgICB0aGlzLmRyaWZ0R2Fpbi5nYWluLnNldFRhcmdldEF0VGltZSh0YXJnZXREcmlmdCwgbm93LCAwLjA0KTtcbiAgICAgIHRoaXMuZHJpZnRGaWx0ZXIuZnJlcXVlbmN5LnNldFRhcmdldEF0VGltZSgxNDAwICsgc3BlZWROb3JtICogNDgwLCBub3csIDAuMDUpO1xuICAgIH1cblxuICAgIC8vIFBvbGljZSBzaXJlbiB3YWlsXG4gICAgaWYgKHRoaXMuc2lyZW5Pc2MgJiYgdGhpcy5zaXJlbkdhaW4pIHtcbiAgICAgIHRoaXMuc2lyZW5QaGFzZSArPSBkdCAqIDQuMjtcbiAgICAgIGNvbnN0IHdhaWwgPSA2OTAgKyBNYXRoLnNpbih0aGlzLnNpcmVuUGhhc2UpICogMjQwO1xuICAgICAgdGhpcy5zaXJlbk9zYy5mcmVxdWVuY3kuc2V0VGFyZ2V0QXRUaW1lKHdhaWwsIG5vdywgMC4wMyk7XG4gICAgICBjb25zdCB0YXJnZXRTaXJlbiA9IHBvbGljZVByb3hpbWl0eSA+IDAuMDUgPyBwb2xpY2VQcm94aW1pdHkgKiAwLjA1NSA6IDAuMDAwMTtcbiAgICAgIHRoaXMuc2lyZW5HYWluLmdhaW4uc2V0VGFyZ2V0QXRUaW1lKHRhcmdldFNpcmVuLCBub3csIDAuMDgpO1xuICAgIH1cbiAgfVxuXG4gIHB1YmxpYyBwbGF5VHVyYm9CdXJzdCgpOiB2b2lkIHtcbiAgICBjb25zdCBjdHggPSB0aGlzLm1hbmFnZXIuY29udGV4dDtcbiAgICBjb25zdCBkZXN0ID0gdGhpcy5tYW5hZ2VyLnNmeEdhaW47XG4gICAgaWYgKCFjdHggfHwgIWRlc3QgfHwgIXRoaXMubm9pc2VCdWZmZXIpIHJldHVybjtcblxuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcbiAgICBjb25zdCBzcmMgPSBjdHguY3JlYXRlQnVmZmVyU291cmNlKCk7XG4gICAgc3JjLmJ1ZmZlciA9IHRoaXMubm9pc2VCdWZmZXI7XG5cbiAgICBjb25zdCBmaWx0ZXIgPSBjdHguY3JlYXRlQmlxdWFkRmlsdGVyKCk7XG4gICAgZmlsdGVyLnR5cGUgPSAnYmFuZHBhc3MnO1xuICAgIGZpbHRlci5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoMzIwLCBub3cpO1xuICAgIGZpbHRlci5mcmVxdWVuY3kuZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgyMjAwLCBub3cgKyAwLjM1KTtcbiAgICBmaWx0ZXIuUS52YWx1ZSA9IDEuODtcblxuICAgIGNvbnN0IGcgPSBjdHguY3JlYXRlR2FpbigpO1xuICAgIGcuZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjAwMSwgbm93KTtcbiAgICBnLmdhaW4ubGluZWFyUmFtcFRvVmFsdWVBdFRpbWUoMC4yNCwgbm93ICsgMC4wNik7XG4gICAgZy5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIG5vdyArIDAuNTUpO1xuXG4gICAgc3JjLmNvbm5lY3QoZmlsdGVyKTtcbiAgICBmaWx0ZXIuY29ubmVjdChnKTtcbiAgICBnLmNvbm5lY3QoZGVzdCk7XG4gICAgc3JjLnN0YXJ0KG5vdyk7XG4gICAgc3JjLnN0b3Aobm93ICsgMC41OCk7XG4gIH1cblxuICBwdWJsaWMgcGxheVBpY2t1cCgpOiB2b2lkIHtcbiAgICBjb25zdCBjdHggPSB0aGlzLm1hbmFnZXIuY29udGV4dDtcbiAgICBjb25zdCBkZXN0ID0gdGhpcy5tYW5hZ2VyLnNmeEdhaW47XG4gICAgaWYgKCFjdHggfHwgIWRlc3QpIHJldHVybjtcblxuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcbiAgICBjb25zdCBub3RlcyA9IFs1ODcuMzMsIDg4MCwgMTE3NC42Nl07XG4gICAgbm90ZXMuZm9yRWFjaCgoZnJlcSwgaSkgPT4ge1xuICAgICAgY29uc3Qgb3NjID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICAgIGNvbnN0IGcgPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgb3NjLnR5cGUgPSAndHJpYW5nbGUnO1xuICAgICAgb3NjLmZyZXF1ZW5jeS5zZXRWYWx1ZUF0VGltZShmcmVxLCBub3cgKyBpICogMC4wNDUpO1xuICAgICAgZy5nYWluLnNldFZhbHVlQXRUaW1lKDAuMTQsIG5vdyArIGkgKiAwLjA0NSk7XG4gICAgICBnLmdhaW4uZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgwLjAwMSwgbm93ICsgaSAqIDAuMDQ1ICsgMC4xNik7XG4gICAgICBvc2MuY29ubmVjdChnKTtcbiAgICAgIGcuY29ubmVjdChkZXN0KTtcbiAgICAgIG9zYy5zdGFydChub3cgKyBpICogMC4wNDUpO1xuICAgICAgb3NjLnN0b3Aobm93ICsgaSAqIDAuMDQ1ICsgMC4xOCk7XG4gICAgfSk7XG4gIH1cblxuICBwdWJsaWMgcGxheVBlcmZlY3RMYW5kKCk6IHZvaWQge1xuICAgIGNvbnN0IGN0eCA9IHRoaXMubWFuYWdlci5jb250ZXh0O1xuICAgIGNvbnN0IGRlc3QgPSB0aGlzLm1hbmFnZXIuc2Z4R2FpbjtcbiAgICBpZiAoIWN0eCB8fCAhZGVzdCkgcmV0dXJuO1xuXG4gICAgY29uc3Qgbm93ID0gY3R4LmN1cnJlbnRUaW1lO1xuICAgIGNvbnN0IG5vdGVzID0gWzUyMy4yNSwgNjU5LjI1LCA3ODMuOTksIDEwNDYuNV07XG4gICAgbm90ZXMuZm9yRWFjaCgoZnJlcSwgaSkgPT4ge1xuICAgICAgY29uc3Qgb3NjID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICAgIGNvbnN0IGcgPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgb3NjLnR5cGUgPSAnc2luZSc7XG4gICAgICBvc2MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKGZyZXEsIG5vdyArIGkgKiAwLjA0KTtcbiAgICAgIGcuZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjE2LCBub3cgKyBpICogMC4wNCk7XG4gICAgICBnLmdhaW4uZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgwLjAwMSwgbm93ICsgaSAqIDAuMDQgKyAwLjI0KTtcbiAgICAgIG9zYy5jb25uZWN0KGcpO1xuICAgICAgZy5jb25uZWN0KGRlc3QpO1xuICAgICAgb3NjLnN0YXJ0KG5vdyArIGkgKiAwLjA0KTtcbiAgICAgIG9zYy5zdG9wKG5vdyArIGkgKiAwLjA0ICsgMC4yNik7XG4gICAgfSk7XG4gIH1cblxuICBwdWJsaWMgcGxheU5lYXJNaXNzKCk6IHZvaWQge1xuICAgIGNvbnN0IGN0eCA9IHRoaXMubWFuYWdlci5jb250ZXh0O1xuICAgIGNvbnN0IGRlc3QgPSB0aGlzLm1hbmFnZXIuc2Z4R2FpbjtcbiAgICBpZiAoIWN0eCB8fCAhZGVzdCB8fCAhdGhpcy5ub2lzZUJ1ZmZlcikgcmV0dXJuO1xuXG4gICAgY29uc3Qgbm93ID0gY3R4LmN1cnJlbnRUaW1lO1xuICAgIGNvbnN0IHNyYyA9IGN0eC5jcmVhdGVCdWZmZXJTb3VyY2UoKTtcbiAgICBzcmMuYnVmZmVyID0gdGhpcy5ub2lzZUJ1ZmZlcjtcblxuICAgIGNvbnN0IGZpbHRlciA9IGN0eC5jcmVhdGVCaXF1YWRGaWx0ZXIoKTtcbiAgICBmaWx0ZXIudHlwZSA9ICdiYW5kcGFzcyc7XG4gICAgZmlsdGVyLmZyZXF1ZW5jeS5zZXRWYWx1ZUF0VGltZSgxNjAwLCBub3cpO1xuICAgIGZpbHRlci5mcmVxdWVuY3kuZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSg0MjAsIG5vdyArIDAuMjIpO1xuICAgIGZpbHRlci5RLnZhbHVlID0gMy4wO1xuXG4gICAgY29uc3QgZyA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgZy5nYWluLnNldFZhbHVlQXRUaW1lKDAuMTgsIG5vdyk7XG4gICAgZy5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIG5vdyArIDAuMjQpO1xuXG4gICAgc3JjLmNvbm5lY3QoZmlsdGVyKTtcbiAgICBmaWx0ZXIuY29ubmVjdChnKTtcbiAgICBnLmNvbm5lY3QoZGVzdCk7XG4gICAgc3JjLnN0YXJ0KG5vdyk7XG4gICAgc3JjLnN0b3Aobm93ICsgMC4yNik7XG4gIH1cblxuICBwdWJsaWMgcGxheUJvdW5jZSgpOiB2b2lkIHtcbiAgICBjb25zdCBjdHggPSB0aGlzLm1hbmFnZXIuY29udGV4dDtcbiAgICBjb25zdCBkZXN0ID0gdGhpcy5tYW5hZ2VyLnNmeEdhaW47XG4gICAgaWYgKCFjdHggfHwgIWRlc3QpIHJldHVybjtcblxuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcbiAgICBjb25zdCBvc2MgPSBjdHguY3JlYXRlT3NjaWxsYXRvcigpO1xuICAgIGNvbnN0IGcgPSBjdHguY3JlYXRlR2FpbigpO1xuICAgIG9zYy50eXBlID0gJ3RyaWFuZ2xlJztcbiAgICBvc2MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKDIxMCwgbm93KTtcbiAgICBvc2MuZnJlcXVlbmN5LmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoOTUsIG5vdyArIDAuMTQpO1xuICAgIGcuZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjE4LCBub3cpO1xuICAgIGcuZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCBub3cgKyAwLjE2KTtcbiAgICBvc2MuY29ubmVjdChnKTtcbiAgICBnLmNvbm5lY3QoZGVzdCk7XG4gICAgb3NjLnN0YXJ0KG5vdyk7XG4gICAgb3NjLnN0b3Aobm93ICsgMC4xOCk7XG4gIH1cblxuICBwdWJsaWMgcGxheUdyYXplKCk6IHZvaWQge1xuICAgIGNvbnN0IGN0eCA9IHRoaXMubWFuYWdlci5jb250ZXh0O1xuICAgIGNvbnN0IGRlc3QgPSB0aGlzLm1hbmFnZXIuc2Z4R2FpbjtcbiAgICBpZiAoIWN0eCB8fCAhZGVzdCB8fCAhdGhpcy5ub2lzZUJ1ZmZlcikgcmV0dXJuO1xuXG4gICAgY29uc3Qgbm93ID0gY3R4LmN1cnJlbnRUaW1lO1xuICAgIGNvbnN0IHNyYyA9IGN0eC5jcmVhdGVCdWZmZXJTb3VyY2UoKTtcbiAgICBzcmMuYnVmZmVyID0gdGhpcy5ub2lzZUJ1ZmZlcjtcbiAgICBjb25zdCBmaWx0ZXIgPSBjdHguY3JlYXRlQmlxdWFkRmlsdGVyKCk7XG4gICAgZmlsdGVyLnR5cGUgPSAnaGlnaHBhc3MnO1xuICAgIGZpbHRlci5mcmVxdWVuY3kudmFsdWUgPSAxODAwO1xuICAgIGNvbnN0IGcgPSBjdHguY3JlYXRlR2FpbigpO1xuICAgIGcuZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjIyLCBub3cpO1xuICAgIGcuZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCBub3cgKyAwLjIpO1xuICAgIHNyYy5jb25uZWN0KGZpbHRlcik7XG4gICAgZmlsdGVyLmNvbm5lY3QoZyk7XG4gICAgZy5jb25uZWN0KGRlc3QpO1xuICAgIHNyYy5zdGFydChub3cpO1xuICAgIHNyYy5zdG9wKG5vdyArIDAuMjIpO1xuICB9XG5cbiAgcHVibGljIHBsYXlDcmFzaCgpOiB2b2lkIHtcbiAgICBjb25zdCBjdHggPSB0aGlzLm1hbmFnZXIuY29udGV4dDtcbiAgICBjb25zdCBkZXN0ID0gdGhpcy5tYW5hZ2VyLnNmeEdhaW47XG4gICAgaWYgKCFjdHggfHwgIWRlc3QpIHJldHVybjtcblxuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcbiAgICBjb25zdCBvc2MgPSBjdHguY3JlYXRlT3NjaWxsYXRvcigpO1xuICAgIGNvbnN0IGcgPSBjdHguY3JlYXRlR2FpbigpO1xuICAgIG9zYy50eXBlID0gJ3Nhd3Rvb3RoJztcbiAgICBvc2MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKDE0MCwgbm93KTtcbiAgICBvc2MuZnJlcXVlbmN5LmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMzQsIG5vdyArIDAuMzgpO1xuICAgIGcuZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjMyLCBub3cpO1xuICAgIGcuZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCBub3cgKyAwLjQyKTtcbiAgICBvc2MuY29ubmVjdChnKTtcbiAgICBnLmNvbm5lY3QoZGVzdCk7XG4gICAgb3NjLnN0YXJ0KG5vdyk7XG4gICAgb3NjLnN0b3Aobm93ICsgMC40NSk7XG5cbiAgICBpZiAodGhpcy5ub2lzZUJ1ZmZlcikge1xuICAgICAgY29uc3Qgc3JjID0gY3R4LmNyZWF0ZUJ1ZmZlclNvdXJjZSgpO1xuICAgICAgc3JjLmJ1ZmZlciA9IHRoaXMubm9pc2VCdWZmZXI7XG4gICAgICBjb25zdCBuZyA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgICBuZy5nYWluLnNldFZhbHVlQXRUaW1lKDAuMjYsIG5vdyk7XG4gICAgICBuZy5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIG5vdyArIDAuMzQpO1xuICAgICAgc3JjLmNvbm5lY3QobmcpO1xuICAgICAgbmcuY29ubmVjdChkZXN0KTtcbiAgICAgIHNyYy5zdGFydChub3cpO1xuICAgICAgc3JjLnN0b3Aobm93ICsgMC4zNik7XG4gICAgfVxuICB9XG5cbiAgcHVibGljIHBsYXlDb3VudGRvd25CZWVwKGlzR286IGJvb2xlYW4pOiB2b2lkIHtcbiAgICBjb25zdCBjdHggPSB0aGlzLm1hbmFnZXIuY29udGV4dDtcbiAgICBjb25zdCBkZXN0ID0gdGhpcy5tYW5hZ2VyLnNmeEdhaW47XG4gICAgaWYgKCFjdHggfHwgIWRlc3QpIHJldHVybjtcblxuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcbiAgICBjb25zdCBvc2MgPSBjdHguY3JlYXRlT3NjaWxsYXRvcigpO1xuICAgIGNvbnN0IGcgPSBjdHguY3JlYXRlR2FpbigpO1xuICAgIG9zYy50eXBlID0gaXNHbyA/ICdzYXd0b290aCcgOiAndHJpYW5nbGUnO1xuICAgIGNvbnN0IGZyZXEgPSBpc0dvID8gODgwIDogNDQwO1xuICAgIGNvbnN0IGR1ciA9IGlzR28gPyAwLjM2IDogMC4xNjtcbiAgICBvc2MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKGZyZXEsIG5vdyk7XG4gICAgaWYgKGlzR28pIHtcbiAgICAgIG9zYy5mcmVxdWVuY3kuZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgxMTc0LjY2LCBub3cgKyAwLjA4KTtcbiAgICB9XG4gICAgZy5nYWluLnNldFZhbHVlQXRUaW1lKDAuMDAxLCBub3cpO1xuICAgIGcuZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZShpc0dvID8gMC4yIDogMC4xNSwgbm93ICsgMC4wMTUpO1xuICAgIGcuZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCBub3cgKyBkdXIpO1xuXG4gICAgb3NjLmNvbm5lY3QoZyk7XG4gICAgZy5jb25uZWN0KGRlc3QpO1xuICAgIG9zYy5zdGFydChub3cpO1xuICAgIG9zYy5zdG9wKG5vdyArIGR1ciArIDAuMDIpO1xuICB9XG5cbiAgcHVibGljIGRpc3Bvc2UoKTogdm9pZCB7XG4gICAgdGhpcy5tYW5hZ2VyLmRpc3Bvc2UoKTtcbiAgfVxufVxuIiwgImltcG9ydCB0eXBlIHsgSW5wdXRTdGF0ZSwgTW9iaWxlQ29udHJvbE1vZGUgfSBmcm9tICcuL3R5cGVzJztcblxuZXhwb3J0IGludGVyZmFjZSBJbnB1dENhbGxiYWNrcyB7XG4gIG9uQ3ljbGVNdXNpYzogKCkgPT4gdm9pZDtcbiAgb25DeWNsZUNhbWVyYTogKCkgPT4gdm9pZDtcbiAgb25Ub2dnbGVQYXVzZTogKCkgPT4gdm9pZDtcbiAgb25BbnlHZXN0dXJlOiAoKSA9PiB2b2lkO1xufVxuXG5pbnRlcmZhY2UgRGV2aWNlT3JpZW50YXRpb25FdmVudGlPUyBleHRlbmRzIERldmljZU9yaWVudGF0aW9uRXZlbnQge1xuICByZXF1ZXN0UGVybWlzc2lvbj86ICgpID0+IFByb21pc2U8J2dyYW50ZWQnIHwgJ2RlbmllZCc+O1xufVxuXG5leHBvcnQgY2xhc3MgSW5wdXRNYW5hZ2VyIHtcbiAgcHJpdmF0ZSBrZXlzID0gbmV3IFNldDxzdHJpbmc+KCk7XG4gIHByaXZhdGUgdG91Y2hTdGVlciA9IDA7IC8vIC0xLi4rMSBjb250aW51b3VzIHNsaWRlIHN0ZWVyaW5nXG4gIHByaXZhdGUgdG91Y2hEcmlmdCA9IGZhbHNlO1xuICBwcml2YXRlIHRvdWNoVHVyYm8gPSBmYWxzZTtcbiAgcHJpdmF0ZSB0b3VjaEFjdGl2ZSA9IGZhbHNlO1xuICBwcml2YXRlIHN0ZWVyUG9pbnRlcklkOiBudW1iZXIgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBkcmlmdFBvaW50ZXJzID0gbmV3IFNldDxudW1iZXI+KCk7XG4gIHByaXZhdGUgdHVyYm9Qb2ludGVycyA9IG5ldyBTZXQ8bnVtYmVyPigpO1xuICBwcml2YXRlIGNhbGxiYWNrczogSW5wdXRDYWxsYmFja3M7XG5cbiAgcHJpdmF0ZSBtb2JpbGVDb250cm9sTW9kZTogTW9iaWxlQ29udHJvbE1vZGUgPSAnYm90b2VzJztcbiAgcHJpdmF0ZSBneXJvU3RlZXIgPSAwO1xuICBwcml2YXRlIGd5cm9MaXN0ZW5pbmcgPSBmYWxzZTtcbiAgcHJpdmF0ZSBneXJvU3VwcG9ydGVkID0gdHlwZW9mIHdpbmRvdyAhPT0gJ3VuZGVmaW5lZCcgJiYgJ0RldmljZU9yaWVudGF0aW9uRXZlbnQnIGluIHdpbmRvdztcblxuICBwcml2YXRlIG9uS2V5RG93bkJvdW5kOiAoZTogS2V5Ym9hcmRFdmVudCkgPT4gdm9pZDtcbiAgcHJpdmF0ZSBvbktleVVwQm91bmQ6IChlOiBLZXlib2FyZEV2ZW50KSA9PiB2b2lkO1xuICBwcml2YXRlIG9uQmx1ckJvdW5kOiAoKSA9PiB2b2lkO1xuICBwcml2YXRlIG9uT3JpZW50YXRpb25Cb3VuZDogKGU6IERldmljZU9yaWVudGF0aW9uRXZlbnQpID0+IHZvaWQ7XG4gIHByaXZhdGUgcmVzZXRUb3VjaFZpc3VhbHM6ICgpID0+IHZvaWQgPSAoKSA9PiB7fTtcblxuICBjb25zdHJ1Y3RvcihjYWxsYmFja3M6IElucHV0Q2FsbGJhY2tzKSB7XG4gICAgdGhpcy5jYWxsYmFja3MgPSBjYWxsYmFja3M7XG5cbiAgICB0aGlzLm9uS2V5RG93bkJvdW5kID0gKGU6IEtleWJvYXJkRXZlbnQpID0+IHtcbiAgICAgIHRoaXMuY2FsbGJhY2tzLm9uQW55R2VzdHVyZSgpO1xuICAgICAgaWYgKFsnQXJyb3dVcCcsICdBcnJvd0Rvd24nLCAnQXJyb3dMZWZ0JywgJ0Fycm93UmlnaHQnLCAnU3BhY2UnXS5pbmNsdWRlcyhlLmNvZGUpKSB7XG4gICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgIH1cbiAgICAgIGlmICghZS5yZXBlYXQpIHtcbiAgICAgICAgaWYgKGUuY29kZSA9PT0gJ0tleU0nKSB0aGlzLmNhbGxiYWNrcy5vbkN5Y2xlTXVzaWMoKTtcbiAgICAgICAgaWYgKGUuY29kZSA9PT0gJ0tleUMnKSB0aGlzLmNhbGxiYWNrcy5vbkN5Y2xlQ2FtZXJhKCk7XG4gICAgICAgIGlmIChlLmNvZGUgPT09ICdLZXlQJyB8fCBlLmNvZGUgPT09ICdFc2NhcGUnKSB0aGlzLmNhbGxiYWNrcy5vblRvZ2dsZVBhdXNlKCk7XG4gICAgICB9XG4gICAgICB0aGlzLmtleXMuYWRkKGUuY29kZSk7XG4gICAgfTtcblxuICAgIHRoaXMub25LZXlVcEJvdW5kID0gKGU6IEtleWJvYXJkRXZlbnQpID0+IHtcbiAgICAgIHRoaXMua2V5cy5kZWxldGUoZS5jb2RlKTtcbiAgICB9O1xuXG4gICAgdGhpcy5vbkJsdXJCb3VuZCA9ICgpID0+IHtcbiAgICAgIHRoaXMua2V5cy5jbGVhcigpO1xuICAgICAgdGhpcy5zdGVlclBvaW50ZXJJZCA9IG51bGw7XG4gICAgICB0aGlzLmRyaWZ0UG9pbnRlcnMuY2xlYXIoKTtcbiAgICAgIHRoaXMudHVyYm9Qb2ludGVycy5jbGVhcigpO1xuICAgICAgdGhpcy50b3VjaFN0ZWVyID0gMDtcbiAgICAgIHRoaXMudG91Y2hEcmlmdCA9IGZhbHNlO1xuICAgICAgdGhpcy50b3VjaFR1cmJvID0gZmFsc2U7XG4gICAgICB0aGlzLmd5cm9TdGVlciA9IDA7XG4gICAgICB0aGlzLnJlc2V0VG91Y2hWaXN1YWxzKCk7XG4gICAgfTtcblxuICAgIHRoaXMub25PcmllbnRhdGlvbkJvdW5kID0gKGU6IERldmljZU9yaWVudGF0aW9uRXZlbnQpID0+IHtcbiAgICAgIGlmICh0aGlzLm1vYmlsZUNvbnRyb2xNb2RlICE9PSAnZ2lyb3Njb3BpbycpIHJldHVybjtcbiAgICAgIGNvbnN0IGdhbW1hID0gZS5nYW1tYTtcbiAgICAgIGNvbnN0IGJldGEgPSBlLmJldGE7XG4gICAgICBpZiAoZ2FtbWEgPT09IG51bGwgJiYgYmV0YSA9PT0gbnVsbCkgcmV0dXJuO1xuXG4gICAgICAvLyBEZXRlcm1pbmUgc2NyZWVuIG9yaWVudGF0aW9uIGFuZ2xlICgwID0gcG9ydHJhaXQsIDkwIC8gLTkwIC8gMjcwID0gbGFuZHNjYXBlKVxuICAgICAgbGV0IGFuZ2xlID0gMDtcbiAgICAgIGlmIChzY3JlZW4ub3JpZW50YXRpb24gJiYgdHlwZW9mIHNjcmVlbi5vcmllbnRhdGlvbi5hbmdsZSA9PT0gJ251bWJlcicpIHtcbiAgICAgICAgYW5nbGUgPSBzY3JlZW4ub3JpZW50YXRpb24uYW5nbGU7XG4gICAgICB9IGVsc2UgaWYgKHR5cGVvZiAod2luZG93IGFzIHVua25vd24gYXMgeyBvcmllbnRhdGlvbj86IG51bWJlciB9KS5vcmllbnRhdGlvbiA9PT0gJ251bWJlcicpIHtcbiAgICAgICAgYW5nbGUgPSAod2luZG93IGFzIHVua25vd24gYXMgeyBvcmllbnRhdGlvbjogbnVtYmVyIH0pLm9yaWVudGF0aW9uO1xuICAgICAgfVxuXG4gICAgICBsZXQgdGlsdERlZyA9IDA7XG4gICAgICBpZiAoYW5nbGUgPT09IDkwKSB7XG4gICAgICAgIHRpbHREZWcgPSBiZXRhID8/IDA7XG4gICAgICB9IGVsc2UgaWYgKGFuZ2xlID09PSAtOTAgfHwgYW5nbGUgPT09IDI3MCkge1xuICAgICAgICB0aWx0RGVnID0gLShiZXRhID8/IDApO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgdGlsdERlZyA9IGdhbW1hID8/IDA7XG4gICAgICB9XG5cbiAgICAgIC8vIEFwcGx5IGRlYWR6b25lIGFuZCBzbW9vdGggY2xhbXBcbiAgICAgIGNvbnN0IGRlYWR6b25lID0gMy41O1xuICAgICAgY29uc3QgbWF4VGlsdCA9IDI2O1xuICAgICAgaWYgKE1hdGguYWJzKHRpbHREZWcpIDwgZGVhZHpvbmUpIHtcbiAgICAgICAgdGhpcy5neXJvU3RlZXIgPSAwO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgY29uc3Qgc2lnbiA9IHRpbHREZWcgPj0gMCA/IDEgOiAtMTtcbiAgICAgICAgY29uc3Qgbm9ybSA9IChNYXRoLmFicyh0aWx0RGVnKSAtIGRlYWR6b25lKSAvIChtYXhUaWx0IC0gZGVhZHpvbmUpO1xuICAgICAgICB0aGlzLmd5cm9TdGVlciA9IHNpZ24gKiBNYXRoLm1heCgwLCBNYXRoLm1pbigxLCBub3JtKSk7XG4gICAgICB9XG4gICAgfTtcblxuICAgIHdpbmRvdy5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgdGhpcy5vbktleURvd25Cb3VuZCwgeyBwYXNzaXZlOiBmYWxzZSB9KTtcbiAgICB3aW5kb3cuYWRkRXZlbnRMaXN0ZW5lcigna2V5dXAnLCB0aGlzLm9uS2V5VXBCb3VuZCk7XG4gICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ2JsdXInLCB0aGlzLm9uQmx1ckJvdW5kKTtcblxuICAgIHRoaXMuc2V0dXBUb3VjaENvbnRyb2xzKCk7XG4gIH1cblxuICBwdWJsaWMgaXNDb2Fyc2VQb2ludGVyKCk6IGJvb2xlYW4ge1xuICAgIHJldHVybiAoXG4gICAgICB0aGlzLnRvdWNoQWN0aXZlIHx8XG4gICAgICB3aW5kb3cubWF0Y2hNZWRpYSgnKHBvaW50ZXI6IGNvYXJzZSknKS5tYXRjaGVzIHx8XG4gICAgICAnb250b3VjaHN0YXJ0JyBpbiB3aW5kb3dcbiAgICApO1xuICB9XG5cbiAgcHVibGljIGdldE1vYmlsZUNvbnRyb2xNb2RlKCk6IE1vYmlsZUNvbnRyb2xNb2RlIHtcbiAgICByZXR1cm4gdGhpcy5tb2JpbGVDb250cm9sTW9kZTtcbiAgfVxuXG4gIHB1YmxpYyBzZXRNb2JpbGVDb250cm9sTW9kZShtb2RlOiBNb2JpbGVDb250cm9sTW9kZSk6IHZvaWQge1xuICAgIHRoaXMubW9iaWxlQ29udHJvbE1vZGUgPSBtb2RlO1xuICAgIGlmIChtb2RlID09PSAnZ2lyb3Njb3BpbycpIHtcbiAgICAgIHRoaXMuc3RlZXJQb2ludGVySWQgPSBudWxsO1xuICAgICAgdGhpcy50b3VjaFN0ZWVyID0gMDtcbiAgICAgIHRoaXMucmVzZXRUb3VjaFZpc3VhbHMoKTtcbiAgICAgIHRoaXMuYXR0YWNoR3lyb0xpc3RlbmVyKCk7XG4gICAgfSBlbHNlIHtcbiAgICAgIHRoaXMuZ3lyb1N0ZWVyID0gMDtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgYXN5bmMgcmVxdWVzdEd5cm9QZXJtaXNzaW9uKCk6IFByb21pc2U8Ym9vbGVhbj4ge1xuICAgIGlmICghdGhpcy5neXJvU3VwcG9ydGVkKSByZXR1cm4gZmFsc2U7XG4gICAgY29uc3QgY3RvciA9IHdpbmRvdy5EZXZpY2VPcmllbnRhdGlvbkV2ZW50IGFzIHVua25vd24gYXMgRGV2aWNlT3JpZW50YXRpb25FdmVudGlPUyB8IHVuZGVmaW5lZDtcbiAgICBpZiAoY3RvciAmJiB0eXBlb2YgY3Rvci5yZXF1ZXN0UGVybWlzc2lvbiA9PT0gJ2Z1bmN0aW9uJykge1xuICAgICAgdHJ5IHtcbiAgICAgICAgY29uc3QgcmVzID0gYXdhaXQgY3Rvci5yZXF1ZXN0UGVybWlzc2lvbigpO1xuICAgICAgICBpZiAocmVzID09PSAnZ3JhbnRlZCcpIHtcbiAgICAgICAgICB0aGlzLmF0dGFjaEd5cm9MaXN0ZW5lcigpO1xuICAgICAgICAgIHJldHVybiB0cnVlO1xuICAgICAgICB9XG4gICAgICAgIHJldHVybiBmYWxzZTtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICByZXR1cm4gZmFsc2U7XG4gICAgICB9XG4gICAgfVxuICAgIHRoaXMuYXR0YWNoR3lyb0xpc3RlbmVyKCk7XG4gICAgcmV0dXJuIHRydWU7XG4gIH1cblxuICBwcml2YXRlIGF0dGFjaEd5cm9MaXN0ZW5lcigpOiB2b2lkIHtcbiAgICBpZiAodGhpcy5neXJvTGlzdGVuaW5nIHx8ICF0aGlzLmd5cm9TdXBwb3J0ZWQpIHJldHVybjtcbiAgICB3aW5kb3cuYWRkRXZlbnRMaXN0ZW5lcignZGV2aWNlb3JpZW50YXRpb24nLCB0aGlzLm9uT3JpZW50YXRpb25Cb3VuZCk7XG4gICAgdGhpcy5neXJvTGlzdGVuaW5nID0gdHJ1ZTtcbiAgfVxuXG4gIHByaXZhdGUgc2V0dXBUb3VjaENvbnRyb2xzKCk6IHZvaWQge1xuICAgIGNvbnN0IHN0ZWVyUGFkID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3N0ZWVyLXBhZCcpO1xuICAgIGNvbnN0IHN0ZWVyVGh1bWIgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc3RlZXItdGh1bWInKTtcbiAgICBjb25zdCBzdGVlckxlZnRIYWxmID0gc3RlZXJQYWQ/LnF1ZXJ5U2VsZWN0b3I8SFRNTEVsZW1lbnQ+KCcuc3RlZXItcGFkLWxlZnQnKSA/PyBudWxsO1xuICAgIGNvbnN0IHN0ZWVyUmlnaHRIYWxmID0gc3RlZXJQYWQ/LnF1ZXJ5U2VsZWN0b3I8SFRNTEVsZW1lbnQ+KCcuc3RlZXItcGFkLXJpZ2h0JykgPz8gbnVsbDtcbiAgICBjb25zdCBkcmlmdEJ0biA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCd0LWRyaWZ0Jyk7XG4gICAgY29uc3QgdHVyYm9CdG4gPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgndC10dXJibycpO1xuXG4gICAgY29uc3QgdXBkYXRlU3RlZXJWaXN1YWwgPSAodmFsdWU6IG51bWJlciwgYWN0aXZlOiBib29sZWFuKSA9PiB7XG4gICAgICBpZiAoIXN0ZWVyUGFkKSByZXR1cm47XG4gICAgICBzdGVlclBhZC5jbGFzc0xpc3QudG9nZ2xlKCdwcmVzc2VkJywgYWN0aXZlKTtcbiAgICAgIHN0ZWVyUGFkLnNldEF0dHJpYnV0ZSgnYXJpYS12YWx1ZW5vdycsIFN0cmluZyhNYXRoLnJvdW5kKHZhbHVlICogMTAwKSkpO1xuICAgICAgaWYgKHN0ZWVyTGVmdEhhbGYpIHN0ZWVyTGVmdEhhbGYuY2xhc3NMaXN0LnRvZ2dsZSgnYWN0aXZlJywgYWN0aXZlICYmIHZhbHVlIDwgLTAuMDUpO1xuICAgICAgaWYgKHN0ZWVyUmlnaHRIYWxmKSBzdGVlclJpZ2h0SGFsZi5jbGFzc0xpc3QudG9nZ2xlKCdhY3RpdmUnLCBhY3RpdmUgJiYgdmFsdWUgPiAwLjA1KTtcbiAgICAgIGlmIChzdGVlclRodW1iKSB7XG4gICAgICAgIGNvbnN0IHBjdCA9IDUwICsgdmFsdWUgKiAzODtcbiAgICAgICAgc3RlZXJUaHVtYi5zdHlsZS5sZWZ0ID0gYCR7cGN0fSVgO1xuICAgICAgICBzdGVlclRodW1iLmNsYXNzTGlzdC50b2dnbGUoJ2FjdGl2ZScsIGFjdGl2ZSk7XG4gICAgICB9XG4gICAgfTtcblxuICAgIGNvbnN0IGNvbXB1dGVQYWRTdGVlciA9IChjbGllbnRYOiBudW1iZXIpOiBudW1iZXIgPT4ge1xuICAgICAgaWYgKCFzdGVlclBhZCkgcmV0dXJuIDA7XG4gICAgICBjb25zdCByZWN0ID0gc3RlZXJQYWQuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICBpZiAocmVjdC53aWR0aCA8PSAwKSByZXR1cm4gMDtcbiAgICAgIGNvbnN0IHJlbCA9IChjbGllbnRYIC0gcmVjdC5sZWZ0KSAvIHJlY3Qud2lkdGg7XG4gICAgICBjb25zdCBjZW50ZXJlZCA9IE1hdGgubWF4KC0xLCBNYXRoLm1pbigxLCAocmVsIC0gMC41KSAqIDIpKTtcbiAgICAgIGNvbnN0IGRlYWR6b25lID0gMC4wODtcbiAgICAgIGNvbnN0IGZ1bGxMb2NrID0gMC43MjtcbiAgICAgIGNvbnN0IGFic0MgPSBNYXRoLmFicyhjZW50ZXJlZCk7XG4gICAgICBpZiAoYWJzQyA8PSBkZWFkem9uZSkgcmV0dXJuIDA7XG4gICAgICBjb25zdCBub3JtID0gTWF0aC5taW4oMSwgKGFic0MgLSBkZWFkem9uZSkgLyAoZnVsbExvY2sgLSBkZWFkem9uZSkpO1xuICAgICAgLy8gU2xpZ2h0bHkgc25hcHB5IGN1cnZlIHNvIHF1aWNrIHRhcHMgb24gZWl0aGVyIGhhbGYgdHVybiBjcmlzcGx5IHdoaWxlIHNsaWRpbmcgc3RheXMgc21vb3RoXG4gICAgICBjb25zdCBjdXJ2ZWQgPSBNYXRoLnBvdyhub3JtLCAwLjgyKTtcbiAgICAgIHJldHVybiBjZW50ZXJlZCA+PSAwID8gY3VydmVkIDogLWN1cnZlZDtcbiAgICB9O1xuXG4gICAgaWYgKHN0ZWVyUGFkKSB7XG4gICAgICBjb25zdCBvblN0ZWVyRG93biA9IChlOiBQb2ludGVyRXZlbnQpID0+IHtcbiAgICAgICAgZS5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICBlLnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICB0aGlzLnRvdWNoQWN0aXZlID0gdHJ1ZTtcbiAgICAgICAgdGhpcy5jYWxsYmFja3Mub25BbnlHZXN0dXJlKCk7XG4gICAgICAgIHRoaXMuc3RlZXJQb2ludGVySWQgPSBlLnBvaW50ZXJJZDtcbiAgICAgICAgdHJ5IHtcbiAgICAgICAgICBzdGVlclBhZC5zZXRQb2ludGVyQ2FwdHVyZShlLnBvaW50ZXJJZCk7XG4gICAgICAgIH0gY2F0Y2gge1xuICAgICAgICAgIC8vIGlnbm9yZSBzeW50aGV0aWMgcG9pbnRlciBjYXB0dXJlIGVycm9yc1xuICAgICAgICB9XG4gICAgICAgIHRoaXMudG91Y2hTdGVlciA9IGNvbXB1dGVQYWRTdGVlcihlLmNsaWVudFgpO1xuICAgICAgICB1cGRhdGVTdGVlclZpc3VhbCh0aGlzLnRvdWNoU3RlZXIsIHRydWUpO1xuICAgICAgfTtcblxuICAgICAgY29uc3Qgb25TdGVlck1vdmUgPSAoZTogUG9pbnRlckV2ZW50KSA9PiB7XG4gICAgICAgIGlmIChlLnBvaW50ZXJJZCAhPT0gdGhpcy5zdGVlclBvaW50ZXJJZCkgcmV0dXJuO1xuICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgIHRoaXMudG91Y2hTdGVlciA9IGNvbXB1dGVQYWRTdGVlcihlLmNsaWVudFgpO1xuICAgICAgICB1cGRhdGVTdGVlclZpc3VhbCh0aGlzLnRvdWNoU3RlZXIsIHRydWUpO1xuICAgICAgfTtcblxuICAgICAgY29uc3Qgb25TdGVlckVuZCA9IChlOiBQb2ludGVyRXZlbnQpID0+IHtcbiAgICAgICAgaWYgKGUucG9pbnRlcklkICE9PSB0aGlzLnN0ZWVyUG9pbnRlcklkKSByZXR1cm47XG4gICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgdGhpcy5zdGVlclBvaW50ZXJJZCA9IG51bGw7XG4gICAgICAgIHRoaXMudG91Y2hTdGVlciA9IDA7XG4gICAgICAgIHVwZGF0ZVN0ZWVyVmlzdWFsKDAsIGZhbHNlKTtcbiAgICAgICAgdHJ5IHtcbiAgICAgICAgICBpZiAoc3RlZXJQYWQuaGFzUG9pbnRlckNhcHR1cmUoZS5wb2ludGVySWQpKSB7XG4gICAgICAgICAgICBzdGVlclBhZC5yZWxlYXNlUG9pbnRlckNhcHR1cmUoZS5wb2ludGVySWQpO1xuICAgICAgICAgIH1cbiAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgLy8gaWdub3JlXG4gICAgICAgIH1cbiAgICAgIH07XG5cbiAgICAgIHN0ZWVyUGFkLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgb25TdGVlckRvd24sIHsgcGFzc2l2ZTogZmFsc2UgfSk7XG4gICAgICBzdGVlclBhZC5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIG9uU3RlZXJNb3ZlLCB7IHBhc3NpdmU6IGZhbHNlIH0pO1xuICAgICAgc3RlZXJQYWQuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcnVwJywgb25TdGVlckVuZCwgeyBwYXNzaXZlOiBmYWxzZSB9KTtcbiAgICAgIHN0ZWVyUGFkLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJjYW5jZWwnLCBvblN0ZWVyRW5kLCB7IHBhc3NpdmU6IGZhbHNlIH0pO1xuICAgICAgc3RlZXJQYWQuYWRkRXZlbnRMaXN0ZW5lcignbG9zdHBvaW50ZXJjYXB0dXJlJywgb25TdGVlckVuZCk7XG4gICAgfVxuXG4gICAgY29uc3QgYmluZE11bHRpVG91Y2hCdG4gPSAoXG4gICAgICBlbDogSFRNTEVsZW1lbnQgfCBudWxsLFxuICAgICAgcG9pbnRlclNldDogU2V0PG51bWJlcj4sXG4gICAgICBzZXR0ZXI6ICh2OiBib29sZWFuKSA9PiB2b2lkXG4gICAgKSA9PiB7XG4gICAgICBpZiAoIWVsKSByZXR1cm47XG4gICAgICBjb25zdCBkb3duID0gKGU6IFBvaW50ZXJFdmVudCkgPT4ge1xuICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgIGUuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgIHRoaXMudG91Y2hBY3RpdmUgPSB0cnVlO1xuICAgICAgICB0aGlzLmNhbGxiYWNrcy5vbkFueUdlc3R1cmUoKTtcbiAgICAgICAgcG9pbnRlclNldC5hZGQoZS5wb2ludGVySWQpO1xuICAgICAgICB0cnkge1xuICAgICAgICAgIGVsLnNldFBvaW50ZXJDYXB0dXJlKGUucG9pbnRlcklkKTtcbiAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgLy8gaWdub3JlIHN5bnRoZXRpYyBwb2ludGVyIGNhcHR1cmUgZXJyb3JzXG4gICAgICAgIH1cbiAgICAgICAgc2V0dGVyKHRydWUpO1xuICAgICAgICBlbC5jbGFzc0xpc3QuYWRkKCdwcmVzc2VkJyk7XG4gICAgICB9O1xuICAgICAgY29uc3QgdXAgPSAoZTogUG9pbnRlckV2ZW50KSA9PiB7XG4gICAgICAgIGlmICghcG9pbnRlclNldC5oYXMoZS5wb2ludGVySWQpKSByZXR1cm47XG4gICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgcG9pbnRlclNldC5kZWxldGUoZS5wb2ludGVySWQpO1xuICAgICAgICBjb25zdCBzdGlsbERvd24gPSBwb2ludGVyU2V0LnNpemUgPiAwO1xuICAgICAgICBzZXR0ZXIoc3RpbGxEb3duKTtcbiAgICAgICAgZWwuY2xhc3NMaXN0LnRvZ2dsZSgncHJlc3NlZCcsIHN0aWxsRG93bik7XG4gICAgICAgIHRyeSB7XG4gICAgICAgICAgaWYgKGVsLmhhc1BvaW50ZXJDYXB0dXJlKGUucG9pbnRlcklkKSkge1xuICAgICAgICAgICAgZWwucmVsZWFzZVBvaW50ZXJDYXB0dXJlKGUucG9pbnRlcklkKTtcbiAgICAgICAgICB9XG4gICAgICAgIH0gY2F0Y2gge1xuICAgICAgICAgIC8vIGlnbm9yZVxuICAgICAgICB9XG4gICAgICB9O1xuICAgICAgZWwuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmRvd24nLCBkb3duLCB7IHBhc3NpdmU6IGZhbHNlIH0pO1xuICAgICAgZWwuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcnVwJywgdXAsIHsgcGFzc2l2ZTogZmFsc2UgfSk7XG4gICAgICBlbC5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVyY2FuY2VsJywgdXAsIHsgcGFzc2l2ZTogZmFsc2UgfSk7XG4gICAgICBlbC5hZGRFdmVudExpc3RlbmVyKCdsb3N0cG9pbnRlcmNhcHR1cmUnLCB1cCk7XG4gICAgfTtcblxuICAgIGJpbmRNdWx0aVRvdWNoQnRuKGRyaWZ0QnRuLCB0aGlzLmRyaWZ0UG9pbnRlcnMsICh2KSA9PiB7XG4gICAgICB0aGlzLnRvdWNoRHJpZnQgPSB2O1xuICAgIH0pO1xuICAgIGJpbmRNdWx0aVRvdWNoQnRuKHR1cmJvQnRuLCB0aGlzLnR1cmJvUG9pbnRlcnMsICh2KSA9PiB7XG4gICAgICB0aGlzLnRvdWNoVHVyYm8gPSB2O1xuICAgIH0pO1xuXG4gICAgdGhpcy5yZXNldFRvdWNoVmlzdWFscyA9ICgpID0+IHtcbiAgICAgIHVwZGF0ZVN0ZWVyVmlzdWFsKDAsIGZhbHNlKTtcbiAgICAgIGRyaWZ0QnRuPy5jbGFzc0xpc3QucmVtb3ZlKCdwcmVzc2VkJyk7XG4gICAgICB0dXJib0J0bj8uY2xhc3NMaXN0LnJlbW92ZSgncHJlc3NlZCcpO1xuICAgIH07XG4gIH1cblxuICBwdWJsaWMgc2FtcGxlKCk6IElucHV0U3RhdGUge1xuICAgIGxldCB0aHJvdHRsZSA9IDA7XG4gICAgbGV0IGJyYWtlID0gMDtcbiAgICBsZXQgc3RlZXIgPSAwO1xuICAgIGxldCBkcmlmdCA9IGZhbHNlO1xuICAgIGxldCB0dXJibyA9IGZhbHNlO1xuICAgIGxldCBhaXJQaXRjaCA9IDA7XG5cbiAgICAvLyBLZXlib2FyZFxuICAgIGlmICh0aGlzLmtleXMuaGFzKCdLZXlXJykgfHwgdGhpcy5rZXlzLmhhcygnQXJyb3dVcCcpKSB7XG4gICAgICB0aHJvdHRsZSA9IDE7XG4gICAgICBhaXJQaXRjaCAtPSAxOyAvLyBMZWFuIGZvcndhcmQgLyBub3NlIGRvd24gc2xpZ2h0bHkgdG8gbWF0Y2ggbGFuZGluZyBzbG9wZVxuICAgIH1cbiAgICBpZiAodGhpcy5rZXlzLmhhcygnS2V5UycpIHx8IHRoaXMua2V5cy5oYXMoJ0Fycm93RG93bicpKSB7XG4gICAgICBicmFrZSA9IDE7XG4gICAgICBhaXJQaXRjaCArPSAxOyAvLyBQdWxsIGJhY2sgLyBub3NlIHVwXG4gICAgfVxuICAgIGlmICh0aGlzLmtleXMuaGFzKCdLZXlBJykgfHwgdGhpcy5rZXlzLmhhcygnQXJyb3dMZWZ0JykpIHN0ZWVyIC09IDE7XG4gICAgaWYgKHRoaXMua2V5cy5oYXMoJ0tleUQnKSB8fCB0aGlzLmtleXMuaGFzKCdBcnJvd1JpZ2h0JykpIHN0ZWVyICs9IDE7XG4gICAgaWYgKHRoaXMua2V5cy5oYXMoJ1NoaWZ0TGVmdCcpIHx8IHRoaXMua2V5cy5oYXMoJ1NoaWZ0UmlnaHQnKSkge1xuICAgICAgZHJpZnQgPSB0cnVlO1xuICAgIH1cbiAgICBpZiAodGhpcy5rZXlzLmhhcygnU3BhY2UnKSB8fCB0aGlzLmtleXMuaGFzKCdLZXlYJykpIHtcbiAgICAgIHR1cmJvID0gdHJ1ZTtcbiAgICB9XG5cbiAgICAvLyBUb3VjaCAvIEd5cm9zY29wZSBjb250cm9scyAoYXV0by1hY2NlbGVyYXRlIG9uIG1vYmlsZSBzbyBzdGVlcmluZyBpcyBlZmZvcnRsZXNzKVxuICAgIGlmICh0aGlzLmlzQ29hcnNlUG9pbnRlcigpKSB7XG4gICAgICBpZiAodGhyb3R0bGUgPT09IDAgJiYgYnJha2UgPT09IDApIHRocm90dGxlID0gMTtcbiAgICAgIGlmICh0aGlzLm1vYmlsZUNvbnRyb2xNb2RlID09PSAnZ2lyb3Njb3BpbycpIHtcbiAgICAgICAgc3RlZXIgKz0gdGhpcy5neXJvU3RlZXI7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBzdGVlciArPSB0aGlzLnRvdWNoU3RlZXI7XG4gICAgICB9XG4gICAgICBpZiAodGhpcy50b3VjaERyaWZ0KSBkcmlmdCA9IHRydWU7XG4gICAgICBpZiAodGhpcy50b3VjaFR1cmJvKSB0dXJibyA9IHRydWU7XG4gICAgfVxuXG4gICAgLy8gSGFyZHdhcmUgR2FtZXBhZCBBUEkgc3VwcG9ydFxuICAgIGNvbnN0IHBhZHMgPSBuYXZpZ2F0b3IuZ2V0R2FtZXBhZHMgPyBuYXZpZ2F0b3IuZ2V0R2FtZXBhZHMoKSA6IFtdO1xuICAgIGZvciAoY29uc3QgZ3Agb2YgcGFkcykge1xuICAgICAgaWYgKCFncCkgY29udGludWU7XG4gICAgICBjb25zdCBheDAgPSBncC5heGVzWzBdID8/IDA7XG4gICAgICBpZiAoTWF0aC5hYnMoYXgwKSA+IDAuMTUpIHN0ZWVyID0gTWF0aC5tYXgoLTEsIE1hdGgubWluKDEsIHN0ZWVyICsgYXgwKSk7XG4gICAgICBjb25zdCBheTEgPSBncC5heGVzWzFdID8/IDA7XG4gICAgICBpZiAoTWF0aC5hYnMoYXkxKSA+IDAuMikgYWlyUGl0Y2ggPSBNYXRoLm1heCgtMSwgTWF0aC5taW4oMSwgYWlyUGl0Y2ggKyBheTEpKTtcbiAgICAgIGNvbnN0IHJ0ID0gZ3AuYnV0dG9uc1s3XT8udmFsdWUgPz8gMDtcbiAgICAgIGNvbnN0IGx0ID0gZ3AuYnV0dG9uc1s2XT8udmFsdWUgPz8gMDtcbiAgICAgIGlmIChydCA+IDAuMSB8fCBncC5idXR0b25zWzBdPy5wcmVzc2VkKSB0aHJvdHRsZSA9IE1hdGgubWF4KHRocm90dGxlLCBNYXRoLm1heChydCwgMSkpO1xuICAgICAgaWYgKGx0ID4gMC4xIHx8IGdwLmJ1dHRvbnNbMl0/LnByZXNzZWQpIGJyYWtlID0gTWF0aC5tYXgoYnJha2UsIE1hdGgubWF4KGx0LCAxKSk7XG4gICAgICBpZiAoZ3AuYnV0dG9uc1sxXT8ucHJlc3NlZCB8fCBncC5idXR0b25zWzRdPy5wcmVzc2VkKSBkcmlmdCA9IHRydWU7XG4gICAgICBpZiAoZ3AuYnV0dG9uc1szXT8ucHJlc3NlZCB8fCBncC5idXR0b25zWzVdPy5wcmVzc2VkKSB0dXJibyA9IHRydWU7XG4gICAgICBicmVhaztcbiAgICB9XG5cbiAgICByZXR1cm4ge1xuICAgICAgdGhyb3R0bGU6IE1hdGgubWF4KDAsIE1hdGgubWluKDEsIHRocm90dGxlKSksXG4gICAgICBicmFrZTogTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgYnJha2UpKSxcbiAgICAgIHN0ZWVyOiBNYXRoLm1heCgtMSwgTWF0aC5taW4oMSwgc3RlZXIpKSxcbiAgICAgIGRyaWZ0LFxuICAgICAgdHVyYm8sXG4gICAgICBhaXJQaXRjaDogTWF0aC5tYXgoLTEsIE1hdGgubWluKDEsIGFpclBpdGNoKSksXG4gICAgfTtcbiAgfVxuXG4gIHB1YmxpYyBkaXNwb3NlKCk6IHZvaWQge1xuICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdrZXlkb3duJywgdGhpcy5vbktleURvd25Cb3VuZCk7XG4gICAgd2luZG93LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ2tleXVwJywgdGhpcy5vbktleVVwQm91bmQpO1xuICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdibHVyJywgdGhpcy5vbkJsdXJCb3VuZCk7XG4gICAgaWYgKHRoaXMuZ3lyb0xpc3RlbmluZykge1xuICAgICAgd2luZG93LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ2RldmljZW9yaWVudGF0aW9uJywgdGhpcy5vbk9yaWVudGF0aW9uQm91bmQpO1xuICAgICAgdGhpcy5neXJvTGlzdGVuaW5nID0gZmFsc2U7XG4gICAgfVxuICB9XG59XG4iLCAiaW1wb3J0ICogYXMgVEhSRUUgZnJvbSAndGhyZWUnO1xuaW1wb3J0IHR5cGUgeyBFZmZlY3RDb21wb3NlciB9IGZyb20gJ3RocmVlL2FkZG9ucy9wb3N0cHJvY2Vzc2luZy9FZmZlY3RDb21wb3Nlci5qcyc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgV2FybXVwT3B0aW9ucyB7XG4gIHJlbmRlcmVyOiBUSFJFRS5XZWJHTFJlbmRlcmVyO1xuICBzY2VuZTogVEhSRUUuU2NlbmU7XG4gIGNhbWVyYTogVEhSRUUuQ2FtZXJhO1xuICBjb21wb3Nlcj86IEVmZmVjdENvbXBvc2VyO1xuICBkZWZlcnJlZE9iamVjdHM/OiBUSFJFRS5PYmplY3QzRFtdO1xuICB0ZXh0dXJlcz86IFRIUkVFLlRleHR1cmVbXTtcbn1cblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHdhcm11cFNoYWRlcnMoe1xuICByZW5kZXJlcixcbiAgc2NlbmUsXG4gIGNhbWVyYSxcbiAgY29tcG9zZXIsXG4gIGRlZmVycmVkT2JqZWN0cyA9IFtdLFxuICB0ZXh0dXJlcyA9IFtdLFxufTogV2FybXVwT3B0aW9ucyk6IFByb21pc2U8dm9pZD4ge1xuICBjb25zdCBzYXZlZFN0YXRlOiBBcnJheTx7XG4gICAgb2JqOiBUSFJFRS5PYmplY3QzRDtcbiAgICB2aXNpYmxlOiBib29sZWFuO1xuICAgIGZydXN0dW1DdWxsZWQ6IGJvb2xlYW47XG4gIH0+ID0gW107XG5cbiAgY29uc3QgbGl2ZVZpc2libGVMaWdodHMgPSBuZXcgU2V0PFRIUkVFLkxpZ2h0PigpO1xuICBzY2VuZS50cmF2ZXJzZVZpc2libGUoKG9iaikgPT4ge1xuICAgIGlmIChvYmogaW5zdGFuY2VvZiBUSFJFRS5MaWdodCkgbGl2ZVZpc2libGVMaWdodHMuYWRkKG9iaik7XG4gIH0pO1xuXG4gIGNvbnN0IHN0YWdpbmdHcm91cCA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuICBzdGFnaW5nR3JvdXAubmFtZSA9ICdfU2hhZGVyV2FybXVwU3RhZ2luZyc7XG4gIGZvciAoY29uc3Qgb2JqIG9mIGRlZmVycmVkT2JqZWN0cykge1xuICAgIGlmICghb2JqLnBhcmVudCkgc3RhZ2luZ0dyb3VwLmFkZChvYmopO1xuICB9XG4gIGlmIChzdGFnaW5nR3JvdXAuY2hpbGRyZW4ubGVuZ3RoID4gMCkgc2NlbmUuYWRkKHN0YWdpbmdHcm91cCk7XG5cbiAgY29uc3QgcHJldlRhcmdldCA9IHJlbmRlcmVyLmdldFJlbmRlclRhcmdldCgpO1xuICBjb25zdCB1c2VzT2Zmc2NyZWVuUGFzcyA9XG4gICAgY29tcG9zZXIgIT09IHVuZGVmaW5lZCAmJlxuICAgIGNvbXBvc2VyLnBhc3Nlcy5maWx0ZXIoKHBhc3MpID0+IHBhc3MuZW5hYmxlZCkubGVuZ3RoID4gMTtcblxuICB0cnkge1xuICAgIHNjZW5lLnRyYXZlcnNlKChvYmopID0+IHtcbiAgICAgIGlmIChvYmogaW5zdGFuY2VvZiBUSFJFRS5MaWdodCkge1xuICAgICAgICBpZiAob2JqLnZpc2libGUgJiYgIWxpdmVWaXNpYmxlTGlnaHRzLmhhcyhvYmopKSB7XG4gICAgICAgICAgc2F2ZWRTdGF0ZS5wdXNoKHtcbiAgICAgICAgICAgIG9iaixcbiAgICAgICAgICAgIHZpc2libGU6IG9iai52aXNpYmxlLFxuICAgICAgICAgICAgZnJ1c3R1bUN1bGxlZDogb2JqLmZydXN0dW1DdWxsZWQsXG4gICAgICAgICAgfSk7XG4gICAgICAgICAgb2JqLnZpc2libGUgPSBmYWxzZTtcbiAgICAgICAgfVxuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgICBpZiAob2JqIGluc3RhbmNlb2YgVEhSRUUuQ2FtZXJhKSByZXR1cm47XG4gICAgICBpZiAoIW9iai52aXNpYmxlIHx8IG9iai5mcnVzdHVtQ3VsbGVkKSB7XG4gICAgICAgIHNhdmVkU3RhdGUucHVzaCh7XG4gICAgICAgICAgb2JqLFxuICAgICAgICAgIHZpc2libGU6IG9iai52aXNpYmxlLFxuICAgICAgICAgIGZydXN0dW1DdWxsZWQ6IG9iai5mcnVzdHVtQ3VsbGVkLFxuICAgICAgICB9KTtcbiAgICAgICAgb2JqLnZpc2libGUgPSB0cnVlO1xuICAgICAgICBvYmouZnJ1c3R1bUN1bGxlZCA9IGZhbHNlO1xuICAgICAgfVxuICAgIH0pO1xuXG4gICAgZm9yIChjb25zdCB0ZXggb2YgdGV4dHVyZXMpIHJlbmRlcmVyLmluaXRUZXh0dXJlKHRleCk7XG5cbiAgICBpZiAodXNlc09mZnNjcmVlblBhc3MgJiYgY29tcG9zZXIpIHtcbiAgICAgIHJlbmRlcmVyLnNldFJlbmRlclRhcmdldChjb21wb3Nlci5yZWFkQnVmZmVyKTtcbiAgICB9XG4gICAgYXdhaXQgcmVuZGVyZXIuY29tcGlsZUFzeW5jKHNjZW5lLCBjYW1lcmEpO1xuICAgIGlmICh1c2VzT2Zmc2NyZWVuUGFzcykgcmVuZGVyZXIuc2V0UmVuZGVyVGFyZ2V0KHByZXZUYXJnZXQpO1xuXG4gICAgaWYgKGNvbXBvc2VyKSBjb21wb3Nlci5yZW5kZXIoKTtcbiAgICBlbHNlIHJlbmRlcmVyLnJlbmRlcihzY2VuZSwgY2FtZXJhKTtcblxuICAgIGF3YWl0IG5ldyBQcm9taXNlPHZvaWQ+KChyZXNvbHZlKSA9PiByZXF1ZXN0QW5pbWF0aW9uRnJhbWUoKCkgPT4gcmVzb2x2ZSgpKSk7XG4gIH0gZmluYWxseSB7XG4gICAgaWYgKHVzZXNPZmZzY3JlZW5QYXNzKSByZW5kZXJlci5zZXRSZW5kZXJUYXJnZXQocHJldlRhcmdldCk7XG4gICAgZm9yIChjb25zdCBlbnRyeSBvZiBzYXZlZFN0YXRlKSB7XG4gICAgICBlbnRyeS5vYmoudmlzaWJsZSA9IGVudHJ5LnZpc2libGU7XG4gICAgICBlbnRyeS5vYmouZnJ1c3R1bUN1bGxlZCA9IGVudHJ5LmZydXN0dW1DdWxsZWQ7XG4gICAgfVxuICAgIGlmIChzdGFnaW5nR3JvdXAucGFyZW50KSB7XG4gICAgICBmb3IgKGNvbnN0IGNoaWxkIG9mIFsuLi5zdGFnaW5nR3JvdXAuY2hpbGRyZW5dKSBzdGFnaW5nR3JvdXAucmVtb3ZlKGNoaWxkKTtcbiAgICAgIHNjZW5lLnJlbW92ZShzdGFnaW5nR3JvdXApO1xuICAgIH1cbiAgfVxufVxuIiwgImltcG9ydCAqIGFzIFRIUkVFIGZyb20gJ3RocmVlJztcblxuZXhwb3J0IHR5cGUgQ2hhcmFjdGVyQXJjaGV0eXBlID0gJ2FncmVzc2l2bycgfCAndGVjbmljbycgfCAnY29uc3RhbnRlJztcbmV4cG9ydCB0eXBlIENoYXJhY3RlcklkID0gJ2x1Y2FzJyB8ICdtYXlhJyB8ICd0aGlhZ28nIHwgJ21hcmluYScgfCAncmFmYScgfCAnYmlhJztcbmV4cG9ydCB0eXBlIFJpZGVySWQgPSAnbHVjYXMnIHwgJ21heWEnIHwgJ3RoaWFnbyc7XG5cbmV4cG9ydCB0eXBlIFNwZWNpYWxQZXJrS2luZCA9XG4gIHwgJ2RyaWZ0Tml0cm8nXG4gIHwgJ25lYXJNaXNzTml0cm8nXG4gIHwgJ2N1cnZlR3JpcCdcbiAgfCAndHVyYm9Cb29zdCdcbiAgfCAnZWFybHlEb2RnZSdcbiAgfCAnc3RlYWR5UGFjZSc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgQ2hhcmFjdGVyQ29sb3JzIHtcbiAgc2hpcnRIZXg6IG51bWJlcjtcbiAgaGVsbWV0SGV4OiBudW1iZXI7XG4gIGFjY2VudEhleDogbnVtYmVyO1xuICBiaWtlSGV4OiBudW1iZXI7XG4gIGF2YXRhckJnPzogc3RyaW5nO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIENoYXJhY3RlclNwZWNpYWxQZXJrIHtcbiAga2luZDogU3BlY2lhbFBlcmtLaW5kO1xuICBkZXNjcmlwdGlvbjogc3RyaW5nO1xuICB2YWx1ZTogbnVtYmVyO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIENoYXJhY3RlckNvbmZpZyB7XG4gIGlkOiBDaGFyYWN0ZXJJZDtcbiAgbmFtZTogc3RyaW5nO1xuICBwbGF5YWJsZTogYm9vbGVhbjtcbiAgdGFnbGluZTogc3RyaW5nO1xuICBpY29uVXJsPzogc3RyaW5nO1xuICBjb2xvcnM6IENoYXJhY3RlckNvbG9ycztcbiAgYXJjaGV0eXBlOiBDaGFyYWN0ZXJBcmNoZXR5cGU7XG4gIHRvcFNwZWVkTW9kOiBudW1iZXI7IC8vIDAuOTYgLi4gMS4wNVxuICBhY2NlbE1vZDogbnVtYmVyOyAvLyAwLjk1IC4uIDEuMDdcbiAgaGFuZGxpbmdNb2Q6IG51bWJlcjsgLy8gMC45NSAuLiAxLjA4XG4gIG5pdHJvQ2hhcmdlTW9kOiBudW1iZXI7IC8vIDAuOTUgLi4gMS4xNVxuICBwcmVmZXJyZWRMYW5lT2Zmc2V0OiBudW1iZXI7IC8vIC0xIC4uIDFcbiAgbGFuZUNoYW5nZVJhdGU6IG51bWJlcjtcbiAgc3BlY2lhbFBlcms6IENoYXJhY3RlclNwZWNpYWxQZXJrO1xufVxuXG5leHBvcnQgY29uc3QgQ0hBUkFDVEVSUzogQ2hhcmFjdGVyQ29uZmlnW10gPSBbXG4gIHtcbiAgICBpZDogJ2x1Y2FzJyxcbiAgICBuYW1lOiAnTHVjYXMnLFxuICAgIHBsYXlhYmxlOiB0cnVlLFxuICAgIHRhZ2xpbmU6ICdQcmFpYW5vIFx1MDBDMWdpbCcsXG4gICAgaWNvblVybDogJ2Fzc2V0cy9pY29ucy9yaWRlcl9sdWNhcy5wbmcnLFxuICAgIGNvbG9yczoge1xuICAgICAgc2hpcnRIZXg6IDB4MWU4OGU1LFxuICAgICAgaGVsbWV0SGV4OiAweGYwZjRmOCxcbiAgICAgIGFjY2VudEhleDogMHgwMGYwZmYsXG4gICAgICBiaWtlSGV4OiAweDAwYzZmZixcbiAgICAgIGF2YXRhckJnOiAnbGluZWFyLWdyYWRpZW50KDEzNWRlZywgIzAwYzZmZiwgIzAwNzJmZiknLFxuICAgIH0sXG4gICAgYXJjaGV0eXBlOiAnY29uc3RhbnRlJyxcbiAgICB0b3BTcGVlZE1vZDogMS4wLFxuICAgIGFjY2VsTW9kOiAxLjAyLFxuICAgIGhhbmRsaW5nTW9kOiAxLjA0LFxuICAgIG5pdHJvQ2hhcmdlTW9kOiAxLjA1LFxuICAgIHByZWZlcnJlZExhbmVPZmZzZXQ6IDAuMzUsXG4gICAgbGFuZUNoYW5nZVJhdGU6IDEuMDUsXG4gICAgc3BlY2lhbFBlcms6IHtcbiAgICAgIGtpbmQ6ICdkcmlmdE5pdHJvJyxcbiAgICAgIGRlc2NyaXB0aW9uOiAnKzEyJSByZWNhcmdhIGRlIG5pdHJvIG5vIGRyaWZ0JyxcbiAgICAgIHZhbHVlOiAxLjEyLFxuICAgIH0sXG4gIH0sXG4gIHtcbiAgICBpZDogJ21heWEnLFxuICAgIG5hbWU6ICdNYXlhJyxcbiAgICBwbGF5YWJsZTogdHJ1ZSxcbiAgICB0YWdsaW5lOiAnVmVsb3ogTmVvbicsXG4gICAgaWNvblVybDogJ2Fzc2V0cy9pY29ucy9yaWRlcl9tYXlhLnBuZycsXG4gICAgY29sb3JzOiB7XG4gICAgICBzaGlydEhleDogMHhmZjJlOTMsXG4gICAgICBoZWxtZXRIZXg6IDB4ZmY0ZGE2LFxuICAgICAgYWNjZW50SGV4OiAweGZmYmU1NSxcbiAgICAgIGJpa2VIZXg6IDB4ZmYyZTkzLFxuICAgICAgYXZhdGFyQmc6ICdsaW5lYXItZ3JhZGllbnQoMTM1ZGVnLCAjZmYyZTkzLCAjZmY3NThjKScsXG4gICAgfSxcbiAgICBhcmNoZXR5cGU6ICdhZ3Jlc3Npdm8nLFxuICAgIHRvcFNwZWVkTW9kOiAxLjA0LFxuICAgIGFjY2VsTW9kOiAxLjA1LFxuICAgIGhhbmRsaW5nTW9kOiAwLjk4LFxuICAgIG5pdHJvQ2hhcmdlTW9kOiAxLjA4LFxuICAgIHByZWZlcnJlZExhbmVPZmZzZXQ6IC0wLjY1LFxuICAgIGxhbmVDaGFuZ2VSYXRlOiAxLjI1LFxuICAgIHNwZWNpYWxQZXJrOiB7XG4gICAgICBraW5kOiAnbmVhck1pc3NOaXRybycsXG4gICAgICBkZXNjcmlwdGlvbjogJysxNSUgbml0cm8gZW0gZmlub3Mgbm8gdHJcdTAwRTJuc2l0bycsXG4gICAgICB2YWx1ZTogMS4xNSxcbiAgICB9LFxuICB9LFxuICB7XG4gICAgaWQ6ICd0aGlhZ28nLFxuICAgIG5hbWU6ICdUaGlhZ28nLFxuICAgIHBsYXlhYmxlOiB0cnVlLFxuICAgIHRhZ2xpbmU6ICdSZWkgZG8gRHJpZnQnLFxuICAgIGljb25Vcmw6ICdhc3NldHMvaWNvbnMvcmlkZXJfdGhpYWdvLnBuZycsXG4gICAgY29sb3JzOiB7XG4gICAgICBzaGlydEhleDogMHhmZmE3MjYsXG4gICAgICBoZWxtZXRIZXg6IDB4MjIyMDJiLFxuICAgICAgYWNjZW50SGV4OiAweGZmZTA2NixcbiAgICAgIGJpa2VIZXg6IDB4ZmZhMjAwLFxuICAgICAgYXZhdGFyQmc6ICdsaW5lYXItZ3JhZGllbnQoMTM1ZGVnLCAjZmZiZTU1LCAjZmY1ZTYyKScsXG4gICAgfSxcbiAgICBhcmNoZXR5cGU6ICd0ZWNuaWNvJyxcbiAgICB0b3BTcGVlZE1vZDogMS4wMSxcbiAgICBhY2NlbE1vZDogMS4wMyxcbiAgICBoYW5kbGluZ01vZDogMS4wOCxcbiAgICBuaXRyb0NoYXJnZU1vZDogMS4xMixcbiAgICBwcmVmZXJyZWRMYW5lT2Zmc2V0OiAwLjAsXG4gICAgbGFuZUNoYW5nZVJhdGU6IDEuMTgsXG4gICAgc3BlY2lhbFBlcms6IHtcbiAgICAgIGtpbmQ6ICdjdXJ2ZUdyaXAnLFxuICAgICAgZGVzY3JpcHRpb246ICcrMTAlIGNvbnRyb2xlIGVtIGN1cnZhcycsXG4gICAgICB2YWx1ZTogMS4xLFxuICAgIH0sXG4gIH0sXG4gIHtcbiAgICBpZDogJ21hcmluYScsXG4gICAgbmFtZTogJ01hcmluYScsXG4gICAgcGxheWFibGU6IGZhbHNlLFxuICAgIHRhZ2xpbmU6ICdDYVx1MDBFN2Fkb3JhIGRlIEVzcGFcdTAwRTdvJyxcbiAgICBjb2xvcnM6IHtcbiAgICAgIHNoaXJ0SGV4OiAweDAwYmNkNCxcbiAgICAgIGhlbG1ldEhleDogMHgwMGYwZmYsXG4gICAgICBhY2NlbnRIZXg6IDB4MDBmMGZmLFxuICAgICAgYmlrZUhleDogMHgwMGYwZmYsXG4gICAgfSxcbiAgICBhcmNoZXR5cGU6ICdhZ3Jlc3Npdm8nLFxuICAgIHRvcFNwZWVkTW9kOiAxLjA1LFxuICAgIGFjY2VsTW9kOiAxLjA2LFxuICAgIGhhbmRsaW5nTW9kOiAwLjk5LFxuICAgIG5pdHJvQ2hhcmdlTW9kOiAxLjEsXG4gICAgcHJlZmVycmVkTGFuZU9mZnNldDogLTAuOCxcbiAgICBsYW5lQ2hhbmdlUmF0ZTogMS4zMixcbiAgICBzcGVjaWFsUGVyazoge1xuICAgICAga2luZDogJ3R1cmJvQm9vc3QnLFxuICAgICAgZGVzY3JpcHRpb246ICcrOCUgcG90XHUwMEVBbmNpYSBubyBuaXRybycsXG4gICAgICB2YWx1ZTogMS4wOCxcbiAgICB9LFxuICB9LFxuICB7XG4gICAgaWQ6ICdyYWZhJyxcbiAgICBuYW1lOiAnUmFmYScsXG4gICAgcGxheWFibGU6IGZhbHNlLFxuICAgIHRhZ2xpbmU6ICdMaW5oYSBQZXJmZWl0YScsXG4gICAgY29sb3JzOiB7XG4gICAgICBzaGlydEhleDogMHg4Y2ZmMjYsXG4gICAgICBoZWxtZXRIZXg6IDB4MWIyYjE4LFxuICAgICAgYWNjZW50SGV4OiAweDhjZmYyNixcbiAgICAgIGJpa2VIZXg6IDB4OGNmZjI2LFxuICAgIH0sXG4gICAgYXJjaGV0eXBlOiAndGVjbmljbycsXG4gICAgdG9wU3BlZWRNb2Q6IDEuMDIsXG4gICAgYWNjZWxNb2Q6IDEuMDEsXG4gICAgaGFuZGxpbmdNb2Q6IDEuMDYsXG4gICAgbml0cm9DaGFyZ2VNb2Q6IDEuMDYsXG4gICAgcHJlZmVycmVkTGFuZU9mZnNldDogMC42NSxcbiAgICBsYW5lQ2hhbmdlUmF0ZTogMS4xNSxcbiAgICBzcGVjaWFsUGVyazoge1xuICAgICAga2luZDogJ2Vhcmx5RG9kZ2UnLFxuICAgICAgZGVzY3JpcHRpb246ICcrMTUlIGFudGVjaXBhXHUwMEU3XHUwMEUzbyBkZSBkZXN2aW8nLFxuICAgICAgdmFsdWU6IDEuMTUsXG4gICAgfSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYmlhJyxcbiAgICBuYW1lOiAnQmlhJyxcbiAgICBwbGF5YWJsZTogZmFsc2UsXG4gICAgdGFnbGluZTogJ1JpdG1vIGRlIEFcdTAwRTdvJyxcbiAgICBjb2xvcnM6IHtcbiAgICAgIHNoaXJ0SGV4OiAweGUwNDBmYixcbiAgICAgIGhlbG1ldEhleDogMHgzYjEyNGQsXG4gICAgICBhY2NlbnRIZXg6IDB4ZTA0MGZiLFxuICAgICAgYmlrZUhleDogMHhlMDQwZmIsXG4gICAgfSxcbiAgICBhcmNoZXR5cGU6ICdjb25zdGFudGUnLFxuICAgIHRvcFNwZWVkTW9kOiAwLjk4LFxuICAgIGFjY2VsTW9kOiAwLjk3LFxuICAgIGhhbmRsaW5nTW9kOiAxLjAyLFxuICAgIG5pdHJvQ2hhcmdlTW9kOiAwLjk4LFxuICAgIHByZWZlcnJlZExhbmVPZmZzZXQ6IC0wLjIsXG4gICAgbGFuZUNoYW5nZVJhdGU6IDAuODgsXG4gICAgc3BlY2lhbFBlcms6IHtcbiAgICAgIGtpbmQ6ICdzdGVhZHlQYWNlJyxcbiAgICAgIGRlc2NyaXB0aW9uOiAnLTE1JSBwZXJkYSBkZSB2ZWxvY2lkYWRlIGVtIGN1cnZhcycsXG4gICAgICB2YWx1ZTogMC44NSxcbiAgICB9LFxuICB9LFxuXTtcblxuZXhwb3J0IHR5cGUgR2FtZVNjcmVlbiA9ICd0aXRsZScgfCAncGxheWluZycgfCAncGF1c2VkJyB8ICdnYW1lb3Zlcic7XG5leHBvcnQgdHlwZSBNdXNpY0dlbnJlID0gJ2VsZXRyb25pY2EnIHwgJ3JvY2snIHwgJ2hpcGhvcCc7XG5leHBvcnQgdHlwZSBDYW1lcmFNb2RlID0gJ3BhZHJhbycgfCAnZGlzdGFudGUnIHwgJ2JhaXhhJztcbmV4cG9ydCB0eXBlIE1vYmlsZUNvbnRyb2xNb2RlID0gJ2JvdG9lcycgfCAnZ2lyb3Njb3Bpbyc7XG5leHBvcnQgdHlwZSBCaWtlSWQgPSAnc2Nvb3RlcicgfCAnZXNwb3J0aXZhJyB8ICdjcm9zcyc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgQmlrZUNvbmZpZyB7XG4gIGlkOiBCaWtlSWQ7XG4gIG5hbWU6IHN0cmluZztcbiAgc3VidGl0bGU6IHN0cmluZztcbiAgYm9keUhleDogbnVtYmVyO1xuICBhY2NlbnRIZXg6IG51bWJlcjtcbiAgYmFzZVNwZWVkU3RhdDogbnVtYmVyOyAvLyAxLi4xMFxuICBiYXNlSGFuZGxpbmdTdGF0OiBudW1iZXI7IC8vIDEuLjEwXG4gIG1heFNwZWVkTXVsdDogbnVtYmVyO1xuICBhY2NlbE11bHQ6IG51bWJlcjtcbiAgc3RlZXJNdWx0OiBudW1iZXI7XG4gIHNpZGV3YWxrR3JpcDogbnVtYmVyO1xuICBpY29uVXJsOiBzdHJpbmc7XG59XG5cbmV4cG9ydCBjb25zdCBQTEFZQUJMRV9DSEFSQUNURVJTOiBDaGFyYWN0ZXJDb25maWdbXSA9IENIQVJBQ1RFUlMuZmlsdGVyKChjKSA9PiBjLnBsYXlhYmxlKTtcblxuZXhwb3J0IGNvbnN0IEJJS0VTOiBCaWtlQ29uZmlnW10gPSBbXG4gIHtcbiAgICBpZDogJ3Njb290ZXInLFxuICAgIG5hbWU6ICdTY29vdGVyIFJldHJcdTAwRjQnLFxuICAgIHN1YnRpdGxlOiAnXHUwMEMxZ2lsIG5hcyBjdXJ2YXMnLFxuICAgIGJvZHlIZXg6IDB4ZjBmMmY2LFxuICAgIGFjY2VudEhleDogMHgwMGYwZmYsXG4gICAgYmFzZVNwZWVkU3RhdDogNyxcbiAgICBiYXNlSGFuZGxpbmdTdGF0OiA5LFxuICAgIG1heFNwZWVkTXVsdDogMC45OCxcbiAgICBhY2NlbE11bHQ6IDEuMDYsXG4gICAgc3RlZXJNdWx0OiAxLjEyLFxuICAgIHNpZGV3YWxrR3JpcDogMC45OSxcbiAgICBpY29uVXJsOiAnYXNzZXRzL2ljb25zL2Jpa2Vfc2Nvb3Rlci5wbmcnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdlc3BvcnRpdmEnLFxuICAgIG5hbWU6ICdFc3BvcnRpdmEgTmVvbicsXG4gICAgc3VidGl0bGU6ICdWZWxvY2lkYWRlIG1cdTAwRTF4aW1hJyxcbiAgICBib2R5SGV4OiAweGZmMmU3YSxcbiAgICBhY2NlbnRIZXg6IDB4MDBmMGZmLFxuICAgIGJhc2VTcGVlZFN0YXQ6IDEwLFxuICAgIGJhc2VIYW5kbGluZ1N0YXQ6IDcsXG4gICAgbWF4U3BlZWRNdWx0OiAxLjA4LFxuICAgIGFjY2VsTXVsdDogMS4wMixcbiAgICBzdGVlck11bHQ6IDAuOTQsXG4gICAgc2lkZXdhbGtHcmlwOiAwLjk2LFxuICAgIGljb25Vcmw6ICdhc3NldHMvaWNvbnMvYmlrZV9lc3BvcnRpdmEucG5nJyxcbiAgfSxcbiAge1xuICAgIGlkOiAnY3Jvc3MnLFxuICAgIG5hbWU6ICdDcm9zcyBQcmFpYW5hJyxcbiAgICBzdWJ0aXRsZTogJ0RvbWluYSBhIGNhbFx1MDBFN2FkYScsXG4gICAgYm9keUhleDogMHhmZjczMTUsXG4gICAgYWNjZW50SGV4OiAweGZmZDI0NCxcbiAgICBiYXNlU3BlZWRTdGF0OiA4LFxuICAgIGJhc2VIYW5kbGluZ1N0YXQ6IDgsXG4gICAgbWF4U3BlZWRNdWx0OiAxLjAyLFxuICAgIGFjY2VsTXVsdDogMS4wNSxcbiAgICBzdGVlck11bHQ6IDEuMDQsXG4gICAgc2lkZXdhbGtHcmlwOiAxLjAyLFxuICAgIGljb25Vcmw6ICdhc3NldHMvaWNvbnMvYmlrZV9jcm9zcy5wbmcnLFxuICB9LFxuXTtcblxuZXhwb3J0IGNvbnN0IENBTUVSQV9MQUJFTFM6IFJlY29yZDxDYW1lcmFNb2RlLCBzdHJpbmc+ID0ge1xuICBwYWRyYW86ICdQQURSXHUwMEMzTycsXG4gIGRpc3RhbnRlOiAnRElTVEFOVEUnLFxuICBiYWl4YTogJ0JBSVhBJyxcbn07XG5cbmV4cG9ydCBpbnRlcmZhY2UgVHJhY2tTYW1wbGUge1xuICBwb3M6IFRIUkVFLlZlY3RvcjM7XG4gIHRhbmdlbnQ6IFRIUkVFLlZlY3RvcjM7XG4gIHJpZ2h0OiBUSFJFRS5WZWN0b3IzO1xuICB1cDogVEhSRUUuVmVjdG9yMztcbiAgY3VydmF0dXJlOiBudW1iZXI7XG4gIHNsb3BlQW5nbGU6IG51bWJlcjtcbn1cblxuZXhwb3J0IGludGVyZmFjZSBSYW1wRGVmIHtcbiAgczogbnVtYmVyO1xuICBsYXRlcmFsOiBudW1iZXI7XG4gIHdpZHRoOiBudW1iZXI7XG4gIGxlbmd0aDogbnVtYmVyO1xuICBoZWlnaHQ6IG51bWJlcjtcbn1cblxuZXhwb3J0IGludGVyZmFjZSBUdXJib1BpY2t1cCB7XG4gIGlkOiBudW1iZXI7XG4gIHM6IG51bWJlcjtcbiAgbGF0ZXJhbDogbnVtYmVyO1xuICBhY3RpdmU6IGJvb2xlYW47XG4gIHJlc3Bhd25UaW1lcjogbnVtYmVyO1xuICBwdWxzZVRpbWVyOiBudW1iZXI7XG4gIG1lc2g6IFRIUkVFLk9iamVjdDNEO1xuICBwdWxzZUhhbG8/OiBUSFJFRS5NZXNoO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIEZsYXJlSGF6YXJkIHtcbiAgYWN0aXZlOiBib29sZWFuO1xuICBzOiBudW1iZXI7XG4gIGxhdGVyYWw6IG51bWJlcjtcbiAgeTogbnVtYmVyO1xuICB2eTogbnVtYmVyO1xuICBsaWZlOiBudW1iZXI7XG4gIHNtb2tlVGltZXI6IG51bWJlcjtcbiAgbWVzaDogVEhSRUUuT2JqZWN0M0Q7XG4gIHJpbmc6IFRIUkVFLk1lc2g7XG59XG5cbmV4cG9ydCB0eXBlIFNpZGV3YWxrUHJvcEtpbmQgPSAnYmFycmFjYScgfCAnZ3VhcmRhc29sJyB8ICdjYWRlaXJhJyB8ICdjb25lJztcblxuZXhwb3J0IGludGVyZmFjZSBTaWRld2Fsa1Byb3Age1xuICBpZDogbnVtYmVyO1xuICBraW5kOiBTaWRld2Fsa1Byb3BLaW5kO1xuICBzOiBudW1iZXI7XG4gIGxhdGVyYWw6IG51bWJlcjtcbiAgcmFkaXVzOiBudW1iZXI7XG4gIGhpdDogYm9vbGVhbjtcbiAgcmVzcGF3blRpbWVyOiBudW1iZXI7XG4gIG1lc2g6IFRIUkVFLk9iamVjdDNEO1xuICBob21lUG9zOiBUSFJFRS5WZWN0b3IzO1xuICBob21lUXVhdDogVEhSRUUuUXVhdGVybmlvbjtcbiAgdmVsOiBUSFJFRS5WZWN0b3IzO1xuICBhbmdWZWw6IFRIUkVFLlZlY3RvcjM7XG59XG5cbmV4cG9ydCBpbnRlcmZhY2UgSW5wdXRTdGF0ZSB7XG4gIHRocm90dGxlOiBudW1iZXI7IC8vIDAuLjFcbiAgYnJha2U6IG51bWJlcjsgLy8gMC4uMVxuICBzdGVlcjogbnVtYmVyOyAvLyAtMSAobGVmdCkgLi4gKzEgKHJpZ2h0KVxuICBkcmlmdDogYm9vbGVhbjtcbiAgdHVyYm86IGJvb2xlYW47XG4gIGFpclBpdGNoOiBudW1iZXI7IC8vIC0xIChub3NlIGRvd24pIC4uICsxIChub3NlIHVwKVxufVxuXG5leHBvcnQgdHlwZSBOaXRyb01vZGUgPSAnbm9uZScgfCAncmVkJyB8ICdibHVlJztcblxuZXhwb3J0IGludGVyZmFjZSBHYW1lU25hcHNob3Qge1xuICBzY3JlZW46IEdhbWVTY3JlZW47XG4gIHNjb3JlOiBudW1iZXI7XG4gIGxpdmVzOiBudW1iZXI7XG4gIHBvc2l0aW9uOiBudW1iZXI7XG4gIHRvdGFsUmFjZXJzOiBudW1iZXI7XG4gIGxhcDogbnVtYmVyO1xuICB0b3RhbExhcHM6IG51bWJlcjtcbiAgcHJvZ3Jlc3NQY3Q6IG51bWJlcjtcbiAgc3BlZWRLbWg6IG51bWJlcjtcbiAgdHVyYm86IG51bWJlcjtcbiAgdHVyYm9BY3RpdmU6IGJvb2xlYW47XG4gIG5pdHJvTW9kZTogTml0cm9Nb2RlO1xuICB3YW50ZWQ6IG51bWJlcjtcbiAgd2FudGVkTGV2ZWw6IG51bWJlcjtcbiAgYWN0aXZlUG9saWNlQ291bnQ6IG51bWJlcjtcbiAgYWlyYm9ybmU6IGJvb2xlYW47XG4gIHBvbGljZUFjdGl2ZTogYm9vbGVhbjtcbiAgbXVzaWNHZW5yZTogTXVzaWNHZW5yZTtcbiAgY2FtZXJhTW9kZTogQ2FtZXJhTW9kZTtcbiAgbW9iaWxlQ29udHJvbE1vZGU6IE1vYmlsZUNvbnRyb2xNb2RlO1xuICByaWRlcklkOiBSaWRlcklkO1xuICBiaWtlSWQ6IEJpa2VJZDtcbiAgcmFjZVRpbWU6IG51bWJlcjtcbiAgY291bnRkb3duOiBudW1iZXI7XG4gIHRvcFNwZWVkS21oOiBudW1iZXI7XG4gIG5lYXJNaXNzZXM6IG51bWJlcjtcbiAgcGxheWVyOiB7XG4gICAgczogbnVtYmVyO1xuICAgIGxhdGVyYWw6IG51bWJlcjtcbiAgICBoZWlnaHQ6IG51bWJlcjtcbiAgICBzcGVlZDogbnVtYmVyO1xuICAgIGxlYW46IG51bWJlcjtcbiAgICBwaXRjaDogbnVtYmVyO1xuICB9O1xuICByaXZhbHM/OiBBcnJheTx7XG4gICAgaWQ6IENoYXJhY3RlcklkO1xuICAgIG5hbWU6IHN0cmluZztcbiAgICBhcmNoZXR5cGU6IENoYXJhY3RlckFyY2hldHlwZTtcbiAgICBzOiBudW1iZXI7XG4gICAgbGF0ZXJhbDogbnVtYmVyO1xuICAgIGhlaWdodD86IG51bWJlcjtcbiAgICBhaXJib3JuZT86IGJvb2xlYW47XG4gICAgc3BlZWQ6IG51bWJlcjtcbiAgICBuaXRybz86IG51bWJlcjtcbiAgICB0dXJib0FjdGl2ZT86IGJvb2xlYW47XG4gICAgbml0cm9Nb2RlPzogTml0cm9Nb2RlO1xuICAgIHNlZWtpbmdUYXJnZXQ/OiAnbm9uZScgfCAncGlja3VwJyB8ICdyYW1wJztcbiAgICBvbmNvbWluZzogYm9vbGVhbjtcbiAgICBydWJiZXJCYW5kTXVsdDogbnVtYmVyO1xuICAgIHByZWZlcnJlZExhbmVPZmZzZXQ6IG51bWJlcjtcbiAgfT47XG59XG5cbmV4cG9ydCBpbnRlcmZhY2UgR2FtZUhhbmRsZSB7XG4gIHN0YXRlOiBHYW1lU25hcHNob3Q7XG4gIHNpbShzZWNvbmRzOiBudW1iZXIpOiB2b2lkO1xuICBwYXVzZSgpOiB2b2lkO1xuICByZXN1bWUoKTogdm9pZDtcbiAgc3RhcnRSYWNlKCk6IHZvaWQ7XG4gIHNldE11c2ljR2VucmUoZ2VucmU6IE11c2ljR2VucmUpOiB2b2lkO1xuICBjeWNsZUNhbWVyYSgpOiBDYW1lcmFNb2RlO1xuICBzZXRDYW1lcmFNb2RlKG1vZGU6IENhbWVyYU1vZGUpOiB2b2lkO1xuICBzZXRNb2JpbGVDb250cm9sTW9kZShtb2RlOiBNb2JpbGVDb250cm9sTW9kZSk6IHZvaWQ7XG4gIHNldFJpZGVyKHJpZGVySWQ6IFJpZGVySWQpOiB2b2lkO1xuICBzZXRCaWtlKGJpa2VJZDogQmlrZUlkKTogdm9pZDtcbn1cblxuZGVjbGFyZSBnbG9iYWwge1xuICBpbnRlcmZhY2UgV2luZG93IHtcbiAgICBnYW1lPzogR2FtZUhhbmRsZTtcbiAgfVxufVxuIiwgImltcG9ydCB7IE1vdG9GdWdhR2FtZSB9IGZyb20gJy4vZ2FtZSc7XG5pbXBvcnQgeyBHRU5SRV9MQUJFTFMgfSBmcm9tICcuL2F1ZGlvJztcbmltcG9ydCB7XG4gIEJJS0VTLFxuICBDQU1FUkFfTEFCRUxTLFxuICBDSEFSQUNURVJTLFxuICB0eXBlIEJpa2VJZCxcbiAgdHlwZSBDYW1lcmFNb2RlLFxuICB0eXBlIEdhbWVTY3JlZW4sXG4gIHR5cGUgR2FtZVNuYXBzaG90LFxuICB0eXBlIE1vYmlsZUNvbnRyb2xNb2RlLFxuICB0eXBlIE11c2ljR2VucmUsXG4gIHR5cGUgUmlkZXJJZCxcbn0gZnJvbSAnLi90eXBlcyc7XG5cbmZ1bmN0aW9uIGZvcm1hdFRpbWUoc2VjOiBudW1iZXIpOiBzdHJpbmcge1xuICBjb25zdCBtID0gTWF0aC5mbG9vcihzZWMgLyA2MCk7XG4gIGNvbnN0IHMgPSBNYXRoLmZsb29yKHNlYyAlIDYwKTtcbiAgcmV0dXJuIGAke1N0cmluZyhtKS5wYWRTdGFydCgyLCAnMCcpfToke1N0cmluZyhzKS5wYWRTdGFydCgyLCAnMCcpfWA7XG59XG5cbmFzeW5jIGZ1bmN0aW9uIGJvb3RzdHJhcCgpOiBQcm9taXNlPHZvaWQ+IHtcbiAgaWYgKGRvY3VtZW50LmZvbnRzICYmIGRvY3VtZW50LmZvbnRzLnJlYWR5KSB7XG4gICAgYXdhaXQgZG9jdW1lbnQuZm9udHMucmVhZHk7XG4gIH1cblxuICBjb25zdCBjYW52YXMgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnZ2FtZS1jYW52YXMnKSBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbiAgY29uc3QgaHVkID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2h1ZCcpITtcbiAgY29uc3QgdG91Y2hDb250cm9scyA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCd0b3VjaC1jb250cm9scycpITtcbiAgY29uc3Qgc2NyZWVuVGl0bGUgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc2NyZWVuLXRpdGxlJykhO1xuICBjb25zdCBzY3JlZW5QYXVzZSA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdzY3JlZW4tcGF1c2UnKSE7XG4gIGNvbnN0IHNjcmVlbkZpbmlzaCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdzY3JlZW4tZmluaXNoJykhO1xuICBjb25zdCBmeFZpZ25ldHRlID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2Z4LXZpZ25ldHRlJykhO1xuXG4gIGNvbnN0IGJ0blN0YXJ0ID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1zdGFydCcpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuICBjb25zdCBidG5SZXN1bWUgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXJlc3VtZScpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuICBjb25zdCBidG5QYXVzZVJlc3RhcnQgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXBhdXNlLXJlc3RhcnQnKSBhcyBIVE1MQnV0dG9uRWxlbWVudDtcbiAgY29uc3QgYnRuUmVzdGFydCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG4tcmVzdGFydCcpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuICBjb25zdCBidG5DYW1lcmFDeWNsZSA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG4tY2FtZXJhLWN5Y2xlJykgYXMgSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gIGNvbnN0IGJ0bk11c2ljQ3ljbGUgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLW11c2ljLWN5Y2xlJykgYXMgSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gIGNvbnN0IGJ0bk11dGUgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLW11dGUnKSBhcyBIVE1MQnV0dG9uRWxlbWVudDtcbiAgY29uc3QgYnRuUGF1c2UgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXBhdXNlJykgYXMgSFRNTEJ1dHRvbkVsZW1lbnQ7XG5cbiAgY29uc3QgaHVkUG9zID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2h1ZC1wb3MnKSE7XG4gIGNvbnN0IGh1ZExhcCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtbGFwJykhO1xuICBjb25zdCBodWRQY3QgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLXBjdCcpITtcbiAgY29uc3QgaHVkUHJvZ3Jlc3MgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLXByb2dyZXNzJykhO1xuICBjb25zdCBodWRTcGVlZCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtc3BlZWQnKSE7XG4gIGNvbnN0IGh1ZE5pdHJvQ2FyZCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtbml0cm8tY2FyZCcpITtcbiAgY29uc3QgaHVkTml0cm9MYWJlbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtbml0cm8tbGFiZWwnKSE7XG4gIGNvbnN0IGh1ZFR1cmJvUGN0ID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2h1ZC10dXJiby1wY3QnKSE7XG4gIGNvbnN0IGh1ZFR1cmJvRmlsbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtdHVyYm8tZmlsbCcpITtcbiAgY29uc3QgaHVkV2FudGVkQ2FyZCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtd2FudGVkLWNhcmQnKSE7XG4gIGNvbnN0IGh1ZFdhbnRlZEZpbGwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLXdhbnRlZC1maWxsJykhO1xuICBjb25zdCBodWRXYW50ZWRTdGFycyA9IEFycmF5LmZyb20oZG9jdW1lbnQucXVlcnlTZWxlY3RvckFsbDxIVE1MRWxlbWVudD4oJyNodWQtd2FudGVkLXN0YXJzIC53YW50ZWQtc3RhcicpKTtcbiAgY29uc3QgaHVkQ2FtTGFiZWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLWNhbS1sYWJlbCcpITtcbiAgY29uc3QgaHVkTXVzaWNMYWJlbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtbXVzaWMtbGFiZWwnKSE7XG4gIGNvbnN0IGNhbGxvdXRCYW5uZXIgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnY2FsbG91dC1iYW5uZXInKSE7XG4gIGNvbnN0IGFpckhpbnQgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYWlyLWhpbnQnKSE7XG4gIGNvbnN0IGNvdW50ZG93bk92ZXJsYXkgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnY291bnRkb3duLW92ZXJsYXknKSE7XG4gIGNvbnN0IGNvdW50ZG93bk51bSA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdjb3VudGRvd24tbnVtJykhO1xuICBjb25zdCBjb250cm9sc0hpbnQgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnY29udHJvbHMtaGludCcpITtcblxuICBjb25zdCByaWRlckxpc3RFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdyaWRlci1saXN0JykhO1xuICBjb25zdCBiaWtlTGlzdEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2Jpa2UtbGlzdCcpITtcbiAgY29uc3Qgc3RhdFNwZWVkTGFiZWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc3RhdC1zcGVlZC1sYWJlbCcpITtcbiAgY29uc3Qgc3RhdFNwZWVkQmFyID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3N0YXQtc3BlZWQtYmFyJykhO1xuICBjb25zdCBzdGF0SGFuZGxpbmdMYWJlbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdzdGF0LWhhbmRsaW5nLWxhYmVsJykhO1xuICBjb25zdCBzdGF0SGFuZGxpbmdCYXIgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc3RhdC1oYW5kbGluZy1iYXInKSE7XG5cbiAgY29uc3QgZmluaXNoSGVhZGxpbmUgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnZmluaXNoLWhlYWRsaW5lJykhO1xuICBjb25zdCBmaW5pc2hTdWIgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnZmluaXNoLXN1YicpITtcbiAgY29uc3Qgc3RhdFRpbWUgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc3RhdC10aW1lJykhO1xuICBjb25zdCBzdGF0VG9wU3BlZWQgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc3RhdC10b3BzcGVlZCcpITtcbiAgY29uc3Qgc3RhdE5lYXJNaXNzID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3N0YXQtbmVhcm1pc3MnKSE7XG5cbiAgY29uc3QgaXNUb3VjaCA9IHdpbmRvdy5tYXRjaE1lZGlhKCcocG9pbnRlcjogY29hcnNlKScpLm1hdGNoZXMgfHwgJ29udG91Y2hzdGFydCcgaW4gd2luZG93O1xuICBsZXQgc2VsZWN0ZWRSaWRlcjogUmlkZXJJZCA9ICdsdWNhcyc7XG4gIGxldCBzZWxlY3RlZEJpa2U6IEJpa2VJZCA9ICdzY29vdGVyJztcbiAgbGV0IHNlbGVjdGVkTW9iaWxlTW9kZTogTW9iaWxlQ29udHJvbE1vZGUgPSAnYm90b2VzJztcbiAgdHJ5IHtcbiAgICBjb25zdCBzYXZlZCA9IGxvY2FsU3RvcmFnZS5nZXRJdGVtKCdtb3RvZnVnYV9tb2JpbGVfY3RybCcpO1xuICAgIGlmIChzYXZlZCA9PT0gJ2JvdG9lcycgfHwgc2F2ZWQgPT09ICdnaXJvc2NvcGlvJykge1xuICAgICAgc2VsZWN0ZWRNb2JpbGVNb2RlID0gc2F2ZWQ7XG4gICAgfVxuICB9IGNhdGNoIHtcbiAgICAvLyBpZ25vcmUgc3RvcmFnZSBlcnJvcnNcbiAgfVxuXG4gIGxldCBjYWxsb3V0VGltZXIgPSAwO1xuXG4gIGNvbnN0IHVwZGF0ZUNvbnRyb2xzSGludCA9ICgpID0+IHtcbiAgICBpZiAoaXNUb3VjaCkge1xuICAgICAgaWYgKHNlbGVjdGVkTW9iaWxlTW9kZSA9PT0gJ2dpcm9zY29waW8nKSB7XG4gICAgICAgIGNvbnRyb2xzSGludC5pbm5lckhUTUwgPVxuICAgICAgICAgICc8c3Ryb25nPklOQ0xJTkUgTyBDRUxVTEFSPC9zdHJvbmc+IFZpcmFyICZuYnNwO1x1MjAyMiZuYnNwOyA8c3Ryb25nPkZSRUlPIC8gRFJJRlQ8L3N0cm9uZz4gRnJlYXIgKHJldG8pIG91IERyaWZ0IChjdXJ2YSkgJm5ic3A7XHUyMDIyJm5ic3A7IDxzdHJvbmc+TklUUk88L3N0cm9uZz4gVG9xdWUgY3VydG8gKDI1JSkgb3Ugc2VndXJlLzJ4IChUdWRvKSc7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBjb250cm9sc0hpbnQuaW5uZXJIVE1MID1cbiAgICAgICAgICAnPHN0cm9uZz5ERVNMSVpFIFx1MjVDMCBcdTI1QjY8L3N0cm9uZz4gVmlyYXIgJm5ic3A7XHUyMDIyJm5ic3A7IDxzdHJvbmc+RlJFSU8gLyBEUklGVDwvc3Ryb25nPiBGcmVhciAocmV0bykgb3UgRHJpZnQgKGN1cnZhKSAmbmJzcDtcdTIwMjImbmJzcDsgPHN0cm9uZz5OSVRSTzwvc3Ryb25nPiBUb3F1ZSBjdXJ0byAoMjUlKSBvdSBzZWd1cmUvMnggKFR1ZG8pJztcbiAgICAgIH1cbiAgICB9IGVsc2Uge1xuICAgICAgY29udHJvbHNIaW50LmlubmVySFRNTCA9XG4gICAgICAgICc8c3Ryb25nPlcvUyBvdSBcdTIxOTEvXHUyMTkzPC9zdHJvbmc+IEFjZWxlcmFyIC8gRnJlYXIgLyBBciAmbmJzcDtcdTIwMjImbmJzcDsgPHN0cm9uZz5BL0Qgb3UgXHUyMTkwL1x1MjE5Mjwvc3Ryb25nPiBWaXJhciAmbmJzcDtcdTIwMjImbmJzcDsgPHN0cm9uZz5TSElGVDwvc3Ryb25nPiBGcmVpbyAvIERyaWZ0ICZuYnNwO1x1MjAyMiZuYnNwOyA8c3Ryb25nPkVTUEFcdTAwQzdPPC9zdHJvbmc+IE5pdHJvIChUb3F1ZSAyNSUgLyBTZWd1cmUgb3UgMnggVHVkbykgJm5ic3A7XHUyMDIyJm5ic3A7IDxzdHJvbmc+Qzwvc3Ryb25nPiBDXHUwMEUybWVyYSAmbmJzcDtcdTIwMjImbmJzcDsgPHN0cm9uZz5NPC9zdHJvbmc+IE1cdTAwRkFzaWNhJztcbiAgICB9XG4gIH07XG5cbiAgY29uc3QgcGxheWFibGVDaGFyYWN0ZXJzID0gQ0hBUkFDVEVSUy5maWx0ZXIoKGMpID0+IGMucGxheWFibGUpO1xuXG4gIGNvbnN0IHVwZGF0ZVN0YXRzRGlzcGxheSA9ICgpID0+IHtcbiAgICBjb25zdCByID0gcGxheWFibGVDaGFyYWN0ZXJzLmZpbmQoKGl0ZW0pID0+IGl0ZW0uaWQgPT09IHNlbGVjdGVkUmlkZXIpID8/IHBsYXlhYmxlQ2hhcmFjdGVyc1swXTtcbiAgICBjb25zdCBiID0gQklLRVMuZmluZCgoaXRlbSkgPT4gaXRlbS5pZCA9PT0gc2VsZWN0ZWRCaWtlKSA/PyBCSUtFU1swXTtcbiAgICBjb25zdCBzcGVlZEJvbnVzID0gTWF0aC5yb3VuZCgoci50b3BTcGVlZE1vZCAtIDEuMCkgKiAzMCk7XG4gICAgY29uc3QgaGFuZGxpbmdCb251cyA9IE1hdGgucm91bmQoKHIuaGFuZGxpbmdNb2QgLSAxLjApICogMjUpO1xuICAgIGNvbnN0IHNwZWVkVmFsID0gTWF0aC5tYXgoMSwgTWF0aC5taW4oMTAsIGIuYmFzZVNwZWVkU3RhdCArIHNwZWVkQm9udXMpKTtcbiAgICBjb25zdCBoYW5kVmFsID0gTWF0aC5tYXgoMSwgTWF0aC5taW4oMTAsIGIuYmFzZUhhbmRsaW5nU3RhdCArIGhhbmRsaW5nQm9udXMpKTtcbiAgICBzdGF0U3BlZWRMYWJlbC50ZXh0Q29udGVudCA9IGAke3NwZWVkVmFsfS8xMGA7XG4gICAgc3RhdFNwZWVkQmFyLnN0eWxlLndpZHRoID0gYCR7c3BlZWRWYWwgKiAxMH0lYDtcbiAgICBzdGF0SGFuZGxpbmdMYWJlbC50ZXh0Q29udGVudCA9IGAke2hhbmRWYWx9LzEwYDtcbiAgICBzdGF0SGFuZGxpbmdCYXIuc3R5bGUud2lkdGggPSBgJHtoYW5kVmFsICogMTB9JWA7XG4gIH07XG5cbiAgY29uc3QgdXBkYXRlR2VucmVCdXR0b25zID0gKGdlbnJlOiBNdXNpY0dlbnJlKSA9PiB7XG4gICAgaHVkTXVzaWNMYWJlbC50ZXh0Q29udGVudCA9IEdFTlJFX0xBQkVMU1tnZW5yZV07XG4gICAgZG9jdW1lbnQucXVlcnlTZWxlY3RvckFsbDxIVE1MQnV0dG9uRWxlbWVudD4oJy5nZW5yZS1idG4nKS5mb3JFYWNoKChiKSA9PiB7XG4gICAgICBiLmNsYXNzTGlzdC50b2dnbGUoJ3NlbGVjdGVkJywgYi5kYXRhc2V0LmdlbnJlID09PSBnZW5yZSk7XG4gICAgfSk7XG4gIH07XG5cbiAgY29uc3QgdXBkYXRlTW9iaWxlQ29udHJvbEJ1dHRvbnMgPSAobW9kZTogTW9iaWxlQ29udHJvbE1vZGUpID0+IHtcbiAgICBzZWxlY3RlZE1vYmlsZU1vZGUgPSBtb2RlO1xuICAgIGRvY3VtZW50LnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcuY3RybC1idG4nKS5mb3JFYWNoKChiKSA9PiB7XG4gICAgICBiLmNsYXNzTGlzdC50b2dnbGUoJ3NlbGVjdGVkJywgYi5kYXRhc2V0LmN0cmwgPT09IG1vZGUpO1xuICAgIH0pO1xuICAgIHRvdWNoQ29udHJvbHMuY2xhc3NMaXN0LnRvZ2dsZSgnZ3lyby1tb2RlJywgbW9kZSA9PT0gJ2dpcm9zY29waW8nKTtcbiAgICBodWQuY2xhc3NMaXN0LnRvZ2dsZSgnZ3lyby1tb2RlJywgbW9kZSA9PT0gJ2dpcm9zY29waW8nKTtcbiAgICB1cGRhdGVDb250cm9sc0hpbnQoKTtcbiAgICB0cnkge1xuICAgICAgbG9jYWxTdG9yYWdlLnNldEl0ZW0oJ21vdG9mdWdhX21vYmlsZV9jdHJsJywgbW9kZSk7XG4gICAgfSBjYXRjaCB7XG4gICAgICAvLyBpZ25vcmUgc3RvcmFnZSBlcnJvcnNcbiAgICB9XG4gIH07XG5cbiAgY29uc3QgdXBkYXRlQ2FtZXJhTGFiZWwgPSAobW9kZTogQ2FtZXJhTW9kZSkgPT4ge1xuICAgIGh1ZENhbUxhYmVsLnRleHRDb250ZW50ID0gQ0FNRVJBX0xBQkVMU1ttb2RlXTtcbiAgfTtcblxuICBjb25zdCBnYW1lID0gbmV3IE1vdG9GdWdhR2FtZShjYW52YXMsIHtcbiAgICBvblJlYWR5OiAoKSA9PiB7XG4gICAgICBidG5TdGFydC5kaXNhYmxlZCA9IGZhbHNlO1xuICAgICAgYnRuU3RhcnQudGV4dENvbnRlbnQgPSAnQ09SUkVSJztcbiAgICAgIGJ0blN0YXJ0LnNldEF0dHJpYnV0ZSgnZGF0YS1nYXRlJywgJ3JlYWR5Jyk7XG4gICAgfSxcbiAgICBvblNjcmVlbkNoYW5nZTogKHNjcmVlbjogR2FtZVNjcmVlbikgPT4ge1xuICAgICAgc2NyZWVuVGl0bGUuY2xhc3NMaXN0LnRvZ2dsZSgnaGlkZGVuJywgc2NyZWVuICE9PSAndGl0bGUnKTtcbiAgICAgIHNjcmVlblBhdXNlLmNsYXNzTGlzdC50b2dnbGUoJ2hpZGRlbicsIHNjcmVlbiAhPT0gJ3BhdXNlZCcpO1xuICAgICAgc2NyZWVuRmluaXNoLmNsYXNzTGlzdC50b2dnbGUoJ2hpZGRlbicsIHNjcmVlbiAhPT0gJ2dhbWVvdmVyJyk7XG4gICAgICBodWQuY2xhc3NMaXN0LnRvZ2dsZSgndmlzaWJsZScsIHNjcmVlbiA9PT0gJ3BsYXlpbmcnIHx8IHNjcmVlbiA9PT0gJ3BhdXNlZCcpO1xuICAgICAgY29uc3Qgc2hvd1RvdWNoID0gc2NyZWVuID09PSAncGxheWluZycgJiYgZ2FtZS5pbnB1dC5pc0NvYXJzZVBvaW50ZXIoKTtcbiAgICAgIGNvbnN0IGlzR3lybyA9IGdhbWUuaW5wdXQuZ2V0TW9iaWxlQ29udHJvbE1vZGUoKSA9PT0gJ2dpcm9zY29waW8nO1xuICAgICAgdG91Y2hDb250cm9scy5jbGFzc0xpc3QudG9nZ2xlKCdhY3RpdmUnLCBzaG93VG91Y2gpO1xuICAgICAgaHVkLmNsYXNzTGlzdC50b2dnbGUoJ3RvdWNoLW9uJywgc2hvd1RvdWNoKTtcbiAgICAgIHRvdWNoQ29udHJvbHMuY2xhc3NMaXN0LnRvZ2dsZSgnZ3lyby1tb2RlJywgaXNHeXJvKTtcbiAgICAgIGh1ZC5jbGFzc0xpc3QudG9nZ2xlKCdneXJvLW1vZGUnLCBpc0d5cm8pO1xuXG4gICAgICBpZiAoc2NyZWVuID09PSAnZ2FtZW92ZXInKSB7XG4gICAgICAgIGNvbnN0IHNuYXAgPSBnYW1lLmdldFNuYXBzaG90KCk7XG4gICAgICAgIGZpbmlzaEhlYWRsaW5lLnRleHRDb250ZW50ID0gYCR7c25hcC5wb3NpdGlvbn1cdTAwQkEgTFVHQVIhYDtcbiAgICAgICAgZmluaXNoU3ViLnRleHRDb250ZW50ID1cbiAgICAgICAgICBzbmFwLnBvc2l0aW9uID09PSAxXG4gICAgICAgICAgICA/ICdWaXRcdTAwRjNyaWEgYWJzb2x1dGEhIFZvY1x1MDBFQSBkb21pbm91IGEgZnVnYSBjb3N0ZWlyYSBhbyBlbnRhcmRlY2VyISdcbiAgICAgICAgICAgIDogc25hcC5wb3NpdGlvbiA8PSAzXG4gICAgICAgICAgICA/ICdQXHUwMEYzZGlvIGdhcmFudGlkbyEgVXNlIG1haXMgZGVycmFwYWdlbnMgZSByYW1wYXMgcGFyYSBidXNjYXIgbyAxXHUwMEJBIGx1Z2FyLidcbiAgICAgICAgICAgIDogJ09zIHJpdmFpcyBlc2NhcGFyYW0gZGVzdGEgdmV6LiBDb2xldGUgbWFpcyBuaXRyb3MgZSBjb3J0ZSBvIHRyXHUwMEUybnNpdG8hJztcbiAgICAgICAgc3RhdFRpbWUudGV4dENvbnRlbnQgPSBmb3JtYXRUaW1lKHNuYXAucmFjZVRpbWUpO1xuICAgICAgICBzdGF0VG9wU3BlZWQudGV4dENvbnRlbnQgPSBgJHtzbmFwLnRvcFNwZWVkS21ofSBLTS9IYDtcbiAgICAgICAgc3RhdE5lYXJNaXNzLnRleHRDb250ZW50ID0gU3RyaW5nKHNuYXAubmVhck1pc3Nlcyk7XG4gICAgICB9XG4gICAgfSxcbiAgICBvbkh1ZFVwZGF0ZTogKHNuYXA6IEdhbWVTbmFwc2hvdCkgPT4ge1xuICAgICAgaHVkUG9zLnRleHRDb250ZW50ID0gYCR7c25hcC5wb3NpdGlvbn1cdTAwQkFgO1xuICAgICAgaHVkTGFwLnRleHRDb250ZW50ID0gYCR7c25hcC5sYXB9LyR7c25hcC50b3RhbExhcHN9YDtcbiAgICAgIGh1ZFBjdC50ZXh0Q29udGVudCA9IGAke3NuYXAucHJvZ3Jlc3NQY3R9JWA7XG4gICAgICBodWRQcm9ncmVzcy5zdHlsZS53aWR0aCA9IGAke3NuYXAucHJvZ3Jlc3NQY3R9JWA7XG4gICAgICBodWRTcGVlZC50ZXh0Q29udGVudCA9IFN0cmluZyhzbmFwLnNwZWVkS21oKTtcblxuICAgICAgLy8gTml0cm8gYmFyICh0b3AtbGVmdClcbiAgICAgIGh1ZFR1cmJvUGN0LnRleHRDb250ZW50ID0gYCR7c25hcC50dXJib30lYDtcbiAgICAgIGh1ZFR1cmJvRmlsbC5zdHlsZS53aWR0aCA9IGAke3NuYXAudHVyYm99JWA7XG4gICAgICBjb25zdCBpc1JlZCA9IHNuYXAubml0cm9Nb2RlID09PSAncmVkJztcbiAgICAgIGNvbnN0IGlzQmx1ZSA9IHNuYXAubml0cm9Nb2RlID09PSAnYmx1ZSc7XG4gICAgICBjb25zdCBzdXBlclJlYWR5ID0gIXNuYXAudHVyYm9BY3RpdmUgJiYgc25hcC50dXJibyA+IDUwO1xuICAgICAgaHVkTml0cm9DYXJkLmNsYXNzTGlzdC50b2dnbGUoJ2FjdGl2ZS1yZWQnLCBpc1JlZCk7XG4gICAgICBodWROaXRyb0NhcmQuY2xhc3NMaXN0LnRvZ2dsZSgnYWN0aXZlLWJsdWUnLCBpc0JsdWUpO1xuICAgICAgaHVkTml0cm9DYXJkLmNsYXNzTGlzdC50b2dnbGUoJ3N1cGVyLXJlYWR5Jywgc3VwZXJSZWFkeSk7XG4gICAgICBodWRUdXJib0ZpbGwuY2xhc3NMaXN0LnRvZ2dsZSgnYWN0aXZlLXJlZCcsIGlzUmVkKTtcbiAgICAgIGh1ZFR1cmJvRmlsbC5jbGFzc0xpc3QudG9nZ2xlKCdhY3RpdmUtYmx1ZScsIGlzQmx1ZSk7XG4gICAgICBodWRUdXJib0ZpbGwuY2xhc3NMaXN0LnRvZ2dsZSgnc3VwZXItcmVhZHknLCBzdXBlclJlYWR5KTtcbiAgICAgIGh1ZE5pdHJvTGFiZWwudGV4dENvbnRlbnQgPSBpc0JsdWUgPyAnU1VQRVIgTklUUk8nIDogaXNSZWQgPyAnTklUUk8gQVRJVk8nIDogJ05JVFJPJztcblxuICAgICAgLy8gV2FudGVkIGJhciAodG9wLWxlZnQpXG4gICAgICBodWRXYW50ZWRGaWxsLnN0eWxlLndpZHRoID0gYCR7c25hcC53YW50ZWR9JWA7XG4gICAgICBodWRXYW50ZWRDYXJkLmNsYXNzTGlzdC50b2dnbGUoJ2NoYXNpbmcnLCBzbmFwLnBvbGljZUFjdGl2ZSk7XG4gICAgICBmb3IgKGxldCBpID0gMDsgaSA8IGh1ZFdhbnRlZFN0YXJzLmxlbmd0aDsgaSsrKSB7XG4gICAgICAgIGh1ZFdhbnRlZFN0YXJzW2ldLmNsYXNzTGlzdC50b2dnbGUoJ2xpdCcsIGkgPCBzbmFwLndhbnRlZExldmVsKTtcbiAgICAgIH1cblxuICAgICAgLy8gS2VlcCB0b3VjaC1vbiBzeW5jZWQgaWYgcG9pbnRlciBiZWNvbWVzIHRvdWNoIG1pZC1yYWNlXG4gICAgICBjb25zdCBzaG93VG91Y2ggPSBzbmFwLnNjcmVlbiA9PT0gJ3BsYXlpbmcnICYmIGdhbWUuaW5wdXQuaXNDb2Fyc2VQb2ludGVyKCk7XG4gICAgICB0b3VjaENvbnRyb2xzLmNsYXNzTGlzdC50b2dnbGUoJ2FjdGl2ZScsIHNob3dUb3VjaCk7XG4gICAgICBodWQuY2xhc3NMaXN0LnRvZ2dsZSgndG91Y2gtb24nLCBzaG93VG91Y2gpO1xuXG4gICAgICBhaXJIaW50LmNsYXNzTGlzdC50b2dnbGUoJ3Nob3cnLCBzbmFwLmFpcmJvcm5lICYmICFnYW1lLmlucHV0LmlzQ29hcnNlUG9pbnRlcigpKTtcblxuICAgICAgaWYgKHdpbmRvdy5nYW1lKSB7XG4gICAgICAgIHdpbmRvdy5nYW1lLnN0YXRlID0gc25hcDtcbiAgICAgIH1cbiAgICB9LFxuICAgIG9uQ2FsbG91dDogKHRleHQ6IHN0cmluZywgc3R5bGU6ICdjeWFuJyB8ICdnb2xkJyB8ICd3YXJuJyA9ICdjeWFuJykgPT4ge1xuICAgICAgY2FsbG91dEJhbm5lci50ZXh0Q29udGVudCA9IHRleHQ7XG4gICAgICBjYWxsb3V0QmFubmVyLmNsYXNzTGlzdC5yZW1vdmUoJ3dhcm4nLCAnZ29sZCcpO1xuICAgICAgaWYgKHN0eWxlID09PSAnd2FybicpIGNhbGxvdXRCYW5uZXIuY2xhc3NMaXN0LmFkZCgnd2FybicpO1xuICAgICAgaWYgKHN0eWxlID09PSAnZ29sZCcpIGNhbGxvdXRCYW5uZXIuY2xhc3NMaXN0LmFkZCgnZ29sZCcpO1xuICAgICAgY2FsbG91dEJhbm5lci5jbGFzc0xpc3QuYWRkKCdzaG93Jyk7XG4gICAgICB3aW5kb3cuY2xlYXJUaW1lb3V0KGNhbGxvdXRUaW1lcik7XG4gICAgICBjYWxsb3V0VGltZXIgPSB3aW5kb3cuc2V0VGltZW91dCgoKSA9PiB7XG4gICAgICAgIGNhbGxvdXRCYW5uZXIuY2xhc3NMaXN0LnJlbW92ZSgnc2hvdycpO1xuICAgICAgfSwgMTQ1MCk7XG4gICAgfSxcbiAgICBvbkNyYXNoRmxhc2g6ICgpID0+IHtcbiAgICAgIGZ4VmlnbmV0dGUuc3R5bGUub3BhY2l0eSA9ICcxJztcbiAgICAgIHdpbmRvdy5zZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgICAgZnhWaWduZXR0ZS5zdHlsZS5vcGFjaXR5ID0gJzAnO1xuICAgICAgfSwgMjgwKTtcbiAgICB9LFxuICAgIG9uTXVzaWNDaGFuZ2U6IChnZW5yZTogTXVzaWNHZW5yZSkgPT4ge1xuICAgICAgdXBkYXRlR2VucmVCdXR0b25zKGdlbnJlKTtcbiAgICB9LFxuICAgIG9uQ2FtZXJhQ2hhbmdlOiAobW9kZTogQ2FtZXJhTW9kZSkgPT4ge1xuICAgICAgdXBkYXRlQ2FtZXJhTGFiZWwobW9kZSk7XG4gICAgfSxcbiAgICBvbkNvdW50ZG93bjogKGxhYmVsOiBzdHJpbmcgfCBudWxsLCBpc0dvPzogYm9vbGVhbikgPT4ge1xuICAgICAgaWYgKCFsYWJlbCkge1xuICAgICAgICBjb3VudGRvd25PdmVybGF5LmNsYXNzTGlzdC5yZW1vdmUoJ3Nob3cnLCAnZ28nKTtcbiAgICAgICAgcmV0dXJuO1xuICAgICAgfVxuICAgICAgY291bnRkb3duTnVtLnRleHRDb250ZW50ID0gbGFiZWw7XG4gICAgICBjb3VudGRvd25PdmVybGF5LmNsYXNzTGlzdC50b2dnbGUoJ2dvJywgQm9vbGVhbihpc0dvKSk7XG4gICAgICBjb3VudGRvd25PdmVybGF5LmNsYXNzTGlzdC5hZGQoJ3Nob3cnKTtcbiAgICB9LFxuICB9KTtcblxuICAvLyBSZW5kZXIgUmlkZXIgJiBCaWtlIHNlbGVjdGlvbiBjYXJkcyB3aXRoIHN1YnRsZSBwZXJzb25hbGl0eSBpY29uc1xuICBjb25zdCByZW5kZXJHYXJhZ2VDYXJkcyA9ICgpID0+IHtcbiAgICByaWRlckxpc3RFbC5pbm5lckhUTUwgPSAnJztcbiAgICBmb3IgKGNvbnN0IHIgb2YgcGxheWFibGVDaGFyYWN0ZXJzKSB7XG4gICAgICBjb25zdCBidG4gPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdidXR0b24nKTtcbiAgICAgIGJ0bi50eXBlID0gJ2J1dHRvbic7XG4gICAgICBidG4uY2xhc3NOYW1lID0gYGNob2ljZS1idG4ke3IuaWQgPT09IHNlbGVjdGVkUmlkZXIgPyAnIHNlbGVjdGVkJyA6ICcnfWA7XG4gICAgICBidG4uZGF0YXNldC5yaWRlciA9IHIuaWQ7XG4gICAgICBidG4uaW5uZXJIVE1MID0gYFxuICAgICAgICA8c3BhbiBjbGFzcz1cImNob2ljZS1hdmF0YXJcIiBzdHlsZT1cImJhY2tncm91bmQ6cmdiYSgyNTUsMjU1LDI1NSwwLjA4KVwiPlxuICAgICAgICAgIDxpbWcgY2xhc3M9XCJjaG9pY2UtaWNvblwiIHNyYz1cIiR7ci5pY29uVXJsID8/ICcnfVwiIGFsdD1cIiR7ci5uYW1lfVwiIGRlY29kaW5nPVwiYXN5bmNcIj5cbiAgICAgICAgPC9zcGFuPlxuICAgICAgICA8c3BhbiBjbGFzcz1cImNob2ljZS1tZXRhXCI+XG4gICAgICAgICAgPHNwYW4gY2xhc3M9XCJjaG9pY2UtbmFtZVwiPiR7ci5uYW1lfTwvc3Bhbj5cbiAgICAgICAgICA8c3BhbiBjbGFzcz1cImNob2ljZS1zdWJcIj4ke3IudGFnbGluZX08L3NwYW4+XG4gICAgICAgIDwvc3Bhbj5cbiAgICAgIGA7XG4gICAgICBidG4uYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICAgIHNlbGVjdGVkUmlkZXIgPSByLmlkIGFzIFJpZGVySWQ7XG4gICAgICAgIGdhbWUuc2V0UmlkZXIoci5pZCBhcyBSaWRlcklkKTtcbiAgICAgICAgcmlkZXJMaXN0RWwucXVlcnlTZWxlY3RvckFsbCgnLmNob2ljZS1idG4nKS5mb3JFYWNoKChlbCkgPT4ge1xuICAgICAgICAgIGVsLmNsYXNzTGlzdC50b2dnbGUoJ3NlbGVjdGVkJywgKGVsIGFzIEhUTUxFbGVtZW50KS5kYXRhc2V0LnJpZGVyID09PSByLmlkKTtcbiAgICAgICAgfSk7XG4gICAgICAgIHVwZGF0ZVN0YXRzRGlzcGxheSgpO1xuICAgICAgfSk7XG4gICAgICByaWRlckxpc3RFbC5hcHBlbmRDaGlsZChidG4pO1xuICAgIH1cblxuICAgIGJpa2VMaXN0RWwuaW5uZXJIVE1MID0gJyc7XG4gICAgZm9yIChjb25zdCBiIG9mIEJJS0VTKSB7XG4gICAgICBjb25zdCBidG4gPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdidXR0b24nKTtcbiAgICAgIGJ0bi50eXBlID0gJ2J1dHRvbic7XG4gICAgICBidG4uY2xhc3NOYW1lID0gYGNob2ljZS1idG4ke2IuaWQgPT09IHNlbGVjdGVkQmlrZSA/ICcgc2VsZWN0ZWQnIDogJyd9YDtcbiAgICAgIGJ0bi5kYXRhc2V0LmJpa2UgPSBiLmlkO1xuICAgICAgYnRuLmlubmVySFRNTCA9IGBcbiAgICAgICAgPHNwYW4gY2xhc3M9XCJjaG9pY2UtYXZhdGFyXCIgc3R5bGU9XCJiYWNrZ3JvdW5kOnJnYmEoMjU1LDI1NSwyNTUsMC4wOClcIj5cbiAgICAgICAgICA8aW1nIGNsYXNzPVwiY2hvaWNlLWljb25cIiBzcmM9XCIke2IuaWNvblVybH1cIiBhbHQ9XCIke2IubmFtZX1cIiBkZWNvZGluZz1cImFzeW5jXCI+XG4gICAgICAgIDwvc3Bhbj5cbiAgICAgICAgPHNwYW4gY2xhc3M9XCJjaG9pY2UtbWV0YVwiPlxuICAgICAgICAgIDxzcGFuIGNsYXNzPVwiY2hvaWNlLW5hbWVcIj4ke2IubmFtZX08L3NwYW4+XG4gICAgICAgICAgPHNwYW4gY2xhc3M9XCJjaG9pY2Utc3ViXCI+JHtiLnN1YnRpdGxlfTwvc3Bhbj5cbiAgICAgICAgPC9zcGFuPlxuICAgICAgYDtcbiAgICAgIGJ0bi5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHtcbiAgICAgICAgc2VsZWN0ZWRCaWtlID0gYi5pZDtcbiAgICAgICAgZ2FtZS5zZXRCaWtlKGIuaWQpO1xuICAgICAgICBiaWtlTGlzdEVsLnF1ZXJ5U2VsZWN0b3JBbGwoJy5jaG9pY2UtYnRuJykuZm9yRWFjaCgoZWwpID0+IHtcbiAgICAgICAgICBlbC5jbGFzc0xpc3QudG9nZ2xlKCdzZWxlY3RlZCcsIChlbCBhcyBIVE1MRWxlbWVudCkuZGF0YXNldC5iaWtlID09PSBiLmlkKTtcbiAgICAgICAgfSk7XG4gICAgICAgIHVwZGF0ZVN0YXRzRGlzcGxheSgpO1xuICAgICAgfSk7XG4gICAgICBiaWtlTGlzdEVsLmFwcGVuZENoaWxkKGJ0bik7XG4gICAgfVxuICAgIHVwZGF0ZVN0YXRzRGlzcGxheSgpO1xuICB9O1xuXG4gIHJlbmRlckdhcmFnZUNhcmRzKCk7XG4gIHVwZGF0ZU1vYmlsZUNvbnRyb2xCdXR0b25zKHNlbGVjdGVkTW9iaWxlTW9kZSk7XG4gIGdhbWUuc2V0TW9iaWxlQ29udHJvbE1vZGUoc2VsZWN0ZWRNb2JpbGVNb2RlKTtcbiAgdXBkYXRlQ2FtZXJhTGFiZWwoZ2FtZS5nZXRTbmFwc2hvdCgpLmNhbWVyYU1vZGUpO1xuXG4gIC8vIEV4cG9zZSB0eXBlZCB3aW5kb3cuZ2FtZSBoYW5kbGUgZm9yIGRldGVybWluaXN0aWMgcGxheXRlc3RpbmdcbiAgd2luZG93LmdhbWUgPSB7XG4gICAgc3RhdGU6IGdhbWUuZ2V0U25hcHNob3QoKSxcbiAgICBzaW06IChzZWNvbmRzOiBudW1iZXIpID0+IGdhbWUuc2ltKHNlY29uZHMpLFxuICAgIHBhdXNlOiAoKSA9PiBnYW1lLnBhdXNlKCksXG4gICAgcmVzdW1lOiAoKSA9PiBnYW1lLnJlc3VtZSgpLFxuICAgIHN0YXJ0UmFjZTogKCkgPT4gZ2FtZS5zdGFydFJhY2UoKSxcbiAgICBzZXRNdXNpY0dlbnJlOiAoZzogTXVzaWNHZW5yZSkgPT4gZ2FtZS5zZXRNdXNpY0dlbnJlKGcpLFxuICAgIGN5Y2xlQ2FtZXJhOiAoKSA9PiBnYW1lLmN5Y2xlQ2FtZXJhKCksXG4gICAgc2V0Q2FtZXJhTW9kZTogKG06IENhbWVyYU1vZGUpID0+IGdhbWUuc2V0Q2FtZXJhTW9kZShtKSxcbiAgICBzZXRNb2JpbGVDb250cm9sTW9kZTogKG06IE1vYmlsZUNvbnRyb2xNb2RlKSA9PiB7XG4gICAgICB1cGRhdGVNb2JpbGVDb250cm9sQnV0dG9ucyhtKTtcbiAgICAgIGdhbWUuc2V0TW9iaWxlQ29udHJvbE1vZGUobSk7XG4gICAgfSxcbiAgICBzZXRSaWRlcjogKGlkOiBSaWRlcklkKSA9PiB7XG4gICAgICBzZWxlY3RlZFJpZGVyID0gaWQ7XG4gICAgICBnYW1lLnNldFJpZGVyKGlkKTtcbiAgICAgIHJlbmRlckdhcmFnZUNhcmRzKCk7XG4gICAgfSxcbiAgICBzZXRCaWtlOiAoaWQ6IEJpa2VJZCkgPT4ge1xuICAgICAgc2VsZWN0ZWRCaWtlID0gaWQ7XG4gICAgICBnYW1lLnNldEJpa2UoaWQpO1xuICAgICAgcmVuZGVyR2FyYWdlQ2FyZHMoKTtcbiAgICB9LFxuICB9O1xuXG4gIC8vIFdpcmUgVUkgQnV0dG9uc1xuICBidG5TdGFydC5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcbiAgICBpZiAoYnRuU3RhcnQuZGlzYWJsZWQpIHJldHVybjtcbiAgICBpZiAoc2VsZWN0ZWRNb2JpbGVNb2RlID09PSAnZ2lyb3Njb3BpbycpIHtcbiAgICAgIGF3YWl0IGdhbWUuaW5wdXQucmVxdWVzdEd5cm9QZXJtaXNzaW9uKCk7XG4gICAgfVxuICAgIGdhbWUuc3RhcnRSYWNlKCk7XG4gIH0pO1xuXG4gIGJ0blJlc3VtZS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IGdhbWUucmVzdW1lKCkpO1xuICBidG5QYXVzZVJlc3RhcnQuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiBnYW1lLnN0YXJ0UmFjZSgpKTtcbiAgYnRuUmVzdGFydC5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IGdhbWUuc3RhcnRSYWNlKCkpO1xuICBidG5QYXVzZS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHtcbiAgICBpZiAoZ2FtZS5nZXRTbmFwc2hvdCgpLnNjcmVlbiA9PT0gJ3BsYXlpbmcnKSBnYW1lLnBhdXNlKCk7XG4gICAgZWxzZSBpZiAoZ2FtZS5nZXRTbmFwc2hvdCgpLnNjcmVlbiA9PT0gJ3BhdXNlZCcpIGdhbWUucmVzdW1lKCk7XG4gIH0pO1xuXG4gIGJ0bkNhbWVyYUN5Y2xlLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgIGdhbWUuY3ljbGVDYW1lcmEoKTtcbiAgfSk7XG5cbiAgYnRuTXVzaWNDeWNsZS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHtcbiAgICBnYW1lLmF1ZGlvLnVubG9jaygpO1xuICAgIGNvbnN0IGcgPSBnYW1lLmF1ZGlvLmN5Y2xlR2VucmUoKTtcbiAgICB1cGRhdGVHZW5yZUJ1dHRvbnMoZyk7XG4gIH0pO1xuXG4gIGJ0bk11dGUuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgZ2FtZS5hdWRpby51bmxvY2soKTtcbiAgICBjb25zdCBtdXRlZCA9IGdhbWUuYXVkaW8udG9nZ2xlTXV0ZSgpO1xuICAgIGJ0bk11dGUudGV4dENvbnRlbnQgPSBtdXRlZCA/ICdNVURPJyA6ICdTT00nO1xuICB9KTtcblxuICBkb2N1bWVudC5xdWVyeVNlbGVjdG9yQWxsPEhUTUxCdXR0b25FbGVtZW50PignLmdlbnJlLWJ0bicpLmZvckVhY2goKGJ0bikgPT4ge1xuICAgIGJ0bi5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHtcbiAgICAgIGdhbWUuYXVkaW8udW5sb2NrKCk7XG4gICAgICBjb25zdCBnID0gKGJ0bi5kYXRhc2V0LmdlbnJlIGFzIE11c2ljR2VucmUpIHx8ICdlbGV0cm9uaWNhJztcbiAgICAgIGdhbWUuc2V0TXVzaWNHZW5yZShnKTtcbiAgICB9KTtcbiAgfSk7XG5cbiAgZG9jdW1lbnQucXVlcnlTZWxlY3RvckFsbDxIVE1MQnV0dG9uRWxlbWVudD4oJy5jdHJsLWJ0bicpLmZvckVhY2goKGJ0bikgPT4ge1xuICAgIGJ0bi5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcbiAgICAgIGNvbnN0IG0gPSAoYnRuLmRhdGFzZXQuY3RybCBhcyBNb2JpbGVDb250cm9sTW9kZSkgfHwgJ2JvdG9lcyc7XG4gICAgICBpZiAobSA9PT0gJ2dpcm9zY29waW8nKSB7XG4gICAgICAgIGF3YWl0IGdhbWUuaW5wdXQucmVxdWVzdEd5cm9QZXJtaXNzaW9uKCk7XG4gICAgICB9XG4gICAgICB1cGRhdGVNb2JpbGVDb250cm9sQnV0dG9ucyhtKTtcbiAgICAgIGdhbWUuc2V0TW9iaWxlQ29udHJvbE1vZGUobSk7XG4gICAgfSk7XG4gIH0pO1xuXG4gIGF3YWl0IGdhbWUuaW5pdCgpO1xufVxuXG5ib290c3RyYXAoKS5jYXRjaCgoZXJyKSA9PiB7XG4gIGNvbnNvbGUuZXJyb3IoJ0Vycm8gYW8gaW5pY2lhciBBc2ZhbHRvIFF1ZW50ZTogTW90byBGdWdhOicsIGVycik7XG59KTtcbiJdLAogICJtYXBwaW5ncyI6ICI7QUFBQSxZQUFZQSxZQUFXO0FBQ3ZCLFNBQVMsa0JBQWtCO0FBQzNCLFNBQVMsc0JBQXNCO0FBQy9CLFNBQVMsa0JBQWtCO0FBQzNCLFNBQVMsdUJBQXVCO0FBQ2hDLFNBQVMsa0JBQWtCOzs7QUNMM0IsWUFBWSxXQUFXO0FBR2hCLElBQU0sa0JBQWtCO0FBQ3hCLElBQU0sb0JBQW9CO0FBQzFCLElBQU0saUJBQWlCO0FBQ3ZCLElBQU0sc0JBQXNCLGtCQUFrQixxQkFBcUI7QUFDbkUsSUFBTSxpQkFBaUI7QUFDdkIsSUFBTSxtQkFBbUI7QUFDekIsSUFBTSxxQkFBcUI7QUFFM0IsSUFBTSxjQUFOLE1BQWtCO0FBQUEsRUFDUDtBQUFBLEVBQ0E7QUFBQSxFQUNBLFFBQW1CLENBQUM7QUFBQSxFQUNwQixhQUFhLElBQVUsWUFBTTtBQUFBLEVBRTVCLGVBQWU7QUFBQSxFQUNmLFVBQXlCLENBQUM7QUFBQSxFQUNuQyxZQUErQjtBQUFBLEVBQy9CLFdBQXdDO0FBQUEsRUFDL0IsYUFBb0QsQ0FBQztBQUFBLEVBQzlELGlCQUErQyxDQUFDO0FBQUEsRUFFeEQsY0FBYztBQUlaLFVBQU0sTUFBTTtBQUFBLE1BQ1YsSUFBVSxjQUFRLEdBQUcsS0FBSyxDQUFDO0FBQUEsTUFDM0IsSUFBVSxjQUFRLEdBQUcsS0FBSyxHQUFHO0FBQUEsTUFDN0IsSUFBVSxjQUFRLElBQUksS0FBSyxHQUFHO0FBQUEsTUFDOUIsSUFBVSxjQUFRLEtBQUssS0FBSyxHQUFHO0FBQUEsTUFDL0IsSUFBVSxjQUFRLEtBQUssS0FBSyxHQUFHO0FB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LENBQUM7QUFFRCxVQUFRLGlCQUFpQixTQUFTLE1BQU07QUFDdEMsU0FBSyxNQUFNLE9BQU87QUFDbEIsVUFBTSxRQUFRLEtBQUssTUFBTSxXQUFXO0FBQ3BDLFlBQVEsY0FBYyxRQUFRLFNBQVM7QUFBQSxFQUN6QyxDQUFDO0FBRUQsV0FBUyxpQkFBb0MsWUFBWSxFQUFFLFFBQVEsQ0FBQyxRQUFRO0FBQzFFLFFBQUksaUJBQWlCLFNBQVMsTUFBTTtBQUNsQyxXQUFLLE1BQU0sT0FBTztBQUNsQixZQUFNLElBQUssSUFBSSxRQUFRLFNBQXdCO0FBQy9DLFdBQUssY0FBYyxDQUFDO0FBQUEsSUFDdEIsQ0FBQztBQUFBLEVBQ0gsQ0FBQztBQUVELFdBQVMsaUJBQW9DLFdBQVcsRUFBRSxRQUFRLENBQUMsUUFBUTtBQUN6RSxRQUFJLGlCQUFpQixTQUFTLFlBQVk7QUFDeEMsWUFBTSxJQUFLLElBQUksUUFBUSxRQUE4QjtBQUNyRCxVQUFJLE1BQU0sY0FBYztBQUN0QixjQUFNLEtBQUssTUFBTSxzQkFBc0I7QUFBQSxNQUN6QztBQUNBLGlDQUEyQixDQUFDO0FBQzVCLFdBQUsscUJBQXFCLENBQUM7QUFBQSxJQUM3QixDQUFDO0FBQUEsRUFDSCxDQUFDO0FBRUQsUUFBTSxLQUFLLEtBQUs7QUFDbEI7QUFFQSxVQUFVLEVBQUUsTUFBTSxDQUFDLFFBQVE7QUFDekIsVUFBUSxNQUFNLDhDQUE4QyxHQUFHO0FBQ2pFLENBQUM7IiwKICAibmFtZXMiOiBbIlRIUkVFIiwgIlRIUkVFIiwgInRhcmdldExlYW4iLCAibWF4TGF0IiwgInNjcmVlbiJdCn0K
