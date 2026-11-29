import { Navigate } from 'react-router';
import { useMe } from './session';

/** "/" sends a signed-in person to their home page by role. */
export function RoleRedirect() {
  const me = useMe();
  if (!me.data) return null; // RequireAuth has already handled loading, error and logged-out
  return <Navigate to={me.data.role === 'instructor' ? '/instructor' : '/student'} replace />;
}
