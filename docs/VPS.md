# Pasar LabCel IA a un VPS (que funcione aunque tu computadora esté apagada)

Hoy, si el servidor de LabCel IA corre en tu computadora y la apagas, el equipo se queda sin IA. En un VPS (una computadora en la nube que nunca se apaga) funciona siempre:

| Dónde | Qué queda ahí |
|---|---|
| **VPS** | El servidor: cuentas, conocimiento, conversaciones, llaves (cifradas), WhatsApp. Siempre prendido. |
| **Tu Mac** | Se conecta como **Mi PC** cuando está prendida: la IA la usa para lo que necesite de ahí. Apagada, todo lo demás sigue igual. |
| **Tu Claude** | Claude Code sube cada sesión solo al VPS, y claude.ai se conecta como conector (paso 7). |

Tiempo: unos 30–45 minutos. No hace falta saber programar: se copian y pegan comandos.

---

## 0. Lo que necesitas

- Un **VPS con Ubuntu** 22.04 o 24.04 y al menos **2 GB de RAM** (1 GB alcanza si casi no usarán el navegador de la IA).
- Entrar por **SSH** con un usuario que pueda usar `sudo`.
- Una **dirección con nombre** que apunte a la IP del VPS. Dos opciones:
  - **Un subdominio propio** (mejor): en donde compraste el dominio, crea un registro **A** `ia` → IP del VPS. Queda `ia.tuempresa.com`.
  - **Sin dominio**: usa `ia.<IP con guiones>.nip.io`, por ejemplo `ia.169-58-195-69.nip.io` (así está GestorPro). Funciona sola, sin configurar nada.
- Los puertos **80 y 443** abiertos en el VPS (el 443 es obligatorio para que claude.ai se pueda conectar).

En esta guía, cambia **`ia.tuempresa.com`** por tu dirección.

## 1. Antes de mudarte: respaldo de lo que ya tienes

En la computadora donde corre hoy el servidor, abre LabCel IA con la cuenta dev:

**Modo dev → Copias de seguridad → Respaldar ahora → Descargar.**

Guarda ese `.zip` en privado: trae la base de datos y la clave de las llaves de API.

## 2. ¿El VPS ya tiene algo en el puerto 443?

Entra al VPS por SSH y corre:

```bash
sudo ss -tlnp | grep -E ':(80|443|8787) '
```

- **No sale nada** → sigue el paso 3 tal cual (se instala Caddy, que saca el certificado https solo).
- **Sale `caddy`** → ya tienes Caddy: en el paso 4 **agrega** el bloque de LabCel a tu Caddyfile, no lo reemplaces.
- **Sale `nginx`** → usa la variante con nginx del paso 4.
- **Sale algo en 8787** → en el paso 3 pon otro puerto en `config.json` (por ejemplo `8790`) y úsalo también en el paso 4.

## 3. Instalar LabCel IA

Copia y pega (línea por línea si prefieres):

```bash
# Node 24, git y Caddy
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash -
sudo apt install -y nodejs git caddy
# Chrome, para el navegador de la IA y WhatsApp
wget -q https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt install -y ./google-chrome-stable_current_amd64.deb

# LabCel IA (el repositorio es público: no pide token)
sudo useradd -r -m -d /opt/labcel-ia labcel
sudo -u labcel git clone https://github.com/sylent1727/LabCelA.git /opt/labcel-ia
cd /opt/labcel-ia
sudo -u labcel npm ci --omit=dev
sudo -u labcel tee config.json >/dev/null <<'EOF'
{
  "puerto": 8787,
  "host": "127.0.0.1",
  "datos": "./datos",
  "navegador": { "canal": "chrome", "sinVentana": true },
  "cookieSegura": true
}
EOF

# Que arranque solo y se reinicie si falla
sudo cp despliegue/labcel-ia.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ia

# Que se actualice sola en cuanto salga una versión nueva (apenas nadie esté a media pregunta)
sudo cp despliegue/labcel-ia-actualizar.service despliegue/labcel-ia-actualizar.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ia-actualizar.timer
systemctl list-timers labcel-ia-actualizar   # debe mostrar la próxima revisión (cada 3 minutos)
```

## 4. HTTPS (la dirección segura)

**Con Caddy (lo normal):**

