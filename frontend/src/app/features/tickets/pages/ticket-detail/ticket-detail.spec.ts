import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  FormGroupDirective,
  type AbstractControl
} from '@angular/forms';
import { By } from '@angular/platform-browser';
import { Observable, of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../../../core/services/auth.service';
import type { AppRole } from '../../../../core/models/auth.models';
import { TicketService } from '../../services/ticket.service';
import type {
  AssigneeLookupItemDto,
  LookupsResponseDto,
  TicketDetailDto,
  UpdateTicketRequestDto
} from '../../models/ticket.models';
import { TicketDetail } from './ticket-detail';

describe('TicketDetail', () => {
  let harness: RouterTestingHarness;
  const role = signal<AppRole | null>('Customer');
  const getById = vi.fn<(id: number) => Observable<TicketDetailDto>>();
  const getLookups = vi.fn<() => Observable<LookupsResponseDto>>();
  const getAssignees = vi.fn<() => Observable<AssigneeLookupItemDto[]>>();
  const update = vi.fn<(id: number, payload: UpdateTicketRequestDto) => Observable<TicketDetailDto>>();

  const ticket: TicketDetailDto = {
    id: 1, ticketNumber: 'HD-0001', title: 'VPN issue', description: 'Cannot connect.',
    categoryId: 2, categoryName: 'Technical', priorityId: 3, priorityName: 'High',
    status: 'New', createdById: 'customer-id', createdByName: 'Demo Customer',
    assignedToId: null, assignedToName: null,
    createdAt: '2026-12-01T07:00:00Z',
    updatedAt: '2026-12-01T07:00:00Z',
    closureType: null,
    handoverCount: 0,
    rowVersion: 'AAAAAAAAB9M='
  };
  const freshTicket: TicketDetailDto = {
    ...ticket, title: 'Updated title', rowVersion: 'AAAAAAAAB9Q='
  };
  const lookups: LookupsResponseDto = {
    categories: [{ id: 1, name: 'General' }, { id: 2, name: 'Technical' }],
    priorities: [{ id: 2, name: 'Medium' }, { id: 3, name: 'High' }]
  };
  const assignees: AssigneeLookupItemDto[] = [{ id: 'agent-id', name: 'Demo Agent' }];

  beforeEach(() => {
    role.set('Customer');
    getById.mockReset();
    getLookups.mockReset();
    getAssignees.mockReset();
    update.mockReset();
    getById.mockReturnValue(of(ticket));
    getLookups.mockReturnValue(of(lookups));
    getAssignees.mockReturnValue(of(assignees));
    update.mockReturnValue(of(freshTicket));

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'tickets/:id', component: TicketDetail }]),
        { provide: AuthService, useValue: { userRole: role } },
        { provide: TicketService, useValue: { getById, getLookups, getAssignees, update } }
      ]
    });
  });

  async function render(url = '/tickets/1'): Promise<void> {
    harness = await RouterTestingHarness.create(url);
    harness.detectChanges();
  }

  function element(): HTMLElement {
    const result = harness.routeNativeElement;
    if (!result) throw new Error('No routed ticket component.');
    return result;
  }

  function find<T extends HTMLElement>(selector: string): T {
    const result = element().querySelector<T>(selector);
    if (!result) throw new Error(`Missing element: ${selector}`);
    return result;
  }

