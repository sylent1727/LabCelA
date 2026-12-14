// Skills en el MISMO formato que Claude (carpeta con SKILL.md y frontmatter name/description),
// así que las de skills-equipo funcionan tal cual.
//
// AHORRO: al modelo solo se le manda el ÍNDICE (nombre + descripción en 1 línea). El SKILL.md completo se carga
// solo cuando la cabeza decide usarla, y se le pasa únicamente al obrero que hace esa tarea.
import fs from 'node:fs'
import path from 'node:path'

export function leerFrontmatter(texto) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(texto)
  if (!m) return { datos: {}, cuerpo: texto }
  const datos = {}
  for (const linea of m[1].split(/\r?\n/)) {
    const k = /^([A-Za-z_-]+):\s*(.*)$/.exec(linea)
    if (k) datos[k[1]] = k[2].replace(/^["']|["']$/g, '').trim()
  }
  return { datos, cuerpo: texto.slice(m[0].length) }
}

// Busca SKILL.md en las carpetas dadas (recursivo, 4 niveles). Si dos tienen el mismo nombre, gana la primera.
export function cargarSkills(carpetas) {
  const skills = new Map()
  const visitar = (dir, nivel) => {
    if (nivel > 4 || !fs.existsSync(dir)) return
    const archivo = path.join(dir, 'SKILL.md')
    if (fs.existsSync(archivo)) {
      const { datos } = leerFrontmatter(fs.readFileSync(archivo, 'utf8'))
      const nombre = datos.name || path.basename(dir)
      if (!skills.has(nombre)) skills.set(nombre, { nombre, descripcion: datos.description || '', carpeta: dir, archivo })
      return
    }
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') visitar(path.join(dir, e.name), nivel + 1)
    }
  }
  for (const c of carpetas) visitar(c, 0)
  return skills
}

export function skillsDe(db, usuario, todas) {
  if (usuario.rol === 'admin' || usuario.rol === 'dev') return [...todas.values()]
  // Las suyas y las de sus puestos.
  const permitidas = db
    .prepare(
      `SELECT skill FROM permisos_skill WHERE usuario_id = ?
       UNION SELECT ps.skill FROM puesto_skills ps JOIN puesto_miembros pm ON pm.puesto_id = ps.puesto_id WHERE pm.usuario_id = ?`,
    )
    .all(usuario.id, usuario.id)
    .map((r) => r.skill)
  if (permitidas.includes('*')) return [...todas.values()]
  return permitidas.map((n) => todas.get(n)).filter(Boolean)
}

// Índice compacto: una línea por skill, descripción recortada. Ordenado para que el prefijo sea estable (caché).
export function indiceSkills(lista, maxDesc = 160) {
  return [...lista]
    .sort((a, b) => a.nombre.localeCompare(b.nombre))
    .map((s) => `- ${s.nombre}: ${s.descripcion.length > maxDesc ? s.descripcion.slice(0, maxDesc) + '…' : s.descripcion}`)
    .join('\n')
}

// Texto completo de la skill, con la lista de archivos de apoyo (no su contenido: el obrero los lee si los necesita).
export function textoSkill(skill, maxCaracteres = 12000) {
  // Skill de una ventana (1.27): el texto viene de la base, no hay archivos aquí.
  if (typeof skill.texto === 'string') {
    const t = `# Skill: ${skill.nombre} (de ${skill.origen})\n${leerFrontmatter(skill.texto).cuerpo.trim()}`
    return t.length > maxCaracteres ? t.slice(0, maxCaracteres) + '\n…(recortado)' : t
  }
  const { cuerpo } = leerFrontmatter(fs.readFileSync(skill.archivo, 'utf8'))
  const apoyo = fs
    .readdirSync(skill.carpeta, { recursive: true })
    .map(String)
    .filter((f) => f !== 'SKILL.md' && !f.includes('node_modules'))
    .slice(0, 30)
  let t = `# Skill: ${skill.nombre}\n${cuerpo.trim()}`
  if (t.length > maxCaracteres) t = t.slice(0, maxCaracteres) + '\n…(recortado)'
  if (apoyo.length) t += `\n\nArchivos de apoyo en ${skill.carpeta}: ${apoyo.join(', ')}`
  return t
}

// Crear una skill nueva (o basada en otra) desde el panel de admin.
export function guardarSkill(carpetaBase, { nombre, descripcion, cuerpo }) {
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(nombre || '')) throw new Error('nombre de skill inválido (minúsculas, números y guiones)')
  const dir = path.join(carpetaBase, nombre)
  fs.mkdirSync(dir, { recursive: true })
  const desc = String(descripcion || '').replace(/\r?\n/g, ' ').trim()
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${nombre}\ndescription: ${desc}\n---\n\n${String(cuerpo || '').trim()}\n`)
  return dir
}
