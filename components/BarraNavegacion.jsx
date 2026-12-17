// ============================================================
// COMPONENTE: Barra de navegación
// Ahora es un componente de cliente porque necesita saber si hay
// sesión activa (y con qué rol) para decidir qué mostrar:
// - Sin sesión: solo ve "Iniciar sesión" (y puede ir directo a /registro
//   escribiendo la URL, eso sigue público a propósito).
// - auxiliar: Dashboard, Maestros (Vehículos / Conductores / Auxiliares)
//   y Control de operaciones.
// - coordinador: lo mismo + "Usuarios" (sin "Configuración").
// - admin: ve todo.
// - sst: solo el Dashboard.
// ============================================================
'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { ETIQUETA_ROL, esSoloDashboard } from '@/lib/roles';

const MAESTROS = [
  { href: '/admin/vehiculos', texto: 'Vehículos' },
  { href: '/admin/propietarios', texto: 'Propietarios' },
  { href: '/admin/conductores', texto: 'Conductores' },
  { href: '/admin/auxiliares', texto: 'Auxiliares' },
];

export default function BarraNavegacion() {
  const router = useRouter();
  const pathname = usePathname();
  const [sesion, setSesion] = useState(undefined); // undefined = aún cargando

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then(setSesion)
      .catch(() => setSesion(null));
  }, [pathname]); // re-chequea cada vez que cambias de página (ej: tras login)

  async function salir() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  return (
    <nav className="navbar navbar-expand-lg navbar-dark" style={{ backgroundColor: 'var(--color-primario)' }}>
      <div className="container">
        <Link href="/" className="navbar-brand fw-bold">
          Encargo a Terceros
        </Link>
        <button className="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#menuPrincipal">
          <span className="navbar-toggler-icon" />
        </button>
        <div className="collapse navbar-collapse" id="menuPrincipal">
          <ul className="navbar-nav ms-auto align-items-lg-center">
            {sesion && (
              <>
                <li className="nav-item">
                  <Link href="/dashboard" className="nav-link">Dashboard</Link>
                </li>
                <li className="nav-item">
                  <Link href="/plantillas" className={`nav-link ${pathname?.startsWith('/plantillas') ? 'active fw-semibold' : ''}`}>Plantillas</Link>
                </li>
                {/* El perfil SST solo ve el dashboard */}
                {!esSoloDashboard(sesion.rol) && (
                <>
                <li className="nav-item dropdown">
                  <a
                    href="#"
                    role="button"
                    className={`nav-link dropdown-toggle ${MAESTROS.some((m) => pathname?.startsWith(m.href)) ? 'active fw-semibold' : ''}`}
                    data-bs-toggle="dropdown"
                    aria-expanded="false"
                    onClick={(e) => e.preventDefault()}
                  >
                    Maestros
                  </a>
                  <ul className="dropdown-menu dropdown-menu-end">
                    {MAESTROS.map((m) => (
                      <li key={m.href}>
                        <Link href={m.href} className="dropdown-item">{m.texto}</Link>
                      </li>
                    ))}
                  </ul>
                </li>
                <li className="nav-item">
                  <Link href="/admin/control-operaciones" className="nav-link">Control de operaciones</Link>
                </li>
                {['admin', 'coordinador'].includes(sesion.rol) && (
                  <li className="nav-item">
                    <Link href="/admin/correos" className="nav-link">Correos</Link>
                  </li>
                )}
                {['admin', 'coordinador'].includes(sesion.rol) && (
                  <li className="nav-item">
                    <Link href="/admin/usuarios" className="nav-link">Usuarios</Link>
                  </li>
                )}
                {sesion.rol === 'admin' && (
                  <li className="nav-item">
                    <Link href="/admin/configuracion" className="nav-link">Configuración</Link>
                  </li>
                )}
                {sesion.rol === 'admin' && (
                  <li className="nav-item">
                    <Link href="/admin/whatsapp" className="nav-link">WhatsApp</Link>
                  </li>
                )}
                </>
                )}
              </>
            )}

            {sesion === undefined ? null : sesion ? (
              <li className="nav-item d-flex align-items-center gap-2 ms-lg-2">
                <span className="text-white-50 small">{sesion.nombre_completo} · {ETIQUETA_ROL[sesion.rol] || sesion.rol}</span>
                <button className="btn btn-sm btn-outline-light" onClick={salir}>Salir</button>
              </li>
            ) : (
              <li className="nav-item ms-lg-2">
                <Link href="/login" className="btn btn-sm btn-light">Iniciar sesión</Link>
              </li>
            )}
          </ul>
        </div>
      </div>
    </nav>
  );
}
