// ============================================================================
// Exoplanet.md — Cinema-Grade Physics-Driven 3D WebGL2 Surface Sky Vista
// Calculates real atmospheric retention (Cosmic Shoreline), scale height H,
// spectral Rayleigh/Mie/absorption sky colors, and 8 distinct rocky &
// non-rocky 3D world archetypes from host Teff, Rp, Teq, Seff, and gravity:
//   0: AIRLESS CRATERED REGOLITH (stripped rock · black starry sky · craters)
//   1: MAGMA OCEAN / LAVA CALDERA (molten magma rivers · basalt ridges · ash)
//   2: VENUSIAN SULFURIC SHROUD (dense golden-ochre H2SO4 deck · blurred star)
//   3: TEMPERATE OCEAN / EYEBALL (GGX ocean sun-path · islands / ice shore)
//   4: GLACIAL ICE WORLD (sapphire glacier plains · 22° ice-crystal sundog)
//   5: HYCEAN / SUPER-STEAM OCEAN (global teal ocean · towering humid cumulus)
//   6: ICE GIANT / SUB-NEPTUNE DECK (no ground · cyan-indigo methane bands)
//   7: HOT GAS GIANT STRATOSPHERE (no ground · Na/K cobalt sky · glowing storm)
// ============================================================================

import { COLORS, clamp, setupHiDPICanvas, starColorFromTeff } from './constants.js';
import { evaluatePlanetPhysicalModel } from './planet-physics.js';

export const SKY_ATMOS_PRIORS = [
  { id: 'auto', label: 'AUTO (MODEL)' },
  { id: 'airless', label: 'AIRLESS' },
  { id: 'n2co2', label: 'N₂/O₂·CO₂' },
  { id: 'steam', label: 'HYCEAN / H₂O' },
  { id: 'hazy', label: 'HAZY / VENUS' },
  { id: 'h2he', label: 'H₂/He · CH₄' },
  { id: 'alkali', label: 'HOT GIANT' },
];

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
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
uniform vec2 uLook;          // (yawRad, pitchRad)
uniform vec3 uStarColor;     // Host star spectral RGB
uniform vec2 uLimb;          // Claret quadratic limb darkening (u1, u2)
uniform float uStarAngRad;   // Apparent stellar angular radius in radians
uniform float uStarElev;     // Star elevation angle above horizon (rad)
uniform float uStarAz;       // Star azimuth offset (rad)
uniform float uTeff;         // Host star Teff (K)
uniform float uBiome;        // 0=airless,1=lava,2=venus,3=ocean,4=ice,5=hycean,6=icegiant,7=hotgiant
uniform float uSeed;         // Per-planet deterministic seed
uniform float uAurora;       // 0..1 magnetic aurora intensity
uniform float uSibling;      // 0..1 crescent sibling planet in sky
uniform float uTidallyLocked;// 0..1 tidal lock indicator
uniform vec3 uZenithCol;     // Physics-computed linear zenith sky color
uniform vec3 uMidCol;        // Physics-computed linear mid-sky color
uniform vec3 uHorizCol;      // Physics-computed linear horizon color
uniform vec3 uMieTint;       // Physics-computed Mie forward scatter tint
uniform float uAtmoThick;    // 0.0 (airless) .. 1.45 (dense envelope)
uniform float uHaze;         // 0.0 (clear) .. 1.0 (heavy overcast/tholin haze)
uniform float uScaleH;       // 0.45 .. 2.2 vertical scale-height stretch
uniform float uRings;        // 0..1 backlit 3D planetary ring arc (Hill-sphere validated!)
uniform float uRingIsIcy;    // 0 = dark silicate dust ring, 1 = bright icy Saturnian ring
uniform float uLightning;    // 0..1 deep storm cloud lightning flashes
uniform float uPixelSize;    // Spacecraft sensor pixel cell size in physical px (<=1.0 = raw hi-res)

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * noise2(p);
    p = m * p * 2.04 + vec2(11.3, 7.1);
    a *= 0.5;
  }
  return v;
}

float fbm2Fast(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * noise2(p);
    p = m * p * 2.05 + vec2(5.7, 9.2);
    a *= 0.5;
  }
  return v;
}

// 9-tap Voronoi circular impact crater heightfield for airless rocky worlds
float craterField(vec2 p) {
  vec2 ip = floor(p);
  vec2 fp = fract(p);
  float h = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cell = ip + g;
      vec2 o = vec2(hash21(cell + 17.3), hash21(cell + 41.9)) * 0.70 + 0.15;
      float r = length(g + o - fp);
      float rad = 0.22 + 0.30 * hash21(cell + 83.1);
      float q = r / rad;
      float bowl = -0.38 * smoothstep(1.0, 0.22, q) * (1.0 - 0.25 * smoothstep(0.28, 0.0, q));
      float rim = 0.19 * exp(-pow((q - 1.0) * 5.0, 2.0));
      h += (bowl + rim) * rad;
    }
  }
  return h;
}

// Terrain / cloud-deck heightfield across all 8 rocky & non-rocky archetypes
float terrainHeight(vec2 xz) {
  vec2 s = vec2(uSeed * 1.73, uSeed * 0.91);
  if (uBiome < 0.5) {
    // 0: Airless cratered regolith + sharp impact rims + distant ridge wall
    float distF = smoothstep(2.0, 14.0, length(xz));
    float c1 = craterField(xz * 0.42 + s * 0.13) * 1.35;
    float c2 = craterField(xz * 1.15 - s * 0.21) * 0.48;
    float ridge = (1.0 - abs(noise2(xz * 0.18 + s * 0.07) * 2.0 - 1.0)) * 0.95 * distF;
    float micro = (fbm2Fast(xz * 2.6 + s) - 0.5) * 0.14;
    return -0.58 + c1 + c2 + ridge + micro;
  }
  if (uBiome < 1.5) {
    // 1: Magma ocean / jagged volcanic caldera mountains flanking glowing lava channels
    float channel = smoothstep(0.26, 0.82, abs(xz.x + sin(xz.y * 0.20 + uSeed * 0.1) * 2.3) * 0.21);
    float r1 = 1.0 - abs(noise2(xz * 0.24 + s * 0.1) * 2.0 - 1.0);
    float r2 = 1.0 - abs(noise2(xz * 0.62 - s * 0.2) * 2.0 - 1.0);
    float peaks = pow(r1, 1.85) * 1.95 + pow(r2, 2.0) * 0.52;
    return -0.78 + peaks * (0.20 + 0.85 * channel);
  }
  if (uBiome < 2.5) {
    // 2: Venusian dense billowing H2SO4 sulfuric cloud shroud (high-altitude overcast waves)
    vec2 p = xz * 0.20 + vec2(uTime * 0.016, -uTime * 0.008) + s * 0.08;
    float w = fbm2Fast(p * 0.65);
    float deck = fbm2(p + vec2(w * 0.85, -w * 0.45));
    float billows = pow(clamp(deck, 0.0, 1.0), 1.45) * 1.65;
    return -0.92 + billows;
  }
  if (uBiome < 3.5) {
    // 3: Temperate Ocean / Eyeball world — open sparkling water channel + coastal islands
    float channel = smoothstep(0.32, 0.92, abs(xz.x + sin(xz.y * 0.18 + uSeed * 0.15) * 2.0) * 0.20);
    float h = fbm2(xz * 0.22 + s * 0.1) * 1.55 + fbm2Fast(xz * 0.72) * 0.30;
    return -0.86 + h * channel;
  }
  if (uBiome < 4.5) {
    // 4: Glacial ice world — crystalline fractured glacier plain + sharp ice peaks
    float channel = smoothstep(0.25, 0.88, abs(xz.x - 0.5 + cos(xz.y * 0.16) * 1.6) * 0.22);
    float ridge = pow(1.0 - abs(noise2(xz * 0.28 + s * 0.11) * 2.0 - 1.0), 1.8) * 1.55;
    return -0.82 + ridge * (0.20 + 0.80 * channel);
  }
  if (uBiome < 5.5) {
    // 5: Hycean / Super-Steam global ocean — NO continents! Open deep water plane
    return -2.5;
  }
  if (uBiome < 6.5) {
    // 6: Ice Giant / Sub-Neptune stratified banded cloud deck (zonal jet streams + storm canyons)
    vec2 p = xz * vec2(0.16, 0.26) + vec2(uTime * 0.028, uTime * 0.004) + s * 0.09;
    float jetBand = sin(xz.y * 0.42 + fbm2Fast(p * 0.9) * 2.2) * 0.42;
    float cumu = fbm2(p * 1.35 + vec2(jetBand * 0.55, 0.0));
    float towers = pow(clamp(cumu, 0.0, 1.0), 1.55) * 1.95;
    return -1.18 + towers + jetBand * 0.28;
  }
  // 7: Hot / Ultra-Hot Gas Giant supersonic silicate/iron storm cloud deck
  vec2 p = xz * vec2(0.18, 0.24) + vec2(uTime * 0.048, -uTime * 0.010) + s * 0.11;
  float swirl = fbm2Fast(p * 0.85);
  float storm = fbm2(p * 1.45 + vec2(swirl * 1.15, -swirl * 0.75));
  float towers = pow(clamp(storm, 0.0, 1.0), 1.65) * 2.15;
  return -1.24 + towers;
}

