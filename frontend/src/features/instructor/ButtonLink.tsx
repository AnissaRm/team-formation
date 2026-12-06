import { Button as MantineButton, type ButtonProps as MantineButtonProps } from '@mantine/core';
import { Link, type LinkProps } from 'react-router';
import type { ButtonKind } from '../../components';

/**
 * A link that looks like the shared Button (same .ek-btn styles and data-kind), for navigation
 * such as "Create project". Commands use the shared Button; navigation stays a real link.
 */
export function ButtonLink({
  kind = 'primary',
  ...rest
}: Omit<MantineButtonProps, 'variant' | 'color'> & LinkProps & { kind?: ButtonKind }) {
  return (
    <MantineButton
      {...rest}
      component={Link}
      variant={kind === 'primary' ? 'filled' : 'default'}
      data-kind={kind}
      className="ek-btn"
    />
  );
}
