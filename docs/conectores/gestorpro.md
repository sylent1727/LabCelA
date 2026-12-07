# GestorPro (horarios, tareas, empleados, sucursales)

Cómo darlo de alta en **Modo dev → Apps de la empresa**. La llave NO va aquí ni en el chat: se pega solo en el campo «Credencial» de la app (se guarda cifrada en el servidor).

| Campo | Valor |
|---|---|
| Nombre | `GestorPro` |
| Descripción | `Sistema interno: horarios semanales, quién está en turno, a quién le toca redes, tareas, pendientes, reportes, tickets de sistemas, empleados, sucursales y puestos.` |
| URL base | `https://gestorpro.169-58-195-69.nip.io/api/v1` |
| Cabecera | `X-API-Key` |
| Credencial | la llave de GestorPro |
| Escritura | **no** (la API es de solo lectura) |
| Para todos / puestos | a quien deba ver horarios y tareas. Ojo: `/employees` trae teléfonos de empleados. |

## Documentación (copiar tal cual en el campo «Documentación»)

```
Solo GET. Fechas ISO (AAAA-MM-DD). Límite 120 peticiones por minuto: pide solo lo necesario.
Listas responden { items, total, page, limit }; page desde 0, limit máx. 200 (usa limit chico, p. ej. 50).

GET /horarios?desde=AAAA-MM-DD&hasta=AAAA-MM-DD → horarios semanales (desde/hasta = inicio de semana, lunes). Para «esta semana» usa el lunes de esta semana; «la otra semana», el lunes siguiente.
GET /sucursales-en-turno → sucursales con alguien en turno AHORA según el horario publicado: { ahora, items } (sin paginación).
GET /redes?fecha=AAAA-MM-DD → a quién le toca responder redes sociales ese día (REDES 11-3): { ahora, fecha, enRedesAhora, items }. Sin fecha = hoy y quién está ahora.
GET /tasks?status=activas&limit=50 → tareas. status: pendiente, vencida, completada, pendiente_aprobacion, activas. Otros filtros: assignedTo, desde/hasta (vencimiento), actualizadoDesde.
GET /recurring?active=true → tareas recurrentes.
GET /kanban?status=… → pendientes (kanban).
GET /reports?employeeId=…&desde=…&hasta=…&q=palabra → reportes.
GET /tickets?estado=…&desde=…&hasta=… → tickets de sistemas.
GET /employees?active=true → empleados (teléfono de 10 dígitos o null). Úsalo para saber el id o el nombre de alguien; no compartas teléfonos si no los piden.
GET /sucursales → sucursales.
GET /puestos → puestos.

Para preguntas de horario («¿quién abre Centro mañana?», «¿qué turno tengo el sábado?») consulta /horarios de la semana que corresponde a la FECHA de hoy; para «ahora mismo», /sucursales-en-turno o /redes.
Los horarios cambian cada semana: siempre consulta, nunca contestes de memoria ni de pláticas anteriores.
```