```bash
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
ia.tuempresa.com {
	encode gzip
	reverse_proxy 127.0.0.1:8787 {
		flush_interval -1
	}
}
EOF
sudo systemctl reload caddy
```

Si ya tenías Caddy con otros sitios: abre `/etc/caddy/Caddyfile` con `sudo nano /etc/caddy/Caddyfile`, pega solo el bloque `ia.tuempresa.com { … }` al final, guarda (Ctrl+O, Enter, Ctrl+X) y `sudo systemctl reload caddy`.

**Con nginx (si el VPS ya lo usa):** crea `/etc/nginx/sites-available/labcel-ia` con

```nginx
server {
    server_name ia.tuempresa.com;
    client_max_body_size 100m;          # sesiones de Claude Code y archivos
    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_buffering off;            # respuestas en vivo
        proxy_read_timeout 600s;
    }
}
```

y luego:

```bash
sudo ln -s /etc/nginx/sites-available/labcel-ia /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d ia.tuempresa.com
```

Prueba: abre `https://ia.tuempresa.com` en el navegador. Debe salir LabCel IA con candado.

**Relevo para las llamadas (recomendado):** sin él, dos computadoras en redes que no dejan conectarse directo (oficinas, datos del celular) se ven en la llamada pero no se conectan. Instálalo en el mismo VPS (coturn; conserva su secreto si lo vuelves a correr y LabCel lo guarda cifrado):

```bash
sudo bash /opt/labcel-ia/despliegue/instalar-turn.sh
```

Si el proveedor del VPS tiene firewall en su panel, abre ahí 3478 (UDP y TCP) y 49160-49200 (UDP). Con un proxy de Cloudflare (nube naranja) en el dominio el relevo no pasa: usa `instalar-turn.sh <otro-subdominio-sin-proxy>`.

## 5. Pasar tus datos (el respaldo del paso 1)

Desde tu computadora (Mac: app Terminal; Windows: PowerShell), sube el respaldo al VPS:

```bash
scp ruta/al/respaldo.zip usuario@IP-del-VPS:/tmp/respaldo.zip
```

Y en el VPS:

```bash
cd /opt/labcel-ia
sudo systemctl stop labcel-ia
sudo -u labcel node src/cli.js restaurar /tmp/respaldo.zip
sudo systemctl start labcel-ia
rm /tmp/respaldo.zip
```

Entra a `https://ia.tuempresa.com` con tu usuario y contraseña de siempre: ahí deben estar las cuentas, el conocimiento y las llaves.

> **Empezar de cero en vez de pasar datos:** salta este paso y corre `journalctl -u labcel-ia -n 20`; ahí sale el **código de instalación** para crear la cuenta dev.

## 6. Cambiar la dirección en las apps

1. **Cada persona** (o tú en su computadora): en la app, menú **LabCel IA → Cambiar de servidor** → `https://ia.tuempresa.com`. Sus usuarios y contraseñas son los mismos.
2. **WhatsApp**: vuelve a vincular el de cada puesto (como la primera vez); la sesión de WhatsApp Web no viaja en el respaldo.
3. **La computadora vieja**: en su app, **Cambiar de servidor** → `https://ia.tuempresa.com` también. Ya no hace falta que sea servidor.

## 7. Tu Mac y tu Claude

En **tu Mac**, con la app de LabCel IA abierta en `https://ia.tuempresa.com`:

1. **Mi PC → Conectar esta PC**: la IA puede consultar tu Mac cuando esté prendida.
2. **Administración → Conocimiento → Conectar Claude**:
   - **Claude Code**: tipo «Claude Code», nombre «Mac de …», paquete → **Crear conexión** → **Instalar en esta computadora**. Desde ahí cada sesión se sube sola (con llaves y contraseñas tapadas). Si solo quieres algunos proyectos, escribe una palabra de la carpeta por línea en «Solo estos proyectos».
   - **Claude normal (claude.ai, app y celular)**: tipo «Claude normal» → **Crear conexión** → copia la dirección → en claude.ai, **Personalizar → Conectores → + → Agregar conector personalizado**, nombre «LabCel IA», pega la dirección, sin inicio de sesión. Desde cualquier chat: «busca en LabCel…» o «guarda esto en LabCel».

