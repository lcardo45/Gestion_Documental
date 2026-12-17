// ============================================================
// COMPONENTE: Hoja de vida del registro (vehículo).
// Se usa en /admin/control-operaciones/[id] y, para el perfil SST, en
// /dashboard/hoja-de-vida/[id]. El modo SOLO LECTURA lo decide la API
// (solo_lectura): se ven los datos y el botón "Ver" de cada documento
// (visor sin descarga); nada se puede editar, subir, aprobar ni eliminar.
// La placa es lo principal; debajo, quién es el propietario, el conductor
// asignado, el auxiliar (si tiene) y el remolque. Los documentos se ven
// por secciones (pestañas): Vehículo / Propietario / Conductor / Auxiliar.
// Si el conductor es el mismo propietario, en su pestaña solo se piden los
// documentos restantes (los compartidos, como la cédula, ya están en la
// del propietario).
// ============================================================
'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import TablaChecklist from '@/components/admin/TablaChecklist';
import HistorialEliminados from '@/components/admin/HistorialEliminados';
import Cargando from '@/components/Cargando';

const ETAPA = {
  pendiente: { texto: '1. Validar antecedentes', clase: 'bg-warning text-dark' },
  en_revision: { texto: '2. Validiti ✓', clase: 'bg-info text-dark' },
  revision_adm: { texto: '3. En revisión', clase: 'bg-primary' },
  aprobado: { texto: '4. Aprobado', clase: 'bg-success' },
  rechazado: { texto: '5. Rechazado', clase: 'bg-danger' },
};

const SECCIONES = [
  { clave: 'vehiculo', titulo: 'Vehículo', columna: 'vehiculo_id' },
  { clave: 'propietario', titulo: 'Propietario', columna: 'propietario_id' },
  // Solo si este vehículo le paga a un tercero (sus documentos van con el propietario_id)
  { clave: 'tercero', titulo: 'Tercero autorizado', columna: 'propietario_id' },
  { clave: 'conductor', titulo: 'Conductor', columna: 'conductor_id' },
  { clave: 'auxiliar', titulo: 'Auxiliar', columna: 'conductor_id' },
];

function fecha(iso) {
  return iso ? new Date(iso).toLocaleDateString('es-CO') : '—';
}