vec3 terrainNormal(vec2 xz, float eps) {
  float hL = terrainHeight(xz - vec2(eps, 0.0));
  float hR = terrainHeight(xz + vec2(eps, 0.0));
  float hD = terrainHeight(xz - vec2(0.0, eps));
  float hU = terrainHeight(xz + vec2(0.0, eps));
  return normalize(vec3(hL - hR, 2.0 * eps, hD - hU));
}

// Starfield (blazing full-sky starfield on airless worlds, upper twilight stars on atmospheric worlds)
vec3 backgroundStars(vec3 rd) {
  float airlessBoost = smoothstep(0.45, 0.02, uAtmoThick);
  float minElev = mix(0.11, 0.005, airlessBoost);
  if (rd.y < minElev) return vec3(0.0);
  float vis = mix(smoothstep(0.12, 0.46, rd.y) * (1.0 - uHaze * 0.82), smoothstep(0.005, 0.05, rd.y), airlessBoost);
  vec2 uv = rd.xz / (rd.y + 0.36);

  vec2 g1 = uv * 115.0;
  vec2 i1 = floor(g1);
  vec2 f1 = fract(g1) - 0.5;
  float h1 = hash21(i1 + uSeed * 0.13);
  vec3 col = vec3(0.0);
  float thresh1 = mix(0.986, 0.962, airlessBoost);
  if (h1 > thresh1) {
    float s = smoothstep(0.28, 0.02, length(f1)) * smoothstep(thresh1, 1.0, h1);
    float tw = 0.78 + 0.22 * sin(uTime * 2.2 + h1 * 90.0);
    vec3 tint = mix(vec3(0.72, 0.86, 1.0), vec3(1.0, 0.86, 0.68), hash21(i1 + 9.1));
    col += tint * s * tw * mix(1.05, 1.85, airlessBoost);
  }
  vec2 g2 = uv * 230.0 + vec2(19.7, 7.3);
  vec2 i2 = floor(g2);
  vec2 f2 = fract(g2) - 0.5;
  float h2 = hash21(i2 + uSeed * 0.27);
  float thresh2 = mix(0.976, 0.945, airlessBoost);
  if (h2 > thresh2) {
    float s2 = smoothstep(0.24, 0.02, length(f2)) * smoothstep(thresh2, 0.999, h2);
    col += vec3(0.82, 0.90, 1.0) * s2 * mix(0.55, 1.15, airlessBoost);
  }

  // Subtle Milky Way dust band across airless/thin night skies
  if (airlessBoost > 0.25) {
    float mwCoord = rd.x * 0.62 + rd.y * 0.78 - 0.25;
    float mwBand = exp(-mwCoord * mwCoord * 16.0) * fbm2Fast(rd.xy * 4.5 + vec2(uSeed * 0.05));
    col += vec3(0.045, 0.068, 0.115) * mwBand * airlessBoost;
  }
  return col * vis;
}

// Physics-driven spectral atmosphere: Rayleigh + Mie + Scale Height + Optical Depth
vec3 evaluateAtmosphere(vec3 rd, vec3 sunDir) {
  float y = max(rd.y, 0.0);
  float mu = dot(rd, sunDir);

  if (uAtmoThick < 0.03) {
    // True airless world: deep space obsidian void + tiny subtle zodiacal glint near star
    float zod = pow(max(0.0, mu), 18.0) * 0.055;
    return vec3(0.002, 0.003, 0.006) + uStarColor * zod;
  }

  // Scale height stretches or compresses the vertical atmospheric scattering band!
  float invH = 1.0 / max(uScaleH, 0.40);
  float horizonBand = exp(-y * (6.2 * invH));
  float midBand = exp(-y * (2.15 * invH));

  vec3 sky = mix(uZenithCol, uMidCol, midBand);
  sky = mix(sky, uHorizCol, pow(horizonBand, mix(1.18, 0.85, uHaze)));

  // Henyey-Greenstein forward Mie aerosol scattering around host star
  float g = mix(0.76, 0.62, uHaze);
  float miePhase = (1.0 - g * g) / (4.0 * 3.14159 * pow(max(0.06, 1.0 + g * g - 2.0 * g * mu), 1.5));
  float sunBelt = pow(max(0.0, mu), mix(3.8, 2.1, uHaze)) * (0.14 + 0.52 * horizonBand);
  float mieGain = (0.075 + 0.12 * uHaze) * clamp(uAtmoThick, 0.0, 1.35);
  sky += uMieTint * (miePhase * mieGain * (0.24 + 0.76 * horizonBand) + sunBelt * (0.20 + 0.22 * uHaze));

  // 22-degree ice-crystal halo & parhelion sundogs on cold glacial ice worlds!
  if (uBiome > 3.5 && uBiome < 4.5 && uAtmoThick > 0.18) {
    float ang = acos(clamp(mu, -1.0, 1.0));
    float halo22 = exp(-pow((ang - 0.384) * 26.0, 2.0)) * 0.12;
    float parhelion = exp(-pow((ang - 0.384) * 20.0, 2.0)) * exp(-abs(rd.y - sunDir.y) * 22.0) * 0.24;
    sky += mix(uStarColor, vec3(0.78, 0.94, 1.0), 0.55) * (halo22 + parhelion) * clamp(uAtmoThick, 0.0, 1.0);
  }

  // Twilight anti-solar falloff for 3D spherical atmosphere depth
  float antiSolar = mix(0.68, 0.55, clamp(uAtmoThick, 0.0, 1.0));
  sky *= antiSolar + (1.0 - antiSolar) * clamp(mu * 0.5 + 0.5, 0.0, 1.0);
  return sky;
}

