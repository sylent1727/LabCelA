// Copias de seguridad automáticas: una vez al día (y cuando el dev pulse «Respaldar ahora») se guarda un .zip con
// la base de datos, la clave que cifra las llaves, las skills y las instrucciones. Se guardan los 14 más nuevos en
// <datos>/respaldos y, si el dev eligió otra carpeta (OneDrive, Google Drive, disco externo), también ahí.
//
// OJO: el respaldo incluye la clave de cifrado, así que quien lo tenga puede usar las llaves de API. Guárdalo en privado.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { escribirZipStore, extraerZipStore } from './zipnodo.js'
import { registrar } from './db.js'

const RX_NOMBRE = /^labcel-respaldo-\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?\.zip$/

function archivosDe(carpeta, prefijo) {
  if (!fs.existsSync(carpeta)) return []
  return fs.readdirSync(carpeta, { withFileTypes: true }).flatMap((e) => {
    const ruta = path.join(carpeta, e.name)
    const nombre = `${prefijo}/${e.name}`
    if (e.isDirectory()) return archivosDe(ruta, nombre)
    return e.isFile() ? [{ nombre, ruta }] : []
  })
}

const listarEn = (carpeta) =>
  fs.existsSync(carpeta)
    ? fs
        .readdirSync(carpeta)
        .filter((n) => RX_NOMBRE.test(n))
        .sort()
        .reverse()
    : []

export function crearRespaldos({ db, carpetaDatos, ajustes, guardar = 14, cadaHoras = 24 }) {
  const carpeta = path.join(carpetaDatos, 'respaldos')
  let errorCopia = null
  let enCurso = null
  const relojes = []

  function podar(dir) {
    for (const n of listarEn(dir).slice(guardar)) fs.rmSync(path.join(dir, n), { force: true })
  }

  function hacerYa(motivo) {
    fs.mkdirSync(carpeta, { recursive: true })
    const fecha = new Date().toISOString().replace('T', '_').replace(/[-:]/g, '').slice(0, 15)
    const f = `${fecha.slice(0, 4)}-${fecha.slice(4, 6)}-${fecha.slice(6, 8)}_${fecha.slice(9, 15)}`
    let nombre = `labcel-respaldo-${f}.zip`
    for (let i = 2; fs.existsSync(path.join(carpeta, nombre)); i++) nombre = `labcel-respaldo-${f}-${i}.zip`
    const tmp = path.join(carpeta, `.tmp-${crypto.randomBytes(4).toString('hex')}`)
    fs.mkdirSync(tmp)
    try {
      // Copia consistente de la base aunque esté en uso.
      const copiaDb = path.join(tmp, 'mesa.db')
      db.exec(`VACUUM INTO '${copiaDb.replace(/'/g, "''")}'`)
      const entradas = [{ nombre: 'mesa.db', ruta: copiaDb }]
      for (const extra of ['secreto.key', 'instrucciones.md', 'config.json']) {
        const r = path.join(carpetaDatos, extra)
        if (fs.existsSync(r)) entradas.push({ nombre: extra, ruta: r })
      }
      entradas.push(...archivosDe(path.join(carpetaDatos, 'skills'), 'skills'))
      const destino = path.join(carpeta, nombre)
      escribirZipStore(destino, entradas)
      podar(carpeta)
      // Copia fuera de la carpeta de datos (lo que de verdad protege si se descompone la computadora).
      const extra = ajustes.general().carpeta_respaldo
      let copia = null
      errorCopia = null
      if (extra) {
        try {
          fs.copyFileSync(destino, path.join(extra, nombre))
          podar(extra)
          copia = path.join(extra, nombre)
        } catch (e) {
          errorCopia = `No se pudo copiar a ${extra}: ${e.message}`
        }
      }
      ajustes.guardarDato('ultimo_respaldo', new Date().toISOString())
      registrar(db, null, 'respaldo', `${nombre} (${motivo})${errorCopia ? ' · ' + errorCopia : ''}`)
      return { nombre, kb: Math.round(fs.statSync(destino).size / 1024), copia, errorCopia }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }

  const r = {
    carpeta,
    hacer(motivo = 'manual') {
      if (enCurso) throw new Error('Ya se está haciendo un respaldo')
      enCurso = true
      try {
        return hacerYa(motivo)
      } finally {
        enCurso = null
      }
    },
    listar() {
      return listarEn(carpeta).map((nombre) => {
        const st = fs.statSync(path.join(carpeta, nombre))
        return { nombre, kb: Math.round(st.size / 1024), fecha: st.mtime.toISOString() }
      })
    },
    ruta(nombre) {
      if (!RX_NOMBRE.test(String(nombre))) return null
      const p = path.join(carpeta, nombre)
      return fs.existsSync(p) ? p : null
    },
    estado() {
      return { ultimo: ajustes.dato('ultimo_respaldo'), carpetaExtra: ajustes.general().carpeta_respaldo, errorCopia, guardar, cadaHoras }
    },
    // Revisa cada hora; si ya pasaron 24 h desde el último, respalda.
    iniciar() {
      const revisar = () => {
        const ultimo = ajustes.dato('ultimo_respaldo')
        if (!ultimo || Date.now() - new Date(ultimo).getTime() > cadaHoras * 3600e3) {
          try {
            r.hacer('automático')
          } catch (e) {
            registrar(db, null, 'respaldo_error', e.message)
          }
        }
      }
      relojes.push(setTimeout(revisar, 60e3), setInterval(revisar, 3600e3))
      relojes.forEach((t) => t.unref?.())
    },
    detener() {
      relojes.forEach((t) => clearTimeout(t))
      relojes.length = 0
    },
  }
  return r
}

// Restaura un respaldo en la carpeta de datos. El servidor debe estar apagado (la app lo apaga sola).
// Lo que había antes se mueve a <datos>/antes-de-restaurar-<fecha>/ por si acaso.
export function restaurarRespaldo(zip, carpetaDatos) {
  const tmp = path.join(carpetaDatos, `.restaurar-${crypto.randomBytes(4).toString('hex')}`)
  fs.mkdirSync(tmp, { recursive: true })
  try {
    const nombres = extraerZipStore(zip, tmp)
    if (!nombres.includes('mesa.db')) throw new Error('El respaldo no trae la base de datos (mesa.db)')
    const guardado = path.join(carpetaDatos, `antes-de-restaurar-${new Date().toISOString().replace(/[:.]/g, '-')}`)
    fs.mkdirSync(guardado)
    for (const n of ['mesa.db', 'mesa.db-wal', 'mesa.db-shm', 'secreto.key', 'instrucciones.md', 'config.json', 'skills']) {
      const r = path.join(carpetaDatos, n)
      if (fs.existsSync(r)) fs.renameSync(r, path.join(guardado, n))
    }
    for (const n of fs.readdirSync(tmp)) fs.renameSync(path.join(tmp, n), path.join(carpetaDatos, n))
    return { restaurados: nombres.length, anterior: guardado }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
