import React, { useMemo, useState } from 'react';
import type { PlaygroundDomain, PlaygroundVariant } from '@close-call/contracts';
import {
  findCounterexample,
  getPlaygroundDomainCatalog,
  PLAYGROUND_DOMAINS,
} from '@close-call/core/sample-exercise';
import { ScrollTable } from './Feedback.js';
import { BlindChallengePanel } from './BlindChallengePanel.js';

export function CounterexamplePlayground({
  initialMode = 'counterexample',
}: {
  initialMode?: 'counterexample' | 'blind';
} = {}) {
  const [mode, setMode] = useState<'counterexample' | 'blind'>(initialMode);
  const domains = useMemo(() => getPlaygroundDomainCatalog(), []);
  const [domain, setDomain] = useState<PlaygroundDomain>('payments');
  const spec = PLAYGROUND_DOMAINS[domain];
  const [variant, setVariant] = useState<PlaygroundVariant>('original');
  const [selectedAssertions, setSelectedAssertions] = useState<string[]>(() =>
    spec.assertions.filter((a) => a.defaultSelected).map((a) => a.id),
  );
  const [maxLength, setMaxLength] = useState(6);
  const [hasSearched, setHasSearched] = useState(false);

  const switchDomain = (next: PlaygroundDomain) => {
    setDomain(next);
    setVariant('original');
    setSelectedAssertions(
      PLAYGROUND_DOMAINS[next].assertions.filter((a) => a.defaultSelected).map((a) => a.id),
    );
    setHasSearched(false);
  };

  const toggleAssertion = (id: string) => {
    setSelectedAssertions((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const result = useMemo(
    () =>
      hasSearched
        ? findCounterexample({
            domain,
            variant,
            selectedAssertions,
            maxLength,
          })
        : null,
    [hasSearched, domain, variant, selectedAssertions, maxLength],
  );

  const addAllAssertionsAndRerun = () => {
    setSelectedAssertions(spec.assertions.map((a) => a.id));
    setHasSearched(true);
  };

  const testOvercorrection = () => {
    setVariant('overcorrection');
    setSelectedAssertions(spec.assertions.map((a) => a.id));
    setHasSearched(true);
  };

  return (
    <div>
      <div className="cc-row" role="group" aria-label="Playground mode" style={{ marginBottom: 10 }}>
        <button
          type="button"
          className={`cc-btn ${mode === 'counterexample' ? 'cc-btn-primary' : ''}`}
          aria-pressed={mode === 'counterexample'}
          onClick={() => setMode('counterexample')}
        >
          Counterexample discovery
        </button>
        <button
          type="button"
          className={`cc-btn ${mode === 'blind' ? 'cc-btn-primary' : ''}`}
          aria-pressed={mode === 'blind'}
          onClick={() => setMode('blind')}
        >
          Blind challenge mode
        </button>
      </div>

      {mode === 'blind' ? (
        <BlindChallengePanel />
      ) : (
        <section className="cc-panel" aria-label="Interactive counterexample discovery playground">
      <div className="cc-toolbar">
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Can you fool a passing test? — Interactive counterexample discovery
          </h3>
          <span className="cc-muted">
            Deterministic bounded search over approved operation tokens. Works offline with zero
            Bitbucket setup or AI budget.
          </span>
        </div>
        <span className="cc-lozenge cc-lozenge-info">Built-in model (not your code)</span>
      </div>

      {/* Multi-domain scenario selector (#14) */}
      <div className="cc-row" style={{ marginBottom: 10 }}>
        <span className="cc-muted">Scenario:</span>
        {domains.map((d) => (
          <button
            key={d.id}
            type="button"
            className={`cc-btn ${domain === d.id ? 'cc-btn-primary' : ''}`}
            aria-pressed={domain === d.id}
            onClick={() => switchDomain(d.id)}
          >
            {d.id === 'payments'
              ? 'Payments'
              : d.id === 'inventory'
                ? 'Inventory'
                : 'Scheduling'}
          </button>
        ))}
      </div>

      <div className="cc-banner" style={{ marginBottom: 12 }}>
        <strong>{spec.title}</strong>
        <div>{spec.subtitle}</div>
        <div className="cc-muted" style={{ marginTop: 4 }}>
          Cross-team exception: {spec.crossTeamException} · Real repository implementation:{' '}
          <code>{spec.realRepoPath}</code>
        </div>
      </div>

      {/* Implementation variant & search bound */}
      <div className="cc-row" style={{ marginBottom: 12 }}>
        <label htmlFor="cc-ce-variant" className="cc-muted">
          Implementation under test:
        </label>
        <select
          id="cc-ce-variant"
          className="cc-select"
          value={variant}
          onChange={(e) => {
            setVariant(e.target.value as PlaygroundVariant);
            if (hasSearched) setHasSearched(true);
          }}
        >
          <option value="original">{spec.variants.original}</option>
          <option value="overcorrection">{spec.variants.overcorrection}</option>
          <option value="corrected">{spec.variants.corrected}</option>
        </select>

        <label htmlFor="cc-ce-depth" className="cc-muted">
          Max sequence length:
        </label>
        <select
          id="cc-ce-depth"
          className="cc-select"
          value={maxLength}
          onChange={(e) => setMaxLength(Number(e.target.value))}
        >
          <option value={3}>Up to 3 ops</option>
          <option value={4}>Up to 4 ops</option>
          <option value={5}>Up to 5 ops</option>
          <option value={6}>Up to 6 ops</option>
        </select>
      </div>

      {/* Assertion checkboxes */}
      <fieldset className="cc-fieldset" style={{ marginBottom: 12 }}>
        <legend className="cc-muted">{spec.prompt}</legend>
        <div className="cc-assertion-list">
          {spec.assertions.map((assertion) => (
            <label key={assertion.id} className="cc-checkbox-row">
              <input
                type="checkbox"
                checked={selectedAssertions.includes(assertion.id)}
                onChange={() => toggleAssertion(assertion.id)}
              />
              <span>{assertion.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="cc-row" style={{ marginBottom: 12 }}>
        <button
          type="button"
          className="cc-btn cc-btn-primary"
          onClick={() => setHasSearched(true)}
        >
          Find a counterexample
        </button>
        <button type="button" className="cc-btn" onClick={addAllAssertionsAndRerun}>
          Add missing assertions &amp; rerun
        </button>
        <button type="button" className="cc-btn" onClick={testOvercorrection}>
          Test overly restrictive fix
        </button>
      </div>

      {result ? (
        <div aria-live="polite">
          <div
            role="status"
            className={
              result.fooledSelectedAssertions
                ? 'cc-banner cc-banner-danger'
                : result.found
                  ? 'cc-banner cc-banner-warning'
                  : 'cc-banner'
            }
          >
            <div className="cc-row" style={{ marginBottom: 4 }}>
              <strong>
                {result.fooledSelectedAssertions
                  ? 'Passing test fooled by a concrete counterexample'
                  : result.found
                    ? 'Selected assertions caught the defect'
                    : 'No counterexample found within search bounds'}
              </strong>
              <span
                className={
                  result.fooledSelectedAssertions
                    ? 'cc-lozenge cc-lozenge-danger'
                    : result.found
                      ? 'cc-lozenge cc-lozenge-warning'
                      : 'cc-lozenge cc-lozenge-success'
                }
              >
                {result.fooledSelectedAssertions
                  ? 'Defect survived passing test'
                  : result.found
                    ? 'Defect rejected'
                    : 'Verified within bounds'}
              </span>
            </div>
            <div>{result.explanation}</div>
            <div className="cc-muted" style={{ marginTop: 4 }}>
              {result.boundsStatement} Unseen validation cases passed:{' '}
              <strong>
                {result.unseenValidationPassed}/{result.unseenValidationTotal}
              </strong>
              .
            </div>
          </div>

          {result.counterexampleSequence ? (
            <div className="cc-counterexample-box">
              <dl className="cc-selection">
                <dt>Incoming requests</dt>
                <dd>
                  <code>{result.counterexampleSequence.join(' -> ')}</code>
                </dd>
                <dt>Expected ledger</dt>
                <dd>
                  <code>{result.expectedSummary}</code>
                </dd>
                <dt>Actual ledger</dt>
                <dd>
                  <code className="cc-diff-emphasis">{result.actualSummary}</code>
                </dd>
              </dl>
            </div>
          ) : null}

          <ScrollTable label="Assertion results on evaluated sequence">
            <thead>
              <tr>
                <th>Assertion</th>
                <th>Checked by test</th>
                <th>Result</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {result.assertionChecks.map((check) => (
                <tr key={check.id}>
                  <td>{check.label}</td>
                  <td>{check.selected ? 'Yes' : 'No (omitted)'}</td>
                  <td>
                    <span
                      className={
                        check.passed ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge cc-lozenge-danger'
                      }
                    >
                      {check.passed ? 'PASS' : 'FAIL'}
                    </span>
                  </td>
                  <td className="cc-muted">{check.detail}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        </div>
      ) : null}
    </section>
      )}
    </div>
  );
}
