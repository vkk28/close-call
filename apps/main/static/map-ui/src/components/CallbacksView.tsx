import React, { useCallback, useRef, useState } from 'react';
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

function PairExamples({ pair }: { pair: SharedPair }) {
  return (
    <>
      {pair.examples.map((ex, i) => (
        <p key={i}>
          {ex.label} · <code>{ex.sequence.join(', ')}</code> → <code>{ex.expected.join(', ')}</code>
        </p>
      ))}
      {pair.rationaleShared ? <p>{pair.rationaleShared}</p> : null}
    </>
  );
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [reassessText, setReassessText] = useState<Record<string, string>>({});
  const [responseChoice, setResponseChoice] = useState<Record<string, CallbackResponse>>({});
  const [editedLesson, setEditedLesson] = useState<Record<string, string>>({});
  const [editedFix, setEditedFix] = useState<Record<string, string>>({});
  const [responseNote, setResponseNote] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const submit = async (action: () => Promise<void>, message: string) => {
    if (readOnlySample || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setStatusMessage(null);
    setError(null);
    try {
      await action();
      setStatusMessage(message);
      await refresh();
    } catch {
      setError(
        'Could not complete this action. Check project access and remove names, mentions, links or credentials from shared text. Refresh before retrying.',
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const handleCheck = (recipientId: string, proposedFix?: string) =>
    submit(async () => {
      const result =
        proposedFix === undefined
          ? await invokeResolver<StartExposureCheckResponse>('startExposureCheck', { recipientId })
          : await invokeResolver<StartExposureCheckResponse>('reassessFix', {
              recipientId,
              proposedFix,
            });
      setActive({ ...result, recipientId });
    }, 'Exposure check requested.');

  const handleRespond = (recipientId: string, response: CallbackResponse, note: string) => {
    const responseText = note.trim();
    if (!responseText) {
      setError('Enter response text to confirm before sharing back.');
      return;
    }
    return submit(
      async () => {
        await invokeResolver('respondToCallback', {
          recipientId,
          response,
          responseText,
          shareBack: true,
        });
        if (response === 'adapt') {
          try {
            await invokeResolver('proposeContrastPair', { recipientId });
          } catch {
            setError(
              'Response saved, but the pair could not be prepared. Refresh before retrying.',
            );
          }
        }
      },
      'Shared your ' + response + ' response.',
    );
  };

  const reviewPair = (pairId: string, accept: boolean) =>
    submit(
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
        <h2 className="cc-section-title">Callbacks for {projectId}</h2>
        {!readOnlySample ? (
          <button type="button" className="cc-btn" disabled={busy} onClick={reload}>
            Refresh callbacks
          </button>
        ) : (
          <span className="cc-lozenge cc-lozenge-info">Read-only sample</span>
        )}
      </div>
      {error ? (
        <div role="alert" className="cc-banner cc-banner-danger">
          {error}
        </div>
      ) : null}
      {busy ? <p role="status">Saving...</p> : null}
      {statusMessage ? (
        <div role="status" className="cc-banner">
          {statusMessage}
        </div>
      ) : null}
      {timedOut ? (
        <p role="status">Still working. Refresh callbacks to check the latest result.</p>
      ) : null}
      {pending.failed ? (
        <RetryNotice retry={pending.retry}>Could not load shared pairs for review.</RetryNotice>
      ) : null}
      <fieldset className="cc-callback-actions" disabled={busy} aria-label="Callback decisions">
        {pending.data?.map((pair) => (
          <section key={pair.id} className="cc-panel">
            <h3 className="cc-section-title">
              Review shared contrast pair for {pair.targetIssueId}
            </h3>
            <p>Accepting updates your source challenge. Review the shared examples first.</p>
            <PairExamples pair={pair} />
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
        ))}
        {inbox?.graphFallbackNotice ? (
          <div className="cc-banner cc-banner-warning">{inbox.graphFallbackNotice}</div>
        ) : null}

        {/* Receiving team inbox */}
        <h3 className="cc-section-title">Callbacks received by {projectId}</h3>
        {failed ? (
          <RetryNotice retry={refresh}>Could not load the inbox.</RetryNotice>
        ) : !inbox ? (
          <p role="status">Loading callbacks...</p>
        ) : inbox.callbacks.length === 0 ? (
          <div className="cc-panel">
            <p className="cc-muted">No callbacks received for this project yet.</p>
          </div>
        ) : (
          inbox.callbacks.map((cb) => {
            const recId = cb.recipientId;
            if (!recId) return null;
            const response = responseChoice[recId] ?? cb.response ?? 'adopt';
            const note = responseNote[recId] ?? cb.responseText ?? '';
            const proposedFix = reassessText[recId] ?? cb.proposedFix ?? '';
            const check = cb.exposureCheck;
            const isRunning =
              runningRecipientId === recId ||
              check?.status === 'queued' ||
              check?.status === 'running';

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
                    {cb.isDemo ? (
                      <span className="cc-lozenge">
                        {readOnlySample ? 'Read-only sample' : 'Demo data'}
                      </span>
                    ) : null}
                  </div>
                  <div className="cc-row">
                    {readOnlySample ? (
                      <span className="cc-muted">
                        Live Confluence exposure assessment requires Forge LLM + Confluence access.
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

                <p style={{ margin: '4px 0' }}>
                  <strong>Lesson:</strong> {cb.lesson}
                </p>
                <p style={{ margin: '4px 0 8px' }}>
                  <strong>Proposed fix (separate):</strong>{' '}
                  {cb.proposedFix ?? <span className="cc-muted">No fix proposed</span>}
                </p>

                {cb.matchInfo ? (
                  <p className="cc-muted" style={{ margin: '0 0 10px' }}>
                    Matched via {cb.matchInfo.method}: {cb.matchInfo.reasons.join('; ')}
                  </p>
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
                            submit(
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
                            <th style={{ width: '24%' }}>Does the lesson apply here?</th>
                            <td>
                              <span className="cc-lozenge">
                                {check.applies?.verdict ?? 'unknown'}
                              </span>{' '}
                              {check.applies?.explanation}
                              {check.applies?.citations.map((c, idx) => (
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
                              {check.fit?.citations.map((c, idx) => (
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
                        requires a connected site with Forge LLM enabled.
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

                {/* Adopt / Adapt / Ask response */}
                <div
                  style={{
                    borderTop: '1px solid var(--ds-border)',
                    paddingTop: 10,
                    marginTop: 10,
                  }}
                >
                  {readOnlySample ? (
                    <p className="cc-muted" style={{ marginBottom: 6 }}>
                      Read-only example: sharing team responses back to another team requires a
                      connected live project and explicit approval.
                    </p>
                  ) : (
                    <div className="cc-row" style={{ marginBottom: 6 }}>
                      <label htmlFor={`resp-${recId}`} className="cc-muted">
                        Response:
                      </label>
                      <select
                        id={`resp-${recId}`}
                        className="cc-select"
                        value={response}
                        onChange={(e) =>
                          setResponseChoice({
                            ...responseChoice,
                            [recId]: e.target.value as 'adopt' | 'adapt' | 'ask',
                          })
                        }
                      >
                        <option value="adopt">Adopt (lesson and fix)</option>
                        <option value="adapt">Adapt (propose contrast pair)</option>
                        <option value="ask">Ask (send open question back)</option>
                      </select>
                      <input
                        type="text"
                        className="cc-input"
                        aria-label="Message to share with the source team"
                        maxLength={1000}
                        placeholder="Reply without names, links or private details"
                        value={note}
                        onChange={(e) =>
                          setResponseNote({ ...responseNote, [recId]: e.target.value })
                        }
                      />
                      <button
                        type="button"
                        className="cc-btn"
                        onClick={() => handleRespond(recId, response, note)}
                      >
                        Confirm & share back
                      </button>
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
                          {cb.contrastPair.status}
                        </span>
                      </div>
                      <PairExamples pair={cb.contrastPair} />
                      {!readOnlySample && cb.contrastPair.status === 'proposed' ? (
                        <button
                          type="button"
                          className="cc-btn cc-btn-primary"
                          onClick={() =>
                            submit(
                              () =>
                                invokeResolver('approveContrastPair', {
                                  pairId: cb.contrastPair!.id,
                                  rationaleShared: cb.contrastPair!.rationaleShared ?? '',
                                }),
                              'Shared the de-identified pair for source review.',
                            )
                          }
                        >
                          Approve de-identified pair
                        </button>
                      ) : cb.contrastPair.status === 'receiver_approved' ? (
                        <p>Waiting for {cb.sourceProjectId} to review this pair in Callbacks.</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })
        )}

        {/* Source-side drafts awaiting lead approval */}
        {drafts.failed ? (
          <RetryNotice retry={drafts.retry}>Could not load outgoing callbacks.</RetryNotice>
        ) : null}
        {drafts.data?.length ? (
          <div style={{ marginTop: 20 }}>
            <h3 className="cc-section-title">Outgoing callbacks from {projectId}</h3>
            {drafts.data.map((d) => (
              <div key={d.id} className="cc-panel">
                <div className="cc-toolbar" style={{ marginBottom: 4 }}>
                  <div className="cc-row">
                    <span className="cc-lozenge">{d.status}</span>
                    {d.isDemo ? <span className="cc-lozenge">Demo data</span> : null}
                    <strong>{d.areaName ?? 'Shared area'}</strong>
                  </div>
                  {!readOnlySample && d.status === 'draft' ? (
                    <button
                      type="button"
                      className="cc-btn cc-btn-primary"
                      disabled={!(editedLesson[d.id] ?? d.lesson).trim()}
                      onClick={() =>
                        submit(async () => {
                          await invokeResolver('approveCallback', {
                            callbackId: d.id,
                            lesson: (editedLesson[d.id] ?? d.lesson).trim(),
                            proposedFix: (editedFix[d.id] ?? d.proposedFix ?? '').trim() || null,
                          });
                          drafts.retry();
                        }, 'Callback approved and sent.')
                      }
                    >
                      Approve & send
                    </button>
                  ) : null}
                </div>
                {d.status === 'draft' ? (
                  <div className="cc-draft-fields">
                    <p className="cc-muted">
                      A project administrator can send this lesson. Remove names, links and private
                      details before approval.
                    </p>
                    <label htmlFor={'lesson-' + d.id}>Lesson to share</label>
                    <textarea
                      className="cc-input"
                      id={'lesson-' + d.id}
                      rows={2}
                      maxLength={600}
                      value={editedLesson[d.id] ?? d.lesson}
                      onChange={(event) =>
                        setEditedLesson({ ...editedLesson, [d.id]: event.target.value })
                      }
                    />
                    <label htmlFor={'fix-' + d.id}>Proposed fix (optional)</label>
                    <textarea
                      className="cc-input"
                      id={'fix-' + d.id}
                      rows={2}
                      maxLength={600}
                      value={editedFix[d.id] ?? d.proposedFix ?? ''}
                      onChange={(event) =>
                        setEditedFix({ ...editedFix, [d.id]: event.target.value })
                      }
                    />
                  </div>
                ) : (
                  <>
                    <p>
                      <strong>Lesson</strong> {d.lesson}
                    </p>
                    <p className="cc-muted">Proposed fix · {d.proposedFix ?? 'No fix proposed'}</p>
                    {d.sharedResponses?.map((reply, index) => (
                      <div key={reply.sharedAt + index} className="cc-banner">
                        <strong>
                          Team response · {reply.response} · {reply.sharedAt.slice(0, 10)}
                        </strong>
                        <p>{reply.text}</p>
                      </div>
                    ))}
                  </>
                )}
              </div>
            ))}
          </div>
        ) : null}
      </fieldset>
    </div>
  );
}
