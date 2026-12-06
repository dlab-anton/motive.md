// ============================================================================
// Exoplanet.md — Panel A: Cinema-Grade WebGL2 3D Astrogation & Star Map Engine
// Renders 3 true 3D interactive WebGL2 spatial modes + unified Cosmos backdrop:
//   [ALL-SKY]   3D Celestial Glass Globe with volumetric Milky Way dust band,
//               1,800+ B-V spectral HDR stars, 3D constellations, TESS 4-camera
//               spherical footprint, and great-circle SLERP slew arcs
//   [SOLAR 3D]  3D Earth-centered interstellar neighborhood with translucent
//               Fresnel-lit 90 LY Human Radio Bubble sphere, galactic plane
//               radar sweep, vertical drop-stalks, and glowing sightline beam
//   [MILKY WAY] 14,000-star true 3D tilted barred spiral galaxy with H-II
//               nebular knots, LMC/SMC 3D satellites, and emerald TESS bubble
//   [COSMOS]    Velvety deep-space backdrop paired with crisp 2D log ladder
// ============================================================================

import { clamp } from './constants.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// J2000 Equatorial -> Galactic rotation matrix rows (for GPU shader & CPU)
const A_NGP = 192.85948 * DEG2RAD;
const D_NGP = 27.12825 * DEG2RAD;
const L_NCP = 122.93192 * DEG2RAD;

export function raDecToUnit3(raDeg, decDeg) {
  const r = raDeg * DEG2RAD;
  const d = decDeg * DEG2RAD;
  const cd = Math.cos(d);
  // Y = celestial north (+Dec), X/Z = equatorial plane
  return [cd * Math.cos(r), Math.sin(d), cd * Math.sin(r)];
}

export function eqVecToGalacticVec(eq) {
  // Convert equatorial unit vec (x=cosD*cosR, y=sinD, z=cosD*sinR) to galactic unit vec
  const ra = Math.atan2(eq[2], eq[0]);
  const dec = Math.asin(clamp(eq[1], -1, 1));
  const sinB = Math.sin(dec) * Math.sin(D_NGP) + Math.cos(dec) * Math.cos(D_NGP) * Math.cos(ra - A_NGP);
  const b = Math.asin(clamp(sinB, -1, 1));
  const y = Math.cos(dec) * Math.sin(ra - A_NGP);
  const x = Math.sin(dec) * Math.cos(D_NGP) - Math.cos(dec) * Math.sin(D_NGP) * Math.cos(ra - A_NGP);
  const l = L_NCP - Math.atan2(y, x);
  const cb = Math.cos(b);
  return [cb * Math.cos(l), Math.sin(b), cb * Math.sin(l)];
}

