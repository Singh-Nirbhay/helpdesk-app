import {
  afterNextRender,
  Directive,
  ElementRef,
  inject,
  Injectable,
  Injector,
  input,
  type OnChanges,
  type OnDestroy,
  type SimpleChanges
} from '@angular/core';

type NoticePriority = 'status' | 'global' | 'action';

const PRIORITY: Readonly<Record<NoticePriority, number>> = {
  status: 1,
  global: 2,
  action: 3
};

@Injectable({ providedIn: 'root' })
class NoticeRevealCoordinator {
  private readonly injector = inject(Injector);
  private readonly pending = new Map<HTMLElement, NoticePriority>();

  private scheduled = false;

  request(element: HTMLElement, priority: NoticePriority): void {
    this.pending.set(element, priority);

    if (this.scheduled) {
      return;
    }

    this.scheduled = true;

    afterNextRender(
      { write: () => this.revealPending() },
      { injector: this.injector }
    );
  }

  cancel(element: HTMLElement): void {
    this.pending.delete(element);
  }

  private revealPending(): void {
    this.scheduled = false;

    let target: HTMLElement | undefined;
    let highestPriority = 0;

    for (const [element, priority] of this.pending) {
      if (
        element.isConnected &&
        PRIORITY[priority] > highestPriority
      ) {
        target = element;
        highestPriority = PRIORITY[priority];
      }
    }

    this.pending.clear();

    target?.scrollIntoView?.({
      behavior: 'instant',
      block: 'nearest',
      inline: 'nearest'
    });
  }
}

@Directive({
  selector: '[appRevealNotice]',
  standalone: true
})
export class RevealNoticeDirective implements OnChanges, OnDestroy {
  readonly appRevealNotice = input.required<object | string | null>();
  readonly noticeRevealPriority = input<NoticePriority>('action');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly coordinator = inject(NoticeRevealCoordinator);

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['appRevealNotice']) {
      return;
    }

    const element = this.host.nativeElement;

    if (this.appRevealNotice() === null) {
      this.coordinator.cancel(element);
      return;
    }

    this.coordinator.request(element, this.noticeRevealPriority());
  }

  ngOnDestroy(): void {
    this.coordinator.cancel(this.host.nativeElement);
  }
}
