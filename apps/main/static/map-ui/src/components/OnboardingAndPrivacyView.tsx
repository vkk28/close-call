import React, { useCallback, useEffect, useRef } from 'react';
import type {
  PrivacyInspectionResponse,
  ReadinessResponse,
  ReadinessStatusValue,
} from '@close-call/contracts';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { RetryNotice, ScrollTable } from './Feedback.js';

function readinessLabel(status: ReadinessStatusValue): string {
  if (status === 'verified') return 'Verified';
  if (status === 'configured') return 'Configured';
  if (status === 'ready') return 'Ready';
  if (status === 'fallback_active') return 'Using Jira fallback';
  if (status === 'setup_required') return 'Needs setup';
  if (status === 'unknown') return 'Unknown';
  if (status === 'available') return 'Available';
  if (status === 'optional') return 'Optional';
  return String(status).replaceAll('_', ' ');
}

function readinessClass(status: ReadinessStatusValue): string {
  if (status === 'verified' || status === 'ready') return 'cc-lozenge cc-lozenge-success';
  if (status === 'configured' || status === 'available' || status === 'optional') {
    return 'cc-lozenge cc-lozenge-info';
  }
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
  compact = false,
}: {
  onTryChallenge: () => void;
  onExploreExample?: () => void;
  onExploreWorkspace?: () => void;
  onOpenReadiness?: () => void;
  inSampleMode?: boolean;
  compact?: boolean;
}) {
  const exploreHandler = onExploreExample ?? onExploreWorkspace;
  return (
    <section
      className={`cc-panel cc-hero${compact ? ' cc-hero-compact' : ''}`}
      aria-label="Start with Close Call"
    >
      <h2 className="cc-hero-title">Would our tests catch the same bug today?</h2>
      <p className="cc-hero-lead">
        Two builds passed the same four tests. One missed a duplicate charge.
      </p>

      <div className="cc-row" style={{ marginBottom: 8 }}>
        {exploreHandler ? (
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            disabled={inSampleMode}
            onClick={exploreHandler}
          >
            {inSampleMode ? 'Currently in read-only example' : 'Explore a complete example'}
          </button>
        ) : null}
        <button type="button" className="cc-btn" onClick={onTryChallenge}>
          Try a challenge
        </button>
      </div>

      <p className="cc-muted" style={{ margin: '0 0 12px' }}>
        Read-only · About 2 minutes · No changes to your project
      </p>

      {onOpenReadiness ? (
        <div className="cc-row cc-hero-secondary">
          <span className="cc-muted">Ready to use your own data?</span>
          <button type="button" className="cc-btn" onClick={onOpenReadiness}>
            {inSampleMode ? 'Exit example and check my setup' : 'Check project setup'}
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function OnboardingAndPrivacyView({
  projectId,
  onTryChallenge,
  onExploreExample,
  onExitAndCheckSetup,
  focusReadinessToken = 0,
  readOnlySample = false,
  sampleData,
}: {
  projectId: string | null;
  onTryChallenge: () => void;
  onExploreExample?: () => void;
  onExitAndCheckSetup?: () => void;
  focusReadinessToken?: number;
  readOnlySample?: boolean;
  sampleData?: {
    readiness: ReadinessResponse;
    privacy: PrivacyInspectionResponse;
  } | null;
}) {
  const readinessRef = useRef<HTMLHeadingElement | null>(null);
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

  const focusReadinessSection = useCallback(() => {
    if (readinessRef.current) {
      readinessRef.current.focus();
      if (typeof readinessRef.current.scrollIntoView === 'function') {
        readinessRef.current.scrollIntoView({ block: 'start' });
      }
    }
  }, []);

  useEffect(() => {
    if (focusReadinessToken > 0) {
      focusReadinessSection();
    }
  }, [focusReadinessToken, focusReadinessSection]);

  return (
    <div>
      <WelcomeHero
        onTryChallenge={onTryChallenge}
        onExploreExample={onExploreExample}
        onOpenReadiness={
          readOnlySample && onExitAndCheckSetup ? onExitAndCheckSetup : focusReadinessSection
        }
        inSampleMode={readOnlySample}
        compact
      />

      <div className="cc-banner" style={{ marginBottom: 16 }}>
        <strong>Read-only example vs. live demo projects:</strong>{' '}
        <strong>Explore a complete example</strong> runs locally in your browser for any Jira viewer
        with zero writes, SQL calls, or AI usage. Provisioning actual Jira demo projects and
        Confluence pages is optional and only available to Jira administrators under{' '}
        <strong>Apps → Close Call → Demo workspace</strong>.
      </div>

      {/* Live Integration Readiness */}
      <section className="cc-panel" aria-label="Live integration readiness">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3
              ref={readinessRef}
              tabIndex={-1}
              className="cc-section-title"
              style={{ marginBottom: 2 }}
            >
              Project setup &amp; integration readiness
            </h3>
            <span className="cc-muted">
              {readOnlySample
                ? 'Viewing prerequisites while in the read-only example. Exit the example to inspect your live installation.'
                : 'Derived from live checks against this installation\u2019s storage, bridge, and Graph health records.'}
            </span>
          </div>
          {!readOnlySample ? (
            <button type="button" className="cc-btn" onClick={readinessReq.retry}>
              Recheck readiness
            </button>
          ) : (
            <div className="cc-row">
              <span className="cc-lozenge cc-lozenge-info">Read-only example</span>
              {onExitAndCheckSetup ? (
                <button type="button" className="cc-btn" onClick={onExitAndCheckSetup}>
                  Exit example and check my setup
                </button>
              ) : null}
            </div>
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
        ) : readinessData && Array.isArray(readinessData.capabilities) ? (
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
                    {cap.owner ? <div className="cc-muted">Owner: {cap.owner}</div> : null}
                  </td>
                  <td>
                    <span className={readinessClass(cap.status)}>
                      {readinessLabel(cap.status)}
                    </span>
                  </td>
                  <td>
                    <div>{cap.explanation}</div>
                    {cap.recoveryAction ? (
                      <div className="cc-muted">Next step: {cap.recoveryAction}</div>
                    ) : null}
                    {cap.docsPath ? (
                      <div className="cc-muted">
                        Pipeline setup guide: <code>{cap.docsPath}</code>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        ) : null}
      </section>

      {/* Privacy & Explainability Inspection */}
      <section className="cc-panel" aria-label="What Close Call knows">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              What Close Call knows (Privacy &amp; data boundaries)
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
        ) : privacyData && Array.isArray(privacyData.rows) ? (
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
