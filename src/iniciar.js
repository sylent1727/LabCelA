// Servidor de LabCel IA. Lo arranca la app de escritorio (modo dev) o, en un servidor, `node src/iniciar.js`.
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { cargarConfig } from './config.js'
import { abrirBase } from './db.js'
import { cargarSkills } from './skills.js'
import { ponerZona } from './zona.js'
import { crearGestorNavegador } from './navegador.js'
import { crearPuente } from './puente.js'
import { crearOrquestador } from './orquestador.js'
import { crearServidor } from './servidor.js'
import { crearAjustes } from './ajustes.js'
import { crearProveedores } from './proveedores.js'
import { crearRespaldos } from './respaldos.js'
import { crearActualizaciones } from './actualizaciones.js'
import { crearWhatsApp } from './whatsapp.js'
import { crearConectores } from './conectores.js'
import { crearLector } from './archivos.js'
import { crearVoz } from './voz.js'
import { crearLlamadas } from './llamadas.js'
import { crearVozLocal } from './voz-local.js'
import { crearOido, puedeOir } from './oido.js'
import { crearVentanas } from './ventanas.js'
import { crearAutoTablero } from './autotablero.js'
import { crearTareas } from './tareas.js'
import { crearAveriguador } from './averiguar.js'
import { crearRecordatorios } from './recordatorios.js'
import { crearMapa } from './mapa.js'
import { crearGestor } from './gestor.js'
import { crearDocumentos } from './documentos.js'

