# Poner LabCel IA a funcionar para el equipo

Esta guía es para el dev. Son cuatro partes: dónde vive el servidor, la prueba con llaves reales, cargar el contenido y revisar en una Mac.

---

## 1. Dónde vive el servidor

El servidor es la parte que guarda cuentas, conversaciones, conocimiento y llaves. Las apps del equipo solo se conectan a él. Elige una opción:

| | A. Una computadora de la oficina | B. Un VPS en internet |
|---|---|---|
| Costo | 0 (la luz) | ~5–6 USD/mes |
| Dificultad | Fácil: todo desde la app | Media: terminal de Linux |
| Entrar desde fuera de la oficina | Sí, con Tailscale (gratis) | Sí, con una dirección https |
| Si se apaga o se va el internet de la oficina | El equipo se queda sin LabCel IA | Sigue funcionando |

### Opción A: una computadora de la oficina (recomendada para empezar)

En la computadora que hará de servidor (de preferencia una que siempre esté prendida):

1. Instala LabCel IA y elige **Modo dev: esta computadora es el servidor**. Marca **Permitir que mi equipo se conecte**.
2. Crea la cuenta dev (el código ya viene puesto).
3. Menú **LabCel IA → Abrir al encender la computadora** (queda marcado ✔). Así, si se reinicia, el servidor arranca solo, escondido en la bandeja (junto al reloj).
4. Cerrar la ventana **no apaga** el servidor: queda el ícono en la bandeja. Para apagarlo de verdad: clic derecho en el ícono → **Salir**.
5. Configura Windows para que no se duerma: Configuración → Sistema → Energía → «Suspender» en **Nunca** (al menos con el cargador conectado).
6. Pasa la dirección al equipo: menú **LabCel IA → Dirección para el equipo** (algo como `http://192.168.1.20:8787`). Sirve dentro de la oficina.

**Para entrar desde fuera de la oficina, con Tailscale** (una red privada entre sus dispositivos; tiene plan gratis para equipos pequeños, revisa los límites actuales en su página):

1. Crea una cuenta en tailscale.com e instala Tailscale en la computadora servidor y en la de cada persona (Windows, Mac, celular). Todos entran con la misma cuenta de la empresa o se invitan.
2. En la computadora servidor, Tailscale muestra su nombre (por ejemplo `oficina-pc`) y una IP `100.x.y.z`.
3. Cada persona escribe en LabCel IA: `http://oficina-pc:8787` (o `http://100.x.y.z:8787`). La conexión va cifrada por Tailscale.

Nadie fuera de su red de Tailscale puede ver el servidor: no se abre ningún puerto a internet.

### Opción B: un VPS (Linux)

**Guía paso a paso (con pasar los datos, nginx/Caddy y conectar Claude): [VPS.md](VPS.md).** Resumen:

Cualquier VPS con Ubuntu 24.04 y 1 GB de RAM sirve (2 GB si usarán mucho el navegador de la IA). Necesitas un dominio o subdominio (por ejemplo `ia.tuempresa.com`) apuntando a la IP del VPS.

```bash
# Node 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash -
sudo apt install -y nodejs git caddy
# Navegador para la IA (Chrome)
wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt install -y ./google-chrome-stable_current_amd64.deb

# LabCel IA
sudo useradd -r -m -d /opt/labcel-ia labcel
sudo -u labcel git clone https://github.com/sylent1727/LabCelA.git /opt/labcel-ia
cd /opt/labcel-ia
sudo -u labcel npm ci --omit=dev
sudo -u labcel cp config.example.json config.json
# En config.json:  "host": "127.0.0.1",  "cookieSegura": true,  "navegador": { "canal": "chrome", "sinVentana": true }

# Servicio y HTTPS
sudo cp despliegue/labcel-ia.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ia
sudo cp despliegue/labcel-ia-actualizar.service despliegue/labcel-ia-actualizar.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now labcel-ia-actualizar.timer   # se actualiza sola en cuanto sale una versión nueva
sudo cp despliegue/Caddyfile /etc/caddy/Caddyfile     # antes cambia ia.tuempresa.com por tu dominio
sudo systemctl reload caddy
journalctl -u labcel-ia -n 20                          # aquí sale el código de instalación
```

