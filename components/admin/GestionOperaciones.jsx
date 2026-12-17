// ============================================================
// COMPONENTE: Operaciones (Configuración, solo admin)
// Una operación = negocio + ciudad + área (tabla `negocios`).
//   - "Agregar ciudad": copia los negocios elegidos a una ciudad nueva
//     (los mismos negocios, más ciudades) en un solo paso.
//   - "Nueva operación": una sola, a mano.
//   - Editar nombre / ciudad / área y activar o desactivar.
// Las nuevas las ven de una vez el admin y el SST; a coordinadores y
// auxiliares hay que asignárselas en Usuarios.
// ============================================================
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import SelectorCiudad from '@/components/SelectorCiudad';

async function pedir(url, metodo, cuerpo) {
  const resp = await fetch(url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'No se pudo guardar.');
  return data;
}

export default function GestionOperaciones() {
  const [negocios, setNegocios] = useState(null);
  const [modo, setModo] = useState(null); // 'ciudad' | 'una' | null
  const [editando, setEditando] = useState(null); // id
  const [verInactivas, setVerInactivas] = useState(false);
  const [mensaje, setMensaje] = useState(null);

  const cargar = useCallback(async () => {
    const resp = await fetch('/api/negocios?todos=1', { cache: 'no-store' });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return setMensaje({ tipo: 'danger', texto: data.error || 'No se pudieron cargar las operaciones.' });
    setNegocios(data.negocios || []);
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  // Negocios distintos (nombre + área) para copiarlos a otra ciudad
  const plantilla = useMemo(() => {
    const vistos = new Map();
    for (const n of negocios || []) {
      if (n.activo === false) continue;
      const clave = `${n.nombre}|${n.area || ''}`;
      if (!vistos.has(clave)) vistos.set(clave, { nombre: n.nombre, area: n.area || '' });
    }
    return [...vistos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [negocios]);

  const areas = useMemo(() => [...new Set((negocios || []).map((n) => n.area).filter(Boolean))].sort(), [negocios]);

  const porCiudad = useMemo(() => {
    const grupos = new Map();
    for (const n of negocios || []) {
      if (!verInactivas && n.activo === false) continue;
      if (!grupos.has(n.ciudad)) grupos.set(n.ciudad, []);
      grupos.get(n.ciudad).push(n);
    }
    return [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [negocios, verInactivas]);

  const inactivas = (negocios || []).filter((n) => n.activo === false).length;

  function listo(texto) {
    setMensaje({ tipo: 'success', texto });
    setModo(null);
    setEditando(null);
    cargar();
  }

  async function cambiarActivo(n) {
    const desactivar = n.activo !== false;
    if (desactivar) {
      const ok = window.confirm(
        `¿Desactivar la operación ${n.nombre} · ${n.ciudad}?\n\n` +
          'Deja de salir en los selectores y filtros, y los coordinadores y auxiliares que la tengan asignada dejan de verla. ' +
          (n.vehiculos ? `Tiene ${n.vehiculos} vehículo(s): conservan la operación, pero mientras esté inactiva solo los ven el admin y el SST. ` : '') +
          'No se borra nada y se puede volver a activar.'
      );
      if (!ok) return;
    }
    setMensaje(null);
    try {
      await pedir(`/api/negocios/${n.id}`, 'PATCH', { activo: !desactivar });
      listo(desactivar ? 'Operación desactivada.' : 'Operación activada.');
    } catch (err) {
      setMensaje({ tipo: 'danger', texto: err.message });
    }
  }

  return (
    <div className="card p-3 mb-3">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-1">
        <div>
          <h5 className="fw-semibold mb-1">Operaciones</h5>
          <p className="small text-muted mb-0">
            Cada operación es un negocio en una ciudad, con su área. Las nuevas las ven de una vez el admin y el SST; a
            coordinadores y auxiliares asígnalas en <Link href="/admin/usuarios">Usuarios</Link>.
          </p>
        </div>
        <div className="d-flex gap-1">
          <button type="button" className="btn btn-sm btn-primary" onClick={() => { setModo('ciudad'); setMensaje(null); }}>
            + Agregar ciudad
          </button>
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => { setModo('una'); setMensaje(null); }}>
            + Nueva operación
          </button>
        </div>
      </div>

      {mensaje && <div className={`alert alert-${mensaje.tipo} py-2 small mt-2 mb-0`}>{mensaje.texto}</div>}

      {modo === 'ciudad' && (
        <FormAgregarCiudad
          plantilla={plantilla}
          ciudadesExistentes={new Set((negocios || []).map((n) => n.ciudad))}
          onCancelar={() => setModo(null)}
          onListo={listo}
        />
      )}
      {modo === 'una' && (
        <FormOperacion
          titulo="Nueva operación"
          areas={areas}
          nombres={plantilla.map((p) => p.nombre)}
          onCancelar={() => setModo(null)}
          onGuardar={async (datos) => {
            await pedir('/api/negocios', 'POST', datos);
            listo(`Operación ${datos.nombre} · ${datos.ciudad} creada.`);
          }}
        />
      )}

      {negocios === null ? (
        <div className="small text-muted mt-3">Cargando operaciones...</div>
      ) : (
        <>
          <div className="d-flex justify-content-between align-items-center mt-3 mb-1">
            <span className="small text-muted">
              {negocios.length - inactivas} activa(s) en {new Set(negocios.filter((n) => n.activo !== false).map((n) => n.ciudad)).size} ciudad(es)
            </span>
            {inactivas > 0 && (
              <div className="form-check form-switch small mb-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  role="switch"
                  id="ver-inactivas"
                  checked={verInactivas}
                  onChange={(e) => setVerInactivas(e.target.checked)}
                />
                <label className="form-check-label" htmlFor="ver-inactivas">Ver inactivas ({inactivas})</label>
              </div>
            )}
          </div>
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>Ciudad</th>
                  <th>Negocio</th>
                  <th>Área</th>
                  <th className="text-end">Vehículos</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {porCiudad.length === 0 && (
                  <tr><td colSpan="5" className="text-muted text-center py-3">No hay operaciones.</td></tr>
                )}
                {porCiudad.map(([ciudad, lista]) =>
                  lista.map((n, i) =>
                    editando === n.id ? (
                      <tr key={n.id}>
                        <td colSpan="5">
                          <FormOperacion
                            titulo={`Editar ${n.nombre} · ${n.ciudad}`}
                            inicial={n}
                            areas={areas}
                            nombres={plantilla.map((p) => p.nombre)}
                            onCancelar={() => setEditando(null)}
                            onGuardar={async (datos) => {
                              await pedir(`/api/negocios/${n.id}`, 'PATCH', datos);
                              listo('Operación actualizada.');
                            }}
                          />
                        </td>
                      </tr>
                    ) : (
                      <tr key={n.id} className={n.activo === false ? 'text-muted' : ''}>
                        <td className="fw-semibold">{i === 0 ? ciudad : ''}</td>
                        <td>
                          {n.nombre}
                          {n.activo === false && <span className="badge bg-secondary ms-1">Inactiva</span>}
                        </td>
                        <td>{n.area || <span className="text-danger small">sin área</span>}</td>
                        <td className="text-end">{n.vehiculos}</td>
                        <td className="text-end text-nowrap">
                          <button type="button" className="btn btn-sm btn-link py-0" onClick={() => { setEditando(n.id); setMensaje(null); }}>
                            Editar
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm py-0 ${n.activo === false ? 'btn-outline-success' : 'btn-outline-secondary'}`}
                            onClick={() => cambiarActivo(n)}
                          >
                            {n.activo === false ? 'Activar' : 'Desactivar'}
                          </button>
                        </td>
                      </tr>
                    )
                  )
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ---------- Agregar una ciudad con los mismos negocios ----------
function FormAgregarCiudad({ plantilla, ciudadesExistentes, onCancelar, onListo }) {
  const [ciudad, setCiudad] = useState('');
  const [elegidos, setElegidos] = useState(() => new Set(plantilla.map((p) => `${p.nombre}|${p.area}`)));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const alternar = (clave) =>
    setElegidos((s) => {
      const n = new Set(s);
      if (n.has(clave)) n.delete(clave);
      else n.add(clave);
      return n;
    });

  async function guardar(e) {
    e.preventDefault();
    setError('');
    const operaciones = plantilla.filter((p) => elegidos.has(`${p.nombre}|${p.area}`));
    if (!ciudad) return setError('Selecciona la ciudad.');
    if (operaciones.length === 0) return setError('Elige al menos un negocio.');
    setGuardando(true);
    try {
      const data = await pedir('/api/negocios', 'POST', { ciudad, operaciones });
      const creadas = data.negocios?.length || 0;
      onListo(
        `${ciudad}: ${creadas} operación(es) creada(s).` +
          (data.repetidas?.length ? ` Ya existían: ${data.repetidas.join(', ')}.` : '')
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form className="border rounded p-3 mt-3 bg-light" onSubmit={guardar}>
      <h6 className="mb-2">Agregar ciudad con los mismos negocios</h6>
      <div className="mb-2" style={{ maxWidth: 320 }}>
        <label className="form-label small mb-1" htmlFor="op-ciudad-nueva">Ciudad</label>
        <SelectorCiudad id="op-ciudad-nueva" className="form-select form-select-sm" value={ciudad} onChange={setCiudad} />
        {ciudad && ciudadesExistentes.has(ciudad) && (
          <div className="form-text">Esta ciudad ya tiene operaciones: solo se crean las que falten.</div>
        )}
      </div>
      <div className="small fw-semibold mb-1">
        Negocios ({elegidos.size} de {plantilla.length})
        <button type="button" className="btn btn-link btn-sm py-0" onClick={() => setElegidos(new Set(plantilla.map((p) => `${p.nombre}|${p.area}`)))}>
          Todos
        </button>
        <button type="button" className="btn btn-link btn-sm py-0" onClick={() => setElegidos(new Set())}>
          Ninguno
        </button>
      </div>
      {plantilla.length === 0 ? (
        <div className="small text-muted mb-2">Aún no hay negocios activos. Usa &quot;Nueva operación&quot;.</div>
      ) : (
        <div className="row g-1 mb-2">
          {plantilla.map((p) => {
            const clave = `${p.nombre}|${p.area}`;
            return (
              <div className="col-sm-6 col-lg-4" key={clave}>
                <div className="form-check small mb-0">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id={`op-${clave}`}
                    checked={elegidos.has(clave)}
                    onChange={() => alternar(clave)}
                  />
                  <label className="form-check-label" htmlFor={`op-${clave}`}>
                    {p.nombre} <span className="text-muted">· {p.area || 'sin área'}</span>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {error && <div className="alert alert-danger py-1 px-2 small">{error}</div>}
      <div className="d-flex gap-2">
        <button className="btn btn-sm btn-primary" type="submit" disabled={guardando}>
          {guardando ? 'Creando...' : 'Crear operaciones'}
        </button>
        <button className="btn btn-sm btn-outline-secondary" type="button" onClick={onCancelar} disabled={guardando}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

// ---------- Crear o editar una operación ----------
function FormOperacion({ titulo, inicial, areas, nombres, onCancelar, onGuardar }) {
  const [datos, setDatos] = useState({
    nombre: inicial?.nombre || '',
    ciudad: inicial?.ciudad || '',
    area: inicial?.area || 'T2',
    direccion: inicial?.direccion || '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const sufijo = inicial?.id || 'nueva';

  async function guardar(e) {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      await onGuardar(datos);
    } catch (err) {
      setError(err.message);
      setGuardando(false);
    }
  }

  return (
    <form className="border rounded p-3 mt-2 bg-light" onSubmit={guardar}>
      <h6 className="mb-2">{titulo}</h6>
      <div className="row g-2">
        <div className="col-md-4">
          <label className="form-label small mb-1" htmlFor={`op-nombre-${sufijo}`}>Negocio</label>
          <input
            id={`op-nombre-${sufijo}`}
            className="form-control form-control-sm"
            list={`op-nombres-${sufijo}`}
            maxLength={80}
            value={datos.nombre}
            onChange={(e) => setDatos((d) => ({ ...d, nombre: e.target.value }))}
          />
          <datalist id={`op-nombres-${sufijo}`}>
            {nombres.map((n) => <option key={n} value={n} />)}
          </datalist>
        </div>
        <div className="col-md-3">
          <label className="form-label small mb-1" htmlFor={`op-ciudad-${sufijo}`}>Ciudad</label>
          <SelectorCiudad
            id={`op-ciudad-${sufijo}`}
            className="form-select form-select-sm"
            value={datos.ciudad}
            onChange={(v) => setDatos((d) => ({ ...d, ciudad: v }))}
          />
        </div>
        <div className="col-md-2">
          <label className="form-label small mb-1" htmlFor={`op-area-${sufijo}`}>Área</label>
          <input
            id={`op-area-${sufijo}`}
            className="form-control form-control-sm"
            list={`op-areas-${sufijo}`}
            maxLength={20}
            placeholder="Ej. T2"
            value={datos.area}
            onChange={(e) => setDatos((d) => ({ ...d, area: e.target.value.toUpperCase() }))}
          />
          <datalist id={`op-areas-${sufijo}`}>
            {areas.map((a) => <option key={a} value={a} />)}
          </datalist>
        </div>
        <div className="col-md-3">
          <label className="form-label small mb-1" htmlFor={`op-direccion-${sufijo}`}>Dirección (opcional)</label>
          <input
            id={`op-direccion-${sufijo}`}
            className="form-control form-control-sm"
            maxLength={150}
            value={datos.direccion}
            onChange={(e) => setDatos((d) => ({ ...d, direccion: e.target.value }))}
          />
        </div>
      </div>
      {error && <div className="alert alert-danger py-1 px-2 small mt-2 mb-0">{error}</div>}
      <div className="d-flex gap-2 mt-2">
        <button className="btn btn-sm btn-primary" type="submit" disabled={guardando}>
          {guardando ? 'Guardando...' : 'Guardar'}
        </button>
        <button className="btn btn-sm btn-outline-secondary" type="button" onClick={onCancelar} disabled={guardando}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
