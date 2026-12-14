import type { ReactNode } from 'react';

export function RetryNotice({ children, retry }: { children: ReactNode; retry: () => void }) {
  return (
    <div className="cc-banner cc-banner-danger cc-row" role="alert">
      <span>{children}</span>
      <button type="button" className="cc-btn" onClick={retry}>Try again</button>
    </div>
  );
}

export function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cc-table-scroll" role="region" aria-label={label} tabIndex={0}>
      <table className="cc-table" aria-label={label}>{children}</table>
    </div>
  );
}
