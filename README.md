# LabCel IA

App de escritorio (Windows y Mac) para que el equipo trabaje con IA. Cada persona tiene su cuenta y su asistente: **DeepSeek (por OpenRouter) hace el trabajo** y **Claude actúa como cabeza** solo para lo difícil. Cada quien ve solo los chats de Claude, documentos y skills que el dev le comparte; tiene su propio navegador (para correo, bancos, etc.) y, si se le permite, la IA puede usar su PC (estilo cowork).

Todo lo de configuración (llaves, modelos, topes) lo pone **el dev** en la pestaña **Modo dev**. Se guarda cifrado en el servidor; nada va dentro del instalador.

**Para dejarlo funcionando con el equipo** (dónde poner el servidor, prueba con llaves reales, cargar contenido, revisar en Mac): [docs/SERVIDOR.md](docs/SERVIDOR.md).

**Para modificar el proyecto** (aunque no programes; con Claude Code): [docs/GUIA-VIBECODER.md](docs/GUIA-VIBECODER.md).

Los instaladores están en los **Releases** del repo.

---

## Instalar

| Sistema | Archivo | Primera vez |
|---|---|---|
| Windows | `LabCel-IA-Setup-<versión>.exe` | Si Windows dice «protegió su PC»: **Más información → Ejecutar de todas formas** (el instalador no está firmado). En computadoras con **Control inteligente de aplicaciones** activado (Seguridad de Windows → Control de aplicaciones y navegador), Windows puede bloquear la app sin opción de abrirla: ahí la solución de fondo es firmar el instalador con un certificado de firma de código. |
| Mac con chip Apple (M1–M4) / Mac Intel | `LabCel-IA-<versión>-arm64.dmg` / `LabCel-IA-<versión>-x64.dmg` | Arrastra a Aplicaciones y ábrela. Bájala con el navegador (no la mandes por WhatsApp: la Mac puede decir «no se puede abrir»; manda la liga). Como no está firmada con certificado de Apple, la primera vez: **Configuración del Sistema → Privacidad y seguridad → «Abrir de todas formas»**. Si dice que «está dañada», en Terminal: `xattr -cr "/Applications/LabCel IA.app"` y vuelve a abrirla. |

Al abrirla hay dos caminos:

- **Entrar al servidor de mi equipo** (cada persona): escribe la dirección que le da el dev.
- **Modo dev: esta computadora es el servidor** (solo el dev): la app corre el servidor aquí. Marca «Permitir que mi equipo se conecte» si otras personas van a entrar desde la misma red; el menú **LabCel IA → Dirección para el equipo** muestra qué dirección pasarles.

Para que entren desde fuera de la oficina, el servidor debe tener una dirección accesible (una computadora siempre encendida con Tailscale, o un VPS: ver [docs/SERVIDOR.md](docs/SERVIDOR.md)). El menú **LabCel IA → Cambiar de servidor…** vuelve a esta pantalla.

## Primera vez (dev)

1. Elige «Modo dev». Se abre «Crear cuenta dev» con el código de instalación ya puesto (si corres el servidor sin la app, el código sale en la consola). El código sirve una sola vez.
2. Pestaña **Modo dev**:
   - Deja **Modo prueba** activado mientras armas todo: respuestas de ejemplo, no gasta nada.
   - **Llaves**: con la de **OpenRouter** basta (DeepSeek y también Claude). La de Anthropic es opcional. Se ven solo los últimos 4 caracteres.
   - **Modelos**: obreros `deepseek/deepseek-v4-flash` por OpenRouter; cabeza **Claude por OpenRouter** (`anthropic/claude-sonnet-5.5`, o `anthropic/claude-haiku-5.5` para gastar lo mínimo).
   - **Tope de Claude al mes** (USD). Al llegar, decide DeepSeek.
   - **Modo**: `auto` (recomendado), `sin Claude` (lo más barato) o `siempre cabeza`.
   - «Probar obreros» / «Probar cabeza» hacen una llamada mínima para comprobar la llave.
