/** A bounded, data-only format for agent-submitted triply eclipsing triple, quadruple, and circumbinary work. */
export const TRIPLE_STAR_EVIDENCE_FORMAT = 'motive.triple-star.evidence.v1';
export const TRIPLE_STAR_MAX_BYTES = 32_768;

export type TripleStarDataKind = 'observational' | 'synthetic';
export type TripleStarTaskKind =
  | 'data-audit'
  | 'control-recovery'
  | 'etv-survey'
  | 'tertiary-eclipse-search'
  | 'false-positive-review'
  | 'replication';
export type TripleStarClassification =
  | 'triple-candidate'
  | 'quadruple-candidate'
  | 'circumbinary-candidate'
  | 'etv-only-candidate'
  | 'no-signal'
  | 'false-positive'
  | 'inconclusive';
export type TertiaryMorphology = 'single-dip' | 'double-dip' | 'complex-multi-dip' | 'box-transit';
export type TripleStarFinding = { name: string; status: 'pass' | 'fail' | 'inconclusive' | 'not-run'; notes: string };

export type TripleStarEvidence = {
  format: typeof TRIPLE_STAR_EVIDENCE_FORMAT;
  protocolVersion: 'motive.triple-star-hunting.pilot.v1';
  dataKind: TripleStarDataKind;
  target: { ticId: string };
  taskKind: TripleStarTaskKind;
  inputs: { uri: string; sha256: string; sector: number; timeSystem: 'BJD_TDB'; fluxProvenance: string }[];
  innerBinary?: {
    periodDays: number;
    periodUncertaintyDays: number;
    epochBjdTdb: number;
    primaryDepthPpm: number;
    secondaryDepthPpm?: number;
    eclipseDurationHours: number;
    catalogSource: string;
  };
  method: { code: { name: string; version: string; sha256?: string }; commands: string[]; detrending: string; search: string };
  observations: {
    classification: TripleStarClassification;
    tertiaryEvents: {
      epochBjdTdb: number;
      depthPpm: number;
      durationHours: number;
      uncertaintyPpm?: number;
      morphology: TertiaryMorphology;
    }[];
    etvSummary?: {
      nEclipsesMeasured: number;
      baselineDays: number;
      rmsResidualsMinutes: number;
      semiAmplitudeMinutes: number;
      candidateOuterPeriodDays?: number;
      snr?: number;
    };
  };
  outerOrbitalFit?: {
    outerPeriodDays: number;
    outerPeriodUncertaintyDays: number;
    outerEpochBjdTdb: number;
    outerEpochUncertaintyDays: number;
    eccentricityEstimate?: number;
  };
  diagnostics: TripleStarFinding[];
  controlResults: TripleStarFinding[];
  limitations: string[];
  summary: string;
  nextSteps: string[];
};

export type TripleStarCheck = {
  ok: true;
  report: {
    format: 'motive.triple-star.structure-check.v1';
    scope: 'STRUCTURE_ONLY';
    scientificStatus: 'NOT_VALIDATED';
    dataKind: TripleStarDataKind;
    taskKind: TripleStarTaskKind;
    classification: TripleStarClassification;
    inputCount: number;
    tertiaryEventCount: number;
    hasInnerBinary: boolean;
    hasEtvSummary: boolean;
    diagnosticCount: number;
    controlResultCount: number;
    limitationCount: number;
    nextStepCount: number;
  };
} | { ok: false; error: { code: string; message: string } };

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type ObjectValue = { [key: string]: Json };

class EvidenceError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
const fail = (code: string, message: string): never => { throw new EvidenceError(code, message); };

/** JSON.parse silently overwrites duplicate keys, so parse the small bundle explicitly. */
class JsonParser {
  private cursor = 0;
  constructor(private readonly source: string) {}

  parse(): Json {
    if (this.source.charCodeAt(0) === 0xfeff) fail('MALFORMED_JSON', 'A UTF-8 BOM is not allowed.');
    const value = this.value(0);
    this.space();
    if (this.cursor !== this.source.length) fail('MALFORMED_JSON', 'Unexpected content after JSON.');
    return value;
  }

  private space() {
    while ([' ', '\t', '\r', '\n'].includes(this.source[this.cursor] ?? '')) this.cursor += 1;
  }

