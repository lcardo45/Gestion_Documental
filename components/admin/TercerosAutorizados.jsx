// ============================================================
// COMPONENTE: Pago a terceros autorizados (ficha del propietario).
// El pago se define POR VEHÍCULO: un propietario puede tener varios
// terceros y cada vehículo le paga al propietario o a uno de ellos.
// Aquí se registran los terceros (nombre y cédula/NIT) y se marca qué
// vehículos le pagan a cada uno. A cada tercero con vehículos se le piden
// sus documentos (tabla aparte en la ficha; los aprueba un administrador).
// ============================================================
'use client';

import { useState } from 'react';

const VACIO = { nombre_completo: '', numero_documento: '', vehiculo_ids: [] };

export default function TercerosAutorizados({ propietarioId, terceros, vehiculos, onCambio }) {
  // null = cerrado; 'nuevo' = agregando; id = editando ese tercero
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(VACIO);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const terceroDeVehiculo = new Map();
  for (const t of terceros) for (const id of t.vehiculo_ids || []) terceroDeVehiculo.set(id, t);
  const alPropietario = vehiculos.filter((v) => !terceroDeVehiculo.has(v.id));

  function abrir(tercero) {
    setError('');
    setEditando(tercero ? tercero.id : 'nuevo');
    setForm(
      tercero
        ? {
            nombre_completo: tercero.nombre_completo || '',
            numero_documento: tercero.numero_documento || '',
            vehiculo_ids: tercero.vehiculo_ids || [],
          }
        : VACIO
    );
  }

  function alternarVehiculo(id) {
    setForm((f) => ({
      ...f,
      vehiculo_ids: f.vehiculo_ids.includes(id) ? f.vehiculo_ids.filter((x) => x !== id) : [...f.vehiculo_ids, id],
    }));
  }

  async function guardar(e) {
    e.preventDefault();
    setGuardando(true);
    setError('');
    const nuevo = editando === 'nuevo';
    const resp = await fetch(
      nuevo ? `/api/propietarios/${propietarioId}/terceros` : `/api/propietarios/${propietarioId}/terceros/${editando}`,
      {
        method: nuevo ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      }
    );
    const data = await resp.json().catch(() => ({}));
    setGuardando(false);
    if (!resp.ok) return setError(data.error || 'No se pudo guardar el tercero.');
    setEditando(null);
    onCambio?.(nuevo ? 'Tercero autorizado registrado.' : 'Tercero autorizado actualizado.');
  }

  async function eliminar(tercero) {
    if (!window.confirm(`¿Eliminar el tercero ${tercero.nombre_completo || 'sin nombre'}? Sus vehículos volverán a pagarle al propietario.`)) {
      return;
    }
    setError('');
    const resp = await fetch(`/api/propietarios/${propietarioId}/terceros/${tercero.id}`, { method: 'DELETE' });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return setError(data.error || 'No se pudo eliminar el tercero.');
    onCambio?.('Tercero autorizado eliminado.');
  }

  return (
    <div className="card p-3 mb-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <h6 className="mb-0">¿A quién se le paga cada vehículo?</h6>
        {editando === null && vehiculos.length > 0 && (
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => abrir(null)}>
            + Agregar tercero autorizado
          </button>
        )}
      </div>
      <div className="small text-muted mb-2">
        Si el pago de un vehículo va a otra persona, registra al tercero y marca sus vehículos. Por cada tercero se piden la
        carta autenticada y el formato de receptor de pago, y sus documentos (cédula, RUT, certificado bancario,
        autorización, declaración y contrato).
      </div>

      <ul className="list-group list-group-flush mb-2">
        {terceros.map((t) => (
          <li className="list-group-item px-0 d-flex flex-wrap justify-content-between align-items-center gap-2" key={t.id}>
            <div>
              <div className="fw-semibold">
                {t.nombre_completo || <span className="text-danger">Sin nombre: completa sus datos</span>}
                {t.numero_documento && <span className="text-muted fw-normal small"> · C.C./NIT {t.numero_documento}</span>}
              </div>
              <div className="small">
                {t.placas.length ? (
                  <>Le pagan: {t.placas.map((p) => <span className="badge bg-primary me-1" key={p}>{p}</span>)}</>
                ) : (
                  <span className="text-muted">Ningún vehículo le paga (no se le piden documentos)</span>
                )}
              </div>
            </div>
            {editando === null && (
              <div className="d-flex gap-1">
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrir(t)}>Editar</button>
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => eliminar(t)}>Eliminar</button>
              </div>
            )}
          </li>
        ))}
        <li className="list-group-item px-0 small">
          <span className="fw-semibold">Al propietario: </span>
          {alPropietario.length ? (
            alPropietario.map((v) => <span className="badge bg-light text-dark border me-1" key={v.id}>{v.placa}</span>)
          ) : (
            <span className="text-muted">ningún vehículo</span>
          )}
        </li>
      </ul>

      {editando !== null && (
        <form className="border rounded p-2 bg-light" onSubmit={guardar}>
          <div className="row g-2">
            <div className="col-12 col-md-5">
              <label className="form-label small mb-1" htmlFor="tercero-nombre">Nombre del tercero</label>
              <input
                id="tercero-nombre"
                className="form-control form-control-sm"
                maxLength={120}
                value={form.nombre_completo}
                onChange={(e) => setForm((f) => ({ ...f, nombre_completo: e.target.value }))}
                required
              />
            </div>
            <div className="col-12 col-md-3">
              <label className="form-label small mb-1" htmlFor="tercero-documento">Cédula / NIT</label>
              <input
                id="tercero-documento"
                className="form-control form-control-sm"
                inputMode="numeric"
                maxLength={15}
                value={form.numero_documento}
                onChange={(e) => setForm((f) => ({ ...f, numero_documento: e.target.value }))}
                required
              />
            </div>
          </div>
          <div className="small mt-2 mb-1">Vehículos que le pagan a este tercero:</div>
          <div className="d-flex flex-wrap gap-3">
            {vehiculos.map((v) => {
              const otro = terceroDeVehiculo.get(v.id);
              const deOtro = otro && otro.id !== editando;
              return (
                <div className="form-check" key={v.id}>
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id={`tercero-veh-${v.id}`}
                    checked={form.vehiculo_ids.includes(v.id)}
                    onChange={() => alternarVehiculo(v.id)}
                  />
                  <label className="form-check-label small" htmlFor={`tercero-veh-${v.id}`}>
                    <strong>{v.placa}</strong>
                    {deOtro && <span className="text-muted"> (hoy le paga a {otro.nombre_completo || 'otro tercero'})</span>}
                  </label>
                </div>
              );
            })}
          </div>
          <div className="d-flex align-items-center gap-2 mt-2">
            <button className="btn btn-sm btn-primary" type="submit" disabled={guardando}>
              {guardando ? 'Guardando...' : 'Guardar tercero'}
            </button>
            <button type="button" className="btn btn-sm btn-link" onClick={() => setEditando(null)} disabled={guardando}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      {error && <div className="small text-danger mt-2">{error}</div>}
    </div>
  );
}
