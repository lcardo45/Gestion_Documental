// ============================================================
// PÁGINA: /admin/configuracion (solo admin)
// Interruptores generales del aplicativo (ver lib/configuracion.js):
//   - Aprobar documentos de vehículo y conductor (hoy apagado: basta
//     con subirlos; solo los del propietario se aprueban).
//   - Respaldos de Servicios ADM activos (reciben la solicitud de InfoLAFT).
//   - Días para volver a consultar Validiti.
//   - Operaciones (negocio + ciudad + área): crear, editar, desactivar.
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Cargando from '@/components/Cargando';
import GestionOperaciones from '@/components/admin/GestionOperaciones';

export default function PaginaConfiguracion() {
  const router = useRouter();
  const [config, setConfig] = useState(null);
  const [equipoAdm, setEquipoAdm] = useState([]);
  const [dias, setDias] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((sesion) => {
        if (sesion?.rol !== 'admin') return router.push('/dashboard');
        fetch('/api/configuracion')
          .then((r) => r.json())
          .then((d) => {
            setConfig(d.configuracion);
            setDias(String(d.configuracion?.dias_reconsulta_validiti ?? 30));
          });
        fetch('/api/admin/usuarios')
          .then((r) => r.json())
          .then((d) => setEquipoAdm((d.usuarios || []).filter((u) => u.servicios_adm)));
      });
  }, [router]);

  async function guardar(cambios) {
    setGuardando(true);
    setAviso('');
    setError('');
    try {
      const resp = await fetch('/api/configuracion', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cambios),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudo guardar.');
      setConfig(data.configuracion);
      setAviso('Cambios guardados.');
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  }

  if (!config) return <div className="container py-4"><Cargando texto="Cargando..." /></div>;

  const principal = equipoAdm.filter((u) => u.servicios_adm === 'principal');
  const respaldos = equipoAdm.filter((u) => u.servicios_adm === 'respaldo');

  return (
    <div className="container py-4" style={{ maxWidth: 820 }}>
      <h2 className="fw-bold mb-1">Configuración</h2>
      <p className="text-muted small mb-4">Interruptores generales. Los cambios aplican de inmediato para todos.</p>

      {aviso && <div className="alert alert-success py-2">{aviso}</div>}
      {error && <div className="alert alert-danger py-2">{error}</div>}

      <div className="card p-3 mb-3">
        <div className="form-check form-switch">
          <input
            className="form-check-input"
            type="checkbox"
            role="switch"
            id="aprobar-no-propietario"
            checked={!!config.aprobar_documentos_no_propietario}
            disabled={guardando}
            onChange={(e) => guardar({ aprobar_documentos_no_propietario: e.target.checked })}
          />
          <label className="form-check-label fw-semibold" htmlFor="aprobar-no-propietario">
            Aprobar documentos del vehículo
          </label>
        </div>
        <p className="small text-muted mb-0 mt-1">
          {config.aprobar_documentos_no_propietario
            ? 'Encendido: los documentos del vehículo también necesitan que una persona los apruebe.'
            : 'Apagado: los documentos del vehículo quedan listos con solo subirlos.'}{' '}
          Los del propietario y del conductor siempre los aprueba un administrador (Servicios ADM).
        </p>
      </div>

      <div className="card p-3 mb-3">
        <div className="form-check form-switch">
          <input
            className="form-check-input"
            type="checkbox"
            role="switch"
            id="respaldos-adm"
            checked={!!config.respaldos_servicios_adm_activos}
            disabled={guardando}
            onChange={(e) => guardar({ respaldos_servicios_adm_activos: e.target.checked })}
          />
          <label className="form-check-label fw-semibold" htmlFor="respaldos-adm">
            Respaldos de Servicios ADM activos
          </label>
        </div>
        <p className="small text-muted mb-2 mt-1">
          La solicitud de InfoLAFT siempre le llega a la persona principal.
          {config.respaldos_servicios_adm_activos ? ' Ahora también les llega a los respaldos.' : ' Los respaldos no la reciben mientras esté apagado.'}
        </p>
        <div className="small">
          <div>
            <strong>Principal:</strong>{' '}
            {principal.length ? principal.map((u) => `${u.nombre_completo} (${u.correo})`).join(', ') : <span className="text-danger">sin asignar</span>}
          </div>
          <div>
            <strong>Respaldos:</strong>{' '}
            {respaldos.length ? respaldos.map((u) => `${u.nombre_completo} (${u.correo})`).join(', ') : <span className="text-muted">ninguno</span>}
          </div>
          <div className="text-muted mt-1">
            Se asignan en <Link href="/admin/usuarios">Usuarios</Link> (usuarios con rol admin).
          </div>
        </div>
      </div>

      <form
        className="card p-3 mb-3"
        onSubmit={(e) => {
          e.preventDefault();
          guardar({ dias_reconsulta_validiti: Number(dias) });
        }}
      >
        <label className="form-label fw-semibold" htmlFor="dias-validiti">Días para volver a consultar Validiti</label>
        <div className="d-flex gap-2" style={{ maxWidth: 260 }}>
          <input
            id="dias-validiti"
            className="form-control form-control-sm"
            inputMode="numeric"
            value={dias}
            onChange={(e) => setDias(e.target.value.replace(/\D/g, '').slice(0, 3))}
          />
          <button className="btn btn-sm btn-primary" type="submit" disabled={guardando || dias === ''}>
            Guardar
          </button>
        </div>
        <p className="small text-muted mb-0 mt-1">
          Un conductor o vehículo se puede consultar de nuevo cuando su última consulta tiene más de estos días.
        </p>
      </form>

      <GestionOperaciones />

      <div className="card p-3 mb-3">
        <h5 className="fw-semibold mb-1">Plantillas</h5>
        <p className="small text-muted mb-2">
          La plantilla de autorización de tratamiento de datos y los demás formatos (contrato, manuales...) ahora están en la
          maestra de plantillas: la descarga cualquiera y solo los administradores la modifican.
        </p>
        <div>
          <a className="btn btn-sm btn-outline-primary" href="/plantillas">Ir a Plantillas</a>
        </div>
      </div>

      <PruebaAlarmas />

      <KilometrajeCeluweb />

      <TiposDocumento />
    </div>
  );
}

