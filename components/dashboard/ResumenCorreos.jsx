// ============================================================
// COMPONENTE: Resumen de los correos de alertas de hoy (dashboard).
// Solo admin y coordinador (a los demás la API responde 403 y no se
// muestra). El detalle y las acciones están en /admin/correos.
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function ResumenCorreos() {
  const [r, setR] = useState(null);

  useEffect(() => {
    fetch('/api/alertas-correo', { cache: 'no-store' })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((d) => setR(d?.resumen || null))
      .catch(() => setR(null));
  }, []);

  if (!r) return null;
  const problemas = r.fallidos_hoy + r.sin_destinatario;

  return (
    <div className={`alert ${problemas ? 'alert-warning' : 'alert-light border'} d-flex flex-wrap align-items-center gap-3 py-2 mb-4`}>
      <strong>Correos de hoy:</strong>
      <span className="text-success">✓ {r.enviados_hoy} enviados</span>
      <Link href="/admin/correos?ver=fallidos" className={`text-decoration-none ${r.fallidos_hoy ? 'text-danger fw-semibold' : 'text-muted'}`}>
        ✗ {r.fallidos_hoy} fallaron
      </Link>
      <Link href="/admin/correos?ver=por_enviar" className={`text-decoration-none ${r.pendientes ? 'text-warning-emphasis fw-semibold' : 'text-muted'}`}>
        ⏳ {r.pendientes} documentos por enviar
      </Link>
      <Link href="/admin/correos?ver=sin_destinatario" className={`text-decoration-none ${r.sin_destinatario ? 'text-danger fw-semibold' : 'text-muted'}`}>
        ⚠ {r.sin_destinatario} que nadie recibe
      </Link>
      <Link href="/admin/correos" className="btn btn-sm btn-outline-dark ms-auto">Ver monitor de correos</Link>
    </div>
  );
}
