-- ============================================================
-- MIGRACIÓN 2026-11f — Coordinador, Auxiliares, negocios y tipos de
-- documento para la carga masiva.
--
--   1. El rol 'jefe' pasa a 'coordinador' (trabaja con negocios
--      asignados, igual que el auxiliar, pero con más operaciones).
--   2. Auxiliares: personas que acompañan el vehículo, sin licencia.
--      Viven en la tabla `conductores` con tipo = 'auxiliar' (mismos
--      documentos, Validiti y Spot); el vehículo los liga con auxiliar_id.
--      Al pasar a conductor solo cambia `tipo`.
--   3. Negocios: CoNu -> Comercial Nutresa (la ciudad es el municipio),
--      AC -> Negocio Proteínas; se borran los de prueba.
--   4. Tipos de documento: certificados de inducción PESV / SST y
--      "Otros soportes".
--
-- Correr en Supabase -> SQL Editor JUSTO ANTES de publicar el código
-- nuevo (el código viejo no conoce el segundo enlace vehículo-conductor).
-- Se puede ejecutar más de una vez.
-- ============================================================
begin;

-- ------------------------------------------------------------
-- 1. Rol coordinador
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

update perfiles set rol = 'coordinador', area = null where rol = 'jefe';

alter table perfiles add constraint perfiles_rol_check
  check (rol in ('admin', 'coordinador', 'auxiliar'));

-- ------------------------------------------------------------
-- 2. Auxiliares
-- ------------------------------------------------------------
alter table conductores add column if not exists tipo text not null default 'conductor';
alter table conductores drop constraint if exists conductores_tipo_check;
alter table conductores add constraint conductores_tipo_check check (tipo in ('conductor', 'auxiliar'));
create index if not exists idx_conductores_tipo on conductores(tipo);

alter table vehiculos add column if not exists auxiliar_id uuid references conductores(id) on delete set null;
create index if not exists idx_vehiculos_auxiliar on vehiculos(auxiliar_id);

-- El historial de reasignaciones también registra el auxiliar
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
  check (campo in ('conductor', 'propietario', 'negocio', 'auxiliar'));

-- Documentos del conductor que NO se le piden al auxiliar
alter table tipos_documento add column if not exists aplica_auxiliar boolean not null default true;
update tipos_documento set aplica_auxiliar = false
where aplica_a = 'conductor' and nombre in ('Licencia de conducción', 'Examen de aptitud de conducción');

-- ------------------------------------------------------------
-- 3. Negocios
-- ------------------------------------------------------------
update negocios set nombre = 'Comercial Nutresa'                         where nombre = 'CoNu' and ciudad = 'Pasto';
update negocios set nombre = 'Comercial Nutresa', ciudad = 'Girardota'   where nombre = 'CoNu Girardota';
update negocios set nombre = 'Comercial Nutresa', ciudad = 'Medellín'    where nombre = 'CoNu Guayabal';
update negocios set nombre = 'Comercial Nutresa', ciudad = 'Quibdó'      where nombre = 'CoNu Quibdo';
update negocios set nombre = 'Negocio Proteínas'                         where nombre = 'AC';

-- Negocios de prueba: se sueltan sus referencias y se borran
create temporary table negocios_prueba on commit drop as
  select id from negocios where nombre ilike 'Operación%' or nombre = 'Sede Norte';

delete from perfil_negocios where negocio_id in (select id from negocios_prueba);
update vehiculos   set negocio_id = null where negocio_id in (select id from negocios_prueba);
update conductores set negocio_id = null where negocio_id in (select id from negocios_prueba);
delete from negocios where id in (select id from negocios_prueba);

-- ------------------------------------------------------------
-- 4. Tipos de documento nuevos (opcionales; se ajustan en Configuración)
-- ------------------------------------------------------------
insert into tipos_documento (nombre, aplica_a, tiene_vencimiento, obligatorio, dias_alerta_previa) values
  ('Certificado inducción PESV', 'conductor',   false, false, 15),
  ('Certificado inducción SST',  'conductor',   false, false, 15),
  ('Otros soportes',             'vehiculo',    false, false, 5),
  ('Otros soportes',             'propietario', false, false, 5),
  ('Otros soportes',             'conductor',   false, false, 5)
on conflict (nombre, aplica_a) do nothing;

commit;

-- Verificación rápida
select rol, count(*) from perfiles group by rol;
select nombre, ciudad, area from negocios order by nombre, ciudad;
