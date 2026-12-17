// ============================================================
// COMPONENTE: Supresión de datos del titular (Habeas Data, Ley 1581)
// Solo lo ve un administrador. Muestra qué se va a borrar, pide el motivo
// y que escriba la cédula para confirmar. Ver /api/admin/supresion.
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

export default function BotonSupresion({ entidad, id, volverA }) {
  const router = useRouter();
  const [esAdmin, setEsAdmin] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [revision, setRevision] = useState(null);
  const [motivo, setMotivo] = useState('');
  const [cedula, setCedula] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setEsAdmin(d?.rol === 'admin'))
      .catch(() => setEsAdmin(false));
  }, []);

  if (!esAdmin) return null;

  async function abrir() {
    setAbierto(true);
    setError('');
    setRevision(null);
    const resp = await fetch(`/api/admin/supresion?entidad=${entidad}&id=${id}`, { cache: 'no-store' });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return setError(data.error || 'No se pudo revisar.');
    setRevision(data);
  }

  async function suprimir() {
    if (!window.confirm('Esto BORRA DEFINITIVAMENTE los datos, documentos y archivos de esta persona. No se puede deshacer. ¿Continuar?')) return;
    setOcupado(true);
    setError('');
    const resp = await fetch('/api/admin/supresion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entidad, id, motivo, confirmar_documento: cedula }),
    });
    const data = await resp.json().catch(() => ({}));
    setOcupado(false);
    if (!resp.ok) return setError(data.error || 'No se pudo suprimir.');
    window.alert(data.mensaje);
    router.push(volverA);
  }

  return (
    <div className="card border-danger-subtle p-3 mt-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div>
          <div className="fw-semibold text-danger">Supresión de datos (Habeas Data)</div>
          <div className="small text-muted">Solo cuando el titular lo solicite. Borra todo y no se puede deshacer.</div>
        </div>
        {!abierto && (
          <button className="btn btn-sm btn-outline-danger" onClick={abrir}>Suprimir datos del titular</button>
        )}
      </div>

      {abierto && (
        <div className="mt-3">
          {error && <div className="alert alert-danger py-2 small">{error}</div>}
          {!revision && !error && <div className="small text-muted">Revisando...</div>}
          {revision && (
            <>
              <ul className="small mb-2">
                <li><b>{revision.persona.nombre_completo}</b> (C.C. {revision.persona.numero_documento})</li>
                <li>{revision.documentos} documento(s) con sus archivos</li>
                <li>{revision.consultas_validiti} consulta(s) de Validiti</li>
                {revision.vehiculos_inactivos.length > 0 && <li>Se desvincula de: {revision.vehiculos_inactivos.join(', ')}</li>}
              </ul>
              {!revision.puede ? (
                <div className="alert alert-warning py-2 small mb-0">
                  Tiene vehículos activos ({revision.vehiculos_activos.join(', ')}). Desvincúlelo o pase esos vehículos a
                  Spot antes de suprimir.
                </div>
              ) : (
                <div className="row g-2 align-items-end">
                  <div className="col-md-6">
                    <label className="form-label small mb-1" htmlFor="sup-motivo">Motivo / solicitud *</label>
                    <input id="sup-motivo" className="form-control form-control-sm" maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: Solicitud del titular por correo del 1/12/2026" aria-describedby="sup-motivo-aviso" />
                    <div id="sup-motivo-aviso" className="form-text text-warning-emphasis">
                      ⚠️ No escribas nombres, cédulas, teléfonos ni correos del titular: este motivo se conserva después de borrar sus datos.
                    </div>
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-1" htmlFor="sup-cedula">Escribe la cédula para confirmar *</label>
                    <input id="sup-cedula" className="form-control form-control-sm" inputMode="numeric" value={cedula} onChange={(e) => setCedula(e.target.value.replace(/\D/g, ''))} />
                  </div>
                  <div className="col-md-3 d-flex gap-2">
                    <button className="btn btn-sm btn-danger" disabled={ocupado || !motivo.trim() || !cedula} onClick={suprimir}>
                      {ocupado ? 'Suprimiendo...' : 'Suprimir'}
                    </button>
                    <button className="btn btn-sm btn-outline-secondary" disabled={ocupado} onClick={() => setAbierto(false)}>Cancelar</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
