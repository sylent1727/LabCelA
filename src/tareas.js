// «Mis tareas» (1.46): lo que una persona le deja a LabCel para que lo haga solo ciertos días a cierta hora (o cuando le
// dé «Correr ahora»). Corre en el servidor con el mismo camino que una pregunta del Chat: sus herramientas, su navegador,
// su tope del día y los mismos permisos (mandar, publicar o borrar espera su sí). Cada tarea tiene su conversación, donde
// queda lo que hizo. Se puede traer una tarea programada de Claude Code: su SKILL.md son las instrucciones.
import { registrar } from './db.js'
import { taparClaves } from './conocimiento.js'
import { leerFrontmatter } from './skills.js'
import { puedeSeccion } from './secciones.js'
import { diaDe, fechaSql, horaDe, sumarDias } from './zona.js'

export const MAX_TAREAS = 15
export const MAX_HORAS = 4
export const PASOS_TAREA = 30
const MAX_TEXTO = 12000
const TOPE_INICIAL = 0.5 // USD por vez
const A_LA_VEZ = 2 // en todo el servidor (sin contar las que esperan un permiso); cada persona, una a la vez (su navegador es uno solo)
const TARDE_MS = 3 * 3600000 // si el servidor estaba apagado a esa hora, todavía la corre dentro de este rato
const ESPERA_SI_MS = 60 * 60000 // cuánto espera el sí de la persona
const FALLAS_SEGUIDAS = 5 // se pausa sola: no tiene caso gastar todos los días en algo que no sale
const GUARDAR_CORRIDAS = 60
const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
export const ESTADOS = {
  corriendo: 'Corriendo', bien: 'Salió bien', falta_sesion: 'Falta iniciar sesión', incompleto: 'Quedó incompleta', revisar: 'Revisa el resultado', fallo: 'No se pudo',
  detenida: 'La detuviste', omitida: 'No corrió', cortada: 'Se cortó',
}

const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
const semana = (dia) => new Date(`${dia}T12:00:00Z`).getUTCDay()
const sinAcentos = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const DIA_NUM = new Map(NOMBRES_DIA.map((d, i) => [sinAcentos(d), i]))

export function textoDias(dias) {
  const d = [...dias].sort()
  const s = d.join()
  if (s === '0,1,2,3,4,5,6') return 'todos los días'
  if (s === '1,2,3,4,5') return 'lunes a viernes'
  if (s === '1,2,3,4,5,6') return 'lunes a sábado'
  const orden = [...d.filter((x) => x), ...d.filter((x) => !x)].map((x) => NOMBRES_DIA[x])
  return orden.length > 1 ? `${orden.slice(0, -1).join(', ')} y ${orden.at(-1)}` : orden[0]
}
export const textoCuando = (t) => (t.dias.length && t.horas.length ? `${textoDias(t.dias)}, ${t.horas.join(' y ')}` : 'solo cuando la corras')

// Una tarea programada de Claude Code (o cualquier .md/.txt): nombre, instrucciones y si traía contraseñas.
export function leerTareaClaude(texto, archivo = '') {
  const { datos, cuerpo } = leerFrontmatter(String(texto || '').replace(/^\uFEFF/, ''))
  const nombre = String(datos.name || String(archivo).replace(/\.[a-z]+$/i, '').replace(/^SKILL$/i, '') || 'Tarea de Claude Code').replace(/[-_]+/g, ' ').trim()
  const limpio = taparClaves(cuerpo.trim())
  if (!limpio) throw error(400, 'Ese archivo no trae instrucciones')
  return { nombre: (nombre.charAt(0).toUpperCase() + nombre.slice(1)).slice(0, 80), texto: limpio.slice(0, MAX_TEXTO), tapado: limpio !== cuerpo.trim(), recortado: limpio.length > MAX_TEXTO }
}