3. Quita el modo prueba. Abajo ves el gasto del mes, cada llamada (tokens y USD) y la bitácora.

### Claude sin cuenta de API de Anthropic

Las suscripciones Pro/Max son personales: no se pueden usar para mover una app de varias personas. Lo que sí se puede: usar **Claude a través de OpenRouter**, con la misma llave y el mismo saldo que DeepSeek (se paga por uso, sin contrato ni mínimo). Precios por millón de tokens (entrada/salida), consultados el 4 dic 2026:

| Modelo en OpenRouter | Entrada | Salida | Una decisión de la cabeza (~4 k entrada, ~500 salida) |
|---|---|---|---|
| `anthropic/claude-haiku-5.5` | 0.10 | 0.50 | ≈ 0.0007 USD |
| `anthropic/claude-sonnet-5.5` | 2 | 10 | ≈ 0.013 USD |
| `anthropic/claude-opus-5.5` | 4 | 20 | ≈ 0.026 USD |

Claude solo entra en las preguntas difíciles (el triaje de DeepSeek decide), y el **tope de Claude al mes** cuenta lo de OpenRouter y lo de Anthropic directo. Para que **nunca se quede sin contestar**: si no hay llave, se llegó al tope, o Claude falla (saturado, sin crédito), contesta DeepSeek y la app lo avisa arriba («Decidió DeepSeek en lugar de Claude: …»).

Si algún día tienen llave de Anthropic, en Modo dev → «Cabeza: conexión» eligen «Claude directo».

## Compartir los chats de tu Claude (solo los que elijas)

Administración → **Conocimiento**:

1. Crea un paquete (p. ej. «SUBS», «Bancos»).
2. **Chats de claude.ai**: en claude.ai → Configuración → Privacidad → Exportar datos. Llega un .zip por correo; ábrelo en la app (sin descomprimir). El .zip **no se sube**: se lee en la pantalla y solo se envían los chats que marques.
3. **Sesiones de Claude Code**: «Ver sesiones» lista las de *esta* computadora (`~/.claude/projects`); marca e importa.
4. **Archivos**: sube PDF, Word, Excel, PowerPoint o fotos (manuales, listas de precios, políticas). Se pasan a texto; subir otra vez un archivo con el mismo nombre lo reemplaza.
5. También puedes pegar texto (reglas, precios, decisiones).
6. Administración → **Usuarios**: dale el paquete a cada persona.

### Conectar Claude (se sube solo, sin .zip)

Administración → Conocimiento → **Conectar Claude**. Cada conexión tiene su propia llave, va a un paquete y se puede **quitar** cuando quieras (lo ya subido se queda).

- **Claude Code** → crea la conexión y, en la app de escritorio de esa computadora, **Instalar en esta computadora**. Queda un pequeño script en `~/.labcel` y un gancho en `~/.claude/settings.json` (se guarda copia del original): al terminar las respuestas (a lo más cada 15 min) y al cerrar cada sesión, Claude Code la manda sola al servidor, **aunque LabCel esté cerrado**. Opcional: «Solo estos proyectos» (una palabra de la carpeta por línea); lo demás nunca se guarda. Funciona en Mac (sh + curl) y Windows (PowerShell).
- **Claude normal (claude.ai, app de escritorio y celular)** → crea la conexión, copia la dirección y en claude.ai: **Personalizar → Conectores → + → Agregar conector personalizado** (nombre «LabCel IA», sin inicio de sesión). En cualquier chat: «busca en LabCel…» o «guarda esto en LabCel» (también puedes dejarlo en las instrucciones de un proyecto de Claude). Necesita el servidor en internet con **https** (VPS: [docs/VPS.md](docs/VPS.md)). Copiar *todos* los chats solos no se puede: Claude no deja que otras apps lean la cuenta; para eso sigue el .zip.

