// ============================================================================
// Exoplanet.md — Panel B: Cinema-Grade True 3D Raytraced WebGL2 Star-System Stage
// Features:
//   - Shared 3D Perspective Camera (GLSL Raytracer + 2D Projected HUD Vectors)
//   - True 3D Volumetric Stellar Corona (6-Step World-Space Raymarch, True 3D Parallax
//     Polar Plumes, Eclipse Shadow Shafts Through Corona, Spicules & Arched H-Alpha Loops)
//   - Next-Gen Bump-Mapped Exoplanets + True Volumetric Atmosphere Shells:
//       * Tidally Locked Eyeball HZ Worlds (Sub-stellar Ocean + Coastal Shelves + Storm Cap + Ice Nightside)
//       * Rotating Temperate Worlds (Bump Continents + Specular Oceans + Cloud Shadows)
//       * Shimmering Polar Auroral Ovals on Magnetized Nightside Poles (Modulated by Flares!)
//       * Lava Worlds (>620K): Sub-stellar Magma Ocean + Tectonic Fissures + Escaping Tail
//       * Sub-Neptunes (>1.95 R⊕): Super-Rotating Jets + Storm Oval + Tilted Rings Casting
//         Real Striped Ring Shadows Across the Planet's Cloud Tops + Warm Ring-Shine!
//       * 3D Sweeping Atmospheric Photoevaporation Comet Tails on Hot Worlds (>720K)
//       * 3D Roche-Lobe Luminous Plasma Bridge in Eclipsing Binary (EB) Mode
//       * Backlit Chromatic Transmission Spectroscopy Halo During Transit
//   - Smart Lit-Crescent Auto-Tracking + 3D Orbital Velocity Vector (v_orb km/s)
//   - Live T1-T4 Transit Contact Phase + AU Scale Ticks + Mobile Pinch-to-Zoom
//   - ACES Filmic Tone Mapping + Restrained Optical Ghost + Seamless 2D Fallback
// ============================================================================

import { computeStarTelemetry } from './astro-calc.js';
import { evaluatePlanetPhysicalModel } from './planet-physics.js';
import {
  COLORS,
  clamp,
  classifyStellarArchetype,
  escapeHtml,
  fmtNum,
  getBestPass,
  safeNum,
  setupHiDPICanvas,
  starColorFromTeff,
} from './constants.js';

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
uniform vec2 uCenterPx;
uniform float uFocalPx;
uniform float uTime;

uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;

uniform vec3 uStarColor;
uniform vec2 uLimb;
uniform float uStarRadius;
uniform float uStarSpin;
uniform float uSpotted;
uniform float uFlareBoost;
uniform float uPixelCrt;
uniform float uWarpPulse;
uniform float uTransitDim;
uniform vec2 uHzBounds; // (innerR, outerR) in world units; x <= 0 disables HZ ring
uniform vec4 uStarPhys; // x=granScale, y=granContrast, z=limbRedden, w=starKindId (0:M,1:K/G,2:F/A/B,3:Giant,4:WD,5:Pulsar)
uniform float uJetStrength; // >0 only on explicit pulsar / compact-jet targets

// Up to 3 raytraced orbiting bodies
// uBodyKind: 0=none, 1=planet, 2=EB companion star, 3=translucent sibling ghost
uniform vec3 uBodyPos[3];
uniform vec3 uBodyVel[3];
uniform float uBodyRadius[3];
uniform float uBodyKind[3];
uniform vec3 uBodyColor[3];
uniform float uBodyTeq[3];
uniform float uBodyRpEarth[3];
uniform float uBodyTidal[3];
uniform float uBodySeed[3];
uniform float uBodyOrbitR[3];
uniform vec4 uBodyPhys[3]; // x=ringStrength, y=ringIsIcy, z=atmoRetained, w=photoEvap

const vec3 RING_NORM = vec3(0.1818, 0.9495, -0.2545); // normalized tilted ring plane normal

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
    mix(mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise3(p);
    p = p * 2.08 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return v;
}

float fbm4(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.12 + vec3(4.3, 9.1, 2.7);
    a *= 0.5;
  }
  return v;
}

// Fast 3D cellular convective granulation (bright polygonal cells + dark intergranular lanes)
float ridgedGranules(vec3 p) {
  float n1 = 1.0 - abs(noise3(p) * 2.0 - 1.0);
  float n2 = 1.0 - abs(noise3(p * 2.15 + vec3(7.1, 3.3, 5.9)) * 2.0 - 1.0);
  return pow(clamp(n1 * 0.65 + n2 * 0.35, 0.0, 1.0), 1.65);
}

vec2 hitSphere(vec3 ro, vec3 rd, vec3 center, float rad) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - rad * rad;
  float h = b * b - c;
  if (h < 0.0) return vec2(-1.0);
  float sq = sqrt(h);
  return vec2(-b - sq, -b + sq);
}

vec3 rotY(vec3 p, float ang) {
  float c = cos(ang);
  float s = sin(ang);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}

// ACES-inspired filmic curve preserving rich stellar & atmospheric chroma
vec3 acesFilmic(vec3 x) {
  const float a = 2.45;
  const float b = 0.03;
  const float c = 2.38;
  const float d = 0.58;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// 3-Shell Deep Space Starfield + Galactic Dust Rift + Subtle Nebular Glow + Warp-Lock Streak
vec3 sampleStarfield(vec3 rd, vec2 ndc) {
  vec3 bg = vec3(0.0220, 0.0295, 0.0455);

  float galAxis = abs(rd.y * 0.76 + rd.x * 0.46 - rd.z * 0.18);
  float galBand = exp(-galAxis * 4.6);
  float galDust = fbm3(rd * 5.0 + vec3(1.7, 3.1, 0.9));
  float darkRift = smoothstep(0.32, 0.68, fbm3(rd * 8.5 + vec3(4.2, 1.1, 6.4)));
  vec3 nebTint = mix(vec3(0.014, 0.025, 0.048), vec3(0.036, 0.022, 0.048), galDust);
  bg += nebTint * galBand * (0.55 + 0.85 * galDust) * (1.0 - 0.48 * darkRift * exp(-galAxis * 12.0));

  vec3 sampleRd = rd;
  if (uWarpPulse > 0.01) {
    sampleRd = normalize(rd - uCamFwd * uWarpPulse * 0.15 * length(ndc));
  }

  // Shell 1: Bright foreground reference stars (with spectral tints & micro cross-glint)
  vec3 p1 = sampleRd * 84.0;
  vec3 id1 = floor(p1);
  vec3 f1 = fract(p1) - 0.5;
  float h1 = hash31(id1);
  if (h1 > 0.967) {
    float d1 = length(f1);
    float core = smoothstep(0.22, 0.015, d1) * smoothstep(0.967, 0.998, h1);
    float spike = (exp(-abs(f1.x) * 28.0) * exp(-abs(f1.y) * 5.5) + exp(-abs(f1.y) * 28.0) * exp(-abs(f1.x) * 5.5))
      * smoothstep(0.988, 0.999, h1) * 0.35;
    float tw = 0.88 + 0.12 * sin(uTime * (1.7 + h1 * 4.2) + h1 * 50.0);
    vec3 tint = mix(vec3(0.68, 0.85, 1.0), vec3(1.0, 0.84, 0.64), fract(h1 * 43.1));
    bg += tint * (core * 0.96 + spike) * tw * (1.0 + uWarpPulse * 0.70);
  }

  // Shell 2: Mid-field stars
  vec3 p2 = sampleRd * 158.0 + vec3(19.3, 41.7, 7.1);
  vec3 id2 = floor(p2);
  vec3 f2 = fract(p2) - 0.5;
  float h2 = hash31(id2);
  if (h2 > 0.973) {
    float d2 = length(f2);
    float spark2 = smoothstep(0.25, 0.025, d2) * smoothstep(0.973, 0.999, h2);
    vec3 tint2 = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.92, 0.80), fract(h2 * 19.7));
    bg += tint2 * spark2 * 0.54;
  }

  // Shell 3: Fine faint star dust concentrated along galactic plane
  vec3 p3 = sampleRd * 265.0 + vec3(61.1, 12.4, 33.8);
  vec3 id3 = floor(p3);
  vec3 f3 = fract(p3) - 0.5;
  float h3 = hash31(id3);
  if (h3 > 0.971) {
    float d3 = length(f3);
    float spark3 = smoothstep(0.29, 0.035, d3) * (0.20 + 0.52 * galBand);
    bg += vec3(0.72, 0.81, 0.95) * spark3 * 0.36;
  }

  return bg;
}

// Archetype-Aware Domain-Warped Photosphere (Supergranular Giant, Convective M/K/G, Smooth Radiative F/A/B, WD/Pulsar)
vec3 shadeStarSurface(vec3 n, vec3 viewDir, vec3 baseColor, vec2 limb, float spin, float spotted) {
  vec3 ns = rotY(n, spin);
  float granScale = max(4.0, uStarPhys.x);
  float granContrast = clamp(uStarPhys.y, 0.25, 1.45);
  float limbRed = clamp(uStarPhys.z, 0.05, 1.0);
  float starKind = uStarPhys.w;

  // Slower boiling on massive low-gravity Red Giants; crisper shimmer on hot radiative stars
  float boilSpeed = (starKind > 2.5 && starKind < 3.5) ? 0.08 : 0.15;
  float t = uTime * boilSpeed;
  float macroScale = granScale * 0.34;

  vec3 q = vec3(
    fbm3(ns * (macroScale * 0.72) + vec3(t, -t * 0.6, 0.0)),
    fbm3(ns * (macroScale * 0.72) + vec3(5.2, 1.3, 2.8) - vec3(0.0, t * 0.8, t * 0.5)),
    fbm3(ns * (macroScale * 0.72) + vec3(2.1, 7.4, 4.1) + vec3(-t * 0.5, 0.0, t * 0.7))
  );
  float macroFlow = fbm4(ns * macroScale + 0.58 * q);
  float cells = ridgedGranules(ns * granScale + q * 1.35 + vec3(t * 0.5, -t * 0.3, t * 0.2));
  float gran = mix(macroFlow, cells, 0.50);
  gran = clamp(0.5 + (gran - 0.5) * granContrast, 0.0, 1.0);

  float mu = clamp(dot(n, viewDir), 0.0, 1.0);
  float om = 1.0 - mu;
  float ld = clamp(1.0 - limb.x * om - limb.y * om * om, 0.16, 1.0);

  // Physical spectral limb-reddening (strong on cool M/K & Red Giants; crisp ice-blue on hot A/B/WD!)
  vec3 limbShiftTarget = (starKind > 1.5 && starKind < 2.5) || starKind > 3.5
    ? baseColor * vec3(0.84, 0.92, 1.14)
    : baseColor * vec3(1.10, 0.60, 0.32);
  vec3 limbWarm = mix(baseColor, limbShiftTarget, pow(om, 1.55) * limbRed);
  vec3 hotCore = mix(limbWarm, vec3(1.0, 0.99, 0.96), 0.50 * smoothstep(0.42, 0.86, gran) * (0.45 + 0.55 * mu));
  vec3 darkLane = limbWarm * mix(0.62, 0.30, clamp(granContrast * 0.82, 0.0, 1.0));
  vec3 surf = mix(darkLane, hotCore, smoothstep(0.16, 0.78, gran)) * ld * 1.20;

  // von Zeipel polar gravity brightening on hot radiative F/A/B stars (brighter hotter poles!)
  if (starKind > 1.5 && starKind < 2.5) {
    float poleBright = pow(abs(n.y), 2.2) * 0.18;
    surf += vec3(0.75, 0.88, 1.0) * poleBright * ld;
  }

  // Bright magnetic network faculae near the limb (convective cool/solar stars)
  if (starKind < 1.5 || (starKind > 2.5 && starKind < 3.5)) {
    float facNet = smoothstep(0.68, 0.88, cells) * smoothstep(0.18, 0.78, om);
    surf += mix(vec3(1.0, 0.94, 0.80), baseColor * 1.35, 0.25) * facNet * (0.22 + 0.20 * uFlareBoost);
  }

  // Chromospheric rim glow (crimson H-alpha on cool stars; electric blue-violet UV rim on hot/compact stars)
  float rim = pow(max(0.0, om), 3.2);
  vec3 chromCol = (starKind > 1.5 && starKind < 2.5) || starKind > 3.5
    ? mix(baseColor, vec3(0.45, 0.76, 1.0), 0.55)
    : mix(baseColor, vec3(1.0, 0.38, 0.12), 0.54);
  surf += chromCol * rim * (starKind > 3.5 ? 0.72 : 0.56);

  // Magnetic starspots (cool convective M/K/G stars & spotted rotators; absent on radiative A/B stars)
  float spotStrength = (starKind > 1.5 && starKind < 2.5) || starKind > 3.5
    ? 0.0
    : max(spotted, (starKind < 0.5 ? 0.22 : 0.0) + uFlareBoost * 0.30);
  if (spotStrength > 0.02) {
    vec3 sPos[3];
    sPos[0] = normalize(vec3(0.68, 0.22, 0.70));
    sPos[1] = normalize(vec3(0.32, -0.32, 0.89));
    sPos[2] = normalize(vec3(-0.76, 0.16, -0.63));
    float sRad[3];
    sRad[0] = 0.28;
    sRad[1] = 0.20;
    sRad[2] = 0.24;

    for (int i = 0; i < 3; i++) {
      float distS = distance(ns, sPos[i]) + (gran - 0.5) * 0.075;
      float umbra = smoothstep(sRad[i] * 0.50, sRad[i] * 0.20, distS);
      float penumbra = smoothstep(sRad[i], sRad[i] * 0.42, distS);
      float faculae = smoothstep(sRad[i] * 1.42, sRad[i] * 1.04, distS) * smoothstep(sRad[i] * 0.76, sRad[i] * 1.04, distS);

      surf = mix(surf, limbWarm * 0.30, penumbra * 0.68 * spotStrength);
      surf = mix(surf, vec3(0.038, 0.012, 0.008), umbra * 0.92 * spotStrength);
      surf += vec3(1.0, 0.92, 0.72) * faculae * 0.36 * spotStrength * (0.45 + 0.55 * om);
    }
  }

  return surf;
}

// Twin Relativistic Magnetic Polar Beams (rendered ONLY when explicit pulsar/compact-jet evidence exists!)
vec3 shadePulsarBeams(vec3 ro, vec3 rd, float starR, float spin, float bestT) {
  if (uJetStrength < 0.05) return vec3(0.0);
  vec3 axis = normalize(rotY(vec3(0.38, 0.91, 0.16), spin * 3.8));
  float jetLen = starR * 5.2;
  vec3 glow = vec3(0.0);
  for (int side = 0; side < 2; side++) {
    vec3 dir = (side == 0) ? axis : -axis;
    vec3 origin = dir * (starR * 0.95);
    vec3 w0 = ro - origin;
    float b = dot(rd, dir);
    float d = dot(rd, w0);
    float e = dot(dir, w0);
    float denom = max(1e-4, 1.0 - b * b);
    float sRay = clamp((b * e - d) / denom, 0.0, bestT);
    float sJet = clamp((e - b * d) / denom, 0.0, jetLen);
    if (sRay > 0.02 && sRay < bestT) {
      float u = sJet / jetLen;
      float coneR = starR * (0.14 + u * 0.72);
      float dist = length((ro + rd * sRay) - (origin + dir * sJet));
      float core = exp(-pow(dist / max(0.01, coneR * 0.45), 2.0));
      float sheath = exp(-pow(dist / max(0.01, coneR * 1.35), 2.0));
      float pulse = 0.75 + 0.25 * sin(uTime * 16.0 - u * 12.0);
      glow += (vec3(0.75, 0.92, 1.0) * core + vec3(0.35, 0.55, 1.0) * sheath * 0.55) * (1.0 - u) * pulse * uJetStrength * 0.95;
    }
  }
  return glow;
}

