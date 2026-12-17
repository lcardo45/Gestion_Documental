// ============================================================
// COMPONENTE: Filtro Regional + Operación (selección múltiple)
//
// Se usa en Dashboard, Vehículos, Propietarios, Conductores, Auxiliares
// y Control de operaciones. No quita nada de la vista: solo permite
// achicarla. Las dos listas son de selección múltiple:
//   Regional  -> ciudades (ej. Medellín + Girardota)
//   Operación -> nombre del negocio en todas sus ciudades
//                (ej. "Comercial Nutresa" = todas las Comercial Nutresa)
// Las dos se combinan: Comercial Nutresa + Medellín = solo la de Medellín.
// El selector de área (T1/T2) se retiró: T1 ya no está en el sistema.
// Las opciones salen de los negocios que el usuario puede ver según su
// rol, así un coordinador solo ve sus ciudades y operaciones.
//
// La última selección se recuerda en el navegador (localStorage) para
// que no haya que volver a elegirla en cada pantalla.
// ============================================================
'use client';

import { useEffect, useMemo, useState } from 'react';
import SelectorMultiple from './SelectorMultiple';

const CLAVE_STORAGE = 'filtroRegional';
const VACIO = { ciudades: [], operaciones: [] };

const lista = (v) => (Array.isArray(v) ? v.filter(Boolean) : v ? [v] : []);

export function useFiltroRegional() {
  const [filtro, setFiltroEstado] = useState(VACIO);
  const [listo, setListo] = useState(false);

  useEffect(() => {
    try {
      const guardado = JSON.parse(window.localStorage.getItem(CLAVE_STORAGE) || 'null');
      if (guardado && typeof guardado === 'object') {
        // Formato anterior: { ciudad: 'Medellín' }
        setFiltroEstado({ ciudades: lista(guardado.ciudades ?? guardado.ciudad), operaciones: lista(guardado.operaciones) });
      }
    } catch {
      /* sin storage disponible: arrancamos sin filtro */
    }
    setListo(true);
  }, []);

  function setFiltro(nuevo) {
    const limpio = { ciudades: lista(nuevo?.ciudades), operaciones: lista(nuevo?.operaciones) };
    setFiltroEstado(limpio);
    try {
      window.localStorage.setItem(CLAVE_STORAGE, JSON.stringify(limpio));
    } catch {
      /* ignorar */
    }
  }

  return { filtro, setFiltro, listo };
}

/** Convierte el filtro en query string (?ciudad=A&ciudad=B&operacion=X). */
export function filtroAParams(filtro, params = new URLSearchParams()) {
  lista(filtro?.ciudades).forEach((c) => params.append('ciudad', c));
  lista(filtro?.operaciones).forEach((o) => params.append('operacion', o));
  return params;
}

const ordenar = (valores) => Array.from(new Set(valores.filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));

export default function FiltroRegional({ filtro, onCambiar, className = '' }) {
  const [negocios, setNegocios] = useState([]);

  useEffect(() => {
    fetch('/api/negocios?visibles=1', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { negocios: [] }))
      .then((d) => setNegocios(d.negocios || []))
      .catch(() => setNegocios([]));
  }, []);

  const ciudades = useMemo(() => ordenar(negocios.map((n) => n.ciudad)), [negocios]);
  const operaciones = useMemo(() => ordenar(negocios.map((n) => n.nombre)), [negocios]);

  // Si la selección guardada ya no es válida para este usuario, se limpia
  useEffect(() => {
    if (negocios.length === 0) return;
    const ciudadesValidas = filtro.ciudades.filter((c) => ciudades.includes(c));
    const operacionesValidas = filtro.operaciones.filter((o) => operaciones.includes(o));
    if (ciudadesValidas.length !== filtro.ciudades.length || operacionesValidas.length !== filtro.operaciones.length) {
      onCambiar({ ciudades: ciudadesValidas, operaciones: operacionesValidas });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [negocios, ciudades, operaciones]);

  const hayFiltro = filtro.ciudades.length > 0 || filtro.operaciones.length > 0;

  return (
    <div className={`d-flex flex-wrap align-items-end gap-2 ${className}`}>
      <SelectorMultiple
        etiqueta="Regional"
        opciones={ciudades.map((c) => ({ valor: c, texto: c }))}
        valores={filtro.ciudades}
        onCambiar={(v) => onCambiar({ ...filtro, ciudades: v })}
        textoTodos="Todas las regionales"
      />
      {operaciones.length > 1 && (
        <SelectorMultiple
          etiqueta="Operación"
          opciones={operaciones.map((o) => ({ valor: o, texto: o }))}
          valores={filtro.operaciones}
          onCambiar={(v) => onCambiar({ ...filtro, operaciones: v })}
          textoTodos="Todas las operaciones"
        />
      )}
      {hayFiltro && (
        <button className="btn btn-sm btn-outline-secondary" onClick={() => onCambiar(VACIO)}>
          Quitar filtro
        </button>
      )}
    </div>
  );
}
