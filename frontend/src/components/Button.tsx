import { Button as MantineButton, type ButtonProps as MantineButtonProps } from '@mantine/core';
import type { ComponentPropsWithoutRef } from 'react';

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
