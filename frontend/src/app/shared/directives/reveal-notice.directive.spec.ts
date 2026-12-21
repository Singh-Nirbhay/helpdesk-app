import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RevealNoticeDirective } from './reveal-notice.directive';

@Component({
  standalone: true,
  imports: [RevealNoticeDirective],
  template: `
    @if (globalNotice(); as message) {
      <div id="global"
           [appRevealNotice]="message"
           noticeRevealPriority="global"
           role="alert">
        {{ message }}
      </div>
    }

    @if (actionNotice(); as message) {
      <div id="action"
           [appRevealNotice]="message"
           role="alert">
        {{ message }}
      </div>
    }

    @if (statusNotice(); as message) {
      <div id="status"
           [appRevealNotice]="message"
           noticeRevealPriority="status"
           role="status">
        {{ message }}
      </div>
    }
  `
})
class NoticeHost {
  readonly globalNotice = signal<string | null>(null);
  readonly actionNotice = signal<string | null>(null);
  readonly statusNotice = signal<string | null>(null);
}

describe('RevealNoticeDirective', () => {
  let fixture: ComponentFixture<NoticeHost>;
  let originalScroll: PropertyDescriptor | undefined;

  const scroll = vi.fn<
    (element: HTMLElement, options: ScrollIntoViewOptions) => void
  >();

  const options: ScrollIntoViewOptions = {
    behavior: 'instant',
    block: 'nearest',
    inline: 'nearest'
  };

  beforeEach(() => {
    scroll.mockClear();

    originalScroll = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView'
    );

    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: function (
        this: HTMLElement,
        value: ScrollIntoViewOptions
      ) {
        scroll(this, value);
      }
    });

    TestBed.configureTestingModule({
      imports: [NoticeHost]
    });

    fixture = TestBed.createComponent(NoticeHost);
  });

  afterEach(() => {
    try {
      TestBed.resetTestingModule();
    } finally {
      if (originalScroll) {
        Object.defineProperty(
          HTMLElement.prototype,
          'scrollIntoView',
          originalScroll
        );
      } else {
        Reflect.deleteProperty(
          HTMLElement.prototype,
          'scrollIntoView'
        );
      }
    }
  });

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  function notice(selector: string): HTMLElement {
    const element = (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLElement>(selector);

    if (!element) {
      throw new Error(`Notice not rendered: ${selector}`);
    }

    return element;
  }

  it('reveals a new or replaced global notice without repeating on unchanged renders', async () => {
    fixture.componentInstance.globalNotice.set('First error');
    await render();

    expect(scroll).toHaveBeenCalledExactlyOnceWith(
      notice('#global'),
      options
    );

    await render();

    expect(scroll).toHaveBeenCalledOnce();

    fixture.componentInstance.globalNotice.set('Second error');
    await render();

    expect(scroll).toHaveBeenCalledTimes(2);

    expect(scroll).toHaveBeenLastCalledWith(
      notice('#global'),
      options
    );
  });

  it('reveals only the actionable recovery when messages arrive together', async () => {
    fixture.componentInstance.globalNotice.set('Server error');
    fixture.componentInstance.actionNotice.set('Reload the ticket');
    fixture.componentInstance.statusNotice.set('Operation finished');

    await render();

    expect(scroll).toHaveBeenCalledExactlyOnceWith(
      notice('#action'),
      options
    );
  });

  it('gives a global error priority over routine feedback', async () => {
    fixture.componentInstance.globalNotice.set('Server error');
    fixture.componentInstance.statusNotice.set('Operation finished');

    await render();

    expect(scroll).toHaveBeenCalledExactlyOnceWith(
      notice('#global'),
      options
    );
  });

  it('reveals a standalone result without taking keyboard focus', async () => {
    const focusedElement = document.activeElement;

    fixture.componentInstance.statusNotice.set('Saved successfully');

    await render();

    expect(scroll).toHaveBeenCalledExactlyOnceWith(
      notice('#status'),
      options
    );

    expect(document.activeElement).toBe(focusedElement);
  });
});
