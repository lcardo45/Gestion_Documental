// ============================================================
// PÁGINA: /admin/vehiculos
// Lista de vehículos con:
//   - Buscador por placa + filtro de operación / regional
//   - Botón "Reasignar" (conductor/auxiliar/propietario/negocio, fácil y rápido)
//   - Enlace al checklist de documentos de cada vehículo
//   - Pasar a Spot (admin / coordinador). Se reactivan desde
//     Control de operaciones > Spot.
//   - /admin/vehiculos?placa=ABC123 abre con esa placa buscada (desde el
//     aviso de "placa ya registrada" de los formularios de registro).
// ============================================================
'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import PanelReasignacion from '@/components/admin/PanelReasignacion';
import FiltroRegional, { useFiltroRegional, filtroAParams } from '@/components/FiltroRegional';
import { pedirMotivoSpot } from '@/lib/spotCliente';
import { AMBIENTES } from '@/lib/ambientes';
import Cargando from '@/components/Cargando';
import BotonExcel from '@/components/BotonExcel';
import { fechaExcel } from '@/lib/excel';
import { RESULTADOS_VALIDITI_TEXTO } from '@/lib/textosValiditi';

const ETIQUETA_ESTADO = {
  pendiente: { texto: '1. Validar antecedentes', clase: 'bg-warning text-dark' },
  en_revision: { texto: '2. Validiti ✓', clase: 'bg-info text-dark' },
  revision_adm: { texto: '3. En revisión (Servicios ADM)', clase: 'bg-primary' },
  aprobado: { texto: 'Aprobado', clase: 'bg-success' },
  rechazado: { texto: 'Rechazado', clase: 'bg-danger' },
};

// Columnas del Excel de la maestra de vehículos
const COLUMNAS_EXCEL = [
  { titulo: 'Placa', valor: (v) => v.placa },
  { titulo: 'Etapa', valor: (v) => ETIQUETA_ESTADO[v.estado_validacion]?.texto || v.estado_validacion },
  { titulo: 'Operación', valor: (v) => v.negocios?.nombre || '' },
  { titulo: 'Regional', valor: (v) => v.negocios?.ciudad || '' },
  { titulo: 'Tipo de vehículo', valor: (v) => v.tipo_vehiculo },
  { titulo: 'Tipo de servicio', valor: (v) => v.tipo_servicio },
  { titulo: 'Ambiente', valor: (v) => v.ambiente },
  { titulo: 'Marca', valor: (v) => v.marca },
  { titulo: 'Modelo', valor: (v) => v.modelo },
  { titulo: 'Código SAP', valor: (v) => v.codigo_sap },
  { titulo: 'Volumen (m³)', valor: (v) => v.volumen_m3, tipo: 'numero' },
  { titulo: 'Capacidad de carga (kg)', valor: (v) => v.capacidad_carga_kg, tipo: 'numero' },
  { titulo: 'Kilometraje actual', valor: (v) => v.kilometraje_actual, tipo: 'numero' },
  { titulo: 'Remolque', valor: (v) => (v.remolques ? `${v.remolques.placa} (${v.remolques.tipo || ''})` : '') },
  { titulo: 'Propietario', valor: (v) => v.propietarios?.nombre_completo },
  { titulo: 'Cédula propietario', valor: (v) => v.propietarios?.numero_documento },
  { titulo: 'Contacto propietario', valor: (v) => v.propietarios?.contacto },
  { titulo: 'Ciudad propietario', valor: (v) => v.propietarios?.ciudad_residencia },
  { titulo: 'Conductor', valor: (v) => v.conductores?.nombre_completo },
  { titulo: 'Cédula conductor', valor: (v) => v.conductores?.numero_documento },
  { titulo: 'Teléfono conductor', valor: (v) => v.conductores?.telefono },
  { titulo: 'Auxiliar', valor: (v) => v.auxiliar?.nombre_completo },
  { titulo: 'Cédula auxiliar', valor: (v) => v.auxiliar?.numero_documento },
  { titulo: 'Validiti vehículo', valor: (v) => RESULTADOS_VALIDITI_TEXTO[v.validiti_resultado] || v.validiti_resultado },
  { titulo: 'Creado en el CAM', valor: (v) => (v.creado_cam ? 'Sí' : 'No') },
  { titulo: 'Fecha de registro', valor: (v) => fechaExcel(v.creado_en) },
];

