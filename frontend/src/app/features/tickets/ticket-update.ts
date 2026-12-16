import {
  TICKET_STATUSES,
  type TicketDetailDto,
  type TicketStatus,
  type UpdateTicketRequestDto
} from './models/ticket.models';

import {
  canTransitionViaPatch,
  type TicketEditPermissions
} from './ticket.permissions';

export interface TicketEditValues {
  title: string;
  description: string;
  categoryId: number;
  priorityId: number;
  status: TicketStatus;
}

export type TicketUpdateRejectionReason =
  | 'ticket-not-editable'
  | 'status-change-not-permitted'
  | 'invalid-status-transition';

export type TicketUpdateResult =
  | { kind: 'ready'; payload: UpdateTicketRequestDto }
  | { kind: 'unchanged' }
  | { kind: 'rejected'; reason: TicketUpdateRejectionReason };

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
    permissions.classification ||
    permissions.workflow;

  if (!isEditableStatus || !hasEditPermission) {
    return {
      kind: 'rejected',
      reason: 'ticket-not-editable'
    };
  }

  const statusChanged = values.status !== original.status;

  if (statusChanged && !permissions.workflow) {
    return {
      kind: 'rejected',
      reason: 'status-change-not-permitted'
    };
  }

  if (
    statusChanged &&
    !canTransitionViaPatch(original.status, values.status)
  ) {
    return {
      kind: 'rejected',
      reason: 'invalid-status-transition'
    };
  }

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

  if (statusChanged) {
    payload.status = values.status;
  }

  return Object.keys(payload).length === 1
    ? { kind: 'unchanged' }
    : { kind: 'ready', payload };
}
