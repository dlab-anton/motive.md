// ============================================================================
// Exoplanet.md — Cinema-Grade WebGL2 3D Raymarched Alien Surface Horizon Vista
// Renders an interactive 3D view looking at the host star from the exoplanet's
// surface (or upper cloud deck on Sub-Neptunes):
//   - High-contrast Rayleigh + Henyey-Greenstein Mie twilight scattering (Teff)
//   - Crisp boiling host star with Claret limb darkening, granulation cells,
//     sunspots, atmospheric refraction flattening, and restrained corona bloom
//   - Dramatic 3D backlit sky clouds, M-dwarf aurora curtains, sibling crescent
//   - 5 raymarched 3D biome landscapes with rich chiaroscuro lighting:
//     Ocean bay (GGX specular sun-path), Volcanic caldera + glowing magma rivers,
//     Glacial ice plain, Sub-Neptune sunlit cloud-sea, Arid basalt desert mesas
//   - ACES filmic tone mapping + interactive mouse-look parallax + sleek 2D HUD
// ============================================================================

import { COLORS, clamp, setupHiDPICanvas, starColorFromTeff } from './constants.js';

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](vec2(-1.0,-1.0), vec2(1.0,-1.0), vec2(-1.0,1.0), vec2(1.0,1.0));
out vec2 vUv;
void main() {
  vUv = POS[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform vec2 uRes;
uniform float uTime;
uniform vec2 uLook;         // (yaw, pitch) offset in radians
uniform vec3 uStarColor;    // Planckian sRGB
uniform vec2 uLimb;         // Claret (u1, u2)
uniform float uStarAngRad;  // Visual angular radius in radians
uniform float uStarElev;    // Sun center elevation in radians
uniform float uStarAz;      // Sun center azimuth in radians
uniform float uTeff;        // Host star Teff (K)
uniform float uBiome;       // 0=ocean, 1=lava, 2=ice, 3=cloudsea, 4=desert
uniform float uSeed;        // Deterministic world seed
uniform float uAurora;      // 0..1 aurora intensity
uniform float uSibling;     // 0 or 1 multi-planet crescent in sky
uniform float uTidallyLocked;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i + vec2(0.0, 0.0)), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

const mat2 ROT2 = mat2(0.80, -0.60, 0.60, 0.80);

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise2(p);
    p = ROT2 * p * 2.04 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float fbm2Fast(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise2(p);
    p = ROT2 * p * 2.06 + vec2(11.3, 23.9);
    a *= 0.5;
  }
  return v;
}

float ridged2(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  float w = 1.0;
  for (int i = 0; i < 5; i++) {
    float n = 1.0 - abs(noise2(p) * 2.0 - 1.0);
    n = n * n * w;
    w = clamp(n * 1.85, 0.15, 1.0);
    v += n * a;
    p = ROT2 * p * 2.12 + vec2(9.2, 13.7);
    a *= 0.5;
  }
  return v;
}

