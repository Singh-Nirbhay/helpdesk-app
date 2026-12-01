import { describe, expect, it } from 'vitest';
import type { AppRole } from '../../core/models/auth.models';
import type { TicketDetailDto, TicketStatus } from './models/ticket.models';
import { getTicketEditPermissions } from './ticket.permissions';
import { buildTicketUpdate } from './ticket-update';
import type { TicketEditValues } from './ticket-update';

const ticket: TicketDetailDto = {
  id: 1, ticketNumber: 'HD-0001', title: 'VPN issue', description: 'Cannot connect.',
  categoryId: 2, categoryName: 'Technical', priorityId: 3, priorityName: 'High',
  status: 'New', createdById: 'customer-id', createdByName: 'Demo Customer',
  assignedToId: null, assignedToName: null,
  createdAt: '2026-12-01T07:00:00Z', updatedAt: '2026-12-01T07:00:00Z',
  rowVersion: 'AAAAAAAAB9M='
};

const unchanged: TicketEditValues = {
  title: ticket.title, description: ticket.description,
  categoryId: ticket.categoryId, priorityId: ticket.priorityId,
  status: ticket.status, assignedToId: ticket.assignedToId
};
const changes: TicketEditValues = {
  title: '  Updated title  ', description: '  Updated description  ',
  categoryId: 1, priorityId: 2, status: 'Open', assignedToId: 'agent-id'
};

describe('Ticket edit permissions', () => {
  const cases: [AppRole | null, TicketStatus, boolean, boolean, boolean][] = [
    ['Customer', 'New', true, true, false],
    ['Customer', 'Open', false, false, false],
    ['Customer', 'Pending', false, false, false],
    ['Customer', 'Resolved', false, false, false],
    ['Customer', 'Closed', false, false, false],
    ['Agent', 'New', false, true, true],
    ['Manager', 'Closed', false, true, true],
    ['Admin', 'Closed', true, true, true],
    [null, 'New', false, false, false]
  ];

  it.each(cases)('returns the edit matrix for %s / %s', (role, status, content, classification, workflow) => {
    expect(getTicketEditPermissions(role, status)).toEqual({ content, classification, workflow });
  });
});

describe('buildTicketUpdate', () => {
  it('returns null for an unchanged form', () => {
    expect(buildTicketUpdate(ticket, unchanged, getTicketEditPermissions('Admin', 'New'))).toBeNull();
  });

  it('includes only permitted changed content and classification for a customer', () => {
    expect(buildTicketUpdate(ticket, changes, getTicketEditPermissions('Customer', 'New'))).toEqual({
      rowVersion: ticket.rowVersion, title: 'Updated title', description: 'Updated description', categoryId: 1, priorityId: 2
    });
  });

  it.each(['Agent', 'Manager'] as const)('omits content fields for %s', role => {
    expect(buildTicketUpdate(ticket, changes, getTicketEditPermissions(role, 'New'))).toEqual({
      rowVersion: ticket.rowVersion, categoryId: 1, priorityId: 2, status: 'Open', assignedToId: 'agent-id'
    });
  });

  it('allows all six editable fields for admin, without server-owned fields', () => {
    expect(buildTicketUpdate(ticket, changes, getTicketEditPermissions('Admin', 'New'))).toEqual({
      rowVersion: ticket.rowVersion, title: 'Updated title', description: 'Updated description',
      categoryId: 1, priorityId: 2, status: 'Open', assignedToId: 'agent-id'
    });
  });

  it('never builds an update for a read-only customer', () => {
    expect(buildTicketUpdate({ ...ticket, status: 'Open' }, changes,
      getTicketEditPermissions('Customer', 'Open'))).toBeNull();
  });

  it('does not send an unassignment or trimmed no-op text', () => {
    const assigned = { ...ticket, assignedToId: 'agent-id' };
    expect(buildTicketUpdate(assigned, { ...unchanged, title: '  VPN issue  ' },
      getTicketEditPermissions('Admin', 'New'))).toBeNull();
  });
});
