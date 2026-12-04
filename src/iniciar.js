// Servidor de LabCel IA. Lo arranca la app de escritorio (modo dev) o, en un servidor, `node src/iniciar.js`.
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { cargarConfig } from './config.js'
import { abrirBase } from './db.js'
import { cargarSkills } from './skills.js'
import { crearGestorNavegador } from './navegador.js'
import { crearPuente } from './puente.js'
import { crearOrquestador } from './orquestador.js'
import { crearServidor } from './servidor.js'
import { crearAjustes } from './ajustes.js'
import { crearProveedores } from './proveedores.js'

export function armar(config, sobrescribir = {}) {
  const db = sobrescribir.db || abrirBase(path.join(config.datos, 'mesa.db'))
  const ajustes = crearAjustes(db, sobrescribir.db ? null : config.datos)
  const proveedores = crearProveedores({ ajustes, db })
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
  const espacioDe = (u) => {
    const d = path.join(config.datos, 'espacios', u.usuario)
    fs.mkdirSync(d, { recursive: true })
    return d
  }
  const orquestador = crearOrquestador({
    db,
    cabeza,
    obrero,
    obtenerSkills: () => estado.skills,
    carpetasSkills: config.carpetasSkills,
    navegador,
    puente,
    espacioDe,
    config: { ...config, obtenerModo: () => (sobrescribir.cabeza ? config.modo || 'auto' : proveedores.modo()) },
  })
  // Código de un solo uso para crear la primera cuenta (dev). La app de escritorio lo pasa sola.
  const sinUsuarios = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n === 0
  const instalacion = { codigo: sinUsuarios ? crypto.randomBytes(4).toString('hex') : null }
  const servidor = crearServidor({ db, config, orquestador, obrero, navegador, puente, estado, ajustes, proveedores, instalacion })
  return { db, servidor, orquestador, navegador, puente, estado, ajustes, proveedores, instalacion }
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
    await navegador.cerrarTodo?.()
    process.exit(0)
  }
  process.on('SIGINT', salir)
  process.on('SIGTERM', salir)
}
