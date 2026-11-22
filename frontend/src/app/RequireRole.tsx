import { Outlet } from 'react-router';
import { ForbiddenPage } from './pages/ForbiddenPage';
import { useMe, type Role } from './session';

/** Inside RequireAuth: shows the 403 page when the signed-in role is not the one this route is for. */
export function RequireRole({ role }: { role: Role }) {
  const me = useMe();
  if (me.data?.role !== role) return <ForbiddenPage />;
  return <Outlet />;
}
