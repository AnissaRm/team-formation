import { AppShell, Burger, Group, NavLink } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation } from 'react-router';
import { BrandLink } from './BrandLink';
import { LanguageSwitch } from './LanguageSwitch';
import { NotificationBell } from './NotificationBell';
import { UserMenu } from './UserMenu';
import { useMe, type Role } from './session';

interface NavItem {
  to: string;
  labelKey: string;
  /** Match only this exact path (the home links also contain deeper routes). */
  end?: boolean;
}

const NAV: Record<Role, NavItem[]> = {
  student: [
    { to: '/student', labelKey: 'common.nav.home', end: true },
    { to: '/student/profile', labelKey: 'common.nav.profile' },
  ],
  instructor: [
    { to: '/instructor', labelKey: 'common.nav.dashboard', end: true },
    { to: '/instructor/projects/new', labelKey: 'common.nav.newProject' },
  ],
};

/**
 * Frame of every signed-in page: header (navigation by role, bell, EN | TR, user menu) and page area.
 * The header is a placeholder built from Mantine parts; Lina's AppHeader replaces it (Sun 22 Nov).
 */
export function AppLayout() {
  const { t } = useTranslation();
  const location = useLocation();
  const me = useMe();
  const [opened, { toggle, close }] = useDisclosure(false);

  const user = me.data;
  if (!user) return null; // RequireAuth guarantees a user; this keeps TypeScript honest

  const items = NAV[user.role];
  const isActive = (item: NavItem) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to);

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { desktop: true, mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group wrap="nowrap">
            <Burger
              opened={opened}
              onClick={toggle}
              hiddenFrom="sm"
              size="sm"
              aria-label={opened ? t('common.nav.closeMenu') : t('common.nav.openMenu')}
            />
            <BrandLink />
            <Group gap="xs" visibleFrom="sm" component="nav" aria-label={t('common.nav.main')}>
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  component={Link}
                  to={item.to}
                  label={t(item.labelKey)}
                  active={isActive(item)}
                  w="auto"
                  px="sm"
                  style={{ borderRadius: 'var(--mantine-radius-sm)' }}
                />
              ))}
            </Group>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <LanguageSwitch />
            <NotificationBell />
            <UserMenu user={user} />
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="md" component="nav" aria-label={t('common.nav.main')}>
        {items.map((item) => (
          <NavLink
            key={item.to}
            component={Link}
            to={item.to}
            label={t(item.labelKey)}
            active={isActive(item)}
            onClick={close}
          />
        ))}
      </AppShell.Navbar>

      <AppShell.Main id="main-content">
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}
