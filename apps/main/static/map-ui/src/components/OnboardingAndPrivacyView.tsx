import React, { useCallback } from 'react';
import type {
  PrivacyInspectionResponse,
  ReadinessResponse,
  ReadinessStatusValue,
} from '@close-call/contracts';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { RetryNotice, ScrollTable } from './Feedback.js';

function readinessClass(status: ReadinessStatusValue): string {
  if (status === 'ready') return 'cc-lozenge cc-lozenge-success';
  if (status === 'available' || status === 'optional') return 'cc-lozenge cc-lozenge-info';
  if (status === 'fallback_active' || status === 'setup_required') {
    return 'cc-lozenge cc-lozenge-warning';
  }
  return 'cc-lozenge';
}

export function WelcomeHero({
  onTryChallenge,
  onExploreWorkspace,
  onOpenReadiness,
}: {
  onTryChallenge: () => void;
  onExploreWorkspace?: () => void;
  onOpenReadiness?: () => void;
}) {
  return (
    <section className="cc-panel cc-hero" aria-label="Welcome to Close Call">
      <h2 className="cc-hero-title">Welcome to Close Call</h2>
      <p className="cc-hero-lead">
        Your build is green. Can it still catch the mistake your team nearly shipped?
      </p>
      <p className="cc-muted" style={{ marginBottom: 12 }}>
        Close Call remembers the mistakes your organization almost made, discovers where they could
        happen again, and proves whether the safeguards still work. Start in 60 seconds with zero
        Bitbucket, AI budget, or project modifications.
      </p>
      <div className="cc-row">
        <button type="button" className="cc-btn cc-btn-primary" onClick={onTryChallenge}>
          Try a 60-second challenge
        </button>
        {onExploreWorkspace ? (
          <button type="button" className="cc-btn" onClick={onExploreWorkspace}>
            Explore a sample workspace
          </button>
        ) : null}
        {onOpenReadiness ? (
          <button type="button" className="cc-btn" onClick={onOpenReadiness}>
            Connect your own project
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function OnboardingAndPrivacyView({
  projectId,
  onTryChallenge,
  onExploreMap,
}: {
  projectId: string | null;
  onTryChallenge: () => void;
  onExploreMap: () => void;
}) {
  const loadReadiness = useCallback(
    () => invokeResolver<ReadinessResponse>('getReadinessStatus', {}),
    [],
  );
  const loadPrivacy = useCallback(
    () => invokeResolver<PrivacyInspectionResponse>('getPrivacyInspection', { projectId }),
    [projectId],
  );

  const readiness = useRequest(loadReadiness);
  const privacy = useRequest(projectId ? loadPrivacy : null);

  return (
    <div>
      <WelcomeHero
        onTryChallenge={onTryChallenge}
        onExploreWorkspace={onExploreMap}
      />

      {/* #16: Live Integration Readiness */}
      <section className="cc-panel" aria-label="Live integration readiness">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Live integration readiness
            </h3>
            <span className="cc-muted">
              Derived from live checks against this installation&apos;s storage, bridge, and Graph
              health records.
            </span>
          </div>
          <button type="button" className="cc-btn" onClick={readiness.retry}>
            Recheck readiness
          </button>
        </div>

        {readiness.loading ? (
          <p role="status" className="cc-muted">
            Checking integrations...
          </p>
        ) : readiness.failed ? (
          <RetryNotice retry={readiness.retry}>Could not check integration readiness.</RetryNotice>
        ) : readiness.data ? (
          <ScrollTable label="Capability readiness status">
            <thead>
              <tr>
                <th>Capability</th>
                <th>Status</th>
                <th>Details &amp; next step</th>
              </tr>
            </thead>
            <tbody>
              {readiness.data.capabilities.map((cap) => (
                <tr key={cap.key}>
                  <td>
                    <strong>{cap.label}</strong>
                  </td>
                  <td>
                    <span className={readinessClass(cap.status)}>
                      {cap.status.replaceAll('_', ' ')}
                    </span>
                  </td>
                  <td>
                    <div>{cap.explanation}</div>
                    {cap.recoveryAction ? (
                      <div className="cc-muted">Action: {cap.recoveryAction}</div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        ) : null}
      </section>

      {/* #13: "What Close Call knows" Privacy & Explainability Inspection */}
      <section className="cc-panel" aria-label="What Close Call knows">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              What Close Call knows (Privacy &amp; explainability inspection)
            </h3>
            <span className="cc-muted">
              Reflects verified runtime data handling and your current viewer permissions.
            </span>
          </div>
          {projectId ? (
            <button type="button" className="cc-btn" onClick={privacy.retry}>
              Refresh viewer access
            </button>
          ) : null}
        </div>

        {!projectId ? (
          <p className="cc-muted">
            Open Close Call inside a Jira project to inspect viewer-specific access counts.
          </p>
        ) : privacy.loading ? (
          <p role="status" className="cc-muted">
            Inspecting viewer permissions...
          </p>
        ) : privacy.failed ? (
          <RetryNotice retry={privacy.retry}>Could not load privacy inspection.</RetryNotice>
        ) : privacy.data ? (
          <>
            <div className="cc-banner" role="status">
              <strong>Your current viewer scope:</strong> {privacy.data.viewerAccessSummary}
            </div>
            <ScrollTable label="Data handling guarantees">
              <thead>
                <tr>
                  <th>Information</th>
                  <th>Handling</th>
                </tr>
              </thead>
              <tbody>
                {privacy.data.rows.map((row) => (
                  <tr key={row.information}>
                    <td>
                      <strong>{row.information}</strong>
                    </td>
                    <td>{row.handling}</td>
                  </tr>
                ))}
              </tbody>
            </ScrollTable>
          </>
        ) : null}
      </section>
    </div>
  );
}
