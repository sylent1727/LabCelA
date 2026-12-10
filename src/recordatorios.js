// Recordatorios por WhatsApp (1.24): cada día, a la hora del ajuste, LabCel prepara SOLO un mensaje por persona con
// sus pendientes abiertos (de los tableros de las ventanas). Nunca los manda solo: alguien los abre en WhatsApp con un
// toque (wa.me con el texto ya escrito) y ahí da «Enviar». No usa modelo: no gasta.
import { registrar } from './db.js'

export const AJUSTES_RECORDATORIOS = { activo: true, hora: '08:30', dias: [1, 2, 3, 4, 5, 6] } // 0 = domingo
const MAX_PUNTOS = 15
const ESTADO_TXT = { en_curso: 'en curso', pendiente: '' }

const dosDigitos = (n) => String(n).padStart(2, '0')
const diaLocal = (d) => `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`

// Solo dígitos, con lada (p. ej. 5218112345678). Vacío = sin número.
export function limpiarNumero(n) {
  const t = String(n ?? '').replace(/[\s().-]/g, '').replace(/^\+/, '')
  if (!t) return ''
  if (!/^\d{10,15}$/.test(t)) throw Object.assign(new Error('El número de WhatsApp va con lada del país, solo dígitos (p. ej. 5218112345678)'), { codigo: 400 })
  return t
}

// El texto del recordatorio de una persona.
export function textoRecordatorio(nombre, pendientes) {
  const primero = String(nombre || '').trim().split(/\s+/)[0] || ''
  const puntos = pendientes.slice(0, MAX_PUNTOS).map((p) => `• ${p.sesion ? `${p.sesion}: ` : ''}${p.texto}${ESTADO_TXT[p.estado] ? ` (${ESTADO_TXT[p.estado]})` : ''}`)
  const mas = pendientes.length > MAX_PUNTOS ? `\n…y ${pendientes.length - MAX_PUNTOS} más.` : ''
  return `Hola ${primero}, buen día. Tus pendientes en LabCel:\n${puntos.join('\n')}${mas}\n\nSi ya terminaste alguno, márcalo como hecho en LabCel («Mis pendientes»).`
}

