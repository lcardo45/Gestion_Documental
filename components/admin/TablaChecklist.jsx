// ============================================================
// COMPONENTE: Tabla del checklist de documentos de un registro
// (vehículo, propietario, conductor o auxiliar). Cada fila es un
// FilaChecklistDocumento; las demás props se le pasan tal cual
// (vehiculoId | conductorId | propietarioId, puedeAprobar, deQuien,
// onActualizado, onEliminado).
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import FilaChecklistDocumento from './FilaChecklistDocumento';

// Plantillas ligadas a un tipo de documento (maestra /plantillas), una
// sola consulta por página aunque haya varias tablas
let plantillasCache = null;
function usePlantillasPorTipo() {
  const [mapa, setMapa] = useState(() => plantillasCache?.mapa || null);
  useEffect(() => {
    if (!plantillasCache) {
      plantillasCache = {
        promesa: fetch('/api/plantillas')
          .then((r) => (r.ok ? r.json() : { plantillas: [] }))
          .then((d) => {
            // Un tipo puede tener varias plantillas (ej. contrato Fijos y Spot)
            const mapa = new Map();
            for (const p of d.plantillas || []) {
              if (!p.tipo_documento_id) continue;
              mapa.set(p.tipo_documento_id, [...(mapa.get(p.tipo_documento_id) || []), p]);
            }
            return mapa;
          })
          .catch(() => new Map()),
      };
      plantillasCache.promesa.then((m) => (plantillasCache.mapa = m));
    }
    let vigente = true;
    plantillasCache.promesa.then((m) => vigente && setMapa(m));
    return () => {
      vigente = false;
    };
  }, []);
  return mapa;
}

export default function TablaChecklist({ titulo, filas, nota, sinTarjeta = false, ...propsFila }) {
  const plantillas = usePlantillasPorTipo();
  const tabla = (
    <div className="table-responsive">
      <table className="table table-sm align-middle mb-0">
        <thead className="table-light">
          <tr>
            <th>Documento</th>
            <th>Estado</th>
            <th>Fecha de vencimiento</th>
            <th>Archivo</th>
            <th>Revisión</th>
          </tr>
        </thead>
        <tbody>
          {filas.length === 0 && (
            <tr>
              <td colSpan="5" className="text-muted text-center py-3">No hay documentos para mostrar.</td>
            </tr>
          )}
          {filas.map((fila) => (
            <FilaChecklistDocumento
              key={`${fila.tipo_documento.id}-${fila.tercero_autorizado_id || ''}-${fila.documento?.id || 'sin'}`}
              fila={fila}
              plantilla={
                // Los del tercero autorizado usan la plantilla de su equivalente del propietario
                plantillas?.get(fila.tipo_documento.id) || plantillas?.get(fila.tipo_documento.tipo_base_id) || null
              }
              {...propsFila}
            />
          ))}
        </tbody>
      </table>
    </div>
  );

  if (sinTarjeta) return tabla;
  return (
    <div className="card p-3 mb-4">
      {titulo && <h6 className="mb-1">{titulo}</h6>}
      {nota && <div className="small text-muted mb-2">{nota}</div>}
      {!nota && titulo && <div className="mb-2" />}
      {tabla}
    </div>
  );
}
