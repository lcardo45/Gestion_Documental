// ============================================================
// COMPONENTE: Seguimiento de ruta (dashboard, encima de la planilla)
// Une Celuweb (inicio de labores, clientes, documentos) y ControlT
// (estado, avance, GPS, alarmas) por número de transporte, y muestra el
// costo por servir con el costo de la ruta de SAP.
//
// - Responde a los mismos filtros del dashboard (`parametros`).
// - Muestra 5 viajes; los demás con scroll dentro de la tarjeta.
// - En vivo se renueva cada 15 minutos (el servidor comparte los datos
//   entre todos); solo mientras la pestaña está visible.
// - "Día" permite ver viajes de días anteriores (historial).
// - Admin / coordinador: "Costos SAP" para copiar los transportes sin
//   costo (para VT12) y subir el Excel que exporta VT12.
// ============================================================
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Cargando from '@/components/Cargando';
import BotonExcel from '@/components/BotonExcel';
import { fechaExcel } from '@/lib/excel';

const ESTADOS = {
  inconsistente: { texto: 'Inconsistente', clase: 'bg-danger' },
  en_curso: { texto: 'En curso', clase: 'bg-success' },
  sin_iniciar: { texto: 'Sin iniciar', clase: 'bg-warning text-dark' },
  terminado: { texto: 'Terminado', clase: 'bg-secondary' },
};

const NIVEL_COSTO = {
  optimo: { texto: 'Óptimo', clase: 'bg-success' },
  alto: { texto: 'Muy alto', clase: 'bg-warning text-dark' },
  mal_planeado: { texto: 'Mal planeado', clase: 'bg-danger' },
};

const ALTO_FILA_PX = 66; // 5 filas visibles, las demás con scroll

const hora = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }) : '';
const fechaHora = (iso) =>
  iso
    ? new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' })
    : '';
