import { computed, signal } from '@angular/core';

import type {
  AppRole,
  AuthenticatedSessionContext,
  AuthResponse
} from '../../../../core/models/auth.models';
import type { AuthService } from '../../../../core/services/auth.service';

const defaultUserIds: Readonly<Record<AppRole, string>> = {
  Customer: 'customer-id',
  Agent: 'agent-id',
  Manager: 'manager-id',
  Admin: 'admin-id'
};

/**
 * Models valid accepted sessions and explicit logout without HTTP or navigation.
 * Time-based expiration is covered by AuthService tests.
 * Each sign-in replaces the session, even for the same user and role.
 */
export function createTicketDetailAuthStub() {
  const currentSession = signal<AuthResponse | null>(null);
  const session = currentSession.asReadonly();

  const sessionContext = computed<AuthenticatedSessionContext | null>(() => {
    const active = session();

    return active === null
      ? null
      : Object.freeze({ userId: active.userId, role: active.role });
  });

  const userRole = computed(() => sessionContext()?.role ?? null);

  function signIn(
    role: AppRole,
    userId: string = defaultUserIds[role]
  ): void {
    currentSession.set(Object.freeze({
      userId,
      role,
      accessToken: 'test-token',
      expiresAtUtc: '2099-01-01T00:00:00.000Z',
      email: `${userId}@example.test`,
      fullName: userId
    }));
  }

  function getToken(): string | null {
    return session()?.accessToken ?? null;
  }

  function isCurrentSession(
    context: AuthenticatedSessionContext | null
  ): boolean {
    return context !== null && context === sessionContext();
  }

  function logout(): Promise<boolean> {
    currentSession.set(null);
    return Promise.resolve(true);
  }

  const auth = {
    session,
    sessionContext,
    userRole,
    getToken,
    isCurrentSession,
    logout
  } satisfies Pick<
    AuthService,
    'session' | 'sessionContext' | 'userRole' |
    'getToken' | 'isCurrentSession' | 'logout'
  >;

  return { ...auth, signIn };
}
