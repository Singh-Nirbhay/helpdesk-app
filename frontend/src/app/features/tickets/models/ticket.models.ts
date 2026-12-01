export type TicketStatus =
  | 'New'
  | 'Open'
  | 'Pending'
  | 'Resolved'
  | 'Closed';

export const TICKET_STATUSES: readonly TicketStatus[] = [
  'New',
  'Open',
  'Pending',
  'Resolved',
  'Closed'
];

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
  assignedToId?: string;
  rowVersion: string;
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