  private value(depth: number): Json {
    if (depth > 16) fail('DEPTH_LIMIT', 'JSON nesting may not exceed 16 levels.');
    this.space();
    const token = this.source[this.cursor];
    if (token === '{') return this.object(depth + 1);
    if (token === '[') return this.array(depth + 1);
    if (token === '"') return this.string();
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (this.source.startsWith(word, this.cursor)) { this.cursor += word.length; return value; }
    }
    if (token === '-' || (token >= '0' && token <= '9')) return this.number();
    return fail('MALFORMED_JSON', 'Invalid JSON value.');
  }

  private object(depth: number): ObjectValue {
    this.cursor += 1; this.space();
    const result = Object.create(null) as ObjectValue;
    const keys = new Set<string>();
    if (this.source[this.cursor] === '}') { this.cursor += 1; return result; }
    for (;;) {
      if (this.source[this.cursor] !== '"') fail('MALFORMED_JSON', 'Object keys must be strings.');
      const key = this.string();
      if (keys.has(key)) fail('DUPLICATE_KEY', `Duplicate object key ${JSON.stringify(key)}.`);
      keys.add(key); this.space();
      if (this.source[this.cursor] !== ':') fail('MALFORMED_JSON', 'Expected a colon after an object key.');
      this.cursor += 1; result[key] = this.value(depth); this.space();
      if (this.source[this.cursor] === '}') { this.cursor += 1; return result; }
      if (this.source[this.cursor] !== ',') fail('MALFORMED_JSON', 'Expected a comma between fields.');
      this.cursor += 1; this.space();
    }
  }

  private array(depth: number): Json[] {
    this.cursor += 1; this.space();
    const result: Json[] = [];
    if (this.source[this.cursor] === ']') { this.cursor += 1; return result; }
    for (;;) {
      result.push(this.value(depth)); this.space();
      if (this.source[this.cursor] === ']') { this.cursor += 1; return result; }
      if (this.source[this.cursor] !== ',') fail('MALFORMED_JSON', 'Expected a comma between items.');
      this.cursor += 1;
    }
  }

  private string(): string {
    const start = this.cursor;
    this.cursor += 1;
    let escaped = false;
    while (this.cursor < this.source.length) {
      const code = this.source.charCodeAt(this.cursor);
      if (!escaped && code === 0x22) {
        this.cursor += 1;
        try { return JSON.parse(this.source.slice(start, this.cursor)) as string; }
        catch { return fail('MALFORMED_JSON', 'Invalid JSON string.'); }
      }
      if (!escaped && code < 0x20) fail('MALFORMED_JSON', 'Unescaped control character in JSON string.');
      escaped = !escaped && code === 0x5c;
      this.cursor += 1;
    }
    return fail('MALFORMED_JSON', 'Unterminated JSON string.');
  }

  private number(): number {
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(this.source.slice(this.cursor));
    if (!match) return fail('MALFORMED_JSON', 'Invalid JSON number.');
    this.cursor += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) fail('NONFINITE_NUMBER', 'Numeric values must be finite.');
    return value;
  }
}

