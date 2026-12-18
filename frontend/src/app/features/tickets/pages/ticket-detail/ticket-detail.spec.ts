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
import { TicketService } from '../../services/ticket.service';
import type {
  AssigneeLookupItemDto,
  TicketHandoverDto,
  TicketAuditEventDto,
  LookupsResponseDto,
  TicketDetailDto,
  UpdateTicketRequestDto
} from '../../models/ticket.models';
import { TicketDetail } from './ticket-detail';
import { createTicketDetailAuthStub } from './ticket-detail.auth.stub';

describe('ticket detail authentication fixture', () => {
  it('replaces the session context for account switches and reauthentication', () => {
    const auth = createTicketDetailAuthStub();

    auth.signIn('Customer');
    const firstSession = auth.session();
    const firstContext = auth.sessionContext();

    expect(firstContext).toEqual({ role: 'Customer', userId: 'customer-id' });
    expect(auth.sessionContext()).toBe(firstContext);
    expect(auth.isCurrentSession(firstContext)).toBe(true);

    auth.signIn('Customer', 'another-customer-id');
    const secondContext = auth.sessionContext();

    expect(auth.userRole()).toBe('Customer');
    expect(secondContext).toEqual({
      role: 'Customer',
      userId: 'another-customer-id'
    });
    expect(auth.session()).not.toBe(firstSession);
    expect(auth.isCurrentSession(firstContext)).toBe(false);
    expect(auth.isCurrentSession(secondContext)).toBe(true);

    auth.signIn('Customer', 'another-customer-id');
    const thirdContext = auth.sessionContext();

    expect(thirdContext).toEqual(secondContext);
    expect(thirdContext).not.toBe(secondContext);
    expect(auth.isCurrentSession(secondContext)).toBe(false);
    expect(auth.isCurrentSession(thirdContext)).toBe(true);
  });

  it('clears the session synchronously during logout', async () => {
    const auth = createTicketDetailAuthStub();

    auth.signIn('Agent');
    const activeContext = auth.sessionContext();

    expect(auth.isCurrentSession(activeContext)).toBe(true);

    const result = auth.logout();

    expect(auth.session()).toBeNull();
    expect(auth.sessionContext()).toBeNull();
    expect(auth.userRole()).toBeNull();
    expect(auth.getToken()).toBeNull();
    expect(auth.isCurrentSession(activeContext)).toBe(false);
    expect(auth.isCurrentSession(null)).toBe(false);

    await expect(result).resolves.toBe(true);
  });
});

