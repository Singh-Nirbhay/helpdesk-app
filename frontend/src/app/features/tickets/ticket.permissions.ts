import type { AppRole } from '../../core/models/auth.models';
import type { TicketStatus } from './models/ticket.models';

export interface TicketEditPermissions {
  readonly content: boolean;
  readonly classification: boolean;
  readonly workflow: boolean;
}

export function canCreateTicket(role: AppRole | null): boolean {
  return role === 'Customer' || role === 'Admin';
}

export function getTicketEditPermissions(
  role: AppRole | null,
  status: TicketStatus
): TicketEditPermissions {
  const isStaff = role === 'Agent' || role === 'Manager' || role === 'Admin';
  const isCustomerEditingNew = role === 'Customer' && status === 'New';

  return {
    content: role === 'Admin' || isCustomerEditingNew,
    classification: isStaff || isCustomerEditingNew,
    workflow: isStaff
  };
}