// ---------- SHADER 1: Full-screen Volumetric 3D Stage & Analytic Spheres/Planes ----------
const BG_VERT = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](vec2(-1.0,-1.0), vec2(1.0,-1.0), vec2(-1.0,1.0), vec2(1.0,1.0));
out vec2 vUv;
void main() {
  vUv = POS[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}
`;

const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform vec2 uRes;
uniform float uTime;
uniform int uMode;          // 0=allsky, 1=local3d, 2=galaxy, 3=cosmos
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uFocal;

// Mode-specific parameters
uniform vec2 uTessPointing; // (raRad, decRad) for TESS 4-camera strip on sphere
uniform float uHasTarget;
uniform float uRadioNormR;  // 90 LY / maxLy for Solar 3D Fresnel bubble
uniform float uMaxLy;
uniform float uGalaxyZoom;
uniform vec3 uSolGalPos;    // Sol position in galaxy coords

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.06 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return v;
}

vec2 hitSphere(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float h = b * b - (dot(oc, oc) - r * r);
  if (h < 0.0) return vec2(-1.0);
  float s = sqrt(h);
  return vec2(-b - s, -b + s);
}

// Convert equatorial direction (y=+Dec, x=cosD*cosR, z=cosD*sinR) to Galactic (lat b, lon l)
vec2 eqDirToGalLB(vec3 dir) {
  // Exact J2000 NGP unit vector in our equatorial basis (x=cosD*cosR, y=sinD, z=cosD*sinR)
  // RA_NGP = 192.85948 deg, Dec_NGP = 27.12825 deg
  const vec3 NGP = vec3(-0.867666, 0.455984, -0.198076);
  // Galactic Center (Sgr A*, RA=266.405, Dec=-28.936)
  const vec3 GC  = vec3(-0.054876, -0.483835, -0.873437);
  vec3 GY = normalize(cross(NGP, GC));
  float sinB = clamp(dot(dir, NGP), -1.0, 1.0);
  float b = asin(sinB);
  float l = atan(dot(dir, GY), dot(dir, GC));
  return vec2(l, b);
}

vec3 sampleCelestialSky(vec3 dir, float isBack) {
  vec2 lb = eqDirToGalLB(dir);
  float l = lb.x;
  float b = lb.y;

  // Milky Way band with central bulge at l=0, b=0 and dark dust rift
  float band = exp(-abs(b) * 5.8);
  float bulge = exp(-(l * l * 1.45 + b * b * 7.5));
  float n1 = fbm3(dir * 5.2 + vec3(1.4, 2.8, 0.7));
  float n2 = fbm3(dir * 11.5 + vec3(4.1, 0.9, 6.2));
  float rift = smoothstep(0.36, 0.68, n2) * exp(-abs(b) * 14.0);

  vec3 mwCool = vec3(0.065, 0.125, 0.245);
  vec3 mwWarm = vec3(0.34, 0.21, 0.10);
  vec3 mwCol = mix(mwCool, mwWarm, clamp(bulge * 1.25 + n1 * 0.25, 0.0, 1.0));
  vec3 col = mwCol * (band * (0.45 + 0.95 * n1) * (1.0 - 0.58 * rift) + bulge * 0.85);

  // Equatorial RA / Dec graticules on the sphere
  float dec = asin(clamp(dir.y, -1.0, 1.0));
  float ra = atan(dir.z, dir.x);
  float decDeg = dec * 57.29578;
  float raDeg = mod(ra * 57.29578 + 360.0, 360.0);

  float decGrid = abs(fract(decDeg / 30.0 + 0.5) - 0.5) * 30.0;
  float raGrid = abs(fract(raDeg / 45.0 + 0.5) - 0.5) * 45.0 * max(0.22, cos(dec));
  float gLine = max(smoothstep(0.55, 0.14, decGrid), smoothstep(0.65, 0.16, raGrid));
  float eqLine = smoothstep(0.65, 0.15, abs(decDeg));
  col += vec3(0.11, 0.22, 0.36) * gLine * (isBack > 0.5 ? 0.18 : 0.42);
  col += vec3(0.18, 0.36, 0.54) * eqLine * (isBack > 0.5 ? 0.16 : 0.38);

  // Ecliptic plane golden arc (tilt 23.439 deg around X axis)
  const vec3 ECLIP_N = vec3(0.0, 0.91748, -0.39778);
  float eclDist = abs(dot(dir, ECLIP_N));
  float eclLine = smoothstep(0.011, 0.002, eclDist);
  col += vec3(0.95, 0.68, 0.16) * eclLine * (isBack > 0.5 ? 0.14 : 0.44);

  // TESS 4-Camera Spherical Sector Footprint Strip (true 24° constant angular width x 96° along meridian)
  if (uHasTarget > 0.5) {
    float tRa = uTessPointing.x;
    float tDec = uTessPointing.y;
    vec3 stripN = vec3(-sin(tRa), 0.0, cos(tRa));
    vec3 stripFwd = vec3(cos(tRa), 0.0, sin(tRa));
    float crossTrack = abs(dot(dir, stripN));
    float along = atan(dot(dir, stripFwd), tDec < 0.0 ? -dir.y : dir.y);
    float halfW = 0.208; // sin(12 deg) = exact 24 deg total FOV width
    float alongMin = 0.05;
    float alongMax = 1.50;
    if (crossTrack <= halfW && along >= alongMin && along <= alongMax) {
      float edgeX = smoothstep(halfW - 0.015, halfW, crossTrack);
      float camStep = fract((along - alongMin) / (alongMax - alongMin) * 4.0);
      float edgeY = max(smoothstep(0.035, 0.0, camStep), smoothstep(0.965, 1.0, camStep));
      float border = max(edgeX, edgeY);
      float alpha = isBack > 0.5 ? 0.22 : 1.0;
      col += vec3(0.08, 0.68, 0.96) * (0.075 + 0.40 * border) * alpha;
    }
  }

  return col;
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 px = (vUv - 0.5) * uRes;
  vec3 rd = normalize(uCamFwd * uFocal + uCamRight * px.x + uCamUp * px.y);

  // Deep velvety obsidian cosmic void with ultra-subtle radial lift
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 col = vec3(0.016, 0.023, 0.037) * (1.0 - 0.35 * dot(ndc, ndc));

  if (uMode == 0) {
    // ===== MODE 0: 3D CELESTIAL GLASS GLOBE =====
    // Ambient deep space background stars outside globe
    float bgDust = fbm3(rd * 3.8 + vec3(2.1, 1.3, 4.7));
    col += vec3(0.014, 0.026, 0.050) * bgDust * 0.65;

    vec2 h = hitSphere(uCamPos, rd, vec3(0.0), 1.0);
    if (h.y > 0.0) {
      // Back hemisphere of translucent glass celestial sphere
      vec3 pBack = normalize(uCamPos + rd * h.y);
      vec3 backCol = sampleCelestialSky(pBack, 1.0) * 0.42;

      // Front hemisphere of translucent glass celestial sphere
      vec3 pFront = normalize(uCamPos + rd * max(h.x, 0.0));
      vec3 frontCol = sampleCelestialSky(pFront, 0.0);

      // Subtle holographic glass Fresnel edge highlight
      float ndv = abs(dot(pFront, -rd));
      float fres = pow(1.0 - clamp(ndv, 0.0, 1.0), 3.6);
      vec3 glassRim = vec3(0.16, 0.58, 0.92) * fres * 0.34;
      vec3 interiorTint = vec3(0.015, 0.025, 0.046) * (0.78 + 0.22 * ndv);

      col = interiorTint + backCol + frontCol + glassRim;
    } else {
      // Subtle atmospheric aura hugging outside the celestial sphere silhouette
      float dRay = length(cross(uCamPos, rd));
      float aura = exp(-max(0.0, dRay - 1.0) * 14.0) * 0.16;
      col += vec3(0.12, 0.45, 0.85) * aura;
    }
  } else if (uMode == 1) {
    // ===== MODE 1: SOLAR 3D LOCAL NEIGHBORHOOD =====
    // Subtle background galactic nebula
    col += vec3(0.012, 0.024, 0.048) * fbm3(rd * 3.5 + vec3(0.5, 2.2, 1.7)) * 0.6;

    // 1. Intersect Galactic Z=0 plane (our Y=0 plane in camera coords!)
    if (abs(rd.y) > 0.001) {
      float tP = -uCamPos.y / rd.y;
      if (tP > 0.0 && tP < 18.0) {
        vec3 p = uCamPos + rd * tP;
        float r = length(p.xz);
        if (r < 1.25) {
          float fade = smoothstep(1.25, 0.96, r) * exp(-tP * 0.11);
          // Concentric distance rings
          float ringStep = (uMaxLy <= 60.0) ? (25.0 / uMaxLy) : (uMaxLy <= 150.0 ? (50.0 / uMaxLy) : (100.0 / uMaxLy));
          float ringFrac = abs(fract(r / ringStep + 0.5) - 0.5) * ringStep;
          float ringLine = smoothstep(0.012, 0.003, ringFrac) * smoothstep(0.06, 0.12, r);

          // Cardinal axes
          float axisLine = max(smoothstep(0.009, 0.002, abs(p.x)), smoothstep(0.009, 0.002, abs(p.z))) * 0.55;

          // Subtle rotating astrogation radar sweep wedge
          float ang = atan(p.z, p.x);
          float sweep = mod(uTime * 0.65, 6.2831853) - 3.14159265;
          float dAng = mod(sweep - ang + 6.2831853, 6.2831853);
          float wedge = smoothstep(0.55, 0.0, dAng) * smoothstep(1.02, 0.95, r) * 0.12;
          float sweepEdge = smoothstep(0.025, 0.0, dAng) * smoothstep(1.02, 0.95, r) * 0.35;

          // Outer boundary ring at r = 1.0
          float outerR = smoothstep(0.014, 0.003, abs(r - 1.0));

          // 90 LY radio equator ring on Z=0 plane
          float radioEq = smoothstep(0.010, 0.0025, abs(r - uRadioNormR)) * step(uRadioNormR, 1.18);

          vec3 planeCol = vec3(0.04, 0.10, 0.18) * 0.20 * smoothstep(1.05, 0.0, r)
                        + vec3(0.14, 0.34, 0.54) * (ringLine * 0.48 + axisLine * 0.28 + outerR * 0.60)
                        + vec3(0.05, 0.72, 0.98) * (wedge + sweepEdge)
                        + vec3(1.0, 0.68, 0.12) * radioEq * 0.62;
          col += planeCol * fade;
        }
      }
    }

    // 2. Translucent 3D Fresnel-lit 90 LY Human Radio Bubble Sphere!
    if (uRadioNormR > 0.04 && uRadioNormR < 1.35) {
      vec2 hr = hitSphere(uCamPos, rd, vec3(0.0), uRadioNormR);
      if (hr.y > 0.0) {
        vec3 nFront = normalize(uCamPos + rd * max(hr.x, 0.0));
        float ndv = abs(dot(nFront, -rd));
        float fres = pow(1.0 - clamp(ndv, 0.0, 1.0), 3.2);
        // Subtle equatorial pulse band on the expanding radio shell
        float latBand = smoothstep(0.028, 0.005, abs(nFront.y));
        float wave = 0.88 + 0.12 * sin(uTime * 2.2 - abs(nFront.y) * 8.0);
        vec3 bubbleCol = vec3(1.0, 0.66, 0.14) * (fres * 0.28 + 0.018 + latBand * 0.16) * wave;
        col += bubbleCol;
      }
    }
  } else if (uMode == 2) {
    // ===== MODE 2: 3D TILTED BARRED SPIRAL MILKY WAY =====
    col += vec3(0.012, 0.018, 0.038) * fbm3(rd * 3.0 + vec3(3.1, 0.7, 1.9)) * 0.45;

    // Intersect Y=0 galactic disk plane for volumetric nebular spiral glow & central bar
    if (abs(rd.y) > 0.001) {
      float tG = -uCamPos.y / rd.y;
      if (tG > 0.0 && tG < 24.0) {
        vec3 p = uCamPos + rd * tG;
        float r = length(p.xz);
        if (r < 1.35) {
          float ang = atan(p.z, p.x);
          // 4-arm logarithmic spiral density field
          float logR = log(max(r, 0.06) / 0.12) * 2.45;
          float armWave = 0.5 + 0.5 * cos(4.0 * (ang - logR));
          float arm2Wave = 0.5 + 0.5 * cos(2.0 * (ang - logR * 0.96 + 0.35));
          float arms = pow(mix(armWave, arm2Wave, 0.42), 2.1) * smoothstep(0.10, 0.28, r) * exp(-r * 2.05);

          // Central warm golden barred bulge (rotated -26 deg)
          float cb = cos(-0.45), sb = sin(-0.45);
          vec2 bp = vec2(p.x * cb - p.z * sb, p.x * sb + p.z * cb);
          float bar = exp(-(bp.x * bp.x * 24.0 + bp.y * bp.y * 92.0));
          float core = exp(-r * r * 36.0);

          float neb = fbm3(vec3(p.xz * 4.2, 1.7));
          vec3 armCol = mix(vec3(0.14, 0.34, 0.72), vec3(0.55, 0.26, 0.62), smoothstep(0.52, 0.82, neb) * 0.42);
          vec3 coreCol = vec3(1.0, 0.76, 0.42);

          // Sol's 26,670 LY galactocentric orbit ring
          float solR = length(uSolGalPos.xz);
          float solOrbit = smoothstep(0.010, 0.002, abs(r - solR)) * 0.26;
          float rimRing = smoothstep(0.010, 0.002, abs(r - 1.0)) * 0.18;

          vec3 disk = armCol * arms * (0.55 + 0.85 * neb) * 0.72
                    + coreCol * (bar * 0.68 + core * 1.15)
                    + vec3(0.08, 0.68, 0.98) * solOrbit
                    + vec3(0.16, 0.30, 0.48) * rimRing;
          col += disk * smoothstep(1.35, 0.95, r);
        }
      }
    }

    // Translucent emerald 3D TESS Local Hunt Bubble at Sol's position
    float tessR = clamp(0.055 / max(0.6, pow(uGalaxyZoom, 0.35)), 0.022, 0.075);
    vec2 ht = hitSphere(uCamPos, rd, uSolGalPos, tessR);
    if (ht.y > 0.0) {
      vec3 nF = normalize((uCamPos + rd * max(ht.x, 0.0)) - uSolGalPos);
      float fres = pow(1.0 - clamp(abs(dot(nF, -rd)), 0.0, 1.0), 2.0);
      float pulse = 0.85 + 0.15 * sin(uTime * 3.2);
      col += vec3(0.08, 0.98, 0.62) * (0.28 + fres * 0.95) * pulse;
    }
  } else {
    // ===== MODE 3: COSMOS DEEP-SPACE BACKDROP =====
    float rad = length(ndc * vec2(uRes.x / max(uRes.y, 1.0), 1.0));
    col += vec3(0.01, 0.06, 0.11) * exp(-rad * 2.2) * 0.65;
    col += vec3(0.05, 0.02, 0.08) * exp(-abs(rad - 0.78) * 3.5) * 0.35;
  }

  col = aces(col * 1.05);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  outColor = vec4(col, 1.0);
}
`;

// ---------- SHADER 2: 3D HDR Additive Point-Sprite Stars (Gaussian PSF + Halo) ----------
const PTS_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor; // rgb + alpha
layout(location = 2) in float aSize; // base px size

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uFocal;
uniform float uDpr;
uniform float uDimBack; // 1.0 in allsky mode to dim back hemisphere

out vec4 vColor;
out float vCross;

void main() {
  vec3 rel = aPos - uCamPos;
  float z = dot(rel, uCamFwd);
  if (z <= 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec4(0.0);
    vCross = 0.0;
    return;
  }
  float x = dot(rel, uCamRight) * uFocal / z;
  float y = dot(rel, uCamUp) * uFocal / z;
  vec2 ndc = vec2(x / (uRes.x * 0.5), y / (uRes.y * 0.5));
  gl_Position = vec4(ndc, clamp(z / 40.0, 0.0, 0.999), 1.0);

  // Depth attenuation & back-hemisphere dimming for glass celestial sphere
  float perspScale = clamp(2.6 / max(z, 0.45), 0.45, 2.4);
  float backAtten = 1.0;
  if (uDimBack > 0.5) {
    float camDot = dot(normalize(aPos), normalize(uCamPos));
    backAtten = smoothstep(-0.35, 0.22, camDot) * 0.76 + 0.24;
  }

  float pxSize = clamp(aSize * uDpr * perspScale, 1.6 * uDpr, 28.0 * uDpr);
  gl_PointSize = pxSize;
  vColor = vec4(aColor.rgb, aColor.a * backAtten);
  vCross = smoothstep(5.5 * uDpr, 11.0 * uDpr, pxSize);
}
`;

const PTS_FRAG = `#version 300 es
precision highp float;
in vec4 vColor;
in float vCross;
out vec4 outColor;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);

  // Airy/Gaussian PSF: bright white-hot core + soft spectral halo
  float core = exp(-r2 * 14.0);
  float halo = exp(-r * 3.4) * 0.52 * (1.0 - r);
  float spike = (exp(-abs(uv.x) * 14.0) * exp(-abs(uv.y) * 2.6)
               + exp(-abs(uv.y) * 14.0) * exp(-abs(uv.x) * 2.6)) * vCross * 0.34;

  vec3 col = mix(vColor.rgb, vec3(1.0), core * 0.65);
  float intensity = (core * 1.15 + halo + spike) * vColor.a;
  outColor = vec4(col * intensity, intensity);
}
`;

// ---------- SHADER 3: 3D Anti-Aliased Vector Lines (Constellations, Drop-Stalks, Sightlines) ----------
const LINE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uFocal;
uniform float uDimBack;

out vec4 vColor;

void main() {
  vec3 rel = aPos - uCamPos;
  float z = max(dot(rel, uCamFwd), 0.08);
  float x = dot(rel, uCamRight) * uFocal / z;
  float y = dot(rel, uCamUp) * uFocal / z;
  vec2 ndc = vec2(x / (uRes.x * 0.5), y / (uRes.y * 0.5));
  gl_Position = vec4(ndc, clamp(z / 40.0, 0.0, 0.999), 1.0);

  float backAtten = 1.0;
  if (uDimBack > 0.5 && length(aPos) > 0.1) {
    float camDot = dot(normalize(aPos), normalize(uCamPos));
    backAtten = smoothstep(-0.30, 0.25, camDot) * 0.78 + 0.22;
  }
  vColor = vec4(aColor.rgb, aColor.a * backAtten);
}
`;

