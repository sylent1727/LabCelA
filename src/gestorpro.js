// GestorPro / TaskFlow (1.57): tareas, horarios, reportes y tickets de la empresa. Igual que el punto de venta: ya viene con su
// dirección y su documentación, un administrador solo pega la llave, y nunca se escribe en él.
export const GESTORPRO = {
  nombre: 'GestorPro',
  descripcion: 'Tareas, pendientes, horarios semanales, quién está en turno, a quién le toca redes, reportes, tickets de sistemas, empleados, sucursales y puestos (también le dicen TaskFlow o «task»).',
  base_url: 'https://gestorpro.169-58-195-69.nip.io/api/v1',
  cabecera: 'X-API-Key',
  prueba: '/sucursales',
  documentacion: `Solo GET. Fechas ISO (AAAA-MM-DD). Límite 120 peticiones por minuto: pide solo lo necesario.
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
Los horarios cambian cada semana: siempre consulta, nunca contestes de memoria ni de pláticas anteriores.`,
}
