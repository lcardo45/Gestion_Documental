// ============================================================
// COMPONENTE: Panel de reasignación rápida
// Se abre desde la lista de vehículos. Permite cambiar conductor,
// auxiliar, propietario, negocio o remolque en unos pocos clics, usando
// el mismo buscador que el registro de vehículo nuevo.
// ============================================================
'use client';

import { useState } from 'react';
import BuscadorEntidad from './BuscadorEntidad';
import SelectorRemolque from './SelectorRemolque';

export default function PanelReasignacion({ vehiculo, onCerrar, onGuardado }) {
  const [campo, setCampo] = useState(null); // 'conductor' | 'auxiliar' | 'propietario' | 'negocio' | 'remolque' | null
  const [error, setError] = useState('');
  const [seleccion, setSeleccion] = useState(null);
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);

  async function confirmar() {
    if (!campo) return;
    setGuardando(true);

    const campoApi = campo === 'negocio' ? 'negocio_id' : `${campo}_id`;
    setError('');
    const resp = await fetch(`/api/vehiculos/${vehiculo.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [campoApi]: seleccion?.id || null, motivo_reasignacion: motivo || null }),
    });
    const data = await resp.json().catch(() => ({}));

    setGuardando(false);
    if (!resp.ok) return setError(data.error || 'No se pudo guardar el cambio.');
    setCampo(null);
    setSeleccion(null);
    setMotivo('');
    onGuardado();
  }

  return (
    <div className="card p-3 mb-3 border-primary">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h6 className="mb-0">Reasignar — {vehiculo.placa}</h6>
        <button className="btn btn-sm btn-outline-secondary" onClick={onCerrar}>Cerrar</button>
      </div>

      {!campo ? (
        <div className="d-flex gap-2 flex-wrap">
          <button className="btn btn-sm btn-outline-primary" onClick={() => setCampo('conductor')}>
            Cambiar conductor <span className="text-muted">(la más común)</span>
          </button>
          <button className="btn btn-sm btn-outline-primary" onClick={() => setCampo('auxiliar')}>
            Cambiar auxiliar
          </button>
          <button className="btn btn-sm btn-outline-primary" onClick={() => setCampo('propietario')}>
            Cambiar propietario
          </button>
          <button className="btn btn-sm btn-outline-primary" onClick={() => setCampo('negocio')}>
            Cambiar negocio / operación
          </button>
          <button className="btn btn-sm btn-outline-primary" onClick={() => setCampo('remolque')}>
            Cambiar remolque
          </button>
        </div>
      ) : (
        <>
          {campo === 'negocio' ? (
            <SelectorNegocio seleccion={seleccion} onSeleccionar={setSeleccion} />
          ) : campo === 'remolque' ? (
            <>
              <SelectorRemolque vehiculoId={vehiculo.id} seleccionado={seleccion} onSeleccionar={setSeleccion} />
              <div className="small text-muted mt-1">
                {seleccion ? `Seleccionado: ${seleccion.placa}` : 'Sin seleccionar = quitar el remolque del vehículo.'}
              </div>
            </>
          ) : (
            <BuscadorEntidad tipo={campo} seleccionado={seleccion} onSeleccionar={setSeleccion} opcional />
          )}

          <input
            className="form-control form-control-sm mt-2"
            placeholder="Motivo del cambio (opcional, ej: 'conductor renunció')"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />

          {error && <div className="alert alert-danger py-1 px-2 small mt-2 mb-0">{error}</div>}
          <div className="d-flex gap-2 mt-2">
            <button className="btn btn-sm btn-primary" onClick={confirmar} disabled={guardando}>
              {guardando ? 'Guardando...' : 'Confirmar cambio'}
            </button>
            <button className="btn btn-sm btn-outline-secondary" onClick={() => { setCampo(null); setError(''); }}>Atrás</button>
          </div>
        </>
      )}
    </div>
  );
}

function SelectorNegocio({ seleccion, onSeleccionar }) {
  const [negocios, setNegocios] = useState(null);

  if (negocios === null) {
    fetch('/api/negocios').then((r) => r.json()).then((d) => setNegocios(d.negocios || []));
    return <p className="small text-muted">Cargando negocios...</p>;
  }

  return (
    <select
      className="form-select form-select-sm"
      value={seleccion?.id || ''}
      onChange={(e) => onSeleccionar(negocios.find((n) => n.id === e.target.value) || null)}
    >
      <option value="">Sin negocio fijo</option>
      {negocios.map((n) => <option key={n.id} value={n.id}>{n.nombre} ({n.ciudad})</option>)}
    </select>
  );
}
