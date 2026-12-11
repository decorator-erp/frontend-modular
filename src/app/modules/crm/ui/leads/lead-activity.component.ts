import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, of } from 'rxjs';
import { CatalogService } from '@platform/i18n/catalog.service';
import { formatCairoDate, formatCairoDateTime } from '@platform/i18n/intl-locale';
import { ErrorHandlerService, friendly } from '@platform/http/error-handler.service';
import { ToastService } from '@platform/feedback/toast.service';
import { CanDirective, PERM } from '@platform/permissions';
import type { CatalogKey } from '@platform/i18n/catalog/en';
import {
  PeraAlertComponent,
  PeraButtonComponent,
  PeraSegmentedComponent,
  PeraSkeletonComponent,
  PeraTextareaComponent,
  SegmentedOption,
} from '@ds';
import { CrmLeadService, type CrmLeadActivity } from '../../data/crm-lead.service';
import { LeadActivityKind } from '../../model/crm-enums';
import { LEAD_STATUS_KEYS } from './lead-labels';

const KIND_KEYS: Record<LeadActivityKind, CatalogKey> = {
  [LeadActivityKind.Note]: 'leadAct.note',
  [LeadActivityKind.Call]: 'leadAct.call',
  [LeadActivityKind.Meeting]: 'leadAct.meeting',
  [LeadActivityKind.StatusChanged]: 'leadAct.statusChanged',
  [LeadActivityKind.FollowUpSet]: 'leadAct.followUpSet',
  [LeadActivityKind.Converted]: 'leadAct.converted',
};

/**
 * CRM-R1 (option B): the lead's history — calls, notes, meetings, status changes, follow-ups and the
 * conversion, newest first — with a composer to log a call, note or meeting. `refresh` (any change) reloads it.
 */
