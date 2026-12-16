import type { ReactNode } from 'react';
import { EkipLogo } from './EkipLogo';

export interface AppHeaderProps {
  /** Translated app name, shown next to the logo. */
  appName: string;
  /** Wraps logo + name in the caller's router link to the home page; pass the className through. */
  renderBrand?: (props: { className: string; children: ReactNode }) => ReactNode;
  /** Right side: EN | TR switch and the user menu. No pages here; pages live in the sidebar. */
  actions?: ReactNode;
  /** Before the logo: the menu button that opens the sidebar as a drawer below 768 px (D36). */
  leading?: ReactNode;
  /** Extra class, for the layout that places the bar (the app shell fixes it to the top). */
  className?: string;
}

/** Top bar of every signed-in page: logo and name on the left, language and user menu on the right. */
export function AppHeader({ appName, renderBrand, actions, leading, className }: AppHeaderProps) {
  const content = (
    <>
      <EkipLogo size={26} />
      <span>{appName}</span>
    </>
  );
  return (
    <header className={className ? `ek-header ${className}` : 'ek-header'}>
      {leading}
      {renderBrand ? (
        renderBrand({ className: 'ek-header-brand', children: content })
      ) : (
        <span className="ek-header-brand">{content}</span>
      )}
      <div className="ek-header-actions">{actions}</div>
    </header>
  );
}