**Si tu Claude Code y tus agentes ya viven en el mismo VPS** (no en tu Mac), conéctalo desde la terminal del VPS, sin app:

```bash
cd /opt/labcel-ia
sudo node src/cli.js claude-code --cuenta <cuenta de Linux donde corre Claude Code> --usuario <tu usuario de LabCel> --paquete "Agentes VPS"
```

- `--cuenta`: la cuenta con la que corre Claude Code (`root`, `ubuntu`, …). Si hay agentes en varias cuentas, una vez por cuenta.
- `--usuario`: tu usuario de LabCel IA (admin o dev). `--paquete`: a dónde van las sesiones (se crea si no existe; luego lo das a quien deba verlo).
- Solo algunos proyectos: agrega `--proyectos "labcel,gestorpro"` (palabras de la carpeta, separadas por comas).
- Sube dentro del mismo VPS (`127.0.0.1`), sin salir a internet. La llave no se muestra: va directo al gancho, que solo esa cuenta puede leer. Desde la siguiente respuesta de Claude Code (también en sesiones sin ventana, `claude -p`) se sube sola.
- Quitarlo: el mismo comando con `--quitar` (y la misma `--cuenta`).

**Ver lo que se subió:** Administración → Conocimiento → en el paquete, clic en **«N · ver»**: salen las sesiones (con la etiqueta «Claude Code») con su proyecto y hora; **leer** abre la sesión completa (llaves y contraseñas tapadas).

**Que cada Claude Code retome el trabajo del otro:** agrega LabCel como conector («Claude normal», arriba). Si ese Claude Code entra con la misma cuenta de claude.ai, el conector le aparece solo; si entra con llave de API, usa el comando `claude mcp add …` que muestra la app al crear la conexión (escríbelo tú en la terminal: la dirección es la llave). Luego, en Claude Code: «¿en qué va la sesión de gestorpro del VPS? léela y sigue desde ahí». Usa `ver_sesiones_claude_code` y `leer_sesion`. El código en sí se comparte con Git (un repositorio en GitHub por proyecto, los dos como colaboradores): LabCel da el contexto, Git lleva los cambios.

**Ver y escribir en vivo en las ventanas de Claude Code del VPS (pestaña «Ventanas»):** si las ventanas de Claude Code y los agentes corren dentro de **tmux**, los admin/dev las ven en vivo desde la app y escriben en ellas como si estuvieran en su teclado. Una vez, en el VPS (cambia `mesa` por la cuenta dueña de las ventanas):

```bash
cd /opt/labcel-ia
sudo node src/cli.js ventanas --cuenta mesa --usuario <tu usuario de LabCel>
sudo cp despliegue/labcel-ventanas@.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ventanas@mesa
```

