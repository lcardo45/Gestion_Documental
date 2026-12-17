// ============================================================
// PÁGINA: /admin/propietarios/[id]  (ficha del propietario)
//   - Ficha: datos de contacto, expedición de la cédula, código SAP y
//     datos bancarios.
//   - Vehículos: un enlace a cada vehículo del propietario.
//   - Documentos del propietario: SIEMPRE los aprueba un administrador;
//     queda registrado quién y cuándo. Se pueden subir y eliminar.
//   - ¿A quién se le paga cada vehículo? (TercerosAutorizados): un
//     propietario puede tener varios terceros, uno por vehículo o uno para
//     varios. Por cada tercero con vehículos hay una tabla con la carta
//     autenticada, el formato de receptor de pago y sus documentos
//     (también los aprueba un administrador).
// ============================================================
'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import SelectorCiudad from '@/components/SelectorCiudad';
import TablaChecklist from '@/components/admin/TablaChecklist';
import BotonSupresion from '@/components/admin/BotonSupresion';
import HistorialEliminados from '@/components/admin/HistorialEliminados';
import TercerosAutorizados from '@/components/admin/TercerosAutorizados';
import Cargando from '@/components/Cargando';

const CAMPOS_FICHA = [
  { campo: 'nombre_completo', etiqueta: 'Nombre completo' },
  { campo: 'fecha_expedicion_documento', etiqueta: 'Expedición cédula', tipo: 'date' },
  { campo: 'codigo_sap', etiqueta: 'Código SAP (marca "Creado en el CAM")' },
  { campo: 'contacto', etiqueta: 'Celular' },
  { campo: 'correo', etiqueta: 'Correo' },
  { campo: 'ciudad_residencia', etiqueta: 'Ciudad de residencia', tipo: 'ciudad' },
  { campo: 'direccion', etiqueta: 'Dirección' },
  { campo: 'codigo_categoria_fiscal', etiqueta: 'Categoría fiscal' },
  { campo: 'banco', etiqueta: 'Banco' },
  { campo: 'tipo_cuenta', etiqueta: 'Tipo de cuenta', tipo: 'select', opciones: ['ahorros', 'corriente'] },
  { campo: 'numero_cuenta', etiqueta: 'Número de cuenta' },
];

function fichaDesde(p) {
  return Object.fromEntries(CAMPOS_FICHA.map((c) => [c.campo, p?.[c.campo] ?? '']));
}

const ETAPA = {
  pendiente: '1. Validar antecedentes',
  en_revision: '2. Validiti ✓',
  revision_adm: '3. En revisión',
  aprobado: 'Aprobado',
  rechazado: 'Rechazado',
};

