import { useEffect, useRef, type ReactNode } from 'react';

/**
 * The h1 of a view that replaces a form or a check ("Check your inbox", "Your email is verified").
 * It takes the focus, so the result is announced and the keyboard continues from there: the
 * button that had the focus is gone.
 */
export function FocusHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h1 ref={heading} tabIndex={-1}>
      {children}
    </h1>
  );
}