function editControl(name: string): AbstractControl {
  const formElement = harness.routeDebugElement
    ?.query(By.directive(FormGroupDirective));

  if (!formElement) {
    throw new Error('Ticket edit form is not rendered.');
  }

  const directive = formElement.injector.get(FormGroupDirective);
  const control = directive.form.get(name);

  if (!control) {
    throw new Error(`Missing form control: ${name}`);
  }

  return control;
}

  function enterTitle(value: string): void {
    const input = find<HTMLInputElement>('#edit-title-input');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function selectOption(selector: string, label: string): void {
    const select = find<HTMLSelectElement>(selector);
    const index = Array.from(select.options).findIndex(option => option.textContent?.trim() === label);
    if (index < 0) throw new Error(`Missing option: ${label}`);
    select.selectedIndex = index;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function submit(): void {
    find<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    harness.detectChanges();
  }

  function reloadConflict(): void {
    find<HTMLButtonElement>('.conflict-panel button').click();
    harness.detectChanges();
  }

  it('shows loading and then full ticket metadata', async () => {
    const response = new Subject<TicketDetailDto>();
    getById.mockReturnValue(response);
    await render();
    expect(element().textContent).toContain('Loading ticket');
    response.next(ticket);
    response.complete();
    harness.detectChanges();
    expect(getById).toHaveBeenCalledExactlyOnceWith(1);
    expect(element().textContent).toContain('HD-0001');
    expect(element().textContent).toContain('Cannot connect.');
    expect(element().textContent).toContain('Unassigned');
    expect(element().textContent).toContain('Demo Customer');
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe(ticket.title);
  });

  it('rejects invalid numeric route IDs before making HTTP requests', async () => {
    await render('/tickets/2147483648');
    expect(getById).not.toHaveBeenCalled();
    expect(element().textContent).toContain('Invalid ticket ID.');
  });

  it('handles inaccessible or nonexistent tickets without showing edit controls', async () => {
    getById.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    await render();
    expect(element().textContent).toContain('Ticket not found or unavailable.');
    expect(element().querySelector('form')).toBeNull();
    expect(getLookups).not.toHaveBeenCalled();
  });

  it('does not request assignees or expose workflow controls for a customer', async () => {
    await render();
    expect(getLookups).toHaveBeenCalledOnce();
    expect(getAssignees).not.toHaveBeenCalled();
    expect(element().querySelector('#edit-title-input')).not.toBeNull();
    expect(element().querySelector('#edit-status')).toBeNull();
    expect(element().querySelector('#edit-assignee')).toBeNull();
  });

it.each(['InProgress', 'Resolved', 'Reopened'] as const)(
  'displays a read-only ticket for a customer in %s',
  async status => {
    getById.mockReturnValue(of({
      ...ticket,
      status
    }));

    await render();

    expect(element().textContent)
      .toContain('This ticket is read-only.');

    expect(element().querySelector('form')).toBeNull();

    expect(getLookups).not.toHaveBeenCalled();
    expect(getAssignees).not.toHaveBeenCalled();
  }
);

  it.each(['Agent', 'Manager'] as const)('renders only classification and workflow controls for %s', async userRole => {
    role.set(userRole);
    await render();
    expect(element().querySelector('#edit-title-input')).toBeNull();
    expect(element().querySelector('#edit-description')).toBeNull();
    expect(element().querySelector('#edit-category')).not.toBeNull();
    expect(element().querySelector('#edit-priority')).not.toBeNull();
    expect(element().querySelector('#edit-status')).not.toBeNull();
    expect(element().querySelector('#edit-assignee'))
         .toBeNull();

    expect(getAssignees).not.toHaveBeenCalled();  });

  it('renders supported update controls for Admin', async () => {
  role.set('Admin');

  await render();

  const selectors = [
    '#edit-title-input',
    '#edit-description',
    '#edit-category',
    '#edit-priority',
    '#edit-status'
  ];

  for (const selector of selectors) {
    expect(element().querySelector(selector))
      .not.toBeNull();
  }

  expect(element().querySelector('#edit-assignee'))
    .toBeNull();

  expect(getAssignees).not.toHaveBeenCalled();
});

  it('keeps metadata visible when edit options fail and recovers on reload', async () => {
    getLookups.mockReturnValueOnce(throwError(() => new Error('Lookup failed')));
    await render();
    expect(element().textContent).toContain('HD-0001');
    expect(element().querySelector('form')).toBeNull();
    find<HTMLButtonElement>('.notice.error-panel button').click();
    harness.detectChanges();
    expect(getLookups).toHaveBeenCalledTimes(2);
    expect(element().querySelector('form')).not.toBeNull();
  });

  it('preserves an existing category missing from the active lookup list', async () => {
    getLookups.mockReturnValue(of({ ...lookups, categories: [{ id: 1, name: 'General' }] }));
    await render();
    expect(find<HTMLSelectElement>('#edit-category').selectedOptions[0]?.textContent?.trim()).toBe('Technical (current)');
    enterTitle('Updated title');
    submit();
    expect(update).toHaveBeenCalledExactlyOnceWith(1, { title: 'Updated title', rowVersion: ticket.rowVersion });
  });

  it('rejects whitespace-only title and does not send unchanged forms', async () => {
    await render();
    submit();
    expect(element().textContent).toContain('No changes to save.');
    enterTitle('   ');
    submit();
    expect(update).not.toHaveBeenCalled();
    expect(element().textContent).toContain('Enter a valid title');
  });

  it('uses the refreshed RowVersion for subsequent saves', async () => {
    await render();
    enterTitle('  Updated title  ');
    submit();
    expect(update).toHaveBeenNthCalledWith(1, 1, { title: 'Updated title', rowVersion: ticket.rowVersion });
    expect(element().textContent).toContain('Ticket updated successfully.');
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('Updated title');
    enterTitle('Second edit');
    submit();
    expect(update).toHaveBeenNthCalledWith(2, 1, { title: 'Second edit', rowVersion: freshTicket.rowVersion });
  });

it('updates staff classification without changing ownership', async () => {
  role.set('Agent');

  const assignedTicket: TicketDetailDto = {
    ...ticket,
    assignedToId: 'agent-id',
    assignedToName: 'Demo Agent'
  };

  const updatedTicket: TicketDetailDto = {
    ...assignedTicket,
    priorityId: 2,
    priorityName: 'Medium',
    rowVersion: freshTicket.rowVersion
  };

  getById.mockReturnValue(of(assignedTicket));
  update.mockReturnValue(of(updatedTicket));

  await render();

  expect(element().textContent)
    .toContain('Demo Agent');

  expect(element().querySelector('#edit-assignee'))
    .toBeNull();

  selectOption('#edit-priority', 'Medium');

  submit();

  expect(update).toHaveBeenCalledExactlyOnceWith(
    1,
    {
      priorityId: 2,
      rowVersion: assignedTicket.rowVersion
    }
  );

  expect(element().textContent)
    .toContain('Ticket updated successfully.');

  expect(element().textContent)
    .toContain('Demo Agent');

  expect(getAssignees).not.toHaveBeenCalled();
});

  it('prevents duplicate submissions while saving', async () => {
    const response = new Subject<TicketDetailDto>();
    update.mockReturnValue(response);
    await render();
    enterTitle('Updated title');
    submit();
    expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
    expect(
      find<HTMLButtonElement>('.page-header button').disabled
    ).toBe(true);
    submit();
    expect(update).toHaveBeenCalledOnce();
    response.next(freshTicket);
    response.complete();
    harness.detectChanges();
    expect(element().textContent).toContain('Ticket updated successfully.');
  });

  it.each([
    '.conflict-panel button',
    '.page-header button'
  ])(
    'preserves draft on conflict and recovers through %s',
    async (reloadSelector) => {
      update.mockReturnValue(
        throwError(() => new HttpErrorResponse({
          status: 409,
          statusText: 'Conflict'
        }))
      );

      await render();

      enterTitle('My draft');
      submit();

      expect(
        element().querySelector('.conflict-panel')
      ).not.toBeNull();

      expect(
        find<HTMLInputElement>('#edit-title-input').value
      ).toBe('My draft');

      expect(
        find<HTMLButtonElement>('button[type="submit"]').disabled
      ).toBe(true);

      submit();

      expect(update).toHaveBeenCalledOnce();

      const reloadButton =
        find<HTMLButtonElement>(reloadSelector);

      expect(reloadButton.disabled).toBe(false);

      getById.mockReturnValue(
         of({ ...freshTicket, status: 'InProgress' })
       );

      reloadButton.click();
      harness.detectChanges();

      expect(getById).toHaveBeenCalledTimes(2);

      expect(
        element().querySelector('.conflict-panel')
      ).toBeNull();

      expect(
        element().querySelector('form')
      ).toBeNull();

      expect(element().textContent)
        .toContain('This ticket is read-only.');
    }
  );

  it('reloads a stale version and only saves after the user makes a new change', async () => {
    update.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })));
    await render();
    enterTitle('My draft');
    submit();
    getById.mockReturnValue(of(freshTicket));
    reloadConflict();
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
    expect(update).toHaveBeenCalledOnce();
    enterTitle('Reviewed change');
    submit();
    expect(update).toHaveBeenNthCalledWith(2, 1, { title: 'Reviewed change', rowVersion: freshTicket.rowVersion });
  });

  it('preserves form values after a rejected update', async () => {
    update.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })));
    await render();
    enterTitle('My draft');
    submit();
    expect(element().querySelector('[role="alert"]')).not.toBeNull();
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
    expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(false);
  });

  it('cancels the old read request when the ticket ID changes', async () => {
    const unsubscribe = vi.fn();
    const second = { ...ticket, id: 2, ticketNumber: 'HD-0002', title: 'Second ticket' };
    getById.mockImplementation(id => id === 1
      ? new Observable<TicketDetailDto>(() => unsubscribe)
      : of(second));
    await render();
    await harness.navigateByUrl('/tickets/2', TicketDetail);
    harness.detectChanges();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(getById).toHaveBeenLastCalledWith(2);
    expect(element().textContent).toContain('HD-0002');
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('Second ticket');
  });

  it('cancels the previous save subscription on route change', async () => {
    const unsubscribe = vi.fn();
    const second = { ...ticket, id: 2, ticketNumber: 'HD-0002', title: 'Second ticket' };
    getById.mockImplementation(id => of(id === 1 ? ticket : second));
    update.mockReturnValue(new Observable<TicketDetailDto>(() => unsubscribe));
    await render();
    enterTitle('My draft');
    submit();
    await harness.navigateByUrl('/tickets/2', TicketDetail);
    harness.detectChanges();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(element().textContent).toContain('HD-0002');
    expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(false);
  });

