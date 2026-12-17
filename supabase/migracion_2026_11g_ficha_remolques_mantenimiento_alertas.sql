-- ============================================================
-- MIGRACIÓN 2026-11g — Ficha del vehículo, remolques, kilometraje
-- (mantenimientos), Spot en el dashboard y monitoreo de correos.
--
--   1. Ficha del vehículo: volumen (m³) y capacidad de carga (kg).
--      El modelo y el kilometraje ya existían.
--   2. Remolques: tabla propia (tipo, placa, número de ejes). Se
--      asignan a un vehículo y pueden pasar de uno a otro (historial).
--   3. Kilometraje: de dónde salió la última lectura (manual,
--      mantenimiento o Celuweb), un registro de cada lectura y los
--      preoperacionales de Celuweb de nuestros vehículos.
--   4. Dashboard: la vista de documentos por vencer también trae los
--      documentos de vehículos en Spot (columna vehiculo_activo), para
--      el filtro "Servicio". Las alertas siguen sin enviarse a Spot.
--   5. Correos: motivo del fallo en `notificaciones` y responsables de
--      alertas asignados a mano por vehículo.
--
-- Correr en Supabase -> SQL Editor ANTES de publicar el código nuevo.
-- Se puede ejecutar más de una vez.
-- ============================================================
begin;

-- ------------------------------------------------------------
-- 1. Ficha del vehículo
-- ------------------------------------------------------------
alter table vehiculos add column if not exists volumen_m3 numeric;
alter table vehiculos add column if not exists capacidad_carga_kg numeric;

-- ------------------------------------------------------------
-- 2. Remolques
-- ------------------------------------------------------------
create table if not exists remolques (
  id uuid primary key default gen_random_uuid(),
  placa text not null unique,
  tipo text not null check (tipo in ('Furgón', 'Estacas', 'Refrigerado')),
  numero_ejes integer not null check (numero_ejes between 1 and 6),
  activo boolean not null default true,
  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);
alter table remolques enable row level security;

alter table vehiculos add column if not exists remolque_id uuid references remolques(id) on delete set null;
-- Un remolque solo puede estar enganchado a un vehículo a la vez
create unique index if not exists uq_vehiculos_remolque on vehiculos(remolque_id) where remolque_id is not null;

-- El historial de reasignaciones también registra el remolque
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'historial_asignaciones'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%campo%'
  loop
    execute format('alter table historial_asignaciones drop constraint %I', r.conname);
  end loop;
end $$;
alter table historial_asignaciones add constraint historial_asignaciones_campo_check
  check (campo in ('conductor', 'propietario', 'negocio', 'auxiliar', 'remolque'));

-- ------------------------------------------------------------
-- 3. Kilometraje
-- ------------------------------------------------------------
alter table vehiculos add column if not exists kilometraje_fuente text
  check (kilometraje_fuente in ('manual', 'mantenimiento', 'celuweb'));
alter table vehiculos add column if not exists kilometraje_actualizado_en timestamptz;

create table if not exists lecturas_kilometraje (
  id uuid primary key default gen_random_uuid(),
  vehiculo_id uuid not null references vehiculos(id) on delete cascade,
  kilometraje_anterior integer,
  kilometraje integer not null,
  fuente text not null check (fuente in ('manual', 'mantenimiento', 'celuweb')),
  registrado_por text,
  creado_en timestamptz default now()
);
create index if not exists idx_lecturas_km_vehiculo on lecturas_kilometraje(vehiculo_id, creado_en desc);
alter table lecturas_kilometraje enable row level security;

-- Quién registró el mantenimiento
alter table mantenimientos add column if not exists registrado_por text;

-- Preoperacionales de Celuweb ("Chequeo ruta secciones"): se guardan
-- solo los de vehículos de nuestra base; id_externo evita duplicados
alter table preoperacionales add column if not exists id_externo text;
alter table preoperacionales add column if not exists negocio_celuweb text;
alter table preoperacionales add column if not exists realizado_en timestamptz;
create unique index if not exists uq_preoperacionales_id_externo on preoperacionales(id_externo);
alter table preoperacionales enable row level security;

-- ------------------------------------------------------------
-- 4. Vista de documentos por vencer: incluye vehículos en Spot
--    (vehiculo_activo = false). Se prefiere el vehículo activo.
-- ------------------------------------------------------------
create or replace view vista_documentos_por_vencer with (security_invoker = true) as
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
  case when d.fecha_vencimiento < current_date then 'vencido' else 'por_vencer' end as estado,
  v.activo as vehiculo_activo
from documentos d
join tipos_documento td on td.id = d.tipo_documento_id
left join conductores c on c.id = d.conductor_id
left join propietarios p on p.id = d.propietario_id
left join lateral (
  select vv.*
  from vehiculos vv
  where (vv.id = d.vehiculo_id or vv.conductor_id = d.conductor_id or vv.propietario_id = d.propietario_id)
  order by vv.activo desc, vv.creado_en desc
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

-- ------------------------------------------------------------
-- 5. Monitoreo de correos
-- ------------------------------------------------------------
alter table notificaciones add column if not exists error text;
alter table notificaciones add column if not exists asunto text;
create index if not exists idx_notificaciones_enviado on notificaciones(enviado_en desc);

-- Persona asignada a mano para recibir las alertas de un vehículo
-- (ej. su operación no tiene auxiliar). El envío diario la incluye.
create table if not exists responsables_alertas (
  vehiculo_id uuid not null references vehiculos(id) on delete cascade,
  perfil_id uuid not null references perfiles(id) on delete cascade,
  asignado_por text,
  asignado_en timestamptz default now(),
  primary key (vehiculo_id, perfil_id)
);
alter table responsables_alertas enable row level security;

-- ------------------------------------------------------------
-- 6. "Otros soportes" es OPCIONAL (no cuenta como pendiente ni en el
--    cumplimiento HDV). Si ya existía antes de la 11f quedó obligatorio.
-- ------------------------------------------------------------
update tipos_documento set obligatorio = false where nombre = 'Otros soportes';

commit;

-- Verificación rápida
select count(*) as remolques from remolques;
select column_name from information_schema.columns
where table_name = 'vehiculos' and column_name in ('volumen_m3', 'capacidad_carga_kg', 'remolque_id', 'kilometraje_fuente');