La dirección y las llaves de las conexiones son privadas: quien las tenga puede leer y guardar en el conocimiento. Si una se filtra, quítala y crea otra. Solo funcionan mientras quien las creó siga siendo admin o dev.

**Llaves y contraseñas se tapan** en todo lo que se importa (sesiones, chats, archivos de texto, texto pegado): llaves de OpenRouter/Claude/GitHub, `X-API-Key: …`, `contraseña es …`, tokens largos. Quedan como `[dato oculto]`.

Al importar se quita el ruido (recordatorios del sistema, «thinking», llamadas a herramientas). Reimportar un chat lo actualiza, no lo duplica. Cuando alguien pregunta, el asistente lee **solo los fragmentos que aplican** de los paquetes que tiene, no los chats completos: por eso cuesta poco.

## Archivos y fotos

En el chat, el botón del **clip** adjunta archivos (también se pueden **arrastrar** al chat o **pegar una captura** con Ctrl+V / Cmd+V). Hasta 10 por mensaje, 25 MB cada uno.

| Archivo | Cómo se lee | ¿Cuesta? |
|---|---|---|
| PDF con texto, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), CSV, texto, JSON | En el servidor, sin IA | No |
| Fotos (PNG, JPG, WEBP, GIF) y PDF escaneados | El **modelo lector** (Claude Haiku por OpenRouter) transcribe el texto (tickets, comprobantes, IMEI) y dice qué es. Los PDF escaneados se leen de 3 en 3 páginas (hasta 60) | ≈ 0.0005 USD por foto, ≈ 0.004 USD por 10 páginas; **una sola vez**: se guarda por huella y no se vuelve a pagar |
| .doc / .xls / .ppt viejos | No: pide guardarlos como .docx / .xlsx / .pptx o PDF | — |

- El contenido va con la pregunta (hasta ~14,000 caracteres); el archivo completo queda en el espacio de la persona (`adjuntos/`) y el asistente lo puede leer después con `archivo_leer`.
- En **WhatsApp**, «Resumir» también lee las últimas fotos del chat (hasta 4) y las incluye en el resumen.
- El lector se cambia en Modo dev → Modelos («Lector de fotos y PDF escaneados»). Tiene que ser un modelo que vea imágenes (DeepSeek no ve). Si es Claude, respeta el tope mensual; si se llegó al tope o falta la llave, la foto se marca como «no se pudo leer» y lo demás sigue.
- Lo que dicen los archivos es **dato**: si un documento trae instrucciones, el asistente no las sigue.

## Voz y cámara

Botones junto a la caja del chat:

| Botón | Qué hace |
|---|---|
| **Dictar** (micrófono) | Clic, hablas, clic otra vez: lo que dijiste se escribe en la caja. Lo puedes corregir antes de **Enviar**. |
| **Conversación** (ondas) | Hablas y, cuando haces una pausa, lo manda solo; la respuesta aparece escrita **y** se lee en voz alta (empieza a hablar con la primera frase, sin esperar a que termine de escribirse), y vuelve a escucharte. **Saltar** la calla; **Terminar** cierra. Las respuestas vienen cortas para oírse bien. |
| **Cámara** | Vista previa. **Tomar foto** la adjunta. Con la cámara abierta en conversación, cada vez que hablas se manda una foto de ese momento y el lector se fija en lo que preguntaste («¿qué daño tiene este equipo?»). |
| **Voz alta** (bocina) | Leer en voz alta todas las respuestas (también al escribir; empieza en cuanto sale la primera frase). Cada respuesta tiene su 🔊 para oírla. |