const LINE_FRAG = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() {
  outColor = vColor;
}
`;

function hexToRgb01(hex) {
  const clean = String(hex || '#94A3B8').replace('#', '');
  if (clean.length !== 6) return [0.6, 0.72, 0.85];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function bvStarColor(u) {
  // Realistic stellar spectral distribution: blue-white O/B/A -> white F/G -> amber K -> coral M
  if (u < 0.14) return [0.64, 0.82, 1.00];
  if (u < 0.36) return [0.85, 0.92, 1.00];
  if (u < 0.62) return [1.00, 0.96, 0.88];
  if (u < 0.84) return [1.00, 0.80, 0.58];
  return [1.00, 0.58, 0.40];
}

function buildAllSkyStaticBuffers(constellations, landmarks) {
  const rand = makeRng(20261206);
  const pts = []; // [x, y, z, r, g, b, a, size]

  // 1. 1,800 realistic background stars on unit sphere (concentrated along Galactic Plane)
  for (let i = 0; i < 1800; i++) {
    let dir;
    if (i < 750) {
      // Galactic plane star band
      const l = rand() * Math.PI * 2;
      const b = (rand() + rand() + rand() - 1.5) * 0.24;
      const gVec = [Math.cos(b) * Math.cos(l), Math.sin(b), Math.cos(b) * Math.sin(l)];
      // Rotate galactic back to equatorial via exact basis
      const NGP = [-0.867666, 0.455984, -0.198076];
      const GC = [-0.054876, -0.483835, -0.873437];
      const GY = [
        NGP[1] * GC[2] - NGP[2] * GC[1],
        NGP[2] * GC[0] - NGP[0] * GC[2],
        NGP[0] * GC[1] - NGP[1] * GC[0],
      ];
      dir = [
        GC[0] * gVec[0] + NGP[0] * gVec[1] + GY[0] * gVec[2],
        GC[1] * gVec[0] + NGP[1] * gVec[1] + GY[1] * gVec[2],
        GC[2] * gVec[0] + NGP[2] * gVec[1] + GY[2] * gVec[2],
      ];
    } else {
      // Uniform isotropic sphere
      const z = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      dir = [r * Math.cos(phi), z, r * Math.sin(phi)];
    }
    const c = bvStarColor(rand());
    const mag = Math.pow(rand(), 2.8);
    const sz = 1.8 + mag * 4.8;
    const al = 0.26 + mag * 0.68;
    pts.push(dir[0], dir[1], dir[2], c[0], c[1], c[2], al, sz);
  }

  // 2. Constellation anchor stars + 3D asterism line segments
  const lines = []; // [x, y, z, r, g, b, a]
  for (const fig of constellations) {
    for (const chain of fig.chains) {
      for (let i = 0; i < chain.length; i++) {
        const p = raDecToUnit3(chain[i][0], chain[i][1]);
        pts.push(p[0], p[1], p[2], 0.80, 0.93, 1.0, 0.95, 5.4);
        if (i > 0) {
          const prev = raDecToUnit3(chain[i - 1][0], chain[i - 1][1]);
          lines.push(prev[0], prev[1], prev[2], 0.42, 0.74, 0.96, 0.36);
          lines.push(p[0], p[1], p[2], 0.42, 0.74, 0.96, 0.36);
        }
      }
    }
  }

  // 3. Landmark beacons on celestial sphere
  for (const lm of landmarks) {
    const p = raDecToUnit3(lm.ra, lm.dec);
    const c = lm.kind === 'core' ? [1.0, 0.72, 0.16]
      : lm.kind === 'galaxy' ? [0.76, 0.58, 1.0]
      : [0.85, 0.94, 1.0];
    const sz = lm.kind === 'core' ? 11.5 : lm.kind === 'galaxy' ? 8.5 : 6.8;
    pts.push(p[0], p[1], p[2], c[0], c[1], c[2], 0.95, sz);
  }

  return {
    points: new Float32Array(pts),
    pointCount: pts.length / 8,
    lines: new Float32Array(lines),
    lineCount: lines.length / 7,
  };
}

function buildSolarStaticPoints() {
  const rand = makeRng(77216621);
  const pts = [];
  // 850 ambient local-neighborhood field stars inside unit 3D sphere
  for (let i = 0; i < 850; i++) {
    const u = Math.cbrt(rand());
    const r = 0.08 + u * 1.05;
    const th = rand() * Math.PI * 2;
    const zScale = (rand() + rand() - 1.0) * 0.42 * r;
    const x = Math.cos(th) * r;
    const z = Math.sin(th) * r;
    const y = zScale; // Y is Galactic +Z height in our 3D camera
    const c = bvStarColor(rand());
    const al = 0.16 + Math.pow(rand(), 2.2) * 0.48;
    const sz = 1.8 + Math.pow(rand(), 3.0) * 3.6;
    pts.push(x, y, z, c[0], c[1], c[2], al, sz);
  }
  return { points: new Float32Array(pts), pointCount: pts.length / 8 };
}

function buildMilkyWayStaticBuffers() {
  const rand = makeRng(13374299);
  const gauss = () => (rand() + rand() + rand() - 1.5) * 0.85;
  const pts = [];

  // 1. 4 major logarithmic spiral arms (10,400 stars + blue OB clusters + pink H-II knots)
  const armAngles = [0.25, 1.82, 3.39, 4.96];
  for (let a = 0; a < armAngles.length; a++) {
    const base = armAngles[a];
    for (let i = 0; i < 2600; i++) {
      const frac = Math.pow(rand(), 0.78);
      const r = 0.13 + frac * 0.88;
      const wind = Math.log(r / 0.12) * 2.45;
      const spread = (0.076 + r * 0.175) * gauss();
      const ang = base + wind + spread;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const y = gauss() * (0.024 + (1.0 - r) * 0.025); // 3D disk thickness

      const knot = rand();
      let c;
      let sz;
      let al;
      if (knot > 0.975 && r > 0.25) {
        // Pink-magenta H-II star-forming nebula knot
        c = [0.96, 0.36, 0.68];
        sz = 4.6 + rand() * 3.2;
        al = 0.42;
      } else if (r < 0.30) {
        // Warm inner disk
        c = [1.0, 0.78, 0.46];
        sz = 2.0 + rand() * 2.2;
        al = 0.36 + rand() * 0.34;
      } else if (knot < 0.38) {
        // Blue-white OB spiral arm stars
        c = [0.58, 0.82, 1.0];
        sz = 1.8 + Math.pow(rand(), 2.4) * 3.0;
        al = (0.28 + rand() * 0.46) * (1.08 - r * 0.65);
      } else {
        // General golden-white disk population
        c = [0.88, 0.91, 0.98];
        sz = 1.6 + rand() * 1.8;
        al = (0.20 + rand() * 0.36) * (1.05 - r * 0.68);
      }
      pts.push(x, y, z, c[0], c[1], c[2], clamp(al, 0.06, 0.82), sz);
    }
  }

  // 2. Orion Spur passing through Sol (x=0, z=0.533)
  for (let i = 0; i < 650; i++) {
    const u = (rand() - 0.5) * 0.46;
    const x = u * 0.88 + gauss() * 0.036;
    const z = 0.533 + u * 0.32 + gauss() * 0.036;
    const y = gauss() * 0.018;
    pts.push(x, y, z, 0.62, 0.88, 1.0, 0.44, 2.2 + rand() * 1.6);
  }

  // 3. Central 3D Golden Galactic Bar & Bulge (2,600 stars)
  const rot = -0.45;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  for (let i = 0; i < 2600; i++) {
    const bx = gauss() * 0.19;
    const bz = gauss() * 0.075;
    const by = gauss() * 0.058 * Math.exp(-(bx * bx + bz * bz) * 18.0);
    const x = bx * cr - bz * sr;
    const z = bx * sr + bz * cr;
    const hot = Math.exp(-(x * x + z * z) * 32.0);
    const rCol = 1.0;
    const gCol = 0.74 + hot * 0.22;
    const bCol = 0.38 + hot * 0.45;
    pts.push(x, by, z, rCol, gCol, bCol, 0.34 + hot * 0.45, 2.1 + hot * 2.5);
  }

  // 3b. Soft inter-arm diffuse galactic disk stars (2,400 stars for natural photographic continuity)
  for (let i = 0; i < 2400; i++) {
    const r = 0.14 + Math.pow(rand(), 0.68) * 0.90;
    const ang = rand() * Math.PI * 2;
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r;
    const y = gauss() * (0.036 + (1.0 - r) * 0.024);
    const c = bvStarColor(rand() * 0.75 + 0.15);
    const al = (0.10 + rand() * 0.18) * (1.06 - r * 0.65);
    pts.push(x, y, z, c[0], c[1], c[2], clamp(al, 0.04, 0.34), 1.4 + rand() * 1.4);
  }

  // 4. 3D Satellite Dwarf Galaxies (LMC & SMC floating below the galactic plane!)
  const addDwarf = (cx, cy, cz, rad, count) => {
    for (let i = 0; i < count; i++) {
      const x = cx + gauss() * rad;
      const y = cy + gauss() * rad * 0.65;
      const z = cz + gauss() * rad;
      pts.push(x, y, z, 0.74, 0.62, 1.0, 0.42 + rand() * 0.35, 2.2 + rand() * 2.4);
    }
  };
  addDwarf(-0.76, -0.18, 0.54, 0.058, 220); // LMC
  addDwarf(-0.66, -0.24, 0.72, 0.038, 130); // SMC

  // Sgr A* blazing core anchor
  pts.push(0, 0, 0, 1.0, 0.92, 0.72, 1.0, 14.0);

  return { points: new Float32Array(pts), pointCount: pts.length / 8 };
}

export class WebGLStarMap3D {
  constructor(glCanvas, constellations, landmarks) {
    this.glCanvas = glCanvas;
    this.gl = null;
    this.ready = false;

    this._bgProg = null;
    this._ptsProg = null;
    this._lineProg = null;
    this._bgVao = null;

    this._allSkyStatic = null;
    this._solarStatic = null;
    this._mwStatic = null;

    this._dynPtsVbo = null;
    this._dynPtsVao = null;
    this._dynLineVbo = null;
    this._dynLineVao = null;

    this._camera = {
      pos: [0, 0, 3],
      right: [1, 0, 0],
      up: [0, 1, 0],
      fwd: [0, 0, -1],
      focal: 300,
      w: 300,
      h: 200,
    };

    this._initGL(constellations, landmarks);
  }

  _compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn('[StarMap3D] shader error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  _link(gl, vsSrc, fsSrc) {
    const vs = this._compile(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = this._compile(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.warn('[StarMap3D] link error:', gl.getProgramInfoLog(p));
      gl.deleteProgram(p);
      return null;
    }
    return p;
  }

  _createPtsVao(gl, data) {
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    if (data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = 8 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 7 * 4);
    gl.bindVertexArray(null);
    return { vao, vbo };
  }

  _createLineVao(gl, data) {
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    if (data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = 7 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 3 * 4);
    gl.bindVertexArray(null);
    return { vao, vbo };
  }

  _initGL(constellations, landmarks) {
    if (!this.glCanvas) return;
    const gl = this.glCanvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return;

    const bgProg = this._link(gl, BG_VERT, BG_FRAG);
    const ptsProg = this._link(gl, PTS_VERT, PTS_FRAG);
    const lineProg = this._link(gl, LINE_VERT, LINE_FRAG);
    if (!bgProg || !ptsProg || !lineProg) return;

    this.gl = gl;
    this._bgProg = bgProg;
    this._ptsProg = ptsProg;
    this._lineProg = lineProg;
    this._bgVao = gl.createVertexArray();

    const getLocs = (prog, list) => Object.fromEntries(list.map((n) => [n, gl.getUniformLocation(prog, n)]));
    this._uBg = getLocs(bgProg, [
      'uRes', 'uTime', 'uMode', 'uCamPos', 'uCamRight', 'uCamUp', 'uCamFwd', 'uFocal',
      'uTessPointing', 'uHasTarget', 'uRadioNormR', 'uMaxLy', 'uGalaxyZoom', 'uSolGalPos',
    ]);
    this._uPts = getLocs(ptsProg, [
      'uRes', 'uCamPos', 'uCamRight', 'uCamUp', 'uCamFwd', 'uFocal', 'uDpr', 'uDimBack',
    ]);
    this._uLine = getLocs(lineProg, [
      'uRes', 'uCamPos', 'uCamRight', 'uCamUp', 'uCamFwd', 'uFocal', 'uDimBack',
    ]);

    // Build static GPU geometry once
    const asData = buildAllSkyStaticBuffers(constellations, landmarks);
    this._allSkyPts = { ...this._createPtsVao(gl, asData.points), count: asData.pointCount };
    this._allSkyLines = { ...this._createLineVao(gl, asData.lines), count: asData.lineCount };

    const solData = buildSolarStaticPoints();
    this._solarPts = { ...this._createPtsVao(gl, solData.points), count: solData.pointCount };

    const mwData = buildMilkyWayStaticBuffers();
    this._mwPts = { ...this._createPtsVao(gl, mwData.points), count: mwData.pointCount };

    // Dynamic buffers for per-frame visited stars, active target, drop-stalks & slew arcs
    const dp = this._createPtsVao(gl, null);
    this._dynPtsVao = dp.vao;
    this._dynPtsVbo = dp.vbo;

    const dl = this._createLineVao(gl, null);
    this._dynLineVao = dl.vao;
    this._dynLineVbo = dl.vbo;

    this.ready = true;
  }

  /**
   * Build exact right-handed perspective camera looking at `lookAt` from spherical orbit.
   */
  setOrbitCamera(cssW, cssH, yaw, pitch, dist, lookAt = [0, 0, 0], fovScale = 1.05) {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);

    const pos = [
      lookAt[0] + dist * cp * cy,
      lookAt[1] + dist * sp,
      lookAt[2] + dist * cp * sy,
    ];
    let fx = lookAt[0] - pos[0];
    let fy = lookAt[1] - pos[1];
    let fz = lookAt[2] - pos[2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;

    // right = normalize(cross(fwd, worldUp))
    let rx = -fz;
    let ry = 0;
    let rz = fx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; rz /= rl;

    // up = cross(right, fwd)
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    const minDim = Math.max(40, Math.min(cssW, cssH));
    const focal = minDim * fovScale;

    this._camera = {
      pos,
      right: [rx, ry, rz],
      up: [ux, uy, uz],
      fwd: [fx, fy, fz],
      focal,
      w: cssW,
      h: cssH,
    };
    return this._camera;
  }

  /**
   * Project 3D world point to 2D CSS pixel coordinates matching the WebGL2 shaders 1:1.
   */
  project(x, y, z) {
    const c = this._camera;
    const rx = x - c.pos[0];
    const ry = y - c.pos[1];
    const rz = z - c.pos[2];
    const depth = rx * c.fwd[0] + ry * c.fwd[1] + rz * c.fwd[2];
    if (depth <= 0.05) return null;
    const px = (rx * c.right[0] + ry * c.right[1] + rz * c.right[2]) * (c.focal / depth);
    const py = (rx * c.up[0] + ry * c.up[1] + rz * c.up[2]) * (c.focal / depth);
    return {
      x: c.w * 0.5 + px,
      y: c.h * 0.5 - py,
      depth,
      frontDot: (x * c.pos[0] + y * c.pos[1] + z * c.pos[2]) / ((Math.hypot(x, y, z) || 1) * (Math.hypot(...c.pos) || 1)),
    };
  }

  renderFrame(opts) {
    if (!this.ready) return false;
    const gl = this.gl;
    const rect = this.glCanvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width));
    const cssH = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(cssW * dpr));
    const ph = Math.max(1, Math.round(cssH * dpr));
    if (this.glCanvas.width !== pw || this.glCanvas.height !== ph) {
      this.glCanvas.width = pw;
      this.glCanvas.height = ph;
    }

    const c = this._camera;
    const focalPx = c.focal * dpr;
    const modeId = opts.mode === 'allsky' ? 0 : opts.mode === 'local3d' ? 1 : opts.mode === 'galaxy' ? 2 : 3;
    const dimBack = modeId === 0 ? 1.0 : 0.0;

    gl.viewport(0, 0, pw, ph);
    gl.disable(gl.DEPTH_TEST);

    // 1. Background + volumetric celestial globe / radar plane / Fresnel radio bubble / spiral nebula
    gl.disable(gl.BLEND);
    gl.useProgram(this._bgProg);
    gl.bindVertexArray(this._bgVao);
    gl.uniform2f(this._uBg.uRes, pw, ph);
    gl.uniform1f(this._uBg.uTime, opts.time || 0);
    gl.uniform1i(this._uBg.uMode, modeId);
    gl.uniform3f(this._uBg.uCamPos, c.pos[0], c.pos[1], c.pos[2]);
    gl.uniform3f(this._uBg.uCamRight, c.right[0], c.right[1], c.right[2]);
    gl.uniform3f(this._uBg.uCamUp, c.up[0], c.up[1], c.up[2]);
    gl.uniform3f(this._uBg.uCamFwd, c.fwd[0], c.fwd[1], c.fwd[2]);
    gl.uniform1f(this._uBg.uFocal, focalPx);
    gl.uniform2f(this._uBg.uTessPointing, (opts.tessRaDeg ?? 0) * DEG2RAD, (opts.tessDecDeg ?? 0) * DEG2RAD);
    gl.uniform1f(this._uBg.uHasTarget, opts.hasTarget ? 1.0 : 0.0);
    gl.uniform1f(this._uBg.uRadioNormR, opts.radioNormR ?? 0.9);
    gl.uniform1f(this._uBg.uMaxLy, opts.maxLy ?? 100.0);
    gl.uniform1f(this._uBg.uGalaxyZoom, opts.galaxyZoom ?? 1.0);
    const sg = opts.solGalPos || [0, 0, 0.533];
    gl.uniform3f(this._uBg.uSolGalPos, sg[0], sg[1], sg[2]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (modeId === 3) {
      return true; // Cosmos uses clean 2D schematic HUD over deep-space backdrop
    }

    // 2. 3D Vector Lines (Constellations, Slew Arc, Drop-Stalks, Sightline Laser)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._lineProg);
    gl.uniform2f(this._uLine.uRes, pw, ph);
    gl.uniform3f(this._uLine.uCamPos, c.pos[0], c.pos[1], c.pos[2]);
    gl.uniform3f(this._uLine.uCamRight, c.right[0], c.right[1], c.right[2]);
    gl.uniform3f(this._uLine.uCamUp, c.up[0], c.up[1], c.up[2]);
    gl.uniform3f(this._uLine.uCamFwd, c.fwd[0], c.fwd[1], c.fwd[2]);
    gl.uniform1f(this._uLine.uFocal, focalPx);
    gl.uniform1f(this._uLine.uDimBack, dimBack);

    if (modeId === 0 && this._allSkyLines.count > 0) {
      gl.bindVertexArray(this._allSkyLines.vao);
      gl.drawArrays(gl.LINES, 0, this._allSkyLines.count);
    }

    if (opts.dynamicLines && opts.dynamicLines.length >= 14) {
      const arr = opts.dynamicLines instanceof Float32Array ? opts.dynamicLines : new Float32Array(opts.dynamicLines);
      gl.bindVertexArray(this._dynLineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._dynLineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.LINES, 0, arr.length / 7);
    }

    // 3. 3D Additive HDR Point-Sprite Stars & Galaxy Cloud
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this._ptsProg);
    gl.uniform2f(this._uPts.uRes, pw, ph);
    gl.uniform3f(this._uPts.uCamPos, c.pos[0], c.pos[1], c.pos[2]);
    gl.uniform3f(this._uPts.uCamRight, c.right[0], c.right[1], c.right[2]);
    gl.uniform3f(this._uPts.uCamUp, c.up[0], c.up[1], c.up[2]);
    gl.uniform3f(this._uPts.uCamFwd, c.fwd[0], c.fwd[1], c.fwd[2]);
    gl.uniform1f(this._uPts.uFocal, focalPx);
    gl.uniform1f(this._uPts.uDpr, dpr);
    gl.uniform1f(this._uPts.uDimBack, dimBack);

    const staticBatch = modeId === 0 ? this._allSkyPts : modeId === 1 ? this._solarPts : this._mwPts;
    if (staticBatch && staticBatch.count > 0) {
      gl.bindVertexArray(staticBatch.vao);
      gl.drawArrays(gl.POINTS, 0, staticBatch.count);
    }

    if (opts.dynamicPoints && opts.dynamicPoints.length >= 8) {
      const arr = opts.dynamicPoints instanceof Float32Array ? opts.dynamicPoints : new Float32Array(opts.dynamicPoints);
      gl.bindVertexArray(this._dynPtsVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._dynPtsVbo);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.POINTS, 0, arr.length / 8);
    }

    gl.bindVertexArray(null);
    return true;
  }
}

export { hexToRgb01 };