describe('permission and workflow boundaries', () => {
  it('enables customer metadata controls but disables workflow', async () => {
    await render();

    expect(editControl('title').enabled).toBe(true);
    expect(editControl('description').enabled).toBe(true);
    expect(editControl('categoryId').enabled).toBe(true);
    expect(editControl('priorityId').enabled).toBe(true);

    expect(editControl('status').disabled).toBe(true);
    expect(element().querySelector('#edit-status')).toBeNull();
  });

  it.each(['Agent', 'Manager'] as const)(
    'disables restricted content controls for %s',
    async userRole => {
      role.set(userRole);

      await render();

      expect(editControl('title').disabled).toBe(true);
      expect(editControl('description').disabled).toBe(true);

      expect(editControl('categoryId').enabled).toBe(true);
      expect(editControl('priorityId').enabled).toBe(true);
      expect(editControl('status').enabled).toBe(true);
    }
  );

  it('enables all supported controls for an Admin on a new ticket', async () => {
    role.set('Admin');

    await render();

    const controls = [
      'title',
      'description',
      'categoryId',
      'priorityId',
      'status'
    ];

    for (const control of controls) {
      expect(editControl(control).enabled).toBe(true);
    }

    expect(element().querySelector('#edit-assignee')).toBeNull();
  });

  it.each([
    'Customer',
    'Agent',
    'Manager',
    'Admin'
  ] as const)(
    'keeps a closed ticket read-only for %s',
    async userRole => {
      role.set(userRole);

      getById.mockReturnValue(of({
        ...ticket,
        status: 'Closed',
        closureType: 'CustomerVerified'
      }));

      await render();

      expect(element().textContent)
        .toContain('Closed tickets cannot be modified.');

      expect(element().querySelector('form')).toBeNull();

      expect(getLookups).not.toHaveBeenCalled();
      expect(getAssignees).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    }
  );

  it.each(['InProgress', 'Resolved'] as const)(
    'allows classification but disables workflow in %s',
    async status => {
      role.set('Agent');

      getById.mockReturnValue(of({
        ...ticket,
        status
      }));

      await render();

      expect(editControl('categoryId').enabled).toBe(true);
      expect(editControl('priorityId').enabled).toBe(true);

      expect(editControl('status').disabled).toBe(true);
      expect(element().querySelector('#edit-status')).toBeNull();
    }
  );

  it.each(['New', 'Reopened'] as const)(
    'offers only the permitted status transition from %s',
    async status => {
      role.set('Agent');

      getById.mockReturnValue(of({
        ...ticket,
        status
      }));

      await render();

      const select = find<HTMLSelectElement>('#edit-status');

      const options = Array.from(
        select.options,
        option => option.textContent?.trim()
      );

      expect(options).toStrictEqual([
        status,
        'InProgress'
      ]);

      expect(
        select.selectedOptions[0]?.textContent?.trim()
      ).toBe(status);
    }
  );

  it.each(['New', 'Reopened'] as const)(
    'disables workflow editing after transitioning from %s to InProgress',
    async status => {
      role.set('Agent');

      const original: TicketDetailDto = {
        ...ticket,
        status
      };

      const updated: TicketDetailDto = {
        ...original,
        status: 'InProgress',
        rowVersion: freshTicket.rowVersion
      };

      getById.mockReturnValue(of(original));
      update.mockReturnValue(of(updated));

      await render();

      selectOption('#edit-status', 'InProgress');
      submit();

      expect(update).toHaveBeenCalledExactlyOnceWith(
        original.id,
        {
          status: 'InProgress',
          rowVersion: original.rowVersion
        }
      );

      expect(element().textContent)
        .toContain('Ticket updated successfully.');

      expect(
        element().querySelector('[data-status="InProgress"]')
      ).not.toBeNull();

      expect(element().querySelector('#edit-status')).toBeNull();
      expect(editControl('status').disabled).toBe(true);

      expect(editControl('categoryId').enabled).toBe(true);
      expect(editControl('priorityId').enabled).toBe(true);
    }
  );
});


