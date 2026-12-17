// ============================================================
// Cliente de Supabase para uso EXCLUSIVO del backend.
//
// Usa la SUPABASE_SERVICE_ROLE_KEY, que tiene permisos totales
// (salta RLS). Por eso este archivo SOLO se debe importar desde
// código que corre en el servidor (API Routes, /app/api/**),
// NUNCA desde un componente de cliente ("use client").
//
// La variable de entorno NEXT_PUBLIC_* está pensada para el
// navegador; esta NO lleva ese prefijo justamente para que
// Next.js no la incluya en el bundle del cliente.
// ============================================================
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const FALTAN_VARIABLES =
  'Faltan variables de entorno SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY. Revisa tu archivo .env.local ' +
  '(en Vercel: Settings → Environment Variables, para el ambiente de este despliegue).';

// Sin variables NO se lanza el error al importar: el build de Next
// importa las rutas para "recolectar datos de página" y se caía entero
// (ej. un despliegue Preview sin las variables). El error salta al USAR
// el cliente, en la petición, con el mismo mensaje.
export const supabaseAdmin =
  supabaseUrl && supabaseServiceKey
    ? createClient(supabaseUrl, supabaseServiceKey, {
        auth: { persistSession: false }, // no necesitamos sesión de usuario en el backend
      })
    : new Proxy(
        {},
        {
          get() {
            throw new Error(FALTAN_VARIABLES);
          },
        }
      );
