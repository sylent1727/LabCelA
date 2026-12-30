// Base de datos única (SQLite integrado en Node 24, sin dependencias).
// Guarda: usuarios, sesiones de login, conversaciones, mensajes, paquetes de conocimiento
// (con búsqueda FTS5), permisos por usuario, skills permitidas y consumo de tokens.
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

const ESQUEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  usuario TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  clave_hash TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'miembro',          -- 'dev' (instala y pone llaves) | 'admin' | 'miembro'
  tope_diario_usd REAL NOT NULL DEFAULT 2.0,
  puede_navegador INTEGER NOT NULL DEFAULT 1,
  puede_pc INTEGER NOT NULL DEFAULT 0,
  token_puente_hash TEXT,                        -- llave del agente de su PC (solo el hash)
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS autorizaciones (
  id INTEGER PRIMARY KEY,
  solicitante_id INTEGER NOT NULL REFERENCES usuarios(id),
  conversacion_id INTEGER NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
  obrero TEXT NOT NULL,
  detalle TEXT NOT NULL,
  solicitada TEXT NOT NULL DEFAULT (datetime('now')),
  contestada TEXT,
  vence TEXT NOT NULL,
  resultado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | aprobó | rechazó | venció
  autorizador_id INTEGER REFERENCES usuarios(id)
);

