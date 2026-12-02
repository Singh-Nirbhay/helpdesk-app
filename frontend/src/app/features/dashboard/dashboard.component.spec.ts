import { HttpErrorResponse } from '@angular/common/http';

import {
  ComponentFixture,
  TestBed
} from '@angular/core/testing';

import { Subject } from 'rxjs';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { DashboardComponent } from './dashboard.component';
import { AuthService } from '../../core/services/auth.service';

import type {
  CurrentUser
} from '../../core/models/auth.models';

describe('DashboardComponent', () => {

  let fixture: ComponentFixture<DashboardComponent>;
  let response$: Subject<CurrentUser>;

  const authMock = {
    getMe: vi.fn<AuthService['getMe']>()
  };

  const user: CurrentUser = {
    id: 'test-user-id',
    email: 'agent@helpdesk.local',
    role: 'Agent'
  };

  beforeEach(() => {
    response$ = new Subject<CurrentUser>();

    authMock.getMe.mockReset();

    authMock.getMe.mockReturnValue(
      response$.asObservable()
    );

    TestBed.configureTestingModule({
      imports: [DashboardComponent],

      providers: [
        {
          provide: AuthService,
          useValue: authMock
        }
      ]
    });

    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
  });

  function getElement(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  it('requests account information on initialization', () => {
    expect(authMock.getMe).toHaveBeenCalledTimes(1);

    expect(
      getElement().querySelector('[role="status"]')
        ?.textContent
    ).toContain('Loading profile information...');
  });

  it('displays the identity returned by the backend', () => {
    response$.next(user);
    response$.complete();

    fixture.detectChanges();

    const content = getElement().textContent;

    expect(content).toContain(user.id);
    expect(content).toContain(user.email);
    expect(content).toContain(user.role);

    expect(
      getElement().querySelector('[role="status"]')
    ).toBeNull();
  });

  it('displays a recovery panel without a local alert when the API is unavailable', () => {
    response$.error(
      new HttpErrorResponse({
        status: 0,
        statusText: 'Unknown Error'
      })
    );

    fixture.detectChanges();

    expect(
      getElement().querySelector('.dashboard-profile-error')
    ).toBeNull();

    expect(
      getElement().querySelector('[role="alert"]')
    ).toBeNull();

    expect(
      getElement().querySelector('.dashboard-profile-recovery')
    ).not.toBeNull();

    expect(
      getElement().querySelector('.dashboard-profile-recovery button')
    ).not.toBeNull();

    expect(
      getElement().querySelector('.dashboard-profile-loading')
    ).toBeNull();
  });

  it('displays a local alert without retry on 403 Forbidden', () => {
    response$.error(
      new HttpErrorResponse({
        status: 403,
        statusText: 'Forbidden'
      })
    );

    fixture.detectChanges();

    const alert = getElement().querySelector(
      '.dashboard-profile-error[role="alert"]'
    );

    expect(alert?.textContent).toContain(
      'You do not have permission to access this profile information.'
    );

    expect(
      getElement().querySelector('.dashboard-profile-recovery')
    ).toBeNull();

    expect(
      getElement().querySelector('.dashboard-profile-error button')
    ).toBeNull();
  });

  it('displays an unavailable state without retry on 401 Unauthorized', () => {
    response$.error(
      new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized'
      })
    );

    fixture.detectChanges();

    expect(
      getElement().querySelector('.dashboard-profile-error')
    ).toBeNull();

    expect(
      getElement().querySelector('[role="alert"]')
    ).toBeNull();

    expect(
      getElement().querySelector('.dashboard-profile-recovery')
    ).not.toBeNull();

    expect(
      getElement().querySelector('.dashboard-profile-recovery button')
    ).toBeNull();
  });

});
