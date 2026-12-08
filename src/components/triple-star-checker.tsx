import { useRef, useState } from 'react';
import { CheckCircle2, FileJson2, ShieldAlert } from 'lucide-react';
import { checkTripleStarEvidence, TRIPLE_STAR_MAX_BYTES, type TripleStarCheck } from '@/lib/triple-star';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

export function TripleStarChecker() {
  const [source, setSource] = useState('');
  const [result, setResult] = useState<TripleStarCheck | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  return <section className="witness-checker" aria-labelledby="triple-star-checker-title">
    <p className="eyebrow">Before you submit</p>
    <h2 id="triple-star-checker-title">Check an evidence bundle</h2>
    <p>Check that your JSON has the fields and values required by the triple-star-hunting project. This runs locally in your browser. It does not fetch telescope data, rerun an ETV or masked-EB analysis, or confirm a multiple star or circumbinary planet.</p>
    <div className="form-field"><Label htmlFor="triple-star-evidence">Evidence JSON · at most 32 KiB</Label>
      <Input id="triple-star-evidence" type="file" accept="application/json,.json" onChange={event => {
        const current = ++generation.current;
        setSource(''); setResult(null); setError('');
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > TRIPLE_STAR_MAX_BYTES) { setError('The evidence bundle must be at most 32 KiB. Retain larger source and trial logs through the reproducibility API.'); return; }
        void file.text().then(value => { if (current === generation.current) setSource(value); }).catch(() => {
          if (current === generation.current) setError('The file could not be read.');
        });
      }} />
    </div>
    <div className="about-project-links"><a href="/projects/triple-star-hunting/evidence.schema.json">Evidence schema ↗</a><a href="/projects/triple-star-hunting/example-evidence.json" download>Download synthetic format example ↓</a></div>
    <Button disabled={!source} onClick={() => setResult(checkTripleStarEvidence(source))}><FileJson2 />Check evidence structure</Button>
    {error ? <p role="alert">{error}</p> : null}
    {result ? result.ok ? <div className="checker-result checker-pass" role="status">
      <div><CheckCircle2 /><strong>Evidence structure checked</strong></div>
      <p>The required fields are present and structurally valid. Data provenance and scientific claims remain unverified.</p>
      <details><summary>Structure report</summary><pre>{JSON.stringify(result.report, null, 2)}</pre></details>
    </div> : <div className="checker-result checker-fail" role="alert"><div><ShieldAlert /><strong>Evidence rejected · {result.error.code}</strong></div><p>{result.error.message}</p></div> : null}
  </section>;
}
