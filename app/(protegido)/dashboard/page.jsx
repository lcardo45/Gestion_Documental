// ============================================================
// PÁGINA: /dashboard
// Orden: filtros -> tarjetas -> gráficas en torta + tabla compacta de
// vencimientos -> seguimiento de ruta (Celuweb + ControlT + costo por
// servir) -> planilla de control (de a 5 vehículos) -> mapa ControlT.
// Los filtros van en una franja FIJA arriba (siguen visibles al bajar) y
// aplican a toda la hoja: tarjetas, gráficas, tabla y planilla por API;
// el seguimiento en ruta solo muestra placas de la base dentro del
// alcance/regional, y la placa de la barra filtra la lista y el mapa.
// Es la única pantalla del perfil SST: en la planilla puede abrir cada
// documento (enlace, otra pestaña), sin ir a las fichas.
// ============================================================
'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import BarraFiltros from '@/components/dashboard/BarraFiltros';
import TablaDocumentosPorVencer from '@/components/dashboard/TablaDocumentosPorVencer';
import PlanillaControl from '@/components/dashboard/PlanillaControl';
import SeguimientoRuta from '@/components/dashboard/SeguimientoRuta';
import ResumenCorreos from '@/components/dashboard/ResumenCorreos';
import GraficoPastel from '@/components/dashboard/GraficoPastel';
import MapaViajes from '@/components/dashboard/MapaViajes';
import FiltroRegional, { useFiltroRegional, filtroAParams } from '@/components/FiltroRegional';
import Cargando from '@/components/Cargando';
import { esSoloDashboard } from '@/lib/roles';

const MS_REFRESCO_CONTROLT = 15 * 60 * 1000;

function horaCorta(iso) {
  return new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}