// Host star photosphere: boiling granulation, limb darkening, sunspots & haze diffusion
vec3 evaluateHostStar(vec3 rd, vec3 sunDir) {
  vec3 upAxis = vec3(0.0, 1.0, 0.0);
  vec3 sunRight = normalize(cross(upAxis, sunDir));
  vec3 sunUp = cross(sunDir, sunRight);

  vec3 d = rd - sunDir * dot(rd, sunDir);
  float dx = dot(d, sunRight);
  float dy = dot(d, sunUp);
  float refractAmt = clamp(uAtmoThick, 0.0, 1.2);
  float refractSquash = mix(1.0 + 0.09 * refractAmt, 1.0, smoothstep(0.0, 0.26, sunDir.y));
  float angDist = length(vec2(dx / (1.0 + 0.02 * refractAmt), dy * refractSquash));
  float r = max(uStarAngRad, 0.018);

  float q = angDist / r;
  // Dense hazy/Venusian skies diffuse the star into a soft luminous veil; airless skies have a razor-sharp corona!
  float diffBlur = uHaze * 0.72 * clamp(uAtmoThick, 0.0, 1.0);
  vec3 coronaTint = mix(uStarColor * vec3(1.05, 0.72, 0.45), uMieTint, 0.45);
  float innerCorona = exp(-max(0.0, q - 0.96) * mix(6.4, 2.8, diffBlur)) * mix(0.42, 0.72, diffBlur);
  float outerHalo   = exp(-q * mix(1.85, 1.15, diffBlur)) * mix(0.11, 0.28, diffBlur);
  float hStreak = exp(-abs(dy) / (r * 0.14)) * exp(-abs(dx) / (r * 3.0)) * 0.14 * smoothstep(0.32, 0.0, rd.y) * clamp(uAtmoThick, 0.15, 1.0);
  vec3 col = coronaTint * (innerCorona + outerHalo) + mix(uStarColor, vec3(1.0, 0.94, 0.85), 0.38) * hStreak;

  if (dot(rd, sunDir) > 0.0 && q < 1.08) {
    float edgeSoft = mix(0.024, 0.16, diffBlur);
    float edgeMask = smoothstep(1.0 + edgeSoft, 1.0 - edgeSoft * 1.4, q);
    float mu = sqrt(max(0.0, 1.0 - min(q * q, 1.0)));
    float om = 1.0 - mu;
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
    vec3 darkLane = baseCol * mix(0.36, 0.72, diffBlur);
    vec3 brightCell = mix(baseCol * 1.28, vec3(1.0, 0.96, 0.88), 0.22 * mu);
    vec3 surf = mix(darkLane, brightCell, smoothstep(0.24, 0.82, gran)) * ld * mix(1.30, 0.95, diffBlur);

    // Chromospheric rim glow
    vec3 chromCol = uTeff > 6400.0 ? vec3(0.45, 0.78, 1.0) : vec3(1.0, 0.28, 0.08);
    surf += chromCol * pow(om, 3.4) * 0.45 * (1.0 - diffBlur * 0.7);

    // Atmospheric horizon reddening (only when atmosphere is present!)
    float ext = smoothstep(0.14, 0.0, rd.y) * clamp(uAtmoThick, 0.0, 1.2);
    surf *= mix(vec3(1.0), vec3(1.06, 0.46, 0.20), ext * 0.52);

    // Convective active-region sunspot group on cool M/K dwarfs (masked by heavy overcast haze)
    if (uTeff < 5200.0 && diffBlur < 0.45) {
      float sp1 = length(diskUv - vec2(0.24, 0.10)) + (gran - 0.5) * 0.07;
      float sp2 = length(diskUv - vec2(0.36, 0.04)) + (gran - 0.5) * 0.05;
      float pen = max(smoothstep(0.16, 0.06, sp1), smoothstep(0.09, 0.03, sp2));
      float umb = max(smoothstep(0.085, 0.03, sp1), smoothstep(0.045, 0.015, sp2));
      float spotVis = 1.0 - diffBlur * 1.8;
      surf = mix(surf, baseCol * 0.28, pen * 0.65 * spotVis);
      surf = mix(surf, vec3(0.05, 0.015, 0.01), umb * 0.85 * spotVis);
    }

    col = mix(col, surf, edgeMask);
  }

  return col;
}

// 3D Backlit Planetary Ring Arc with concentric ringlets, Cassini gap & curved planet eclipse shadow!
vec3 evaluatePlanetaryRings(vec3 rd, vec3 sunDir) {
  if (uRings < 0.05 || rd.y < 0.01) return vec3(0.0);
  float tiltSign = mod(uSeed, 2.0) < 1.0 ? 1.0 : -1.0;
  vec3 ringN = normalize(vec3(0.34 * tiltSign, 0.78, -0.52));
  float denom = dot(rd, ringN);
  if (abs(denom) < 0.018) return vec3(0.0);
  vec3 center = vec3(0.0, -1.0, 0.0);
  float t = dot(center, ringN) / denom;
  if (t <= 0.0) return vec3(0.0);
  vec3 p = rd * t - center;
  float r = length(p);
  if (r < 1.38 || r > 2.62) return vec3(0.0);

  float band = smoothstep(1.38, 1.46, r) * smoothstep(2.62, 2.50, r);
  float ringlets = 0.52 + 0.48 * sin(r * 54.0 + sin(r * 17.0) * 1.4);
  float fine = 0.72 + 0.28 * sin(r * 145.0);
  float gap = 1.0 - 0.84 * exp(-pow((r - 2.02) * 26.0, 2.0));

  // Planet's curved eclipse shadow across its own ring arc
  float b = dot(p, sunDir);
  float d2 = dot(p, p) - b * b;
  float shadow = (b < 0.0 && d2 < 1.0) ? smoothstep(0.94, 1.02, sqrt(max(0.0, d2))) : 1.0;
  float lit = 0.14 + 0.86 * shadow;
  float skyFade = smoothstep(0.01, 0.14, rd.y) * (1.0 - uHaze * 0.65);

  vec3 icyCol = mix(vec3(0.78, 0.86, 0.96), uStarColor * 1.05, 0.45);
  vec3 silCol = mix(vec3(0.42, 0.33, 0.25), uStarColor * 0.85, 0.42);
  vec3 ringCol = mix(silCol, icyCol, uRingIsIcy);
  return ringCol * band * ringlets * fine * gap * lit * skyFade * uRings * mix(0.38, 0.52, uRingIsIcy);
}

// High-altitude backlit perspective clouds (suppressed on airless worlds, thick on Hycean/Venus)
vec4 evaluateSkyClouds(vec3 rd, vec3 sunDir) {
  if (uAtmoThick < 0.16 || rd.y <= 0.03) return vec4(0.0);
  float tPlane = 1.25 / rd.y;
  float windSpd = (uBiome > 5.5) ? 0.022 : 0.010;
  vec2 uv = rd.xz * tPlane * 0.26 + vec2(uTime * windSpd, uTime * 0.004) + vec2(uSeed * 0.37, uSeed * 0.19);

  float warp = fbm2Fast(uv * 0.65);
  float d1 = fbm2(uv * vec2(1.0, 1.65) + vec2(warp * 0.65, -warp * 0.35));
  float coverage = (uBiome > 1.5 && uBiome < 2.5) ? 0.36
                 : (uBiome > 4.5 && uBiome < 5.5) ? 0.44
                 : mix(0.56, 0.40, uHaze);
  float dens = smoothstep(coverage, coverage + 0.28, d1);

  float distFade = smoothstep(0.03, 0.22, rd.y) * smoothstep(0.94, 0.24, rd.y);
  dens *= distFade * mix(0.65, 0.88, uHaze) * smoothstep(0.16, 0.48, uAtmoThick);
  if (dens < 0.005) return vec4(0.0);

  vec2 sunStep = normalize(sunDir.xz + vec2(1e-4)) * 0.16;
  float dSun = fbm2Fast((uv + sunStep) * vec2(1.0, 1.65) + vec2(warp * 0.65, -warp * 0.35));
  float lit = clamp((d1 - dSun) * 3.0 + 0.42, 0.0, 1.0);
  float sunAlign = pow(max(0.0, dot(rd, sunDir)), 3.0);

  vec3 darkCol = uZenithCol * 0.85 + vec3(0.018, 0.022, 0.038);
  if (uBiome > 0.5 && uBiome < 1.5) darkCol = vec3(0.055, 0.018, 0.016);
  if (uBiome > 1.5 && uBiome < 2.5) darkCol = vec3(0.16, 0.10, 0.035);
  if (uBiome > 5.5 && uBiome < 6.5) darkCol = vec3(0.03, 0.10, 0.18);
  if (uBiome > 6.5) darkCol = vec3(0.06, 0.02, 0.10);

  vec3 litCol = mix(uMieTint * 0.95, uStarColor, 0.40) * (0.50 + 0.95 * sunAlign);
  vec3 silverRim = uStarColor * pow(max(0.0, dot(rd, sunDir)), 8.0) * (1.0 - dens * 0.72) * 0.88;

  vec3 cCol = mix(darkCol, litCol, lit * (0.35 + 0.65 * sunAlign)) + silverRim;
  return vec4(cCol, dens);
}

