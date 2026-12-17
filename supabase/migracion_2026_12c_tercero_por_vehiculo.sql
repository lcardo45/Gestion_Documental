-- ============================================================
-- Migración 2026-12c: el tercero autorizado (pago) va POR VEHÍCULO
--
-- Un propietario con varios vehículos puede pagarle a un tercero distinto
-- por cada uno (ej. TDK744 -> Bhreyner, WNR019 -> Marina). Por eso:
--   - terceros_autorizados: los terceros de cada propietario (nombre y
--     documento). Un mismo tercero puede cubrir varios vehículos.
--   - vehiculos.tercero_autorizado_id: a quién se le paga ese vehículo
--     (null = al propietario).
--   - documentos.tercero_autorizado_id: de qué tercero es el documento.
--     El documento SIGUE guardado con el propietario_id, así que lo sigue
--     aprobando un administrador y, si se rechaza, el registro pasa a
--     Rechazados (solo los vehículos de ese tercero).
--
-- Los documentos de pago a tercero (tipos_documento.pago_tercero, ver
-- migración 12b) se piden UNA VEZ POR TERCERO: la carta autenticada y el
-- formato de receptor de pago (del propietario hacia ese tercero) y los
-- del tercero (cédula, RUT, certificado bancario, autorización, declaración
-- y contrato).
--
-- Las columnas propietarios.tiene_tercero_autorizado,
-- nombre_tercero_autorizado y documento_tercero_autorizado quedan en
-- desuso (se copian a la tabla nueva y la aplicación ya no las lee).
-- Requiere la migración 2026-12b.
-- ============================================================

create table if not exists terceros_autorizados (
  id uuid primary key default gen_random_uuid(),
  propietario_id uuid not null references propietarios(id) on delete cascade,
  nombre_completo text,
  numero_documento text,
  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);
alter table terceros_autorizados enable row level security;
create index if not exists idx_terceros_autorizados_propietario on terceros_autorizados(propietario_id);
-- El mismo tercero no se registra dos veces para un propietario
create unique index if not exists uq_tercero_por_propietario
  on terceros_autorizados(propietario_id, numero_documento) where numero_documento is not null;

alter table vehiculos add column if not exists tercero_autorizado_id uuid references terceros_autorizados(id) on delete set null;
create index if not exists idx_vehiculos_tercero on vehiculos(tercero_autorizado_id);

alter table documentos add column if not exists tercero_autorizado_id uuid references terceros_autorizados(id) on delete set null;
create index if not exists idx_documentos_tercero on documentos(tercero_autorizado_id);

-- 1. Un tercero por cada propietario que ya paga a un tercero (marcado o
--    con documentos de pago a tercero), con el nombre y documento que tenía
insert into terceros_autorizados (propietario_id, nombre_completo, numero_documento)
select p.id, p.nombre_tercero_autorizado, p.documento_tercero_autorizado
from propietarios p
where (
    p.tiene_tercero_autorizado = true
    or exists (
      select 1 from documentos d join tipos_documento t on t.id = d.tipo_documento_id
      where d.propietario_id = p.id and t.pago_tercero is not null
    )
  )
  and not exists (select 1 from terceros_autorizados ta where ta.propietario_id = p.id);

-- 2. Todos sus vehículos le pagan a ese tercero (como hasta ahora)
update vehiculos v
set tercero_autorizado_id = ta.id
from terceros_autorizados ta
where ta.propietario_id = v.propietario_id
  and v.tercero_autorizado_id is null;

-- 3. Sus documentos de pago a tercero quedan con ese tercero
update documentos d
set tercero_autorizado_id = ta.id
from terceros_autorizados ta, tipos_documento t
where t.id = d.tipo_documento_id
  and t.pago_tercero is not null
  and d.propietario_id = ta.propietario_id
  and d.tercero_autorizado_id is null;

-- 4. Cargues masivos con documentos de tercero de VARIAS placas del mismo
--    propietario (la carpeta del archivo original es la placa): cada placa
--    adicional es otro tercero, con su vehículo y sus documentos. La placa
--    con los documentos vigentes (no "historial") se queda con el primero.
--    Caso conocido: Luis Roberto Quintero (JRZ186 y WNR019).
do $$
declare
  r record;
  nuevo uuid;
begin
  for r in
    with grupos as (
      select d.propietario_id, v.id as vehiculo_id, v.placa,
             max(d.creado_en) as ultimo,
             bool_and(coalesce(d.metadata->>'historial', '') = 'true') as solo_historial
      from documentos d
      join tipos_documento t on t.id = d.tipo_documento_id and t.pago_tercero is not null
      join vehiculos v on v.propietario_id = d.propietario_id
                      and v.placa = split_part(d.metadata->>'archivo_original', '/', 1)
      where d.metadata ? 'archivo_original'
      group by d.propietario_id, v.id, v.placa
    ),
    numerados as (
      select g.*,
             row_number() over (partition by propietario_id order by solo_historial, ultimo desc) as n,
             count(*) over (partition by propietario_id) as total
      from grupos g
    )
    select * from numerados where total > 1 and n > 1
  loop
    insert into terceros_autorizados (propietario_id) values (r.propietario_id) returning id into nuevo;
    update vehiculos set tercero_autorizado_id = nuevo where id = r.vehiculo_id;
    -- Ya no son "historial": son los documentos vigentes de ese tercero
    update documentos d
    set tercero_autorizado_id = nuevo, metadata = d.metadata - 'historial'
    from tipos_documento t
    where t.id = d.tipo_documento_id
      and t.pago_tercero is not null
      and d.propietario_id = r.propietario_id
      and split_part(d.metadata->>'archivo_original', '/', 1) = r.placa;
  end loop;
end $$;