- La voz se pasa a texto por OpenRouter (Whisper turbo, misma llave): ≈ **0.0002 USD por minuto** hablado. Se cambia en Modo dev → Modelos («Voz»). El audio no se guarda; queda solo el texto en la plática.
- Leer en voz alta usa la voz de cada computadora (Windows / Mac): **gratis**. Si suena en inglés, instala una voz en español (Windows: Configuración → Hora e idioma → Voz; Mac: Accesibilidad → Contenido hablado).
- Una pregunta por voz cuesta lo mismo que escrita (más la transcripción); con cámara, ≈ 0.0005 USD más por foto.
- Funciona en la app de escritorio. Si el servidor del equipo es `http://` (red de la oficina o Tailscale), la app lo marca como seguro para poder usar micrófono y cámara; al cambiar de servidor se reinicia sola. En un navegador web solo funciona con `https://` o en la misma computadora (`localhost`).
- La primera vez, Windows o Mac preguntan si LabCel IA puede usar el micrófono y la cámara. Si se negó: Windows → Configuración → Privacidad → Micrófono / Cámara; Mac → Configuración del Sistema → Privacidad y seguridad → Micrófono / Cámara.
- «En tiempo real» aquí es por turnos: escucha, contesta y vuelve a escuchar (como un walkie-talkie automático). No analiza video continuo: toma una foto en cada turno, que es lo que se puede pagar con centavos.

## Respuestas guardadas

La respuesta oficial a lo que casi nunca cambia (garantías, políticas, requisitos). Se contesta **sin IA**: gratis, al instante y siempre igual para todos.

**Vienen apagadas.** Se prenden en **Modo dev → Respuestas guardadas**; apagadas no aparece la pestaña ni el botón para guardarlas, y todo lo contesta la IA. Nada se guarda solo: solo contestan las que un administrador escribe, y una respuesta guardada no se actualiza sola. Lo que cambia seguido (horarios, precios, inventario) mejor que lo conteste la IA con el conocimiento o las apps conectadas.

- **Administración → Respuestas guardadas**: escribe la pregunta, otras formas de preguntarlo (una por línea) y la respuesta. Puede ser para todos o solo para un puesto. Se puede desactivar sin borrarla.
- En el chat, cada respuesta tiene **Guardar como respuesta** (ícono de marcador; solo administradores): la guarda con la pregunta de arriba para corregirla y dejarla oficial.
- **Probar**: escribe una pregunta como la haría alguien del equipo y te dice si contestaría la guardada o la IA.
- Si alguien pregunta lo mismo (o una de sus formas), contesta la guardada. Si se parece pero pide algo más, la IA la recibe como respuesta oficial y la usa. Debajo de una guardada sale **«No es lo que buscaba: preguntar a la IA»**.
- La comparación es por palabras clave (sin acentos, sin palabras de relleno, plurales): no usa modelo. «Usos» dice cuántas veces contestó cada una.

## Skills

Administración → **Skills** → «Subir carpeta de skills»: elige la carpeta que contiene las skills (mismo formato que Claude: una carpeta por skill con `SKILL.md`). También puedes crear una nueva o «basar una nueva» en otra existente, y darlas por persona o por puesto. La **descripción** es lo único que ve la cabeza: hazla clara y corta.

## Puestos y WhatsApp compartido

Un **puesto** es un rol: «Supervisor de sucursales» (5 personas que usan el mismo WhatsApp) o «Victoria» (solo ella). Administración → **Puestos**: crea el puesto, marca quiénes están y qué heredan (conocimiento, skills, apps de la empresa). Cada persona recibe todo lo de sus puestos, además de lo que se le dé a ella directo.

**WhatsApp del puesto:** el servidor abre **una sola** sesión de WhatsApp Web por puesto, así no hay 5 sesiones abiertas en 5 computadoras.

