import type { AppRole } from '../../core/models/auth.models';

export function canCreateTicket(
  role: AppRole | null
): boolean {
  return role === 'Customer' || role === 'Admin';
}