export default function PaginaVehiculos() {
  const [vehiculos, setVehiculos] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [placaAplicada, setPlacaAplicada] = useState('');
  const [vehiculoReasignando, setVehiculoReasignando] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [miSesion, setMiSesion] = useState(null);
  const [error, setError] = useState('');
  const { filtro, setFiltro, listo } = useFiltroRegional();

  useEffect(() => {
    fetch('/api/auth/me').then((r) => (r.ok ? r.json() : null)).then(setMiSesion);
    // Viene del aviso "placa ya registrada": abrimos con esa placa buscada
    const placa = new URLSearchParams(window.location.search).get('placa');
    if (placa) {
      setBusqueda(placa);
      setPlacaAplicada(placa);
    }
  }, []);

  const cargarVehiculos = useCallback(async () => {
    if (!listo) return;
    setCargando(true);
    const params = filtroAParams(filtro);
    if (placaAplicada) params.set('placa', placaAplicada);
    const resp = await fetch(`/api/vehiculos?${params}`, { cache: 'no-store' });
    const data = await resp.json();
    setVehiculos(data.vehiculos || []);
    setCargando(false);
  }, [filtro, listo, placaAplicada]);

  useEffect(() => { cargarVehiculos(); }, [cargarVehiculos]);

  function buscar(e) {
    e.preventDefault();
    setPlacaAplicada(busqueda.trim());
  }

  async function ocultar(v) {
    const motivo = await pedirMotivoSpot(`la placa ${v.placa}`, `/api/control-operaciones/${v.id}/vencidos`);
    if (motivo === null) return;
    setError('');
    const resp = await fetch(`/api/control-operaciones/${v.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'ocultar', motivo }),
    });
    const data = await resp.json();
    if (!resp.ok) return setError(data.error || 'No se pudo pasar el vehículo a Spot.');
    setVehiculos((lista) => lista.filter((x) => x.id !== v.id));
  }

  // Ambiente editable desde la lista (para completar los que llegaron sin él)
  const [guardandoAmbiente, setGuardandoAmbiente] = useState(null);
  async function cambiarAmbiente(v, ambiente) {
    if (!ambiente || ambiente === v.ambiente) return;
    setError('');
    setGuardandoAmbiente(v.id);
    try {
      const resp = await fetch(`/api/vehiculos/${v.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ambiente }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo guardar el ambiente.');
      setVehiculos((lista) => lista.map((x) => (x.id === v.id ? { ...x, ambiente: data.vehiculo?.ambiente ?? ambiente } : x)));
    } catch (err) {
      setError(`${v.placa}: ${err.message}`);
    } finally {
      setGuardandoAmbiente(null);
    }
  }

  const puedeOcultar = ['admin', 'coordinador'].includes(miSesion?.rol);

  return (
    <div className="container py-4">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <h2 className="mb-0">Vehículos</h2>
        <Link href="/admin/vehiculos/nuevo" className="btn btn-primary">+ Registrar vehículo</Link>
      </div>

      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
        <form className="d-flex gap-2 flex-grow-1" style={{ maxWidth: 480 }} onSubmit={buscar}>
          <input
            className="form-control"
            placeholder="Buscar por placa..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
          <button className="btn btn-outline-secondary" type="submit">Buscar</button>
        </form>
        <div className="d-flex flex-wrap align-items-end gap-2">
          <FiltroRegional filtro={filtro} onCambiar={setFiltro} />
          <BotonExcel nombre="Vehiculos" columnas={COLUMNAS_EXCEL} filas={cargando ? [] : vehiculos} />
        </div>
      </div>

      {error && <div className="alert alert-danger py-2">{error}</div>}

      {vehiculoReasignando && (
        <PanelReasignacion
          vehiculo={vehiculoReasignando}
          onCerrar={() => setVehiculoReasignando(null)}
          onGuardado={() => { setVehiculoReasignando(null); cargarVehiculos(); }}
        />
      )}

      {cargando ? (
        <Cargando texto="Cargando..." />
      ) : (
        <div className="table-responsive">
          <table className="table table-hover align-middle">
            <thead className="table-light">
              <tr>
                <th>Placa</th>
                <th>Conductor</th>
                <th>Negocio</th>
                <th>Ambiente</th>
                <th>Estado</th>
                <th className="text-end">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {vehiculos.length === 0 && (
                <tr>
                  <td colSpan="6" className="text-muted text-center py-3">
                    No hay vehículos para el filtro seleccionado.
                    {placaAplicada && (
                      <div className="small mt-1">
                        Si la placa ya está registrada y no aparece aquí, puede estar en <strong>Spot</strong> (Control de operaciones → Spot) o en otra operación.
                      </div>
                    )}
                  </td>
                </tr>
              )}
              {vehiculos.map((v) => {
                const estado = ETIQUETA_ESTADO[v.estado_validacion] || { texto: v.estado_validacion, clase: 'bg-secondary' };
                return (
                  <tr key={v.id}>
                    <td><strong>{v.placa}</strong></td>
                    <td>
                      {v.conductores?.nombre_completo || <span className="text-muted">Sin asignar</span>}
                      {v.auxiliar && <div className="small text-muted">Auxiliar: {v.auxiliar.nombre_completo}</div>}
                      {v.remolques && <div className="small text-muted">Remolque: {v.remolques.placa} ({v.remolques.tipo})</div>}
                    </td>
                    <td>
                      {v.negocios
                        ? `${v.negocios.nombre}`
                        : <span className="text-muted">Sin negocio fijo</span>}
                    </td>
                    <td style={{ minWidth: 140 }}>
                      <select
                        className={`form-select form-select-sm ${v.ambiente ? '' : 'border-warning'}`}
                        aria-label={`Ambiente de ${v.placa}`}
                        value={v.ambiente || ''}
                        disabled={guardandoAmbiente === v.id}
                        onChange={(e) => cambiarAmbiente(v, e.target.value)}
                      >
                        <option value="" disabled>Sin definir</option>
                        {AMBIENTES.map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                    </td>
                    <td><span className={`badge ${estado.clase}`}>{estado.texto}</span></td>
                    <td className="text-end text-nowrap">
                      <button
                        className="btn btn-sm btn-outline-primary me-2"
                        onClick={() => setVehiculoReasignando(v)}
                      >
                        Reasignar
                      </button>
                      <Link href={`/admin/vehiculos/${v.id}/documentos`} className="btn btn-sm btn-outline-secondary me-2">
                        Ficha y documentos
                      </Link>
                      {puedeOcultar && (
                        <button className="btn btn-sm btn-outline-dark" onClick={() => ocultar(v)} title="Trabaja de vez en cuando: sin alertas">
                          Pasar a Spot
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
