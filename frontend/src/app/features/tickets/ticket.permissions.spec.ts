
import { describe, expect, it } from 'vitest';

import type { AppRole } from '../../core/models/auth.models';
import type { TicketStatus } from './models/ticket.models';

import {
  canCreateTicket,
  canHandoverTicket,
  canTransitionViaPatch,
  canViewTicket,
  getTicketEditPermissions,
  getTicketEditPermissionsForSession,
  type TicketEditPermissions
} from './ticket.permissions';

const authenticatedRoles: readonly AppRole[] = [
  'Customer',
  'Agent',
  'Manager',
  'Admin'
];

const knownRoles: readonly (AppRole | null)[] = [
  ...authenticatedRoles,
  null
];

const invalidIdentityIds = [
  undefined,
  null,
  42,
  '',
  '   ',
  ' viewer-1 '
];

const knownStatuses: readonly TicketStatus[] = [
  'New',
  'InProgress',
  'Resolved',
  'Closed',
  'Reopened'
];

const invalidRoles: (string | undefined)[] = [
  'Supervisor',
  '',
  undefined
];

const invalidStatuses: (string | null | undefined)[] = [
  'Open',
  'Pending',
  'Unknown',
  '',
  null,
  undefined
];

const deniedPermissions = {
  content: false,
  classification: false,
  workflow: false
};

describe('canCreateTicket', () => {
  const cases: [
    role: AppRole | null,
    expected: boolean
  ][] = [
    ['Customer', true],
    ['Agent', false],
    ['Manager', false],
    ['Admin', true],
    [null, false]
  ];

  it.each(cases)(
    'returns creation permission for %s as %s',
    (role, expected) => {
      expect(canCreateTicket(role)).toBe(expected);
    }
  );

  it.each(invalidRoles)(
    'denies creation for invalid runtime role %s',
    role => {
      // @ts-expect-error: Deliberately testing invalid runtime input.
      expect(canCreateTicket(role)).toBe(false);
    }
  );
});

describe('canTransitionViaPatch', () => {
  const cases: [
    currentStatus: TicketStatus,
    targetStatus: TicketStatus,
    expected: boolean
  ][] = [
    // New
    ['New', 'New', false],
    ['New', 'InProgress', true],
    ['New', 'Resolved', false],
    ['New', 'Closed', false],
    ['New', 'Reopened', false],

    // InProgress
    ['InProgress', 'New', false],
    ['InProgress', 'InProgress', false],
    ['InProgress', 'Resolved', false],
    ['InProgress', 'Closed', false],
    ['InProgress', 'Reopened', false],

    // Resolved
    ['Resolved', 'New', false],
    ['Resolved', 'InProgress', false],
    ['Resolved', 'Resolved', false],
    ['Resolved', 'Closed', false],
    ['Resolved', 'Reopened', false],

    // Closed
    ['Closed', 'New', false],
    ['Closed', 'InProgress', false],
    ['Closed', 'Resolved', false],
    ['Closed', 'Closed', false],
    ['Closed', 'Reopened', false],

    // Reopened
    ['Reopened', 'New', false],
    ['Reopened', 'InProgress', true],
    ['Reopened', 'Resolved', false],
    ['Reopened', 'Closed', false],
    ['Reopened', 'Reopened', false]
  ];

  it.each(cases)(
    'allows transition from %s to %s: %s',
    (currentStatus, targetStatus, expected) => {
      const result = canTransitionViaPatch(
        currentStatus,
        targetStatus
      );

      expect(result).toBe(expected);
    }
  );

  it.each(invalidStatuses)(
    'rejects invalid runtime status %s as source or target',
    invalidStatus => {
      for (const status of knownStatuses) {
        // @ts-expect-error: Deliberately testing invalid source status.
        expect(canTransitionViaPatch(invalidStatus, status))
          .toBe(false);

        // @ts-expect-error: Deliberately testing invalid target status.
        expect(canTransitionViaPatch(status, invalidStatus))
          .toBe(false);
      }
    }
  );
});

