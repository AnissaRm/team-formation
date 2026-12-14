import { Avatar, Box, Menu, UnstyledButton } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { initialsOf } from '../components';
import { currentLanguage } from '../i18n';
import { useLogout, type User } from './session';

/**
 * Avatar in the top bar: initials, and from 768 px the name and role ("Dr. Elif Kaya",
 * "Instructor"). The menu holds My profile (students), Account and Log out.
 */
export function UserMenu({ user }: { user: User }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const logout = useLogout();

  return (
    <Menu position="bottom-end" withinPortal classNames={{ item: 'ek-header-menu-item' }}>
      <Menu.Target>
        <UnstyledButton aria-label={t('common.header.userMenu')} className="ek-header-user">
          <Avatar size="sm" radius="xl" variant="filled">
            {initialsOf(user.fullName, currentLanguage())}
          </Avatar>
          <Box component="span" className="ek-header-user-name" visibleFrom="sm" aria-hidden>
            <span>{user.fullName}</span>
            <span className="ek-header-user-role">{t(`common.header.role.${user.role}`)}</span>
          </Box>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('common.header.signedInAs', { name: user.fullName })}</Menu.Label>
        {user.role === 'student' && (
          <Menu.Item component={Link} to="/student/profile">
            {t('common.nav.profile')}
          </Menu.Item>
        )}
        <Menu.Item component={Link} to="/account">
          {t('common.nav.account')}
        </Menu.Item>
        <Menu.Item
          disabled={logout.isPending}
          onClick={() => logout.mutate(undefined, { onSuccess: () => void navigate('/login') })}
        >
          {t('common.header.logout')}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