CREATE TABLE IF NOT EXISTS sesiones (
  token_hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversaciones (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL DEFAULT 'Nueva conversación',
  resumen TEXT NOT NULL DEFAULT '',              -- resumen acumulado (lo viejo se comprime aquí)
  resumido_hasta INTEGER NOT NULL DEFAULT 0,     -- id del último mensaje ya metido al resumen
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mensajes (
  id INTEGER PRIMARY KEY,
  conversacion_id INTEGER NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
  rol TEXT NOT NULL,                              -- 'user' | 'assistant'
  texto TEXT NOT NULL,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Paquete = un conjunto de conocimiento que el admin decide compartir (p. ej. «SUBS», «Bancos»).
CREATE TABLE IF NOT EXISTS paquetes (
  id INTEGER PRIMARY KEY,
  nombre TEXT UNIQUE NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  resumen TEXT NOT NULL DEFAULT ''               -- resumen corto del paquete (siempre barato de mandar)
);

CREATE TABLE IF NOT EXISTS documentos (
  id INTEGER PRIMARY KEY,
  paquete_id INTEGER NOT NULL REFERENCES paquetes(id) ON DELETE CASCADE,
  origen TEXT NOT NULL,                           -- ruta o id de la conversación de Claude
  titulo TEXT NOT NULL,
  importado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trozos (
  id INTEGER PRIMARY KEY,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  paquete_id INTEGER NOT NULL,
  texto TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS trozos_fts USING fts5(
  texto, content='trozos', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS trozos_ai AFTER INSERT ON trozos BEGIN
  INSERT INTO trozos_fts(rowid, texto) VALUES (new.id, new.texto);
END;
CREATE TRIGGER IF NOT EXISTS trozos_ad AFTER DELETE ON trozos BEGIN
  INSERT INTO trozos_fts(trozos_fts, rowid, texto) VALUES ('delete', old.id, old.texto);
END;

CREATE TABLE IF NOT EXISTS permisos_paquete (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  paquete_id INTEGER NOT NULL REFERENCES paquetes(id) ON DELETE CASCADE,
  PRIMARY KEY (usuario_id, paquete_id)
);

CREATE TABLE IF NOT EXISTS permisos_skill (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  skill TEXT NOT NULL,                            -- nombre de la skill o '*' para todas
  PRIMARY KEY (usuario_id, skill)
);

CREATE TABLE IF NOT EXISTS consumo (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL,
  conversacion_id INTEGER,
  papel TEXT NOT NULL,                            -- 'cabeza' | 'obrero' | 'triaje' | 'resumen'
  modelo TEXT NOT NULL,
  entrada INTEGER NOT NULL DEFAULT 0,
  salida INTEGER NOT NULL DEFAULT 0,
  cache_lectura INTEGER NOT NULL DEFAULT 0,
  cache_escritura INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Puesto = un lugar de trabajo (p. ej. «Supervisor de sucursales»). Varias personas pueden compartirlo, y con él
-- un solo WhatsApp (una sesión en el servidor, no una por persona), conocimiento, skills y apps conectadas.
CREATE TABLE IF NOT EXISTS puestos (
  id INTEGER PRIMARY KEY,
  nombre TEXT UNIQUE NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  whatsapp INTEGER NOT NULL DEFAULT 1,         -- 1 = este puesto usa WhatsApp
  chat_autorizaciones TEXT NOT NULL DEFAULT ''  -- destino del aviso preparado; nunca se envía automáticamente
);
CREATE TABLE IF NOT EXISTS avisos_autorizacion (
  id INTEGER PRIMARY KEY,
  autorizacion_id INTEGER NOT NULL REFERENCES autorizaciones(id) ON DELETE CASCADE,
  puesto_id INTEGER NOT NULL REFERENCES puestos(id) ON DELETE CASCADE,
  chat TEXT NOT NULL,
  texto TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'preparado',
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(autorizacion_id, puesto_id)
);
CREATE TABLE IF NOT EXISTS puesto_miembros (
  puesto_id INTEGER NOT NULL REFERENCES puestos(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  PRIMARY KEY (puesto_id, usuario_id)
);
-- Quién puede CONSULTAR con su IA todo el WhatsApp de un puesto sin ser de ese puesto (1.57): solo leer.
CREATE TABLE IF NOT EXISTS puesto_consulta (
  puesto_id INTEGER NOT NULL REFERENCES puestos(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  PRIMARY KEY (puesto_id, usuario_id)
);
-- Grupos de WhatsApp que su dueño deja leer a otras personas (1.51): una fila por persona. clave = 'puesto:<id>' | 'wa:<id de su dueño>'.
CREATE TABLE IF NOT EXISTS whatsapp_compartidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clave TEXT NOT NULL,
  puesto_id INTEGER REFERENCES puestos(id) ON DELETE CASCADE,
  dueno_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  chat TEXT NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  creado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (clave, chat, usuario_id)
);
CREATE TABLE IF NOT EXISTS puesto_paquetes (
  puesto_id INTEGER NOT NULL REFERENCES puestos(id) ON DELETE CASCADE,
  paquete_id INTEGER NOT NULL REFERENCES paquetes(id) ON DELETE CASCADE,
  PRIMARY KEY (puesto_id, paquete_id)
);
CREATE TABLE IF NOT EXISTS puesto_skills (
  puesto_id INTEGER NOT NULL REFERENCES puestos(id) ON DELETE CASCADE,
  skill TEXT NOT NULL,
  PRIMARY KEY (puesto_id, skill)
);

-- Apps de la empresa conectadas por API (el asistente las consulta). La credencial va cifrada.
CREATE TABLE IF NOT EXISTS conectores (
  id INTEGER PRIMARY KEY,
  nombre TEXT UNIQUE NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',          -- cuándo usarla (lo ve la IA)
  base_url TEXT NOT NULL,
  cabecera TEXT NOT NULL DEFAULT 'Authorization',
  credencial TEXT NOT NULL DEFAULT '',            -- cifrada
  documentacion TEXT NOT NULL DEFAULT '',         -- rutas disponibles y qué devuelven (lo ve el obrero)
  escritura INTEGER NOT NULL DEFAULT 0,           -- 1 = permite POST/PUT/PATCH/DELETE (siempre con el sí de la persona)
  para_todos INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS puesto_conectores (
  puesto_id INTEGER NOT NULL REFERENCES puestos(id) ON DELETE CASCADE,
  conector_id INTEGER NOT NULL REFERENCES conectores(id) ON DELETE CASCADE,
  PRIMARY KEY (puesto_id, conector_id)
);

-- Una app para UNA persona, sin puesto (1.54.1).
CREATE TABLE IF NOT EXISTS usuario_conectores (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  conector_id INTEGER NOT NULL REFERENCES conectores(id) ON DELETE CASCADE,
  PRIMARY KEY (usuario_id, conector_id)
);

-- Último resumen de WhatsApp por puesto (para no rehacerlo en cada inicio de sesión).
CREATE TABLE IF NOT EXISTS wa_resumenes (
  puesto_id INTEGER PRIMARY KEY REFERENCES puestos(id) ON DELETE CASCADE,
  texto TEXT NOT NULL,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Archivos que la gente adjunta en el chat: el original queda en su espacio (adjuntos/) y aquí el texto extraído.
-- Documentos que se editan dentro de LabCel (1.58, src/documentos.js). Los archivos van en <datos>/documentos/<id>/.
CREATE TABLE IF NOT EXISTS docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,            -- nunca se reutiliza: es también su carpeta
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  modificado INTEGER NOT NULL,                     -- milisegundos
  modificado_por INTEGER,
  borrado INTEGER NOT NULL DEFAULT 0               -- cuándo se mandó a la papelera (0 = no)
);
CREATE TABLE IF NOT EXISTS docs_compartidos (
  doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  escribir INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (doc_id, usuario_id)
);
CREATE TABLE IF NOT EXISTS docs_llaves (
  huella TEXT PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  vence INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS adjuntos (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  conversacion_id INTEGER,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  ruta TEXT NOT NULL,                              -- relativa al espacio de la persona
  texto TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Lo que ya leyó el modelo con visión (por huella del archivo): la misma imagen no se paga dos veces.
CREATE TABLE IF NOT EXISTS lecturas (
  huella TEXT PRIMARY KEY,
  texto TEXT NOT NULL,
  modelo TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Respuestas guardadas: la respuesta oficial a las preguntas de siempre. Se contestan sin IA (src/respuestas.js).
CREATE TABLE IF NOT EXISTS respuestas_guardadas (
  id INTEGER PRIMARY KEY,
  pregunta TEXT NOT NULL,
  variantes TEXT NOT NULL DEFAULT '',             -- otras formas de preguntarlo, una por línea
  respuesta TEXT NOT NULL,
  puesto_id INTEGER REFERENCES puestos(id) ON DELETE CASCADE,  -- NULL = para todos
  activa INTEGER NOT NULL DEFAULT 1,
  usos INTEGER NOT NULL DEFAULT 0,
  ultimo_uso TEXT,
  creado_por INTEGER,
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Conexiones de Claude con su propia llave: el gancho de Claude Code ('code') que sube las sesiones solo,
-- y el conector de claude.ai ('ai'). Actúan como quien las creó (admin/dev); solo se guarda el hash de la llave.
CREATE TABLE IF NOT EXISTS conexiones_claude (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL,
  nombre TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  paquete_id INTEGER NOT NULL REFERENCES paquetes(id) ON DELETE CASCADE,
  proyectos TEXT NOT NULL DEFAULT '',              -- 'code': solo carpetas que contengan alguna línea (vacío = todas)
  usos INTEGER NOT NULL DEFAULT 0,
  ultimo_uso TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Agentes de ventanas (agente-ventanas/ventanas.js): comparten las ventanas de terminal (tmux, p. ej. Claude Code)
-- de una cuenta de un servidor o computadora. Solo se guarda el hash de la llave vt_…
CREATE TABLE IF NOT EXISTS agentes_ventanas (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Asistentes: ventanas de Claude Code (de un agente de ventanas) a las que el equipo puede PREGUNTAR desde el Chat,
-- sin escribir en su terminal. El agente se guarda por NOMBRE (si se vuelve a crear su llave, cambia el id).
CREATE TABLE IF NOT EXISTS asistentes (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  descripcion TEXT NOT NULL DEFAULT '',
  agente TEXT NOT NULL,
  sesion TEXT NOT NULL,
  todos INTEGER NOT NULL DEFAULT 0,   -- 1 = todo el equipo; si no, solo los puestos elegidos (y admin/dev)
  fondo INTEGER NOT NULL DEFAULT 0,   -- 1 = puede preguntarle «a fondo» al Claude Code del servidor (gasta su plan)
  tareas INTEGER NOT NULL DEFAULT 0,  -- 1 = se le pueden pasar tareas a su ventana (botón «Pasárselo al asistente»)
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS puesto_asistentes (
  puesto_id INTEGER NOT NULL REFERENCES puestos(id) ON DELETE CASCADE,
  asistente_id INTEGER NOT NULL REFERENCES asistentes(id) ON DELETE CASCADE,
  PRIMARY KEY (puesto_id, asistente_id)
);

-- Memoria de proyecto (1.19): las notas que cada Claude Code del servidor lleva en <carpeta>/.labcel/memoria/
-- (contexto, decisiones, pendientes, reglas). El agente de ventanas las manda cuando cambian; aquí quedan para verlas
-- desde LabCel y para que los asistentes contesten con ellas aunque el agente no esté conectado.
CREATE TABLE IF NOT EXISTS memorias (
  id INTEGER PRIMARY KEY,
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  contexto TEXT NOT NULL DEFAULT '',
  decisiones TEXT NOT NULL DEFAULT '',
  pendientes TEXT NOT NULL DEFAULT '',
  reglas TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (agente, carpeta)
);
-- Relevo automático por ventana (agente por nombre + sesión de tmux): cuando su conversación pasa de «umbral» tokens,
-- el agente le pide guardar sus notas, la limpia (/clear) y la hace seguir con lo que estaba EN CURSO.
CREATE TABLE IF NOT EXISTS relevos (
  agente TEXT NOT NULL,
  sesion TEXT NOT NULL,
  umbral INTEGER NOT NULL DEFAULT 100000,
  activo INTEGER NOT NULL DEFAULT 1,
  actualizado_por TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (agente, sesion)
);
-- Página de cada ventana (1.20): la arma Claude Code en <carpeta>/.labcel/pagina/index.html (o .md) y el agente la
-- sube cuando cambia. El equipo la consulta sin preguntarle a la ventana (cero tokens). «sesion» = la última sesión de
-- tmux vista con esa carpeta (para encontrarla aunque el agente esté desconectado).
CREATE TABLE IF NOT EXISTS paginas (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  sesion TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'html',
  contenido TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (agente, carpeta)
);
-- Pendientes del equipo de cada ventana (1.21): copia de <carpeta>/.labcel/tablero.json (lo editan Claude Code y el
-- equipo desde LabCel; el archivo manda). «lista» = JSON [{ id, texto, quien, estado, actualizado, por }].
CREATE TABLE IF NOT EXISTS tableros (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  sesion TEXT NOT NULL DEFAULT '',
  lista TEXT NOT NULL DEFAULT '[]',
  error TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (agente, carpeta)
);
-- Ficha de cada carpeta para el mapa de ventanas (1.25): la escribe el lector de ventanas (obrero).
CREATE TABLE IF NOT EXISTS fichas_ventanas (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  sesion TEXT NOT NULL DEFAULT '',
  proyecto TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  resumen TEXT NOT NULL DEFAULT '',
  esperando TEXT NOT NULL DEFAULT '[]', -- [{ quien, pregunta, opciones: [{ letra, texto }] }]
  actualizado TEXT,
  PRIMARY KEY (agente, carpeta)
);
-- Código de cada carpeta (1.25): repo, rama, últimos commits y cambios sin guardar (lo manda el agente).
CREATE TABLE IF NOT EXISTS repos_ventanas (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  datos TEXT NOT NULL,
  actualizado TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (agente, carpeta)
);
-- Recordatorios por WhatsApp (1.24): uno por persona y día; se preparan solos y una persona los manda.
CREATE TABLE IF NOT EXISTS recordatorios (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  dia TEXT NOT NULL,
  texto TEXT NOT NULL,
  pendientes INTEGER NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'listo', -- listo | enviado | descartado | vencido
  atendio_id INTEGER,
  atendido TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (usuario_id, dia)
);
-- Pendientes que se llenan solos (1.23): por carpeta, si está encendido y hasta dónde se revisó su conversación.
CREATE TABLE IF NOT EXISTS tableros_auto (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  visto INTEGER NOT NULL DEFAULT 0,
  ultimo INTEGER NOT NULL DEFAULT 0,
  revisado TEXT,
  error TEXT NOT NULL DEFAULT '',
  cambios INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (agente, carpeta)
);
-- Consumo de las ventanas de Claude Code (1.22): tokens por hora UTC («2026-12-10T19») y modelo, por carpeta.
CREATE TABLE IF NOT EXISTS consumo_ventanas (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  hora TEXT NOT NULL,
  modelo TEXT NOT NULL,
  entrada INTEGER NOT NULL DEFAULT 0,
  cache_lee INTEGER NOT NULL DEFAULT 0,
  cache_5m INTEGER NOT NULL DEFAULT 0,
  cache_1h INTEGER NOT NULL DEFAULT 0,
  salida INTEGER NOT NULL DEFAULT 0,
  mensajes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (agente, carpeta, hora, modelo)
);
CREATE TABLE IF NOT EXISTS consumo_carpetas (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  sesion TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (agente, carpeta)
);
-- Gasto de los últimos dos días por conversación (1.55): lo último que mandó cada agente. Solo cuentas.
CREATE TABLE IF NOT EXISTS gasto_ventanas (
  agente TEXT PRIMARY KEY,
  datos TEXT NOT NULL
);
-- Dirección de una página que ya existe en otro lado (p. ej. la web de un proyecto), por agente + sesión.
CREATE TABLE IF NOT EXISTS paginas_enlaces (
  agente TEXT NOT NULL,
  sesion TEXT NOT NULL,
  url TEXT NOT NULL,
  actualizado_por TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (agente, sesion)
);

-- Skills de Claude Code de cada carpeta de las ventanas (1.27; carpeta «~» = las de la cuenta): el Chat las usa.
CREATE TABLE IF NOT EXISTS skills_ventanas (
  agente TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  sesion TEXT NOT NULL DEFAULT '',
  lista TEXT NOT NULL DEFAULT '[]', -- [{ nombre, descripcion, texto }]
  actualizado TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (agente, carpeta)
);
-- Solicitudes a la terminal (1.26): lo que alguien pide construir desde el Chat. Se escribe en la ventana del asistente
-- cuando está libre y la respuesta de esa ventana regresa a la conversación de quien la pidió.
CREATE TABLE IF NOT EXISTS solicitudes (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  asistente_id INTEGER NOT NULL REFERENCES asistentes(id) ON DELETE CASCADE,
  conversacion_id INTEGER REFERENCES conversaciones(id) ON DELETE SET NULL,
  texto TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'en_cola', -- en_cola | enviada | respondida | cancelada | error
  respuesta TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  creada TEXT NOT NULL DEFAULT (datetime('now')),
  enviada TEXT,
  respondida TEXT
);
-- Historial del chat de cada ventana (1.32.27): lo que se ve en «Chat», guardado para poder subir a ver lo anterior
-- (antes solo en memoria, los últimos 300 pasos, y se perdía al reiniciar Claude o si nadie lo veía). Con secretos
-- tapados; se borra a los DIAS_CHAT_VENTANAS días.
-- Llamadas del equipo (1.34, src/llamadas.js): el video va entre las computadoras; aquí quedan invitados, transcripción,
-- guía y resumen (JSON).
CREATE TABLE IF NOT EXISTS llamadas (id INTEGER PRIMARY KEY, titulo TEXT NOT NULL, objetivo TEXT NOT NULL DEFAULT '', creador_id INTEGER NOT NULL, creada TEXT NOT NULL DEFAULT (datetime('now')), terminada TEXT, transcribir INTEGER NOT NULL DEFAULT 0, ia INTEGER NOT NULL DEFAULT 0, guia TEXT NOT NULL DEFAULT '', resumen TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS llamada_invitados (llamada_id INTEGER NOT NULL, usuario_id INTEGER NOT NULL, entro TEXT, PRIMARY KEY (llamada_id, usuario_id));
CREATE TABLE IF NOT EXISTS llamada_textos (id INTEGER PRIMARY KEY, llamada_id INTEGER NOT NULL, usuario_id INTEGER NOT NULL, nombre TEXT NOT NULL, texto TEXT NOT NULL, creado TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS llamada_textos_llamada ON llamada_textos (llamada_id, id);
-- Palabras de la empresa que la transcripción debe conocer, como se escribieron (1.48, src/nombres.js). Un solo renglón.
-- Quien está en una llamada con el enlace (1.50): su lugar sigue siendo suyo si el servidor se reinicia. Solo mientras dura.
CREATE TABLE IF NOT EXISTS llamada_fuera (id INTEGER PRIMARY KEY, llamada_id INTEGER NOT NULL, nombre TEXT NOT NULL, llave TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS llamada_palabras (id INTEGER PRIMARY KEY CHECK (id = 1), texto TEXT NOT NULL);
-- Bots: banco de fotos, mensajes de los perfiles, respuestas escritas aquí y rendimiento por PC (1.34, src/bots-mejora.js).
CREATE TABLE IF NOT EXISTS bots_fotos (sha TEXT PRIMARY KEY, nombre TEXT NOT NULL, tam INTEGER NOT NULL DEFAULT 0, origen TEXT NOT NULL DEFAULT 'repo', archivo TEXT, quitada INTEGER NOT NULL DEFAULT 0, por TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS bots_mensajes (id INTEGER PRIMARY KEY, pc TEXT NOT NULL, cuenta TEXT NOT NULL, conv_id TEXT NOT NULL, autor TEXT NOT NULL DEFAULT '', texto TEXT NOT NULL, hash TEXT NOT NULL, compra INTEGER NOT NULL DEFAULT 0, categoria TEXT NOT NULL DEFAULT '', direccion TEXT NOT NULL DEFAULT 'in', ts TEXT NOT NULL, UNIQUE (cuenta, conv_id, hash));
CREATE INDEX IF NOT EXISTS bots_mensajes_conv ON bots_mensajes (cuenta, conv_id, ts);
CREATE INDEX IF NOT EXISTS bots_mensajes_ts ON bots_mensajes (ts);
CREATE TABLE IF NOT EXISTS bots_salida (id INTEGER PRIMARY KEY, cuenta TEXT NOT NULL, conv_id TEXT NOT NULL, texto TEXT NOT NULL, usuario_id INTEGER NOT NULL, estado TEXT NOT NULL DEFAULT 'en_cola', error TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL DEFAULT (datetime('now')), actualizado TEXT);
-- 1.36: lo que se marca en un chat (vendido / ya atendido hasta ese mensaje) y lo que gasta la IA de los bots por día.
CREATE TABLE IF NOT EXISTS bots_chats (cuenta TEXT NOT NULL, conv_id TEXT NOT NULL, autor TEXT NOT NULL DEFAULT '', vendido_en TEXT, vendido_por TEXT NOT NULL DEFAULT '', atendido TEXT, PRIMARY KEY (cuenta, conv_id));
CREATE TABLE IF NOT EXISTS bots_consumo (pc TEXT NOT NULL, dia TEXT NOT NULL, cuenta TEXT NOT NULL DEFAULT '', para TEXT NOT NULL, modelo TEXT NOT NULL DEFAULT '', llamadas INTEGER NOT NULL DEFAULT 0, entrada INTEGER NOT NULL DEFAULT 0, salida INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, sin_precio INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (pc, dia, cuenta, para, modelo));
-- 1.40: lo gastado del crédito mensual de los planes (creditos.js).
CREATE TABLE IF NOT EXISTS creditos_uso (id INTEGER PRIMARY KEY, quien TEXT NOT NULL, usd REAL NOT NULL DEFAULT 0, creado TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS creditos_uso_quien ON creditos_uso (quien, creado);
CREATE TABLE IF NOT EXISTS bots_perfiles (cuenta TEXT PRIMARY KEY, pc TEXT NOT NULL, quitado INTEGER NOT NULL DEFAULT 0, motivo TEXT NOT NULL DEFAULT '', por TEXT NOT NULL DEFAULT '', actualizado TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS bots_abrir (id INTEGER PRIMARY KEY, cuenta TEXT NOT NULL, pc TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'pendiente', detalle TEXT NOT NULL DEFAULT '', por TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL DEFAULT (datetime('now')), actualizado TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS bots_platica (id INTEGER PRIMARY KEY, rol TEXT NOT NULL, usuario_id INTEGER, nombre TEXT NOT NULL DEFAULT '', texto TEXT NOT NULL, propuestas TEXT NOT NULL DEFAULT '[]', creado TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS bots_mejora (pc TEXT PRIMARY KEY, fotos TEXT NOT NULL DEFAULT '', rendimiento TEXT NOT NULL DEFAULT '', actualizado TEXT);
-- Bots de Facebook (1.33, src/bots.js): PCs con su llave bt_ y su último reporte, lo cambiado desde aquí
-- (pausas y mensajes; cuenta '*' = para todas) y los cambios de estado de cada perfil.
CREATE TABLE IF NOT EXISTS bots_pcs (id INTEGER PRIMARY KEY, nombre TEXT NOT NULL UNIQUE, token_hash TEXT NOT NULL, usuario_id INTEGER, creado TEXT NOT NULL DEFAULT (datetime('now')), visto TEXT, reporte TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS bots_control (cuenta TEXT PRIMARY KEY, pausada INTEGER NOT NULL DEFAULT 0, ajustes TEXT NOT NULL DEFAULT '{}', actualizado TEXT, por TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS bots_eventos (id INTEGER PRIMARY KEY, pc TEXT NOT NULL, cuenta TEXT NOT NULL, estado TEXT NOT NULL, detalle TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS chat_ventanas (
  id INTEGER PRIMARY KEY,
  agente TEXT NOT NULL,
  sesion TEXT NOT NULL,
  pane TEXT NOT NULL,
  clave TEXT NOT NULL,
  quien TEXT NOT NULL,
  texto TEXT NOT NULL,
  hora TEXT NOT NULL DEFAULT '',
  autor TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (agente, sesion, clave)
);
-- Pedidos de una ventana que alguien ya dio por terminados (1.42; clave = la del mensaje en chat_ventanas).
CREATE TABLE IF NOT EXISTS pedidos_listos (
  agente TEXT NOT NULL,
  sesion TEXT NOT NULL,
  clave TEXT NOT NULL,
  por TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (agente, sesion, clave)
);
-- Buscar en lo que se habló en las ventanas (1.47, src/averiguar.js). Sin copia del texto; lo de antes entra por tandas.
CREATE VIRTUAL TABLE IF NOT EXISTS ventanas_fts USING fts5(texto, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS ventanas_vocab USING fts5vocab(ventanas_fts, 'row');
CREATE TABLE IF NOT EXISTS ventanas_fts_avance (id INTEGER PRIMARY KEY, desde INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS chat_ventanas_fts_ai AFTER INSERT ON chat_ventanas WHEN new.quien IN ('persona', 'claude') BEGIN
  INSERT INTO ventanas_fts (rowid, texto) VALUES (new.id, new.texto);
END;
CREATE TRIGGER IF NOT EXISTS chat_ventanas_fts_ad AFTER DELETE ON chat_ventanas BEGIN
  DELETE FROM ventanas_fts WHERE rowid = old.id;
END;
CREATE TRIGGER IF NOT EXISTS chat_ventanas_fts_au AFTER UPDATE OF texto ON chat_ventanas WHEN old.texto <> new.texto AND new.quien IN ('persona', 'claude') BEGIN
  DELETE FROM ventanas_fts WHERE rowid = new.id;
  INSERT INTO ventanas_fts (rowid, texto) VALUES (new.id, new.texto);
END;
DROP INDEX IF EXISTS chat_ventanas_sesion;
CREATE INDEX IF NOT EXISTS chat_ventanas_orden ON chat_ventanas (agente, sesion, hora, id);
-- Hasta qué byte de cada conversación ya se guardó su historial (1.41.1); completo = 1: se llegó al final.
CREATE TABLE IF NOT EXISTS chat_historial (
  agente TEXT NOT NULL,
  sesion TEXT NOT NULL,
  pane TEXT NOT NULL,
  archivo TEXT NOT NULL,
  hasta INTEGER NOT NULL DEFAULT 0,
  completo INTEGER NOT NULL DEFAULT 0,
  actualizado TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (agente, sesion, pane, archivo)
);
-- Acceso personal a una sesión concreta de un agente de ventanas.
CREATE TABLE IF NOT EXISTS ventanas_accesos (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  agente_id INTEGER NOT NULL REFERENCES agentes_ventanas(id) ON DELETE CASCADE,
  sesion TEXT NOT NULL,
  permitido INTEGER NOT NULL DEFAULT 0,
  actualizado_por TEXT,
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (usuario_id, agente_id, sesion)
);

CREATE TABLE IF NOT EXISTS bitacora (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER,
  accion TEXT NOT NULL,
  detalle TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
`

// Columnas nuevas en tablas que YA existen en las bases del equipo: «CREATE TABLE IF NOT EXISTS» no las agrega.
// Para agregar una, pon aquí [tabla, columna, definición con DEFAULT]. Nunca borres ni cambies las de arriba.
export const COLUMNAS_NUEVAS = [
  ['puestos', 'wa_vinculado', 'INTEGER'], // 1.53.2: 1 = la última vez estaba vinculado (se abre solo al arrancar), 0 = no, null = no se sabe
  ['chat_ventanas', 'fin', 'INTEGER NOT NULL DEFAULT 0'], // 1.42: 1 = Claude terminó su turno con ese mensaje, 2 = un avance, 0 = no se sabe
  ['asistentes', 'auto', 'INTEGER NOT NULL DEFAULT 0'], // 1.32.26: 1 = ventana consultada desde el Chat (no sale en Administración)
  ['tableros_auto', 'conversacion', "TEXT NOT NULL DEFAULT ''"],
  ['usuarios', 'puede_autorizar', 'INTEGER NOT NULL DEFAULT 0'],
  ['puestos', 'chat_autorizaciones', "TEXT NOT NULL DEFAULT ''"],
  ['documentos', 'texto', "TEXT NOT NULL DEFAULT ''"],
  ['conversaciones', 'asistente_id', 'INTEGER'], // conversación con un asistente (null = con LabCel IA)
  ['usuarios', 'whatsapp', "TEXT NOT NULL DEFAULT ''"], // número con lada, solo dígitos (recordatorios, 1.24)
  ['bots_mejora', 'clics', "TEXT NOT NULL DEFAULT ''"], // 1.37: clics y personas por publicación (src/bots-publicaciones.js)
  ['bots_mejora', 'clics_en', 'TEXT'],
  ['llamadas', 'grupos', "TEXT NOT NULL DEFAULT ''"], // 1.50: audio combinado, por si el servidor se reinicia a media llamada
  ['llamadas', 'enlace_cifrado', "TEXT NOT NULL DEFAULT ''"], // 1.50: para volver a copiar el mismo enlace tras reiniciar
  ['llamadas', 'enlace_hash', "TEXT NOT NULL DEFAULT ''"], // 1.37: enlace para entrar sin cuenta (solo el hash)
  ['llamadas', 'enlace_vence', 'TEXT'],
  ['puestos', 'secciones', `TEXT NOT NULL DEFAULT '["llamadas","navegador","pc"]'`], // 1.41: qué ve el puesto (src/secciones.js)
  ['usuarios', 'secciones', "TEXT NOT NULL DEFAULT ''"], // 1.46: qué ve ESTA persona ('' = lo de su puesto; src/secciones.js)
  ['usuarios', 'pc_automatico', 'INTEGER NOT NULL DEFAULT 0'], // abrir programas/páginas en su PC sin pedir el sí (1.31)
]

export function abrirBase(ruta) {
  if (ruta !== ':memory:') fs.mkdirSync(path.dirname(ruta), { recursive: true })
  const db = new DatabaseSync(ruta)
  db.exec(ESQUEMA)
  for (const [tabla, columna, definicion] of COLUMNAS_NUEVAS) {
    const existe = db.prepare(`PRAGMA table_info(${tabla})`).all().some((c) => c.name === columna)
    if (!existe) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${definicion}`)
  }
  // Cambios de datos que corren una sola vez por base (se lleva la cuenta en PRAGMA user_version).
  let version = Number(db.prepare('PRAGMA user_version').get().user_version) || 0
  for (; version < MIGRACIONES.length; version++) {
    MIGRACIONES[version](db)
    db.exec(`PRAGMA user_version = ${version + 1}`)
  }
  return db
}

// Agrega al final; nunca borres ni cambies el orden.
export const MIGRACIONES = [
  // 1) «puede autorizar» ahora decide también para admin y dev (antes no contaba para ellos). Se enciende a los que
  //    ya existían para que sigan aprobando como hasta hoy; desde aquí, quien la apague ya no aprueba.
  (db) => db.exec("UPDATE usuarios SET puede_autorizar = 1 WHERE rol IN ('admin', 'dev')"),
  // 2) El chat de las ventanas se ordena por hora (1.41.1): los pocos mensajes sin hora toman la de cuando se guardaron.
  (db) => db.exec("UPDATE chat_ventanas SET hora = strftime('%Y-%m-%dT%H:%M:%fZ', creado) WHERE hora = ''"),
  // 3) Para saber cuáles mensajes de Claude son la respuesta final (1.42), cada conversación se vuelve a leer una vez.
  (db) => db.exec('DELETE FROM chat_historial'),
  // 4) «Mis tareas» (1.46): los puestos que seguían como venían también la ven; los que alguien ya ajustó, no cambian.
  (db) => db.exec(`UPDATE puestos SET secciones = '["llamadas","tareas","navegador","pc"]' WHERE secciones = '["llamadas","navegador","pc"]'`),
]

export function registrar(db, usuarioId, accion, detalle = '') {
  db.prepare('INSERT INTO bitacora (usuario_id, accion, detalle) VALUES (?, ?, ?)').run(
    usuarioId ?? null,
    accion,
    String(detalle).slice(0, 2000),
  )
}
