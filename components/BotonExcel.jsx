// ============================================================
// COMPONENTE: Botón "Descargar Excel" de las maestras.
// Descarga exactamente lo que se está viendo (con los filtros y la
// búsqueda aplicados). Ver lib/excel.js.
// ============================================================
'use client';

import { descargarExcel } from '@/lib/excel';

export default function BotonExcel({ nombre, columnas, filas, className = '' }) {
  const vacio = !filas || filas.length === 0;
  return (
    <button
      type="button"
      className={`btn btn-sm btn-outline-success ${className}`}
      disabled={vacio}
      title={vacio ? 'No hay registros para descargar' : `Descargar ${filas.length} registro(s) en Excel, con los filtros aplicados`}
      onClick={() => descargarExcel(nombre, columnas, filas)}
    >
      ⬇ Excel{vacio ? '' : ` (${filas.length})`}
    </button>
  );
}
