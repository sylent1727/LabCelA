// Nombres y palabras de la empresa en la transcripción (1.48): el modelo escribe lo que oye («Vanessa», «Cesca», «Avic»)
// y aquí se cambia por como se escribe aquí («Vanesa», «Xesca», «Abic»), comparando cómo SUENA en español. Sin IA.
const plano = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

// Dos palabras que suenan igual dan lo mismo: «Brayan» y «Bryan» no, «Xesca» y «Cesca» sí.
export function comoSuena(t) {
  return plano(t)
    .replace(/[^a-z0-9]/g, '')
    .replace(/ph/g, 'f').replace(/sh/g, 's').replace(/ch/g, '1').replace(/ll/g, 'y')
    .replace(/qu(?=[ei])/g, 'k').replace(/gu(?=[ei])/g, '2').replace(/g(?=[ei])/g, 'j').replace(/2/g, 'g')
    .replace(/c(?=[ei])/g, 's').replace(/[cq]/g, 'k')
    .replace(/^x/, 's').replace(/x/g, 'ks').replace(/z/g, 's').replace(/v/g, 'b').replace(/w/g, 'u').replace(/h/g, '').replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1')
}

// «Brian» por «Brayan»: le falta una vocal de en medio. Nada de cambiar consonantes ni finales (Lorena/morena, Blanca/blanco).
const faltaVocal = (corta, larga) => {
  if (larga.length < 6 || corta.length !== larga.length - 1) return false
  for (let i = 1; i < larga.length - 1; i++) if (/[aeiou]/.test(larga[i]) && larga.slice(0, i) + larga.slice(i + 1) === corta) return true
  return false
}
// En palabras largas se perdona una letra («Marlet Place» por «Marketplace»).
const unaLetra = (a, b) => a.length === b.length && b.length >= 9 && [...a].filter((c, i) => c !== b[i]).length === 1

// «TaskUs = tasus, tasque» por renglón → [{ palabra, suena: [...] }]. Sin «=» también vale.
export function leerPalabras(texto) {
  const r = new Map()
  for (const l of String(texto || '').split(/\r?\n/)) {
    const [p, s = ''] = l.split('=')
    const palabra = p.replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!palabra || !comoSuena(palabra)) continue
    r.set(plano(palabra), { palabra, suena: s.split(',').map((x) => x.trim().slice(0, 40)).filter((x) => comoSuena(x)).slice(0, 12) })
    if (r.size >= 200) break
  }
  return [...r.values()]
}

// Las que usa todo el equipo; lo que se escriba en Llamadas → Nombres y palabras manda.
const DE_FABRICA = leerPalabras('LabCel = la upsel, la absel, absel, lab sel, labsel, lab sell, lapsel\nMarketplace\nMessenger\nWhatsApp = atsap, guatsap, wasap, guasap\nFacebook')

// nombres: de personas y perfiles (cuidadosos); palabras: las que escribió alguien, con lo que «suena» tal cual.
export function crearCorrector({ nombres = [], palabras: suyas = [] }) {
  const palabras = [...suyas, ...DE_FABRICA.filter((d) => !suyas.some((p) => plano(p.palabra) === plano(d.palabra)))]
  const lista = [
    ...palabras.map((p) => ({ palabra: p.palabra, clave: comoSuena(p.palabra) })),
    ...nombres.map((x) => ({ palabra: String(x).trim(), clave: comoSuena(x) })),
  ].filter((x) => x.clave.length >= 4)
  const exactas = new Map(palabras.flatMap((p) => p.suena.map((s) => [plano(s).replace(/[^a-z0-9ñ ]/g, '').replace(/\s+/g, ' ').trim(), p.palabra])))
  const planas = new Set(lista.map((x) => plano(x.palabra)))

  const buscar = (trozo, inicial) => {
    const exacta = exactas.get(plano(trozo))
    if (exacta) return exacta
    if (planas.has(plano(trozo))) return null // ya está bien escrita
    const clave = comoSuena(trozo)
    const propio = /^\p{Lu}/u.test(trozo) && !inicial
    // Las cortas chocan con palabras de diario («vea» y «Bea»): solo si el modelo ya las tomó por nombre.
    const x = lista.find((l) => l.clave === clave && (l.clave.length >= 5 || propio))
      || lista.find((l) => /^\p{Lu}/u.test(trozo) && (faltaVocal(clave, l.clave) || unaLetra(clave, l.clave)))
    return x?.palabra || null
  }

  return (texto) => {
    const partes = String(texto || '').split(/([\p{L}\p{N}]+)/u) // impares = palabras
    let r = partes[0]
    for (let i = 1; i < partes.length; i += 2) {
      const inicial = !r.trim() || /[.?!¿¡]\s*$/.test(r)
      let hecho = 0
      for (const k of [3, 2, 1]) { // «Lab Cel», «task us»
        const fin = i + (k - 1) * 2
        if (fin >= partes.length || partes.slice(i + 1, fin).some((s, j) => j % 2 === 0 && s !== ' ')) continue
        const nueva = buscar(partes.slice(i, fin + 1).join(''), inicial)
        if (!nueva) continue
        r += nueva + partes[fin + 1]
        hecho = k
        break
      }
      if (hecho) i += (hecho - 1) * 2
      else r += partes[i] + partes[i + 1]
    }
    return r
  }
}
