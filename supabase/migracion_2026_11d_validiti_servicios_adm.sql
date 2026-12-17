-- ============================================================
-- MIGRACIÓN 2026-11d — Validiti automático, Servicios ADM, 5 etapas,
-- Spot y configuración general.
--
-- Correr DESPUÉS de 2026_11, 2026_11b y 2026_11c.
-- Se puede ejecutar más de una vez sin dañar nada.
-- ============================================================

-- ------------------------------------------------------------
-- 1. CONFIGURACIÓN GENERAL (interruptores que cambia un admin)
-- ------------------------------------------------------------
create table if not exists configuracion (
  clave text primary key,
  valor jsonb not null,
  actualizado_por text,
  actualizado_en timestamptz not null default now()
);
alter table configuracion enable row level security;

insert into configuracion (clave, valor) values
  -- false = los documentos de vehículo y conductor quedan listos con solo
  -- subirlos; solo los del propietario necesitan aprobación
  ('aprobar_documentos_no_propietario', 'false'),
  -- false = las solicitudes de InfoLAFT solo le llegan a la principal
  ('respaldos_servicios_adm_activos', 'false'),
  -- días desde la última consulta para permitir consultar Validiti de nuevo
  ('dias_reconsulta_validiti', '30')
on conflict (clave) do nothing;

-- ------------------------------------------------------------
-- 2. ETAPAS DE CONTROL DE OPERACIONES (ahora 5)
--   pendiente     -> 1. Validar antecedentes (Validiti "aprobado con alertas",
--                     o sin respuesta de Validiti)
--   en_revision   -> 2. Validiti ✓ (asignar operación, subir documentos,
--                     solicitar InfoLAFT)
--   revision_adm  -> 3. En revisión (Servicios ADM: InfoLAFT, Procuraduría,
--                     Policía)
--   aprobado      -> 4. Aprobados
--   rechazado     -> 5. Rechazados
-- ------------------------------------------------------------
alter table vehiculos drop constraint if exists vehiculos_estado_validacion_check;
alter table vehiculos add constraint vehiculos_estado_validacion_check
  check (estado_validacion in ('pendiente','en_revision','revision_adm','aprobado','rechazado'));

alter table vehiculos add column if not exists infolaft_solicitado_por text;
alter table vehiculos add column if not exists infolaft_solicitado_en timestamptz;
alter table vehiculos add column if not exists verificado_procuraduria boolean not null default false;
alter table vehiculos add column if not exists verificado_procuraduria_por text;
alter table vehiculos add column if not exists verificado_procuraduria_en timestamptz;
alter table vehiculos add column if not exists verificado_policia boolean not null default false;
alter table vehiculos add column if not exists verificado_policia_por text;
alter table vehiculos add column if not exists verificado_policia_en timestamptz;

-- ------------------------------------------------------------
-- 3. VALIDITI: resultado de la última consulta en cada registro
--    + historial de todas las consultas (con el PDF en el bucket
--    privado "documentos", carpeta validiti/)
-- ------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['vehiculos','conductores','propietarios'] loop
    execute format('alter table %I add column if not exists validiti_resultado text', t);
    execute format('alter table %I add column if not exists validiti_detalle text', t);
    execute format('alter table %I add column if not exists validiti_en timestamptz', t);
    execute format('alter table %I add column if not exists validiti_pdf_ruta text', t);
  end loop;
end $$;

create table if not exists consultas_validiti (
  id uuid primary key default gen_random_uuid(),
  entidad text not null check (entidad in ('vehiculo','conductor','propietario')),
  entidad_id uuid not null,
  vehiculo_id uuid references vehiculos(id) on delete set null,
  resultado text not null
    check (resultado in ('aprobado','aprobado_con_alertas','rechazado','error','no_configurado')),
  detalle text,
  respuesta jsonb,
  pdf_ruta text,
  consultado_por text,
  consultado_en timestamptz not null default now()
);
alter table consultas_validiti enable row level security;
create index if not exists idx_consultas_validiti_entidad
  on consultas_validiti(entidad, entidad_id, consultado_en desc);

-- ------------------------------------------------------------
-- 4. SERVICIOS ADM: una persona principal y respaldos.
--    Son usuarios con rol admin; esta columna dice si además son
--    de Servicios ADM (reciben las solicitudes de InfoLAFT).
-- ------------------------------------------------------------
alter table perfiles add column if not exists servicios_adm text;
do $$ begin
  alter table perfiles add constraint perfiles_servicios_adm_check
    check (servicios_adm in ('principal','respaldo'));
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 5. Procuraduría y Policía ya NO son documentos para subir: las
--    valida Servicios ADM en la etapa "En revisión". Si una versión
--    anterior de la migración 11c alcanzó a crear esos tipos, se
--    borran (o, si ya tienen archivos, quedan como opcionales).
-- ------------------------------------------------------------
delete from tipos_documento td
where td.nombre in ('Antecedentes Procuraduría', 'Antecedentes Policía')
  and td.aplica_a = 'conductor'
  and not exists (select 1 from documentos d where d.tipo_documento_id = td.id);

update tipos_documento set obligatorio = false
where nombre in ('Antecedentes Procuraduría', 'Antecedentes Policía') and aplica_a = 'conductor';
