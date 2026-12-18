import {
  TICKET_STATUSES,
  type TicketDetailDto,
  type UpdateTicketRequestDto
} from './models/ticket.models';

import type { TicketEditPermissions } from './ticket.permissions';

export interface TicketEditValues {
  title: string;
  description: string;
  categoryId: number;
  priorityId: number;
}

type MetadataUpdatePayload = Omit<UpdateTicketRequestDto, 'status'>;

export type TicketUpdateResult =
  | { kind: 'ready'; payload: MetadataUpdatePayload }
  | { kind: 'unchanged' }
  | { kind: 'rejected'; reason: 'ticket-not-editable' };

export function buildTicketUpdate(
  original: TicketDetailDto,
  values: TicketEditValues,
  permissions: TicketEditPermissions
): TicketUpdateResult {
  const isEditableStatus =
    TICKET_STATUSES.includes(original.status) &&
    original.status !== 'Closed';

  const hasEditPermission =
    permissions.content ||
    permissions.classification;

  if (!isEditableStatus || !hasEditPermission) {
    return {
      kind: 'rejected',
      reason: 'ticket-not-editable'
    };
  }

  const payload: MetadataUpdatePayload = {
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

  return Object.keys(payload).length === 1
    ? { kind: 'unchanged' }
    : { kind: 'ready', payload };
}
