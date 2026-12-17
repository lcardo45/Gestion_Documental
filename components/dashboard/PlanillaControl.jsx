// ============================================================
// COMPONENTE: Planilla de control (dashboard)
// Una fila por vehículo: placa, conductor, propietario y sus
// documentos en 4 listas (pendientes, rechazados, aprobados con días
// restantes, vencidos con días vencidos). Responde a los mismos
// filtros que el resto del dashboard.
// Cada documento que tiene archivo es un enlace: se abre en otra pestaña.
// soloLectura (perfil SST): la placa lleva a la hoja de vida en solo
// lectura (/dashboard/hoja-de-vida/[id]), los documentos se abren en el
// visor sin descarga y no se muestra la columna del PDF de Validiti.
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Cargando from '@/components/Cargando';

// Mucha información por vehículo: de a 5 a la vez
const POR_PAGINA = 5;
const VISIBLES_POR_LISTA = 4;

const ROL = { vehiculo: 'Veh.', propietario: 'Prop.', conductor: 'Cond.' };

function textoDias(lista, dias) {
  if (dias === null || dias === undefined) return lista === 'aprobados' ? 'sin vencimiento' : null;
  if (dias < 0) return `${Math.abs(dias)} d vencido`;
  if (dias === 0) return 'vence hoy';
  return `${dias} d`;
}

function claseDias(lista, dias) {
  if (lista === 'vencidos') return 'bg-danger';
  if (dias === null || dias === undefined) return 'bg-light text-muted border';
  if (dias <= 3) return 'bg-danger-subtle text-danger-emphasis border border-danger-subtle';
  if (dias <= 7) return 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
  return 'bg-success-subtle text-success-emphasis border border-success-subtle';
}

function ListaDocumentos({ lista, items, soloLectura }) {
  const [abierta, setAbierta] = useState(false);
  if (!items.length) return <span className="text-muted">—</span>;
  const visibles = abierta ? items : items.slice(0, VISIBLES_POR_LISTA);

  return (
    <ul className="list-unstyled mb-0" style={{ fontSize: '0.8rem' }}>
      {visibles.map((d) => {
        const dias = textoDias(lista, d.dias);
        return (
          <li key={`${d.tipo_documento_id}-${d.aplica_a}`} className="d-flex flex-wrap align-items-center gap-1 mb-1">
            {d.documento_id ? (
              <a
                href={soloLectura ? `/ver-documento/${d.documento_id}` : `/api/documentos/${d.documento_id}/archivo`}
                target="_blank"
                rel="noopener noreferrer"
                title={d.detalle ? `${d.detalle} · abrir en otra pestaña` : 'Abrir el documento en otra pestaña'}
              >
                {d.nombre}
              </a>
            ) : (
              <span title={d.detalle || 'Sin archivo'}>{d.nombre}</span>
            )}
            <span className="text-muted" style={{ fontSize: '0.7rem' }}>{ROL[d.aplica_a]}</span>
            {lista === 'pendientes' && d.detalle && (
              <span className="badge bg-light text-dark border fw-normal">{d.detalle}</span>
            )}
            {dias && (lista === 'aprobados' || lista === 'vencidos') && (
              <span className={`badge fw-normal ${claseDias(lista, d.dias)}`} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {dias}
              </span>
            )}
          </li>
        );
      })}
      {items.length > VISIBLES_POR_LISTA && (
        <li>
          <button type="button" className="btn btn-link btn-sm p-0" style={{ fontSize: '0.75rem' }} onClick={() => setAbierta((x) => !x)}>
            {abierta ? 'Ver menos' : `+${items.length - VISIBLES_POR_LISTA} más`}
          </button>
        </li>
      )}
    </ul>
  );
}

