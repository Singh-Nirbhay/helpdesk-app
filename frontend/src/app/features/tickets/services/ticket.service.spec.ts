import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';

import {
  provideHttpClientTesting,
  HttpTestingController
} from '@angular/common/http/testing';

import { firstValueFrom } from 'rxjs';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import { environment } from '../../../../environments/environment';
import { TicketService } from './ticket.service';

import type {
  TicketDetailDto,
  CreateTicketRequestDto,
  UpdateTicketRequestDto,
  HandoverTicketRequestDto,
  TicketHandoverDto,
  TicketAuditEventDto,
  LookupsResponseDto,
  AssigneeLookupItemDto
} from '../models/ticket.models';

describe('TicketService', () => {
  let service: TicketService;
  let httpTesting: HttpTestingController;

  const ticketsUrl = `${environment.apiUrl}/tickets`;
  const lookupsUrl = `${environment.apiUrl}/lookups`;

  const ticket: TicketDetailDto = {
    id: 1,
    ticketNumber: 'HD-0001',
    title: 'VPN connection failure',
    description: 'Unable to connect to the VPN.',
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
    closureType: null,
    handoverCount: 0,
    rowVersion: 'AAAAAAAAB9M='
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting()
      ]
    });

    service = TestBed.inject(TicketService);

    httpTesting = TestBed.inject(
      HttpTestingController
    );
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('should retrieve the ticket list', async () => {
    const result = firstValueFrom(service.list());

    const request = httpTesting.expectOne({
      method: 'GET',
      url: ticketsUrl
    });

    request.flush([]);

    expect(await result).toEqual([]);
  });

  it('should retrieve a ticket by ID', async () => {
    const result = firstValueFrom(
      service.getById(1)
    );

    const request = httpTesting.expectOne({
      method: 'GET',
      url: `${ticketsUrl}/1`
    });

    request.flush(ticket);

    expect(await result).toEqual(ticket);
  });

  it('retrieves the role-filtered activity for the requested ticket', async () => {
    const event: TicketAuditEventDto = {
      id: 9,
      ticketId: ticket.id,
      eventType: 'AssignmentChanged',
      actorName: 'Demo Manager',
      actorRole: 'Manager',
      fieldName: 'AssignedTo',
      oldValue: 'Unassigned',
      newValue: 'Demo Agent',
      note: 'VPN specialist',
      isPublic: true,
      occurredAt: ticket.createdAt
    };

    const result = firstValueFrom(service.getTimeline(ticket.id));

    const request = httpTesting.expectOne({
      method: 'GET',
      url: `${ticketsUrl}/${ticket.id}/timeline`
    });
    request.flush([event]);

    expect(await result).toEqual([event]);
  });

  it('should create a ticket with the supplied payload', async () => {
    const payload: CreateTicketRequestDto = {
      title: ticket.title,
      description: ticket.description,
      categoryId: 2,
      priorityId: 3
    };

    const result = firstValueFrom(
      service.create(payload)
    );

    const request = httpTesting.expectOne({
      method: 'POST',
      url: ticketsUrl
    });

    expect(request.request.body).toEqual(payload);

    request.flush(ticket, {
      status: 201,
      statusText: 'Created'
    });

    expect(await result).toEqual(ticket);
  });

  it('sends the supplied status change with the original RowVersion and returns the updated snapshot', async () => {
    const payload: UpdateTicketRequestDto = {
      status: 'InProgress',
      rowVersion: ticket.rowVersion
    };

    const updatedTicket: TicketDetailDto = {
      ...ticket,
      status: 'InProgress',
      rowVersion: 'AAAAAAAAB9Q='
    };

    const result = firstValueFrom(
      service.update(ticket.id, payload)
    );

    const request = httpTesting.expectOne({
      method: 'PATCH',
      url: `${ticketsUrl}/${ticket.id}`
    });

    expect(request.request.body).toStrictEqual({
      status: 'InProgress',
      rowVersion: ticket.rowVersion
    });

    request.flush(updatedTicket);

    expect(await result).toStrictEqual(updatedTicket);
  });
  describe('handover', () => {
  const payload: HandoverTicketRequestDto = {
    toUserId: 'manager-id',
    reason: 'Transfer for further investigation.',
    rowVersion: ticket.rowVersion
  };

  const handoverUrl = `${ticketsUrl}/${ticket.id}/handover`;

  it('submits the handover request and returns the complete updated ticket snapshot', async () => {
    const original: TicketDetailDto = {
      ...ticket,
      status: 'InProgress',
      assignedToId: 'agent-id',
      assignedToName: 'Demo Agent',
      handoverCount: 1
    };

    const updatedTicket: TicketDetailDto = {
      ...original,
      assignedToId: payload.toUserId,
      assignedToName: 'Demo Manager',
      updatedAt: '2026-12-01T08:00:00Z',
      handoverCount: 2,
      rowVersion: 'AAAAAAAAB9Q='
    };

    const response: TicketHandoverDto = {
      id: 12,
      fromUserId: original.assignedToId,
      fromUserName: original.assignedToName,
      toUserId: payload.toUserId,
      toUserName: 'Demo Manager',
      performedByUserId: 'agent-id',
      performedByUserName: 'Demo Agent',
      reason: payload.reason,
      occurredAt: '2026-12-01T08:00:00Z',
      ticket: updatedTicket
    };

    const result = firstValueFrom(
      service.handover(original.id, payload)
    );

    const request = httpTesting.expectOne({
      method: 'POST',
      url: handoverUrl
    });

    expect(request.request.body).toStrictEqual({
      toUserId: 'manager-id',
      reason: 'Transfer for further investigation.',
      rowVersion: original.rowVersion
    });

    request.flush(response);

    expect(await result).toStrictEqual(response);
  });

  it.each([
    { status: 400, statusText: 'Bad Request' },
    { status: 403, statusText: 'Forbidden' },
    { status: 409, statusText: 'Conflict' }
  ])(
    'propagates HTTP $status without retrying the handover',
    async ({ status, statusText }) => {
      const result = firstValueFrom(
        service.handover(ticket.id, payload)
      );

      const problem = {
        status,
        title: statusText,
        detail: 'The handover request was rejected.'
      };

      const assertion = expect(result).rejects.toMatchObject({
        status,
        error: problem
      });

      const request = httpTesting.expectOne({
        method: 'POST',
        url: handoverUrl
      });

      request.flush(problem, {
        status,
        statusText
      });

      await assertion;

      httpTesting.expectNone(handoverUrl);
    }
  );

  it('propagates a network failure without repeating the handover request', async () => {
    const result = firstValueFrom(
      service.handover(ticket.id, payload)
    );

    const assertion = expect(result).rejects.toMatchObject({
      status: 0
    });

    const request = httpTesting.expectOne({
      method: 'POST',
      url: handoverUrl
    });

    request.error(new ProgressEvent('error'));

    await assertion;

    httpTesting.expectNone(handoverUrl);
  });
});
  it('should retrieve category and priority lookups', async () => {
    const lookups: LookupsResponseDto = {
      categories: [{ id: 2, name: 'Technical' }],
      priorities: [{ id: 3, name: 'High' }]
    };

    const result = firstValueFrom(
      service.getLookups()
    );

    const request = httpTesting.expectOne({
      method: 'GET',
      url: lookupsUrl
    });

    request.flush(lookups);

    expect(await result).toEqual(lookups);
  });

  it('should retrieve eligible assignees', async () => {
    const assignees: AssigneeLookupItemDto[] = [
      { id: 'agent-id', name: 'Demo Agent' }
    ];

    const result = firstValueFrom(
      service.getAssignees()
    );

    const request = httpTesting.expectOne({
      method: 'GET',
      url: `${lookupsUrl}/assignees`
    });

    request.flush(assignees);

    expect(await result).toEqual(assignees);
  });

  it('should propagate conflicts without retrying', async () => {
    const result = firstValueFrom(
      service.update(1, {
        title: 'Updated title',
        rowVersion: ticket.rowVersion
      })
    );

    const assertion = expect(result).rejects
      .toMatchObject({ status: 409 });

    const request = httpTesting.expectOne({
      method: 'PATCH',
      url: `${ticketsUrl}/1`
    });

    request.flush(
      { detail: 'Reload the ticket and try again.' },
      {
        status: 409,
        statusText: 'Conflict'
      }
    );

    await assertion;
  });
});
