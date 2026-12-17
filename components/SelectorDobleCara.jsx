// ============================================================
// COMPONENTE: Selector de documento de doble cara
// Pide el FRENTE y el REVERSO por separado; cuando están los dos, los
// une en un solo PDF (lib/unirCaras.js) y lo entrega con onListo(file).
// Se usa en el registro público y en los checklists del panel.
// ============================================================
'use client';

import { useState } from 'react';
import { unirCaras } from '@/lib/unirCaras';

export default function SelectorDobleCara({ nombre, onListo, onCancelar, deshabilitado = false, compacto = false }) {
  const [caras, setCaras] = useState({ frente: null, reverso: null });
  const [uniendo, setUniendo] = useState(false);
  const [error, setError] = useState('');

  async function elegir(cara, archivo) {
    if (!archivo) return;
    setError('');
    const nuevas = { ...caras, [cara]: archivo };
    setCaras(nuevas);
    if (!nuevas.frente || !nuevas.reverso) return;

    setUniendo(true);
    try {
      const pdf = await unirCaras(nuevas.frente, nuevas.reverso, nombre);
      setCaras({ frente: null, reverso: null });
      onListo(pdf);
    } catch (err) {
      setError(err.message || 'No se pudieron unir las dos caras.');
    } finally {
      setUniendo(false);
    }
  }

  const tamano = compacto ? 'btn-sm py-0' : 'btn-sm';

  const botonCara = (cara, texto) => (
    <label className={`btn ${tamano} mb-0 ${caras[cara] ? 'btn-success' : 'btn-outline-primary'}`} title={caras[cara]?.name || ''}>
      {caras[cara] ? `✓ ${texto}` : `${texto}`}
      <input
        type="file"
        hidden
        accept="image/*,.pdf"
        disabled={deshabilitado || uniendo}
        onChange={(e) => {
          elegir(cara, e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </label>
  );

  return (
    <div className={compacto ? 'mt-1' : ''}>
      <div className="d-flex flex-wrap align-items-center gap-1">
        {botonCara('frente', '1. Frente')}
        {botonCara('reverso', '2. Reverso')}
        {uniendo && <span className="small text-muted">Uniendo en un PDF...</span>}
        {onCancelar && !uniendo && (
          <button type="button" className={`btn btn-link ${tamano} text-muted`} onClick={onCancelar}>
            Cancelar
          </button>
        )}
      </div>
      {!compacto && (
        <div className="form-text">Toma una foto de cada cara; se unen automáticamente en un solo PDF.</div>
      )}
      {error && <div className="small text-danger mt-1">{error}</div>}
    </div>
  );
}
