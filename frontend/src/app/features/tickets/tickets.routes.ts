import { inject } from '@angular/core';

import {
  CanActivateFn,
  Router,
  Routes
} from '@angular/router';

import { AuthService } from '../../core/services/auth.service';
import { canCreateTicket } from './ticket.permissions';

const createTicketGuard: CanActivateFn = () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return canCreateTicket(authService.userRole())
    ? true
    : router.createUrlTree(['/tickets']);
};

export const TICKET_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Tickets',
    loadComponent: () =>
      import('./pages/ticket-list/ticket-list')
        .then(module => module.TicketList)
  },
  {
    path: 'new',
    title: 'Create Ticket',
    canActivate: [createTicketGuard],
    loadComponent: () =>
      import('./pages/ticket-create/ticket-create')
        .then(module => module.TicketCreate)
  },
  {
    path: ':id',
    title: 'Ticket Details',
    loadComponent: () =>
      import('./pages/ticket-detail/ticket-detail')
        .then(module => module.TicketDetail)
  }
];
