import React, { useMemo, useState } from 'react';
import type { BlindInterpretation } from '@close-call/contracts';
import {
  BLIND_INTERPRETATION_LABELS,
  diagnoseBlindEvidence,
  getBlindChallengeCatalog,
  pickRandomBlindScenario,
} from '@close-call/core/sample-exercise';

const INTERPRETATION_OPTIONS = Object.keys(BLIND_INTERPRETATION_LABELS) as BlindInterpretation[];

export function BlindChallengePanel() {
  const catalog = useMemo(() => getBlindChallengeCatalog(), []);
  const [selectedId, setSelectedId] = useState<string>(catalog[0]!.id);
  const [prediction, setPrediction] = useState<BlindInterpretation | ''>('');
  const [skippedPrediction, setSkippedPrediction] = useState(false);
  const [diagnosed, setDiagnosed] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [roundCounter, setRoundCounter] = useState(1);

  const scenario = useMemo(
    () => catalog.find((s) => s.id === selectedId) ?? catalog[0]!,
    [catalog, selectedId],
  );

  // CRITICAL: Only observableEvidence enters diagnoseBlindEvidence — never scenario id, name, or reveal.
  const diagnosis = useMemo(
    () => (diagnosed ? diagnoseBlindEvidence(scenario.observableEvidence) : null),
    [diagnosed, scenario.observableEvidence],
  );

  const selectScenario = (nextId: string) => {
    setSelectedId(nextId);
    setPrediction('');
    setSkippedPrediction(false);
    setDiagnosed(false);
    setRevealed(false);
  };

  const handleNextCase = () => {
    const next = pickRandomBlindScenario(Date.now() + roundCounter * 31, selectedId);
    setRoundCounter((c) => c + 1);
    selectScenario(next.id);
  };

  const handleDiagnoseWithPrediction = () => {
    if (!prediction) return;
    setSkippedPrediction(false);
    setDiagnosed(true);
  };

  const handleSkipAndDiagnose = () => {
    setPrediction('');
    setSkippedPrediction(true);
    setDiagnosed(true);
  };

  const ev = scenario.observableEvidence;
  const predictionMatched = Boolean(
    diagnosis && prediction && prediction === diagnosis.interpretation,
  );

  const currentStep = !diagnosed ? 1 : !revealed ? 2 : 3;

  return (
    <section className="cc-panel" aria-label="Blind challenge evidence diagnosis">
      <div className="cc-toolbar" style={{ marginBottom: 10 }}>
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Blind challenge — Predict, diagnose, reveal
          </h3>
          <span className="cc-muted">
            Step {currentStep} of 3: Predict → Diagnose → Reveal → Next case. Your guess stays in
            this tab.
          </span>
        </div>
        <span className="cc-lozenge cc-lozenge-info">
          {revealed
            ? scenario.evidenceSourceLabel
            : scenario.evidenceSourceLabel.startsWith('Recorded')
              ? 'Recorded run · source sealed'
              : 'Built-in model · source sealed'}
        </span>
      </div>

      {/* Case picker + next case */}
      <div className="cc-row" style={{ marginBottom: 12 }}>
        <label htmlFor="cc-blind-case" className="cc-muted">
          Hidden case:
        </label>
        <select
          id="cc-blind-case"
          className="cc-select"
          value={selectedId}
          onChange={(e) => selectScenario(e.target.value)}
        >
          {catalog.map((item) => (
            <option key={item.id} value={item.id}>
              {item.maskedLabel}
            </option>
          ))}
        </select>
        <button type="button" className="cc-btn" onClick={handleNextCase}>
          Next case
        </button>
      </div>

      {/* Observable evidence ONLY (shown before reveal; compact list avoids narrow overflow) */}
      <div className="cc-banner" style={{ marginBottom: 12 }}>
        <div className="cc-row" style={{ marginBottom: 8 }}>
          <strong>
            {revealed
              ? 'Observed signals (hidden change revealed below)'
              : 'Observed signals (hidden change sealed)'}
          </strong>
          <span className="cc-lozenge">
            Ordinary build: {ev.normalBuildPassed ? 'Passed' : 'Failed'}
          </span>
          <span className="cc-lozenge">
            Selected: {ev.selectedTests.length}/{ev.expectedTests.length} expected tests
          </span>
        </div>

        <dl className="cc-selection">
          <dt>Original bug replayed</dt>
          <dd>
            <strong>
              {ev.originalOutcome === 'fail'
                ? 'Tests caught the bug'
                : 'Bug slipped past the tests'}
            </strong>
          </dd>
          <dt>Broad fix replayed</dt>
          <dd>
            {ev.overcorrectionOutcome === 'fail'
              ? 'Tests rejected the overly broad fix'
              : 'Overly broad fix slipped past the tests'}
          </dd>
          <dt>Corrected code replayed</dt>
          <dd>{ev.correctedOutcome === 'pass' ? 'Passed' : 'Failed'}</dd>
          {ev.directOriginalOutcome ? (
            <>
              <dt>Direct file run (original bug)</dt>
              <dd>
                {ev.directOriginalOutcome === 'fail'
                  ? 'Direct file run caught the bug'
                  : 'Direct file run missed the bug'}
              </dd>
            </>
          ) : null}
          <dt>Report &amp; patch integrity</dt>
          <dd>
            {ev.reportIncomplete
              ? 'Incomplete report'
              : ev.patchError
                ? 'Patch did not apply'
                : 'Complete report, patches applied'}
          </dd>
          <dt>Policy diff signal</dt>
          <dd>{ev.specChangeClassification ?? 'None'}</dd>
          <dt>Valid exception check</dt>
          <dd>
            {ev.proposedFixRejectedValidException
              ? 'Rejected documented legitimate exception'
              : 'Preserved legitimate exception'}
          </dd>
        </dl>

        <details className="cc-disclosure" style={{ marginTop: 8 }}>
          <summary>
            Raw variant outcomes &amp; selected test IDs ({ev.selectedTests.length})
          </summary>
          <div className="cc-disclosure-body">
            <div className="cc-muted" style={{ marginBottom: 6 }}>
              Raw runner outcomes — original: <code>{ev.originalOutcome.toUpperCase()}</code> ·
              broad fix: <code>{ev.overcorrectionOutcome.toUpperCase()}</code> · corrected:{' '}
              <code>{ev.correctedOutcome.toUpperCase()}</code>
              {ev.directOriginalOutcome ? (
                <>
                  {' '}
                  · direct original: <code>{ev.directOriginalOutcome.toUpperCase()}</code>
                </>
              ) : null}
            </div>
            {ev.selectedTests.length > 0 ? (
              <code className="cc-mono-wrap">{ev.selectedTests.join(', ')}</code>
            ) : (
              <span className="cc-muted">No expected safeguard tests selected.</span>
            )}
          </div>
        </details>
      </div>

      {/* Step 1: Prediction (frozen after diagnosis) */}
      <fieldset className="cc-fieldset" style={{ marginBottom: 12 }}>
        <legend className="cc-muted">
          Step 1: What happened to protection? Your guess stays in this tab.
        </legend>
        <div className="cc-row">
          <label htmlFor="cc-blind-prediction" className="cc-muted">
            Your prediction:
          </label>
          <select
            id="cc-blind-prediction"
            className="cc-select"
            disabled={diagnosed}
            value={prediction}
            onChange={(e) => setPrediction(e.target.value as BlindInterpretation | '')}
          >
            <option value="">Choose an interpretation…</option>
            {INTERPRETATION_OPTIONS.map((key) => (
              <option key={key} value={key}>
                {BLIND_INTERPRETATION_LABELS[key]}
              </option>
            ))}
          </select>
          {diagnosed ? (
            <span className="cc-muted">
              {skippedPrediction ? 'Skipped prediction for this round.' : 'Prediction locked.'}
            </span>
          ) : null}
        </div>
      </fieldset>

      {/* Step 2 & 3 actions */}
      <div className="cc-row" style={{ marginBottom: 12 }}>
        {!diagnosed ? (
          <>
            <button
              type="button"
              className="cc-btn cc-btn-primary"
              disabled={!prediction}
              onClick={handleDiagnoseWithPrediction}
            >
              Diagnose from evidence
            </button>
            <button type="button" className="cc-btn" onClick={handleSkipAndDiagnose}>
              Skip prediction &amp; diagnose
            </button>
          </>
        ) : !revealed ? (
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            onClick={() => setRevealed(true)}
          >
            Reveal hidden change
          </button>
        ) : (
          <button type="button" className="cc-btn cc-btn-primary" onClick={handleNextCase}>
            Start next blind case
          </button>
        )}
      </div>

      {/* Step 2: Evidence-only diagnosis */}
      {diagnosis ? (
        <div aria-live="polite" style={{ marginBottom: 12 }}>
          <div
            role="status"
            className={
              diagnosis.protectionIntact === false
                ? 'cc-banner cc-banner-danger'
                : diagnosis.protectionIntact === null
                  ? 'cc-banner cc-banner-warning'
                  : 'cc-banner'
            }
          >
            <div className="cc-row" style={{ marginBottom: 4 }}>
              <strong>Evidence diagnosis: {diagnosis.label}</strong>
              {prediction ? (
                <span
                  className={
                    predictionMatched
                      ? 'cc-lozenge cc-lozenge-success'
                      : 'cc-lozenge cc-lozenge-warning'
                  }
                >
                  {predictionMatched ? 'Matches your prediction' : 'Differs from your prediction'}
                </span>
              ) : null}
            </div>
            <div>{diagnosis.summary}</div>
            <ul className="cc-list" style={{ marginTop: 6 }}>
              {diagnosis.reasoningSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {/* Step 3: Accessible reveal */}
      {revealed && diagnosis ? (
        <div className="cc-counterexample-box" role="region" aria-label="Revealed hidden change">
          <div className="cc-row" style={{ marginBottom: 4 }}>
            <strong>Revealed hidden change: {scenario.reveal.hiddenChangeTitle}</strong>
            <span className="cc-lozenge cc-lozenge-info">{scenario.evidenceSourceLabel}</span>
          </div>
          <p style={{ marginTop: 4 }}>{scenario.reveal.hiddenChangeSummary}</p>
          <p className="cc-muted" style={{ marginTop: 4 }}>
            Artifact: <code>{scenario.reveal.artifactReference}</code> · {scenario.reveal.controlNote}
          </p>
        </div>
      ) : null}
    </section>
  );
}