- Solo algunas ventanas: agrega `--solo financiera,labcel` (palabras del nombre de la sesión de tmux). Sin `--solo`, todas las de esa cuenta.
- Si sus tmux usan otro socket (`tmux -S …` o `-L …`), agrega `--socket /ruta/del/socket`.
- En la app: pestaña **Ventanas** → elige la ventana. Las de Claude Code se ven **como chat** (pestaña «Chat»): quién escribió cada mensaje, lo que contesta Claude y sus pasos juntos en una línea. Si Claude está trabajando sale «Detenerlo (Esc)»; si pregunta algo (p. ej. un permiso), salen sus opciones como botones. El chat sale de la conversación que Claude Code guarda en `~/.claude/projects/` (la más reciente de la carpeta de la ventana). Con **Pantalla** ves la terminal tal cual: clic en ella y escribe (también pegar, Enter, flechas, Ctrl+C, Esc y Shift+Tab con los botones). **Nueva ventana con Claude Code** abre una ventana propia en esa cuenta, en la carpeta que digas, para trabajar ahí y que el otro la vea.
- **Quién las ve:** dev, todas; admin, todas hasta que se le pongan reglas; **cualquier otra persona, ninguna, nunca** (desde la 1.41). Las reglas de cada admin van en **Ventanas → Administrar accesos por persona** (o `node src/cli.js ventanas-acceso abrir <persona> <agente> <sesión>`; `cerrar`, `listar`). Abrir una ventana deja escribir en ella; crear ventanas nuevas es solo de admin/dev.
- Lo que se escribe llega como si lo tecleara el dueño de la cuenta: tiene ese mismo poder. Por eso por defecto solo admin/dev la ven, y cada cosa escrita queda en la bitácora con nombre y hora (llaves y contraseñas tapadas). La pantalla no se guarda: solo pasa en vivo.
- Dejar de compartir: `sudo systemctl disable --now labcel-ventanas@mesa` y `sudo node src/cli.js ventanas --cuenta mesa --quitar`.
- **Asistentes (1.18):** para que el resto del equipo le PREGUNTE a una ventana («¿qué pendientes hay?») sin escribir en su terminal: app → Administración → **Asistentes** → nombre, para qué sirve, su ventana y quién lo usa (todo el equipo o ciertos puestos). Aparece en el Chat, a la izquierda («Preguntarle a un asistente»). LabCel contesta con lo más reciente de la conversación de esa ventana (gasta poquito del obrero). LabCel IA también le puede preguntar sola desde una conversación normal (herramienta `consultar_asistente`).
  - **«A fondo»** (opcional, usa el plan de Claude de esa cuenta): si con su conversación no alcanza, el agente hace una COPIA de la sesión de Claude Code (`claude -p --resume <sesión> --fork-session`), solo lectura (`Read, Grep, Glob`; sin comandos ni cambios), con tope de 8 vueltas y de gasto, y la tira al terminar. Si la copia llegara a escribir en la conversación original, «a fondo» se apaga solo hasta reiniciar el agente. Tope: 30 preguntas a fondo por persona al día. Se enciende en DOS lados: en el servidor, con el acuerdo de quien paga ese plan, `sudo node src/cli.js ventanas --cuenta mesa --usuario <admin> --fondo` y `sudo systemctl restart labcel-ventanas@mesa` (o agrega `"fondo": true` en `~/.labcel-ventanas.json` de esa cuenta); y en la app, la casilla «Permitir a fondo» del asistente.
  - **Solicitudes a su terminal (1.26; antes «Pasárselo al asistente»)** (apagado por defecto): con la casilla «Se le pueden pasar tareas», quien puede usar ese asistente manda solicitudes desde el Chat: con el botón de la terminal junto a «Enviar» (lo escrito en la caja va como solicitud, también desde una conversación normal) o con «Mandar como solicitud a su terminal» bajo una respuesta del asistente. La solicitud entra a una **cola** y el agente la escribe en esa ventana como `[LabCel · Nombre · solicitud #N] …` + Enter **solo cuando la ventana está libre** (sin trabajar, sin pregunta en pantalla y sin texto a medio escribir), una a la vez. Cuando la ventana termina, lo que contestó llega solo a la conversación de quien la pidió. Arriba de la caja se ve en qué va (en cola, escrita en la terminal) y mientras siga en cola se puede **Cancelar**. Cada persona puede tener hasta 5 abiertas; las que no se escriben en 48 horas o no reciben respuesta en 12 horas se cierran con aviso. Todo queda en la bitácora (`solicitud_*`). Así el equipo usa el orquestador del jefe (su Claude Code y sus obreros) con su plan, sin llaves.
  - **Todo desde el Chat normal (1.27)**: cada pregunta del Chat ya lleva lo que LabCel sabe de las terminales que esa persona puede ver (por acceso a la ventana o por un asistente suyo): proyecto, área, resumen, si espera una decisión, cuántos pendientes hay, qué asistente la lleva, y los pendientes que son de esa persona. Sale de la base, sin preguntarle a las ventanas ni gastar modelo. Las **skills de Claude Code** de esas carpetas (`.claude/skills`) y las de la cuenta (`~/.claude/skills`) las manda el agente cuando cambian y el Chat las usa igual que las de LabCel (si se llaman igual, gana la de LabCel; las llaves se tapan). Cuando lo que piden es para **construir o cambiar** algo, LabCel propone una solicitud a la terminal del asistente que acepta solicitudes: aparece una tarjeta con el texto (se puede corregir) y los botones «Mandar a su terminal» y «Descartar». Nada se manda sin ese clic.