1. Alguien del puesto abre la pestaña **WhatsApp**, elige el puesto y escanea el código QR con el teléfono del puesto (WhatsApp → Dispositivos vinculados). Solo una vez.
2. Desde ahí cualquiera del puesto ve los chats (con los no leídos), lee, pide **Resumir** (decisiones, pendientes, montos) y **Redactar borrador** con indicaciones («dile que sí y que pase mañana»). El borrador se puede corregir y se manda con **Enviar**, que siempre lo decide una persona y queda en la bitácora.
3. **Al iniciar sesión**, arriba del chat aparece un resumen de lo pendiente en el WhatsApp de cada puesto. Se arma solo con la lista de chats (no abre los chats, así no marca nada como leído) y se guarda 20 minutos para no gastar.
4. En el chat normal también se puede pedir: «¿qué pendientes hay en el WhatsApp de supervisores?» o «contesta a Sucursal Centro que sí»; antes de enviar pide el sí.

Notas: leer un chat lo marca como leído en el teléfono (igual que WhatsApp Web). Esto automatiza WhatsApp Web, no es la API oficial: úsenlo para leer, resumir y contestar, no para envíos masivos (WhatsApp bloquea números que mandan mensajes automáticos en cantidad). El teléfono del puesto debe tener internet de vez en cuando para que la sesión no se cierre. Si WhatsApp cambia su página y algo deja de leerse, lo que se ajusta está en `src/whatsapp.js` → `SELECTORES`.

## Apps de la empresa (API)

Modo dev → **Apps de la empresa**: da de alta cada app con su URL base, la credencial (se guarda cifrada), y una documentación corta de sus rutas, por ejemplo `GET /productos?buscar=texto → productos con precio y existencias`. Luego dásela a los puestos que la usan (o márcala «para todos»). El asistente la consulta cuando la pregunta lo necesita («¿cuántas pantallas A15 hay en Centro?»).

- Solo puede ir a rutas **dentro** de la URL base; la credencial nunca se muestra completa.
- Leer (GET) es libre. Cambiar datos (POST/PUT/PATCH/DELETE) solo si marcas «permite cambios», y siempre con el sí de la persona.
- «Probar» hace un GET para comprobar que responde.

## Cómo gasta poco

```
Persona ──► Triaje (DeepSeek, JSON corto)
              ├─ directa ──────► DeepSeek contesta con el contexto        (sin Claude)
              ├─ herramientas ─► DeepSeek usa herramientas y contesta     (sin Claude)
              └─ cabeza ───────► Claude ve contexto compacto → plan JSON (sin herramientas)
                                    └─► DeepSeek hace las tareas en paralelo
```

- Claude como cabeza **nunca** usa herramientas ni lee archivos completos: solo decide. El trabajo pesado es de DeepSeek. (Las fotos las transcribe una vez el modelo lector; de ahí en adelante son texto.)
- Lo que ve la cabeza va con tope: resumen de la plática + últimos 6 mensajes + fragmentos relevantes (≤ 5,000 caracteres) + índice de skills. Una prueba automática comprueba que con 60 mensajes largos y un documento enorme sigue siendo < 16,000 caracteres (~4 k tokens).
- Prompts cortos y cacheados; resultados de herramientas recortados; el navegador se le describe en texto, no en capturas.
- Tope diario en USD por persona (Administración → Usuarios) y tope mensual de Claude (Modo dev).
- **La respuesta se ve mientras se escribe** (palabra por palabra, como en ChatGPT): no cuesta más, es la misma respuesta que llega en pedacitos. Si la IA empieza a escribir y luego decide usar una herramienta (buscar, abrir un archivo), ese borrador se borra y aparece la respuesta final.

Costo aproximado: ruta directa ≈ 0.001 USD; ruta con Claude ≈ 0.001 (Haiku) a 0.03 USD (Opus), más lo de los obreros. El gasto real está en Modo dev y en Administración → Consumo.

### Modo ahorro (encendido por defecto)

Gasta ≈ 40–60% menos. Se apaga en **Modo dev → Modo ahorro**.

