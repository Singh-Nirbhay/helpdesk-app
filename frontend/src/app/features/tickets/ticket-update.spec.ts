
import { describe, expect, it } from 'vitest';
import type {
  TicketDetailDto,
  UpdateTicketRequestDto
} from './models/ticket.models';
import { getTicketEditPermissions } from './ticket.permissions';
import { buildTicketUpdate } from './ticket-update';
import type { TicketEditValues } from './ticket-update';

const ticket: TicketDetailDto = {
  id: 1,
  ticketNumber: 'HD-0001',
  title: 'VPN issue',
  description: 'Cannot connect.',
  categoryId: 2,
  categoryName: 'Technical',
  priorityId: 3,
  priorityName: 'High',
  status: 'New',
  createdById: 'customer-id',
  createdByName: 'Demo Customer',
  assignedToId: null,
  assignedToName: null,
  createdAt: '2026-12-01T07:00:00Z',
  updatedAt: '2026-12-01T07:00:00Z',
  rowVersion: 'AAAAAAAAB9M='
};

const unchanged: TicketEditValues = {
  title: ticket.title,
  description: ticket.description,
  categoryId: ticket.categoryId,
  priorityId: ticket.priorityId,
  status: ticket.status,
  assignedToId: ticket.assignedToId
};

const changes: TicketEditValues = {
  title: '  Updated title  ',
  description: '  Updated description  ',
  categoryId: 1,
  priorityId: 2,
  status: 'Open',
  assignedToId: 'agent-id'
};

describe('buildTicketUpdate', () => {
  it('returns null for an unchanged form', () => {
    expect(
      buildTicketUpdate(
        ticket,
        unchanged,
        getTicketEditPermissions('Admin', 'New')
      )
    ).toBeNull();
  });

  it('includes only permitted changed content and classification for a customer', () => {
    expect(
      buildTicketUpdate(
        ticket,
        changes,
        getTicketEditPermissions('Customer', 'New')
      )
    ).toEqual({
      rowVersion: ticket.rowVersion,
      title: 'Updated title',
      description: 'Updated description',
      categoryId: 1,
      priorityId: 2
    });
  });

  it.each(['Agent', 'Manager'] as const)(
    'omits content fields for %s',
    role => {
      expect(
        buildTicketUpdate(
          ticket,
          changes,
          getTicketEditPermissions(role, 'New')
        )
      ).toEqual({
        rowVersion: ticket.rowVersion,
        categoryId: 1,
        priorityId: 2,
        status: 'Open',
        assignedToId: 'agent-id'
      });
    }
  );

  it('allows all six editable fields for admin, without server-owned fields', () => {
    expect(
      buildTicketUpdate(
        ticket,
        changes,
        getTicketEditPermissions('Admin', 'New')
      )
    ).toEqual({
      rowVersion: ticket.rowVersion,
      title: 'Updated title',
      description: 'Updated description',
      categoryId: 1,
      priorityId: 2,
      status: 'Open',
      assignedToId: 'agent-id'
    });
  });

  it('never builds an update for a read-only customer', () => {
    expect(
      buildTicketUpdate(
        { ...ticket, status: 'Open' },
        changes,
        getTicketEditPermissions('Customer', 'Open')
      )
    ).toBeNull();
  });

  it('does not send an unassignment or trimmed no-op text', () => {
    const assigned = {
      ...ticket,
      assignedToId: 'agent-id'
    };

    expect(
      buildTicketUpdate(
        assigned,
        { ...unchanged, title: '  VPN issue  ' },
        getTicketEditPermissions('Admin', 'New')
      )
    ).toBeNull();
  });
});


