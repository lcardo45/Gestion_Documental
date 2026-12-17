// ============================================================
// PÁGINA: /admin/conductores/[id]/documentos
// Sirve para conductores y auxiliares (misma tabla). Al auxiliar no se le
// pide licencia ni examen; desde aquí se pasa a conductor cuando los sube.
// Editar el conductor: datos de contacto y de la hoja de vida (seguridad
// social, licencia, inducciones...) y checklist de sus documentos, con
// ver/descargar, carga directa, eliminar y aprobación. Sus validaciones de
// antecedentes se hacen en Control de operaciones. Solo muestra los
// documentos del conductor; si es el mismo propietario, los que comparten
// (ej. la cédula) se toman de la ficha del propietario.
// ============================================================
'use client';

import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import TablaChecklist from '@/components/admin/TablaChecklist';
import BotonSupresion from '@/components/admin/BotonSupresion';
import HistorialEliminados from '@/components/admin/HistorialEliminados';
import SelectorCiudad from '@/components/SelectorCiudad';
import Cargando from '@/components/Cargando';

const CAMPOS_FICHA = [
  { campo: 'nombre_completo', etiqueta: 'Nombre completo' },
  { campo: 'telefono', etiqueta: 'Celular' },
  { campo: 'correo', etiqueta: 'Correo' },
  { campo: 'ciudad', etiqueta: 'Ciudad de residencia', tipo: 'ciudad' },
  { campo: 'tipo_identificacion', etiqueta: 'T.I.', tipo: 'select', opciones: ['CC', 'CE', 'PEP', 'PPT', 'TI', 'Pasaporte'] },
  { campo: 'fecha_expedicion_documento', etiqueta: 'Expedición cédula', tipo: 'date' },
  { campo: 'codigo_sap', etiqueta: 'Código SAP (opcional)' },
  { campo: 'categoria_licencia', etiqueta: 'Categoría licencia', tipo: 'select', opciones: ['A1', 'A2', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'] },
  { campo: 'eps', etiqueta: 'EPS' },
  { campo: 'afp', etiqueta: 'AFP' },
  { campo: 'arl', etiqueta: 'ARL' },
  { campo: 'nivel_riesgo_arl', etiqueta: 'Riesgo ARL', tipo: 'select', opciones: ['I', 'II', 'III', 'IV', 'V'] },
  { campo: 'induccion_pesv_realizada', etiqueta: 'Inducción PESV realizada', tipo: 'check' },
  { campo: 'induccion_sst_realizada', etiqueta: 'Inducción SST realizada', tipo: 'check' },
  { campo: 'fecha_vencimiento_induccion', etiqueta: 'Vencimiento inducción', tipo: 'date' },
];

export default function PaginaDocumentosConductor() {
  const { id } = useParams();
  const [conductor, setConductor] = useState(null);
  const [datos, setDatos] = useState(null);
  const [ficha, setFicha] = useState({});
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);
  const [promoviendo, setPromoviendo] = useState(false);
  const [versionEliminados, setVersionEliminados] = useState(0);

  const cargar = useCallback(async () => {
    const [respConductor, respChecklist] = await Promise.all([
      fetch(`/api/conductores/${id}`, { cache: 'no-store' }),
      fetch(`/api/conductores/${id}/checklist-documentos`, { cache: 'no-store' }),
    ]);
    const dataConductor = await respConductor.json();
    const dataChecklist = await respChecklist.json();
    if (!respConductor.ok) setError(dataConductor.error || 'No se pudo cargar el conductor.');
    setConductor(dataConductor.conductor || null);
    setFicha(Object.fromEntries(CAMPOS_FICHA.map((c) => [c.campo, dataConductor.conductor?.[c.campo] ?? (c.tipo === 'check' ? false : '')])));
    setDatos(dataChecklist);
    setCargando(false);
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);

  async function guardarFicha(e) {
    e.preventDefault();
    setGuardando(true);
    setAviso('');
    setError('');
    const resp = await fetch(`/api/conductores/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'datos', ...ficha }),
    });
    const data = await resp.json().catch(() => ({}));
    setGuardando(false);
    if (!resp.ok) return setError(data.error || 'No se pudo guardar la ficha.');
    setAviso('Ficha guardada.');
  }

  async function pasarAConductor() {
    if (!ficha.categoria_licencia) return setError('Selecciona la categoría de la licencia en la ficha y guárdala.');
    if (!confirm(`¿Pasar a ${conductor.nombre_completo} a conductor? Se consultará Validiti de nuevo.`)) return;
    setPromoviendo(true);
    setAviso('');
    setError('');
    const resp = await fetch(`/api/conductores/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'promover', categoria_licencia: ficha.categoria_licencia }),
    });
    const data = await resp.json().catch(() => ({}));
    setPromoviendo(false);
    if (!resp.ok) return setError(data.error || 'No se pudo pasar a conductor.');
    setAviso(`Ahora es conductor. Validiti: ${data.validiti?.resultado === 'pendiente' ? 'consultando...' : data.validiti?.resultado || '—'}`);
    cargar();
  }

  if (cargando) return <div className="container py-4"><Cargando texto="Cargando..." /></div>;
  if (!conductor) return <div className="container py-4"><div className="alert alert-danger">{error || 'Conductor no encontrado.'}</div></div>;

  const esAuxiliar = conductor.tipo === 'auxiliar';
  const quien = esAuxiliar ? 'auxiliar' : 'conductor';
  // Al auxiliar no se le pide la categoría de licencia en la ficha (va en "Pasar a conductor")
  const camposFicha = esAuxiliar ? CAMPOS_FICHA.filter((c) => c.campo !== 'categoria_licencia') : CAMPOS_FICHA;
  const paraConductor = datos?.para_conductor || [];
  const faltaParaConductor = paraConductor.filter(
    (f) => ['falta', 'rechazado', 'vencido'].includes(f.revision) && (f.tipo_documento.obligatorio || f.revision !== 'falta')
  );

  const checklist = datos?.checklist || [];
  const resumen = datos?.resumen;
  const puedeAprobar = datos?.puede_aprobar_documentos;

  return (
    <div className="container py-4">
      <Link href={esAuxiliar ? '/admin/auxiliares' : '/admin/conductores'} className="small text-decoration-none">
        ← {esAuxiliar ? 'Auxiliares' : 'Conductores'}
      </Link>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mt-2 mb-4">
        <div>
          <h2 className="mb-1">
            {conductor.nombre_completo}{' '}
            {esAuxiliar && <span className="badge bg-info text-dark align-middle fs-6">Auxiliar</span>}
          </h2>
          <p className="text-muted mb-0">
            {conductor.tipo_identificacion || 'CC'} {conductor.numero_documento} · {conductor.telefono}
            {conductor.ciudad && ` · ${conductor.ciudad}`}
          </p>
          <p className="text-muted small mb-0">
            Vehículos: {conductor.vehiculos?.length
              ? conductor.vehiculos.map((v) => `${v.placa}${v.negocios ? ` (${v.negocios.nombre})` : ''}`).join(', ')
              : 'esporádico, sin operación'}
          </p>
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

      <form className="card p-3 mb-4" onSubmit={guardarFicha}>
        <h6 className="mb-3">Ficha del {quien}</h6>
        <div className="row g-2">
          {camposFicha.map((c) => (
            <div className={c.tipo === 'check' ? 'col-6 col-md-3 d-flex align-items-end' : 'col-6 col-md-3'} key={c.campo}>
              {c.tipo === 'check' ? (
                <div className="form-check mb-1">
                  <input
                    id={`ficha-${c.campo}`}
                    type="checkbox"
                    className="form-check-input"
                    checked={!!ficha[c.campo]}
                    onChange={(e) => setFicha((f) => ({ ...f, [c.campo]: e.target.checked }))}
                  />
                  <label className="form-check-label small" htmlFor={`ficha-${c.campo}`}>{c.etiqueta}</label>
                </div>
              ) : (
                <>
                  <label className="form-label small mb-1" htmlFor={`ficha-${c.campo}`}>{c.etiqueta}</label>
                  {c.tipo === 'ciudad' ? (
                    <SelectorCiudad
                      id={`ficha-${c.campo}`}
                      className="form-select form-select-sm"
                      value={ficha[c.campo] || ''}
                      onChange={(ciudad) => setFicha((f) => ({ ...f, [c.campo]: ciudad }))}
                    />
                  ) : c.tipo === 'select' ? (
                    <select
                      id={`ficha-${c.campo}`}
                      className="form-select form-select-sm"
                      value={ficha[c.campo] || ''}
                      onChange={(e) => setFicha((f) => ({ ...f, [c.campo]: e.target.value }))}
                    >
                      <option value="">—</option>
                      {c.opciones.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input
                      id={`ficha-${c.campo}`}
                      type={c.tipo === 'date' ? 'date' : 'text'}
                      className="form-control form-control-sm"
                      maxLength={60}
                      value={ficha[c.campo] || ''}
                      onChange={(e) => setFicha((f) => ({ ...f, [c.campo]: e.target.value }))}
                    />
                  )}
                </>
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


      <TablaChecklist
        titulo={`Documentos del ${quien}`}
        nota={
          checklist.some((f) => f.cubierto_por_propietario)
            ? `Es el mismo propietario: solo se muestran los documentos que no tienen en común. Los compartidos (${checklist
                .filter((f) => f.cubierto_por_propietario)
                .map((f) => f.tipo_documento.nombre)
                .join(', ')}) están en su ficha de propietario.`
            : null
        }
        filas={checklist.filter((f) => !f.cubierto_por_propietario)}
        conductorId={id}
        puedeAprobar={puedeAprobar}
        deQuien={`${quien === 'auxiliar' ? 'el auxiliar' : 'el conductor'} ${conductor.nombre_completo}`}
        onActualizado={cargar}
        onEliminado={(m) => { setAviso(m); setVersionEliminados((n) => n + 1); }}
      />

      {esAuxiliar && (
        <div className="card p-3 mb-4 border-info">
          <h6 className="mb-1">Pasar a conductor</h6>
          <p className="small text-muted mb-3">
            Sube los documentos que el auxiliar no tenía, elige la categoría de la licencia y confirma.
            Al pasarlo se consulta Validiti de nuevo.
          </p>
          <div className="mb-3">
            <TablaChecklist
              sinTarjeta
              filas={paraConductor}
              conductorId={id}
              puedeAprobar={puedeAprobar}
              deQuien={`el auxiliar ${conductor.nombre_completo}`}
              onActualizado={cargar}
              onEliminado={(m) => { setAviso(m); setVersionEliminados((n) => n + 1); }}
            />
          </div>
          <div className="d-flex flex-wrap align-items-end gap-2">
            <div>
              <label className="form-label small mb-1" htmlFor="promover-licencia">Categoría licencia</label>
              <select
                id="promover-licencia"
                className="form-select form-select-sm"
                value={ficha.categoria_licencia || ''}
                onChange={(e) => setFicha((f) => ({ ...f, categoria_licencia: e.target.value }))}
              >
                <option value="">—</option>
                {CAMPOS_FICHA.find((c) => c.campo === 'categoria_licencia').opciones.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
            <button
              className="btn btn-sm btn-info"
              disabled={promoviendo || faltaParaConductor.length > 0 || !ficha.categoria_licencia}
              onClick={pasarAConductor}
              title={faltaParaConductor.length > 0 ? `Falta: ${faltaParaConductor.map((f) => f.tipo_documento.nombre).join(', ')}` : ''}
            >
              {promoviendo ? 'Pasando y consultando Validiti...' : 'Pasar a conductor'}
            </button>
            {faltaParaConductor.length > 0 && (
              <span className="small text-muted">Falta: {faltaParaConductor.map((f) => f.tipo_documento.nombre).join(', ')}</span>
            )}
          </div>
        </div>
      )}

      <HistorialEliminados columna="conductor_id" id={id} version={versionEliminados} />

      <BotonSupresion entidad="conductor" id={id} volverA={esAuxiliar ? '/admin/auxiliares' : '/admin/conductores'} />
    </div>
  );
}