// True 3D World-Space Volumetric Corona Raymarch (6-Step Depth-Clamped Integration + Eclipse Shadow Shafts!)
vec3 shadeCoronaVolumetric(
  vec3 ro,
  vec3 rd,
  vec3 center,
  float starR,
  vec3 starCol,
  float flareBoost,
  float spin,
  float bestT,
  bool checkShadows
) {
  float outerR = starR * 2.95;
  vec2 ch = hitSphere(ro, rd, center, outerR);
  if (ch.y <= 0.0) return vec3(0.0);

  float tEnter = max(0.0, ch.x);
  float tExit = min(ch.y, bestT);
  if (tExit <= tEnter) return vec3(0.0);

  vec3 accum = vec3(0.0);
  float stepLen = (tExit - tEnter) / 6.0;

  // Integrate true 3D star-centric streamers & polar magnetic plumes along the unoccluded ray segment
  for (int s = 0; s < 6; s++) {
    float tSample = tEnter + (float(s) + 0.5) * stepLen;
    vec3 sp = ro + rd * tSample - center;
    float dist = length(sp);
    float normD = dist / max(0.05, starR);
    if (normD <= 0.99 || normD >= 2.95) continue;

    vec3 rDir = sp / max(1e-4, dist);
    vec3 rotDir = rotY(rDir, spin * 0.55);

    // True 3D spherical azimuth/latitude anchored to the star's actual spin axis (real 3D parallax!)
    float az = atan(rotDir.z, rotDir.x);
    float polarMask = smoothstep(0.55, 0.97, abs(rotDir.y));
    float eqBand = exp(-rotDir.y * rotDir.y * 3.2);
    float polarPlumes = 0.48 + 0.52 * sin(az * 14.0 + uTime * 0.16);
    float helmetStreamers = 0.52 + 0.48 * sin(az * 4.0 - normD * 1.15 + uTime * 0.28) * cos(az * 2.0 + uTime * 0.18);
    float turb = noise3(rotDir * 3.8 + vec3(uTime * 0.15, -uTime * 0.10, normD * 0.8));

    float radialFalloff = exp(-max(0.0, normD - 1.0) * 2.85) * smoothstep(2.95, 1.05, normD);
    float innerFlare = exp(-max(0.0, normD - 1.0) * 10.5) * 0.45;
    float structTerm = mix(0.65, helmetStreamers * 1.25, eqBand) + polarPlumes * polarMask * 0.55;
    float dens = (radialFalloff * (0.20 + 0.28 * structTerm * turb) + innerFlare) * (1.0 + flareBoost * 0.55);

    // Volumetric eclipse shadow shaft: planets physically carve dark cones through the star's outer corona!
    float shadow = 1.0;
    if (checkShadows) {
      for (int bi = 0; bi < 3; bi++) {
        if (uBodyKind[bi] > 0.5 && uBodyKind[bi] < 1.5) {
          vec3 bp = uBodyPos[bi];
          float bDist = length(bp);
          if (bDist > 0.05 && dist > bDist) {
            vec3 bDir = bp / bDist;
            float along = dot(sp, bDir);
            if (along > bDist) {
              float perp = length(sp - bDir * along);
              float coneR = uBodyRadius[bi] * (1.0 + (along - bDist) * 0.04);
              float inShadow = smoothstep(coneR * 1.25, coneR * 0.72, perp);
              shadow *= (1.0 - 0.82 * inShadow);
            }
          }
        }
      }
    }

    vec3 stepCol = mix(starCol, vec3(1.0, 0.93, 0.82), innerFlare * 0.55);
    accum += stepCol * dens * shadow * (stepLen / max(0.25, starR)) * 0.46;
  }

  // Crisp limb chromospheric spicules + arched H-alpha prominence loops at closest approach (when unoccluded)
  vec3 oc = center - ro;
  float proj = dot(oc, rd);
  if (proj > 0.0 && proj < bestT) {
    vec3 closest = ro + rd * proj;
    vec3 radial = closest - center;
    float dist = length(radial);
    float normD = dist / max(0.05, starR);
    if (normD > 0.97 && normD < 2.45) {
      vec3 rDir = radial / max(1e-4, dist);
      vec3 rotDir = rotY(rDir, spin * 0.65);
      float ang3 = atan(rotDir.y, rotDir.x) + atan(rotDir.z, rotDir.x) * 0.35;

      // Chromospheric spicules hugging 0.99..1.12 R*
      if (normD < 1.13) {
        float spicule = pow(0.5 + 0.5 * sin(ang3 * 52.0 + noise3(rotDir * 6.0) * 5.0), 4.0);
        float spicEnv = exp(-max(0.0, normD - 1.0) * 32.0);
        accum += mix(starCol, vec3(1.0, 0.44, 0.16), 0.62) * spicule * spicEnv * 0.38;
      }

      // Dual-temperature 3D arched solar prominence loops hugging 1.0..1.58 R*
      if (normD < 1.60) {
        float archWave = sin(ang3 * 4.5 + spin * 0.45) * 0.5 + 0.5;
        float targetH = 1.05 + 0.32 * archWave * archWave * (0.75 + 0.65 * flareBoost);
        float ribbonCore = exp(-abs(normD - targetH) * 32.0);
        float ribbonHalo = exp(-abs(normD - targetH) * 14.0);
        float filament = smoothstep(0.42, 0.78, fbm3(rotDir * 7.8 + vec3(0.0, uTime * 0.36, -uTime * 0.22)));
        float promMask = smoothstep(0.97, 1.04, normD) * smoothstep(1.60, 1.18, normD);
        vec3 promOuter = mix(starCol, vec3(1.0, 0.28, 0.10), 0.65);
        vec3 promInner = mix(starCol, vec3(1.0, 0.88, 0.58), 0.55);
        accum += (promOuter * ribbonHalo * 0.44 + promInner * ribbonCore * 0.58) * filament * promMask * (0.58 + flareBoost * 0.95);
      }

      // Periodic CME plasma arc on active flaring stars
      if (flareBoost > 0.14 && normD > 1.02) {
        float cmePhase = fract(uTime * 0.17);
        float cmeFront = 1.05 + cmePhase * 1.35;
        float cmeDir = smoothstep(0.72, 0.98, dot(rDir, normalize(vec3(0.84, 0.30, 0.44))));
        float cmeRing = exp(-abs(normD - cmeFront) * 13.0) * (1.0 - cmePhase);
        accum += vec3(1.0, 0.58, 0.22) * cmeDir * cmeRing * flareBoost * 0.92;
      }
    }
  }

  return accum;
}

// 3D Sweeping Photoevaporation Atmospheric Escape Comet Tail (driven by physical photoEvap)
vec3 shadeEscapeTail(vec3 ro, vec3 rd, vec3 bPos, vec3 bVel, float bRad, float teq, float rpEarth, float photoEvap, float bestT) {
  if (photoEvap < 0.05) return vec3(0.0);
  float hotFrac = clamp(photoEvap, 0.0, 1.0);
  float bDist = length(bPos);
  if (bDist < 0.1) return vec3(0.0);

  // Tail points anti-stellar, swept gently backward opposite orbital velocity (radiation pressure + Coriolis!)
  vec3 antiStar = bPos / bDist;
  vec3 velLen = bVel;
  float vMag = length(velLen);
  vec3 backDir = (vMag > 1e-4) ? (-velLen / vMag) : vec3(0.0);
  vec3 tailDir = normalize(antiStar * 0.84 + backDir * 0.44);
  float tailLen = bRad * (4.8 + 4.5 * hotFrac);

  // Closest distance between ray (ro, rd) and 3D tail segment (bPos -> bPos + tailDir * tailLen)
  vec3 w0 = ro - bPos;
  float a = dot(rd, rd);
  float b = dot(rd, tailDir);
  float c = 1.0;
  float d = dot(rd, w0);
  float e = dot(tailDir, w0);
  float denom = max(1e-4, a * c - b * b);
  float sRay = clamp((b * e - c * d) / denom, 0.0, bestT);
  float sTail = clamp((a * e - b * d) / denom, 0.0, tailLen);
  if (sRay <= 0.02 || sRay >= bestT) return vec3(0.0);

  vec3 pRay = ro + rd * sRay;
  vec3 pTail = bPos + tailDir * sTail;
  float u = sTail / max(0.01, tailLen);
  float coreR = bRad * (0.72 + u * 2.15);
  float dist = length(pRay - pTail);
  if (dist > coreR * 2.6) return vec3(0.0);

  float radial = exp(-pow(dist / max(0.01, coreR), 2.0));
  float fadeStart = smoothstep(0.02, 0.14, u);
  float fadeEnd = pow(max(0.0, 1.0 - u), 1.65);
  float wisp = 0.62 + 0.38 * noise3(pRay * 6.5 - tailDir * uTime * 2.4);

  // Ionized Helium/Hydrogen cyan-violet tail on gas/sub-Neptunes; sodium-gold silicate tail on lava worlds!
  vec3 tailCol = (rpEarth > 1.95)
    ? mix(vec3(0.26, 0.78, 1.0), vec3(0.54, 0.42, 1.0), u * 0.65)
    : mix(vec3(1.0, 0.56, 0.22), vec3(0.38, 0.74, 1.0), u * 0.45);

  return tailCol * radial * fadeStart * fadeEnd * wisp * hotFrac * 0.46;
}

// 3D Roche-Lobe Luminous Plasma Accretion Bridge for Eclipsing Binaries (kind == 2)
vec3 shadeRocheBridge(vec3 ro, vec3 rd, vec3 compPos, float compRad, vec3 compCol, float bestT) {
  float distStars = length(compPos);
  if (distStars < 0.2) return vec3(0.0);
  vec3 axis = compPos / distStars;
  vec3 segStart = axis * (uStarRadius * 0.92);
  vec3 segEnd = compPos - axis * (compRad * 0.85);
  vec3 segVec = segEnd - segStart;
  float segLen = length(segVec);
  if (segLen < 0.1) return vec3(0.0);
  vec3 segDir = segVec / segLen;

  vec3 w0 = ro - segStart;
  float b = dot(rd, segDir);
  float d = dot(rd, w0);
  float e = dot(segDir, w0);
  float denom = max(1e-4, 1.0 - b * b);
  float sRay = clamp((b * e - d) / denom, 0.0, bestT);
  float sSeg = clamp((e - b * d) / denom, 0.0, segLen);
  if (sRay <= 0.02 || sRay >= bestT) return vec3(0.0);

  vec3 pRay = ro + rd * sRay;
  vec3 pSeg = segStart + segDir * sSeg;
  float u = sSeg / segLen;
  // Pinch narrowest at L1 Lagrangian point (u ~ 0.55)
  float pinchR = compRad * (0.28 + 0.45 * abs(u - 0.55));
  float dist = length(pRay - pSeg);
  if (dist > pinchR * 3.0) return vec3(0.0);

  float flow = 0.55 + 0.45 * noise3(pRay * 9.0 + segDir * uTime * 3.2);
  float beam = exp(-pow(dist / max(0.01, pinchR), 2.0));
  vec3 bridgeCol = mix(uStarColor, compCol, u);
  return mix(bridgeCol, vec3(1.0, 0.85, 0.60), 0.35) * beam * flow * 0.62;
}

// 3D Volumetric Habitable Zone + Depth-Occluded Planet Orbital Tracks + Umbra Shadow Cones on y=0
vec3 shadeOrbitalPlane(vec3 ro, vec3 rd, float bestT, float starR, vec2 hzBounds) {
  if (abs(rd.y) < 1e-4) return vec3(0.0);
  float tPlane = -ro.y / rd.y;
  if (tPlane <= 0.05 || tPlane >= bestT) return vec3(0.0);

  vec3 hp = ro + rd * tPlane;
  float r = length(hp.xz);
  if (r <= starR * 1.03 || r > starR * 5.8) return vec3(0.0);

  float tiltFade = smoothstep(0.025, 0.22, abs(rd.y));
  vec3 planeCol = vec3(0.0);

  float innerClear = smoothstep(starR * 1.05, starR * 1.55, r);
  float dust = exp(-(r - starR) * 1.35) * 0.085 * innerClear * tiltFade;
  planeCol += uStarColor * dust;

  float ringSpacing = max(0.36, starR * 0.85);
  float ringPhase = abs(fract(r / ringSpacing + 0.5) - 0.5) * ringSpacing;
  float subtleRing = exp(-ringPhase * 92.0) * smoothstep(starR * 5.0, starR * 1.25, r);
  planeCol += vec3(0.14, 0.23, 0.36) * subtleRing * 0.26 * tiltFade;

  for (int i = 0; i < 3; i++) {
    if (uBodyKind[i] > 0.5 && uBodyOrbitR[i] > 0.1) {
      float dr = abs(r - uBodyOrbitR[i]);
      float trackLine = exp(-dr * 72.0);
      if (trackLine > 0.01) {
        vec3 trackTint = (uBodyKind[i] > 2.5)
          ? vec3(0.22, 0.74, 0.98)
          : (uBodyKind[i] > 1.5)
          ? vec3(0.94, 0.27, 0.27)
          : mix(uBodyColor[i], vec3(0.22, 0.74, 0.98), 0.35);
        planeCol += trackTint * trackLine * 0.22 * tiltFade;
      }
    }
  }

  if (hzBounds.x > 0.0 && hzBounds.y > hzBounds.x) {
    float optIn = hzBounds.x * 0.88;
    float optOut = hzBounds.y * 1.12;
    float optBand = smoothstep(optIn - 0.08, optIn + 0.06, r) * smoothstep(optOut + 0.10, optOut - 0.06, r);
    float conBand = smoothstep(hzBounds.x - 0.08, hzBounds.x + 0.05, r) * smoothstep(hzBounds.y + 0.08, hzBounds.y - 0.05, r);

    if (optBand > 0.002) {
      float ang = atan(hp.z, hp.x);
      float scan = 0.84 + 0.16 * sin(r * 22.0 - uTime * 1.3);
      float ticks = smoothstep(0.94, 0.995, abs(sin(ang * 12.0))) * 0.28;
      float edgeRing = exp(-abs(r - hzBounds.x) * 38.0) + exp(-abs(r - hzBounds.y) * 38.0);
      vec3 hzCol = vec3(0.133, 0.773, 0.369);
      planeCol += hzCol * ((optBand * 0.045 + conBand * 0.105 * scan + conBand * ticks * 0.08 + edgeRing * 0.26) * tiltFade);
    }
  }

  float shadowAtten = 1.0;
  for (int i = 0; i < 3; i++) {
    if (uBodyKind[i] > 0.5 && uBodyKind[i] < 1.5) {
      vec2 bp = uBodyPos[i].xz;
      float bDist = length(bp);
      if (bDist > 0.05 && r > bDist) {
        vec2 bDir = bp / bDist;
        float along = dot(hp.xz, bDir);
        if (along > bDist) {
          float perp = length(hp.xz - bDir * along);
          float coneR = uBodyRadius[i] * (1.0 + (along - bDist) * 0.05);
          float inUmbra = smoothstep(coneR * 1.40, coneR * 0.62, perp) * exp(-(along - bDist) * 0.48);
          shadowAtten *= (1.0 - 0.80 * inUmbra);
        }
      }
    }
  }

  return planeCol * shadowAtten;
}

// Ring radial optical density helper (shared by ring renderer AND Cassini ring-shadow on planet!)
float ringOpticalDensity(float dist, float bRad) {
  float innerR = bRad * 1.30;
  float outerR = bRad * 2.38;
  if (dist < innerR || dist > outerR) return 0.0;
  float u = (dist - innerR) / max(1e-4, outerR - innerR);
  float ringlets = 0.52 + 0.48 * sin(u * 46.0) * cos(u * 15.0 + 1.1);
  float fineBands = 0.75 + 0.25 * sin(u * 120.0);
  float gapD = (u - 0.61) / 0.046;
  float gap = 1.0 - 0.84 * exp(-(gapD * gapD));
  float enckeD = (u - 0.84) / 0.018;
  float encke = 1.0 - 0.65 * exp(-(enckeD * enckeD));
  float edgeFade = smoothstep(0.0, 0.10, u) * smoothstep(1.0, 0.88, u);
  return clamp(edgeFade * gap * encke * (0.28 + 0.42 * ringlets * fineBands), 0.0, 0.80);
}