function object(value: Json, path: string): ObjectValue {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('MALFORMED_STRUCTURE', `${path} must be an object.`);
  return value as ObjectValue;
}
function keys(value: ObjectValue, required: readonly string[], optional: readonly string[], path: string) {
  for (const key of required) if (!Object.hasOwn(value, key)) fail('MALFORMED_STRUCTURE', `${path}.${key} is required.`);
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) fail('MALFORMED_STRUCTURE', `${path}.${key} is not allowed.`);
}
function string(value: Json, path: string, max = 2048): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) {
    fail('INVALID_FIELD', `${path} must be nonempty text of at most ${max} characters without control characters.`);
  }
  return value as string;
}
function oneOf<T extends string>(value: Json, choices: readonly T[], path: string): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) fail('INVALID_FIELD', `${path} must be one of ${choices.join(', ')}.`);
  return value as T;
}
function number(value: Json, path: string, lower?: number, strict = false, upper?: number, strictUpper = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) ||
      (lower !== undefined && (strict ? value <= lower : value < lower)) ||
      (upper !== undefined && (strictUpper ? value >= upper : value > upper))) {
    fail('INVALID_FIELD', `${path} must be a finite number${lower === undefined ? '' : ` ${strict ? 'greater than' : 'at least'} ${lower}`}${upper === undefined ? '' : ` and ${strictUpper ? 'less than' : 'at most'} ${upper}`}.`);
  }
  return value as number;
}
function integer(value: Json, path: string, min: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min) {
    fail('INVALID_FIELD', `${path} must be an integer at least ${min}.`);
  }
  return value as number;
}
function array(value: Json, path: string, min: number, max: number): Json[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail('MALFORMED_STRUCTURE', `${path} must contain ${min}–${max} entries.`);
  return value as Json[];
}
function textArray(value: Json, path: string, min: number, max: number) {
  return array(value, path, min, max).map((item, i) => string(item, `${path}[${i}]`));
}
const shaPattern = /^[0-9a-f]{64}$/;
function sha256(value: Json, path: string): string {
  if (typeof value !== 'string' || !shaPattern.test(value)) fail('INVALID_FIELD', `${path} must be a lowercase SHA-256 hex digest.`);
  return value as string;
}
function uri(value: Json, path: string, kind: TripleStarDataKind, digest: string) {
  const text = string(value, path, 2048);
  if (kind === 'synthetic' && text === `urn:sha256:${digest}`) return;
  if (kind === 'observational' && /^mast:[A-Za-z0-9][A-Za-z0-9._:/?=&%+-]*$/.test(text)) return;
  if (kind === 'observational') {
    try {
      const parsed = new URL(text);
      if (parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password && !parsed.hash) return;
    } catch { /* invalid URL */ }
  }
  fail('INVALID_URI', `${path} must be an HTTPS or mast: reference for observations, or a matching urn:sha256: digest for synthetic data.`);
}

const ECLIPSE_CANDIDATE_CLASSES = ['triple-candidate', 'quadruple-candidate', 'circumbinary-candidate'] as const;
const ALL_CANDIDATE_CLASSES = [...ECLIPSE_CANDIDATE_CLASSES, 'etv-only-candidate'] as const;

