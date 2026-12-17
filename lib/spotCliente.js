// ============================================================
// lib/spotCliente.js — (navegador) Pasar a Spot / volver de Spot.
//
// Spot = vehículos o conductores que trabajan de vez en cuando (ej: un
// día al mes). Mientras están en Spot no salen en la plataforma ni se
// les envían alertas de vencimiento. Por eso, al pasarlos a Spot y al
// sacarlos, se muestra lo que tienen vencido: lo que haya que renovar
// antes de que vuelvan a trabajar.
// ============================================================

async function traerVencidos(url) {
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    const data = await resp.json();
    return resp.ok ? data.vencidos || [] : null;
  } catch {
    return null;
  }
}

function textoVencidos(vencidos) {
  if (vencidos === null) return 'No se pudo revisar si tiene documentos vencidos.';
  if (vencidos.length === 0) return '✓ No tiene documentos vencidos.';
  return (
    `⚠ Tiene ${vencidos.length} documento(s) vencido(s):\n` +
    vencidos.map((d) => `  • ${d.documento} (${d.de}) — vencido hace ${d.dias_vencido} día(s)`).join('\n')
  );
}

/** Pide el motivo para pasar a Spot mostrando los vencidos. null = cancelado. */
export async function pedirMotivoSpot(nombre, urlVencidos) {
  const vencidos = await traerVencidos(urlVencidos);
  return window.prompt(
    `Pasar ${nombre} a Spot. No aparecerá en la operación diaria ni recibirá alertas de vencimiento ` +
      `(se reactiva desde la pestaña "Spot").\n\n${textoVencidos(vencidos)}\n\nMotivo:`,
    ''
  );
}

/** Confirma la reactivación mostrando lo que se venció mientras estuvo en Spot. */
export async function confirmarSalirDeSpot(nombre, urlVencidos) {
  const vencidos = await traerVencidos(urlVencidos);
  return window.confirm(
    `Reactivar ${nombre}.\n\n${textoVencidos(vencidos)}` +
      (vencidos?.length ? '\n\nRenueva estos documentos antes de que vuelva a trabajar.' : '') +
      '\n\n¿Reactivar?'
  );
}
