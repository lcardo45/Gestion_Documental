// ============================================================
// Eliminar un documento desde el NAVEGADOR, con advertencia clara y
// motivo obligatorio. Lo registra /api/documentos/[id] (DELETE) en
// `documentos_eliminados` a nombre de quien lo hace.
//
//   const mensaje = await eliminarDocumento({ documentoId, nombre, deQuien });
//   -> null si la persona canceló; lanza Error si falló.
// ============================================================

export async function eliminarDocumento({ documentoId, nombre, deQuien }) {
  const confirmado = window.confirm(
    `⚠ ELIMINAR DOCUMENTO\n\n` +
      `Vas a eliminar definitivamente "${nombre}"${deQuien ? ` de ${deQuien}` : ''}.\n\n` +
      `• Se borra el archivo, su fecha de vencimiento y su aprobación.\n` +
      `• NO se puede deshacer: habría que volver a subirlo.\n` +
      `• Quedará registrado con tu nombre, la fecha y el motivo.\n\n` +
      `¿Deseas continuar?`
  );
  if (!confirmado) return null;

  const motivo = window.prompt(`Motivo de la eliminación de "${nombre}" (obligatorio):`, '');
  if (motivo === null) return null;
  if (motivo.trim().length < 3) throw new Error('No se eliminó: escribe el motivo de la eliminación.');

  const resp = await fetch(`/api/documentos/${documentoId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ motivo: motivo.trim() }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'No se pudo eliminar el documento.');
  return data.mensaje || 'Documento eliminado.';
}
