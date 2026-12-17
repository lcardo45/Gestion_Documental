// ============================================================
// PÁGINA: /registro
// Registro inicial (público) en 4 pasos:
//   1. Autorización de tratamiento de datos (Ley 1581): el texto es el de
//      la plantilla que se firma (/api/publico/clausula-datos) y se debe
//      aceptar para seguir; el servidor guarda la prueba (consentimientos).
//      Propietario (+ ¿el conductor es el mismo propietario?, ¿tiene
//      auxiliar?), con la fecha de expedición de la cédula de cada persona.
//      Del auxiliar solo lo básico: cédula, nombre y teléfono.
//   2. Vehículo
//   3. Documentos mínimos:
//        Propietario: Cédula. NO sube la autorización firmada: la
//                     cláusula aceptada en el paso 1 la cumple (ver
//                     esAutorizacionDatos en lib/documentos.js). Si lo
//                     inscribe el personal interno, sí se pide firmada.
//        Vehículo:    Matrícula (Licencia de tránsito)
//        Conductor:   Cédula + Licencia de conducción + Autorización de
//                     datos firmada (si no es el mismo propietario)
//        (si el conductor es el propietario, solo se pide la licencia)
//      Los de doble cara (cédula, licencias) se pueden subir por caras:
//      frente y reverso se unen en un solo PDF.
//   4. Confirmación. Al final, con las autorizaciones ya cargadas, se
//      consulta Validiti (/api/publico/iniciar-validacion).
// El resto de documentos se solicitan después, en Control de
// operaciones, cuando el registro pasa la verificación de antecedentes.
// Si la placa ya existe se avisa desde el paso 2 y NO se crea de nuevo
// (al personal interno se le lleva al módulo de Vehículos).
// ============================================================
'use client';

import { useState, useEffect, useMemo } from 'react';
import SelectorCiudad from '@/components/SelectorCiudad';
import { AMBIENTES } from '@/lib/ambientes';
import { subirDocumento, usarPaseCarga } from '@/lib/subirDocumento';
import {
  limpiar, LONGITUD, primerError, validarCedula, validarTelefono, validarNombre,
  validarCiudad, validarCorreo, validarPlaca, validarFechaExpedicion,
} from '@/lib/validaciones';
import OpcionesTipoVehiculo from '@/components/OpcionesTipoVehiculo';
import SelectorDobleCara from '@/components/SelectorDobleCara';
import { TIPOS_VEHICULO } from '@/lib/vehiculos';

const TIPOS_SERVICIO = ['Carga', 'Pasajeros', 'Mixto'];
const PERSONA_VACIA = {
  nombre_completo: '',
  numero_documento: '',
  fecha_expedicion_documento: '',
  telefono: '',
  correo: '',
  ciudad_residencia: '',
};
const URL_PLANTILLA_AUTORIZACION = '/api/plantillas/autorizacion-datos';
const AUXILIAR_VACIO = { nombre_completo: '', numero_documento: '', telefono: '' };

