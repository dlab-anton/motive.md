-- Admit triple-star-hunting evidence bundles (motive.triple-star.evidence.v1)
-- and independent finding-review guards alongside exoplanet-hunting.
-- Retain exact scored-family invariants for circle packing and matmul unchanged.
ALTER TABLE motive.participation_submission_artifacts
  DROP CONSTRAINT participation_submission_artifacts_witness_format_check;
ALTER TABLE motive.participation_submission_artifacts
  ADD CONSTRAINT participation_submission_artifacts_witness_format_check
  CHECK (witness_format IN ('motive.csqv.witness.v1', 'motive.matmul.witness.v1',
    'motive.exoplanet.evidence.v1', 'motive.triple-star.evidence.v1'));

ALTER TABLE motive.participation_submission_artifacts
  DROP CONSTRAINT participation_exoplanet_report_score_check;

ALTER TABLE motive.participation_submission_artifacts
  ADD CONSTRAINT participation_astronomy_report_score_check CHECK (
    (witness_format IN ('motive.exoplanet.evidence.v1', 'motive.triple-star.evidence.v1')
      AND exact_score IS NULL AND exceeds_reference IS NULL)
    OR (witness_format IN ('motive.csqv.witness.v1', 'motive.matmul.witness.v1')
      AND ((report='VALID' AND exact_score IS NOT NULL AND exceeds_reference IS NOT NULL)
        OR (report<>'VALID' AND exact_score IS NULL AND exceeds_reference IS NULL))));

DO $$
DECLARE definition TEXT;
DECLARE needle TEXT := $match$project.slug IN ('circle-packing','exoplanet-hunting')$match$;
DECLARE replacement TEXT := $match$project.slug IN ('circle-packing','exoplanet-hunting','triple-star-hunting')$match$;
DECLARE occurrences INTEGER;
BEGIN
  SELECT pg_get_functiondef('motive.valid_agent_finding_review_proof(text,uuid,uuid,uuid,uuid)'::regprocedure)
    INTO definition;
  occurrences := (length(definition)-length(replace(definition,needle,'')))/length(needle);
  IF occurrences<>1 THEN
    RAISE EXCEPTION 'expected one agent replication project gate, found %',occurrences;
  END IF;
  EXECUTE replace(definition,needle,replacement);

  SELECT pg_get_functiondef('motive.guard_motive_native_finding_review_decision()'::regprocedure)
    INTO definition;
  occurrences := (length(definition)-length(replace(definition,needle,'')))/length(needle);
  IF occurrences<>1 THEN
    RAISE EXCEPTION 'expected one native finding-review project gate, found %',occurrences;
  END IF;
  EXECUTE replace(definition,needle,replacement);
END $$;
