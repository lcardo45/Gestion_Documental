// ============================================================
// PÁGINA: /admin/usuarios
// Módulo de administración de usuarios internos.
// Admin: todo. Coordinador: crea coordinadores y auxiliares y les agrega
// negocios de los suyos; no quita permisos ni toca a los admin ni a los SST.
// SST: solo dashboard; lo crea un admin y no lleva negocios.
// ============================================================
'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { limpiar, primerError, validarNombre, validarCorreo } from '@/lib/validaciones';

import Cargando from '@/components/Cargando';
import { ETIQUETA_ROL, usaNegociosAsignados } from '@/lib/roles';
import BotonExcel from '@/components/BotonExcel';
import { fechaExcel } from '@/lib/excel';

// Columnas del Excel de usuarios
const COLUMNAS_EXCEL = [
  { titulo: 'Nombre', valor: (u) => u.nombre_completo },
  { titulo: 'Correo', valor: (u) => u.correo },
  { titulo: 'Rol', valor: (u) => ETIQUETA_ROL[u.rol] || u.rol },
  { titulo: 'Activo', valor: (u) => (u.activo === false ? 'No' : 'Sí') },
  { titulo: 'Servicios ADM', valor: (u) => u.servicios_adm || '' },
  { titulo: 'Negocios asignados', valor: (u) => (u.negocios_asignados || []).map((n) => `${n.nombre} (${n.ciudad})`).join(', ') },
  { titulo: 'Bloqueado hasta', valor: (u) => fechaExcel(u.bloqueado_hasta) },
  { titulo: 'Fecha de creación', valor: (u) => fechaExcel(u.creado_en) },
];

