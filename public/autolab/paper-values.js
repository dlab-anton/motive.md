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
