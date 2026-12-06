export type BadgeTone = 'ok' | 'warn' | 'err' | 'info';

interface StatusBadgeProps {
  readonly label: string;
  readonly tone: BadgeTone;
}

export function StatusBadge({ label, tone }: StatusBadgeProps) {
  return <span className={`badge badge--${tone}`}>{label}</span>;
}