describe('getTicketEditPermissions', () => {
  const cases: [
    role: AppRole | null,
    status: TicketStatus,
    content: boolean,
    classification: boolean,
    workflow: boolean
  ][] = [
    // Customer
    ['Customer', 'New', true, true, false],
    ['Customer', 'InProgress', false, false, false],
    ['Customer', 'Resolved', false, false, false],
    ['Customer', 'Closed', false, false, false],
    ['Customer', 'Reopened', false, false, false],

    // Agent
    ['Agent', 'New', false, true, true],
    ['Agent', 'InProgress', false, true, false],
    ['Agent', 'Resolved', false, true, false],
    ['Agent', 'Closed', false, false, false],
    ['Agent', 'Reopened', false, true, true],

    // Manager
    ['Manager', 'New', false, true, true],
    ['Manager', 'InProgress', false, true, false],
    ['Manager', 'Resolved', false, true, false],
    ['Manager', 'Closed', false, false, false],
    ['Manager', 'Reopened', false, true, true],

    // Admin
    ['Admin', 'New', true, true, true],
    ['Admin', 'InProgress', true, true, false],
    ['Admin', 'Resolved', true, true, false],
    ['Admin', 'Closed', false, false, false],
    ['Admin', 'Reopened', true, true, true],

    // Unauthenticated caller
    [null, 'New', false, false, false],
    [null, 'InProgress', false, false, false],
    [null, 'Resolved', false, false, false],
    [null, 'Closed', false, false, false],
    [null, 'Reopened', false, false, false]
  ];

  it.each(cases)(
    'returns the correct edit permissions for %s / %s',
    (role, status, content, classification, workflow) => {
      const expected = {
        content,
        classification,
        workflow
      };

      const result = getTicketEditPermissions(role, status, true);

      expect(result).toEqual(expected);
    }
  );

  it.each(invalidRoles)(
    'denies all permissions for invalid runtime role %s',
    invalidRole => {
      for (const status of knownStatuses) {
        // @ts-expect-error: Deliberately testing invalid runtime role.
        expect(getTicketEditPermissions(invalidRole, status, true))
          .toEqual(deniedPermissions);
      }
    }
  );

  it.each(invalidStatuses)(
    'denies all permissions for invalid runtime status %s',
    invalidStatus => {
      for (const role of knownRoles) {
        // @ts-expect-error: Deliberately testing invalid runtime status.
        expect(getTicketEditPermissions(role, invalidStatus, true))
          .toEqual(deniedPermissions);
      }
    }
  );
});

describe('canViewTicket', () => {
  const viewerId = 'viewer-1';
  const otherUserId = 'other-1';

  const cases: [
    role: AppRole,
    createdById: string,
    expected: boolean
  ][] = [
    ['Customer', viewerId, true],
    ['Customer', otherUserId, false],
    ['Customer', 'Viewer-1', false],

    ['Agent', viewerId, true],
    ['Agent', otherUserId, true],

    ['Manager', viewerId, true],
    ['Manager', otherUserId, true],

    ['Admin', viewerId, true],
    ['Admin', otherUserId, true]
  ];

  it.each(cases)(
    'returns visibility for %s and creator %s as %s',
    (role, createdById, expected) => {
      const session = {
        userId: viewerId,
        role
      };

      expect(canViewTicket(session, createdById))
        .toBe(expected);
    }
  );

  it('denies visibility when no session exists', () => {
    expect(canViewTicket(null, viewerId)).toBe(false);

    // @ts-expect-error: Deliberately testing missing runtime session.
    expect(canViewTicket(undefined, viewerId)).toBe(false);
  });

  it.each(invalidRoles)(
    'denies visibility for invalid runtime role %s',
    role => {
      const session = {
        userId: viewerId,
        role
      };

      // @ts-expect-error: Deliberately testing invalid runtime role.
      expect(canViewTicket(session, viewerId)).toBe(false);
    }
  );

  it.each(invalidIdentityIds)(
    'denies visibility for invalid caller identity %s',
    userId => {
      for (const role of authenticatedRoles) {
        const session = {
          userId,
          role
        };

        // @ts-expect-error: Deliberately testing invalid caller identity.
        expect(canViewTicket(session, viewerId)).toBe(false);
      }
    }
  );

  it.each(invalidIdentityIds)(
    'denies visibility for invalid creator identity %s',
    createdById => {
      for (const role of authenticatedRoles) {
        const session = {
          userId: viewerId,
          role
        };

        // @ts-expect-error: Deliberately testing invalid creator identity.
        expect(canViewTicket(session, createdById)).toBe(false);
      }
    }
  );
});

