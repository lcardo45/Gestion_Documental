-- ============================================================
-- MIGRACIÓN 2026-11h — Maestra de propietarios, perfil SST,
-- eliminación de documentos, soporte de mantenimientos,
-- autorización de tratamiento de datos y documentos de doble cara.
--
--   1. Perfil SST: solo ve el dashboard (todas las operaciones).
--   2. Fichas: código SAP del vehículo y fecha de expedición de la
--      cédula del propietario (el conductor ya la tenía).
--   3. Mantenimientos: soporte (factura / prueba) en el bucket privado
--      "documentos", carpeta mantenimientos/<vehiculo_id>/.
--   4. Tipos de documento:
--        - `activo`: los inactivos no se piden ni se muestran.
--          "Encuesta de persona natural firmada" queda inactiva
--          (no se borran los archivos que ya existan).
--        - `doble_cara`: se piden frente y reverso y se unen en un PDF.
--        - Nuevo: "Autorización tratamiento de datos firmada" (propietario).
--   5. Registro de documentos eliminados (quién, cuándo y por qué).
--
-- Correr en Supabase -> SQL Editor ANTES de publicar el código nuevo.
-- Se puede ejecutar más de una vez.
-- ============================================================
begin;

-- ------------------------------------------------------------
-- 1. Perfil SST
-- ------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'perfiles'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%rol%'
  loop
    execute format('alter table perfiles drop constraint %I', r.conname);
  end loop;
end $$;

alter table perfiles add constraint perfiles_rol_check
  check (rol in ('admin', 'coordinador', 'auxiliar', 'sst'));

-- ------------------------------------------------------------
-- 2. Fichas
-- ------------------------------------------------------------
alter table vehiculos add column if not exists codigo_sap text;
alter table propietarios add column if not exists fecha_expedicion_documento date;
-- (propietarios.codigo_sap y conductores.codigo_sap ya existían)

-- ------------------------------------------------------------
-- 3. Soporte de mantenimientos
-- ------------------------------------------------------------
alter table mantenimientos add column if not exists soporte_ruta text;
alter table mantenimientos add column if not exists soporte_nombre text;
alter table mantenimientos add column if not exists soporte_subido_por text;
alter table mantenimientos add column if not exists soporte_subido_en timestamptz;

-- ------------------------------------------------------------
-- 4. Tipos de documento
-- ------------------------------------------------------------
alter table tipos_documento add column if not exists activo boolean not null default true;
alter table tipos_documento add column if not exists doble_cara boolean not null default false;

-- La encuesta de persona natural ya no se pide
update tipos_documento
set activo = false, obligatorio = false
where nombre = 'Encuesta de persona natural firmada' and aplica_a = 'propietario';

-- Documentos que tienen frente y reverso (se ajustan en Configuración)
update tipos_documento set doble_cara = true
where (aplica_a, nombre) in (
  ('propietario', 'Fotocopia de la cédula'),
  ('propietario', 'Fotocopia de la cédula (tercero autorizado)'),
  ('conductor',   'Fotocopia de la cédula'),
  ('conductor',   'Licencia de conducción'),
  ('vehiculo',    'Licencia de tránsito')
);

-- Autorización de tratamiento de datos: se pide al registrar un
-- propietario nuevo (la plantilla se sube en Configuración)
insert into tipos_documento (nombre, aplica_a, tiene_vencimiento, obligatorio, dias_alerta_previa)
values ('Autorización tratamiento de datos firmada', 'propietario', false, true, 5)
on conflict (nombre, aplica_a) do nothing;

-- ------------------------------------------------------------
-- 5. Documentos eliminados (auditoría). El archivo se borra del bucket;
--    aquí queda qué era, de quién, quién lo eliminó, cuándo y por qué.
-- ------------------------------------------------------------
create table if not exists documentos_eliminados (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null,
  tipo_documento_id uuid,
  tipo_documento text,
  aplica_a text,
  propietario_id uuid,
  vehiculo_id uuid,
  conductor_id uuid,
  entidad_texto text,           -- placa / nombre legible, por si el registro desaparece
  datos jsonb,                  -- copia completa de la fila eliminada
  motivo text not null,
  eliminado_por text not null,
  eliminado_por_id uuid,
  eliminado_en timestamptz not null default now()
);
alter table documentos_eliminados enable row level security;
create index if not exists idx_doc_eliminados_vehiculo on documentos_eliminados(vehiculo_id, eliminado_en desc);
create index if not exists idx_doc_eliminados_conductor on documentos_eliminados(conductor_id, eliminado_en desc);
create index if not exists idx_doc_eliminados_propietario on documentos_eliminados(propietario_id, eliminado_en desc);

-- Al eliminar un documento se borran también sus alertas enviadas
-- (log_alertas_documentos ya tiene on delete cascade).

commit;

-- Verificación rápida
select nombre, aplica_a, activo, obligatorio, doble_cara
from tipos_documento
where not activo or doble_cara or nombre ilike 'Autorización%'
order by aplica_a, nombre;