@Component({
  selector: 'app-lead-activity',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CanDirective,
    FormsModule,
    PeraAlertComponent,
    PeraButtonComponent,
    PeraSegmentedComponent,
    PeraSkeletonComponent,
    PeraTextareaComponent,
  ],
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-4">
      @if (canLog()) {
        <div
          *peraCan="PERM.crm.leads.update"
          class="bg-surface border border-border-soft rounded-card shadow-[var(--shadow-card)] p-4 flex flex-col gap-3"
          data-testid="activity-composer"
        >
          <pera-segmented
            [ngModel]="kind()"
            (ngModelChange)="kind.set($any($event))"
            [options]="kindOptions"
          />
          <pera-textarea
            [ngModel]="body()"
            (ngModelChange)="body.set($event)"
            [placeholder]="catalog.t('leadAct.placeholder')"
            [attr.aria-label]="catalog.t('leadAct.placeholder')"
          />
          <div class="flex justify-end">
            <pera-button
              variant="primary"
              size="sm"
              [disabled]="!body().trim()"
              [loading]="saving()"
              (click)="log()"
              >{{ catalog.t('leadAct.log') }}</pera-button
            >
          </div>
        </div>
      }

      @if (loading() && !items().length) {
        <pera-skeleton [height]="160" rounded="sm" />
      } @else if (failed()) {
        <pera-alert tone="danger">
          <div class="flex items-center justify-between gap-3 flex-wrap">
            <span>{{ catalog.t('leadAct.loadFailed') }}</span>
            <pera-button size="sm" variant="secondary" (click)="load()">{{
              catalog.t('common.retry')
            }}</pera-button>
          </div>
        </pera-alert>
      } @else if (!items().length) {
        <p class="m-0 fs-body-sm text-text-muted">{{ catalog.t('leadAct.empty') }}</p>
      } @else {
        <ol class="m-0 p-0 list-none flex flex-col" data-testid="activity-list">
          @for (a of items(); track a.id) {
            <li class="flex gap-3 py-3 border-b border-border-soft last:border-b-0">
              <span
                class="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0"
                [class.bg-accent]="isLogged(a)"
                [class.bg-border-strong]="!isLogged(a)"
                aria-hidden="true"
              ></span>
              <div class="flex-1 min-w-0">
                <div class="flex items-baseline justify-between gap-3 flex-wrap">
                  <span class="font-bold text-text-primary">{{ title(a) }}</span>
                  <span class="fs-caption text-text-muted">{{ when(a) }}</span>
                </div>
                @if (a.body) {
                  <p class="m-0 mt-1 fs-body-sm text-text-secondary whitespace-pre-line">
                    {{ a.body }}
                  </p>
                }
                @if (actor(a); as who) {
                  <span class="fs-caption text-text-muted">{{ who }}</span>
                }
              </div>
            </li>
          }
        </ol>
      }
    </div>
  `,
})
export class LeadActivityComponent {
  private readonly leads = inject(CrmLeadService);
  private readonly errors = inject(ErrorHandlerService);
  private readonly toast = inject(ToastService);
  protected readonly catalog = inject(CatalogService);
  protected readonly PERM = PERM;

  readonly leadId = input.required<string>();
  /** Employee id → name, for "by …" lines. */
  readonly people = input<Record<string, string>>({});
  /** False once the lead is won: its history stays readable, nothing new is logged. */
  readonly canLog = input(true);
  /** Bumped by the page after any change to the lead (status, follow-up), so the history reloads. */
  readonly refresh = input(0);

  readonly items = signal<CrmLeadActivity[]>([]);
  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly saving = signal(false);
  readonly kind = signal<LeadActivityKind>(LeadActivityKind.Call);
  readonly body = signal('');

  protected readonly kindOptions: SegmentedOption[] = [
    LeadActivityKind.Call,
    LeadActivityKind.Note,
    LeadActivityKind.Meeting,
  ].map((k) => ({ value: k, label: this.catalog.t(KIND_KEYS[k]) }));

  constructor() {
    effect(() => {
      this.refresh();
      if (this.leadId()) this.load();
    });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.leads
      .activities(this.leadId())
      .pipe(
        catchError(() => {
          this.failed.set(true);
          return of(null);
        }),
      )
      .subscribe((rows) => {
        if (rows) this.items.set(rows);
        this.loading.set(false);
      });
  }

  log(): void {
    const text = this.body().trim();
    if (!text || this.saving()) return;
    this.saving.set(true);
    this.leads.logActivity(this.leadId(), this.kind(), text).subscribe({
      next: () => {
        this.saving.set(false);
        this.body.set('');
        this.load();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.toast.show({
          tone: 'danger',
          message: friendly(this.errors.parse(err as HttpErrorResponse)),
        });
      },
    });
  }

  protected isLogged(a: CrmLeadActivity): boolean {
    return a.kind <= LeadActivityKind.Meeting;
  }

  protected title(a: CrmLeadActivity): string {
    if (a.kind === LeadActivityKind.StatusChanged && a.toStatus) {
      return this.catalog.t('leadAct.movedTo', {
        status: this.catalog.t(LEAD_STATUS_KEYS[a.toStatus]),
      });
    }
    if (a.kind === LeadActivityKind.FollowUpSet) {
      return a.followUpAtUtc
        ? this.catalog.t('leadAct.followUpOn', {
            date: formatCairoDate(a.followUpAtUtc, this.catalog.locale()),
          })
        : this.catalog.t('leadAct.followUpCleared');
    }
    return this.catalog.t(KIND_KEYS[a.kind]);
  }

  protected when(a: CrmLeadActivity): string {
    return a.createdAtUtc ? formatCairoDateTime(a.createdAtUtc, this.catalog.locale()) : '';
  }

  protected actor(a: CrmLeadActivity): string | null {
    if (!a.actorEmployeeId) return null;
    const name = this.people()[a.actorEmployeeId];
    return name ? this.catalog.t('leadAct.by', { name }) : null;
  }
}
