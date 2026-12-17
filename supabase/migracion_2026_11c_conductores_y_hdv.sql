-- ============================================================
-- MIGRACIÓN 2026-11c — Módulo de conductores + campos de la HDV
--
-- 1. Conductores como registro propio (pueden ser esporádicos, sin
--    vehículo fijo): ocultar, antecedentes, Creado en el CAM.
--    El conductor NO tiene operación propia: la toma del vehículo
--    que maneja (vehiculos.negocio_id).
-- 2. Campos de la plantilla HDV que faltaban.
-- 3. Tipos de documento que faltaban (vehículo).
-- 4. La vista de vencimientos también incluye los documentos de
--    conductores sin vehículo (sin operación: los ve el admin).
--
-- Se puede ejecutar más de una vez sin dañar nada.
-- ============================================================

-- ------------------------------------------------------------
-- 1. CONDUCTORES
-- ------------------------------------------------------------
alter table conductores add column if not exists activo boolean not null default true;
alter table conductores add column if not exists oculto_motivo text;
alter table conductores add column if not exists oculto_por text;
alter table conductores add column if not exists oculto_en timestamptz;
alter table conductores add column if not exists aprobado_por text;
alter table conductores add column if not exists aprobado_en timestamptz;
alter table conductores add column if not exists creado_cam boolean not null default false;
alter table conductores add column if not exists creado_cam_por text;
alter table conductores add column if not exists creado_cam_en timestamptz;

-- Plantilla HDV: "Revisión RL", "Categoría Licencia", vencimiento de inducciones
alter table conductores add column if not exists revision_rl text default 'pendiente';
alter table conductores add column if not exists categoria_licencia text;
alter table conductores add column if not exists fecha_vencimiento_induccion date;

do $$ begin
  alter table conductores add constraint conductores_revision_rl_check
    check (revision_rl in ('pendiente','aprobado','rechazado'));
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 2. CAMPOS DE LA PLANTILLA HDV QUE FALTABAN
-- ------------------------------------------------------------
-- Los de conductor van arriba (revision_rl, categoria_licencia,
-- fecha_vencimiento_induccion). El resto de columnas de la plantilla
-- ya existían o se calculan (Cumplimiento HDV, Tiempo gestión,
-- Antigüedad, Días para vencer...).
-- Póliza / Acta sanitaria / PILA guardan sus datos en documentos.metadata:
--   Póliza (RC):        {aseguradora, numero_poliza, valor_rc_millones}
--   Acta sanitaria:     {concepto}
--   Soporte pago PILA:  {entidad_pago}

-- ------------------------------------------------------------
-- 3. TIPOS DE DOCUMENTO QUE FALTABAN (opcionales: no cambian el
--    contador de pendientes; si deben ser obligatorios, cambiar
--    "obligatorio" a true en la tabla tipos_documento)
-- ------------------------------------------------------------
insert into tipos_documento (nombre, aplica_a, tiene_vencimiento, obligatorio, dias_alerta_previa) values
  ('Historial de mantenimiento', 'vehiculo', false, false, 7),
  ('Inspección física del vehículo', 'vehiculo', false, false, 7)
on conflict (nombre, aplica_a) do nothing;

-- ------------------------------------------------------------
-- 4. VISTA DE VENCIMIENTOS
--    La operación siempre sale del vehículo. Los documentos de un
--    conductor sin vehículo activo salen sin operación (negocio_id
--    nulo): los ve el admin en el dashboard.
-- ------------------------------------------------------------
drop view if exists vista_documentos_por_vencer;

-- Una versión anterior de esta migración agregaba conductores.negocio_id;
-- si alguien alcanzó a correrla, se quita (la operación es la del vehículo).
drop index if exists idx_conductores_negocio;
alter table conductores drop column if exists negocio_id;

create view vista_documentos_por_vencer with (security_invoker = true) as
select
  d.id as documento_id,
  d.tipo_documento_id,
  td.nombre as tipo_documento,
  td.aplica_a,
  td.dias_alerta_previa,
  v.id as vehiculo_id,
  v.placa,
  v.tipo_vehiculo,
  v.negocio_id,
  n.nombre as negocio,
  n.area,
  n.ciudad,
  d.conductor_id,
  coalesce(c.nombre_completo, p.nombre_completo, cv.nombre_completo) as responsable,
  d.fecha_vencimiento,
  (d.fecha_vencimiento - current_date) as dias_restantes,
  case when d.fecha_vencimiento < current_date then 'vencido' else 'por_vencer' end as estado
from documentos d
join tipos_documento td on td.id = d.tipo_documento_id
left join conductores c on c.id = d.conductor_id
left join propietarios p on p.id = d.propietario_id
left join lateral (
  select vv.*
  from vehiculos vv
  where vv.activo = true
    and (vv.id = d.vehiculo_id or vv.conductor_id = d.conductor_id or vv.propietario_id = d.propietario_id)
  order by vv.creado_en desc
  limit 1
) v on true
left join negocios n on n.id = v.negocio_id
left join conductores cv on cv.id = v.conductor_id
where coalesce(td.tiene_vencimiento, true)
  and d.fecha_vencimiento is not null
  and d.estado <> 'rechazado'
  and d.fecha_vencimiento <= current_date + 30
  and (v.id is not null or c.id is not null)
  and (c.id is null or c.activo = true)
  and not exists (
    select 1 from documentos d2
    where d2.tipo_documento_id = d.tipo_documento_id
      and d2.id <> d.id
      and d2.estado <> 'rechazado'
      and d2.fecha_vencimiento > d.fecha_vencimiento
      and (
        (d.vehiculo_id is not null and d2.vehiculo_id = d.vehiculo_id) or
        (d.conductor_id is not null and d2.conductor_id = d.conductor_id) or
        (d.propietario_id is not null and d2.propietario_id = d.propietario_id)
      )
  )
order by d.fecha_vencimiento asc;
