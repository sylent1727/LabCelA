// Texto del avance de la descarga de una actualización (1.32.12): «45 % · 58 de 128 MB · faltan unos 2 min».
'use strict'
const mb = (b) => Math.round((Number(b) || 0) / 1048576)
function tiempoFaltante(segundos) {
  const s = Number(segundos)
  if (!Number.isFinite(s) || s <= 0) return ''
  if (s < 50) return 'menos de un minuto'
  const min = Math.round(s / 60)
  if (min < 60) return `unos ${min} min`
  const h = Math.floor(min / 60)
  const resto = min % 60
  return `unas ${h} h${resto ? ` ${resto} min` : ''}`
}
function textoProgreso({ porcentaje, bajado, total, velocidad } = {}) {
  const p = Math.max(0, Math.min(100, Math.floor(Number(porcentaje) || (total ? (bajado / total) * 100 : 0))))
  const partes = [`${p} %`]
  if (total) partes.push(`${mb(bajado)} de ${mb(total)} MB`)
  const falta = total && velocidad > 0 ? tiempoFaltante((total - bajado) / velocidad) : ''
  partes.push(falta ? `faltan ${falta}` : 'calculando el tiempo…')
  return partes.join(' · ')
}
module.exports = { textoProgreso, tiempoFaltante }
