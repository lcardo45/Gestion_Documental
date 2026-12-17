// ============================================================
// PÁGINA: /admin/vehiculos/[id]/documentos  (maestra de vehículos)
// Ficha del vehículo (datos, código SAP, remolque y mantenimiento; ver
// components/admin/FichaVehiculo.jsx) y checklist de los documentos
// DEL VEHÍCULO, con estado, ver/descargar, carga directa, eliminar y
// aprobación humana (solo cuando el registro está en etapa Aprobado).
// Cada maestra muestra solo sus documentos: los del propietario están en
// la maestra de propietarios y los del conductor en la de conductores
// (aquí hay enlaces a esas fichas). La vista completa del registro está
// en Control de operaciones → Hoja de vida.
// ============================================================
'use client';

import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import TablaChecklist from '@/components/admin/TablaChecklist';
import FichaVehiculo from '@/components/admin/FichaVehiculo';
import HistorialEliminados from '@/components/admin/HistorialEliminados';
import FotoVehiculo, { filaFoto } from '@/components/admin/FotoVehiculo';
import Cargando from '@/components/Cargando';

export default function PaginaChecklistDocumentos() {
  const { id } = useParams();
  const [vehiculo, setVehiculo] = useState(null);
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [puedeEditar, setPuedeEditar] = useState(false);
  const [aviso, setAviso] = useState('');
  const [versionEliminados, setVersionEliminados] = useState(0);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => setPuedeEditar(['admin', 'coordinador', 'auxiliar'].includes(s?.rol)))
      .catch(() => setPuedeEditar(false));
  }, []);

  const cargar = useCallback(async () => {
    const [respVehiculo, respChecklist] = await Promise.all([
      fetch(`/api/vehiculos/${id}`, { cache: 'no-store' }),
      fetch(`/api/vehiculos/${id}/checklist-documentos?solo=vehiculo`, { cache: 'no-store' }),
    ]);
    const dataVehiculo = await respVehiculo.json();
    const dataChecklist = await respChecklist.json();
    setVehiculo(dataVehiculo.vehiculo);
    setDatos(dataChecklist);
    setCargando(false);
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);

  if (cargando) return <div className="container py-4"><Cargando texto="Cargando..." /></div>;

  const checklist = datos?.checklist || [];
  const resumen = datos?.resumen;
  const puedeAprobar = datos?.puede_aprobar_documentos;
  const propietario = vehiculo?.propietarios;
  const conductor = vehiculo?.conductores;
  const auxiliar = vehiculo?.auxiliar;

  return (
    <div className="container py-4">
      <Link href="/admin/vehiculos" className="small text-decoration-none">← Vehículos</Link>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mt-2 mb-4">
        <FotoVehiculo fila={filaFoto(checklist)} />
        <div className="flex-grow-1">
          <h2 className="mb-1">Vehículo {vehiculo?.placa}</h2>
          <p className="text-muted mb-1">
            Propietario:{' '}
            {propietario ? (
              <Link href={`/admin/propietarios/${propietario.id}`}>{propietario.nombre_completo}</Link>
            ) : (
              'Sin asignar'
            )}
            {' · '}Conductor:{' '}
            {conductor ? (
              <Link href={`/admin/conductores/${conductor.id}/documentos`}>{conductor.nombre_completo}</Link>
            ) : (
              'Sin asignar'
            )}
            {auxiliar && (
              <>
                {' · '}Auxiliar:{' '}
                <Link href={`/admin/conductores/${auxiliar.id}/documentos`}>{auxiliar.nombre_completo}</Link>
              </>
            )}
          </p>
          <Link href={`/admin/control-operaciones/${id}`} className="small">
            Ver hoja de vida completa del registro →
          </Link>
        </div>
        {resumen && (
          <div className="card border-0 shadow-sm px-3 py-2 text-center">
            <div className={`fs-3 fw-bold ${resumen.completo ? 'text-success' : 'text-warning'}`}>
              {resumen.completo ? '✓' : resumen.pendientes}
            </div>
            <div className="small text-muted">
              {resumen.completo ? 'Todos aprobados' : 'documentos del vehículo pendientes'}
            </div>
            <div className="small text-muted">
              {resumen.aprobados}/{resumen.total} aprobados · {resumen.por_aprobar} por revisar · {resumen.falta + resumen.rechazado + resumen.vencido} por subir
            </div>
          </div>
        )}
      </div>

      {vehiculo && <FichaVehiculo vehiculo={vehiculo} puedeEditar={puedeEditar} onGuardado={cargar} />}

      {!puedeAprobar && (
        <div className="alert alert-info py-2 small">
          La aprobación de documentos se habilita cuando el registro pasa a la etapa <strong>Aprobado</strong>
          {' '}(verificado por Validiti e InfoLAFT y con operación asignada).
        </div>
      )}
      {aviso && <div className="alert alert-success py-2 small">{aviso}</div>}

      <TablaChecklist
        titulo="Documentos del vehículo"
        filas={checklist}
        vehiculoId={id}
        puedeAprobar={puedeAprobar}
        deQuien={`el vehículo ${vehiculo?.placa || ''}`}
        onActualizado={cargar}
        onEliminado={(m) => { setAviso(m); setVersionEliminados((n) => n + 1); }}
      />

      <HistorialEliminados columna="vehiculo_id" id={id} version={versionEliminados} />
    </div>
  );
}
