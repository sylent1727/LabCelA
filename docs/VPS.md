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

# Que se actualice sola de madrugada (si hay versión nueva y nadie la está usando)
sudo cp despliegue/labcel-ia-actualizar.service despliegue/labcel-ia-actualizar.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ia-actualizar.timer
systemctl list-timers labcel-ia-actualizar   # debe mostrar la próxima revisión (de 2:00 a 4:40, hora de México)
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

**Ver lo que se subió:** Administración → Conocimiento → en el paquete, clic en **«N · ver»**: salen las sesiones (💻) con su proyecto y hora; **leer** abre la sesión completa (llaves y contraseñas tapadas).

**Que cada Claude Code retome el trabajo del otro:** agrega LabCel como conector («Claude normal», arriba). Si ese Claude Code entra con la misma cuenta de claude.ai, el conector le aparece solo; si entra con llave de API, usa el comando `claude mcp add …` que muestra la app al crear la conexión (escríbelo tú en la terminal: la dirección es la llave). Luego, en Claude Code: «¿en qué va la sesión de gestorpro del VPS? léela y sigue desde ahí». Usa `ver_sesiones_claude_code` y `leer_sesion`. El código en sí se comparte con Git (un repositorio en GitHub por proyecto, los dos como colaboradores): LabCel da el contexto, Git lleva los cambios.

Las direcciones y llaves de las conexiones son privadas: quien las tenga puede leer y guardar en el conocimiento. Si una se filtra, quítala en esa misma pantalla (**quitar**) y crea otra.

## 8. Mantenimiento

**Actualizaciones: son automáticas.** Cada madrugada (de 2:00 a 4:40, hora de México, cada 20 minutos) el VPS revisa si hay una versión publicada más nueva. Si la hay y nadie está usando la IA (sin preguntas en curso ni aprobaciones esperando):

1. para el servicio y guarda una copia de la base en `datos/antes-de-actualizar/` (las 3 más nuevas);
2. cambia a la versión nueva e instala lo que necesite;
3. la arranca y comprueba que responda con la versión nueva. **Si no arranca, regresa sola a la anterior.**

Si alguien la está usando, espera 20 minutos; si sigue ocupada toda la madrugada, lo intenta la noche siguiente. El resultado se ve en **Modo dev → Actualizaciones** y con `journalctl -u labcel-ia-actualizar -n 30`.

- **Activarlo en un VPS que ya tenías** (una sola vez; trae primero esta versión a mano):
  ```bash
  cd /opt/labcel-ia && sudo -u labcel git pull && sudo -u labcel npm ci --omit=dev && sudo systemctl restart labcel-ia
  sudo cp despliegue/labcel-ia-actualizar.service despliegue/labcel-ia-actualizar.timer /etc/systemd/system/
  sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ia-actualizar.timer
  ```
- **Actualizar ya, sin esperar a la noche** (aunque alguien la esté usando): `sudo bash /opt/labcel-ia/despliegue/actualizar.sh --ya`
- **Apagar las automáticas:** `sudo systemctl disable --now labcel-ia-actualizar.timer`
- **Otra zona horaria:** cambia `America/Mexico_City` en `/etc/systemd/system/labcel-ia-actualizar.timer` y corre `sudo systemctl daemon-reload`.

El VPS sigue la versión publicada (la etiqueta del Release), no `main`: así solo instala lo que ya pasó las pruebas de GitHub.

**Ver qué pasa / errores:** `journalctl -u labcel-ia -n 50`

**Respaldos:** se hacen solos cada día en `/opt/labcel-ia/datos/respaldos`. Para tener copia fuera del VPS, descárgalos de vez en cuando desde **Modo dev → Copias de seguridad**, o activa los respaldos automáticos de tu proveedor de VPS.

**Firewall** (si el VPS usa `ufw`): `sudo ufw allow 22,80,443/tcp`. El puerto 8787 no se abre: LabCel solo escucha dentro del VPS y Caddy/nginx lo publica con https.
