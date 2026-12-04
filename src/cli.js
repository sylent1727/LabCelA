// Comandos de administración desde la terminal del servidor.
//   node src/cli.js admin <usuario> "<Nombre>"                 crea un administrador (contraseña generada)
//   node src/cli.js usuario <usuario> "<Nombre>" [--pc] [--tope 2]   crea un miembro (contraseña generada)
//   node src/cli.js sesiones [filtro]                          lista conversaciones de Claude Code de esta máquina
//   node src/cli.js paquete "<Nombre>" <ruta> [<ruta>…]        crea/actualiza un paquete e importa rutas
//   node src/cli.js dar <usuario> "<Paquete>"                  le da un paquete a un usuario
//   node src/cli.js skill <usuario> <skill|*>                  le da una skill (o todas) a un usuario
//   node src/cli.js consumo                                    gasto de los últimos 7 días
//   node src/cli.js respaldar                                  hace un respaldo ahora (en <datos>/respaldos)
//   node src/cli.js restaurar <respaldo.zip>                   restaura un respaldo (con el servidor APAGADO)
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cargarConfig } from './config.js'
import { abrirBase } from './db.js'
import { crearUsuario } from './auth.js'
import { crearPaquete, importarRuta, darPaquete, leerJsonlClaudeCode } from './conocimiento.js'
import { crearAjustes } from './ajustes.js'
import { crearRespaldos, restaurarRespaldo } from './respaldos.js'

const config = cargarConfig()
const db = abrirBase(path.join(config.datos, 'mesa.db'))
const [cmd, ...args] = process.argv.slice(2)
const bandera = (n) => args.includes(n)
const valor = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d)
const claveNueva = () => crypto.randomBytes(9).toString('base64url')
const idUsuario = (u) => {
  const f = db.prepare('SELECT id FROM usuarios WHERE usuario = ?').get(String(u).toLowerCase())
  if (!f) throw new Error(`No existe el usuario ${u}`)
  return f.id
}

try {
  switch (cmd) {
    case 'dev':
    case 'admin':
    case 'usuario': {
      const [usuario, nombre] = args
      const clave = claveNueva()
      crearUsuario(db, { usuario, nombre, clave, rol: cmd === 'usuario' ? 'miembro' : cmd, tope: Number(valor('--tope', cmd === 'usuario' ? 2 : 20)), pc: bandera('--pc') })
      console.log(`Creado ${usuario}. Contraseña inicial (cámbiala al entrar): ${clave}`)
      break
    }
    case 'sesiones': {
      const base = path.join(os.homedir(), '.claude', 'projects')
      const filtro = (args[0] || '').toLowerCase()
      const lista = []
      for (const p of fs.existsSync(base) ? fs.readdirSync(base) : []) {
        const dir = path.join(base, p)
        if (!fs.statSync(dir).isDirectory() || (filtro && !p.toLowerCase().includes(filtro))) continue
        for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))) {
          const ruta = path.join(dir, f)
          lista.push({ ruta, fecha: fs.statSync(ruta).mtime })
        }
      }
      lista.sort((a, b) => b.fecha - a.fecha)
      for (const s of lista.slice(0, 40)) {
        const inicio = leerJsonlClaudeCode(s.ruta).split('\n')[0].slice(0, 100)
        console.log(`${s.fecha.toISOString().slice(0, 16)}  ${s.ruta}\n    ${inicio}`)
      }
      break
    }
    case 'paquete': {
      const [nombre, ...rutas] = args
      const id = crearPaquete(db, nombre)
      for (const r of rutas) console.log(r, '→', importarRuta(db, id, r))
      break
    }
    case 'dar':
      darPaquete(db, idUsuario(args[0]), db.prepare('SELECT id FROM paquetes WHERE nombre = ?').get(args[1])?.id ?? -1)
      console.log('Listo.')
      break
    case 'skill':
      db.prepare('INSERT OR IGNORE INTO permisos_skill (usuario_id, skill) VALUES (?, ?)').run(idUsuario(args[0]), args[1])
      console.log('Listo.')
      break
    case 'consumo':
      console.table(
        db.prepare(
          `SELECT u.usuario, c.papel, COUNT(*) llamadas, SUM(entrada) entrada, SUM(salida) salida, SUM(cache_lectura) cache, ROUND(SUM(usd),4) usd
           FROM consumo c JOIN usuarios u ON u.id=c.usuario_id WHERE c.creado >= datetime('now','-7 days') GROUP BY u.usuario, c.papel`,
        ).all(),
      )
      break
    case 'respaldar': {
      const r = crearRespaldos({ db, carpetaDatos: config.datos, ajustes: crearAjustes(db, config.datos) }).hacer('terminal')
      console.log(`Respaldo: ${path.join(config.datos, 'respaldos', r.nombre)} (${r.kb} KB)${r.copia ? ' · copia en ' + r.copia : ''}${r.errorCopia ? ' · ' + r.errorCopia : ''}`)
      break
    }
    case 'restaurar': {
      if (!args[0] || !fs.existsSync(args[0])) throw new Error('Indica el archivo .zip del respaldo')
      db.close()
      const r = restaurarRespaldo(path.resolve(args[0]), config.datos)
      console.log(`Restaurado (${r.restaurados} archivos). Lo que había antes quedó en ${r.anterior}. Ya puedes arrancar el servidor.`)
      break
    }
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 11).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
  }
} catch (e) {
  console.error('Error:', e.message)
  process.exit(1)
}
