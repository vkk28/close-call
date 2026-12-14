import { useEffect, useState } from 'react';

// Match responses to the exact inputs that requested them, even between render
// and effect cleanup. A changed or cleared selection immediately hides old data.
export function useRequest<T>(load: (() => Promise<T>) | null) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    load: () => Promise<T>;
    revision: number;
    data: T | null;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!load) return;
    let current = true;
    load().then(
      (data) => {
        if (current) setResult({ load, revision, data, failed: false });
      },
      () => {
        if (current) setResult({ load, revision, data: null, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [load, revision]);

  const match = result?.load === load && result.revision === revision ? result : null;
  return {
    data: match?.data ?? null,
    loading: Boolean(load && !match),
    failed: match?.failed ?? false,
    retry: () => setRevision((n) => n + 1),
  };
}