// Soft upper-atmosphere aurora curtains on magnetized flaring / cool dwarfs
vec3 evaluateAurora(vec3 rd) {
  if (uAurora < 0.05 || uAtmoThick < 0.12 || rd.y < 0.14) return vec3(0.0);
  float az = atan(rd.x, rd.z);
  float band = sin(az * 2.4 + fbm2Fast(vec2(az * 1.5, rd.y * 1.8) + vec2(uTime * 0.03, 0.0)) * 2.2);
  float curtain = exp(-abs(band) * 2.2) * smoothstep(0.16, 0.40, rd.y) * smoothstep(0.82, 0.36, rd.y);
  float shimmer = 0.50 + 0.50 * fbm2Fast(vec2(az * 9.0 + uTime * 0.14, rd.y * 1.4));
  vec3 aurCol = mix(vec3(0.06, 0.82, 0.52), vec3(0.38, 0.24, 0.90), smoothstep(0.22, 0.54, rd.y));
  return aurCol * curtain * shimmer * uAurora * (1.0 - uHaze * 0.6) * 0.17;
}

// Raytraced crescent sibling world behind the atmosphere (physically additive over daytime sky!)
vec3 evaluateSiblingMoon(vec3 rd, vec3 sunDir, out float occludeStars) {
  occludeStars = 0.0;
  if (uSibling < 0.5) return vec3(0.0);
  float side = mod(uSeed, 2.0) < 1.0 ? -1.0 : 1.0;
  vec3 moonDir = normalize(vec3(0.54 * side, 0.26 + 0.06 * fract(uSeed * 0.17), 0.78));
  float rAng = 0.028 + 0.014 * fract(uSeed * 0.31);
  vec3 upA = vec3(0.0, 1.0, 0.0);
  vec3 mr = normalize(cross(upA, moonDir));
  vec3 mu = cross(moonDir, mr);
  vec3 d = rd - moonDir * dot(rd, moonDir);
  vec2 uv = vec2(dot(d, mr), dot(d, mu)) / rAng;
  float r2 = dot(uv, uv);
  if (dot(rd, moonDir) <= 0.0 || r2 > 1.0) return vec3(0.0);
  float limb = smoothstep(1.0, 0.86, sqrt(r2));
  occludeStars = limb;
  float mz = sqrt(max(0.0, 1.0 - r2));
  vec3 n = normalize(mr * uv.x + mu * uv.y - moonDir * mz);
  float ndl = max(0.0, dot(n, sunDir));
  float clouds = fbm2Fast(uv * 3.8 + vec2(uSeed * 0.1));
  vec3 albedo = mix(vec3(0.45, 0.60, 0.82), vec3(0.92, 0.80, 0.68), clouds);
  // Only sunlit crescent shines through foreground scattered atmosphere (no dark opaque sticker!)
  vec3 moonCol = albedo * (uStarColor * pow(ndl, 0.85) * 1.45);
  return moonCol * limb * (1.0 - uHaze * 0.52);
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// 4x4 Bayer ordered dither matrix for crisp spacecraft-sensor tonal quantization
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (M[idx] + 0.5) / 16.0 - 0.5;
}

