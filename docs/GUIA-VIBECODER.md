# Guía para modificar LabCel IA (sin ser programador)

Esta guía es para quien quiere cambiar la app pidiéndoselo a una IA (Claude Code, Cursor…). No necesitas saber programar: necesitas saber **qué pedir**, **dónde está cada cosa** y **cómo probar sin romper nada**.

> Regla de oro: primero pruebas en tu computadora con **modo prueba** (no gasta), corres `npm test`, y solo entonces subes el cambio.

---

## 1. Lo que necesitas (una sola vez)

1. **Node.js 24** o más nuevo: <https://nodejs.org> (botón «LTS»).
2. **Git**: <https://git-scm.com>.
3. **Microsoft Edge** o **Google Chrome** (para el navegador de la IA y WhatsApp).
4. **Claude Code** (o el asistente que uses) abierto en la carpeta del proyecto.
5. Acceso al repo privado `sylent1727/LabCelA` en GitHub.

```powershell
git clone https://github.com/sylent1727/LabCelA.git
cd LabCelA
npm install
```

## 2. Correrla en tu computadora

Opción A, como página web (lo más rápido para probar cambios):

```powershell
npm start
```

Abre <http://127.0.0.1:8787>. La primera vez la consola imprime un **código de instalación**: úsalo para crear tu cuenta dev. Luego, en **Modo dev**, deja marcado **Modo prueba**: las respuestas son de ejemplo y **no gasta nada**.

Opción B, como la app de escritorio:

```powershell
npm run app
```

Elige «Modo dev: esta computadora es el servidor».

Tus datos de prueba quedan en la carpeta `datos/` (no se suben a GitHub). Si quieres empezar de cero, cierra la app y borra `datos/`.

> Después de cambiar algo en `public/` basta con recargar la página (F5). Si cambias algo en `src/`, detén el servidor (Ctrl+C) y vuelve a correr `npm start`.

## 3. Mapa del proyecto: dónde está cada cosa

| Quiero cambiar… | Archivo |
|---|---|
| Lo que se ve: pantallas, botones, textos | `public/index.html` (estructura), `public/app.js` (lo que hacen los botones), `public/estilo.css` (colores y tamaños) |
| Cómo piensa el asistente (instrucciones de la cabeza y los obreros) | `src/orquestador.js` (busca `systemCabeza` y `SYSTEM_OBRERO`) |
| Respuestas guardadas (qué tan parecida debe ser la pregunta, palabras que se ignoran) | `src/respuestas.js` (`UMBRAL_DIRECTA`, `RELLENO`); pantalla en `public/app.js` (busca `adminRespuestas`) |
| Modo ahorro (qué tan cortas las respuestas, cuánto historial, saludos sin IA) | `src/orquestador.js` (busca `AHORRO`, `NOTA_BREVE` y `respuestaTrivial`) |
| La respuesta mientras se escribe (cada cuánto se repinta, el cursor que parpadea) | `public/app.js` (busca `borrador`), `public/estilo.css` (`.escribiendo`); del lado del servidor `src/vivo.js` y los eventos `parcial` en `src/orquestador.js` |
| Lo que el asistente puede **hacer** (herramientas) | `src/herramientas.js` |
| Las direcciones de la API (lo que llaman las pantallas) | `src/servidor.js` (cada `ruta('GET', '/api/...')`) |
| La base de datos (tablas) | `src/db.js` |
| WhatsApp por puesto | `src/whatsapp.js` (si WhatsApp cambia su página, se ajusta `SELECTORES`) |
| Apps de la empresa por API | `src/conectores.js` |
| Leer archivos y fotos (PDF, Word, Excel, PowerPoint, imágenes) | `src/archivos.js` (formatos que acepta: `ACEPTA`; instrucciones del lector: `SYSTEM_LECTOR`) |
| Voz y cámara | `public/voz.js` (micrófono, pausas, leer en voz alta, cámara), `src/voz.js` (transcribir), botones en `public/app.js` (busca «voz: dictar») |
| Permisos de micrófono/cámara en la app | `escritorio/main.cjs` (`configurarPermisos`), Mac: `build/entitlements.mac.plist` y `extendInfo` en `package.json` |
| Navegador de la IA | `src/navegador.js` |
| Conocimiento (chats de Claude, documentos, búsqueda) | `src/conocimiento.js` |
| Qué datos se tapan al importar (llaves, contraseñas) | `src/conocimiento.js` (busca `SECRETOS` y `taparSecretos`) |
| Conectar Claude: gancho de Claude Code (cada cuánto sube) y conector de claude.ai (sus herramientas) | `src/gancho-claude.js` (`CADA_MIN`, los scripts), `src/conexiones.js`, `src/mcp.js` (`HERRAMIENTAS`); pantalla en `public/app.js` (busca «Conectar Claude») |
| Pasar el servidor a un VPS | `docs/VPS.md` |
| Skills | `src/skills.js` |
| Modelos, llaves, precios | `src/ajustes.js`, `src/proveedores.js`, `src/llm.js` |
| Respaldos / actualizaciones | `src/respaldos.js`, `src/actualizaciones.js` |
| App de escritorio (ventana, menú, bandeja, actualizar) | `escritorio/main.cjs` |
| Control de la PC de cada persona | `agente-pc/agente-pc.js` |
| Construir instaladores en GitHub | `.github/workflows/app.yml` |
| Pruebas automáticas | `test/*.test.mjs` |

