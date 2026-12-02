import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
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
    createdAt: '2026-12-01T07:00:00Z', updatedAt: '2026-12-01T07:00:00Z',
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

  it('displays a read-only ticket for a customer once it leaves New', async () => {
    getById.mockReturnValue(of({ ...ticket, status: 'Open' }));
    await render();
    expect(element().textContent).toContain('This ticket is read-only.');
    expect(element().querySelector('form')).toBeNull();
    expect(getLookups).not.toHaveBeenCalled();
    expect(getAssignees).not.toHaveBeenCalled();
  });

  it.each(['Agent', 'Manager'] as const)('renders only classification and workflow controls for %s', async userRole => {
    role.set(userRole);
    await render();
    expect(element().querySelector('#edit-title-input')).toBeNull();
    expect(element().querySelector('#edit-description')).toBeNull();
    expect(element().querySelector('#edit-category')).not.toBeNull();
    expect(element().querySelector('#edit-priority')).not.toBeNull();
    expect(element().querySelector('#edit-status')).not.toBeNull();
    expect(element().querySelector('#edit-assignee')).not.toBeNull();
    expect(getAssignees).toHaveBeenCalledOnce();
  });

  it('renders all editable controls for Admin', async () => {
    role.set('Admin');
    await render();
    for (const selector of ['#edit-title-input', '#edit-description', '#edit-category', '#edit-priority', '#edit-status', '#edit-assignee']) {
      expect(element().querySelector(selector)).not.toBeNull();
    }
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

  it('sends a staff assignment and status change without title or description', async () => {
    role.set('Agent');
    update.mockReturnValue(of({ ...ticket, status: 'Open', assignedToId: 'agent-id', assignedToName: 'Demo Agent', rowVersion: freshTicket.rowVersion }));
    await render();
    selectOption('#edit-status', 'Open');
    selectOption('#edit-assignee', 'Demo Agent');
    submit();
    expect(update).toHaveBeenCalledExactlyOnceWith(1, { status: 'Open', assignedToId: 'agent-id', rowVersion: ticket.rowVersion });
    expect(element().textContent).toContain('Ticket updated successfully.');
    const assigneeSelect = find<HTMLSelectElement>('#edit-assignee');
    expect(assigneeSelect.options[0].disabled).toBe(true);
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
        of({ ...freshTicket, status: 'Open' })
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
});
