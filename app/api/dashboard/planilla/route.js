// ============================================================
// API: /api/dashboard/planilla
// "Planilla de control" del dashboard: una fila por vehículo con
// placa, conductor, propietario y sus documentos repartidos en 4 listas:
//   pendientes  -> obligatorios sin subir + subidos sin revisar
//   rechazados
//   aprobados   -> con los días que le quedan (si vence)
//   vencidos    -> con los días que lleva vencido
// Incluye los documentos del vehículo, del propietario y del conductor
// asignado. Cada documento con archivo trae su documento_id para abrirlo
// (/api/documentos/[id]/archivo). También la usa el perfil SST. Respeta el alcance del rol, el filtro regional y la barra
// de filtros (placa, negocio, categoría, tipo de documento, días).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { obtenerAlcance, aplicarAlcance, leerFiltroRegional, traerTodas } from '@/lib/alcance';
import { checklistVehiculos, diasRestantes } from '@/lib/documentos';
import { leerFiltrosDashboard, filtrarVehiculos } from '@/lib/filtrosDashboard';
import { puedeVerAntecedentes } from '@/lib/antecedentes';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function clasificar(fila) {
  const { tipo_documento: tipo, documento, revision } = fila;
  const dias = tipo.tiene_vencimiento && documento?.fecha_vencimiento ? diasRestantes(documento.fecha_vencimiento) : null;
  // Con archivo -> la planilla lo muestra como enlace (se abre en otra pestaña).
  // Los importados de la planilla vieja ("importado:") aún no tienen archivo.
  const conArchivo = documento && !String(documento.url_archivo || '').startsWith('importado:');
  const item = {
    tipo_documento_id: tipo.id,
    nombre: tipo.nombre,
    aplica_a: tipo.aplica_a,
    dias,
    documento_id: conArchivo ? documento.id : null,
  };

  switch (revision) {
    case 'falta':
      // Un documento opcional que no han subido no queda pendiente
      return tipo.obligatorio ? ['pendientes', { ...item, detalle: 'sin subir' }] : null;
    case 'por_aprobar':
      // Uno opcional subido (ej. "Otros soportes") tampoco deja el vehículo pendiente
      return tipo.obligatorio ? ['pendientes', { ...item, detalle: 'por revisar' }] : null;
    case 'rechazado':
      return ['rechazados', { ...item, detalle: documento?.observaciones || null }];
    case 'vencido':
      return ['vencidos', item];
    case 'aprobado':
      return ['aprobados', item];
    default:
      return null;
  }
}

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;
  // El PDF de antecedentes solo lo ven admin y Servicios ADM
  const verAntecedentes = puedeVerAntecedentes(sesion.perfil);

  try {
    const { searchParams } = new URL(request.url);
    const alcance = await obtenerAlcance(sesion.perfil, leerFiltroRegional(searchParams));
    const f = leerFiltrosDashboard(searchParams);

    const vehiculos = await traerTodas(() =>
      aplicarAlcance(
        filtrarVehiculos(
          supabaseAdmin
            .from('vehiculos')
            .select(
              'id, placa, tipo_vehiculo, estado_validacion, negocio_id, propietario_id, conductor_id, activo, validiti_pdf_ruta, ' +
                'conductores!conductor_id(nombre_completo, validiti_pdf_ruta), propietarios(nombre_completo, validiti_pdf_ruta), ' +
                'negocios(nombre, ciudad, area)'
            )
            .order('placa')
            .order('id'),
          f
        ),
        alcance
      )
    );

    const checklists = vehiculos.length ? await checklistVehiculos(vehiculos, { incluirConductor: true }) : new Map();

    const filas = [];
    for (const v of vehiculos) {
      const listas = { pendientes: [], rechazados: [], aprobados: [], vencidos: [] };
      for (const filaChecklist of checklists.get(v.id) || []) {
        if (f.tipoDocumentoIds.length && !f.tipoDocumentoIds.includes(filaChecklist.tipo_documento.id)) continue;
        // Conductor = propietario: el compartido (ej. la cédula) ya sale como del propietario
        if (filaChecklist.cubierto_por_propietario) continue;
        const r = clasificar(filaChecklist);
        if (!r) continue;
        const [lista, item] = r;
        // "Vence en (días)": solo los documentos con fecha dentro de esa ventana
        if (f.diasMax !== null && (item.dias === null || item.dias > f.diasMax)) continue;
        listas[lista].push(item);
      }
      listas.aprobados.sort((a, b) => (a.dias ?? 99999) - (b.dias ?? 99999));
      listas.vencidos.sort((a, b) => a.dias - b.dias);

      const total = Object.values(listas).reduce((s, l) => s + l.length, 0);
      if ((f.tipoDocumentoIds.length || f.diasMax !== null) && total === 0) continue;

      filas.push({
        vehiculo_id: v.id,
        placa: v.placa,
        etapa: v.estado_validacion,
        negocio: v.negocios ? `${v.negocios.nombre}${v.negocios.ciudad ? ` (${v.negocios.ciudad})` : ''}` : null,
        conductor: v.conductores?.nombre_completo || null,
        propietario: v.propietarios?.nombre_completo || null,
        spot: v.activo === false,
        // Hoja de vida = PDF de Validiti del grupo (vehículo, propietario o conductor)
        tiene_hdv: verAntecedentes && Boolean(v.validiti_pdf_ruta || v.propietarios?.validiti_pdf_ruta || v.conductores?.validiti_pdf_ruta),
        ...listas,
      });
    }

    // Primero lo que más atención necesita
    filas.sort(
      (a, b) =>
        b.vencidos.length - a.vencidos.length ||
        b.rechazados.length - a.rechazados.length ||
        b.pendientes.length - a.pendientes.length ||
        a.placa.localeCompare(b.placa)
    );

    const totales = filas.reduce(
      (t, fila) => {
        t.pendientes += fila.pendientes.length;
        t.rechazados += fila.rechazados.length;
        t.aprobados += fila.aprobados.length;
        t.vencidos += fila.vencidos.length;
        return t;
      },
      { vehiculos: filas.length, pendientes: 0, rechazados: 0, aprobados: 0, vencidos: 0 }
    );

    return NextResponse.json({ filas, totales });
  } catch (err) {
    console.error('Error en /api/dashboard/planilla:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