- **Codex con el plan del dueño de las ventanas (1.26):** para que LabCel conteste sin llaves de API, con la cuenta de Codex que ya pagan. En el servidor, con el acuerdo de quien paga ese plan y con su cuenta ya iniciada (`codex login` hecho por esa cuenta): `sudo node src/cli.js ventanas --cuenta mesa --usuario <admin> --codex` (se puede junto con `--fondo`) y `sudo systemctl restart labcel-ventanas@mesa` (o agrega `"codex": true` en `~/.labcel-ventanas.json`). Luego en la app, **Modo dev → Modelos**: «Obreros: proveedor» = `codex`, «Codex: dónde corre» = «Con la cuenta (plan) del dueño de un servidor de ventanas», elige el servidor y el tope de preguntas por persona al día (40 de fábrica; dev no tiene tope).
  - **Sin llave de OpenRouter, todo usa ese plan solo (1.28):** si no hay llave para el obrero elegido y algún servidor de ventanas tiene Codex encendido, el Chat, la cabeza, los pendientes que se llenan solos, el mapa y los asistentes usan Codex sin tocar Modo dev (si elegiste un servidor en «Codex», va ese; si no, el primero conectado). Arriba se lee «Con el plan de Codex (no hay llave de OpenRouter)». El tope por persona al día también cuenta así. Con el plan, los pendientes automáticos revisan cada carpeta cada 30 minutos como mínimo (no cada 10) para no gastar el límite del plan. Lo que no se puede con Codex: leer fotos y PDF escaneados y entender la voz (esos siguen pidiendo la llave de OpenRouter).
  - Corre `codex exec` en **solo lectura**, en una carpeta vacía y sin aprobaciones; LabCel solo le manda el texto (el comando lo arma el agente). Máximo 2 a la vez; las demás esperan su turno.
  - Es más lento que una llave: una pregunta tarda de 10 a 60 segundos. Sin llave de Claude, lo difícil también lo resuelve Codex. La voz y las fotos siguen necesitando la llave de OpenRouter.
  - Todo el equipo gasta del mismo plan: si se acaba el límite del plan, también se frena la terminal del dueño. Por eso el tope diario.
  - **Ojo:** «solo lectura» quiere decir que no cambia nada, pero Codex puede LEER lo que esa cuenta puede leer. Cada pregunta le dice que no lea archivos ni corra comandos y LabCel tapa llaves y contraseñas en lo que conteste, pero eso no es un candado. Si esa cuenta guarda cosas delicadas, es más seguro hacer `codex login` (con el mismo plan) en la cuenta `labcel` del servidor y elegir «En este servidor».
- **Memoria y relevo (1.19):** Ventanas → elige una ventana → **Memoria**. Ahí ves qué tan larga va su conversación (tokens) y sus notas.
  - **Crear memoria** (admin/dev) hace 4 notas cortas en la carpeta del proyecto: `.labcel/memoria/contexto.md`, `decisiones.md`, `pendientes.md` (con «EN CURSO») y `reglas.md`. Las enlaza en `CLAUDE.local.md` (Claude Code las lee al empezar cada conversación), le da permiso de editar SOLO esa carpeta en `.claude/settings.local.json` y las deja fuera de git (`.git/info/exclude`). No toca el `CLAUDE.md` del repositorio. Las notas se ven en LabCel y los **asistentes** contestan con ellas («¿qué pendientes hay?»).
  - **Relevo automático** (apagado por defecto; tope de 60k, 100k o 150k tokens): cuando la conversación pasa del tope y la ventana está libre (sin trabajar, sin pregunta y sin texto a medio escribir), el agente le pide guardar sus notas y contestar `MEMORIA_LISTA`, luego escribe `/clear` y le pide seguir con lo «EN CURSO». Si no confirma, se cancela sin limpiar. Entre relevos de la misma ventana pasan al menos 10 minutos. «Relevar ahora» lo hace en cuanto esté libre. Así no «se atonta» con contexto largo y cada respuesta cuesta menos (no carga cientos de miles de tokens).
- **Página de cada ventana (1.20):** Ventanas → elige una ventana → **Página**. Es una página que arma Claude Code de esa ventana en `.labcel/pagina/index.html` (avance, pendientes por persona, datos clave). El equipo la consulta ahí, o desde el Chat con **Ver su página** del asistente, **sin preguntarle a la ventana: no gasta tokens y es instantánea**.
  - **Pedir que la arme / la actualice** (admin/dev) le escribe la petición en su conversación: hazlo cuando no esté trabajando. Después Claude la mantiene al día (se lo dicen sus instrucciones en `CLAUDE.local.md`) y LabCel la sube sola cuando cambia.
  - Si el proyecto ya tiene página web (p. ej. Construcciones Financiera), pega su dirección: sale el botón **Abrir su página web**.
  - La página se muestra aislada: no puede leer ni tocar LabCel ni pedir nada a internet. Las llaves que aparezcan se tapan.
