-- ============================================================
-- MIGRACIÓN 2026-11 (b): Aprobación de documentos y "Creado en el CAM"
-- Corre este archivo UNA VEZ en el SQL Editor de Supabase (idempotente).
-- ============================================================

-- ------------------------------------------------------------
-- 1. Aprobación humana de cada documento (etapa 3: Aprobado)
-- ------------------------------------------------------------
alter table documentos add column if not exists aprobado_por text;
alter table documentos add column if not exists aprobado_en timestamptz;
alter table documentos add column if not exists observaciones text;  -- motivo de rechazo

-- ------------------------------------------------------------
-- 2. Última casilla del proceso: "Creado en el CAM"
-- ------------------------------------------------------------
alter table vehiculos add column if not exists creado_cam boolean not null default false;
alter table vehiculos add column if not exists creado_cam_por text;
alter table vehiculos add column if not exists creado_cam_en timestamptz;

-- ------------------------------------------------------------
-- 3. CORRECCIÓN del trigger de estado de documentos.
--    Antes recalculaba el estado por fecha en CADA update, así que
--    marcar un documento como 'rechazado' no tenía efecto: el trigger
--    lo devolvía a 'vigente'. Ahora un rechazo se respeta.
-- ------------------------------------------------------------
create or replace function actualizar_estado_documento()
returns trigger as $$
declare
  dias_alerta integer;
  tiene_venc boolean;
begin
  if TG_OP = 'UPDATE' and old.fecha_vencimiento is distinct from new.fecha_vencimiento then
    new.notificado := false;
  end if;

  if new.estado = 'rechazado' then
    return new;
  end if;

  select dias_alerta_previa, tiene_vencimiento into dias_alerta, tiene_venc
  from tipos_documento where id = new.tipo_documento_id;

  if not coalesce(tiene_venc, true) or new.fecha_vencimiento is null then
    new.estado := 'vigente';
  elsif new.fecha_vencimiento < current_date then
    new.estado := 'vencido';
  elsif new.fecha_vencimiento <= current_date + (coalesce(dias_alerta,5) || ' days')::interval then
    new.estado := 'por_vencer';
  else
    new.estado := 'vigente';
  end if;

  return new;
end;
$$ language plpgsql;
