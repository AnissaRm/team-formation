export type StatusKind = 'positive' | 'caution' | 'negative' | 'neutral' | 'info';

// One icon per kind, so the status never depends on colour alone.
const ICONS: Record<StatusKind, string> = {
  positive: 'M5 12.5l4.5 4.5L19 7.5',
  caution: 'M12 4.5l8.5 15h-17zM12 10v4.5M12 17.2v.3',
  negative: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  neutral: 'M6.5 12h11',
  info: 'M12 11v6M12 7.3v.3',
};

export interface StatusBadgeProps {
  kind: StatusKind;
  /** Translated label, e.g. t('status.covered'). The fixed SRS labels: Covered / Weak / Missing, Met / Not met. */
  label: string;
}

export function StatusBadge({ kind, label }: StatusBadgeProps) {
  return (
    <span className="ek-status" data-kind={kind}>
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d={ICONS[kind]} />
      </svg>
      {label}
    </span>
  );
}