describe('getTicketEditPermissionsForSession', () => {
  const viewerId = 'viewer-1';
  const otherUserId = 'other-1';

  const newTicket = {
    createdById: viewerId,
    assignedToId: viewerId,
    status: 'New'
  } as const;

  const contentAndClassification: TicketEditPermissions = {
    content: true,
    classification: true,
    workflow: false
  };

  const classificationOnly: TicketEditPermissions = {
    content: false,
    classification: true,
    workflow: false
  };

  const classificationAndWorkflow: TicketEditPermissions = {
    content: false,
    classification: true,
    workflow: true
  };

  const allPermissions: TicketEditPermissions = {
    content: true,
    classification: true,
    workflow: true
  };

  const cases: [
    role: AppRole,
    status: TicketStatus,
    ownTicket: TicketEditPermissions,
    otherTicket: TicketEditPermissions
  ][] = [
    // Customer
    ['Customer', 'New', contentAndClassification, deniedPermissions],
    ['Customer', 'InProgress', deniedPermissions, deniedPermissions],
    ['Customer', 'Resolved', deniedPermissions, deniedPermissions],
    ['Customer', 'Closed', deniedPermissions, deniedPermissions],
    ['Customer', 'Reopened', deniedPermissions, deniedPermissions],

    // Agent
    ['Agent', 'New', classificationAndWorkflow, classificationAndWorkflow],
    ['Agent', 'InProgress', classificationOnly, classificationOnly],
    ['Agent', 'Resolved', classificationOnly, classificationOnly],
    ['Agent', 'Closed', deniedPermissions, deniedPermissions],
    ['Agent', 'Reopened', classificationAndWorkflow, classificationAndWorkflow],

    // Manager
    ['Manager', 'New', classificationAndWorkflow, classificationAndWorkflow],
    ['Manager', 'InProgress', classificationOnly, classificationOnly],
    ['Manager', 'Resolved', classificationOnly, classificationOnly],
    ['Manager', 'Closed', deniedPermissions, deniedPermissions],
    ['Manager', 'Reopened', classificationAndWorkflow, classificationAndWorkflow],

    // Admin
    ['Admin', 'New', allPermissions, allPermissions],
    ['Admin', 'InProgress', contentAndClassification, contentAndClassification],
    ['Admin', 'Resolved', contentAndClassification, contentAndClassification],
    ['Admin', 'Closed', deniedPermissions, deniedPermissions],
    ['Admin', 'Reopened', allPermissions, allPermissions]
  ];

  it.each(cases)(
    'returns ownership-aware edit permissions for %s / %s',
    (role, status, ownTicket, otherTicket) => {
      const session = {
        userId: viewerId,
        role
      };

      const ownedTicket = {
        createdById: viewerId,
        assignedToId: viewerId,
        status
      };

      const anotherUsersTicket = {
        createdById: otherUserId,
        assignedToId: viewerId,
        status
      };

      expect(
        getTicketEditPermissionsForSession(session, ownedTicket)
      ).toEqual(ownTicket);

      expect(
        getTicketEditPermissionsForSession(session, anotherUsersTicket)
      ).toEqual(otherTicket);
    }
  );

  it.each(['Agent', 'Manager', 'Admin'] as const)(
    'requires assignment to %s before starting New or Reopened work',
    role => {
      const session = { userId: viewerId, role };

      for (const status of ['New', 'Reopened'] as const) {
        const ticket = { createdById: otherUserId, status };

        for (const assignedToId of [null, otherUserId]) {
          const permissions = getTicketEditPermissionsForSession(
            session, { ...ticket, assignedToId });
          expect(permissions.workflow).toBe(false);
          expect(permissions.classification).toBe(true);
        }

        expect(getTicketEditPermissionsForSession(
          session, { ...ticket, assignedToId: viewerId }).workflow).toBe(true);
      }
    }
  );

  it('denies all edits when no session exists', () => {
    expect(
      getTicketEditPermissionsForSession(null, newTicket)
    ).toEqual(deniedPermissions);

    // @ts-expect-error: Deliberately testing missing runtime session.
    expect(getTicketEditPermissionsForSession(undefined, newTicket))
      .toEqual(deniedPermissions);
  });

  it('denies all edits when no ticket snapshot exists', () => {
    for (const role of authenticatedRoles) {
      const session = {
        userId: viewerId,
        role
      };

      // @ts-expect-error: Deliberately testing missing runtime ticket.
      expect(getTicketEditPermissionsForSession(session, null))
        .toEqual(deniedPermissions);

      // @ts-expect-error: Deliberately testing missing runtime ticket.
      expect(getTicketEditPermissionsForSession(session, undefined))
        .toEqual(deniedPermissions);
    }
  });

  it.each(invalidRoles)(
    'denies all edits for invalid runtime role %s',
    role => {
      const session = {
        userId: viewerId,
        role
      };

      // @ts-expect-error: Deliberately testing invalid runtime role.
      expect(getTicketEditPermissionsForSession(session, newTicket))
        .toEqual(deniedPermissions);
    }
  );

  it.each(invalidIdentityIds)(
    'denies all edits for invalid caller identity %s',
    userId => {
      for (const role of authenticatedRoles) {
        const session = {
          userId,
          role
        };

        // @ts-expect-error: Deliberately testing invalid caller identity.
        expect(getTicketEditPermissionsForSession(session, newTicket))
          .toEqual(deniedPermissions);
      }
    }
  );

  it.each(invalidIdentityIds)(
    'denies all edits for invalid creator identity %s',
    createdById => {
      for (const role of authenticatedRoles) {
        const session = {
          userId: viewerId,
          role
        };

        const ticket = {
          ...newTicket,
          createdById
        };

        // @ts-expect-error: Deliberately testing invalid creator identity.
        expect(getTicketEditPermissionsForSession(session, ticket))
          .toEqual(deniedPermissions);
      }
    }
  );

  it.each(invalidStatuses)(
    'denies all edits for invalid runtime status %s',
    status => {
      for (const role of authenticatedRoles) {
        const session = {
          userId: viewerId,
          role
        };

        const ticket = {
          ...newTicket,
          status
        };

        // @ts-expect-error: Deliberately testing invalid runtime status.
        expect(getTicketEditPermissionsForSession(session, ticket))
          .toEqual(deniedPermissions);
      }
    }
  );
});

