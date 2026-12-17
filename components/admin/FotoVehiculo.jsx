// ============================================================
// COMPONENTE: Foto actual del vehículo (documento "Foto").
// Muestra la foto más reciente en la ficha del vehículo. Se sube y se
// reemplaza como cualquier documento, en la tabla "Documentos del vehículo".
// Si el archivo es un PDF, se muestra un enlace para abrirlo.
// ============================================================
'use client';

import { useEffect, useState } from 'react';

export const NOMBRE_TIPO_FOTO = 'foto';

/** La fila "Foto" del checklist del vehículo, o null. */
export function filaFoto(checklist) {
  return (
    (checklist || []).find(
      (f) => f.tipo_documento?.aplica_a === 'vehiculo' && String(f.tipo_documento?.nombre || '').trim().toLowerCase() === NOMBRE_TIPO_FOTO
    ) || null
  );
}

const fecha = (iso) => (iso ? new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export default function FotoVehiculo({ fila }) {
  const documento = fila?.documento;
  const [vista, setVista] = useState(null); // { url, tipo } | { error }

  useEffect(() => {
    if (!documento?.id) return undefined;
    let vigente = true;
    fetch(`/api/documentos/${documento.id}/archivo?modo=vista`, { cache: 'no-store' })
      .then((r) => r.json().then((d) => (r.ok ? d : { error: d.error || 'No se pudo cargar la foto.' })))
      .then((d) => vigente && setVista(d))
      .catch(() => vigente && setVista({ error: 'No se pudo cargar la foto.' }));
    return () => {
      vigente = false;
    };
  }, [documento?.id]);

  if (!fila) return null;

  const marco = { width: 220, height: 150 };

  if (!documento) {
    return (
      <div
        className="border rounded d-flex flex-column align-items-center justify-content-center text-muted small text-center p-2 bg-light"
        style={marco}
      >
        <span className="fs-3" aria-hidden="true">📷</span>
        Sin foto del vehículo.
        <span>Súbela en «Foto», en los documentos.</span>
      </div>
    );
  }

  return (
    <figure className="mb-0" style={{ width: marco.width }}>
      <a href={`/ver-documento/${documento.id}`} target="_blank" rel="noreferrer" title="Ver la foto completa">
        {vista?.tipo === 'imagen' ? (
          // eslint-disable-next-line @next/next/no-img-element -- enlace firmado temporal de Storage
          <img
            src={vista.url}
            alt="Foto actual del vehículo"
            className="border rounded"
            style={{ ...marco, objectFit: 'cover', display: 'block' }}
          />
        ) : (
          <div className="border rounded d-flex align-items-center justify-content-center small text-center p-2 bg-light" style={marco}>
            {vista?.error || (vista ? 'Ver foto del vehículo' : 'Cargando foto...')}
          </div>
        )}
      </a>
      <figcaption className="small text-muted mt-1">Foto del {fecha(documento.creado_en)}</figcaption>
    </figure>
  );
}
