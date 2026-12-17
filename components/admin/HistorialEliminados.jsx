// ============================================================
// COMPONENTE: Documentos eliminados de un registro (quién, cuándo y por
// qué). Se muestra plegado al final de cada ficha; no aparece si no hay.
//   <HistorialEliminados columna="vehiculo_id" id={id} version={n} />
// `version` cambia después de cada eliminación para volver a cargar.
// ============================================================
'use client';

import { useEffect, useState } from 'react';

export default function HistorialEliminados({ columna, id, version = 0 }) {
  const [eliminados, setEliminados] = useState([]);

  useEffect(() => {
    if (!id) return;
    fetch(`/api/documentos/eliminados?${columna}=${encodeURIComponent(id)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { eliminados: [] }))
      .then((d) => setEliminados(d.eliminados || []))
      .catch(() => setEliminados([]));
  }, [columna, id, version]);

  if (eliminados.length === 0) return null;

  return (
    <details className="card p-3 mb-4 small">
      <summary className="fw-semibold">Documentos eliminados ({eliminados.length})</summary>
      <ul className="mb-0 mt-2">
        {eliminados.map((e) => (
          <li key={e.id} className="mb-1">
            <strong>{e.tipo_documento || 'Documento'}</strong> ·{' '}
            {new Date(e.eliminado_en).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })} ·{' '}
            {e.eliminado_por}
            <div className="text-muted">Motivo: {e.motivo}</div>
          </li>
        ))}
      </ul>
    </details>
  );
}
