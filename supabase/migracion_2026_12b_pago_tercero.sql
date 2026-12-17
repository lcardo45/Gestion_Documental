-- ============================================================
-- Migración 2026-12b: pago a un tercero autorizado
--
-- En la ficha del propietario se pregunta "¿El pago se hace a un
-- tercero?" (propietarios.tiene_tercero_autorizado). Si la respuesta es
-- SÍ:
--   - Al PROPIETARIO se le piden además la carta autenticada de
--     autorización de pago a tercero y el formato de receptor de pago.
--   - Al TERCERO se le pide casi lo mismo que al propietario: cédula,
--     RUT, certificado bancario, autorización de datos, declaración de
--     cumplimiento y contrato. NO se le piden la carta autenticada ni el
--     formato de receptor (esos son del propietario).
-- Si es NO, ninguno de esos documentos se pide ni se muestra (antes la
-- cédula y el RUT del tercero salían siempre como opcionales).
--
-- tipos_documento.pago_tercero:
--   null          -> se pide siempre (lo normal)
--   'propietario' -> del propietario, solo si paga a un tercero
--   'tercero'     -> del tercero autorizado, solo si paga a un tercero
-- Los documentos del tercero se guardan con el propietario_id (como
-- hasta ahora), así que SIEMPRE los aprueba un administrador y, si se
-- rechaza uno, el registro pasa a Rechazados igual que con el propietario.
-- ============================================================

alter table tipos_documento add column if not exists pago_tercero text;
alter table tipos_documento drop constraint if exists tipos_documento_pago_tercero_check;
alter table tipos_documento add constraint tipos_documento_pago_tercero_check
  check (pago_tercero is null or pago_tercero in ('propietario', 'tercero'));

-- 1. Del propietario, solo cuando paga a un tercero (y entonces obligatorios)
update tipos_documento
set pago_tercero = 'propietario', obligatorio = true
where aplica_a = 'propietario'
  and nombre in ('Carta autenticada autorización pago a tercero', 'Formato de receptor de pago');

-- 2. Los del tercero que ya existían
update tipos_documento
set pago_tercero = 'tercero', obligatorio = true
where aplica_a = 'propietario'
  and nombre in ('Fotocopia de la cédula (tercero autorizado)', 'RUT vigente (tercero autorizado)');

-- 3. Los nuevos del tercero: copia de los del propietario (mismos días de
--    alerta, vencimiento y doble cara), con "(tercero autorizado)"
insert into tipos_documento
  (nombre, aplica_a, dias_alerta_previa, tiene_vencimiento, obligatorio, aplica_auxiliar, activo, doble_cara, pago_tercero)
select base.nombre || ' (tercero autorizado)', 'propietario', base.dias_alerta_previa, base.tiene_vencimiento,
       true, base.aplica_auxiliar, true, base.doble_cara, 'tercero'
from tipos_documento base
where base.aplica_a = 'propietario'
  and base.nombre in (
    'Certificado de cuenta bancaria',
    'Autorización tratamiento de datos firmada',
    'Declaración de cumplimiento',
    'Contrato encargo a terceros firmado'
  )
on conflict (nombre, aplica_a) do update set pago_tercero = 'tercero', activo = true;

-- 4. Soportes del tercero que los cargues masivos dejaron en "Otros
--    soportes" pasan a su tipo nuevo
update documentos d
set tipo_documento_id = (select id from tipos_documento
                         where aplica_a = 'propietario' and nombre = 'Autorización tratamiento de datos firmada (tercero autorizado)')
where d.propietario_id is not null
  and d.tipo_documento_id = (select id from tipos_documento where aplica_a = 'propietario' and nombre = 'Otros soportes')
  and d.metadata->>'detalle' = 'Autorización de datos del tercero autorizado';

update documentos d
set tipo_documento_id = (select id from tipos_documento
                         where aplica_a = 'propietario' and nombre = 'Declaración de cumplimiento (tercero autorizado)')
where d.propietario_id is not null
  and d.tipo_documento_id = (select id from tipos_documento where aplica_a = 'propietario' and nombre = 'Otros soportes')
  and d.metadata->>'detalle' = 'Declaración del apoderado (tercero autorizado)';

-- 5. Propietarios que ya tienen algún documento de pago a tercero: se
--    marcan "paga a un tercero" para que no pierdan esos documentos de vista
update propietarios p
set tiene_tercero_autorizado = true
where coalesce(p.tiene_tercero_autorizado, false) = false
  and exists (
    select 1
    from documentos d
    join tipos_documento t on t.id = d.tipo_documento_id
    where d.propietario_id = p.id and t.pago_tercero is not null
  );
