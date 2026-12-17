// ============================================================
// COMPONENTE: módulo de Conductores y de Auxiliares
// (/admin/conductores y /admin/auxiliares). Las dos son personas de la
// tabla `conductores`; el auxiliar acompaña el vehículo, no maneja: no
// lleva licencia ni examen de aptitud. Se pasa a conductor desde
// "Editar y documentos" cuando tiene esos documentos (y se consulta Validiti).
// Registrar, editar y activar / desactivar (Spot).
// Un conductor puede ser esporádico (sin vehículo fijo).
//
// Las validaciones (Validiti, InfoLAFT, Procuraduría, Policía) se hacen en
// Control de operaciones, junto con el vehículo. Aquí solo:
//   - Al registrar un conductor se consulta Validiti automáticamente.
//   - "Consultar Validiti" de nuevo, solo para este conductor, cuando la
//     última consulta tiene más de N días (conductores que trabajan de vez
//     en cuando). N se configura en /admin/configuracion.
// La operación del conductor es la del vehículo que maneja.
// ============================================================
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import FiltroRegional, { useFiltroRegional, filtroAParams } from '@/components/FiltroRegional';
import { pedirMotivoSpot, confirmarSalirDeSpot } from '@/lib/spotCliente';
import SelectorCiudad from '@/components/SelectorCiudad';
import {
  limpiar, LONGITUD, primerError, validarCedula, validarNombre, validarTelefono, validarCorreo, validarCiudad, validarFechaExpedicion,
} from '@/lib/validaciones';
import Cargando from '@/components/Cargando';
import BotonExcel from '@/components/BotonExcel';
import { fechaExcel } from '@/lib/excel';

const VALIDITI = {
  pendiente: { texto: 'Consultando...', clase: 'bg-info text-dark' },
  aprobado: { texto: 'Aprobado', clase: 'bg-success' },
  aprobado_con_alertas: { texto: 'Con alertas', clase: 'bg-warning text-dark' },
  rechazado: { texto: 'Rechazado', clase: 'bg-danger' },
  error: { texto: 'Error en la consulta', clase: 'bg-secondary' },
  no_configurado: { texto: 'Sin consulta automática', clase: 'bg-light text-dark border' },
};

function formatoFecha(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
}

// Misma regla que lib/validiti.js (una consulta pendiente se puede repetir a los 30 min)
function puedeReconsultar(c, dias) {
  if (!c?.validiti_en) return true;
  const horas = (Date.now() - new Date(c.validiti_en).getTime()) / 3600000;
  if (c.validiti_resultado === 'pendiente') return horas > 0.5;
  if (['error', 'no_configurado'].includes(c.validiti_resultado)) return true;
  return horas / 24 >= dias;
}

async function consultarValiditi(id) {
  const resp = await fetch('/api/validiti/consultar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entidad: 'conductor', id }),
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || 'No se pudo consultar Validiti.');
  return data.validiti;
}

const TEXTOS = {
  conductor: { titulo: 'Conductores', uno: 'conductor', plural: 'conductores', columna: 'Conductor', vehiculo: 'Vehículo · operación' },
  auxiliar: { titulo: 'Auxiliares', uno: 'auxiliar', plural: 'auxiliares', columna: 'Auxiliar', vehiculo: 'Vehículo que acompaña · operación' },
};

const operacionesDe = (c) =>
  Array.from(new Set((c.vehiculos || []).filter((v) => v.negocios).map((v) => `${v.negocios.nombre} (${v.negocios.ciudad})`))).join(', ');

