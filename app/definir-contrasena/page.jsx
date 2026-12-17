// ============================================================
// PÁGINA: /definir-contrasena  (pública)
// A esta página llega el enlace del correo de invitación de Supabase:
//   /definir-contrasena#access_token=...&type=invite
// La persona elige su contraseña y queda lista para entrar en /login.
// El token viaja en el "#" de la URL (no llega a los logs del servidor);
// lo leemos aquí, lo borramos de la barra de direcciones y lo mandamos
// una sola vez a /api/auth/definir-contrasena.
// ============================================================
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { validarContrasena } from '@/lib/validaciones';
import Cargando from '@/components/Cargando';

export default function PaginaDefinirContrasena() {
  const [token, setToken] = useState(undefined); // undefined = leyendo el enlace
  const [errorEnlace, setErrorEnlace] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState(null); // correo de la cuenta cuando se guardó

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const query = new URLSearchParams(window.location.search);
    const descripcionError = hash.get('error_description') || query.get('error_description');
    const accessToken = hash.get('access_token');
    // Enlace con código de un solo uso (?token_hash=...&type=invite|recovery):
    // NO se verifica al abrir la página, sino al guardar (ver la API).
    const tokenHash = query.get('token_hash');
    const tipo = query.get('type');

    // Quitamos el token de la barra de direcciones (y del historial)
    if (window.location.hash || window.location.search) window.history.replaceState(null, '', window.location.pathname);

    if (descripcionError) {
      setErrorEnlace('El enlace venció o ya se usó. Pide al administrador que te envíe una invitación nueva.');
      setToken(null);
    } else if (tokenHash && ['invite', 'recovery'].includes(tipo)) {
      setToken({ token_hash: tokenHash, tipo });
    } else if (accessToken) {
      setToken({ access_token: accessToken });
    } else {
      setErrorEnlace('Esta página se abre desde el enlace del correo de invitación.');
      setToken(null);
    }
  }, []);

  async function guardar(e) {
    e.preventDefault();
    setError('');
    const errorValidacion = validarContrasena(contrasena);
    if (errorValidacion) return setError(errorValidacion);
    if (contrasena !== confirmacion) return setError('Las dos contraseñas no coinciden.');

    setEnviando(true);
    let resp;
    let data = {};
    try {
      resp = await fetch('/api/auth/definir-contrasena', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...token, contrasena }),
      });
      data = await resp.json().catch(() => ({}));
    } catch {
      setEnviando(false);
      return setError('No hay conexión con el servidor. Intenta de nuevo.');
    }
    setEnviando(false);
    if (!resp.ok) return setError(data.error || 'No se pudo guardar la contraseña.');
    setListo(data.correo || '');
  }

  return (
    <div className="container py-5" style={{ maxWidth: 420 }}>
      <h2 className="mb-4 text-center">Definir contraseña</h2>

      {token === undefined ? (
        <Cargando texto="Cargando..." />
      ) : listo !== null ? (
        <div className="card p-4 text-center">
          <div className="fs-1 mb-2">✅</div>
          <p className="mb-1">Tu contraseña quedó guardada.</p>
          {listo && <p className="text-muted small mb-3">Entra con el correo <strong>{listo}</strong>.</p>}
          <Link href="/login" className="btn btn-primary w-100">Ir a iniciar sesión</Link>
        </div>
      ) : errorEnlace ? (
        <div className="card p-4 text-center">
          <div className="alert alert-warning mb-3">{errorEnlace}</div>
          <Link href="/login" className="btn btn-outline-primary w-100">Ir a iniciar sesión</Link>
        </div>
      ) : (
        <form className="card p-4" onSubmit={guardar}>
          <p className="text-muted small">
            Elige la contraseña con la que vas a entrar. Mínimo 8 caracteres, con letras y números.
          </p>
          <div className="mb-3">
            <label className="form-label" htmlFor="dc-contrasena">Contraseña nueva</label>
            <input
              id="dc-contrasena"
              type="password"
              className="form-control"
              autoComplete="new-password"
              value={contrasena}
              onChange={(e) => setContrasena(e.target.value)}
              required
            />
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor="dc-confirmacion">Repite la contraseña</label>
            <input
              id="dc-confirmacion"
              type="password"
              className="form-control"
              autoComplete="new-password"
              value={confirmacion}
              onChange={(e) => setConfirmacion(e.target.value)}
              required
            />
          </div>
          {error && <div className="alert alert-danger py-2">{error}</div>}
          <button className="btn btn-primary w-100" type="submit" disabled={enviando}>
            {enviando ? 'Guardando...' : 'Guardar contraseña'}
          </button>
        </form>
      )}
    </div>
  );
}
