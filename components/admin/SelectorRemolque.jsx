// ============================================================
// COMPONENTE: Selector de remolque (buscar por placa o registrar uno
// nuevo). Muestra si el remolque ya está enganchado a otro vehículo:
// al elegirlo, pasa a este (queda en el historial de los dos).
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import { TIPOS_REMOLQUE } from '@/lib/vehiculos';

export default function SelectorRemolque({ vehiculoId, seleccionado, onSeleccionar }) {
  const [texto, setTexto] = useState('');
  const [lista, setLista] = useState([]);
  const [nuevo, setNuevo] = useState(null); // { placa, tipo, numero_ejes } mientras se registra
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      fetch(`/api/remolques?buscar=${encodeURIComponent(texto)}`)
        .then((r) => r.json())
        .then((d) => setLista(d.remolques || []))
        .catch(() => setLista([]));
    }, 250);
    return () => clearTimeout(t);
  }, [texto]);

  async function registrar() {
    setError('');
    setGuardando(true);
    const resp = await fetch('/api/remolques', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(nuevo),
    });
    const data = await resp.json().catch(() => ({}));
    setGuardando(false);
    if (!resp.ok) return setError(data.error || 'No se pudo registrar el remolque.');
    onSeleccionar(data.remolque);
    setNuevo(null);
    setTexto(data.remolque.placa);
  }

  if (nuevo) {
    return (
      <div className="border rounded p-2">
        <div className="row g-2">
          <div className="col-sm-4">
            <label className="form-label small mb-1" htmlFor="rem-placa">Placa</label>
            <input
              id="rem-placa"
              className="form-control form-control-sm text-uppercase"
              placeholder="R12345"
              maxLength={7}
              value={nuevo.placa}
              onChange={(e) => setNuevo({ ...nuevo, placa: e.target.value.toUpperCase() })}
            />
          </div>
          <div className="col-sm-4">
            <label className="form-label small mb-1" htmlFor="rem-tipo">Tipo</label>
            <select id="rem-tipo" className="form-select form-select-sm" value={nuevo.tipo} onChange={(e) => setNuevo({ ...nuevo, tipo: e.target.value })}>
              {TIPOS_REMOLQUE.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div className="col-sm-4">
            <label className="form-label small mb-1" htmlFor="rem-ejes">Número de ejes</label>
            <select id="rem-ejes" className="form-select form-select-sm" value={nuevo.numero_ejes} onChange={(e) => setNuevo({ ...nuevo, numero_ejes: e.target.value })}>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        </div>
        {error && <div className="alert alert-danger py-1 px-2 small mt-2 mb-0">{error}</div>}
        <div className="d-flex gap-2 mt-2">
          <button className="btn btn-sm btn-primary" onClick={registrar} disabled={guardando || !nuevo.placa}>
            {guardando ? 'Guardando...' : 'Registrar remolque'}
          </button>
          <button className="btn btn-sm btn-outline-secondary" onClick={() => { setNuevo(null); setError(''); }}>Cancelar</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <input
        className="form-control form-control-sm mb-2"
        placeholder="Buscar remolque por placa..."
        aria-label="Buscar remolque por placa"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
      />
      <div className="list-group mb-2" style={{ maxHeight: 220, overflowY: 'auto' }}>
        {lista.map((r) => {
          const enOtro = r.vehiculo && r.vehiculo.id !== vehiculoId;
          const activo = seleccionado?.id === r.id;
          return (
            <button
              type="button"
              key={r.id}
              className={`list-group-item list-group-item-action py-1 small ${activo ? 'active' : ''}`}
              onClick={() => onSeleccionar(r)}
            >
              <b>{r.placa}</b> · {r.tipo} · {r.numero_ejes} eje(s)
              {enOtro && <span className={activo ? '' : 'text-warning-emphasis'}> · hoy en {r.vehiculo.placa} (pasará a este)</span>}
            </button>
          );
        })}
        {lista.length === 0 && <div className="small text-muted px-1">No hay remolques con esa placa.</div>}
      </div>
      <button
        type="button"
        className="btn btn-sm btn-outline-primary"
        onClick={() => setNuevo({ placa: texto.toUpperCase().replace(/[^A-Z0-9]/g, ''), tipo: TIPOS_REMOLQUE[0], numero_ejes: 2 })}
      >
        + Registrar remolque nuevo
      </button>
    </div>
  );
}
