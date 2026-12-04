// Configuración de arranque del servidor (puerto, carpeta de datos). Las llaves y modelos NO van aquí:
// se ponen en la app, Modo dev (se guardan cifradas en la base del servidor).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PRECIOS } from './llm.js'

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const POR_DEFECTO = {
  puerto: 8787,
  host: '127.0.0.1',
  datos: './datos',
  carpetasSkills: [],
  navegador: { canal: 'msedge', sinVentana: true },
  maxContexto: 5000,
  trozos: 5,
  maxTareas: 4,
  cookieSegura: false,
  precios: {},
}

export function cargarConfig(ruta = process.env.LABCEL_CONFIG || path.join(RAIZ, 'config.json'), extra = {}) {
  let propia = {}
  if (ruta && fs.existsSync(ruta)) propia = JSON.parse(fs.readFileSync(ruta, 'utf8'))
  propia = { ...propia, ...extra }
  const c = { ...POR_DEFECTO, ...propia }
  c.navegador = { ...POR_DEFECTO.navegador, ...(propia.navegador || {}) }
  c.precios = { ...PRECIOS, ...(propia.precios || {}) }
  const base = ruta && fs.existsSync(ruta) ? path.dirname(path.resolve(ruta)) : RAIZ
  c.datos = path.resolve(base, c.datos)
  c.carpetasSkills = c.carpetasSkills.map((d) => path.resolve(base, d))
  const instr = path.join(c.datos, 'instrucciones.md')
  c.instrucciones = fs.existsSync(instr) ? fs.readFileSync(instr, 'utf8') : ''
  return c
}
