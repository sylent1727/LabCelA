// Bots → Perfiles (1.39): agregar, cambiar de PC, quitar y volver a poner perfiles, y abrir Facebook en su PC para que la
// persona inicie sesión. La lista de siempre vive en el .env de cada PC; aquí solo se guarda lo que cambia (tabla
// bots_perfiles) y cada PC recibe «agregados» y «quitados» (app/perfiles_pc.py del bot). Las contraseñas las escribe la
// persona en la ventana de Facebook de esa PC: nunca pasan por LabCel. Quitar no borra nada.
import { registrar } from './db.js'
import { taparSecretos } from './conocimiento.js'

const RX_NOMBRE = /^[a-z0-9][a-z0-9_-]{1,29}$/
const RESERVADOS = ['equipo', 'historial_leido', 'con', 'nul', 'aux', 'prn']
const VENCE_ABRIR = '-2 hours'
const ESTADOS_ABRIR = ['esperando', 'abierto', 'entro', 'sin_entrar', 'error']
const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
const leer = (t, d) => { try { return JSON.parse(t) ?? d } catch { return d } }
const quien = (u) => u.nombre || u.usuario || ''

// «María Tepic» → maria_tepic (es el nombre de su carpeta en la PC).
export const nombreCorto = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30)

const filas = (db) => new Map(db.prepare('SELECT * FROM bots_perfiles ORDER BY cuenta').all().map((f) => [f.cuenta, f]))
// De lo que reporta una PC, lo que de verdad le toca: ni lo quitado ni lo que ya se cambió a otra.
export function cuentasDePc(db, pc, reporte = leer(pc.reporte, {}), deLabcel = filas(db)) {
  return (reporte.cuentas || []).filter((c) => { const f = deLabcel.get(c.nombre); return !f || (!f.quitado && f.pc === pc.nombre) })
}

export function controlPerfiles(db, pc) {
  const r = { agregados: [], quitados: [] }
  for (const f of filas(db).values()) (!f.quitado && f.pc === pc ? r.agregados : r.quitados).push(f.cuenta)
  const abrir = db.prepare(`SELECT id, cuenta FROM bots_abrir WHERE pc = ? AND estado IN ('pendiente','esperando','abierto') AND creado > datetime('now', '${VENCE_ABRIR}') ORDER BY id`).all(pc)
  return { perfiles: r, abrir }
}

export function anotarAbiertos(db, pc, lista) {
  const poner = db.prepare("UPDATE bots_abrir SET estado = ?, detalle = ?, actualizado = datetime('now') WHERE id = ? AND cuenta = ? AND pc = ? AND estado IN ('pendiente','esperando','abierto')")
  for (const x of (Array.isArray(lista) ? lista : []).slice(0, 80)) {
    if (Number.isInteger(x?.id) && ESTADOS_ABRIR.includes(x.estado)) poner.run(x.estado, taparSecretos(String(x.detalle || '').slice(0, 200)), x.id, String(x.cuenta), pc)
  }
}

// Para el panel: perfiles quitados, los que su PC todavía no toma y la última vez que se pidió abrir cada uno.
export function vistaPerfiles(db, enPantalla) {
  const vistos = new Set(enPantalla)
  const todas = [...filas(db).values()]
  const abrir = {}
  for (const a of db.prepare("SELECT cuenta, pc, estado, detalle, por, creado, creado < datetime('now', ?) AS vencido FROM bots_abrir WHERE creado > datetime('now', '-1 day') ORDER BY id").all(VENCE_ABRIR)) {
    abrir[a.cuenta] = { ...a, vencido: undefined, estado: a.vencido && ['pendiente', 'esperando', 'abierto'].includes(a.estado) ? 'vencido' : a.estado }
  }
  return {
    quitados: todas.filter((f) => f.quitado).map(({ cuenta, pc, motivo, por, actualizado }) => ({ cuenta, pc, motivo, por, actualizado })),
    por_llegar: todas.filter((f) => !f.quitado && !vistos.has(f.cuenta)).map(({ cuenta, pc, por, actualizado }) => ({ cuenta, pc, por, actualizado })),
    abrir,
  }
}

