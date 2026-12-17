-- ============================================================
-- DATOS DE PRUEBA (seed) — correr DESPUÉS de schema.sql
-- Solo para poblar el Dashboard y probar el flujo. Bórralos antes
-- de pasar a producción (hay un DELETE de limpieza al final,
-- comentado, por si lo necesitas).
-- ============================================================

-- ------------------------------------------------------------
-- PROPIETARIOS
-- ------------------------------------------------------------
insert into propietarios (numero_documento, nombre_completo, contacto, correo, departamento, municipio, banco, tipo_cuenta, numero_cuenta, estado_validacion)
values
  ('10203040', 'Carlos Ramírez Gómez', '+573001112233', 'carlos.ramirez@correo.com', 'Cundinamarca', 'Bogotá', 'Bancolombia', 'ahorros', '1234567890', 'aprobado'),
  ('20304050', 'Marta Lucía Pérez', '+573002223344', 'marta.perez@correo.com', 'Antioquia', 'Medellín', 'Davivienda', 'corriente', '2345678901', 'aprobado'),
  ('30405060', 'José Antonio Ruiz', '+573003334455', 'jose.ruiz@correo.com', 'Valle del Cauca', 'Cali', 'Bancolombia', 'ahorros', '3456789012', 'en_revision')
on conflict (numero_documento) do nothing;

-- ------------------------------------------------------------
-- CONDUCTORES
-- ------------------------------------------------------------
insert into conductores (numero_documento, nombre_completo, telefono, correo, ciudad, eps, afp, arl, nivel_riesgo_arl, revision_infolaf, revision_procuraduria, revision_policia, revision_infracciones, estado_validacion)
values
  ('10203040', 'Carlos Ramírez Gómez', '+573001112233', 'carlos.ramirez@correo.com', 'Bogotá', 'Sura', 'Porvenir', 'Positiva', 'III', 'aprobado', 'aprobado', 'aprobado', 'aprobado', 'aprobado'),
  ('40506070', 'Andrés Felipe Torres', '+573004445566', 'andres.torres@correo.com', 'Bogotá', 'Sanitas', 'Protección', 'Sura', 'IV', 'aprobado', 'pendiente', 'pendiente', 'aprobado', 'en_revision'),
  ('20304050', 'Marta Lucía Pérez', '+573002223344', 'marta.perez@correo.com', 'Medellín', 'Nueva EPS', 'Colfondos', 'Positiva', 'III', 'aprobado', 'aprobado', 'aprobado', 'aprobado', 'aprobado'),
  ('50607080', 'Luis Fernando Cárdenas', '+573005556677', 'luis.cardenas@correo.com', 'Cali', 'Coomeva', 'Porvenir', 'Colmena', 'II', 'pendiente', 'pendiente', 'pendiente', 'pendiente', 'pendiente')
on conflict (numero_documento) do nothing;

-- ------------------------------------------------------------
-- VEHÍCULOS
-- (referencian propietario/conductor por su número de documento,
--  y negocio por nombre, para no tener que copiar UUIDs a mano)
-- ------------------------------------------------------------
insert into vehiculos (placa, tipo_vehiculo, tipo_servicio, marca, modelo, anio, propietario_id, conductor_id, negocio_id, es_fijo, kilometraje_actual, kilometraje_ultimo_mantenimiento, gps, inscrito_rndc, estado_validacion)
values
  ('AAA111', 'Camión', 'Carga', 'Chevrolet', 'NPR', 2019,
    (select id from propietarios where numero_documento = '10203040'),
    (select id from conductores where numero_documento = '10203040'),
    (select id from negocios where nombre = 'Sede Norte'), true, 48700, 44000, true, true, 'aprobado'),

  ('BBB222', 'Camioneta', 'Mixto', 'Toyota', 'Hilux', 2021,
    (select id from propietarios where numero_documento = '20304050'),
    (select id from conductores where numero_documento = '20304050'),
    (select id from negocios where nombre = 'Planta Medellín'), true, 15320, 13000, true, true, 'aprobado'),

  ('CCC333', 'Furgón', 'Carga', 'Renault', 'Master', 2018,
    (select id from propietarios where numero_documento = '10203040'),
    (select id from conductores where numero_documento = '40506070'),
    (select id from negocios where nombre = 'Sede Norte'), false, 62100, 58500, false, true, 'en_revision'),

  ('DDD444', 'Moto', 'Pasajeros', 'AKT', 'NKD', 2022,
    (select id from propietarios where numero_documento = '30405060'),
    (select id from conductores where numero_documento = '50607080'),
    (select id from negocios where nombre = 'CEDI Cali'), true, 8900, 8500, true, false, 'pendiente'),

  ('EEE555', 'Camión', 'Carga', 'Hino', '300', 2017,
    (select id from propietarios where numero_documento = '20304050'),
    (select id from conductores where numero_documento = '20304050'),
    (select id from negocios where nombre = 'Sede Sur'), false, 91200, 86000, true, true, 'aprobado'),

  ('FFF666', 'Camioneta', 'Mixto', 'Ford', 'Ranger', 2020,
    (select id from propietarios where numero_documento = '30405060'),
    null,
    null, false, 30500, 29800, false, false, 'pendiente'),

  ('GGG777', 'Furgón', 'Carga', 'Chevrolet', 'N300', 2023,
    (select id from propietarios where numero_documento = '10203040'),
    (select id from conductores where numero_documento = '10203040'),
    (select id from negocios where nombre = 'Sede Norte'), true, 5100, 100, true, true, 'aprobado')