export function crearTareas({ db, orquestador, ahora = () => Date.now(), esperaSiMs = ESPERA_SI_MS }) {
  db.exec(`CREATE TABLE IF NOT EXISTS tareas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    nombre TEXT NOT NULL, texto TEXT NOT NULL,
    dias TEXT NOT NULL DEFAULT '[]', horas TEXT NOT NULL DEFAULT '[]',
    activa INTEGER NOT NULL DEFAULT 1, tope_usd REAL NOT NULL DEFAULT ${TOPE_INICIAL},
    ultima TEXT NOT NULL DEFAULT '', conversacion_id INTEGER, nota TEXT NOT NULL DEFAULT '',
    creado TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS tareas_corridas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id INTEGER NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
    inicio TEXT NOT NULL, fin TEXT, estado TEXT NOT NULL DEFAULT 'corriendo', resumen TEXT NOT NULL DEFAULT '',
    usd REAL NOT NULL DEFAULT 0, manual INTEGER NOT NULL DEFAULT 0, visto INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS tareas_corridas_tarea ON tareas_corridas(tarea_id, id);`)
  // Lo que corría cuando el servidor se apagó. No se repite solo: pudo alcanzar a mandar algo.
  db.prepare("UPDATE tareas_corridas SET estado = 'cortada', fin = ?, resumen = 'LabCel se reinició a la mitad. Revisa qué alcanzó a hacer antes de correrla otra vez.' WHERE estado = 'corriendo'").run(fechaSql(ahora()))

  let pedirPermiso = async () => false // lo pone servidor.js: es el mismo botón del Chat
  let antesDeCorrer = () => {}
  const enCurso = new Map() // tarea → { usuarioId, detener, paso, espera: { id, texto, contenido, puede } | null, promesa }

  const deFila = (f) => ({ ...f, dias: JSON.parse(f.dias), horas: JSON.parse(f.horas), activa: !!f.activa })
  const una = (usuario, id) => {
    const f = db.prepare('SELECT * FROM tareas WHERE id = ? AND usuario_id = ?').get(Number(id) || 0, usuario.id)
    if (!f) throw error(404, 'Esa tarea no existe')
    return deFila(f)
  }
  const marcaAhora = () => `${diaDe(ahora())} ${horaDe(ahora())}`

  // La persona como la ve el servidor en una petición: navegador y PC solo si también tiene la sección.
  function persona(id) {
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
    if (!u || !puedeSeccion(db, u, 'tareas')) return null
    for (const [k, s] of [['puede_navegador', 'navegador'], ['puede_pc', 'pc']]) u[k] = !!u[k] && puedeSeccion(db, u, s)
    return u
  }
  function proxima(t) {
    if (!t.activa || !t.dias.length || !t.horas.length) return null
    const [hoy, hora] = marcaAhora().split(' ')
    for (let d = 0; d <= 7; d++) {
      const dia = sumarDias(hoy, d)
      if (!t.dias.includes(semana(dia))) continue
      const h = t.horas.find((x) => d > 0 || x > hora)
      if (h) return { dia, hora: h, faltan: d }
    }
    return null
  }
  // La hora de hoy que ya pasó y no ha corrido (la más reciente, no todas las atrasadas).
  function debida(t) {
    const [hoy, hora] = marcaAhora().split(' ')
    if (!t.activa || !t.dias.includes(semana(hoy))) return null
    const h = t.horas.filter((x) => x <= hora).at(-1)
    if (!h || `${hoy} ${h}` <= t.ultima) return null
    const min = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3))
    return { marca: `${hoy} ${h}`, tarde: (min(hora) - min(h)) * 60000 > TARDE_MS }
  }

  // Revisa y limpia. `antes` = la tarea que se cambia: lo que no venga se queda igual.
  function revisar(c = {}, antes = null) {
    const nombre = String(c.nombre ?? antes?.nombre ?? '').replace(/\s+/g, ' ').trim()
    if (nombre.length < 2 || nombre.length > 80) throw error(400, 'Ponle un nombre a la tarea (2 a 80 letras)')
    const crudo = String(c.texto ?? antes?.texto ?? '').trim()
    if (crudo.length < 5) throw error(400, 'Escribe qué tiene que hacer')
    if (crudo.length > MAX_TEXTO) throw error(400, `Las instrucciones son muy largas (máx. ${MAX_TEXTO.toLocaleString('es-MX')} letras)`)
    const texto = taparClaves(crudo)
    let dias = c.dias ?? antes?.dias ?? []
    let horas = c.horas ?? antes?.horas ?? []
    if (!Array.isArray(dias) || !Array.isArray(horas)) throw error(400, 'Días u horas mal escritos')
    dias = [...new Set(dias.map((d) => (typeof d === 'string' && DIA_NUM.has(sinAcentos(d)) ? DIA_NUM.get(sinAcentos(d)) : Number(d))))].sort()
    if (dias.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw error(400, 'Día no válido')
    horas = [...new Set(horas.map((h) => String(h).trim().padStart(5, '0')))].sort()
    if (horas.some((h) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(h))) throw error(400, 'La hora va como 08:30')
    if (horas.length > MAX_HORAS) throw error(400, `Máximo ${MAX_HORAS} horas al día`)
    if (!dias.length !== !horas.length) throw error(400, dias.length ? 'Falta la hora' : 'Falta elegir los días')
    const tope = Number(c.tope_usd ?? antes?.tope_usd ?? TOPE_INICIAL)
    if (!(tope > 0 && tope <= 10)) throw error(400, 'El tope por vez va de 0.01 a 10 dólares')
    return { nombre, texto, dias, horas, tope_usd: tope, activa: (c.activa ?? antes?.activa ?? true) ? 1 : 0, tapado: texto !== crudo }
  }

  const corridas = (id, n) => db.prepare('SELECT id, inicio, fin, estado, resumen, usd, manual FROM tareas_corridas WHERE tarea_id = ? ORDER BY id DESC LIMIT ?').all(id, n)
    .map((c) => ({ ...c, manual: !!c.manual, estado_txt: ESTADOS[c.estado] || c.estado }))
  const vista = (t) => {
    const e = enCurso.get(t.id)
    return { id: t.id, nombre: t.nombre, texto: t.texto, dias: t.dias, horas: t.horas, activa: t.activa, tope_usd: t.tope_usd, nota: t.nota, conversacion_id: t.conversacion_id, cuando: textoCuando(t), proxima: proxima(t), corriendo: !!e, paso: e?.paso || '', espera: e?.espera || null, corridas: corridas(t.id, 8) }
  }

  const tareas = {
    conectar({ permiso, antes } = {}) {
      if (permiso) pedirPermiso = permiso
      if (antes) antesDeCorrer = antes
    },
    corriendo: () => enCurso.size,
    lista: (usuario) => ({ max: MAX_TAREAS, avisos: tareas.avisos(usuario), tareas: db.prepare('SELECT * FROM tareas WHERE usuario_id = ? ORDER BY activa DESC, nombre').all(usuario.id).map((f) => vista(deFila(f))) }),
    nombres: (usuario) => db.prepare('SELECT nombre FROM tareas WHERE usuario_id = ? ORDER BY nombre').all(usuario.id).map((f) => f.nombre),
    // Lo que pide atención: una que espera su sí, o que no salió y no ha visto. Es el número del menú.
    avisos(usuario) {
      const esperan = [...enCurso.values()].filter((e) => e.usuarioId === usuario.id && e.espera).length
      return esperan + db.prepare(`SELECT COUNT(*) AS n FROM tareas t JOIN tareas_corridas c ON c.id = (SELECT MAX(id) FROM tareas_corridas WHERE tarea_id = t.id AND estado <> 'corriendo')
        WHERE t.usuario_id = ? AND c.visto = 0 AND c.estado NOT IN ('bien', 'revisar', 'detenida')`).get(usuario.id).n
    },
    vistas: (usuario) => db.prepare("UPDATE tareas_corridas SET visto = 1 WHERE visto = 0 AND estado <> 'corriendo' AND tarea_id IN (SELECT id FROM tareas WHERE usuario_id = ?)").run(usuario.id).changes,
    revisar: (usuario, c, id) => revisar(c, id ? una(usuario, id) : null),
    guardar(usuario, c, id = null) {
      const antes = id ? una(usuario, id) : null
      const t = revisar(c, antes)
      if (!antes && db.prepare('SELECT COUNT(*) AS n FROM tareas WHERE usuario_id = ?').get(usuario.id).n >= MAX_TAREAS) throw error(400, `Máximo ${MAX_TAREAS} tareas por persona. Borra alguna que ya no uses.`)
      // Al crearla, cambiarle la hora o reactivarla no corre por una hora que ya pasó hoy.
      const otra = !antes || JSON.stringify([antes.dias, antes.horas, +antes.activa]) !== JSON.stringify([t.dias, t.horas, t.activa])
      const ultima = otra ? marcaAhora() : antes.ultima
      const v = [t.nombre, t.texto, JSON.stringify(t.dias), JSON.stringify(t.horas), t.activa, t.tope_usd, ultima]
      if (antes) db.prepare("UPDATE tareas SET nombre = ?, texto = ?, dias = ?, horas = ?, activa = ?, tope_usd = ?, ultima = ?, nota = '' WHERE id = ?").run(...v, antes.id)
      else id = Number(db.prepare('INSERT INTO tareas (nombre, texto, dias, horas, activa, tope_usd, ultima, usuario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(...v, usuario.id).lastInsertRowid)
      registrar(db, usuario.id, antes ? 'tarea_cambiada' : 'tarea_creada', `${t.nombre} · ${textoCuando(t)}${t.activa ? '' : ' · en pausa'}`)
      return { ...vista(una(usuario, id)), tapado: t.tapado }
    },
    async borrar(usuario, id) {
      const t = una(usuario, id)
      if (enCurso.has(t.id)) throw error(409, 'Está corriendo: primero detenla')
      db.prepare('DELETE FROM tareas WHERE id = ?').run(t.id)
      registrar(db, usuario.id, 'tarea_borrada', t.nombre)
      return { ok: true }
    },
    detener(usuario, id) {
      const e = enCurso.get(una(usuario, id).id)
      if (!e) throw error(409, 'Ya no está corriendo')
      e.detener = true
      e.paso = 'Deteniéndose…'
      return { ok: true }
    },

    // Empieza y regresa enseguida; el resultado queda en la corrida. `marca` = la hora programada (null = a mano).
    correr(usuario, id, { marca = null } = {}) {
      const t = una(usuario, id)
      if (enCurso.has(t.id)) throw error(409, 'Ya está corriendo')
      if ([...enCurso.values()].some((e) => e.usuarioId === usuario.id)) throw error(409, 'Tienes otra tarea corriendo. Espera a que termine.')
      if ([...enCurso.values()].filter((e) => !e.espera).length >= A_LA_VEZ) throw error(409, 'LabCel está corriendo otras tareas. Intenta en unos minutos.')
      const u = persona(usuario.id)
      if (!u) throw error(403, 'No tienes «Mis tareas»')
      if (marca) db.prepare('UPDATE tareas SET ultima = ? WHERE id = ?').run(marca, t.id)
      let conv = db.prepare('SELECT id FROM conversaciones WHERE id = ? AND usuario_id = ?').get(t.conversacion_id || 0, u.id)?.id
      if (!conv) {
        conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id, titulo) VALUES (?, ?)').run(u.id, `Tarea: ${t.nombre}`.slice(0, 60)).lastInsertRowid)
        db.prepare('UPDATE tareas SET conversacion_id = ? WHERE id = ?').run(conv, t.id)
      }
      const corrida = Number(db.prepare('INSERT INTO tareas_corridas (tarea_id, inicio, manual) VALUES (?, ?, ?)').run(t.id, fechaSql(ahora()), marca ? 0 : 1).lastInsertRowid)
      const e = { usuarioId: u.id, detener: false, paso: 'Empezando…', espera: null }
      enCurso.set(t.id, e)
      const emitir = (ev) => {
        if (ev.tipo === 'estado' && !e.detener) e.paso = String(ev.texto || '').slice(0, 160)
        if (ev.tipo === 'aprobacion') e.espera = { id: ev.id, texto: ev.descripcion, contenido: ev.contenido || '', puede: !!ev.puedeAutorizar }
      }
      e.promesa = (async () => {
        let r
        try {
          antesDeCorrer(u)
          r = await orquestador.preguntar({
            usuario: u, conversacionId: conv, texto: t.texto, emitir,
            tarea: { nombre: t.nombre, pasos: PASOS_TAREA, tope: t.tope_usd, parar: () => e.detener },
            pedirAprobacion: async (descripcion, meta) => {
              if (e.detener) return false
              try {
                return await pedirPermiso(u, conv, emitir, { esperaMs: esperaSiMs })(descripcion, meta)
              } finally {
                e.espera = null
              }
            },
          })
        } catch (er) {
          r = { texto: er.message, gasto: 0 }
        }
        // Sin «ruta» no llegó a trabajar (tope del día, límite del plan, error): lo que dice es el motivo.
        const estado = e.detener ? 'detenida' : r.ruta ? r.estado || 'bien' : 'fallo'
        try {
          db.prepare('UPDATE tareas_corridas SET fin = ?, estado = ?, resumen = ?, usd = ? WHERE id = ?').run(fechaSql(ahora()), estado, String(r.texto || '').slice(0, 1200), r.gasto || 0, corrida)
          db.prepare('DELETE FROM tareas_corridas WHERE tarea_id = ? AND id NOT IN (SELECT id FROM tareas_corridas WHERE tarea_id = ? ORDER BY id DESC LIMIT ?)').run(t.id, t.id, GUARDAR_CORRIDAS)
          const recientes = db.prepare('SELECT estado, manual FROM tareas_corridas WHERE tarea_id = ? ORDER BY id DESC LIMIT ?').all(t.id, FALLAS_SEGUIDAS)
          if (marca && recientes.length === FALLAS_SEGUIDAS && recientes.every((c) => !c.manual && ['fallo', 'falta_sesion'].includes(c.estado))) {
            db.prepare('UPDATE tareas SET activa = 0, nota = ? WHERE id = ?').run(`La pausé sola: ${FALLAS_SEGUIDAS} veces seguidas no salió. Corrige lo que falta y actívala otra vez.`, t.id)
          }
          registrar(db, u.id, 'tarea_corrio', `${t.nombre} · ${ESTADOS[estado]}`)
        } finally {
          enCurso.delete(t.id)
        }
      })()
      return { ok: true }
    },
    terminar: () => Promise.all([...enCurso.values()].map((e) => e.promesa)), // para las pruebas

    // Una vuelta del reloj: corre las que ya tocan. Las que no caben ahora se intentan en la siguiente.
    revisarHora() {
      for (const f of db.prepare("SELECT * FROM tareas WHERE activa = 1 AND horas <> '[]'").all()) {
        const t = deFila(f)
        const d = debida(t)
        if (!d) continue
        if (d.tarde) {
          db.prepare('UPDATE tareas SET ultima = ? WHERE id = ?').run(d.marca, t.id)
          db.prepare("INSERT INTO tareas_corridas (tarea_id, inicio, fin, estado, resumen) VALUES (?, ?, ?, 'omitida', ?)").run(t.id, fechaSql(ahora()), fechaSql(ahora()), `LabCel no estaba disponible a las ${d.marca.slice(11)}. Si la necesitas hoy, dale «Correr ahora».`)
          continue
        }
        try {
          this.correr({ id: t.usuario_id }, t.id, { marca: d.marca })
        } catch {}
      }
    },
    iniciar(cada = 20000) {
      const r = setInterval(() => {
        try {
          this.revisarHora()
        } catch {}
      }, cada)
      r.unref?.()
      return r
    },
  }
  return tareas
}
