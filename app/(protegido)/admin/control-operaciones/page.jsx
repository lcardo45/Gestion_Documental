// ============================================================
// PÁGINA: /admin/control-operaciones
// Flujo de un registro (vehículo + propietario + conductor):
//   1. Validar antecedentes  Validiti respondió "aprobado con alertas" (o no
//                            hubo consulta automática): una persona revisa y
//                            marca "Verificado por Validiti", o rechaza.
//   2. Validiti ✓            Asignar operación, subir documentos y
//                            "Solicitar InfoLAFT" (correo a Servicios ADM).
//   3. En revisión           Servicios ADM marca InfoLAFT, Procuraduría y
//                            Policía, y aprueba o rechaza.
//   4. Aprobados             Aprobación de documentos y "Creado en el CAM".
//   5. Rechazados
//   Spot: vehículos que trabajan de vez en cuando (sin alertas).
// Al registrar, Validiti se consulta solo: si todo sale aprobado el registro
// arranca en la etapa 2; si sale rechazado, en Rechazados.
// "⬇ Hoja de vida" = el PDF que entrega Validiti. La hoja de vida del
// registro (placa, propietario, conductor, auxiliar y documentos por
// sección) está en /admin/control-operaciones/[id].
// ============================================================
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import FiltroRegional, { useFiltroRegional, filtroAParams } from '@/components/FiltroRegional';
import { pedirMotivoSpot, confirmarSalirDeSpot } from '@/lib/spotCliente';
import Cargando from '@/components/Cargando';
import BotonExcel from '@/components/BotonExcel';
import { fechaExcel } from '@/lib/excel';

const ETAPAS = [
  { clave: 'pendiente', titulo: '1. Validar antecedentes', color: 'bg-warning text-dark' },
  { clave: 'en_revision', titulo: '2. Validiti ✓', color: 'bg-info text-dark' },
  { clave: 'revision_adm', titulo: '3. En revisión', color: 'bg-primary' },
  { clave: 'aprobado', titulo: '4. Aprobados', color: 'bg-success' },
  { clave: 'rechazado', titulo: '5. Rechazados', color: 'bg-danger' },
];

const VALIDITI = {
  pendiente: { texto: 'Validiti: consultando...', clase: 'bg-info text-dark' },
  aprobado: { texto: 'Validiti: aprobado', clase: 'bg-success' },
  aprobado_con_alertas: { texto: 'Validiti: con alertas', clase: 'bg-warning text-dark' },
  rechazado: { texto: 'Validiti: rechazado', clase: 'bg-danger' },
  error: { texto: 'Validiti: error', clase: 'bg-secondary' },
  no_configurado: { texto: 'Validiti: sin consulta', clase: 'bg-light text-dark border' },
};

const VALIDACIONES_ADM = [
  { clave: 'infolaft', columna: 'verificado_infolaft', etiqueta: 'InfoLAFT' },
  { clave: 'procuraduria', columna: 'verificado_procuraduria', etiqueta: 'Procuraduría' },
  { clave: 'policia', columna: 'verificado_policia', etiqueta: 'Policía' },
];

const textoValiditi = (r) => (r ? VALIDITI[r]?.texto.replace('Validiti: ', '').replace('...', '') || r : '');
const siNo = (v) => (v ? 'Sí' : 'No');