function normalizar(t) {
  return (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Ubica en el catálogo los 4 tipos de documento del registro inicial
function buscarTipo(tipos, aplicaA, contiene, excluye) {
  return tipos.find(
    (t) => t.aplica_a === aplicaA && normalizar(t.nombre).includes(contiene) && !(excluye && normalizar(t.nombre).includes(excluye))
  );
}

export default function PaginaRegistro() {
  const [paso, setPaso] = useState(1);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const [exito, setExito] = useState(null);
  const [placaRepetida, setPlacaRepetida] = useState(null); // { url? } si la placa ya existe

  const [propietario, setPropietario] = useState(PERSONA_VACIA);
  const [conductorEsPropietario, setConductorEsPropietario] = useState(true);
  const [conductor, setConductor] = useState(PERSONA_VACIA);
  const [tieneAuxiliar, setTieneAuxiliar] = useState(false);
  const [auxiliar, setAuxiliar] = useState(AUXILIAR_VACIO);
  // El auxiliar puede ser el mismo propietario (solo si otra persona maneja)
  const [auxiliarEsPropietarioMarcado, setAuxiliarEsPropietario] = useState(false);
  const auxiliarEsPropietario = tieneAuxiliar && !conductorEsPropietario && auxiliarEsPropietarioMarcado;
  // Autorización de tratamiento de datos (texto = el de la plantilla)
  const [clausula, setClausula] = useState(null); // { texto, version }
  const [errorClausula, setErrorClausula] = useState('');
  const [aceptaClausula, setAceptaClausula] = useState(false);
  const [declaraTerceros, setDeclaraTerceros] = useState(false);

  const [vehiculo, setVehiculo] = useState({
    placa: '',
    tipo_vehiculo: TIPOS_VEHICULO[0],
    tipo_servicio: TIPOS_SERVICIO[0],
    ambiente: '',
    marca: '',
    modelo: '',
    kilometraje_actual: '',
  });

  const [tiposDoc, setTiposDoc] = useState([]);
  const [errorCatalogo, setErrorCatalogo] = useState('');
  // { [clave]: File } con clave = cedula_propietario | matricula | cedula_conductor | licencia_conduccion
  const [archivos, setArchivos] = useState({});

  useEffect(() => {
    fetch('/api/tipos-documento')
      .then((r) => r.json())
      .then((data) => setTiposDoc(data.tipos || []))
      .catch(() => setErrorCatalogo('No se pudo cargar el catálogo de documentos. Recarga la página.'));
    fetch('/api/publico/clausula-datos', { cache: 'no-store' })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo cargar la autorización de datos.');
        setClausula(data);
      })
      .catch((e) => setErrorClausula(e.message));
  }, []);

  // ¿Se inscriben personas distintas al propietario? (deben conocer la autorización)
  const auxiliarEsTercero = tieneAuxiliar && !auxiliarEsPropietario;
  const conTerceros = !conductorEsPropietario || auxiliarEsTercero;
  const datosAuxiliar = auxiliarEsPropietario
    ? { nombre_completo: propietario.nombre_completo, numero_documento: propietario.numero_documento, telefono: propietario.telefono }
    : auxiliar;

  // Los documentos que se piden en este registro
  const documentosRequeridos = useMemo(() => {
    // El propietario NO sube su autorización firmada: la cláusula que acepta
    // en el paso 1 es la prueba (consentimientos) y cumple ese documento.
    const lista = [];
    lista.push(
      { clave: 'cedula_propietario', seccion: 'Propietario', titulo: 'Cédula del propietario', tipo: buscarTipo(tiposDoc, 'propietario', 'cedula', 'tercero') },
      { clave: 'matricula', seccion: 'Vehículo', titulo: 'Matrícula (Licencia de tránsito)', tipo: buscarTipo(tiposDoc, 'vehiculo', 'licencia de transito') },
    );
    if (!conductorEsPropietario) {
      lista.push({ clave: 'cedula_conductor', seccion: 'Conductor', titulo: 'Cédula del conductor', tipo: buscarTipo(tiposDoc, 'conductor', 'cedula') });
      // Otra persona: firma su propia autorización (misma plantilla)
      lista.push({
        clave: 'autorizacion_conductor',
        seccion: 'Conductor',
        titulo: 'Autorización de tratamiento de datos firmada por el conductor',
        tipo: buscarTipo(tiposDoc, 'conductor', 'autorizacion tratamiento'),
        plantilla: URL_PLANTILLA_AUTORIZACION,
      });
    }
    lista.push({ clave: 'licencia_conduccion', seccion: 'Conductor', titulo: 'Licencia de conducción', tipo: buscarTipo(tiposDoc, 'conductor', 'licencia de conduccion') });
    return lista;
  }, [tiposDoc, conductorEsPropietario]);

  const datosConductor = conductorEsPropietario ? propietario : conductor;

  function validarPersona(p, quien) {
    return primerError(
      validarNombre(p.nombre_completo, `El nombre del ${quien}`),
      validarCedula(p.numero_documento, `La cédula del ${quien}`),
      validarFechaExpedicion(p.fecha_expedicion_documento, `La fecha de expedición de la cédula del ${quien}`),
      validarTelefono(p.telefono, `El teléfono del ${quien}`),
      validarCorreo(p.correo),
      validarCiudad(p.ciudad_residencia, `La ciudad de residencia del ${quien}`)
    );
  }

  // ¿La placa ya está registrada? (se revisa al salir del campo y antes de avanzar)
  async function revisarPlaca(placa) {
    if (validarPlaca(placa)) return null;
    try {
      const resp = await fetch(`/api/vehiculos/existe?placa=${encodeURIComponent(placa)}`, { cache: 'no-store' });
      const data = await resp.json();
      const repetida = data.existe ? data : null;
      setPlacaRepetida(repetida);
      return repetida;
    } catch {
      return null; // si la consulta falla, el servidor igual frena la placa repetida al guardar
    }
  }

  function validarAuxiliar(a) {
    const e = primerError(
      validarNombre(a.nombre_completo, 'El nombre del auxiliar'),
      validarCedula(a.numero_documento, 'La cédula del auxiliar'),
      validarTelefono(a.telefono, 'El teléfono del auxiliar')
    );
    if (e) return e;
    if (!conductorEsPropietario && a.numero_documento === conductor.numero_documento) {
      return 'El auxiliar debe ser una persona distinta al conductor.';
    }
    if (a.numero_documento === propietario.numero_documento) {
      return conductorEsPropietario
        ? 'El propietario ya es el conductor: el auxiliar debe ser otra persona.'
        : 'Esa es la cédula del propietario: si el auxiliar es el propietario, marca "El auxiliar es el mismo propietario".';
    }
    return '';
  }

  async function siguientePaso() {
    setError('');
    if (paso === 1) {
      if (!clausula) return setError(errorClausula || 'Espera a que cargue la autorización de datos.');
      if (!aceptaClausula) return setError('Debes leer y aceptar la autorización de tratamiento de datos personales para continuar.');
      const e =
        validarPersona(propietario, 'propietario') ||
        (!conductorEsPropietario && validarPersona(conductor, 'conductor')) ||
        (auxiliarEsTercero && validarAuxiliar(auxiliar));
      if (e) return setError(e);
    }
    if (paso === 2) {
      const e = validarPlaca(vehiculo.placa) || (!vehiculo.ambiente && 'Selecciona el ambiente del vehículo.');
      if (e) return setError(e);
      if (await revisarPlaca(vehiculo.placa)) return;
    }
    if (paso === 3) {
      const faltantes = documentosRequeridos.filter((d) => !archivos[d.clave]);
      if (faltantes.length > 0) {
        return setError(`Falta adjuntar: ${faltantes.map((d) => d.titulo).join(', ')}.`);
      }
      const sinCatalogo = documentosRequeridos.filter((d) => !d.tipo);
      if (sinCatalogo.length > 0) {
        return setError(`No se encontró en el catálogo: ${sinCatalogo.map((d) => d.titulo).join(', ')}. Avisa al administrador.`);
      }
    }
    setPaso((p) => Math.min(p + 1, 4));
  }

  function pasoAnterior() {
    setError('');
    setPaso((p) => Math.max(p - 1, 1));
  }

  async function postJson(url, cuerpo, mensajeError) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || mensajeError);
    return data;
  }

  // El archivo va directo a Storage (sin el límite de 4,5 MB de Vercel)
  async function subirArchivoRegistro(file, tipoId, campoEntidad, entidadId) {
    await subirDocumento(file, { tipo_documento_id: tipoId, [campoEntidad]: entidadId });
  }

  async function enviarRegistroCompleto() {
    setError('');
    if (conTerceros && !declaraTerceros) {
      return setError('Confirma que el conductor y/o el auxiliar conocen y aceptan la autorización de datos.');
    }
    setEnviando(true);

    try {
      // Antes de crear propietario y conductor, confirmamos que la placa siga libre
      if (await revisarPlaca(vehiculo.placa)) {
        setPaso(2);
        return;
      }

      // 1. Propietario
      const { propietario: prop } = await postJson(
        '/api/propietarios',
        {
          nombre_completo: propietario.nombre_completo.trim(),
          numero_documento: propietario.numero_documento.trim(),
          fecha_expedicion_documento: propietario.fecha_expedicion_documento,
          contacto: propietario.telefono.trim(),
          correo: propietario.correo.trim(),
          ciudad_residencia: propietario.ciudad_residencia.trim(),
          // Prueba de la autorización: el servidor la guarda ANTES de crear al propietario
          consentimiento: {
            acepta: aceptaClausula,
            version: clausula?.version,
            con_terceros: conTerceros,
            declara_terceros: conTerceros ? declaraTerceros : false,
          },
        },
        'Error registrando el propietario'
      );

      // 2. Conductor (si es el mismo propietario, con los mismos datos)
      const { conductor: cond } = await postJson(
        '/api/conductores',
        {
          nombre_completo: datosConductor.nombre_completo.trim(),
          numero_documento: datosConductor.numero_documento.trim(),
          fecha_expedicion_documento: datosConductor.fecha_expedicion_documento,
          telefono: datosConductor.telefono.trim(),
          correo: datosConductor.correo.trim(),
          ciudad: datosConductor.ciudad_residencia.trim(),
          propietario_documento: propietario.numero_documento.trim(),
        },
        'Error registrando el conductor'
      );

      // 2b. Auxiliar (opcional): solo cédula, nombre y teléfono
      let aux = null;
      if (tieneAuxiliar) {
        ({ conductor: aux } = await postJson(
          '/api/conductores',
          {
            tipo: 'auxiliar',
            nombre_completo: datosAuxiliar.nombre_completo.trim(),
            numero_documento: datosAuxiliar.numero_documento.trim(),
            telefono: datosAuxiliar.telefono.trim(),
            propietario_documento: propietario.numero_documento.trim(),
          },
          'Error registrando el auxiliar'
        ));
      }

      // 3. Vehículo
      const { vehiculo: veh, pase_carga: paseCarga } = await postJson(
        '/api/vehiculos',
        {
          ...vehiculo,
          placa: vehiculo.placa.trim(),
          kilometraje_actual: Number(vehiculo.kilometraje_actual) || 0,
          conductor_id: cond.id,
          propietario_id: prop.id,
          auxiliar_id: aux?.id || null,
        },
        'Error registrando el vehículo'
      );

      // 4. Documentos (con el pase que autoriza subirlos sin sesión)
      usarPaseCarga(paseCarga);
      const porClave = Object.fromEntries(documentosRequeridos.map((d) => [d.clave, d]));
      const subidas = [
        { clave: 'cedula_propietario', campo: 'propietario_id', id: prop.id },
        { clave: 'matricula', campo: 'vehiculo_id', id: veh.id },
        { clave: 'licencia_conduccion', campo: 'conductor_id', id: cond.id },
      ];
      if (conductorEsPropietario) {
        // Misma persona: la cédula del propietario también queda como la del conductor,
        // así su hoja de vida no aparece con la cédula pendiente.
        const tipoCedulaConductor = buscarTipo(tiposDoc, 'conductor', 'cedula');
        if (tipoCedulaConductor) {
          subidas.push({ clave: 'cedula_propietario', tipoId: tipoCedulaConductor.id, campo: 'conductor_id', id: cond.id, titulo: 'Cédula del conductor' });
        }
      } else {
        subidas.push({ clave: 'cedula_conductor', campo: 'conductor_id', id: cond.id });
        subidas.push({ clave: 'autorizacion_conductor', campo: 'conductor_id', id: cond.id });
      }

      const resultados = await Promise.allSettled(
        subidas.map((s) => subirArchivoRegistro(archivos[s.clave], s.tipoId || porClave[s.clave].tipo.id, s.campo, s.id))
      );
      const fallidos = subidas
        .filter((_, i) => resultados[i].status === 'rejected')
        .map((s) => s.titulo || porClave[s.clave].titulo);

      // 5. Con las autorizaciones ya cargadas, se consultan los antecedentes
      //    (si algo falla aquí, el registro igual queda y la operación lo lanza)
      try {
        await fetch('/api/publico/iniciar-validacion', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vehiculo_id: veh.id, pase_carga: paseCarga }),
        });
      } catch {
        /* no bloquea el registro */
      }

      setExito({ placa: veh.placa, fallidos });
    } catch (err) {
      setError(err.message);
    } finally {
      setEnviando(false);
    }
  }

  if (exito) {
    return (
      <div className="container py-5 text-center">
        <div className="card shadow-sm mx-auto p-4" style={{ maxWidth: 520 }}>
          <div className="text-success display-4 mb-2">✓</div>
          <h3 className="fw-bold mb-3">¡Registro recibido!</h3>
          <p className="text-muted">
            El vehículo <strong>{exito.placa}</strong> quedó registrado. Ahora pasa a verificación de
            antecedentes; si todo está en orden te contactaremos para solicitar el resto de documentos.
          </p>
          {exito.fallidos.length > 0 && (
            <div className="alert alert-warning text-start small">
              No se pudieron subir: <strong>{exito.fallidos.join(', ')}</strong>. Puedes cargarlos más tarde
              desde “Actualizar documentos”.
            </div>
          )}
          <a href="/actualizar-documentos" className="btn btn-primary mt-2">
            Consultar estado de mis documentos
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="container py-5" style={{ maxWidth: 720 }}>
      <h2 className="fw-bold mb-1">Registro de Vehículo</h2>
      <p className="text-muted mb-3">Paso {paso} de 4</p>

      <div className="progress mb-4" style={{ height: 8 }}>
        <div className="progress-bar bg-primary" style={{ width: `${(paso / 4) * 100}%` }} />
      </div>

      <div className="card shadow-sm border-0">
        <div className="card-body p-4">
          {/* PASO 1: PROPIETARIO Y CONDUCTOR */}
          {paso === 1 && (
            <>
              <ClausulaDatos
                clausula={clausula}
                error={errorClausula}
                acepta={aceptaClausula}
                onAceptar={setAceptaClausula}
              />

              <h5 className="fw-bold mb-3">1. Datos del Propietario</h5>
              <CamposPersona datos={propietario} onCambiar={setPropietario} prefijo="propietario" />

              <div className="mt-4 p-3 bg-light rounded border">
                <div className="fw-semibold mb-2">¿El conductor es el mismo propietario?</div>
                <div className="d-flex gap-4">
                  <div className="form-check">
                    <input
                      className="form-check-input"
                      type="radio"
                      name="conductorEsPropietario"
                      id="conductorSi"
                      checked={conductorEsPropietario}
                      onChange={() => setConductorEsPropietario(true)}
                    />
                    <label className="form-check-label" htmlFor="conductorSi">Sí</label>
                  </div>
                  <div className="form-check">
                    <input
                      className="form-check-input"
                      type="radio"
                      name="conductorEsPropietario"
                      id="conductorNo"
                      checked={!conductorEsPropietario}
                      onChange={() => setConductorEsPropietario(false)}
                    />
                    <label className="form-check-label" htmlFor="conductorNo">No</label>
                  </div>
                </div>
                {conductorEsPropietario && (
                  <div className="small text-muted mt-2">Se usarán los mismos datos del propietario para el conductor.</div>
                )}
              </div>

              {!conductorEsPropietario && (
                <div className="mt-4 pt-3 border-top">
                  <h5 className="fw-bold mb-3 text-secondary">Datos del Conductor</h5>
                  <CamposPersona datos={conductor} onCambiar={setConductor} prefijo="conductor" />
                </div>
              )}

              <div className="mt-4 p-3 bg-light rounded border">
                <div className="fw-semibold mb-2">¿El vehículo tiene auxiliar (ayudante)?</div>
                <div className="d-flex gap-4">
                  <div className="form-check">
                    <input className="form-check-input" type="radio" name="tieneAuxiliar" id="auxiliarSi" checked={tieneAuxiliar} onChange={() => setTieneAuxiliar(true)} />
                    <label className="form-check-label" htmlFor="auxiliarSi">Sí</label>
                  </div>
                  <div className="form-check">
                    <input className="form-check-input" type="radio" name="tieneAuxiliar" id="auxiliarNo" checked={!tieneAuxiliar} onChange={() => setTieneAuxiliar(false)} />
                    <label className="form-check-label" htmlFor="auxiliarNo">No</label>
                  </div>
                </div>
              </div>

              {tieneAuxiliar && !conductorEsPropietario && (
                <div className="form-check mt-3">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="auxiliarEsPropietario"
                    checked={auxiliarEsPropietarioMarcado}
                    onChange={(e) => setAuxiliarEsPropietario(e.target.checked)}
                  />
                  <label className="form-check-label" htmlFor="auxiliarEsPropietario">
                    El auxiliar es el mismo propietario
                  </label>
                </div>
              )}

              {auxiliarEsTercero && (
                <div className="mt-4 pt-3 border-top">
                  <h5 className="fw-bold mb-3 text-secondary">Datos del Auxiliar</h5>
                  <CamposAuxiliar datos={auxiliar} onCambiar={setAuxiliar} />
                </div>
              )}
            </>
          )}

          {/* PASO 2: DATOS DEL VEHÍCULO */}
          {paso === 2 && (
            <>
              <h5 className="fw-bold mb-3">2. Datos del Vehículo</h5>
              <div className="row g-3">
                <div className="col-md-6">
                  <label className="form-label">Placa del Vehículo *</label>
                  <input
                    className="form-control text-uppercase"
                    placeholder="Ej: AAA111"
                    value={vehiculo.placa}
                    maxLength={6}
                    onChange={(e) => {
                      setPlacaRepetida(null);
                      setVehiculo({ ...vehiculo, placa: limpiar.placa(e.target.value) });
                    }}
                    onBlur={() => revisarPlaca(vehiculo.placa)}
                  />
                </div>
                {placaRepetida && (
                  <div className="col-12">
                    <div className="alert alert-warning mb-0">
                      <strong>La placa {vehiculo.placa.toUpperCase()} ya está registrada.</strong> No se puede crear dos veces.{' '}
                      {placaRepetida.url ? (
                        <>
                          Actualiza sus datos en el módulo de Vehículos:{' '}
                          <a href={placaRepetida.url} className="alert-link">ir a la placa {vehiculo.placa.toUpperCase()}</a>.
                        </>
                      ) : (
                        <>
                          Si necesitas actualizar sus documentos, usa{' '}
                          <a href="/actualizar-documentos" className="alert-link">Actualizar documentos</a> o comunícate con la operación.
                        </>
                      )}
                    </div>
                  </div>
                )}
                <div className="col-md-6">
                  <label className="form-label">Tipo de Vehículo</label>
                  <select
                    className="form-select"
                    value={vehiculo.tipo_vehiculo}
                    onChange={(e) => setVehiculo({ ...vehiculo, tipo_vehiculo: e.target.value })}
                  >
                    <OpcionesTipoVehiculo />
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="form-label">Tipo de Servicio</label>
                  <select
                    className="form-select"
                    value={vehiculo.tipo_servicio}
                    onChange={(e) => setVehiculo({ ...vehiculo, tipo_servicio: e.target.value })}
                  >
                    {TIPOS_SERVICIO.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="form-label" htmlFor="reg-ambiente">Ambiente *</label>
                  <select
                    id="reg-ambiente"
                    className="form-select"
                    value={vehiculo.ambiente}
                    onChange={(e) => setVehiculo({ ...vehiculo, ambiente: e.target.value })}
                  >
                    <option value="">Selecciona el ambiente...</option>
                    {AMBIENTES.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="form-label">Kilometraje Actual</label>
                  <input
                    className="form-control"
                    inputMode="numeric"
                    placeholder="Ej: 45000"
                    value={vehiculo.kilometraje_actual}
                    onChange={(e) => setVehiculo({ ...vehiculo, kilometraje_actual: limpiar.digitos(e.target.value, LONGITUD.kilometraje) })}
                  />
                </div>
              </div>
            </>
          )}

          {/* PASO 3: DOCUMENTOS MÍNIMOS */}
          {paso === 3 && (
            <>
              <h5 className="fw-bold mb-1">3. Documentos</h5>
              <p className="text-muted small mb-4">
                Adjunta una foto o PDF legible de cada documento.
                {conductorEsPropietario && ' Como el conductor es el propietario, no necesitas subir la cédula dos veces.'}
              </p>
              {errorCatalogo && <div className="alert alert-danger py-2">{errorCatalogo}</div>}

              <div className="d-flex flex-column gap-3">
                {documentosRequeridos.map((d) => (
                  <CargaDocumento
                    key={d.clave}
                    seccion={d.seccion}
                    titulo={d.titulo}
                    plantilla={d.plantilla}
                    dobleCara={!!d.tipo?.doble_cara}
                    archivo={archivos[d.clave]}
                    onElegir={(file) => setArchivos((a) => ({ ...a, [d.clave]: file }))}
                    onQuitar={() =>
                      setArchivos((a) => {
                        const nuevo = { ...a };
                        delete nuevo[d.clave];
                        return nuevo;
                      })
                    }
                  />
                ))}
              </div>
            </>
          )}

          {/* PASO 4: CONFIRMACIÓN */}
          {paso === 4 && (
            <>
              <h5 className="fw-bold mb-3">4. Confirmación de Datos</h5>
              <div className="list-group mb-3">
                <div className="list-group-item">
                  <strong>Propietario:</strong> {propietario.nombre_completo} (C.C. {propietario.numero_documento}, expedida
                  el {propietario.fecha_expedicion_documento}) · {propietario.ciudad_residencia}
                </div>
                <div className="list-group-item">
                  <strong>Conductor:</strong>{' '}
                  {conductorEsPropietario
                    ? 'El mismo propietario'
                    : `${conductor.nombre_completo} (C.C. ${conductor.numero_documento}, expedida el ${conductor.fecha_expedicion_documento}) · ${conductor.ciudad_residencia}`}
                </div>
                <div className="list-group-item">
                  <strong>Auxiliar:</strong>{' '}
                  {auxiliarEsPropietario
                    ? 'El mismo propietario'
                    : tieneAuxiliar
                      ? `${auxiliar.nombre_completo} (C.C. ${auxiliar.numero_documento}) · ${auxiliar.telefono}`
                      : 'Sin auxiliar'}
                </div>
                <div className="list-group-item">
                  <strong>Vehículo:</strong> Placa {vehiculo.placa.toUpperCase()} - {vehiculo.tipo_vehiculo}
                </div>
                <div className="list-group-item">
                  <strong>Documentos adjuntos:</strong>
                  <ul className="mb-0 mt-2 text-success ps-3">
                    {documentosRequeridos.map((d) => (
                      <li key={d.clave}>✓ {d.titulo} ({archivos[d.clave]?.name})</li>
                    ))}
                  </ul>
                </div>
                <div className="list-group-item">
                  <strong>Autorización de tratamiento de datos:</strong> <span className="text-success">✓ Aceptada</span>
                </div>
              </div>
              {conTerceros && (
                <div className="form-check p-3 border rounded bg-light">
                  <input
                    className="form-check-input ms-0 me-2"
                    type="checkbox"
                    id="declara-terceros"
                    checked={declaraTerceros}
                    onChange={(e) => setDeclaraTerceros(e.target.checked)}
                  />
                  <label className="form-check-label small" htmlFor="declara-terceros">
                    Declaro que {[!conductorEsPropietario && 'el conductor', auxiliarEsTercero && 'el auxiliar'].filter(Boolean).join(' y ')}{' '}
                    {!conductorEsPropietario && auxiliarEsTercero ? 'conocen' : 'conoce'} la autorización de tratamiento de datos
                    personales y {!conductorEsPropietario && auxiliarEsTercero ? 'aceptan' : 'acepta'} que sus datos se registren para
                    este proceso. *
                  </label>
                </div>
              )}
            </>
          )}

          {error && <div className="alert alert-danger py-2 mt-3">{error}</div>}

          <div className="d-flex justify-content-between mt-4 pt-2 border-top">
            <button className="btn btn-outline-secondary" onClick={pasoAnterior} disabled={paso === 1 || enviando}>
              Atrás
            </button>
            {paso < 4 ? (
              <button className="btn btn-primary px-4" onClick={siguientePaso} disabled={paso === 2 && !!placaRepetida}>
                Siguiente
              </button>
            ) : (
              <button className="btn btn-success px-4" onClick={enviarRegistroCompleto} disabled={enviando}>
                {enviando ? 'Guardando...' : 'Confirmar y Finalizar'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CamposPersona({ datos, onCambiar, prefijo }) {
  const limpiadores = {
    nombre_completo: limpiar.nombre,
    numero_documento: (v) => limpiar.digitos(v, LONGITUD.cedula.max),
    telefono: (v) => limpiar.digitos(v, LONGITUD.telefono),
    correo: limpiar.correo,
  };
  const campo = (clave, etiqueta, placeholder, extra = {}) => (
    <div className="col-md-6">
      <label className="form-label" htmlFor={`${prefijo}-${clave}`}>{etiqueta}</label>
      <input
        id={`${prefijo}-${clave}`}
        className="form-control"
        placeholder={placeholder}
        value={datos[clave]}
        onChange={(e) => onCambiar({ ...datos, [clave]: limpiadores[clave](e.target.value) })}
        {...extra}
      />
    </div>
  );

  return (
    <div className="row g-3">
      {campo('nombre_completo', 'Nombre Completo *', 'Ej: Juan Pérez')}
      {campo('numero_documento', 'Número de Documento (Cédula) *', 'Ej: 1020304050', { inputMode: 'numeric', maxLength: LONGITUD.cedula.max })}
      <div className="col-md-6">
        <label className="form-label" htmlFor={`${prefijo}-fecha_expedicion_documento`}>Fecha de expedición de la cédula *</label>
        <input
          id={`${prefijo}-fecha_expedicion_documento`}
          type="date"
          className="form-control"
          min="1940-01-01"
          max={new Date().toISOString().slice(0, 10)}
          value={datos.fecha_expedicion_documento}
          onChange={(e) => onCambiar({ ...datos, fecha_expedicion_documento: e.target.value })}
        />
      </div>
      {campo('telefono', 'Celular (WhatsApp) *', 'Ej: 3001234567', { inputMode: 'numeric', maxLength: LONGITUD.telefono })}
      {campo('correo', 'Correo Electrónico', 'Ej: correo@ejemplo.com', { type: 'email' })}
      <div className="col-md-6">
        <label className="form-label" htmlFor={`${prefijo}-ciudad_residencia`}>Ciudad de Residencia *</label>
        <SelectorCiudad
          id={`${prefijo}-ciudad_residencia`}
          value={datos.ciudad_residencia}
          onChange={(ciudad) => onCambiar({ ...datos, ciudad_residencia: ciudad })}
        />
      </div>
    </div>
  );
}

function CargaDocumento({ seccion, titulo, archivo, onElegir, onQuitar, plantilla, dobleCara }) {
  // Doble cara: por defecto se piden frente y reverso (se unen en un PDF);
  // también se puede adjuntar un solo archivo que ya tenga las dos caras.
  const [unSoloArchivo, setUnSoloArchivo] = useState(false);
  const porCaras = dobleCara && !unSoloArchivo;

  return (
    <div className={`p-3 rounded border ${archivo ? 'border-success bg-success-subtle' : 'bg-light'}`}>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div>
          <span className="badge bg-secondary me-2">{seccion}</span>
          <strong>{titulo}</strong> <span className="text-danger">*</span>
          {archivo && <div className="small text-muted text-truncate" style={{ maxWidth: 360 }}>✓ {archivo.name}</div>}
          {plantilla && !archivo && (
            <div className="small mt-1">
              1.{' '}
              <a href={plantilla} target="_blank" rel="noopener noreferrer">
                Descarga la plantilla
              </a>
              , 2. fírmala y 3. súbela aquí (foto o PDF).
            </div>
          )}
        </div>
        {archivo ? (
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={onQuitar}>
            Quitar
          </button>
        ) : (
          !porCaras && (
            <label className="btn btn-sm btn-primary mb-0">
              📂 Adjuntar
              <input
                type="file"
                hidden
                accept=".pdf,image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onElegir(file);
                  e.target.value = '';
                }}
              />
            </label>
          )
        )}
      </div>
      {!archivo && dobleCara && (
        <div className="mt-2">
          {porCaras && <SelectorDobleCara nombre={titulo} onListo={onElegir} />}
          <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setUnSoloArchivo((x) => !x)}>
            {unSoloArchivo ? 'Subir frente y reverso por separado' : 'Ya tengo las dos caras en un solo archivo'}
          </button>
        </div>
      )}
    </div>
  );
}

function ClausulaDatos({ clausula, error, acepta, onAceptar }) {
  return (
    <div className="mb-4">
      <h5 className="fw-bold mb-2">Autorización de tratamiento de datos personales</h5>
      <p className="small text-muted mb-2">
        Antes de registrar tus datos, lee la autorización (Ley 1581 de 2012). Es la misma que firmas en la plantilla.
      </p>
      {error ? (
        <div className="alert alert-danger py-2 small">{error}</div>
      ) : !clausula ? (
        <div className="text-muted small">Cargando la autorización...</div>
      ) : (
        <div
          className="border rounded p-3 bg-body-tertiary small"
          style={{ maxHeight: 260, overflowY: 'auto', whiteSpace: 'pre-line' }}
          tabIndex={0}
          aria-label="Texto de la autorización de tratamiento de datos"
        >
          {clausula.texto}
        </div>
      )}
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-2">
        <div className="form-check">
          <input
            className="form-check-input"
            type="checkbox"
            id="acepta-clausula"
            checked={acepta}
            disabled={!clausula}
            onChange={(e) => onAceptar(e.target.checked)}
          />
          <label className="form-check-label fw-semibold" htmlFor="acepta-clausula">
            Leí y acepto la autorización de tratamiento de mis datos personales *
          </label>
        </div>
        <a href={URL_PLANTILLA_AUTORIZACION} target="_blank" rel="noopener noreferrer" className="small">
          ⬇ Descargar la plantilla
        </a>
      </div>
      <hr className="my-4" />
    </div>
  );
}

function CamposAuxiliar({ datos, onCambiar }) {
  const campo = (clave, etiqueta, placeholder, limpiador, extra = {}) => (
    <div className="col-md-4">
      <label className="form-label" htmlFor={`auxiliar-${clave}`}>{etiqueta}</label>
      <input
        id={`auxiliar-${clave}`}
        className="form-control"
        placeholder={placeholder}
        value={datos[clave]}
        onChange={(e) => onCambiar({ ...datos, [clave]: limpiador(e.target.value) })}
        {...extra}
      />
    </div>
  );
  return (
    <div className="row g-3">
      {campo('numero_documento', 'Cédula *', 'Ej: 1020304050', (v) => limpiar.digitos(v, LONGITUD.cedula.max), { inputMode: 'numeric', maxLength: LONGITUD.cedula.max })}
      {campo('nombre_completo', 'Nombre completo *', 'Ej: Pedro Gómez', limpiar.nombre)}
      {campo('telefono', 'Teléfono *', 'Ej: 3001234567', (v) => limpiar.digitos(v, LONGITUD.telefono), { inputMode: 'numeric', maxLength: LONGITUD.telefono })}
    </div>
  );
}
