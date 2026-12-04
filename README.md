# LabCel IA

App de escritorio (Windows y Mac) para que el equipo trabaje con IA. Cada persona tiene su cuenta y su asistente: **DeepSeek (por OpenRouter) hace el trabajo** y **Claude actúa como cabeza** solo para lo difícil. Cada quien ve solo los chats de Claude, documentos y skills que el dev le comparte; tiene su propio navegador (para correo, bancos, etc.) y, si se le permite, la IA puede usar su PC (estilo cowork).

Todo lo de configuración (llaves, modelos, topes) lo pone **el dev** en la pestaña **Modo dev**. Se guarda cifrado en el servidor; nada va dentro del instalador.

---

## Instalar

| Sistema | Archivo | Primera vez |
|---|---|---|
| Windows | `LabCel-IA-Setup-1.0.0.exe` | Si Windows dice «protegió su PC»: **Más información → Ejecutar de todas formas** (el instalador no está firmado). |
| Mac con chip Apple (M1–M4) / Mac Intel | `LabCel-IA-1.0.0-arm64.dmg` / `LabCel-IA-1.0.0-x64.dmg` | Arrastra a Aplicaciones y ábrela. Como no está firmada con certificado de Apple, la primera vez: **Configuración del Sistema → Privacidad y seguridad → «Abrir de todas formas»**. Si dice que «está dañada», en Terminal: `xattr -cr "/Applications/LabCel IA.app"` y vuelve a abrirla. |

Al abrirla hay dos caminos:

- **Entrar al servidor de mi equipo** (cada persona): escribe la dirección que le da el dev.
- **Modo dev: esta computadora es el servidor** (solo el dev): la app corre el servidor aquí. Marca «Permitir que mi equipo se conecte» si otras personas van a entrar desde la misma red; el menú **LabCel IA → Dirección para el equipo** muestra qué dirección pasarles.

Para que entren desde fuera de la oficina, el servidor debe tener una dirección accesible (un equipo siempre encendido con Tailscale, o un VPS: ver «Servidor sin la app»). El menú **LabCel IA → Cambiar de servidor…** vuelve a esta pantalla.

## Primera vez (dev)

1. Elige «Modo dev». Se abre «Crear cuenta dev» con el código de instalación ya puesto (si corres el servidor sin la app, el código sale en la consola). El código sirve una sola vez.
2. Pestaña **Modo dev**:
   - Deja **Modo prueba** activado mientras armas todo: respuestas de ejemplo, no gasta nada.
   - **Llaves**: con la de **OpenRouter** basta (DeepSeek y también Claude). La de Anthropic es opcional. Se ven solo los últimos 4 caracteres.
   - **Modelos**: obreros `deepseek/deepseek-chat` por OpenRouter; cabeza **Claude por OpenRouter** (`anthropic/claude-sonnet-5.5`, o `anthropic/claude-haiku-5.5` para gastar lo mínimo).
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
4. También puedes pegar texto (reglas, precios, decisiones).
5. Administración → **Usuarios**: dale el paquete a cada persona.

Al importar se quita el ruido (recordatorios del sistema, «thinking», llamadas a herramientas). Reimportar un chat lo actualiza, no lo duplica. Cuando alguien pregunta, el asistente lee **solo los fragmentos que aplican** de los paquetes que tiene, no los chats completos: por eso cuesta poco.

## Skills

Administración → **Skills** → «Subir carpeta de skills»: elige la carpeta que contiene las skills (mismo formato que Claude: una carpeta por skill con `SKILL.md`). También puedes crear una nueva o «basar una nueva» en otra existente, y darlas por persona. La **descripción** es lo único que ve la cabeza: hazla clara y corta.

## Cómo gasta poco

```
Persona ──► Triaje (DeepSeek, JSON corto)
              ├─ directa ──────► DeepSeek contesta con el contexto        (sin Claude)
              ├─ herramientas ─► DeepSeek usa herramientas y contesta     (sin Claude)
              └─ cabeza ───────► Claude ve contexto compacto → plan JSON (sin herramientas)
                                    └─► DeepSeek hace las tareas en paralelo
```

- Claude **nunca** usa herramientas ni lee archivos: solo decide. El trabajo pesado es de DeepSeek.
- Lo que ve la cabeza va con tope: resumen de la plática + últimos 6 mensajes + fragmentos relevantes (≤ 5,000 caracteres) + índice de skills. Una prueba automática comprueba que con 60 mensajes largos y un documento enorme sigue siendo < 16,000 caracteres (~4 k tokens).
- Prompts cortos y cacheados; resultados de herramientas recortados; el navegador se le describe en texto, no en capturas.
- Tope diario en USD por persona (Administración → Usuarios) y tope mensual de Claude (Modo dev).

Costo aproximado: ruta directa ≈ 0.001 USD; ruta con Claude ≈ 0.001 (Haiku) a 0.03 USD (Opus), más lo de los obreros. El gasto real está en Modo dev y en Administración → Consumo.

## Navegador de la IA

Cada persona tiene un navegador propio (usa el Edge o Chrome ya instalado en el servidor). En la pestaña **Navegador** ve lo que hace la IA y puede tomar el control para **iniciar sesión ella misma**: la IA nunca ve contraseñas. Ejemplo: «manda un correo a Ana con el resumen de hoy» → abre Gmail, redacta y, antes de dar clic en «Enviar», **pide el sí a la persona**. Igual con pagar, borrar, confirmar o comprar.

## Mi PC (estilo cowork)

1. Administración → Usuarios: marca «PC» para esa persona (la cuenta dev ya lo tiene).
2. La persona, en la app, pestaña **Mi PC** → «Conectar esta PC».
3. El asistente puede correr comandos, leer/escribir archivos y abrir programas en esa computadora. Lo delicado pide el sí en la app; con «Pedirme también confirmación aquí» sale además un cuadro de Permitir / No permitir en la PC. Nunca entrega `.env`, llaves `.pem`, `id_rsa` ni credenciales. Bitácora: `~/.labcel-pc.log`.

Sin la app (avanzado): `node agente-pc/agente-pc.js --servidor <dirección> --llave <la de «Generar llave»>`.

## Servidor sin la app (VPS u oficina)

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

El de Mac se construye en una Mac (`npm run app:mac`) o en GitHub: sube el proyecto a un repositorio, ve a **Actions → Construir app → Run workflow** y descarga los instaladores de Windows y Mac de la corrida (`.github/workflows/app.yml`). Si subes una etiqueta `v1.0.1`, además crea un Release.

## Seguridad

- Contraseñas con scrypt; sesiones con token aleatorio guardado como hash; cookie HttpOnly + SameSite=Strict + cabecera propia contra CSRF.
- Llaves de API cifradas (AES-256-GCM) con una clave que vive solo en la carpeta de datos del servidor; nunca salen completas.
- Solo la cuenta **dev** entra a Modo dev y puede crear otras cuentas dev; los admin manejan usuarios, conocimiento y skills.
- La app solo muestra el servidor elegido; los enlaces externos se abren en el navegador normal. Las funciones de escritorio (leer sesiones de Claude Code, conectar la PC) solo las puede pedir ese servidor, y solo leen dentro de `~/.claude/projects`.
- El texto de páginas, correos, archivos y conocimiento es dato, no órdenes; lo peligroso siempre pasa por el sí humano.

## Pruebas

```powershell
npm test                                       # con modelos falsos: no gastan
$env:MESA_PRUEBA_NAVEGADOR = "1"; npm test     # + prueba con Edge real
```