export default function PaginaPropietario() {
  const { id } = useParams();
  const [propietario, setPropietario] = useState(null);
  const [comoConductor, setComoConductor] = useState(null);
  const [datos, setDatos] = useState(null);
  const [ficha, setFicha] = useState({});
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');
  const [versionEliminados, setVersionEliminados] = useState(0);

  const cargar = useCallback(async () => {
    const [respProp, respChecklist] = await Promise.all([
      fetch(`/api/propietarios/${id}`, { cache: 'no-store' }),
      fetch(`/api/propietarios/${id}/checklist-documentos`, { cache: 'no-store' }),
    ]);
    const dataProp = await respProp.json();
    const dataChecklist = await respChecklist.json();
    if (!respProp.ok) setError(dataProp.error || 'No se pudo cargar el propietario.');
    setPropietario(dataProp.propietario || null);
    setComoConductor(dataProp.como_conductor || null);
    setFicha(fichaDesde(dataProp.propietario));
    setDatos(respChecklist.ok ? dataChecklist : null);
    setCargando(false);
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);

  async function guardarFicha(e) {
    e.preventDefault();
    setGuardando(true);
    setAviso('');
    setError('');
    const resp = await fetch(`/api/propietarios/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ficha),
    });
    const data = await resp.json().catch(() => ({}));
    setGuardando(false);
    if (!resp.ok) return setError(data.error || 'No se pudo guardar la ficha.');
    setPropietario((p) => ({ ...p, ...data.propietario }));
    setFicha(fichaDesde(data.propietario));
    setAviso(data.aviso ? `Ficha guardada. ${data.aviso}` : 'Ficha guardada.');
  }

  if (cargando) return <div className="container py-4"><Cargando texto="Cargando..." /></div>;
  if (!propietario) {
    return <div className="container py-4"><div className="alert alert-danger">{error || 'Propietario no encontrado.'}</div></div>;
  }

  const checklist = datos?.checklist || [];
  const filasPropietario = checklist.filter((f) => !f.tercero_autorizado_id);
  const terceros = propietario.terceros_autorizados || [];
  // Una tabla por tercero (solo los que tienen vehículos: a esos se les piden documentos)
  const tablasTercero = terceros
    .map((t) => ({ tercero: t, filas: checklist.filter((f) => f.tercero_autorizado_id === t.id) }))
    .filter((x) => x.filas.length > 0);
  const resumen = datos?.resumen;
  const vehiculos = propietario.vehiculos || [];
  const terceroDe = new Map(terceros.flatMap((t) => (t.vehiculo_ids || []).map((vid) => [vid, t])));

  return (
    <div className="container py-4">
      <Link href="/admin/propietarios" className="small text-decoration-none">← Propietarios</Link>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mt-2 mb-4">
        <div>
          <h2 className="mb-1">{propietario.nombre_completo}</h2>
          <p className="text-muted mb-0">
            C.C. {propietario.numero_documento}
            {propietario.contacto && ` · ${propietario.contacto}`}
            {propietario.ciudad_residencia && ` · ${propietario.ciudad_residencia}`}
            {propietario.codigo_sap && ` · SAP ${propietario.codigo_sap}`}
          </p>
          {comoConductor && (
            <p className="small mb-0">
              También es {comoConductor.tipo === 'auxiliar' ? 'auxiliar' : 'conductor'}:{' '}
              <Link href={`/admin/conductores/${comoConductor.id}/documentos`}>ver su ficha</Link>
              {' '}(los documentos que comparten, como la cédula, no se le piden dos veces).
            </p>
          )}
        </div>
        {resumen && (
          <div className="card border-0 shadow-sm px-3 py-2 text-center">
            <div className={`fs-3 fw-bold ${resumen.completo ? 'text-success' : 'text-warning'}`}>
              {resumen.completo ? '✓' : resumen.pendientes}
            </div>
            <div className="small text-muted">{resumen.completo ? 'Todos aprobados' : 'documentos obligatorios pendientes'}</div>
            <div className="small text-muted">
              {resumen.aprobados}/{resumen.total} aprobados · {resumen.por_aprobar} por revisar · {resumen.falta + resumen.rechazado + resumen.vencido} por subir
            </div>
          </div>
        )}
      </div>

      <div className="card p-3 mb-4">
        <h6 className="mb-2">Vehículos ({vehiculos.length})</h6>
        {vehiculos.length === 0 ? (
          <p className="small text-muted mb-0">Este propietario no tiene vehículos registrados.</p>
        ) : (
          <div className="row g-2">
            {vehiculos.map((v) => (
              <div className="col-sm-6 col-lg-4" key={v.id}>
                <div className={`border rounded p-2 h-100 ${v.activo === false ? 'bg-light' : ''}`}>
                  <div className="d-flex justify-content-between align-items-start">
                    <Link href={`/admin/vehiculos/${v.id}/documentos`} className="fw-bold fs-5 text-decoration-none">
                      {v.placa}
                    </Link>
                    {v.activo === false && <span className="badge bg-secondary">Spot</span>}
                  </div>
                  <div className="small text-muted">
                    {v.tipo_vehiculo} · {ETAPA[v.estado_validacion] || v.estado_validacion}
                  </div>
                  <div className="small text-muted">
                    {v.negocios ? `${v.negocios.nombre} (${v.negocios.ciudad})` : 'Sin operación'}
                    {v.conductores && ` · Conductor: ${v.conductores.nombre_completo}`}
                  </div>
                  {terceroDe.get(v.id) && (
                    <div className="small">
                      Pago a tercero: <strong>{terceroDe.get(v.id).nombre_completo || 'sin nombre'}</strong>
                    </div>
                  )}
                  <Link href={`/admin/control-operaciones/${v.id}`} className="small">Hoja de vida del registro →</Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <form className="card p-3 mb-4" onSubmit={guardarFicha}>
        <h6 className="mb-3">Ficha del propietario</h6>
        <div className="row g-2">
          {CAMPOS_FICHA.map((c) => (
            <div className="col-6 col-md-3" key={c.campo}>
              <label className="form-label small mb-1" htmlFor={`prop-${c.campo}`}>{c.etiqueta}</label>
              {c.tipo === 'ciudad' ? (
                <SelectorCiudad
                  id={`prop-${c.campo}`}
                  className="form-select form-select-sm"
                  value={ficha[c.campo] || ''}
                  onChange={(ciudad) => setFicha((f) => ({ ...f, [c.campo]: ciudad }))}
                />
              ) : c.tipo === 'select' ? (
                <select
                  id={`prop-${c.campo}`}
                  className="form-select form-select-sm"
                  value={ficha[c.campo] || ''}
                  onChange={(e) => setFicha((f) => ({ ...f, [c.campo]: e.target.value }))}
                >
                  <option value="">—</option>
                  {c.opciones.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input
                  id={`prop-${c.campo}`}
                  type={c.tipo === 'date' ? 'date' : 'text'}
                  className="form-control form-control-sm"
                  maxLength={c.tipo === 'date' ? undefined : 80}
                  max={c.tipo === 'date' ? new Date().toISOString().slice(0, 10) : undefined}
                  value={ficha[c.campo] || ''}
                  onChange={(e) => setFicha((f) => ({ ...f, [c.campo]: e.target.value }))}
                />
              )}
            </div>
          ))}
        </div>

        <div className="d-flex align-items-center gap-2 mt-3">
          <button className="btn btn-sm btn-primary" type="submit" disabled={guardando}>
            {guardando ? 'Guardando...' : 'Guardar ficha'}
          </button>
          {aviso && <span className="small text-success">{aviso}</span>}
          {error && <span className="small text-danger">{error}</span>}
        </div>
      </form>

      <TercerosAutorizados
        propietarioId={id}
        terceros={terceros}
        vehiculos={vehiculos}
        onCambio={(m) => { setAviso(m); cargar(); }}
      />

      {!datos?.puede_aprobar_documentos && (
        <div className="alert alert-info py-2 small">
          Los documentos del propietario solo los aprueba un <strong>administrador</strong> (queda registrado quién y cuándo).
          Puedes subirlos o reemplazarlos.
        </div>
      )}

      <TablaChecklist
        titulo="Documentos del propietario"
        nota={
          <>
            ¿Falta la autorización de tratamiento de datos?{' '}
            <a href="/api/plantillas/autorizacion-datos" target="_blank" rel="noopener noreferrer">
              Descargar la plantilla
            </a>{' '}
            para que la firme.
          </>
        }
        filas={filasPropietario}
        propietarioId={id}
        puedeAprobar={!!datos?.puede_aprobar_documentos}
        deQuien={`el propietario ${propietario.nombre_completo}`}
        onActualizado={cargar}
        onEliminado={(m) => { setAviso(m); setVersionEliminados((n) => n + 1); }}
      />

      {tablasTercero.map(({ tercero: t, filas }) => (
        <TablaChecklist
          key={t.id}
          titulo={`Pago a tercero · ${t.nombre_completo || 'sin nombre'}${t.placas.length ? ` (${t.placas.join(', ')})` : ''}`}
          nota="La carta autenticada y el formato de receptor de pago (del propietario hacia este tercero) y los documentos del tercero. Los aprueba un administrador."
          filas={filas}
          propietarioId={id}
          puedeAprobar={!!datos?.puede_aprobar_documentos}
          deQuien={`el tercero autorizado ${t.nombre_completo || ''} (pago del propietario ${propietario.nombre_completo}${t.placas.length ? `, ${t.placas.join(', ')}` : ''})`}
          onActualizado={cargar}
          onEliminado={(m) => { setAviso(m); setVersionEliminados((n) => n + 1); }}
        />
      ))}

      <HistorialEliminados columna="propietario_id" id={id} version={versionEliminados} />

      <BotonSupresion entidad="propietario" id={id} volverA={'/admin/propietarios'} />
    </div>
  );
}
