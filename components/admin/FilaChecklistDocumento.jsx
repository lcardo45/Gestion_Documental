// ============================================================
// COMPONENTE: Fila del checklist de documentos
// Por cada tipo de documento esperado:
//   - Si no existe: botón para subir el archivo.
//   - Al subir, se corre el OCR (backend) y se sugiere una fecha.
//   - SIEMPRE se muestra un campo de fecha editable (aunque el OCR
//     haya funcionado), para que el admin confirme o corrija. Si el
//     OCR no encontró nada o la fecha parece ya vencida, el campo
//     queda en blanco esperando que lo llenen a mano.
//   - Ver / Descargar el archivo (enlace firmado, requiere sesión).
//   - Aprobar / Rechazar: los del vehículo en la etapa Aprobado; los del
//     propietario y del conductor, un administrador en cualquier etapa.
//     Si el interruptor de aprobación está apagado, los del vehículo
//     salen "Subido ✓" sin botones (aprobacion_automatica).
//   - Datos propios de algunos documentos (póliza, acta sanitaria,
//     PILA), que salen en la hoja de vida.
//   - Eliminar (cualquier usuario interno): advertencia + motivo; queda
//     registrado quién lo hizo (lib/eliminarDocumentoCliente.js).
//   - Doble cara (tipo.doble_cara): "Frente y reverso" pide las dos caras
//     y las une en un solo PDF antes de subir.
//   - Conductor que es el mismo propietario: el documento compartido (ej.
//     la cédula) sale del propietario y se revisa en su ficha.
//   - Si hay una plantilla ligada a este tipo de documento (maestra
//     /plantillas), "Descargar plantilla" para diligenciarla.
//   - soloLectura (perfil SST): solo se ven los datos y el botón "Ver",
//     que abre el visor sin descarga (/ver-documento/[id]).
// Sirve para vehículos (vehiculoId), conductores (conductorId) y
// propietarios (propietarioId). Los del propietario y del conductor solo
// los aprueba un admin (la página pasa puedeAprobar según el rol).
// ============================================================
'use client';

import { useState } from 'react';
import Link from 'next/link';
import { subirDocumento } from '@/lib/subirDocumento';
import { acceptDe } from '@/lib/formatosDocumento';
import { eliminarDocumento } from '@/lib/eliminarDocumentoCliente';
import SelectorDobleCara from '@/components/SelectorDobleCara';

// Datos extra que pide la plantilla HDV para ciertos documentos
// (se guardan en documentos.metadata)
export const CAMPOS_EXTRA = {
  'Póliza (RC)': [
    { clave: 'aseguradora', etiqueta: 'Aseguradora' },
    { clave: 'numero_poliza', etiqueta: 'N° póliza' },
    { clave: 'valor_rc_millones', etiqueta: 'RC (millones)', numerico: true },
  ],
  'Acta sanitaria': [{ clave: 'concepto', etiqueta: 'Concepto (%)', numerico: true }],
  'Soporte pago planilla PILA': [{ clave: 'entidad_pago', etiqueta: 'Entidad de pago' }],
};

const REVISION = {
  falta: { texto: 'Falta subir', clase: 'bg-light text-dark border' },
  por_aprobar: { texto: 'Por revisar', clase: 'bg-warning text-dark' },
  aprobado: { texto: 'Aprobado', clase: 'bg-success' },
  rechazado: { texto: 'Rechazado', clase: 'bg-danger' },
  vencido: { texto: 'Vencido', clase: 'bg-danger' },
};

