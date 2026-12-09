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
//   sudo node src/cli.js claude-code --cuenta <cuenta-linux> --usuario <admin> --paquete "<Paquete>" [--quitar]
//        conecta el Claude Code de esta misma máquina, sin la app (p. ej. el de los agentes en el VPS)
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cargarConfig } from './config.js'
import { abrirBase } from './db.js'
import { crearUsuario } from './auth.js'
import { crearPaquete, importarRuta, darPaquete, leerJsonlClaudeCode } from './conocimiento.js'
import { crearAjustes } from './ajustes.js'
import { crearRespaldos, restaurarRespaldo } from './respaldos.js'
import { crearConexion } from './conexiones.js'
import { scriptSh, entradaGancho, ajustarSettings, MARCA } from './gancho-claude.js'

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
    case 'claude-code':
      claudeCodeLocal()
      break
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 13).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
  }
} catch (e) {
  console.error('Error:', e.message)
  process.exitCode = 1
}

// Conecta (o con --quitar, desconecta) el Claude Code de ESTA máquina, p. ej. el que corre con sus agentes en el mismo
// VPS, sin la app de escritorio: crea la conexión, escribe el gancho en ~/.labcel de esa cuenta y lo registra en su
// ~/.claude/settings.json. La llave no se muestra nunca: va directo al script (solo esa cuenta lo puede leer).
// Sube a http://127.0.0.1:<puerto> (sin salir a internet). Con sudo, porque escribe en la carpeta de otra cuenta.
function claudeCodeLocal() {
  const cuenta = valor('--cuenta')
  if (!cuenta) throw new Error('Falta --cuenta <cuenta de Linux donde corre Claude Code> (p. ej. root o ubuntu)')
  let casa = valor('--carpeta') // solo para pruebas; normalmente sale de la cuenta
  let uid = null
  let gid = null
  if (!casa) {
    let linea = ''
    try {
      linea = execFileSync('getent', ['passwd', cuenta], { encoding: 'utf8' }).trim()
    } catch {}
    if (!linea) throw new Error(`No existe la cuenta ${cuenta} en esta máquina`)
    const partes = linea.split(':')
    uid = Number(partes[2])
    gid = Number(partes[3])
    casa = partes[5]
  }
  const nombre = String(valor('--nombre', `Claude Code de ${cuenta} (${os.hostname()})`)).slice(0, 80)
  const carpeta = path.join(casa, '.labcel')
  const script = path.join(carpeta, `${MARCA}.sh`)
  const ajustes = path.join(casa, '.claude', 'settings.json')
  const leerAjustes = () => (fs.existsSync(ajustes) ? JSON.parse(fs.readFileSync(ajustes, 'utf8')) : {})
  const deLaCuenta = (ruta) => uid !== null && process.getuid?.() === 0 && fs.chownSync(ruta, uid, gid)

  // Una conexión por nombre: correrlo otra vez cambia la llave y la anterior deja de servir.
  db.prepare("DELETE FROM conexiones_claude WHERE tipo = 'code' AND nombre = ?").run(nombre)
  if (bandera('--quitar')) {
    if (fs.existsSync(ajustes)) fs.writeFileSync(ajustes, JSON.stringify(ajustarSettings(leerAjustes(), null), null, 2))
    fs.rmSync(script, { force: true })
    console.log(`Listo: el Claude Code de ${cuenta} ya no sube sus sesiones.`)
    return
  }
  const u = db.prepare('SELECT id, rol FROM usuarios WHERE usuario = ?').get(String(valor('--usuario', '')).toLowerCase())
  if (!u) throw new Error('Falta --usuario <tu usuario de LabCel IA> (admin o dev)')
  if (!['admin', 'dev'].includes(u.rol)) throw new Error('El usuario debe ser admin o dev (las conexiones actúan como quien las crea)')
  const paquete = valor('--paquete')
  if (!paquete) throw new Error('Falta --paquete "<Nombre>" (a dónde van las sesiones; se crea si no existe)')
  const proyectos = String(valor('--proyectos', '')).split(',').join('\n')
  const { token } = crearConexion(db, { tipo: 'code', nombre, usuarioId: u.id, paqueteId: crearPaquete(db, paquete), proyectos })

  fs.mkdirSync(carpeta, { recursive: true, mode: 0o700 })
  fs.writeFileSync(script, scriptSh({ servidor: valor('--servidor', `http://127.0.0.1:${config.puerto || 8787}`), token }), { mode: 0o700 })
  fs.chmodSync(script, 0o700)
  const nuevaClaude = !fs.existsSync(path.dirname(ajustes))
  fs.mkdirSync(path.dirname(ajustes), { recursive: true })
  fs.writeFileSync(ajustes, JSON.stringify(ajustarSettings(leerAjustes(), entradaGancho({ sistema: 'linux', ruta: script })), null, 2))
  for (const r of [carpeta, script, ajustes, ...(nuevaClaude ? [path.dirname(ajustes)] : [])]) deLaCuenta(r)
  console.log(`Listo: el Claude Code de ${cuenta} sube cada sesión al paquete «${paquete}» (al terminar respuestas, a lo más cada 15 min, y al cerrar). Las llaves y contraseñas se tapan.`)
}

// Si se corrió con sudo, la base sigue siendo de la cuenta del servicio (si no, el servidor ya no podría escribirla).
try {
  db.close()
} catch {}
if (process.getuid?.() === 0) {
  const { uid, gid } = fs.statSync(config.datos)
  for (const f of ['mesa.db', 'mesa.db-wal', 'mesa.db-shm']) {
    const ruta = path.join(config.datos, f)
    if (fs.existsSync(ruta)) fs.chownSync(ruta, uid, gid)
  }
}