const pesos = (n) =>
  n == null ? '' : n >= 1e6 ? `$${(n / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : `$${Math.round(n).toLocaleString('es-CO')}`;

function hace(iso) {
  if (!iso) return 'sin GPS';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 60) return `hace ${Math.max(min, 0)} min`;
  if (min < 48 * 60) return `hace ${Math.round(min / 60)} h`;
  return `hace ${Math.round(min / 1440)} días`;
}

function hoyColombia() {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

// Columnas del Excel del seguimiento
const COLUMNAS_EXCEL = [
  { titulo: 'Fecha', valor: (v) => v.fecha },
  { titulo: 'Estado', valor: (v) => ESTADOS[v.estado]?.texto || v.estado },
  { titulo: 'Placa', valor: (v) => v.placa },
  { titulo: 'Transporte', valor: (v) => v.transporte },
  { titulo: 'Operación', valor: (v) => v.negocio },
  { titulo: 'Negocio Celuweb', valor: (v) => v.negocio_celuweb },
  { titulo: 'Conductor', valor: (v) => v.conductor },
  { titulo: 'Inicio de labores', valor: (v) => fechaHora(v.inicio) },
  { titulo: 'Fin de labores', valor: (v) => fechaHora(v.fin) },
  { titulo: 'Clientes', valor: (v) => v.clientes_total, tipo: 'numero' },
  { titulo: 'Clientes visitados', valor: (v) => v.clientes_visitados, tipo: 'numero' },
  { titulo: 'Documentos', valor: (v) => v.docs_total, tipo: 'numero' },
  { titulo: 'Documentos gestionados', valor: (v) => v.docs_gestionados, tipo: 'numero' },
  { titulo: 'Documentos con novedad', valor: (v) => v.docs_novedad, tipo: 'numero' },
  { titulo: 'Valor a entregar (facturas)', valor: (v) => v.valor_entregar, tipo: 'numero' },
  { titulo: 'Valor gestionado', valor: (v) => v.valor_gestionado, tipo: 'numero' },
  { titulo: 'Costo de la ruta (SAP)', valor: (v) => v.costo_ruta, tipo: 'numero' },
  { titulo: 'Costo por servir (%)', valor: (v) => v.costo_servir?.porcentaje, tipo: 'numero' },
  { titulo: 'Nivel costo por servir', valor: (v) => NIVEL_COSTO[v.costo_servir?.nivel]?.texto || '' },
  { titulo: 'ControlT estado', valor: (v) => v.controlt_estado },
  { titulo: 'ControlT avance (%)', valor: (v) => v.controlt_avance, tipo: 'numero' },
  { titulo: 'Último GPS', valor: (v) => fechaHora(v.controlt_gps_en) },
  { titulo: 'Alertas', valor: (v) => (v.alertas || []).join(' · ') },
];

export default function SeguimientoRuta({ parametros, listo, puedeCargarCostos = false }) {
  const [fecha, setFecha] = useState(''); // '' = hoy en vivo
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [filtroEstado, setFiltroEstado] = useState('');
  const [verCostos, setVerCostos] = useState(false);
  const consultaActual = useRef(0);

  const cargar = useCallback(
    async (silenciosa = false) => {
      const id = ++consultaActual.current;
      if (!silenciosa) setCargando(true);
      const params = new URLSearchParams(parametros);
      if (fecha) params.set('fecha', fecha);
      try {
        const resp = await fetch(`/api/dashboard/seguimiento-ruta?${params}`, { cache: 'no-store' });
        const d = await resp.json();
        if (id !== consultaActual.current) return;
        if (!resp.ok) {
          if (!silenciosa) setDatos({ error: d.error || 'No se pudo cargar el seguimiento.' });
        } else {
          setDatos(d);
        }
      } catch {
        if (id === consultaActual.current && !silenciosa) setDatos({ error: 'No se pudo cargar el seguimiento.' });
      } finally {
        if (id === consultaActual.current) setCargando(false);
      }
    },
    [parametros, fecha]
  );

  useEffect(() => {
    if (listo) cargar();
  }, [listo, cargar]);

  // En vivo: se pide de nuevo cuando los datos del servidor cumplen 15 minutos
  useEffect(() => {
    if (!datos?.enVivo || !datos.actualizadoEn) return undefined;
    const minutos = datos.minutosCache || 15;
    const intervalo = setInterval(() => {
      const vencido = Date.now() >= Date.parse(datos.actualizadoEn) + minutos * 60000;
      if (vencido && document.visibilityState === 'visible') cargar(true);
    }, 60000);
    return () => clearInterval(intervalo);
  }, [datos, cargar]);

  const viajes = useMemo(() => datos?.viajes || [], [datos]);
  const visibles = useMemo(() => (filtroEstado ? viajes.filter((v) => v.estado === filtroEstado) : viajes), [viajes, filtroEstado]);
  const r = datos?.resumen;
  const efectividad = r?.clientes_total ? Math.round((r.clientes_visitados / r.clientes_total) * 100) : null;

  return (
    <div className="card border-0 shadow-sm p-3 mb-4">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
        <div>
          <h6 className="fw-bold mb-0">Seguimiento de ruta</h6>
          <div className="small text-muted">
            Celuweb + ControlT por número de transporte.{' '}
            {datos?.enVivo && datos.actualizadoEn && (
              <>Datos de las {hora(datos.actualizadoEn)}; se actualizan cada {datos.minutosCache || 15} minutos.</>
            )}
            {datos && !datos.enVivo && datos.fecha && <>Historial del {datos.fecha}.</>}
          </div>
        </div>
        <div className="d-flex flex-wrap align-items-end gap-2">
          <div>
            <label className="form-label small mb-1 fw-semibold" htmlFor="seguimiento-dia">Día</label>
            <input
              id="seguimiento-dia"
              type="date"
              className="form-control form-control-sm"
              max={hoyColombia()}
              value={fecha}
              onChange={(e) => setFecha(e.target.value === hoyColombia() ? '' : e.target.value)}
              title="Vacío = hoy en vivo"
            />
          </div>
          {fecha && (
            <button className="btn btn-sm btn-outline-secondary" onClick={() => setFecha('')}>Hoy (en vivo)</button>
          )}
          {puedeCargarCostos && (
            <button className={`btn btn-sm ${verCostos ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setVerCostos((x) => !x)}>
              Costos SAP
            </button>
          )}
          <BotonExcel nombre={`Seguimiento de ruta ${datos?.fecha || fechaExcel(new Date().toISOString())}`} columnas={COLUMNAS_EXCEL} filas={cargando ? [] : visibles} />
        </div>
      </div>

      {verCostos && <CargaCostos onCargado={() => cargar(true)} />}

      {r && (
        <div className="d-flex flex-wrap align-items-center gap-2 mb-2 small">
          <button
            type="button"
            className={`btn btn-sm py-0 ${filtroEstado === '' ? 'btn-dark' : 'btn-outline-dark'}`}
            onClick={() => setFiltroEstado('')}
          >
            {r.viajes} viaje(s)
          </button>
          {Object.entries(ESTADOS).map(([clave, e]) =>
            r.por_estado?.[clave] ? (
              <button
                key={clave}
                type="button"
                className={`badge border-0 ${e.clase} ${filtroEstado && filtroEstado !== clave ? 'opacity-50' : ''}`}
                onClick={() => setFiltroEstado(filtroEstado === clave ? '' : clave)}
                title="Filtrar por este estado"
              >
                {r.por_estado[clave]} {e.texto.toLowerCase()}
              </button>
            ) : null
          )}
          {efectividad !== null && (
            <span className="text-muted ms-2" title="Clientes visitados / clientes programados (Celuweb)">
              Efectividad: <strong>{efectividad}%</strong> ({r.clientes_visitados}/{r.clientes_total} clientes)
            </span>
          )}
          <span className="text-muted ms-2" title="Costo de las rutas / valor de las facturas, de los viajes que ya tienen costo de SAP">
            Costo por servir:{' '}
            {r.costo_servir ? (
              <span className={`badge ${NIVEL_COSTO[r.costo_servir.nivel].clase}`}>
                {r.costo_servir.porcentaje.toLocaleString('es-CO')}% · {NIVEL_COSTO[r.costo_servir.nivel].texto}
              </span>
            ) : (
              <span>sin costos de SAP</span>
            )}
            {r.viajes_con_costo > 0 && <span> ({r.viajes_con_costo} viaje(s) con costo)</span>}
          </span>
        </div>
      )}

      {datos?.errores?.length > 0 && (
        <div className="alert alert-warning py-1 px-2 small mb-2">{datos.errores.join(' · ')}</div>
      )}

      {cargando ? (
        <Cargando texto="Consultando Celuweb y ControlT..." compacto />
      ) : datos?.error ? (
        <div className="alert alert-danger py-2 mb-0 small">{datos.error}</div>
      ) : visibles.length === 0 ? (
        <div className="alert alert-light border mb-0 small">No hay viajes para los filtros seleccionados.</div>
      ) : (
        <div className="table-responsive border rounded" style={{ maxHeight: ALTO_FILA_PX * 5 + 38, overflowY: 'auto' }}>
          <table className="table table-sm align-middle mb-0 small">
            <thead className="table-light" style={{ position: 'sticky', top: 0, zIndex: 1 }}>
              <tr>
                <th>Estado</th>
                <th>Vehículo</th>
                <th>Celuweb</th>
                <th>Documentos</th>
                <th>ControlT</th>
                <th className="text-end">Valor · Costo x servir</th>
                <th>Alertas</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((v) => (
                <FilaViaje key={v.transporte} v={v} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!cargando && visibles.length > 5 && (
        <div className="small text-muted mt-1">Mostrando 5 de {visibles.length}; baja dentro de la tabla para ver los demás.</div>
      )}
    </div>
  );
}

function FilaViaje({ v }) {
  const e = ESTADOS[v.estado] || { texto: v.estado, clase: 'bg-secondary' };
  const efect = v.clientes_total ? Math.round(((v.clientes_visitados || 0) / v.clientes_total) * 100) : null;
  const pendientes = (v.docs_total || 0) - (v.docs_gestionados || 0);
  return (
    <tr style={{ height: ALTO_FILA_PX }}>
      <td>
        <span className={`badge ${e.clase}`}>{e.texto}</span>
      </td>
      <td className="text-nowrap">
        <div className="fw-bold">
          {v.placa} {v.spot && <span className="badge bg-secondary">Spot</span>}
        </div>
        <div className="text-muted" style={{ fontSize: '0.75rem' }}>
          Transp. {v.transporte}
          {v.negocio ? ` · ${v.negocio}` : ''}
        </div>
        {v.conductor && <div className="text-muted text-truncate" style={{ fontSize: '0.75rem', maxWidth: 220 }}>{v.conductor}</div>}
      </td>
      <td className="text-nowrap">
        {v.en_celuweb ? (
          <>
            <div>
              {v.inicio ? <>Inició {hora(v.inicio)}</> : <span className="text-muted">Sin inicio</span>}
              {v.fin && <> · terminó {hora(v.fin)}</>}
            </div>
            {v.clientes_total != null && (
              <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                {v.clientes_visitados}/{v.clientes_total} clientes{efect !== null ? ` (${efect}%)` : ''}
              </div>
            )}
          </>
        ) : (
          <span className="text-muted">No está en Celuweb</span>
        )}
      </td>
      <td className="text-nowrap">
        {v.docs_total ? (
          <>
            <div>
              {v.docs_gestionados}/{v.docs_total} gestionados
            </div>
            <div className="text-muted" style={{ fontSize: '0.75rem' }}>
              {pendientes > 0 ? `${pendientes} pendientes` : 'Todo gestionado'}
              {v.docs_novedad ? ` · ${v.docs_novedad} con novedad` : ''}
            </div>
          </>
        ) : (
          <span className="text-muted">—</span>
        )}
      </td>
      <td className="text-nowrap">
        {v.controlt_estado ? (
          <>
            <div>
              {v.controlt_estado}
              {v.controlt_avance != null ? ` · ${v.controlt_avance}%` : ''}
            </div>
            <div className={`${v.controlt_gps_en && Date.now() - Date.parse(v.controlt_gps_en) < 3 * 3600000 ? 'text-muted' : 'text-danger'}`} style={{ fontSize: '0.75rem' }}>
              GPS {hace(v.controlt_gps_en)}
            </div>
          </>
        ) : (
          <span className="text-muted">No está en ControlT</span>
        )}
      </td>
      <td className="text-end text-nowrap">
        <div>{v.valor_entregar ? pesos(v.valor_entregar) : <span className="text-muted">—</span>}</div>
        {v.costo_servir ? (
          <span
            className={`badge ${NIVEL_COSTO[v.costo_servir.nivel].clase}`}
            title={`Costo de la ruta ${pesos(v.costo_ruta)} / facturas ${pesos(v.valor_entregar)}`}
          >
            {v.costo_servir.porcentaje.toLocaleString('es-CO')}%
          </span>
        ) : (
          <div className="text-muted" style={{ fontSize: '0.75rem' }}>{v.costo_ruta ? 'sin facturas' : 'sin costo SAP'}</div>
        )}
      </td>
      <td style={{ minWidth: 220 }}>
        {v.alertas?.length ? (
          <ul className="list-unstyled mb-0" style={{ fontSize: '0.75rem' }}>
            {v.alertas.slice(0, 3).map((a) => (
              <li key={a} className="text-danger-emphasis">• {a}</li>
            ))}
            {v.alertas.length > 3 && <li className="text-muted">+{v.alertas.length - 3} más</li>}
          </ul>
        ) : (
          <span className="text-muted">—</span>
        )}
      </td>
    </tr>
  );
}

// ------------------------------------------------------------
// Costos de SAP: 1) copiar transportes sin costo  2) subir el Excel de VT12
// ------------------------------------------------------------
function CargaCostos({ onCargado }) {
  const [mensaje, setMensaje] = useState({ tipo: '', texto: '' });
  const [ocupado, setOcupado] = useState(false);

  async function copiarPendientes() {
    setOcupado(true);
    setMensaje({ tipo: '', texto: '' });
    try {
      const resp = await fetch('/api/costos-ruta?dias=7', { cache: 'no-store' });
      const d = await resp.json();
      if (!resp.ok) throw new Error(d.error || 'No se pudo leer la lista.');
      if (!d.transportes.length) {
        setMensaje({ tipo: 'success', texto: 'Todos los viajes de los últimos 7 días ya tienen costo.' });
        return;
      }
      await navigator.clipboard.writeText(d.transportes.join('\r\n'));
      setMensaje({
        tipo: 'success',
        texto: `${d.transportes.length} transporte(s) sin costo copiados. En SAP: VT12 → selección múltiple de "Nº de transporte" → "Pegar" → ejecutar → exportar a Excel, y súbelo aquí.`,
      });
    } catch (err) {
      setMensaje({ tipo: 'danger', texto: err.message });
    } finally {
      setOcupado(false);
    }
  }

  async function subir(archivo) {
    if (!archivo) return;
    setOcupado(true);
    setMensaje({ tipo: '', texto: '' });
    try {
      const resp = await fetch('/api/costos-ruta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: archivo,
      });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(d.error || 'No se pudo cargar el archivo.');
      setMensaje({ tipo: 'success', texto: d.mensaje });
      onCargado?.();
    } catch (err) {
      setMensaje({ tipo: 'danger', texto: err.message });
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="border rounded p-2 mb-2 bg-light small">
      <div className="fw-semibold mb-1">Costo de la ruta (SAP VT12 · «Valor neto»)</div>
      <div className="d-flex flex-wrap align-items-center gap-2">
        <button className="btn btn-sm btn-outline-secondary" disabled={ocupado} onClick={copiarPendientes}>
          1. Copiar transportes sin costo
        </button>
        <label className={`btn btn-sm btn-outline-success mb-0 ${ocupado ? 'disabled' : ''}`}>
          2. Subir el Excel de VT12
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            disabled={ocupado}
            onChange={(e) => {
              subir(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <span className="text-muted">
          Costo por servir = costo de la ruta / valor de las facturas · menos de 5% óptimo · 5% a 10% muy alto · más de 10% mal planeado.
        </span>
      </div>
      {mensaje.texto && <div className={`alert alert-${mensaje.tipo} py-1 px-2 mt-2 mb-0`}>{mensaje.texto}</div>}
    </div>
  );
}