export default function PaginaUsuarios() {
  const router = useRouter();
  const [miSesion, setMiSesion] = useState(null);
  const [usuarios, setUsuarios] = useState([]);
  const [negocios, setNegocios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [mostrarInvitar, setMostrarInvitar] = useState(false);
  const [usuarioEditandoNegocios, setUsuarioEditandoNegocios] = useState(null);
  const [enlaceAcceso, setEnlaceAcceso] = useState(null); // { usuario, enlace }
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');

  const cargarDatos = useCallback(async () => {
    try {
      const [respUsers, respNegocios] = await Promise.all([
        fetch('/api/admin/usuarios'),
        fetch('/api/negocios?visibles=1'),
      ]);

      if (respUsers.status === 403) return;

      const dataUsers = await respUsers.json();
      const dataNegocios = await respNegocios.json();

      setUsuarios(dataUsers.usuarios || []);
      setNegocios(dataNegocios.negocios || []);
    } catch (err) {
      console.error('Error al cargar datos:', err);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((sesion) => {
        setMiSesion(sesion);
        if (sesion?.rol === 'auxiliar') {
          router.push('/dashboard');
        } else {
          cargarDatos();
        }
      });
  }, [cargarDatos, router]);

  async function actualizarUsuario(id, cambios) {
    setError('');
    try {
      const resp = await fetch(`/api/admin/usuarios/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cambios),
      });
      const data = await resp.json();
      if (!resp.ok) return setError(data.error || 'Error al actualizar usuario');
      cargarDatos();
    } catch (err) {
      setError(err.message);
    }
  }

  async function enviarEnlaceContrasena(u) {
    if (!confirm(`¿Enviar a ${u.correo} un enlace para definir su contraseña?`)) return;
    setError('');
    try {
      const resp = await fetch(`/api/admin/usuarios/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enviar_enlace_contrasena: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) return setError(data.error || 'No se pudo enviar el enlace.');
      alert(data.mensaje || 'Enlace enviado.');
    } catch (err) {
      setError(err.message);
    }
  }

  // Plan B si el correo no llega: genera el enlace (sin enviar correo)
  // para copiarlo y mandarlo por WhatsApp
  async function generarEnlaceAcceso(u) {
    setError('');
    try {
      const resp = await fetch(`/api/admin/usuarios/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generar_enlace_contrasena: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) return setError(data.error || 'No se pudo generar el enlace.');
      setEnlaceAcceso({ usuario: u, enlace: data.enlace });
    } catch (err) {
      setError(err.message);
    }
  }

  async function eliminarUsuario(id, nombre) {
    if (!confirm(`¿Eliminar a ${nombre}? Esta acción no se puede deshacer.`)) return;
    try {
      const resp = await fetch(`/api/admin/usuarios/${id}`, { method: 'DELETE' });
      const data = await resp.json();
      if (!resp.ok) return setError(data.error);
      cargarDatos();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!miSesion || miSesion.rol === 'auxiliar') return null;

  return (
    <div className="container py-4">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-bold mb-0">Usuarios Internos</h2>
          <p className="text-muted small mb-0">Gestión de accesos, roles y áreas/negocios asignados</p>
        </div>
        <div className="d-flex gap-2">
          <BotonExcel nombre="Usuarios" columnas={COLUMNAS_EXCEL} filas={cargando ? [] : usuarios} />
          <button className="btn btn-primary" onClick={() => setMostrarInvitar(true)}>
            + Crear Usuario
          </button>
        </div>
      </div>

      {error && <div className="alert alert-danger mb-4">{error}</div>}

      {mostrarInvitar && (
        <FormularioInvitar
          negociosDisponibles={negocios}
          miRol={miSesion.rol}
          onCerrar={() => setMostrarInvitar(false)}
          onCreado={(correo) => {
            setMostrarInvitar(false);
            setAviso(`Invitación enviada a ${correo}. Si no le llega el correo, usa “🔗 Copiar enlace” en su fila y envíaselo por WhatsApp.`);
            cargarDatos();
          }}
        />
      )}

      {aviso && (
        <div className="alert alert-success alert-dismissible">
          {aviso}
          <button type="button" className="btn-close" aria-label="Cerrar" onClick={() => setAviso('')} />
        </div>
      )}

      {enlaceAcceso && (
        <ModalEnlaceAcceso
          usuario={enlaceAcceso.usuario}
          enlace={enlaceAcceso.enlace}
          onCerrar={() => setEnlaceAcceso(null)}
        />
      )}

      {/* MODAL DE EDICIÓN DE NEGOCIOS PARA AUXILIAR */}
      {usuarioEditandoNegocios && (
        <ModalEditarNegociosAuxiliar
          usuario={usuarioEditandoNegocios}
          negociosDisponibles={negocios}
          onCerrar={() => setUsuarioEditandoNegocios(null)}
          soloAgregar={miSesion.rol !== 'admin'}
          onGuardar={async (negociosIds) => {
            await actualizarUsuario(usuarioEditandoNegocios.id, {
              negocios_ids: negociosIds,
            });
            setUsuarioEditandoNegocios(null);
          }}
        />
      )}

      {cargando ? (
        <Cargando texto="Cargando usuarios..." />
      ) : (
        <div className="card border-0 shadow-sm">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>Nombre</th>
                  <th>Correo</th>
                  <th>Rol</th>
                  <th>Asignación (Área / Negocios)</th>
                  <th>Estado</th>
                  <th className="text-end">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map((u) => {
                  const bloqueado = u.bloqueado_hasta && new Date(u.bloqueado_hasta) > new Date();
                  const esMiPropiaCuenta = u.id === miSesion.id;
                  const soyAdmin = miSesion.rol === 'admin';
                  // El coordinador no modifica administradores ni su propia cuenta
                  const puedoGestionar = soyAdmin || (!['admin', 'sst'].includes(u.rol) && !esMiPropiaCuenta);
                  return (
                    <tr key={u.id}>
                      <td className="fw-semibold">
                        {u.nombre_completo}{' '}
                        {esMiPropiaCuenta && <span className="badge bg-light text-dark border ms-1">Tú</span>}
                      </td>
                      <td>{u.correo}</td>
                      <td>
                        {soyAdmin && !esMiPropiaCuenta ? (
                          <select
                            className="form-select form-select-sm fw-bold"
                            style={{ width: 140 }}
                            value={u.rol}
                            onChange={(e) => {
                              const nuevoRol = e.target.value;
                              actualizarUsuario(u.id, {
                                rol: nuevoRol,
                                negocios_ids: !usaNegociosAsignados(nuevoRol) ? [] : (u.negocios_asignados?.map((n) => n.id) || []),
                              });
                            }}
                          >
                            {Object.entries(ETIQUETA_ROL).map(([valor, texto]) => (
                              <option key={valor} value={valor}>{texto}</option>
                            ))}
                          </select>
                        ) : (
                          <span className="fw-semibold">{ETIQUETA_ROL[u.rol] || u.rol}</span>
                        )}
                      </td>
                      <td>
                        {/* ROLES Y SUS CONTROLES INTERACTIVOS DE ASIGNACIÓN */}
                        {u.rol === 'admin' && (
                          <div className="d-flex align-items-center gap-2 flex-wrap">
                            <span className="text-muted small">Acceso Global</span>
                            {miSesion.rol === 'admin' && (
                              <select
                                className="form-select form-select-sm"
                                style={{ width: 210 }}
                                value={u.servicios_adm || ''}
                                title="Servicios ADM recibe las solicitudes de InfoLAFT"
                                onChange={(e) => actualizarUsuario(u.id, { servicios_adm: e.target.value || null })}
                              >
                                <option value="">No es de Servicios ADM</option>
                                <option value="principal">Servicios ADM · principal</option>
                                <option value="respaldo">Servicios ADM · respaldo</option>
                              </select>
                            )}
                          </div>
                        )}

                        {u.rol === 'sst' && (
                          <span className="text-muted small">Solo dashboard · todas las operaciones</span>
                        )}

                        {['coordinador', 'auxiliar'].includes(u.rol) && (
                          <div className="d-flex align-items-center gap-2 flex-wrap">
                            <div className="d-flex flex-wrap gap-1">
                              {u.negocios_asignados && u.negocios_asignados.length > 0 ? (
                                u.negocios_asignados.map((n) => (
                                  <span key={n.id} className="badge bg-secondary">
                                    {n.nombre}
                                  </span>
                                ))
                              ) : (
                                <span className="badge bg-warning text-dark">Sin negocios</span>
                              )}
                            </div>
                            {puedoGestionar && (
                              <button
                                className="btn btn-sm btn-outline-primary py-0 px-2 small"
                                title={soyAdmin ? 'Asignar o quitar negocios' : 'Agregar negocios (de los tuyos)'}
                                onClick={() => setUsuarioEditandoNegocios(u)}
                              >
                                ⚙ Asignar
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        {!u.activo && <span className="badge bg-secondary me-1">Inactivo</span>}
                        {bloqueado && <span className="badge bg-danger me-1">Bloqueado</span>}
                        {u.activo && !bloqueado && <span className="badge bg-success">Activo</span>}
                      </td>
                      <td className="text-end">
                        {bloqueado && puedoGestionar && (
                          <button
                            className="btn btn-sm btn-outline-warning me-2"
                            onClick={() => actualizarUsuario(u.id, { desbloquear: true })}
                          >
                            Desbloquear
                          </button>
                        )}
                        {u.activo && puedoGestionar && (
                          <button
                            className="btn btn-sm btn-outline-primary me-2"
                            title="Le llega un correo para elegir su contraseña (invitación vencida u olvido)"
                            onClick={() => enviarEnlaceContrasena(u)}
                          >
                            ✉ Enlace de contraseña
                          </button>
                        )}
                        {u.activo && soyAdmin && (
                          <button
                            className="btn btn-sm btn-outline-success me-2"
                            title="Si el correo no llega: genera el enlace para enviarlo por WhatsApp"
                            onClick={() => generarEnlaceAcceso(u)}
                          >
                            🔗 Copiar enlace
                          </button>
                        )}
                        {soyAdmin && !esMiPropiaCuenta && (
                          <button
                            className="btn btn-sm btn-outline-secondary me-2"
                            onClick={() => actualizarUsuario(u.id, { activo: !u.activo })}
                          >
                            {u.activo ? 'Desactivar' : 'Activar'}
                          </button>
                        )}
                        {soyAdmin && !esMiPropiaCuenta && (
                          <button
                            className="btn btn-sm btn-outline-danger"
                            onClick={() => eliminarUsuario(u.id, u.nombre_completo)}
                          >
                            Eliminar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// COMPONENTE: Modal para asignar múltiples Negocios a Auxiliar
// ============================================================
// Ventana con el enlace de acceso: copiar o abrir WhatsApp con el mensaje listo
function ModalEnlaceAcceso({ usuario, enlace, onCerrar }) {
  const [copiado, setCopiado] = useState(false);
  const mensaje = `Hola ${usuario.nombre_completo}, este es tu enlace para definir la contraseña de Encargo a Terceros (es de un solo uso): ${enlace}`;

  async function copiar() {
    try {
      await navigator.clipboard.writeText(enlace);
    } catch {
      // Sin permiso de portapapeles: se selecciona el texto para copiarlo a mano
      document.getElementById('enlace-acceso')?.select();
      document.execCommand?.('copy');
    }
    setCopiado(true);
  }

  return (
    <div className="modal d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} onClick={onCerrar}>
      <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title">Enlace de acceso</h5>
            <button type="button" className="btn-close" aria-label="Cerrar" onClick={onCerrar} />
          </div>
          <div className="modal-body">
            <p className="small mb-2">
              Para <strong>{usuario.nombre_completo}</strong> ({usuario.correo}). Con este enlace define su
              contraseña y luego entra con su correo.
            </p>
            <input id="enlace-acceso" className="form-control form-control-sm mb-2" readOnly value={enlace} onFocus={(e) => e.target.select()} />
            <div className="alert alert-warning small py-2 mb-0">
              Es de <strong>un solo uso</strong> y vence en poco tiempo (por defecto 1 hora). Envíalo solo a esa persona.
              Si vence, genera uno nuevo.
            </div>
          </div>
          <div className="modal-footer">
            <a
              className="btn btn-success"
              href={`https://wa.me/?text=${encodeURIComponent(mensaje)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Enviar por WhatsApp
            </a>
            <button type="button" className="btn btn-primary" onClick={copiar}>
              {copiado ? '✓ Copiado' : 'Copiar enlace'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ModalEditarNegociosAuxiliar({ usuario, negociosDisponibles, soloAgregar, onCerrar, onGuardar }) {
  const idsIniciales = usuario.negocios_asignados ? usuario.negocios_asignados.map((n) => n.id) : [];
  const [seleccionados, setSeleccionados] = useState(idsIniciales);
  const [guardando, setGuardando] = useState(false);

  return (
    <div className="modal d-block bg-dark bg-opacity-50" tabIndex="-1">
      <div className="modal-dialog modal-dialog-centered">
        <div className="modal-content shadow">
          <div className="modal-header">
            <h5 className="modal-title fw-bold">
              Asignar Negocios - <span className="text-primary">{usuario.nombre_completo}</span>
            </h5>
            <button type="button" className="btn-close" onClick={onCerrar}></button>
          </div>
          <div className="modal-body">
            <p className="text-muted small">
              Marca los negocios/operaciones sobre los cuales {usuario.rol === 'coordinador' ? 'este coordinador' : 'este auxiliar'} tendrá permisos de consulta y gestión.
              {soloAgregar && ' Puedes agregar negocios de los tuyos; para quitar, pídeselo a un administrador.'}
            </p>
            <div className="border rounded p-3 bg-light" style={{ maxHeight: 220, overflowY: 'auto' }}>
              {negociosDisponibles.length === 0 ? (
                <p className="text-muted small mb-0">No hay negocios registrados.</p>
              ) : (
                negociosDisponibles.map((negocio) => {
                  const checked = seleccionados.includes(negocio.id);
                  const fijo = soloAgregar && idsIniciales.includes(negocio.id);
                  return (
                    <div key={negocio.id} className="form-check mb-2">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id={`modal-negocio-${negocio.id}`}
                        checked={checked}
                        disabled={fijo}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSeleccionados([...seleccionados, negocio.id]);
                          } else {
                            setSeleccionados(seleccionados.filter((id) => id !== negocio.id));
                          }
                        }}
                      />
                      <label className="form-check-label small" htmlFor={`modal-negocio-${negocio.id}`}>
                        <strong>{negocio.nombre}</strong> ({negocio.ciudad}) —{' '}
                        <span className="badge bg-secondary">{negocio.area || 'Sin Área'}</span>
                      </label>
                    </div>
                  );
                })
              )}
            </div>
          </div>
          <div className="modal-footer">
            <button className="btn btn-secondary btn-sm" onClick={onCerrar}>
              Cancelar
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={guardando}
              onClick={async () => {
                setGuardando(true);
                // El coordinador no ve todos los negocios: se conservan los que
                // ya tenía asignados aunque no estén en su lista
                await onGuardar([...new Set([...(soloAgregar ? idsIniciales : []), ...seleccionados])]);
                setGuardando(false);
              }}
            >
              {guardando ? 'Guardando...' : 'Guardar Asignaciones'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// COMPONENTE: Formulario para Invitar / Crear Usuario Nuevo
// ============================================================
function FormularioInvitar({ negociosDisponibles, miRol, onCerrar, onCreado }) {
  const [datos, setDatos] = useState({
    correo: '',
    nombre_completo: '',
    rol: 'auxiliar',
  });
  const [negociosSeleccionados, setNegociosSeleccionados] = useState([]);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');

  async function invitar() {
    const errorValidacion = primerError(
      validarCorreo(datos.correo, { obligatorio: true }),
      validarNombre(datos.nombre_completo)
    );
    if (errorValidacion) return setError(errorValidacion);

    if (usaNegociosAsignados(datos.rol) && negociosSeleccionados.length === 0) {
      return setError('Debes seleccionar al menos un negocio u operación.');
    }

    setEnviando(true);
    setError('');

    try {
      const resp = await fetch('/api/admin/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...datos,
          negocios_ids: usaNegociosAsignados(datos.rol) ? negociosSeleccionados : [],
        }),
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Error al crear usuario.');

      onCreado(datos.correo.trim().toLowerCase());
    } catch (err) {
      setError(err.message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="card p-4 mb-4 border-primary shadow-sm">
      <h5 className="fw-bold mb-3">Crear / Invitar usuario nuevo</h5>
      <div className="row g-3">
        <div className="col-md-4">
          <label className="form-label small fw-bold">Correo Electrónico *</label>
          <input
            className="form-control"
            placeholder="correo@ejemplo.com"
            value={datos.correo}
            type="email"
            onChange={(e) => setDatos({ ...datos, correo: limpiar.correo(e.target.value) })}
          />
        </div>

        <div className="col-md-4">
          <label className="form-label small fw-bold">Nombre Completo *</label>
          <input
            className="form-control"
            placeholder="Ej: Juan Pérez"
            value={datos.nombre_completo}
            onChange={(e) => setDatos({ ...datos, nombre_completo: limpiar.nombre(e.target.value) })}
          />
        </div>

        <div className="col-md-4">
          <label className="form-label small fw-bold">Rol *</label>
          <select
            className="form-select"
            value={datos.rol}
            onChange={(e) => setDatos({ ...datos, rol: e.target.value })}
          >
            <option value="auxiliar">Auxiliar</option>
            <option value="coordinador">Coordinador</option>
            {miRol === 'admin' && <option value="sst">SST (solo dashboard)</option>}
            {miRol === 'admin' && <option value="admin">Administrador Global</option>}
          </select>
          {datos.rol === 'sst' && (
            <div className="form-text">Solo ve el dashboard de todas las operaciones y puede abrir los documentos.</div>
          )}
        </div>

        {usaNegociosAsignados(datos.rol) && (
          <div className="col-12">
            <label className="form-label small fw-bold">
              Asignar Negocios / Operaciones (Selección múltiple):
            </label>
            <div className="border rounded p-3 bg-light" style={{ maxHeight: 180, overflowY: 'auto' }}>
              {negociosDisponibles.length === 0 ? (
                <p className="text-muted small mb-0">No hay negocios registrados en el catálogo.</p>
              ) : (
                negociosDisponibles.map((negocio) => {
                  const checked = negociosSeleccionados.includes(negocio.id);
                  return (
                    <div key={negocio.id} className="form-check mb-2">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id={`negocio-${negocio.id}`}
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setNegociosSeleccionados([...negociosSeleccionados, negocio.id]);
                          } else {
                            setNegociosSeleccionados(
                              negociosSeleccionados.filter((id) => id !== negocio.id)
                            );
                          }
                        }}
                      />
                      <label className="form-check-label small" htmlFor={`negocio-${negocio.id}`}>
                        <strong>{negocio.nombre}</strong> ({negocio.ciudad}) —{' '}
                        <span className="badge bg-secondary">{negocio.area || 'Sin Área'}</span>
                      </label>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 mt-3 mb-0 small">{error}</div>}

      <div className="d-flex gap-2 mt-4">
        <button className="btn btn-primary px-4" onClick={invitar} disabled={enviando}>
          {enviando ? 'Guardando...' : 'Crear Usuario'}
        </button>
        <button className="btn btn-outline-secondary" onClick={onCerrar}>
          Cancelar
        </button>
      </div>
    </div>
  );
}