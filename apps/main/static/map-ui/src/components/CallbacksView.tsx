import React, { useCallback, useEffect, useRef, useState } from 'react';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { useCallbackInbox } from '../useCallbackInbox.js';
import { RetryNotice, ScrollTable } from './Feedback.js';
import type {
  CallbackInboxResponse,
  CallbackItem,
  CallbackResponse,
  ContrastPair,
  StartExposureCheckResponse,
} from '@close-call/contracts';

type SharedPair = Pick<
  ContrastPair,
  'id' | 'callbackId' | 'targetIssueId' | 'examples' | 'rationaleShared'
>;

interface Props {
  projectId: string;
  readOnlySample?: boolean;
  sampleData?: {
    inbox: CallbackInboxResponse;
    drafts: CallbackItem[];
    pendingPairs: SharedPair[];
  } | null;
}

const RESPONSE_HELP: Record<CallbackResponse, { label: string; description: string }> = {
  adopt: {
    label: 'Adopt — follow both the lesson and proposed fix',
    description:
      'Use when both the underlying lesson and the proposed fix fit your team\u2019s policies without conflicts.',
  },
  adapt: {
    label: 'Adapt — keep the lesson, protect our valid exception',
    description:
      'Use when the lesson applies but the proposed fix would break a valid case in your team. Prepares a de-identified contrast pair (bad case vs. valid case) for your review before sharing.',
  },
  ask: {
    label: 'Ask — send a de-identified question back',
    description:
      'Use when you need clarification from the source team before adopting or adapting.',
  },
};

function PairExamples({ pair }: { pair: SharedPair }) {
  return (
    <div style={{ marginBottom: 8 }}>
      {pair.examples.map((ex, i) => (
        <p key={i} style={{ margin: '4px 0' }}>
          {ex.label} · <code>{ex.sequence.join(', ')}</code> → <code>{ex.expected.join(', ')}</code>
        </p>
      ))}
      {pair.rationaleShared ? <p style={{ margin: '4px 0' }}>{pair.rationaleShared}</p> : null}
    </div>
  );
}

function pairStatusLabel(status: ContrastPair['status']): string {
  if (status === 'proposed') return 'Saved draft (not shared yet)';
  if (status === 'receiver_approved') return 'Approved reply · Waiting for source review';
  if (status === 'source_accepted') return 'Accepted into source challenge';
  if (status === 'disputed') return 'Disputed';
  return status;
}