// Columnas del Excel de conductores / auxiliares
function columnasExcel(tipo, enSpot) {
  return [
    { titulo: tipo === 'auxiliar' ? 'Auxiliar' : 'Conductor', valor: (c) => c.nombre_completo },
    { titulo: 'Tipo de documento', valor: (c) => c.tipo_identificacion || 'CC' },
    { titulo: 'Número de documento', valor: (c) => c.numero_documento },
    { titulo: 'Fecha de expedición', valor: (c) => fechaExcel(c.fecha_expedicion_documento) },
    { titulo: 'Teléfono', valor: (c) => c.telefono },
    { titulo: 'Correo', valor: (c) => c.correo },
    { titulo: 'Ciudad', valor: (c) => c.ciudad },
    { titulo: 'Código SAP', valor: (c) => c.codigo_sap },
    { titulo: 'EPS', valor: (c) => c.eps },
    { titulo: 'AFP', valor: (c) => c.afp },
    { titulo: 'ARL', valor: (c) => c.arl },
    { titulo: 'Riesgo ARL', valor: (c) => c.nivel_riesgo_arl },
    { titulo: 'Placas', valor: (c) => (c.vehiculos || []).map((v) => v.placa).join(', ') },
    { titulo: 'Operaciones', valor: operacionesDe },
    { titulo: 'Documentos obligatorios', valor: (c) => c.resumen_documentos?.total, tipo: 'numero' },
    { titulo: 'Documentos aprobados', valor: (c) => c.resumen_documentos?.aprobados, tipo: 'numero' },
    { titulo: 'Documentos pendientes', valor: (c) => c.resumen_documentos?.pendientes, tipo: 'numero' },
    { titulo: 'Servicio', valor: () => (enSpot ? 'Spot' : 'Activo') },
    { titulo: 'Fecha de registro', valor: (c) => fechaExcel(c.creado_en) },
  ];
}

