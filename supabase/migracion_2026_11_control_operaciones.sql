-- ============================================================
-- MIGRACIÓN 2026-11: Control de operaciones, filtro regional,
-- ocultar registros y alertas de vencimiento.
--
-- Corre este archivo UNA VEZ en el SQL Editor de Supabase.
-- Es idempotente: se puede volver a correr sin romper nada.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Ciudad de residencia (nuevo campo del formulario de registro)
--    El conductor ya tenía la columna `ciudad`; se usa para lo mismo.
-- ------------------------------------------------------------
alter table propietarios add column if not exists ciudad_residencia text;

-- ------------------------------------------------------------
-- 2. Control de operaciones: verificaciones de antecedentes/riesgos
--    Cada verificación la puede marcar una persona distinta, por eso
--    se guarda quién y cuándo la marcó.
--
--    Etapas (se siguen guardando en estado_validacion para no romper
--    el dashboard ni los reportes existentes):
--      pendiente    -> Verificación 1: antecedentes y riesgos
--      en_revision  -> Verificado por Validiti - solicitar documentos
--      aprobado     -> Aprobado / operando
--      rechazado    -> No cumple
-- ------------------------------------------------------------
alter table vehiculos add column if not exists verificado_validiti boolean not null default false;
alter table vehiculos add column if not exists verificado_validiti_por text;
alter table vehiculos add column if not exists verificado_validiti_en timestamptz;
alter table vehiculos add column if not exists verificado_infolaft boolean not null default false;
alter table vehiculos add column if not exists verificado_infolaft_por text;
alter table vehiculos add column if not exists verificado_infolaft_en timestamptz;

-- ------------------------------------------------------------
-- 3. Ocultar registros (eliminación lógica). Se reutiliza la columna
--    `activo` que ya existía; aquí solo se guarda la trazabilidad.
-- ------------------------------------------------------------
alter table vehiculos add column if not exists oculto_motivo text;
alter table vehiculos add column if not exists oculto_por text;
alter table vehiculos add column if not exists oculto_en timestamptz;

-- ------------------------------------------------------------
-- 4. Log de alertas de vencimiento (evita mandar la misma alerta dos veces)
-- ------------------------------------------------------------
create table if not exists log_alertas_documentos (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references documentos(id) on delete cascade,
  tipo_alerta text not null,
  enviado_a text not null,
  enviado_en timestamptz not null default now()
);
alter table log_alertas_documentos enable row level security;
create index if not exists idx_log_alertas_doc on log_alertas_documentos(documento_id, tipo_alerta);

-- ------------------------------------------------------------
-- 5. Refrescar el estado de los documentos.
--    PROBLEMA QUE CORRIGE: el trigger solo calcula el estado al
--    insertar/editar el documento. Un SOAT cargado con 60 días de
--    vigencia se quedaba en 'vigente' para siempre, y nunca aparecía
--    como "por vencer" ni disparaba alertas. El cron diario llama
--    esta función antes de mandar alertas.
-- ------------------------------------------------------------
create or replace function refrescar_estados_documentos()
returns integer as $$
declare
  filas integer;
begin
  update documentos d
  set estado = case
      when not coalesce(td.tiene_vencimiento, true) or d.fecha_vencimiento is null then 'vigente'
      when d.fecha_vencimiento < current_date then 'vencido'
      when d.fecha_vencimiento <= current_date + coalesce(td.dias_alerta_previa, 5) then 'por_vencer'
      else 'vigente'
    end
  from tipos_documento td
  where td.id = d.tipo_documento_id
    and d.estado <> 'rechazado'
    and d.estado is distinct from (case
      when not coalesce(td.tiene_vencimiento, true) or d.fecha_vencimiento is null then 'vigente'
      when d.fecha_vencimiento < current_date then 'vencido'
      when d.fecha_vencimiento <= current_date + coalesce(td.dias_alerta_previa, 5) then 'por_vencer'
      else 'vigente'
    end);
  get diagnostics filas = row_count;
  return filas;
end;
$$ language plpgsql;

select refrescar_estados_documentos();

-- ------------------------------------------------------------
-- 6. Vista de documentos por vencer (dashboard + alertas)
--    Cambios frente a la versión anterior:
--      - Calcula los días contra la fecha real, no contra el estado
--        guardado (que podía estar desactualizado).
--      - Los documentos de CONDUCTOR y PROPIETARIO ahora se ligan al
--        vehículo (y por lo tanto a su negocio/operación/ciudad). Antes
--        quedaban sin negocio y no le llegaban a nadie.
--      - Si un documento ya fue renovado (hay otro del mismo tipo con
--        fecha posterior), el viejo ya no aparece.
--      - Excluye vehículos ocultos y documentos rechazados.
--      - Expone `area` (T1/T2) y `ciudad` (regional) para los filtros.
-- ------------------------------------------------------------
drop view if exists vista_documentos_por_vencer;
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
  coalesce(c.nombre_completo, p.nombre_completo, cv.nombre_completo) as responsable,
  d.fecha_vencimiento,
  (d.fecha_vencimiento - current_date) as dias_restantes,
  case when d.fecha_vencimiento < current_date then 'vencido' else 'por_vencer' end as estado
from documentos d
join tipos_documento td on td.id = d.tipo_documento_id
left join lateral (
  select vv.*
  from vehiculos vv
  where vv.activo = true
    and (vv.id = d.vehiculo_id or vv.conductor_id = d.conductor_id or vv.propietario_id = d.propietario_id)
  order by vv.creado_en desc
  limit 1
) v on true
left join negocios n on n.id = v.negocio_id
left join conductores c on c.id = d.conductor_id
left join propietarios p on p.id = d.propietario_id
left join conductores cv on cv.id = v.conductor_id
where coalesce(td.tiene_vencimiento, true)
  and d.fecha_vencimiento is not null
  and d.estado <> 'rechazado'
  and d.fecha_vencimiento <= current_date + 30
  and v.id is not null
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