on conflict (placa) do nothing;

-- ------------------------------------------------------------
-- DOCUMENTOS
-- Repartidos a propósito en tres estados para que el dashboard se
-- vea completo: vigentes, por vencer (dentro de los próximos días)
-- y ya vencidos.
-- ------------------------------------------------------------

-- Documentos VIGENTES (vencen en varios meses)
insert into documentos (tipo_documento_id, vehiculo_id, url_archivo, fecha_vencimiento, validado_por_humano)
select
  (select id from tipos_documento where nombre = 'SOAT'),
  v.id, 'https://ejemplo-storage.local/soat_' || v.placa || '.pdf',
  current_date + interval '4 months', true
from vehiculos v where v.placa in ('AAA111','BBB222','EEE555','GGG777');

-- Documentos POR VENCER (dentro de la ventana de alerta, 5 días)
insert into documentos (tipo_documento_id, vehiculo_id, url_archivo, fecha_vencimiento, validado_por_humano)
select
  (select id from tipos_documento where nombre = 'Revisión Tecnicomecánica'),
  v.id, 'https://ejemplo-storage.local/tecno_' || v.placa || '.pdf',
  current_date + interval '2 days', true
from vehiculos v where v.placa in ('CCC333','DDD444');

insert into documentos (tipo_documento_id, conductor_id, url_archivo, fecha_vencimiento, validado_por_humano)
select
  (select id from tipos_documento where nombre = 'Licencia de conducción'),
  c.id, 'https://ejemplo-storage.local/licencia_' || c.numero_documento || '.pdf',
  current_date + interval '3 days', true
from conductores c where c.numero_documento in ('40506070','50607080');

-- Documentos VENCIDOS (ya pasaron la fecha)
insert into documentos (tipo_documento_id, vehiculo_id, url_archivo, fecha_vencimiento, validado_por_humano)
select
  (select id from tipos_documento where nombre = 'Póliza (RC)'),
  v.id, 'https://ejemplo-storage.local/poliza_' || v.placa || '.pdf',
  current_date - interval '10 days', true
from vehiculos v where v.placa in ('EEE555','FFF666');

insert into documentos (tipo_documento_id, propietario_id, url_archivo, fecha_vencimiento, validado_por_humano)
select
  (select id from tipos_documento where nombre = 'RUT vigente'),
  p.id, 'https://ejemplo-storage.local/rut_' || p.numero_documento || '.pdf',
  current_date - interval '5 days', true
from propietarios p where p.numero_documento = '30405060';

-- Algunos documentos SIN vencimiento (fotocopias de cédula, etc.) — cuentan
-- para el cálculo de "Cumplimiento HDV" pero no aparecen en alertas
insert into documentos (tipo_documento_id, propietario_id, url_archivo, validado_por_humano)
select (select id from tipos_documento where nombre = 'Fotocopia de la cédula' and aplica_a = 'propietario'),
  p.id, 'https://ejemplo-storage.local/cedula_' || p.numero_documento || '.pdf', true
from propietarios p;

insert into documentos (tipo_documento_id, conductor_id, url_archivo, validado_por_humano)
select (select id from tipos_documento where nombre = 'Fotocopia de la cédula' and aplica_a = 'conductor'),
  c.id, 'https://ejemplo-storage.local/cedula_' || c.numero_documento || '.pdf', true
from conductores c;

-- ------------------------------------------------------------
-- Para deshacer todo este seed y dejar la base limpia otra vez,
-- descomenta y corre esto (respeta el orden por las llaves foráneas):
-- ------------------------------------------------------------
-- delete from documentos;
-- delete from vehiculos;
-- delete from conductores;
-- delete from propietarios;
-- delete from negocios;
