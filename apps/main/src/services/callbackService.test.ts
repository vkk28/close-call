import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExposureCheckResponseSchema } from '@close-call/contracts';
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
});