export function crearRecordatorios({ db, ventanas, ahora = () => new Date() }) {
  db.exec('CREATE TABLE IF NOT EXISTS ajustes (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)') // la crea ajustes.js; aquí por si va solo
  const leerAjustes = () => {
    const v = db.prepare("SELECT valor FROM ajustes WHERE clave = 'recordatorios'").get()?.valor
    return { ...AJUSTES_RECORDATORIOS, ...(v ? JSON.parse(v) : {}) }
  }
  const guardarAjustes = (a) =>
    db.prepare("INSERT INTO ajustes (clave, valor) VALUES ('recordatorios', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").run(JSON.stringify(a))

  return {
    ajustes: leerAjustes,
    cambiarAjustes(usuario, cambios = {}) {
      const a = leerAjustes()
      if (typeof cambios.activo === 'boolean') a.activo = cambios.activo
      if (cambios.hora !== undefined) {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(cambios.hora))) throw Object.assign(new Error('La hora va como 08:30'), { codigo: 400 })
        a.hora = String(cambios.hora)
      }
      if (Array.isArray(cambios.dias)) a.dias = [...new Set(cambios.dias.map(Number).filter((d) => d >= 0 && d <= 6))].sort()
      guardarAjustes(a)
      registrar(db, usuario.id, 'recordatorios_ajustes', JSON.stringify(a))
      return a
    },
    // Prepara (o pone al día) el de hoy de cada persona con pendientes abiertos. Devuelve cuántos quedaron listos.
    preparar() {
      const hoy = diaLocal(ahora())
      // Los de días anteriores que nadie mandó ya no sirven.
      db.prepare("UPDATE recordatorios SET estado = 'vencido' WHERE estado = 'listo' AND dia < ?").run(hoy)
      let n = 0
      for (const u of db.prepare('SELECT id, usuario, nombre, whatsapp FROM usuarios ORDER BY nombre').all()) {
        const ps = ventanas.misPendientes(u)
        const previo = db.prepare('SELECT id, estado FROM recordatorios WHERE usuario_id = ? AND dia = ?').get(u.id, hoy)
        if (!ps.length) {
          if (previo?.estado === 'listo') db.prepare('DELETE FROM recordatorios WHERE id = ?').run(previo.id)
          continue
        }
        const texto = textoRecordatorio(u.nombre, ps)
        if (!previo) db.prepare("INSERT INTO recordatorios (usuario_id, dia, texto, pendientes, estado) VALUES (?, ?, ?, ?, 'listo')").run(u.id, hoy, texto, ps.length)
        else if (previo.estado === 'listo') db.prepare('UPDATE recordatorios SET texto = ?, pendientes = ? WHERE id = ?').run(texto, ps.length, previo.id)
        else continue // ya se mandó o se descartó hoy
        n++
      }
      db.prepare("INSERT INTO ajustes (clave, valor) VALUES ('recordatorios_dia', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").run(hoy)
      return n
    },
    // ¿Ya toca preparar los de hoy? (encendido, día de la lista, pasó la hora y no se han preparado hoy)
    toca() {
      const a = leerAjustes()
      const d = ahora()
      if (!a.activo || !a.dias.includes(d.getDay())) return false
      if (`${dosDigitos(d.getHours())}:${dosDigitos(d.getMinutes())}` < a.hora) return false
      return db.prepare("SELECT valor FROM ajustes WHERE clave = 'recordatorios_dia'").get()?.valor !== diaLocal(d)
    },
    lista() {
      const hoy = diaLocal(ahora())
      return {
        ...leerAjustes(),
        hoy,
        preparado: db.prepare("SELECT valor FROM ajustes WHERE clave = 'recordatorios_dia'").get()?.valor === hoy,
        recordatorios: db
          .prepare(
            `SELECT r.id, r.dia, r.texto, r.pendientes, r.estado, r.atendido, u.id AS usuario_id, u.nombre, u.usuario, u.whatsapp, a.nombre AS atendio
             FROM recordatorios r JOIN usuarios u ON u.id = r.usuario_id LEFT JOIN usuarios a ON a.id = r.atendio_id
             WHERE r.dia = ? ORDER BY r.estado = 'listo' DESC, u.nombre`,
          )
          .all(hoy),
      }
    },
    cuantosListos() {
      return db.prepare("SELECT COUNT(*) AS n FROM recordatorios WHERE estado = 'listo' AND dia = ?").get(diaLocal(ahora())).n
    },
    // Lo marca quien lo abrió en WhatsApp («enviado») o lo descartó. El texto se puede ajustar antes.
    marcar(usuario, id, { estado, texto } = {}) {
      if (!['enviado', 'descartado', 'listo'].includes(estado)) throw Object.assign(new Error('Estado no válido'), { codigo: 400 })
      const r = db.prepare('SELECT r.*, u.nombre FROM recordatorios r JOIN usuarios u ON u.id = r.usuario_id WHERE r.id = ?').get(Number(id))
      if (!r) throw Object.assign(new Error('Ese recordatorio ya no existe'), { codigo: 404 })
      const t = texto === undefined ? r.texto : String(texto).trim().slice(0, 4000)
      if (!t) throw Object.assign(new Error('El mensaje está vacío'), { codigo: 400 })
      db.prepare("UPDATE recordatorios SET estado = ?, texto = ?, atendio_id = ?, atendido = datetime('now') WHERE id = ?").run(estado, t, usuario.id, r.id)
      registrar(db, usuario.id, `recordatorio_${estado}`, `${r.nombre}: ${t.slice(0, 300)}`)
      return { ok: true }
    },
    iniciar(cada = 60000) {
      const t = setInterval(() => {
        try {
          if (this.toca()) this.preparar()
        } catch {}
      }, cada)
      t.unref?.()
      return t
    },
  }
}
