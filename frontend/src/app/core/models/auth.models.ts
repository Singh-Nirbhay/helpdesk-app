export type AppRole =
  | 'Customer'
  | 'Agent'
  | 'Manager'
  | 'Admin';

export interface LoginRequest {
  readonly email: string;
  readonly password: string;
}

export interface RegisterRequest {
  readonly fullName: string;
  readonly email: string;
  readonly password: string;
}

export interface AuthResponse {
  readonly accessToken: string;
  readonly expiresAtUtc: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: AppRole;
  readonly userId: string;
}

export interface CurrentUser {
  readonly id: string;
  readonly email: string;
  readonly role: AppRole;
}

/**
 * Identifies one accepted authentication session.
 * Compare contexts by reference to detect session replacement.
 */
export interface AuthenticatedSessionContext {
  readonly userId: string;
  readonly role: AppRole;
}
