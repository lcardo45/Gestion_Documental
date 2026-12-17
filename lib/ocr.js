// ============================================================
// SERVICIO DE OCR (extracción de fecha de vencimiento en documentos)
//
// Diseño: "estrategia intercambiable".
// - Por defecto usamos Tesseract.js (100% gratis, corre local,
//   sin límite de uso, pero con precisión media/baja en fotos
//   borrosas o mal iluminadas).
// - Si en el futuro quieren mejor precisión, solo hay que:
//     1) Poner OCR_PROVIDER=google-vision en el .env
//     2) Poner la API key de Google Vision
//   y el resto del código (rutas, formularios) NO cambia,
//   porque siempre llaman a extraerFechaVencimiento(...).
//
// IMPORTANTE: el OCR nunca es 100% confiable. Por eso guardamos
// "confianza_ocr" y "validado_por_humano" en la tabla documentos:
// la fecha extraída queda como sugerencia editable, y el admin
// la confirma en el panel de validación (Módulo 3).
// ============================================================

import { createWorker } from 'tesseract.js';

const PROVIDER = process.env.OCR_PROVIDER || 'tesseract';

// Tiempo máximo del OCR. En Vercel, Tesseract descarga el idioma en cada
// arranque y una foto de celular tarda mucho: sin este límite la subida
// terminaba en error 504. Si se pasa, el documento se guarda SIN fecha
// sugerida (se escribe a mano), igual que cuando el OCR no la encuentra.
const LIMITE_OCR_MS = { pdf: 15000, imagen: 20000 };
const SIN_RESULTADO = { fechaVencimiento: null, confianza: 0, textoCrudo: '' };

function conLimite(promesa, ms, alVencer) {
  let temporizador;
  const limite = new Promise((resolve) => {
    temporizador = setTimeout(() => {
      console.warn(`OCR: se pasó de ${ms / 1000} s; el documento queda sin fecha sugerida.`);
      alVencer?.();
      resolve(SIN_RESULTADO);
    }, ms);
  });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(temporizador));
}

/**
 * Extrae la fecha de vencimiento de un archivo de un documento.
 * @param {Buffer} fileBuffer - contenido del archivo
 * @param {boolean} esPdf - true si el archivo es un PDF (cambia la estrategia)
 * @returns {Promise<{fechaVencimiento: string|null, confianza: number, textoCrudo: string}>}
 */
export async function extraerFechaVencimiento(fileBuffer, esPdf = false) {
  if (esPdf) return conLimite(extraerSinLimite(fileBuffer, true), LIMITE_OCR_MS.pdf);
  // Tesseract: si se vence el tiempo, se apaga su worker para liberar la función
  const control = { cancelar: null };
  return conLimite(extraerSinLimite(fileBuffer, false, control), LIMITE_OCR_MS.imagen, () => {
    control.vencido = true;
    control.cancelar?.();
  });
}

async function extraerSinLimite(fileBuffer, esPdf, control) {
  // Los PDF necesitan su propio camino: Tesseract (y Leptonica, su motor
  // de lectura de imágenes) NO sabe leer PDFs directamente — intentarlo
  // revienta con una excepción. En vez de convertir el PDF a imagen (que
  // requeriría instalar herramientas pesadas como Ghostscript), leemos
  // el TEXTO que ya trae adentro el PDF (funciona de maravilla si es un
  // PDF "digital", como los que se descargan de portales oficiales de
  // SOAT/RUT/etc. — no funciona si es una foto escaneada metida en un PDF).
  if (esPdf) {
    return extraerDePdf(fileBuffer);
  }
  if (PROVIDER === 'google-vision') {
    return extraerConGoogleVision(fileBuffer);
  }
  return extraerConTesseract(fileBuffer, control);
}

// ------------------------------------------------------------
// PDFs: leemos el texto que el PDF ya trae adentro (sin OCR, sin
// convertir a imagen). Es rápido, gratis y más confiable que el OCR
// cuando funciona — el único caso en que no sirve es un PDF que es,
// en el fondo, solo una foto escaneada sin texto real.
// ------------------------------------------------------------
async function extraerDePdf(fileBuffer) {
  // Importamos el archivo interno (lib/pdf-parse.js) en vez del paquete
  // completo: el index.js de pdf-parse trae un bloque de "modo debug"
  // que a veces se activa por error al importarlo dentro de Next.js
  // (intenta leer un PDF de prueba que no existe en este proyecto).
  // Importando el módulo interno directo, nos saltamos ese problema.
  const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js');

  let textoCrudo = '';
  try {
    const resultado = await pdfParse(fileBuffer);
    textoCrudo = resultado.text || '';
  } catch (errorLectura) {
    // PDF corrupto, protegido con contraseña, u otro problema de lectura
    console.error('No se pudo leer el PDF:', errorLectura.message);
    return { fechaVencimiento: null, confianza: 0, textoCrudo: '' };
  }

  // Si casi no hay texto, es casi seguro un PDF "escaneado" (una imagen
  // metida en el PDF, sin texto real) — no hay nada que buscar ahí.
  if (textoCrudo.trim().length < 20) {
    return { fechaVencimiento: null, confianza: 0, textoCrudo };
  }

  const fecha = buscarFechaEnTexto(textoCrudo);
  return {
    fechaVencimiento: fecha,
    // Confianza más alta que el OCR de imagen: es texto real, no una
    // "adivinanza" visual, así que cuando encuentra algo es más confiable.
    confianza: fecha ? 0.85 : 0.3,
    textoCrudo,
  };
}

