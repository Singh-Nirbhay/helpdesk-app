import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../../../environments/environment';
import { AuthService } from '../../../../core/services/auth.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { authInterceptor } from '../../../../core/interceptors/auth.interceptor';
import { errorInterceptor } from '../../../../core/interceptors/error.interceptor';
import type { AppRole } from '../../../../core/models/auth.models';
import type { TicketDetailDto, LookupsResponseDto } from '../../models/ticket.models';
import { TicketDetail } from './ticket-detail';
import { createTicketDetailAuthStub } from './ticket-detail.auth.stub';

const apiUrl = environment.apiUrl.replace(/\/+$/, '');
const ticketUrl = `${apiUrl}/tickets/1`;
const timelineUrl = `${ticketUrl}/timeline`;
const lookupsUrl = `${apiUrl}/lookups`;
const assigneesUrl = `${lookupsUrl}/assignees`;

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
  ...ticket, title: 'Saved title', rowVersion: 'AAAAAAAAB9Q='
};
const lookups: LookupsResponseDto = {
  categories: [{ id: 1, name: 'General' }, { id: 2, name: 'Technical' }],
  priorities: [{ id: 2, name: 'Medium' }, { id: 3, name: 'High' }]
};

describe('TicketDetail error ownership', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  let notifications: NotificationService;
  let auth: ReturnType<typeof createTicketDetailAuthStub>;
  const logout = vi.fn<() => Promise<boolean>>();

  beforeEach(() => {
    auth = createTicketDetailAuthStub();
    logout.mockReset();
    logout.mockImplementation(auth.logout);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'tickets/:id', component: TicketDetail }]),
        { provide: AuthService, useValue: { ...auth, logout } },
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting()
      ]
    });
    http = TestBed.inject(HttpTestingController);
    notifications = TestBed.inject(NotificationService);
  });

  afterEach(() => http.verify());

  async function render(userRole: AppRole = 'Customer'): Promise<void> {
    auth.signIn(userRole);
    harness = await RouterTestingHarness.create('/tickets/1');
    harness.detectChanges();
  }

  function element(): HTMLElement {
    const page = harness.routeNativeElement;
    if (!page) throw new Error('Ticket detail route is not rendered.');
    return page;
  }

  function find<T extends HTMLElement>(selector: string): T {
    const target = element().querySelector<T>(selector);
    if (!target) throw new Error(`Missing element: ${selector}`);
    return target;
  }
  function completeLoad(
    value: TicketDetailDto = ticket,
    lookupExpectation: 'required' | 'not-requested' = 'required'
  ): void {
    http.expectOne({
      method: 'GET',
      url: ticketUrl
    }).flush(value);

    if (lookupExpectation === 'required') {
      http.expectOne({
        method: 'GET',
        url: lookupsUrl
      }).flush(lookups);
    } else {
      http.expectNone(lookupsUrl);
    }

    http.expectNone(assigneesUrl);

    harness.detectChanges();
    completeTimeline();
  }

  function completeTimeline(): void {
    http.expectOne({ method: 'GET', url: timelineUrl }).flush([]);
    harness.detectChanges();
  }

  async function renderReady(
    userRole: AppRole = 'Customer', snapshot: TicketDetailDto = ticket
  ): Promise<void> {
    await render(userRole);
    completeLoad(snapshot);
  }

  function enterTitle(value: string): void {
    const input = find<HTMLInputElement>('#edit-title-input');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    harness.detectChanges();
  }

  function selectOption(selector: string, label: string): void {
    const select = find<HTMLSelectElement>(selector);
    const option = Array.from(select.options).find(item => item.textContent?.trim() === label);
    if (!option) throw new Error(`Missing option: ${label}`);
    select.value = option.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    harness.detectChanges();
  }

  function submit(): void {
    find<HTMLFormElement>('form').dispatchEvent(new Event('submit', {
      bubbles: true, cancelable: true
    }));
    harness.detectChanges();
  }

  function failSave(status: number, body: object | null = null): void {
    http.expectOne({ method: 'PATCH', url: ticketUrl }).flush(body, {
      status, statusText: 'Request failed'
    });
    harness.detectChanges();
  }

  function localAlert(): HTMLElement | null {
    return element().querySelector('[role="alert"]');
  }

  function expectLocked(): void {
    expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(true);
    expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  }

  function expectNoPatch(): void {
    http.expectNone(request => request.method === 'PATCH');
  }

  it('delegates a timeline server error and recovers without resetting a draft', async () => {
    await renderReady();
    enterTitle('My draft');
    find<HTMLButtonElement>('app-ticket-timeline button').click();
    harness.detectChanges();
    http.expectOne(timelineUrl).flush({ traceId: 'trace-timeline' }, {
      status: 503, statusText: 'Unavailable'
    });
    harness.detectChanges();

    expect(notifications.notification()?.traceId).toBe('trace-timeline');
    expect(localAlert()).toBeNull();
    expect(find('app-ticket-timeline').textContent).toContain('Activity is not currently loaded');
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
    expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(false);

    notifications.dismiss();
    find<HTMLButtonElement>('app-ticket-timeline button').click();
    harness.detectChanges();
    completeTimeline();
    http.expectNone(ticketUrl);
    http.expectNone(lookupsUrl);
    expect(find('app-ticket-timeline').textContent).toContain('No activity');
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
  });

  it('keeps a forbidden timeline read local and does not reveal server details', async () => {
    await renderReady();
    find<HTMLButtonElement>('app-ticket-timeline button').click();
    harness.detectChanges();
    http.expectOne(timelineUrl).flush({ detail: 'Internal diagnostic' }, {
      status: 403, statusText: 'Forbidden'
    });
    harness.detectChanges();

    expect(notifications.notification()).toBeNull();
    expect(find('app-ticket-timeline').textContent).toContain('Activity is not available');
    expect(element().textContent).not.toContain('Internal diagnostic');
    expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(false);
  });

  it('delegates a failed ticket GET and recovers through Retry', async () => {
    await render();
    http.expectOne(ticketUrl).flush({ traceId: 'trace-load' }, { status: 503, statusText: 'Unavailable' });
    harness.detectChanges();
    expect(notifications.notification()?.traceId).toBe('trace-load');
    expect(localAlert()).toBeNull();
    expect(element().querySelector('form')).toBeNull();
    expect(element().querySelector('.ticket-detail-load-recovery')).not.toBeNull();
    find<HTMLButtonElement>('.ticket-detail-load-recovery button').click();
    completeLoad();
    expect(element().textContent).toContain('HD-0001');
    expect(element().querySelector('.ticket-detail-load-recovery')).toBeNull();
  });

  it.each([403, 404])('keeps ticket GET status %i local', async status => {
    await render();
    http.expectOne(ticketUrl).flush(null, { status, statusText: 'Request failed' });
    harness.detectChanges();
    expect(localAlert()?.textContent).toContain(status === 404 ? 'Ticket not found or unavailable.' : 'You cannot access this ticket.');
    expect(element().querySelector('form')).toBeNull();
    expect(notifications.notification()).toBeNull();
  });

  it('delegates ticket GET 401 to authInterceptor without another alert', async () => {
    await render();
    http.expectOne(ticketUrl).flush(null, { status: 401, statusText: 'Unauthorized' });
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(logout).toHaveBeenCalledOnce();
    expect(auth.sessionContext()).toBeNull();
    expect(localAlert()).toBeNull();
    expect(notifications.notification()).toBeNull();
    expect(element().querySelector('form')).toBeNull();
  });

  it('keeps metadata visible when edit lookups fail globally', async () => {
    await render();
    http.expectOne(ticketUrl).flush(ticket);
    http.expectOne(lookupsUrl).flush({ traceId: 'trace-options' }, { status: 500, statusText: 'Server Error' });
    harness.detectChanges();
    completeTimeline();
    expect(element().textContent).toContain('HD-0001');
    expect(element().querySelector('form')).toBeNull();
    expect(element().querySelector('.ticket-detail-options-recovery')).not.toBeNull();
    expect(localAlert()).toBeNull();
    expect(notifications.notification()?.traceId).toBe('trace-options');
    find<HTMLButtonElement>('.ticket-detail-options-recovery button').click();
    completeLoad();
    expect(element().querySelector('form')).not.toBeNull();
  });

  it('keeps a lookup permission failure local while retaining metadata', async () => {
    await render();
    http.expectOne(ticketUrl).flush(ticket);
    http.expectOne(lookupsUrl).flush(null, { status: 403, statusText: 'Forbidden' });
    harness.detectChanges();
    completeTimeline();
    expect(element().textContent).toContain('HD-0001');
    expect(element().querySelector('form')).toBeNull();
    expect(localAlert()?.textContent).toContain('You do not have permission to load ticket edit options.');
    expect(notifications.notification()).toBeNull();
    expect(element().querySelector('.ticket-detail-options-recovery')).toBeNull();
  });

