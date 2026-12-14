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
  onExploreExample,
  onExploreWorkspace,
  onOpenReadiness,
  inSampleMode = false,
}: {
  onTryChallenge: () => void;
  onExploreExample?: () => void;
  onExploreWorkspace?: () => void;
  onOpenReadiness?: () => void;
  inSampleMode?: boolean;
}) {
  const exploreHandler = onExploreExample ?? onExploreWorkspace;
  return (
    <section className="cc-panel cc-hero" aria-label="Welcome to Close Call">
      <h2 className="cc-hero-title">Welcome to Close Call</h2>
      <p className="cc-hero-lead">
        Two builds passed the same four tests. Only one caught the duplicate payment. Can you tell
        which one?
      </p>
      <p className="cc-muted" style={{ marginBottom: 12 }}>
        Choose how you want to start. Trying a challenge or exploring the complete read-only example
        requires zero provisioning, zero administrator rights, and makes zero writes to your
        projects.
      </p>
      <div className="cc-metrics-grid" style={{ marginBottom: 12 }}>
        <div className="cc-metric">
          <strong>1. Try a challenge</strong>
          <div className="cc-muted" style={{ margin: '4px 0 8px' }}>
            About 60 seconds · No setup. Fool a passing test or diagnose a blind hidden change.
          </div>
          <button type="button" className="cc-btn cc-btn-primary" onClick={onTryChallenge}>
            Try a challenge
          </button>
        </div>
        {exploreHandler ? (
          <div className="cc-metric">
            <strong>2. Explore a complete example</strong>
            <div className="cc-muted" style={{ margin: '4px 0 8px' }}>
              About 2–3 minutes · Read-only, no setup. Tour the Defense Map, 5-stage replay,
              Refunds exception, team matrix, and drift with zero writes.
            </div>
            <button
              type="button"
              className="cc-btn"
              disabled={inSampleMode}
              onClick={exploreHandler}
            >
              {inSampleMode ? 'Currently in example workspace' : 'Explore a complete example'}
            </button>
          </div>
        ) : null}
        {onOpenReadiness ? (
          <div className="cc-metric">
            <strong>3. Connect your organization</strong>
            <div className="cc-muted" style={{ margin: '4px 0 8px' }}>
              Live product · View actual installation prerequisites and optional integrations.
            </div>
            <button type="button" className="cc-btn" onClick={onOpenReadiness}>
              Connect your organization
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function OnboardingAndPrivacyView({
  projectId,
  onTryChallenge,
  onExploreExample,
  onExploreMap,
  readOnlySample = false,
  sampleData,
}: {
  projectId: string | null;
  onTryChallenge: () => void;
  onExploreExample?: () => void;
  onExploreMap: () => void;
  readOnlySample?: boolean;
  sampleData?: {
    readiness: ReadinessResponse;
    privacy: PrivacyInspectionResponse;
  } | null;
}) {
  const loadReadiness = useCallback(
    () => invokeResolver<ReadinessResponse>('getReadinessStatus', {}),
    [],
  );
  const loadPrivacy = useCallback(
    () => invokeResolver<PrivacyInspectionResponse>('getPrivacyInspection', { projectId }),
    [projectId],
  );

  const readinessReq = useRequest(!readOnlySample ? loadReadiness : null);
  const privacyReq = useRequest(!readOnlySample && projectId ? loadPrivacy : null);

  const readinessData = readOnlySample ? (sampleData?.readiness ?? null) : readinessReq.data;
  const privacyData = readOnlySample ? (sampleData?.privacy ?? null) : privacyReq.data;

  return (
    <div>
      <WelcomeHero
        onTryChallenge={onTryChallenge}
        onExploreExample={onExploreExample ?? onExploreMap}
        onOpenReadiness={onExploreMap}
        inSampleMode={readOnlySample}
      />

      {/* #16: Live Integration Readiness */}
      <section className="cc-panel" aria-label="Live integration readiness">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Live integration readiness &amp; prerequisites
            </h3>
            <span className="cc-muted">
              {readOnlySample
                ? 'Read-only example mode — showing live prerequisites separately from sample fixtures. Exit example mode to inspect live installation status.'
                : 'Derived from live checks against this installation\u2019s storage, bridge, and Graph health records.'}
            </span>
          </div>
          {!readOnlySample ? (
            <button type="button" className="cc-btn" onClick={readinessReq.retry}>
              Recheck readiness
            </button>
          ) : (
            <span className="cc-lozenge cc-lozenge-info">Sample workspace (read-only)</span>
          )}
        </div>

        {!readOnlySample && readinessReq.loading ? (
          <p role="status" className="cc-muted">
            Checking integrations...
          </p>
        ) : !readOnlySample && readinessReq.failed ? (
          <RetryNotice retry={readinessReq.retry}>
            Could not check integration readiness.
          </RetryNotice>
        ) : readinessData ? (
          <ScrollTable label="Capability readiness status">
            <thead>
              <tr>
                <th>Capability</th>
                <th>Status</th>
                <th>Details &amp; next step</th>
              </tr>
            </thead>
            <tbody>
              {readinessData.capabilities.map((cap) => (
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
          {!readOnlySample && projectId ? (
            <button type="button" className="cc-btn" onClick={privacyReq.retry}>
              Refresh viewer access
            </button>
          ) : null}
        </div>

        {!readOnlySample && !projectId ? (
          <p className="cc-muted">
            Open Close Call inside a Jira project to inspect viewer-specific access counts.
          </p>
        ) : !readOnlySample && privacyReq.loading ? (
          <p role="status" className="cc-muted">
            Inspecting viewer permissions...
          </p>
        ) : !readOnlySample && privacyReq.failed ? (
          <RetryNotice retry={privacyReq.retry}>Could not load privacy inspection.</RetryNotice>
        ) : privacyData ? (
          <>
            <div className="cc-banner" role="status">
              <strong>Your current viewer scope:</strong> {privacyData.viewerAccessSummary}
            </div>
            <ScrollTable label="Data handling guarantees">
              <thead>
                <tr>
                  <th>Information</th>
                  <th>Handling</th>
                </tr>
              </thead>
              <tbody>
                {privacyData.rows.map((row) => (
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
