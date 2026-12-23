// Gastos de IA en una sola pantalla (1.36): lo que cobra LabCel por persona y por uso (tabla `consumo`), lo de los bots
// de Facebook (`bots_consumo`, lo mandan sus PCs) y, aparte, a cuánto equivalen las ventanas de Claude (eso va en el
// plan, no se paga por uso). El aviso del mes solo avisa: lo que detiene es el tope diario de cada persona.
import { registrar } from './db.js'
import { costoUsd, tienePrecio } from './llm.js'
import { resumenConsumo } from './consumo.js'
import { diaDe, fechaSql, inicioDeDia, msDeSql, sumarDias } from './zona.js'

export const DIAS_GASTOS = 30
export const AVISO_DESDE = 0.8
const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
const redondo = (n) => Math.round(n * 1e4) / 1e4

const USOS = {
  cabeza: 'Chat', obrero: 'Chat', triaje: 'Chat', resumen: 'Chat', lector: 'Leer fotos y archivos', voz: 'Voz', whatsapp: 'WhatsApp',
  pendientes: 'Pendientes y mapa', mapa: 'Pendientes y mapa', bots: 'Mejorar los bots', llamada: 'Llamadas',
}
export const usoDe = (papel) => USOS[papel] || (String(papel).startsWith('llamada') ? USOS.llamada : 'Otros')
export const USOS_BOTS = { contestar: 'Contestar mensajes', publicar: 'Escribir anuncios', grupos: 'Comentarios y grupos', aprender: 'Aprender qué funciona' }

// Lo que mandan las PCs de los bots: la suma por día reemplaza a la que había (repetir un reporte no cuenta doble).
export function guardarConsumoBots(db, pc, filas, { precios = {}, ahora = Date.now() } = {}) {
  if (!Array.isArray(filas)) return
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0)
  const poner = db.prepare(`INSERT INTO bots_consumo (pc, dia, cuenta, para, modelo, llamadas, entrada, salida, usd, sin_precio) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (pc, dia, cuenta, para, modelo) DO UPDATE SET llamadas = excluded.llamadas, entrada = excluded.entrada, salida = excluded.salida, usd = excluded.usd, sin_precio = excluded.sin_precio`)
  const manana = sumarDias(diaDe(ahora), 1)
  for (const f of filas.slice(0, 500)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(f?.dia) || f.dia > manana || !Object.hasOwn(USOS_BOTS, f.para)) continue
    const modelo = String(f.modelo || '').slice(0, 80)
    // El proveedor no dijo el costo de algunas: se calculan con la tabla de precios o se cuentan como «sin precio».
    const conPrecio = tienePrecio(modelo, precios)
    const extra = conPrecio ? costoUsd(modelo, { entrada: n(f.entrada_sin_costo), salida: n(f.salida_sin_costo), cache_lectura: 0, cache_escritura: 0 }, precios) : 0
    poner.run(pc, f.dia, String(f.cuenta || '').toLowerCase().slice(0, 40), f.para, modelo, Math.floor(n(f.llamadas)), Math.floor(n(f.entrada)), Math.floor(n(f.salida)), n(f.usd) + extra, conPrecio ? 0 : Math.floor(n(f.sin_costo)))
  }
  db.prepare('DELETE FROM bots_consumo WHERE dia < ?').run(sumarDias(diaDe(ahora), -400))
}

// Lo que va del plan (Codex), del crédito mensual o de prueba no se cobra: un $0 ahí es correcto.
const esGratis = (modelo) => !modelo || /^(prueba|falso|codex|credito\/)|:free$/.test(modelo)

export function gastoMes(db, ahora = Date.now()) {
  const inicio = `${diaDe(ahora).slice(0, 7)}-01`
  const labcel = db.prepare('SELECT COALESCE(SUM(usd), 0) AS t FROM consumo WHERE creado >= ?').get(fechaSql(inicioDeDia(inicio))).t
  const bots = db.prepare('SELECT COALESCE(SUM(usd), 0) AS t FROM bots_consumo WHERE dia >= ?').get(inicio).t
  return labcel + bots
}

export function avisoDelMes(db, ajustes) {
  const v = Number(ajustes?.dato('aviso_gasto_mes'))
  return Number.isFinite(v) && v > 0 ? v : 0
}
export function guardarAvisoDelMes(db, ajustes, usuario, usd) {
  const v = Number(usd)
  if (!Number.isFinite(v) || v < 0 || v > 100000) throw error(400, 'Escribe una cantidad en dólares (0 = sin aviso)')
  ajustes.guardarDato('aviso_gasto_mes', Math.round(v * 100) / 100)
  registrar(db, usuario.id, 'aviso_gasto_mes', `${v} USD`)
  return { ok: true }
}