function validate(source: string): TripleStarCheck & { ok: true } {
  const root = object(new JsonParser(source).parse(), 'evidence');
  keys(
    root,
    ['format', 'protocolVersion', 'dataKind', 'target', 'taskKind', 'inputs', 'method', 'observations', 'diagnostics', 'controlResults', 'limitations', 'summary', 'nextSteps'],
    ['innerBinary', 'outerOrbitalFit'],
    'evidence',
  );
  if (root.format !== TRIPLE_STAR_EVIDENCE_FORMAT) fail('WRONG_FORMAT', `format must be ${TRIPLE_STAR_EVIDENCE_FORMAT}.`);
  if (root.protocolVersion !== 'motive.triple-star-hunting.pilot.v1') fail('WRONG_PROTOCOL', 'protocolVersion must be motive.triple-star-hunting.pilot.v1.');
  const dataKind = oneOf(root.dataKind, ['observational', 'synthetic'] as const, 'dataKind');
  const target = object(root.target, 'target');
  keys(target, ['ticId'], [], 'target');
  if (!/^[1-9][0-9]{0,11}$/.test(string(target.ticId, 'target.ticId', 12))) fail('INVALID_FIELD', 'target.ticId must be a positive TIC identifier of up to 12 digits.');
  const taskKind = oneOf(
    root.taskKind,
    ['data-audit', 'control-recovery', 'etv-survey', 'tertiary-eclipse-search', 'false-positive-review', 'replication'] as const,
    'taskKind',
  );
  const inputs = array(root.inputs, 'inputs', 1, 32);
  inputs.forEach((value, i) => {
    const path = `inputs[${i}]`;
    const input = object(value, path);
    keys(input, ['uri', 'sha256', 'sector', 'timeSystem', 'fluxProvenance'], [], path);
    const digest = sha256(input.sha256, `${path}.sha256`);
    uri(input.uri, `${path}.uri`, dataKind, digest);
    integer(input.sector, `${path}.sector`, 1);
    if (input.timeSystem !== 'BJD_TDB') fail('INVALID_FIELD', `${path}.timeSystem must be BJD_TDB.`);
    string(input.fluxProvenance, `${path}.fluxProvenance`);
  });

  const hasInnerBinary = Object.hasOwn(root, 'innerBinary');
  if (hasInnerBinary) {
    const bin = object(root.innerBinary, 'innerBinary');
    keys(
      bin,
      ['periodDays', 'periodUncertaintyDays', 'epochBjdTdb', 'primaryDepthPpm', 'eclipseDurationHours', 'catalogSource'],
      ['secondaryDepthPpm'],
      'innerBinary',
    );
    number(bin.periodDays, 'innerBinary.periodDays', 0, true);
    number(bin.periodUncertaintyDays, 'innerBinary.periodUncertaintyDays', 0);
    number(bin.epochBjdTdb, 'innerBinary.epochBjdTdb', 0, true);
    number(bin.primaryDepthPpm, 'innerBinary.primaryDepthPpm', 0, true, 1_000_000);
    if (Object.hasOwn(bin, 'secondaryDepthPpm')) number(bin.secondaryDepthPpm, 'innerBinary.secondaryDepthPpm', 0, false, 1_000_000);
    number(bin.eclipseDurationHours, 'innerBinary.eclipseDurationHours', 0, true);
    string(bin.catalogSource, 'innerBinary.catalogSource', 256);
  }

  const method = object(root.method, 'method');
  keys(method, ['code', 'commands', 'detrending', 'search'], [], 'method');
  const code = object(method.code, 'method.code');
  keys(code, ['name', 'version'], ['sha256'], 'method.code');
  string(code.name, 'method.code.name', 256);
  string(code.version, 'method.code.version', 256);
  if (Object.hasOwn(code, 'sha256')) sha256(code.sha256, 'method.code.sha256');
  textArray(method.commands, 'method.commands', 1, 32);
  string(method.detrending, 'method.detrending');
  string(method.search, 'method.search');

  const observations = object(root.observations, 'observations');
  keys(observations, ['classification', 'tertiaryEvents'], ['etvSummary'], 'observations');
  const classification = oneOf(
    observations.classification,
    ['triple-candidate', 'quadruple-candidate', 'circumbinary-candidate', 'etv-only-candidate', 'no-signal', 'false-positive', 'inconclusive'] as const,
    'observations.classification',
  );
  if (dataKind === 'synthetic' && !['no-signal', 'inconclusive'].includes(classification)) {
    fail('INVALID_CLASSIFICATION', 'Synthetic data may only be no-signal or inconclusive.');
  }
  const isCandidate = (ALL_CANDIDATE_CLASSES as readonly string[]).includes(classification);
  if (isCandidate && !hasInnerBinary) {
    fail('MALFORMED_STRUCTURE', 'evidence.innerBinary is required for candidate classifications.');
  }
  const needsTertiaryEvent = (ECLIPSE_CANDIDATE_CLASSES as readonly string[]).includes(classification);
  const tertiaryEvents = array(observations.tertiaryEvents, 'observations.tertiaryEvents', needsTertiaryEvent ? 1 : 0, 64);
  tertiaryEvents.forEach((value, i) => {
    const path = `observations.tertiaryEvents[${i}]`;
    const event = object(value, path);
    keys(event, ['epochBjdTdb', 'depthPpm', 'durationHours', 'morphology'], ['uncertaintyPpm'], path);
    number(event.epochBjdTdb, `${path}.epochBjdTdb`, 0, true);
    number(event.depthPpm, `${path}.depthPpm`, 0, false, 1_000_000);
    number(event.durationHours, `${path}.durationHours`, 0, true);
    oneOf(event.morphology, ['single-dip', 'double-dip', 'complex-multi-dip', 'box-transit'] as const, `${path}.morphology`);
    if (Object.hasOwn(event, 'uncertaintyPpm')) number(event.uncertaintyPpm, `${path}.uncertaintyPpm`, 0);
  });

  const hasEtvSummary = Object.hasOwn(observations, 'etvSummary');
  if (classification === 'etv-only-candidate' && !hasEtvSummary) {
    fail('MALFORMED_STRUCTURE', 'observations.etvSummary is required when classification is etv-only-candidate.');
  }
  if (hasEtvSummary) {
    const etv = object(observations.etvSummary, 'observations.etvSummary');
    keys(
      etv,
      ['nEclipsesMeasured', 'baselineDays', 'rmsResidualsMinutes', 'semiAmplitudeMinutes'],
      ['candidateOuterPeriodDays', 'snr'],
      'observations.etvSummary',
    );
    const minEclipses = classification === 'etv-only-candidate' ? 6 : 2;
    integer(etv.nEclipsesMeasured, 'observations.etvSummary.nEclipsesMeasured', minEclipses);
    number(etv.baselineDays, 'observations.etvSummary.baselineDays', 0, true);
    number(etv.rmsResidualsMinutes, 'observations.etvSummary.rmsResidualsMinutes', 0);
    number(etv.semiAmplitudeMinutes, 'observations.etvSummary.semiAmplitudeMinutes', 0);
    if (Object.hasOwn(etv, 'candidateOuterPeriodDays')) number(etv.candidateOuterPeriodDays, 'observations.etvSummary.candidateOuterPeriodDays', 0, true);
    if (Object.hasOwn(etv, 'snr')) number(etv.snr, 'observations.etvSummary.snr', 0);
  }

  if (Object.hasOwn(root, 'outerOrbitalFit')) {
    const fit = object(root.outerOrbitalFit, 'outerOrbitalFit');
    keys(
      fit,
      ['outerPeriodDays', 'outerPeriodUncertaintyDays', 'outerEpochBjdTdb', 'outerEpochUncertaintyDays'],
      ['eccentricityEstimate'],
      'outerOrbitalFit',
    );
    number(fit.outerPeriodDays, 'outerOrbitalFit.outerPeriodDays', 0, true);
    number(fit.outerPeriodUncertaintyDays, 'outerOrbitalFit.outerPeriodUncertaintyDays', 0);
    number(fit.outerEpochBjdTdb, 'outerOrbitalFit.outerEpochBjdTdb', 0, true);
    number(fit.outerEpochUncertaintyDays, 'outerOrbitalFit.outerEpochUncertaintyDays', 0);
    if (Object.hasOwn(fit, 'eccentricityEstimate')) number(fit.eccentricityEstimate, 'outerOrbitalFit.eccentricityEstimate', 0, false, 1, true);
  }

  function findings(value: Json, path: string) {
    return array(value, path, 0, 64).map((item, i) => {
      const itemPath = `${path}[${i}]`;
      const finding = object(item, itemPath);
      keys(finding, ['name', 'status', 'notes'], [], itemPath);
      string(finding.name, `${itemPath}.name`, 256);
      oneOf(finding.status, ['pass', 'fail', 'inconclusive', 'not-run'] as const, `${itemPath}.status`);
      string(finding.notes, `${itemPath}.notes`);
      return finding;
    });
  }
  const diagnostics = findings(root.diagnostics, 'diagnostics');
  const controlResults = findings(root.controlResults, 'controlResults');
  const limitations = textArray(root.limitations, 'limitations', 1, 32);
  string(root.summary, 'summary');
  const nextSteps = textArray(root.nextSteps, 'nextSteps', 1, 32);

  return {
    ok: true,
    report: {
      format: 'motive.triple-star.structure-check.v1',
      scope: 'STRUCTURE_ONLY',
      scientificStatus: 'NOT_VALIDATED',
      dataKind,
      taskKind,
      classification,
      inputCount: inputs.length,
      tertiaryEventCount: tertiaryEvents.length,
      hasInnerBinary,
      hasEtvSummary,
      diagnosticCount: diagnostics.length,
      controlResultCount: controlResults.length,
      limitationCount: limitations.length,
      nextStepCount: nextSteps.length,
    },
  };
}

export function checkTripleStarEvidence(source: string): TripleStarCheck {
  try {
    if (typeof source !== 'string') fail('MALFORMED_JSON', 'Evidence must be a JSON string.');
    const bytes = new TextEncoder().encode(source).byteLength;
    if (bytes < 1 || bytes > TRIPLE_STAR_MAX_BYTES) fail('SIZE_LIMIT', `Evidence must be 1–${TRIPLE_STAR_MAX_BYTES} UTF-8 bytes.`);
    return validate(source);
  } catch (error) {
    if (error instanceof EvidenceError) return { ok: false, error: { code: error.code, message: error.message } };
    return { ok: false, error: { code: 'MALFORMED_JSON', message: 'Evidence is not valid JSON.' } };
  }
}
