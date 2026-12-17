-- ============================================================
-- MIGRACIÓN 2026-11o — Protección de datos personales (Ley 1581 de 2012)
--
--   1. consentimientos: prueba de la autorización que acepta cada titular
--      en el registro público (quién, cuándo, qué texto, desde dónde).
--   2. Autorización firmada también para el CONDUCTOR y el AUXILIAR
--      (mismo nombre que la del propietario: si el conductor es el mismo
--      propietario, la del propietario le sirve y no se le pide dos veces).
--   3. supresiones: constancia de los titulares borrados a su solicitud
--      (sin sus datos: solo una huella del documento, quién y cuándo).
--
-- Los tiempos de conservación (correos 12 meses, inicios de sesión 12
-- meses, respuestas de Validiti 24 meses) los aplica el cron diario
-- (lib/retencion.js).
--
-- Se puede ejecutar más de una vez.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Consentimientos
-- ------------------------------------------------------------
create table if not exists consentimientos (
  id                uuid primary key default gen_random_uuid(),
  numero_documento  text not null,                 -- cédula/NIT de quien acepta
  nombre_completo   text not null,
  calidad           text not null default 'propietario'
                      check (calidad in ('propietario', 'conductor', 'auxiliar')),
  -- Declaración de quien registra: el conductor / auxiliar que inscribe
  -- conocen la autorización y la aceptaron (su firma se pide aparte)
  declara_terceros  boolean not null default false,
  version           text not null,                 -- huella SHA-256 del texto aceptado
  texto             text not null,                 -- el texto exacto que se mostró
  plantilla         text,                          -- archivo de la plantilla de donde salió
  ip                text,
  navegador         text,
  origen            text not null default 'registro_publico',
  propietario_id    uuid references propietarios(id) on delete set null,
  aceptado_en       timestamptz not null default now()
);
create index if not exists idx_consentimientos_documento on consentimientos(numero_documento, aceptado_en desc);
alter table consentimientos enable row level security;

-- ------------------------------------------------------------
-- 2. Autorización firmada del conductor (y auxiliar)
-- ------------------------------------------------------------
insert into tipos_documento (nombre, aplica_a, tiene_vencimiento, obligatorio, dias_alerta_previa)
values ('Autorización tratamiento de datos firmada', 'conductor', false, true, 5)
on conflict (nombre, aplica_a) do nothing;

-- ------------------------------------------------------------
-- 3. Supresiones (derecho de supresión del titular)
-- ------------------------------------------------------------
create table if not exists supresiones (
  id               uuid primary key default gen_random_uuid(),
  entidad          text not null check (entidad in ('propietario', 'conductor')),
  huella_documento text not null,                  -- SHA-256 de la cédula, no la cédula
  motivo           text,
  archivos_borrados integer not null default 0,
  suprimido_por    text not null,
  suprimido_en     timestamptz not null default now()
);
alter table supresiones enable row level security;