describe('canHandoverTicket', () => {
  const viewerId = 'viewer-1';
  const otherUserId = 'other-1';

  const assignedNewTicket = {
    createdById: otherUserId,
    assignedToId: viewerId,
    status: 'New'
  } as const;

  const invalidAssignmentIds = invalidIdentityIds.filter(
    id => id !== null
  );

  const cases: [
    role: AppRole,
    status: TicketStatus,
    assignedToCaller: boolean,
    assignedToAnother: boolean,
    unassigned: boolean
  ][] = [
    // Customer
    ['Customer', 'New', false, false, false],
    ['Customer', 'InProgress', false, false, false],
    ['Customer', 'Resolved', false, false, false],
    ['Customer', 'Closed', false, false, false],
    ['Customer', 'Reopened', false, false, false],

    // Agent
    ['Agent', 'New', true, false, false],
    ['Agent', 'InProgress', true, false, false],
    ['Agent', 'Resolved', true, false, false],
    ['Agent', 'Closed', false, false, false],
    ['Agent', 'Reopened', true, false, false],

    // Manager
    ['Manager', 'New', true, true, true],
    ['Manager', 'InProgress', true, true, true],
    ['Manager', 'Resolved', true, true, true],
    ['Manager', 'Closed', false, false, false],
    ['Manager', 'Reopened', true, true, true],

    // Admin
    ['Admin', 'New', true, true, true],
    ['Admin', 'InProgress', true, true, true],
    ['Admin', 'Resolved', true, true, true],
    ['Admin', 'Closed', false, false, false],
    ['Admin', 'Reopened', true, true, true]
  ];

  it.each(cases)(
    'returns handover permissions for %s / %s',
    (role, status, assignedToCaller, assignedToAnother, unassigned) => {
      const session = {
        userId: viewerId,
        role
      };

      for (const createdById of [viewerId, otherUserId]) {
        const ticket = { createdById, status };

        expect(canHandoverTicket(session, {
          ...ticket,
          assignedToId: viewerId
        })).toBe(assignedToCaller);

        expect(canHandoverTicket(session, {
          ...ticket,
          assignedToId: otherUserId
        })).toBe(assignedToAnother);

        expect(canHandoverTicket(session, {
          ...ticket,
          assignedToId: null
        })).toBe(unassigned);
      }
    }
  );

  it('requires an exact assignment identity match for an agent', () => {
    const session = {
      userId: viewerId,
      role: 'Agent'
    } as const;

    const ticket = {
      ...assignedNewTicket,
      assignedToId: 'Viewer-1'
    };

    expect(canHandoverTicket(session, ticket)).toBe(false);
  });

  it('denies handover when no session exists', () => {
    expect(canHandoverTicket(null, assignedNewTicket)).toBe(false);

    // @ts-expect-error: Deliberately testing missing runtime session.
    expect(canHandoverTicket(undefined, assignedNewTicket)).toBe(false);
  });

  it('denies handover when no ticket snapshot exists', () => {
    for (const role of authenticatedRoles) {
      const session = {
        userId: viewerId,
        role
      };

      // @ts-expect-error: Deliberately testing missing runtime ticket.
      expect(canHandoverTicket(session, null)).toBe(false);

      // @ts-expect-error: Deliberately testing missing runtime ticket.
      expect(canHandoverTicket(session, undefined)).toBe(false);
    }
  });

  it.each(invalidRoles)(
    'denies handover for invalid runtime role %s',
    role => {
      const session = { userId: viewerId, role };

      // @ts-expect-error: Deliberately testing invalid runtime role.
      expect(canHandoverTicket(session, assignedNewTicket)).toBe(false);
    }
  );

  it.each(invalidIdentityIds)(
    'denies handover for invalid caller identity %s',
    userId => {
      for (const role of authenticatedRoles) {
        const session = { userId, role };

        // @ts-expect-error: Deliberately testing invalid caller identity.
        expect(canHandoverTicket(session, assignedNewTicket)).toBe(false);
      }
    }
  );

  it.each(invalidIdentityIds)(
    'denies handover for invalid creator identity %s',
    createdById => {
      for (const role of authenticatedRoles) {
        const session = { userId: viewerId, role };
        const ticket = { ...assignedNewTicket, createdById };

        // @ts-expect-error: Deliberately testing invalid creator identity.
        expect(canHandoverTicket(session, ticket)).toBe(false);
      }
    }
  );

  it.each(invalidAssignmentIds)(
    'denies handover for malformed assignment identity %s',
    assignedToId => {
      for (const role of authenticatedRoles) {
        const session = { userId: viewerId, role };
        const ticket = { ...assignedNewTicket, assignedToId };

        // @ts-expect-error: Deliberately testing invalid assignment identity.
        expect(canHandoverTicket(session, ticket)).toBe(false);
      }
    }
  );

  it.each(invalidStatuses)(
    'denies handover for invalid runtime status %s',
    status => {
      for (const role of authenticatedRoles) {
        const session = { userId: viewerId, role };
        const ticket = { ...assignedNewTicket, status };

        // @ts-expect-error: Deliberately testing invalid runtime status.
        expect(canHandoverTicket(session, ticket)).toBe(false);
      }
    }
  );
});