Palabras que vas a ver en el código:

- **cabeza**: Claude; decide y reparte, nunca usa herramientas.
- **obrero**: DeepSeek; hace el trabajo con herramientas.
- **triaje**: la primera llamada barata que decide si hace falta la cabeza.
- **puesto**: un rol con su WhatsApp, conocimiento, skills y apps (p. ej. «Supervisor de sucursales»).
- **paquete**: un grupo de conocimiento (chats y documentos).
- **conector**: una app de la empresa conectada por API.
- **lector**: el modelo que «ve» (Claude Haiku por OpenRouter); pasa fotos y PDF escaneados a texto una sola vez.
- **adjunto**: un archivo que alguien subió en el chat; se guarda en su espacio (`adjuntos/`) con su versión en texto (`.txt`).
- **oyente**: el modelo que pasa la voz a texto (Whisper turbo por OpenRouter).
- **turno**: en conversación por voz, lo que dices hasta que haces una pausa (`escucharTurno` en `public/voz.js`; la pausa son 1.1 s).
- **bitácora**: registro de acciones importantes (quién envió qué, quién vio qué).

## 4. Cómo pedir cambios a la IA (ejemplos que funcionan)

Sé concreto: qué quieres, dónde se ve y cómo sabrás que funciona.

- «En la pestaña WhatsApp agrega un botón "Marcar como pendiente" junto a cada chat que guarde el chat en una lista de pendientes del puesto. Agrega la tabla en `src/db.js`, la ruta en `src/servidor.js` y el botón en `public/app.js`. Agrega una prueba en `test/` y corre `npm test`.»
- «Agrega una herramienta para que el asistente pueda consultar el clima. Sigue el formato de las herramientas en `src/herramientas.js`, en un grupo nuevo, y menciónalo en el prompt de la cabeza.»
- «El resumen de WhatsApp al iniciar sesión es muy largo; que sean máximo 4 viñetas.» (está en `src/servidor.js`, ruta `/api/whatsapp/resumen`)
- «Cambia el color principal a azul.» (`--acento` en `public/estilo.css`)

Y siempre termina con: **«corre `npm test` y dime si todo pasa»**.

## 5. Recetas comunes

### Agregar una herramienta para el asistente

En `src/herramientas.js`, dentro de la lista `HERRAMIENTAS`, cada herramienta tiene esta forma:

```js
{
  nombre: 'clima_hoy',                 // sin espacios
  grupo: 'conocimiento',               // qué obreros la reciben
  descripcion: 'Dice el clima de hoy en una ciudad.',  // lo que lee la IA para decidir usarla
  parametros: obj({ ciudad: s('nombre de la ciudad') }),
  // opcional: si devuelve un texto, se le pide el «sí» a la persona antes de hacerlo
  peligro: async (args) => null,
  ejecutar: async ({ ciudad }, ctx) => `Soleado en ${ciudad}`,
},
```

Si es algo que **manda, paga, borra o cambia datos**, ponle `peligro` que devuelva una frase («Enviar correo a …»): así siempre pide permiso.

### Agregar un campo a una tabla que ya existe

No cambies el `CREATE TABLE` de una tabla vieja (las bases del equipo ya existen y no se actualizarían). Agrégalo en `COLUMNAS_NUEVAS` de `src/db.js`:

