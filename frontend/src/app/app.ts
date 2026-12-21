import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal
} from '@angular/core';

import {
  NotificationService
} from './core/services/notification.service';

import {
  RouterOutlet,
  RouterLink,
  RouterLinkActive
} from '@angular/router';

import { AuthService } from './core/services/auth.service';
import { RevealNoticeDirective } from './shared/directives/reveal-notice.directive';
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
  RouterOutlet,
  RouterLink,
  RouterLinkActive,
  RevealNoticeDirective
],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class App {

  protected readonly authService = inject(AuthService);

  private readonly notificationService =
    inject(NotificationService);

  protected readonly notification =
    this.notificationService.notification;

  protected readonly logoutError = signal<string | null>(null);

  protected async logout(): Promise<void> {
    this.logoutError.set(null);



    try {
      const navigated = await this.authService.logout();

      if (!navigated) {
        this.logoutError.set(
          'Signed out. Please open the sign-in page.'
        );
      }
    } catch {
      this.logoutError.set(
        'Signed out. Please open the sign-in page.'
      );
    }
  }

  protected dismissNotification(): void {
    this.notificationService.dismiss();
  }
}
