export function formatDuration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || seconds < 0) {
    return '—';
  }
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const totalMinutes = Math.floor(seconds / 60);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;

  if (days > 0) {
    return `${days}d ${hours}h ${mins}m`;
  }
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return `${mins}m`;
}

export function getStatusLabel(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'abierto':
      return 'Abierto';
    case 'en_progreso':
      return 'En progreso';
    case 'transferido':
      return 'Transferido';
    case 'reabierto':
      return 'Reabierto';
    case 'resuelto':
    case 'cerrado':
      return 'Resuelto';
    default:
      return status || 'Desconocido';
  }
}

export function getRoleLabel(role?: string): string {
  switch ((role || '').toLowerCase()) {
    case 'owner':
      return 'Propietario';
    case 'agent':
    case 'admin':
      return 'Agente';
    case 'user':
      return 'Usuario';
    default:
      return role || '—';
  }
}

export function getEventTypeLabel(eventType: string): string {
  const labels: Record<string, string> = {
    TICKET_CREATED: 'Ticket creado',
    TICKET_ASSIGNED: 'Ticket asignado',
    TICKET_MESSAGE_USER: 'Mensaje del usuario',
    TICKET_MESSAGE_AGENT: 'Respuesta de agente',
    TRANSFER_COMPLETED: 'Transferencia completada',
    TRANSFER_CANCELLED: 'Intento de transferencia cancelado',
    TRANSFER_FAILED: 'Error en transferencia',
    CLOSE_REQUESTED: 'Cierre propuesto',
    CLOSE_REJECTED: 'Cierre rechazado por usuario',
    TICKET_RESOLVED: 'Ticket resuelto',
    TICKET_REOPENED: 'Ticket reabierto',
    PRIORITY_CHANGED: 'Prioridad modificada',
    TICKET_UPDATED: 'Ticket editado'
  };
  return labels[eventType] || eventType;
}

export function shortId(id?: string): string {
  if (!id) return '—';
  return id.length > 8 ? `#${id.slice(-8).toUpperCase()}` : `#${id.toUpperCase()}`;
}