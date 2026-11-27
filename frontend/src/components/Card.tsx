import type { ReactNode } from 'react';

interface Children {
  children?: ReactNode;
}

/** Shared anatomy of student, team and project cards: tinted header, labelled sections, footer actions. */
export function Card({ children, label }: Children & { label?: string }) {
  return (
    <section className="ek-card" aria-label={label}>
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  eyebrow,
  leading,
  trailing,
}: {
  title: ReactNode;
  /** Small muted line above the title, e.g. the course name. */
  eyebrow?: ReactNode;
  /** Before the text, e.g. an avatar. */
  leading?: ReactNode;
  /** After the text, e.g. a StatusBadge. */
  trailing?: ReactNode;
}) {
  return (
    <header className="ek-card-header">
      {leading}
      <div className="ek-card-header-text">
        {eyebrow && <span className="ek-card-eyebrow">{eyebrow}</span>}
        <h3 className="ek-card-title">{title}</h3>
      </div>
      {trailing}
    </header>
  );
}

export function CardSection({ label, children }: Children & { label?: string }) {
  return (
    <div className="ek-card-section">
      {label && <span className="ek-card-label">{label}</span>}
      {children}
    </div>
  );
}

export function CardFooter({ children }: Children) {
  return <footer className="ek-card-footer">{children}</footer>;
}
