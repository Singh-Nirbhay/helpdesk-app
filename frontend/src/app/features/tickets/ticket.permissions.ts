
import type {
  AppRole,
  AuthenticatedSessionContext
} from '../../core/models/auth.models';
import {
  TICKET_STATUSES,
  type TicketDetailDto,
  type TicketStatus
} from './models/ticket.models';

export interface TicketEditPermissions {
  readonly content: boolean;
  readonly classification: boolean;
  readonly workflow: boolean;
}

function isValidIdentityId(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value === value.trim();
}

export function canViewTicket(
  session: AuthenticatedSessionContext | null,
  createdById: string
): boolean {
  if (
    !session ||
    !isValidIdentityId(session.userId) ||
    !isValidIdentityId(createdById)
  ) {
    return false;
  }

  switch (session.role) {
    case 'Customer':
      return session.userId === createdById;

    case 'Agent':
    case 'Manager':
    case 'Admin':
      return true;

    default:
      return false;
  }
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
  status: TicketStatus,
  isAssignedToCaller: boolean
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
      isAssignedToCaller &&
      canTransitionViaPatch(status, 'InProgress')
  };
}

export function getTicketEditPermissionsForSession(
  session: AuthenticatedSessionContext | null,
  ticket: Pick<TicketDetailDto, 'createdById' | 'assignedToId' | 'status'>
): TicketEditPermissions {
  if (
    !session ||
    !ticket ||
    !canViewTicket(session, ticket.createdById)
  ) {
    return {
      content: false,
      classification: false,
      workflow: false
    };
  }

  return getTicketEditPermissions(
    session.role,
    ticket.status,
    ticket.assignedToId === session.userId
  );
}

export function canHandoverTicket(
  session: AuthenticatedSessionContext | null,
  ticket: Pick<TicketDetailDto, 'createdById' | 'assignedToId' | 'status'>
): boolean {
  if (
    !session ||
    !ticket ||
    !canViewTicket(session, ticket.createdById)
  ) {
    return false;
  }

  const isKnownStatus = TICKET_STATUSES.includes(ticket.status);

  if (!isKnownStatus || ticket.status === 'Closed') {
    return false;
  }

  const hasValidAssignment =
    ticket.assignedToId === null ||
    isValidIdentityId(ticket.assignedToId);

  if (!hasValidAssignment) {
    return false;
  }

  switch (session.role) {
    case 'Agent':
      return ticket.assignedToId === session.userId;

    case 'Manager':
    case 'Admin':
      return true;

    default:
      return false;
  }
}