void main() {
  // Subtle spacecraft-camera pixel grid: scrubs procedural noise into photographic probe-cam realism
  vec2 fragPx = gl_FragCoord.xy;
  vec2 cellCoord = fragPx;
  if (uPixelSize > 1.05) {
    vec2 cellIdx = floor(fragPx / uPixelSize);
    cellCoord = (cellIdx + 0.5) * uPixelSize;
  }
  vec2 ndc = (cellCoord / uRes) * 2.0 - 1.0;
  float aspect = uRes.x / max(uRes.y, 1.0);

  vec3 camFwd = normalize(vec3(sin(uLook.x) * cos(uLook.y), sin(uLook.y) + 0.055, cos(uLook.x) * cos(uLook.y)));
  vec3 camRight = normalize(cross(vec3(0.0, 1.0, 0.0), camFwd));
  vec3 camUp = cross(camFwd, camRight);
  vec3 rd = normalize(camFwd * 1.62 + camRight * (ndc.x * aspect) + camUp * ndc.y);

  vec3 sunDir = normalize(vec3(sin(uStarAz) * cos(uStarElev), sin(uStarElev), cos(uStarAz) * cos(uStarElev)));

  // 1. Evaluate upper sky dome
  vec3 skyCol = evaluateAtmosphere(rd, sunDir);
  float moonOcclude = 0.0;
  vec3 sib = evaluateSiblingMoon(rd, sunDir, moonOcclude);
  // Moon occludes background stars behind it, while foreground atmosphere glows cleanly in front of its nightside
  skyCol += backgroundStars(rd) * (1.0 - moonOcclude);
  skyCol += evaluatePlanetaryRings(rd, sunDir) * (1.0 - moonOcclude * 0.65);
  skyCol += evaluateAurora(rd);
  skyCol += evaluateHostStar(rd, sunDir);
  skyCol += sib;

  vec4 clouds = evaluateSkyClouds(rd, sunDir);
  skyCol = mix(skyCol, clouds.rgb, clouds.a);

  vec3 col = skyCol;

  // 2. Raymarch 3D alien surface / ocean / magma / planetary cloud deck below horizon
  if (rd.y < 0.16) {
    vec3 ro = vec3(0.0, 0.65, 0.0);
    float t = 0.6;
    float tMax = 56.0;
    bool hit = false;

    bool hasFlatPlane = (uBiome > 0.5 && uBiome < 1.5)  // lava lake
                     || (uBiome > 2.5 && uBiome < 5.5); // ocean, ice, hycean
    float planeY = (uBiome > 4.5 && uBiome < 5.5) ? -0.30 : -0.35;
    float tPlane = (hasFlatPlane && rd.y < -0.002) ? (planeY - ro.y) / rd.y : 1e5;

    // Skip terrain raymarching on endless global Hycean ocean (uBiome == 5)
    bool marchTerrain = !(uBiome > 4.5 && uBiome < 5.5);
    if (marchTerrain) {
      for (int i = 0; i < 42; i++) {
        vec3 p = ro + rd * t;
        float h = terrainHeight(p.xz);
        float d = p.y - h;
        if (d < 0.015 * t) {
          hit = true;
          break;
        }
        t += max(0.08, d * 0.56);
        if (t > tMax || t > tPlane + 0.1) break;
      }
      if (hit) {
        float tA = max(0.2, t - 0.55);
        float tB = t;
        for (int j = 0; j < 4; j++) {
          float tM = 0.5 * (tA + tB);
          vec3 pM = ro + rd * tM;
          if (pM.y - terrainHeight(pM.xz) < 0.0) tB = tM;
          else tA = tM;
        }
        t = 0.5 * (tA + tB);
      }
    }

    vec3 fogCol = evaluateAtmosphere(normalize(vec3(rd.x, 0.018, rd.z)), sunDir);
    float fogStrength = clamp(uAtmoThick * (0.62 + 0.35 * uHaze), 0.0, 0.94);

    if (hasFlatPlane && tPlane > 0.0 && tPlane < tMax && (!hit || tPlane < t)) {
      vec3 pos = ro + rd * tPlane;
      float fogF = (1.0 - exp(-tPlane * (0.040 + 0.025 * uHaze))) * fogStrength;

      if (uBiome > 0.5 && uBiome < 1.5) {
        // 1: MAGMA OCEAN — cooling black basalt plates cracked by glowing lava rivers
        float flow = fbm2(pos.xz * 0.55 + vec2(uTime * 0.035, -uTime * 0.025) + vec2(uSeed * 0.2));
        float ridge1 = 1.0 - abs(noise2(pos.xz * 1.15 + vec2(flow * 1.9)) * 2.0 - 1.0);
        float ridge2 = 1.0 - abs(noise2(pos.xz * 2.40 - vec2(flow * 1.2)) * 2.0 - 1.0);
        float crack = max(smoothstep(0.68, 0.95, ridge1), smoothstep(0.76, 0.97, ridge2) * 0.72);
        vec3 magma = mix(vec3(0.68, 0.05, 0.004), vec3(1.0, 0.38, 0.04), pow(crack, 1.5)) * (0.85 + 0.95 * crack);
        vec3 crust = vec3(0.024, 0.012, 0.012) + vec3(0.08, 0.02, 0.01) * flow + uStarColor * 0.03 * max(0.0, sunDir.y);
        vec3 surf = mix(crust, magma, smoothstep(0.08, 0.65, crack));
        col = mix(surf, fogCol, fogF * 0.76);
      } else if (uBiome > 3.5 && uBiome < 4.5) {
        // 4: GLACIAL ICE PLAIN — wind-scoured crystalline sapphire ice sheet + specular glint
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
        float spec = pow(max(0.0, dot(n, H)), 72.0) * 1.55;
        float cracks = smoothstep(0.86, 0.96, 1.0 - abs(noise2(pos.xz * 0.95 + vec2(uSeed)) * 2.0 - 1.0));
        vec3 iceBase = vec3(0.06, 0.14, 0.26) + vec3(0.28, 0.56, 0.82) * cracks * 0.42;
        vec3 iceCol = mix(iceBase, reflSky, fres * 0.66) + mix(vec3(0.85, 0.95, 1.0), uStarColor, 0.40) * spec;
        col = mix(iceCol, fogCol, fogF * 0.72);
      } else {
        // 3 (TEMPERATE OCEAN) & 5 (HYCEAN SUPER-STEAM OCEAN) — organic multi-octave FBM ocean swells (zero grid!)
        bool isHycean = uBiome > 4.5;
        vec2 wp = pos.xz * (isHycean ? 0.65 : 0.78);
        vec2 tFlow1 = vec2(uTime * 0.18, -uTime * 0.12);
        vec2 tFlow2 = vec2(-uTime * 0.14, uTime * 0.21);
        float eW = 0.06 + tPlane * 0.004;
        float hC = fbm2(wp + tFlow1) * 0.65 + fbm2Fast(wp * 2.35 + tFlow2) * 0.35;
        float hX = fbm2(wp + vec2(eW, 0.0) + tFlow1) * 0.65 + fbm2Fast((wp + vec2(eW, 0.0)) * 2.35 + tFlow2) * 0.35;
        float hZ = fbm2(wp + vec2(0.0, eW) + tFlow1) * 0.65 + fbm2Fast((wp + vec2(0.0, eW)) * 2.35 + tFlow2) * 0.35;
        float chop = isHycean ? 1.65 : 1.05;
        vec3 n = normalize(vec3((hC - hX) / eW * 0.16 * chop, 1.0, (hC - hZ) / eW * 0.16 * chop));

        float ndv = max(0.02, dot(n, -rd));
        float fres = 0.04 + 0.96 * pow(1.0 - ndv, 4.4);
        vec3 reflRd = reflect(rd, n);
        reflRd.y = max(reflRd.y, 0.015);
        vec3 reflSky = evaluateAtmosphere(reflRd, sunDir);

        vec3 H = normalize(sunDir - rd);
        float ndh = max(0.0, dot(n, H));
        float specTight = pow(ndh, isHycean ? 78.0 : 120.0) * 2.4;
        float specBroad = pow(ndh, 16.0) * 0.38;
        vec3 deepWater = isHycean ? vec3(0.004, 0.044, 0.068) : vec3(0.005, 0.022, 0.052);
        float foam = isHycean ? smoothstep(0.64, 0.82, hC) * 0.18 : 0.0;
        vec3 waterCol = mix(deepWater, reflSky, fres * 0.72)
                      + vec3(0.55, 0.80, 0.88) * foam * (0.25 + 0.75 * max(0.0, sunDir.y))
                      + mix(uStarColor, vec3(1.0, 0.96, 0.88), 0.32) * (specTight + specBroad);
        col = mix(waterCol, fogCol, fogF * (isHycean ? 0.72 : 0.65));
      }
    } else if (hit) {
      vec3 pos = ro + rd * t;
      vec3 n = terrainNormal(pos.xz, 0.038 + t * 0.0075);
      float ndl = max(0.0, dot(n, sunDir));
      float backRim = pow(max(0.0, dot(normalize(vec3(-n.x, n.y, -n.z)), sunDir)), 2.5) * smoothstep(-0.35, 0.65, pos.y);
      float fogF = (1.0 - exp(-t * (0.036 + 0.022 * uHaze))) * fogStrength;
      float micro = fbm2Fast(pos.xz * 2.8 + vec2(uSeed * 0.1));

      vec3 albedo;
      vec3 emissive = vec3(0.0);

      if (uBiome < 0.5) {
        // 0: AIRLESS CRATERED REGOLITH — charcoal-basalt & dusty iron-grey craters, harsh lighting!
        float dust = fbm2Fast(pos.xz * 0.55 + vec2(uSeed * 0.3));
        vec3 darkBasalt = vec3(0.048, 0.046, 0.052);
        vec3 ejectaGrey = vec3(0.22, 0.21, 0.225);
        albedo = mix(darkBasalt, ejectaGrey, smoothstep(0.28, 0.82, micro * 0.6 + dust * 0.5));
        // Harsh lunar lighting: almost zero ambient fill on shadowed crater walls!
        vec3 sunLight = uStarColor * (1.42 * pow(ndl, 0.92));
        vec3 surf = albedo * (sunLight + vec3(0.012, 0.014, 0.020));
        col = surf;
      } else {
        if (uBiome < 1.5) {
          // 1: Volcanic basalt caldera mountains with glowing magma underglow
          albedo = mix(vec3(0.026, 0.015, 0.015), vec3(0.068, 0.030, 0.022), micro);
          float lavaUnderglow = clamp(1.0 - pos.y * 0.85, 0.0, 1.0) * max(0.0, -n.y * 0.5 + 0.5);
          emissive = vec3(0.88, 0.20, 0.03) * lavaUnderglow * 0.48;
        } else if (uBiome < 2.5) {
          // 2: Venusian golden-ochre sulfuric cloud deck
          float crest = smoothstep(-0.92, 0.72, pos.y);
          float sh = clamp(dot(n, sunDir) * 0.5 + 0.5, 0.0, 1.0);
          vec3 deepAcid = vec3(0.09, 0.045, 0.014);
          vec3 ochreTop = vec3(0.56, 0.38, 0.14);
          albedo = mix(deepAcid, ochreTop, pow(crest, 1.15) * (0.45 + 0.55 * sh));
          float fwd = pow(max(0.0, dot(rd, sunDir)), 2.6) * crest;
          emissive = uMieTint * fwd * 0.45;
        } else if (uBiome < 3.5) {
          // 3: Temperate coastal rocky islands (or frozen snow-rimmed terminator shore if tidally locked!)
          vec3 rock = mix(vec3(0.026, 0.034, 0.045), vec3(0.085, 0.095, 0.105), micro);
          vec3 snowIce = mix(vec3(0.35, 0.52, 0.68), vec3(0.72, 0.82, 0.90), micro);
          float snowMask = uTidallyLocked * smoothstep(0.15, 0.65, n.y) * smoothstep(-0.25, 0.35, pos.y);
          albedo = mix(rock, snowIce, snowMask * 0.72);
        } else if (uBiome < 4.5) {
          // 4: Glacial sapphire ice peaks
          albedo = mix(vec3(0.08, 0.19, 0.34), vec3(0.48, 0.68, 0.88), smoothstep(0.30, 0.90, n.y) * micro);
          emissive = vec3(0.08, 0.22, 0.42) * backRim * 0.42;
        } else if (uBiome < 6.5) {
          // 6: ICE GIANT / SUB-NEPTUNE banded cerulean/turquoise/cream ammonia-methane cloud deck
          float crest = smoothstep(-1.12, 0.78, pos.y);
          float bandStripe = 0.5 + 0.5 * sin(pos.z * 0.55 + micro * 1.4);
          float sh = clamp(dot(n, sunDir) * 0.5 + 0.5, 0.0, 1.0);
          vec3 canyonCol = mix(vec3(0.012, 0.048, 0.115), vec3(0.024, 0.085, 0.140), bandStripe);
          vec3 midBand = mix(vec3(0.06, 0.24, 0.38), vec3(0.24, 0.40, 0.52), bandStripe);
          vec3 creamTop = mix(vec3(0.55, 0.78, 0.88), uStarColor * 0.82, 0.42);
          albedo = mix(canyonCol, midBand, crest * 0.80);
          albedo = mix(albedo, creamTop, pow(crest, 1.55) * sh);
          float fwd = pow(max(0.0, dot(rd, sunDir)), 3.0) * pow(crest, 1.35);
          emissive = mix(uMieTint, creamTop, 0.35) * (fwd * 0.62 + backRim * 0.35);
        } else {
          // 7: HOT / ULTRA-HOT GAS GIANT glowing silicate/iron storm clouds + lightning!
          float crest = smoothstep(-1.18, 0.88, pos.y);
          float trough = 1.0 - crest;
          float sh = clamp(dot(n, sunDir) * 0.5 + 0.5, 0.0, 1.0);
          vec3 stormDark = vec3(0.032, 0.014, 0.052);
          vec3 stormMid = vec3(0.16, 0.055, 0.11);
          vec3 rimLit = mix(uStarColor * 0.85, vec3(0.75, 0.42, 0.95), 0.30);
          albedo = mix(stormDark, stormMid, crest * 0.75);
          albedo = mix(albedo, rimLit * 0.65, pow(crest, 1.6) * sh);
          // Deep thermal interior glow radiating up through silicate cloud canyons!
          float heatGlow = pow(trough, 2.3) * (0.65 + 0.35 * micro);
          vec3 thermal = mix(vec3(0.82, 0.14, 0.02), vec3(1.0, 0.48, 0.08), micro) * heatGlow * 0.85;
          // Periodic deep-cloud electrical storm flashes
          float boltCell = hash21(floor(pos.xz * 0.28) + floor(uTime * 1.4));
          float flash = step(0.965, boltCell) * pow(fract(uTime * 1.4), 3.0) * trough * uLightning;
          vec3 boltCol = vec3(0.55, 0.78, 1.0) * flash * 2.4;
          float fwd = pow(max(0.0, dot(rd, sunDir)), 3.2) * pow(crest, 1.4);
          emissive = thermal + boltCol + rimLit * (fwd * 0.55 + backRim * 0.36);
        }

        vec3 sunLight = uStarColor * (1.15 * ndl + 0.30 * backRim);
        vec3 skyAmb = fogCol * (0.22 + 0.16 * n.y);
        vec3 surf = albedo * (sunLight + skyAmb) + emissive;
        float edgeBlend = max(fogF * 0.62, smoothstep(tMax * 0.68, tMax, t));
        col = mix(surf, fogCol, edgeBlend);
      }
    }
  }

  // Subtle horizon atmospheric glow ribbon (suppressed on airless worlds)
  if (uAtmoThick > 0.05) {
    float hGlow = exp(-abs(rd.y) * (17.0 / max(uScaleH, 0.55))) * pow(max(0.0, dot(rd, sunDir)), 2.3);
    col += uMieTint * hGlow * 0.18 * clamp(uAtmoThick, 0.0, 1.2);
  }

  // ACES Filmic Tone Mapping + sRGB gamma + subtle cinema vignette
  col = acesFilmic(col * 1.12);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  vec2 vigUv = cellCoord / uRes;
  float vig = 1.0 - 0.24 * dot(vigUv - 0.5, vigUv - 0.5);
  col *= vig;

  // Subtle deep-space probe sensor finish: fine ordered micro-dither + faint CMOS grain
  if (uPixelSize > 1.05) {
    vec2 cellIdx = floor(fragPx / uPixelSize);
    float dither = bayer4(cellIdx);
    // Gentle 42-level per-channel sensor quantization + subtle optical CMOS micro-grain
    col = floor(clamp(col + dither * (1.0 / 42.0), 0.0, 1.0) * 42.0 + 0.5) / 42.0;
    float grain = (hash21(cellIdx + vec2(floor(uTime * 12.0) * 0.13, uSeed * 0.37)) - 0.5) * 0.022;
    // Ultra-faint sensor row modulation (barely perceptible probe scan feel)
    float rowMod = 1.0 - 0.028 * mod(cellIdx.y, 2.0);
    col = clamp((col + grain) * rowMod, 0.0, 1.0);
  }

  outColor = vec4(col, 1.0);
}
`;

/**
 * Compute full physically motivated atmospheric scattering, retention, scale height,
 * and world archetype model for any TESS candidate / planet from its telemetry.
 */
export function computeAtmosphereSkyModel(info, priorOverride = 'auto') {
  const pl = info?.primary || null;
  const teff = clamp(info?.teff || 4200, 2600, 10500);
  const sCol = starColorFromTeff(teff);
  const aAu = pl?.aAu || info?.hzInnerAu || 0.25;
  const rStarAu = (info?.radiusRsun || 0.5) / 215.032;
  const angDiamDeg = 2 * Math.atan(rStarAu / Math.max(1e-4, aAu)) * (180 / Math.PI);
  const earthSunDeg = 0.533;
  const ratioVsSun = angDiamDeg / earthSunDeg;

  const rp = clamp(pl?.rp ?? 1.25, 0.2, 16.0);
  const teq = clamp(pl?.teq ?? 285, 80, 2800);
  const seff = pl?.seff ?? 1.0;
  const seed = (Number(String(info?.target?.ticId || '2457').replace(/\D/g, '')) || 2457) % 997;

  // Unified Hill-sphere, ring stability & Cosmic Shoreline physics model
  const pm = evaluatePlanetPhysicalModel({
    rp,
    teq,
    seff,
    periodDays: pl?.periodDays ?? null,
    aAu,
    mStar: info?.mStar || 0.55,
    massEarth: pl?.estMassEarth ?? null,
    gEarth: pl?.estGravityG ?? null,
    seed,
  });
  const gEarth = pm.gEarth;
  const vEscKms = pm.vEscKms;
  const shorelineRatio = pm.shorelineRatio;

  // Choose physically plausible default atmosphere prior when priorOverride === 'auto'
  let prior = priorOverride && priorOverride !== 'auto' ? priorOverride : null;
  if (!prior) {
    if (rp >= 4.2 || (rp >= 2.25 && teq >= 880)) {
      prior = teq >= 820 ? 'alkali' : 'h2he';
    } else if (rp >= 2.25) {
      // Sub-Neptune / Ice Giant: warm hazy (520–880 K) vs methane-rich H2/He
      prior = (teq >= 520 && teq <= 820 && (seed % 3 === 0)) ? 'hazy' : 'h2he';
    } else if (rp >= 1.60 && teq >= 245 && teq <= 560) {
      prior = 'steam';
    } else if (teq >= 900) {
      prior = 'airless'; // Magma ocean with thin volcanic/silicate vapor
    } else if (rp < 1.65 && shorelineRatio > 8.5) {
      prior = 'airless'; // Stripped bare rocky world (super-Mercury / sub-Earth)
    } else if (teq > 370) {
      prior = 'hazy'; // Venusian thick sulfuric/CO2 shroud
    } else {
      prior = 'n2co2'; // Temperate / glacial terrestrial N2-O2-CO2
    }
  }

  // Mean molecular weight (amu) + physical scale height H = k_B*Teq / (mu*m_H*g)
  const muMap = { airless: 44.0, n2co2: 28.5, steam: 18.0, hazy: 36.0, h2he: 2.35, alkali: 2.40 };
  const mu = muMap[prior] ?? 28.0;
  const scaleHeightKm = prior === 'airless' && teq < 900
    ? 0.0
    : (1.380649e-23 * teq) / (mu * 1.6735575e-27 * (gEarth * 9.80665)) / 1000;

  // Determine 8 distinct 3D world archetypes (0..7)
  let biomeId = 3;
  let biomeName = 'ocean';
  let biomeTag = 'TEMPERATE OCEAN';

  if (prior === 'airless') {
    if (teq >= 900) {
      biomeId = 1; biomeName = 'lava'; biomeTag = 'MAGMA OCEAN';
    } else {
      biomeId = 0; biomeName = 'airless'; biomeTag = 'AIRLESS CRATERED ROCK';
    }
  } else if (prior === 'alkali') {
    biomeId = 7; biomeName = 'hotgiant'; biomeTag = 'HOT GIANT STRATOSPHERE';
  } else if (prior === 'h2he') {
    if (teq >= 880) {
      biomeId = 7; biomeName = 'hotgiant'; biomeTag = 'HOT GIANT STRATOSPHERE';
    } else {
      biomeId = 6; biomeName = 'icegiant'; biomeTag = rp >= 4.0 ? 'GAS GIANT CLOUD DECK' : 'SUB-NEPTUNE CLOUD DECK';
    }
  } else if (prior === 'steam') {
    biomeId = 5; biomeName = 'hycean'; biomeTag = 'HYCEAN STEAM OCEAN';
  } else if (prior === 'hazy') {
    biomeId = 2; biomeName = 'venus'; biomeTag = rp >= 2.2 ? 'HAZY SUB-NEPTUNE DECK' : 'VENUSIAN SULFUR SHROUD';
  } else {
    // n2co2 terrestrial
    if (teq >= 900) {
      biomeId = 1; biomeName = 'lava'; biomeTag = 'VOLCANIC CALDERA';
    } else if (teq < 195) {
      biomeId = 4; biomeName = 'ice'; biomeTag = 'GLACIAL ICE PLAIN';
    } else if (teq <= 375) {
      biomeId = 3; biomeName = 'ocean'; biomeTag = pl?.likelyTidallyLocked ? 'EYEBALL OCEAN WORLD' : 'TEMPERATE OCEAN';
    } else {
      biomeId = 2; biomeName = 'venus'; biomeTag = 'ARID CO₂ SHROUD';
    }
  }

  // Optical thickness, haze, and normalized scale height stretch
  let atmoThick = 0.78;
  let haze = 0.20;
  let atmosLabel = 'N₂/O₂ RAYLEIGH';
  let retentionTag = shorelineRatio > 8.5 ? 'STRIPPED / TENUOUS' : (shorelineRatio > 1.8 ? 'SECONDARY ATMOS' : 'RETAINED ENVELOPE');

  if (biomeId === 0) {
    atmoThick = 0.0; haze = 0.0; atmosLabel = 'VACUUM / EXOSPHERE'; retentionTag = 'AIRLESS (XUV STRIPPED)';
  } else if (biomeId === 1) {
    atmoThick = 0.42; haze = 0.45; atmosLabel = 'SiO / SO₂ VOLCANIC VAPOR'; retentionTag = 'OUTGASSED PLUME';
  } else if (biomeId === 2) {
    atmoThick = 1.28; haze = 0.86; atmosLabel = 'CO₂ + H₂SO₄ THOLIN HAZE'; retentionTag = 'SUPER-DENSE SHROUD';
  } else if (biomeId === 3) {
    atmoThick = shorelineRatio > 2.2 ? 0.52 : 0.82; haze = 0.16; atmosLabel = 'N₂/O₂/CO₂ RAYLEIGH';
  } else if (biomeId === 4) {
    atmoThick = 0.65; haze = 0.12; atmosLabel = 'N₂/CH₄ COLD RAYLEIGH';
  } else if (biomeId === 5) {
    atmoThick = 1.05; haze = 0.36; atmosLabel = 'H₂O STEAM / HYCEAN'; retentionTag = 'THICK VAPOR ENVELOPE';
  } else if (biomeId === 6) {
    atmoThick = 1.18; haze = 0.24; atmosLabel = 'H₂/He + CH₄ METHANE'; retentionTag = 'DEEP GAS ENVELOPE';
  } else {
    atmoThick = 1.24; haze = 0.38; atmosLabel = 'H₂/He + Na/K ALKALI'; retentionTag = 'SUPERHEATED ENVELOPE';
  }

  const scaleH = clamp(0.65 + Math.log10(Math.max(5, scaleHeightKm + 5)) * 0.55, 0.55, 1.85);

  // ---- True Spectral Sky Colors: Star Planck RGB × λ^-4 Rayleigh × Gas Absorption ----
  const sr = sCol.rgb[0];
  const sg = sCol.rgb[1];
  const sb = sCol.rgb[2];
  const coolFactor = clamp((5500 - teff) / 2500, 0, 1);

  let zenithCol;
  let midCol;
  let horizCol;
  let mieTint;

  if (biomeId === 0) {
    // Airless vacuum
    zenithCol = [0.002, 0.003, 0.006];
    midCol = [0.002, 0.003, 0.006];
    horizCol = [0.004, 0.005, 0.009];
    mieTint = [sr * 0.25, sg * 0.25, sb * 0.25];
  } else if (biomeId === 1) {
    // Volcanic magma caldera: brooding ash smoke + crimson-ember horizon
    zenithCol = [0.015, 0.006, 0.010];
    midCol = [0.11, 0.025, 0.018];
    horizCol = [0.72, 0.17, 0.042];
    mieTint = [0.95, 0.32, 0.10];
  } else if (biomeId === 2) {
    // Venusian sulfuric / tholin haze: blue-absorbing butterscotch / honey-amber overcast
    zenithCol = [0.095 * sr, 0.052 * sg, 0.016 * sb];
    midCol = [0.28 * sr, 0.165 * sg, 0.048 * sb];
    horizCol = [0.72 * sr, 0.44 * sg, 0.14 * sb];
    mieTint = [0.96 * sr, 0.64 * sg, 0.24 * sb];
  } else if (biomeId === 3) {
    // Temperate N2/O2 Rayleigh: sapphire blue under G/K stars -> warm peach/rose-indigo under M-dwarfs!
    zenithCol = [
      clamp(0.008 + 0.022 * coolFactor, 0.006, 0.04),
      clamp(0.028 * sg - 0.010 * coolFactor, 0.010, 0.045),
      clamp(0.092 * sb - 0.032 * coolFactor, 0.030, 0.11),
    ];
    midCol = [
      clamp(0.045 * sr + 0.085 * coolFactor, 0.035, 0.16),
      clamp(0.115 * sg - 0.045 * coolFactor, 0.042, 0.15),
      clamp(0.285 * sb - 0.145 * coolFactor, 0.075, 0.32),
    ];
    horizCol = [
      clamp(0.54 * sr + 0.12 * coolFactor, 0.35, 0.74),
      clamp(0.32 * sg - 0.08 * coolFactor, 0.14, 0.42),
      clamp(0.20 * sb - 0.09 * coolFactor, 0.06, 0.28),
    ];
    mieTint = [0.92 * sr, 0.56 * sg, 0.30 * sb];
  } else if (biomeId === 4) {
    // Glacial Ice World: deep arctic cobalt zenith + crisp cyan-silver horizon
    zenithCol = [0.005, 0.018, 0.064];
    midCol = [0.032, 0.105, 0.245];
    horizCol = [0.26 * sr + 0.10, 0.48 * sg + 0.08, 0.72 * sb + 0.08];
    mieTint = [0.68 * sr + 0.20, 0.84 * sg + 0.12, 0.98 * sb];
  } else if (biomeId === 5) {
    // Hycean / Super-Steam Ocean: deep marine turquoise-cobalt zenith + luminous twilight teal horizon
    zenithCol = [0.004, 0.020 * sg + 0.008, 0.056 * sb + 0.014];
    midCol = [0.018 * sr + 0.010, 0.088 * sg + 0.022, 0.162 * sb + 0.032];
    horizCol = [0.24 * sr + 0.08, 0.34 * sg + 0.06, 0.38 * sb + 0.05];
    mieTint = [0.68 * sr + 0.12, 0.72 * sg + 0.08, 0.72 * sb + 0.06];
  } else if (biomeId === 6) {
    // Ice Giant / Sub-Neptune H2/He + CH4: methane absorbs red -> deep cerulean / teal-cyan sky!
    zenithCol = [0.004, 0.024, 0.072];
    midCol = [0.014, 0.108, 0.235];
    horizCol = [0.12 * sr + 0.05, 0.36 * sg + 0.06, 0.50 * sb + 0.10];
    mieTint = [0.50 * sr + 0.12, 0.76 * sg + 0.10, 0.90 * sb];
  } else {
    // Hot / Ultra-Hot Gas Giant: Na/K alkali removes yellow -> deep royal cobalt-violet sky + fiery horizon!
    zenithCol = [0.008, 0.004, 0.044];
    midCol = [0.044, 0.015, 0.135];
    horizCol = [0.38 * sr, 0.095 * sg + 0.025, 0.25 * sb + 0.09];
    mieTint = [0.82 * sr, 0.26 * sg + 0.05, 0.58 * sb + 0.10];
  }

  // Apparent star sizing + seed-varied geometry
  const sunRefRad = 0.024;
  const starAngRad = clamp(sunRefRad * Math.pow(Math.max(0.15, ratioVsSun), 0.58), 0.020, 0.195);
  const elevJitter = ((seed % 11) / 11 - 0.5) * 0.055;
  const baseElev = pl?.likelyTidallyLocked ? 0.032 : 0.065;
  const starElev = clamp(starAngRad * 0.62 + baseElev + elevJitter, 0.048, 0.22);
  const starAz = ((seed % 17) / 17 - 0.5) * 0.36;

  // Physically validated 3D planetary ring arc (NEVER on close-in/hot worlds where Hill sphere & PR drag clear rings!)
  const rings = pm.ringStrength;
  const ringIsIcy = pm.ringType === 'icy' ? 1.0 : 0.0;

  return {
    pl, sCol, aAu, angDiamDeg, ratioVsSun, rp, teq, seff, gEarth, vEscKms, shorelineRatio,
    hillRadiusRp: pm.hillRadiusRp, ringType: pm.ringType, ringReason: pm.ringReason,
    prior, mu, scaleHeightKm, scaleH,
    biomeId, biomeName, biomeTag, atmosLabel, retentionTag,
    atmoThick, haze, rings, ringIsIcy,
    lightning: biomeId === 7 ? 0.95 : (biomeId === 2 ? 0.35 : 0.0),
    zenithCol, midCol, horizCol, mieTint,
    seed, sunRefRad, starAngRad, starElev, starAz,
    aurora: (biomeId !== 0 && biomeId !== 1 && biomeId !== 2 && ((info?.flareCount || 0) > 0 || teff < 3900)) ? 1.0 : 0.0,
    sibling: (info?.allWorlds?.length || 0) > 1 ? 1.0 : 0.0,
    tidallyLocked: pm.tidallyLocked ? 1.0 : 0.0,
  };
}

export class WebGLSkyViewRenderer {
  constructor(glCanvas, hudCanvas, wrapEl = null, options = {}) {
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    this.wrapEl = wrapEl || glCanvas?.parentElement || null;
    this.interactive = options.interactive !== false;
    this.hudMode = options.hudMode || 'standard'; // 'standard' | 'thumb' | 'cinema'
    this.pixelFilter = options.pixelFilter !== false; // subtle spacecraft-sensor pixelation ON by default

    this.gl = null;
    this.prog = null;
    this.u = {};
    this.vao = null;
    this.ready = false;

    this._info = null;
    this._priorOverride = 'auto';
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
      'uSibling', 'uTidallyLocked', 'uZenithCol', 'uMidCol', 'uHorizCol',
      'uMieTint', 'uAtmoThick', 'uHaze', 'uScaleH', 'uRings', 'uRingIsIcy', 'uLightning', 'uPixelSize',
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

  setScene(info, priorOverride = 'auto') {
    this._info = info;
    this._priorOverride = priorOverride || 'auto';
    this._targetYaw = 0;
    this._targetPitch = 0;
    this._drawFrame(0);
    this.start();
  }

  renderOnce(info, priorOverride = 'auto') {
    this._info = info;
    this._priorOverride = priorOverride || 'auto';
    this._yaw = 0;
    this._pitch = 0;
    this._targetYaw = 0;
    this._targetPitch = 0;
    this._drawFrame(0);
  }

  describeScene(info, priorOverride = 'auto') {
    return computeAtmosphereSkyModel(info, priorOverride);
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

    const p = computeAtmosphereSkyModel(this._info, this._priorOverride);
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
    gl.uniform3f(this.u.uZenithCol, p.zenithCol[0], p.zenithCol[1], p.zenithCol[2]);
    gl.uniform3f(this.u.uMidCol, p.midCol[0], p.midCol[1], p.midCol[2]);
    gl.uniform3f(this.u.uHorizCol, p.horizCol[0], p.horizCol[1], p.horizCol[2]);
    gl.uniform3f(this.u.uMieTint, p.mieTint[0], p.mieTint[1], p.mieTint[2]);
    gl.uniform1f(this.u.uAtmoThick, p.atmoThick);
    gl.uniform1f(this.u.uHaze, p.haze);
    const pixelCss = !this.pixelFilter ? 1.0
      : this.hudMode === 'cinema' ? 2.8
      : this.hudMode === 'thumb' ? 1.5
      : 1.9;
    const pixelPhys = this.pixelFilter ? Math.max(2.0, Math.round(pixelCss * dpr)) : 1.0;

    gl.uniform1f(this.u.uScaleH, p.scaleH);
    gl.uniform1f(this.u.uRings, p.rings);
    gl.uniform1f(this.u.uRingIsIcy, p.ringIsIcy);
    gl.uniform1f(this.u.uLightning, p.lightning);
    gl.uniform1f(this.u.uPixelSize, pixelPhys);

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

    // Top-left 3D badge
    const badgeTxt = isCinema ? '3D · DRAG TO LOOK · DBL-CLICK RESET' : '3D · DRAG LOOK';
    ctx.font = isCinema ? '9px "JetBrains Mono", monospace' : '6.8px "JetBrains Mono", monospace';
    const bw = ctx.measureText(badgeTxt).width + 12;
    const bh = isCinema ? 18 : 13;
    ctx.fillStyle = 'rgba(5, 8, 15, 0.54)';
    ctx.fillRect(isCinema ? 10 : 6, isCinema ? 10 : 6, bw, bh);
    ctx.fillStyle = 'rgba(125, 211, 252, 0.92)';
    ctx.fillText(badgeTxt, isCinema ? 16 : 10, isCinema ? 22 : 14.8);

    if (isCinema) return;

    // Compact Dossier card frosted bottom telemetry caption strip
    ctx.fillStyle = 'rgba(5, 8, 14, 0.78)';
    ctx.fillRect(0, h - 29, w, 29);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 29);
    ctx.lineTo(w, h - 29);
    ctx.stroke();

    ctx.fillStyle = COLORS.ink;
    ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
    ctx.fillText(`APPARENT SKY SIZE: ${p.angDiamDeg.toFixed(2)}° (${p.ratioVsSun.toFixed(1)}× WIDER THAN SUN)`, 8, h - 17);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    const hTxt = p.scaleHeightKm > 0.5 ? ` · H≈${Math.round(p.scaleHeightKm)}km` : ' · VACUUM';
    ctx.fillText(
      p.pl
        ? `P${p.pl.passNum} · ${p.biomeTag} · ${p.atmosLabel}${hTxt}`
        : `HZ MODEL · ${p.biomeTag} · ${p.atmosLabel}${hTxt}`,
      8,
      h - 6
    );
  }
}
