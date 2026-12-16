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

import type { AppRole } from '../../../../core/models/auth.models';
import type { TicketListItemDto } from '../../models/ticket.models';

describe('TicketList', () => {

  const role = signal<AppRole | null>('Customer');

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
    role.set('Customer');
    list.mockReset();
    list.mockReturnValue(of([ticket]));

    TestBed.configureTestingModule({
      imports: [TicketList],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { userRole: role }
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
      role.set(userRole);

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
});
