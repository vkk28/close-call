import React from 'react';
import type { ClaimState, ProtectionClaimCard } from '@close-call/contracts';

interface Props {
  card: ProtectionClaimCard;
  onInspectEvidence?: () => void;
  onRunAgain?: () => void;
}

function claimStateClass(state: ClaimState): string {
  if (state === 'lost') return 'cc-lozenge cc-lozenge-danger';
  if (state === 'stale' || state === 'inconclusive') return 'cc-lozenge cc-lozenge-warning';
  if (state === 'demonstrated' || state === 'observed') return 'cc-lozenge cc-lozenge-success';
  if (state === 'patched') return 'cc-lozenge cc-lozenge-info';
  return 'cc-lozenge';
}

function scopeLabel(scope: ProtectionClaimCard['verificationScope']): string {
  switch (scope) {
    case 'normal_build':
      return 'Normal build';
    case 'direct_run':
      return 'Direct diagnostic run';
    case 'local_attested':
      return 'Local attested drill';
    case 'recorded':
      return 'Recorded repository run';
    default:
      return 'Unverified';
  }
}

export function ProtectionClaimCardView({ card, onInspectEvidence, onRunAgain }: Props) {
  return (
    <section className="cc-panel" aria-label="Explainable protection claim">
      <div className="cc-toolbar" style={{ marginBottom: 10 }}>
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            {card.title}
          </h3>
          <span className="cc-muted">{card.freshnessReason}</span>
        </div>
        <span className={claimStateClass(card.currentState)}>Current state: {card.currentState}</span>
      </div>

      <dl className="cc-claim-grid">
        <dt>Behavioral rule</dt>
        <dd>{card.behavioralRuleRevision ? `Revision ${card.behavioralRuleRevision}` : 'Not versioned yet'}</dd>

        <dt>Verified repository</dt>
        <dd>{card.verifiedRepository ? <code>{card.verifiedRepository}</code> : 'Not connected'}</dd>

        <dt>Verification scope</dt>
        <dd>{scopeLabel(card.verificationScope)}</dd>

        <dt>Last verified</dt>
        <dd>{card.lastVerifiedAt ? card.lastVerifiedAt.slice(0, 16).replace('T', ' ') + ' UTC' : 'Never'}</dd>

        <dt>Original defect</dt>
        <dd>
          <span
            className={
              card.originalDefect === 'rejected'
                ? 'cc-lozenge cc-lozenge-success'
                : card.originalDefect === 'survived'
                  ? 'cc-lozenge cc-lozenge-danger'
                  : 'cc-lozenge'
            }
          >
            {card.originalDefect}
          </span>
        </dd>

        <dt>Overcorrection</dt>
        <dd>
          <span
            className={
              card.overcorrection === 'rejected'
                ? 'cc-lozenge cc-lozenge-success'
                : card.overcorrection === 'survived'
                  ? 'cc-lozenge cc-lozenge-danger'
                  : 'cc-lozenge'
            }
          >
            {card.overcorrection}
          </span>
        </dd>

        <dt>Legitimate behavior</dt>
        <dd>
          <span
            className={
              card.legitimateBehavior === 'preserved'
                ? 'cc-lozenge cc-lozenge-success'
                : card.legitimateBehavior === 'broken'
                  ? 'cc-lozenge cc-lozenge-danger'
                  : 'cc-lozenge'
            }
          >
            {card.legitimateBehavior}
          </span>
        </dd>

        <dt>Evidence completeness</dt>
        <dd>{card.evidenceCompleteness}</dd>
      </dl>

      {card.historicalMilestones.length > 0 ? (
        <div className="cc-row" style={{ marginTop: 10 }}>
          <span className="cc-muted">Historical milestones (preserved separately from current status):</span>
          {card.historicalMilestones.map((m) => (
            <span key={m.label} className="cc-lozenge">
              {m.label} {m.recordedAt.slice(0, 10)} ({m.provenance.replace('_', ' ')})
            </span>
          ))}
        </div>
      ) : null}

      {onInspectEvidence || onRunAgain ? (
        <div className="cc-row" style={{ marginTop: 10 }}>
          {onInspectEvidence ? (
            <button type="button" className="cc-btn" onClick={onInspectEvidence}>
              Inspect evidence
            </button>
          ) : null}
          {onRunAgain ? (
            <button type="button" className="cc-btn" onClick={onRunAgain}>
              Run again
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
