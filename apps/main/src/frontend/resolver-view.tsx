import React, { useEffect, useState } from 'react';
import { Button, SectionMessage, Text } from '@forge/react';
import { invokeResolver } from './bridge';

// Key the entire result by context so even the render before effect cleanup
// cannot show a previous page's work items or a previous project's summary.
export function ResolverView<T>({
  name,
  payload,
  label,
  children,
}: {
  name: string;
  payload: Record<string, string>;
  label: string;
  children: (result: T) => React.ReactElement;
}) {
  const key = JSON.stringify([name, payload]);
  return <Request<T> key={key} name={name} payload={payload} label={label} render={children} />;
}

function Request<T>({
  name,
  payload,
  label,
  render,
}: {
  name: string;
  payload: Record<string, string>;
  label: string;
  render: (result: T) => React.ReactElement;
}) {
  const [result, setResult] = useState<T | null>();
  const [attempt, setAttempt] = useState(0);
  const [request] = useState({ name, payload });

  useEffect(() => {
    let active = true;
    invokeResolver<T>(request.name, request.payload).then(
      (data) => {
        if (active) setResult(data ?? null);
      },
      () => {
        if (active) setResult(null);
      },
    );
    return () => {
      active = false;
    };
  }, [request, attempt]);

  if (result === undefined) return <Text>Loading {label}…</Text>;
  if (result === null)
    return (
      <SectionMessage appearance="error" title={`Could not load ${label}`}>
        <Text>
          Check that the configured project key exists and you have access, then try again.
        </Text>
        <Button
          onClick={() => {
            setResult(undefined);
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </Button>
      </SectionMessage>
    );
  return render(result);
}

export function projectKey(value: unknown) {
  const key = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z][A-Z0-9_]{1,31}$/.test(key) ? key : '';
}