function pcLista(db, nombre, funcion = 'perfiles') {
  const pc = db.prepare('SELECT * FROM bots_pcs WHERE nombre = ?').get(String(nombre || ''))
  if (!pc) throw error(404, 'Esa PC no está conectada')
  if (!(leer(pc.reporte, {}).funciones || []).includes(funcion)) throw error(409, `La PC «${pc.nombre}» todavía no instala esta función. Se actualiza sola en unas horas; mientras tanto puedes usar «Pausar».`)
  return pc
}
const enReporte = (db, cuenta) => db.prepare('SELECT * FROM bots_pcs').all().find((pc) => cuentasDePc(db, pc).some((c) => c.nombre === cuenta))
const guardar = (db, u, { cuenta, pc, quitado = 0, motivo = '' }) => db.prepare(`INSERT INTO bots_perfiles (cuenta, pc, quitado, motivo, por, actualizado) VALUES (?, ?, ?, ?, ?, datetime('now'))
  ON CONFLICT (cuenta) DO UPDATE SET pc = excluded.pc, quitado = excluded.quitado, motivo = excluded.motivo, por = excluded.por, actualizado = excluded.actualizado`).run(cuenta, pc, quitado, motivo, quien(u))
const donde = (db, cuenta) => enReporte(db, cuenta)?.nombre || db.prepare('SELECT pc FROM bots_perfiles WHERE cuenta = ?').get(cuenta)?.pc
function existente(db, cuenta) {
  cuenta = String(cuenta || '').toLowerCase()
  const pc = donde(db, cuenta)
  if (!pc) throw error(404, 'Ese perfil no existe')
  return { cuenta, pc }
}

export function agregarPerfil(db, u, { nombre, pc }) {
  const cuenta = nombreCorto(nombre)
  if (!RX_NOMBRE.test(cuenta) || RESERVADOS.includes(cuenta)) throw error(400, 'Escribe el nombre de la persona (letras, mínimo dos)')
  const f = filas(db).get(cuenta)
  if (f?.quitado) throw error(409, `«${cuenta}» ya existe y está quitado: búscalo en «Perfiles quitados» y vuélvelo a poner.`)
  if (f || donde(db, cuenta)) throw error(409, `Ya hay un perfil «${cuenta}». Agrega el apellido o la ciudad.`)
  guardar(db, u, { cuenta, pc: pcLista(db, pc).nombre })
  registrar(db, u.id, 'bots_perfil_agregado', `${cuenta} en ${pc}`)
  return { cuenta }
}

export function cambiarPerfil(db, u, nombre, { accion, pc, motivo } = {}) {
  const { cuenta, pc: actual } = existente(db, nombre)
  if (accion === 'quitar') {
    pcLista(db, actual)
    guardar(db, u, { cuenta, pc: actual, quitado: 1, motivo: taparSecretos(String(motivo || '').trim().slice(0, 200)) })
  } else if (accion === 'volver') {
    guardar(db, u, { cuenta, pc: pcLista(db, pc || actual).nombre })
  } else if (accion === 'mover') {
    if (pc === actual) throw error(400, 'Ya está en esa PC')
    const reporta = enReporte(db, cuenta)
    if (reporta) pcLista(db, reporta.nombre) // la de antes tiene que saber soltarlo, o trabajarían las dos
    guardar(db, u, { cuenta, pc: pcLista(db, pc).nombre })
  } else throw error(400, 'Acción no válida')
  registrar(db, u.id, `bots_perfil_${accion}`, accion === 'mover' ? `${cuenta}: de ${actual} a ${pc}` : cuenta)
  return { ok: true }
}

export function abrirPerfil(db, u, nombre) {
  const { cuenta, pc } = existente(db, nombre)
  pcLista(db, pc, 'abrir')
  if (filas(db).get(cuenta)?.quitado) throw error(409, 'Ese perfil está quitado')
  const ya = db.prepare("SELECT 1 FROM bots_abrir WHERE cuenta = ? AND estado IN ('pendiente','esperando','abierto') AND actualizado > datetime('now', '-3 minutes')").get(cuenta)
  if (ya) throw error(409, 'Ya se está abriendo en su PC')
  db.prepare('INSERT INTO bots_abrir (cuenta, pc, por) VALUES (?, ?, ?)').run(cuenta, pc, quien(u))
  registrar(db, u.id, 'bots_perfil_abrir', `${cuenta} en ${pc}`)
  return { ok: true, pc }
}
