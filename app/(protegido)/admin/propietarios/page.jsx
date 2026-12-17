// ============================================================
// PÁGINA: /admin/propietarios  (maestra de propietarios)
// Lista de propietarios con sus vehículos (un enlace por cada uno, si
// tiene varios), el contador de documentos y el acceso a su ficha.
// Los propietarios se crean al registrar un vehículo (/registro o
// Vehículos → Registrar vehículo).
// ============================================================
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import FiltroRegional, { useFiltroRegional, filtroAParams } from '@/components/FiltroRegional';
import Cargando from '@/components/Cargando';
import BotonExcel from '@/components/BotonExcel';
import { fechaExcel } from '@/lib/excel';

const ETAPA = { pendiente: 'Pendiente', en_revision: 'En revisión', aprobado: 'Aprobado', rechazado: 'Rechazado' };
const operacionesDe = (p) =>
  Array.from(new Set((p.vehiculos || []).filter((v) => v.negocios).map((v) => `${v.negocios.nombre} (${v.negocios.ciudad})`))).join(', ');

// Columnas del Excel de la maestra de propietarios
const COLUMNAS_EXCEL = [
  { titulo: 'Propietario', valor: (p) => p.nombre_completo },
  { titulo: 'Cédula / NIT', valor: (p) => p.numero_documento },
  { titulo: 'Contacto', valor: (p) => p.contacto },
  { titulo: 'Correo', valor: (p) => p.correo },
  { titulo: 'Ciudad de residencia', valor: (p) => p.ciudad_residencia },
  { titulo: 'Código SAP', valor: (p) => p.codigo_sap },
  { titulo: 'Estado', valor: (p) => ETAPA[p.estado_validacion] || p.estado_validacion },
  { titulo: 'Vehículos activos', valor: (p) => (p.vehiculos || []).length, tipo: 'numero' },
  { titulo: 'Placas', valor: (p) => (p.vehiculos || []).map((v) => v.placa).join(', ') },
  { titulo: 'Operaciones', valor: operacionesDe },
  { titulo: 'Documentos obligatorios', valor: (p) => p.resumen_documentos?.total, tipo: 'numero' },
  { titulo: 'Documentos aprobados', valor: (p) => p.resumen_documentos?.aprobados, tipo: 'numero' },
  { titulo: 'Documentos pendientes', valor: (p) => p.resumen_documentos?.pendientes, tipo: 'numero' },
  { titulo: 'Fecha de registro', valor: (p) => fechaExcel(p.creado_en) },
];

export default function PaginaPropietarios() {
  const [propietarios, setPropietarios] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const { filtro, setFiltro, listo } = useFiltroRegional();

  const cargar = useCallback(async () => {
    if (!listo) return;
    setCargando(true);
    setError('');
    try {
      const params = filtroAParams(filtro);
      params.set('lista', '1');
      const resp = await fetch(`/api/propietarios?${params}`, { cache: 'no-store' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudieron cargar los propietarios.');
      setPropietarios(data.propietarios || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [filtro, listo]);

  useEffect(() => { cargar(); }, [cargar]);

  const texto = busqueda.trim().toUpperCase();
  const filas = useMemo(
    () =>
      propietarios.filter(
        (p) =>
          !texto ||
          p.nombre_completo?.toUpperCase().includes(texto) ||
          p.numero_documento?.includes(texto) ||
          p.codigo_sap?.toUpperCase().includes(texto) ||
          p.vehiculos?.some((v) => v.placa?.includes(texto))
      ),
    [propietarios, texto]
  );

  return (
    <div className="container-fluid py-4 px-4">
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-3">
        <div>
          <h2 className="fw-bold mb-0">Propietarios</h2>
          <p className="text-muted small mb-0">
            Dueños de los vehículos. Sus documentos siempre los aprueba un administrador.
          </p>
        </div>
        <div className="d-flex flex-wrap align-items-end gap-2">
          <div>
            <label className="form-label small mb-1 fw-semibold" htmlFor="buscar-propietario">Buscar</label>
            <input
              id="buscar-propietario"
              className="form-control form-control-sm"
              placeholder="Nombre, cédula, SAP o placa"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>
          <FiltroRegional filtro={filtro} onCambiar={setFiltro} />
          <BotonExcel nombre="Propietarios" columnas={COLUMNAS_EXCEL} filas={cargando ? [] : filas} />
        </div>
      </div>

      {error && <div className="alert alert-danger py-2">{error}</div>}

      {cargando ? (
        <Cargando texto="Cargando propietarios..." />
      ) : filas.length === 0 ? (
        <div className="alert alert-light border">No hay propietarios para el filtro seleccionado.</div>
      ) : (
        <div className="card border-0 shadow-sm">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>Propietario</th>
                  <th>Vehículos</th>
                  <th>Documentos</th>
                  <th className="text-end">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((p) => {
                  const r = p.resumen_documentos;
                  return (
                    <tr key={p.id}>
                      <td className="small">
                        <div className="fw-bold text-primary">{p.nombre_completo}</div>
                        <div className="text-muted">C.C. {p.numero_documento}</div>
                        {p.contacto && <div className="text-muted">{p.contacto}</div>}
                        {p.ciudad_residencia && <div className="text-muted">📍 {p.ciudad_residencia}</div>}
                        {p.codigo_sap && <div className="text-muted">SAP: {p.codigo_sap}</div>}
                      </td>
                      <td className="small">
                        {p.vehiculos?.length ? (
                          <div className="d-flex flex-wrap gap-1">
                            {p.vehiculos.map((v) => (
                              <Link
                                key={v.id}
                                href={`/admin/vehiculos/${v.id}/documentos`}
                                className="badge bg-light text-dark border text-decoration-none"
                                title={v.negocios ? `${v.negocios.nombre} (${v.negocios.ciudad})` : 'Sin operación'}
                              >
                                {v.placa}
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted">Sin vehículos activos</span>
                        )}
                      </td>
                      <td className="small">
                        {r && r.total > 0 ? (
                          <>
                            {r.completo ? (
                              <span className="badge bg-success">✓ Completos ({r.total})</span>
                            ) : (
                              <span className="badge bg-warning text-dark">{r.pendientes} pendiente(s)</span>
                            )}
                            <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                              {r.aprobados}/{r.total} aprobados · {r.por_aprobar} por revisar · {r.falta + r.rechazado + r.vencido} por subir
                            </div>
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="text-end">
                        <Link href={`/admin/propietarios/${p.id}`} className="btn btn-sm btn-outline-secondary">
                          Ficha y documentos
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