export default function PlanillaControl({ datos, cargando, urlDescarga, soloLectura = false }) {
  const [pagina, setPagina] = useState(0);
  const filas = datos?.filas || [];
  const totales = datos?.totales;

  // Al cambiar los filtros volvemos a la primera página
  useEffect(() => setPagina(0), [datos]);

  const totalPaginas = Math.max(1, Math.ceil(filas.length / POR_PAGINA));
  const visibles = filas.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);

  return (
    <div className="card border-0 shadow-sm p-3 mb-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h6 className="fw-bold mb-0">Planilla de control</h6>
          {totales && (
            <div className="d-flex flex-wrap gap-2 mt-1 small">
              <span className="text-muted">{totales.vehiculos} vehículo(s)</span>
              <span className="badge bg-warning text-dark">{totales.pendientes} pendientes</span>
              <span className="badge bg-secondary">{totales.rechazados} rechazados</span>
              <span className="badge bg-success">{totales.aprobados} aprobados</span>
              <span className="badge bg-danger">{totales.vencidos} vencidos</span>
            </div>
          )}
        </div>
        {urlDescarga && (
          <a
            className="btn btn-sm btn-outline-secondary"
            href={urlDescarga}
            title="Plantilla en Excel con el estado de los documentos de todos los vehículos filtrados"
          >
            ⬇ Planilla (Excel)
          </a>
        )}
      </div>

      {cargando ? (
        <Cargando texto="Cargando planilla..." compacto />
      ) : filas.length === 0 ? (
        <div className="alert alert-light border mb-0">No hay vehículos para los filtros seleccionados.</div>
      ) : (
        <>
          <div className="table-responsive">
            <table className="table table-sm align-top mb-0">
              <thead className="table-light">
                <tr>
                  <th>Placa</th>
                  {!soloLectura && <th>Hoja de vida</th>}
                  <th>Conductor</th>
                  <th>Propietario</th>
                  <th className="text-warning-emphasis">Pendientes</th>
                  <th>Rechazados</th>
                  <th className="text-success">Aprobados (días restantes)</th>
                  <th className="text-danger">Vencidos (días vencido)</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((f) => (
                  <tr key={f.vehiculo_id}>
                    <td className="text-nowrap">
                      <Link
                        href={soloLectura ? `/dashboard/hoja-de-vida/${f.vehiculo_id}` : `/admin/control-operaciones/${f.vehiculo_id}`}
                        className="fw-bold text-decoration-none"
                        title="Ver la hoja de vida"
                      >
                        {f.placa}
                      </Link>
                      {f.negocio && <div className="text-muted" style={{ fontSize: '0.75rem' }}>{f.negocio}</div>}
                      {f.spot && <span className="badge bg-secondary">Spot</span>}
                    </td>
                    {!soloLectura && <td className="small text-nowrap">
                      {f.tiene_hdv ? (
                        <a
                          href={`/api/validiti/pdf?entidad=vehiculo&id=${f.vehiculo_id}&grupo=1`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="PDF de Validiti del grupo (vehículo, propietario y conductor)"
                        >
                          📄 Ver PDF
                        </a>
                      ) : (
                        <span className="text-muted" title="Aún no hay consulta de Validiti con PDF">Sin consulta</span>
                      )}
                    </td>}
                    <td className="small">{f.conductor || <span className="text-muted">Sin asignar</span>}</td>
                    <td className="small">{f.propietario || <span className="text-muted">Sin asignar</span>}</td>
                    <td style={{ minWidth: 170 }}><ListaDocumentos lista="pendientes" items={f.pendientes} soloLectura={soloLectura} /></td>
                    <td style={{ minWidth: 150 }}><ListaDocumentos lista="rechazados" items={f.rechazados} soloLectura={soloLectura} /></td>
                    <td style={{ minWidth: 190 }}><ListaDocumentos lista="aprobados" items={f.aprobados} soloLectura={soloLectura} /></td>
                    <td style={{ minWidth: 170 }}><ListaDocumentos lista="vencidos" items={f.vencidos} soloLectura={soloLectura} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPaginas > 1 && (
            <div className="d-flex justify-content-end align-items-center gap-2 mt-2 small">
              <button className="btn btn-sm btn-outline-secondary" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>
                ← Anterior
              </button>
              <span className="text-muted">Página {pagina + 1} de {totalPaginas}</span>
              <button
                className="btn btn-sm btn-outline-secondary"
                disabled={pagina >= totalPaginas - 1}
                onClick={() => setPagina((p) => p + 1)}
              >
                Siguiente →
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