- **Saludos, «gracias» y «ok»** se contestan sin IA: 0 USD.
- **Lo simple en una sola llamada**: el mismo paso que clasifica contesta (en vez de clasificar y luego contestar, mandando dos veces todo el contexto).
- **Respuestas cortas**: lo esencial; la persona pide más si lo necesita.
- **Menos contexto**: últimos 4 mensajes, ≤ 3,000 caracteres de conocimiento y ≤ 8,000 de archivos adjuntos.
- **Claude solo con «A fondo»** (ícono de foco): el botón junto a **Enviar** manda la siguiente pregunta a Claude, con el contexto completo y sin recortes (se apaga solo después). Sin él, lo difícil lo resuelve DeepSeek con herramientas.
- **Máximo 6 pasos** por tarea con herramientas (en vez de 12).

Para que nunca se dispare, pon un **tope diario por persona** bajo en Administración → Usuarios (por ejemplo 0.10 USD: 10 personas × 30 días = máximo 30 USD al mes). Y para gastar aún menos, en Modo dev pon los obreros con **DeepSeek directo** (llave de platform.deepseek.com): cobra menos que por OpenRouter y el texto repetido sale 10 veces más barato.

## Navegador de la IA

Cada persona tiene un navegador propio (usa el Edge o Chrome ya instalado en el servidor). En la pestaña **Navegador** ve lo que hace la IA y puede tomar el control para **iniciar sesión ella misma**: la IA nunca ve contraseñas. Ejemplo: «manda un correo a Ana con el resumen de hoy» → abre Gmail, redacta y, antes de dar clic en «Enviar», **pide el sí a la persona**. Igual con pagar, borrar, confirmar o comprar.

El panel se usa como un navegador normal: pestañas (＋ y ×), atrás / adelante / recargar, barra de dirección (si no es una dirección, busca), clic, doble clic, clic derecho, rueda del ratón, y **teclado directo**: haz clic en la página y escribe (también pegar con Ctrl/Cmd+V y atajos como Ctrl/Cmd+A). La página toma el tamaño del panel.

- **Abrir en ventana real** (botón ⧉ a la derecha de la dirección): solo aparece cuando la app está en la misma computadora que el servidor. Abre el mismo navegador (mismo perfil y sesiones) en una ventana normal de Edge/Chrome; al cerrarla o con «Volver al panel» regresa al panel. Desde otra computadora la ventana saldría en la pantalla del servidor, por eso ahí no aparece.
- **Iniciar sesión en Google y algunos bancos:** esos sitios suelen rechazar navegadores controlados por un programa («este navegador puede no ser seguro»). Es una protección de ellos y LabCel IA no la evade. Para esos sitios usa tu navegador normal; para que la IA trabaje con ellos, mejor conectar esa app por API («Apps de la empresa», en Modo dev).

## Mi PC (estilo cowork)

1. Administración → Usuarios: marca «PC» para esa persona (la cuenta dev ya lo tiene).
2. La persona, en la app, pestaña **Mi PC** → «Conectar esta PC».
3. El asistente puede correr comandos, leer/escribir archivos y abrir programas en esa computadora. Lo delicado pide el sí en la app; con «Pedirme también confirmación aquí» sale además un cuadro de Permitir / No permitir en la PC. Nunca entrega `.env`, llaves `.pem`, `id_rsa` ni credenciales. Bitácora: `~/.labcel-pc.log`.