export function CallbacksView({ projectId, readOnlySample = false, sampleData = null }: Props) {
  const liveInbox = useCallbackInbox(projectId, !readOnlySample);
  const loadDrafts = useCallback(
    () => invokeResolver<CallbackItem[]>('getCallbackDrafts', { projectId }),
    [projectId],
  );
  const loadPending = useCallback(
    () => invokeResolver<SharedPair[]>('getPendingContrastPairs', { projectId }),
    [projectId],
  );
  const draftsReq = useRequest(!readOnlySample ? loadDrafts : null);
  const pendingReq = useRequest(!readOnlySample ? loadPending : null);

  const inbox = readOnlySample ? (sampleData?.inbox ?? null) : liveInbox.inbox;
  const failed = readOnlySample ? false : liveInbox.failed;
  const runningRecipientId = readOnlySample ? undefined : liveInbox.runningRecipientId;
  const timedOut = readOnlySample ? false : liveInbox.timedOut;
  const refresh = readOnlySample ? async () => undefined : liveInbox.refresh;
  const setActive = readOnlySample ? () => undefined : liveInbox.setActive;
  const drafts = readOnlySample
    ? { loading: false, failed: false, data: sampleData?.drafts ?? [], retry: () => undefined }
    : draftsReq;
  const pending = readOnlySample
    ? { loading: false, failed: false, data: sampleData?.pendingPairs ?? [], retry: () => undefined }
    : pendingReq;

  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [rowStatuses, setRowStatuses] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [reassessText, setReassessText] = useState<Record<string, string>>({});
  // Deliberate choice required: never pre-select 'adopt'.
  const [responseChoice, setResponseChoice] = useState<Record<string, CallbackResponse | ''>>({});
  const [conflictAcknowledged, setConflictAcknowledged] = useState<Record<string, boolean>>({});
  const [editedLesson, setEditedLesson] = useState<Record<string, string>>({});
  const [editedFix, setEditedFix] = useState<Record<string, string>>({});
  const [responseNote, setResponseNote] = useState<Record<string, string>>({});
  const [adaptDraftSaved, setAdaptDraftSaved] = useState<Record<string, string>>({});
  const [pairDraftEdits, setPairDraftEdits] = useState<
    Record<
      string,
      {
        rationale: string;
        ex0Label: string;
        ex0Seq: string;
        ex0Exp: string;
        ex1Label: string;
        ex1Seq: string;
        ex1Exp: string;
        shareAdaptNote: boolean;
      }
    >
  >({});

  // Clear unsent edits when switching project identity or access mode (sample vs live).
  useEffect(() => {
    setRowErrors({});
    setRowStatuses({});
    setReassessText({});
    setResponseChoice({});
    setConflictAcknowledged({});
    setEditedLesson({});
    setEditedFix({});
    setResponseNote({});
    setAdaptDraftSaved({});
    setPairDraftEdits({});
  }, [projectId, readOnlySample]);

  const setRowError = (rowKey: string, msg: string | null) =>
    setRowErrors((prev) => {
      const next = { ...prev };
      if (msg) next[rowKey] = msg;
      else delete next[rowKey];
      return next;
    });

  const setRowStatus = (rowKey: string, msg: string | null) =>
    setRowStatuses((prev) => {
      const next = { ...prev };
      if (msg) next[rowKey] = msg;
      else delete next[rowKey];
      return next;
    });

  const submitForRow = async (
    rowKey: string,
    action: () => Promise<void>,
    message: string,
  ) => {
    if (readOnlySample || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setRowStatus(rowKey, null);
    setRowError(rowKey, null);
    try {
      await action();
      setRowStatus(rowKey, message);
      await refresh();
    } catch {
      // Unsent edits in state remain preserved so the user can fix and retry.
      setRowError(
        rowKey,
        'Could not complete this action. Check project access and remove names, mentions, links or credentials from shared text before retrying.',
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const handleCheck = (recipientId: string, proposedFix?: string) =>
    submitForRow(
      recipientId,
      async () => {
        const result =
          proposedFix === undefined
            ? await invokeResolver<StartExposureCheckResponse>('startExposureCheck', {
                recipientId,
              })
            : await invokeResolver<StartExposureCheckResponse>('reassessFix', {
                recipientId,
                proposedFix,
              });
        setActive({ ...result, recipientId });
      },
      'Exposure check requested.',
    );

  const parseTokens = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleRetryProposePair = (recipientId: string) =>
    submitForRow(
      recipientId,
      async () => {
        await invokeResolver('proposeContrastPair', { recipientId });
        setAdaptDraftSaved((prev) => {
          const next = { ...prev };
          delete next[recipientId];
          return next;
        });
      },
      'Prepared draft contrast pair for your team review. Nothing has been shared with the source team yet.',
    );

  const handleRespond = (
    recipientId: string,
    response: CallbackResponse | '',
    note: string,
    hasPolicyConflict: boolean,
  ) => {
    if (readOnlySample) return;
    if (!response) {
      setRowError(recipientId, 'Choose Adopt, Adapt, or Ask before continuing.');
      return;
    }
    if (response === 'adopt' && hasPolicyConflict && !conflictAcknowledged[recipientId]) {
      setRowError(
        recipientId,
        'A policy conflict was detected for this fix. Choose Adapt, reassess a revised fix, or explicitly confirm you want to adopt despite the conflict.',
      );
      return;
    }
    const responseText = note.trim();
    if (!responseText) {
      setRowError(
        recipientId,
        response === 'adapt'
          ? 'Enter a de-identified exception summary before preparing a draft contrast pair.'
          : 'Enter a de-identified summary before confirming and sharing back.',
      );
      return;
    }

    if (response === 'adapt') {
      if (submitting.current) return;
      return (async () => {
        submitting.current = true;
        setBusy(true);
        setRowStatus(recipientId, null);
        setRowError(recipientId, null);
        let savedPrivately = adaptDraftSaved[recipientId] === responseText;
        try {
          if (!savedPrivately) {
            await invokeResolver('respondToCallback', {
              recipientId,
              response: 'adapt',
              responseText,
              shareBack: false,
            });
            savedPrivately = true;
            setAdaptDraftSaved((prev) => ({ ...prev, [recipientId]: responseText }));
          }
          await invokeResolver('proposeContrastPair', { recipientId });
          setAdaptDraftSaved((prev) => {
            const next = { ...prev };
            delete next[recipientId];
            return next;
          });
          setResponseChoice((prev) => ({ ...prev, [recipientId]: '' }));
          setConflictAcknowledged((prev) => ({ ...prev, [recipientId]: false }));
          setRowStatus(
            recipientId,
            'Saved Adapt draft privately for your team and prepared a draft contrast pair. Review and approve below before anything is shared with the source team.',
          );
          await refresh();
        } catch {
          setRowStatus(recipientId, null);
          if (savedPrivately) {
            setRowError(
              recipientId,
              'Adapt draft saved privately for your team, but preparing the contrast pair failed. Retry preparing the contrast pair below — nothing has been shared with the source team.',
            );
            await refresh();
          } else {
            setRowError(
              recipientId,
              'Could not save your Adapt draft. Check project access and remove names, mentions, links or credentials before retrying.',
            );
          }
        } finally {
          submitting.current = false;
          setBusy(false);
        }
      })();
    }

    return submitForRow(
      recipientId,
      async () => {
        await invokeResolver('respondToCallback', {
          recipientId,
          response,
          responseText,
          shareBack: true,
        });
        setResponseChoice((prev) => ({ ...prev, [recipientId]: '' }));
        setConflictAcknowledged((prev) => ({ ...prev, [recipientId]: false }));
      },
      `Approved and shared your ${response} reply with the source team.`,
    );
  };

  const reviewPair = (pairId: string, accept: boolean) =>
    submitForRow(
      `pair:${pairId}`,
      async () => {
        await invokeResolver(accept ? 'acceptContrastPair' : 'disputeContrastPair', { pairId });
        pending.retry();
      },
      accept ? 'Contrast pair accepted into the source challenge.' : 'Contrast pair disputed.',
    );

  const reload = () => {
    void refresh();
    drafts.retry();
    pending.retry();
  };

  return (
    <div>
      <div className="cc-toolbar">
        <div>
          <h2 className="cc-section-title" style={{ marginBottom: 2 }}>
            Team requests (Callbacks) — {projectId}
          </h2>
          <span className="cc-muted">
            Share de-identified lessons separately from proposed fixes so neighboring teams can check
            their own rules before adopting.
          </span>
        </div>
        {!readOnlySample ? (
          <button type="button" className="cc-btn" disabled={busy} onClick={reload}>
            Refresh
          </button>
        ) : (
          <span className="cc-lozenge cc-lozenge-info">Read-only example</span>
        )}
      </div>

      {busy ? <p role="status">Saving...</p> : null}
      {timedOut ? (
        <p role="status">Still working. Refresh to check the latest assessment result.</p>
      ) : null}
      {pending.failed ? (
        <RetryNotice retry={pending.retry}>Could not load shared pairs for review.</RetryNotice>
      ) : null}

      <fieldset className="cc-callback-actions" disabled={busy} aria-label="Team request decisions">
        {/* Pending contrast pairs waiting for source-team review */}
        {pending.data?.map((pair) => {
          const rk = `pair:${pair.id}`;
          return (
            <section key={pair.id} className="cc-panel">
              <div className="cc-toolbar" style={{ marginBottom: 6 }}>
                <h3 className="cc-section-title" style={{ marginBottom: 0 }}>
                  Review shared contrast pair for {pair.targetIssueId}
                </h3>
                <span className="cc-lozenge cc-lozenge-info">Approved reply · Awaiting your review</span>
              </div>
              <p className="cc-muted" style={{ marginTop: 0 }}>
                Accepting adds these de-identified examples to your source challenge without
                exposing the receiving team&apos;s private pages.
              </p>
              <PairExamples pair={pair} />
              {rowErrors[rk] ? (
                <div role="alert" className="cc-banner cc-banner-danger">
                  {rowErrors[rk]}
                </div>
              ) : null}
              {rowStatuses[rk] ? (
                <div role="status" className="cc-banner">
                  {rowStatuses[rk]}
                </div>
              ) : null}
              {readOnlySample ? (
                <p className="cc-muted">
                  Read-only example: accepting or disputing a contrast pair requires project
                  administrator permissions on a connected live project.
                </p>
              ) : (
                <div className="cc-row">
                  <button
                    type="button"
                    className="cc-btn cc-btn-primary"
                    onClick={() => reviewPair(pair.id, true)}
                  >
                    Accept on source work item
                  </button>
                  <button type="button" className="cc-btn" onClick={() => reviewPair(pair.id, false)}>
                    Dispute
                  </button>
                </div>
              )}
            </section>
          );
        })}

        {inbox?.graphFallbackNotice ? (
          <div className="cc-banner cc-banner-warning">{inbox.graphFallbackNotice}</div>
        ) : null}

        {/* Receiving team inbox */}
        <h3 className="cc-section-title">Requests received by {projectId}</h3>
        {failed ? (
          <RetryNotice retry={refresh}>Could not load the inbox.</RetryNotice>
        ) : !inbox ? (
          <p role="status">Loading team requests...</p>
        ) : inbox.callbacks.length === 0 ? (
          <div className="cc-panel">
            <p className="cc-muted">No team requests received for this project yet.</p>
          </div>
        ) : (
          inbox.callbacks.map((cb) => {
            const recId = cb.recipientId;
            if (!recId) return null;
            // Deliberate choice required: start empty ('') when no response is saved yet.
            const response: CallbackResponse | '' = responseChoice[recId] ?? cb.response ?? '';
            const note = responseNote[recId] ?? cb.responseText ?? '';
            const proposedFix = reassessText[recId] ?? cb.proposedFix ?? '';
            const check = cb.exposureCheck;
            const isRunning =
              runningRecipientId === recId ||
              check?.status === 'queued' ||
              check?.status === 'running';
            const hasPolicyConflict = check?.fit?.verdict === 'conflicts';

            return (
              <div key={recId} className="cc-panel">
                <div className="cc-toolbar" style={{ marginBottom: 8 }}>
                  <div className="cc-row">
                    <strong>
                      From {cb.sourceProjectId} · {cb.areaName ?? 'Shared area'}
                    </strong>
                    {cb.faultVectorName ? (
                      <span className="cc-lozenge">{cb.faultVectorName}</span>
                    ) : null}
                    {cb.sharedBackAt ? (
                      <span className="cc-lozenge cc-lozenge-success">
                        Approved reply ({cb.response})
                      </span>
                    ) : (
                      <span className="cc-lozenge">Awaiting your response</span>
                    )}
                    {cb.isDemo ? (
                      <span className="cc-lozenge">
                        {readOnlySample ? 'Read-only example' : 'Demo data'}
                      </span>
                    ) : null}
                  </div>
                  <div className="cc-row">
                    {readOnlySample ? (
                      <span className="cc-muted">
                        Live Confluence exposure assessment requires Gemini API + Confluence access.
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="cc-btn cc-btn-primary"
                          disabled={isRunning}
                          onClick={() => handleCheck(recId)}
                        >
                          {isRunning ? 'Checking sources...' : 'Assess our exposure'}
                        </button>
                        {isRunning ? (
                          <button type="button" className="cc-btn" onClick={() => void refresh()}>
                            Refresh
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>

                {/* Lesson kept visually separate from proposed fix */}
                <div className="cc-banner" style={{ marginBottom: 8 }}>
                  <div>
                    <strong>Lesson:</strong> {cb.lesson}
                  </div>
                  <div style={{ marginTop: 6 }}>
                    <strong>Proposed fix (separate — check fit before adopting):</strong>{' '}
                    {cb.proposedFix ?? <span className="cc-muted">No fix proposed</span>}
                  </div>
                </div>

                {cb.matchInfo ? (
                  <p className="cc-muted" style={{ margin: '0 0 10px' }}>
                    Matched via {cb.matchInfo.method}: {cb.matchInfo.reasons.join('; ')}
                  </p>
                ) : null}

                {/* Row-scoped error & status feedback */}
                {rowErrors[recId] ? (
                  <div role="alert" className="cc-banner cc-banner-danger">
                    {rowErrors[recId]}
                  </div>
                ) : null}
                {rowStatuses[recId] ? (
                  <div role="status" className="cc-banner">
                    {rowStatuses[recId]}
                  </div>
                ) : null}

                {/* Three-question exposure check card */}
                {check ? (
                  <div
                    style={{
                      borderTop: '1px solid var(--ds-border)',
                      paddingTop: 10,
                      marginTop: 10,
                    }}
                  >
                    <div className="cc-toolbar" style={{ marginBottom: 8 }}>
                      <div className="cc-row">
                        <strong>{check.title || 'From cited docs and records'}</strong>
                        {check.isDraft ? (
                          <span className="cc-lozenge cc-lozenge-warning">Draft assessment</span>
                        ) : (
                          <span className="cc-lozenge cc-lozenge-success">Confirmed</span>
                        )}
                        {check.needsRecheck ? (
                          <span className="cc-lozenge cc-lozenge-warning">Needs recheck</span>
                        ) : null}
                      </div>
                      {!readOnlySample &&
                      check.isDraft &&
                      check.status === 'done' &&
                      !isRunning &&
                      !check.needsRecheck &&
                      !check.applies?.hiddenDueToPermissions &&
                      !check.fit?.hiddenDueToPermissions ? (
                        <button
                          type="button"
                          className="cc-btn"
                          onClick={() =>
                            submitForRow(
                              recId,
                              () => invokeResolver('confirmExposureCheck', { checkId: check.id }),
                              'Exposure assessment confirmed.',
                            )
                          }
                        >
                          Confirm assessment
                        </button>
                      ) : null}
                    </div>

                    {check.status === 'done' ? (
                      <ScrollTable label="Exposure assessment">
                        <tbody>
                          <tr>
                            <th style={{ width: '26%' }}>Does the lesson apply here?</th>
                            <td>
                              <span className="cc-lozenge">
                                {check.applies?.verdict ?? 'unknown'}
                              </span>{' '}
                              {check.applies?.explanation}
                              {check.applies?.citations?.map((c, idx) => (
                                <div key={idx} className="cc-quote">
                                  &ldquo;{c.quote}&rdquo; — {c.title ?? c.sourceRef}
                                  {c.version ? ` (v${c.version})` : ''}
                                </div>
                              ))}
                              {check.applies?.openQuestion ? (
                                <div className="cc-muted">
                                  Open question: {check.applies.openQuestion}
                                </div>
                              ) : null}
                            </td>
                          </tr>
                          <tr>
                            <th>Would the proposed fix fit our rules?</th>
                            <td>
                              <span
                                className={
                                  check.fit?.verdict === 'conflicts'
                                    ? 'cc-lozenge cc-lozenge-danger'
                                    : check.fit?.verdict === 'fits'
                                      ? 'cc-lozenge cc-lozenge-success'
                                      : 'cc-lozenge'
                                }
                              >
                                {check.fit?.verdict ?? 'unknown'}
                              </span>{' '}
                              {check.fit?.explanation ?? 'No fix proposed'}
                              {check.fit?.citations?.map((c, idx) => (
                                <div key={idx} className="cc-quote">
                                  &ldquo;{c.quote}&rdquo; — {c.title ?? c.sourceRef}
                                  {c.version ? ` (v${c.version})` : ''}
                                </div>
                              ))}
                              {check.fit?.openQuestion ? (
                                <div className="cc-muted">
                                  Open question: {check.fit.openQuestion}
                                </div>
                              ) : null}
                            </td>
                          </tr>
                          <tr>
                            <th>What protection is recorded?</th>
                            <td>
                              {check.protection?.summary ??
                                'No matching safeguard found in the records checked.'}
                            </td>
                          </tr>
                        </tbody>
                      </ScrollTable>
                    ) : (
                      <p role="status" className="cc-muted">
                        {check.status === 'failed'
                          ? 'Assessment failed. Select Assess our exposure to try again.'
                          : 'Checking sources...'}
                      </p>
                    )}

                    {/* Reassess fix inline control */}
                    {readOnlySample ? (
                      <p className="cc-muted" style={{ marginBottom: 10 }}>
                        Read-only example: reassessing a reworded fix against live Confluence pages
                        requires a connected site with Gemini API enabled.
                      </p>
                    ) : (
                      <div className="cc-row" style={{ marginBottom: 10 }}>
                        <input
                          type="text"
                          className="cc-input"
                          maxLength={600}
                          aria-label="Reword proposed fix to reassess fit"
                          placeholder="Reword proposed fix (e.g. one effect per distinct capture operation)"
                          value={proposedFix}
                          onChange={(e) =>
                            setReassessText({ ...reassessText, [recId]: e.target.value })
                          }
                        />
                        <button
                          type="button"
                          className="cc-btn"
                          disabled={isRunning || !proposedFix.trim()}
                          onClick={() => handleCheck(recId, proposedFix.trim())}
                        >
                          Reassess fix
                        </button>
                      </div>
                    )}

                    {check.gaps.length > 0 ? (
                      <div className="cc-muted" style={{ marginBottom: 8 }}>
                        Gaps noted: {check.gaps.join(' · ')}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Deliberate Adopt / Adapt / Ask response workflow */}
                <div
                  style={{
                    borderTop: '1px solid var(--ds-border)',
                    paddingTop: 10,
                    marginTop: 10,
                  }}
                >
                  {readOnlySample ? (
                    <p className="cc-muted" style={{ marginBottom: 6 }}>
                      Read-only example: sharing responses back to {cb.sourceProjectId} requires a
                      connected live project and explicit team approval.
                    </p>
                  ) : (
                    <div className="cc-draft-fields" style={{ marginBottom: 10 }}>
                      <div className="cc-row">
                        <label htmlFor={`resp-${recId}`} className="cc-muted">
                          Your team&apos;s decision:
                        </label>
                        <select
                          id={`resp-${recId}`}
                          className="cc-select"
                          value={response}
                          onChange={(e) => {
                            const nextVal = e.target.value as CallbackResponse | '';
                            setResponseChoice({ ...responseChoice, [recId]: nextVal });
                            setConflictAcknowledged((prev) => ({ ...prev, [recId]: false }));
                            setRowError(recId, null);
                          }}
                        >
                          <option value="">Choose response…</option>
                          <option value="adopt">{RESPONSE_HELP.adopt.label}</option>
                          <option value="adapt">{RESPONSE_HELP.adapt.label}</option>
                          <option value="ask">{RESPONSE_HELP.ask.label}</option>
                        </select>
                      </div>

                      {response ? (
                        <p className="cc-muted" style={{ margin: 0 }}>
                          {RESPONSE_HELP[response].description}
                        </p>
                      ) : (
                        <p className="cc-muted" style={{ margin: 0 }}>
                          Choose <strong>Adopt</strong> (use lesson and fix),{' '}
                          <strong>Adapt</strong> (keep the lesson while protecting your valid
                          exception), or <strong>Ask</strong> (send a question back).
                        </p>
                      )}

                      {hasPolicyConflict && response === 'adopt' ? (
                        <div className="cc-banner cc-banner-danger" style={{ margin: '4px 0' }}>
                          <strong>Policy conflict detected:</strong> Your assessment found that the
                          proposed fix conflicts with a cited rule in {projectId}. Consider choosing{' '}
                          <strong>Adapt</strong> or reassessing a reworded fix above.
                          <div style={{ marginTop: 6 }}>
                            <label className="cc-checkbox-row">
                              <input
                                type="checkbox"
                                checked={Boolean(conflictAcknowledged[recId])}
                                onChange={(e) =>
                                  setConflictAcknowledged({
                                    ...conflictAcknowledged,
                                    [recId]: e.target.checked,
                                  })
                                }
                              />
                              <span>
                                I reviewed the cited policy conflict and still intend to adopt as
                                written
                              </span>
                            </label>
                          </div>
                        </div>
                      ) : null}

                      {response === 'adapt' ? (
                        <div className="cc-banner" style={{ margin: '4px 0' }}>
                          <strong>What Adapt prepares (valid vs. invalid cases):</strong>{' '}
                          {cb.contrastPair ? (
                            <PairExamples pair={cb.contrastPair} />
                          ) : (
                            <span>
                              Describe the bad case to block and the valid case your team must keep
                              below. Close Call will prepare a draft de-identified contrast pair for
                              your review before anything is sent to {cb.sourceProjectId}.
                            </span>
                          )}
                        </div>
                      ) : null}

                      <label htmlFor={`note-${recId}`}>
                        {response === 'adapt'
                          ? 'Describe the valid exception to preserve (de-identified)'
                          : response === 'ask'
                            ? 'Question for the source team (de-identified)'
                            : 'De-identified reply for the source team'}
                      </label>
                      <input
                        id={`note-${recId}`}
                        type="text"
                        className="cc-input"
                        aria-label="Message to share with the source team"
                        maxLength={1000}
                        placeholder={
                          response === 'adapt'
                            ? 'e.g. Allow distinct authorized captures per shipment; deduplicate per operation'
                            : response === 'ask'
                              ? 'e.g. Does this constraint apply to multi-shipment orders?'
                              : 'Reply without names, links or private details'
                        }
                        value={note}
                        onChange={(e) =>
                          setResponseNote({ ...responseNote, [recId]: e.target.value })
                        }
                      />

                      <div className="cc-banner" style={{ margin: '4px 0' }}>
                        {response === 'adapt' ? (
                          <>
                            <strong>Saved privately in {projectId} first:</strong>{' '}
                            <span>
                              Nothing is sent to <strong>{cb.sourceProjectId}</strong> yet. You will
                              review the exact outgoing examples, rationale, and optional Adapt note
                              before approving. Your private Confluence pages and citations stay in{' '}
                              {projectId}.
                            </span>
                          </>
                        ) : (
                          <>
                            <strong>De-identified preview &amp; audience:</strong>{' '}
                            <span>
                              Visible to <strong>{cb.sourceProjectId}</strong> only. Your private
                              Confluence pages and citations stay in {projectId}.
                            </span>
                          </>
                        )}
                        {note.trim() ? (
                          <div className="cc-muted" style={{ marginTop: 4 }}>
                            Preview ({response || 'no decision yet'}): &ldquo;{note.trim()}&rdquo;
                          </div>
                        ) : null}
                      </div>

                      <div className="cc-row">
                        <button
                          type="button"
                          className="cc-btn cc-btn-primary"
                          disabled={
                            busy ||
                            !response ||
                            !note.trim() ||
                            (response === 'adopt' &&
                              hasPolicyConflict &&
                              !conflictAcknowledged[recId])
                          }
                          onClick={() =>
                            handleRespond(recId, response, note, hasPolicyConflict)
                          }
                        >
                          {response === 'adapt'
                            ? 'Save Adapt & prepare contrast pair'
                            : 'Confirm & share back'}
                        </button>
                        {!cb.contrastPair &&
                        (Boolean(adaptDraftSaved[recId]) ||
                          (cb.response === 'adapt' && !cb.sharedBackAt)) ? (
                          <button
                            type="button"
                            className="cc-btn"
                            disabled={busy}
                            onClick={() => handleRetryProposePair(recId)}
                          >
                            Retry preparing contrast pair
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {/* Contrast pair lifecycle */}
                  {cb.contrastPair ? (
                    <div className="cc-banner">
                      <div className="cc-row" style={{ marginBottom: 6 }}>
                        <strong>Adapt contrast pair</strong>
                        <span
                          className={
                            cb.contrastPair.status === 'disputed'
                              ? 'cc-lozenge cc-lozenge-danger'
                              : cb.contrastPair.status === 'source_accepted'
                                ? 'cc-lozenge cc-lozenge-success'
                                : 'cc-lozenge'
                          }
                        >
                          {pairStatusLabel(cb.contrastPair.status)}
                        </span>
                        {cb.contrastPair.isTemplate ? (
                          <span className="cc-lozenge cc-lozenge-warning">Editable template</span>
                        ) : null}
                      </div>
                      {!readOnlySample && cb.contrastPair.status === 'proposed'
                        ? (() => {
                            const pair = cb.contrastPair!;
                            const ex0 = pair.examples[0]!;
                            const ex1 = pair.examples[1]!;
                            const adaptNoteText =
                              cb.response === 'adapt' ? (cb.responseText ?? adaptDraftSaved[recId] ?? '') : '';
                            const normalizeNote = (value: string) => value.trim().replace(/\s+/g, ' ');
                            const initialRationale =
                              pair.rationaleShared &&
                              (!adaptNoteText ||
                                normalizeNote(pair.rationaleShared) !== normalizeNote(adaptNoteText))
                                ? pair.rationaleShared
                                : '';
                            const draft = pairDraftEdits[pair.id] ?? {
                              rationale: initialRationale,
                              ex0Label: ex0.label,
                              ex0Seq: ex0.sequence.join(', '),
                              ex0Exp: ex0.expected.join(', '),
                              ex1Label: ex1.label,
                              ex1Seq: ex1.sequence.join(', '),
                              ex1Exp: ex1.expected.join(', '),
                              shareAdaptNote: false,
                            };
                            const updateDraft = (patch: Partial<typeof draft>) =>
                              setPairDraftEdits((prev) => ({
                                ...prev,
                                [pair.id]: { ...draft, ...patch },
                              }));
                            const outgoingExamples: ContrastPair['examples'] = [
                              {
                                label: draft.ex0Label.trim() || ex0.label,
                                sequence: parseTokens(draft.ex0Seq),
                                expected: parseTokens(draft.ex0Exp),
                              },
                              {
                                label: draft.ex1Label.trim() || ex1.label,
                                sequence: parseTokens(draft.ex1Seq),
                                expected: parseTokens(draft.ex1Exp),
                              },
                            ];
                            const rationaleDuplicatesPrivateNote = Boolean(
                              !draft.shareAdaptNote &&
                                adaptNoteText &&
                                draft.rationale.trim() &&
                                normalizeNote(draft.rationale) === normalizeNote(adaptNoteText),
                            );
                            return (
                              <>
                                {pair.isTemplate ? (
                                  <p className="cc-muted" style={{ margin: '0 0 8px' }}>
                                    Model generation was unavailable, so Close Call loaded a neutral
                                    editable template instead of guessing another team&apos;s cases.
                                    Edit the bad case, valid exception, and rationale below before
                                    approving.
                                  </p>
                                ) : null}
                                <div className="cc-draft-fields" style={{ marginBottom: 8 }}>
                                  <label htmlFor={`cp-ex0-label-${pair.id}`}>
                                    Bad case to block (label)
                                  </label>
                                  <input
                                    id={`cp-ex0-label-${pair.id}`}
                                    type="text"
                                    className="cc-input"
                                    value={draft.ex0Label}
                                    onChange={(e) => updateDraft({ ex0Label: e.target.value })}
                                  />
                                  <div className="cc-row">
                                    <input
                                      type="text"
                                      className="cc-input"
                                      aria-label="Bad case sequence tokens"
                                      value={draft.ex0Seq}
                                      onChange={(e) => updateDraft({ ex0Seq: e.target.value })}
                                    />
                                    <span>→</span>
                                    <input
                                      type="text"
                                      className="cc-input"
                                      aria-label="Bad case expected tokens"
                                      value={draft.ex0Exp}
                                      onChange={(e) => updateDraft({ ex0Exp: e.target.value })}
                                    />
                                  </div>
                                  <label htmlFor={`cp-ex1-label-${pair.id}`}>
                                    Valid exception to preserve (label)
                                  </label>
                                  <input
                                    id={`cp-ex1-label-${pair.id}`}
                                    type="text"
                                    className="cc-input"
                                    value={draft.ex1Label}
                                    onChange={(e) => updateDraft({ ex1Label: e.target.value })}
                                  />
                                  <div className="cc-row">
                                    <input
                                      type="text"
                                      className="cc-input"
                                      aria-label="Valid case sequence tokens"
                                      value={draft.ex1Seq}
                                      onChange={(e) => updateDraft({ ex1Seq: e.target.value })}
                                    />
                                    <span>→</span>
                                    <input
                                      type="text"
                                      className="cc-input"
                                      aria-label="Valid case expected tokens"
                                      value={draft.ex1Exp}
                                      onChange={(e) => updateDraft({ ex1Exp: e.target.value })}
                                    />
                                  </div>
                                  <label htmlFor={`cp-rationale-${pair.id}`}>
                                    De-identified rationale to share with {cb.sourceProjectId}{' '}
                                    (required — separate from your private Adapt note)
                                  </label>
                                  <input
                                    id={`cp-rationale-${pair.id}`}
                                    type="text"
                                    className="cc-input"
                                    maxLength={1000}
                                    placeholder="Explain which failure to block and which valid exception to keep without private team details"
                                    value={draft.rationale}
                                    onChange={(e) => updateDraft({ rationale: e.target.value })}
                                  />
                                  {rationaleDuplicatesPrivateNote ? (
                                    <p className="cc-error" role="alert" style={{ margin: '4px 0' }}>
                                      This rationale matches your private Adapt note while note
                                      sharing is unchecked. Write a separate de-identified rationale
                                      or check &ldquo;Also share our Adapt summary note&rdquo;
                                      below.
                                    </p>
                                  ) : null}
                                  {adaptNoteText && !cb.sharedBackAt ? (
                                    <label className="cc-checkbox-row">
                                      <input
                                        type="checkbox"
                                        checked={draft.shareAdaptNote}
                                        onChange={(e) =>
                                          updateDraft({ shareAdaptNote: e.target.checked })
                                        }
                                      />
                                      <span>
                                        Also share our Adapt summary note with {cb.sourceProjectId}:{' '}
                                        &ldquo;{adaptNoteText}&rdquo;
                                      </span>
                                    </label>
                                  ) : null}
                                </div>
                                <div className="cc-panel" style={{ marginBottom: 8 }}>
                                  <strong>Exact outgoing preview for {cb.sourceProjectId}:</strong>
                                  <PairExamples
                                    pair={{
                                      ...pair,
                                      examples: outgoingExamples,
                                      rationaleShared: draft.rationale.trim() || null,
                                    }}
                                  />
                                  {!draft.rationale.trim() ? (
                                    <p className="cc-muted" style={{ margin: '4px 0' }}>
                                      Write a shareable de-identified rationale above before
                                      approving.
                                    </p>
                                  ) : null}
                                  {draft.shareAdaptNote && adaptNoteText ? (
                                    <p style={{ margin: '4px 0' }}>
                                      <strong>Included Adapt summary note:</strong> &ldquo;
                                      {adaptNoteText}&rdquo;
                                    </p>
                                  ) : null}
                                  <p className="cc-muted" style={{ margin: 0 }}>
                                    Approval shares:{' '}
                                    <strong>
                                      {draft.shareAdaptNote && adaptNoteText
                                        ? 'these de-identified examples, rationale, and your Adapt summary note'
                                        : 'these de-identified examples and rationale only (your Adapt note stays private in ' +
                                          projectId +
                                          ')'}
                                    </strong>
                                    . Private Confluence pages and citations are never shared.
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  className="cc-btn cc-btn-primary"
                                  disabled={
                                    busy ||
                                    !draft.rationale.trim() ||
                                    rationaleDuplicatesPrivateNote
                                  }
                                  onClick={() =>
                                    submitForRow(
                                      recId,
                                      () =>
                                        invokeResolver('approveContrastPair', {
                                          pairId: pair.id,
                                          rationaleShared: draft.rationale.trim(),
                                          examples: outgoingExamples,
                                          shareAdaptNote: draft.shareAdaptNote,
                                        }),
                                      draft.shareAdaptNote && adaptNoteText
                                        ? `Approved and shared the de-identified contrast pair and Adapt summary note with ${cb.sourceProjectId}.`
                                        : `Approved and shared the de-identified contrast pair with ${cb.sourceProjectId} (Adapt summary note kept private in ${projectId}).`,
                                    )
                                  }
                                >
                                  Approve de-identified pair
                                </button>
                              </>
                            );
                          })()
                        : (
                          <>
                            <PairExamples pair={cb.contrastPair} />
                            {cb.contrastPair.status === 'receiver_approved' ? (
                              <p style={{ margin: 0 }}>
                                Waiting for {cb.sourceProjectId} to review this pair in Team
                                requests.
                              </p>
                            ) : null}
                          </>
                        )}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })
        )}

        {/* Source-side drafts awaiting lead approval — send button placed AFTER editable fields, preview, and audience */}
        {drafts.failed ? (
          <RetryNotice retry={drafts.retry}>Could not load outgoing team requests.</RetryNotice>
        ) : null}
        {drafts.data?.length ? (
          <div style={{ marginTop: 20 }}>
            <h3 className="cc-section-title">Outgoing requests from {projectId}</h3>
            {drafts.data.map((d) => {
              const dk = `draft:${d.id}`;
              const currentLesson = editedLesson[d.id] ?? d.lesson;
              const currentFix = editedFix[d.id] ?? d.proposedFix ?? '';
              return (
                <div key={d.id} className="cc-panel">
                  <div className="cc-toolbar" style={{ marginBottom: 6 }}>
                    <div className="cc-row">
                      <span
                        className={
                          d.status === 'sent'
                            ? 'cc-lozenge cc-lozenge-success'
                            : 'cc-lozenge cc-lozenge-warning'
                        }
                      >
                        {d.status === 'draft'
                          ? 'Saved draft (not sent)'
                          : d.status === 'sent'
                            ? 'Sent to linked teams'
                            : d.status}
                      </span>
                      {d.isDemo ? (
                        <span className="cc-lozenge">
                          {readOnlySample ? 'Read-only example' : 'Demo data'}
                        </span>
                      ) : null}
                      <strong>{d.areaName ?? 'Shared area'}</strong>
                    </div>
                  </div>

                  {rowErrors[dk] ? (
                    <div role="alert" className="cc-banner cc-banner-danger">
                      {rowErrors[dk]}
                    </div>
                  ) : null}
                  {rowStatuses[dk] ? (
                    <div role="status" className="cc-banner">
                      {rowStatuses[dk]}
                    </div>
                  ) : null}

                  {d.status === 'draft' ? (
                    <div className="cc-draft-fields">
                      <p className="cc-muted" style={{ margin: 0 }}>
                        A project administrator can approve and send this de-identified lesson.
                        Remove names, links, and private details before sending.
                      </p>
                      <label htmlFor={'lesson-' + d.id}>Lesson to share</label>
                      <textarea
                        className="cc-input"
                        id={'lesson-' + d.id}
                        rows={2}
                        maxLength={600}
                        disabled={readOnlySample}
                        value={currentLesson}
                        onChange={(event) =>
                          setEditedLesson({ ...editedLesson, [d.id]: event.target.value })
                        }
                      />
                      <label htmlFor={'fix-' + d.id}>Proposed fix (optional — sent separately)</label>
                      <textarea
                        className="cc-input"
                        id={'fix-' + d.id}
                        rows={2}
                        maxLength={600}
                        disabled={readOnlySample}
                        value={currentFix}
                        onChange={(event) =>
                          setEditedFix({ ...editedFix, [d.id]: event.target.value })
                        }
                      />

                      {/* De-identified preview & permitted audience BEFORE final send */}
                      <div className="cc-banner" style={{ margin: '4px 0' }}>
                        <strong>De-identified preview:</strong>
                        <div>
                          <strong>Lesson:</strong> {currentLesson.trim() || '(empty)'}
                        </div>
                        <div>
                          <strong>Proposed fix:</strong> {currentFix.trim() || 'No fix proposed'}
                        </div>
                        <div className="cc-muted" style={{ marginTop: 4 }}>
                          <strong>Permitted audience:</strong> Teams matched to this area with Jira
                          project access. Raw comments, personal names, and source citations are
                          never sent.
                        </div>
                      </div>

                      {!readOnlySample ? (
                        <div className="cc-row">
                          <button
                            type="button"
                            className="cc-btn cc-btn-primary"
                            disabled={!currentLesson.trim()}
                            onClick={() =>
                              submitForRow(
                                dk,
                                async () => {
                                  await invokeResolver('approveCallback', {
                                    callbackId: d.id,
                                    lesson: currentLesson.trim(),
                                    proposedFix: currentFix.trim() || null,
                                  });
                                  drafts.retry();
                                },
                                'Request approved and sent to matched teams.',
                              )
                            }
                          >
                            Approve &amp; send
                          </button>
                        </div>
                      ) : (
                        <p className="cc-muted">
                          Read-only example: sending team requests is disabled.
                        </p>
                      )}
                    </div>
                  ) : (
                    <>
                      <p>
                        <strong>Lesson:</strong> {d.lesson}
                      </p>
                      <p className="cc-muted">
                        Proposed fix (separate) · {d.proposedFix ?? 'No fix proposed'}
                      </p>
                      {d.sharedResponses?.map((reply, index) => (
                        <div key={reply.sharedAt + index} className="cc-banner">
                          <strong>
                            Approved team reply · {reply.response} · {reply.sharedAt.slice(0, 10)}
                          </strong>
                          <p>{reply.text}</p>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </fieldset>
    </div>
  );
}
