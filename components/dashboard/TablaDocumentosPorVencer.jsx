// ============================================================
// COMPONENTE: Tabla de documentos por vencer
// Placa, tipo de documento y días restantes, con color según urgencia
// (rojo si ya venció, amarillo si vence pronto). En el dashboard va en
// versión compacta, a la derecha de las gráficas.
// ============================================================
'use client';

const ROL = { vehiculo: 'vehículo', propietario: 'propietario', conductor: 'conductor' };

export default function TablaDocumentosPorVencer({ documentos, compacta = false }) {
  if (!documentos || documentos.length === 0) {
    return <div className="alert alert-success mb-0 small">No hay documentos vencidos ni por vencer.</div>;
  }

  return (
    <div className="table-responsive" style={compacta ? { maxHeight: 300, overflowY: 'auto' } : undefined}>
      <table className={`table table-sm table-hover align-middle mb-0 ${compacta ? 'small' : ''}`}>
        <thead className="table-light" style={compacta ? { position: 'sticky', top: 0, zIndex: 1 } : undefined}>
          <tr>
            <th>Placa</th>
            <th>Documento</th>
            {!compacta && <th>Negocio</th>}
            {!compacta && <th>Vence</th>}
            <th className="text-end">Días</th>
          </tr>
        </thead>
        <tbody>
          {documentos.map((d) => (
            <tr key={d.documento_id}>
              <td className="text-nowrap"><strong>{d.placa || '—'}</strong></td>
              <td>
                {d.tipo_documento}
                {compacta && d.aplica_a && (
                  <div className="text-muted" style={{ fontSize: '0.7rem' }}>
                    {ROL[d.aplica_a] || d.aplica_a}{d.responsable ? ` · ${d.responsable}` : ''}
                  </div>
                )}
              </td>
              {!compacta && <td>{d.negocio || 'Sin negocio fijo'}</td>}
              {!compacta && <td>{d.fecha_vencimiento}</td>}
              <td className="text-end text-nowrap">
                <span
                  className={`badge ${d.dias_restantes < 0 ? 'bg-danger' : 'bg-warning text-dark'}`}
                  title={`Vence: ${d.fecha_vencimiento}`}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {d.dias_restantes < 0 ? `-${Math.abs(d.dias_restantes)} d` : `${d.dias_restantes} d`}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
