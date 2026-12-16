
import { describe, expect, it } from 'vitest';

import type {
  TicketDetailDto,
  TicketStatus,
  UpdateTicketRequestDto
} from './models/ticket.models';

import {
  getTicketEditPermissions,
  type TicketEditPermissions
} from './ticket.permissions';

import {
  buildTicketUpdate,
  type TicketEditValues
} from './ticket-update';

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
  closureType: null,
  handoverCount: 0,
  rowVersion: 'AAAAAAAAB9M='
};

const unchanged: TicketEditValues = {
  title: ticket.title,
  description: ticket.description,
  categoryId: ticket.categoryId,
  priorityId: ticket.priorityId,
  status: ticket.status
};

const metadataChanges: TicketEditValues = {
  ...unchanged,
  title: '  Updated title  ',
  description: '  Updated description  ',
  categoryId: 1,
  priorityId: 2
};

const changesWithWorkflow: TicketEditValues = {
  ...metadataChanges,
  status: 'InProgress'
};

const invalidStatuses: (string | null | undefined)[] = [
  'Open',
  'Pending',
  'Unknown',
  '',
  null,
  undefined
];

describe('buildTicketUpdate', () => {
  const adminPermissions =
    getTicketEditPermissions('Admin', 'New');

  describe('permitted updates', () => {
    it('includes permitted customer metadata changes', () => {
      const permissions =
        getTicketEditPermissions('Customer', 'New');

      expect(
        buildTicketUpdate(ticket, metadataChanges, permissions)
      ).toStrictEqual({
        kind: 'ready',
        payload: {
          rowVersion: ticket.rowVersion,
          title: 'Updated title',
          description: 'Updated description',
          categoryId: 1,
          priorityId: 2
        }
      });
    });

    it.each(['Agent', 'Manager'] as const)(
      'omits restricted content fields for %s',
      role => {
        const permissions =
          getTicketEditPermissions(role, 'New');

        expect(
          buildTicketUpdate(
            ticket,
            changesWithWorkflow,
            permissions
          )
        ).toStrictEqual({
          kind: 'ready',
          payload: {
            rowVersion: ticket.rowVersion,
            categoryId: 1,
            priorityId: 2,
            status: 'InProgress'
          }
        });
      }
    );

    it('includes all five supported update fields for Admin', () => {
      expect(
        buildTicketUpdate(
          ticket,
          changesWithWorkflow,
          adminPermissions
        )
      ).toStrictEqual({
        kind: 'ready',
        payload: {
          rowVersion: ticket.rowVersion,
          title: 'Updated title',
          description: 'Updated description',
          categoryId: 1,
          priorityId: 2,
          status: 'InProgress'
        }
      });
    });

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
        values: { status: 'InProgress' },
        expected: { status: 'InProgress' }
      }
    ];

    it.each(singleFieldChanges)(
      'includes only changed $name and RowVersion',
      ({ values, expected }) => {
        expect(
          buildTicketUpdate(
            ticket,
            { ...unchanged, ...values },
            adminPermissions
          )
        ).toStrictEqual({
          kind: 'ready',
          payload: {
            rowVersion: ticket.rowVersion,
            ...expected
          }
        });
      }
    );

    it.each(['Agent', 'Manager', 'Admin'] as const)(
      'allows %s to start work on a reopened ticket',
      role => {
        const original: TicketDetailDto = {
          ...ticket,
          status: 'Reopened'
        };

        const permissions =
          getTicketEditPermissions(role, 'Reopened');

        expect(
          buildTicketUpdate(
            original,
            { ...unchanged, status: 'InProgress' },
            permissions
          )
        ).toStrictEqual({
          kind: 'ready',
          payload: {
            rowVersion: original.rowVersion,
            status: 'InProgress'
          }
        });
      }
    );

    it('allows classification changes after work has started', () => {
      const original: TicketDetailDto = {
        ...ticket,
        status: 'InProgress'
      };

      const permissions =
        getTicketEditPermissions('Agent', 'InProgress');

      const values: TicketEditValues = {
        ...unchanged,
        status: 'InProgress',
        priorityId: 2
      };

      expect(
        buildTicketUpdate(original, values, permissions)
      ).toStrictEqual({
        kind: 'ready',
        payload: {
          rowVersion: original.rowVersion,
          priorityId: 2
        }
      });
    });
  });

  describe('unchanged submissions', () => {
    const editableStatuses: TicketStatus[] = [
      'New',
      'InProgress',
      'Resolved',
      'Reopened'
    ];

    it.each(editableStatuses)(
      'returns unchanged when no fields differ in %s',
      status => {
        const original: TicketDetailDto = {
          ...ticket,
          status
        };

        const permissions =
          getTicketEditPermissions('Admin', status);

        expect(
          buildTicketUpdate(
            original,
            { ...unchanged, status },
            permissions
          )
        ).toStrictEqual({
          kind: 'unchanged'
        });
      }
    );

    it('ignores surrounding whitespace in unchanged content', () => {
      const values: TicketEditValues = {
        ...unchanged,
        title: `  ${ticket.title}  `,
        description: `  ${ticket.description}  `
      };

      expect(
        buildTicketUpdate(ticket, values, adminPermissions)
      ).toStrictEqual({
        kind: 'unchanged'
      });
    });

    it.each(['Agent', 'Manager'] as const)(
      'ignores restricted content-only changes for %s',
      role => {
        const permissions =
          getTicketEditPermissions(role, 'New');

        const values: TicketEditValues = {
          ...unchanged,
          title: 'Unauthorized title',
          description: 'Unauthorized description'
        };

        expect(
          buildTicketUpdate(ticket, values, permissions)
        ).toStrictEqual({
          kind: 'unchanged'
        });
      }
    );
  });

  describe('rejected submissions', () => {
    it('rejects updates from a read-only customer', () => {
      const original: TicketDetailDto = {
        ...ticket,
        status: 'InProgress'
      };

      const permissions =
        getTicketEditPermissions('Customer', 'InProgress');

      const values: TicketEditValues = {
        ...metadataChanges,
        status: 'InProgress'
      };

      expect(
        buildTicketUpdate(original, values, permissions)
      ).toStrictEqual({
        kind: 'rejected',
        reason: 'ticket-not-editable'
      });
    });

    it('rejects updates from an unauthenticated caller', () => {
      const permissions =
        getTicketEditPermissions(null, 'New');

      expect(
        buildTicketUpdate(
          ticket,
          changesWithWorkflow,
          permissions
        )
      ).toStrictEqual({
        kind: 'rejected',
        reason: 'ticket-not-editable'
      });
    });

    it('rejects updates when no edit permission is granted', () => {
      const permissions: TicketEditPermissions = {
        content: false,
        classification: false,
        workflow: false
      };

      expect(
        buildTicketUpdate(ticket, metadataChanges, permissions)
      ).toStrictEqual({
        kind: 'rejected',
        reason: 'ticket-not-editable'
      });
    });

    it('rejects customer status changes', () => {
      const permissions =
        getTicketEditPermissions('Customer', 'New');

      const values: TicketEditValues = {
        ...unchanged,
        status: 'InProgress'
      };

      expect(
        buildTicketUpdate(ticket, values, permissions)
      ).toStrictEqual({
        kind: 'rejected',
        reason: 'status-change-not-permitted'
      });
    });

    it('rejects the entire submission when a customer also changes status', () => {
      const permissions =
        getTicketEditPermissions('Customer', 'New');

      expect(
        buildTicketUpdate(
          ticket,
          changesWithWorkflow,
          permissions
        )
      ).toStrictEqual({
        kind: 'rejected',
        reason: 'status-change-not-permitted'
      });
    });

    it('rejects staff status changes when workflow permission is absent', () => {
      const original: TicketDetailDto = {
        ...ticket,
        status: 'InProgress'
      };

      const permissions =
        getTicketEditPermissions('Agent', 'InProgress');

      const values: TicketEditValues = {
        ...unchanged,
        priorityId: 2,
        status: 'Resolved'
      };

      expect(
        buildTicketUpdate(original, values, permissions)
      ).toStrictEqual({
        kind: 'rejected',
        reason: 'status-change-not-permitted'
      });
    });

    const invalidTransitions: [
      currentStatus: TicketStatus,
      targetStatus: TicketStatus
    ][] = [
      ['New', 'Resolved'],
      ['New', 'Closed'],
      ['New', 'Reopened'],
      ['Reopened', 'New'],
      ['Reopened', 'Resolved'],
      ['Reopened', 'Closed']
    ];

    it.each(invalidTransitions)(
      'rejects invalid transition from %s to %s',
      (currentStatus, targetStatus) => {
        const original: TicketDetailDto = {
          ...ticket,
          status: currentStatus
        };

        const permissions =
          getTicketEditPermissions('Admin', currentStatus);

        const values: TicketEditValues = {
          ...metadataChanges,
          status: targetStatus
        };

        expect(
          buildTicketUpdate(original, values, permissions)
        ).toStrictEqual({
          kind: 'rejected',
          reason: 'invalid-status-transition'
        });
      }
    );

    // Exercise the builder's own defensive checks independently
    // of the permission calculator.
    const allPermissions: TicketEditPermissions = {
      content: true,
      classification: true,
      workflow: true
    };

    it('rejects closed tickets even with all edit permissions', () => {
      const original: TicketDetailDto = {
        ...ticket,
        status: 'Closed'
      };

      expect(
        buildTicketUpdate(
          original,
          { ...metadataChanges, status: 'Closed' },
          allPermissions
        )
      ).toStrictEqual({
        kind: 'rejected',
        reason: 'ticket-not-editable'
      });
    });

    it.each(invalidStatuses)(
      'rejects an invalid original runtime status: %s',
      invalidStatus => {
        const original: TicketDetailDto = {
          ...ticket,
          // @ts-expect-error: Deliberately testing invalid runtime status.
          status: invalidStatus
        };

        expect(
          buildTicketUpdate(
            original,
            metadataChanges,
            allPermissions
          )
        ).toStrictEqual({
          kind: 'rejected',
          reason: 'ticket-not-editable'
        });
      }
    );

    it.each(invalidStatuses)(
      'rejects an invalid requested runtime status: %s',
      invalidStatus => {
        const values: TicketEditValues = {
          ...metadataChanges,
          // @ts-expect-error: Deliberately testing invalid runtime status.
          status: invalidStatus
        };

        expect(
          buildTicketUpdate(ticket, values, adminPermissions)
        ).toStrictEqual({
          kind: 'rejected',
          reason: 'invalid-status-transition'
        });
      }
    );
  });

  describe('payload integrity', () => {
    it.each([
      {
        currentOwner: null,
        attemptedOwner: 'agent-id'
      },
      {
        currentOwner: 'agent-id',
        attemptedOwner: 'manager-id'
      },
      {
        currentOwner: 'agent-id',
        attemptedOwner: null
      }
    ])(
      'never builds an ownership-only PATCH: $currentOwner to $attemptedOwner',
      ({ currentOwner, attemptedOwner }) => {
        const original: TicketDetailDto = {
          ...ticket,
          assignedToId: currentOwner
        };

        const values = {
          ...unchanged,
          assignedToId: attemptedOwner
        };

        expect(
          buildTicketUpdate(original, values, adminPermissions)
        ).toStrictEqual({
          kind: 'unchanged'
        });
      }
    );

    it('ignores unassignment and trimmed no-op content', () => {
      const original: TicketDetailDto = {
        ...ticket,
        assignedToId: 'agent-id'
      };

      const values = {
        ...unchanged,
        title: `  ${ticket.title}  `,
        assignedToId: null
      };

      expect(
        buildTicketUpdate(original, values, adminPermissions)
      ).toStrictEqual({
        kind: 'unchanged'
      });
    });

    it('excludes unassignment while preserving a permitted title update', () => {
      const original: TicketDetailDto = {
        ...ticket,
        assignedToId: 'agent-id'
      };

      const values = {
        ...unchanged,
        title: 'Updated title',
        assignedToId: null
      };

      expect(
        buildTicketUpdate(original, values, adminPermissions)
      ).toStrictEqual({
        kind: 'ready',
        payload: {
          rowVersion: original.rowVersion,
          title: 'Updated title'
        }
      });
    });

    it('excludes unchanged ownership while preserving a valid status update', () => {
      const original: TicketDetailDto = {
        ...ticket,
        assignedToId: 'agent-id'
      };

      const values = {
        ...unchanged,
        status: 'InProgress' as const,
        assignedToId: 'agent-id'
      };

      expect(
        buildTicketUpdate(original, values, adminPermissions)
      ).toStrictEqual({
        kind: 'ready',
        payload: {
          rowVersion: original.rowVersion,
          status: 'InProgress'
        }
      });
    });

    it('excludes unexpected ownership and server-controlled properties', () => {
      const values = {
        ...unchanged,
        title: 'Updated title',
        assignedToId: 'agent-id',
        createdById: 'another-customer',
        ticketNumber: 'FORGED-0001',
        rowVersion: 'untrusted-version',
        closureType: 'CustomerVerified',
        handoverCount: 99
      };

      expect(
        buildTicketUpdate(ticket, values, adminPermissions)
      ).toStrictEqual({
        kind: 'ready',
        payload: {
          rowVersion: ticket.rowVersion,
          title: 'Updated title'
        }
      });
    });

    it('uses the RowVersion of the supplied ticket snapshot', () => {
      const loadedTicket: TicketDetailDto = {
        ...ticket,
        assignedToId: 'agent-id',
        rowVersion: 'AAAAAAAAB9Q='
      };

      expect(
        buildTicketUpdate(
          loadedTicket,
          { ...unchanged, priorityId: 2 },
          adminPermissions
        )
      ).toStrictEqual({
        kind: 'ready',
        payload: {
          rowVersion: loadedTicket.rowVersion,
          priorityId: 2
        }
      });
    });
  });
});