it('keeps staff metadata editing independent of assignee lookup', async () => {
  await render('Agent');
  http.expectOne(ticketUrl).flush(ticket);

  http.expectOne({
    method: 'GET',
    url: lookupsUrl
  }).flush(lookups);

  http.expectNone(assigneesUrl);

  harness.detectChanges();
  completeTimeline();

  expect(element().textContent)
    .toContain('HD-0001');

  expect(element().querySelector('form'))
    .not.toBeNull();

  expect(element().querySelector('#edit-assignee'))
    .toBeNull();

  expect(
    element().querySelector(
      '.ticket-detail-options-recovery'
    )
  ).toBeNull();

  expect(localAlert()).toBeNull();
  expect(notifications.notification()).toBeNull();
});
  it.each([
    'Customer',
    'Agent',
    'Manager',
    'Admin'
  ] as const)(
    'keeps a closed ticket read-only without requesting edit lookups for %s',
    async userRole => {
      const closedTicket: TicketDetailDto = {
        ...ticket,
        status: 'Closed',
        closureType: 'CustomerVerified'
      };

      await render(userRole);
      completeLoad(closedTicket, 'not-requested');

      expect(element().textContent)
        .toContain(closedTicket.ticketNumber);

      expect(element().textContent)
        .toContain('Closed tickets cannot be modified.');

      expect(element().querySelector('form'))
        .toBeNull();

      expect(localAlert()).toBeNull();
      expect(notifications.notification()).toBeNull();

      expectNoPatch();
    }
  );
  it('maps submitted validation errors and saves with the same version after correction', async () => {
    await renderReady();
    enterTitle('My draft');
    submit();
    const first = http.expectOne({ method: 'PATCH', url: ticketUrl });
    expect(first.request.body).toEqual({ title: 'My draft', rowVersion: ticket.rowVersion });
    first.flush({ errors: { title: ['Title rejected.'] } }, { status: 400, statusText: 'Bad Request' });
    harness.detectChanges();
    expect(find('[data-server-error="title"]').textContent).toContain('Title rejected.');
    expect(localAlert()).toBeNull();
    expect(notifications.notification()).toBeNull();
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
    expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(false);
    submit();
    expectNoPatch();
    enterTitle('Saved title');
    expect(element().querySelector('[data-server-error="title"]')).toBeNull();
    submit();
    const second = http.expectOne({ method: 'PATCH', url: ticketUrl });
    expect(second.request.body).toEqual({ title: 'Saved title', rowVersion: ticket.rowVersion });
    second.flush(freshTicket);
    harness.detectChanges();
    completeTimeline();
    expect(element().textContent).toContain('Ticket updated successfully.');
  });

  it('maps description, category and priority errors to their submitted controls', async () => {
    await renderReady();
    const description = find<HTMLTextAreaElement>('#edit-description');
    description.value = 'Updated description';
    description.dispatchEvent(new Event('input', { bubbles: true }));
    selectOption('#edit-category', 'General');
    selectOption('#edit-priority', 'Medium');
    submit();
    const request = http.expectOne({ method: 'PATCH', url: ticketUrl });
    expect(request.request.body).toEqual({
      description: 'Updated description', categoryId: 1, priorityId: 2,
      rowVersion: ticket.rowVersion
    });
    request.flush({ errors: {
      description: ['Description rejected.'], categoryId: ['Invalid category.'],
      priorityId: ['Invalid priority.']
    } }, { status: 400, statusText: 'Bad Request' });
    harness.detectChanges();
    expect(find('[data-server-error="description"]').textContent).toContain('Description rejected.');
    expect(find('[data-server-error="categoryId"]').textContent).toContain('Invalid category.');
    expect(find('[data-server-error="priorityId"]').textContent).toContain('Invalid priority.');
    expect(localAlert()).toBeNull();
    expect(notifications.notification()).toBeNull();
    submit();
    expectNoPatch();
  });

