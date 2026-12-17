// ============================================================
// COMPONENTE: Ficha del vehículo (en "Documentos" del vehículo)
//   - Datos: tipo / tipología, marca, modelo, volumen, capacidad de
//     carga y kilometraje inicial. Los modifican admin, coordinador y auxiliar.
//   - Remolque: enganchado hoy; se cambia aquí o en "Reasignar".
//   - Mantenimiento: contador de 5.000 km desde el último preventivo
//     (el correo sale a los 4.500) y registro de mantenimientos. El
//     kilometraje se alimenta de los mantenimientos y de Celuweb.
//     Cada mantenimiento puede llevar su factura o prueba (soporte),
//     al registrarlo o después.
// ============================================================
'use client';

import { useCallback, useEffect, useState } from 'react';
import OpcionesTipoVehiculo from '@/components/OpcionesTipoVehiculo';
import SelectorRemolque from './SelectorRemolque';
import { estadoMantenimiento, AVISO_MANTENIMIENTO_KM, CICLO_MANTENIMIENTO_KM } from '@/lib/vehiculos';
import { subirSoporteMantenimiento } from '@/lib/subirDocumento';

const km = (n) => `${Number(n || 0).toLocaleString('es-CO')} km`;
const FUENTE_KM = { manual: 'puesto a mano', mantenimiento: 'de un mantenimiento', celuweb: 'de Celuweb' };

