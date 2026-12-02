
import { describe, expect, it } from 'vitest';
import type { AppRole } from '../../core/models/auth.models';
import type { TicketStatus } from './models/ticket.models';

import {
  canCreateTicket,
  getTicketEditPermissions
} from './ticket.permissions';

describe('canCreateTicket', () => {
  const cases: [AppRole | null, boolean][] = [
    ['Customer', true],
    ['Agent', false],
    ['Manager', false],
    ['Admin', true],
    [null, false]
  ];

  it.each(cases)(
    'returns creation permission for %s as %s',
    (role, expected) => {
      // Act
      const result = canCreateTicket(role);

      // Assert
      expect(result).toBe(expected);
    }
  );
});

describe('getTicketEditPermissions', () => {
  const cases: [
    AppRole | null,
    TicketStatus,
    boolean,
    boolean,
    boolean
  ][] = [
      // Customer
      ['Customer', 'New', true, true, false],
      ['Customer', 'Open', false, false, false],
      ['Customer', 'Pending', false, false, false],
      ['Customer', 'Resolved', false, false, false],
      ['Customer', 'Closed', false, false, false],

      // Agent
      ['Agent', 'New', false, true, true],
      ['Agent', 'Open', false, true, true],
      ['Agent', 'Pending', false, true, true],
      ['Agent', 'Resolved', false, true, true],
      ['Agent', 'Closed', false, true, true],

      // Manager
      ['Manager', 'New', false, true, true],
      ['Manager', 'Open', false, true, true],
      ['Manager', 'Pending', false, true, true],
      ['Manager', 'Resolved', false, true, true],
      ['Manager', 'Closed', false, true, true],

      // Admin
      ['Admin', 'New', true, true, true],
      ['Admin', 'Open', true, true, true],
      ['Admin', 'Pending', true, true, true],
      ['Admin', 'Resolved', true, true, true],
      ['Admin', 'Closed', true, true, true],

      // Unauthenticated caller
      [null, 'New', false, false, false],
      [null, 'Open', false, false, false],
      [null, 'Pending', false, false, false],
      [null, 'Resolved', false, false, false],
      [null, 'Closed', false, false, false]
    ];

  it.each(cases)(
    'returns the correct edit permissions for %s / %s',
    (role, status, content, classification, workflow) => {
      // Arrange
      const expected = {
        content,
        classification,
        workflow
      };

      // Act
      const result = getTicketEditPermissions(role, status);

      // Assert
      expect(result).toEqual(expected);
    }
  );
});
