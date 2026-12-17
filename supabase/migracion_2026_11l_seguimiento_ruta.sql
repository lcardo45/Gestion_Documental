-- ============================================================
-- MIGRACIÓN 2026-11l — Seguimiento de ruta (Celuweb + ControlT) y
-- costo por servir.
--
-- UNA fila por viaje (número de transporte) y solo de las placas de
-- nuestra base. Nada de documentos sueltos ni de GPS: solo el resumen
-- del viaje (~250 bytes). Con ~40 viajes al día son unas 15.000 filas
-- al año (~5 MB con índices). Se borran las de más de 13 meses (cron
-- diario), así la tabla no crece sin control.
--
-- El costo de la ruta (valor neto de VT12 en SAP) llega aparte
-- (/api/costos-ruta) y nunca lo pisa la sincronización de Celuweb.
--
-- Se puede ejecutar más de una vez.
-- ============================================================

create table if not exists viajes_ruta (
  transporte          text primary key,            -- Nº de transporte / manifiesto (Celuweb = ControlT = SAP)
  fecha               date not null,               -- día del viaje (hora Colombia)
  negocio_celuweb     text,                        -- Comercial Nutresa / Meals / Proteínas
  vehiculo_id         uuid references vehiculos(id) on delete set null,
  placa               text not null,
  negocio_id          uuid references negocios(id) on delete set null,
  conductor           text,

  -- Celuweb
  inicio              timestamptz,                 -- inicio de labores
  fin                 timestamptz,                 -- terminó labores
  clientes_total      smallint,
  clientes_visitados  smallint,
  docs_total          smallint,
  docs_gestionados    smallint,
  docs_novedad        smallint,                    -- no entrega, parcial, no cobro, no recolección
  valor_entregar      bigint,                      -- suma de las FACTURAS programadas ($)
  valor_gestionado    bigint,                      -- lo que se gestionó de esas facturas ($)

  -- ControlT
  controlt_estado     text,
  controlt_avance     smallint,                    -- % de avance del viaje
  controlt_gps_en     timestamptz,                 -- último reporte GPS
  controlt_alarma     text,

  estado              text,                        -- en_curso / sin_iniciar / terminado / inconsistente
  alertas             text[],

  -- Costo de la ruta (SAP VT12, "Valor neto")
  costo_ruta          bigint,
  costo_cargado_en    timestamptz,
  costo_cargado_por   text,

  actualizado_en      timestamptz not null default now()
);

create index if not exists idx_viajes_ruta_fecha on viajes_ruta(fecha desc);
create index if not exists idx_viajes_ruta_vehiculo on viajes_ruta(vehiculo_id, fecha desc);
create index if not exists idx_viajes_ruta_sin_costo on viajes_ruta(fecha desc) where costo_ruta is null;

-- Solo la usa el servidor (service role), igual que las demás tablas
alter table viajes_ruta enable row level security;

-- Verificación
select count(*) as viajes, pg_size_pretty(pg_total_relation_size('viajes_ruta')) as tamano from viajes_ruta;
