
import { describe, expect, it } from 'vitest';

import type { AppRole } from '../../core/models/auth.models';
import type { TicketStatus } from './models/ticket.models';

import {
  canCreateTicket,
  canTransitionViaPatch,
  getTicketEditPermissions
} from './ticket.permissions';

const knownRoles: readonly (AppRole | null)[] = [
  'Customer',
  'Agent',
  'Manager',
  'Admin',
  null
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

      const result = getTicketEditPermissions(role, status);

      expect(result).toEqual(expected);
    }
  );

  it.each(invalidRoles)(
    'denies all permissions for invalid runtime role %s',
    invalidRole => {
      for (const status of knownStatuses) {
        // @ts-expect-error: Deliberately testing invalid runtime role.
        expect(getTicketEditPermissions(invalidRole, status))
          .toEqual(deniedPermissions);
      }
    }
  );

  it.each(invalidStatuses)(
    'denies all permissions for invalid runtime status %s',
    invalidStatus => {
      for (const role of knownRoles) {
        // @ts-expect-error: Deliberately testing invalid runtime status.
        expect(getTicketEditPermissions(role, invalidStatus))
          .toEqual(deniedPermissions);
      }
    }
  );
});
