// ============================================================
// PÁGINA: /actualizar-documentos
// Módulo de autogestión para subir renovaciones.
// ============================================================
'use client';

import { useState } from 'react';
import { limpiar, LONGITUD } from '@/lib/validaciones';
import { subirDocumento, usarPaseCarga } from '@/lib/subirDocumento';
import { acceptDe } from '@/lib/formatosDocumento';
import SelectorDobleCara from '@/components/SelectorDobleCara';

export default function PaginaActualizarDocumentos() {
  const [cedula, setCedula] = useState('');
  const [placa, setPlaca] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState('');
  const [resultado, setResultado] = useState(null);

  async function buscarVehiculo(e) {
    e.preventDefault();
    setError('');
    setResultado(null);

    if (!cedula.trim() || !placa.trim()) {
      setError('Ingresa tu número de documento y la placa del vehículo.');
      return;
    }

    setBuscando(true);
    try {
      const resp = await fetch('/api/publico/buscar-flota', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ numero_documento: cedula, placa }),
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se encontró la información.');

      usarPaseCarga(data.pase_carga);
      setResultado(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBuscando(false);
    }
  }

  return (
    <div className="container py-5" style={{ maxWidth: 720 }}>
      <div className="text-center mb-4">
        <h2 className="fw-bold">Actualización de Documentos</h2>
        <p className="text-muted">
          Consulta el estado de tu documentación y sube tus renovaciones.
        </p>
      </div>

      {!resultado ? (
        <div className="card shadow-sm border-0 mx-auto" style={{ maxWidth: 480 }}>
          <div className="card-body p-4">
            <h5 className="card-title mb-3">Consulta tu vehículo</h5>
            <form onSubmit={buscarVehiculo}>
              <div className="mb-3">
                <label className="form-label">Número de Documento (Cédula / NIT)</label>
                <input
                  type="text"
                  className="form-control form-control-lg"
                  placeholder="Ej: 1020304050"
                  inputMode="numeric"
                  maxLength={LONGITUD.cedula.max}
                  value={cedula}
                  onChange={(e) => setCedula(limpiar.digitos(e.target.value, LONGITUD.cedula.max))}
                />
              </div>

              <div className="mb-3">
                <label className="form-label">Placa del Vehículo</label>
                <input
                  type="text"
                  className="form-control form-control-lg text-uppercase"
                  placeholder="Ej: AAA111"
                  maxLength={6}
                  value={placa}
                  onChange={(e) => setPlaca(limpiar.placa(e.target.value))}/>
              </div>

              {error && <div className="alert alert-danger py-2">{error}</div>}

              <button
                type="submit"
                className="btn btn-primary btn-lg w-100 mt-2"
                disabled={buscando}>
                {buscando ? 'Consultando...' : 'Consultar Documentos'}
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div>
          <div className="card border-0 shadow-sm p-3 mb-4 bg-light">
            <div className="d-flex justify-content-between align-items-center">
              <div>
                <h4 className="mb-1 text-primary">Placa: {resultado.vehiculo.placa}</h4>
                <p className="mb-0 small text-muted">
                  Conductor: {resultado.vehiculo.conductor?.nombre_completo || 'N/A'} | 
                  Propietario: {resultado.vehiculo.propietario?.nombre_completo || 'N/A'}
                </p>
              </div>
              <button
                className="btn btn-outline-secondary btn-sm"
                onClick={() => setResultado(null)}>
                Nueva Consulta
              </button>
            </div>
          </div>

          <h5 className="mb-3">Estado de Documentación</h5>

          <div className="d-flex flex-column gap-3">
            {resultado.checklist.map((item) => (
              <TarjetaDocumentoPublica
                key={item.tipo_documento.id}
                item={item}
                vehiculoId={resultado.vehiculo.id}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TarjetaDocumentoPublica({ item, vehiculoId }) {
  const { tipo_documento, documento_actual, entidad_id, entidad_tipo } = item;
  const [subiendo, setSubiendo] = useState(false);
  const [mensaje, setMensaje] = useState(null);
  const [docState, setDocState] = useState(documento_actual);
  const [porCaras, setPorCaras] = useState(false);

  function manejarSubida(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) subir(file);
  }

  async function subir(file) {
    setSubiendo(true);
    setMensaje(null);

    try {
      // Cumplir con la regla chk_pertenece_a_uno_solo enviando exactamente la entidad correcta
      const entidad = { tipo_documento_id: tipo_documento.id };
      if (entidad_tipo === 'vehiculo') entidad.vehiculo_id = vehiculoId;
      else if (entidad_tipo === 'propietario') entidad.propietario_id = entidad_id;
      // Documento de pago a tercero: queda ligado al tercero de este vehículo
      if (item.tercero_autorizado_id) entidad.tercero_autorizado_id = item.tercero_autorizado_id;
      else if (entidad_tipo === 'conductor') entidad.conductor_id = entidad_id;

      const data = await subirDocumento(file, entidad);

      setDocState(data.documento);
      setPorCaras(false);
      setMensaje({ tipo: 'exito', texto: 'Documento subido correctamente. En estado de revisión.' });
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message });
    } finally {
      setSubiendo(false);
    }
  }

  function renderEstado() {
    if (!docState) return <span className="badge bg-secondary">Sin Cargar</span>;
    if (docState.estado === 'vencido') return <span className="badge bg-danger">Vencido</span>;
    if (docState.estado === 'por_vencer') return <span className="badge bg-warning text-dark">Por Vencer</span>;
    return <span className="badge bg-success">Vigente</span>;
  }

  return (
    <div className="card shadow-sm border-0">
      <div className="card-body d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-3">
        <div>
          <div className="d-flex align-items-center gap-2 mb-1">
            <h6 className="mb-0 fw-bold">{tipo_documento.nombre}</h6>
            {renderEstado()}
          </div>
          <p className="small text-muted mb-0">
            Aplica a: <strong className="text-capitalize">{tipo_documento.aplica_a}</strong> | 
            {docState?.fecha_vencimiento
              ? ` Vencimiento: ${docState.fecha_vencimiento}`
              : ' Sin fecha de vencimiento registrada'}
          </p>
        </div>

        <div className="text-md-end">
          <label className={`btn btn-sm ${docState ? 'btn-outline-primary' : 'btn-primary'} mb-0`}>
            {subiendo ? 'Analizando con OCR...' : docState ? 'Actualizar Archivo' : 'Subir Documento'}
            <input
              type="file"
              hidden
              accept={acceptDe(tipo_documento)}
              disabled={subiendo || !entidad_id}
              onChange={manejarSubida}
            />
          </label>
          {tipo_documento.doble_cara && entidad_id && !porCaras && (
            <button type="button" className="btn btn-sm btn-outline-secondary ms-1" disabled={subiendo} onClick={() => setPorCaras(true)}>
              Frente y reverso
            </button>
          )}
        </div>
      </div>
      {porCaras && (
        <div className="px-3 pb-3">
          <SelectorDobleCara
            nombre={tipo_documento.nombre}
            deshabilitado={subiendo}
            onListo={subir}
            onCancelar={() => setPorCaras(false)}
          />
        </div>
      )}

      {mensaje && (
        <div className={`card-footer py-2 small ${mensaje.tipo === 'exito' ? 'bg-success-subtle text-success' : 'bg-danger-subtle text-danger'}`}>
          {mensaje.texto}
        </div>
      )}
    </div>
  );
}