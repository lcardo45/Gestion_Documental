// ============================================================
// PÁGINA: /admin/correos — Monitor de correos de alertas (hoy)
// Admin y coordinador.
//   - Tarjetas de resumen: cada una FILTRA la tabla de abajo.
//   - Tabla única de documentos en alerta, con filtros (situación,
//     estado, negocio, persona, aplica a, búsqueda), selección y
//     acciones en lote: enviar lo pendiente / asignar una persona.
//     Se puede exportar lo filtrado a Excel (CSV).
//   - Correos de hoy (enviado / falló y por qué), también filtrable.
//   - Personas asignadas a mano.
// Acepta ?ver=por_enviar | sin_destinatario | enviado | fallidos (lo
// usa el resumen del dashboard). Ver /api/alertas-correo.
// ============================================================
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Cargando from '@/components/Cargando';

const ETIQUETA_ROL = { admin: 'Admin', coordinador: 'Coordinador', auxiliar: 'Auxiliar' };
const ETIQUETA_TIPO = {
  documento_por_vencer: 'Vencimientos',
  mantenimiento_preventivo: 'Mantenimiento',
  resumen_semanal: 'Resumen semanal',
  vehiculo_rechazado: 'Vehículo rechazado',
  vehiculo_aprobado: 'Vehículo aprobado',
  resumen_rechazados: 'Resumen de rechazados',
  prueba: 'Prueba',
};
const SITUACION = {
  enviado: { texto: 'Avisado', clase: 'bg-success' },
  por_enviar: { texto: 'Por enviar', clase: 'bg-warning text-dark' },
  sin_destinatario: { texto: 'Nadie lo recibe', clase: 'bg-danger' },
};
const ESTADOS = {
  vencido: { texto: 'Vencidos', cumple: (d) => d.dias_restantes < 0 },
  '3': { texto: 'Vencen en 0–3 días', cumple: (d) => d.dias_restantes >= 0 && d.dias_restantes <= 3 },
  '7': { texto: 'Vencen en 4–7 días', cumple: (d) => d.dias_restantes > 3 },
};
const FILTROS_VACIOS = { situacion: '', estado: '', negocio: '', persona: '', aplica: '', texto: '' };

function hora(iso) {
  return new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' });
}

/** Hora, y la fecha si el correo es de un día anterior. */
function cuando(c) {
  if (!c.anterior) return hora(c.enviado_en);
  const dia = new Date(c.enviado_en).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', timeZone: 'America/Bogota' });
  return `${dia} ${hora(c.enviado_en)}`;
}

function textoDias(d) {
  if (d.dias_restantes < 0) return `Vencido hace ${Math.abs(d.dias_restantes)} d`;
  if (d.dias_restantes === 0) return 'Vence hoy';
  return `Vence en ${d.dias_restantes} d`;
}

