import { Button as MantineButton, type ButtonProps as MantineButtonProps } from '@mantine/core';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Link } from 'react-router';

export type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps
  extends
    Omit<MantineButtonProps, 'variant' | 'color'>,
    Omit<ComponentPropsWithoutRef<'button'>, keyof MantineButtonProps> {
  kind?: ButtonKind;
}

/**
 * The one button of the app. `loading` also disables it, so a command can't be sent twice (REL-2).
 * Labels come from t() at the call site.
 */
export function Button({ kind = 'primary', className, loading, disabled, ...rest }: ButtonProps) {
  return (
    <MantineButton
      {...rest}
      variant={kind === 'primary' ? 'filled' : 'default'}
      loading={loading}
      disabled={disabled || loading}
      data-kind={kind}
      className={className ? `ek-btn ${className}` : 'ek-btn'}
    />
  );
}

/** A link (it navigates: new tab, announced as a link) with a button's look. */
export function ButtonLink({
  to,
  kind = 'primary',
  size,
  onClick,
  'aria-label': ariaLabel,
  children,
}: {
  to: string;
  kind?: ButtonKind;
  size?: MantineButtonProps['size'];
  onClick?: () => void;
  /** Only when the visible text alone is ambiguous; it must start with that text (USE-3). */
  'aria-label'?: string;
  children: ReactNode;
}) {
  return (
    <MantineButton
      component={Link}
      to={to}
      size={size}
      onClick={onClick}
      aria-label={ariaLabel}
      variant={kind === 'primary' ? 'filled' : 'default'}
      data-kind={kind}
      className="ek-btn"
    >
      {children}
    </MantineButton>
  );
}
