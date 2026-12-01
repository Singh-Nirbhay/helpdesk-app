import type {
  TicketDetailDto,
  TicketStatus,
  UpdateTicketRequestDto
} from './models/ticket.models';
import type { TicketEditPermissions } from './ticket.permissions';

export interface TicketEditValues {
  title: string;
  description: string;
  categoryId: number;
  priorityId: number;
  status: TicketStatus;
  assignedToId: string | null;
}

export function buildTicketUpdate(
  original: TicketDetailDto,
  values: TicketEditValues,
  permissions: TicketEditPermissions
): UpdateTicketRequestDto | null {
  const payload: UpdateTicketRequestDto = {
    rowVersion: original.rowVersion
  };

  if (permissions.content) {
    const title = values.title.trim();
    const description = values.description.trim();

    if (title !== original.title) {
      payload.title = title;
    }

    if (description !== original.description) {
      payload.description = description;
    }
  }

  if (permissions.classification) {
    if (values.categoryId !== original.categoryId) {
      payload.categoryId = values.categoryId;
    }

    if (values.priorityId !== original.priorityId) {
      payload.priorityId = values.priorityId;
    }
  }

  if (permissions.workflow) {
    if (values.status !== original.status) {
      payload.status = values.status;
    }

    // The API treats null as no change; unassignment is not supported.
    if (values.assignedToId !== null &&
        values.assignedToId !== original.assignedToId) {
      payload.assignedToId = values.assignedToId;
    }
  }

  return Object.keys(payload).length === 1 ? null : payload;
}