vec3 acesFilmic(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// Upper twilight starfield visible through thin zenith air
vec3 sampleSkyStars(vec3 rd, float sunDot) {
  if (rd.y < 0.03) return vec3(0.0);
  float vis = smoothstep(0.05, 0.34, rd.y) * (1.0 - smoothstep(0.72, 0.98, sunDot));
  if (vis < 0.01) return vec3(0.0);

  vec3 col = vec3(0.0);
  vec3 p1 = rd * 145.0 + vec3(uSeed * 0.17, 3.1, 7.4);
  vec3 id1 = floor(p1);
  vec3 f1 = fract(p1) - 0.5;
  float h1 = hash13(id1);
  if (h1 > 0.964) {
    float d = length(f1);
    float s = smoothstep(0.20, 0.015, d) * smoothstep(0.964, 0.999, h1);
    float tw = 0.86 + 0.14 * sin(uTime * (2.1 + h1 * 5.0) + h1 * 71.0);
    vec3 tint = mix(vec3(0.72, 0.86, 1.0), vec3(1.0, 0.88, 0.72), fract(h1 * 37.3));
    col += tint * s * tw * 1.25;
  }
  vec3 p2 = rd * 255.0 + vec3(19.3, uSeed * 0.29, 41.2);
  vec3 id2 = floor(p2);
  vec3 f2 = fract(p2) - 0.5;
  float h2 = hash13(id2);
  if (h2 > 0.972) {
    float s2 = smoothstep(0.24, 0.02, length(f2)) * smoothstep(0.972, 0.999, h2);
    col += vec3(0.80, 0.88, 1.0) * s2 * 0.65;
  }
  return col * vis;
}

// Rich high-contrast Rayleigh + Mie twilight atmosphere (no milky white blowout!)
vec3 evaluateAtmosphere(vec3 rd, vec3 sunDir) {
  float y = max(rd.y, 0.0);
  float mu = dot(rd, sunDir);
  float coolFactor = clamp((5400.0 - uTeff) / 2400.0, 0.0, 1.0);

  // Deep velvety zenith -> saturated twilight band -> warm illuminated horizon
  vec3 zenithCol = mix(vec3(0.008, 0.020, 0.068), vec3(0.022, 0.010, 0.038), coolFactor);
  vec3 midCol    = mix(vec3(0.038, 0.095, 0.225), vec3(0.135, 0.036, 0.062), coolFactor);
  vec3 horCol    = mix(vec3(0.52, 0.28, 0.16), vec3(0.64, 0.18, 0.075), coolFactor)
                 * mix(vec3(1.0), uStarColor * 1.12, 0.55);

  if (uBiome > 0.5 && uBiome < 1.5) {
    // Lava world: brooding volcanic smoke sky + crimson horizon glow
    zenithCol = vec3(0.014, 0.006, 0.010);
    midCol    = vec3(0.10, 0.024, 0.018);
    horCol    = vec3(0.70, 0.16, 0.04);
  } else if (uBiome > 1.5 && uBiome < 2.5) {
    // Ice world: deep arctic indigo zenith + crisp glacier-blue horizon
    zenithCol = vec3(0.006, 0.016, 0.052);
    midCol    = vec3(0.032, 0.092, 0.205);
    horCol    = mix(vec3(0.28, 0.54, 0.78), uStarColor * 0.65, 0.28);
  } else if (uBiome > 3.5) {
    // Arid desert world: deep dusk cobalt + dusty amber-sienna horizon
    zenithCol = vec3(0.012, 0.018, 0.050);
    midCol    = vec3(0.14, 0.062, 0.044);
    horCol    = mix(vec3(0.62, 0.28, 0.12), uStarColor * 0.90, 0.40);
  }

  float horizonBand = exp(-y * 6.8);
  float midBand = exp(-y * 2.35);
  vec3 sky = mix(zenithCol, midCol, midBand);
  sky = mix(sky, horCol, pow(horizonBand, 1.15));

  // Restrained, saturated Henyey-Greenstein forward Mie glow near the star
  float g = 0.78;
  float miePhase = (1.0 - g * g) / (4.0 * 3.14159 * pow(max(0.07, 1.0 + g * g - 2.0 * g * mu), 1.5));
  float sunBelt = pow(max(0.0, mu), 3.6) * (0.16 + 0.55 * horizonBand);
  vec3 scatterTint = mix(horCol * 1.15, uStarColor, 0.55);
  sky += scatterTint * (miePhase * 0.085 * (0.25 + 0.75 * horizonBand) + sunBelt * 0.26);

  // Twilight anti-solar falloff for strong 3D depth across the sky
  sky *= 0.65 + 0.35 * clamp(mu * 0.5 + 0.5, 0.0, 1.0);
  return sky;
}

// Host star disk: visibly textured granulation, strong limb darkening & crisp corona
vec3 evaluateHostStar(vec3 rd, vec3 sunDir) {
  vec3 upAxis = vec3(0.0, 1.0, 0.0);
  vec3 sunRight = normalize(cross(upAxis, sunDir));
  vec3 sunUp = cross(sunDir, sunRight);

  vec3 d = rd - sunDir * dot(rd, sunDir);
  float dx = dot(d, sunRight);
  float dy = dot(d, sunUp);
  float refractSquash = mix(1.08, 1.0, smoothstep(0.0, 0.26, sunDir.y));
  float angDist = length(vec2(dx / 1.02, dy * refractSquash));
  float r = max(uStarAngRad, 0.018);

  float q = angDist / r;
  // Tight, saturated coronal aureole (preserves sky contrast around the disk!)
  vec3 coronaTint = mix(uStarColor * vec3(1.05, 0.72, 0.45), uStarColor, 0.45);
  float innerCorona = exp(-max(0.0, q - 0.96) * 5.8) * 0.58;
  float outerHalo   = exp(-q * 1.65) * 0.16;
  // Subtle anamorphic horizon glint
  float hStreak = exp(-abs(dy) / (r * 0.14)) * exp(-abs(dx) / (r * 3.2)) * 0.16 * smoothstep(0.32, 0.0, rd.y);
  vec3 col = coronaTint * (innerCorona + outerHalo) + mix(uStarColor, vec3(1.0, 0.94, 0.85), 0.4) * hStreak;

  // Crisp photospheric disk with boiling convective cells & rich spectral chroma
  if (dot(rd, sunDir) > 0.0 && q < 1.03) {
    float edgeMask = smoothstep(1.015, 0.972, q);
    float mu = sqrt(max(0.0, 1.0 - min(q * q, 1.0)));
    float om = 1.0 - mu;
    // Slightly boosted limb darkening so the stellar sphere looks unmistakably 3D
    float ld = clamp(1.0 - (uLimb.x + 0.18) * om - (uLimb.y + 0.12) * om * om, 0.14, 1.0);

    vec2 diskUv = vec2(dx, dy * refractSquash) / r;
    vec2 sp = diskUv * (1.0 + 0.42 * om) * 6.4 + vec2(uTime * 0.04, -uTime * 0.022) + vec2(uSeed * 0.13);
    float g1 = fbm2Fast(sp);
    float g2 = 1.0 - abs(noise2(sp * 2.3 + vec2(g1 * 1.5, -g1 * 1.2)) * 2.0 - 1.0);
    float gran = mix(g1, g2, 0.52);

    vec3 limbTarget = uTeff > 6400.0
      ? uStarColor * vec3(0.75, 0.88, 1.18)
      : uStarColor * vec3(1.15, 0.38, 0.12);
    vec3 baseCol = mix(uStarColor, limbTarget, pow(om, 1.25) * 0.85);
    vec3 darkLane = baseCol * 0.36;
    vec3 brightCell = mix(baseCol * 1.28, vec3(1.0, 0.96, 0.88), 0.22 * mu);
    vec3 surf = mix(darkLane, brightCell, smoothstep(0.24, 0.82, gran)) * ld * 1.28;

    // Chromospheric rim glow
    vec3 chromCol = uTeff > 6400.0 ? vec3(0.45, 0.78, 1.0) : vec3(1.0, 0.28, 0.08);
    surf += chromCol * pow(om, 3.4) * 0.48;

    // Atmospheric horizon reddening across bottom of rising star
    float ext = smoothstep(0.13, 0.0, rd.y);
    surf *= mix(vec3(1.0), vec3(1.06, 0.44, 0.18), ext * 0.58);

    // Convective active-region sunspot group on cool M/K dwarfs
    if (uTeff < 5200.0) {
      float sp1 = length(diskUv - vec2(0.24, 0.10)) + (gran - 0.5) * 0.07;
      float sp2 = length(diskUv - vec2(0.36, 0.04)) + (gran - 0.5) * 0.05;
      float pen = max(smoothstep(0.16, 0.06, sp1), smoothstep(0.09, 0.03, sp2));
      float umb = max(smoothstep(0.085, 0.03, sp1), smoothstep(0.045, 0.015, sp2));
      surf = mix(surf, baseCol * 0.28, pen * 0.65);
      surf = mix(surf, vec3(0.05, 0.015, 0.01), umb * 0.85);
    }

    col = mix(col, surf, edgeMask);
  }

  return col;
}

// High-altitude backlit perspective sunset clouds (dark undersides + glowing rims)
vec4 evaluateSkyClouds(vec3 rd, vec3 sunDir) {
  if (rd.y <= 0.035 || (uBiome > 3.5)) return vec4(0.0);
  float tPlane = 1.25 / rd.y;
  vec2 uv = rd.xz * tPlane * 0.26 + vec2(uTime * 0.010, uTime * 0.004) + vec2(uSeed * 0.37, uSeed * 0.19);

  float warp = fbm2Fast(uv * 0.65);
  float d1 = fbm2(uv * vec2(1.0, 1.65) + vec2(warp * 0.65, -warp * 0.35));
  float coverage = uBiome > 2.5 ? 0.55 : (uBiome > 0.5 && uBiome < 1.5 ? 0.52 : 0.50);
  float dens = smoothstep(coverage, coverage + 0.28, d1);

  float distFade = smoothstep(0.035, 0.22, rd.y) * smoothstep(0.92, 0.26, rd.y);
  dens *= distFade * 0.78;
  if (dens < 0.005) return vec4(0.0);

  vec2 sunStep = normalize(sunDir.xz + vec2(1e-4)) * 0.16;
  float dSun = fbm2Fast((uv + sunStep) * vec2(1.0, 1.65) + vec2(warp * 0.65, -warp * 0.35));
  float lit = clamp((d1 - dSun) * 3.0 + 0.42, 0.0, 1.0);
  float sunAlign = pow(max(0.0, dot(rd, sunDir)), 3.2);

  vec3 darkCol = mix(vec3(0.025, 0.036, 0.072), vec3(0.068, 0.022, 0.038), clamp((5000.0 - uTeff) / 2200.0, 0.0, 1.0));
  if (uBiome > 0.5 && uBiome < 1.5) darkCol = vec3(0.055, 0.018, 0.016);
  vec3 litCol = mix(uStarColor * 0.92, vec3(1.0, 0.62, 0.34), 0.30) * (0.55 + 1.05 * sunAlign);
  vec3 silverRim = uStarColor * pow(max(0.0, dot(rd, sunDir)), 8.0) * (1.0 - dens * 0.72) * 0.95;

  vec3 cCol = mix(darkCol, litCol, lit * (0.35 + 0.65 * sunAlign)) + silverRim;
  return vec4(cCol, dens);
}

// Soft upper-atmosphere aurora curtains on flaring/cool M-dwarfs
vec3 evaluateAurora(vec3 rd) {
  if (uAurora < 0.05 || rd.y < 0.14) return vec3(0.0);
  float az = atan(rd.x, rd.z);
  float band = sin(az * 2.4 + fbm2Fast(vec2(az * 1.5, rd.y * 1.8) + vec2(uTime * 0.03, 0.0)) * 2.2);
  float curtain = exp(-abs(band) * 2.2) * smoothstep(0.16, 0.40, rd.y) * smoothstep(0.82, 0.36, rd.y);
  float shimmer = 0.50 + 0.50 * fbm2Fast(vec2(az * 9.0 + uTime * 0.14, rd.y * 1.4));
  vec3 aurCol = mix(vec3(0.06, 0.82, 0.52), vec3(0.38, 0.24, 0.90), smoothstep(0.22, 0.54, rd.y));
  return aurCol * curtain * shimmer * uAurora * 0.17;
}

// Raytraced crescent sibling world in upper-left twilight sky
vec3 evaluateSiblingMoon(vec3 rd, vec3 sunDir) {
  if (uSibling < 0.5) return vec3(0.0);
  vec3 moonDir = normalize(vec3(-0.56, 0.27, 0.78));
  float rAng = 0.034;
  vec3 upA = vec3(0.0, 1.0, 0.0);
  vec3 mr = normalize(cross(upA, moonDir));
  vec3 mu = cross(moonDir, mr);
  vec3 d = rd - moonDir * dot(rd, moonDir);
  vec2 uv = vec2(dot(d, mr), dot(d, mu)) / rAng;
  float r2 = dot(uv, uv);
  if (dot(rd, moonDir) <= 0.0 || r2 > 1.0) return vec3(0.0);

  float z = sqrt(max(0.0, 1.0 - r2));
  vec3 n = normalize(mr * uv.x + mu * uv.y - moonDir * z);
  float ndl = max(0.0, dot(n, sunDir));
  float tex = 0.75 + 0.25 * fbm2Fast(uv * 5.0 + vec2(uSeed * 0.7));
  float rim = pow(1.0 - z, 3.0) * smoothstep(-0.15, 0.35, dot(n, sunDir));
  vec3 lit = (uStarColor * 0.95 + vec3(0.15)) * tex * pow(ndl, 0.78) * 1.15;
  vec3 atmoRim = mix(vec3(0.45, 0.75, 1.0), uStarColor, 0.45) * rim * 0.55;
  return lit + atmoRim;
}

// 3D Biome Terrain Heightfield
float terrainHeight(vec2 p) {
  vec2 q = p * 0.13 + vec2(uSeed * 0.41, uSeed * 0.23);
  float bayMask = 1.0 - 0.80 * exp(-pow((p.x + 1.2) / 6.0, 2.0));
  if (uBiome < 0.5) {
    float distZ = smoothstep(5.5, 22.0, p.y);
    float mountains = ridged2(q * 1.05) * 4.0 * distZ * (0.35 + 0.65 * bayMask);
    float headland = ridged2(q * 1.65 + vec2(4.1, 2.7)) * 1.7 * smoothstep(2.4, 8.8, abs(p.x + 0.5)) * smoothstep(25.0, 3.0, p.y);
    return max(mountains, headland) - 0.48;
  } else if (uBiome < 1.5) {
    float r = ridged2(q * 1.25) * 3.2 * (0.28 + 0.72 * bayMask);
    float rough = fbm2Fast(p * 0.45 + vec2(uSeed)) * 0.30;
    return r + rough - 0.35;
  } else if (uBiome < 2.5) {
    float distZ = smoothstep(7.0, 25.0, p.y);
    float peaks = pow(ridged2(q * 1.2), 1.25) * 4.6 * distZ * (0.32 + 0.68 * bayMask);
    float iceHummock = fbm2Fast(p * 0.35) * 0.12;
    return max(peaks - 0.42, iceHummock - 0.14);
  } else if (uBiome < 3.5) {
    // Dramatic sculpted Sub-Neptune cloud-top cumulus sea!
    vec2 drift = vec2(uTime * 0.12, -uTime * 0.04);
    float macro = fbm2((p + drift) * 0.19 + vec2(uSeed * 0.19)) * 2.15;
    float towers = pow(ridged2((p + drift * 1.2) * 0.32 + vec2(3.7, 8.1)), 1.35) * 1.25;
    float fine = fbm2Fast((p + drift * 1.5) * 0.75) * 0.28;
    return macro + towers + fine - 1.75;
  } else {
    float raw = ridged2(q * 0.95) * 3.3 * (0.25 + 0.75 * bayMask);
    float terraced = floor(raw * 3.2) / 3.2 + smoothstep(0.2, 0.85, fract(raw * 3.2)) / 3.2;
    float dunes = sin(p.x * 1.1 + fbm2Fast(p * 0.35) * 3.5) * 0.06;
    return max(terraced - 0.42, dunes - 0.12);
  }
}

vec3 terrainNormal(vec2 p, float eps) {
  float hL = terrainHeight(p - vec2(eps, 0.0));
  float hR = terrainHeight(p + vec2(eps, 0.0));
  float hD = terrainHeight(p - vec2(0.0, eps));
  float hU = terrainHeight(p + vec2(0.0, eps));
  return normalize(vec3(hL - hR, 2.0 * eps, hD - hU));
}

vec3 waterNormal(vec2 p) {
  float t = uTime * 0.55;
  vec2 e = vec2(0.045, 0.0);
  float w0 = fbm2Fast(p * vec2(1.4, 2.6) + vec2(t * 0.35, -t * 0.75)) * 0.075
           + fbm2Fast(p * vec2(3.8, 6.2) + vec2(-t * 0.55, t * 0.92)) * 0.028;
  float wx = fbm2Fast((p + e.xy) * vec2(1.4, 2.6) + vec2(t * 0.35, -t * 0.75)) * 0.075
           + fbm2Fast((p + e.xy) * vec2(3.8, 6.2) + vec2(-t * 0.55, t * 0.92)) * 0.028;
  float wz = fbm2Fast((p + e.yx) * vec2(1.4, 2.6) + vec2(t * 0.35, -t * 0.75)) * 0.075
           + fbm2Fast((p + e.yx) * vec2(3.8, 6.2) + vec2(-t * 0.55, t * 0.92)) * 0.028;
  return normalize(vec3(w0 - wx, e.x * 1.65, w0 - wz));
}

void main() {
  vec2 p = (vUv * 2.0 - 1.0);
  p.x *= uRes.x / max(uRes.y, 1.0);

  vec3 ro = vec3(0.0, uBiome > 2.5 && uBiome < 3.5 ? 2.25 : 1.55, -2.5);
  float basePitch = -0.055 + uLook.y;
  float baseYaw = uLook.x;

  vec3 fwd = normalize(vec3(sin(baseYaw) * cos(basePitch), sin(basePitch), cos(baseYaw) * cos(basePitch)));
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);

  float focal = 1.62;
  vec3 rd = normalize(fwd * focal + right * p.x + up * p.y);

  vec3 sunDir = normalize(vec3(sin(uStarAz) * cos(uStarElev), sin(uStarElev), cos(uStarAz) * cos(uStarElev)));

  // 1. Sky Dome
  vec3 skyCol = evaluateAtmosphere(rd, sunDir);
  skyCol += sampleSkyStars(rd, dot(rd, sunDir));
  skyCol += evaluateAurora(rd);

  vec3 moonCol = evaluateSiblingMoon(rd, sunDir);
  if (length(moonCol) > 0.001) {
    skyCol = mix(skyCol, skyCol * 0.25 + moonCol, 0.94);
  }

  skyCol += evaluateHostStar(rd, sunDir);

  vec4 clouds = evaluateSkyClouds(rd, sunDir);
  skyCol = mix(skyCol, clouds.rgb, clouds.a);

  vec3 col = skyCol;

  // 2. Raymarch 3D Biome Surface
  if (rd.y < 0.24) {
    float t = 0.6;
    float tMax = 46.0;
    bool hit = false;
    float prevT = t;

    for (int i = 0; i < 64; i++) {
      vec3 pos = ro + rd * t;
      float th = terrainHeight(pos.xz);
      float hDiff = pos.y - th;
      if (hDiff < 0.0) {
        float lo = prevT;
        float hi = t;
        for (int j = 0; j < 5; j++) {
          float mid = 0.5 * (lo + hi);
          vec3 mp = ro + rd * mid;
          if (mp.y - terrainHeight(mp.xz) < 0.0) hi = mid;
          else lo = mid;
        }
        t = 0.5 * (lo + hi);
        hit = true;
        break;
      }
      prevT = t;
      t += max(0.14, hDiff * 0.40 + t * 0.024);
      if (t > tMax) break;
    }

    float tWater = (rd.y < -0.001) ? (-ro.y / rd.y) : 1e9;
    bool hasPlane = (uBiome < 0.5) || (uBiome > 0.5 && uBiome < 2.5);
    bool hitPlane = hasPlane && tWater > 0.2 && tWater < tMax && (!hit || tWater < t);

    // Restrained aerial-perspective haze color (deepened so foreground stays dramatic!)
    vec3 fogCol = evaluateAtmosphere(normalize(vec3(rd.x, 0.025, rd.z)), sunDir) * 0.72;

    if (hitPlane) {
      vec3 pos = ro + rd * tWater;
      float fogF = 1.0 - exp(-tWater * 0.032);

      if (uBiome < 0.5) {
        // OCEAN WORLD: Deep obsidian-sapphire swells + crisp GGX star glitter path
        vec3 n = waterNormal(pos.xz);
        float ndv = max(0.02, dot(n, -rd));
        float fres = 0.04 + 0.96 * pow(1.0 - ndv, 4.2);
        vec3 reflRd = reflect(rd, n);
        reflRd.y = max(reflRd.y, 0.01);
        vec3 reflSky = evaluateAtmosphere(reflRd, sunDir);
        vec3 reflStar = evaluateHostStar(reflRd, sunDir) * 0.75;

        vec3 H = normalize(sunDir - rd);
        float ndh = max(0.0, dot(n, H));
        float specTight = pow(ndh, 210.0) * 4.8;
        float specBroad = pow(ndh, 28.0) * 0.58;

        vec3 deepWater = mix(vec3(0.006, 0.016, 0.042), vec3(0.018, 0.010, 0.022), clamp((4800.0 - uTeff) / 2200.0, 0.0, 1.0));
        vec3 waterCol = mix(deepWater, reflSky, fres * 0.85) + reflStar * fres * 0.42 + uStarColor * (specTight + specBroad) * (0.35 + 0.65 * fres);
        col = mix(waterCol, fogCol, fogF * 0.72);
      } else if (uBiome < 1.5) {
        // LAVA WORLD: Cooling black basalt plates cracked by fiery crimson-orange magma rivers
        float flow = fbm2(pos.xz * 0.55 + vec2(uTime * 0.035, -uTime * 0.025) + vec2(uSeed * 0.2));
        float ridge1 = 1.0 - abs(noise2(pos.xz * 1.15 + vec2(flow * 1.9)) * 2.0 - 1.0);
        float ridge2 = 1.0 - abs(noise2(pos.xz * 2.40 - vec2(flow * 1.2)) * 2.0 - 1.0);
        float crack = max(smoothstep(0.68, 0.95, ridge1), smoothstep(0.76, 0.97, ridge2) * 0.72);
        vec3 magma = mix(vec3(0.68, 0.05, 0.004), vec3(1.0, 0.38, 0.04), pow(crack, 1.5)) * (0.85 + 0.95 * crack);
        vec3 crust = vec3(0.024, 0.012, 0.012) + vec3(0.08, 0.02, 0.01) * flow + uStarColor * 0.03 * max(0.0, dot(vec3(0.0, 1.0, 0.0), sunDir));
        vec3 surf = mix(crust, magma, smoothstep(0.08, 0.65, crack));
        col = mix(surf, fogCol, fogF * 0.74);
      } else {
        // ICE WORLD: Glossy wind-scoured sapphire ice sheet with specular star reflection
        vec3 n = normalize(vec3(
          (noise2(pos.xz * 1.8 + vec2(0.05, 0.0)) - noise2(pos.xz * 1.8 - vec2(0.05, 0.0))) * 0.25,
          1.0,
          (noise2(pos.xz * 1.8 + vec2(0.0, 0.05)) - noise2(pos.xz * 1.8 - vec2(0.0, 0.05))) * 0.25
        ));
        float ndv = max(0.02, dot(n, -rd));
        float fres = 0.08 + 0.92 * pow(1.0 - ndv, 3.6);
        vec3 reflRd = reflect(rd, n);
        reflRd.y = max(reflRd.y, 0.015);
        vec3 reflSky = evaluateAtmosphere(reflRd, sunDir);
        vec3 H = normalize(sunDir - rd);
        float spec = pow(max(0.0, dot(n, H)), 72.0) * 1.65;
        float cracks = smoothstep(0.86, 0.96, 1.0 - abs(noise2(pos.xz * 0.95 + vec2(uSeed)) * 2.0 - 1.0));
        vec3 iceBase = vec3(0.06, 0.14, 0.26) + vec3(0.28, 0.54, 0.78) * cracks * 0.38;
        vec3 iceCol = mix(iceBase, reflSky, fres * 0.68) + mix(vec3(0.85, 0.95, 1.0), uStarColor, 0.40) * spec;
        col = mix(iceCol, fogCol, fogF * 0.70);
      }
    } else if (hit) {
      vec3 pos = ro + rd * t;
      vec3 n = terrainNormal(pos.xz, 0.04 + t * 0.008);
      float ndl = max(0.0, dot(n, sunDir));
      float backRim = pow(max(0.0, dot(normalize(vec3(-n.x, n.y, -n.z)), sunDir)), 2.6) * smoothstep(-0.3, 0.65, pos.y);
      float fogF = 1.0 - exp(-t * 0.036);
      float micro = fbm2Fast(pos.xz * 2.6);

      vec3 albedo;
      vec3 emissive = vec3(0.0);
      if (uBiome < 0.5) {
        albedo = mix(vec3(0.022, 0.028, 0.042), vec3(0.065, 0.080, 0.105), micro);
      } else if (uBiome < 1.5) {
        albedo = mix(vec3(0.028, 0.016, 0.016), vec3(0.070, 0.032, 0.024), micro);
        float lavaUnderglow = clamp(1.0 - pos.y * 0.85, 0.0, 1.0) * max(0.0, -n.y * 0.5 + 0.5);
        emissive = vec3(0.85, 0.20, 0.03) * lavaUnderglow * 0.45;
      } else if (uBiome < 2.5) {
        albedo = mix(vec3(0.08, 0.19, 0.34), vec3(0.45, 0.66, 0.85), smoothstep(0.32, 0.92, n.y) * micro);
        emissive = vec3(0.08, 0.20, 0.38) * backRim * 0.42;
      } else if (uBiome < 3.5) {
        // Sub-Neptune dramatic shadowed cloud-sea: deep indigo valleys + fiery backlit golden crests!
        float crest = smoothstep(-0.95, 0.85, pos.y);
        float shadowSide = clamp(dot(n, sunDir) * 0.5 + 0.5, 0.0, 1.0);
        vec3 deepTrough = mix(vec3(0.016, 0.024, 0.058), vec3(0.048, 0.018, 0.036), clamp((4800.0 - uTeff) / 2200.0, 0.0, 1.0));
        vec3 midCloud = mix(vec3(0.09, 0.12, 0.20), vec3(0.24, 0.10, 0.12), clamp((4800.0 - uTeff) / 2200.0, 0.0, 1.0));
        vec3 warmTop = mix(uStarColor * 0.92, vec3(1.0, 0.58, 0.28), 0.32);
        albedo = mix(deepTrough, midCloud, crest * 0.75);
        albedo = mix(albedo, warmTop * 0.68, pow(crest, 1.65) * shadowSide);
        float fwdScat = pow(max(0.0, dot(rd, sunDir)), 3.2) * pow(crest, 1.4);
        emissive = warmTop * (fwdScat * 0.75 + backRim * 0.42);
      } else {
        albedo = mix(vec3(0.12, 0.055, 0.038), vec3(0.32, 0.15, 0.09), micro);
      }

      vec3 sunLight = uStarColor * (1.15 * ndl + 0.32 * backRim);
      vec3 skyAmb = fogCol * (0.24 + 0.18 * n.y);
      vec3 surf = albedo * (sunLight + skyAmb) + emissive;
      col = mix(surf, fogCol, fogF * 0.68);
    }
  }

  // Subtle horizon atmospheric glow ribbon
  float hGlow = exp(-abs(rd.y) * 18.0) * pow(max(0.0, dot(rd, sunDir)), 2.4);
  col += mix(uStarColor, vec3(1.0, 0.66, 0.32), 0.32) * hGlow * 0.18;

  // ACES Filmic Tone Mapping + sRGB gamma + subtle cinema vignette
  col = acesFilmic(col * 1.12);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  float vig = 1.0 - 0.26 * dot(vUv - 0.5, vUv - 0.5);
  col *= vig;

  outColor = vec4(col, 1.0);
}
`;

export class WebGLSkyViewRenderer {
  constructor(glCanvas, hudCanvas, wrapEl = null, options = {}) {
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    this.wrapEl = wrapEl || glCanvas?.parentElement || null;
    this.interactive = options.interactive !== false;
    this.hudMode = options.hudMode || 'standard'; // 'standard' | 'thumb' | 'cinema'

    this.gl = null;
    this.prog = null;
    this.u = {};
    this.vao = null;
    this.ready = false;

    this._info = null;
    this._running = false;
    this._rafId = 0;
    this._lastTs = 0;
    this._simTime = 0;

    this._yaw = 0;
    this._pitch = 0;
    this._targetYaw = 0;
    this._targetPitch = 0;
    this._dragging = false;
    this._dragLast = { x: 0, y: 0 };

    this._initGL();
    if (this.interactive) this._bindEvents();
  }

  _initGL() {
    if (!this.glCanvas) return;
    const gl = this.glCanvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.hudMode === 'thumb' || !this.interactive,
    });
    if (!gl) return;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn('[SkyView3D] shader compile error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('[SkyView3D] link error:', gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return;
    }

    this.gl = gl;
    this.prog = prog;
    this.vao = gl.createVertexArray();

    const names = [
      'uRes', 'uTime', 'uLook', 'uStarColor', 'uLimb', 'uStarAngRad',
      'uStarElev', 'uStarAz', 'uTeff', 'uBiome', 'uSeed', 'uAurora',
      'uSibling', 'uTidallyLocked',
    ];
    for (const n of names) {
      this.u[n] = gl.getUniformLocation(prog, n);
    }
    this.ready = true;
  }

  _bindEvents() {
    const el = this.wrapEl;
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      this._dragging = true;
      this._dragLast = { x: e.clientX, y: e.clientY };
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._dragLast.x;
      const dy = e.clientY - this._dragLast.y;
      this._dragLast = { x: e.clientX, y: e.clientY };
      const maxYaw = this.hudMode === 'cinema' ? 0.62 : 0.45;
      const minPitch = this.hudMode === 'cinema' ? -0.16 : -0.14;
      const maxPitch = this.hudMode === 'cinema' ? 0.28 : 0.24;
      this._targetYaw = clamp(this._targetYaw + dx * 0.0042, -maxYaw, maxYaw);
      this._targetPitch = clamp(this._targetPitch - dy * 0.0032, minPitch, maxPitch);
    });
    const end = () => { this._dragging = false; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', () => {
      this._targetYaw = 0;
      this._targetPitch = 0;
    });
  }

  setScene(info) {
    this._info = info;
    this._targetYaw = 0;
    this._targetPitch = 0;
    this._drawFrame(0);
    this.start();
  }

  renderOnce(info) {
    this._info = info;
    this._yaw = 0;
    this._pitch = 0;
    this._targetYaw = 0;
    this._targetPitch = 0;
    this._drawFrame(0);
  }

  describeScene(info) {
    const p = this._computeSceneParams(info);
    const biomeTag = p.biomeName === 'ocean' ? 'OCEAN HORIZON'
      : p.biomeName === 'lava' ? 'VOLCANIC CALDERA'
      : p.biomeName === 'ice' ? 'GLACIAL ICE PLAIN'
      : p.biomeName === 'cloudsea' ? 'UPPER CLOUD DECK'
      : 'ARID BASALT MESA';
    return { ...p, biomeTag };
  }

  start() {
    if (this._running || !this.ready) return;
    this._running = true;
    this._lastTs = performance.now();
    const tick = (now) => {
      if (!this._running) return;
      const dt = Math.min(60, Math.max(0, now - this._lastTs));
      this._lastTs = now;
      this._drawFrame(dt);
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stop() {
    this._running = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  }

  _computeSceneParams(info) {
    const pl = info.primary;
    const sCol = starColorFromTeff(info.teff);
    const aAu = pl?.aAu || info.hzInnerAu;
    const rStarAu = info.radiusRsun / 215.032;
    const angDiamDeg = 2 * Math.atan(rStarAu / Math.max(1e-4, aAu)) * (180 / Math.PI);
    const earthSunDeg = 0.533;
    const ratioVsSun = angDiamDeg / earthSunDeg;

    const teq = pl?.teq ?? 290;
    const rp = pl?.rp ?? 1.2;
    const biomeName = rp > 2.15 ? 'cloudsea'
      : teq > 620 ? 'lava'
      : teq <= 185 ? 'ice'
      : teq <= 365 ? 'ocean'
      : 'desert';
    const biomeId = biomeName === 'ocean' ? 0
      : biomeName === 'lava' ? 1
      : biomeName === 'ice' ? 2
      : biomeName === 'cloudsea' ? 3
      : 4;

    const seed = (Number(String(info.target?.ticId || '2457').replace(/\D/g, '')) || 2457) % 997;
    const sunRefRad = 0.024;
    const starAngRad = clamp(sunRefRad * Math.pow(Math.max(0.15, ratioVsSun), 0.58), 0.022, 0.195);
    const starElev = clamp(starAngRad * 0.65 + 0.035, 0.055, 0.195);
    const starAz = -0.08;

    return {
      pl, sCol, aAu, angDiamDeg, ratioVsSun, biomeName, biomeId, seed,
      sunRefRad, starAngRad, starElev, starAz,
      aurora: (biomeName !== 'lava' && (info.flareCount > 0 || info.teff < 3900)) ? 1.0 : 0.0,
      sibling: info.allWorlds.length > 1 ? 1.0 : 0.0,
      tidallyLocked: pl?.likelyTidallyLocked ? 1.0 : 0.0,
    };
  }

  _drawFrame(dtMs) {
    if (!this._info || !this.ready) return;
    this._simTime += dtMs / 1000;
    const k = clamp(dtMs / 140, 0.08, 0.35);
    this._yaw += (this._targetYaw - this._yaw) * k;
    this._pitch += (this._targetPitch - this._pitch) * k;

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

    const p = this._computeSceneParams(this._info);
    const driftYaw = this._yaw + Math.sin(this._simTime * 0.22) * 0.022;
    const driftPitch = this._pitch + Math.cos(this._simTime * 0.17) * 0.007;

    gl.viewport(0, 0, pw, ph);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);

    gl.uniform2f(this.u.uRes, pw, ph);
    gl.uniform1f(this.u.uTime, this._simTime);
    gl.uniform2f(this.u.uLook, driftYaw, driftPitch);
    gl.uniform3f(this.u.uStarColor, p.sCol.rgb[0], p.sCol.rgb[1], p.sCol.rgb[2]);
    gl.uniform2f(this.u.uLimb, p.sCol.limb[0], p.sCol.limb[1]);
    gl.uniform1f(this.u.uStarAngRad, p.starAngRad);
    gl.uniform1f(this.u.uStarElev, p.starElev);
    gl.uniform1f(this.u.uStarAz, p.starAz);
    gl.uniform1f(this.u.uTeff, this._info.teff);
    gl.uniform1f(this.u.uBiome, p.biomeId);
    gl.uniform1f(this.u.uSeed, p.seed);
    gl.uniform1f(this.u.uAurora, p.aurora);
    gl.uniform1f(this.u.uSibling, p.sibling);
    gl.uniform1f(this.u.uTidallyLocked, p.tidallyLocked);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    this._drawHud(p);
  }

  _drawHud(p) {
    if (!this.hudCanvas || this.hudMode === 'thumb') return;
    const res = setupHiDPICanvas(this.hudCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.clearRect(0, 0, w, h);

    const isCinema = this.hudMode === 'cinema';

    // Sleek minimal Earth's Sun (0.53°) angular reference reticle in top-right open sky
    const sunRefPxR = clamp(p.sunRefRad * (h * 0.5) * 1.62, isCinema ? 6.0 : 4.5, isCinema ? 13.0 : 9.0);
    const refX = w - (isCinema ? 44 : 28);
    const refY = isCinema ? 30 : 20;

    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = isCinema ? 1.2 : 1;
    ctx.beginPath();
    ctx.arc(refX, refY, sunRefPxR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = isCinema ? '9px "JetBrains Mono", monospace' : '6.8px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(4, 7, 13, 0.72)';
    ctx.fillText('SUN 0.53°', refX + 0.7, refY + sunRefPxR + (isCinema ? 13.7 : 10.7));
    ctx.fillStyle = 'rgba(226, 232, 240, 0.90)';
    ctx.fillText('SUN 0.53°', refX, refY + sunRefPxR + (isCinema ? 13 : 10));
    ctx.textAlign = 'left';
    ctx.restore();

    // Ultra-subtle top-left 3D badge
    const badgeTxt = isCinema ? '3D · DRAG TO LOOK · DBL-CLICK RESET' : '3D · DRAG LOOK';
    ctx.font = isCinema ? '9px "JetBrains Mono", monospace' : '6.8px "JetBrains Mono", monospace';
    const bw = ctx.measureText(badgeTxt).width + 12;
    const bh = isCinema ? 18 : 13;
    ctx.fillStyle = 'rgba(5, 8, 15, 0.52)';
    ctx.fillRect(isCinema ? 10 : 6, isCinema ? 10 : 6, bw, bh);
    ctx.fillStyle = 'rgba(125, 211, 252, 0.92)';
    ctx.fillText(badgeTxt, isCinema ? 16 : 10, isCinema ? 22 : 14.8);

    if (isCinema) return;

    // Crisp frosted dark-glass bottom telemetry caption strip (compact Dossier card)
    ctx.fillStyle = 'rgba(5, 8, 14, 0.76)';
    ctx.fillRect(0, h - 29, w, 29);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 29);
    ctx.lineTo(w, h - 29);
    ctx.stroke();

    const biomeTag = p.biomeName === 'ocean' ? 'OCEAN HORIZON'
      : p.biomeName === 'lava' ? 'VOLCANIC CALDERA'
      : p.biomeName === 'ice' ? 'GLACIAL ICE PLAIN'
      : p.biomeName === 'cloudsea' ? 'UPPER CLOUD DECK'
      : 'ARID BASALT MESA';

    ctx.fillStyle = COLORS.ink;
    ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
    ctx.fillText(`APPARENT SKY SIZE: ${p.angDiamDeg.toFixed(2)}° (${p.ratioVsSun.toFixed(1)}× WIDER THAN SUN)`, 8, h - 17);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(
      p.pl
        ? `FROM P${p.pl.passNum} AT ${p.aAu.toFixed(4)} AU · ${biomeTag} · ${p.pl.likelyTidallyLocked ? 'PERMANENT TWILIGHT' : 'DIURNAL SUNRISE'}`
        : `FROM CONSERVATIVE HZ (${p.aAu.toFixed(3)} AU) · ${biomeTag}`,
      8,
      h - 6
    );
  }
}
