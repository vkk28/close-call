import React, { useMemo, useState } from 'react';
import type { PlaygroundDomain, PlaygroundVariant } from '@close-call/contracts';
import {
  findCounterexample,
  getPlaygroundDomainCatalog,
  PLAYGROUND_DOMAINS,
} from '@close-call/core/sample-exercise';
import { ScrollTable } from './Feedback.js';
import { BlindChallengePanel } from './BlindChallengePanel.js';

function domainQuestion(domain: PlaygroundDomain): string {
  if (domain === 'inventory') return 'Can you make double stock deduction look correct?';
  if (domain === 'scheduling') return 'Can you make a daylight-saving shift look correct?';
  return 'Can you make a broken payment look correct?';
}

export function CounterexamplePlayground({
  initialMode = 'counterexample',
  initialDomain = 'payments',
  lockedDomain = null,
  hideModeSwitcher = false,
}: {
  initialMode?: 'counterexample' | 'blind';
  initialDomain?: PlaygroundDomain;
  lockedDomain?: PlaygroundDomain | null;
  hideModeSwitcher?: boolean;
} = {}) {
  const [mode, setMode] = useState<'counterexample' | 'blind'>(initialMode);
  const domains = useMemo(() => getPlaygroundDomainCatalog(), []);
  const [domain, setDomain] = useState<PlaygroundDomain>(lockedDomain ?? initialDomain);
  const activeDomain = lockedDomain ?? domain;
  const spec = PLAYGROUND_DOMAINS[activeDomain];
  const [variant, setVariant] = useState<PlaygroundVariant>('original');
  const [selectedAssertions, setSelectedAssertions] = useState<string[]>(() =>
    spec.assertions.filter((a) => a.defaultSelected).map((a) => a.id),
  );
  const [maxLength, setMaxLength] = useState(6);
  const [hasSearched, setHasSearched] = useState(false);

  const switchDomain = (next: PlaygroundDomain) => {
    if (lockedDomain) return;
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
            domain: activeDomain,
            variant,
            selectedAssertions,
            maxLength,
          })
        : null,
    [hasSearched, activeDomain, variant, selectedAssertions, maxLength],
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

  const outcomeLabel =
    activeDomain === 'inventory'
      ? { expected: 'Expected stock', actual: 'Actual stock' }
      : activeDomain === 'scheduling'
        ? { expected: 'Expected schedule', actual: 'Actual schedule' }
        : { expected: 'Expected ledger', actual: 'Actual ledger' };

  return (
    <div>
      {!hideModeSwitcher ? (
        <div
          className="cc-row"
          role="group"
          aria-label="Playground mode"
          style={{ marginBottom: 10 }}
        >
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
      ) : null}

      {mode === 'blind' && !hideModeSwitcher ? (
        <BlindChallengePanel />
      ) : (
        <section className="cc-panel" aria-label="Interactive counterexample discovery playground">
          <div className="cc-toolbar" style={{ marginBottom: 10 }}>
            <div>
              <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
                {domainQuestion(activeDomain)}
              </h3>
              <span className="cc-muted">{spec.subtitle}</span>
            </div>
            <span className="cc-lozenge cc-lozenge-info">Built-in model (not your code)</span>
          </div>

          {/* Scenario selector (hidden when locked to a single case domain) */}
          {!lockedDomain ? (
            <div className="cc-row" style={{ marginBottom: 12 }}>
              <span className="cc-muted">Scenario:</span>
              {domains.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`cc-btn ${activeDomain === d.id ? 'cc-btn-primary' : ''}`}
                  aria-pressed={activeDomain === d.id}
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
          ) : null}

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
                      ? 'Bug slipped through'
                      : result.found
                        ? 'Bug caught'
                        : 'Verified within bounds'}
                  </span>
                </div>
                <div>{result.explanation}</div>
              </div>

              {result.counterexampleSequence ? (
                <div className="cc-counterexample-box">
                  <dl className="cc-selection">
                    <dt>Incoming requests</dt>
                    <dd>
                      <code>{result.counterexampleSequence.join(' -> ')}</code>
                    </dd>
                    <dt>{outcomeLabel.expected}</dt>
                    <dd>
                      <code>{result.expectedSummary}</code>
                    </dd>
                    <dt>{outcomeLabel.actual}</dt>
                    <dd>
                      <code className="cc-diff-emphasis">{result.actualSummary}</code>
                    </dd>
                  </dl>
                </div>
              ) : null}

              <details className="cc-disclosure" style={{ marginBottom: 10 }}>
                <summary>Check-by-check results ({result.assertionChecks.length} checks)</summary>
                <div className="cc-disclosure-body">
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
                                check.passed
                                  ? 'cc-lozenge cc-lozenge-success'
                                  : 'cc-lozenge cc-lozenge-danger'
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
              </details>
            </div>
          ) : null}

          <details className="cc-disclosure">
            <summary>Scenario options, search limits &amp; model details</summary>
            <div className="cc-disclosure-body">
              <div className="cc-row" style={{ marginBottom: 8 }}>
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
              <p className="cc-muted" style={{ margin: '0 0 4px' }}>
                <strong>Cross-team exception:</strong> {spec.crossTeamException}
              </p>
              <p className="cc-muted" style={{ margin: 0 }}>
                Reference implementation: <code>{spec.realRepoPath}</code>
                {result
                  ? ` · ${result.boundsStatement} Unseen validation cases passed: ${result.unseenValidationPassed}/${result.unseenValidationTotal}.`
                  : ''}
              </p>
            </div>
          </details>
        </section>
      )}
    </div>
  );
}
