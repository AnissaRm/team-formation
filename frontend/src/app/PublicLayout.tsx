import { Container, Group } from '@mantine/core';
import { Outlet } from 'react-router';
import { BrandLink } from './BrandLink';
import { LanguageSwitch } from './LanguageSwitch';

/** Frame of the pages that need no login (register, verify, log in, password reset, 404). */
export function PublicLayout() {
  return (
    <Container size="xs" py="md">
      <Group justify="space-between" mb="lg" wrap="nowrap">
        <BrandLink />
        <LanguageSwitch />
      </Group>
      <Outlet />
    </Container>
  );
}
