// ============================================================
// PÁGINA: /ver-documento/[id]  — Visor de un documento (solo ver).
// Lo usa el perfil SST: muestra el PDF sin la barra del visor (sin
// botones de descargar ni imprimir) y las imágenes sin menú de clic
// derecho. El enlace al archivo es firmado y vence en 60 s.
//
// OJO: esto evita la descarga "normal" desde la aplicación, pero ningún
// navegador impide del todo guardar lo que se ve en pantalla (captura
// de pantalla, herramientas de desarrollador...).
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Cargando from '@/components/Cargando';

const bloquear = (e) => e.preventDefault();

export default function PaginaVerDocumento() {
  const { id } = useParams();
  const [archivo, setArchivo] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let vigente = true;
    fetch(`/api/documentos/${id}/archivo?modo=vista`, { cache: 'no-store' })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo abrir el documento.');
        if (vigente) setArchivo(data);
      })
      .catch((err) => vigente && setError(err.message));
    return () => { vigente = false; };
  }, [id]);

  // Ctrl+S / Ctrl+P sobre la página (no aplica dentro del visor del PDF)
  useEffect(() => {
    const teclas = (e) => {
      if ((e.ctrlKey || e.metaKey) && ['s', 'p'].includes(e.key.toLowerCase())) e.preventDefault();
    };
    window.addEventListener('keydown', teclas);
    return () => window.removeEventListener('keydown', teclas);
  }, []);

  if (error) return <div className="container py-4"><div className="alert alert-danger">{error}</div></div>;
  if (!archivo) return <div className="container py-4"><Cargando texto="Abriendo documento..." /></div>;

  return (
    <div className="container-fluid py-3" onContextMenu={bloquear} style={{ userSelect: 'none' }}>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <h5 className="mb-0">{archivo.nombre}</h5>
        <span className="badge bg-light text-dark border">Solo visualización</span>
      </div>

      {archivo.tipo === 'pdf' && (
        <iframe
          title={archivo.nombre}
          src={`${archivo.url}#toolbar=0&navpanes=0&view=FitH`}
          className="w-100 border rounded bg-white"
          style={{ height: 'calc(100vh - 140px)', minHeight: 400 }}
        />
      )}

      {archivo.tipo === 'imagen' && (
        <div className="text-center border rounded bg-white p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={archivo.url}
            alt={archivo.nombre}
            draggable={false}
            onDragStart={bloquear}
            className="img-fluid"
            style={{ maxHeight: 'calc(100vh - 160px)' }}
          />
        </div>
      )}

      {archivo.tipo === 'excel' && (
        <div className="alert alert-info">
          Este documento es un archivo de Excel y el visor solo muestra PDF e imágenes. Para revisarlo, pide a un
          administrador o coordinador que lo abra desde la ficha.
        </div>
      )}

      {archivo.tipo === 'otro' && (
        <div className="alert alert-warning">
          Este tipo de archivo no se puede mostrar en el visor. Pide a un administrador que lo suba en PDF o como imagen.
        </div>
      )}
    </div>
  );
}
