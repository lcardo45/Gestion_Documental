// ============================================================
// COMPONENTE: Buscador de Propietario, Conductor o Auxiliar
// Reutilizable en /admin/vehiculos/nuevo y en la reasignación rápida.
//
// Flujo: el usuario escribe (cédula o nombre) -> se buscan coincidencias
// en /api/propietarios o /api/conductores -> si encuentra, lo selecciona
// de la lista; si no existe, un botón "Crear nuevo" abre un mini-formulario
// sin salir de la pantalla.
// ============================================================
'use client';

import { useState, useEffect, useRef } from 'react';
import {
  limpiar, LONGITUD, primerError, validarCedula, validarNombre, validarTelefono, validarCorreo, validarFechaExpedicion,
} from '@/lib/validaciones';
import { subirDocumento } from '@/lib/subirDocumento';

export default function BuscadorEntidad({ tipo, seleccionado, onSeleccionar, opcional = false }) {
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [mostrarCrear, setMostrarCrear] = useState(false);
  const debounceRef = useRef(null);

  const endpoint = tipo === 'propietario' ? '/api/propietarios' : '/api/conductores';
  const etiquetaTipo = tipo;
  // Conductores y auxiliares viven en la misma tabla: se filtra por tipo
  const filtroTipo = tipo === 'propietario' ? '' : `&tipo=${tipo}`;

  useEffect(() => {
    if (!texto.trim()) {
      setResultados([]);
      return;
    }
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setBuscando(true);
      const resp = await fetch(`${endpoint}?buscar=${encodeURIComponent(texto)}${filtroTipo}`);
      const data = await resp.json();
      setResultados(data[tipo === 'propietario' ? 'propietarios' : 'conductores'] || []);
      setBuscando(false);
    }, 350); // espera a que la persona termine de escribir antes de buscar
    return () => clearTimeout(debounceRef.current);
  }, [texto, endpoint, tipo, filtroTipo]);

  // Si ya hay uno seleccionado, mostramos su tarjeta en vez del buscador
  if (seleccionado) {
    return (
      <div className="card p-3 mb-2">
        <div className="d-flex justify-content-between align-items-start">
          <div>
            <div className="fw-bold">{seleccionado.nombre_completo}</div>
            <div className="text-muted small">CC {seleccionado.numero_documento}</div>
          </div>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => onSeleccionar(null)}>
            Cambiar
          </button>
        </div>
      </div>
    );
  }

  if (mostrarCrear) {
    return (
      <FormularioCrearRapido
        tipo={tipo}
        onCreado={(entidad) => { onSeleccionar(entidad); setMostrarCrear(false); }}
        onCancelar={() => setMostrarCrear(false)}
      />
    );
  }

  return (
    <div className="mb-2">
      <input
        className="form-control"
        placeholder={`Buscar ${etiquetaTipo} por cédula o nombre...`}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
      />
      {buscando && <div className="small text-muted mt-1">Buscando...</div>}

      {resultados.length > 0 && (
        <div className="list-group mt-1">
          {resultados.map((r) => (
            <button
              type="button"
              key={r.id}
              className="list-group-item list-group-item-action"
              onClick={() => onSeleccionar(r)}
            >
              <div className="fw-bold">{r.nombre_completo}</div>
              <div className="text-muted small">CC {r.numero_documento}</div>
            </button>
          ))}
        </div>
      )}

      {texto.trim() && !buscando && resultados.length === 0 && (
        <div className="alert alert-light border small mt-2 mb-0">
          No se encontró ningún {etiquetaTipo} con ese dato.
        </div>
      )}

      <button type="button" className="btn btn-sm btn-link ps-0 mt-1" onClick={() => setMostrarCrear(true)}>
        + Crear {etiquetaTipo} nuevo
      </button>
      {opcional && (
        <div className="small text-muted mt-1">Este campo es opcional, puedes dejarlo sin asignar por ahora.</div>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Mini-formulario para crear un propietario o conductor nuevo
// sin salir de la pantalla de registro del vehículo. Pide la fecha de
// expedición de la cédula y, para un propietario nuevo, la autorización
// de tratamiento de datos firmada (plantilla descargable).
// ------------------------------------------------------------
function FormularioCrearRapido({ tipo, onCreado, onCancelar }) {
  const [datos, setDatos] = useState({
    numero_documento: '',
    nombre_completo: '',
    fecha_expedicion_documento: '',
    telefono: '',
    correo: '',
  });
  const [autorizacion, setAutorizacion] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const esPropietario = tipo === 'propietario';
  const endpoint = esPropietario ? '/api/propietarios' : '/api/conductores';

  async function guardar() {
    const errorValidacion = primerError(
      validarCedula(datos.numero_documento),
      validarNombre(datos.nombre_completo),
      validarFechaExpedicion(datos.fecha_expedicion_documento),
      !esPropietario ? validarTelefono(datos.telefono) : '',
      validarCorreo(datos.correo)
    );
    if (errorValidacion) {
      setError(errorValidacion);
      return;
    }
    setGuardando(true);
    setError('');
    try {
      // Propietario nuevo: la autorización firmada se pide ANTES de crearlo
      let tipoAutorizacion = null;
      if (esPropietario) {
        const [respNuevo, respTipos] = await Promise.all([
          fetch('/api/publico/propietario-nuevo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ numero_documento: datos.numero_documento }),
          }),
          fetch('/api/tipos-documento'),
        ]);
        const nuevo = await respNuevo.json();
        if (nuevo.requiere_autorizacion !== false) {
          if (!autorizacion) throw new Error('Adjunta la autorización de tratamiento de datos firmada.');
          const { tipos } = await respTipos.json();
          tipoAutorizacion = (tipos || []).find(
            (t) => t.aplica_a === 'propietario' && /autorizaci[oó]n tratamiento/i.test(t.nombre)
          );
          if (!tipoAutorizacion) throw new Error('No se encontró el tipo "Autorización tratamiento de datos" (falta correr la migración).');
        }
      }

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tipo === 'auxiliar' ? { ...datos, tipo: 'auxiliar' } : datos),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Error al crear');
      const entidad = data[esPropietario ? 'propietario' : 'conductor'];

      if (tipoAutorizacion && autorizacion) {
        await subirDocumento(autorizacion, { tipo_documento_id: tipoAutorizacion.id, propietario_id: entidad.id });
      }
      onCreado(entidad);
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="card p-3 mb-2 border-primary">
      <h6 className="mb-2">Crear {tipo} nuevo</h6>
      <div className="row g-2">
        <div className="col-6">
          <input
            className="form-control form-control-sm"
            placeholder="Número de documento"
            inputMode="numeric"
            value={datos.numero_documento}
            onChange={(e) => setDatos({ ...datos, numero_documento: limpiar.digitos(e.target.value, LONGITUD.cedula.max) })}
          />
        </div>
        <div className="col-6">
          <input
            className="form-control form-control-sm"
            placeholder="Nombre completo"
            value={datos.nombre_completo}
            onChange={(e) => setDatos({ ...datos, nombre_completo: limpiar.nombre(e.target.value) })}
          />
        </div>
        <div className="col-6">
          <input
            type="date"
            className="form-control form-control-sm"
            aria-label="Fecha de expedición de la cédula"
            title="Fecha de expedición de la cédula"
            min="1940-01-01"
            max={new Date().toISOString().slice(0, 10)}
            value={datos.fecha_expedicion_documento}
            onChange={(e) => setDatos({ ...datos, fecha_expedicion_documento: e.target.value })}
          />
          <div className="form-text" style={{ fontSize: '0.7rem' }}>Expedición de la cédula</div>
        </div>
        {esPropietario && (
          <div className="col-12">
            <label className="form-label small mb-1" htmlFor="crear-autorizacion">
              Autorización de tratamiento de datos firmada (si el propietario es nuevo) ·{' '}
              <a href="/api/plantillas/autorizacion-datos" target="_blank" rel="noopener noreferrer">descargar plantilla</a>
            </label>
            <input
              id="crear-autorizacion"
              type="file"
              accept="image/*,.pdf"
              className="form-control form-control-sm"
              onChange={(e) => setAutorizacion(e.target.files?.[0] || null)}
            />
          </div>
        )}
        {tipo !== 'propietario' && (
          <div className="col-6">
            <input
              className="form-control form-control-sm"
              placeholder="Celular (WhatsApp)"
              inputMode="numeric"
              value={datos.telefono}
              onChange={(e) => setDatos({ ...datos, telefono: limpiar.digitos(e.target.value, LONGITUD.telefono) })}
            />
          </div>
        )}
        <div className="col-6">
          <input
            className="form-control form-control-sm"
            placeholder="Correo (opcional)"
            value={datos.correo}
            onChange={(e) => setDatos({ ...datos, correo: limpiar.correo(e.target.value) })}
          />
        </div>
      </div>
      {error && <div className="alert alert-danger py-1 px-2 small mt-2 mb-0">{error}</div>}
      <div className="d-flex gap-2 mt-2">
        <button type="button" className="btn btn-sm btn-primary" onClick={guardar} disabled={guardando}>
          {guardando ? 'Guardando...' : 'Guardar y seleccionar'}
        </button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onCancelar}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