const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Descarga filas como CSV que Excel (en español) abre bien. */
function descargarCsv(nombre, encabezados, filas) {
  const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const contenido = [encabezados, ...filas].map((f) => f.map(celda).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + contenido], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

export default function PaginaCorreos() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [seleccion, setSeleccion] = useState(new Set());
  const [perfilAsignar, setPerfilAsignar] = useState('');
  const [filtros, setFiltros] = useState(FILTROS_VACIOS);
  const [filtroCorreos, setFiltroCorreos] = useState({ estado: '', texto: '' });

  const cargar = useCallback(async () => {
    setError('');
    try {
      const resp = await fetch('/api/alertas-correo', { cache: 'no-store' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo cargar el monitor.');
      setDatos(data);
      setSeleccion(new Set());
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    cargar();
    // Filtro inicial desde el enlace del dashboard
    const ver = new URLSearchParams(window.location.search).get('ver');
    if (SITUACION[ver]) setFiltros((f) => ({ ...f, situacion: ver }));
    if (ver === 'fallidos') setFiltroCorreos((f) => ({ ...f, estado: 'fallido' }));
  }, [cargar]);

  async function accion(cuerpo, clave) {
    setOcupado(clave);
    setError('');
    setAviso('');
    try {
      const resp = await fetch('/api/alertas-correo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo completar.');
      if (data.mensaje) setAviso(data.mensaje);
    } catch (err) {
      setError(err.message);
    }
    await cargar();
    setOcupado('');
  }

  const documentos = useMemo(() => datos?.documentos || [], [datos]);

  // Opciones de los filtros, a partir de los datos
  const negocios = useMemo(() => [...new Set(documentos.map((d) => d.negocio || 'Sin negocio'))].sort(), [documentos]);
  const personas = useMemo(() => {
    const m = new Map();
    documentos.forEach((d) => d.destinatarios.forEach((x) => m.set(x.correo, x.nombre)));
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [documentos]);

  const filtrados = useMemo(() => {
    const texto = sinTildes(filtros.texto.trim());
    return documentos.filter(
      (d) =>
        (!filtros.situacion || d.situacion === filtros.situacion) &&
        (!filtros.estado || ESTADOS[filtros.estado].cumple(d)) &&
        (!filtros.negocio || (d.negocio || 'Sin negocio') === filtros.negocio) &&
        (!filtros.persona || d.destinatarios.some((x) => x.correo === filtros.persona)) &&
        (!filtros.aplica || d.aplica_a === filtros.aplica) &&
        (!texto || sinTildes(`${d.placa} ${d.tipo_documento} ${d.responsable} ${d.negocio}`).includes(texto))
    );
  }, [documentos, filtros]);

  // Los de hoy + los que fallaron en los 7 días anteriores y siguen sin salir
  const correos = useMemo(
    () => [...(datos?.correos_hoy || []), ...(datos?.fallidos_anteriores || []).map((c) => ({ ...c, anterior: true }))],
    [datos]
  );

  const correosFiltrados = useMemo(() => {
    const texto = sinTildes(filtroCorreos.texto.trim());
    return correos.filter(
      (c) =>
        (!filtroCorreos.estado || (filtroCorreos.estado === 'enviado' ? c.estado === 'enviado' : c.estado !== 'enviado')) &&
        (!texto || sinTildes(`${c.destinatario} ${c.asunto} ${c.error}`).includes(texto))
    );
  }, [correos, filtroCorreos]);

  const fallidosVisibles = correosFiltrados.filter((c) => c.estado !== 'enviado');

  function reintentar(ids, clave) {
    accion({ accion: 'reintentar', ids }, clave);
  }

  if (!datos && !error) return <div className="container py-4"><Cargando texto="Revisando los correos de hoy..." /></div>;

  const r = datos?.resumen;
  const hayFiltros = Object.values(filtros).some(Boolean);
  const seleccionados = filtrados.filter((d) => seleccion.has(d.documento_id));
  const conPendiente = seleccionados.filter((d) => d.situacion === 'por_enviar').length;
  const todosMarcados = filtrados.length > 0 && filtrados.every((d) => seleccion.has(d.documento_id));
  const cambiar = (campo) => (e) => setFiltros((f) => ({ ...f, [campo]: e.target.value }));

  function verSituacion(s) {
    setFiltros({ ...FILTROS_VACIOS, situacion: s });
    setSeleccion(new Set());
    document.getElementById('documentos-alerta')?.scrollIntoView({ behavior: 'smooth' });
  }
  function verCorreos(estado) {
    setFiltroCorreos({ estado, texto: '' });
    document.getElementById('correos-hoy')?.scrollIntoView({ behavior: 'smooth' });
  }
  function alternar(id) {
    setSeleccion((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  function exportarDocumentos() {
    descargarCsv(
      `alertas_${datos.fecha}.csv`,
      ['Placa', 'Documento', 'Aplica a', 'Responsable', 'Negocio', 'Vencimiento', 'Días', 'Situación', 'Avisado a', 'Pendiente para'],
      filtrados.map((d) => [
        d.placa || 'Sin vehículo',
        d.tipo_documento,
        d.aplica_a,
        d.responsable,
        d.negocio || 'Sin negocio',
        d.fecha_vencimiento,
        d.dias_restantes,
        SITUACION[d.situacion].texto,
        d.destinatarios.filter((x) => x.estado === 'enviado').map((x) => `${x.nombre} <${x.correo}>`).join(', '),
        d.destinatarios.filter((x) => x.estado === 'pendiente').map((x) => `${x.nombre} <${x.correo}>`).join(', '),
      ])
    );
  }
  function exportarCorreos() {
    descargarCsv(
      `correos_${datos.fecha}.csv`,
      ['Hora', 'Para', 'Asunto', 'Tipo', 'Estado', 'Motivo del fallo'],
      correosFiltrados.map((c) => [cuando(c), c.destinatario, c.asunto, ETIQUETA_TIPO[c.tipo] || c.tipo, c.estado, c.error])
    );
  }

  const Tarjeta = ({ titulo, valor, color, activa, onClick, ayuda }) => (
    <div className="col-6 col-md">
      <button
        type="button"
        className={`card bg-body p-2 text-center h-100 w-100 ${activa ? 'border-primary border-2 shadow-sm' : ''}`}
        onClick={onClick}
        title={ayuda}
        style={{ cursor: 'pointer' }}
      >
        <div className={`fs-4 fw-bold ${color}`}>{valor}</div>
        <div className="small text-muted">{titulo}</div>
      </button>
    </div>
  );

  return (
    <div className="container py-4">
      <Link href="/dashboard" className="small text-decoration-none">← Dashboard</Link>
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-2 mt-2 mb-3">
        <div>
          <h2 className="fw-bold mb-0">Monitor de correos</h2>
          <p className="text-muted small mb-0">
            Alertas de hoy {datos?.fecha && `(${datos.fecha})`}. Toca una tarjeta para ver esos documentos.
          </p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          {datos?.es_admin && (
            <button
              className="btn btn-sm btn-outline-primary"
              onClick={() => accion({ accion: 'resumen_semanal' }, 'resumen')}
              disabled={Boolean(ocupado)}
              title="Los administradores lo reciben cada lunes; aquí te lo envías ahora para revisarlo"
            >
              {ocupado === 'resumen' ? 'Enviando...' : '✉ Enviarme el resumen semanal'}
            </button>
          )}
          {datos?.resumen?.pendientes > 0 && (
            <button
              className="btn btn-sm btn-primary"
              onClick={() => {
                if (window.confirm(`Se enviarán ya las alertas pendientes de ${datos.resumen.pendientes} documento(s), incluidas las que fallaron hoy. ¿Continuar?`)) {
                  accion({ accion: 'enviar_todo' }, 'todo');
                }
              }}
              disabled={Boolean(ocupado)}
              title="Reintenta los correos que fallaron y envía lo que esté pendiente"
            >
              {ocupado === 'todo' ? 'Enviando...' : `↻ Reintentar todo lo pendiente (${datos.resumen.pendientes})`}
            </button>
          )}
          <button className="btn btn-sm btn-outline-secondary" onClick={cargar} disabled={Boolean(ocupado)}>↻ Actualizar</button>
        </div>
      </div>

      {aviso && <div className="alert alert-success py-2">{aviso}</div>}
      {error && <div className="alert alert-danger py-2">{error}</div>}

      {r && (
        <div className="row g-2 mb-4">
          <Tarjeta titulo="Documentos en alerta" valor={r.documentos_en_alerta} color="text-body" activa={!hayFiltros} onClick={() => verSituacion('')} />
          <Tarjeta titulo="Ya avisados" valor={r.avisados} color="text-success" activa={filtros.situacion === 'enviado'} onClick={() => verSituacion('enviado')} ayuda="Ya le llegó a todos sus destinatarios" />
          <Tarjeta titulo="Por enviar" valor={r.pendientes} color={r.pendientes ? 'text-warning' : 'text-body'} activa={filtros.situacion === 'por_enviar'} onClick={() => verSituacion('por_enviar')} ayuda="Tienen destinatario pero aún no les ha salido el correo" />
          <Tarjeta titulo="Nadie lo recibe" valor={r.sin_destinatario} color={r.sin_destinatario ? 'text-danger' : 'text-body'} activa={filtros.situacion === 'sin_destinatario'} onClick={() => verSituacion('sin_destinatario')} ayuda="Su operación no tiene auxiliar ni coordinador" />
          <Tarjeta titulo="Correos enviados hoy" valor={r.enviados_hoy} color="text-success" activa={filtroCorreos.estado === 'enviado'} onClick={() => verCorreos('enviado')} />
          <Tarjeta titulo="Correos que fallaron hoy" valor={r.fallidos_hoy} color={r.fallidos_hoy ? 'text-danger' : 'text-body'} activa={filtroCorreos.estado === 'fallido'} onClick={() => verCorreos('fallido')} />
        </div>
      )}

      {/* ---------- Documentos en alerta ---------- */}
      <div className="card p-3 mb-4" id="documentos-alerta">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <h5 className="fw-semibold mb-0">Documentos en alerta</h5>
          <button className="btn btn-sm btn-outline-success" onClick={exportarDocumentos} disabled={!filtrados.length}>
            ⬇ Exportar lo filtrado (Excel)
          </button>
        </div>

        {/* Filtros */}
        <div className="row g-2 mb-2">
          <div className="col-6 col-md-2">
            <select className="form-select form-select-sm" value={filtros.situacion} onChange={cambiar('situacion')} aria-label="Situación">
              <option value="">Toda situación</option>
              {Object.entries(SITUACION).map(([k, v]) => <option key={k} value={k}>{v.texto}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <select className="form-select form-select-sm" value={filtros.estado} onChange={cambiar('estado')} aria-label="Estado del documento">
              <option value="">Todo vencimiento</option>
              {Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v.texto}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <select className="form-select form-select-sm" value={filtros.negocio} onChange={cambiar('negocio')} aria-label="Negocio">
              <option value="">Todo negocio</option>
              {negocios.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <select className="form-select form-select-sm" value={filtros.persona} onChange={cambiar('persona')} aria-label="Persona">
              <option value="">Toda persona</option>
              {personas.map(([correo, nombre]) => <option key={correo} value={correo}>{nombre}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-1">
            <select className="form-select form-select-sm" value={filtros.aplica} onChange={cambiar('aplica')} aria-label="Aplica a">
              <option value="">De todos</option>
              <option value="vehiculo">Vehículo</option>
              <option value="propietario">Propietario</option>
              <option value="conductor">Conductor</option>
            </select>
          </div>
          <div className="col-6 col-md-3 d-flex gap-1">
            <input
              className="form-control form-control-sm"
              placeholder="Buscar placa, documento, persona..."
              value={filtros.texto}
              onChange={cambiar('texto')}
              aria-label="Buscar"
            />
            {hayFiltros && (
              <button className="btn btn-sm btn-outline-secondary text-nowrap" onClick={() => setFiltros(FILTROS_VACIOS)}>Limpiar</button>
            )}
          </div>
        </div>

        {/* Acciones con lo marcado */}
        <div className="d-flex flex-wrap gap-2 align-items-center mb-2 p-2 bg-body-tertiary rounded">
          <span className="small text-muted me-1">
            Mostrando {filtrados.length} de {documentos.length} · <b>{seleccionados.length}</b> marcado(s):
          </span>
          <button
            className="btn btn-sm btn-outline-primary"
            disabled={!conPendiente || Boolean(ocupado)}
            onClick={() => accion({ accion: 'enviar_documentos', documento_ids: seleccionados.map((d) => d.documento_id) }, 'enviar')}
            title="Envía ya las alertas que les faltan a sus destinatarios"
          >
            {ocupado === 'enviar' ? 'Enviando...' : `✉ Enviar pendientes (${conPendiente})`}
          </button>
          <select
            className="form-select form-select-sm"
            style={{ maxWidth: 300 }}
            value={perfilAsignar}
            onChange={(e) => setPerfilAsignar(e.target.value)}
            aria-label="Persona que recibirá las alertas"
          >
            <option value="">Asignar a la persona...</option>
            {(datos?.perfiles || []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre_completo} · {ETIQUETA_ROL[p.rol] || p.rol}
              </option>
            ))}
          </select>
          <button
            className="btn btn-sm btn-primary"
            disabled={!perfilAsignar || !seleccionados.length || Boolean(ocupado)}
            onClick={() => accion({ accion: 'asignar', perfil_id: perfilAsignar, documento_ids: seleccionados.map((d) => d.documento_id) }, 'asignar')}
            title="Le envía ya esos documentos y queda asignada a esos vehículos para los próximos días"
          >
            {ocupado === 'asignar' ? 'Enviando...' : `Asignar y enviar (${seleccionados.length})`}
          </button>
        </div>

        {filtrados.length === 0 ? (
          <div className="text-muted small py-2">{documentos.length ? 'Ningún documento con esos filtros.' : '✓ No hay documentos en alerta hoy.'}</div>
        ) : (
          <div className="table-responsive" style={{ maxHeight: 560 }}>
            <table className="table table-sm table-hover align-middle mb-0">
              <thead className="table-light sticky-top">
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      className="form-check-input"
                      aria-label="Marcar todos los filtrados"
                      checked={todosMarcados}
                      onChange={() => setSeleccion(todosMarcados ? new Set() : new Set(filtrados.map((d) => d.documento_id)))}
                    />
                  </th>
                  <th>Placa</th>
                  <th>Documento</th>
                  <th>Negocio</th>
                  <th>Vencimiento</th>
                  <th>Situación</th>
                  <th>A quién</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((d) => (
                  <tr key={d.documento_id} onClick={() => alternar(d.documento_id)} style={{ cursor: 'pointer' }}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="form-check-input"
                        aria-label={`Marcar ${d.placa || ''} ${d.tipo_documento}`}
                        checked={seleccion.has(d.documento_id)}
                        onChange={() => alternar(d.documento_id)}
                      />
                    </td>
                    <td className="fw-semibold text-nowrap">
                      {d.vehiculo_id ? (
                        <Link href={`/admin/vehiculos/${d.vehiculo_id}/documentos`} onClick={(e) => e.stopPropagation()}>
                          {d.placa}
                        </Link>
                      ) : (
                        <span className="text-muted">Sin vehículo</span>
                      )}
                    </td>
                    <td>
                      {d.tipo_documento}
                      <div className="small text-muted">{d.aplica_a} · {d.responsable}</div>
                    </td>
                    <td className="small">{d.negocio || <span className="text-danger">Sin negocio</span>}</td>
                    <td className="small text-nowrap">
                      <span className={d.dias_restantes < 0 ? 'text-danger fw-semibold' : 'text-warning-emphasis'}>{textoDias(d)}</span>
                      <div className="text-muted">{d.fecha_vencimiento}</div>
                    </td>
                    <td><span className={`badge ${SITUACION[d.situacion].clase}`}>{SITUACION[d.situacion].texto}</span></td>
                    <td className="small">
                      {d.destinatarios.length === 0 ? (
                        <span className="text-muted">—</span>
                      ) : (
                        d.destinatarios.map((x) => (
                          <div key={x.correo} title={x.correo} className={x.estado === 'enviado' ? 'text-success' : 'text-warning-emphasis'}>
                            {x.estado === 'enviado' ? '✓' : '⏳'} {x.nombre}
                            {x.rol && <span className="text-muted"> · {ETIQUETA_ROL[x.rol] || x.rol}</span>}
                          </div>
                        ))
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="small text-muted mt-2">
          ✓ = ya le llegó · ⏳ = le falta (el envío automático no ha corrido hoy, o su correo falló). Cada alerta sale una vez
          por documento y persona.
        </div>
      </div>

      {/* ---------- Correos de hoy ---------- */}
      <div className="card p-3 mb-4" id="correos-hoy">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
          <h5 className="fw-semibold mb-0">Correos de hoy</h5>
          <div className="d-flex flex-wrap gap-2">
            {fallidosVisibles.length > 0 && (
              <button
                className="btn btn-sm btn-danger"
                disabled={Boolean(ocupado)}
                onClick={() => {
                  if (window.confirm(`Se reintentarán ${fallidosVisibles.length} correo(s) que fallaron. ¿Continuar?`)) {
                    reintentar(fallidosVisibles.map((c) => c.id), 'reintentar_todos');
                  }
                }}
                title="Vuelve a enviar los correos que fallaron (los que se ven con los filtros actuales)"
              >
                {ocupado === 'reintentar_todos' ? 'Reintentando...' : `↻ Reintentar los que fallaron (${fallidosVisibles.length})`}
              </button>
            )}
            <button className="btn btn-sm btn-outline-success" onClick={exportarCorreos} disabled={!correosFiltrados.length}>
              ⬇ Exportar (Excel)
            </button>
          </div>
        </div>
        <p className="small text-muted mb-2">
          “Enviado” = el servidor de correo lo aceptó. Si la persona no lo ve, revisa Correo no deseado o la cuarentena
          de Microsoft 365. También se listan los que fallaron en los últimos 7 días y siguen sin salir.
        </p>
        <div className="d-flex flex-wrap gap-2 mb-2">
          <select
            className="form-select form-select-sm"
            style={{ maxWidth: 180 }}
            value={filtroCorreos.estado}
            onChange={(e) => setFiltroCorreos((f) => ({ ...f, estado: e.target.value }))}
            aria-label="Estado del correo"
          >
            <option value="">Todos</option>
            <option value="enviado">Enviados</option>
            <option value="fallido">Fallaron</option>
          </select>
          <input
            className="form-control form-control-sm"
            style={{ maxWidth: 300 }}
            placeholder="Buscar correo, asunto o motivo..."
            value={filtroCorreos.texto}
            onChange={(e) => setFiltroCorreos((f) => ({ ...f, texto: e.target.value }))}
            aria-label="Buscar correos"
          />
          <span className="small text-muted align-self-center">{correosFiltrados.length} correo(s)</span>
        </div>
        {correosFiltrados.length === 0 ? (
          <div className="text-muted small">{correos.length ? 'Ningún correo con esos filtros.' : 'Hoy no se ha enviado ningún correo todavía.'}</div>
        ) : (
          <div className="table-responsive" style={{ maxHeight: 420 }}>
            <table className="table table-sm align-middle mb-0">
              <thead className="table-light sticky-top">
                <tr>
                  <th>Hora</th>
                  <th>Para</th>
                  <th>Tipo</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {correosFiltrados.map((c) => (
                  <tr key={c.id}>
                    <td className="small text-nowrap">{cuando(c)}</td>
                    <td className="small">
                      {c.destinatario}
                      {c.asunto && <div className="text-muted">{c.asunto}</div>}
                    </td>
                    <td className="small">{ETIQUETA_TIPO[c.tipo] || c.tipo}</td>
                    <td className="small">
                      {c.estado === 'enviado' ? (
                        <span className="badge bg-success">Enviado</span>
                      ) : (
                        <>
                          <span className="badge bg-danger">{c.estado === 'pendiente' ? 'Sin configurar' : 'Falló'}</span>
                          <div className="text-danger mt-1" style={{ maxWidth: 360 }}>{c.error || 'Sin detalle del error.'}</div>
                        </>
                      )}
                    </td>
                    <td className="text-end">
                      {c.estado !== 'enviado' && (
                        <button
                          className="btn btn-sm btn-outline-danger text-nowrap"
                          disabled={Boolean(ocupado)}
                          onClick={() => reintentar([c.id], `reintentar_${c.id}`)}
                          title="Volver a enviar este correo"
                        >
                          {ocupado === `reintentar_${c.id}` ? 'Enviando...' : '↻ Reintentar'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ---------- Asignaciones manuales ---------- */}
      <div className="card p-3 mb-4">
        <h5 className="fw-semibold mb-1">Personas asignadas a mano</h5>
        <p className="small text-muted mb-3">Reciben las alertas de esos vehículos además de la operación.</p>
        {(datos?.asignaciones || []).length === 0 ? (
          <div className="text-muted small">No hay asignaciones.</div>
        ) : (
          <ul className="list-group list-group-flush">
            {datos.asignaciones.map((a) => (
              <li key={`${a.vehiculo_id}-${a.perfil_id}`} className="list-group-item px-0 d-flex justify-content-between align-items-center gap-2">
                <span className="small">
                  <b>{a.placa}</b> → {a.nombre} <span className="text-muted">({a.correo})</span>
                  <span className="text-muted"> · asignó {a.asignado_por}</span>
                </span>
                {datos.puede_quitar && (
                  <button
                    className="btn btn-sm btn-outline-danger"
                    disabled={Boolean(ocupado)}
                    onClick={() => {
                      if (confirm(`¿Quitar a ${a.nombre} de las alertas de ${a.placa}?`)) {
                        accion({ accion: 'quitar', vehiculo_id: a.vehiculo_id, perfil_id: a.perfil_id }, 'quitar');
                      }
                    }}
                  >
                    Quitar
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
