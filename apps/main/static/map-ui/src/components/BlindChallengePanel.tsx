import React, { useMemo, useState } from 'react';
import type { BlindInterpretation } from '@close-call/contracts';
import {
  BLIND_INTERPRETATION_LABELS,
  diagnoseBlindEvidence,
  getBlindChallengeCatalog,
  pickRandomBlindScenario,
} from '@close-call/core/sample-exercise';
import { ScrollTable } from './Feedback.js';

const INTERPRETATION_OPTIONS = Object.keys(BLIND_INTERPRETATION_LABELS) as BlindInterpretation[];

export function BlindChallengePanel() {
  const catalog = useMemo(() => getBlindChallengeCatalog(), []);
  const [selectedId, setSelectedId] = useState<string>(catalog[0]!.id);
  const [prediction, setPrediction] = useState<BlindInterpretation | ''>('');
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
    setDiagnosed(false);
    setRevealed(false);
  };

  const handleRandomCase = () => {
    const next = pickRandomBlindScenario(Date.now() + roundCounter * 31, selectedId);
    setRoundCounter((c) => c + 1);
    selectScenario(next.id);
  };

  const handleReset = () => {
    setPrediction('');
    setDiagnosed(false);
    setRevealed(false);
  };

  const ev = scenario.observableEvidence;
  const predictionMatched = Boolean(diagnosis && prediction && prediction === diagnosis.interpretation);

  return (
    <section className="cc-panel" aria-label="Blind challenge evidence diagnosis">
      <div className="cc-toolbar">
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Blind challenge — Diagnose an unknown change from observable evidence
          </h3>
          <span className="cc-muted">
            Choose a hidden approved case or draw a random one, make an ephemeral prediction, run
            the evidence-only diagnosis, then reveal the hidden change.
          </span>
        </div>
        <span className="cc-lozenge cc-lozenge-info">{scenario.evidenceSourceLabel}</span>
      </div>

      {/* Case picker + randomizer + reset */}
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
        <button type="button" className="cc-btn" onClick={handleRandomCase}>
          Random blind case
        </button>
        <button type="button" className="cc-btn" onClick={handleReset}>
          Reset round
        </button>
      </div>

      {/* Observable evidence ONLY (shown before reveal; zero scenario hints) */}
      <div className="cc-banner" style={{ marginBottom: 12 }}>
        <div className="cc-row" style={{ marginBottom: 6 }}>
          <strong>Observed build &amp; replay signals (hidden change sealed)</strong>
          <span className="cc-lozenge cc-lozenge-neutral">
            Ordinary build: {ev.normalBuildPassed ? 'PASS' : 'FAIL'}
          </span>
          <span className="cc-lozenge cc-lozenge-neutral">
            Selected: {ev.selectedTests.length}/{ev.expectedTests.length} expected tests
          </span>
        </div>
        <ScrollTable label="Observable blind challenge evidence">
          <thead>
            <tr>
              <th>Signal</th>
              <th>Observed value</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Ordinary build</td>
              <td>{ev.normalBuildPassed ? 'Green (passed)' : 'Failed'}</td>
            </tr>
            <tr>
              <td>Expected safeguard tests selected</td>
              <td>
                {ev.selectedTests.length} of {ev.expectedTests.length}
                {ev.selectedTests.length > 0 ? ` (${ev.selectedTests.join(', ')})` : ' (none)'}
              </td>
            </tr>
            <tr>
              <td>Original defect variant</td>
              <td>{ev.originalOutcome.toUpperCase()}</td>
            </tr>
            <tr>
              <td>Overcorrection variant</td>
              <td>{ev.overcorrectionOutcome.toUpperCase()}</td>
            </tr>
            <tr>
              <td>Corrected baseline variant</td>
              <td>{ev.correctedOutcome.toUpperCase()}</td>
            </tr>
            {ev.directOriginalOutcome ? (
              <tr>
                <td>Direct file run (original defect)</td>
                <td>{ev.directOriginalOutcome.toUpperCase()}</td>
              </tr>
            ) : null}
            <tr>
              <td>Report &amp; patch integrity</td>
              <td>
                {ev.reportIncomplete
                  ? 'Incomplete report'
                  : ev.patchError
                    ? 'Patch did not apply'
                    : 'Complete report, patches applied'}
              </td>
            </tr>
            <tr>
              <td>Normative policy diff signal</td>
              <td>{ev.specChangeClassification ?? 'none'}</td>
            </tr>
            <tr>
              <td>Valid exception check on proposed fix</td>
              <td>
                {ev.proposedFixRejectedValidException
                  ? 'Rejected documented legitimate exception'
                  : 'Preserved legitimate exception'}
              </td>
            </tr>
          </tbody>
        </ScrollTable>
      </div>

      {/* Step 1: Ephemeral user prediction */}
      <fieldset className="cc-fieldset" style={{ marginBottom: 12 }}>
        <legend className="cc-muted">
          Step 1 (ephemeral, never stored): What is your prediction before diagnosis?
        </legend>
        <div className="cc-row">
          <label htmlFor="cc-blind-prediction" className="cc-muted">
            Your prediction:
          </label>
          <select
            id="cc-blind-prediction"
            className="cc-select"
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
        </div>
      </fieldset>

      {/* Step 2 & 3 actions */}
      <div className="cc-row" style={{ marginBottom: 12 }}>
        <button
          type="button"
          className="cc-btn cc-btn-primary"
          onClick={() => setDiagnosed(true)}
        >
          {diagnosed ? 'Replay diagnosis' : 'Diagnose from evidence'}
        </button>
        <button
          type="button"
          className="cc-btn"
          aria-expanded={revealed}
          disabled={!diagnosed}
          onClick={() => setRevealed((r) => !r)}
        >
          {revealed ? 'Hide revealed change' : 'Reveal hidden change'}
        </button>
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
