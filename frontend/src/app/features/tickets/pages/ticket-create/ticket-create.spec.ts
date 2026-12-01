import {
  ComponentFixture,
  TestBed
} from '@angular/core/testing';

import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter, Router } from '@angular/router';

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

import { TicketCreate } from './ticket-create';
import { TicketService } from '../../services/ticket.service';

import type {
  CreateTicketRequestDto,
  TicketDetailDto,
  LookupsResponseDto
} from '../../models/ticket.models';

describe('TicketCreate', () => {

  let fixture: ComponentFixture<TicketCreate>;

  const getLookups = vi.fn<
    () => Observable<LookupsResponseDto>
  >();

  const create = vi.fn<
    (payload: CreateTicketRequestDto) =>
      Observable<TicketDetailDto>
  >();

  const lookups: LookupsResponseDto = {
    categories: [{ id: 2, name: 'Technical' }],
    priorities: [{ id: 3, name: 'High' }]
  };

  const createdTicket: TicketDetailDto = {
    id: 1,
    ticketNumber: 'HD-0001',
    title: 'VPN issue',
    description: 'Unable to connect.',
    categoryId: 2,
    categoryName: 'Technical',
    priorityId: 3,
    priorityName: 'High',
    status: 'New',
    createdById: 'customer-id',
    createdByName: 'Demo Customer',
    assignedToId: null,
    assignedToName: null,
    createdAt: '2026-12-01T07:00:00Z',
    updatedAt: '2026-12-01T07:00:00Z',
    rowVersion: 'AAAAAAAAB9M='
  };

  beforeEach(() => {
    getLookups.mockReset();
    create.mockReset();

    getLookups.mockReturnValue(of(lookups));
    create.mockReturnValue(of(createdTicket));

    TestBed.configureTestingModule({
      imports: [TicketCreate],
      providers: [
        provideRouter([]),
        {
          provide: TicketService,
          useValue: { getLookups, create }
        }
      ]
    });

    vi.spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
  });

  function render(): void {
    fixture = TestBed.createComponent(TicketCreate);
    fixture.detectChanges();
  }

  function element(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function find<T extends HTMLElement>(
    selector: string
  ): T {
    const result = element().querySelector<T>(selector);

    if (!result) {
      throw new Error(`Missing element: ${selector}`);
    }

    return result;
  }

  function enterText(
    selector: string,
    value: string
  ): void {
    const input = find<
      HTMLInputElement | HTMLTextAreaElement
    >(selector);

    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  function selectFirstOption(selector: string): void {
    const select = find<HTMLSelectElement>(selector);

    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change'));
  }

  function fillValidForm(): void {
    enterText('#title', '  VPN issue  ');
    enterText('#description', '  Unable to connect.  ');

    selectFirstOption('#category');
    selectFirstOption('#priority');

    fixture.detectChanges();
  }

  function submitForm(): void {
    find<HTMLFormElement>('form').dispatchEvent(
      new Event('submit', {
        bubbles: true,
        cancelable: true
      })
    );

    fixture.detectChanges();
  }

  it('displays loading until lookups arrive', () => {
    const response = new Subject<LookupsResponseDto>();

    getLookups.mockReturnValue(response);

    render();

    expect(element().textContent)
      .toContain('Loading categories and priorities');

    expect(element().querySelector('form')).toBeNull();

    response.next(lookups);
    response.complete();

    fixture.detectChanges();

    expect(element().querySelector('form')).not.toBeNull();
    expect(element().textContent).toContain('Technical');
    expect(element().textContent).toContain('High');
  });

  it('allows retrying a failed lookup request', () => {
    getLookups.mockReturnValueOnce(
      throwError(() => new Error('Lookup failure'))
    );

    render();

    expect(element().querySelector('form')).toBeNull();

    find<HTMLButtonElement>('.error-panel button').click();

    fixture.detectChanges();

    expect(getLookups).toHaveBeenCalledTimes(2);
    expect(element().querySelector('form')).not.toBeNull();
  });

  it('rejects an empty form', () => {
    render();
    submitForm();

    expect(create).not.toHaveBeenCalled();

    expect(element().querySelectorAll('.field-error'))
      .toHaveLength(4);
  });

  it('rejects a whitespace-only title', () => {
    render();
    fillValidForm();

    enterText('#title', '    ');

    submitForm();

    expect(create).not.toHaveBeenCalled();
    expect(element().textContent)
      .toContain('Enter a valid title');
  });

  it('submits a trimmed payload containing numeric IDs', () => {
    render();
    fillValidForm();
    submitForm();

    expect(create).toHaveBeenCalledExactlyOnceWith({
      title: 'VPN issue',
      description: 'Unable to connect.',
      categoryId: 2,
      priorityId: 3
    });

    expect(TestBed.inject(Router).navigate)
      .toHaveBeenCalledWith(
        ['/tickets', 1],
        { replaceUrl: true }
      );
  });

  it('prevents duplicate submissions while saving', () => {
    const response = new Subject<TicketDetailDto>();

    create.mockReturnValue(response);

    render();
    fillValidForm();
    submitForm();

    expect(
      find<HTMLButtonElement>('button[type="submit"]').disabled
    ).toBe(true);

    submitForm();

    expect(create).toHaveBeenCalledOnce();

    response.next(createdTicket);
    response.complete();

    fixture.detectChanges();

    expect(element().textContent)
      .toContain('Ticket created successfully');
  });

  it('preserves form values after a rejected request', () => {
    create.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({
        status: 400,
        statusText: 'Bad Request'
      }))
    );

    render();
    fillValidForm();
    submitForm();

    expect(element().querySelector('[role="alert"]'))
      .not.toBeNull();

    expect(find<HTMLInputElement>('#title').value.trim())
      .toBe('VPN issue');

    expect(
      find<HTMLButtonElement>('button[type="submit"]').disabled
    ).toBe(false);

    expect(TestBed.inject(Router).navigate)
      .not.toHaveBeenCalled();
  });

  it('provides a fallback link if navigation fails', async () => {
    vi.mocked(TestBed.inject(Router).navigate)
      .mockRejectedValueOnce(new Error('Navigation failed'));

    render();
    fillValidForm();
    submitForm();

    await fixture.whenStable();
    fixture.detectChanges();

    expect(element().textContent)
      .toContain('Ticket created successfully');

    expect(element().querySelector('form')).toBeNull();

    expect(element().querySelector('a[href="/tickets/1"]'))
      .not.toBeNull();

    expect(create).toHaveBeenCalledOnce();
  });
});
