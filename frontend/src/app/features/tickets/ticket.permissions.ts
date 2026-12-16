
import type { AppRole } from '../../core/models/auth.models';
import {
  TICKET_STATUSES,
  type TicketStatus
} from './models/ticket.models';

export interface TicketEditPermissions {
  readonly content: boolean;
  readonly classification: boolean;
  readonly workflow: boolean;
}

export function canCreateTicket(
  role: AppRole | null
): boolean {
  return role === 'Customer' || role === 'Admin';
}

export function canTransitionViaPatch(
  currentStatus: TicketStatus,
  targetStatus: TicketStatus
): boolean {
  const canStartWork =
    currentStatus === 'New' ||
    currentStatus === 'Reopened';

  return canStartWork &&
    targetStatus === 'InProgress';
}

export function getTicketEditPermissions(
  role: AppRole | null,
  status: TicketStatus
): TicketEditPermissions {
  const isKnownStatus = TICKET_STATUSES.includes(status);

   if (!isKnownStatus || status === 'Closed') {
    return {
      content: false,
      classification: false,
      workflow: false
    };
  }

  const isStaff =
    role === 'Agent' ||
    role === 'Manager' ||
    role === 'Admin';

  const isCustomerEditingNew =
    role === 'Customer' &&
    status === 'New';

  return {
    content:
      role === 'Admin' || isCustomerEditingNew,

    classification:
      isStaff || isCustomerEditingNew,

    workflow:
      isStaff &&
      canTransitionViaPatch(status, 'InProgress')
  };
}
