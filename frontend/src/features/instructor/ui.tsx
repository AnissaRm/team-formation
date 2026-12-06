import type { ReactNode } from 'react';

export type NoticeTone = 'positive' | 'caution' | 'negative' | 'info';

/** Banner in the token style: soft tint, strong left edge (same look as the student home). */
export function Notice({
  tone,
  title,
  children,
}: {
  tone: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="ek-notice" data-tone={tone} role={tone === 'negative' ? 'alert' : 'status'}>
      {title && <p className="ek-notice-title">{title}</p>}
      {children}
    </div>
  );
}