- **Pendientes del equipo (1.21):** Ventanas → elige una ventana → **Pendientes**. Es el tablero de esa ventana: qué tiene pendiente cada persona y cada ayudante (p. ej. Codex), en vivo. Vive en la carpeta del proyecto (`.labcel/tablero.json`): Claude Code anota ahí lo que reparte y lo marca al avanzar (se lo dicen sus instrucciones en `CLAUDE.local.md`), y el equipo agrega o marca desde LabCel.
  - Quien ve la ventana agrega y cambia el estado (Pendiente, En curso, Hecho); **quitar** es solo de admin/dev. En «Asignar a» salen quienes tienen acceso a esa ventana, los administradores y los ayudantes.
  - En el Chat, el asistente tiene el botón **Pendientes**: quien lo usa ve el tablero y marca **los suyos**. **Mis pendientes** (en la barra de la izquierda, con contador) junta lo de cada persona en todas las ventanas.
  - Los asistentes contestan también con el tablero («¿qué le falta a Vanessa?»), sin gastar a Claude.
  - Si Claude deja el archivo con un error, LabCel lo avisa y no lo toca hasta que se arregle.
  - **Se llena solo (1.23):** cuando la conversación de una ventana avanza, LabCel la lee con el modelo barato (no gasta a Claude ni escribe en la ventana) y anota en el tablero lo nuevo (con a quién le toca), lo que empezó y lo que se terminó. Revisa como máximo cada 10 minutos por carpeta y solo conversaciones con movimiento en los últimos 7 días. Nunca reabre algo hecho ni repite lo que ya está. Lo que anota sale «por LabCel IA». Arriba del tablero: cuándo revisó, **Revisar ahora** y **Apagar** (admin/dev). Su gasto queda en el consumo con el papel «pendientes».
- **Mapa de ventanas (1.25):** al entrar a Ventanas (o con **Mapa de ventanas**, arriba de la lista) se ve una tarjeta por ventana, agrupadas por área: de qué proyecto se encarga, en qué va, si está trabajando, esperando una decisión o sin movimiento, sus pendientes, su código (repositorio, rama, archivos sin commit, commits sin subir y los últimos commits) y, para admin/dev, su gasto de hoy. Tocar el nombre abre la ventana. Cada quien ve solo las ventanas a las que tiene acceso.
  - La ficha (proyecto, área, en qué va, a quién espera) la escribe sola el mismo lector que llena los pendientes, en la misma llamada al modelo barato: no cuesta de más. Si el llenado automático de pendientes está apagado, la ficha se sigue escribiendo.
  - **Decisiones que esperan:** las preguntas que una ventana le hizo a alguien y siguen sin contestar, con un botón por opción (o un campo para responder). Al tocarlo pide confirmar y la respuesta se escribe en esa ventana con Enter, con tu nombre en la bitácora.
  - **Preguntarle a todas las ventanas:** el cuadro de arriba contesta con el mapa (p. ej. «¿quién ve la compra de equipos?»), con el modelo barato y sin leer conversaciones.
  - El código lo lee el agente con `git` cada 2 minutos (sin la contraseña o token del remoto). Si una carpeta no es repositorio, no sale esa parte.
