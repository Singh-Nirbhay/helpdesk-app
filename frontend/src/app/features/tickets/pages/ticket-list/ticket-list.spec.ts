import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';

import {
  Observable,
  of,
  Subject,
  throwError
} from 'rxjs';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { AuthService } from '../../../../core/services/auth.service';
import { TicketService } from '../../services/ticket.service';
import { TicketList } from './ticket-list';

import type {
  AppRole,
  AuthenticatedSessionContext
} from '../../../../core/models/auth.models';
import type { TicketListItemDto } from '../../models/ticket.models';

describe('TicketList', () => {

  const sessionContext = signal<AuthenticatedSessionContext | null>(null);

  function signIn(role: AppRole | null, userId = 'customer-1'): void {
    sessionContext.set(role === null ? null : Object.freeze({ userId, role }));
  }

  const list = vi.fn<
    () => Observable<TicketListItemDto[]>
  >();

  const ticket: TicketListItemDto = {
    id: 1,
    ticketNumber: 'HD-0001',
    title: 'VPN connection failure',
    categoryName: 'Technical',
    priorityName: 'High',
    status: 'New',
    createdByName: 'Demo Customer',
    assignedToName: null,
    createdAt: '2026-12-01T07:00:00Z',
    updatedAt: '2026-12-01T07:00:00Z',
    closureType: null,
    handoverCount: 0
  };

  beforeEach(() => {
    signIn('Customer');
    list.mockReset();
    list.mockReturnValue(of([ticket]));

    TestBed.configureTestingModule({
      imports: [TicketList],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            sessionContext,
            isCurrentSession: (session: AuthenticatedSessionContext | null) =>
              session !== null && session === sessionContext()
          }
        },
        {
          provide: TicketService,
          useValue: { list }
        }
      ]
    });
  });

  it('displays loading before rendering retrieved tickets', () => {
    const response = new Subject<TicketListItemDto[]>();
    list.mockReturnValue(response);

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain('Loading tickets');

    response.next([ticket]);
    response.complete();
    fixture.detectChanges();

    expect(element.querySelector('table')).not.toBeNull();
    expect(element.textContent).toContain('HD-0001');
    expect(element.textContent).toContain(ticket.title);
    expect(element.textContent).toContain('Unassigned');
    expect(element.textContent).not.toContain('Loading tickets');

    expect(
      element.querySelector('a[href="/tickets/1"]')
    ).not.toBeNull();
  });

  it('displays an empty state when no tickets exist', () => {
    list.mockReturnValue(of([]));

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain('No tickets found');
    expect(element.querySelector('table')).toBeNull();
  });

  it('recovers from a failed request when Retry is clicked', () => {
    list.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error'
      }))
    );

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;

    const recoveryPanel = element.querySelector<HTMLElement>(
      '.ticket-list-recovery'
    );

    expect(recoveryPanel).not.toBeNull();

    expect(recoveryPanel?.getAttribute('role'))
      .toBe('status');

    expect(recoveryPanel?.textContent)
      .toContain('Ticket data is not currently loaded.');

    expect(element.querySelector('[role="alert"]'))
      .toBeNull();

    const retryButton = element.querySelector<HTMLButtonElement>(
      '.ticket-list-recovery button'
    );

    expect(retryButton).not.toBeNull();
    expect(retryButton?.disabled).toBe(false);

    retryButton!.click();

    fixture.detectChanges();

    expect(list).toHaveBeenCalledTimes(2);
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(element.textContent).toContain(ticket.title);
  });

  it('displays an appropriate access denied message for 403', () => {
    list.mockReturnValue(
      throwError(() => new HttpErrorResponse({
        status: 403,
        statusText: 'Forbidden'
      }))
    );

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain(
      'You do not have permission to view tickets.'
    );
  });

  const creationPermissions: [AppRole | null, boolean][] = [
    ['Customer', true],
    ['Admin', true],
    ['Agent', false],
    ['Manager', false],
    [null, false]
  ];

  it.each(creationPermissions)(
    'shows the correct New Ticket visibility for %s',
    (userRole, expected) => {
      signIn(userRole);

      const fixture = TestBed.createComponent(TicketList);
      fixture.detectChanges();

      const element = fixture.nativeElement as HTMLElement;

      const newTicketLink =
        element.querySelector('a[href="/tickets/new"]');

      expect(newTicketLink !== null).toBe(expected);
    }
  );

  it('cancels an active request when destroyed', () => {
    const unsubscribe = vi.fn();

    list.mockReturnValue(
      new Observable<TicketListItemDto[]>(() => unsubscribe)
    );

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();

    fixture.destroy();

    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  const secondTicket: TicketListItemDto = {
    ...ticket,
    id: 2,
    ticketNumber: 'HD-0002',
    title: 'VPN certificate renewal',
    status: 'InProgress',
    assignedToName: 'Demo Agent',
    handoverCount: 1
  };

  const thirdTicket: TicketListItemDto = {
    ...ticket,
    id: 3,
    ticketNumber: 'HD-0003',
    title: 'Printer unavailable',
    status: 'Reopened',
    assignedToName: 'Demo Manager',
    handoverCount: 2
  };

  function searchFor(element: HTMLElement, text: string): void {
    const search = element.querySelector<HTMLInputElement>('#ticket-search')!;
    search.value = text;
    search.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function selectStatus(element: HTMLElement, status: string): void {
    const control = element.querySelector<HTMLSelectElement>('#ticket-status')!;
    control.value = status;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function visibleTicketNumbers(element: HTMLElement): string[] {
    return Array.from(element.querySelectorAll('tbody .ticket-link'),
      link => link.textContent!.trim());
  }

  it('combines text and status filters without changing the server order or making requests', () => {
    list.mockReturnValue(of([thirdTicket, ticket, secondTicket]));

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(visibleTicketNumbers(element)).toEqual(['HD-0003', 'HD-0001', 'HD-0002']);

    const options = Array.from(
      element.querySelectorAll<HTMLOptionElement>('#ticket-status option'),
      option => option.value
    );
    expect(options).toEqual(['all', 'New', 'InProgress', 'Resolved', 'Closed', 'Reopened']);

    searchFor(element, '  vPn  ');
    fixture.detectChanges();
    expect(visibleTicketNumbers(element)).toEqual(['HD-0001', 'HD-0002']);

    selectStatus(element, 'InProgress');
    fixture.detectChanges();
    expect(visibleTicketNumbers(element)).toEqual(['HD-0002']);
    expect(element.querySelector('.ticket-count')?.textContent).toContain('Showing 1 of 3 tickets');

    searchFor(element, 'hd-0001');
    fixture.detectChanges();
    expect(visibleTicketNumbers(element)).toEqual([]);
    expect(element.textContent).toContain('No matching tickets');
    expect(element.textContent).not.toContain('No tickets found');

    element.querySelector<HTMLButtonElement>('.clear-filters')!.click();
    fixture.detectChanges();
    expect(visibleTicketNumbers(element)).toEqual(['HD-0003', 'HD-0001', 'HD-0002']);
    expect(element.querySelector<HTMLInputElement>('#ticket-search')?.value).toBe('');
    expect(element.querySelector<HTMLSelectElement>('#ticket-status')?.value).toBe('all');
    expect(list).toHaveBeenCalledOnce();

    searchFor(element, 'HD-0003');
    fixture.detectChanges();
    expect(visibleTicketNumbers(element)).toEqual(['HD-0003']);
    expect(list).toHaveBeenCalledOnce();
  });

  it('renders semantic status and priority badges and only positive handover counts', () => {
    list.mockReturnValue(of([ticket, secondTicket, thirdTicket]));

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const rows = element.querySelectorAll('tbody tr');

    expect(rows[0].querySelector('.handover-count')).toBeNull();
    expect(rows[1].querySelector('.handover-count')?.textContent).toContain('1 handover');
    expect(rows[2].querySelector('.handover-count')?.textContent).toContain('2 handovers');
    expect(rows[1].querySelector('[data-status="InProgress"]')?.textContent?.trim())
      .toBe('In progress');
    expect(rows[2].querySelector('[data-status="Reopened"]')).not.toBeNull();
    expect(rows[0].querySelector('[data-priority="High"]')).not.toBeNull();
    expect(rows[1].querySelector('.ticket-link')?.classList.contains('tabular')).toBe(true);
    expect(rows[1].querySelector('time')?.getAttribute('datetime')).toBe(secondTicket.updatedAt);
  });

  it('preserves filters during an explicit refresh of the same session', () => {
    const response = new Subject<TicketListItemDto[]>();
    list.mockReturnValueOnce(of([ticket, secondTicket])).mockReturnValueOnce(response);

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    searchFor(element, 'certificate');
    fixture.detectChanges();
    selectStatus(element, 'InProgress');
    fixture.detectChanges();
    element.querySelector<HTMLButtonElement>('.table-toolbar button')!.click();
    fixture.detectChanges();

    expect(element.textContent).toContain('Loading tickets');
    expect(visibleTicketNumbers(element)).toEqual([]);

    response.next([secondTicket, thirdTicket]);
    response.complete();
    fixture.detectChanges();

    expect(element.querySelector<HTMLInputElement>('#ticket-search')?.value).toBe('certificate');
    expect(element.querySelector<HTMLSelectElement>('#ticket-status')?.value).toBe('InProgress');
    expect(visibleTicketNumbers(element)).toEqual(['HD-0002']);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('does not fetch tickets without an active session and loads after sign-in', async () => {
    signIn(null);

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(list).not.toHaveBeenCalled();
    expect(element.textContent).toContain('Sign in to view tickets.');

    signIn('Customer');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(list).toHaveBeenCalledOnce();
    expect(visibleTicketNumbers(element)).toEqual(['HD-0001']);
  });

  it.each(['customer-2', 'customer-1'])(
    'clears rows and filters when the accepted session is replaced by %s',
    async userId => {
      const response = new Subject<TicketListItemDto[]>();
      list.mockReturnValueOnce(of([ticket, secondTicket])).mockReturnValueOnce(response);

      const fixture = TestBed.createComponent(TicketList);
      fixture.detectChanges();
      const element = fixture.nativeElement as HTMLElement;

      searchFor(element, 'certificate');
      fixture.detectChanges();
      selectStatus(element, 'InProgress');
      fixture.detectChanges();
      expect(visibleTicketNumbers(element)).toEqual(['HD-0002']);

      signIn('Customer', userId);
      // Signal scope is invalid immediately, before deferred observable emissions.
      expect(fixture.componentInstance['state']().kind).toBe('loading');
      expect(fixture.componentInstance['visibleTickets']()).toEqual([]);

      await fixture.whenStable();
      fixture.detectChanges();
      expect(visibleTicketNumbers(element)).toEqual([]);
      expect(element.textContent).toContain('Loading tickets');

      response.next([thirdTicket]);
      response.complete();
      fixture.detectChanges();

      expect(visibleTicketNumbers(element)).toEqual(['HD-0003']);
      expect(element.querySelector<HTMLInputElement>('#ticket-search')?.value).toBe('');
      expect(element.querySelector<HTMLSelectElement>('#ticket-status')?.value).toBe('all');
      expect(list).toHaveBeenCalledTimes(2);
    }
  );

  it('ignores a late response from the previous session and cancels the obsolete subscription', async () => {
    const previous = new Subject<TicketListItemDto[]>();
    const current = new Subject<TicketListItemDto[]>();
    list.mockReturnValueOnce(previous).mockReturnValueOnce(current);

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    signIn('Customer', 'customer-2');
    previous.next([ticket]);
    expect(fixture.componentInstance['visibleTickets']()).toEqual([]);

    await fixture.whenStable();
    fixture.detectChanges();
    expect(previous.observed).toBe(false);
    expect(visibleTicketNumbers(element)).toEqual([]);

    current.next([thirdTicket]);
    current.complete();
    fixture.detectChanges();

    expect(visibleTicketNumbers(element)).toEqual(['HD-0003']);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('clears loaded data and cancels pending work on logout', async () => {
    const response = new Subject<TicketListItemDto[]>();
    list.mockReturnValue(response);

    const fixture = TestBed.createComponent(TicketList);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    response.next([ticket]);
    fixture.detectChanges();
    expect(visibleTicketNumbers(element)).toEqual(['HD-0001']);

    signIn(null);
    expect(fixture.componentInstance['visibleTickets']()).toEqual([]);

    await fixture.whenStable();
    fixture.detectChanges();

    expect(response.observed).toBe(false);
    expect(visibleTicketNumbers(element)).toEqual([]);
    expect(element.textContent).toContain('Sign in to view tickets.');
    expect(element.querySelector('a[href="/tickets/new"]')).toBeNull();
    expect(list).toHaveBeenCalledOnce();
  });
});