// Excel de Control de operaciones: TODAS las etapas (y Spot), con la etapa en una columna
const COLUMNAS_EXCEL = [
  { titulo: 'Placa', valor: (v) => v.placa },
  { titulo: 'Etapa', valor: (v) => (v.activo === false ? 'Spot' : ETAPAS.find((e) => e.clave === v.estado_validacion)?.titulo || v.estado_validacion) },
  { titulo: 'Operación', valor: (v) => v.negocios?.nombre || '' },
  { titulo: 'Regional', valor: (v) => v.negocios?.ciudad || '' },
  { titulo: 'Tipo de vehículo', valor: (v) => v.tipo_vehiculo },
  { titulo: 'Ambiente', valor: (v) => v.ambiente },
  { titulo: 'Propietario', valor: (v) => v.propietarios?.nombre_completo },
  { titulo: 'Cédula propietario', valor: (v) => v.propietarios?.numero_documento },
  { titulo: 'Contacto propietario', valor: (v) => v.propietarios?.contacto },
  { titulo: 'Conductor', valor: (v) => v.conductores?.nombre_completo },
  { titulo: 'Cédula conductor', valor: (v) => v.conductores?.numero_documento },
  { titulo: 'Teléfono conductor', valor: (v) => v.conductores?.telefono },
  { titulo: 'Validiti vehículo', valor: (v) => textoValiditi(v.validiti_resultado) },
  { titulo: 'Validiti propietario', valor: (v) => textoValiditi(v.propietarios?.validiti_resultado) },
  { titulo: 'Validiti conductor', valor: (v) => textoValiditi(v.conductores?.validiti_resultado) },
  { titulo: 'Verificado Validiti', valor: (v) => siNo(v.verificado_validiti) },
  { titulo: 'InfoLAFT solicitado', valor: (v) => fechaExcel(v.infolaft_solicitado_en) },
  ...VALIDACIONES_ADM.map((x) => ({ titulo: x.etiqueta, valor: (v) => siNo(v[x.columna]) })),
  { titulo: 'Creado en el CAM', valor: (v) => siNo(v.creado_cam) },
  { titulo: 'Documentos pendientes', valor: (v) => v.resumen_documentos?.pendientes, tipo: 'numero' },
  { titulo: 'Observaciones', valor: (v) => v.observaciones_validacion },
  { titulo: 'Fecha de registro', valor: (v) => fechaExcel(v.creado_en) },
];

function formatoFecha(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
}

// Misma regla que lib/validiti.js (una consulta pendiente se puede repetir a los 30 min)
function puedeReconsultar(registro, dias) {
  if (!registro?.validiti_en) return true;
  const horas = (Date.now() - new Date(registro.validiti_en).getTime()) / 3600000;
  if (registro.validiti_resultado === 'pendiente') return horas > 0.5;
  if (['error', 'no_configurado'].includes(registro.validiti_resultado)) return true;
  return horas / 24 >= dias;
}

