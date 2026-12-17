// ============================================================
// COMPONENTE: /components/dashboard/MapaViajes.jsx
// Visualizador geográfico interactivo con íconos de Vehículo y Fábrica
// ============================================================
'use client';

import { useEffect, useRef } from 'react';

// Los textos vienen de ControlT y de la base: se escapan antes de
// meterlos en el HTML del mapa (evita que un texto ejecute código)
function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export default function MapaViajes({ viaje }) {
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);

  useEffect(() => {
    if (!viaje || !viaje.posicionActual || !viaje.posicionDestino || !mapRef.current) return;

    // 1. Cargar CSS de Leaflet de forma dinámica si no existe
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      // Integridad: si el CDN entregara otro archivo, el navegador no lo usa
      link.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
      link.crossOrigin = '';
      document.head.appendChild(link);
    }

    const scriptId = 'leaflet-js';

    // 2. Función para inicializar o actualizar el mapa
    const renderizarMapa = () => {
      if (!window.L || !mapRef.current) return;

      // Destruir mapa previo si existía al cambiar de vehículo
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }

      const latVeh = viaje.posicionActual.lat;
      const lngVeh = viaje.posicionActual.lng;
      const latDest = viaje.posicionDestino.lat;
      const lngDest = viaje.posicionDestino.lng;

      // Crear instancia de Leaflet
      const map = window.L.map(mapRef.current);
      mapInstanceRef.current = map;

      // Capa base de OpenStreetMap
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 18,
      }).addTo(map);

      // --- ÍCONO 1: VEHÍCULO (CARRITO / CAMIÓN) ---
      const iconoVehiculo = window.L.divIcon({
        className: 'custom-icon-vehiculo',
        html: `
          <div style="
            background: #0d6efd;
            color: white;
            width: 42px;
            height: 42px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 22px;
            box-shadow: 0 4px 10px rgba(0,0,0,0.35);
            border: 3px solid white;
          ">🚛</div>`,
        iconSize: [42, 42],
        iconAnchor: [21, 21],
      });

      // --- ÍCONO 2: DESTINO (FÁBRICA / CEDI) ---
      const iconoDestino = window.L.divIcon({
        className: 'custom-icon-destino',
        html: `
          <div style="
            background: #dc3545;
            color: white;
            width: 42px;
            height: 42px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 22px;
            box-shadow: 0 4px 10px rgba(0,0,0,0.35);
            border: 3px solid white;
          ">🏭</div>`,
        iconSize: [42, 42],
        iconAnchor: [21, 21],
      });

      // Marcador del Vehículo
      window.L.marker([latVeh, lngVeh], { icon: iconoVehiculo })
        .addTo(map)
        .bindPopup(`
          <div style="font-family: sans-serif; padding: 2px;">
            <strong style="color: #0d6efd; font-size: 14px;">Vehículo: ${esc(viaje.placa)}</strong><br/>
            <small><b>Conductor:</b> ${esc(viaje.conductor)}</small><br/>
            <small><b>Estado:</b> ${esc(viaje.estadoViaje)}</small>
          </div>
        `);

      // Marcador del Destino / Fábrica
      window.L.marker([latDest, lngDest], { icon: iconoDestino })
        .addTo(map)
        .bindPopup(`
          <div style="font-family: sans-serif; padding: 2px;">
            <strong style="color: #dc3545; font-size: 14px;">Destino: ${esc(viaje.destinoNombre)}</strong><br/>
            <small><b>Faltan:</b> ${esc(viaje.distanciaRestanteKm)} km para llegar</small>
          </div>
        `);

      // Línea trazada entre ambos puntos (Trayecto estimado)
      window.L.polyline(
        [
          [latVeh, lngVeh],
          [latDest, lngDest],
        ],
        {
          color: '#0d6efd',
          weight: 3,
          opacity: 0.8,
          dashArray: '8, 8', // Trazado punteado
        }
      ).addTo(map);

      // --- ENCUADRE AUTOMÁTICO DE AMBOS PUNTOS ---
      const bounds = window.L.latLngBounds([
        [latVeh, lngVeh],
        [latDest, lngDest],
      ]);
      map.fitBounds(bounds, { padding: [50, 50] });
    };

    // 3. Cargar el JS de Leaflet si no está en la ventana
    if (window.L) {
      renderizarMapa();
    } else if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
      script.crossOrigin = '';
      script.onload = renderizarMapa;
      document.head.appendChild(script);
    } else {
      document.getElementById(scriptId).addEventListener('load', renderizarMapa);
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [viaje]);

  return (
    <div
      ref={mapRef}
      style={{ width: '100%', height: '380px', borderRadius: '10px' }}
      className="border shadow-sm overflow-hidden"
    />
  );
}