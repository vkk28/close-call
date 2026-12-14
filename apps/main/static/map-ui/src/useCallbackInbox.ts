import { useCallback, useEffect, useRef, useState } from 'react';
import { realtime } from '@forge/bridge';
import type { CallbackInboxResponse, StartExposureCheckResponse } from '@close-call/contracts';
import { invokeResolver } from './bridge.js';

type ActiveCheck = StartExposureCheckResponse & { recipientId: string };

export function useCallbackInbox(projectId: string, enabled = true) {
  const [inbox, setInbox] = useState<CallbackInboxResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState<ActiveCheck | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const request = useRef(0);
  const fetching = useRef(false);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const id = ++request.current;
    fetching.current = true;
    try {
      const result = await invokeResolver<CallbackInboxResponse>('getCallbackInbox', { projectId });
      if (id !== request.current) return;
      setFailed(false);
      setInbox(result);
      setActive((job) => {
        const check = result.callbacks.find(
          (item) => item.recipientId === job?.recipientId,
        )?.exposureCheck;
        return job &&
          check?.id === job.checkId &&
          (check.status === 'done' || check.status === 'failed')
          ? null
          : job;
      });
    } catch {
      if (id !== request.current) return;
      // A failed visibility check must not leave old conclusions on screen.
      setInbox(null);
      setFailed(true);
    } finally {
      if (id === request.current) fetching.current = false;
    }
  }, [projectId, enabled]);

  useEffect(() => {
    if (!enabled) {
      request.current++;
      fetching.current = false;
      setActive(null);
      setTimedOut(false);
      return;
    }
    void refresh();
    return () => {
      request.current++;
    };
  }, [refresh, enabled]);

  const running = Boolean(
    enabled &&
      (active ||
        inbox?.callbacks.some(
          (item) =>
            item.exposureCheck?.status === 'queued' || item.exposureCheck?.status === 'running',
        )),
  );

  // Poll only the inbox. A slow response must not start an overlapping poll.
  useEffect(() => {
    if (!running) {
      setTimedOut(false);
      return;
    }
    if (timedOut) return;
    let ticks = 0;
    const timer = setInterval(() => {
      if (!fetching.current) void refresh();
      if (++ticks >= 24) {
        clearInterval(timer);
        setTimedOut(true);
        setActive(null);
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [running, refresh, timedOut]);

  useEffect(() => {
    if (!enabled || !active) return;
    let disposed = false;
    let unsubscribe: (() => Promise<void>) | undefined;
    void realtime
      .subscribeGlobal(
        active.channel,
        (event) => {
          if (disposed) return;
          try {
            const data = typeof event === 'string' ? JSON.parse(event) : event;
            if (
              data?.jobId === active.jobId &&
              (data.status === 'done' || data.status === 'failed')
            ) {
              void refresh();
            }
          } catch {
            // Keep polling if a notification cannot be parsed.
          }
        },
        active.realtimeToken ? { token: active.realtimeToken } : undefined,
      )
      .then((subscription) => {
        if (disposed) void subscription.unsubscribe().catch(() => undefined);
        else unsubscribe = () => subscription.unsubscribe();
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      void unsubscribe?.().catch(() => undefined);
    };
  }, [enabled, active, refresh]);

  return { inbox, failed, runningRecipientId: active?.recipientId, timedOut, refresh, setActive };
}