async function patchVehiculo(id, cambios) {
  const resp = await fetch(`/api/vehiculos/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cambios),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'No se pudo guardar.');
  return data;
}

export default function FichaVehiculo({ vehiculo, puedeEditar, onGuardado }) {
  return (
    <>
      <DatosVehiculo vehiculo={vehiculo} puedeEditar={puedeEditar} onGuardado={onGuardado} />
      <div className="row g-3 mb-4">
        <div className="col-lg-7">
          <Mantenimiento vehiculo={vehiculo} onGuardado={onGuardado} />
        </div>
        <div className="col-lg-5">
          <Remolque vehiculo={vehiculo} onGuardado={onGuardado} />
        </div>
      </div>
    </>
  );
}

// ---------------- Datos (admin, coordinador y auxiliar editan) ----------------
function DatosVehiculo({ vehiculo, puedeEditar, onGuardado }) {
  const inicial = () => ({
    tipo_vehiculo: vehiculo.tipo_vehiculo || '',
    marca: vehiculo.marca || '',
    modelo: vehiculo.modelo || '',
    codigo_sap: vehiculo.codigo_sap || '',
    volumen_m3: vehiculo.volumen_m3 ?? '',
    capacidad_carga_kg: vehiculo.capacidad_carga_kg ?? '',
    kilometraje_actual: vehiculo.kilometraje_actual || '',
  });
  const [ficha, setFicha] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState(null);

  // Si el vehículo se recarga (ej. tras un mantenimiento), refrescamos la ficha
  useEffect(() => setFicha(inicial()), [vehiculo]);

  // El kilometraje solo se pone a mano la primera vez
  const kmBloqueado = ['mantenimiento', 'celuweb'].includes(vehiculo.kilometraje_fuente);
  const deshabilitado = !puedeEditar || guardando;

  async function guardar(e) {
    e.preventDefault();
    setGuardando(true);
    setMensaje(null);
    try {
      const cambios = { ...ficha };
      if (kmBloqueado) delete cambios.kilometraje_actual;
      for (const c of ['volumen_m3', 'capacidad_carga_kg', 'kilometraje_actual']) {
        if (c in cambios) cambios[c] = cambios[c] === '' ? null : Number(String(cambios[c]).replace(',', '.'));
      }
      await patchVehiculo(vehiculo.id, cambios);
      setMensaje({ tipo: 'success', texto: 'Ficha guardada.' });
      onGuardado();
    } catch (err) {
      setMensaje({ tipo: 'danger', texto: err.message });
    }
    setGuardando(false);
  }

  const campo = (clave, etiqueta, props = {}) => (
    <div className="col-6 col-md-4 col-lg-2">
      <label className="form-label small mb-1" htmlFor={`ficha-${clave}`}>{etiqueta}</label>
      <input
        id={`ficha-${clave}`}
        className="form-control form-control-sm"
        value={ficha[clave]}
        disabled={deshabilitado || props.bloqueado}
        onChange={(e) => setFicha((f) => ({ ...f, [clave]: e.target.value }))}
        {...props.input}
      />
      {props.ayuda && <div className="form-text" style={{ fontSize: '0.7rem' }}>{props.ayuda}</div>}
    </div>
  );

  return (
    <form className="card p-3 mb-4" onSubmit={guardar}>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h6 className="mb-0">Ficha del vehículo</h6>
        {!puedeEditar && <span className="small text-muted">Solo lectura.</span>}
      </div>
      <div className="row g-2">
        <div className="col-6 col-md-4 col-lg-2">
          <label className="form-label small mb-1" htmlFor="ficha-tipo">Tipo / tipología</label>
          <select
            id="ficha-tipo"
            className="form-select form-select-sm"
            value={ficha.tipo_vehiculo}
            disabled={deshabilitado}
            onChange={(e) => setFicha((f) => ({ ...f, tipo_vehiculo: e.target.value }))}
          >
            <OpcionesTipoVehiculo actual={vehiculo.tipo_vehiculo} />
          </select>
        </div>
        {campo('marca', 'Marca', { input: { maxLength: 40 } })}
        {campo('modelo', 'Modelo', { input: { maxLength: 40, placeholder: 'Ej. 2020' } })}
        {campo('codigo_sap', 'Código SAP (opcional)', { input: { maxLength: 30 } })}
        {campo('volumen_m3', 'Volumen (m³)', { input: { inputMode: 'decimal', placeholder: 'Ej. 18' } })}
        {campo('capacidad_carga_kg', 'Capacidad de carga (kg)', { input: { inputMode: 'numeric', placeholder: 'Ej. 4500' } })}
        {campo('kilometraje_actual', 'Kilometraje actual', {
          bloqueado: kmBloqueado,
          input: { inputMode: 'numeric', placeholder: 'Ej. 85000' },
          ayuda: kmBloqueado
            ? `Lo alimentan los mantenimientos y Celuweb (${FUENTE_KM[vehiculo.kilometraje_fuente]}).`
            : 'Se pone a mano solo la primera vez.',
        })}
      </div>
      {mensaje && <div className={`alert alert-${mensaje.tipo} py-1 px-2 small mt-2 mb-0`}>{mensaje.texto}</div>}
      {puedeEditar && (
        <div className="mt-2">
          <button className="btn btn-sm btn-primary" type="submit" disabled={guardando}>
            {guardando ? 'Guardando...' : 'Guardar ficha'}
          </button>
        </div>
      )}
    </form>
  );
}

// ---------------- Mantenimiento ----------------
function Mantenimiento({ vehiculo, onGuardado }) {
  const estado = estadoMantenimiento(vehiculo);
  const [historial, setHistorial] = useState(null);
  const [form, setForm] = useState(null); // { kilometraje, fecha, tipo, descripcion }
  const [mensaje, setMensaje] = useState(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(() => {
    fetch(`/api/vehiculos/${vehiculo.id}/mantenimientos`, { cache: 'no-store' })
      .then((r) => r.json())
      .then(setHistorial)
      .catch(() => setHistorial({ mantenimientos: [], lecturas: [] }));
  }, [vehiculo.id]);
  useEffect(() => cargar(), [cargar, vehiculo.kilometraje_actual]);

  async function registrar(e) {
    e.preventDefault();
    setGuardando(true);
    setMensaje(null);
    try {
      const { archivo, ...datos } = form;
      // La factura / prueba va directo a Storage antes de registrar
      const soporte = archivo ? await subirSoporteMantenimiento(archivo, vehiculo.id) : null;
      const resp = await fetch(`/api/vehiculos/${vehiculo.id}/mantenimientos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...datos,
          kilometraje: Number(String(datos.kilometraje).replace(/\D/g, '')),
          ...(soporte ? { soporte_ruta: soporte.ruta, soporte_nombre: soporte.nombre } : {}),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo registrar.');
      setForm(null);
      setMensaje({ tipo: 'success', texto: soporte ? 'Mantenimiento registrado con su soporte.' : 'Mantenimiento registrado.' });
      onGuardado();
      cargar();
    } catch (err) {
      setMensaje({ tipo: 'danger', texto: err.message });
    } finally {
      setGuardando(false);
    }
  }

  // Adjunta (o cambia) la factura / prueba de un mantenimiento ya registrado
  const [adjuntandoId, setAdjuntandoId] = useState(null);
  async function adjuntarSoporte(mantenimiento, archivo) {
    if (!archivo) return;
    setAdjuntandoId(mantenimiento.id);
    setMensaje(null);
    try {
      const soporte = await subirSoporteMantenimiento(archivo, vehiculo.id);
      const resp = await fetch(`/api/vehiculos/${vehiculo.id}/mantenimientos`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mantenimiento_id: mantenimiento.id, soporte_ruta: soporte.ruta, soporte_nombre: soporte.nombre }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo adjuntar el soporte.');
      setMensaje({ tipo: 'success', texto: `Soporte adjuntado al mantenimiento del ${mantenimiento.fecha}.` });
      cargar();
    } catch (err) {
      setMensaje({ tipo: 'danger', texto: err.message });
    } finally {
      setAdjuntandoId(null);
    }
  }

  const ultimo = historial?.mantenimientos?.[0];

  const color = estado.nivel === 'vencido' ? 'bg-danger' : estado.nivel === 'aviso' ? 'bg-warning' : 'bg-success';
  const ultimaLectura = historial?.lecturas?.[0];

  return (
    <div className="card p-3 h-100">
      <h6 className="mb-2">Mantenimiento preventivo</h6>
      {estado.sinKilometraje ? (
        <div className="alert alert-light border small mb-2">
          Este vehículo aún no tiene kilometraje. Se pone en la ficha (la primera vez); después se
          actualiza con los mantenimientos y Celuweb.
        </div>
      ) : (
        <>
          <div className="d-flex justify-content-between small mb-1">
            <span>
              <b>{km(estado.recorridos)}</b> de {km(CICLO_MANTENIMIENTO_KM)} desde el último mantenimiento
            </span>
            <span className={estado.faltan < 0 ? 'text-danger fw-semibold' : 'text-muted'}>
              {estado.faltan < 0 ? `Pasado por ${km(-estado.faltan)}` : `Faltan ${km(estado.faltan)}`}
            </span>
          </div>
          <div
            className="progress mb-1"
            role="progressbar"
            aria-label="Kilómetros desde el último mantenimiento"
            aria-valuenow={estado.porcentaje}
            aria-valuemin={0}
            aria-valuemax={100}
            style={{ height: 14 }}
          >
            <div className={`progress-bar ${color}`} style={{ width: `${estado.porcentaje}%` }} />
          </div>
          <div className="small text-muted mb-2">
            Actual: {km(vehiculo.kilometraje_actual)}
            {vehiculo.kilometraje_fuente && ` (${FUENTE_KM[vehiculo.kilometraje_fuente]}`}
            {vehiculo.kilometraje_actualizado_en &&
              `, ${new Date(vehiculo.kilometraje_actualizado_en).toLocaleDateString('es-CO')}`}
            {vehiculo.kilometraje_fuente && ')'} · Último mantenimiento: {km(vehiculo.kilometraje_ultimo_mantenimiento)} · El
            correo de aviso sale a los {km(AVISO_MANTENIMIENTO_KM)}
            {vehiculo.notificado_mantenimiento && ' (ya se envió en este ciclo)'}.
          </div>
        </>
      )}

      {mensaje && <div className={`alert alert-${mensaje.tipo} py-1 px-2 small mb-2`}>{mensaje.texto}</div>}

      {form ? (
        <form className="border rounded p-2 mb-2" onSubmit={registrar}>
          <div className="row g-2">
            <div className="col-6 col-md-3">
              <label className="form-label small mb-1" htmlFor="mto-tipo">Tipo</label>
              <select id="mto-tipo" className="form-select form-select-sm" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                <option value="preventivo">Preventivo</option>
                <option value="correctivo">Correctivo</option>
              </select>
            </div>
            <div className="col-6 col-md-3">
              <label className="form-label small mb-1" htmlFor="mto-km">Kilometraje</label>
              <input
                id="mto-km"
                className="form-control form-control-sm"
                inputMode="numeric"
                required
                value={form.kilometraje}
                onChange={(e) => setForm({ ...form, kilometraje: e.target.value.replace(/\D/g, '') })}
              />
            </div>
            <div className="col-6 col-md-3">
              <label className="form-label small mb-1" htmlFor="mto-fecha">Fecha</label>
              <input
                id="mto-fecha"
                type="date"
                className="form-control form-control-sm"
                max={new Date().toISOString().slice(0, 10)}
                value={form.fecha}
                onChange={(e) => setForm({ ...form, fecha: e.target.value })}
              />
            </div>
            <div className="col-6 col-md-3">
              <label className="form-label small mb-1" htmlFor="mto-desc">Detalle</label>
              <input
                id="mto-desc"
                className="form-control form-control-sm"
                maxLength={200}
                placeholder="Opcional"
                value={form.descripcion}
                onChange={(e) => setForm({ ...form, descripcion: e.target.value })}
              />
            </div>
            <div className="col-12">
              <label className="form-label small mb-1" htmlFor="mto-soporte">Factura o prueba del mantenimiento (opcional)</label>
              <input
                id="mto-soporte"
                type="file"
                accept="image/*,.pdf"
                className="form-control form-control-sm"
                onChange={(e) => setForm({ ...form, archivo: e.target.files?.[0] || null })}
              />
            </div>
          </div>
          <div className="form-text">
            El preventivo reinicia el contador de {km(CICLO_MANTENIMIENTO_KM)}; el correctivo solo queda en el historial.
          </div>
          <div className="d-flex gap-2 mt-2">
            <button className="btn btn-sm btn-primary" type="submit" disabled={guardando || !form.kilometraje}>
              {guardando ? 'Guardando...' : 'Registrar'}
            </button>
            <button className="btn btn-sm btn-outline-secondary" type="button" onClick={() => setForm(null)}>Cancelar</button>
          </div>
        </form>
      ) : (
        <div>
          <button
            className="btn btn-sm btn-outline-primary mb-2"
            onClick={() =>
              setForm({
                tipo: 'preventivo',
                kilometraje: String(vehiculo.kilometraje_actual || ''),
                fecha: new Date().toISOString().slice(0, 10),
                descripcion: '',
                archivo: null,
              })
            }
          >
            + Registrar mantenimiento
          </button>
        </div>
      )}

      {ultimo && (
        <div className="border rounded p-2 mb-2 small d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div>
            <span className="fw-semibold">Último mantenimiento:</span> {ultimo.fecha} · {ultimo.tipo} ·{' '}
            {km(ultimo.kilometraje_en_mantenimiento)}
          </div>
          <SoporteMantenimiento
            m={ultimo}
            adjuntando={adjuntandoId === ultimo.id}
            onAdjuntar={(archivo) => adjuntarSoporte(ultimo, archivo)}
            destacado
          />
        </div>
      )}

      {historial?.mantenimientos?.length > 0 && (
        <details className="small">
          <summary>Historial de mantenimientos ({historial.mantenimientos.length})</summary>
          <ul className="mb-0 mt-1">
            {historial.mantenimientos.map((m) => (
              <li key={m.id} className="mb-1">
                {m.fecha} · {m.tipo} · {km(m.kilometraje_en_mantenimiento)}
                {m.descripcion && ` · ${m.descripcion}`}
                {m.registrado_por && <span className="text-muted"> · {m.registrado_por}</span>}{' '}
                <SoporteMantenimiento
                  m={m}
                  adjuntando={adjuntandoId === m.id}
                  onAdjuntar={(archivo) => adjuntarSoporte(m, archivo)}
                />
              </li>
            ))}
          </ul>
        </details>
      )}
      {historial?.preoperacionales?.length > 0 && (
        <details className="small mt-1">
          <summary>
            Últimos preoperacionales (Celuweb)
            {historial.preoperacionales[0].estado_general === 'con_novedades' && (
              <span className="badge bg-warning text-dark ms-1">El último tiene novedades</span>
            )}
          </summary>
          <ul className="mb-0 mt-1">
            {historial.preoperacionales.map((p) => (
              <li key={p.id}>
                {p.realizado_en ? new Date(p.realizado_en).toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : p.fecha} ·{' '}
                {km(p.kilometraje)} ·{' '}
                {p.estado_general === 'con_novedades' ? <span className="text-warning-emphasis">con novedades</span> : 'sin novedades'}
                {p.novedades && <div className="text-muted">{p.novedades}</div>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {ultimaLectura && (
        <details className="small mt-1">
          <summary>Últimas lecturas de kilometraje</summary>
          <ul className="mb-0 mt-1">
            {historial.lecturas.map((l, i) => (
              <li key={i}>
                {new Date(l.creado_en).toLocaleDateString('es-CO')} · {km(l.kilometraje_anterior)} → {km(l.kilometraje)} ·{' '}
                {FUENTE_KM[l.fuente] || l.fuente}
                {l.registrado_por && <span className="text-muted"> · {l.registrado_por}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// Ver la factura / prueba de un mantenimiento, o adjuntarla si no tiene
function SoporteMantenimiento({ m, adjuntando, onAdjuntar, destacado = false }) {
  const clase = destacado ? 'btn btn-sm' : 'btn btn-link btn-sm p-0 align-baseline';
  return (
    <span className="text-nowrap">
      {m.tiene_soporte && (
        <a
          className={`${clase} ${destacado ? 'btn-outline-primary me-1' : 'me-2'}`}
          href={`/api/mantenimientos/${m.id}/soporte`}
          target="_blank"
          rel="noopener noreferrer"
          title={[m.soporte_nombre, m.soporte_subido_por && `Subido por ${m.soporte_subido_por}`].filter(Boolean).join(' · ')}
        >
          📎 Ver soporte
        </a>
      )}
      <label className={`${clase} ${destacado ? (m.tiene_soporte ? 'btn-outline-secondary' : 'btn-primary') : ''} mb-0`}>
        {adjuntando ? 'Subiendo...' : m.tiene_soporte ? 'Cambiar' : '+ Adjuntar factura / prueba'}
        <input
          type="file"
          hidden
          accept="image/*,.pdf"
          disabled={adjuntando}
          onChange={(e) => {
            onAdjuntar(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </label>
    </span>
  );
}

// ---------------- Remolque ----------------
function Remolque({ vehiculo, onGuardado }) {
  const actual = vehiculo.remolques;
  const [cambiando, setCambiando] = useState(false);
  const [seleccion, setSeleccion] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  async function guardar(remolqueId) {
    setGuardando(true);
    setError('');
    try {
      await patchVehiculo(vehiculo.id, { remolque_id: remolqueId, motivo_reasignacion: 'Desde la ficha del vehículo' });
      setCambiando(false);
      setSeleccion(null);
      onGuardado();
    } catch (err) {
      setError(err.message);
    }
    setGuardando(false);
  }

  return (
    <div className="card p-3 h-100">
      <h6 className="mb-2">Remolque</h6>
      {actual ? (
        <div className="mb-2">
          <div className="fs-5 fw-bold">{actual.placa}</div>
          <div className="small text-muted">{actual.tipo} · {actual.numero_ejes} eje(s)</div>
        </div>
      ) : (
        <p className="small text-muted mb-2">Sin remolque enganchado.</p>
      )}
      {error && <div className="alert alert-danger py-1 px-2 small mb-2">{error}</div>}
      {cambiando ? (
        <>
          <SelectorRemolque vehiculoId={vehiculo.id} seleccionado={seleccion} onSeleccionar={setSeleccion} />
          <div className="d-flex flex-wrap gap-2 mt-2">
            <button className="btn btn-sm btn-primary" disabled={!seleccion || guardando} onClick={() => guardar(seleccion.id)}>
              {guardando ? 'Guardando...' : seleccion ? `Enganchar ${seleccion.placa}` : 'Elige un remolque'}
            </button>
            <button className="btn btn-sm btn-outline-secondary" onClick={() => { setCambiando(false); setSeleccion(null); }}>
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <div className="d-flex flex-wrap gap-2">
          <button className="btn btn-sm btn-outline-primary" onClick={() => setCambiando(true)}>
            {actual ? 'Cambiar remolque' : 'Enganchar remolque'}
          </button>
          {actual && (
            <button
              className="btn btn-sm btn-outline-danger"
              disabled={guardando}
              onClick={() => confirm(`¿Quitar el remolque ${actual.placa} de ${vehiculo.placa}?`) && guardar(null)}
            >
              Quitar
            </button>
          )}
        </div>
      )}
    </div>
  );
}
