// ============================================================
// lib/excel.js — Descarga de tablas en Excel (.xlsx) desde el NAVEGADOR,
// sin librerías: arma el libro (XML de Office Open) y lo empaca en un
// ZIP sin compresión. Encabezado en negrita, primera fila fija, filtros
// y ancho de columnas.
//
// Uso:
//   descargarExcel('Vehiculos', [
//     { titulo: 'Placa', valor: (v) => v.placa },
//     { titulo: 'Km', valor: (v) => v.kilometraje_actual, tipo: 'numero' },
//   ], filas);
// El nombre del archivo lleva la fecha: Vehiculos_2026-11-27.xlsx
// ============================================================

// ---------------- ZIP (método "store") ----------------
const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLA_CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(archivos) {
  const codificar = new TextEncoder();
  const partes = [];
  const central = [];
  let desplazamiento = 0;

  for (const { nombre, contenido } of archivos) {
    const nombreBytes = codificar.encode(nombre);
    const datos = typeof contenido === 'string' ? codificar.encode(contenido) : contenido;
    const crc = crc32(datos);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nombres en UTF-8
    local.setUint16(8, 0, true); // sin compresión
    local.setUint32(14, crc, true);
    local.setUint32(18, datos.length, true);
    local.setUint32(22, datos.length, true);
    local.setUint16(26, nombreBytes.length, true);
    partes.push(new Uint8Array(local.buffer), nombreBytes, datos);

    const cab = new DataView(new ArrayBuffer(46));
    cab.setUint32(0, 0x02014b50, true);
    cab.setUint16(4, 20, true);
    cab.setUint16(6, 20, true);
    cab.setUint16(8, 0x0800, true);
    cab.setUint32(16, crc, true);
    cab.setUint32(20, datos.length, true);
    cab.setUint32(24, datos.length, true);
    cab.setUint16(28, nombreBytes.length, true);
    cab.setUint32(42, desplazamiento, true);
    central.push(new Uint8Array(cab.buffer), nombreBytes);

    desplazamiento += 30 + nombreBytes.length + datos.length;
  }

  const tamanoCentral = central.reduce((s, p) => s + p.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, archivos.length, true);
  fin.setUint16(10, archivos.length, true);
  fin.setUint32(12, tamanoCentral, true);
  fin.setUint32(16, desplazamiento, true);

  return new Blob([...partes, ...central, new Uint8Array(fin.buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

// ---------------- Libro de Excel ----------------
const escapar = (t) =>
  String(t)
    // Caracteres de control que el XML no admite
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function letraColumna(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function celda(ref, valor, { negrita = false, tipo } = {}) {
  const estilo = negrita ? ' s="1"' : '';
  if (valor === null || valor === undefined || valor === '') return `<c r="${ref}"${estilo}/>`;
  if (tipo === 'numero' || (typeof valor === 'number' && Number.isFinite(valor))) {
    const n = Number(valor);
    if (Number.isFinite(n)) return `<c r="${ref}"${estilo}><v>${n}</v></c>`;
  }
  if (typeof valor === 'boolean') valor = valor ? 'Sí' : 'No';
  return `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${escapar(valor)}</t></is></c>`;
}

function hojaXml(columnas, filas) {
  const anchos = columnas.map((c, i) => {
    if (c.ancho) return c.ancho;
    const largo = Math.max(String(c.titulo).length, ...filas.slice(0, 300).map((f) => String(f[i] ?? '').length));
    return Math.min(Math.max(largo + 2, 8), 60);
  });
  const ultima = `${letraColumna(columnas.length - 1)}${filas.length + 1}`;
  const encabezado = `<row r="1">${columnas.map((c, i) => celda(`${letraColumna(i)}1`, c.titulo, { negrita: true })).join('')}</row>`;
  const cuerpo = filas
    .map((f, r) => `<row r="${r + 2}">${f.map((v, i) => celda(`${letraColumna(i)}${r + 2}`, v, { tipo: columnas[i].tipo })).join('')}</row>`)
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${anchos.map((a, i) => `<col min="${i + 1}" max="${i + 1}" width="${a}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${encabezado}${cuerpo}</sheetData>` +
    `<autoFilter ref="A1:${ultima}"/>` +
    '</worksheet>'
  );
}

/**
 * Arma el .xlsx (Blob).
 * @param {string} nombreHoja
 * @param {{titulo: string, valor: (fila) => any, tipo?: 'numero', ancho?: number}[]} columnas
 * @param {object[]} registros
 */
export function crearExcel(nombreHoja, columnas, registros) {
  const filas = registros.map((r) => columnas.map((c) => c.valor(r)));
  const hoja = escapar(String(nombreHoja || 'Hoja1').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  return zip([
    {
      nombre: '[Content_Types].xml',
      contenido:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    },
    {
      nombre: '_rels/.rels',
      contenido:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    },
    {
      nombre: 'xl/workbook.xml',
      contenido:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${hoja}" sheetId="1" r:id="rId1"/></sheets>` +
        `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${hoja.replace(/'/g, "''")}'!$A$1:$${letraColumna(columnas.length - 1)}$${filas.length + 1}</definedName></definedNames>` +
        '</workbook>',
    },
    {
      nombre: 'xl/_rels/workbook.xml.rels',
      contenido:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    },
    {
      nombre: 'xl/styles.xml',
      contenido:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
        '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/><bgColor indexed="64"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
        '</styleSheet>',
    },
    { nombre: 'xl/worksheets/sheet1.xml', contenido: hojaXml(columnas, filas) },
  ]);
}

/** Fecha corta legible (aaaa-mm-dd) para las celdas. */
export function fechaExcel(valor) {
  if (!valor) return '';
  const s = String(valor);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const dos = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

/** Descarga el .xlsx en el navegador. */
export function descargarExcel(nombre, columnas, registros) {
  const blob = crearExcel(nombre, columnas, registros);
  const hoy = fechaExcel(new Date().toISOString());
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${String(nombre).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'datos'}_${hoy}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
