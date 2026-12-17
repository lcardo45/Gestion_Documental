// ============================================================
// PÁGINA: /admin/vehiculos/nuevo
// Registro interno de un vehículo por parte del equipo administrativo
// (distinto al formulario público /registro para dueños externos).
//
// Diferencia clave con /registro: aquí SIEMPRE se busca primero si el
// propietario/conductor ya existe (un mismo propietario puede tener
// varios vehículos), en vez de crear uno nuevo cada vez. Si la placa ya
// existe, se avisa y se lleva al módulo de Vehículos para actualizarla.
// ============================================================
'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import BuscadorEntidad from '@/components/admin/BuscadorEntidad';
import { limpiar, LONGITUD, validarPlaca } from '@/lib/validaciones';
import { AMBIENTES } from '@/lib/ambientes';
import OpcionesTipoVehiculo from '@/components/OpcionesTipoVehiculo';
import { TIPOS_VEHICULO } from '@/lib/vehiculos';

const TIPOS_SERVICIO = ['Carga', 'Pasajeros', 'Mixto'];

export default function PaginaVehiculoNuevo() {
  const router = useRouter();
  const [negocios, setNegocios] = useState([]);
  const [propietario, setPropietario] = useState(null);
  const [conductor, setConductor] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [placaRepetida, setPlacaRepetida] = useState(null); // { url } si ya existe

  const [datos, setDatos] = useState({
    placa: '',
    tipo_vehiculo: TIPOS_VEHICULO[0],
    tipo_servicio: TIPOS_SERVICIO[0],
    ambiente: '',
    marca: '',
    modelo: '',
    anio: '',
    negocio_id: '',
    es_fijo: false,
    gps: false,
    inscrito_rndc: false,
    kilometraje_actual: '',
  });

  useEffect(() => {
    fetch('/api/negocios').then((r) => r.json()).then((d) => setNegocios(d.negocios || []));
  }, []);

  async function revisarPlaca(placa) {
    if (validarPlaca(placa)) return null;
    try {
      const resp = await fetch(`/api/vehiculos/existe?placa=${encodeURIComponent(placa)}`, { cache: 'no-store' });
      const data = await resp.json();
      setPlacaRepetida(data.existe ? data : null);
      return data.existe ? data : null;
    } catch {
      return null;
    }
  }

  async function guardar() {
    setError('');
    if (!propietario) return setError('Debes seleccionar o crear un propietario.');
    const errorPlaca = validarPlaca(datos.placa);
    if (errorPlaca) return setError(errorPlaca);
    if (!datos.ambiente) return setError('Selecciona el ambiente del vehículo.');
    const anioMax = new Date().getFullYear() + 1;
    if (datos.anio && (Number(datos.anio) < 1970 || Number(datos.anio) > anioMax)) {
      return setError(`El año debe estar entre 1970 y ${anioMax}.`);
    }

    setGuardando(true);
    const resp = await fetch('/api/vehiculos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...datos,
        anio: datos.anio ? Number(datos.anio) : null,
        kilometraje_actual: Number(datos.kilometraje_actual) || 0,
        negocio_id: datos.negocio_id || null,
        propietario_id: propietario.id,
        conductor_id: conductor?.id || null,
      }),
    });
    const data = await resp.json();
    setGuardando(false);

    if (resp.status === 409) return setPlacaRepetida({ url: data.url || `/admin/vehiculos?placa=${datos.placa}` });
    if (!resp.ok) return setError(data.error || 'Error al crear el vehículo.');
    router.push('/admin/vehiculos');
  }

  return (
    <div className="container py-4" style={{ maxWidth: 640 }}>
      <h2 className="mb-4">Registrar vehículo nuevo</h2>

      <div className="card p-3 mb-3">
        <h6 className="mb-2">1. Propietario</h6>
        <BuscadorEntidad tipo="propietario" seleccionado={propietario} onSeleccionar={setPropietario} />
      </div>

      <div className="card p-3 mb-3">
        <h6 className="mb-2">2. Conductor asignado (opcional)</h6>
        <BuscadorEntidad tipo="conductor" seleccionado={conductor} onSeleccionar={setConductor} opcional />
      </div>

      <div className="card p-3 mb-3">
        <h6 className="mb-3">3. Datos del vehículo</h6>
        <div className="row g-2">
          <div className="col-6">
            <label className="form-label small">Placa</label>
            <input
              className="form-control text-uppercase"
              maxLength={6}
              placeholder="Ej: ABC123"
              value={datos.placa}
              onChange={(e) => {
                setPlacaRepetida(null);
                setDatos({ ...datos, placa: limpiar.placa(e.target.value) });
              }}
              onBlur={() => revisarPlaca(datos.placa)}
            />
          </div>
          {placaRepetida && (
            <div className="col-12">
              <div className="alert alert-warning py-2 mb-0 d-flex flex-wrap justify-content-between align-items-center gap-2">
                <span>
                  <strong>La placa {datos.placa} ya está registrada.</strong> No se crea de nuevo: actualízala en Vehículos.
                </span>
                <button type="button" className="btn btn-sm btn-warning" onClick={() => router.push(placaRepetida.url || `/admin/vehiculos?placa=${datos.placa}`)}>
                  Ir a Vehículos →
                </button>
              </div>
            </div>
          )}
          <div className="col-6">
            <label className="form-label small">Kilometraje actual</label>
            <input
              className="form-control"
              inputMode="numeric"
              value={datos.kilometraje_actual}
              onChange={(e) => setDatos({ ...datos, kilometraje_actual: limpiar.digitos(e.target.value, LONGITUD.kilometraje) })}
            />
          </div>
          <div className="col-6">
            <label className="form-label small">Tipo de vehículo</label>
            <select className="form-select" value={datos.tipo_vehiculo} onChange={(e) => setDatos({ ...datos, tipo_vehiculo: e.target.value })}>
              <OpcionesTipoVehiculo />
            </select>
          </div>
          <div className="col-6">
            <label className="form-label small">Tipo de servicio</label>
            <select className="form-select" value={datos.tipo_servicio} onChange={(e) => setDatos({ ...datos, tipo_servicio: e.target.value })}>
              {TIPOS_SERVICIO.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div className="col-6">
            <label className="form-label small" htmlFor="nv-ambiente">Ambiente *</label>
            <select id="nv-ambiente" className="form-select" value={datos.ambiente} onChange={(e) => setDatos({ ...datos, ambiente: e.target.value })}>
              <option value="">Selecciona...</option>
              {AMBIENTES.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
          <div className="col-6">
            <label className="form-label small">Marca</label>
            <input className="form-control" value={datos.marca} onChange={(e) => setDatos({ ...datos, marca: limpiar.textoCorto(e.target.value) })} />
          </div>
          <div className="col-6">
            <label className="form-label small">Modelo</label>
            <input className="form-control" value={datos.modelo} onChange={(e) => setDatos({ ...datos, modelo: limpiar.textoCorto(e.target.value) })} />
          </div>
          <div className="col-6">
            <label className="form-label small">Año</label>
            <input className="form-control" inputMode="numeric" placeholder="Ej: 2018" value={datos.anio} onChange={(e) => setDatos({ ...datos, anio: limpiar.digitos(e.target.value, LONGITUD.anio) })} />
          </div>
          <div className="col-6">
            <label className="form-label small">Negocio (opcional)</label>
            <select className="form-select" value={datos.negocio_id} onChange={(e) => setDatos({ ...datos, negocio_id: e.target.value })}>
              <option value="">Sin negocio fijo</option>
              {negocios.map((n) => <option key={n.id} value={n.id}>{n.nombre} ({n.ciudad})</option>)}
            </select>
          </div>

          <div className="col-12 d-flex gap-3 mt-2">
            <div className="form-check">
              <input
                type="checkbox"
                className="form-check-input"
                id="es_fijo"
                checked={datos.es_fijo}
                onChange={(e) => setDatos({ ...datos, es_fijo: e.target.checked })}
              />
              <label className="form-check-label small" htmlFor="es_fijo">Fijo en ese negocio</label>
            </div>
            <div className="form-check">
              <input
                type="checkbox"
                className="form-check-input"
                id="gps"
                checked={datos.gps}
                onChange={(e) => setDatos({ ...datos, gps: e.target.checked })}
              />
              <label className="form-check-label small" htmlFor="gps">Tiene GPS</label>
            </div>
            <div className="form-check">
              <input
                type="checkbox"
                className="form-check-input"
                id="rndc"
                checked={datos.inscrito_rndc}
                onChange={(e) => setDatos({ ...datos, inscrito_rndc: e.target.checked })}
              />
              <label className="form-check-label small" htmlFor="rndc">Inscrito en RNDC</label>
            </div>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      <button className="btn btn-primary w-100" onClick={guardar} disabled={guardando || !!placaRepetida}>
        {guardando ? 'Guardando...' : 'Registrar vehículo'}
      </button>
    </div>
  );
}