export default function HojaDeVida({ id }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);
  const [tab, setTab] = useState('vehiculo');
  const [aviso, setAviso] = useState('');
  const [versionEliminados, setVersionEliminados] = useState(0);

  const cargar = useCallback(async () => {
    try {
      const resp = await fetch(`/api/control-operaciones/${id}/hoja-de-vida`, { cache: 'no-store' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudo cargar la hoja de vida.');
      setDatos(data);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);

  if (cargando) return <div className="container py-4"><Cargando texto="Cargando hoja de vida..." /></div>;
  if (!datos) return <div className="container py-4"><div className="alert alert-danger">{error}</div></div>;

  const { vehiculo: v, propietario: p, conductor: c, auxiliar: a, secciones, conductor_es_propietario: mismaPersona } = datos;
  const soloLectura = !!datos.solo_lectura;
  const etapa = ETAPA[v.estado_validacion] || { texto: v.estado_validacion, clase: 'bg-secondary' };
  const disponibles = SECCIONES.filter((s) => secciones[s.clave]);
  const actual = secciones[tab] ? tab : 'vehiculo';
  const sec = secciones[actual];

  // Conductor = propietario: solo los documentos restantes
  let filas = sec.checklist;
  let compartidos = [];
  if (actual === 'conductor' && mismaPersona) {
    compartidos = filas.filter((f) => f.cubierto_por_propietario);
    filas = filas.filter((f) => !f.cubierto_por_propietario);
  }

  // A quién se le paga este vehículo, si no es al propietario
  const tercero = datos.tercero_autorizado || null;
  const entidad = { vehiculo: v, propietario: p, tercero, conductor: c, auxiliar: a }[actual];
  const propsFila = {
    vehiculo: { vehiculoId: v.id, deQuien: `el vehículo ${v.placa}` },
    propietario: { propietarioId: p?.id, deQuien: `el propietario ${p?.nombre_completo}` },
    tercero: {
      propietarioId: p?.id,
      deQuien: `el tercero autorizado${tercero?.nombre_completo ? ` ${tercero.nombre_completo}` : ''} (pago del propietario ${p?.nombre_completo})`,
    },
    conductor: { conductorId: c?.id, deQuien: `el conductor ${c?.nombre_completo}` },
    auxiliar: { conductorId: a?.id, deQuien: `el auxiliar ${a?.nombre_completo}` },
  }[actual];

  return (
    <div className="container py-4">
      {soloLectura ? (
        <Link href="/dashboard" className="small text-decoration-none">← Dashboard</Link>
      ) : (
        <Link href="/admin/control-operaciones" className="small text-decoration-none">← Control de operaciones</Link>
      )}
      {soloLectura && (
        <div className="alert alert-secondary py-2 small mt-2 mb-0">
          Consulta de solo lectura: puedes ver los datos y abrir los documentos con <strong>Ver</strong>.
        </div>
      )}

      {/* Encabezado: la placa es lo principal */}
      <div className="card border-0 shadow-sm p-4 mt-2 mb-3">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
          <div>
            <div className="text-muted small text-uppercase fw-semibold" style={{ letterSpacing: 1 }}>Hoja de vida</div>
            <div className="display-5 fw-bold text-primary lh-1 mb-2">{v.placa}</div>
            <div className="text-muted">
              {[v.tipo_vehiculo, v.tipo_servicio, v.ambiente, v.marca, v.modelo].filter(Boolean).join(' · ')}
            </div>
            <div className="small text-muted">
              {v.codigo_sap && <>SAP {v.codigo_sap} · </>}
              Operación: {v.negocios ? `${v.negocios.nombre} (${v.negocios.area || '—'} · ${v.negocios.ciudad})` : 'sin asignar'}
              {' · '}Registro: {fecha(v.creado_en)}
            </div>
          </div>
          <div className="text-end">
            <span className={`badge fs-6 ${etapa.clase}`}>{etapa.texto}</span>
            {v.activo === false && <div><span className="badge bg-secondary mt-1">Spot</span></div>}
            {v.creado_cam && <div className="small text-success mt-1">✓ Creado en el CAM</div>}
            {!soloLectura && (
              <div className="mt-2">
                <Link href={`/admin/vehiculos/${v.id}/documentos`} className="btn btn-sm btn-outline-secondary">
                  Ficha del vehículo y mantenimiento
                </Link>
              </div>
            )}
          </div>
        </div>

        {/* Personas del registro */}
        <div className="row g-3 mt-2">
          <TarjetaPersona
            titulo="Propietario"
            persona={p}
            telefono={p?.contacto}
            href={p && !soloLectura ? `/admin/propietarios/${p.id}` : null}
          />
          {tercero && (
            <TarjetaPersona
              titulo="Tercero autorizado (pago)"
              persona={tercero.nombre_completo || tercero.numero_documento ? tercero : null}
              href={p && !soloLectura ? `/admin/propietarios/${p.id}` : null}
              vacio="Faltan sus datos en la ficha del propietario"
            />
          )}
          <TarjetaPersona
            titulo="Conductor asignado"
            persona={c}
            telefono={c?.telefono}
            href={c && !soloLectura ? `/admin/conductores/${c.id}/documentos` : null}
            nota={mismaPersona ? 'Es el mismo propietario' : null}
          />
          <TarjetaPersona
            titulo="Auxiliar"
            persona={a}
            telefono={a?.telefono}
            href={a && !soloLectura ? `/admin/conductores/${a.id}/documentos` : null}
            vacio="No tiene"
          />
          <div className="col-sm-6 col-lg-3">
            <div className="border rounded p-2 h-100">
              <div className="small text-muted fw-semibold">Remolque</div>
              {v.remolques ? (
                <>
                  <div className="fw-bold">{v.remolques.placa}</div>
                  <div className="small text-muted">{v.remolques.tipo} · {v.remolques.numero_ejes} eje(s)</div>
                </>
              ) : (
                <div className="small text-muted">No tiene</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Documentos por sección */}
      <ul className="nav nav-pills mb-3 gap-1">
        {disponibles.map((s) => {
          const r = secciones[s.clave].resumen;
          return (
            <li className="nav-item" key={s.clave}>
              <button
                type="button"
                className={`nav-link ${actual === s.clave ? 'active' : 'border'}`}
                onClick={() => { setTab(s.clave); setAviso(''); }}
              >
                {s.titulo}{' '}
                {r.total > 0 && (
                  <span className={`badge ms-1 ${r.completo ? 'bg-success' : 'bg-warning text-dark'}`}>
                    {r.completo ? '✓' : r.pendientes}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      {!soloLectura && (actual === 'propietario' || actual === 'tercero') && !sec.puede_aprobar && (
        <div className="alert alert-info py-2 small">
          Los documentos del {actual === 'tercero' ? 'tercero autorizado' : 'propietario'} solo los aprueba un{' '}
          <strong>administrador</strong> (queda registrado quién y cuándo).
        </div>
      )}
      {actual === 'tercero' && (
        <div className="alert alert-light border py-2 small">
          Este vehículo le paga a un tercero autorizado. Aquí van la carta autenticada y el formato de receptor de pago
          (hacia este tercero) y los documentos del tercero. Los terceros se registran en la ficha del propietario.
        </div>
      )}
      {!soloLectura && actual === 'vehiculo' && !sec.puede_aprobar && (
        <div className="alert alert-info py-2 small">
          Los documentos del vehículo se aprueban cuando el registro llega a la etapa <strong>Aprobado</strong>.
        </div>
      )}
      {compartidos.length > 0 && (
        <div className="alert alert-light border py-2 small">
          El conductor es el mismo propietario: solo se piden los documentos restantes. Ya están en la pestaña
          Propietario: <strong>{compartidos.map((f) => f.tipo_documento.nombre).join(', ')}</strong>.
        </div>
      )}
      {aviso && <div className="alert alert-success py-2 small">{aviso}</div>}

      <TablaChecklist
        titulo={`Documentos del ${SECCIONES.find((s) => s.clave === actual).titulo.toLowerCase()}${entidad?.nombre_completo ? ` · ${entidad.nombre_completo}` : ''}`}
        filas={filas}
        puedeAprobar={sec.puede_aprobar && !soloLectura}
        soloLectura={soloLectura}
        onActualizado={cargar}
        onEliminado={(m) => { setAviso(m); setVersionEliminados((n) => n + 1); }}
        {...propsFila}
      />

      {entidad?.id && !soloLectura && (
        <HistorialEliminados
          columna={SECCIONES.find((s) => s.clave === actual).columna}
          id={entidad.id}
          version={versionEliminados}
        />
      )}
    </div>
  );
}

function TarjetaPersona({ titulo, persona, telefono, href, nota, vacio = 'Sin asignar' }) {
  return (
    <div className="col-sm-6 col-lg-3">
      <div className="border rounded p-2 h-100">
        <div className="small text-muted fw-semibold">{titulo}</div>
        {persona ? (
          <>
            <div className="fw-bold">
              {href ? <Link href={href} className="text-decoration-none">{persona.nombre_completo}</Link> : persona.nombre_completo}
            </div>
            <div className="small text-muted">
              C.C. {persona.numero_documento}
              {telefono && ` · ${telefono}`}
            </div>
            {nota && <span className="badge bg-light text-dark border mt-1">{nota}</span>}
          </>
        ) : (
          <div className="small text-muted">{vacio}</div>
        )}
      </div>
    </div>
  );
}
