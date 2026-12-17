// ============================================================
// API: /api/publico/buscar-flota/route.js
// Permite consultar los documentos requeridos por Placa y Documento
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { documentoPublico, esAutorizacionDatos, traerAutorizacionesEnLinea } from '@/lib/documentos';
import { crearPaseCarga } from '@/lib/paseCarga';
import { limitarPorIp } from '@/lib/limiteIntentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const bloqueo = await limitarPorIp(request, 'buscar-flota', 20, 15);
  if (bloqueo) return bloqueo;
  try {
    const { numero_documento, placa } = await request.json();

    if (!numero_documento || !placa) {
      return NextResponse.json(
        { error: 'Debes proporcionar la cédula/NIT y la placa.' },
        { status: 400 }
      );
    }

    const placaClean = placa.toUpperCase().replace(/\s/g, '');
    const docClean = numero_documento.trim();

    // 1. Buscar el vehículo por placa
    const { data: vehiculo, error: errorVehiculo } = await supabaseAdmin
      .from('vehiculos')
      .select('id, placa, tipo_vehiculo, conductor_id, propietario_id, conductores!conductor_id(nombre_completo, numero_documento), propietarios(nombre_completo, numero_documento)')
      .eq('placa', placaClean)
      .maybeSingle();

    // 2. La cédula/NIT debe ser la del conductor o la del propietario.
    // Un solo mensaje para "no existe la placa" y "no coincide": así no se
    // puede averiguar qué placas están registradas.
    const coincide =
      vehiculo &&
      !errorVehiculo &&
      (vehiculo.conductores?.numero_documento === docClean || vehiculo.propietarios?.numero_documento === docClean);
    if (!coincide) {
      return NextResponse.json(
        { error: 'La placa y el número de documento no coinciden con nuestros registros.' },
        { status: 404 }
      );
    }

    // 3. Obtener los tipos de documentos configurados
    const { data: tiposDoc } = await supabaseAdmin.from('tipos_documento').select('*');

    // ¿Este vehículo le paga a un tercero? (si la migración 2026-12c no ha corrido, no)
    const { data: conTercero } = await supabaseAdmin
      .from('vehiculos')
      .select('tercero_autorizado_id')
      .eq('id', vehiculo.id)
      .maybeSingle();
    const terceroId = conTercero?.tercero_autorizado_id || null;

    // 4. Obtener documentos cargados asociados
    const { data: docsCargados } = await supabaseAdmin
      .from('documentos')
      .select('*')
      .or(
        `vehiculo_id.eq.${vehiculo.id},` +
        (vehiculo.conductor_id ? `conductor_id.eq.${vehiculo.conductor_id},` : '') +
        (vehiculo.propietario_id ? `propietario_id.eq.${vehiculo.propietario_id}` : '')
      );

    // ¿El propietario aceptó la autorización de datos en línea? Entonces no
    // se le pide el documento firmado (tampoco como conductor, si es la
    // misma persona). El conductor que es otra persona sí la sube firmada.
    const aceptoEnLinea =
      vehiculo.propietario_id &&
      (await traerAutorizacionesEnLinea([vehiculo.propietario_id])).has(vehiculo.propietario_id);
    const conductorEsPropietario =
      vehiculo.conductores?.numero_documento &&
      vehiculo.conductores.numero_documento === vehiculo.propietarios?.numero_documento;
    const cubiertaEnLinea = (t) =>
      aceptoEnLinea && esAutorizacionDatos(t) && (t.aplica_a === 'propietario' || (t.aplica_a === 'conductor' && conductorEsPropietario));

    // 5. Armar checklist
    // Los tipos inactivos (ej. la encuesta de persona natural) ya no se piden;
    // los de pago a tercero, solo si este vehículo le paga a un tercero (y
    // son los de ESE tercero)
    const checklist = (tiposDoc || [])
      .filter((t) => t.activo !== false)
      .filter((t) => !t.pago_tercero || terceroId)
      .filter((t) => !cubiertaEnLinea(t))
      .map((tipo) => {
      let entidad_id = null;
      if (tipo.aplica_a === 'vehiculo') entidad_id = vehiculo.id;
      if (tipo.aplica_a === 'conductor') entidad_id = vehiculo.conductor_id;
      if (tipo.aplica_a === 'propietario') entidad_id = vehiculo.propietario_id;

      // El más reciente de ESTA entidad (ej: un SOAT vencido y su renovación)
      const columna = `${tipo.aplica_a}_id`;
      const docActual = (docsCargados || [])
        .filter((d) => d.tipo_documento_id === tipo.id && entidad_id && d[columna] === entidad_id)
        .filter((d) => !tipo.pago_tercero || d.tercero_autorizado_id === terceroId)
        .sort((a, b) => new Date(b.creado_en) - new Date(a.creado_en))[0];

      return {
        tipo_documento: tipo,
        // Sin url_archivo: esta respuesta es pública (solo se valida cédula + placa)
        documento_actual: documentoPublico(docActual),
        entidad_tipo: tipo.aplica_a,
        entidad_id,
        tercero_autorizado_id: tipo.pago_tercero ? terceroId : null,
      };
    });

    // Respuesta pública: solo lo que la página necesita mostrar
    // (antes se devolvía el vehículo completo con datos bancarios del propietario)
    return NextResponse.json({
      vehiculo: {
        id: vehiculo.id,
        placa: vehiculo.placa,
        tipo_vehiculo: vehiculo.tipo_vehiculo,
        conductor: vehiculo.conductores ? { nombre_completo: vehiculo.conductores.nombre_completo } : null,
        propietario: vehiculo.propietarios ? { nombre_completo: vehiculo.propietarios.nombre_completo } : null,
      },
      checklist,
      // Permite subir documentos de ESTE vehículo y sus personas (lib/paseCarga.js)
      pase_carga: crearPaseCarga([vehiculo.id, vehiculo.conductor_id, vehiculo.propietario_id]),
    });
  } catch (err) {
    console.error('Error en /api/publico/buscar-flota:', err);
    return NextResponse.json({ error: 'No se pudo consultar. Intenta de nuevo.' }, { status: 500 });
  }
}