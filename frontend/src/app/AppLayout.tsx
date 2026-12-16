import { AppShell, Burger } from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router';
import { AppHeader } from '../components';
import { LanguageSwitch } from './LanguageSwitch';
import { NotificationBell } from './NotificationBell';
import { SideNav } from './shell/SideNav';
import { UserMenu } from './UserMenu';
import { useMe } from './session';

const NAV_ID = 'ek-main-nav';

/**
 * Frame of every signed-in page (Lina's shell spec, 9 Dec): the navy AppHeader on top, the
 * navigation tree in a 288 px sidebar from 768 px (Mantine's `sm`), and below that the same tree
 * in a full-width drawer under the bar, opened by the burger (D36).
 */
export function AppLayout() {
  const { t } = useTranslation();
  const me = useMe();
  const [opened, { toggle, close }] = useDisclosure(false);
  const desktop = useMediaQuery('(min-width: 48em)');
  const burger = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLDivElement>(null);

  const closeDrawer = useCallback(() => {
    close();
    burger.current?.focus();
  }, [close]);

  // The drawer takes the focus when it opens; Escape closes it and gives the focus back.
  useEffect(() => {
    if (!opened) return;
    nav.current?.querySelector<HTMLElement>('a, [tabindex="0"]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDrawer();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [opened, closeDrawer]);

  const user = me.data;
  if (!user) return null; // RequireAuth guarantees a user; this keeps TypeScript honest

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 288, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="md"
    >
      {/* First Tab stop: past the top bar and the sidebar, straight to the page. */}
      <a href="#main-content" className="ek-skip-link">
        {t('common.nav.skipToContent')}
      </a>
      <AppHeader
        className="ek-app-header"
        appName={t('common.app.title')}
        renderBrand={({ className, children }) => (
          <Link to="/" className={className}>
            {children}
          </Link>
        )}
        leading={
          <Burger
            ref={burger}
            opened={opened}
            onClick={toggle}
            hiddenFrom="sm"
            size="sm"
            className="ek-header-burger"
            aria-label={opened ? t('common.nav.closeMenu') : t('common.nav.openMenu')}
            aria-expanded={opened}
            aria-controls={NAV_ID}
          />
        }
        actions={
          <>
            <LanguageSwitch />
            <NotificationBell />
            <UserMenu user={user} />
          </>
        }
      />

      <AppShell.Navbar
        ref={nav}
        id={NAV_ID}
        className="ek-sidebar"
        aria-label={t('common.nav.main')}
        // Closed drawer: off screen, so out of the Tab order too.
        inert={!desktop && !opened}
      >
        <SideNav role={user.role} onNavigate={close} />
      </AppShell.Navbar>

      <AppShell.Main id="main-content" tabIndex={-1}>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}
