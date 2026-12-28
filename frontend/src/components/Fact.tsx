import type { ReactNode } from "react";

/** One row of a `.fact-list`: a muted label, then the value. */
export default function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li>
      <span className="muted">{label}</span>
      <strong>{children}</strong>
    </li>
  );
}

/** Label and value pairs in a grid; a missing value shows as a dash. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="kv-grid">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
