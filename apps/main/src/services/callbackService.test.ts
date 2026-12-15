import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExposureCheckResponseSchema, RespondToCallbackInputSchema } from '@close-call/contracts';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createCallbackService } from './callbackService';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import { GRAPH_FALLBACK_NOTICE, type GraphTransport } from '../platform/graph';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import type { JobManager } from '../platform/jobs';
import type { ProductApiClient } from '../platform/jiraClient';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

describe('M3 Teamwork Graph fallback, exposure checks, reassess fix, page recheck, and Adapt disputes', () => {
  it('handles graph missing-scope fallback, Refunds conflict, reassess-fix, hidden-source redaction, page edit recheck, and Adapt dispute vs accept', async () => {
    handle = await createTestDb();
    const { db } = handle;

    // Seed areas & close call + hole in Billing, matching area in Refunds
    await db.execute(
      `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
       VALUES ('01AREA_BILL_PAY00000000001', 'BILL', 'payment-client', NULL, '["src/payment-client/"]', 'acc_admin', '2026-12-01 00:00:00.000'),
              ('01AREA_REF_PAY000000000001', 'REF', 'payment-client', NULL, '["src/refunds/"]', 'acc_admin', '2026-12-01 00:00:00.000')`,
    );
    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
        occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES ('01CC_BILL_LIVE000000000001', 'BILL', '10101', '01AREA_BILL_PAY00000000001', ?,
               'Duplicate charge on renewal retry', 'money', ?, '[]', 'confirmed', NULL, 'explicit',
               1, 1, 0.9, NULL, '2026-12-10 00:00:00.000', '2026-12-10 00:01:00.000',
               '2026-12-10 00:00:00.000', '2026-12-10 00:01:00.000', 0)`,
      [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!],
    );
    await db.execute(
      `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, created_at, is_demo)
       VALUES ('01HOLE_BILL_TEST0000000001', '01CC_BILL_LIVE000000000001', ?, '01AREA_BILL_PAY00000000001', ?, 'test_work_item', 'BILL-312', '2026-12-10 00:02:00.000', 0)`,
      [DEFAULT_LAYER_IDS['tests']!, DEFAULT_FV_IDS['retry_idempotency']!],
    );

    // Mock Graph transport returning HTTP 200 with EMPTY edges (simulating missing scope!)
    const emptyGraphTransport: GraphTransport = {
      execute: async () => ({
        status: 200,
        body: {
          data: {
            jiraWorkItemDevelopmentArtifacts: { edges: [], pageInfo: { hasNextPage: false } },
          },
        },
      }),
    };

    const enqueuedBodies: Array<Record<string, unknown>> = [];
    const jobs: JobManager = {
      enqueue: async (_q, body) => {
        enqueuedBodies.push(body);
      },
      createJob: async () => ({ jobId: '01JOB1', channel: 'cc-job-01JOB1', realtimeToken: 'tok' }),
      updateJob: async () => undefined,
    };

    let llmMode: 'conflict' | 'fits_after_reword' = 'conflict';
    const mockLlm: LlmRunner = {
      callJson: async ({ messages }) => {
        const userMsg = String(messages[1]?.content ?? '');
        if (userMsg.includes('Receiving team conflict')) {
          return {
            ok: true,
            budgetExhausted: false,
            model: 'claude-sonnet-4-6',
            inputTokens: 100,
            outputTokens: 80,
            data: {
              examples: [
                {
                  label: 'Retry A -> A',
                  sequence: ['A', 'A'],
                  expected: ['A'],
                  sourceRule: 'source_lesson',
                },
                {
                  label: 'Split B -> A,B',
                  sequence: ['A', 'B'],
                  expected: ['A', 'B'],
                  sourceRule: 'receiver_rule',
                },
              ],
              sharedAttributes: { order: 'same' },
              varyingAttribute: 'secondOp',
              rationaleShared: 'Split shipments require a separate capture per shipment.',
            } as never,
          };
        }
        if (llmMode === 'fits_after_reword') {
          return {
            ok: true,
            budgetExhausted: false,
            model: 'claude-sonnet-4-6',
            inputTokens: 100,
            outputTokens: 80,
            data: {
              fit: {
                verdict: 'fits',
                explanation: 'One effect per distinct capture operation preserves split shipments.',
                citations: [
                  {
                    sourceRef: 'confluence:page:202',
                    quote: 'allows a separate authorized capture for each shipment',
                  },
                ],
                openQuestion: null,
              },
            } as never,
          };
        }
        return {
          ok: true,
          budgetExhausted: false,
          model: 'claude-sonnet-4-6',
          inputTokens: 120,
          outputTokens: 90,
          data: {
            applies: {
              verdict: 'yes',
              explanation: 'Refunds requires safe single-effect retries.',
              citations: [
                {
                  sourceRef: 'confluence:page:202',
                  quote: 'Retrying one capture must have only one effect.',
                },
              ],
              openQuestion: null,
            },
            fit: {
              verdict: 'conflicts',
              explanation: 'Conflicts with split-shipment rules.',
              citations: [
                {
                  sourceRef: 'confluence:page:202',
                  quote: 'allows a separate authorized capture for each shipment',
                },
              ],
              openQuestion: null,
            },
          } as never,
        };
      },
    };

    let viewerCanSeeRefundsPage = true;
    const permissions: PermissionGate = {
      visibleTo: async (_viewer, refs) =>
        Object.fromEntries(
          refs.map((r) => [r, r === 'confluence:page:202' ? viewerCanSeeRefundsPage : true]),
        ),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => true,
    };

    const postedComments: Array<{ issue: string; text: string }> = [];
    const productApi: ProductApiClient = {
      getJiraIssueAsApp: async () => null,
      getJiraCommentAsApp: async () => null,
      getConfluenceCommentAsApp: async () => null,
      getUserDisplayName: async () => 'Lead',
      createWorkItemAsUser: async () => ({ id: '500', key: 'REF-10' }),
      createJiraComponentAsUser: async () => null,
      addJiraCommentAsUser: async (issue, text) => {
        postedComments.push({ issue, text });
        return 'c-1';
      },
      addGenericNoticeCommentAsApp: async () => 'c-app',
      listProjectVersionsAsApp: async () => [],
      searchJiraIssuesAsApp: async () => [],
      searchJiraIssuesAsUser: async () => [],
      searchConfluencePagesAsUser: async () => [
        {
          id: '202',
          title: 'Partial Capture & Split Settlement',
          version: 4,
          updatedAt: '2026-12-01T00:00:00.000Z',
          bodyText:
            'Retries: Retrying one capture must have only one effect. Split shipments: allows a separate authorized capture for each shipment on one order.',
        },
      ],
      createConfluenceDraftAsApp: async () => ({ id: 'draft-1' }),
    };

    let version = 4;
    const fetchSource = vi.fn(async (ref: string) => {
      const [page] = await productApi.searchConfluencePagesAsUser('', 1);
      return page ? { ...page, version, sourceRef: ref } : null;
    });
    const service = createCallbackService({
      fetchSource,
      db,
      llm: mockLlm,
      permissions,
      jobs,
      productApi,
      graphTransport: emptyGraphTransport,
    });

    // 1. Draft callback -> graph probe detects empty missing-scope response -> falls back to matching area!
    const drafted = await service.draftCallbackForCloseCall({
      viewerAccountId: 'acc_bill_lead',
      closeCallId: '01CC_BILL_LIVE000000000001',
      sourceProjectId: 'BILL',
      sourceIssueId: '10101',
      areaId: '01AREA_BILL_PAY00000000001',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Retrying the same payment operation must have only one effect',
      proposedFix: 'Allow at most one capture per order',
    });
    expect(drafted.callbackId).toBeTruthy();
    expect(drafted.graphFallbackNotice).toBe(GRAPH_FALLBACK_NOTICE);

    await expect(
      service.approveCallback('acc_bill_lead', {
        callbackId: drafted.callbackId!,
        lesson: 'Ask @person about billing',
        proposedFix: null,
      }),
    ).rejects.toThrow(/identifiers/);
    expect((await service.getCallbackInbox('acc_ref_eng', 'REF')).callbacks).toHaveLength(0);

    // 2. Approve callback -> delivered to REF
    await service.approveCallback('acc_bill_lead', {
      callbackId: drafted.callbackId!,
      lesson: 'Retrying the same payment operation must have only one effect',
      proposedFix: 'Allow at most one capture per order',
    });

    const inbox = await service.getCallbackInbox('acc_ref_eng', 'REF');
    expect(inbox.callbacks).toHaveLength(1);
    const recipientId = inbox.callbacks[0]!.recipientId!;

    const reply = {
      recipientId,
      response: 'ask' as const,
      responseText: 'Which operation key?',
      shareBack: false,
    };
    await service.respondToCallback('receiver-private', reply);
    expect((await service.getCallbackDrafts('BILL'))[0]!.sharedResponses).toEqual([]);
    await expect(
      service.respondToCallback('receiver-private', {
        ...reply,
        responseText: 'token=secret_marker',
        shareBack: true,
      }),
    ).rejects.toThrow(/credentials/);
    await service.respondToCallback('receiver-private', { ...reply, shareBack: true });
    const shared = (await service.getCallbackDrafts('BILL'))[0]!.sharedResponses;
    expect(shared).toEqual([
      { response: 'ask', text: reply.responseText, sharedAt: expect.any(String) },
    ]);
    expect(JSON.stringify(shared)).not.toContain('receiver-private');
    expect(handle!.dumpAllRowsText()).not.toContain('secret_marker');

    // 3. Start & run exposure check -> Conflicts with split shipments
    const started = await service.startExposureCheck('acc_ref_eng', { recipientId });
    await expect(service.confirmExposureCheck('acc_ref_eng', started.checkId)).rejects.toThrow(
      /complete/,
    );
    await service.runExposureCheckConsumer(enqueuedBodies[0] as never);

    const check = await service.getExposureCheck('acc_ref_eng', started.checkId);
    expect(ExposureCheckResponseSchema.safeParse(check).success).toBe(true);
    expect(check?.applies?.verdict).toBe('yes');
    expect(check?.fit?.verdict).toBe('conflicts');
    expect(check?.isDraft).toBe(true);
    expect(check?.fit?.citations[0]?.quote).toEqual(
      'allows a separate authorized capture for each shipment',
    );
    expect(check?.fit?.citations[0]?.title).toEqual('Partial Capture & Split Settlement');
    const dump = handle.dumpAllRowsText();
    expect(dump).not.toContain('allows a separate authorized capture for each shipment');
    expect(dump).not.toContain('Partial Capture & Split Settlement');
    expect(dump).not.toContain('Conflicts with split-shipment rules.');
    expect(dump).not.toContain('Refunds requires safe single-effect retries.');
    expect(fetchSource).toHaveBeenCalledTimes(1);
    version = 5;
    const outdated = await service.getExposureCheck('acc_ref_eng', started.checkId);
    expect(outdated?.needsRecheck).toBe(true);
    expect(outdated?.fit?.citations).toHaveLength(0);
    expect(outdated?.applies?.verdict).toBe('unknown');
    version = 4;

    // 4. Revoke access to cited page -> BOTH quotes AND conclusion disappear for restricted viewer
    viewerCanSeeRefundsPage = false;
    const restrictedCheck = await service.getExposureCheck('acc_no_access', started.checkId);
    expect(restrictedCheck?.fit?.verdict).toBe('unknown');
    expect(restrictedCheck?.fit?.hiddenDueToPermissions).toBe(true);
    expect(restrictedCheck?.fit?.citations).toEqual([]);
    expect(restrictedCheck?.sourcesChecked).toHaveLength(0);
    await expect(service.confirmExposureCheck('acc_no_access', started.checkId)).rejects.toThrow(
      /visible/,
    );
    viewerCanSeeRefundsPage = true;
    await service.confirmExposureCheck('acc_ref_eng', started.checkId);
    expect((await service.getExposureCheck('acc_ref_eng', started.checkId))?.isDraft).toBe(false);

    // 5. Reassess fix -> ONLY fit answer changes to 'fits'; applies stays 'yes'
    llmMode = 'fits_after_reword';
    await service.reassessFix('acc_ref_eng', {
      recipientId,
      proposedFix: 'One effect per distinct capture operation',
    });
    await expect(
      service.reassessFix('acc_ref_eng', { recipientId, proposedFix: 'Concurrent change' }),
    ).rejects.toThrow(/current/);
    // A retry of the initial event cannot publish over a newer assessment.
    await service.runExposureCheckConsumer(enqueuedBodies[0] as never);
    expect((await service.getExposureCheck('acc_ref_eng', started.checkId))?.status).toBe('queued');
    await service.runExposureCheckConsumer(enqueuedBodies[1] as never);
    const reassessed = await service.getExposureCheck('acc_ref_eng', started.checkId);
    expect(reassessed?.applies?.verdict).toBe('yes');
    expect(reassessed?.fit?.verdict).toBe('fits');
    expect(reassessed?.isDraft).toBe(true);
    expect(reassessed?.confirmedBy).toBeNull();
    expect(reassessed?.protection).toEqual(check?.protection);
    expect(reassessed?.applies).toEqual(check?.applies);

    // 6. Confluence page edit marks exposure check as needs_recheck
    const recheckRes = await service.onConfluencePageUpdated('202');
    expect(recheckRes.exposureChecksMarked).toBe(1);
    const afterEdit = await service.getExposureCheck('acc_ref_eng', started.checkId);
    expect(afterEdit?.needsRecheck).toBe(true);

    // 7. Disputed contrast pair NEVER becomes a challenge
    const pair1 = await service.proposeContrastPair({ actorAccountId: 'acc_ref_eng', recipientId });
    expect(await service.getPendingContrastPairs('acc_bill_lead', 'BILL')).toEqual([]);
    await expect(service.acceptContrastPair('acc_bill_lead', pair1.id)).rejects.toThrow(
      /receiver-approved/,
    );
    await expect(service.disputeContrastPair('acc_bill_lead', pair1.id)).rejects.toThrow(
      /receiver-approved/,
    );
    await service.approveContrastPair('acc_ref_eng', {
      pairId: pair1.id,
      rationaleShared: 'Each operation matters.',
    });
    await service.disputeContrastPair('acc_bill_lead', pair1.id);
    await expect(service.acceptContrastPair('acc_bill_lead', pair1.id)).rejects.toThrow(/disputed/);

    // 8. Accepted contrast pair creates challenge & posts comment on source issue as user
    const pair2 = await service.proposeContrastPair({ actorAccountId: 'acc_ref_eng', recipientId });
    await service.approveContrastPair('acc_ref_eng', {
      pairId: pair2.id,
      rationaleShared: 'Split shipments require one capture per shipment.',
    });
    await expect(
      service.approveContrastPair('acc_ref_eng', { pairId: pair2.id, rationaleShared: 'stale' }),
    ).rejects.toThrow(/proposed/);
    const pending = await service.getPendingContrastPairs('acc_bill_lead', 'BILL');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ id: pair2.id, isDemo: false, targetIssueId: '10101' });
    expect(JSON.stringify(pending)).not.toMatch(
      /confluence:page:202|receiverEvidence|acc_ref_eng|approvedBy/,
    );
    expect(await service.getPendingContrastPairs('acc_ref_eng', 'REF')).toEqual([]);
    viewerCanSeeRefundsPage = false;
    const denied = await service.getCallbackInbox('acc_no_access', 'REF');
    expect(denied.callbacks[0]?.contrastPair?.receiverEvidence).toEqual([]);
    expect(JSON.stringify(denied)).not.toContain(
      'allows a separate authorized capture for each shipment',
    );
    expect(handle.dumpAllRowsText()).not.toContain(
      'allows a separate authorized capture for each shipment',
    );
    viewerCanSeeRefundsPage = true;
    const accepted = await service.acceptContrastPair('acc_bill_lead', pair2.id);
    await expect(service.acceptContrastPair('acc_bill_lead', pair2.id)).rejects.toThrow(
      /receiver-approved/,
    );
    await expect(service.disputeContrastPair('acc_bill_lead', pair2.id)).rejects.toThrow(
      /receiver-approved/,
    );
    expect(await service.getPendingContrastPairs('acc_bill_lead', 'BILL')).toEqual([]);
    expect(accepted.revision).toBe(1);
    expect(postedComments).toHaveLength(1);
    expect(postedComments[0]?.issue).toBe('10101');
    expect(postedComments[0]?.text).not.toContain('confluence:page:202');
  });

  it('P0-2: keeps Adapt drafts private until approval, deduplicates repeat proposals, and uses a neutral editable template when generation is unavailable', async () => {
    handle = await createTestDb();
    const { db } = handle;

    await db.execute(
      `INSERT INTO areas (id, project_id, name, paths, created_by, created_at) VALUES
       ('01AREA_SCHED_0000000000001', 'SCHED', 'cron-scheduler', '["scheduler/"]', 'acc_sched', CURRENT_TIMESTAMP),
       ('01AREA_OPS_000000000000002', 'OPS', 'cron-scheduler', '["scheduler/"]', 'acc_ops', CURRENT_TIMESTAMP)`,
    );
    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, origin, occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES
       ('01CC_ADAPT_PRIV_0000000001', 'SCHED', '20202', '01AREA_SCHED_0000000000001', ?,
        'Recurring cron job double-dispatched during DST rollback', 'data_corruption', ?,
        '[]', 'confirmed', 'explicit', '2026-12-10 10:00:00.000', '2026-12-10 10:05:00.000',
        '2026-12-10 10:00:00.000', '2026-12-10 10:05:00.000', FALSE)`,
      [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!],
    );
    await db.execute(
      `INSERT INTO signals
       (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
       VALUES
       ('01SIG_ADAPT_PRIV_000000001', '01CC_ADAPT_PRIV_0000000001', 'explicit', 'jira', 'jira:issue:20202', 'h', 'acc_sched',
        '2026-12-10 10:00:00.000', '{}', '2026-12-10 10:00:00.000')`,
    );

    let llmCalls = 0;
    let failProposalOnce = true;
    let returnGeneratedPair = false;
    const PRIVATE_ADAPT_NOTE =
      'PRIVATE-OPS-EXCEPTION-9921: preserve manual operator replay triggers in the same hour.';
    const service = createCallbackService({
      db,
      llm: {
        callJson: async () => {
          llmCalls += 1;
          if (failProposalOnce) {
            failProposalOnce = false;
            throw new Error('simulated transient proposal failure');
          }
          if (returnGeneratedPair) {
            return {
              ok: true,
              data: {
                examples: [
                  {
                    label: 'Duplicate cron tick blocked',
                    sequence: ['01:30', '01:30'],
                    expected: ['01:30'],
                    sourceRule: 'source_lesson',
                  },
                  {
                    label: 'Distinct second tick preserved',
                    sequence: ['01:30', '01:35'],
                    expected: ['01:30', '01:35'],
                    sourceRule: 'receiver_rule',
                  },
                ],
                sharedAttributes: { hour: '01' },
                varyingAttribute: 'trigger_time',
                rationaleShared: PRIVATE_ADAPT_NOTE,
              },
              modelUsed: 'mock-large',
              tokensIn: 10,
              tokensOut: 10,
            } as never;
          }
          return { ok: false, budgetExhausted: false, reason: 'External LLM disabled' };
        },
      },
      permissions: {
        canBrowseProject: async () => true,
        canEditIssue: async () => true,
        canCreateIssue: async () => true,
        canCreateJiraComponent: async () => true,
        isProjectLead: async () => true,
        isJiraAdmin: async () => true,
        visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
        isViewerInTeam: async () => true,
        getTeamMemberAccountIds: async () => ['acc_sched', 'acc_ops'],
      },
      jobs: {
        enqueue: async () => undefined,
        publishRealtime: async () => undefined,
        createRealtimeToken: async () => null,
      },
      productApi: {
        getJiraIssueAsApp: async () => null,
        getJiraCommentAsApp: async () => null,
        getConfluenceCommentAsApp: async () => null,
        getUserDisplayName: async () => 'Lead',
        createWorkItemAsUser: async () => null,
        createJiraComponentAsUser: async () => null,
        addJiraCommentAsUser: async () => null,
        addGenericNoticeCommentAsApp: async () => null,
        listProjectVersionsAsApp: async () => [],
        searchJiraIssuesAsApp: async () => [],
        searchJiraIssuesAsUser: async () => [],
        searchConfluencePagesAsUser: async () => [],
        createConfluenceDraftAsApp: async () => null,
      },
      graphTransport: {
        execute: async () => ({ status: 200, body: { data: {} } }),
      },
    });

    const draft = await service.draftCallbackForCloseCall({
      viewerAccountId: 'acc_sched',
      closeCallId: '01CC_ADAPT_PRIV_0000000001',
      sourceProjectId: 'SCHED',
      sourceIssueId: '20202',
      areaId: '01AREA_SCHED_0000000000001',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Deduplicate cron triggers across DST fallback windows.',
      proposedFix: 'Block all second triggers within the same hour.',
    });
    expect(draft.callbackId).toBeTruthy();
    await service.approveCallback('acc_sched', {
      callbackId: draft.callbackId!,
      lesson: 'Deduplicate cron triggers across DST fallback windows.',
      proposedFix: 'Block all second triggers within the same hour.',
    });

    const inbox = await service.getCallbackInbox('acc_ops', 'OPS');
    const recipientId = inbox.callbacks[0]!.recipientId!;

    // 1. Save Adapt draft omitting shareBack (inherits schema default true) -> service MUST still enforce private save!
    const parsedAdaptInput = RespondToCallbackInputSchema.parse({
      recipientId,
      response: 'adapt',
      responseText: PRIVATE_ADAPT_NOTE,
    });
    expect(parsedAdaptInput.shareBack).toBe(true);
    const saved = await service.respondToCallback('acc_ops', parsedAdaptInput);
    expect(saved.sharedBackAt).toBeNull();
    expect((await service.getCallbackDrafts('SCHED'))[0]?.sharedResponses).toEqual([]);
    expect(await service.getPendingContrastPairs('acc_sched', 'SCHED')).toEqual([]);

    // 2. If proposeContrastPair throws, source STILL sees zero replies and zero pending pairs
    await expect(
      service.proposeContrastPair({ actorAccountId: 'acc_ops', recipientId }),
    ).rejects.toThrow(/simulated transient proposal failure/);
    expect((await service.getCallbackDrafts('SCHED'))[0]?.sharedResponses).toEqual([]);
    expect(await service.getPendingContrastPairs('acc_sched', 'SCHED')).toEqual([]);

    // 3. Retry proposeContrastPair with model unavailable -> neutral editable template with EMPTY rationale (never copies private note!)
    const pairA = await service.proposeContrastPair({ actorAccountId: 'acc_ops', recipientId });
    expect(llmCalls).toBe(2);
    expect(pairA.isTemplate).toBe(true);
    expect(pairA.examples[0]!.label).toContain('Editable template');
    expect(JSON.stringify(pairA.examples)).not.toContain('Retry of A');
    expect(JSON.stringify(pairA.examples)).not.toContain('shipment');
    expect(pairA.rationaleShared).toBeNull();
    expect(JSON.stringify(pairA)).not.toContain(PRIVATE_ADAPT_NOTE);

    // Repeat click deduplicates proposed pair instead of creating a second draft row
    const pairRepeat = await service.proposeContrastPair({ actorAccountId: 'acc_ops', recipientId });
    expect(pairRepeat.id).toBe(pairA.id);
    const pairRows = await db.queryRows('SELECT id FROM contrast_pairs WHERE recipient_id = ?', [
      recipientId,
    ]);
    expect(pairRows).toHaveLength(1);

    // Still ZERO source-visible replies and ZERO pending contrast pairs prior to explicit approval
    expect((await service.getCallbackDrafts('SCHED'))[0]?.sharedResponses).toEqual([]);
    expect(await service.getPendingContrastPairs('acc_sched', 'SCHED')).toEqual([]);

    // 4. Reject approval if rationale duplicates the private Adapt note while shareAdaptNote is false
    await expect(
      service.approveContrastPair('acc_ops', {
        pairId: pairA.id,
        rationaleShared: PRIVATE_ADAPT_NOTE,
        examples: [
          { label: 'Duplicate DST tick blocked', sequence: ['01:30', '01:30'], expected: ['01:30'] },
          {
            label: 'Distinct manual trigger allowed',
            sequence: ['01:30', '01:35'],
            expected: ['01:30', '01:35'],
          },
        ],
        shareAdaptNote: false,
      }),
    ).rejects.toThrow(/private Adapt note/i);

    // 5. Explicit approval with shareAdaptNote: false and separate rationale -> private note absent from EVERY source-visible field!
    const approvedPrivate = await service.approveContrastPair('acc_ops', {
      pairId: pairA.id,
      rationaleShared: 'Block duplicate DST ticks while permitting distinct trigger timestamps.',
      examples: [
        { label: 'Duplicate DST tick blocked', sequence: ['01:30', '01:30'], expected: ['01:30'] },
        {
          label: 'Distinct manual trigger allowed',
          sequence: ['01:30', '01:35'],
          expected: ['01:30', '01:35'],
        },
      ],
      shareAdaptNote: false,
    });
    expect(approvedPrivate).toEqual({
      pairId: pairA.id,
      status: 'receiver_approved',
      sharedAdaptNote: false,
    });
    const sourcePendingUnchecked = await service.getPendingContrastPairs('acc_sched', 'SCHED');
    const sourceDraftsUnchecked = await service.getCallbackDrafts('SCHED');
    const sourceInboxUnchecked = await service.getCallbackInbox('acc_sched', 'SCHED');
    expect(sourcePendingUnchecked).toHaveLength(1);
    expect(sourceDraftsUnchecked[0]?.sharedResponses).toEqual([]);
    expect(
      JSON.stringify({ sourcePendingUnchecked, sourceDraftsUnchecked, sourceInboxUnchecked }),
    ).not.toContain('PRIVATE-OPS-EXCEPTION-9921');
    expect(
      JSON.stringify({ sourcePendingUnchecked, sourceDraftsUnchecked, sourceInboxUnchecked }),
    ).not.toContain(PRIVATE_ADAPT_NOTE);

    // 6. Generated pair path ALSO starts with empty rationale (never copies private note or model-echoed note),
    // and explicit approval with shareAdaptNote: true shares 1 approved pair + exactly 1 intended Adapt note.
    await service.disputeContrastPair('acc_sched', pairA.id);
    returnGeneratedPair = true;
    const pairGenerated = await service.proposeContrastPair({
      actorAccountId: 'acc_ops',
      recipientId,
    });
    expect(pairGenerated.isTemplate).toBe(false);
    expect(pairGenerated.rationaleShared).toBeNull();
    expect(JSON.stringify(pairGenerated)).not.toContain('PRIVATE-OPS-EXCEPTION-9921');

    const approvedWithNote = await service.approveContrastPair('acc_ops', {
      pairId: pairGenerated.id,
      rationaleShared: 'Deduplicate identical ticks while keeping distinct timestamp triggers.',
      examples: pairGenerated.examples,
      shareAdaptNote: true,
    });
    expect(approvedWithNote).toEqual({
      pairId: pairGenerated.id,
      status: 'receiver_approved',
      sharedAdaptNote: true,
    });

    const sourcePending = await service.getPendingContrastPairs('acc_sched', 'SCHED');
    expect(sourcePending).toHaveLength(1);
    expect(sourcePending[0]?.examples[0]?.label).toBe('Duplicate cron tick blocked');
    expect(sourcePending[0]?.examples[1]?.sequence).toEqual(['01:30', '01:35']);
    expect(sourcePending[0]?.rationaleShared).not.toContain('PRIVATE-OPS-EXCEPTION-9921');
    const sourceReplies = (await service.getCallbackDrafts('SCHED'))[0]?.sharedResponses;
    expect(sourceReplies).toHaveLength(1);
    expect(sourceReplies?.[0]?.response).toBe('adapt');
    expect(sourceReplies?.[0]?.text).toBe(PRIVATE_ADAPT_NOTE);
  });

  it('P0-3: explains skipped exposure comparison when external AI is disabled and clears stale availability warning after successful reassessment', async () => {
    handle = await createTestDb();
    const { db } = handle;
    await db.execute(
      `INSERT INTO areas (id, project_id, name, paths, created_by, created_at) VALUES
       ('01AREA_EXP_SRC_00000000001', 'BILL', 'billing-retry', '["ledger.py"]', 'acc_src', CURRENT_TIMESTAMP),
       ('01AREA_EXP_DST_00000000002', 'REF', 'billing-retry', '["ledger.py"]', 'acc_dst', CURRENT_TIMESTAMP)`,
    );
    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, origin, occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES
       ('01CC_EXP_SKIP_000000000001', 'BILL', '50505', '01AREA_EXP_SRC_00000000001', ?,
        'Duplicate capture on retry', 'money', ?,
        '[]', 'confirmed', 'explicit', '2026-12-10 10:00:00.000', '2026-12-10 10:05:00.000',
        '2026-12-10 10:00:00.000', '2026-12-10 10:05:00.000', FALSE)`,
      [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!],
    );

    const enqueued: unknown[] = [];
    let allowLlm = false;
    const service = createCallbackService({
      db,
      llm: {
        callJson: async () => {
          if (!allowLlm) {
            return {
              ok: false,
              budgetExhausted: false,
              reason: 'External Gemini API is disabled (rules-only mode)',
            };
          }
          return {
            ok: true,
            budgetExhausted: false,
            model: 'gemini-3.5-flash',
            inputTokens: 10,
            outputTokens: 10,
            data: {
              fit: {
                verdict: 'fits',
                explanation: 'Per-operation dedupe fits documented split shipment policy.',
                citations: [
                  {
                    sourceRef: 'confluence:page:777',
                    quote: 'allows a separate authorized capture per shipment',
                  },
                ],
                openQuestion: null,
              },
            } as never,
          };
        },
      },
      permissions: {
        canBrowseProject: async () => true,
        canEditIssue: async () => true,
        canCreateIssue: async () => true,
        canCreateJiraComponent: async () => true,
        isProjectLead: async () => true,
        isJiraAdmin: async () => true,
        visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
        isViewerInTeam: async () => true,
        getTeamMemberAccountIds: async () => ['acc_src', 'acc_dst'],
      },
      jobs: {
        enqueue: async (_q, body) => {
          enqueued.push(body);
        },
        createJob: async () => ({ jobId: '01JOB_EXP_SKIP', channel: 'cc-job-skip', realtimeToken: 'tok' }),
        updateJob: async () => undefined,
      },
      productApi: {
        getJiraIssueAsApp: async () => null,
        getJiraCommentAsApp: async () => null,
        getConfluenceCommentAsApp: async () => null,
        getUserDisplayName: async () => 'Lead',
        createWorkItemAsUser: async () => null,
        createJiraComponentAsUser: async () => null,
        addJiraCommentAsUser: async () => null,
        addGenericNoticeCommentAsApp: async () => null,
        listProjectVersionsAsApp: async () => [],
        searchJiraIssuesAsApp: async () => [],
        searchJiraIssuesAsUser: async () => [],
        searchConfluencePagesAsUser: async () => [
          {
            id: '777',
            title: 'Split Shipments Policy',
            version: 1,
            updatedAt: '2026-12-01T00:00:00.000Z',
            bodyText: 'Our policy allows a separate authorized capture per shipment.',
          },
        ],
        createConfluenceDraftAsApp: async () => null,
      },
      fetchSource: async (ref) => ({
        sourceRef: ref,
        title: 'Split Shipments Policy',
        version: 1,
        updatedAt: '2026-12-01T00:00:00.000Z',
        bodyText: 'Our policy allows a separate authorized capture per shipment.',
      }),
      graphTransport: { execute: async () => ({ status: 200, body: { data: {} } }) },
    });

    const drafted = await service.draftCallbackForCloseCall({
      viewerAccountId: 'acc_src',
      closeCallId: '01CC_EXP_SKIP_000000000001',
      sourceProjectId: 'BILL',
      sourceIssueId: '50505',
      areaId: '01AREA_EXP_SRC_00000000001',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Deduplicate retries safely',
      proposedFix: 'Allow one charge per order',
    });
    await service.approveCallback('acc_src', {
      callbackId: drafted.callbackId!,
      lesson: 'Deduplicate retries safely',
      proposedFix: 'Allow one charge per order',
    });
    const recId = (await service.getCallbackInbox('acc_dst', 'REF')).callbacks[0]!.recipientId!;

    // 1. Initial check with external AI disabled -> explains clearly why skipped + offers manual review
    const started = await service.startExposureCheck('acc_dst', { recipientId: recId });
    await service.runExposureCheckConsumer(enqueued[0] as never);
    const skipped = await service.getExposureCheck('acc_dst', started.checkId);
    expect(skipped?.fit?.verdict).toBe('unknown');
    expect(skipped?.fit?.explanation).toContain('rules-only mode');
    expect(skipped?.gaps.some((g) => /Automated comparison skipped/i.test(g))).toBe(true);

    // 2. Subsequent successful reassessment clears the stale AI-availability warning from gaps!
    allowLlm = true;
    await service.reassessFix('acc_dst', {
      recipientId: recId,
      proposedFix: 'Deduplicate per distinct capture operation',
    });
    await service.runExposureCheckConsumer(enqueued[1] as never);
    const cleared = await service.getExposureCheck('acc_dst', started.checkId);
    expect(cleared?.fit?.verdict).toBe('fits');
    expect(cleared?.gaps.some((g) => /Automated comparison skipped/i.test(g))).toBe(false);
  });
});
