// ============================================================
// PÁGINA: /admin/whatsapp — Simulador del chatbot de WhatsApp (solo admin)
// Conversa con el bot tal como lo haría un tercero, pero en modo ENSAYO:
// no se envía nada por WhatsApp ni se guarda nada en la base
// (ver /api/whatsapp/simular y lib/whatsapp/ensayo.js).
// ============================================================
'use client';

import { useEffect, useRef, useState } from 'react';

// *negrita* de WhatsApp -> <strong>
function conFormato(texto) {
  return String(texto || '')
    .split(/(\*[^*\n]+\*)/g)
    .map((parte, i) => (/^\*[^*\n]+\*$/.test(parte) ? <strong key={i}>{parte.slice(1, -1)}</strong> : parte));
}

export default function PaginaSimuladorWhatsapp() {
  const [conversacion, setConversacion] = useState(null);
  const [mensajes, setMensajes] = useState([]);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const fin = useRef(null);

  useEffect(() => {
    fin.current?.scrollIntoView({ behavior: 'smooth' });
  }, [mensajes]);

  async function enviar(mensaje, etiqueta) {
    setError('');
    setEnviando(true);
    setMensajes((m) => [...m, { de: 'persona', texto: etiqueta ?? mensaje.texto }]);
    try {
      const resp = await fetch('/api/whatsapp/simular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversacion, mensaje }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'No se pudo simular.');
      setConversacion(data.conversacion);
      setMensajes((m) => [...m, ...data.salidas.map((s) => ({ de: 'bot', ...s }))]);
    } catch (err) {
      setError(err.message);
    } finally {
      setEnviando(false);
    }
  }

  function enviarTexto(e) {
    e.preventDefault();
    if (!texto.trim()) return;
    enviar({ tipo: 'texto', texto: texto.trim() });
    setTexto('');
  }

  function reiniciar() {
    setConversacion(null);
    setMensajes([]);
    setError('');
  }

  return (
    <div className="container py-4" style={{ maxWidth: 720 }}>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h4 className="mb-0">Simulador del chatbot de WhatsApp</h4>
        <button className="btn btn-sm btn-outline-secondary" onClick={reiniciar} disabled={enviando}>
          Reiniciar
        </button>
      </div>
      <div className="alert alert-info small py-2">
        <strong>Modo ensayo:</strong> no se envía nada por WhatsApp ni se guarda nada. Para probar <em>Mis documentos</em> usa la
        cédula <code>12345678</code> y la placa <code>ABC123</code>; la placa <code>AAA111</code> hace de placa ya registrada.
        Escribe <strong>hola</strong> para empezar.
      </div>

      <div className="border rounded p-3 mb-2" style={{ background: '#efeae2', height: '60vh', overflowY: 'auto' }}>
        {mensajes.map((m, i) => (
          <div key={i} className={`d-flex mb-2 ${m.de === 'persona' ? 'justify-content-end' : ''}`}>
            <div
              className="rounded px-3 py-2 shadow-sm"
              style={{ maxWidth: '85%', whiteSpace: 'pre-wrap', background: m.de === 'persona' ? '#d9fdd3' : '#fff', fontSize: 14 }}
            >
              {conFormato(m.texto)}
              {m.tipo === 'botones' && (
                <div className="d-flex flex-wrap gap-1 mt-2">
                  {m.botones.map((b) => (
                    <button
                      key={b.id}
                      className="btn btn-sm btn-outline-success"
                      disabled={enviando}
                      onClick={() => enviar({ tipo: 'boton', botonId: b.id, texto: b.titulo }, b.titulo)}
                    >
                      {b.titulo}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={fin} />
      </div>

      {error && <div className="alert alert-danger py-2">{error}</div>}

      <form onSubmit={enviarTexto} className="d-flex gap-2">
        <input
          className="form-control"
          placeholder="Escribe un mensaje..."
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          disabled={enviando}
        />
        <button className="btn btn-success" disabled={enviando}>
          Enviar
        </button>
      </form>
      <div className="d-flex gap-2 mt-2">
        <button className="btn btn-sm btn-outline-secondary" disabled={enviando} onClick={() => enviar({ tipo: 'imagen' }, '📷 (foto)')}>
          Enviar foto simulada
        </button>
        <button className="btn btn-sm btn-outline-secondary" disabled={enviando} onClick={() => enviar({ tipo: 'documento' }, '📎 (PDF)')}>
          Enviar PDF simulado
        </button>
      </div>
    </div>
  );
}