export default function PaginaControlOperaciones() {
  const [miSesion, setMiSesion] = useState(null);
  const [config, setConfig] = useState({ dias_reconsulta_validiti: 30 });
  const [vehiculos, setVehiculos] = useState([]);
  const [spot, setSpot] = useState([]);
  const [negocios, setNegocios] = useState([]);
  const [tab, setTab] = useState('pendiente');
  const [busqueda, setBusqueda] = useState('');
  const [cargando, setCargando] = useState(true);
  const [procesandoId, setProcesandoId] = useState(null);
  const [enviandoResumen, setEnviandoResumen] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const { filtro, setFiltro, listo } = useFiltroRegional();

  const puedeSpot = ['admin', 'coordinador'].includes(miSesion?.rol);
  const esAdmin = miSesion?.rol === 'admin';

  useEffect(() => {
    fetch('/api/auth/me').then((r) => (r.ok ? r.json() : null)).then(setMiSesion);
    fetch('/api/negocios?visibles=1').then((r) => r.json()).then((d) => setNegocios(d.negocios || []));
    fetch('/api/configuracion').then((r) => (r.ok ? r.json() : null)).then((d) => d && setConfig(d.configuracion));
  }, []);

  const cargarDatos = useCallback(async () => {
    if (!listo) return;
    setCargando(true);
    setError('');
    try {
      const params = filtroAParams(filtro);
      params.set('incluir_sin_negocio', '1');
      params.set('con_documentos', '1');
      const resp = await fetch(`/api/vehiculos?${params}`, { cache: 'no-store' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudieron cargar los registros.');
      setVehiculos(data.vehiculos || []);

      if (puedeSpot) {
        params.set('ocultos', '1');
        const respSpot = await fetch(`/api/vehiculos?${params}`, { cache: 'no-store' });
        const dataSpot = await respSpot.json();
        setSpot(dataSpot.vehiculos || []);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [filtro, listo, puedeSpot]);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  // Mientras haya consultas de Validiti "Consultando...", se piden los
  // resultados cada 15 s (respaldo del callback) y se recarga si llegaron.
  const hayPendientes = useMemo(
    () =>
      [...vehiculos, ...spot].some((v) =>
        [v.validiti_resultado, v.propietarios?.validiti_resultado, v.conductores?.validiti_resultado].includes('pendiente')
      ),
    [vehiculos, spot]
  );
  useEffect(() => {
    if (!hayPendientes) return;
    const intervalo = setInterval(async () => {
      try {
        const resp = await fetch('/api/validiti/sincronizar', { method: 'POST' });
        const data = await resp.json();
        if (data.resueltas > 0) cargarDatos();
      } catch {
        // se reintenta en la siguiente vuelta
      }
    }, 15000);
    return () => clearInterval(intervalo);
  }, [hayPendientes, cargarDatos]);

  async function ejecutar(vehiculo, cuerpo) {
    setProcesandoId(vehiculo.id);
    setError('');
    setAviso('');
    try {
      const resp = await fetch(`/api/control-operaciones/${vehiculo.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudo actualizar el registro.');
      if (data.aviso) setAviso(data.aviso);

      const actualizado = { ...vehiculo, ...data.vehiculo };
      if (cuerpo.accion === 'ocultar') {
        setVehiculos((l) => l.filter((v) => v.id !== vehiculo.id));
        setSpot((l) => [actualizado, ...l]);
      } else if (cuerpo.accion === 'restaurar') {
        setSpot((l) => l.filter((v) => v.id !== vehiculo.id));
        setVehiculos((l) => [actualizado, ...l]);
      } else {
        setVehiculos((l) => l.map((v) => (v.id === actualizado.id ? actualizado : v)));
        // Al aprobar o reabrir cambia el contador de documentos
        if (['aprobar', 'reabrir'].includes(cuerpo.accion)) cargarDatos();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoId(null);
    }
  }

  async function reconsultar(v, entidad) {
    const id = entidad === 'vehiculo' ? v.id : v.conductores?.id;
    if (!id) return;
    setProcesandoId(v.id);
    setError('');
    setAviso('');
    try {
      const resp = await fetch('/api/validiti/consultar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entidad, id }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudo consultar Validiti.');
      setAviso(`Validiti (${entidad}): ${VALIDITI[data.validiti.resultado]?.texto.replace('Validiti: ', '') || data.validiti.resultado}.`);
      cargarDatos();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoId(null);
    }
  }

  function rechazar(v) {
    const observaciones = window.prompt(`¿Por qué se rechaza la placa ${v.placa}? (opcional)`, '');
    if (observaciones === null) return;
    ejecutar(v, { accion: 'rechazar', observaciones });
  }

  async function enviarResumenRechazados() {
    if (!window.confirm(`Se enviará un correo a cada persona de la operación con sus ${conteos.rechazado} registro(s) rechazados. ¿Continuar?`)) return;
    setEnviandoResumen(true);
    setError('');
    setAviso('');
    try {
      const resp = await fetch('/api/control-operaciones/rechazados', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudo enviar el resumen.');
      setAviso(data.mensaje);
    } catch (err) {
      setError(err.message);
    } finally {
      setEnviandoResumen(false);
    }
  }

  async function pasarASpot(v) {
    const motivo = await pedirMotivoSpot(`la placa ${v.placa}`, `/api/control-operaciones/${v.id}/vencidos`);
    if (motivo === null) return;
    ejecutar(v, { accion: 'ocultar', motivo });
  }

  async function salirDeSpot(v) {
    if (!(await confirmarSalirDeSpot(`la placa ${v.placa}`, `/api/control-operaciones/${v.id}/vencidos`))) return;
    ejecutar(v, { accion: 'restaurar' });
  }

  const textoBusqueda = busqueda.trim().toUpperCase();
  const coincideBusqueda = useCallback(
    (v) =>
      !textoBusqueda ||
      v.placa?.toUpperCase().includes(textoBusqueda) ||
      v.propietarios?.nombre_completo?.toUpperCase().includes(textoBusqueda) ||
      v.propietarios?.numero_documento?.includes(textoBusqueda) ||
      v.conductores?.nombre_completo?.toUpperCase().includes(textoBusqueda) ||
      v.conductores?.numero_documento?.includes(textoBusqueda),
    [textoBusqueda]
  );

  const conteos = useMemo(() => {
    const c = { spot: spot.length };
    ETAPAS.forEach((e) => (c[e.clave] = vehiculos.filter((v) => v.estado_validacion === e.clave).length));
    return c;
  }, [vehiculos, spot]);

  const filas = (tab === 'spot' ? spot : vehiculos.filter((v) => v.estado_validacion === tab)).filter(coincideBusqueda);

  return (
    <div className="container-fluid py-4 px-4">
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-3">
        <div>
          <h2 className="fw-bold mb-0">Control de operaciones</h2>
          <p className="text-muted small mb-0">
            Validiti → operación, documentos e InfoLAFT → revisión de Servicios ADM → aprobación.
          </p>
        </div>
        <div className="d-flex flex-wrap align-items-end gap-2">
          <a href="/registro" target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-primary">
            + Registrar vehículo
          </a>
          <a href="/actualizar-documentos" target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-primary">
            Actualizar documentos
          </a>
          <div>
            <label className="form-label small mb-1 fw-semibold" htmlFor="buscar-registro">Buscar</label>
            <input
              id="buscar-registro"
              className="form-control form-control-sm"
              placeholder="Placa, nombre o cédula"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>
          <FiltroRegional filtro={filtro} onCambiar={setFiltro} />
          <BotonExcel
            nombre="Control de operaciones"
            columnas={COLUMNAS_EXCEL}
            filas={cargando ? [] : [...vehiculos, ...spot].filter(coincideBusqueda)}
          />
        </div>
      </div>

      <ul className="nav nav-tabs mb-3">
        {ETAPAS.map((e) => (
          <li className="nav-item" key={e.clave}>
            <button className={`nav-link ${tab === e.clave ? 'active fw-semibold' : ''}`} onClick={() => setTab(e.clave)}>
              {e.titulo} <span className={`badge ms-1 ${e.color}`}>{conteos[e.clave] ?? 0}</span>
            </button>
          </li>
        ))}
        {puedeSpot && (
          <li className="nav-item ms-auto">
            <button
              className={`nav-link ${tab === 'spot' ? 'active fw-semibold' : 'text-muted'}`}
              onClick={() => setTab('spot')}
              title="Trabajan de vez en cuando: no reciben alertas"
            >
              Spot <span className="badge bg-secondary ms-1">{conteos.spot}</span>
            </button>
          </li>
        )}
      </ul>

      {tab === 'rechazado' && esAdmin && conteos.rechazado > 0 && (
        <div className="alert alert-light border py-2 small d-flex flex-wrap justify-content-between align-items-center gap-2">
          <span>Cada rechazo avisa por correo al equipo de la operación. Para recordarles todos los pendientes de una vez:</span>
          <button className="btn btn-sm btn-outline-danger" disabled={enviandoResumen} onClick={enviarResumenRechazados}>
            {enviandoResumen ? 'Enviando...' : '✉ Enviar resumen de rechazados'}
          </button>
        </div>
      )}
      {tab === 'revision_adm' && !esAdmin && (
        <div className="alert alert-info py-2 small">
          Estos registros esperan a <strong>Servicios ADM</strong> (InfoLAFT, Procuraduría y Policía). Puedes seguir subiendo
          documentos mientras tanto.
        </div>
      )}
      {aviso && <div className="alert alert-success py-2">{aviso}</div>}
      {error && <div className="alert alert-danger py-2">{error}</div>}

      {cargando ? (
        <Cargando texto="Cargando registros..." />
      ) : filas.length === 0 ? (
        <div className="alert alert-light border">No hay registros en esta etapa para el filtro seleccionado.</div>
      ) : (
        <div className="card border-0 shadow-sm">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>Vehículo</th>
                  <th>Propietario</th>
                  <th>Conductor</th>
                  <th>{tab === 'spot' ? 'Vencido desde que trabajó' : 'Validaciones'}</th>
                  <th style={{ minWidth: 220 }}>Operación</th>
                  <th className="text-end">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((v) => (
                  <FilaRegistro
                    key={v.id}
                    v={v}
                    tab={tab}
                    negocios={negocios}
                    esAdmin={esAdmin}
                    diasReconsulta={config.dias_reconsulta_validiti}
                    procesando={procesandoId === v.id}
                    puedeSpot={puedeSpot}
                    onAccion={(cuerpo) => ejecutar(v, cuerpo)}
                    onReconsultar={(entidad) => reconsultar(v, entidad)}
                    onRechazar={() => rechazar(v)}
                    onSpot={() => pasarASpot(v)}
                    onSalirSpot={() => salirDeSpot(v)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function CheckVerificacion({ id, etiqueta, marcado, por, en, deshabilitado, onCambiar }) {
  return (
    <div className="form-check mb-1">
      <input
        className="form-check-input"
        type="checkbox"
        id={id}
        checked={!!marcado}
        disabled={deshabilitado}
        onChange={(e) => onCambiar(e.target.checked)}
      />
      <label className="form-check-label small" htmlFor={id}>
        <span className="fw-semibold">{etiqueta}</span>
        {marcado && por && (
          <span className="d-block text-muted" style={{ fontSize: '0.75rem' }}>
            {por} · {formatoFecha(en)}
          </span>
        )}
      </label>
    </div>
  );
}

/** Resultado de Validiti de una entidad + botón de nueva consulta (solo vehículo / conductor). */
function EstadoValiditi({ registro, entidad, idEntidad, diasReconsulta, procesando, onReconsultar }) {
  if (!registro) return null;
  const info = VALIDITI[registro.validiti_resultado];
  const reconsultable = entidad !== 'propietario' && puedeReconsultar(registro, diasReconsulta);
  return (
    <div className="mt-1">
      {info ? (
        <span
          className={`badge ${info.clase}`}
          title={[registro.validiti_en && `Consultado: ${formatoFecha(registro.validiti_en)}`, registro.validiti_detalle].filter(Boolean).join(' · ')}
        >
          {info.texto}
        </span>
      ) : (
        <span className="badge bg-light text-muted border">Validiti: sin consultar</span>
      )}
      {registro.validiti_pdf_ruta && (
        <a
          className="ms-1 small"
          href={`/api/validiti/pdf?entidad=${entidad}&id=${idEntidad}`}
          title="Hoja de vida (PDF de Validiti)"
        >
          ⬇ HV
        </a>
      )}
      {reconsultable && onReconsultar && (
        <button
          type="button"
          className="btn btn-link btn-sm p-0 ms-1 small"
          disabled={procesando}
          onClick={onReconsultar}
          title={`Se permite si nunca se consultó o la última consulta tiene más de ${diasReconsulta} días`}
        >
          Consultar de nuevo
        </button>
      )}
    </div>
  );
}

function FilaRegistro({ v, tab, negocios, esAdmin, diasReconsulta, procesando, puedeSpot, onAccion, onReconsultar, onRechazar, onSpot, onSalirSpot }) {
  const ciudadResidencia = v.propietarios?.ciudad_residencia || v.conductores?.ciudad;
  const operacionEditable = ['pendiente', 'en_revision', 'revision_adm'].includes(tab);
  const validacionesAdmCompletas = VALIDACIONES_ADM.every((x) => v[x.columna]);
  const pdfs = [
    { entidad: 'vehiculo', id: v.id, ruta: v.validiti_pdf_ruta, etiqueta: 'Vehículo' },
    { entidad: 'propietario', id: v.propietarios?.id, ruta: v.propietarios?.validiti_pdf_ruta, etiqueta: 'Propietario' },
    { entidad: 'conductor', id: v.conductores?.id, ruta: v.conductores?.validiti_pdf_ruta, etiqueta: 'Conductor' },
  ].filter((p) => p.ruta && p.id);

  return (
    <tr>
      <td>
        <Link href={`/admin/control-operaciones/${v.id}`} className="fw-bold text-primary text-decoration-none" title="Ver la hoja de vida">
          {v.placa}
        </Link>
        <div className="small text-muted">{v.tipo_vehiculo} · {v.tipo_servicio}</div>
        <div className="small text-muted">Registro: {formatoFecha(v.creado_en)}</div>
        <EstadoValiditi
          registro={v}
          entidad="vehiculo"
          idEntidad={v.id}
          diasReconsulta={diasReconsulta}
          procesando={procesando}
          onReconsultar={() => onReconsultar('vehiculo')}
        />
      </td>
      <td className="small">
        <div className="fw-semibold">{v.propietarios?.nombre_completo || '—'}</div>
        {v.propietarios?.numero_documento && <div className="text-muted">C.C. {v.propietarios.numero_documento}</div>}
        {ciudadResidencia && <div className="text-muted">📍 {ciudadResidencia}</div>}
        <EstadoValiditi registro={v.propietarios} entidad="propietario" idEntidad={v.propietarios?.id} diasReconsulta={diasReconsulta} />
      </td>
      <td className="small">
        <div className="fw-semibold">{v.conductores?.nombre_completo || '—'}</div>
        {v.conductores?.telefono && <div className="text-muted">{v.conductores.telefono}</div>}
        {v.conductores?.numero_documento &&
          v.conductores.numero_documento === v.propietarios?.numero_documento && (
            <span className="badge bg-light text-dark border">Es el propietario</span>
          )}
        <EstadoValiditi
          registro={v.conductores}
          entidad="conductor"
          idEntidad={v.conductores?.id}
          diasReconsulta={diasReconsulta}
          procesando={procesando}
          onReconsultar={() => onReconsultar('conductor')}
        />
      </td>
      <td>
        {tab === 'spot' ? (
          <ListaVencidos vencidos={v.vencidos} />
        ) : (
          <>
            {tab === 'aprobado' && <BloqueDocumentos v={v} procesando={procesando} onAccion={onAccion} />}
            <CheckVerificacion
              id={`validiti-${v.id}`}
              etiqueta="Verificado por Validiti"
              marcado={v.verificado_validiti}
              por={v.verificado_validiti_por}
              en={v.verificado_validiti_en}
              deshabilitado={!['pendiente', 'en_revision'].includes(tab) || procesando}
              onCambiar={(valor) => onAccion({ accion: 'verificar', verificacion: 'validiti', valor })}
            />
            {['revision_adm', 'aprobado', 'rechazado'].includes(tab) && (
              <div className="border-top pt-1 mt-1">
                {v.infolaft_solicitado_por && (
                  <div className="text-muted mb-1" style={{ fontSize: '0.75rem' }}>
                    InfoLAFT solicitado por {v.infolaft_solicitado_por} · {formatoFecha(v.infolaft_solicitado_en)}
                  </div>
                )}
                {tab === 'rechazado' && (v.rechazado_por || v.rechazado_en) && (
                  <div className="text-danger mb-1" style={{ fontSize: '0.75rem' }}>
                    Rechazado por {v.rechazado_por || '—'} · {v.rechazado_en ? formatoFecha(v.rechazado_en) : 'fecha no registrada'}
                  </div>
                )}
                {VALIDACIONES_ADM.map((x) => (
                  <CheckVerificacion
                    key={x.clave}
                    id={`${x.clave}-${v.id}`}
                    etiqueta={x.etiqueta}
                    marcado={v[x.columna]}
                    por={v[`${x.columna}_por`]}
                    en={v[`${x.columna}_en`]}
                    deshabilitado={tab !== 'revision_adm' || !esAdmin || procesando}
                    onCambiar={(valor) => onAccion({ accion: 'verificar', verificacion: x.clave, valor })}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </td>
      <td>
        {operacionEditable ? (
          <select
            className="form-select form-select-sm"
            value={v.negocio_id || ''}
            disabled={procesando}
            onChange={(e) => onAccion({ accion: 'operacion', negocio_id: e.target.value || null })}
          >
            <option value="">-- Asignar operación --</option>
            {negocios.map((n) => (
              <option key={n.id} value={n.id}>
                {n.nombre} ({n.area || 'sin área'} · {n.ciudad})
              </option>
            ))}
          </select>
        ) : (
          <span className="small">
            {v.negocios ? `${v.negocios.nombre} (${v.negocios.area || '—'} · ${v.negocios.ciudad})` : <span className="text-muted">Sin asignar</span>}
          </span>
        )}
        {tab === 'rechazado' && v.observaciones_validacion && (
          <div className="small text-danger mt-1">Motivo: {v.observaciones_validacion}</div>
        )}
        {tab === 'spot' && (
          <div className="small text-muted mt-1">
            En Spot desde {formatoFecha(v.oculto_en)} · {v.oculto_por || '—'}
            {v.oculto_motivo && <div>Motivo: {v.oculto_motivo}</div>}
          </div>
        )}
      </td>
      <td className="text-end">
        <div className="d-flex flex-wrap justify-content-end gap-1">
          {tab === 'en_revision' && (
            <button
              className="btn btn-sm btn-primary"
              disabled={procesando || !v.negocio_id}
              title={!v.negocio_id ? 'Asigna la operación primero' : 'Envía la solicitud a Servicios ADM'}
              onClick={() => onAccion({ accion: 'solicitar_infolaft' })}
            >
              ✉ Solicitar InfoLAFT
            </button>
          )}
          {tab === 'revision_adm' && esAdmin && (
            <button
              className="btn btn-sm btn-success"
              disabled={procesando || !validacionesAdmCompletas}
              title={validacionesAdmCompletas ? 'Aprobar' : 'Marca InfoLAFT, Procuraduría y Policía'}
              onClick={() => onAccion({ accion: 'aprobar' })}
            >
              ✓ Aprobar
            </button>
          )}
          {tab === 'revision_adm' && (
            <button className="btn btn-sm btn-outline-secondary" disabled={procesando} onClick={() => onAccion({ accion: 'devolver' })} title="Volver a la etapa 2">
              ↩ Devolver
            </button>
          )}
          {(['pendiente', 'en_revision'].includes(tab) || (tab === 'revision_adm' && esAdmin)) && (
            <button className="btn btn-sm btn-outline-danger" disabled={procesando} onClick={onRechazar}>
              ✕ Rechazar
            </button>
          )}
          {(tab === 'aprobado' || tab === 'rechazado') && (
            <button className="btn btn-sm btn-outline-secondary" disabled={procesando} onClick={() => onAccion({ accion: 'reabrir' })}>
              Reabrir
            </button>
          )}
          {tab !== 'spot' && (
            <Link href={`/admin/control-operaciones/${v.id}`} className="btn btn-sm btn-outline-primary">
              {tab === 'aprobado' ? 'Hoja de vida · revisar documentos' : 'Hoja de vida y documentos'}
            </Link>
          )}
          {pdfs.length > 0 && (
            <div className="btn-group btn-group-sm" role="group" aria-label="Hoja de vida">
              {pdfs.map((p, i) => (
                <a
                  key={p.entidad}
                  className="btn btn-outline-success"
                  href={`/api/validiti/pdf?entidad=${p.entidad}&id=${p.id}`}
                  title={`Hoja de vida (Validiti) del ${p.etiqueta.toLowerCase()}`}
                >
                  {i === 0 ? '⬇ Hoja de vida: ' : ''}
                  {p.etiqueta}
                </a>
              ))}
            </div>
          )}
          {puedeSpot && tab !== 'spot' && (
            <button className="btn btn-sm btn-outline-dark" disabled={procesando} onClick={onSpot} title="Trabaja de vez en cuando: sin alertas">
              Pasar a Spot
            </button>
          )}
          {tab === 'spot' && (
            <button className="btn btn-sm btn-outline-success" disabled={procesando} onClick={onSalirSpot}>
              Reactivar
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function ListaVencidos({ vencidos }) {
  if (!vencidos) return <span className="small text-muted">—</span>;
  if (vencidos.length === 0) return <span className="badge bg-success">✓ Nada vencido</span>;
  return (
    <div className="small">
      <span className="badge bg-danger mb-1">{vencidos.length} vencido(s)</span>
      <ul className="list-unstyled mb-0">
        {vencidos.map((d) => (
          <li key={`${d.de}-${d.documento}`}>
            {d.documento} <span className="text-muted">({d.de})</span>{' '}
            <span className="badge bg-danger-subtle text-danger">-{d.dias_vencido} d</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BloqueDocumentos({ v, procesando, onAccion }) {
  const r = v.resumen_documentos;
  if (!r) return null;
  return (
    <div className="mb-2 pb-2 border-bottom">
      {r.completo ? (
        <span className="badge bg-success">✓ Documentos completos ({r.total})</span>
      ) : (
        <span className="badge bg-warning text-dark" title={`${r.por_aprobar} por revisar · ${r.falta + r.rechazado + r.vencido} por subir`}>
          {r.pendientes} documento(s) pendiente(s)
        </span>
      )}
      <div className="small text-muted" style={{ fontSize: '0.75rem' }}>
        {r.aprobados}/{r.total} listos · {r.por_aprobar} por revisar · {r.falta + r.rechazado + r.vencido} por subir
      </div>
      {/* Se marca solo al registrar el código SAP en la ficha del vehículo */}
      {v.creado_cam ? (
        <div className="small mt-1">
          <span className="fw-semibold text-success">✓ Creado en el CAM</span>
          {v.creado_cam_por && (
            <span className="d-block text-muted" style={{ fontSize: '0.75rem' }}>
              {v.creado_cam_por} · {formatoFecha(v.creado_cam_en)}
            </span>
          )}
        </div>
      ) : (
        <div className="small text-muted mt-1" style={{ fontSize: '0.75rem' }}>
          Creado en el CAM: se marca al registrar el código SAP del propietario
        </div>
      )}
    </div>
  );
}