Abre `https://ia.tuempresa.com`, crea la cuenta dev con el código y pasa esa dirección al equipo.

**Actualizaciones:** automáticas en cuanto sale una versión nueva (revisa cada 3 minutos, prepara la versión nueva sin apagar la de ahora y espera a que nadie esté a media pregunta; se apaga unos segundos y las llamadas siguen), con copia de la base y regreso solo a la versión anterior si la nueva no arranca (detalles y cómo activarlo en un VPS que ya tenías: [VPS.md](VPS.md), paso 8). Ya, sin esperar: `sudo bash /opt/labcel-ia/despliegue/actualizar.sh --ya`.

**Opción A (la app en una computadora de la oficina):** cuando baja una versión nueva pregunta «Reiniciar y actualizar» o «Esta noche»; aunque nadie conteste, se instala sola de madrugada (2 a 5) si nadie la está usando y vuelve a abrirse. La computadora debe quedarse prendida (sin suspender).

**Respaldos en el VPS:** se hacen solos cada día en `/opt/labcel-ia/datos/respaldos`. Para tener una copia fuera del VPS, descárgalos de vez en cuando desde Modo dev → Copias de seguridad, o activa los respaldos automáticos de tu proveedor de VPS.

---

## 2. Prueba con llaves reales (10 minutos, gasta centavos)

1. Saca una llave en openrouter.ai → Keys, y carga saldo (5 USD alcanzan para mucho). Si quieres, ponle a la llave un límite de gasto ahí mismo.
2. En LabCel IA → **Modo dev**: pega la llave en «OpenRouter», quita **Modo prueba** y pulsa **Guardar**.
3. Pulsa **Probar obreros** y **Probar cabeza**: deben salir con ✔ y el modelo que respondió.
4. Haz unas 10 preguntas normales en el Chat (unas sencillas, unas que pidan pensar, una que use el conocimiento).
5. Revisa **Modo dev → Gasto de este mes** y **Administración → Consumo**: cuánto costó cada pregunta y cuántas fueron a Claude.
6. Si Claude gasta más de lo que quieres: baja la cabeza a `anthropic/claude-haiku-5.5`, baja el tope mensual, o usa el modo «sin Claude».

## 3. Cargar el contenido

1. **Administración → Usuarios**: crea la cuenta de cada persona (contraseña inicial que luego cambian en «Mi PC»). Marca «PC» solo a quien vaya a dejar que la IA use su computadora.
2. **Administración → Conocimiento**: crea paquetes por tema y agrega solo los chats de Claude que quieras compartir (export de claude.ai o sesiones de Claude Code).
3. **Administración → Skills → Subir carpeta de skills** con la carpeta de skills del equipo.
4. De vuelta en **Usuarios**: clic en los paquetes y skills de cada persona para dárselos.
5. **Modo dev → Copias de seguridad**: pon una carpeta de OneDrive/Google Drive en «Copiar también a esta carpeta» y pulsa **Respaldar ahora**.
6. **Modo dev → Actualizaciones**: si el repo es privado, pon un token de GitHub de solo lectura (github.com → Settings → Developer settings → Fine-grained tokens → solo este repo, permiso «Contents: Read-only»). Debe salir «Última versión publicada».

## 4. Revisar en una Mac

1. Descarga el `.dmg` que corresponde (chip Apple → `arm64`, Intel → `x64`) del Release en GitHub.
2. Arrastra LabCel IA a Aplicaciones y ábrela. Si macOS no la deja: Configuración del Sistema → Privacidad y seguridad → **Abrir de todas formas**. Si dice «está dañada»: en Terminal `xattr -cr "/Applications/LabCel IA.app"`.
3. Conéctate al servidor del equipo e inicia sesión.
4. Revisa: chat, pestaña Navegador (necesita Chrome instalado en el servidor, no en la Mac), **Mi PC → Conectar esta PC** (en Mac, la primera vez que la IA abra algo, macOS puede pedir permisos), y **Conocimiento → Ver sesiones** si esa Mac tiene Claude Code.
5. Si algo falla, manda captura del mensaje.