it('keeps hidden and non-submitted fields out of inline validation', async () => {
  await renderReady('Agent', {
    ...ticket, assignedToId: 'agent-id', assignedToName: 'Demo Agent'
  });
  find<HTMLButtonElement>('#start-work').click();
  harness.detectChanges();

  const request = http.expectOne({
    method: 'PATCH',
    url: ticketUrl
  });

  expect(request.request.body).toStrictEqual({
  status: 'InProgress',
  rowVersion: ticket.rowVersion
});

  request.flush({
    errors: {
      title: ['Title is not editable.'],
      priorityId: ['Priority not submitted.'],
      status: ['Invalid status.'],
      assignedToId: ['Invalid assignee.'],
      rowVersion: ['Invalid version.'],
      request: ['Review the request.']
    }
  }, {
    status: 400,
    statusText: 'Bad Request'
  });

  harness.detectChanges();

  expect(element().querySelector('[data-server-error="status"]')).toBeNull();

  expect(localAlert()?.textContent)
    .toContain('Title is not editable.');

  expect(localAlert()?.textContent)
    .toContain('Priority not submitted.');

  expect(localAlert()?.textContent)
    .toContain('Invalid assignee.');

  expect(localAlert()?.textContent)
    .toContain('Invalid version.');

  expect(localAlert()?.textContent)
    .toContain('Review the request.');

  expect(localAlert()?.textContent)
    .toContain('Invalid status.');

  expect(
    element().querySelector(
      '[data-server-error="assignedToId"]'
    )
  ).toBeNull();

  expect(
    element().querySelector(
      '[data-server-error="priorityId"]'
    )
  ).toBeNull();

  expect(notifications.notification()).toBeNull();

  // The rejected command must not block a separate metadata update.
  selectOption('#edit-priority', 'Medium');

  submit();

  const corrected = http.expectOne({
    method: 'PATCH',
    url: ticketUrl
  });

  expect(corrected.request.body).toStrictEqual({
    priorityId: 2,
    rowVersion: ticket.rowVersion
  });

  corrected.flush({
    ...freshTicket,
    assignedToId: 'agent-id',
    assignedToName: 'Demo Agent',
    title: ticket.title,
    priorityId: 2,
    priorityName: 'Medium'
  });

  harness.detectChanges();
  completeTimeline();

  expect(element().textContent)
    .toContain('Ticket updated successfully.');
});
  it('preserves the existing local 409 conflict and reload requirement', async () => {
    await renderReady();
    enterTitle('My draft');
    submit();
    failSave(409);
    expect(element().querySelector('.conflict-panel')).not.toBeNull();
    expect(notifications.notification()).toBeNull();
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
    expectLocked();
    submit();
    expectNoPatch();
    expect(find<HTMLButtonElement>('.page-header button').disabled).toBe(false);
    find<HTMLButtonElement>('.page-header button').click();
    completeLoad(freshTicket);
    expect(element().querySelector('.conflict-panel')).toBeNull();
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe(freshTicket.title);
  });

  it('uses the shared uncertain-outcome recovery for Start Work', async () => {
    await renderReady('Manager', {
      ...ticket, assignedToId: 'manager-id', assignedToName: 'Demo Manager'
    });
    find<HTMLButtonElement>('#start-work').click();
    harness.detectChanges();
    const request = http.expectOne({ method: 'PATCH', url: ticketUrl });
    expect(request.request.body).toStrictEqual({
      status: 'InProgress', rowVersion: ticket.rowVersion
    });
    request.flush({ traceId: 'trace-start-work' }, {
      status: 503, statusText: 'Unavailable'
    });
    harness.detectChanges();
    expect(notifications.notification()?.traceId).toBe('trace-start-work');
    expect(find<HTMLButtonElement>('#start-work').disabled).toBe(true);
    expect(find<HTMLButtonElement>('#open-handover').disabled).toBe(true);
    expect(find('.ticket-detail-save-recovery')).toBeTruthy();
    expectNoPatch();

    find<HTMLButtonElement>('.ticket-detail-save-recovery button').click();
    completeLoad({
      ...freshTicket, status: 'InProgress',
      assignedToId: 'manager-id', assignedToName: 'Demo Manager'
    });
    expect(element().querySelector('#start-work')).toBeNull();
    expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(false);
  });

  it.each([500, 0, 408])('locks uncertain PATCH outcomes for status %i until reload', async status => {
    await renderReady();
    enterTitle('My draft');
    submit();
    if (status === 0) {
      http.expectOne({ method: 'PATCH', url: ticketUrl }).error(new ProgressEvent('error'));
      harness.detectChanges();
    } else {
      failSave(status, { traceId: 'trace-save' });
    }
    expect(element().querySelector('.ticket-detail-save-recovery')).not.toBeNull();
    if (status === 408) {
      expect(localAlert()?.textContent).toContain('The update could not be confirmed.');
      expect(notifications.notification()).toBeNull();
    } else {
      expect(localAlert()).toBeNull();
      expect(notifications.notification()).not.toBeNull();
      if (status === 500) expect(notifications.notification()?.traceId).toBe('trace-save');
    }
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
    expectLocked();
    notifications.dismiss();
    submit();
    expectNoPatch();
    find<HTMLButtonElement>('.ticket-detail-save-recovery button').click();
    completeLoad(freshTicket);
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('Saved title');
    enterTitle('Reviewed change');
    submit();
    const request = http.expectOne({ method: 'PATCH', url: ticketUrl });
    expect(request.request.body).toEqual({ title: 'Reviewed change', rowVersion: freshTicket.rowVersion });
    request.flush({ ...freshTicket, title: 'Reviewed change', rowVersion: 'AAAAAAAAB9U=' });
    harness.detectChanges();
    completeTimeline();
    expect(element().textContent).toContain('Ticket updated successfully.');
  });
  it('delegates handover 401 to authentication without a conflict notice', async () => {
    await renderReady('Manager');

    find<HTMLButtonElement>('#open-handover').click();
    harness.detectChanges();

    http.expectOne({
      method: 'GET',
      url: assigneesUrl
    }).flush([
      { id: 'agent-id', name: 'Demo Agent' }
    ]);

    harness.detectChanges();

    selectOption('#handover-recipient', 'Demo Agent');

    const reason = find<HTMLTextAreaElement>('#handover-reason');

    reason.value = 'Assign to VPN specialist';
    reason.dispatchEvent(new Event('input', { bubbles: true }));

    harness.detectChanges();

    find<HTMLFormElement>('app-ticket-handover form').dispatchEvent(
      new Event('submit', {
        bubbles: true,
        cancelable: true
      })
    );

    harness.detectChanges();

    const request = http.expectOne({
      method: 'POST',
      url: `${ticketUrl}/handover`
    });

    expect(request.request.body).toStrictEqual({
      toUserId: 'agent-id',
      reason: 'Assign to VPN specialist',
      rowVersion: ticket.rowVersion
    });

    request.flush(null, {
      status: 401,
      statusText: 'Unauthorized'
    });

    expect(logout).toHaveBeenCalledOnce();
    expect(auth.sessionContext()).toBeNull();

    harness.detectChanges();

    expect(element().querySelector('.conflict-panel')).toBeNull();
    expect(localAlert()).toBeNull();

    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(notifications.notification()).toBeNull();
    expect(element().querySelector('app-ticket-handover')).toBeNull();
    expect(element().querySelector('form')).toBeNull();
    expect(element().textContent).not.toContain(ticket.ticketNumber);

    http.expectNone(ticketUrl);
    http.expectNone(timelineUrl);
  });
  it.each([401, 403, 404])('preserves ownership of PATCH status %i', async status => {
    await renderReady();
    const activeContext = auth.sessionContext();
    enterTitle('My draft');
    submit();
    failSave(status);
    expect(notifications.notification()).toBeNull();
    if (status === 401) {
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(logout).toHaveBeenCalledOnce();
      expect(auth.sessionContext()).toBeNull();
      expect(localAlert()).toBeNull();
      expect(element().querySelector('form')).toBeNull();
      expect(element().textContent).not.toContain(ticket.ticketNumber);
      return;
    }

    expect(logout).not.toHaveBeenCalled();
    expect(auth.sessionContext()).toBe(activeContext);
    expect(localAlert()?.textContent).toContain(status === 403 ? 'You do not have permission to update this ticket.' : 'This ticket is no longer available.');
    expect(find<HTMLFieldSetElement>('form fieldset').disabled).toBe(false);
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
  });

  it('requires reload when a successful PATCH response lacks a usable version', async () => {
    await renderReady();
    enterTitle('My draft');
    submit();
    http.expectOne({ method: 'PATCH', url: ticketUrl }).flush({ ...freshTicket, rowVersion: 'invalid' });
    harness.detectChanges();
    expect(localAlert()?.textContent).toContain('unexpected update response');
    expect(element().querySelector('.ticket-detail-save-recovery')).not.toBeNull();
    expectLocked();
    expect(find<HTMLInputElement>('#edit-title-input').value).toBe('My draft');
    submit();
    expectNoPatch();
  });
});