// ------------------------------------------------------------
// Prueba de alarmas por correo: manda una alarma de ejemplo (la misma
// tabla del correo diario, asunto [PRUEBA]) a un correo, para ver si
// llega o si Microsoft la retiene. Y muestra, sin enviar nada, a quién
// le llegaría cada alarma hoy. Usa /api/cron/notificaciones-diarias.
// ------------------------------------------------------------
function PruebaAlarmas() {
  const [correo, setCorreo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [simulacion, setSimulacion] = useState(null);
  const [error, setError] = useState('');

  async function enviarPrueba(e) {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) return setError('Escribe un correo válido.');
    setEnviando(true);
    setError('');
    setResultado(null);
    try {
      const resp = await fetch(`/api/cron/notificaciones-diarias?prueba=${encodeURIComponent(correo.trim())}&alerta=1`);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo enviar la prueba.');
      setResultado(data);
    } catch (err) {
      setError(err.message);
    }
    setEnviando(false);
  }

  async function verDestinatarios() {
    setEnviando(true);
    setError('');
    setSimulacion(null);
    try {
      const resp = await fetch('/api/cron/notificaciones-diarias?simular=1');
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo consultar.');
      setSimulacion(data);
    } catch (err) {
      setError(err.message);
    }
    setEnviando(false);
  }

  return (
    <div className="card p-3 mb-3">
      <h5 className="fw-semibold mb-1">Probar alarmas por correo</h5>
      <p className="small text-muted mb-3">
        Envía una alarma de ejemplo (igual a la del correo diario, con asunto “[PRUEBA]”) para comprobar que llega.
        No cuenta como alarma enviada.
      </p>
      <form className="d-flex flex-wrap gap-2 mb-2" onSubmit={enviarPrueba}>
        <input
          type="email"
          className="form-control form-control-sm"
          style={{ maxWidth: 320 }}
          placeholder="correo@opperar.com"
          aria-label="Correo para la prueba"
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
        />
        <button className="btn btn-sm btn-primary" type="submit" disabled={enviando}>
          {enviando ? 'Enviando...' : 'Enviar alarma de prueba'}
        </button>
        <button className="btn btn-sm btn-outline-secondary" type="button" onClick={verDestinatarios} disabled={enviando}>
          Ver a quién le llegarían hoy
        </button>
      </form>

      {error && <div className="alert alert-danger py-2 small mb-0">{error}</div>}

      {resultado && (
        resultado.estado === 'enviado' ? (
          <div className="alert alert-success py-2 small mb-0">
            ✓ Gmail envió la alarma a <strong>{resultado.correo}</strong> ({resultado.documentos_en_el_correo} documentos).
            Si en unos minutos no aparece en la bandeja de entrada, búscala en <em>Correo no deseado</em> y en la
            cuarentena de Microsoft 365: ahí es donde la está reteniendo.
          </div>
        ) : (
          <div className="alert alert-danger py-2 small mb-0">
            ✗ Gmail no pudo enviarla (estado: {resultado.estado}). Revisa la contraseña de aplicación de Gmail
            (GMAIL_APP_PASSWORD) en Vercel.
          </div>
        )
      )}

      {simulacion && (
        <div className="small mt-2">
          <p className="mb-1">
            Hoy hay <strong>{simulacion.documentos_en_alerta}</strong> documentos en alerta.
            Se enviarían <strong>{simulacion.correos?.length || 0}</strong> correos
            {simulacion.documentos_sin_destinatario?.length
              ? ` y ${simulacion.documentos_sin_destinatario.length} documentos no tienen a quién avisar (su negocio no tiene auxiliar ni coordinador)`
              : ''}.
          </p>
          {simulacion.correos?.length > 0 && (
            <ul className="mb-0">
              {simulacion.correos.map((c) => (
                <li key={c.correo}>{c.correo} ({c.rol}): {c.documentos.length} documentos</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Tipos de documento: cuáles vencen, con cuántos días de aviso y
// cuáles son obligatorios. Al cambiar "Vence", los documentos ya
// cargados se recalculan (ej: el contrato deja de salir vencido).
// ------------------------------------------------------------
const GRUPOS_TIPO = [
  ['propietario', 'Propietario'],
  ['vehiculo', 'Vehículo'],
  ['conductor', 'Conductor'],
];

function TiposDocumento() {
  const [tipos, setTipos] = useState(null);
  const [diasEditados, setDiasEditados] = useState({});
  const [guardandoId, setGuardandoId] = useState(null);
  const [mensaje, setMensaje] = useState({ tipo: '', texto: '' });

  useEffect(() => {
    fetch('/api/tipos-documento')
      .then((r) => r.json())
      .then((d) => setTipos(d.tipos || []))
      .catch(() => setTipos([]));
  }, []);

  async function guardarTipo(tipo, cambios) {
    setGuardandoId(tipo.id);
    setMensaje({ tipo: '', texto: '' });
    try {
      const resp = await fetch(`/api/tipos-documento/${tipo.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cambios),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo guardar.');
      setTipos((lista) => lista.map((t) => (t.id === tipo.id ? data.tipo : t)));
      setDiasEditados((d) => {
        const { [tipo.id]: _quitado, ...resto } = d;
        return resto;
      });
      const extra = data.recalculados ? ` Se recalcularon ${data.recalculados} documento(s).` : '';
      setMensaje({ tipo: 'success', texto: `"${tipo.nombre}" actualizado.${extra}` });
    } catch (err) {
      setMensaje({ tipo: 'danger', texto: err.message });
    } finally {
      setGuardandoId(null);
    }
  }

  return (
    <div className="card p-3 mb-3">
      <h5 className="fw-semibold mb-1">Tipos de documento y vigencia</h5>
      <p className="small text-muted mb-2">
        <strong>Vence</strong> apagado = el documento nunca vence (no pide fecha ni genera alertas).{' '}
        <strong>Avisar</strong> = cuántos días antes del vencimiento pasa a "por vencer" y se envía la alerta.
        La fecha de vencimiento de cada documento se pone al subirlo o en su checklist.{' '}
        <strong>Doble cara</strong> = se piden frente y reverso por separado y se unen en un solo PDF.
      </p>
      {mensaje.texto && <div className={`alert alert-${mensaje.tipo} py-2 small`}>{mensaje.texto}</div>}

      {tipos === null ? (
        <Cargando texto="Cargando..." compacto />
      ) : (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0 small">
            <thead className="table-light">
              <tr>
                <th>Documento</th>
                <th className="text-center">Vence</th>
                <th style={{ width: 170 }}>Avisar (días antes)</th>
                <th className="text-center">Obligatorio</th>
                <th className="text-center" title="Se piden frente y reverso y se unen en un solo PDF">Doble cara</th>
              </tr>
            </thead>
            {GRUPOS_TIPO.map(([clave, etiqueta]) => (
              <tbody key={clave}>
                <tr className="table-secondary">
                  <td colSpan={5} className="fw-semibold">{etiqueta}</td>
                </tr>
                {tipos
                  .filter((t) => t.aplica_a === clave && t.activo !== false)
                  .map((t) => {
                    const ocupado = guardandoId === t.id;
                    const diasValor = diasEditados[t.id] ?? String(t.dias_alerta_previa ?? '');
                    const diasCambiados = diasEditados[t.id] !== undefined && diasEditados[t.id] !== String(t.dias_alerta_previa ?? '');
                    return (
                      <tr key={t.id}>
                        <td>{t.nombre}</td>
                        <td className="text-center">
                          <div className="form-check form-switch d-inline-block mb-0">
                            <input
                              className="form-check-input"
                              type="checkbox"
                              role="switch"
                              aria-label={`${t.nombre}: vence`}
                              checked={!!t.tiene_vencimiento}
                              disabled={ocupado}
                              onChange={(e) => guardarTipo(t, { tiene_vencimiento: e.target.checked })}
                            />
                          </div>
                        </td>
                        <td>
                          {t.tiene_vencimiento ? (
                            <div className="d-flex gap-1">
                              <input
                                className="form-control form-control-sm"
                                inputMode="numeric"
                                aria-label={`${t.nombre}: días de aviso`}
                                value={diasValor}
                                disabled={ocupado}
                                onChange={(e) =>
                                  setDiasEditados((d) => ({ ...d, [t.id]: e.target.value.replace(/\D/g, '').slice(0, 3) }))
                                }
                              />
                              {diasCambiados && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={ocupado || diasValor === ''}
                                  onClick={() => guardarTipo(t, { dias_alerta_previa: Number(diasValor) })}
                                >
                                  Guardar
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted">No vence</span>
                          )}
                        </td>
                        <td className="text-center">
                          <input
                            className="form-check-input"
                            type="checkbox"
                            aria-label={`${t.nombre}: obligatorio`}
                            checked={!!t.obligatorio}
                            disabled={ocupado}
                            onChange={(e) => guardarTipo(t, { obligatorio: e.target.checked })}
                          />
                        </td>
                        <td className="text-center">
                          <input
                            className="form-check-input"
                            type="checkbox"
                            aria-label={`${t.nombre}: doble cara`}
                            checked={!!t.doble_cara}
                            disabled={ocupado}
                            onChange={(e) => guardarTipo(t, { doble_cara: e.target.checked })}
                          />
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Kilometraje desde Celuweb (reporte "Chequeo ruta secciones"). El envío
// diario ya lo sincroniza; aquí se puede ver qué columnas trae la API
// (diagnóstico) y sincronizar a mano. Ver lib/celuweb.js.
// ------------------------------------------------------------
function KilometrajeCeluweb() {
  const [ocupado, setOcupado] = useState('');
  const [diagnostico, setDiagnostico] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [error, setError] = useState('');

  async function llamar(metodo, cuerpo) {
    setOcupado(metodo + (cuerpo?.simular ? '-sim' : ''));
    setError('');
    try {
      const resp = await fetch('/api/mantenimientos/celuweb', {
        method: metodo,
        ...(cuerpo ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) } : {}),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo consultar Celuweb.');
      if (metodo === 'GET') setDiagnostico(data);
      else setResultado(data);
    } catch (err) {
      setError(err.message);
    }
    setOcupado('');
  }

  return (
    <div className="card p-3 mb-3">
      <h5 className="fw-semibold mb-1">Preoperacionales y kilometraje (Celuweb)</h5>
      <p className="small text-muted mb-3">
        Cada mañana se leen los preoperacionales (“Chequeo ruta secciones”) de Celuweb para Comercial Nutresa, Meals y        Proteínas. De todos los que llegan se guardan solo los de nuestros vehículos, y con el más reciente de cada uno        se actualiza el kilometraje. A los 4.500 km desde el último mantenimiento sale el correo.
      </p>
      <div className="d-flex flex-wrap gap-2 mb-2">
        <button className="btn btn-sm btn-outline-secondary" onClick={() => llamar('GET')} disabled={Boolean(ocupado)}>
          {ocupado === 'GET' ? 'Consultando...' : 'Ver datos de la API'}
        </button>
        <button className="btn btn-sm btn-outline-primary" onClick={() => llamar('POST', { simular: true })} disabled={Boolean(ocupado)}>
          {ocupado === 'POST-sim' ? 'Revisando...' : 'Simular sincronización'}
        </button>
        <button className="btn btn-sm btn-primary" onClick={() => llamar('POST', {})} disabled={Boolean(ocupado)}>
          {ocupado === 'POST' ? 'Sincronizando...' : 'Sincronizar ahora'}
        </button>
      </div>
      {error && <div className="alert alert-danger py-2 small mb-0">{error}</div>}

      {resultado && (
        <div className="small mt-2">
          <p className="mb-1">
            {resultado.preoperacionales_nuestros} preoperacional(es) de nuestros vehículos
            {!resultado.simular && ` (${resultado.preoperacionales_guardados} nuevos guardados)`} ·{' '}
            <strong>{resultado.actualizados.length}</strong> kilometraje(s) {resultado.simular ? 'se actualizarían' : 'actualizados'} ·{' '}
            {resultado.ignorados.length} lectura(s) descartadas.
          </p>
          {resultado.actualizados.length > 0 && (
            <ul className="mb-1">
              {resultado.actualizados.slice(0, 30).map((a) => (
                <li key={a.placa}>{a.placa}: {a.anterior.toLocaleString('es-CO')} → {a.nuevo.toLocaleString('es-CO')} km</li>
              ))}
            </ul>
          )}
          {resultado.servicios?.map((sv) => (
            <div key={sv.servicio} className={sv.error ? 'text-danger' : 'text-muted'}>
              {sv.servicio}: {sv.error || `${sv.filas} preoperacionales en Celuweb, ${sv.filas_con_km} de nuestros vehículos (placa: ${sv.campo_placa || '—'}, km: ${sv.campo_km || 'no se encontró la columna'})`}
            </div>
          ))}
        </div>
      )}

      {diagnostico && (
        <div className="small mt-2">
          {diagnostico.servicios.map((sv) => (
            <details key={sv.servicio} className="mb-2" open={Boolean(sv.error) || !sv.km}>
              <summary>
                <b>{sv.servicio}</b>{' '}
                {sv.error ? (
                  <span className="text-danger">{sv.error}</span>
                ) : (
                  <span className="text-muted">
                    {sv.filas} filas · placa: {sv.placa || '—'} · kilometraje: {sv.km || <span className="text-danger">no se encontró la columna</span>}
                  </span>
                )}
              </summary>
              {!sv.error && (
                <>
                  <div className="mt-1">Columnas: {sv.columnas.map((c) => `${c.key}${c.titulo ? ` (${c.titulo})` : ''}`).join(' · ') || '—'}</div>
                  <pre className="bg-light p-2 mt-1 mb-0" style={{ maxHeight: 220, overflow: 'auto', fontSize: '0.7rem' }}>
                    {JSON.stringify(sv.muestra, null, 1)}
                  </pre>
                </>
              )}
            </details>
          ))}
          <div className="text-muted">
            Si la columna de kilometraje no se reconoce, se fija con la variable CELUWEB_CAMPO_KM (y la placa con
            CELUWEB_CAMPO_PLACA) en Vercel.
          </div>
        </div>
      )}
    </div>
  );
}