export default function FilaChecklistDocumento({
  fila,
  vehiculoId,
  conductorId,
  propietarioId,
  puedeAprobar,
  deQuien,
  onActualizado,
  onEliminado,
  soloLectura = false,
  plantilla = null,
}) {
  const { tipo_documento: tipo, documento, entidad_id, revision, aprobacion_automatica: automatica } = fila;
  // Conductor = propietario: el documento es del propietario y se revisa allá
  const prestado = !!fila.cubierto_por_propietario;
  // Una o varias plantillas ligadas a este tipo de documento
  const plantillas = Array.isArray(plantilla) ? plantilla : plantilla ? [plantilla] : [];
  const camposExtra = CAMPOS_EXTRA[tipo.nombre] || [];
  // Importado de las planillas: tiene fecha pero todavía no el PDF
  const sinArchivo = String(documento?.url_archivo || '').startsWith('importado:');
  const [extra, setExtra] = useState(() =>
    Object.fromEntries(camposExtra.map((c) => [c.clave, documento?.metadata?.[c.clave] ?? '']))
  );
  const [revisando, setRevisando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [fecha, setFecha] = useState(documento?.fecha_vencimiento || '');
  const [guardandoFecha, setGuardandoFecha] = useState(false);
  const [aviso, setAviso] = useState('');
  const [porCaras, setPorCaras] = useState(false);
  const [eliminando, setEliminando] = useState(false);

  async function eliminar() {
    setAviso('');
    setEliminando(true);
    try {
      const mensaje = await eliminarDocumento({ documentoId: documento.id, nombre: tipo.nombre, deQuien });
      if (mensaje === null) return; // canceló
      onEliminado?.(mensaje);
      onActualizado();
    } catch (err) {
      setAviso(err.message);
    } finally {
      setEliminando(false);
    }
  }

  function elegirArchivo(e) {
    const archivo = e.target.files?.[0];
    e.target.value = ''; // permite volver a elegir el mismo archivo
    if (archivo) subirArchivo(archivo);
  }

  async function subirArchivo(archivo) {
    if (!archivo || !entidad_id) return;

    setSubiendo(true);
    setAviso('');
    let data;
    try {
      data = await subirDocumento(archivo, {
        tipo_documento_id: tipo.id,
        [`${tipo.aplica_a}_id`]: entidad_id,
        // Pago a tercero: el documento es de ese tercero autorizado
        ...(fila.tercero_autorizado_id ? { tercero_autorizado_id: fila.tercero_autorizado_id } : {}),
      });
    } catch (err) {
      setAviso(err.message || 'Error al subir el documento.');
      return;
    } finally {
      setSubiendo(false);
    }
    setPorCaras(false);

    // El OCR pudo o no haber encontrado una fecha; si la encontró Y no está
    // ya vencida, la pre-cargamos en el campo editable. Si no, queda en
    // blanco para que la escriban a mano — tal como pediste.
    const fechaSugerida = data.documento?.fecha_vencimiento;
    const yaVencida = fechaSugerida && new Date(fechaSugerida) < new Date();
    setFecha(yaVencida ? '' : fechaSugerida || '');
    setAviso(data.aviso || 'Documento subido.');
    onActualizado();
  }

  async function guardarDatos() {
    if (!documento) return;
    setGuardandoFecha(true);
    setAviso('');
    const cuerpo = { documento_id: documento.id };
    if (tipo.tiene_vencimiento) cuerpo.fecha_vencimiento = fecha || null;
    if (camposExtra.length > 0) cuerpo.metadata = extra;
    const resp = await fetch('/api/documentos/validar', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    const data = await resp.json().catch(() => ({}));
    setGuardandoFecha(false);
    if (!resp.ok) return setAviso(data.error || 'No se pudo guardar.');
    onActualizado();
  }

  async function revisar(accion) {
    let motivo;
    if (accion === 'rechazar') {
      motivo = window.prompt(
        `Motivo del rechazo de "${tipo.nombre}" (lo verá el tercero al actualizar).\n\n` +
          'El registro del vehículo pasará a "Rechazados" y se avisará por correo a su operación.',
        ''
      );
      if (motivo === null) return;
    }
    setRevisando(true);
    setAviso('');
    const resp = await fetch(`/api/documentos/${documento.id}/revision`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(propietarioId
          ? { propietario_id: propietarioId }
          : conductorId
            ? { conductor_id: conductorId }
            : { vehiculo_id: vehiculoId }),
        accion,
        motivo,
      }),
    });
    const data = await resp.json();
    setRevisando(false);
    if (!resp.ok) return setAviso(data.error || 'No se pudo actualizar la revisión.');
    // Al rechazar, el registro pasa a Rechazados y se avisa por correo
    if (data.aviso) window.alert(data.aviso);
    onActualizado();
  }

  const infoRevision = REVISION[revision] || REVISION.falta;

  const estadoBadge = documento
    ? { vigente: 'bg-success', por_vencer: 'bg-warning text-dark', vencido: 'bg-danger', rechazado: 'bg-secondary' }[documento.estado]
    : 'bg-light text-dark border';

  return (
    <tr>
      <td>
        {tipo.nombre}
        <div className="text-muted small">
          {tipo.aplica_a} {tipo.obligatorio && '· obligatorio'} {tipo.doble_cara && '· doble cara'}
        </div>
        {prestado && (
          <div className="small text-info-emphasis">
            Tomado del propietario (es la misma persona)
          </div>
        )}
        {plantillas.map((p) => (
          <a key={p.id} className="small d-block" href={`/api/plantillas/${p.id}`} target="_blank" rel="noopener noreferrer" title={p.nombre}>
            ⬇ {plantillas.length > 1 ? p.nombre : 'Descargar plantilla'}
          </a>
        ))}
      </td>
      <td>
        {documento ? (
          <span className={`badge ${estadoBadge}`}>{documento.estado}</span>
        ) : fila.aceptada_en_linea ? (
          <span className="badge bg-success">Aceptada en línea</span>
        ) : tipo.obligatorio ? (
          <span className="badge bg-light text-dark border">Falta subir</span>
        ) : (
          <span className="badge bg-light text-muted border">Opcional</span>
        )}
      </td>
      <td>
        {tipo.tiene_vencimiento && (
          <div className="d-flex gap-1 align-items-center">
            <input
              type="date"
              className="form-control form-control-sm"
              style={{ maxWidth: 160 }}
              value={fecha || ''}
              disabled={prestado || soloLectura}
              readOnly={soloLectura}
              onChange={(e) => setFecha(e.target.value)}
              placeholder="Sin fecha detectada"
            />
            {documento && !prestado && !soloLectura && camposExtra.length === 0 && (
              <button className="btn btn-sm btn-outline-primary" onClick={guardarDatos} disabled={guardandoFecha}>
                {guardandoFecha ? '...' : 'Guardar'}
              </button>
            )}
          </div>
        )}
        {documento && soloLectura && camposExtra.length > 0 && (
          <div className="small mt-1">
            {camposExtra.map((c) => (
              <div key={c.clave}>
                <span className="text-muted">{c.etiqueta}:</span> {extra[c.clave] || '—'}
              </div>
            ))}
          </div>
        )}
        {documento && !prestado && !soloLectura && camposExtra.length > 0 && (
          <div className="mt-1 d-flex flex-wrap gap-1 align-items-center">
            {camposExtra.map((c) => (
              <input
                key={c.clave}
                id={`extra-${documento.id}-${c.clave}`}
                className="form-control form-control-sm"
                style={{ maxWidth: 140 }}
                placeholder={c.etiqueta}
                title={c.etiqueta}
                inputMode={c.numerico ? 'decimal' : undefined}
                value={extra[c.clave] ?? ''}
                onChange={(e) =>
                  setExtra((x) => ({
                    ...x,
                    [c.clave]: c.numerico ? e.target.value.replace(/[^0-9.,]/g, '').slice(0, 10) : e.target.value.slice(0, 80),
                  }))
                }
              />
            ))}
            <button className="btn btn-sm btn-outline-primary" onClick={guardarDatos} disabled={guardandoFecha}>
              {guardandoFecha ? '...' : 'Guardar'}
            </button>
          </div>
        )}
        {documento?.origen_fecha === 'ocr' && (
          <div className="small text-muted">Detectado por OCR (confianza {Math.round((documento.confianza_ocr || 0) * 100)}%)</div>
        )}
      </td>
      <td className="text-nowrap">
        {sinArchivo && (
          <div className="small text-muted mb-1" title="Importado de la planilla: tiene fecha, falta subir el PDF">
            📋 Importado (sin archivo)
          </div>
        )}
        {soloLectura ? (
          documento && !sinArchivo ? (
            <a
              className="btn btn-sm btn-outline-primary"
              href={`/ver-documento/${documento.id}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Ver
            </a>
          ) : (
            !sinArchivo && <span className="small text-muted">Sin archivo</span>
          )
        ) : (
          <>
          {documento && !sinArchivo && (
            <>
              <a
                className="btn btn-sm btn-outline-primary me-1"
                href={`/api/documentos/${documento.id}/archivo`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Ver
              </a>
              <a className="btn btn-sm btn-outline-primary me-1" href={`/api/documentos/${documento.id}/archivo?descargar=1`}>
                Descargar
              </a>
            </>
          )}
          {prestado ? (
            fila.propietario_id && (
              <Link href={`/admin/propietarios/${fila.propietario_id}`} className="btn btn-sm btn-link px-0">
                Ficha del propietario
              </Link>
            )
          ) : (
            <>
              <label className="btn btn-sm btn-outline-secondary mb-0 me-1" title={tipo.doble_cara ? 'Un solo archivo que ya tenga las dos caras' : ''}>
                {subiendo ? 'Subiendo...' : documento ? 'Reemplazar' : 'Subir'}
                <input type="file" accept={acceptDe(tipo)} hidden onChange={elegirArchivo} disabled={subiendo} />
              </label>
              {tipo.doble_cara && !porCaras && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary me-1"
                  disabled={subiendo}
                  onClick={() => setPorCaras(true)}
                  title="Sube el frente y el reverso por separado; se unen en un solo PDF"
                >
                  Frente y reverso
                </button>
              )}
              {documento && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger"
                  disabled={eliminando || subiendo}
                  onClick={eliminar}
                  title="Eliminar este documento (queda registrado quién lo hizo)"
                >
                  {eliminando ? '...' : 'Eliminar'}
                </button>
              )}
              {porCaras && (
                <SelectorDobleCara
                  compacto
                  nombre={tipo.nombre}
                  deshabilitado={subiendo}
                  onListo={subirArchivo}
                  onCancelar={() => setPorCaras(false)}
                />
              )}
            </>
          )}
          </>
        )}
        {aviso && <div className="small text-muted mt-1">{aviso}</div>}
      </td>
      <td>
        {!documento && !tipo.obligatorio ? (
          <span className="badge bg-light text-muted border">Opcional</span>
        ) : (
          <span className={`badge ${infoRevision.clase}`}>{automatica ? 'Subido ✓' : infoRevision.texto}</span>
        )}
        {automatica && (
          <div className="text-muted" style={{ fontSize: '0.75rem' }}>No requiere aprobación por ahora</div>
        )}
        {fila.aceptada_en_linea && (
          <div className="text-muted" style={{ fontSize: '0.75rem' }}>
            Aceptó la cláusula en el registro público el{' '}
            {new Date(fila.aceptada_en_linea.aceptado_en).toLocaleDateString('es-CO')}: no requiere el documento firmado
          </div>
        )}
        {revision === 'aprobado' && documento?.aprobado_por && (
          <div className="text-muted" style={{ fontSize: '0.75rem' }}>
            {documento.aprobado_por} · {new Date(documento.aprobado_en).toLocaleDateString('es-CO')}
          </div>
        )}
        {revision === 'rechazado' && documento?.observaciones && (
          <div className="text-danger" style={{ fontSize: '0.75rem' }}>{documento.observaciones}</div>
        )}
        {prestado && (
          <div className="text-muted" style={{ fontSize: '0.75rem' }}>Se revisa en la ficha del propietario</div>
        )}
        {puedeAprobar && documento && !automatica && !prestado && (
          <div className="mt-1 text-nowrap">
            {(revision === 'por_aprobar' || revision === 'rechazado') && (
              <button className="btn btn-sm btn-success py-0 me-1" disabled={revisando} onClick={() => revisar('aprobar')}>
                Aprobar
              </button>
            )}
            {(revision === 'por_aprobar' || revision === 'aprobado') && (
              <button className="btn btn-sm btn-outline-danger py-0 me-1" disabled={revisando} onClick={() => revisar('rechazar')}>
                Rechazar
              </button>
            )}
            {revision === 'aprobado' && (
              <button className="btn btn-sm btn-link py-0" disabled={revisando} onClick={() => revisar('deshacer')}>
                Deshacer
              </button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}
