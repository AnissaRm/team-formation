import type { ReactNode } from 'react';
import { Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { EkipLogo } from '../../components';
import { LanguageSwitch } from '../../app/LanguageSwitch';
import './authLayout.css';

/**
 * Frame of the sign-in pages (Figma 02 · Wireframes, frames 01–05).
 * 1440: navy hero on the left, form card on the right. 360: the hero shrinks to a header above the form.
 */
export function AuthLayout() {
  const { t } = useTranslation();
  return (
    <div className="ek-auth">
      <div className="ek-auth-top">
        <span className="ek-auth-brand">
          <EkipLogo size={28} />
          <span>{t('auth.layout.appName')}</span>
        </span>
        <LanguageSwitch />
      </div>
      <aside className="ek-auth-hero">
        <p className="ek-auth-eyebrow">
          <span>{t('auth.layout.university')}</span>
          <span>{t('auth.layout.school')}</span>
          <span>{t('auth.layout.program')}</span>
        </p>
        <p className="ek-auth-headline">{t('auth.layout.title')}</p>
        <p className="ek-auth-tagline">{t('auth.layout.tagline')}</p>
      </aside>
      <main className="ek-auth-main">
        <div className="ek-auth-card">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

/** Form-level message in the card: soft tint, strong left edge (design system "Banner"). */
export function AuthMessage({
  tone,
  children,
}: {
  tone: 'negative' | 'positive';
  children: ReactNode;
}) {
  return (
    <div
      className="ek-auth-message"
      data-tone={tone}
      role={tone === 'negative' ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}
