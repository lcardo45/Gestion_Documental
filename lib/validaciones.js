// ============================================================
// lib/validaciones.js — Reglas de los campos de formularios.
// Se usa en el navegador (para no dejar escribir caracteres inválidos)
// Y en las APIs (para que nadie se salte la regla llamando la API
// directamente). Sin dependencias de servidor: sirve en ambos lados.
// ============================================================

import { ciudadOficial } from './ciudades';

const LETRAS = "A-Za-zÁÉÍÓÚÜÑáéíóúüñ";

// ---------- Limpieza mientras se escribe ----------
export const limpiar = {
  /** Solo dígitos, con longitud máxima */
  digitos: (v, max) => String(v ?? '').replace(/\D/g, '').slice(0, max),
  /** Nombres de persona: letras, espacios, punto, guion y apóstrofo */
  nombre: (v) =>
    String(v ?? '')
      .replace(new RegExp(`[^${LETRAS} .'-]`, 'g'), '')
      .replace(/\s{2,}/g, ' ')
      .replace(/^\s+/, '')
      .slice(0, 80),
  /** Ciudad: letras y espacios */
  ciudad: (v) =>
    String(v ?? '')
      .replace(new RegExp(`[^${LETRAS} .-]`, 'g'), '')
      .replace(/\s{2,}/g, ' ')
      .replace(/^\s+/, '')
      .slice(0, 50),
  /** Placa: mayúsculas y números, sin espacios ni guiones */
  placa: (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
  /** Correo: sin espacios, en minúscula */
  correo: (v) => String(v ?? '').replace(/\s/g, '').toLowerCase().slice(0, 120),
  /** Texto corto (marca, línea): letras, números y espacios */
  textoCorto: (v, max = 40) =>
    String(v ?? '')
      .replace(new RegExp(`[^${LETRAS}0-9 .-]`, 'g'), '')
      .replace(/\s{2,}/g, ' ')
      .slice(0, max),
};

export const LONGITUD = {
  cedula: { min: 5, max: 10 },
  telefono: 10,
  kilometraje: 7,
  anio: 4,
};

// ---------- Validación al enviar (devuelven '' si está bien) ----------
export function validarCedula(v, etiqueta = 'El número de documento') {
  const s = String(v ?? '');
  if (!/^\d+$/.test(s)) return `${etiqueta} solo debe tener números.`;
  if (s.length < LONGITUD.cedula.min || s.length > LONGITUD.cedula.max) {
    return `${etiqueta} debe tener entre ${LONGITUD.cedula.min} y ${LONGITUD.cedula.max} dígitos.`;
  }
  return '';
}

export function validarTelefono(v, etiqueta = 'El teléfono') {
  const s = String(v ?? '');
  if (!/^3\d{9}$/.test(s)) return `${etiqueta} debe ser un celular de 10 dígitos que empiece por 3.`;
  return '';
}

export function validarNombre(v, etiqueta = 'El nombre') {
  const s = String(v ?? '').trim();
  if (s.length < 3 || !new RegExp(`^[${LETRAS} .'-]+$`).test(s)) return `${etiqueta} solo debe tener letras.`;
  return '';
}

/** Contraseña: mínimo 8 caracteres, con al menos una letra y un número */
export function validarContrasena(v) {
  const s = String(v ?? '');
  if (s.length < 8) return 'La contraseña debe tener mínimo 8 caracteres.';
  if (s.length > 72) return 'La contraseña es demasiado larga (máximo 72 caracteres).';
  if (!/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(s) || !/\d/.test(s)) return 'La contraseña debe tener letras y números.';
  return '';
}

/** La ciudad debe ser una de la lista (lib/ciudades.js), no texto libre */
export function validarCiudad(v, etiqueta = 'La ciudad de residencia') {
  if (!ciudadOficial(v)) return `${etiqueta}: selecciónala de la lista.`;
  return '';
}

export function validarCorreo(v, { obligatorio = false } = {}) {
  const s = String(v ?? '').trim();
  if (!s) return obligatorio ? 'El correo es obligatorio.' : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return 'El correo no es válido.';
  return '';
}

// Placas colombianas: carro ABC123, moto ABC12D (o antigua ABC12), remolque R12345 / S12345
export function validarPlaca(v) {
  const s = String(v ?? '');
  if (!/^([A-Z]{3}\d{3}|[A-Z]{3}\d{2}[A-Z]?|[RS]\d{5})$/.test(s)) {
    return 'La placa no es válida (ej: ABC123, motos ABC12D, remolques R12345).';
  }
  return '';
}

/** Fecha de expedición de la cédula: AAAA-MM-DD, no futura y desde 1940. */
export function validarFechaExpedicion(v, etiqueta = 'La fecha de expedición de la cédula') {
  const s = String(v ?? '').trim();
  if (!s) return `${etiqueta} es obligatoria.`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T00:00:00`).getTime())) {
    return `${etiqueta} no es válida.`;
  }
  const hoy = new Date().toISOString().slice(0, 10);
  if (s > hoy) return `${etiqueta} no puede ser futura.`;
  if (s < '1940-01-01') return `${etiqueta} no es válida.`;
  return '';
}

/** Ejecuta varias validaciones y devuelve el primer error (o ''). */
export function primerError(...errores) {
  return errores.find(Boolean) || '';
}
