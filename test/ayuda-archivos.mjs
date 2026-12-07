// Fabrica archivos de prueba reales (Word, Excel, PowerPoint, PDF, PNG) sin librerías.
import zlib from 'node:zlib'

const TABLA = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (b) => {
  let c = 0xffffffff
  for (const x of b) c = TABLA[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// Zip con compresión deflate (como los de Office).
export function zipDeflate(archivos) {
  const locales = []
  const central = []
  let pos = 0
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const datos = Buffer.from(contenido, 'utf8')
    const comp = zlib.deflateRawSync(datos)
    const n = Buffer.from(nombre)
    const h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50, 0)
    h.writeUInt16LE(20, 4)
    h.writeUInt16LE(8, 8)
    h.writeUInt32LE(crc32(datos), 14)
    h.writeUInt32LE(comp.length, 18)
    h.writeUInt32LE(datos.length, 22)
    h.writeUInt16LE(n.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE(20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(8, 10)
    c.writeUInt32LE(crc32(datos), 16)
    c.writeUInt32LE(comp.length, 20)
    c.writeUInt32LE(datos.length, 24)
    c.writeUInt16LE(n.length, 28)
    c.writeUInt32LE(pos, 42)
    locales.push(h, n, comp)
    central.push(c, n)
    pos += 30 + n.length + comp.length
  }
  const cen = Buffer.concat(central)
  const fin = Buffer.alloc(22)
  fin.writeUInt32LE(0x06054b50, 0)
  fin.writeUInt16LE(Object.keys(archivos).length, 8)
  fin.writeUInt16LE(Object.keys(archivos).length, 10)
  fin.writeUInt32LE(cen.length, 12)
  fin.writeUInt32LE(pos, 16)
  return Buffer.concat([...locales, cen, fin])
}

export const docx = () =>
  zipDeflate({
    'word/document.xml':
      '<w:document><w:body><w:p><w:r><w:t>Reporte de sucursal Centro</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Pantalla A15</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>$1,250 &amp; IVA</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      '</w:body></w:document>',
  })

export const xlsx = () =>
  zipDeflate({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Inventario" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Modelo</t></si><si><t>Existencias</t></si><si><t>A15</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>7</v></c></row></sheetData></worksheet>',
  })

export const pptx = () =>
  zipDeflate({
    'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Metas de diciembre</a:t></a:r></a:p></p:sld>',
    'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Junta mensual</a:t></a:r></a:p></p:sld>',
  })

// PDF de una página con texto (offsets correctos).
export function pdf(texto = 'Factura 123 por 4500 pesos de la sucursal Norte') {
  const flujo = `BT /F1 12 Tf 50 750 Td (${texto}) Tj ET`
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${flujo.length} >>\nstream\n${flujo}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let s = '%PDF-1.4\n'
  const offs = []
  objetos.forEach((o, i) => {
    offs.push(s.length)
    s += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = s.length
  s += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`
  s += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(s, 'latin1')
}

// PNG de 1x1 válido.
export const png = () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
