import {
  provideHttpClient,
  withInterceptors
} from '@angular/common/http';

import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { signal } from '@angular/core';

import {
  TestBed,
  type ComponentFixture
} from '@angular/core/testing';

import { provideRouter } from '@angular/router';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { environment } from '../../../../../environments/environment';

import { AuthService } from '../../../../core/services/auth.service';

import {
  NotificationService
} from '../../../../core/services/notification.service';

import {
  authInterceptor
} from '../../../../core/interceptors/auth.interceptor';

import {
  errorInterceptor
} from '../../../../core/interceptors/error.interceptor';

import type {
  LookupsResponseDto
} from '../../models/ticket.models';

import { TicketCreate } from './ticket-create';

const ticketsUrl = `${environment.apiUrl}/tickets`;
const lookupsUrl = `${environment.apiUrl}/lookups`;

const lookups: LookupsResponseDto = {
  categories: [
    { id: 1, name: 'General' },
    { id: 2, name: 'Technical' }
  ],
  priorities: [
    { id: 1, name: 'Low' },
    { id: 3, name: 'High' }
  ]
};

const validRequest = {
  title: 'VPN connection issue',
  description: 'Unable to connect to the company VPN.',
  categoryId: 2,
  priorityId: 3
};

describe('TicketCreate error ownership', () => {
  let fixture: ComponentFixture<TicketCreate>;
  let httpTesting: HttpTestingController;
  let notifications: NotificationService;

  const logout = vi.fn();

  function element(): HTMLElement {
    return fixture.nativeElement;
  }

  function find<T extends HTMLElement>(
    selector: string
  ): T {
    const target = element().querySelector<T>(selector);

    if (!target) {
      throw new Error(`Element not found: ${selector}`);
    }

    return target;
  }

  function localFormError(): HTMLElement | null {
    return element().querySelector(
      '#ticket-create-form-error'
    );
  }

  function lookupRecovery(): HTMLElement | null {
    return element().querySelector(
      '.ticket-create-lookup-recovery'
    );
  }

  function submissionRecovery(): HTMLElement | null {
    return element().querySelector(
      '.ticket-create-submission-recovery'
    );
  }

  function completeLookups(): void {
    httpTesting.expectOne({
      method: 'GET',
      url: lookupsUrl
    }).flush(lookups);

    fixture.detectChanges();
  }

  function enterText(
    field: string,
    value: string
  ): void {
    const input = find<
      HTMLInputElement | HTMLTextAreaElement
    >(`[formControlName="${field}"]`);

    input.value = value;

    input.dispatchEvent(
      new Event('input', { bubbles: true })
    );

    fixture.detectChanges();
  }

  function selectOption(
    field: string,
    label: string
  ): void {
    const select = find<HTMLSelectElement>(
      `select[formControlName="${field}"]`
    );

    const option = Array.from(select.options)
      .find(item => item.textContent?.trim() === label);

    if (!option) {
      throw new Error(`Option not found: ${label}`);
    }

    select.value = option.value;

    select.dispatchEvent(
      new Event('change', { bubbles: true })
    );

    fixture.detectChanges();
  }

  function fillValidForm(): void {
    enterText('title', validRequest.title);
    enterText('description', validRequest.description);

    selectOption('categoryId', 'Technical');
    selectOption('priorityId', 'High');
  }

  function submit(): void {
    find<HTMLFormElement>('form').dispatchEvent(
      new Event('submit', {
        bubbles: true,
        cancelable: true
      })
    );

    fixture.detectChanges();
  }

  function startCreation(): void {
    completeLookups();
    fillValidForm();
    submit();
  }

  function failCreation(
    status: number,
    body: object | null = null
  ): void {
    const request = httpTesting.expectOne({
      method: 'POST',
      url: ticketsUrl
    });

    expect(request.request.body).toEqual(validRequest);

    request.flush(body, {
      status,
      statusText: 'Request failed'
    });

    fixture.detectChanges();
  }

  function expectSubmissionUnlocked(): void {
    expect(
      find<HTMLFieldSetElement>('form fieldset').disabled
    ).toBe(false);
  }

  function expectSubmissionLocked(): void {
    expect(
      find<HTMLFieldSetElement>('form fieldset').disabled
    ).toBe(true);
  }

  function expectDraftPreserved(): void {
    expect(
      find<HTMLInputElement>(
        '[formControlName="title"]'
      ).value
    ).toBe(validRequest.title);

    expect(
      find<HTMLTextAreaElement>(
        '[formControlName="description"]'
      ).value
    ).toBe(validRequest.description);

    expect(
      find<HTMLSelectElement>(
        '[formControlName="categoryId"]'
      ).selectedOptions[0]?.textContent?.trim()
    ).toBe('Technical');

    expect(
      find<HTMLSelectElement>(
        '[formControlName="priorityId"]'
      ).selectedOptions[0]?.textContent?.trim()
    ).toBe('High');
  }

  beforeEach(async () => {
    logout.mockReset();
    logout.mockResolvedValue(true);

    await TestBed.configureTestingModule({
      imports: [TicketCreate],

      providers: [
        provideRouter([]),

        {
          provide: AuthService,
          useValue: {
            session: signal({
              accessToken: 'test-token'
            }),
            userRole: signal('Customer'),
            isAuthenticated: signal(true),
            getToken: () => 'test-token',
            logout
          }
        },

        provideHttpClient(
          withInterceptors([
            authInterceptor,
            errorInterceptor
          ])
        ),

        provideHttpClientTesting()
      ]
    }).compileComponents();

    httpTesting = TestBed.inject(
      HttpTestingController
    );

    notifications = TestBed.inject(
      NotificationService
    );

    fixture = TestBed.createComponent(TicketCreate);

    fixture.detectChanges();
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('delegates lookup server failures and allows manual recovery', () => {
    httpTesting.expectOne(lookupsUrl).flush(
      { traceId: 'trace-lookup' },
      { status: 503, statusText: 'Service Unavailable' }
    );

    fixture.detectChanges();

    expect(lookupRecovery()).not.toBeNull();

    expect(
      element().querySelector('.ticket-create-lookup-error')
    ).toBeNull();

    expect(notifications.notification()?.traceId)
      .toBe('trace-lookup');

    expect(element().querySelector('form')).toBeNull();

    notifications.dismiss();

    find<HTMLButtonElement>(
      '.ticket-create-lookup-recovery button'
    ).click();

    fixture.detectChanges();

    completeLookups();

    expect(lookupRecovery()).toBeNull();
    expect(element().querySelector('form')).not.toBeNull();

    expect(notifications.notification()).toBeNull();
  });

  it('handles lookup network failures without another local alert', () => {
    httpTesting.expectOne(lookupsUrl).error(
      new ProgressEvent('error')
    );

    fixture.detectChanges();

    expect(lookupRecovery()).not.toBeNull();

    expect(
      element().querySelector('.ticket-create-lookup-error')
    ).toBeNull();

    expect(notifications.notification()?.message)
      .toContain('Unable to connect');

    httpTesting.expectNone(ticketsUrl);
  });

  it('displays lookup permission failures locally', () => {
    httpTesting.expectOne(lookupsUrl).flush(
      null,
      { status: 403, statusText: 'Forbidden' }
    );

    fixture.detectChanges();

    expect(
      element().querySelector('.ticket-create-lookup-error')
        ?.textContent
    ).toContain('You do not have permission');

    expect(lookupRecovery()).toBeNull();
    expect(notifications.notification()).toBeNull();

    expect(element().querySelector('form')).toBeNull();
  });

  it('delegates lookup 401 handling to authInterceptor', () => {
    httpTesting.expectOne(lookupsUrl).flush(
      null,
      { status: 401, statusText: 'Unauthorized' }
    );

    fixture.detectChanges();

    expect(logout).toHaveBeenCalledOnce();

    expect(notifications.notification()).toBeNull();
    expect(lookupRecovery()).not.toBeNull();

    expect(
      element().querySelector('.ticket-create-lookup-error')
    ).toBeNull();
  });

  it('maps all validation errors inline and clears only the edited field', () => {
    startCreation();

    failCreation(400, {
      title: 'Validation failed',
      errors: {
        title: ['Title was rejected.'],
        description: ['Description was rejected.'],
        categoryId: ['Invalid category.'],
        priorityId: ['Invalid priority.']
      }
    });

    expect(
      element().querySelector('#create-title-server-error')
        ?.textContent
    ).toContain('Title was rejected.');

    expect(
      element().querySelector('#create-description-server-error')
        ?.textContent
    ).toContain('Description was rejected.');

    expect(
      element().querySelector('#create-category-server-error')
        ?.textContent
    ).toContain('Invalid category.');

    expect(
      element().querySelector('#create-priority-server-error')
        ?.textContent
    ).toContain('Invalid priority.');

    expect(localFormError()).toBeNull();
    expect(notifications.notification()).toBeNull();

    expectSubmissionUnlocked();
    expectDraftPreserved();

    enterText('title', 'Updated VPN issue');

    expect(
      element().querySelector('#create-title-server-error')
    ).toBeNull();

    expect(
      element().querySelector('#create-description-server-error')
    ).not.toBeNull();

    // Other rejected fields still prevent submission.
    submit();

    httpTesting.expectNone(ticketsUrl);
  });

  it('displays only unmatched validation messages in the form alert', () => {
    startCreation();

    failCreation(400, {
      title: 'Validation failed',
      errors: {
        title: ['Title was rejected.'],
        request: ['The request could not be processed.']
      }
    });

    expect(
      element().querySelector('#create-title-server-error')
        ?.textContent
    ).toContain('Title was rejected.');

    expect(localFormError()?.textContent)
      .toContain('The request could not be processed.');

    expect(localFormError()?.textContent)
      .not.toContain('Title was rejected.');

    expect(localFormError()?.textContent)
      .not.toContain('Validation failed');

    expect(notifications.notification()).toBeNull();

    expectSubmissionUnlocked();
  });

  it('handles an ordinary 400 business error locally', () => {
    startCreation();

    failCreation(400, {
      title: 'Bad Request',
      detail: 'The selected category is inactive.'
    });

    expect(localFormError()?.textContent)
      .toContain('The selected category is inactive.');

    expect(submissionRecovery()).toBeNull();
    expect(notifications.notification()).toBeNull();

    expectSubmissionUnlocked();
    expectDraftPreserved();
  });

  it('handles a create permission failure locally', () => {
    startCreation();

    failCreation(403);

    expect(localFormError()?.textContent)
      .toContain('You do not have permission to create tickets.');

    expect(notifications.notification()).toBeNull();
    expect(submissionRecovery()).toBeNull();

    expectSubmissionUnlocked();
  });

  it('does not duplicate protected-request authentication errors', () => {
    startCreation();

    failCreation(401);

    expect(logout).toHaveBeenCalledOnce();

    expect(localFormError()).toBeNull();
    expect(notifications.notification()).toBeNull();
    expect(submissionRecovery()).toBeNull();

    expectSubmissionUnlocked();
  });

  it.each([500, 503])(
    'preserves the draft and blocks resubmission after status %i',
    status => {
      startCreation();

      expectSubmissionLocked();

      // Attempt another submission while the POST is pending.
      submit();

      failCreation(status, {
        detail: 'Private database exception',
        traceId: 'trace-create'
      });

      expect(notifications.notification()).toEqual({
        message: 'An unexpected server error occurred. Please try again or contact support.',
        traceId: 'trace-create'
      });

      expect(localFormError()).toBeNull();
      expect(submissionRecovery()).not.toBeNull();

      expectDraftPreserved();
      expectSubmissionLocked();

      expect(
        submissionRecovery()?.querySelector('a')
          ?.getAttribute('href')
      ).toBe('/tickets');

      // Dismissing the notification must not unlock the POST.
      notifications.dismiss();

      submit();

      httpTesting.expectNone(ticketsUrl);
    }
  );

  it('treats a create network failure as an uncertain outcome', () => {
    startCreation();

    httpTesting.expectOne({
      method: 'POST',
      url: ticketsUrl
    }).error(new ProgressEvent('error'));

    fixture.detectChanges();

    expect(notifications.notification()?.message)
      .toContain('Unable to connect');

    expect(localFormError()).toBeNull();
    expect(submissionRecovery()).not.toBeNull();

    expectDraftPreserved();
    expectSubmissionLocked();

    submit();

    httpTesting.expectNone(ticketsUrl);
  });

  it('handles HTTP 408 conservatively without a global alert', () => {
    startCreation();

    failCreation(408);

    expect(localFormError()?.textContent)
      .toContain('Ticket creation could not be confirmed.');

    expect(submissionRecovery()).not.toBeNull();
    expect(notifications.notification()).toBeNull();

    expectSubmissionLocked();

    submit();

    httpTesting.expectNone(ticketsUrl);
  });

  it('does not unlock creation after an invalid success response', () => {
    startCreation();

    httpTesting.expectOne({
      method: 'POST',
      url: ticketsUrl
    }).flush(
      {},
      { status: 201, statusText: 'Created' }
    );

    fixture.detectChanges();

    expect(localFormError()?.textContent)
      .toContain('The server returned an unexpected creation response.');

    expect(submissionRecovery()).not.toBeNull();
    expect(notifications.notification()).toBeNull();

    expectDraftPreserved();
    expectSubmissionLocked();

    submit();

    httpTesting.expectNone(ticketsUrl);
  });
});
