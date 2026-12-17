// ============================================================
// COMPONENTE: Selector de selección múltiple (lista con casillas).
// Se ve como un <select> pequeño; al abrirlo muestra las opciones con
// casillas, "Todos" para limpiar y un buscador si hay muchas opciones.
//
// Props:
//   etiqueta   texto de la etiqueta de arriba
//   opciones   [{ valor, texto }]
//   valores    array de valores elegidos ([] = todos)
//   onCambiar  (nuevosValores) => void
//   textoTodos texto cuando no hay nada elegido (por defecto "Todos")
// ============================================================
'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';

export default function SelectorMultiple({ etiqueta, opciones, valores, onCambiar, textoTodos = 'Todos', minWidth = 170 }) {
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const contenedor = useRef(null);
  const id = useId();
  const elegidos = useMemo(() => new Set(valores || []), [valores]);

  // Cerrar al hacer clic fuera o con Escape
  useEffect(() => {
    if (!abierto) return undefined;
    const alClic = (e) => contenedor.current && !contenedor.current.contains(e.target) && setAbierto(false);
    const alTecla = (e) => e.key === 'Escape' && setAbierto(false);
    document.addEventListener('mousedown', alClic);
    document.addEventListener('keydown', alTecla);
    return () => {
      document.removeEventListener('mousedown', alClic);
      document.removeEventListener('keydown', alTecla);
    };
  }, [abierto]);

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return q ? opciones.filter((o) => o.texto.toLowerCase().includes(q)) : opciones;
  }, [opciones, busqueda]);

  function alternar(valor) {
    const nuevos = new Set(elegidos);
    if (nuevos.has(valor)) nuevos.delete(valor);
    else nuevos.add(valor);
    // Se conserva el orden de las opciones
    onCambiar(opciones.map((o) => o.valor).filter((v) => nuevos.has(v)));
  }

  const resumen =
    elegidos.size === 0
      ? textoTodos
      : elegidos.size === 1
        ? opciones.find((o) => elegidos.has(o.valor))?.texto || '1 elegido'
        : `${elegidos.size} elegidos`;

  return (
    <div ref={contenedor} className="position-relative">
      {etiqueta && (
        <label className="form-label small mb-1 fw-semibold" htmlFor={id}>
          {etiqueta}
        </label>
      )}
      <button
        id={id}
        type="button"
        className={`form-select form-select-sm text-start text-truncate ${elegidos.size ? 'border-primary' : ''}`}
        style={{ minWidth, maxWidth: 260 }}
        aria-haspopup="listbox"
        aria-expanded={abierto}
        onClick={() => setAbierto((a) => !a)}
        title={elegidos.size > 1 ? opciones.filter((o) => elegidos.has(o.valor)).map((o) => o.texto).join(', ') : undefined}
      >
        {resumen}
      </button>
      {abierto && (
        <div
          className="position-absolute bg-white border rounded shadow-sm mt-1 p-2"
          style={{ zIndex: 1050, minWidth: Math.max(minWidth, 220), maxWidth: 340 }}
          role="listbox"
          aria-multiselectable="true"
        >
          {opciones.length > 8 && (
            <input
              className="form-control form-control-sm mb-2"
              placeholder="Buscar..."
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              autoFocus
            />
          )}
          <div className="d-flex justify-content-between small mb-1">
            <button type="button" className="btn btn-link btn-sm p-0" onClick={() => onCambiar([])}>
              {textoTodos}
            </button>
            {visibles.length > 1 && (
              <button
                type="button"
                className="btn btn-link btn-sm p-0"
                onClick={() => onCambiar(opciones.map((o) => o.valor).filter((v) => elegidos.has(v) || visibles.some((o) => o.valor === v)))}
              >
                Marcar {busqueda ? 'los visibles' : 'todos'}
              </button>
            )}
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
            {visibles.length === 0 && <div className="small text-muted px-1">Sin opciones.</div>}
            {visibles.map((o) => (
              <label key={o.valor} className="d-flex align-items-center gap-2 small px-1 py-1 rounded" style={{ cursor: 'pointer' }}>
                <input type="checkbox" className="form-check-input m-0" checked={elegidos.has(o.valor)} onChange={() => alternar(o.valor)} />
                <span>{o.texto}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
