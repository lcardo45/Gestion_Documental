// ============================================================
// PÁGINA: /login
// Acceso para perfiles internos (admin/auxiliar). Los dueños
// externos de vehículos NUNCA pasan por aquí — ellos usan /registro,
// que sigue siendo público.
// ============================================================
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function PaginaLogin() {
  const router = useRouter();
  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function iniciarSesion(e) {
    e.preventDefault();
    setError('');
    setEnviando(true);

    let resp;
    let data = {};
    try {
      resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correo, contrasena }),
      });
      // Si el servidor falla puede responder sin cuerpo: no reventamos aquí
      data = await resp.json().catch(() => ({}));
    } catch {
      setEnviando(false);
      return setError('No hay conexión con el servidor. Intenta de nuevo.');
    }
    setEnviando(false);

    if (!resp.ok) return setError(data.error || 'No se pudo iniciar sesión.');
    router.push('/dashboard');
    router.refresh();
  }

  return (
    <div className="container py-5" style={{ maxWidth: 380 }}>
      <h2 className="mb-4 text-center">Iniciar sesión</h2>
      <form className="card p-4" onSubmit={iniciarSesion}>
        <div className="mb-3">
          <label className="form-label">Correo</label>
          <input
            type="email"
            className="form-control"
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            required
          />
        </div>
        <div className="mb-3">
          <label className="form-label">Contraseña</label>
          <input
            type="password"
            className="form-control"
            value={contrasena}
            onChange={(e) => setContrasena(e.target.value)}
            required
          />
        </div>
        {error && <div className="alert alert-danger py-2">{error}</div>}
        <button className="btn btn-primary w-100" type="submit" disabled={enviando}>
          {enviando ? 'Entrando...' : 'Entrar'}
        </button>
      </form>
      <p className="text-center small text-muted mt-3">
        ¿Eres propietario de un vehículo y no tienes usuario?{' '}
        <a href="/registro">Registra tu vehículo aquí</a>
      </p>
    </div>
  );
}