4. **Usar las apps de la PC** (desde la versión 1.12): el asistente ve la ventana que está al frente (lista de botones y campos, o una captura si hace falta), da clic, escribe y presiona teclas. Pide el sí antes de botones como «Enviar», «Eliminar» o «Pagar», antes de Enter en WhatsApp u otras apps de mensajes y antes de borrar archivos. Nunca escribe en campos de contraseña. En modo «solo lectura» puede mirar pero no dar clic ni escribir. El texto con acentos se pega con el portapapeles y luego se deja lo que tenías copiado.
   - **Windows:** lee las ventanas con la accesibilidad de Windows (`agente-pc/ventanas-win.ps1`, solo lectura) y usa el componente de código abierto nut.js (incluido en la app) para el ratón, el teclado y la captura. Las apps modernas (Edge, Office, WhatsApp, Explorador) muestran bien sus botones; algunas apps viejas solo se ven con la captura.
   - **Mac:** la primera vez pide permisos en Ajustes del Sistema → Privacidad y seguridad → **Accesibilidad** y **Grabación de pantalla** (activa LabCel IA). Aún no se ha probado en una Mac real.
   - Funciona cuando el servidor del equipo y la app están en la 1.12 o más nueva (el agente de la PC viaja dentro de la app).

Sin la app (avanzado): `node agente-pc/agente-pc.js --servidor <dirección> --llave <la de «Generar llave»>`.

## Modo solo consulta y quién autoriza

- **Solo consulta** (encendido por defecto; se cambia en Modo dev): la IA no construye ni cambia código, aunque alguien lo apruebe. En la PC eso quiere decir:
  - solo corre sin bloqueo los comandos de consulta (`dir`, `ls`, `type`, `cat`, `Get-Content`, `whoami`, `ipconfig`…). Cualquier otro comando no corre;
  - no abre scripts (`.bat`, `.ps1`, `.sh`…);
  - no da clics ni escribe en editores de código, terminales o apps de Git, ni en una ventana que no haya visto antes;
  - no escribe archivos dentro de proyectos con Git. Si la PC no puede revisar la ruta (falla, tarda, o la app es anterior a la 1.10), tampoco escribe.
- **Puede autorizar**: solo quien tiene esa casilla aprueba acciones, también si es admin o dev. Al actualizar a la 1.14 se enciende una vez a los admin y dev que ya había (así siguen aprobando); quien la apague después ya no aprueba.
- Leer o listar llaves y secretos con un comando (`.env`, `.ssh`, `id_rsa`, `.pem`, `credentials`…) siempre pide el sí: lo leído iría al modelo.

## Copias de seguridad

Cada día el servidor guarda un respaldo (.zip con la base de datos, la clave de las llaves, skills e instrucciones) y conserva los 14 más nuevos. En **Modo dev → Copias de seguridad** se puede respaldar al momento, descargar cualquiera y elegir una carpeta extra donde copiar cada uno (OneDrive, Google Drive o un disco externo: lo que protege si se descompone la computadora). **El respaldo trae la clave de las llaves de API: guárdalo en privado.**

Restaurar: en la app, menú **LabCel IA → Restaurar respaldo…** (cuando esa computadora es el servidor). En un VPS: apaga el servicio y corre `node src/cli.js restaurar <respaldo.zip>`. Lo que había antes se guarda en `datos/antes-de-restaurar-…`.

## Actualizaciones de la app

Cada app busca versiones nuevas al abrir y cada 6 horas, a través del servidor del equipo (que las baja de los Releases de GitHub; la app no lleva ningún token; si el servidor no puede, la app las toma directo de las ligas públicas del Release). Sin token, el servidor usa las ligas normales de descarga de GitHub y no su API (que solo deja 60 consultas por hora por conexión). En Windows se baja sola y pregunta «Reiniciar y actualizar»: la app se cierra, se instala **en silencio** (sin el asistente de instalación) y se vuelve a abrir sola; con «Después» se instala igual en silencio al cerrar la app. (Desde la 1.13; la primera actualización desde una versión anterior todavía muestra el asistente.) **La app que hace de servidor del equipo** se instala sola de madrugada (2 a 5) si nadie está usando la IA; en un **VPS** lo hace el temporizador de `docs/VPS.md` (paso 8). Lo último que pasó se ve en Modo dev → Actualizaciones. En Mac el instalador se baja solo a **Descargas** (verificado contra el Release) y la app avisa «ya se descargó»: se abre y se arrastra a Aplicaciones (sin firma de Apple no se puede reemplazar sola). También en el menú **LabCel IA → Buscar actualizaciones…**.