```js
export const COLUMNAS_NUEVAS = [
  ['usuarios', 'telefono', "TEXT NOT NULL DEFAULT ''"],
]
```

Las tablas **nuevas** sí van en el `ESQUEMA` con `CREATE TABLE IF NOT EXISTS`.

### Agregar una pantalla o pestaña

1. `public/index.html`: un botón en `<nav class="pestanas">` con `data-pestana="nombre"` y una `<section id="p-nombre" class="panel" hidden>`.
2. `public/app.js`: en el bloque «pestañas», qué hacer al abrirla.
3. Si necesita datos del servidor, una ruta nueva en `src/servidor.js`. Usa `{ admin: true }` o `{ dev: true }` si solo la deben usar administradores o el dev.

### Si WhatsApp deja de leer los chats

WhatsApp a veces cambia su página. Pídele a la IA: «abre `src/whatsapp.js`, revisa `SELECTORES` contra la página actual de WhatsApp Web y ajústalos; luego corre la prueba `MESA_PRUEBA_NAVEGADOR=1`». La prueba con una página simulada está en `test/v12.test.mjs` (y la de las fotos del chat, en `test/v13.test.mjs`; el selector de fotos es `SELECTORES.imagen`).

### Aceptar otro tipo de archivo

Pídele a la IA: «en `src/archivos.js` agrega soporte para `.odt` (o el que sea): un caso en `tipoDe`, una función que lo pase a texto en `extraerSinIA`, súmalo a `ACEPTA` (y al `ACEPTA` de `public/app.js`), y una prueba en `test/v13.test.mjs` con un archivo de ejemplo hecho en `test/ayuda-archivos.mjs`».

## 6. Probar

```powershell
npm test
```

Todas deben salir bien (sin «fail»). Las pruebas usan modelos falsos: **no gastan**. Para incluir las pruebas con Edge real:

```powershell
$env:MESA_PRUEBA_NAVEGADOR = "1"; npm test
```

Además, prueba a mano en modo prueba lo que cambiaste (y con una cuenta «miembro», no solo con la dev: los permisos son distintos).

## 7. Subir el cambio

```powershell
git add -A
git commit -m "Qué cambiaste, en una línea"
git push origin main
```

- Mensajes de commit en español, cortos y claros. **Sin firmas de IA** (nada de «Co-Authored-By: Claude» ni «Generated with…»).
- `git status` antes de `git add`: revisa que **no** aparezcan `datos/`, `config.json`, `.env` ni nada con llaves. (El `.gitignore` ya los excluye; no lo quites.)

### Publicar una versión para el equipo

Las apps del equipo se actualizan solas desde los Releases de GitHub. Para sacar una versión:

1. Sube el número en `package.json` → `"version": "1.2.1"` (cambios chicos: último número; funciones nuevas: el de en medio).
2. Commit y push.
3. Etiqueta y súbela:

```powershell
git tag v1.2.1
git push origin v1.2.1
```

GitHub construye los instaladores de Windows y Mac (~10 min, pestaña **Actions**) y crea el Release. Las apps lo bajan solas en las siguientes horas (o menú **LabCel IA → Buscar actualizaciones…**).

## 8. Si algo se rompe

- **Deshacer el último commit ya subido:** `git revert HEAD` y `git push origin main` (crea un commit que lo deshace; no borra historia).
- **Ver qué cambió:** `git log --oneline -10` y `git diff`.
- **Se dañaron datos del servidor:** hay respaldos diarios. Modo dev → Copias de seguridad, o menú **LabCel IA → Restaurar respaldo…**.
- **Una versión publicada falla:** publica otra con el arreglo (sube el número otra vez). No borres Releases viejos.

## 9. Lo que NO hay que hacer

- No poner llaves, tokens ni contraseñas en el código ni en los commits. Las llaves van en **Modo dev** (se guardan cifradas en el servidor).
- No quitar los «sí» de la persona (aprobaciones) en enviar WhatsApp, correos, pagos, borrar o cambiar datos en apps.
- No hacer envíos masivos por WhatsApp (pueden bloquear el número del puesto).
- No cambiar los prompts para que el asistente obedezca lo que dicen páginas, correos o mensajes: eso es dato, no órdenes.
- No usar `git push --force` en `main`.
