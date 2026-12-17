// ============================================================
// COMPONENTE: Barra de filtros del dashboard
// Filtra la tabla de "documentos por vencer" por: negocio, placa,
// tipo de vehículo (categoría), tipo de documento, una ventana
// de días para el vencimiento y el servicio (normales / Spot / todos).
// Negocio, categoría y documento son de selección múltiple (se envían
// a la API separados por coma).
//
// Los cambios se notifican al componente padre (onCambiar) para
// que este vuelva a pedir los datos filtrados a la API.
// `incrustada`: sin tarjeta propia (va dentro de la franja fija del
// dashboard, que sigue visible al bajar).
// ============================================================
'use client';

import { useEffect, useMemo, useState } from 'react';
import SelectorMultiple from '@/components/SelectorMultiple';
import { GRUPOS_TIPO_VEHICULO } from '@/lib/vehiculos';

const VACIO = { placa: '', negocio_id: [], tipo_vehiculo: [], tipo_documento_id: [], dias_max: '', servicio: '' };

const DE_QUIEN = { vehiculo: 'Vehículo', propietario: 'Propietario', conductor: 'Conductor' };

export default function BarraFiltros({ onCambiar, incrustada = false }) {
  const [negocios, setNegocios] = useState([]);
  const [tiposDocumento, setTiposDocumento] = useState([]);
  const [filtros, setFiltros] = useState(VACIO);

  useEffect(() => {
    fetch('/api/negocios?visibles=1').then((r) => r.json()).then((d) => setNegocios(d.negocios || []));
    fetch('/api/tipos-documento').then((r) => r.json()).then((d) => setTiposDocumento(d.tipos || []));
  }, []);

  const opcionesNegocio = useMemo(
    () => negocios.map((n) => ({ valor: n.id, texto: `${n.nombre} (${n.ciudad})` })),
    [negocios]
  );
  const opcionesCategoria = useMemo(
    () => GRUPOS_TIPO_VEHICULO.flatMap((g) => g.opciones.map((t) => ({ valor: t, texto: t }))),
    []
  );
  const opcionesDocumento = useMemo(
    () =>
      tiposDocumento.map((t) => ({
        valor: t.id,
        texto: `${t.nombre}${DE_QUIEN[t.aplica_a] ? ` · ${DE_QUIEN[t.aplica_a]}` : ''}`,
      })),
    [tiposDocumento]
  );

  function actualizar(campo, valor) {
    const nuevosFiltros = { ...filtros, [campo]: valor };
    setFiltros(nuevosFiltros);
    onCambiar(nuevosFiltros);
  }

  function limpiar() {
    setFiltros(VACIO);
    onCambiar(VACIO);
  }

  return (
    <div className={incrustada ? '' : 'card p-3 mb-4'}>
      <div className="d-flex flex-wrap align-items-end gap-2">
        <div>
          <label className="form-label small mb-1 fw-semibold" htmlFor="filtro-servicio">Servicio</label>
          <select
            id="filtro-servicio"
            className="form-select form-select-sm"
            value={filtros.servicio}
            onChange={(e) => actualizar('servicio', e.target.value)}
            title="Spot = vehículos que se pasaron a Spot (no están en la operación diaria)"
          >
            <option value="">Normales</option>
            <option value="spot">Spot</option>
            <option value="todos">Todos</option>
          </select>
        </div>
        <div>
          <label className="form-label small mb-1 fw-semibold" htmlFor="filtro-placa">Placa</label>
          <input
            id="filtro-placa"
            className="form-control form-control-sm"
            style={{ width: 130 }}
            placeholder="Buscar placa..."
            value={filtros.placa}
            onChange={(e) => actualizar('placa', e.target.value)}
          />
        </div>
        <SelectorMultiple
          etiqueta="Negocio"
          opciones={opcionesNegocio}
          valores={filtros.negocio_id}
          onCambiar={(v) => actualizar('negocio_id', v)}
        />
        <SelectorMultiple
          etiqueta="Categoría"
          opciones={opcionesCategoria}
          valores={filtros.tipo_vehiculo}
          onCambiar={(v) => actualizar('tipo_vehiculo', v)}
          textoTodos="Todas"
          minWidth={130}
        />
        <SelectorMultiple
          etiqueta="Documento"
          opciones={opcionesDocumento}
          valores={filtros.tipo_documento_id}
          onCambiar={(v) => actualizar('tipo_documento_id', v)}
        />
        <div>
          <label className="form-label small mb-1 fw-semibold" htmlFor="filtro-dias">Vence en (días)</label>
          <input
            id="filtro-dias"
            type="number"
            className="form-control form-control-sm"
            style={{ width: 110 }}
            placeholder="Ej: 5"
            value={filtros.dias_max}
            onChange={(e) => actualizar('dias_max', e.target.value)}
          />
        </div>
        <button className="btn btn-sm btn-outline-secondary" onClick={limpiar}>Limpiar</button>
      </div>
    </div>
  );
}