describe('TicketDetail', () => {
  let harness: RouterTestingHarness;
  let auth: ReturnType<typeof createTicketDetailAuthStub>;
  const getById = vi.fn<(id: number) => Observable<TicketDetailDto>>();
  const getLookups = vi.fn<() => Observable<LookupsResponseDto>>();
  const getAssignees = vi.fn<() => Observable<AssigneeLookupItemDto[]>>();
  const handover = vi.fn<TicketService['handover']>();
  const getTimeline = vi.fn<TicketService['getTimeline']>();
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
    auth = createTicketDetailAuthStub();
    auth.signIn('Customer');
    getById.mockReset();
    getLookups.mockReset();
    getAssignees.mockReset();
    handover.mockReset();
    getTimeline.mockReset();
    update.mockReset();
    getById.mockReturnValue(of(ticket));
    getTimeline.mockReturnValue(of([]));
    getLookups.mockReturnValue(of(lookups));
    getAssignees.mockReturnValue(of(assignees));
    update.mockReturnValue(of(freshTicket));

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'tickets/:id', component: TicketDetail }]),
        { provide: AuthService, useValue: auth },
        { provide: TicketService, useValue: { getById, getLookups, getAssignees, update, handover, getTimeline } }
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

  const createdEvent: TicketAuditEventDto = {
    id: 1, ticketId: ticket.id, eventType: 'TicketCreated',
    actorName: 'Demo Customer', actorRole: 'Customer', fieldName: null,
    oldValue: null, newValue: 'New', note: null, isPublic: true,
    occurredAt: ticket.createdAt
  };
  const assignmentEvent: TicketAuditEventDto = {
    ...createdEvent, id: 2, eventType: 'AssignmentChanged',
    actorName: 'Demo Manager', actorRole: 'Manager', fieldName: 'AssignedTo',
    oldValue: 'Unassigned', newValue: 'Demo Agent', note: 'VPN specialist',
    occurredAt: '2026-12-01T07:01:00Z'
  };
  const internalEvent: TicketAuditEventDto = {
    ...createdEvent, id: 3, eventType: 'MetadataChanged', fieldName: 'Priority',
    oldValue: 'Low', newValue: 'High', note: 'Internal investigation',
    isPublic: false, occurredAt: '2026-12-01T07:02:00Z'
  };
  const statusEvent: TicketAuditEventDto = {
    ...createdEvent, id: 4, eventType: 'StatusChanged', fieldName: 'Status',
    oldValue: 'New', newValue: 'InProgress', occurredAt: '2026-12-01T07:03:00Z'
  };

  describe('activity timeline', () => {
    function timeline(): HTMLElement {
      return find('app-ticket-timeline');
    }

    function refreshActivity(): void {
      find<HTMLButtonElement>('app-ticket-timeline button').click();
      harness.detectChanges();
    }

    it.each(['Agent', 'Manager', 'Admin'] as const)(
      'renders public and internal activity in server order for %s',
      async role => {
        auth.signIn(role);
        getTimeline.mockReturnValue(of([createdEvent, assignmentEvent, internalEvent, statusEvent]));
        await render();

        expect(getTimeline).toHaveBeenCalledExactlyOnceWith(ticket.id);
        const entries = Array.from(timeline().querySelectorAll('li'));
        expect(entries.map(entry => entry.querySelector('h3')?.textContent?.trim()))
          .toEqual(['Ticket created', 'Assignment changed', 'Priority updated', 'Status changed']);
        expect(entries[1].textContent).toContain('Demo Manager');
        expect(entries[1].textContent).toContain('Unassigned');
        expect(entries[1].textContent).toContain('VPN specialist');
        expect(entries[2].textContent).toContain('Internal investigation');
        expect(entries[2].querySelector('.badge')?.textContent).toContain('Internal');
        expect(entries[3].textContent).toContain('In progress');
        expect(entries[0].querySelector('time')?.getAttribute('datetime')).toBe(createdEvent.occurredAt);
      }
    );

    it('renders public customer activity without internal events or assignment reasons', async () => {
      getTimeline.mockReturnValue(of([createdEvent, assignmentEvent, internalEvent]));
      await render();

      expect(timeline().querySelectorAll('li')).toHaveLength(2);
      expect(timeline().textContent).toContain('Demo Agent');
      expect(timeline().textContent).not.toContain('VPN specialist');
      expect(timeline().textContent).not.toContain('Internal investigation');
      expect(timeline().querySelector('.badge')).toBeNull();
    });

    it('shows an empty history and refreshes without discarding local edits', async () => {
      await render();
      expect(timeline().textContent).toContain('No activity to display yet.');

      enterTitle('Unsubmitted draft');
      getTimeline.mockReturnValue(of([createdEvent]));
      refreshActivity();

      expect(getTimeline).toHaveBeenCalledTimes(2);
      expect(getById).toHaveBeenCalledOnce();
      expect(getLookups).toHaveBeenCalledOnce();
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe('Unsubmitted draft');
      expect(timeline().textContent).toContain('Ticket created');
    });

    it('rejects mismatched ticket activity and supports an independent retry', async () => {
      getTimeline.mockReturnValueOnce(of([createdEvent, { ...assignmentEvent, ticketId: 2 }]));
      await render();

      expect(timeline().textContent).toContain('Unable to load ticket activity');
      expect(timeline().querySelector('li')).toBeNull();
      getTimeline.mockReturnValue(of([createdEvent]));
      refreshActivity();
      expect(timeline().textContent).toContain('Ticket created');
    });

    it('reloads activity only after an accepted PATCH response', async () => {
      const pending = new Subject<TicketDetailDto>();
      update.mockReturnValue(pending);
      getTimeline.mockReturnValueOnce(of([createdEvent]));
      getTimeline.mockReturnValue(of([createdEvent, {
        ...internalEvent, fieldName: 'Title', oldValue: ticket.title,
        newValue: freshTicket.title, note: null, isPublic: true
      }]));
      await render();
      enterTitle(freshTicket.title);
      submit();

      expect(getTimeline).toHaveBeenCalledOnce();
      pending.next(freshTicket);
      harness.detectChanges();

      expect(getTimeline).toHaveBeenCalledTimes(2);
      expect(timeline().textContent).toContain('Title updated');
      expect(getById).toHaveBeenCalledOnce();
    });

    it('cancels a pending timeline read when switching tickets', async () => {
      const pending = new Subject<TicketAuditEventDto[]>();
      const otherTicket = { ...ticket, id: 2, title: 'Second ticket' };
      getById.mockImplementation(id => of(id === 1 ? ticket : otherTicket));
      getTimeline.mockImplementation(id => id === 1
        ? pending
        : of([{ ...createdEvent, id: 5, ticketId: 2 }]));
      await render();
      expect(timeline().textContent).toContain('Loading activity');
      expect(pending.observed).toBe(true);

      await harness.navigateByUrl('/tickets/2', TicketDetail);
      harness.detectChanges();
      expect(pending.observed).toBe(false);
      pending.next([assignmentEvent]);
      harness.detectChanges();

      expect(getTimeline).toHaveBeenLastCalledWith(2);
      expect(timeline().textContent).toContain('Ticket created');
      expect(timeline().textContent).not.toContain('Demo Agent');
    });

    it('removes loaded staff activity while a replacement customer timeline is pending', async () => {
      auth.signIn('Manager');
      getTimeline.mockReturnValueOnce(of([assignmentEvent, internalEvent]));
      const customerActivity = new Subject<TicketAuditEventDto[]>();
      getTimeline.mockReturnValue(customerActivity);
      await render();
      expect(timeline().textContent).toContain('Internal investigation');

      auth.signIn('Customer');
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(timeline().textContent).toContain('Loading activity');
      expect(element().textContent).not.toContain('Internal investigation');
      expect(element().textContent).not.toContain('VPN specialist');
      customerActivity.next([{ ...assignmentEvent, note: null }]);
      harness.detectChanges();
      expect(timeline().textContent).toContain('Demo Agent');
      expect(getTimeline).toHaveBeenCalledTimes(2);
    });

    it('clears staff activity and cancels a refresh when the session becomes a customer', async () => {
      auth.signIn('Manager');
      getTimeline.mockReturnValueOnce(of([assignmentEvent, internalEvent]));
      const pending = new Subject<TicketAuditEventDto[]>();
      getTimeline.mockReturnValueOnce(pending);
      getTimeline.mockReturnValue(of([createdEvent, assignmentEvent]));
      await render();
      expect(timeline().textContent).toContain('Internal investigation');

      refreshActivity();
      expect(pending.observed).toBe(true);
      auth.signIn('Customer');
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(pending.observed).toBe(false);
      pending.next([internalEvent]);
      harness.detectChanges();
      expect(getTimeline).toHaveBeenCalledTimes(3);
      expect(timeline().textContent).not.toContain('Internal investigation');
      expect(timeline().textContent).not.toContain('VPN specialist');
      expect(timeline().textContent).toContain('Demo Agent');
    });
  });

  describe('ticket handover', () => {
    const assigned: TicketDetailDto = {
      ...ticket, assignedToId: 'agent-id', assignedToName: 'Demo Agent',
      rowVersion: freshTicket.rowVersion
    };
    const response: TicketHandoverDto = {
      id: 7, fromUserId: null, fromUserName: null,
      toUserId: 'agent-id', toUserName: 'Demo Agent',
      performedByUserId: 'manager-id', performedByUserName: 'Demo Manager',
      occurredAt: '2026-12-18T08:30:00Z', reason: 'VPN specialist', ticket: assigned
    };

    beforeEach(() => {
      auth.signIn('Manager');
      handover.mockReturnValue(of(response));
    });

    function openPanel(): void {
      find<HTMLButtonElement>('#open-handover').click();
      harness.detectChanges();
    }

    function fillPanel(reason = '  VPN specialist  ', name = 'Demo Agent'): void {
      selectOption('#handover-recipient', name);
      const input = find<HTMLTextAreaElement>('#handover-reason');
      input.value = reason;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      harness.detectChanges();
    }

    function send(): void {
      find<HTMLFormElement>('app-ticket-handover form')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      harness.detectChanges();
    }

    it('assigns on demand and uses the returned version on the next edit', async () => {
      await render();
      expect(getAssignees).not.toHaveBeenCalled();
      expect(getTimeline).toHaveBeenCalledOnce();
      getTimeline.mockReturnValue(of([createdEvent, assignmentEvent]));
      openPanel();
      fillPanel();
      send();
      expect(getTimeline).toHaveBeenCalledTimes(2);
      expect(find('app-ticket-timeline').textContent).toContain('VPN specialist');
      expect(handover).toHaveBeenCalledExactlyOnceWith(ticket.id, {
        toUserId: 'agent-id', reason: 'VPN specialist', rowVersion: ticket.rowVersion
      });
      expect(find('.success-panel').textContent).toContain('Demo Agent');
      selectOption('#edit-priority', 'Medium');
      submit();
      expect(update).toHaveBeenCalledWith(ticket.id, {
        priorityId: 2, rowVersion: assigned.rowVersion
      });
    });

    it('excludes the current owner and removes the action after an agent transfers ownership', async () => {
      auth.signIn('Agent');
      getById.mockReturnValue(of(assigned));
      getAssignees.mockReturnValue(of([...assignees, { id: 'manager-id', name: 'Demo Manager' }]));
      handover.mockReturnValue(of({
        ...response, fromUserId: 'agent-id', fromUserName: 'Demo Agent',
        toUserId: 'manager-id', toUserName: 'Demo Manager',
        performedByUserId: 'agent-id', performedByUserName: 'Demo Agent',
        ticket: { ...ticket, assignedToId: 'manager-id', assignedToName: 'Demo Manager', handoverCount: 1 }
      }));
      await render();
      openPanel();
      expect(find('#handover-recipient').textContent).not.toContain('Demo Agent');
      fillPanel('Escalation', 'Demo Manager');
      send();
      expect(find('.success-panel').textContent).toContain('Demo Manager');
      expect(element().querySelector('#open-handover')).toBeNull();
    });

    it.each(['Agent', 'Customer'] as const)('hides assignment of an unassigned ticket for %s', async role => {
      auth.signIn(role);
      await render();
      expect(element().querySelector('#open-handover')).toBeNull();
      expect(getAssignees).not.toHaveBeenCalled();
    });

    it('protects unsaved ticket edits', async () => {
      auth.signIn('Admin');
      await render();
      enterTitle('My draft');
      harness.detectChanges();
      expect(find<HTMLButtonElement>('#open-handover').disabled).toBe(true);
      expect(getAssignees).not.toHaveBeenCalled();
    });

    it('recovers from a failed lookup and rejects blank reasons', async () => {
      getAssignees.mockReturnValueOnce(throwError(() => new Error('Offline')));
      await render();
      openPanel();
      find<HTMLButtonElement>('app-ticket-handover .notice button').click();
      harness.detectChanges();
      fillPanel('   ');
      send();
      expect(find('#reason-error').textContent).toContain('Enter a reason');
      expect(handover).not.toHaveBeenCalled();
    });

    it('blocks duplicate handovers and PATCH while ownership is changing', async () => {
      const pending = new Subject<TicketHandoverDto>();
      handover.mockReturnValue(pending);
      await render();
      openPanel();
      fillPanel();
      send();
      send();
      find<HTMLFormElement>('form[aria-busy="false"]').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true })
      );
      expect(handover).toHaveBeenCalledOnce();
      expect(getTimeline).toHaveBeenCalledOnce();
      expect(update).not.toHaveBeenCalled();
      expect(find<HTMLButtonElement>('.page-header button').disabled).toBe(true);
      pending.complete();
      harness.detectChanges();
      expect(find('.ticket-detail-save-recovery')).toBeTruthy();
    });

    it('retains the reason on a rejected submission and allows correction', async () => {
      handover.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
        status: 400, error: { detail: 'Choose a different recipient.' }
      })));
      await render();
      openPanel();
      fillPanel();
      send();
      expect(find('app-ticket-handover [role="alert"]').textContent).toContain('Choose');
      expect(find<HTMLTextAreaElement>('#handover-reason').value.trim()).toBe('VPN specialist');
      send();
      expect(find('.success-panel')).toBeTruthy();
    });

    it.each([409, 403])('requires reload after HTTP %i', async status => {
      handover.mockReturnValue(throwError(() => new HttpErrorResponse({ status })));
      await render();
      openPanel();
      fillPanel();
      send();
      expect(find<HTMLFieldSetElement>('app-ticket-handover fieldset').disabled).toBe(true);
      expect(getTimeline).toHaveBeenCalledOnce();
      reloadConflict();
      expect(element().querySelector('app-ticket-handover')).toBeNull();
      expect(getById).toHaveBeenCalledTimes(2);
    });

    it('locks both forms when the response contains another ticket', async () => {
      handover.mockReturnValue(of({ ...response, ticket: { ...assigned, id: 2 } }));
      await render();
      openPanel();
      fillPanel();
      send();
      expect(find('.ticket-detail-save-recovery')).toBeTruthy();
      expect(element().querySelectorAll('fieldset:disabled')).toHaveLength(2);
    });

    it('ignores a late handover from the previous session', async () => {
      const pending = new Subject<TicketHandoverDto>();
      handover.mockReturnValue(pending);
      await render();
      openPanel();
      fillPanel();
      send();
      auth.signIn('Customer');
      pending.next(response);
      harness.detectChanges();
      expect(element().querySelector('.success-panel')).toBeNull();
      expect(element().querySelector('app-ticket-handover')).toBeNull();
      expect(element().textContent).not.toContain('Demo Agent');
    });
  });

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
    expect(getTimeline).not.toHaveBeenCalled();
    expect(element().textContent).toContain('Invalid ticket ID.');
  });

  it('handles inaccessible or nonexistent tickets without showing edit controls', async () => {
    getById.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    await render();
    expect(element().textContent).toContain('Ticket not found or unavailable.');
    expect(element().querySelector('form')).toBeNull();
    expect(getLookups).not.toHaveBeenCalled();
  });

  describe('ticket ownership boundaries', () => {
    it.each([
      { role: 'Customer', ownerId: 'another-customer', scenario: 'another customer' },
      { role: 'Customer', ownerId: '', scenario: 'an invalid creator' },
      { role: 'Agent', ownerId: '', scenario: 'an invalid creator' },
      { role: 'Manager', ownerId: '', scenario: 'an invalid creator' },
      { role: 'Admin', ownerId: '', scenario: 'an invalid creator' }
    ] as const)(
      'hides a ticket from $role when the response contains $scenario',
      async ({ role, ownerId }) => {
        auth.signIn(role);

        const inaccessibleTicket: TicketDetailDto = {
          ...ticket,
          createdById: ownerId,
          title: 'Inaccessible ticket title',
          description: 'Inaccessible ticket description',
          createdByName: 'Inaccessible ticket creator'
        };

        getById.mockReturnValueOnce(of(inaccessibleTicket));

        await render();

        expect(getById).toHaveBeenCalledExactlyOnceWith(ticket.id);
        expect(element().textContent).toContain('Ticket not found or unavailable.');

        for (const value of [
          inaccessibleTicket.ticketNumber,
          inaccessibleTicket.title,
          inaccessibleTicket.description,
          inaccessibleTicket.createdByName
        ]) {
          expect(element().textContent).not.toContain(value);
        }

        expect(element().querySelector('form')).toBeNull();
        expect(element().querySelector('.state-panel button')).toBeNull();
        expect(getLookups).not.toHaveBeenCalled();
        expect(getAssignees).not.toHaveBeenCalled();
        expect(getTimeline).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      }
    );

    it.each([
      { role: 'Customer', ownerId: 'another-customer' },
      { role: 'Admin', ownerId: '' }
    ] as const)(
      'rejects an inaccessible PATCH snapshot for $role and requires reload',
      async ({ role, ownerId }) => {
        auth.signIn(role);

        const inaccessibleTicket: TicketDetailDto = {
          ...freshTicket,
          createdById: ownerId,
          title: 'Inaccessible ticket title',
          description: 'Inaccessible ticket description',
          createdByName: 'Inaccessible ticket creator'
        };

        update.mockReturnValueOnce(of(inaccessibleTicket));

        await render();
        enterTitle('My draft');
        submit();

        expect(update).toHaveBeenCalledExactlyOnceWith(ticket.id, {
          title: 'My draft',
          rowVersion: ticket.rowVersion
        });

        expect(element().textContent).toContain(
          'The server returned an unexpected update response.'
        );
        expect(element().textContent).not.toContain('Ticket updated successfully.');

        for (const value of [
          inaccessibleTicket.title,
          inaccessibleTicket.description,
          inaccessibleTicket.createdByName
        ]) {
          expect(element().textContent).not.toContain(value);
        }

        // Retain only the previously accepted snapshot and draft.
        expect(find<HTMLElement>('#page-title').textContent?.trim()).toBe(ticket.title);
        expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
        expect(editControl('description').value).toBe(ticket.description);
        expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(true);
        expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);

        submit();
        expect(update).toHaveBeenCalledOnce();
        expect(getById).toHaveBeenCalledOnce();

        getById.mockReturnValueOnce(of(freshTicket));
        find<HTMLButtonElement>('.ticket-detail-save-recovery button').click();
        harness.detectChanges();

        expect(getById).toHaveBeenCalledTimes(2);
        expect(getLookups).toHaveBeenCalledTimes(2);
        expect(element().querySelector('.ticket-detail-save-recovery')).toBeNull();
        expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
        expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(false);
        expect(update).toHaveBeenCalledOnce();

        submit();
        expect(update).toHaveBeenCalledOnce();
      }
    );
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
    auth.signIn(userRole);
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
  auth.signIn('Admin');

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
  auth.signIn('Agent');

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

    const refresh = harness.routeDebugElement?.query(By.css('.page-header button'));
    if (!refresh) {
      throw new Error('Refresh button is not rendered.');
    }

    // Invoke the bound handler directly to verify the reload guard as well.
    refresh.triggerEventHandler('click', new MouseEvent('click'));
    harness.detectChanges();
    expect(getById).toHaveBeenCalledOnce();

    submit();
    expect(update).toHaveBeenCalledOnce();
    response.next(freshTicket);
    response.complete();
    harness.detectChanges();
    expect(element().textContent).toContain('Ticket updated successfully.');
  });

  describe('mutation response lifecycle', () => {
    it('requires authoritative recovery when a PATCH completes without a response', async () => {
      const response = new Subject<TicketDetailDto>();
      update.mockReturnValueOnce(response);

      await render();
      enterTitle('My draft');
      submit();

      expect(find<HTMLFormElement>('form').getAttribute('aria-busy')).toBe('true');

      response.complete();
      harness.detectChanges();

      expect(element().textContent).toContain('The update could not be confirmed.');
      expect(element().querySelector('.ticket-detail-save-recovery')).not.toBeNull();
      expect(element().querySelector('.success-panel')).toBeNull();
      expect(find<HTMLFormElement>('form').getAttribute('aria-busy')).toBe('false');
      expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(true);
      expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
      expect(find<HTMLButtonElement>('.page-header button').disabled).toBe(false);
      expect(find<HTMLElement>('#page-title').textContent?.trim()).toBe(ticket.title);
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');

      submit();
      expect(update).toHaveBeenCalledOnce();
      expect(getById).toHaveBeenCalledOnce();

      // A failed recovery read must not make the previous snapshot editable.
      getById.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })));
      find<HTMLButtonElement>('.ticket-detail-save-recovery button').click();
      harness.detectChanges();

      expect(getById).toHaveBeenCalledTimes(2);
      expect(element().textContent).toContain('Ticket data is not currently loaded.');
      expect(element().querySelector('form')).toBeNull();
      expect(getLookups).toHaveBeenCalledOnce();
      expect(update).toHaveBeenCalledOnce();

      getById.mockReturnValueOnce(of(freshTicket));
      find<HTMLButtonElement>('.ticket-detail-load-recovery button').click();
      harness.detectChanges();

      expect(getById).toHaveBeenCalledTimes(3);
      expect(getLookups).toHaveBeenCalledTimes(2);
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
      expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(false);
      expect(update).toHaveBeenCalledOnce();

      const saved = { ...freshTicket, title: 'Reviewed edit', rowVersion: 'AAAAAAAAB9U=' };
      update.mockReturnValueOnce(of(saved));
      enterTitle(saved.title);
      submit();

      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenNthCalledWith(2, freshTicket.id, {
        title: saved.title,
        rowVersion: freshTicket.rowVersion
      });
      expect(element().textContent).toContain('Ticket updated successfully.');
    });

    it('retains the recovery lock after an invalid first PATCH response', async () => {
      const response = new Subject<TicketDetailDto>();
      const teardown = vi.fn();
      update.mockReturnValueOnce(new Observable<TicketDetailDto>(subscriber => {
        const subscription = response.subscribe(subscriber);

        return () => {
          subscription.unsubscribe();
          teardown();
        };
      }));

      await render();
      enterTitle('My draft');
      submit();

      expect(teardown).not.toHaveBeenCalled();

      response.next({ ...freshTicket, rowVersion: 'invalid' });
      harness.detectChanges();

      expect(element().textContent).toContain('The server returned an unexpected update response.');
      expect(element().querySelector('.ticket-detail-save-recovery')).not.toBeNull();
      expect(teardown).toHaveBeenCalledOnce();

      // A subsequent emission from the same save must not replace its first outcome.
      response.next(freshTicket);
      response.complete();
      harness.detectChanges();

      expect(element().querySelector('.success-panel')).toBeNull();
      expect(element().querySelector('.ticket-detail-save-recovery')).not.toBeNull();
      expect(find<HTMLElement>('#page-title').textContent?.trim()).toBe(ticket.title);
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
      expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(true);
      expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);

      submit();
      expect(update).toHaveBeenCalledOnce();
      expect(getById).toHaveBeenCalledOnce();

      getById.mockReturnValueOnce(of(freshTicket));
      find<HTMLButtonElement>('.ticket-detail-save-recovery button').click();
      harness.detectChanges();

      expect(getById).toHaveBeenCalledTimes(2);
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
      expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(false);
      expect(update).toHaveBeenCalledOnce();
      expect(teardown).toHaveBeenCalledOnce();
    });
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

  async function settleSessionChange(): Promise<void> {
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  describe('session-scoped ticket loading', () => {
    it('skips ticket and lookup requests without an active session', async () => {
      await auth.logout();
      await render();

      expect(getById).not.toHaveBeenCalled();
      expect(getLookups).not.toHaveBeenCalled();
      expect(getTimeline).not.toHaveBeenCalled();
      expect(element().querySelector('form')).toBeNull();
      expect(element().textContent).toContain('Ticket data is not currently loaded.');
    });

    it('cancels the pending GET and reloads once for another customer', async () => {
      const cancelled = vi.fn();
      getById.mockReturnValueOnce(new Observable<TicketDetailDto>(() => cancelled));
      getById.mockReturnValueOnce(of({
        ...ticket,
        createdById: 'customer-2',
        title: 'Second customer ticket'
      }));

      await render();
      expect(getById).toHaveBeenCalledTimes(1);

      auth.signIn('Customer', 'customer-2');
      await settleSessionChange();

      expect(cancelled).toHaveBeenCalledOnce();
      expect(getById).toHaveBeenCalledTimes(2);
      expect(getById).toHaveBeenLastCalledWith(ticket.id);
      expect(getLookups).toHaveBeenCalledOnce();
      expect(find<HTMLInputElement>('#edit-title-input').value)
        .toBe('Second customer ticket');
    });

    it('does not show a previous customer ticket when a new session receives it again', async () => {
      await render();
      enterTitle('Previous customer draft');

      const title = editControl('title');

      // The mock deliberately returns the original customer's snapshot again.
      auth.signIn('Customer', 'customer-2');
      await settleSessionChange();

      expect(getById).toHaveBeenCalledTimes(2);
      expect(getById).toHaveBeenLastCalledWith(ticket.id);
      expect(getLookups).toHaveBeenCalledOnce();
      expect(element().textContent).toContain('Ticket not found or unavailable.');
      expect(element().textContent).not.toContain(ticket.ticketNumber);
      expect(element().textContent).not.toContain(ticket.title);
      expect(element().textContent).not.toContain(ticket.description);
      expect(element().textContent).not.toContain(ticket.createdByName);
      expect(element().querySelector('form')).toBeNull();
      expect(title.value).toBe('');
      expect(title.disabled).toBe(true);
      expect(update).not.toHaveBeenCalled();
    });

    it('cancels pending lookups when the same account reauthenticates', async () => {
      const cancelled = vi.fn();
      getLookups.mockReturnValueOnce(new Observable<LookupsResponseDto>(() => cancelled));
      getById.mockReturnValueOnce(of(ticket)).mockReturnValueOnce(of(freshTicket));

      await render();
      expect(getLookups).toHaveBeenCalledOnce();

      auth.signIn('Customer');
      await settleSessionChange();

      expect(cancelled).toHaveBeenCalledOnce();
      expect(getById).toHaveBeenCalledTimes(2);
      expect(getLookups).toHaveBeenCalledTimes(2);
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
    });

    it('cancels a pending GET on logout without issuing a replacement', async () => {
      const cancelled = vi.fn();
      getById.mockReturnValue(new Observable<TicketDetailDto>(() => cancelled));
      await render();

      await auth.logout();
      await settleSessionChange();

      expect(cancelled).toHaveBeenCalledOnce();
      expect(getById).toHaveBeenCalledTimes(1);
      expect(getLookups).not.toHaveBeenCalled();
      expect(element().querySelector('form')).toBeNull();
      expect(element().textContent).not.toContain(ticket.ticketNumber);
    });

    it('blocks stale lookup requests before the new session emission', async () => {
      const pending = new Subject<TicketDetailDto>();
      getById.mockReturnValueOnce(pending).mockReturnValueOnce(of(freshTicket));
      await render();

      auth.signIn('Customer');
      pending.next(ticket);
      pending.complete();
      expect(getLookups).not.toHaveBeenCalled();

      await settleSessionChange();

      expect(getById).toHaveBeenCalledTimes(2);
      expect(getLookups).toHaveBeenCalledOnce();
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
    });

    it.each(['success', 'error'] as const)(
      'hides the ticket if the session expires during lookup %s',
      async outcome => {
        const pending = new Subject<LookupsResponseDto>();
        getLookups.mockReturnValueOnce(pending);
        await render();
        expect(getLookups).toHaveBeenCalledOnce();

        // Simulate expiry before the scheduled logout clears the session signal.
        const guard = vi.spyOn(auth, 'isCurrentSession').mockReturnValue(false);
        try {
          if (outcome === 'success') {
            pending.next(lookups);
            pending.complete();
          } else {
            pending.error(new Error('Lookup failed'));
          }

          harness.detectChanges();
          expect(element().textContent).toContain('Ticket data is not currently loaded.');
          expect(element().textContent).not.toContain(ticket.ticketNumber);
          expect(element().querySelector('form')).toBeNull();
        } finally {
          guard.mockRestore();
        }
      }
    );

    it.each(['customer-id', 'customer-2'] as const)(
      'clears the rendered ticket and draft when a new session begins for %s',
      async userId => {
        await render();

        const title = editControl('title');
        const description = editControl('description');
        const category = editControl('categoryId');
        const priority = editControl('priorityId');
        const status = editControl('status');
        const controls = [title, description, category, priority, status];

        enterTitle('Previous session draft');
        description.setValue('Previous draft description');
        category.setValue(1);
        priority.setValue(2);
        title.markAsTouched();
        title.setErrors({ serverError: 'Previous validation error' });

        expect(title.dirty).toBe(true);
        expect(title.touched).toBe(true);
        expect(title.getError('serverError')).toBe('Previous validation error');

        const pending = new Subject<TicketDetailDto>();
        getById.mockReturnValueOnce(pending);

        auth.signIn('Customer', userId);
        await settleSessionChange();

        expect(getById).toHaveBeenCalledTimes(2);
        expect(getLookups).toHaveBeenCalledOnce();
        expect(element().textContent).toContain('Loading ticket');
        expect(element().textContent).not.toContain(ticket.title);
        expect(element().textContent).not.toContain(ticket.description);
        expect(element().textContent).not.toContain(ticket.createdByName);
        expect(element().querySelector('form')).toBeNull();

        // The backing form must also be cleared; hiding its DOM is not enough.
        expect(controls.map(control => control.value)).toEqual(['', '', 0, 0, 'New']);
        for (const control of controls) {
          expect(control.disabled).toBe(true);
          expect(control.pristine).toBe(true);
          expect(control.untouched).toBe(true);
          expect(control.errors).toBeNull();
        }

        const nextTicket: TicketDetailDto = {
          ...freshTicket,
          createdById: userId,
          createdByName: 'Current customer',
          description: 'Current ticket description'
        };

        pending.next(nextTicket);
        pending.complete();
        await settleSessionChange();

        expect(getLookups).toHaveBeenCalledTimes(2);
        expect(element().textContent).toContain(nextTicket.createdByName);
        expect(element().textContent).toContain(nextTicket.description);
        expect(find<HTMLInputElement>('#edit-title-input').value).toBe(nextTicket.title);
        expect(editControl('description').value).toBe(nextTicket.description);
        expect(editControl('categoryId').value).toBe(nextTicket.categoryId);
        expect(editControl('priorityId').value).toBe(nextTicket.priorityId);
        expect(editControl('title').enabled).toBe(true);
        expect(editControl('title').pristine).toBe(true);
        expect(editControl('status').disabled).toBe(true);
        expect(element().textContent).not.toContain('Previous validation error');

        // No draft from the previous session may be replayed.
        submit();
        expect(update).not.toHaveBeenCalled();
        expect(element().textContent).toContain('No changes to save.');
      }
    );

    it('clears the rendered ticket and draft on logout without reloading', async () => {
      await render();
      enterTitle('Previous session draft');
      const title = editControl('title');

      await auth.logout();
      await settleSessionChange();

      expect(getById).toHaveBeenCalledOnce();
      expect(getLookups).toHaveBeenCalledOnce();
      expect(element().textContent).toContain('Ticket data is not currently loaded.');
      expect(element().textContent).not.toContain(ticket.ticketNumber);
      expect(element().textContent).not.toContain(ticket.description);
      expect(element().querySelector('form')).toBeNull();
      expect(title.value).toBe('');
      expect(title.disabled).toBe(true);
      expect(title.pristine).toBe(true);
      expect(update).not.toHaveBeenCalled();
    });

    it('rejects submission from the previous rendered view before the session emission', async () => {
      await render();
      enterTitle('Previous session draft');
      const form = find<HTMLFormElement>('form');

      auth.signIn('Customer', 'customer-2');

      // Dispatch before change detection or waiting for the new session emission.
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

      expect(getById).toHaveBeenCalledOnce();
      expect(update).not.toHaveBeenCalled();

      getById.mockReturnValueOnce(of({
        ...freshTicket,
        createdById: 'customer-2'
      }));
      await settleSessionChange();

      expect(getById).toHaveBeenCalledTimes(2);
      expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
      expect(update).not.toHaveBeenCalled();
    });

    it('skips refresh through an obsolete session before the new emission', async () => {
      await render();
      const refresh = find<HTMLButtonElement>('.page-header button');

      auth.signIn('Customer');
      refresh.click();
      expect(getById).toHaveBeenCalledTimes(1);

      await settleSessionChange();

      expect(getById).toHaveBeenCalledTimes(2);
      expect(getLookups).toHaveBeenCalledTimes(2);
    });
  });

  describe('session-scoped ticket saves', () => {
    async function startPendingSave(response: Observable<TicketDetailDto>): Promise<void> {
      update.mockReturnValueOnce(response);
      await render();

      enterTitle('Original session draft');
      submit();

      expect(update).toHaveBeenCalledExactlyOnceWith(ticket.id, {
        title: 'Original session draft',
        rowVersion: ticket.rowVersion
      });
      expect(find<HTMLFormElement>('form').getAttribute('aria-busy')).toBe('true');
      expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
    }

    it.each(['success', 'validation error'] as const)(
      'ignores a late PATCH %s before same-account reauthentication emits',
      async outcome => {
        const pending = new Subject<TicketDetailDto>();
        await startPendingSave(pending);
        const title = editControl('title');
        expect(title.errors).toBeNull();
        getById.mockReturnValueOnce(of(freshTicket));

        // Same role and user ID, but a new session. Deliver the response
        // before change detection can cancel the old subscription.
        auth.signIn('Customer');

        if (outcome === 'success') {
          pending.next({ ...freshTicket, title: 'Obsolete response' });
          pending.complete();
        } else {
          pending.error(new HttpErrorResponse({
            status: 400,
            statusText: 'Bad Request',
            error: { errors: { title: ['Obsolete validation error'] } }
          }));
        }

        // A later form reset would otherwise mask a stale callback.
        expect(getById).toHaveBeenCalledOnce();
        expect(title.value).toBe('Original session draft');
        expect(title.errors).toBeNull();

        await settleSessionChange();

        expect(getById).toHaveBeenCalledTimes(2);
        expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
        expect(element().querySelector('.success-panel')).toBeNull();
        expect(element().querySelector('[data-server-error]')).toBeNull();
        expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(false);
        expect(update).toHaveBeenCalledOnce();
      }
    );

    it.each([
      { scenario: 'same-account reauthentication', userId: 'customer-id' },
      { scenario: 'a same-role account switch', userId: 'customer-2' }
    ])('cancels the pending PATCH on $scenario and scopes the next edit to the new load',
      async ({ userId }) => {
        const cancelled = vi.fn();
        await startPendingSave(new Observable<TicketDetailDto>(() => cancelled));
        expect(cancelled).not.toHaveBeenCalled();

        const reloaded = { ...freshTicket, createdById: userId };
        getById.mockReturnValueOnce(of(reloaded));
        auth.signIn('Customer', userId);
        await settleSessionChange();

        expect(cancelled).toHaveBeenCalledOnce();
        expect(getById).toHaveBeenCalledTimes(2);
        expect(find<HTMLInputElement>('#edit-title-input').value).toBe(reloaded.title);
        expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(false);
        expect(update).toHaveBeenCalledOnce();

        const saved = { ...reloaded, title: 'Reviewed edit', rowVersion: 'AAAAAAAAB9U=' };
        update.mockReturnValueOnce(of(saved));
        enterTitle(saved.title);
        submit();

        expect(update).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenNthCalledWith(2, reloaded.id, {
          title: saved.title,
          rowVersion: reloaded.rowVersion
        });
        expect(element().textContent).toContain('Ticket updated successfully.');
      }
    );

    it('cancels a pending PATCH on logout and clears the draft without another GET', async () => {
      const cancelled = vi.fn();
      await startPendingSave(new Observable<TicketDetailDto>(() => cancelled));
      const title = editControl('title');
      expect(cancelled).not.toHaveBeenCalled();

      await auth.logout();
      await settleSessionChange();

      expect(cancelled).toHaveBeenCalledOnce();
      expect(title.value).toBe('');
      expect(title.disabled).toBe(true);
      expect(element().querySelector('form')).toBeNull();
      expect(element().textContent).not.toContain(ticket.ticketNumber);
      expect(element().textContent).toContain('Ticket data is not currently loaded.');
      expect(getById).toHaveBeenCalledOnce();
      expect(update).toHaveBeenCalledOnce();
    });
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
      auth.signIn(userRole);

      await render();

      expect(editControl('title').disabled).toBe(true);
      expect(editControl('description').disabled).toBe(true);

      expect(editControl('categoryId').enabled).toBe(true);
      expect(editControl('priorityId').enabled).toBe(true);
      expect(editControl('status').enabled).toBe(true);
    }
  );

  it('enables all supported controls for an Admin on a new ticket', async () => {
    auth.signIn('Admin');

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
      auth.signIn(userRole);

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
      auth.signIn('Agent');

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
      auth.signIn('Agent');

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
      auth.signIn('Agent');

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
    auth.signIn('Agent');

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
    auth.signIn('Admin');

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
    auth.signIn('Agent');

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
    auth.signIn('Agent');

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
      auth.signIn('Agent');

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