describe('reactive form lifecycle', () => {
  it('does not let restricted invalid content block classification updates', async () => {
    role.set('Agent');

    const original: TicketDetailDto = {
      ...ticket,
      title: '',
      description: ''
    };

    const updated: TicketDetailDto = {
      ...original,
      priorityId: 2,
      priorityName: 'Medium',
      rowVersion: freshTicket.rowVersion
    };

    getById.mockReturnValue(of(original));
    update.mockReturnValue(of(updated));

    await render();

    expect(editControl('title').disabled).toBe(true);
    expect(editControl('description').disabled).toBe(true);

    selectOption('#edit-priority', 'Medium');
    submit();

    expect(update).toHaveBeenCalledExactlyOnceWith(
      original.id,
      {
        rowVersion: original.rowVersion,
        priorityId: 2
      }
    );

    expect(element().textContent)
      .toContain('Ticket updated successfully.');
  });

  it('blocks classification submission when editable content is invalid', async () => {
    role.set('Admin');

    await render();

    enterTitle('   ');
    selectOption('#edit-priority', 'Medium');

    submit();

    expect(editControl('title').enabled).toBe(true);
    expect(editControl('title').invalid).toBe(true);

    expect(update).not.toHaveBeenCalled();

    expect(element().textContent)
      .toContain('Enter a valid title');
  });

  it('restores permitted controls after edit options recover', async () => {
    role.set('Agent');

    getLookups.mockReturnValueOnce(
      throwError(() => new Error('Lookup failed'))
    );

    await render();

    expect(element().querySelector('form')).toBeNull();
    expect(element().textContent).toContain('HD-0001');

    find<HTMLButtonElement>('.notice.error-panel button').click();
    harness.detectChanges();

    expect(getLookups).toHaveBeenCalledTimes(2);

    expect(editControl('title').disabled).toBe(true);
    expect(editControl('description').disabled).toBe(true);

    expect(editControl('categoryId').enabled).toBe(true);
    expect(editControl('priorityId').enabled).toBe(true);
    expect(editControl('status').enabled).toBe(true);
  });

  it('re-enables workflow controls when navigating to an editable ticket', async () => {
    role.set('Agent');

    const first: TicketDetailDto = {
      ...ticket,
      status: 'InProgress'
    };

    const second: TicketDetailDto = {
      ...ticket,
      id: 2,
      ticketNumber: 'HD-0002',
      title: 'Second ticket',
      status: 'New'
    };

    getById.mockImplementation(
      id => of(id === 1 ? first : second)
    );

    await render();

    expect(editControl('status').disabled).toBe(true);
    expect(element().querySelector('#edit-status')).toBeNull();

    await harness.navigateByUrl('/tickets/2', TicketDetail);
    harness.detectChanges();

    expect(getById).toHaveBeenLastCalledWith(2);
    expect(element().textContent).toContain('HD-0002');

    expect(editControl('status').enabled).toBe(true);
    expect(editControl('status').value).toBe('New');

    expect(editControl('title').disabled).toBe(true);

    expect(
      element().querySelector('#edit-status')
    ).not.toBeNull();

    expect(update).not.toHaveBeenCalled();
  });

  it('restores editable content when navigating from a read-only customer ticket', async () => {
    const first: TicketDetailDto = {
      ...ticket,
      status: 'InProgress'
    };

    const second: TicketDetailDto = {
      ...ticket,
      id: 2,
      ticketNumber: 'HD-0002',
      title: 'Second ticket',
      status: 'New'
    };

    getById.mockImplementation(
      id => of(id === 1 ? first : second)
    );

    await render();

    expect(element().querySelector('form')).toBeNull();
    expect(getLookups).not.toHaveBeenCalled();

    await harness.navigateByUrl('/tickets/2', TicketDetail);
    harness.detectChanges();

    expect(getLookups).toHaveBeenCalledOnce();

    expect(editControl('title').enabled).toBe(true);
    expect(editControl('description').enabled).toBe(true);
    expect(editControl('categoryId').enabled).toBe(true);
    expect(editControl('priorityId').enabled).toBe(true);
    expect(editControl('status').disabled).toBe(true);

    expect(
      find<HTMLInputElement>('#edit-title-input').value
    ).toBe(second.title);

    expect(update).not.toHaveBeenCalled();
  });
});

  describe('rejected submission handling', () => {
    it('rejects an unauthorized customer status change and preserves the draft', async () => {
      await render();

      enterTitle('Updated title');

      const statusControl = editControl('status');
      expect(statusControl.disabled).toBe(true);

      // Simulate an unexpected value in a restricted form control.
      statusControl.setValue('InProgress');

      submit();

      expect(update).not.toHaveBeenCalled();

      expect(find<HTMLElement>('.notice.error-panel').textContent)
        .toContain('You cannot change the status of this ticket.');

      expect(find<HTMLInputElement>('#edit-title-input').value)
        .toBe('Updated title');

      expect(find<HTMLButtonElement>('button[type="submit"]').disabled)
        .toBe(false);

      // Correct the rejected form state and submit again.
      statusControl.setValue('New');

      submit();

      expect(update).toHaveBeenCalledExactlyOnceWith(
        ticket.id,
        {
          title: 'Updated title',
          rowVersion: ticket.rowVersion
        }
      );

      expect(element().textContent)
        .toContain('Ticket updated successfully.');
    });

    it('rejects an invalid staff transition without losing permitted changes', async () => {
      role.set('Agent');

      const updatedTicket: TicketDetailDto = {
        ...ticket,
        status: 'InProgress',
        priorityId: 2,
        priorityName: 'Medium',
        rowVersion: freshTicket.rowVersion
      };

      update.mockReturnValue(of(updatedTicket));

      await render();

      selectOption('#edit-priority', 'Medium');

      // Simulate a status not permitted by the current workflow.
      editControl('status').setValue('Resolved');

      submit();

      expect(update).not.toHaveBeenCalled();

      expect(find<HTMLElement>('.notice.error-panel').textContent)
        .toContain('The selected status transition is not permitted.');

      expect(editControl('priorityId').value).toBe(2);

      expect(find<HTMLButtonElement>('button[type="submit"]').disabled)
        .toBe(false);

      // Correct the transition without losing the priority change.
      selectOption('#edit-status', 'InProgress');

      submit();

      expect(update).toHaveBeenCalledExactlyOnceWith(
        ticket.id,
        {
          priorityId: 2,
          status: 'InProgress',
          rowVersion: ticket.rowVersion
        }
      );

      expect(element().textContent)
        .toContain('Ticket updated successfully.');
    });
  });

  describe('ticket snapshot validation', () => {
    const invalidResponses: {
      name: string;
      response: unknown;
    }[] = [
      {
        name: 'a mismatched ticket ID',
        response: { ...ticket, id: 2 }
      },
      {
        name: 'a retired ticket status',
        response: { ...ticket, status: 'Open' }
      },
      {
        name: 'an unknown ticket status',
        response: { ...ticket, status: 'Unknown' }
      },
      {
        name: 'a missing RowVersion',
        response: { ...ticket, rowVersion: undefined }
      },
      {
        name: 'an incorrectly typed RowVersion',
        response: { ...ticket, rowVersion: 123 }
      },
      {
        name: 'a malformed RowVersion',
        response: { ...ticket, rowVersion: 'invalid-version' }
      },
      {
        name: 'a RowVersion with an incorrect byte length',
        response: { ...ticket, rowVersion: 'AAAAAAA=' }
      },
      {
        name: 'a noncanonical Base64 RowVersion',
        response: { ...ticket, rowVersion: 'AAAAAAAAB9N=' }
      },
      {
        name: 'a null ticket response',
        response: null
      }
    ];

    it.each(invalidResponses)(
      'locks updates after receiving $name and recovers after reload',
      async ({ response }) => {
        // @ts-expect-error: Simulate an untrusted PATCH response.
        update.mockReturnValueOnce(of(response));

        await render();

        enterTitle('My draft');
        submit();

        expect(update).toHaveBeenCalledExactlyOnceWith(
          ticket.id,
          {
            title: 'My draft',
            rowVersion: ticket.rowVersion
          }
        );

        expect(
          find<HTMLElement>('.notice.error-panel').textContent
        ).toContain(
          'The server returned an unexpected update response.'
        );

        expect(
          element().querySelector('.ticket-detail-save-recovery')
        ).not.toBeNull();

        expect(
          find<HTMLElement>('#page-title').textContent?.trim()
        ).toBe(ticket.title);

        expect(
          find<HTMLInputElement>('#edit-title-input').value
        ).toBe('My draft');

        expect(find<HTMLFieldSetElement>('form fieldset').disabled)
          .toBe(true);

        expect(
          find<HTMLButtonElement>('button[type="submit"]').disabled
        ).toBe(true);

        // A programmatic submission must also respect the lock.
        submit();

        expect(update).toHaveBeenCalledOnce();
        expect(getById).toHaveBeenCalledOnce();

        // Reload the current server state, not the previous draft.
        getById.mockReturnValue(of(freshTicket));

        find<HTMLButtonElement>(
          '.ticket-detail-save-recovery button'
        ).click();

        harness.detectChanges();

        expect(getById).toHaveBeenCalledTimes(2);

        expect(
          element().querySelector('.ticket-detail-save-recovery')
        ).toBeNull();

        expect(
          find<HTMLInputElement>('#edit-title-input').value
        ).toBe(freshTicket.title);

        expect(find<HTMLFieldSetElement>('form fieldset').disabled)
          .toBe(false);

        expect(update).toHaveBeenCalledOnce();

        // Reloading must not automatically replay the update.
        submit();

        expect(update).toHaveBeenCalledOnce();

        const reviewedTicket: TicketDetailDto = {
          ...freshTicket,
          title: 'Reviewed change',
          rowVersion: 'AAAAAAAAB9U='
        };

        update.mockReturnValue(of(reviewedTicket));

        enterTitle('Reviewed change');
        submit();

        expect(update).toHaveBeenCalledTimes(2);

        expect(update).toHaveBeenNthCalledWith(
          2,
          ticket.id,
          {
            title: 'Reviewed change',
            rowVersion: freshTicket.rowVersion
          }
        );

        expect(element().textContent)
          .toContain('Ticket updated successfully.');
      }
    );


    it.each(invalidResponses)(
      'rejects $name and recovers on retry',
      async ({ response }) => {
        // @ts-expect-error: Simulate an untrusted API response.
        getById.mockReturnValueOnce(of(response));

        await render();

        expect(getById)
          .toHaveBeenCalledExactlyOnceWith(ticket.id);

        expect(
          find<HTMLElement>('.state-panel.error-panel').textContent
        ).toContain(
          'The server returned an unexpected ticket response.'
        );

        expect(element().querySelector('form')).toBeNull();

        expect(getLookups).not.toHaveBeenCalled();
        expect(getAssignees).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();

        // Retry with an authoritative, valid ticket snapshot.
        getById.mockReturnValue(of(ticket));

        find<HTMLButtonElement>(
          '.state-panel.error-panel button'
        ).click();

        harness.detectChanges();

        expect(getById).toHaveBeenCalledTimes(2);
        expect(getLookups).toHaveBeenCalledOnce();

        expect(
          element().querySelector('.state-panel.error-panel')
        ).toBeNull();

        expect(
          find<HTMLInputElement>('#edit-title-input').value
        ).toBe(ticket.title);

        expect(editControl('title').enabled).toBe(true);
        expect(update).not.toHaveBeenCalled();
      }
    );
  });

});