- **Recordatorios por WhatsApp (1.24, solo admin/dev):** cada día (lunes a sábado, 8:30 por defecto) LabCel prepara solo un mensaje por persona con sus pendientes abiertos de todas las ventanas. En la barra de la izquierda, **Recordatorios** (con contador) los muestra: se puede ajustar el texto y **Abrir en WhatsApp** abre el chat de esa persona con el mensaje ya escrito; ahí se da «Enviar». LabCel nunca los manda solo. Cada persona necesita su número con lada (Administración → Usuarios, o desde el mismo recordatorio). Lo que nadie mandó se vence al día siguiente. La hora y el encendido están arriba de la lista. No usa modelo: no gasta.
- **Consumo (1.22, solo admin/dev):** cuánto gasta cada ventana de Claude Code. Arriba de la lista de Ventanas sale el total de hoy y de 7 días (**Ver por ventana** las ordena de la que más gasta a la que menos), cada ventana muestra «hoy $…», y la pestaña **Consumo** de una ventana trae el costo por día, los tokens (entrada, caché leída y escrita, salida) y el costo por modelo.
  - Es el **costo equivalente** si se pagara la API de Claude por uso, con los precios oficiales de cada modelo. Con un plan de Claude no se cobra por token, pero sirve para comparar ventanas y decidir qué trabajo pasar a ayudantes más baratos (p. ej. Codex).
  - El agente lo saca de las conversaciones de Claude Code de la carpeta (también las de sus subagentes) cada minuto, sin volver a leer lo ya leído. Cuenta lo de los últimos 8 días desde que se actualiza el agente; en LabCel se guarda 90 días.
  - Gran parte del costo suele ser «caché leída»: en cada respuesta Claude vuelve a leer toda la conversación. Entre más larga, más cuesta cada respuesta; el relevo de **Memoria** la mantiene corta.
- El agente necesita Node 18+. Si el `node` del sistema es más viejo: `sudo systemctl edit labcel-ventanas@mesa` y pon `[Service]`, `ExecStart=` (vacío) y `ExecStart=<ruta del Node de LabCel> /opt/labcel-ia/agente-ventanas/ventanas.js`.

Las direcciones y llaves de las conexiones son privadas: quien las tenga puede leer y guardar en el conocimiento. Si una se filtra, quítala en esa misma pantalla (**quitar**) y crea otra.

## 8. Mantenimiento

**Actualizaciones: son automáticas y al momento.** Cada 3 minutos el VPS revisa si hay una versión publicada más nueva (la liga normal de GitHub, sin límite). Si la hay y nadie está a media pregunta ni hay aprobaciones esperando:

1. para el servicio y guarda una copia de la base en `datos/antes-de-actualizar/` (las 3 más nuevas);
2. cambia a la versión nueva e instala lo que necesite;
3. la arranca y comprueba que responda con la versión nueva. **Si no arranca, regresa sola a la anterior.**

Desde que se publica hasta que el VPS la tiene: unos 5–8 minutos (lo que tarda GitHub en armarla más la siguiente revisión). Si alguien está a media pregunta, espera a la siguiente revisión. El equipo ve la IA apagada unos segundos mientras arranca la nueva. El resultado se ve en **Modo dev → Actualizaciones** y con `journalctl -u labcel-ia-actualizar -n 30`.

Si en una versión nueva cambia el horario o los servicios de systemd de LabCel, el VPS instala los nuevos solo. Tus ajustes propios ponlos con `sudo systemctl edit <servicio>` (quedan aparte y no se tocan).

- **Activarlo en un VPS que ya tenías** (una sola vez; trae primero esta versión a mano):
  ```bash
  cd /opt/labcel-ia && sudo -u labcel git pull && sudo -u labcel npm ci --omit=dev && sudo systemctl restart labcel-ia
  sudo cp despliegue/labcel-ia-actualizar.service despliegue/labcel-ia-actualizar.timer /etc/systemd/system/
  sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ia-actualizar.timer
  ```
- **Actualizar ya, sin esperar la siguiente revisión** (aunque alguien la esté usando): `sudo bash /opt/labcel-ia/despliegue/actualizar.sh --ya`
- **Apagar las automáticas:** `sudo systemctl disable --now labcel-ia-actualizar.timer`

El VPS sigue la versión publicada (la etiqueta del Release), no `main`: así solo instala lo que ya pasó las pruebas de GitHub.

**Ver qué pasa / errores:** `journalctl -u labcel-ia -n 50`

**Respaldos:** se hacen solos cada día en `/opt/labcel-ia/datos/respaldos`. Para tener copia fuera del VPS, descárgalos de vez en cuando desde **Modo dev → Copias de seguridad**, o activa los respaldos automáticos de tu proveedor de VPS.

**Firewall** (si el VPS usa `ufw`): `sudo ufw allow 22,80,443/tcp`. El puerto 8787 no se abre: LabCel solo escucha dentro del VPS y Caddy/nginx lo publica con https.
