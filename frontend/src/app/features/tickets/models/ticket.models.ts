
export const TICKET_STATUSES = [
  'New',
  'InProgress',
  'Resolved',
  'Closed',
  'Reopened'
] as const;

export type TicketStatus =
  typeof TICKET_STATUSES[number];

export type ClosureType =
  | 'CustomerVerified'
  | 'ClosedWithoutVerification';

export type TicketAuditEventType =
  | 'TicketCreated'
  | 'MetadataChanged'
  | 'StatusChanged'
  | 'AssignmentChanged';

export interface TicketListItemDto {
  id: number;
  ticketNumber: string;
  title: string;
  categoryName: string;
  priorityName: string;
  status: TicketStatus;
  createdByName: string;
  assignedToName: string | null;
  createdAt: string;
  updatedAt: string;
  closureType: ClosureType | null;
  handoverCount: number;
}

export interface TicketDetailDto extends TicketListItemDto {
  description: string;
  categoryId: number;
  priorityId: number;
  createdById: string;
  assignedToId: string | null;
  rowVersion: string;
}

export interface CreateTicketRequestDto {
  title: string;
  description: string;
  categoryId: number;
  priorityId: number;
}

export interface UpdateTicketRequestDto {
  title?: string;
  description?: string;
  categoryId?: number;
  priorityId?: number;
  status?: TicketStatus;
  rowVersion: string;
}

export interface HandoverTicketRequestDto {
  toUserId: string;
  reason: string;
  rowVersion: string;
}

export interface TicketHandoverDto {
  id: number;

  fromUserId: string | null;
  fromUserName: string | null;

  toUserId: string;
  toUserName: string;

  performedByUserId: string;
  performedByUserName: string;

  reason: string;
  occurredAt: string;

  ticket: TicketDetailDto;
}

export interface TicketAuditEventDto {
  id: number;
  ticketId: number;
  eventType: TicketAuditEventType;

  actorName: string | null;
  actorRole: string | null;

  fieldName: string | null;
  oldValue: string | null;
  newValue: string | null;
  note: string | null;

  isPublic: boolean;
  occurredAt: string;
}

export interface LookupItemDto {
  id: number;
  name: string;
}

export interface LookupsResponseDto {
  categories: LookupItemDto[];
  priorities: LookupItemDto[];
}

export interface AssigneeLookupItemDto {
  id: string;
  name: string;
}