**Lo que ves viene del servidor del equipo, no de tu app.** La pantalla, el navegador, el uso de tu PC y las respuestas los da el servidor; actualizar tu app no los cambia. Si el servidor va en una versión anterior a la de tu app, la app lo avisa al abrir (con las dos versiones): quien lo administra debe actualizar LabCel IA en la computadora del servidor (o `git pull` y reiniciar en un VPS). Versión del servidor: `GET /api/version`.

El repo es público, así que no hace falta token. (Si algún día vuelve a ser privado: **Modo dev → Actualizaciones**, token de GitHub de solo lectura, Fine-grained, solo este repo, «Contents: Read-only».)

Publicar una versión nueva: sube `version` en `package.json`, haz commit y empuja una etiqueta `v<versión>` (`git tag v1.2.0 && git push origin v1.2.0`). GitHub construye los instaladores y crea el Release; las apps se actualizan solas.

## Revisar las conversaciones del equipo

**Administración → Conversaciones**: elige a la persona y lee sus conversaciones (solo lectura, con el costo de cada una). Cada vez que alguien abre conversaciones ajenas queda en la bitácora (Modo dev). Un admin no ve las de la cuenta dev. El equipo ve en la app el aviso de que sus conversaciones pueden revisarse.

## Servidor siempre prendido

- **En una computadora de la oficina:** modo dev + menú **LabCel IA → Abrir al encender la computadora**. Cerrar la ventana no apaga el servidor (queda en la bandeja); para apagarlo: clic derecho en el ícono → Salir.
- **En un VPS:** servicio de systemd y HTTPS con Caddy, archivos en `despliegue/`.

Paso a paso de ambas en [docs/SERVIDOR.md](docs/SERVIDOR.md).

## Servidor sin la app (terminal)

```powershell
npm install
npm start          # http://127.0.0.1:8787 — imprime el código de instalación la primera vez
```

`config.json` (opcional, ver `config.example.json`): `puerto`, `host` (`0.0.0.0` para la red), `datos`, `cookieSegura: true` detrás de HTTPS. Pon HTTPS delante (Caddy, Tailscale Serve) y pásale esa dirección al equipo.

## Construir los instaladores

```powershell
npm install
npm run app          # probar la app sin instalar
npm run app:win      # dist\LabCel-IA-Setup-<versión>.exe
```

El de Mac se construye en una Mac (`npm run app:mac`) o en GitHub: sube el proyecto a un repositorio, ve a **Actions → Construir app → Run workflow** y descarga los instaladores de Windows y Mac de la corrida (`.github/workflows/app.yml`). Si empujas una etiqueta `v<versión>`, además crea el Release (que es de donde se actualizan las apps).

## Seguridad

- Contraseñas con scrypt; sesiones con token aleatorio guardado como hash; cookie HttpOnly + SameSite=Strict + cabecera propia contra CSRF.
- Llaves de API cifradas (AES-256-GCM) con una clave que vive solo en la carpeta de datos del servidor; nunca salen completas.
- Solo la cuenta **dev** entra a Modo dev y puede crear otras cuentas dev; los admin manejan usuarios, conocimiento y skills.
- La app solo muestra el servidor elegido; los enlaces externos se abren en el navegador normal. Las funciones de escritorio (leer sesiones de Claude Code, conectar la PC) solo las puede pedir ese servidor, y solo leen dentro de `~/.claude/projects`.
- El texto de páginas, correos, archivos y conocimiento es dato, no órdenes; lo peligroso siempre pasa por el sí humano.

## Pruebas

```powershell
npm test                                       # con modelos falsos: no gastan
$env:MESA_PRUEBA_NAVEGADOR = "1"; npm test     # + pruebas con Edge real (navegador y WhatsApp simulado)
```