export function gastos(db, { ajustes = null, precios = {}, ahora = Date.now() } = {}) {
  const hoy = diaDe(ahora)
  const dias = Array.from({ length: DIAS_GASTOS }, (_, i) => sumarDias(hoy, i - DIAS_GASTOS + 1))
  const inicioMes = `${hoy.slice(0, 7)}-01`
  const semana = sumarDias(hoy, -6)
  const desde = inicioMes < dias[0] ? inicioMes : dias[0]
  const porDia = new Map(dias.map((d) => [d, { dia: d, labcel: 0, bots: 0 }]))
  const total = { hoy: 0, semana: 0, mes: 0 }
  const personas = new Map()
  const usos = new Map()
  const usosBots = new Map()
  const sinPrecio = new Map()
  const sumar = (mapa, clave, dia, usd, llamadas) => {
    const x = mapa.get(clave) || { nombre: clave, hoy: 0, semana: 0, mes: 0, llamadas: 0 }
    if (dia === hoy) x.hoy += usd
    if (dia >= semana) x.semana += usd
    if (dia >= inicioMes) { x.mes += usd; x.llamadas += llamadas }
    mapa.set(clave, x)
  }
  const anotar = (dia, usd, tipo) => {
    if (dia === hoy) total.hoy += usd
    if (dia >= semana) total.semana += usd
    if (dia >= inicioMes) total.mes += usd
    if (porDia.has(dia)) porDia.get(dia)[tipo] += usd
  }
  const filas = db.prepare(`SELECT strftime('%Y-%m-%d %H:00:00', c.creado) AS hora, COALESCE(u.nombre, 'Cuenta borrada') AS persona, c.papel, c.modelo,
      COUNT(*) AS llamadas, SUM(c.entrada + c.salida) AS tokens, SUM(c.usd) AS usd FROM consumo c LEFT JOIN usuarios u ON u.id = c.usuario_id
      WHERE c.creado >= ? GROUP BY hora, c.usuario_id, c.papel, c.modelo`).all(fechaSql(inicioDeDia(desde)))
  for (const f of filas) {
    const dia = diaDe(msDeSql(f.hora))
    anotar(dia, f.usd, 'labcel')
    sumar(personas, f.persona, dia, f.usd, f.llamadas)
    sumar(usos, usoDe(f.papel), dia, f.usd, f.llamadas)
    if (!f.usd && f.tokens > 0 && !esGratis(f.modelo) && !tienePrecio(f.modelo, precios)) sinPrecio.set(f.modelo, (sinPrecio.get(f.modelo) || 0) + f.llamadas)
  }
  for (const f of db.prepare('SELECT dia, para, modelo, SUM(llamadas) AS llamadas, SUM(usd) AS usd, SUM(sin_precio) AS sin_precio FROM bots_consumo WHERE dia >= ? GROUP BY dia, para, modelo').all(desde)) {
    anotar(f.dia, f.usd, 'bots')
    sumar(usosBots, USOS_BOTS[f.para] || f.para, f.dia, f.usd, f.llamadas)
    if (f.sin_precio && !esGratis(f.modelo)) sinPrecio.set(f.modelo, (sinPrecio.get(f.modelo) || 0) + f.sin_precio)
  }
  const lista = (m) => [...m.values()].map((x) => ({ ...x, hoy: redondo(x.hoy), semana: redondo(x.semana), mes: redondo(x.mes) })).sort((a, b) => b.mes - a.mes || b.llamadas - a.llamadas)
  const aviso = avisoDelMes(db, ajustes)
  const topes = db.prepare('SELECT id, nombre, tope_diario_usd AS tope FROM usuarios WHERE tope_diario_usd > 0').all()
    .map((u) => ({ nombre: u.nombre, tope: u.tope, hoy: redondo(db.prepare('SELECT COALESCE(SUM(usd), 0) AS t FROM consumo WHERE usuario_id = ? AND creado >= ?').get(u.id, fechaSql(inicioDeDia(hoy))).t) }))
    .filter((u) => u.hoy >= u.tope * AVISO_DESDE)
  const ventanas = resumenConsumo(db, 7)
  // El plan de Codex no se cobra por pregunta, pero se acaba: en qué se va.
  const plan = new Map()
  for (const f of filas) {
    if (!/^codex/.test(f.modelo)) continue
    const dia = diaDe(msDeSql(f.hora))
    const x = plan.get(usoDe(f.papel)) || { nombre: usoDe(f.papel), hoy: 0, semana: 0 }
    if (dia === hoy) x.hoy += f.llamadas
    if (dia >= semana) x.semana += f.llamadas
    plan.set(x.nombre, x)
  }
  return {
    hoy: redondo(total.hoy), semana: redondo(total.semana), mes: redondo(total.mes), inicio_mes: inicioMes,
    dias: [...porDia.values()].map((d) => ({ dia: d.dia, labcel: redondo(d.labcel), bots: redondo(d.bots), usd: redondo(d.labcel + d.bots) })),
    personas: lista(personas), usos: lista(usos), bots: lista(usosBots),
    bots_reportan: !!db.prepare('SELECT 1 FROM bots_consumo LIMIT 1').get(),
    sin_precio: [...sinPrecio].map(([modelo, llamadas]) => ({ modelo, llamadas })),
    aviso_mes: aviso, parte_mes: aviso ? Math.round((total.mes / aviso) * 100) : null, topes,
    plan: [...plan.values()].filter((x) => x.semana).sort((a, b) => b.semana - a.semana),
    ventanas: { hoy: redondo(ventanas.totalHoy || 0), semana: redondo(ventanas.total || 0) },
  }
}