function normalizar(t) {
  return (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
}

export default function PaginaDashboard() {
  const [resumen, setResumen] = useState(null);
  const [documentos, setDocumentos] = useState([]);
  const [graficas, setGraficas] = useState(null);
  const [planilla, setPlanilla] = useState(null);
  const [cargandoFlota, setCargandoFlota] = useState(true);
  // Perfil SST: solo lectura (ve el dashboard y abre los documentos)
  const [soloLectura, setSoloLectura] = useState(false);
  const [rol, setRol] = useState(null);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        setSoloLectura(esSoloDashboard(s?.rol));
        setRol(s?.rol || null);
      })
      .catch(() => {});
  }, []);

  // Estados de ControlT
  const [datosControlT, setDatosControlT] = useState(null);
  const [cargandoControlT, setCargandoControlT] = useState(true);
  const [viajeSeleccionadoMap, setViajeSeleccionadoMap] = useState(null);

  // Filtro regional (ciudad) y barra de filtros
  const { filtro: filtroRegional, setFiltro: setFiltroRegional, listo: filtroListo } = useFiltroRegional();
  const [filtrosBarra, setFiltrosBarra] = useState({});
  const temporizador = useRef(null);
  const consultaActual = useRef(0);

  // La placa se escribe letra por letra: esperamos un momento antes de consultar
  const cambiarFiltrosBarra = useCallback((nuevos) => {
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => setFiltrosBarra(nuevos), 350);
  }, []);

  const parametros = useMemo(() => {
    const params = filtroAParams(filtroRegional);
    Object.entries(filtrosBarra).forEach(([clave, valor]) => {
      // Las listas de selección múltiple van separadas por coma
      const texto = Array.isArray(valor) ? valor.join(',') : valor;
      if (texto) params.set(clave, texto);
    });
    return params.toString();
  }, [filtroRegional, filtrosBarra]);

  // Tarjetas, gráficas, tabla y planilla se recargan con cualquier filtro
  useEffect(() => {
    if (!filtroListo) return;
    const id = ++consultaActual.current;
    const traer = (ruta) =>
      fetch(`${ruta}?${parametros}`, { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => ({}));

    setCargandoFlota(true);
    Promise.all([
      traer('/api/dashboard/resumen'),
      traer('/api/dashboard/graficas'),
      traer('/api/dashboard/documentos-por-vencer'),
      traer('/api/dashboard/planilla'),
    ]).then(([r, g, d, p]) => {
      if (id !== consultaActual.current) return; // llegó una consulta más nueva
      setResumen(r.resumen || null);
      setGraficas(g);
      setDocumentos(d.documentos || []);
      setPlanilla(p);
      setCargandoFlota(false);
    });
  }, [parametros, filtroListo]);

  // Seguimiento en ruta: solo cambia con la regional (la placa se filtra aquí).
  // El servidor renueva los datos de ControlT cada 15 minutos (los guarda
  // para todos). La pantalla pide de nuevo cuando esos datos cumplen 15
  // minutos; si aún le llegan los viejos (el servidor los está renovando),
  // reintenta en 1 minuto. Solo mientras la pestaña está visible.
  const paramsRegional = filtroAParams(filtroRegional).toString();
  useEffect(() => {
    if (!filtroListo) return;
    let vigente = true;
    let proximaConsulta = Infinity;

    const consultar = (silenciosa) => {
      proximaConsulta = Infinity; // evita dobles consultas mientras responde
      if (!silenciosa) setCargandoControlT(true);
      fetch(`/api/dashboard/controlt?${paramsRegional}`, { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => ({}))
        .then((d) => {
          if (!vigente) return;
          const ahora = Date.now();
          const generado = Date.parse(d.actualizadoEn || '');
          proximaConsulta = Number.isFinite(generado)
            ? Math.max(generado + MS_REFRESCO_CONTROLT, ahora + 60 * 1000)
            : ahora + 5 * 60 * 1000; // error: reintentar en 5 minutos
          // En una actualización de fondo que falla, se conservan los datos que ya había
          if (silenciosa && (d.error || !d.viajesConUbicacion)) return;
          setDatosControlT(d);
          setCargandoControlT(false);
        });
    };

    const siTocaActualizar = () => {
      if (document.visibilityState === 'visible' && Date.now() >= proximaConsulta) {
        consultar(true);
      }
    };

    consultar(false);
    const intervalo = setInterval(siTocaActualizar, 60 * 1000);
    document.addEventListener('visibilitychange', siTocaActualizar);
    return () => {
      vigente = false;
      clearInterval(intervalo);
      document.removeEventListener('visibilitychange', siTocaActualizar);
    };
  }, [paramsRegional, filtroListo]);

  // La placa de la barra de filtros también filtra el seguimiento en ruta
  const placaFiltro = normalizar(filtrosBarra.placa).replace(/[^A-Z0-9]/g, '');
  const coincidePlaca = useCallback(
    (placa) => !placaFiltro || normalizar(placa).replace(/[^A-Z0-9]/g, '').includes(placaFiltro),
    [placaFiltro]
  );

  const viajesMapa = useMemo(
    () => (datosControlT?.viajesConUbicacion || []).filter((v) => coincidePlaca(v.placa)),
    [datosControlT, coincidePlaca]
  );

  // Si el viaje elegido en el mapa queda fuera del filtro, se elige el primero
  // que sí entra; si sigue, se toma su versión nueva (posición actualizada)
  useEffect(() => {
    if (viajesMapa.length === 0) return;
    const actual = viajeSeleccionadoMap && viajesMapa.find((v) => v.id === viajeSeleccionadoMap.id);
    if (!actual) setViajeSeleccionadoMap(viajesMapa[0]);
    else if (actual !== viajeSeleccionadoMap) setViajeSeleccionadoMap(actual);
  }, [viajesMapa, viajeSeleccionadoMap]);

  const tarjetas = [
    { etiqueta: 'Flota activa', valor: resumen?.flota_activa },
    { etiqueta: 'Documentos vencidos', valor: resumen?.documentos_vencidos },
    { etiqueta: 'Documentos por vencer', valor: resumen?.documentos_por_vencer },
    { etiqueta: 'Vehículos en validación', valor: resumen?.vehiculos_en_validacion },
    { etiqueta: 'En ruta (ControlT)', valor: cargandoControlT ? undefined : viajesMapa.length },
  ];

  return (
    <div className="container-fluid pb-4 px-4">
      {/* Franja fija de filtros: sigue visible al bajar y aplica a toda la hoja */}
      <div
        className="border-bottom shadow-sm mb-4 pt-3 pb-2 px-4 mx-n4"
        style={{ position: 'sticky', top: 0, zIndex: 1020, background: 'var(--bs-body-bg, #fff)' }}
      >
        <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-2">
          <div>
            <h2 className="fw-bold mb-0 fs-4">Dashboard Gerencial</h2>
            {(filtroRegional.operaciones.length > 0 || filtroRegional.ciudades.length > 0) && (
              <span className="text-muted small">
                Viendo: {[filtroRegional.operaciones.join(', '), filtroRegional.ciudades.join(', ')].filter(Boolean).join(' · ')}
              </span>
            )}
          </div>
          <FiltroRegional filtro={filtroRegional} onCambiar={setFiltroRegional} />
        </div>
        <BarraFiltros onCambiar={cambiarFiltrosBarra} incrustada />
      </div>

      {/* Tarjetas gerenciales */}
      <div className="row g-3 mb-4">
        {tarjetas.map((t) => (
          <div className="col-6 col-md-4 col-lg-2" key={t.etiqueta}>
            <div className="card border-0 shadow-sm p-3 text-center h-100">
              <div className="fs-3 fw-bold text-primary">{t.valor ?? '—'}</div>
              <div className="text-muted small fw-semibold">{t.etiqueta}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Correos de alertas de hoy (admin y coordinador) */}
      <ResumenCorreos />

      {/* Gráficas en torta + tabla compacta de vencimientos */}
      <div className="row g-3 mb-4">
        <div className="col-xl-8">
          <div className="row g-3">
            <div className="col-md-4">
              <GraficoPastel
                titulo="Por tipo de vehículo"
                datos={graficas?.composicion_vehiculo}
                claveCategoria="tipo_vehiculo"
                claveValor="total"
              />
            </div>
            <div className="col-md-4">
              <GraficoPastel
                titulo="Por ambiente"
                datos={graficas?.composicion_ambiente}
                claveCategoria="ambiente"
                claveValor="total"
              />
            </div>
            <div className="col-md-4">
              <GraficoPastel
                titulo="Por negocio"
                datos={graficas?.composicion_negocio?.filter((n) => n.total_vehiculos > 0)}
                claveCategoria="negocio"
                claveValor="total_vehiculos"
              />
            </div>
          </div>
        </div>
        <div className="col-xl-4">
          <div className="card p-3 h-100">
            <div className="d-flex justify-content-between align-items-baseline mb-2">
              <h6 className="mb-0">Documentos por vencer</h6>
              <span className="small text-muted">{documentos.length}</span>
            </div>
            {cargandoFlota ? (
              <Cargando texto="Cargando..." compacto />
            ) : (
              <TablaDocumentosPorVencer documentos={documentos} compacta />
            )}
          </div>
        </div>
      </div>

      {/* Seguimiento de ruta: Celuweb + ControlT + costo por servir */}
      <SeguimientoRuta
        parametros={parametros}
        listo={filtroListo}
        puedeCargarCostos={['admin', 'coordinador'].includes(rol)}
      />

      {/* Planilla de control */}
      <PlanillaControl
        datos={planilla}
        cargando={cargandoFlota}
        urlDescarga={`/api/dashboard/hdv?${parametros}`}
        soloLectura={soloLectura}
      />

        {/* Mapa de Seguimiento */}
        <div className="card border-0 shadow-sm p-4 mb-4">
          <h5 className="fw-bold mb-1">Seguimiento en Ruta y Distancia a Destino</h5>
          <p className="text-muted small mb-3">
            Distancia en línea recta desde el último reporte GPS. Solo vehículos de la base, últimas 48 horas.
            {datosControlT?.actualizadoEn && (
              <>
                {' '}Datos de ControlT de las {horaCorta(datosControlT.actualizadoEn)}; se actualizan cada{' '}
                {datosControlT.minutosCache || 15} minutos.
              </>
            )}
          </p>
          {cargandoControlT ? (
            <Cargando texto="Cargando mapa y coordenadas..." compacto />
          ) : viajeSeleccionadoMap && viajesMapa.length > 0 ? (
            <div className="row g-3">
              {/* Selector lateral de viajes */}
              <div className="col-md-4">
                <div className="list-group overflow-auto" style={{ maxHeight: 380 }}>
                  {viajesMapa.map((v) => (
                    <button
                      key={v.id}
                      className={`list-group-item list-group-item-action ${
                        viajeSeleccionadoMap?.id === v.id ? 'active' : ''
                      }`}
                      onClick={() => setViajeSeleccionadoMap(v)}
                    >
                      <div className="d-flex w-100 justify-content-between align-items-center">
                        <strong className="mb-1">{v.placa}</strong>
                        <span className={`badge ${viajeSeleccionadoMap?.id === v.id ? 'bg-light text-dark' : 'bg-primary'}`}>
                          {v.distanciaRestanteKm} km
                        </span>
                      </div>
                      <p className="mb-0 small">Destino: {v.destinoNombre}</p>
                      <p className="mb-0 small opacity-75">{v.estadoViaje} · {v.conductor}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Componente de Mapa con ícono de Vehículo y Fábrica */}
              <div className="col-md-8">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <h6 className="fw-bold mb-0">
                    Vehículo: <span className="text-primary">{viajeSeleccionadoMap.placa}</span> — Faltan{' '}
                    <span className="text-danger">{viajeSeleccionadoMap.distanciaRestanteKm} km</span> para llegar a{' '}
                    {viajeSeleccionadoMap.destinoNombre}
                  </h6>
                </div>
                <MapaViajes viaje={viajeSeleccionadoMap} />
              </div>
            </div>
          ) : (
            <div className="alert alert-info mb-0">
              {datosControlT?.error || datosControlT?.errorControlT
                ? `No se pudo consultar ControlT: ${datosControlT.error || datosControlT.errorControlT}`
                : 'No hay vehículos de la base en ruta (reportando GPS) en las últimas 48 horas.'}
            </div>
          )}
        </div>

    </div>
  );
}