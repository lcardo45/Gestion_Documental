// ============================================================
// LAYOUT DE /admin/**
// El perfil SST solo usa el dashboard: si entra a cualquier pantalla
// de administración (maestras, control de operaciones, usuarios...)
// se le devuelve al dashboard. Las APIs de esas pantallas también lo
// rechazan (requerirSesion sin ROLES_DASHBOARD).
// ============================================================
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obtenerSesionServerComponent } from '@/lib/auth';
import { esSoloDashboard } from '@/lib/roles';

export default async function LayoutAdmin({ children }) {
  const sesion = await obtenerSesionServerComponent(await cookies());
  if (!sesion) redirect('/login');
  if (esSoloDashboard(sesion.perfil.rol)) redirect('/dashboard');
  return <>{children}</>;
}