describe('buildTicketUpdate regression boundaries', () => {
  const adminPermissions = getTicketEditPermissions('Admin', 'New');

  const singleFieldChanges: {
    name: string;
    values: Partial<TicketEditValues>;
    expected: Omit<UpdateTicketRequestDto, 'rowVersion'>;
  }[] = [
      {
        name: 'title',
        values: { title: '  Updated title  ' },
        expected: { title: 'Updated title' }
      },
      {
        name: 'description',
        values: { description: '  Updated description  ' },
        expected: { description: 'Updated description' }
      },
      {
        name: 'categoryId',
        values: { categoryId: 1 },
        expected: { categoryId: 1 }
      },
      {
        name: 'priorityId',
        values: { priorityId: 2 },
        expected: { priorityId: 2 }
      },
      {
        name: 'status',
        values: { status: 'Open' },
        expected: { status: 'Open' }
      },
      {
        name: 'assignedToId',
        values: { assignedToId: 'agent-id' },
        expected: { assignedToId: 'agent-id' }
      }
    ];

  it.each(singleFieldChanges)(
    'includes only changed $name and rowVersion',
    ({ values, expected }) => {
      // Arrange
      const formValues = {
        ...unchanged,
        ...values
      };

      // Act
      const result = buildTicketUpdate(
        ticket,
        formValues,
        adminPermissions
      );

      // Assert
      expect(result).toStrictEqual({
        rowVersion: ticket.rowVersion,
        ...expected
      });
    }
  );

  it('returns null when a customer changes only workflow fields', () => {
    // Arrange
    const formValues: TicketEditValues = {
      ...unchanged,
      status: 'Open',
      assignedToId: 'agent-id'
    };

    const permissions = getTicketEditPermissions('Customer', 'New');

    // Act
    const result = buildTicketUpdate(ticket, formValues, permissions);

    // Assert
    expect(result).toBeNull();
  });

  it('returns null when an agent changes only content fields', () => {
    // Arrange
    const formValues: TicketEditValues = {
      ...unchanged,
      title: 'Unauthorized title',
      description: 'Unauthorized description'
    };

    const permissions = getTicketEditPermissions('Agent', 'New');

    // Act
    const result = buildTicketUpdate(ticket, formValues, permissions);

    // Assert
    expect(result).toBeNull();
  });

  it('returns null when text differs only by surrounding whitespace', () => {
    // Arrange
    const formValues: TicketEditValues = {
      ...unchanged,
      title: `  ${ticket.title}  `,
      description: `  ${ticket.description}  `
    };

    // Act
    const result = buildTicketUpdate(
      ticket,
      formValues,
      adminPermissions
    );

    // Assert
    expect(result).toBeNull();
  });

  it('omits null assignee while preserving a permitted title update', () => {
    // Arrange
    const assignedTicket: TicketDetailDto = {
      ...ticket,
      assignedToId: 'agent-id'
    };

    const formValues: TicketEditValues = {
      ...unchanged,
      title: 'Updated title',
      assignedToId: null
    };

    // Act
    const result = buildTicketUpdate(
      assignedTicket,
      formValues,
      adminPermissions
    );

    // Assert
    expect(result).toStrictEqual({
      rowVersion: assignedTicket.rowVersion,
      title: 'Updated title'
    });
  });

  it('omits an unchanged assignee while preserving a status update', () => {
    // Arrange
    const assignedTicket: TicketDetailDto = {
      ...ticket,
      assignedToId: 'agent-id'
    };

    const formValues: TicketEditValues = {
      ...unchanged,
      assignedToId: 'agent-id',
      status: 'Open'
    };

    // Act
    const result = buildTicketUpdate(
      assignedTicket,
      formValues,
      adminPermissions
    );

    // Assert
    expect(result).toStrictEqual({
      rowVersion: assignedTicket.rowVersion,
      status: 'Open'
    });
  });

  it('supports reassignment using the rowVersion of the loaded ticket', () => {
    // Arrange
    const loadedTicket: TicketDetailDto = {
      ...ticket,
      assignedToId: 'agent-id',
      rowVersion: 'AAAAAAAAB9Q='
    };

    const formValues: TicketEditValues = {
      ...unchanged,
      assignedToId: 'manager-id'
    };

    // Act
    const result = buildTicketUpdate(
      loadedTicket,
      formValues,
      adminPermissions
    );

    // Assert
    expect(result).toStrictEqual({
      rowVersion: loadedTicket.rowVersion,
      assignedToId: 'manager-id'
    });
  });

  it('returns null for an unauthenticated caller regardless of form changes', () => {
    // Arrange
    const permissions = getTicketEditPermissions(null, 'New');

    // Act
    const result = buildTicketUpdate(ticket, changes, permissions);

    // Assert
    expect(result).toBeNull();
  });
});

