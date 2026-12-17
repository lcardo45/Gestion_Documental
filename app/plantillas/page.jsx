// ============================================================
// PÁGINA: /plantillas — Maestra de plantillas (pública)
// Cualquiera puede descargar (también propietarios y conductores, sin
// sesión), salvo las marcadas "Solo personal interno". Los administradores suben plantillas nuevas, reemplazan el
// archivo, cambian nombre / descripción / documento ligado y eliminan.
// Ver lib/plantillas.js y /api/plantillas.
// ============================================================
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Cargando from '@/components/Cargando';
import { subirArchivoDirecto } from '@/lib/subirDocumento';

const DE_QUIEN = { vehiculo: 'Vehículo', propietario: 'Propietario', conductor: 'Conductor' };
const ACEPTA = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png';

function tamanoLegible(bytes) {
  if (!bytes) return '';
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
const fecha = (iso) => (iso ? new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

async function postPlantilla(cuerpo) {
  const resp = await fetch('/api/plantillas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'No se pudo guardar la plantilla.');
  return data;
}

/**
 * Sube el archivo directo al almacenamiento (Supabase o SharePoint, ver
 * lib/subirDocumento.js -> subirArchivoDirecto) y lo registra.
 */
async function subirArchivo(archivo, datos) {
  if (archivo.size > 50 * 1024 * 1024) throw new Error('El archivo pesa más de 50 MB.');
  const preparado = await postPlantilla({ paso: 'preparar', nombre: archivo.name });
  await subirArchivoDirecto(preparado, archivo);
  return postPlantilla({ paso: 'confirmar', ruta: preparado.ruta, archivo: archivo.name, ...datos });
}

export default function PaginaPlantillas() {
  const [plantillas, setPlantillas] = useState(null);
  const [tipos, setTipos] = useState([]);
  const [esAdmin, setEsAdmin] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [mensaje, setMensaje] = useState({ tipo: '', texto: '' });

  const cargar = useCallback(() => {
    fetch('/api/plantillas', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setPlantillas(d.plantillas || []))
      .catch(() => setPlantillas([]));
  }, []);

  useEffect(() => {
    cargar();
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => setEsAdmin(s?.rol === 'admin'))
      .catch(() => {});
    fetch('/api/tipos-documento')
      .then((r) => r.json())
      .then((d) => setTipos(d.tipos || []))
      .catch(() => {});
  }, [cargar]);

  const nombreTipo = useMemo(() => {
    const m = new Map(tipos.map((t) => [t.id, `${t.nombre} · ${DE_QUIEN[t.aplica_a] || t.aplica_a}`]));
    return (id) => m.get(id) || null;
  }, [tipos]);

  const texto = busqueda.trim().toLowerCase();
  const visibles = (plantillas || []).filter(
    (p) => !texto || `${p.nombre} ${p.descripcion || ''} ${p.archivo || ''}`.toLowerCase().includes(texto)
  );

  return (
    <div className="container py-4">
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-3">
        <div>
          <h2 className="fw-bold mb-0">Plantillas</h2>
          <p className="text-muted small mb-0">
            Formatos para descargar, diligenciar y firmar (autorización de datos, contrato, manuales...).
            {esAdmin && ' Como administrador puedes subir, reemplazar, editar y eliminar.'}
          </p>
        </div>
        <input
          className="form-control form-control-sm"
          style={{ maxWidth: 260 }}
          placeholder="Buscar plantilla..."
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
      </div>

      {mensaje.texto && <div className={`alert alert-${mensaje.tipo} py-2 small`}>{mensaje.texto}</div>}

      {esAdmin && <NuevaPlantilla tipos={tipos} onCreada={(m) => { setMensaje({ tipo: 'success', texto: m }); cargar(); }} />}

      {plantillas === null ? (
        <Cargando texto="Cargando plantillas..." />
      ) : visibles.length === 0 ? (
        <div className="alert alert-light border">{plantillas.length ? 'Ninguna plantilla coincide con la búsqueda.' : 'Aún no hay plantillas.'}</div>
      ) : (
        <div className="row g-3">
          {visibles.map((p) => (
            <div className="col-md-6 col-xl-4" key={p.id}>
              <TarjetaPlantilla
                p={p}
                esAdmin={esAdmin}
                tipos={tipos}
                nombreTipo={nombreTipo}
                onCambio={(m, tipo = 'success') => { setMensaje({ tipo, texto: m }); cargar(); }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CasillaInternos({ id, valor, onCambiar }) {
  return (
    <div className="form-check mb-0">
      <input id={id} type="checkbox" className="form-check-input" checked={valor} onChange={(e) => onCambiar(e.target.checked)} />
      <label className="form-check-label" htmlFor={id}>
        Solo personal interno <span className="text-muted">(sin sesión no se ve: manuales, procesos internos)</span>
      </label>
    </div>
  );
}

function SelectorTipo({ tipos, valor, onCambiar, id }) {
  return (
    <select id={id} className="form-select form-select-sm" value={valor || ''} onChange={(e) => onCambiar(e.target.value)}>
      <option value="">— Ninguno —</option>
      {['propietario', 'vehiculo', 'conductor'].map((g) => (
        <optgroup key={g} label={DE_QUIEN[g]}>
          {tipos
            .filter((t) => t.aplica_a === g)
            .map((t) => (
              <option key={t.id} value={t.id}>{t.nombre}</option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

function TarjetaPlantilla({ p, esAdmin, tipos, nombreTipo, onCambio }) {
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState({
    nombre: p.nombre,
    descripcion: p.descripcion || '',
    tipo_documento_id: p.tipo_documento_id || '',
    solo_internos: Boolean(p.solo_internos),
  });
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const ligado = nombreTipo(p.tipo_documento_id);

  async function guardar(e) {
    e.preventDefault();
    setOcupado(true);
    setError('');
    try {
      const resp = await fetch(`/api/plantillas/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(d.error || 'No se pudo guardar.');
      setEditando(false);
      onCambio(`"${form.nombre}" actualizada.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  }

  async function reemplazar(archivo) {
    if (!archivo) return;
    setOcupado(true);
    setError('');
    try {
      await subirArchivo(archivo, { id: p.id });
      onCambio(`Se reemplazó el archivo de "${p.nombre}".`);
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  }

  async function eliminar() {
    if (!window.confirm(`¿Eliminar la plantilla "${p.nombre}"? Ya no se podrá descargar.`)) return;
    setOcupado(true);
    setError('');
    try {
      const resp = await fetch(`/api/plantillas/${p.id}`, { method: 'DELETE' });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(d.error || 'No se pudo eliminar.');
      onCambio(`Se eliminó "${p.nombre}".`);
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="card h-100 border-0 shadow-sm">
      <div className="card-body d-flex flex-column">
        {editando ? (
          <form onSubmit={guardar} className="d-flex flex-column gap-2 small">
            <input className="form-control form-control-sm" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} aria-label="Nombre" />
            <textarea className="form-control form-control-sm" rows={2} placeholder="Descripción (opcional)" value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
            <label className="small text-muted mb-0" htmlFor={`tipo-${p.id}`}>Documento que se diligencia con ella</label>
            <SelectorTipo id={`tipo-${p.id}`} tipos={tipos} valor={form.tipo_documento_id} onCambiar={(v) => setForm({ ...form, tipo_documento_id: v })} />
            {p.clave !== 'autorizacion_datos' && (
              <CasillaInternos id={`int-${p.id}`} valor={form.solo_internos} onCambiar={(v) => setForm({ ...form, solo_internos: v })} />
            )}
            <div className="d-flex gap-2">
              <button className="btn btn-sm btn-primary" disabled={ocupado}>Guardar</button>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setEditando(false)}>Cancelar</button>
            </div>
          </form>
        ) : (
          <>
            <h6 className="fw-bold mb-1">
              📄 {p.nombre}
              {p.clave === 'autorizacion_datos' && <span className="badge bg-info text-dark ms-1" title="La usa el registro de propietarios">Registro</span>}
              {p.solo_internos && <span className="badge bg-secondary ms-1" title="Solo se ve con sesión iniciada">Solo personal interno</span>}
            </h6>
            {p.descripcion && <p className="small text-muted mb-1">{p.descripcion}</p>}
            {ligado && <div className="small mb-1"><span className="text-muted">Para:</span> {ligado}</div>}
            <div className="small text-muted mb-2">
              {p.archivo}
              {p.tamano ? ` · ${tamanoLegible(p.tamano)}` : ''}
              {p.subido_en ? ` · ${fecha(p.subido_en)}` : ''}
            </div>
          </>
        )}
        {error && <div className="alert alert-danger py-1 px-2 small mb-2">{error}</div>}
        {!editando && (
          <div className="mt-auto d-flex flex-wrap gap-2">
            <a className="btn btn-sm btn-primary" href={`/api/plantillas/${p.id}`} target="_blank" rel="noopener noreferrer">
              ⬇ Descargar
            </a>
            {esAdmin && (
              <>
                <label className={`btn btn-sm btn-outline-secondary mb-0 ${ocupado ? 'disabled' : ''}`}>
                  {ocupado ? 'Subiendo...' : 'Reemplazar archivo'}
                  <input type="file" hidden accept={ACEPTA} disabled={ocupado} onChange={(e) => { reemplazar(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                <button className="btn btn-sm btn-outline-secondary" onClick={() => setEditando(true)}>Editar</button>
                {p.clave !== 'autorizacion_datos' && (
                  <button className="btn btn-sm btn-outline-danger" disabled={ocupado} onClick={eliminar}>Eliminar</button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function NuevaPlantilla({ tipos, onCreada }) {
  const [abierto, setAbierto] = useState(false);
  const [form, setForm] = useState({ nombre: '', descripcion: '', tipo_documento_id: '', solo_internos: false });
  const [archivo, setArchivo] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');

  async function crear(e) {
    e.preventDefault();
    if (!archivo) return setError('Elige el archivo.');
    setOcupado(true);
    setError('');
    try {
      const nombre = form.nombre.trim() || archivo.name.replace(/\.[^.]+$/, '');
      await subirArchivo(archivo, { ...form, nombre });
      setForm({ nombre: '', descripcion: '', tipo_documento_id: '', solo_internos: false });
      setArchivo(null);
      setAbierto(false);
      onCreada(`Plantilla "${nombre}" publicada.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  }

  if (!abierto) {
    return (
      <button className="btn btn-sm btn-success mb-3" onClick={() => setAbierto(true)}>
        + Nueva plantilla
      </button>
    );
  }
  return (
    <form className="card p-3 mb-3 small" onSubmit={crear}>
      <div className="row g-2 align-items-end">
        <div className="col-md-4">
          <label className="form-label mb-1 fw-semibold" htmlFor="pl-archivo">Archivo</label>
          <input id="pl-archivo" type="file" className="form-control form-control-sm" accept={ACEPTA} onChange={(e) => setArchivo(e.target.files?.[0] || null)} />
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1 fw-semibold" htmlFor="pl-nombre">Nombre</label>
          <input id="pl-nombre" className="form-control form-control-sm" placeholder="Si lo dejas vacío, el del archivo" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1 fw-semibold" htmlFor="pl-tipo">Documento que se diligencia con ella</label>
          <SelectorTipo id="pl-tipo" tipos={tipos} valor={form.tipo_documento_id} onCambiar={(v) => setForm({ ...form, tipo_documento_id: v })} />
        </div>
        <div className="col-12">
          <input className="form-control form-control-sm" placeholder="Descripción (opcional): para qué sirve, quién la firma..." value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
        </div>
        <div className="col-12">
          <CasillaInternos id="pl-internos" valor={form.solo_internos} onCambiar={(v) => setForm({ ...form, solo_internos: v })} />
        </div>
      </div>
      {error && <div className="alert alert-danger py-1 px-2 mt-2 mb-0">{error}</div>}
      <div className="d-flex gap-2 mt-2">
        <button className="btn btn-sm btn-success" disabled={ocupado}>{ocupado ? 'Subiendo...' : 'Publicar'}</button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setAbierto(false)}>Cancelar</button>
      </div>
    </form>
  );
}