// Tilted Raytraced Planetary Ring System (Hill-sphere & temperature validated: icy vs dark silicate dust)
vec4 shadePlanetRing(vec3 ro, vec3 rd, vec3 bPos, float bRad, float ringStrength, float ringIsIcy, float bestT) {
  if (ringStrength < 0.05) return vec4(0.0);
  float denom = dot(rd, RING_NORM);
  if (abs(denom) < 1e-4) return vec4(0.0);
  float tRing = dot(bPos - ro, RING_NORM) / denom;
  if (tRing <= 0.02 || tRing >= bestT) return vec4(0.0);

  vec3 hp = ro + rd * tRing;
  vec3 rel = hp - bPos;
  float dist = length(rel);
  float alpha = ringOpticalDensity(dist, bRad) * clamp(ringStrength, 0.0, 1.0);
  if (alpha <= 0.005) return vec4(0.0);

  float u = clamp((dist - bRad * 1.30) / max(1e-4, bRad * 1.08), 0.0, 1.0);
  vec3 L = normalize(-bPos);
  float projL = dot(rel, L);
  float ringLit = 1.0;
  if (projL < 0.0) {
    float perp = length(rel - L * projL);
    ringLit = smoothstep(bRad * 0.90, bRad * 1.12, perp);
  }

  float fwdScatter = pow(clamp(dot(rd, L), 0.0, 1.0), 4.0) * mix(0.28, 0.52, ringIsIcy);
  vec3 icyTint = mix(vec3(0.82, 0.88, 0.96), vec3(0.96, 0.88, 0.74), u * 0.55);
  vec3 silicateTint = mix(vec3(0.46, 0.36, 0.28), vec3(0.68, 0.50, 0.36), u * 0.60);
  vec3 ringTint = mix(silicateTint, icyTint, ringIsIcy);
  vec3 ringCol = mix(ringTint, uStarColor, 0.34) * (0.12 + 0.90 * ringLit + fwdScatter * ringLit);
  return vec4(ringCol, alpha);
}

// Compute crisp Cassini-style striped ring shadow cast onto the ringed planet's own cloud tops!
float ringShadowOnPlanet(vec3 hp, vec3 bPos, float bRad, float ringStrength, vec3 L) {
  if (ringStrength < 0.05) return 1.0;
  float denom = dot(L, RING_NORM);
  if (abs(denom) < 1e-4) return 1.0;
  float tHit = dot(bPos - hp, RING_NORM) / denom;
  if (tHit <= 0.0) return 1.0;
  vec3 ringP = hp + L * tHit;
  float optD = ringOpticalDensity(length(ringP - bPos), bRad) * clamp(ringStrength, 0.0, 1.0);
  return 1.0 - optD * 0.78;
}

// Volumetric Raytraced Outer Atmospheric Halo Shell (1.00..1.20 * bRad, gated by Cosmic Shoreline)
vec3 shadePlanetAtmosphere(vec3 ro, vec3 rd, vec3 bPos, float bRad, float teq, float rpEarth, float atmoRetained, float bestT) {
  if (atmoRetained < 0.05) return vec3(0.0);
  float atmoScale = (rpEarth > 1.95) ? 1.19 : (teq > 185.0 && teq < 365.0) ? 1.18 : 1.14;
  float outerR = bRad * atmoScale;
  vec2 ah = hitSphere(ro, rd, bPos, outerR);
  if (ah.y <= 0.0) return vec3(0.0);

  float tEnter = max(0.0, ah.x);
  float tExit = min(ah.y, bestT);
  if (tExit <= tEnter) return vec3(0.0);

  vec3 oc = bPos - ro;
  float tMid = clamp(dot(oc, rd), tEnter, tExit);
  vec3 sampleP = ro + rd * tMid;
  float dNorm = length(sampleP - bPos) / max(1e-4, bRad);
  if (dNorm < 0.98) return vec3(0.0);

  float hNorm = clamp((dNorm - 1.0) / max(0.02, atmoScale - 1.0), 0.0, 1.0);
  float density = exp(-hNorm * 5.0) * (1.0 - hNorm);
  float chord = clamp((tExit - tEnter) / max(0.02, bRad), 0.0, 2.2);

  vec3 L = normalize(-bPos);
  vec3 radialN = normalize(sampleP - bPos);
  float sunLit = smoothstep(-0.28, 0.55, dot(radialN, L));
  float fwdPhase = 0.35 + 0.65 * pow(clamp(dot(rd, L) * 0.5 + 0.5, 0.0, 1.0), 3.0);

  vec3 rayleighCol = (rpEarth > 1.95 && teq > 850.0)
    ? vec3(0.46, 0.28, 0.92) // Na/K alkali cobalt-violet hot giant halo
    : (rpEarth > 1.95)
    ? vec3(0.24, 0.78, 0.96) // H2/He + CH4 cerulean halo
    : (teq > 185.0 && teq < 365.0)
    ? vec3(0.22, 0.72, 1.0)  // Temperate Rayleigh blue
    : (teq > 880.0)
    ? vec3(1.0, 0.38, 0.12)  // Volcanic SiO/SO2 outgassing plume
    : vec3(0.92, 0.64, 0.24); // Venusian H2SO4 golden haze

  vec3 twilightCol = vec3(1.0, 0.48, 0.22);
  float twilightBand = exp(-pow((dot(radialN, L) - 0.02) / 0.24, 2.0));
  vec3 atmoTint = mix(rayleighCol, twilightCol, twilightBand * 0.44);

  return atmoTint * density * chord * (0.14 + 0.96 * sunLit) * fwdPhase * 0.98 * atmoRetained;
}

float planetElevation(vec3 p, float seed, float teq, float rpEarth) {
  vec3 ps = p + vec3(seed * 7.3, seed * 3.1, -seed * 5.7);
  if (rpEarth > 1.95) {
    return fbm3(ps * 4.5);
  }
  if (teq > 620.0) {
    float ridge = 1.0 - abs(fbm3(ps * 8.2) - 0.5) * 2.0;
    return fbm3(ps * 5.5) * 0.55 + ridge * 0.45;
  }
  return fbm4(ps * 5.6);
}

// Next-Gen Bump-Mapped Physical 3D Exoplanet Shader (+ Ring Shadows, Polar Aurorae & Rayleigh Veil)
vec3 shadePlanet(
  vec3 hitPos,
  vec3 bPos,
  float bRad,
  vec3 n,
  vec3 viewDir,
  vec3 baseCol,
  float teq,
  float rpEarth,
  float tidalLock,
  float seed,
  vec4 bodyPhys,
  bool starBehind
) {
  float ringStrength = bodyPhys.x;
  float atmoRetained = bodyPhys.z;
  vec3 L = normalize(-hitPos);
  float ndotlGeom = dot(n, L);

  vec3 upRef = abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, n));
  vec3 B = cross(n, T);

  vec3 ns;
  vec3 locT;
  vec3 locB;
  if (tidalLock > 0.5) {
    vec3 subFwd = L;
    vec3 refUp = abs(subFwd.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 subRight = normalize(cross(refUp, subFwd));
    vec3 subUp = cross(subFwd, subRight);
    ns = vec3(dot(n, subRight), dot(n, subUp), dot(n, subFwd));
    locT = vec3(dot(T, subRight), dot(T, subUp), dot(T, subFwd));
    locB = vec3(dot(B, subRight), dot(B, subUp), dot(B, subFwd));
  } else {
    float spinAng = uTime * 0.22 + seed * 6.283;
    ns = rotY(n, spinAng);
    locT = rotY(T, spinAng);
    locB = rotY(B, spinAng);
  }

  vec3 albedo = baseCol;
  float oceanMask = 0.0;
  float bumpStrength = 0.0;
  float elevC = 0.5;
  float cloudAmt = 0.0;
  float cloudShadow = 0.0;

  if (rpEarth > 1.95) {
    float lat = ns.y;
    float swirl = fbm3(ns * 4.4 + vec3(uTime * 0.07 + seed * 3.0, 0.0, 0.0));
    float eddy = fbm3(ns * 11.0 + vec3(uTime * 0.12, swirl * 1.4, -seed * 2.1));
    float jet = sin(lat * 16.5 + swirl * 3.1) * 0.5 + 0.5;
    float fineBand = sin(lat * 36.0 - eddy * 2.2) * 0.5 + 0.5;

    vec3 bandCol1;
    vec3 bandCol2;
    vec3 beltWarm;
    if (teq >= 880.0) {
      // Hot / Ultra-Hot Giant: very low geometric albedo (Na/K alkali absorption) dark indigo-charcoal + hot silicate streaks
      bandCol1 = vec3(0.06, 0.045, 0.12);
      bandCol2 = vec3(0.24, 0.14, 0.28);
      beltWarm = vec3(0.58, 0.22, 0.10);
    } else if (teq >= 620.0) {
      // Warm Hazy Sub-Neptune / Giant: photochemical amber-ochre & tan belts
      bandCol1 = vec3(0.32, 0.22, 0.12);
      bandCol2 = vec3(0.76, 0.62, 0.42);
      beltWarm = vec3(0.62, 0.40, 0.22);
    } else {
      // Cool/Warm Methane Ice Giant / Sub-Neptune: cerulean-teal bands + pale cream ammonia zones
      bandCol1 = mix(baseCol * 0.62, vec3(0.08, 0.42, 0.72), 0.52);
      bandCol2 = mix(baseCol * 1.24, vec3(0.84, 0.94, 0.98), 0.40);
      beltWarm = vec3(0.22, 0.58, 0.68);
    }
    albedo = mix(bandCol1, bandCol2, jet * 0.72 + fineBand * 0.28);
    albedo = mix(albedo, beltWarm, smoothstep(0.12, 0.42, abs(lat)) * (1.0 - jet) * 0.42);

    vec3 stormCenter = normalize(vec3(0.72, 0.26, 0.64));
    float dStorm = length((ns - stormCenter) * vec3(1.0, 2.3, 1.0));
    float stormRing = smoothstep(0.24, 0.06, dStorm);
    float stormEye = smoothstep(0.09, 0.02, dStorm);
    albedo = mix(albedo, teq >= 880.0 ? vec3(0.88, 0.42, 0.24) : vec3(0.94, 0.86, 0.76), stormRing * 0.46);
    albedo = mix(albedo, teq >= 880.0 ? vec3(0.42, 0.12, 0.08) : vec3(0.74, 0.48, 0.36), stormEye * 0.42);
    bumpStrength = 0.14;
  } else if (atmoRetained < 0.05) {
    // Airless stripped cratered rock (Mercury/Moon regolith)
    elevC = planetElevation(ns, seed, teq, rpEarth);
    float craters = smoothstep(0.72, 0.92, ridgedGranules(ns * 12.5 + vec3(seed * 4.0)));
    albedo = mix(vec3(0.14, 0.135, 0.145), vec3(0.42, 0.40, 0.41), elevC);
    albedo = mix(albedo, vec3(0.07, 0.068, 0.075), craters * 0.52);
    bumpStrength = 0.78;
  } else if (teq > 185.0 && teq < 365.0) {
    elevC = planetElevation(ns, seed, teq, rpEarth);
    oceanMask = smoothstep(0.50, 0.42, elevC);
    float shelf = smoothstep(0.36, 0.48, elevC) * oceanMask;
    float mountain = smoothstep(0.64, 0.84, elevC);
    float veg = smoothstep(0.49, 0.66, elevC) * (1.0 - smoothstep(0.48, 0.80, abs(ns.y)));

    // Deep sapphire ocean + crisp turquoise coastal continental shelves!
    vec3 deepOcean = vec3(0.030, 0.14, 0.38);
    vec3 shallowShelf = vec3(0.09, 0.54, 0.72);
    vec3 oceanCol = mix(deepOcean, shallowShelf, shelf * 0.85);
    vec3 landCol = mix(vec3(0.54, 0.45, 0.32), vec3(0.15, 0.47, 0.25), veg);
    landCol = mix(landCol, vec3(0.84, 0.86, 0.90), mountain * 0.74);
    albedo = mix(landCol, oceanCol, oceanMask);

    float iceMask;
    if (tidalLock > 0.5) {
      float antiSub = -ns.z;
      iceMask = smoothstep(0.06, 0.42, antiSub + (elevC - 0.5) * 0.24);
    } else {
      iceMask = smoothstep(0.66, 0.84, abs(ns.y) + (elevC - 0.5) * 0.18);
    }
    albedo = mix(albedo, vec3(0.92, 0.96, 1.0), iceMask);
    oceanMask *= (1.0 - iceMask);
    bumpStrength = mix(0.60, 0.04, oceanMask);

    vec3 cloudSampleP = (tidalLock > 0.5)
      ? rotY(ns, uTime * 0.10) + vec3(0.0, 0.0, -0.15)
      : rotY(n, uTime * 0.30 + 1.4 + seed * 3.0);
    float cBase = fbm4(cloudSampleP * 6.0 + vec3(uTime * 0.03, -uTime * 0.02, 0.0));
    if (tidalLock > 0.5) {
      float subStorm = smoothstep(0.35, 0.95, ns.z);
      cBase = clamp(cBase + subStorm * 0.22, 0.0, 1.0);
    }
    cloudAmt = smoothstep(0.51, 0.74, cBase) * 0.84;

    vec3 cloudLightDir = (tidalLock > 0.5)
      ? rotY(vec3(0.0, 0.0, 1.0), uTime * 0.10)
      : rotY(L, uTime * 0.30 + 1.4 + seed * 3.0);
    vec3 shadowP = cloudSampleP + cloudLightDir * 0.045;
    float cShadNoise = fbm3(shadowP * 6.0 + vec3(uTime * 0.03, -uTime * 0.02, 0.0));
    cloudShadow = smoothstep(0.54, 0.74, cShadNoise) * (1.0 - cloudAmt) * 0.36;
    albedo *= (1.0 - cloudShadow);
    albedo = mix(albedo, vec3(0.97, 0.99, 1.0), cloudAmt);
    oceanMask *= (1.0 - cloudAmt * 0.90);
    bumpStrength = mix(bumpStrength, 0.20, cloudAmt);
  } else if (teq <= 185.0) {
    elevC = planetElevation(ns, seed, teq, rpEarth);
    float lineae = smoothstep(0.86, 0.97, 1.0 - abs(fbm3(ns * 11.0 + vec3(seed)) - 0.5) * 2.0);
    albedo = mix(vec3(0.62, 0.80, 0.96), vec3(0.93, 0.97, 1.0), elevC);
    albedo = mix(albedo, vec3(0.44, 0.58, 0.74), lineae * 0.58);
    bumpStrength = 0.54;
  } else if (teq >= 365.0 && teq < 900.0 && atmoRetained > 0.45) {
    // Venusian golden-ochre sulfuric cloud shroud (thick swirling chevrons)
    float swirl = fbm3(ns * 5.0 + vec3(uTime * 0.08 + seed * 2.0, 0.0, 0.0));
    float chev = sin(ns.y * 12.0 + swirl * 3.6) * 0.5 + 0.5;
    albedo = mix(vec3(0.46, 0.30, 0.12), vec3(0.92, 0.74, 0.40), chev * 0.72 + swirl * 0.28);
    bumpStrength = 0.16;
  } else {
    elevC = planetElevation(ns, seed, teq, rpEarth);
    float craters = smoothstep(0.76, 0.92, ridgedGranules(ns * 11.5 + vec3(seed * 4.0)));
    albedo = mix(baseCol * 0.48, baseCol * 1.24, elevC);
    albedo = mix(albedo, baseCol * 0.32, craters * 0.35);
    bumpStrength = 0.66;
  }

  vec3 nLit = n;
  if (bumpStrength > 0.05) {
    float eps = 0.032;
    vec3 nsT = normalize(ns + locT * eps);
    vec3 nsB = normalize(ns + locB * eps);
    float e0 = (rpEarth > 1.95) ? planetElevation(ns, seed, teq, rpEarth) : elevC;
    float dT = (planetElevation(nsT, seed, teq, rpEarth) - e0) / eps;
    float dB = (planetElevation(nsB, seed, teq, rpEarth) - e0) / eps;
    nLit = normalize(n - (T * dT + B * dB) * (0.28 * bumpStrength));
  }

  // Real Cassini-style striped ring shadows cast across the ringed planet's sunlit clouds!
  float ringShad = ringShadowOnPlanet(hitPos, bPos, bRad, ringStrength, L);

  float ndotlBump = dot(nLit, L);
  float geomMask = smoothstep(-0.10, 0.14, ndotlGeom);
  float day = smoothstep(-0.06, 0.86, ndotlBump) * geomMask * ringShad;

  vec3 starLight = mix(vec3(1.0), uStarColor, 0.42);
  vec3 dayColor = albedo * starLight * (0.10 + 1.10 * day);

  // Subtle Rayleigh front-hemisphere atmospheric haze softening the sunlit limb (gated by retention!)
  float muView = clamp(dot(n, viewDir), 0.0, 1.0);
  if (atmoRetained > 0.08) {
    float limbHaze = pow(1.0 - muView, 2.2) * clamp(ndotlGeom + 0.15, 0.0, 1.0) * ringShad * atmoRetained;
    vec3 veilCol = (rpEarth > 1.95 && teq > 850.0)
      ? vec3(0.46, 0.28, 0.90)
      : (teq > 185.0 && teq < 365.0)
      ? vec3(0.28, 0.68, 1.0)
      : (rpEarth <= 1.95 && teq >= 365.0 && teq < 900.0)
      ? vec3(0.92, 0.66, 0.26)
      : mix(vec3(0.28, 0.72, 0.96), uStarColor, 0.25);
    dayColor = mix(dayColor, veilCol, limbHaze * 0.38);
  }

  if (oceanMask > 0.05 && ndotlGeom > 0.0) {
    vec3 H = normalize(L + viewDir);
    float spec = pow(max(0.0, dot(nLit, H)), 38.0);
    dayColor += mix(vec3(1.0), uStarColor, 0.30) * spec * oceanMask * 0.90 * day;
  }

  vec3 nightColor = vec3(0.011, 0.017, 0.029);

  // Soft warm ring-shine bounced onto the dark nightside of physically ringed worlds
  if (ringStrength > 0.05) {
    float ringBounce = smoothstep(-0.35, 0.65, abs(dot(n, RING_NORM))) * (1.0 - day) * 0.055 * ringStrength;
    nightColor += mix(vec3(0.75, 0.82, 0.94), uStarColor, 0.40) * ringBounce;
  }

  // Shimmering Magnetospheric Polar Auroral Ovals on magnetized atmospheric worlds (zero on airless rock!)
  if (atmoRetained > 0.30 && (rpEarth > 1.15 || (teq > 180.0 && teq < 420.0)) && teq < 880.0) {
    float absLat = abs(n.y);
    float oval = exp(-pow((absLat - 0.915) / 0.042, 2.0));
    float nightSide = smoothstep(0.18, -0.22, ndotlGeom);
    if (oval * nightSide > 0.01) {
      float az = atan(n.z, n.x);
      float curtain = smoothstep(0.35, 0.85, noise3(vec3(az * 3.5 + uTime * 0.35, absLat * 14.0, uTime * 0.45 + seed * 5.0)));
      float boost = 0.55 + 0.95 * uFlareBoost;
      vec3 aurCol = mix(vec3(0.10, 0.92, 0.52), vec3(0.52, 0.28, 0.98), smoothstep(0.89, 0.95, absLat));
      nightColor += aurCol * oval * nightSide * curtain * boost * 0.52;
    }
  }

  // Hot Lava Worlds (Teq > 900 K): Sub-stellar magma ocean + glowing tectonic fissures
  if (teq >= 900.0 && rpEarth <= 1.95) {
    float hotFrac = clamp((teq - 880.0) / 720.0, 0.15, 1.0);
    float ridge = 1.0 - abs(fbm3(ns * 8.6 + vec3(uTime * 0.025 + seed * 4.0)) - 0.5) * 2.0;
    float fissures = smoothstep(0.79, 0.96, ridge);
    float calderas = smoothstep(0.74, 0.89, fbm3(ns * 14.0 + vec3(seed * 2.0)));
    float magmaSea = (tidalLock > 0.5) ? smoothstep(0.32, 0.86, ns.z) * smoothstep(0.35, 0.68, elevC) : 0.0;
    vec3 lavaGlow = vec3(1.0, 0.28, 0.04) * fissures
      + vec3(1.0, 0.66, 0.16) * calderas * 0.78
      + vec3(1.0, 0.46, 0.08) * magmaSea * 1.18;
    nightColor += lavaGlow * hotFrac * 0.95;
    dayColor += lavaGlow * hotFrac * (0.45 + 0.65 * magmaSea);
  } else if (rpEarth > 1.95 && teq > 820.0) {
    float thermal = clamp((teq - 820.0) / 900.0, 0.0, 1.0);
    float bandHeat = fbm3(ns * 6.5 + vec3(uTime * 0.05, 0.0, 0.0));
    nightColor += vec3(0.68, 0.14, 0.05) * thermal * (0.35 + 0.65 * bandHeat) * 0.44;
    if (tidalLock > 0.5) {
      float eastHot = smoothstep(0.40, 0.98, dot(ns, normalize(vec3(0.35, 0.0, 0.94))));
      dayColor += vec3(1.0, 0.52, 0.22) * eastHot * thermal * 0.36;
    }
  }

  vec3 col = mix(nightColor, dayColor, day);

  // Warm Rayleigh sunset terminator band
  float termD = (ndotlGeom - 0.03) / 0.13;
  float term = exp(-(termD * termD));
  vec3 termTint = (teq > 185.0 && teq < 365.0)
    ? vec3(1.0, 0.48, 0.20)
    : mix(vec3(1.0, 0.42, 0.16), uStarColor, 0.45);
  col += termTint * term * 0.22 * ringShad;

  // Surface Fresnel atmospheric scatter
  float fresnel = pow(max(0.0, 1.0 - muView), 3.0);
  float backlit = starBehind ? 1.0 : smoothstep(-0.22, 0.50, -dot(viewDir, L));
  vec3 atmoCol = (teq > 185.0 && teq < 365.0)
    ? mix(vec3(0.22, 0.74, 1.0), vec3(0.13, 0.77, 0.37), 0.14)
    : (teq > 620.0 && rpEarth <= 1.95)
    ? vec3(1.0, 0.48, 0.18)
    : mix(vec3(0.24, 0.76, 0.98), uStarColor, starBehind ? 0.48 : 0.26);
  col += atmoCol * fresnel * (0.20 + 0.98 * backlit);

  return col;
}