// ------------------------------------------------------------
// OPCIÓN GRATUITA: Tesseract.js
// ------------------------------------------------------------
async function extraerConTesseract(fileBuffer, control) {
  const worker = await createWorker('spa'); // idioma español
  if (control) control.cancelar = () => worker.terminate().catch(() => {});
  // El tiempo se venció mientras arrancaba: no seguimos
  if (control?.vencido) {
    await worker.terminate().catch(() => {});
    return SIN_RESULTADO;
  }
  try {
    const { data } = await worker.recognize(fileBuffer);
    const textoCrudo = data.text;
    const fecha = buscarFechaEnTexto(textoCrudo);
    return {
      fechaVencimiento: fecha,
      // Tesseract no da una "confianza de fecha" real, usamos el
      // promedio de confianza de las palabras como aproximación
      confianza: (data.confidence || 0) / 100,
      textoCrudo,
    };
  } finally {
    await worker.terminate();
  }
}

// ------------------------------------------------------------
// OPCIÓN PAGA (opcional, mejor precisión): Google Cloud Vision
// Requiere GOOGLE_VISION_API_KEY en el .env
// ------------------------------------------------------------
async function extraerConGoogleVision(fileBuffer) {
  const apiKey = process.env.GOOGLE_VISION_API_KEY;
  if (!apiKey) {
    throw new Error('GOOGLE_VISION_API_KEY no configurada. Revisa el .env.local');
  }

  const base64 = fileBuffer.toString('base64');
  const response = await fetch(
    `https://vision.googleapis.com/v1/images:annotate?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            image: { content: base64 },
            features: [{ type: 'TEXT_DETECTION' }],
          },
        ],
      }),
    }
  );

  const data = await response.json();
  const textoCrudo = data?.responses?.[0]?.fullTextAnnotation?.text || '';
  const fecha = buscarFechaEnTexto(textoCrudo);

  return {
    fechaVencimiento: fecha,
    confianza: fecha ? 0.9 : 0.3, // Google Vision es más confiable cuando encuentra texto
    textoCrudo,
  };
}

// ------------------------------------------------------------
// Utilidad compartida: busca patrones de fecha en el texto
// reconocido, priorizando líneas que digan "vence", "vencimiento",
// "válido hasta", etc.
// ------------------------------------------------------------
function buscarFechaEnTexto(texto) {
  if (!texto) return null;

  const lineas = texto.split('\n');
  const palabrasClave = ['vence', 'vencimiento', 'válido hasta', 'valido hasta', 'expira'];
  const regexFecha = /(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/;

  // 1) Buscar primero en líneas con palabra clave de vencimiento
  for (const linea of lineas) {
    const lineaLower = linea.toLowerCase();
    if (palabrasClave.some((p) => lineaLower.includes(p))) {
      for (const match of linea.matchAll(new RegExp(regexFecha, 'g'))) {
        const fecha = normalizarFecha(match);
        if (fecha) return fecha;
      }
    }
  }

  // 2) Si no encontró nada con palabra clave, toma la última fecha VÁLIDA
  //    del documento (suele ser la de vencimiento en SOAT/tecnomecánica)
  const todasLasFechas = [...texto.matchAll(new RegExp(regexFecha, 'g'))].map(normalizarFecha).filter(Boolean);
  return todasLasFechas.length > 0 ? todasLasFechas[todasLasFechas.length - 1] : null;
}

/**
 * dd/mm/aaaa -> 'aaaa-mm-dd', o null si no es una fecha real. El OCR lee
 * cosas como "25/22/2041" (mes 22): Postgres rechaza esa fecha y el
 * documento no se podía registrar (error 500 al subir).
 */
function normalizarFecha(match) {
  let [, dia, mes, anio] = match;
  if (anio.length === 2) anio = `20${anio}`;
  if (anio.length !== 4) return null;
  const [d, m, a] = [Number(dia), Number(mes), Number(anio)];
  if (a < 2000 || a > 2100 || m < 1 || m > 12 || d < 1) return null;
  const fecha = new Date(Date.UTC(a, m - 1, d));
  if (fecha.getUTCMonth() !== m - 1) return null; // ej. 31/02
  return `${anio}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; // ISO, compatible con Postgres date
}