export function armar(config, sobrescribir = {}) {
  const db = sobrescribir.db || abrirBase(path.join(config.datos, 'mesa.db'))
  const ajustes = crearAjustes(db, sobrescribir.db ? null : config.datos)
  // Ventanas compartidas (agentes de tmux): el servidor las sirve, el orquestador les pregunta (asistentes) y Codex puede
  // correr con la cuenta de su dueño (1.26).
  const ventanas = sobrescribir.ventanas || crearVentanas({ db })
  // El gestor de IAs del VPS (1.40.1) solo existe en el servidor (Linux) y escucha en la misma máquina.
  const urlGestor = sobrescribir.db || sobrescribir.obrero ? null : config.gestor ?? process.env.LABCEL_GESTOR ?? (process.platform === 'linux' ? 'http://127.0.0.1:8777' : null)
  const gestor = sobrescribir.gestor || crearGestor({ url: urlGestor, llave: () => ajustes.llave('gestor') })
  gestor.iniciar()
  const proveedores = crearProveedores({ ajustes, db, ventanas, gestor })
  const cabeza = sobrescribir.cabeza || proveedores.cabeza
  const obrero = sobrescribir.obrero || proveedores.obrero
  // Las skills viven con los datos del servidor (se suben desde la app); config puede agregar más carpetas.
  config.carpetasSkills = [path.join(config.datos, 'skills'), ...(config.carpetasSkills || [])]
  fs.mkdirSync(config.carpetasSkills[0], { recursive: true })
  const estado = { skills: cargarSkills(config.carpetasSkills) }
  const navegador =
    sobrescribir.navegador ||
    crearGestorNavegador({
      carpetaDatos: config.datos,
      canal: config.navegador?.canal,
      rutaEjecutable: config.navegador?.ruta,
      sinVentana: config.navegador?.sinVentana !== false,
    })
  const puente = sobrescribir.puente || crearPuente()
  ponerZona(config.zona) // el día del negocio empieza a medianoche de aquí (topes y gastos)
  const espacioDe = (u) => {
    const d = path.join(config.datos, 'espacios', u.usuario)
    fs.mkdirSync(d, { recursive: true })
    return d
  }
  // WhatsApp por puesto (usa el mismo gestor de navegadores) y apps de la empresa por API.
  const whatsapp = sobrescribir.whatsapp || crearWhatsApp({ db, navegador, carpetaMedios: path.join(config.datos, 'whatsapp-medios'), adelantar: true })
  if (!sobrescribir.db && !sobrescribir.whatsapp) setTimeout(() => whatsapp.calentar(), 4000).unref()
  const conectores = crearConectores({ db, ajustes, fetchImpl: sobrescribir.fetch })
  // Lector de archivos: PDF/Word/Excel/PowerPoint a texto; imágenes y PDF escaneados con el modelo que ve.
  const lector = crearLector({ db, vision: sobrescribir.vision || proveedores.lector, precios: config.precios })
  // Internet, imágenes y lo que ya se habló en las ventanas (1.47).
  const averiguador = sobrescribir.averiguador || crearAveriguador({ db, ventanas, espacioDe, agentePreferido: () => ajustes.general().codex?.agente || '' })
  if (!sobrescribir.db) averiguador.iniciar()
  const orquestador = crearOrquestador({
    db,
    ventanas,
    averiguador,
    cabeza,
    obrero,
    obtenerSkills: () => estado.skills,
    carpetasSkills: config.carpetasSkills,
    navegador,
    puente,
    espacioDe,
    whatsapp,
    conectores,
    lector,
    config: {
      ...config,
      obtenerModo: () => (sobrescribir.cabeza ? config.modo || 'auto' : proveedores.modo()),
      // Modo ahorro (ajuste de Modo dev, encendido por defecto). Con modelos falsos inyectados, solo si config.ahorro.
      obtenerAhorro: () => (sobrescribir.cabeza ? !!config.ahorro : ajustes.general().ahorro !== false),
      // Respuestas guardadas: apagadas salvo que el dev las prenda (o config.guardadas con modelos falsos).
      obtenerGuardadas: () => (sobrescribir.cabeza ? !!config.guardadas : !!ajustes.general().respuestas_guardadas),
      obtenerSoloConsulta: () => (sobrescribir.cabeza ? config.solo_consulta !== false : ajustes.general().solo_consulta !== false),
      obtenerCarpetaTickets: () => ajustes.general().carpeta_tickets,
    },
  })
  // Código de un solo uso para crear la primera cuenta (dev). La app de escritorio lo pasa sola.
  const sinUsuarios = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n === 0
  const instalacion = { codigo: sinUsuarios ? crypto.randomBytes(4).toString('hex') : null }
  // Respaldos diarios (solo con base en disco) y actualizaciones de la app desde los Releases de GitHub.
  const respaldos = sobrescribir.db ? sobrescribir.respaldos || null : crearRespaldos({ db, carpetaDatos: config.datos, ajustes })
  if (respaldos && !sobrescribir.db) respaldos.iniciar()
  const actualizaciones = sobrescribir.actualizaciones || crearActualizaciones({ ajustes })
  // Voz → texto (micrófono). sobrescribir.oyente permite probar sin gastar.
  const voz = crearVoz({ db, oyente: sobrescribir.oyente || proveedores.oyente, gastoHoy: orquestador.gastoHoy })
  // Pendientes que se llenan solos con el obrero. Con modelos falsos inyectados, solo si config.pendientes_auto.
  const autotablero = crearAutoTablero({ db, ventanas, obrero, precios: config.precios })
  if (sobrescribir.cabeza ? config.pendientes_auto : true) autotablero.iniciar()
  // Recordatorios por WhatsApp: se preparan solos a la hora del ajuste (con modelos falsos, solo si config.recordatorios).
  const recordatorios = crearRecordatorios({ db, ventanas })
  if (sobrescribir.cabeza ? config.recordatorios : true) recordatorios.iniciar()
  // Tareas programadas de cada persona. Con modelos falsos, el reloj solo si config.tareas.
  const tareas = crearTareas({ db, orquestador, ...(sobrescribir.tareas || {}) })
  orquestador.ponerTareas(tareas)
  if (sobrescribir.cabeza ? config.tareas : true) tareas.iniciar()
  // Mapa de ventanas (fichas, decisiones que esperan, código y preguntas a todas a la vez).
  const mapa = crearMapa({ db, ventanas, obrero, precios: config.precios })
  // Llamadas del equipo con cámara, transcripción (oyente de voz) y la IA (obrero).
  const vozLocal = sobrescribir.vozLocal ?? (sobrescribir.db ? null : crearVozLocal({ carpeta: config.datos }))
  const oido = sobrescribir.oido ?? (sobrescribir.db || config.llamadas?.oido === false || !puedeOir() ? null : crearOido({ carpeta: config.datos }))
  const llamadas = crearLlamadas({ db, obrero, voz, oido, precios: config.precios, ice: config.llamadas?.ice || null, turn: () => ajustes.turn(), silencioMs: config.llamadas?.silencio_ms, solosMs: config.llamadas?.solos_ms, cifrar: ajustes.cifrarTexto, descifrar: ajustes.descifrarTexto })
  // Documentos (1.58): el editor solo existe en el servidor del equipo (Linux) y escucha en la misma máquina.
  const documentos = sobrescribir.documentos || crearDocumentos({ db, carpeta: config.datos, puerto: () => servidor.address()?.port || config.puerto || 8787, url: config.documentos ?? (process.platform === 'linux' && !sobrescribir.db ? 'http://127.0.0.1:9980' : null) })
  if (!sobrescribir.db) (documentos.limpiar(), setInterval(documentos.limpiar, 86400_000).unref())
  const servidor = crearServidor({ documentos, db, config, orquestador, obrero, navegador, puente, estado, ajustes, proveedores, instalacion, respaldos, actualizaciones, whatsapp, conectores, lector, voz, ventanas, autotablero, recordatorios, mapa, llamadas, vozLocal, tareas })
  return { tareas, llamadas, ventanas, autotablero, recordatorios, mapa, db, servidor, orquestador, navegador, puente, estado, ajustes, proveedores, instalacion, respaldos, actualizaciones, whatsapp, conectores, lector, voz }
}

// Apagar sin dejar nada a medias (1.50): ya no recibe conexiones nuevas (el proxy contesta 502 y la app espera, public/red.js),
// pero termina lo que ya le habían pedido. Lo que se queda abierto a propósito (eventos en vivo, sondeos) no se espera.
export async function apagar(servidor, { maxMs = 5000 } = {}) {
  servidor.close()
  servidor.closeIdleConnections()
  const fin = Date.now() + maxMs
  while (servidor.aMedias() > 0 && Date.now() < fin) await new Promise((r) => setTimeout(r, 25))
}

const esPrincipal = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (esPrincipal) {
  const config = cargarConfig()
  const { servidor, estado, navegador, instalacion } = armar(config)
  servidor.listen(config.puerto, config.host, () => {
    console.log(`LabCel IA lista en http://${config.host}:${config.puerto}  ·  skills: ${estado.skills.size}`)
    if (instalacion.codigo) console.log(`Primera vez: abre la página y usa este código de instalación: ${instalacion.codigo}`)
  })
  const salir = async () => {
    await apagar(servidor)
    await Promise.race([navegador.cerrarTodo?.(), new Promise((r) => setTimeout(r, 5000))])
    process.exit(0)
  }
  process.on('SIGINT', salir)
  process.on('SIGTERM', salir)
}