void main() {
  vec2 fragPx = vUv * uRes;
  if (uPixelCrt > 0.5) {
    fragPx = floor(fragPx / 3.0) * 3.0 + 1.5;
  }

  vec2 ndc = (fragPx - uCenterPx) / max(1.0, uFocalPx);
  vec3 ro = uCamPos;
  vec3 rd = normalize(uCamFwd + ndc.x * uCamRight + ndc.y * uCamUp);

  vec3 col = sampleStarfield(rd, ndc);

  // 1. Exact depth-sorted ray-sphere intersections (star + up to 3 bodies)
  vec2 starHit = hitSphere(ro, rd, vec3(0.0), uStarRadius);
  bool hitCentral = starHit.x > 0.0;
  float bestT = hitCentral ? starHit.x : 1e9;
  int bestType = hitCentral ? 0 : -1;

  vec3 hitBodyPos = vec3(0.0);
  float hitBodyRad = 0.1;
  float hitBodyKind = 0.0;
  vec3 hitBodyCol = vec3(0.5);
  float hitBodyTeq = 400.0;
  float hitBodyRp = 1.5;
  float hitBodyTidal = 0.0;
  float hitBodySeed = 0.0;
  vec4 hitBodyPhys = vec4(0.0, 0.0, 1.0, 0.0);

  for (int i = 0; i < 3; i++) {
    float kind = uBodyKind[i];
    if (kind < 0.5 || kind > 2.5) continue;
    vec2 bh = hitSphere(ro, rd, uBodyPos[i], uBodyRadius[i]);
    if (bh.x > 0.0 && bh.x < bestT) {
      bestT = bh.x;
      bestType = 1;
      hitBodyPos = uBodyPos[i];
      hitBodyRad = uBodyRadius[i];
      hitBodyKind = kind;
      hitBodyCol = uBodyColor[i];
      hitBodyTeq = uBodyTeq[i];
      hitBodyRp = uBodyRpEarth[i];
      hitBodyTidal = uBodyTidal[i];
      hitBodySeed = uBodySeed[i];
      hitBodyPhys = uBodyPhys[i];
    }
  }

  // 2. Shade closest opaque surface hit
  vec3 atmoTransitRim = vec3(0.0);
  if (bestType == 0) {
    // Check if any planet passes directly in front of the star limb for chromatic JWST transmission halo
    for (int i = 0; i < 3; i++) {
      if (uBodyKind[i] > 0.5 && uBodyKind[i] < 1.5 && uBodyPhys[i].z > 0.08) {
        vec3 oc = uBodyPos[i] - ro;
        float pr = dot(oc, rd);
        if (pr > 0.0 && pr < starHit.x) {
          float dLimb = length(ro + rd * pr - uBodyPos[i]) / max(1e-4, uBodyRadius[i]);
          if (dLimb >= 1.0 && dLimb < 1.36) {
            float innerHalo = exp(-(dLimb - 1.0) * 16.0);
            float outerHalo = exp(-(dLimb - 1.0) * 7.8);
            atmoTransitRim += (vec3(1.0, 0.62, 0.24) * innerHalo * 0.50 + vec3(0.22, 0.78, 1.0) * outerHalo * 0.44) * uBodyPhys[i].z;
          }
        }
      }
    }
    vec3 hp = ro + rd * starHit.x;
    vec3 n = normalize(hp);
    vec3 starCol = shadeStarSurface(n, -rd, uStarColor, uLimb, uStarSpin, uSpotted);
    float limbAA = smoothstep(0.0, 0.14, clamp(dot(n, -rd), 0.0, 1.0));
    col = mix(col, starCol, limbAA) + atmoTransitRim;
  } else if (bestType == 1) {
    vec3 hp = ro + rd * bestT;
    vec3 n = normalize(hp - hitBodyPos);
    if (hitBodyKind > 1.5 && hitBodyKind < 2.5) {
      vec3 compCol = shadeStarSurface(n, -rd, hitBodyCol, vec2(0.38, 0.28), -uStarSpin * 1.4, 0.0);
      float edgeAA = smoothstep(0.0, 0.16, clamp(dot(n, -rd), 0.0, 1.0));
      col = mix(col, compCol, edgeAA);
    } else {
      vec3 bgCol = col;
      if (hitCentral) {
        vec3 shp = ro + rd * starHit.x;
        bgCol = shadeStarSurface(normalize(shp), -rd, uStarColor, uLimb, uStarSpin, uSpotted);
      }
      vec3 plCol = shadePlanet(
        hp, hitBodyPos, hitBodyRad, n, -rd,
        hitBodyCol, hitBodyTeq, hitBodyRp, hitBodyTidal, hitBodySeed, hitBodyPhys, hitCentral
      );
      float edgeAA = smoothstep(0.0, 0.20, clamp(dot(n, -rd), 0.0, 1.0));
      col = mix(bgCol, plCol, edgeAA);
    }
  }

  // 3. Depth-clamped 3D Volumetric Effects (in front of bestT -> planets cleanly occlude rear corona/rings!)
  vec3 coronaCol = shadeCoronaVolumetric(ro, rd, vec3(0.0), uStarRadius, uStarColor, uFlareBoost, uStarSpin, bestT, true);
  coronaCol += shadePulsarBeams(ro, rd, uStarRadius, uStarSpin, bestT);
  vec3 planeGlow = shadeOrbitalPlane(ro, rd, bestT, uStarRadius, uHzBounds);

  vec3 ghostAccum = vec3(0.0);
  vec3 atmoShellAccum = vec3(0.0);
  vec3 tailAccum = vec3(0.0);
  vec3 bridgeAccum = vec3(0.0);
  vec4 ringAccum = vec4(0.0);

  for (int i = 0; i < 3; i++) {
    float kind = uBodyKind[i];
    if (kind < 0.5) continue;
    vec3 bPos = uBodyPos[i];
    float bRad = uBodyRadius[i];

    if (kind > 2.5) {
      vec2 gh = hitSphere(ro, rd, bPos, bRad);
      if (gh.x > 0.0 && gh.x < bestT) {
        vec3 hp = ro + rd * gh.x;
        vec3 gn = normalize(hp - bPos);
        float frBase = clamp(1.0 - abs(dot(gn, -rd)), 0.0, 1.0);
        float fr = frBase * frBase;
        float scan = smoothstep(0.78, 0.96, abs(sin(gn.y * 20.0 + uTime * 2.8)));
        ghostAccum += vec3(0.22, 0.74, 0.98) * (0.18 + 0.78 * fr + 0.38 * scan);
      }
    } else if (kind > 1.5) {
      // Companion EB star corona + Roche-lobe luminous transfer bridge
      coronaCol += shadeCoronaVolumetric(ro, rd, bPos, bRad, uBodyColor[i], 0.36, -uStarSpin * 1.4, bestT, false) * 0.72;
      bridgeAccum += shadeRocheBridge(ro, rd, bPos, bRad, uBodyColor[i], bestT);
    } else {
      // Volumetric outer atmosphere halo, sweeping photoevaporation tail, and Hill-validated rings
      vec4 bp = uBodyPhys[i];
      atmoShellAccum += shadePlanetAtmosphere(ro, rd, bPos, bRad, uBodyTeq[i], uBodyRpEarth[i], bp.z, bestT);
      tailAccum += shadeEscapeTail(ro, rd, bPos, uBodyVel[i], bRad, uBodyTeq[i], uBodyRpEarth[i], bp.w, bestT);
      if (bp.x > 0.05) {
        vec4 rCol = shadePlanetRing(ro, rd, bPos, bRad, bp.x, bp.y, bestT);
        if (rCol.a > 0.01) {
          ringAccum = vec4(mix(ringAccum.rgb, rCol.rgb, rCol.a), max(ringAccum.a, rCol.a));
        }
      }
    }
  }

  col = mix(col, ringAccum.rgb, ringAccum.a);
  col += coronaCol + atmoShellAccum + tailAccum + bridgeAccum + planeGlow + ghostAccum;

  // 4. Restrained NASA Optical Anamorphic Streak & Subtle Chromatic Lens Ghost (dims during transit!)
  float starZ = dot(-ro, uCamFwd);
  if (starZ > 0.25) {
    vec2 starNdc = vec2(dot(-ro, uCamRight), dot(-ro, uCamUp)) / starZ;
    vec2 dStreak = ndc - starNdc;
    float hStreak = exp(-abs(dStreak.y) * 66.0) * exp(-abs(dStreak.x) * 4.0);
    float vStreak = exp(-abs(dStreak.x) * 104.0) * exp(-abs(dStreak.y) * 11.5);
    float flareVis = (1.0 - 0.58 * uTransitDim) * (0.088 + 0.085 * uFlareBoost);
    col += mix(uStarColor, vec3(0.46, 0.80, 1.0), 0.28) * (hStreak + vStreak * 0.38) * flareVis;

    // Subtle opposite-axis optical lens ghost ring when star is near frame
    float onScreen = exp(-dot(starNdc, starNdc) * 1.4);
    if (onScreen > 0.08) {
      vec2 ghostPos = -starNdc * 0.42;
      float dg = length(ndc - ghostPos);
      float gRing = exp(-pow((dg - 0.11) / 0.024, 2.0)) * 0.032 * onScreen * (1.0 - 0.6 * uTransitDim);
      col += mix(vec3(0.28, 0.72, 1.0), uStarColor, 0.35) * gRing;
    }
  }

  // Subtle edge vignette
  vec2 vigUv = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(vigUv, vigUv) * 0.11;
  col *= clamp(vig, 0.78, 1.0);

  // ACES filmic tone mapping
  col = acesFilmic(col * 1.06);

  if (uPixelCrt > 0.5) {
    ivec2 b = ivec2(mod(floor(vUv * uRes / 3.0), 2.0));
    float threshold = (b.x == 0 && b.y == 0) ? 0.15 : (b.x == 1 && b.y == 1) ? 0.35 : (b.x == 1 && b.y == 0) ? 0.65 : 0.85;
    col = floor(col * 12.0 + threshold) / 12.0;
  }

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const TAN_HALF_FOV = Math.tan((24 * Math.PI) / 180);
const SPEED_STEPS = [0.25, 0.5, 1.0, 2.0];

export class Star3DStage {
  constructor() {
    this.viewport = document.getElementById('star3d-viewport');
    this.glCanvas = document.getElementById('canvas-star3d-gl');
    this.hudCanvas = document.getElementById('canvas-star3d-hud');
    this.modeBadge = document.getElementById('star3d-mode-badge');
    this.rendererTag = document.getElementById('star3d-renderer-tag');
    this.physicsTag = document.getElementById('star3d-physics-tag');
    this.focusBarEl = document.getElementById('star3d-focus-bar');
    this.crtBtn = document.getElementById('btn-star3d-crt');
    this.hzVals = document.getElementById('hz-vals');
    this.hzMarker = document.getElementById('hz-marker');
    this.hzStoryBtn = document.getElementById('btn-open-hz-dossier');
    this.starTelemetryGridEl = document.getElementById('star3d-telemetry-grid');
    this.presetGroup = document.getElementById('star3d-cam-presets');

    this.pixelCrt = false;
    this.orbitPaused = false;
    this.orbitSpeedIdx = 2;
    this.yaw = 0.0;
    this.pitch = 0.08;
    this.zoom = 1.0;
    this.velYaw = 0.0;
    this.velPitch = 0.0;
    this.targetYaw = null;
    this.targetPitch = null;
    this.targetZoom = 1.0;
    this.activePreset = 'transit';

    // Click-to-Focus orbiting planet tracking + lit-crescent auto-framing
    this.focusedBodyIdx = -1;
    this._focusManualOrbit = false;
    this.camTarget = [0, 0, 0];
    this.hoverBodyIdx = -1;
    this._bodyScreenHits = [];
    this._pointerPx = null;
    this._pointerMoved = 0;
    this._lastFocusBarKey = '';

    // Multi-touch pinch-to-zoom tracking
    this._activePointers = new Map();
    this._pinchDist = 0;

    // Smooth stellar morph & warp-lock transition
    this._lastTargetTic = null;
    this._warpPulse = 0;
    this._dispStarR = 0.72;
    this._dispStarColor = [1.0, 0.56, 0.30];
    this._dispLimb = [0.42, 0.28];
    this._dispSpotted = 0.0;
    this._dispFlare = 0.0;
    this._dispTransitDim = 0.0;
    this._dispGranScale = 12.0;
    this._dispGranContrast = 1.0;
    this._dispLimbRedden = 0.7;

    this.dragging = false;
    this.dragLast = { x: 0, y: 0 };

    this.simTime = 0;
    this.orbitTime = 0;
    this.waveBuffer = new Float32Array(180);
    this.waveIdx = 0;
    this._lastTelemetryKey = '';

    this.gl = null;
    this.program = null;
    this.uniforms = {};
    this.useWebGL = false;

    this._initWebGL();
    this._bindEvents();
  }

  _initWebGL() {
    if (!this.glCanvas) return;
    try {
      const gl = this.glCanvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false });
      if (!gl) throw new Error('WebGL2 unavailable');

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog) || 'Program link failed');
      }

      this.gl = gl;
      this.program = prog;
      this.uniforms = {
        uRes: gl.getUniformLocation(prog, 'uRes'),
        uCenterPx: gl.getUniformLocation(prog, 'uCenterPx'),
        uFocalPx: gl.getUniformLocation(prog, 'uFocalPx'),
        uTime: gl.getUniformLocation(prog, 'uTime'),
        uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
        uCamRight: gl.getUniformLocation(prog, 'uCamRight'),
        uCamUp: gl.getUniformLocation(prog, 'uCamUp'),
        uCamFwd: gl.getUniformLocation(prog, 'uCamFwd'),
        uStarColor: gl.getUniformLocation(prog, 'uStarColor'),
        uLimb: gl.getUniformLocation(prog, 'uLimb'),
        uStarRadius: gl.getUniformLocation(prog, 'uStarRadius'),
        uStarSpin: gl.getUniformLocation(prog, 'uStarSpin'),
        uSpotted: gl.getUniformLocation(prog, 'uSpotted'),
        uFlareBoost: gl.getUniformLocation(prog, 'uFlareBoost'),
        uPixelCrt: gl.getUniformLocation(prog, 'uPixelCrt'),
        uWarpPulse: gl.getUniformLocation(prog, 'uWarpPulse'),
        uTransitDim: gl.getUniformLocation(prog, 'uTransitDim'),
        uHzBounds: gl.getUniformLocation(prog, 'uHzBounds'),
        uStarPhys: gl.getUniformLocation(prog, 'uStarPhys'),
        uJetStrength: gl.getUniformLocation(prog, 'uJetStrength'),
        uBodyPos: gl.getUniformLocation(prog, 'uBodyPos[0]'),
        uBodyVel: gl.getUniformLocation(prog, 'uBodyVel[0]'),
        uBodyRadius: gl.getUniformLocation(prog, 'uBodyRadius[0]'),
        uBodyKind: gl.getUniformLocation(prog, 'uBodyKind[0]'),
        uBodyColor: gl.getUniformLocation(prog, 'uBodyColor[0]'),
        uBodyTeq: gl.getUniformLocation(prog, 'uBodyTeq[0]'),
        uBodyRpEarth: gl.getUniformLocation(prog, 'uBodyRpEarth[0]'),
        uBodyTidal: gl.getUniformLocation(prog, 'uBodyTidal[0]'),
        uBodySeed: gl.getUniformLocation(prog, 'uBodySeed[0]'),
        uBodyOrbitR: gl.getUniformLocation(prog, 'uBodyOrbitR[0]'),
        uBodyPhys: gl.getUniformLocation(prog, 'uBodyPhys[0]'),
      };
      this.useWebGL = true;
      if (this.rendererTag) this.rendererTag.textContent = 'WEBGL2 VOLUMETRIC';

      this.glCanvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.useWebGL = false;
        if (this.rendererTag) this.rendererTag.textContent = '2D FALLBACK';
      });
    } catch (err) {
      console.warn('[Star3DStage] WebGL2 raytracer fallback:', err.message);
      this.useWebGL = false;
      if (this.rendererTag) this.rendererTag.textContent = '2D FALLBACK';
    }
  }

  _bindEvents() {
    if (this.crtBtn) {
      this.crtBtn.addEventListener('click', () => this.togglePixelCrt());
    }
    if (this.presetGroup) {
      this.presetGroup.querySelectorAll('button[data-cam-preset]').forEach((btn) => {
        btn.addEventListener('click', () => this.setCameraPreset(btn.dataset.camPreset));
      });
    }
    if (this.viewport) {
      this.viewport.addEventListener('pointerdown', (e) => {
        if (e.target.closest?.('#star3d-focus-bar')) return;
        this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.viewport.setPointerCapture?.(e.pointerId);

        if (this._activePointers.size === 2) {
          const pts = Array.from(this._activePointers.values());
          this._pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          this.dragging = false;
          return;
        }

        this.dragging = true;
        this._pointerMoved = 0;
        this.targetYaw = null;
        this.targetPitch = null;
        this.velYaw = 0;
        this.velPitch = 0;
        this.dragLast = { x: e.clientX, y: e.clientY };
      });

      this.viewport.addEventListener('pointermove', (e) => {
        const rect = this.viewport.getBoundingClientRect();
        this._pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };

        if (this._activePointers.has(e.pointerId)) {
          this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        if (this._activePointers.size === 2) {
          const pts = Array.from(this._activePointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          if (this._pinchDist > 8 && dist > 8) {
            const ratio = dist / this._pinchDist;
            this.targetZoom = clamp(this.targetZoom * ratio, 0.55, 3.8);
          }
          this._pinchDist = dist;
          return;
        }

        if (!this.dragging) {
          this._updateBodyHover();
          return;
        }
        const dx = e.clientX - this.dragLast.x;
        const dy = e.clientY - this.dragLast.y;
        this._pointerMoved += Math.hypot(dx, dy);
        if (this._pointerMoved > 5 && this.focusedBodyIdx >= 0) {
          this._focusManualOrbit = true;
        }
        this.dragLast = { x: e.clientX, y: e.clientY };
        const dYaw = -dx * 0.010;
        const dPitch = dy * 0.009;
        this.yaw += dYaw;
        this.pitch = clamp(this.pitch + dPitch, -1.46, 1.46);
        this.velYaw = dYaw;
        this.velPitch = dPitch;
      });

      const endDrag = (e) => {
        this._activePointers.delete(e.pointerId);
        if (this._activePointers.size < 2) this._pinchDist = 0;
        if (this.dragging && this._pointerMoved < 6 && !e.target.closest?.('#star3d-focus-bar')) {
          const hitIdx = this._hitTestBody();
          if (hitIdx >= 0) {
            this.focusBody(this.focusedBodyIdx === hitIdx ? -1 : hitIdx);
          } else if (this.focusedBodyIdx >= 0) {
            this.focusBody(-1);
          }
        }
        this.dragging = false;
      };
      this.viewport.addEventListener('pointerup', endDrag);
      this.viewport.addEventListener('pointercancel', (e) => {
        this._activePointers.delete(e.pointerId);
        this._pinchDist = 0;
        this.dragging = false;
      });
      this.viewport.addEventListener('pointerleave', () => {
        this.dragging = false;
        this._pointerPx = null;
        this.hoverBodyIdx = -1;
        this.viewport.style.cursor = 'grab';
      });

      this.viewport.addEventListener('wheel', (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.91 : 1.10;
        this.targetZoom = clamp(this.targetZoom * factor, 0.55, 3.8);
      }, { passive: false });

      this.viewport.addEventListener('dblclick', (e) => {
        if (e.target.closest?.('#star3d-focus-bar')) return;
        const hitIdx = this._hitTestBody();
        if (hitIdx >= 0) {
          this.focusBody(hitIdx, 2.95);
        } else {
          this.focusBody(-1);
          this.setCameraPreset(this.activePreset || 'transit');
        }
      });
    }
  }

  focusBody(idx, zoomOverride = null) {
    this.focusedBodyIdx = idx;
    this._focusManualOrbit = false;
    this._lastFocusBarKey = '';
    if (idx >= 0) {
      this.targetZoom = zoomOverride ?? 2.30;
      this.targetPitch = 0.20;
    } else {
      this.targetZoom = 1.05;
    }
  }

  _hitTestBody() {
    if (!this._pointerPx) return -1;
    let best = -1;
    let bestD = Infinity;
    for (const h of this._bodyScreenHits) {
      const d = Math.hypot(h.x - this._pointerPx.x, h.y - this._pointerPx.y);
      if (d <= Math.max(20, h.r + 12) && d < bestD) {
        bestD = d;
        best = h.idx;
      }
    }
    return best;
  }

  _updateBodyHover() {
    this.hoverBodyIdx = this._hitTestBody();
    if (this.viewport) {
      this.viewport.style.cursor = this.hoverBodyIdx >= 0 ? 'pointer' : 'grab';
    }
  }

  setCameraPreset(preset) {
    const presets = {
      transit: { yaw: 0.0, pitch: 0.06, zoom: 1.05 },
      topdown: { yaw: 0.18, pitch: 1.32, zoom: 0.86 },
      oblique: { yaw: 0.56, pitch: 0.42, zoom: 0.98 },
    };
    const p = presets[preset] || presets.transit;
    this.activePreset = preset;
    this.focusedBodyIdx = -1;
    this._focusManualOrbit = false;
    this._lastFocusBarKey = '';
    this.velYaw = 0;
    this.velPitch = 0;
    this.targetYaw = p.yaw;
    this.targetPitch = p.pitch;
    this.targetZoom = p.zoom;
    if (this.presetGroup) {
      this.presetGroup.querySelectorAll('button[data-cam-preset]').forEach((b) => {
        b.classList.toggle('active', b.dataset.camPreset === preset);
      });
    }
  }

  togglePixelCrt() {
    this.pixelCrt = !this.pixelCrt;
    if (this.crtBtn) {
      this.crtBtn.textContent = this.pixelCrt ? 'PIXEL-CRT' : 'HI-RES';
      this.crtBtn.classList.toggle('active', this.pixelCrt);
    }
  }

  _computeCamera(w, h, waveH) {
    const baseDist = this.focusedBodyIdx >= 0 ? 1.80 : 5.35;
    const camDist = baseDist / clamp(this.zoom, 0.55, 3.8);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);

    const tgt = this.camTarget;
    const pos = [
      tgt[0] + camDist * cp * sy,
      tgt[1] + camDist * sp,
      tgt[2] + camDist * cp * cy,
    ];
    const fwd = norm3([tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]]);
    const right = norm3(cross3(fwd, [0, 1, 0]));
    const up = cross3(right, fwd);

    const centerX = w * 0.5;
    const centerY = (h - waveH) * 0.51;
    const focalPx = Math.max(40, (h - waveH) * 0.5 / TAN_HALF_FOV);

    const project3D = (wx, wy, wz) => {
      const rx = wx - pos[0];
      const ry = wy - pos[1];
      const rz = wz - pos[2];
      const cz = rx * fwd[0] + ry * fwd[1] + rz * fwd[2];
      if (cz <= 0.08) return null;
      const cx = rx * right[0] + ry * right[1] + rz * right[2];
      const cyProj = rx * up[0] + ry * up[1] + rz * up[2];
      return {
        x: centerX + (cx / cz) * focalPx,
        y: centerY - (cyProj / cz) * focalPx,
        z: cz,
        scale: focalPx / cz,
      };
    };

    return { pos, fwd, right, up, camDist, centerX, centerY, focalPx, project3D };
  }

  _resolveAstrophysics(snapshot, selectedPassIdx) {
    const target = snapshot?.target;
    const stageIdx = snapshot?.stageIdx ?? 11;
    const star = target?.star || {};
    const pass = getBestPass(target, selectedPassIdx);
    const passes = Array.isArray(target?.passes) ? target.passes : [];
    const vet = pass?.vetting || {};

    const teff = safeNum(star.teff, 3600);
    const radiusRsun = clamp(safeNum(star.radiusRsun, 0.45), 0.012, 18.0);
    const logg = safeNum(star.logg, null);
    const color = starColorFromTeff(teff);

    const rotTriggered = Boolean(target?.rotationSpectrum?.triggered)
      || (target?.sectors || []).some((s) => safeNum(s.rotP, null) !== null);
    const rotP = safeNum(target?.rotationSpectrum?.peakPeriod, null)
      || safeNum((target?.sectors || []).find((s) => safeNum(s.rotP, null) !== null)?.rotP, null);

    const flareCount = (target?.sectors || []).reduce((acc, s) => acc + ((s.lightcurve?.flareT || []).length), 0);
    const flareBoost = clamp(flareCount / 6.0, 0, 1.0);
    const archetype = classifyStellarArchetype({
      teff,
      radiusRsun,
      logg,
      rotP,
      flareCount,
      label: target?.label || '',
      edgeCaseFlags: target?.edgeCaseFlags || [],
    });

    const oeFail = String(vet.oddEven?.status || '').toLowerCase() === 'fail';
    const secSig = safeNum(vet.secondary?.sigma, 0);
    const secFailPos = String(vet.secondary?.status || '').toLowerCase() === 'fail' && secSig > 0;
    const secAntiFail = String(vet.secondary?.status || '').toLowerCase() === 'fail' && secSig < -3.5;
    const flatFail = String(vet.flatness?.status || '').toLowerCase() === 'fail';
    const cenFail = String(vet.centroid?.status || '').toLowerCase() === 'fail'
      || String(target?.deepVet?.tpf?.status || '').toLowerCase() === 'fail';

    const statusUp = String(target?.status || 'NULL').toUpperCase();
    const isSibling = statusUp === 'KNOWN_ALIAS' || Boolean(target?.siblingInfo)
      || (target?.edgeCaseFlags || []).some((f) => String(f).toUpperCase().includes('SIBLING') || String(f).toUpperCase().includes('ALIAS'));

    let mode = 'SCANNING';
    let badgeText = 'BLS SCANNING';
    let badgeClass = 'chip chip-cyan';

    if (!target || stageIdx < 8) {
      mode = 'SCANNING';
      badgeText = stageIdx < 5 ? 'ACQUIRING STAR' : 'PRE-PROCESSING';
      badgeClass = 'chip chip-cyan';
    } else if (isSibling) {
      mode = 'SIBLING_GHOST';
      badgeText = 'SIBLING GHOST-ORBIT';
      badgeClass = 'chip chip-cyan';
    } else if (oeFail || secFailPos) {
      mode = 'EB';
      badgeText = 'ECLIPSING BINARY (FP)';
      badgeClass = 'chip chip-red';
    } else if (rotTriggered && (statusUp === 'FALSE_POSITIVE' || flatFail || secAntiFail || (rotP && rotP < 2.5 && statusUp !== 'PROMISING' && statusUp !== 'CANDIDATE'))) {
      mode = 'ROTATOR';
      badgeText = `SPOTTED ROTATOR (${rotP ? rotP.toFixed(2) + 'd' : 'FAST'})`;
      badgeClass = 'chip chip-amber';
    } else if ((statusUp === 'PROMISING' || statusUp === 'MARGINAL' || statusUp === 'CANDIDATE') && pass && safeNum(pass.periodDays, 0) > 0) {
      mode = 'TRANSIT';
      const nPl = passes.filter((p) => ['PROMISING', 'MARGINAL', 'CANDIDATE'].includes(String(p.status || '').toUpperCase())).length;
      badgeText = nPl > 1 ? `MULTI-PLANET TRANSIT (${nPl})` : 'PLANETARY TRANSIT';
      badgeClass = (statusUp === 'PROMISING' || statusUp === 'CANDIDATE') ? 'chip chip-green' : 'chip chip-amber';
    } else if (rotTriggered) {
      mode = 'ROTATOR';
      badgeText = `ROTATING STAR (${rotP ? rotP.toFixed(2) + 'd' : 'ACTIVE'})`;
      badgeClass = 'chip chip-amber';
    } else {
      mode = 'SCANNING';
      badgeText = statusUp === 'NULL' ? 'QUIET STAR · NULL' : statusUp;
      badgeClass = 'chip';
    }

    const transitPasses = passes.filter((p) => safeNum(p.periodDays, 0) > 0 && ['PROMISING', 'MARGINAL', 'CANDIDATE'].includes(String(p.status || '').toUpperCase()));
    const activeBodies = transitPasses.length > 0 ? transitPasses : (pass && safeNum(pass.periodDays, 0) > 0 ? [pass] : []);

    const starWorldR = clamp(0.46 + 0.56 * Math.pow(radiusRsun, 0.55), 0.56, 1.05);
    const refRingWorldR = clamp(starWorldR / Math.pow(radiusRsun, 0.55), 0.92, 1.48);

    let hzInnerWorld = starWorldR * 2.55;
    let hzOuterWorld = starWorldR * 3.35;
    const starTelem = computeStarTelemetry(target);
    if (starTelem.hzPeriodInnerD && activeBodies.length > 0) {
      const refP = safeNum(activeBodies[0].periodDays, 5.0);
      const ratioIn = clamp(Math.pow(starTelem.hzPeriodInnerD / Math.max(0.5, refP), 0.38), 1.12, 2.25);
      hzInnerWorld = clamp(starWorldR * 1.65 * ratioIn, starWorldR * 1.85, starWorldR * 3.10);
      hzOuterWorld = clamp(hzInnerWorld * 1.34, hzInnerWorld + 0.35, starWorldR * 4.15);
    }

    return {
      target,
      pass,
      activeBodies,
      mode,
      badgeText,
      badgeClass,
      teff,
      radiusRsun,
      logg,
      archetype,
      starWorldR,
      refRingWorldR,
      hzInnerWorld,
      hzOuterWorld,
      color,
      rotP: rotP || 1.0,
      flareBoost,
      cenFail,
      flatFail,
      stageIdx,
      stageProgress: snapshot?.stageProgress ?? 1,
      starTelem,
    };
  }

  _buildOrbitingBodies(astro, starSpin, dispStarR) {
    const bodies = [];
    let instantFluxDrop = 0;
    let activelyTransiting = false;
    let transitLabel = '';

    const ticNum = Number(String(astro.target?.ticId || '2457').replace(/\D/g, '')) || 2457;

    if (astro.mode === 'ROTATOR') {
      instantFluxDrop = -0.54 * Math.cos(starSpin) - 0.16 * Math.cos(starSpin * 2.0 + 0.6);
    } else if (astro.mode === 'EB') {
      const orbitR = dispStarR * 2.35;
      const theta = this.orbitTime * 1.45;
      const yTilt = astro.flatFail ? dispStarR * 0.42 : 0.08;
      const wx = Math.sin(theta) * orbitR;
      const wz = Math.cos(theta) * orbitR;
      const wy = Math.cos(theta) * yTilt;
      const vx = Math.cos(theta) * orbitR * 1.45;
      const vz = -Math.sin(theta) * orbitR * 1.45;
      const vy = -Math.sin(theta) * yTilt * 1.45;
      const compR = dispStarR * 0.36;

      bodies.push({
        kind: 2,
        pos: [wx, wy, wz],
        vel: [vx, vy, vz],
        radius: compR,
        orbitR,
        yTilt,
        theta,
        angSpeed: 1.45,
        color: [1.0, 0.42, 0.22],
        teq: 3200,
        rpEarth: 20,
        tidalLock: 1,
        seed: 0.42,
        aAu: null,
        vOrbKms: null,
        worldClass: 'EB COMPANION',
        periodDays: safeNum(astro.pass?.periodDays, 2.0),
        inHz: false,
        shortLabel: 'EB',
        label: 'EB COMP',
        hudColor: COLORS.red,
        dashed: false,
      });

      const inFront = wz > 0;
      const distX = Math.abs(wx);
      if (distX < dispStarR + compR * 0.65) {
        const overlap = Math.exp(-Math.pow(distX / (dispStarR * 0.68), 2));
        instantFluxDrop = inFront ? -0.92 * overlap : -0.56 * overlap;
        activelyTransiting = true;
        transitLabel = inFront ? 'PRIMARY ECLIPSE (ODD)' : 'SECONDARY (EVEN ≠ ODD)';
      }
    } else if (astro.mode === 'SIBLING_GHOST') {
      const orbitR = dispStarR * 1.95;
      const theta = this.orbitTime * 1.25;
      const wx = Math.sin(theta) * orbitR;
      const wz = Math.cos(theta) * orbitR;
      bodies.push({
        kind: 3,
        pos: [wx, 0, wz],
        vel: [Math.cos(theta) * orbitR * 1.25, 0, -Math.sin(theta) * orbitR * 1.25],
        radius: dispStarR * 0.14,
        orbitR,
        yTilt: 0,
        theta,
        angSpeed: 1.25,
        color: [0.22, 0.74, 0.98],
        teq: 450,
        rpEarth: 2.0,
        tidalLock: 1,
        seed: 0.15,
        aAu: null,
        vOrbKms: null,
        worldClass: 'MASKED HOST',
        periodDays: safeNum(astro.pass?.periodDays, 3.0),
        inHz: false,
        shortLabel: 'HOST',
        label: 'MASKED HOST',
        hudColor: COLORS.cyan,
        dashed: true,
      });
      instantFluxDrop = Math.sin(this.simTime * 9.0) * 0.04;
    } else if (astro.mode === 'TRANSIT') {
      const palette = [
        [0.42, 0.76, 0.96],
        [0.86, 0.68, 0.48],
        [0.45, 0.86, 0.68],
      ];
      const hudCols = [COLORS.green, COLORS.cyan, COLORS.amber];

      const sortedBodies = astro.activeBodies
        .slice(0, 3)
        .map((b, origIdx) => ({ b, origIdx, pDays: safeNum(b.periodDays, 5.0) }))
        .sort((x, y) => x.pDays - y.pDays);
      const minP = Math.max(0.25, sortedBodies[0]?.pDays || 3.0);
      const mStar = safeNum(astro.starTelem?.massMsun, clamp(Math.pow(astro.radiusRsun, 1.05), 0.1, 1.5));

      sortedBodies.forEach(({ b, origIdx, pDays }, idx) => {
        const depthPpm = safeNum(b.depthPpm, 1200);
        const phys = b.vetting?.physical || {};
        const rpEarth = safeNum(phys.rpRearth, null) ?? (Math.sqrt(Math.max(100, depthPpm) * 1e-6) * astro.radiusRsun * 109.076);
        const aAu = Math.pow(Math.pow(pDays / 365.25, 2) * mStar, 1 / 3);
        const vOrbKms = (2 * Math.PI * aAu * 1.4959787e8) / (pDays * 86400);
        let teq = safeNum(phys.teqK, null);
        if (teq === null) {
          const aRsun = aAu * 215.032;
          teq = astro.teff * Math.sqrt(astro.radiusRsun / Math.max(0.1, 2 * aRsun)) * Math.pow(0.7, 0.25);
        }
        const seff = safeNum(phys.seffEarth, null);
        const inHz = (seff !== null && seff >= 0.18 && seff <= 1.65) || (teq >= 190 && teq <= 345);

        const keplerRatio = Math.pow(Math.max(1.0, pDays / minP), 2 / 3);
        const orbitR = dispStarR * clamp(1.68 + idx * 0.42 + Math.log2(keplerRatio) * 0.42, 1.68, 3.65);
        const angSpeed = 1.60 / Math.pow(clamp(pDays / 3.2, 0.35, 6.0), 0.55);
        const theta = this.orbitTime * angSpeed + idx * 2.25;
        const wx = Math.sin(theta) * orbitR;
        const wz = Math.cos(theta) * orbitR;
        const yTilt = (idx === 1 ? 0.045 : idx === 2 ? -0.05 : -0.02) * dispStarR;
        const wy = Math.cos(theta) * yTilt;
        const vx = Math.cos(theta) * orbitR * angSpeed;
        const vz = -Math.sin(theta) * orbitR * angSpeed;
        const vy = -Math.sin(theta) * yTilt * angSpeed;

        const rpRatio = Math.sqrt(Math.max(150, depthPpm) * 1e-6);
        const plRad = clamp(dispStarR * rpRatio * 2.40, 0.078, 0.23);
        const pNum = b.pass ?? origIdx + 1;
        const seed = ((ticNum * 0.0173 + idx * 0.371) % 1 + 1) % 1;

        const pm = evaluatePlanetPhysicalModel({
          rp: rpEarth,
          teq,
          seff,
          periodDays: pDays,
          aAu,
          mStar,
          seed: ticNum + idx * 17,
        });
        const tidalLock = pm.tidallyLocked ? 1.0 : 0.0;
        const worldClass = pm.worldClass;

        bodies.push({
          kind: 1,
          pos: [wx, wy, wz],
          vel: [vx, vy, vz],
          radius: plRad,
          orbitR,
          yTilt,
          theta,
          angSpeed,
          color: palette[idx % palette.length],
          teq,
          rpEarth,
          tidalLock,
          seed,
          bodyPhys: [
            pm.ringStrength,
            pm.ringType === 'icy' ? 1.0 : 0.0,
            pm.atmoRetained,
            pm.photoEvap,
          ],
          aAu,
          vOrbKms,
          worldClass,
          periodDays: pDays,
          inHz,
          shortLabel: `P${pNum}${inHz ? ' ★HZ' : ''}`,
          label: `P${pNum} · ${pDays.toFixed(2)}d · ${rpEarth.toFixed(1)}R⊕`,
          hudColor: inHz ? COLORS.green : hudCols[idx % hudCols.length],
          dashed: false,
        });

        // Primary transit + live T1/T2/T3/T4 contact label when crossing front of star (+Z)
        if (wz > 0 && Math.abs(wx) < dispStarR + plRad * 0.6) {
          const xNorm = Math.abs(wx) / (dispStarR + plRad * 0.45);
          const ingress = clamp((1 - xNorm) * 5.2, 0, 1);
          const limbFactor = Math.sqrt(Math.max(0.28, 1 - Math.min(0.99, xNorm * xNorm)));
          const mag = clamp(Math.sqrt(depthPpm / 3400), 0.28, 0.96);
          instantFluxDrop -= mag * ingress * limbFactor;
          activelyTransiting = true;
          const movingRight = vx >= 0;
          const onLeft = wx < 0;
          const nearLimb = Math.abs(wx) > dispStarR - plRad * 1.1;
          const contact = nearLimb
            ? ((onLeft === movingRight) ? 'T1–T2 INGRESS' : 'T3–T4 EGRESS')
            : 'MID-TRANSIT (T2–T3)';
          transitLabel = `${contact} · P${pNum}`;
        } else if (wz < 0 && teq > 750 && Math.abs(wx) < dispStarR * 0.95) {
          const xNorm = Math.abs(wx) / (dispStarR * 0.95);
          const occ = clamp((1 - xNorm) * 4.0, 0, 1);
          instantFluxDrop -= 0.08 * occ;
        }
      });
    } else {
      instantFluxDrop = Math.sin(this.simTime * 11.3) * 0.035;
    }

    return { bodies, instantFluxDrop, activelyTransiting, transitLabel };
  }

  _renderFocusBar(bodies) {
    if (!this.focusBarEl) return;
    const spd = SPEED_STEPS[this.orbitSpeedIdx] || 1.0;
    const key = `${this.focusedBodyIdx}|${this.orbitPaused ? 1 : 0}|${spd}|${bodies.map((b) => b.shortLabel).join(',')}`;
    if (key === this._lastFocusBarKey) return;
    this._lastFocusBarKey = key;

    if (!bodies.length) {
      this.focusBarEl.innerHTML = '';
      return;
    }

    let html = `<button type="button" class="star3d-focus-btn ${this.focusedBodyIdx < 0 ? 'active' : ''}" data-focus-idx="-1" title="Center camera on host star">★ STAR</button>`;
    bodies.forEach((b, idx) => {
      html += `<button type="button" class="star3d-focus-btn ${b.inHz ? 'is-hz' : ''} ${this.focusedBodyIdx === idx ? 'active' : ''}" data-focus-idx="${idx}" title="Fly close-up lit-crescent camera to ${escapeHtml(b.label)} (${escapeHtml(b.worldClass)})">${escapeHtml(b.shortLabel)}</button>`;
    });
    html += `<button type="button" class="star3d-focus-btn" data-cycle-speed="1" title="Cycle orbital simulation speed (${spd}×)">${spd}×</button>`;
    html += `<button type="button" class="star3d-focus-btn ${this.orbitPaused ? 'active' : ''}" data-toggle-orbit="1" title="Freeze / Resume orbital motion">${this.orbitPaused ? '▶ ORBIT' : '⏸'}</button>`;
    if (this.focusedBodyIdx >= 0) {
      html += `<button type="button" class="star3d-focus-btn" data-reset-cam="1" title="Reset camera to system overview">↺</button>`;
    }

    this.focusBarEl.innerHTML = html;
    this.focusBarEl.querySelectorAll('button[data-focus-idx]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.focusBody(Number(btn.dataset.focusIdx));
      });
    });
    this.focusBarEl.querySelector('button[data-cycle-speed]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.orbitSpeedIdx = (this.orbitSpeedIdx + 1) % SPEED_STEPS.length;
      this._lastFocusBarKey = '';
    });
    this.focusBarEl.querySelector('button[data-toggle-orbit]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.orbitPaused = !this.orbitPaused;
      this._lastFocusBarKey = '';
    });
    this.focusBarEl.querySelector('button[data-reset-cam]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setCameraPreset(this.activePreset || 'transit');
    });
  }

  render(snapshot, selectedPassIdx, dtMs = 16) {
    const spd = SPEED_STEPS[this.orbitSpeedIdx] || 1.0;
    this.simTime += dtMs / 1000;
    if (!this.orbitPaused) {
      this.orbitTime += (dtMs / 1000) * spd;
    }

    const targetTic = snapshot?.target?.ticId || null;
    if (targetTic && targetTic !== this._lastTargetTic) {
      this._lastTargetTic = targetTic;
      this._warpPulse = 1.0;
      this.focusedBodyIdx = -1;
      this._focusManualOrbit = false;
      this._lastFocusBarKey = '';
      if (this.targetZoom > 1.6) this.targetZoom = 1.05;
    }
    this._warpPulse = Math.max(0, this._warpPulse - dtMs / 550);

    const astro = this._resolveAstrophysics(snapshot, selectedPassIdx);

    const morphK = clamp(dtMs / 240, 0.06, 0.30);
    this._dispStarR += (astro.starWorldR - this._dispStarR) * morphK;
    for (let c = 0; c < 3; c++) {
      this._dispStarColor[c] += (astro.color.rgb[c] - this._dispStarColor[c]) * morphK;
    }
    this._dispLimb[0] += (astro.color.limb[0] - this._dispLimb[0]) * morphK;
    this._dispLimb[1] += (astro.color.limb[1] - this._dispLimb[1]) * morphK;
    this._dispSpotted += ((astro.mode === 'ROTATOR' ? 1.0 : 0.0) - this._dispSpotted) * morphK;
    this._dispFlare += (astro.flareBoost - this._dispFlare) * morphK;
    this._dispGranScale += ((astro.archetype?.granScale ?? 12.0) - this._dispGranScale) * morphK;
    this._dispGranContrast += ((astro.archetype?.granContrast ?? 1.0) - this._dispGranContrast) * morphK;
    this._dispLimbRedden += ((astro.archetype?.limbRedden ?? 0.65) - this._dispLimbRedden) * morphK;

    if (this.modeBadge) {
      this.modeBadge.textContent = astro.badgeText;
      this.modeBadge.className = astro.badgeClass;
    }

    this._updateHzStrip(astro);
    this._updateStarTelemetryGrid(snapshot);

    const rect = this.viewport?.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return;

    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const waveH = 40;

    const rotSpeed = astro.mode === 'ROTATOR' ? (2.2 / clamp(astro.rotP, 0.25, 3.0)) : 0.22;
    const starSpin = this.simTime * rotSpeed;

    const sim = this._buildOrbitingBodies(astro, starSpin, this._dispStarR);
    this._renderFocusBar(sim.bodies);

    if (this.focusedBodyIdx >= sim.bodies.length) {
      this.focusedBodyIdx = -1;
      this._focusManualOrbit = false;
    }

    // Smart Lit-Crescent Auto-Track: glides around focused planet at ~62 deg sunlit crescent
    // with the blazing host star visible over its limb (yields immediately when user drags!)
    if (this.focusedBodyIdx >= 0 && !this._focusManualOrbit && !this.dragging && sim.bodies[this.focusedBodyIdx]) {
      const fb = sim.bodies[this.focusedBodyIdx];
      const desiredYaw = fb.theta + 1.08;
      const diffYaw = wrapAngle(desiredYaw - this.yaw);
      this.yaw += diffYaw * clamp(dtMs / 180, 0.05, 0.25);
    }

    const lerpK = clamp(dtMs / 160, 0.06, 0.35);
    if (this.targetPitch !== null) {
      this.pitch += (this.targetPitch - this.pitch) * lerpK;
      if (Math.abs(this.targetPitch - this.pitch) < 0.002) {
        this.pitch = this.targetPitch;
        this.targetPitch = null;
      }
    } else if (!this.dragging && Math.abs(this.velPitch) > 0.0001) {
      this.pitch = clamp(this.pitch + this.velPitch, -1.46, 1.46);
      this.velPitch *= 0.89;
    }

    if (this.targetYaw !== null) {
      const dY = wrapAngle(this.targetYaw - this.yaw);
      this.yaw += dY * lerpK;
      if (Math.abs(dY) < 0.002) {
        this.yaw = this.targetYaw;
        this.targetYaw = null;
      }
    } else if (!this.dragging && Math.abs(this.velYaw) > 0.0001) {
      this.yaw += this.velYaw;
      this.velYaw *= 0.90;
    }

    this.zoom += (this.targetZoom - this.zoom) * lerpK;

    const goalTarget = this.focusedBodyIdx >= 0 ? sim.bodies[this.focusedBodyIdx].pos : [0, 0, 0];
    const focusK = clamp(dtMs / 120, 0.08, 0.40);
    this.camTarget[0] += (goalTarget[0] - this.camTarget[0]) * focusK;
    this.camTarget[1] += (goalTarget[1] - this.camTarget[1]) * focusK;
    this.camTarget[2] += (goalTarget[2] - this.camTarget[2]) * focusK;

    const targetDim = sim.activelyTransiting ? clamp(Math.abs(sim.instantFluxDrop), 0, 1) : 0;
    this._dispTransitDim += (targetDim - this._dispTransitDim) * 0.2;

    if (this.physicsTag) {
      if (this.focusedBodyIdx >= 0 && sim.bodies[this.focusedBodyIdx]) {
        const fb = sim.bodies[this.focusedBodyIdx];
        const vTxt = fb.vOrbKms ? ` · ${Math.round(fb.vOrbKms)} km/s` : '';
        this.physicsTag.textContent = `${fb.worldClass}${vTxt} · DRAG TO ORBIT`;
      } else {
        this.physicsTag.textContent = `ZOOM ${this.zoom.toFixed(1)}× · DRAG / PINCH / CLICK PLANET`;
      }
    }

    const cam = this._computeCamera(w, h, waveH);

    if (this.useWebGL && this.gl) {
      this._renderWebGL(w, h, dpr, cam, astro, starSpin, sim.bodies);
    } else {
      this._renderFallback2D(cam, astro, starSpin, sim.bodies);
    }

    this._renderHudOverlay(w, h, waveH, cam, astro, sim);
  }

  _renderWebGL(w, h, dpr, cam, astro, starSpin, bodies) {
    const gl = this.gl;
    const pw = Math.floor(w * dpr);
    const ph = Math.floor(h * dpr);
    if (this.glCanvas.width !== pw || this.glCanvas.height !== ph) {
      this.glCanvas.width = pw;
      this.glCanvas.height = ph;
    }

    const posArr = new Float32Array(9);
    const velArr = new Float32Array(9);
    const radArr = new Float32Array(3);
    const kindArr = new Float32Array(3);
    const colArr = new Float32Array(9);
    const teqArr = new Float32Array(3);
    const rpArr = new Float32Array(3);
    const tidalArr = new Float32Array(3);
    const seedArr = new Float32Array(3);
    const orbitRArr = new Float32Array(3);
    const physArr = new Float32Array(12);

    for (let i = 0; i < 3; i++) {
      const b = bodies[i];
      if (!b) continue;
      posArr[i * 3] = b.pos[0];
      posArr[i * 3 + 1] = b.pos[1];
      posArr[i * 3 + 2] = b.pos[2];
      velArr[i * 3] = b.vel ? b.vel[0] : 0;
      velArr[i * 3 + 1] = b.vel ? b.vel[1] : 0;
      velArr[i * 3 + 2] = b.vel ? b.vel[2] : 0;
      radArr[i] = b.radius;
      kindArr[i] = b.kind;
      colArr[i * 3] = b.color[0];
      colArr[i * 3 + 1] = b.color[1];
      colArr[i * 3 + 2] = b.color[2];
      teqArr[i] = b.teq;
      rpArr[i] = b.rpEarth;
      tidalArr[i] = b.tidalLock ?? 0.0;
      seedArr[i] = b.seed ?? (i * 0.37);
      orbitRArr[i] = b.orbitR ?? 0.0;
      const bp = b.bodyPhys || [0, 0, 1, 0];
      physArr[i * 4] = bp[0];
      physArr[i * 4 + 1] = bp[1];
      physArr[i * 4 + 2] = bp[2];
      physArr[i * 4 + 3] = bp[3];
    }

    gl.viewport(0, 0, pw, ph);
    gl.useProgram(this.program);
    gl.uniform2f(this.uniforms.uRes, pw, ph);
    gl.uniform2f(this.uniforms.uCenterPx, cam.centerX * dpr, (h - cam.centerY) * dpr);
    gl.uniform1f(this.uniforms.uFocalPx, cam.focalPx * dpr);
    gl.uniform1f(this.uniforms.uTime, this.simTime);

    gl.uniform3fv(this.uniforms.uCamPos, cam.pos);
    gl.uniform3fv(this.uniforms.uCamRight, cam.right);
    gl.uniform3fv(this.uniforms.uCamUp, cam.up);
    gl.uniform3fv(this.uniforms.uCamFwd, cam.fwd);

    gl.uniform3fv(this.uniforms.uStarColor, this._dispStarColor);
    gl.uniform2fv(this.uniforms.uLimb, this._dispLimb);
    gl.uniform1f(this.uniforms.uStarRadius, this._dispStarR);
    gl.uniform1f(this.uniforms.uStarSpin, starSpin);
    gl.uniform1f(this.uniforms.uSpotted, this._dispSpotted);
    gl.uniform1f(this.uniforms.uFlareBoost, this._dispFlare);
    gl.uniform1f(this.uniforms.uPixelCrt, this.pixelCrt ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.uWarpPulse, this._warpPulse);
    gl.uniform1f(this.uniforms.uTransitDim, this._dispTransitDim);

    const showHz = astro.mode === 'TRANSIT' || astro.mode === 'SCANNING' || astro.mode === 'SIBLING_GHOST';
    gl.uniform2f(this.uniforms.uHzBounds, showHz ? astro.hzInnerWorld : -1.0, showHz ? astro.hzOuterWorld : -1.0);
    gl.uniform4f(
      this.uniforms.uStarPhys,
      this._dispGranScale,
      this._dispGranContrast,
      this._dispLimbRedden,
      astro.archetype?.kindId ?? 0
    );
    gl.uniform1f(this.uniforms.uJetStrength, astro.archetype?.jetStrength ?? 0.0);

    gl.uniform3fv(this.uniforms.uBodyPos, posArr);
    gl.uniform3fv(this.uniforms.uBodyVel, velArr);
    gl.uniform1fv(this.uniforms.uBodyRadius, radArr);
    gl.uniform1fv(this.uniforms.uBodyKind, kindArr);
    gl.uniform3fv(this.uniforms.uBodyColor, colArr);
    gl.uniform1fv(this.uniforms.uBodyTeq, teqArr);
    gl.uniform1fv(this.uniforms.uBodyRpEarth, rpArr);
    gl.uniform1fv(this.uniforms.uBodyTidal, tidalArr);
    gl.uniform1fv(this.uniforms.uBodySeed, seedArr);
    gl.uniform1fv(this.uniforms.uBodyOrbitR, orbitRArr);
    gl.uniform4fv(this.uniforms.uBodyPhys, physArr);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  _renderFallback2D(cam, astro, starSpin, bodies) {
    const res = setupHiDPICanvas(this.glCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const originP = cam.project3D(0, 0, 0);
    if (!originP) return;
    const starPxR = Math.max(12, this._dispStarR * originP.scale);

    const drawList = [{ kind: 'star', z: originP.z, p: originP, r: starPxR }];
    for (const b of bodies) {
      const bp = cam.project3D(b.pos[0], b.pos[1], b.pos[2]);
      if (bp) drawList.push({ kind: 'body', z: bp.z, p: bp, r: Math.max(3, b.radius * bp.scale), b });
    }
    drawList.sort((a, b) => b.z - a.z);

    for (const item of drawList) {
      if (item.kind === 'star') {
        const g = ctx.createRadialGradient(item.p.x, item.p.y, item.r * 0.2, item.p.x, item.p.y, item.r * 1.7);
        g.addColorStop(0, '#FFF5E2');
        g.addColorStop(0.55, astro.color.hex);
        g.addColorStop(1, 'rgba(7, 9, 13, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(item.p.x, item.p.y, item.r * 1.7, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = astro.color.hex;
        ctx.beginPath();
        ctx.arc(item.p.x, item.p.y, item.r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const b = item.b;
        ctx.fillStyle = b.kind === 2 ? '#FF7033' : b.kind === 3 ? 'rgba(56,189,248,0.28)' : '#0B1018';
        ctx.strokeStyle = b.hudColor;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(item.p.x, item.p.y, item.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  _renderHudOverlay(w, h, waveH, cam, astro, sim) {
    const res = setupHiDPICanvas(this.hudCanvas);
    if (!res) return;
    const { ctx } = res;
    ctx.clearRect(0, 0, w, h);

    const originP = cam.project3D(0, 0, 0);
    this._bodyScreenHits = [];

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h - waveH);
    ctx.clip();

    // 1. Subtle 3D Orbital-Plane Radial Spokes
    const gridAlpha = clamp(0.08 + Math.abs(Math.sin(this.pitch)) * 0.22, 0.06, 0.30);
    ctx.strokeStyle = `rgba(51, 65, 85, ${gridAlpha.toFixed(2)})`;
    ctx.lineWidth = 0.75;
    const maxGridR = this._dispStarR * 3.65;
    for (let s = 0; s < 8; s++) {
      const ang = (s / 8) * Math.PI * 2;
      const p0 = cam.project3D(Math.sin(ang) * this._dispStarR * 1.2, 0, Math.cos(ang) * this._dispStarR * 1.2);
      const p1 = cam.project3D(Math.sin(ang) * maxGridR, 0, Math.cos(ang) * maxGridR);
      if (p0 && p1) {
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // 3D Habitable Zone Label & AU Scale Ticks when tilted enough to see orbital plane
    if (Math.abs(Math.sin(this.pitch)) > 0.20 && (astro.mode === 'TRANSIT' || astro.mode === 'SCANNING')) {
      const hzMid = (astro.hzInnerWorld + astro.hzOuterWorld) * 0.5;
      const pHz = cam.project3D(hzMid * 0.82, 0, hzMid * 0.57);
      if (pHz) {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.86)';
        ctx.font = '7.5px "JetBrains Mono", monospace';
        ctx.fillText('HABITABLE ZONE', pHz.x + 4, pHz.y);
      }

      if (this.focusedBodyIdx < 0) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        ctx.font = '7px "JetBrains Mono", monospace';
        sim.bodies.forEach((b) => {
          if (b.aAu && b.aAu > 0) {
            const pAu = cam.project3D(b.orbitR, 0, 0);
            if (pAu) {
              ctx.fillText(`${b.aAu < 0.1 ? b.aAu.toFixed(3) : b.aAu.toFixed(2)} AU`, pAu.x + 4, pAu.y + 9);
            }
          }
        });
      }
    }

    // 2. Faint dotted 1.0 R_sun comparison reticle around Star (when not zoomed onto planet)
    if (originP && this.focusedBodyIdx < 0) {
      const refPxR = astro.refRingWorldR * originP.scale;
      ctx.save();
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = 'rgba(124, 139, 159, 0.30)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(originP.x, originP.y, refPxR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COLORS.muted;
      ctx.font = '8px "JetBrains Mono", monospace';
      ctx.fillText('1.0 R☉ REF', originP.x + refPxR * 0.68, originP.y - refPxR * 0.72);
      ctx.restore();
    }

    // 3. 3D "→ TESS OBSERVER (+Z)" Photometry Sightline Beam (visible when tilted)
    const tiltReveal = clamp(Math.hypot(Math.sin(this.yaw), Math.sin(this.pitch)) * 1.3 - 0.18, 0, 1);
    if (tiltReveal > 0.05) {
      const bStart = cam.project3D(0, 0, this._dispStarR * 1.15);
      const bEnd = cam.project3D(0, 0, this._dispStarR * 3.70);
      if (bStart && bEnd) {
        ctx.save();
        ctx.strokeStyle = `rgba(56, 189, 248, ${(0.58 * tiltReveal).toFixed(2)})`;
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(bStart.x, bStart.y);
        ctx.lineTo(bEnd.x, bEnd.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = `rgba(56, 189, 248, ${(0.88 * tiltReveal).toFixed(2)})`;
        ctx.font = '8px "JetBrains Mono", monospace';
        ctx.fillText('→ TESS OBSERVER (+Z)', bEnd.x + 4, bEnd.y + 3);
        ctx.restore();
      }
    }

    // 3b. Live Transit Chord Projection across Stellar Disk during near-edge-on TRANSIT view
    if (astro.mode === 'TRANSIT' && originP && this.focusedBodyIdx < 0 && Math.abs(Math.sin(this.pitch)) < 0.25 && sim.bodies.length > 0) {
      const b0 = sim.bodies[0];
      const starPxR = this._dispStarR * originP.scale;
      const chordP = cam.project3D(0, b0.yTilt, this._dispStarR);
      if (chordP && starPxR > 24) {
        ctx.save();
        ctx.strokeStyle = sim.activelyTransiting ? 'rgba(34, 197, 94, 0.55)' : 'rgba(56, 189, 248, 0.22)';
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(originP.x - starPxR * 1.18, chordP.y);
        ctx.lineTo(originP.x + starPxR * 1.18, chordP.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // 4. Scanning radar pulse ring in SCANNING / SIBLING_GHOST mode
    if (astro.mode === 'SCANNING' || astro.mode === 'SIBLING_GHOST') {
      const sweepR = this._dispStarR * (1.35 + ((this.simTime * 0.65) % 1.95));
      const alpha = clamp(1 - (sweepR - this._dispStarR * 1.35) / (this._dispStarR * 1.95), 0, 0.70);
      const col = astro.mode === 'SIBLING_GHOST'
        ? `rgba(245, 158, 11, ${(alpha * 0.75).toFixed(2)})`
        : `rgba(56, 189, 248, ${(alpha * 0.70).toFixed(2)})`;
      this._stroke3DCircle(ctx, cam, sweepR, 0, col, null);
    }

    // 5. Rotator spin axis pole marker
    if (astro.mode === 'ROTATOR') {
      const pTop = cam.project3D(0, this._dispStarR * 1.48, 0);
      const pBot = cam.project3D(0, -this._dispStarR * 1.48, 0);
      if (pTop && pBot) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.6)';
        ctx.beginPath();
        ctx.moveTo(pTop.x, pTop.y);
        ctx.lineTo(pBot.x, pBot.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = COLORS.amber;
        ctx.font = '8px "JetBrains Mono", monospace';
        ctx.fillText(`SPIN AXIS · Prot ${astro.rotP.toFixed(2)}d`, pTop.x + 5, pTop.y + 3);
        ctx.restore();
      }
    }

    // 6. Split 3D Orbit Paths + Glowing Velocity Wake Trails + Clickable Tracking Callouts + 3D Velocity Vector
    const starCamZ = originP ? originP.z : 1e9;
    sim.bodies.forEach((b, idx) => {
      this._stroke3DSplitOrbit(ctx, cam, starCamZ, b.orbitR, b.yTilt, b.hudColor, b.dashed);
      this._stroke3DOrbitalTrail(ctx, cam, b);

      const bp = cam.project3D(b.pos[0], b.pos[1], b.pos[2]);
      if (bp) {
        const behindStar = originP && bp.z > originP.z && Math.hypot(bp.x - originP.x, bp.y - originP.y) < this._dispStarR * originP.scale * 0.90;
        if (!behindStar) {
          const pRadPx = Math.max(4, b.radius * bp.scale);
          this._bodyScreenHits.push({ idx, x: bp.x, y: bp.y, r: pRadPx });

          const isFocused = this.focusedBodyIdx === idx;
          const isHovered = this.hoverBodyIdx === idx;

          // Project crisp 3D tangential orbital velocity arrow on focused planet!
          if (isFocused && b.vel && b.vOrbKms) {
            const vDir = norm3(b.vel);
            const arrowLen = b.radius * 2.55;
            const vStart = cam.project3D(
              b.pos[0] + vDir[0] * (b.radius * 1.18),
              b.pos[1] + vDir[1] * (b.radius * 1.18),
              b.pos[2] + vDir[2] * (b.radius * 1.18)
            );
            const vEnd = cam.project3D(
              b.pos[0] + vDir[0] * arrowLen,
              b.pos[1] + vDir[1] * arrowLen,
              b.pos[2] + vDir[2] * arrowLen
            );
            if (vStart && vEnd && Math.hypot(vEnd.x - vStart.x, vEnd.y - vStart.y) > 8) {
              const ang = Math.atan2(vEnd.y - vStart.y, vEnd.x - vStart.x);
              ctx.save();
              ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
              ctx.fillStyle = 'rgba(56, 189, 248, 0.90)';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(vStart.x, vStart.y);
              ctx.lineTo(vEnd.x, vEnd.y);
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(vEnd.x, vEnd.y);
              ctx.lineTo(vEnd.x - Math.cos(ang - 0.45) * 6, vEnd.y - Math.sin(ang - 0.45) * 6);
              ctx.lineTo(vEnd.x - Math.cos(ang + 0.45) * 6, vEnd.y - Math.sin(ang + 0.45) * 6);
              ctx.closePath();
              ctx.fill();
              ctx.font = '7px "JetBrains Mono", monospace';
              ctx.fillText(`v ${Math.round(b.vOrbKms)} km/s`, vEnd.x + 4, vEnd.y + 3);
              ctx.restore();
            }
          }

          if (isFocused || isHovered) {
            const rr = pRadPx + 8;
            ctx.strokeStyle = isFocused ? COLORS.green : COLORS.cyan;
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(bp.x, bp.y - rr);
            ctx.lineTo(bp.x + rr, bp.y);
            ctx.lineTo(bp.x, bp.y + rr);
            ctx.lineTo(bp.x - rr, bp.y);
            ctx.closePath();
            ctx.stroke();
          }

          const refX = originP ? originP.x : w * 0.5;
          const dirX = bp.x >= refX ? 1 : -1;
          const elbowX = bp.x + dirX * (pRadPx + 10);
          const elbowY = bp.y - (pRadPx + 8);
          const endX = elbowX + dirX * 14;

          ctx.strokeStyle = b.hudColor;
          ctx.lineWidth = isFocused ? 1.3 : 0.9;
          ctx.beginPath();
          ctx.moveTo(bp.x + dirX * (pRadPx + 2), bp.y - 2);
          ctx.lineTo(elbowX, elbowY);
          ctx.lineTo(endX, elbowY);
          ctx.stroke();

          ctx.fillStyle = b.hudColor;
          ctx.font = `${isFocused ? 'bold ' : ''}7.5px "JetBrains Mono", monospace`;
          ctx.textAlign = dirX > 0 ? 'left' : 'right';
          const phaseNorm = (((b.theta / (Math.PI * 2)) % 1) + 1) % 1;
          const suffix = isFocused
            ? ` · Teq ${Math.round(b.teq)}K · φ=${phaseNorm.toFixed(2)}`
            : (isHovered ? ' [CLICK FOCUS]' : '');
          ctx.fillText(`${b.label}${suffix}`, endX + dirX * 3, elbowY + 2.5);
          ctx.textAlign = 'left';
        }
      }
    });

    // 7. Off-target background blend ghost reticle when centroid/TPF fails
    if (astro.cenFail) {
      const gx = w * 0.84;
      const gy = cam.centerY - 28;
      const pulse = 0.5 + 0.5 * Math.sin(this.simTime * 6.0);
      ctx.strokeStyle = `rgba(239, 68, 68, ${(0.45 + 0.5 * pulse).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(gx, gy, 8 + pulse * 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(gx - 12, gy); ctx.lineTo(gx + 12, gy);
      ctx.moveTo(gx, gy - 12); ctx.lineTo(gx, gy + 12);
      ctx.stroke();
      ctx.fillStyle = COLORS.red;
      ctx.font = '8px "JetBrains Mono", monospace';
      ctx.fillText('OFF-TARGET BLEND', gx - 46, gy + 20);
    }

    // Top-left crisp evidence-based stellar physical summary
    ctx.fillStyle = COLORS.inkSec;
    ctx.font = '8px "JetBrains Mono", monospace';
    const archLbl = astro.archetype?.label || astro.color.label;
    const loggTxt = astro.logg !== null && astro.logg !== undefined ? ` · logg ${astro.logg.toFixed(2)}` : '';
    ctx.fillText(`R★ ${fmtNum(astro.radiusRsun, 3)} R☉ · ${Math.round(astro.teff)}K${loggTxt} · ${archLbl}`, 8, 13);

    ctx.restore();

    // 8. Bottom Synced Live Photometry Wave Ribbon
    if (!this.orbitPaused) {
      this.waveBuffer[this.waveIdx] = sim.instantFluxDrop;
      this.waveIdx = (this.waveIdx + 1) % this.waveBuffer.length;
    }

    const ry0 = h - waveH;
    ctx.fillStyle = 'rgba(7, 9, 13, 0.92)';
    ctx.fillRect(0, ry0, w, waveH);
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, ry0);
    ctx.lineTo(w, ry0);
    ctx.stroke();

    const baseY = ry0 + 13;
    ctx.strokeStyle = 'rgba(124, 139, 159, 0.28)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    ctx.lineTo(w, baseY);
    ctx.stroke();
    ctx.setLineDash([]);

    const traceColor = astro.mode === 'EB' ? COLORS.red
      : astro.mode === 'ROTATOR' ? COLORS.amber
      : astro.mode === 'TRANSIT' ? COLORS.green
      : COLORS.cyan;

    const n = this.waveBuffer.length;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const idx = (this.waveIdx + i) % n;
      const val = this.waveBuffer[idx];
      const x = (i / (n - 1)) * w;
      const y = clamp(baseY - val * 20, ry0 + 4, h - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    ctx.save();
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    const waveGrad = ctx.createLinearGradient(0, ry0 + 6, 0, h);
    waveGrad.addColorStop(0, traceColor === COLORS.green ? 'rgba(34,197,94,0.18)'
      : traceColor === COLORS.red ? 'rgba(239,68,68,0.20)'
      : traceColor === COLORS.amber ? 'rgba(245,158,11,0.18)'
      : 'rgba(56,189,248,0.16)');
    waveGrad.addColorStop(1, 'rgba(7,9,13,0)');
    ctx.fillStyle = waveGrad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = traceColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const idx = (this.waveIdx + i) % n;
      const val = this.waveBuffer[idx];
      const x = (i / (n - 1)) * w;
      const y = clamp(baseY - val * 20, ry0 + 4, h - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = COLORS.muted;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText('LIVE PHOTOMETRY WAVE', 6, ry0 + 10);

    if (sim.activelyTransiting && sim.transitLabel) {
      const blinkOn = Math.floor(this.simTime * 5) % 2 === 0;
      ctx.fillStyle = astro.mode === 'EB' ? COLORS.red : COLORS.green;
      ctx.fillText(`${blinkOn ? '●' : '○'} ${sim.transitLabel}`, 124, ry0 + 10);
    }

    if (astro.pass && safeNum(astro.pass.depthPpm, null) !== null) {
      ctx.fillStyle = traceColor;
      ctx.textAlign = 'right';
      ctx.fillText(`ΔF ${Math.round(astro.pass.depthPpm)} ppm · P ${fmtNum(astro.pass.periodDays, 3)} d`, w - 6, ry0 + 10);
      ctx.textAlign = 'left';
    }
  }

  _stroke3DOrbitalTrail(ctx, cam, b) {
    const segs = 18;
    const arcLen = 0.80;
    ctx.save();
    ctx.strokeStyle = b.hudColor;
    for (let i = 0; i < segs; i++) {
      const a0 = b.theta - (i / segs) * arcLen;
      const a1 = b.theta - ((i + 1) / segs) * arcLen;
      const p0 = cam.project3D(Math.sin(a0) * b.orbitR, Math.cos(a0) * b.yTilt, Math.cos(a0) * b.orbitR);
      const p1 = cam.project3D(Math.sin(a1) * b.orbitR, Math.cos(a1) * b.yTilt, Math.cos(a1) * b.orbitR);
      if (!p0 || !p1) continue;
      const frac = 1 - i / segs;
      ctx.globalAlpha = frac * frac * 0.72;
      ctx.lineWidth = 0.8 + frac * 1.5;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _stroke3DCircle(ctx, cam, radius, yTilt, color, dash) {
    const steps = 64;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.85;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const pt = cam.project3D(Math.sin(a) * radius, Math.cos(a) * yTilt, Math.cos(a) * radius);
      if (!pt) { started = false; continue; }
      if (!started) { ctx.moveTo(pt.x, pt.y); started = true; }
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  _stroke3DSplitOrbit(ctx, cam, starCamZ, radius, yTilt, color, forceDashed) {
    const steps = 72;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      pts.push(cam.project3D(Math.sin(a) * radius, Math.cos(a) * yTilt, Math.cos(a) * radius));
    }

    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = 0.85;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    for (let i = 0; i < steps; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      if (!p0 || !p1) continue;
      if ((p0.z + p1.z) * 0.5 > starCamZ) {
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
      }
    }
    ctx.stroke();

    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.1;
    ctx.setLineDash(forceDashed ? [4, 4] : []);
    ctx.beginPath();
    for (let i = 0; i < steps; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      if (!p0 || !p1) continue;
      if ((p0.z + p1.z) * 0.5 <= starCamZ) {
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  _updateHzStrip(astro) {
    if (!this.hzVals || !this.hzMarker) return;
    const phys = astro.pass?.vetting?.physical || {};
    let seff = safeNum(phys.seffEarth, null);
    let teq = safeNum(phys.teqK, null);
    let rp = safeNum(phys.rpRearth, null);

    const pDays = safeNum(astro.pass?.periodDays, null);
    const depPpm = safeNum(astro.pass?.depthPpm, null);
    if (rp === null && depPpm !== null && depPpm > 0) {
      rp = Math.sqrt(depPpm * 1e-6) * astro.radiusRsun * 109.076;
    }
    if ((seff === null || teq === null) && pDays !== null && pDays > 0) {
      const mStar = clamp(Math.pow(astro.radiusRsun, 1.05), 0.1, 1.5);
      const aAu = Math.pow(Math.pow(pDays / 365.25, 2) * mStar, 1 / 3);
      const lum = Math.pow(astro.radiusRsun, 2) * Math.pow(astro.teff / 5772, 4);
      seff = lum / Math.max(1e-5, aAu * aAu);
      const aRsun = aAu * 215.032;
      teq = astro.teff * Math.sqrt(astro.radiusRsun / Math.max(0.1, 2 * aRsun)) * Math.pow(0.7, 0.25);
    }

    if (teq !== null) {
      this.hzVals.textContent = `S_eff ${fmtNum(seff, 2)} S⊕ · T_eq ${Math.round(teq)} K · R_p ${fmtNum(rp, 2)} R⊕`;
      const logPos = (Math.log10(1000) - Math.log10(clamp(teq, 140, 1100))) / (Math.log10(1000) - Math.log10(150));
      const pct = clamp(logPos * 92 + 4, 3, 97);
      this.hzMarker.style.left = `${pct.toFixed(1)}%`;
      this.hzMarker.style.opacity = '1';
      if (this.hzStoryBtn) {
        const inHz = seff !== null && seff >= 0.18 && seff <= 1.65;
        this.hzStoryBtn.classList.toggle('in-hz-alert', inHz);
        this.hzStoryBtn.textContent = inHz ? '★ IN HABITABLE ZONE · STORY ↗' : 'WORLD & HZ STORY ↗';
      }
    } else {
      this.hzVals.textContent = 'S_eff — S⊕ · T_eq — K · R_p — R⊕';
      this.hzMarker.style.opacity = '0.25';
      if (this.hzStoryBtn) {
        this.hzStoryBtn.classList.remove('in-hz-alert');
        this.hzStoryBtn.textContent = 'WORLD & HZ STORY ↗';
      }
    }
  }

  _updateStarTelemetryGrid(snapshot) {
    if (!this.starTelemetryGridEl) return;
    const target = snapshot?.target;
    const isLive = snapshot?.mode === 'LIVE';
    const key = `${target?.ticId || ''}|${isLive ? 1 : 0}`;
    if (key === this._lastTelemetryKey) return;
    this._lastTelemetryKey = key;

    if (!target) {
      this.starTelemetryGridEl.innerHTML = '';
      return;
    }

    const t = computeStarTelemetry(target);
    const lumStr = t.lumLsun !== null ? (t.lumLsun < 0.01 ? t.lumLsun.toExponential(1) : t.lumLsun.toFixed(3)) : '—';
    const massStr = t.massMsun !== null ? `${t.massMsun.toFixed(2)} M☉` : '—';
    const lyStr = t.distLy !== null ? `${t.distLy.toFixed(1)} LY` : '—';
    const ePpm = t.earthDepthPpm !== null ? `${Math.round(t.earthDepthPpm)} PPM` : '—';
    const hzP = (t.hzPeriodInnerD !== null && t.hzPeriodOuterD !== null)
      ? `${Math.round(t.hzPeriodInnerD)}–${Math.round(t.hzPeriodOuterD)} d`
      : '—';
    const liveCursor = isLive ? '<span class="blink-cursor">█</span>' : '';
    const hostTag = t.isKnownHost ? ' <span class="host-pill">HOST</span>' : '';

    this.starTelemetryGridEl.innerHTML = `
      <div class="stg-cell"><span class="stg-k">SYSTEM</span><span class="stg-v cyan">${escapeHtml(t.starName.slice(0, 22))}${hostTag}${liveCursor}</span></div>
      <div class="stg-cell"><span class="stg-k">CONSTELLATION</span><span class="stg-v">${escapeHtml(t.constellation.abbr)} · ${escapeHtml(t.constellation.name)}</span></div>
      <div class="stg-cell"><span class="stg-k">LIGHT-TIME</span><span class="stg-v">${escapeHtml(lyStr)} · <span class="amber">${escapeHtml(t.photonYearLabel)}</span></span></div>
      <div class="stg-cell"><span class="stg-k">L★ / M★</span><span class="stg-v">${escapeHtml(lumStr)} L☉ · ${escapeHtml(massStr)}</span></div>
      <div class="stg-cell"><span class="stg-k">1 R⊕ DEPTH</span><span class="stg-v green">${escapeHtml(ePpm)}</span></div>
      <div class="stg-cell"><span class="stg-k">HZ ORBIT</span><span class="stg-v">${escapeHtml(hzP)}</span></div>`;
  }
}

function wrapAngle(a) {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'Shader compile failed');
  }
  return s;
}
