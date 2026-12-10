/* Exact paper values supplied by the Autolab team on 10 December 2026.
   Distances: 1 pc = 3.26156 ly. Orbital speed: circular Keplerian, v = 29.785 * sqrt(M* / a) km/s.
   Equilibrium temperatures with full heat redistribution, at Bond albedo 0 (teq0) and 0.3 (teq03), in kelvin;
   teq0C / teq03C are the team's Celsius values.
   These override the catalog (data.js) for the planets listed; other planets keep catalog values. */
window.AUTOLAB_PAPER = {
  'TOI-6621.02': { spt: 'K5V',    teff: 4354, distPc: 195.5,  mstar: 0.68,   vorb: 148.9, insol: 208,   teq0: 1057, teq03: 967,  teq0C: 784,  teq03C: 694 },
  'TOI-6558.02': { spt: 'K4.5V',  teff: 4504, distPc: 70.8,   mstar: 0.71,   vorb: 67.8,  insol: 10.2,  teq0: 498,  teq03: 455,  teq0C: 225,  teq03C: 182 },
  'TOI-5034.02': { spt: 'K1V',    teff: 5161, distPc: 219.2,  mstar: 0.87,   vorb: 85.6,  insol: 33.9,  teq0: 672,  teq03: 615,  teq0C: 399,  teq03C: 342 },
  'TOI-1467.02': { spt: 'M1V',    teff: 3834, distPc: 37.6,   mstar: 0.49,   vorb: 114.5, insol: 42.6,  teq0: 711,  teq03: 650,  teq0C: 438,  teq03C: 377 },
  'TOI-1846 c':  { spt: 'M3V',    teff: 3568, distPc: 47.37,  mstar: 0.418,  vorb: 162.3, insol: 116,   teq0: 914,  teq03: 836,  teq0C: 641,  teq03C: 563 },
  'TOI-220.02':  { spt: 'K0V',    teff: 5298, distPc: 91.32,  mstar: 0.825,  vorb: 114.6, insol: 168,   teq0: 1002, teq03: 917,  teq0C: 729,  teq03C: 644 },
  'TOI-2291.01': { spt: 'M0–1V',  teff: 3828, distPc: 69.27,  mstar: 0.4729, vorb: 78.6,  insol: 9.5,   teq0: 488,  teq03: 446,  teq0C: 215,  teq03C: 173 },
  'TOI-2291.02': { spt: 'M0–1V',  teff: 3828, distPc: 69.27,  mstar: 0.4729, vorb: 129.1, insol: 68.9,  teq0: 802,  teq03: 734,  teq0C: 529,  teq03C: 461 },
  'TOI-1082.01': { spt: 'K6–7V',  teff: 4180, distPc: 100.37, mstar: 0.640,  vorb: 72.3,  insol: 9.54,  teq0: 489,  teq03: 447,  teq0C: 216,  teq03C: 174 },
  'TOI-1082.02': { spt: 'K6–7V',  teff: 4180, distPc: 100.37, mstar: 0.640,  vorb: 234.6, insol: 1060,  teq0: 1588, teq03: 1453, teq0C: 1315, teq03C: 1180 },
  'TOI-1231.02': { spt: 'M3V',    teff: 3553, distPc: 27.53,  mstar: 0.485,  vorb: 47.0,  insol: 0.862, teq0: 268,  teq03: 245,  teq0C: -5,   teq03C: -28 },
  'TOI-7392.01': { spt: 'G8V',    teff: 5469, distPc: 119.54, mstar: 0.9622, vorb: 108.3, insol: 126.2, teq0: 933,  teq03: 853,  teq0C: 660,  teq03C: 580 },
  'TOI-7392.02': { spt: 'G8V',    teff: 5469, distPc: 119.54, mstar: 0.9622, vorb: 91.8,  insol: 65.1,  teq0: 791,  teq03: 723,  teq0C: 518,  teq03C: 450 },
};

/* Second batch, supplied 10 December 2026: the remaining 11 published planets.
   distLy is the team's light-year figure. Where the team gave only one albedo, the other is omitted.
   TOI-4185 c: the paper quotes 415 K at A_B = 0.3; teq0 = 415 / 0.7^0.25 = 454 K (same model, exact conversion).
   TOI-7691.01/.02: rp is the updated Wave 9 preprint fit (3.032 / 1.334 R_earth); the catalog lists 2.925 / 1.27. */
Object.assign(window.AUTOLAB_PAPER, {
  'TOI-1117 c':  { spt: 'G dwarf',   teff: 5635, distPc: 167.5, distLy: 546.3,  mstar: 0.97,  teq0: 1205,               teq0C: 932 },
  'HIP 8152 d':  { spt: 'G dwarf',   teff: 5784, distPc: 102.2, distLy: 333.3,  mstar: 1.037, teq0: 1055,               teq0C: 782 },
  'TOI-5493 c':  { spt: 'F9V–G0V',   teff: 6151, distPc: 224.1, distLy: 730.9,  mstar: 1.168, teq0: 1688, teq03: 1544, teq0C: 1415 },
  'TOI-4185 c':  { spt: 'K2V',       teff: 4953, distPc: 99.9,  distLy: 325.9,  mstar: 0.737, teq0: 454,  teq03: 415,  teq0C: 181 },
  'TOI-1438.03': { spt: 'K dwarf',   teff: 5230, distPc: 110.9, distLy: 361.6,  mstar: 0.876, teq0: 1236, teq03: 1130, teq0C: 963 },
  'TOI-802.01':  { spt: 'K dwarf',   teff: 5255, distPc: 28.1,  distLy: 91.6,   mstar: 0.82,  teq0: 1048, teq03: 959,  teq0C: 775 },
  'TOI-802.02':  { spt: 'K dwarf',   teff: 5255, distPc: 28.1,  distLy: 91.6,   mstar: 0.82,  teq0: 909,  teq03: 831,  teq0C: 636 },
  'TOI-2531.02': { spt: 'G9V',       teff: 5335, distPc: 316.2, distLy: 1031.4, mstar: 0.920, teq0: 714,  teq03: 653,  teq0C: 441 },
  'TOI-4156.03': { spt: 'G0V',       teff: 5900, distPc: 216.8, distLy: 707.1,  mstar: 1.080, teq0: 1949, teq03: 1783, teq0C: 1676 },
  'TOI-7691.01': { spt: 'K7V',       teff: 3980, distPc: 125.9, distLy: 410.5,  mstar: 0.595, teq0: 838,                teq0C: 565, rp: 3.032 },
  'TOI-7691.02': { spt: 'K7V',       teff: 3980, distPc: 125.9, distLy: 410.5,  mstar: 0.595, teq0: 1241, teq03: 1135, teq0C: 968, rp: 1.334 },
});
