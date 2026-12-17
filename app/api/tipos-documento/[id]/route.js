// ============================================================
// API: /api/tipos-documento/[id]   (solo admin)
// PATCH -> cambia cómo se maneja un tipo de documento:
//   tiene_vencimiento  (bool)  false = nunca vence (ej: contrato)
//   dias_alerta_previa (1-365) avisar X días antes de vencer
//   obligatorio        (bool)
//   doble_cara         (bool)  se piden frente y reverso y se unen en un PDF
// Después recalcula el estado (vigente / por vencer / vencido) de los
// documentos ya cargados, para que el cambio se vea de inmediato en el
// dashboard, los checklists y las alertas.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  const body = await request.json().catch(() => ({}));
  const cambios = {};

  if ('tiene_vencimiento' in body) {
    if (typeof body.tiene_vencimiento !== 'boolean') return NextResponse.json({ error: 'Valor inválido para "vence".' }, { status: 400 });
    cambios.tiene_vencimiento = body.tiene_vencimiento;
  }
  if ('obligatorio' in body) {
    if (typeof body.obligatorio !== 'boolean') return NextResponse.json({ error: 'Valor inválido para "obligatorio".' }, { status: 400 });
    cambios.obligatorio = body.obligatorio;
  }
  if ('doble_cara' in body) {
    if (typeof body.doble_cara !== 'boolean') return NextResponse.json({ error: 'Valor inválido para "doble cara".' }, { status: 400 });
    cambios.doble_cara = body.doble_cara;
  }
  if ('dias_alerta_previa' in body) {
    const dias = Number(body.dias_alerta_previa);
    if (!Number.isInteger(dias) || dias < 1 || dias > 365) {
      return NextResponse.json({ error: 'Los días de aviso deben estar entre 1 y 365.' }, { status: 400 });
    }
    cambios.dias_alerta_previa = dias;
  }
  if (Object.keys(cambios).length === 0) return NextResponse.json({ error: 'No hay cambios.' }, { status: 400 });

  const { data: tipo, error } = await supabaseAdmin
    .from('tipos_documento')
    .update(cambios)
    .eq('id', params.id)
    .select()
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!tipo) return NextResponse.json({ error: 'Tipo de documento no encontrado.' }, { status: 404 });

  // Recalcula vigente / por vencer / vencido con la nueva regla
  let recalculados = null;
  if ('tiene_vencimiento' in cambios || 'dias_alerta_previa' in cambios) {
    const { data, error: errorRefresco } = await supabaseAdmin.rpc('refrescar_estados_documentos');
    if (errorRefresco) console.error('No se pudieron recalcular los estados:', errorRefresco.message);
    else recalculados = data;
  }

  return NextResponse.json({ tipo, recalculados });
}
