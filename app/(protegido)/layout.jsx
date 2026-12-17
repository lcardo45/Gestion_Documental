// ============================================================
// LAYOUT DEL GRUPO (protegido)
// Envuelve TODO lo que esté dentro de app/(protegido)/ — hoy: la
// página de inicio, /dashboard y /admin/**. Esto es un Server
// Component (sin 'use client'), así que corre en el servidor ANTES
// de mandar cualquier HTML al navegador: si no hay sesión válida,
// redirige a /login sin que el usuario alcance a ver nada.
//
// OJO: esto es solo la primera capa (evita que alguien navegue por
// error a una pantalla interna sin sesión). La protección REAL está
// en cada ruta de la API (lib/auth.js -> requerirSesion), porque
// alguien podría llamar la API directamente sin pasar por esta
// página. Nunca confíes solo en la protección del lado del cliente.
// ============================================================
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obtenerSesionServerComponent } from '@/lib/auth';

export default async function LayoutProtegido({ children }) {
  const sesion = await obtenerSesionServerComponent(await cookies());

  if (!sesion) {
    redirect('/login');
  }

  return <>{children}</>;
}
