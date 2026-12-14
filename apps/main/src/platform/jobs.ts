import { Queue } from '@forge/events';
import { publishGlobal, signRealtimeToken } from '@forge/realtime';
import { ulid } from 'ulid';
import type { JobStatus } from '@close-call/contracts';
import { nowUtcSql, type DbClient } from './db';

export type QueueName =
  | 'cc-capture'
  | 'cc-exposure'
  | 'cc-backfill'
  | 'cc-rulecheck'
  | 'cc-trace'
  | 'cc-maintenance'
  | 'cc-demo';

export interface JobProgressPayload {
  jobId: string;
  kind: string;
  status: JobStatus;
  step?: string;
  completed?: number;
  total?: number;
  updatedAt: string;
}

export interface JobManager {
  enqueue(queue: QueueName, body: Record<string, unknown>, delayInSeconds?: number): Promise<void>;
  createJob(params: {
    kind: string;
    requestedBy: string | null;
    progress?: Record<string, unknown>;
    cursorState?: Record<string, unknown>;
  }): Promise<{ jobId: string; channel: string; realtimeToken: string | null }>;
  updateJob(params: {
    jobId: string;
    kind: string;
    status: JobStatus;
    progress?: Record<string, unknown>;
    cursorState?: Record<string, unknown>;
    error?: string | null;
  }): Promise<void>;
}

export function jobChannelName(jobId: string): string {
  return `cc-job-${jobId}`;
}

export function createForgeJobManager(db: DbClient): JobManager {
  return {
    async enqueue(
      queue: QueueName,
      body: Record<string, unknown>,
      delayInSeconds?: number,
    ): Promise<void> {
      const q = new Queue({ key: queue });
      await q.push({
        body,
        ...(delayInSeconds !== undefined ? { delayInSeconds } : {}),
      });
    },

    async createJob({ kind, requestedBy, progress, cursorState }) {
      const jobId = ulid();
      const now = nowUtcSql();
      await db.execute(
        `INSERT INTO jobs (id, kind, status, progress, cursor_state, requested_by, error, created_at, updated_at, finished_at)
         VALUES (?, ?, 'queued', ?, ?, ?, NULL, ?, ?, NULL)`,
        [
          jobId,
          kind,
          JSON.stringify(progress ?? {}),
          JSON.stringify(cursorState ?? {}),
          requestedBy,
          now,
          now,
        ],
      );

      const channel = jobChannelName(jobId);
      let realtimeToken: string | null = null;
      try {
        const signed = await signRealtimeToken(
          channel,
          { jobId, requestedBy: requestedBy ?? 'app' },
          ['subscribe'],
        );
        if (signed.token) {
          realtimeToken = String(signed.token);
        }
      } catch {
        // Realtime token signing may be unavailable in local test environments
      }

      return { jobId, channel, realtimeToken };
    },

    async updateJob({ jobId, kind, status, progress, cursorState, error }) {
      const now = nowUtcSql();
      const finishedAt = status === 'done' || status === 'failed' ? now : null;
      await db.execute(
        `UPDATE jobs
         SET status = ?, progress = ?, cursor_state = COALESCE(?, cursor_state),
             error = ?, updated_at = ?, finished_at = COALESCE(?, finished_at)
         WHERE id = ?`,
        [
          status,
          JSON.stringify(progress ?? {}),
          cursorState ? JSON.stringify(cursorState) : null,
          error ? error.slice(0, 500) : null,
          now,
          finishedAt,
          jobId,
        ],
      );

      // Publish IDs and status ONLY (never source content) via publishGlobal + signed publish token (D-006)
      const channel = jobChannelName(jobId);
      const eventPayload: Record<string, unknown> = {
        jobId,
        kind,
        status,
        step: typeof progress?.['step'] === 'string' ? progress['step'] : undefined,
        completed: typeof progress?.['completed'] === 'number' ? progress['completed'] : undefined,
        total: typeof progress?.['total'] === 'number' ? progress['total'] : undefined,
        updatedAt: new Date().toISOString(),
      };
      try {
        const signed = await signRealtimeToken(channel, { jobId }, ['publish']);
        await publishGlobal(
          channel,
          eventPayload,
          signed.token ? { token: String(signed.token) } : undefined,
        );
      } catch {
        // Non-fatal: clients can still poll getJob / getExposureCheck
      }
    },
  };
}