export default function ModuloPersonas({ tipo = 'conductor' }) {
  const t = TEXTOS[tipo];
  const [miSesion, setMiSesion] = useState(null);
  const [config, setConfig] = useState({ dias_reconsulta_validiti: 30 });
  const [conductores, setConductores] = useState([]);
  const [spot, setSpot] = useState([]);
  const [tab, setTab] = useState('activos');
  const [busqueda, setBusqueda] = useState('');
  const [cargando, setCargando] = useState(true);
  const [procesandoId, setProcesandoId] = useState(null);
  const [mostrarNuevo, setMostrarNuevo] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const { filtro, setFiltro, listo } = useFiltroRegional();

  const puedeSpot = ['admin', 'coordinador'].includes(miSesion?.rol);

  useEffect(() => {
    fetch('/api/auth/me').then((r) => (r.ok ? r.json() : null)).then(setMiSesion);
    fetch('/api/configuracion').then((r) => (r.ok ? r.json() : null)).then((d) => d && setConfig(d.configuracion));
  }, []);

  const cargarDatos = useCallback(async () => {
    if (!listo) return;
    setCargando(true);
    setError('');
    try {
      const params = filtroAParams(filtro);
      params.set('lista', '1');
      params.set('tipo', tipo);
      const resp = await fetch(`/api/conductores?${params}`, { cache: 'no-store' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `No se pudieron cargar los ${t.plural}.`);
      setConductores(data.conductores || []);

      if (puedeSpot) {
        params.set('ocultos', '1');
        const respSpot = await fetch(`/api/conductores?${params}`, { cache: 'no-store' });
        const dataSpot = await respSpot.json();
        setSpot(dataSpot.conductores || []);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [filtro, listo, puedeSpot, tipo, t.plural]);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  // Mientras haya consultas "Consultando...", se piden los resultados cada 15 s
  const hayPendientes = useMemo(
    () => [...conductores, ...spot].some((c) => c.validiti_resultado === 'pendiente'),
    [conductores, spot]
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

  async function cambiarSpot(c, cuerpo) {
    setProcesandoId(c.id);
    setError('');
    setAviso('');
    try {
      const resp = await fetch(`/api/conductores/${c.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `No se pudo actualizar el ${t.uno}.`);
      cargarDatos();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoId(null);
    }
  }

  async function pasarASpot(c) {
    const motivo = await pedirMotivoSpot(c.nombre_completo, `/api/conductores/${c.id}/vencidos`);
    if (motivo === null) return;
    cambiarSpot(c, { accion: 'ocultar', motivo });
  }

  async function salirDeSpot(c) {
    if (!(await confirmarSalirDeSpot(c.nombre_completo, `/api/conductores/${c.id}/vencidos`))) return;
    cambiarSpot(c, { accion: 'restaurar' });
  }

  async function reconsultar(c) {
    setProcesandoId(c.id);
    setError('');
    setAviso('');
    try {
      const r = await consultarValiditi(c.id);
      setAviso(`Validiti de ${c.nombre_completo}: ${VALIDITI[r.resultado]?.texto || r.resultado}.`);
      cargarDatos();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoId(null);
    }
  }

  const texto = busqueda.trim().toUpperCase();
  const coincide = useCallback(
    (c) =>
      !texto ||
      c.nombre_completo?.toUpperCase().includes(texto) ||
      c.numero_documento?.includes(texto) ||
      c.telefono?.includes(texto) ||
      c.vehiculos?.some((v) => v.placa?.includes(texto)),
    [texto]
  );

  const filas = useMemo(
    () => (tab === 'spot' ? spot : conductores).filter(coincide),
    [tab, spot, conductores, coincide]
  );

  return (
    <div className="container-fluid py-4 px-4">
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-3">
        <div>
          <h2 className="fw-bold mb-0">{t.titulo}</h2>
          <p className="text-muted small mb-0">
            {tipo === 'auxiliar'
              ? 'Personas que acompañan el vehículo, sin licencia de conducción. Para pasar uno a conductor, entra a “Editar y documentos”.'
              : <>Registrar, editar y activar / desactivar. Las validaciones se hacen en{' '}
                <Link href="/admin/control-operaciones">Control de operaciones</Link>.</>}
          </p>
        </div>
        <div className="d-flex flex-wrap align-items-end gap-2">
          <button className="btn btn-sm btn-primary" onClick={() => setMostrarNuevo((x) => !x)}>
            {mostrarNuevo ? 'Cerrar' : `+ Registrar ${t.uno}`}
          </button>
          <div>
            <label className="form-label small mb-1 fw-semibold" htmlFor="buscar-conductor">Buscar</label>
            <input
              id="buscar-conductor"
              className="form-control form-control-sm"
              placeholder="Nombre, cédula, teléfono o placa"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>
          <FiltroRegional filtro={filtro} onCambiar={setFiltro} />
          <BotonExcel
            nombre={tab === 'spot' ? `${t.titulo} Spot` : t.titulo}
            columnas={columnasExcel(tipo, tab === 'spot')}
            filas={cargando ? [] : filas}
          />
        </div>
      </div>

      {mostrarNuevo && (
        <FormularioNuevoConductor
          tipo={tipo}
          onCreado={(mensaje) => {
            setMostrarNuevo(false);
            setTab('activos');
            setAviso(mensaje);
            cargarDatos();
          }}
        />
      )}

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button className={`nav-link ${tab === 'activos' ? 'active fw-semibold' : ''}`} onClick={() => setTab('activos')}>
            Activos <span className="badge bg-success ms-1">{conductores.length}</span>
          </button>
        </li>
        {puedeSpot && (
          <li className="nav-item ms-auto">
            <button
              className={`nav-link ${tab === 'spot' ? 'active fw-semibold' : 'text-muted'}`}
              onClick={() => setTab('spot')}
              title="Trabajan de vez en cuando: no reciben alertas"
            >
              Spot <span className="badge bg-secondary ms-1">{spot.length}</span>
            </button>
          </li>
        )}
      </ul>

      {aviso && <div className="alert alert-success py-2">{aviso}</div>}
      {error && <div className="alert alert-danger py-2">{error}</div>}

      {cargando ? (
        <Cargando texto={`Cargando ${t.plural}...`} />
      ) : filas.length === 0 ? (
        <div className="alert alert-light border">No hay {t.plural} para el filtro seleccionado.</div>
      ) : (
        <div className="card border-0 shadow-sm">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>{t.columna}</th>
                  <th>{t.vehiculo}</th>
                  <th>Validiti</th>
                  <th>{tab === 'spot' ? 'Vencido desde que trabajó' : 'Documentos'}</th>
                  <th className="text-end">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((c) => (
                  <FilaConductor
                    key={c.id}
                    c={c}
                    tab={tab}
                    diasReconsulta={config.dias_reconsulta_validiti}
                    procesando={procesandoId === c.id}
                    puedeSpot={puedeSpot}
                    onReconsultar={() => reconsultar(c)}
                    onSpot={() => pasarASpot(c)}
                    onSalirSpot={() => salirDeSpot(c)}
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

function FilaConductor({ c, tab, diasReconsulta, procesando, puedeSpot, onReconsultar, onSpot, onSalirSpot }) {
  const r = c.resumen_documentos;
  const validiti = VALIDITI[c.validiti_resultado];

  return (
    <tr>
      <td className="small">
        <div className="fw-bold text-primary">{c.nombre_completo}</div>
        <div className="text-muted">{c.tipo_identificacion || 'CC'} {c.numero_documento}</div>
        {c.telefono && <div className="text-muted">{c.telefono}</div>}
        {c.ciudad && <div className="text-muted">📍 {c.ciudad}</div>}
        {tab === 'spot' && (
          <div className="text-muted mt-1">
            En Spot desde {formatoFecha(c.oculto_en)} · {c.oculto_por || '—'}
            {c.oculto_motivo && <div>Motivo: {c.oculto_motivo}</div>}
          </div>
        )}
      </td>
      <td className="small">
        {c.vehiculos?.length ? (
          c.vehiculos.map((v) => (
            <div key={v.id} className="mb-1">
              <span className="badge bg-light text-dark border me-1">{v.placa}</span>
              <span className="text-muted">
                {v.negocios ? `${v.negocios.nombre} (${v.negocios.area || '—'} · ${v.negocios.ciudad})` : 'Sin operación'}
              </span>
            </div>
          ))
        ) : (
          <span className="text-muted">Esporádico (sin vehículo fijo)</span>
        )}
      </td>
      <td className="small">
        {validiti ? (
          <span className={`badge ${validiti.clase}`} title={c.validiti_detalle || ''}>{validiti.texto}</span>
        ) : (
          <span className="badge bg-light text-muted border">Sin consultar</span>
        )}
        {c.validiti_en && <div className="text-muted" style={{ fontSize: '0.75rem' }}>{formatoFecha(c.validiti_en)}</div>}
        {c.validiti_pdf_ruta && (
          <a className="d-block" href={`/api/validiti/pdf?entidad=conductor&id=${c.id}`}>⬇ Hoja de vida</a>
        )}
      </td>
      <td className="small">
        {tab === 'spot' ? (
          <ListaVencidos vencidos={c.vencidos} />
        ) : r && r.total > 0 ? (
          <>
            {r.completo ? (
              <span className="badge bg-success">✓ Completos ({r.total})</span>
            ) : (
              <span className="badge bg-warning text-dark">{r.pendientes} pendiente(s)</span>
            )}
            <div className="text-muted" style={{ fontSize: '0.75rem' }}>
              {r.aprobados}/{r.total} listos · {r.falta + r.rechazado + r.vencido} por subir
            </div>
          </>
        ) : (
          <span className="text-muted">—</span>
        )}
      </td>
      <td className="text-end">
        <div className="d-flex flex-wrap justify-content-end gap-1">
          {tab !== 'spot' && puedeReconsultar(c, diasReconsulta) && (
            <button
              className="btn btn-sm btn-outline-primary"
              disabled={procesando}
              onClick={onReconsultar}
              title={`Disponible si nunca se consultó o la última consulta tiene más de ${diasReconsulta} días`}
            >
              {procesando ? 'Consultando...' : 'Consultar Validiti'}
            </button>
          )}
          {tab !== 'spot' && (
            <Link href={`/admin/conductores/${c.id}/documentos`} className="btn btn-sm btn-outline-secondary">
              Editar y documentos
            </Link>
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
  if (!vencidos) return <span className="text-muted">—</span>;
  if (vencidos.length === 0) return <span className="badge bg-success">✓ Nada vencido</span>;
  return (
    <div>
      <span className="badge bg-danger mb-1">{vencidos.length} vencido(s)</span>
      <ul className="list-unstyled mb-0">
        {vencidos.map((d) => (
          <li key={d.documento}>
            {d.documento} <span className="badge bg-danger-subtle text-danger">-{d.dias_vencido} d</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FormularioNuevoConductor({ tipo, onCreado }) {
  const uno = TEXTOS[tipo].uno;
  const [datos, setDatos] = useState({
    nombre_completo: '',
    numero_documento: '',
    fecha_expedicion_documento: '',
    telefono: '',
    correo: '',
    ciudad: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const cambiar = (campo, valor) => setDatos((d) => ({ ...d, [campo]: valor }));

  async function guardar(e) {
    e.preventDefault();
    const errorValidacion = primerError(
      validarNombre(datos.nombre_completo, 'El nombre'),
      validarCedula(datos.numero_documento, 'La cédula'),
      validarFechaExpedicion(datos.fecha_expedicion_documento),
      validarTelefono(datos.telefono),
      validarCorreo(datos.correo),
      validarCiudad(datos.ciudad)
    );
    if (errorValidacion) return setError(errorValidacion);

    setGuardando(true);
    setError('');
    try {
      const resp = await fetch('/api/conductores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...datos, tipo }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `No se pudo registrar el ${uno}.`);

      // Validiti se consulta para el conductor nuevo. Si la cédula ya existía,
      // solo se consulta si la última consulta tiene más de N días.
      let mensaje =
        resp.status === 200
          ? `La cédula ${datos.numero_documento} ya existía: se usa el ${uno} registrado.`
          : `${datos.nombre_completo} quedó registrado.`;
      try {
        const r = await consultarValiditi(data.conductor.id);
        mensaje += ` Validiti: ${VALIDITI[r.resultado]?.texto || r.resultado}.`;
      } catch (errValiditi) {
        mensaje += ` (${errValiditi.message})`;
      }
      onCreado(mensaje);
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form className="card border-0 shadow-sm p-3 mb-3" onSubmit={guardar}>
      <h6 className="fw-bold mb-3">Registrar {uno}</h6>
      <div className="row g-2">
        <div className="col-md-4">
          <label className="form-label small mb-1" htmlFor="nc-nombre">Nombre completo</label>
          <input id="nc-nombre" className="form-control form-control-sm" value={datos.nombre_completo}
            onChange={(e) => cambiar('nombre_completo', limpiar.nombre(e.target.value))} required />
        </div>
        <div className="col-md-2">
          <label className="form-label small mb-1" htmlFor="nc-cedula">Cédula</label>
          <input id="nc-cedula" className="form-control form-control-sm" inputMode="numeric" value={datos.numero_documento}
            onChange={(e) => cambiar('numero_documento', limpiar.digitos(e.target.value, LONGITUD.cedula.max))} required />
        </div>
        <div className="col-md-2">
          <label className="form-label small mb-1" htmlFor="nc-expedicion">Expedición cédula</label>
          <input id="nc-expedicion" type="date" className="form-control form-control-sm" min="1940-01-01"
            max={new Date().toISOString().slice(0, 10)} value={datos.fecha_expedicion_documento}
            onChange={(e) => cambiar('fecha_expedicion_documento', e.target.value)} required />
        </div>
        <div className="col-md-2">
          <label className="form-label small mb-1" htmlFor="nc-telefono">Celular</label>
          <input id="nc-telefono" className="form-control form-control-sm" inputMode="numeric" value={datos.telefono}
            onChange={(e) => cambiar('telefono', limpiar.digitos(e.target.value, LONGITUD.telefono))} required />
        </div>
        <div className="col-md-4">
          <label className="form-label small mb-1" htmlFor="nc-correo">Correo (opcional)</label>
          <input id="nc-correo" type="email" className="form-control form-control-sm" value={datos.correo}
            onChange={(e) => cambiar('correo', limpiar.correo(e.target.value))} />
        </div>
        <div className="col-md-3">
          <label className="form-label small mb-1" htmlFor="nc-ciudad">Ciudad de residencia</label>
          <SelectorCiudad id="nc-ciudad" className="form-select form-select-sm" value={datos.ciudad}
            onChange={(ciudad) => cambiar('ciudad', ciudad)} required />
        </div>
        <div className="col-md-4 d-flex align-items-end">
          <button className="btn btn-sm btn-primary" type="submit" disabled={guardando}>
            {guardando ? 'Registrando y consultando Validiti...' : 'Registrar'}
          </button>
        </div>
      </div>
      {error && <div className="alert alert-danger py-2 small mt-2 mb-0">{error}</div>}
      <div className="small text-muted mt-2">
        Al registrarlo se consulta Validiti automáticamente. Sus documentos se suben desde “Editar y documentos”.
        La operación la toma del vehículo que se le asigne.
      </div>
    </form>
  );
}
