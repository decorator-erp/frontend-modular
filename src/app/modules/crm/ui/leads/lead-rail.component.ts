import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { CatalogService } from '@platform/i18n/catalog.service';
import { formatCairoDate, utcIsoToCairoLocalInput } from '@platform/i18n/intl-locale';
import { ErrorHandlerService, friendly } from '@platform/http/error-handler.service';
import { ToastService } from '@platform/feedback/toast.service';
import { CanDirective, PERM } from '@platform/permissions';
import type { CatalogKey } from '@platform/i18n/catalog/en';
import { PeraButtonComponent, PeraDateInputComponent, PeraIconComponent } from '@ds';
import { CrmLeadService, type CrmLead } from '../../data/crm-lead.service';
import type { LeadIntakeResponse } from '../../model';
import { LeadStatus } from '../../model/crm-enums';
import { canConvert, followUpInstant, followUpState, isOpen } from './lead-meta';

interface ReadinessCheck {
  key: CatalogKey;
  done: boolean;
}

/**
 * CRM-R1 (option B): the lead record's right rail — the next follow-up, how ready the lead is to become
 * a project, and the Convert action (only for a qualified lead). Once won it links the client and project.
 */
@Component({
  selector: 'app-lead-rail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CanDirective,
    FormsModule,
    RouterLink,
    PeraButtonComponent,
    PeraDateInputComponent,
    PeraIconComponent,
  ],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @let l = lead();
    @if (open()) {
      <section
        class="bg-surface border border-border-soft rounded-card shadow-[var(--shadow-card)] p-4 flex flex-col gap-3"
        data-testid="lead-next-step"
      >
        <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
          {{ catalog.t('leadRail.nextStep') }}
        </h2>
        @if (l.nextFollowUpAtUtc) {
          <p
            class="m-0 font-bold"
            [class.text-warning-ink]="followUp() === 'overdue'"
            data-testid="lead-follow-up"
          >
            {{ followUpText() }}
          </p>
        } @else {
          <p class="m-0 fs-body-sm text-text-muted">{{ catalog.t('leadRail.noFollowUp') }}</p>
        }
        <div *peraCan="PERM.crm.leads.update" class="flex items-end gap-2 flex-wrap">
          <pera-date-input
            class="flex-1 min-w-[10rem]"
            [ngModel]="pickedDate()"
            (ngModelChange)="pickedDate.set($event)"
            [attr.aria-label]="catalog.t('leadRail.followUpDate')"
          />
          <pera-button
            size="sm"
            variant="secondary"
            [disabled]="!pickedDate()"
            [loading]="saving()"
            (click)="saveFollowUp()"
            >{{ catalog.t('leadRail.setFollowUp') }}</pera-button
          >
          @if (l.nextFollowUpAtUtc) {
            <pera-button
              size="sm"
              variant="ghost"
              [disabled]="saving()"
              (click)="clearFollowUp()"
              >{{ catalog.t('leadRail.clear') }}</pera-button
            >
          }
        </div>
      </section>
    }

    @if (l.status !== LeadStatus.Converted && l.status !== LeadStatus.Unqualified) {
      <section
        class="bg-surface border border-border-soft rounded-card shadow-[var(--shadow-card)] p-4 flex flex-col gap-3"
        data-testid="lead-readiness"
      >
        <div class="flex items-center justify-between gap-2">
          <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
            {{ catalog.t('leadRail.ready') }}
          </h2>
          <span
            class="font-extrabold tabular-nums"
            [class.text-success]="readyCount() === checks().length"
            >{{ readyCount() }}/{{ checks().length }}</span
          >
        </div>
        <div class="h-2 rounded-full bg-surface-muted overflow-hidden" aria-hidden="true">
          <div class="h-2 rounded-full bg-success" [style.width.%]="readyPct()"></div>
        </div>
        <ul class="m-0 p-0 list-none flex flex-col gap-1.5">
          @for (c of checks(); track c.key) {
            <li class="flex items-center gap-2 fs-body-sm" [class.text-text-muted]="!c.done">
              <pera-icon
                [name]="c.done ? 'check' : 'x'"
                [size]="14"
                [class.text-success]="c.done"
              />
              {{ catalog.t(c.key) }}
            </li>
          }
        </ul>
        <div *peraCan="PERM.crm.leads.convert" class="flex flex-col gap-1.5">
          <pera-button
            variant="primary"
            [disabled]="!convertible()"
            (click)="convert.emit()"
            data-testid="lead-convert"
            >{{ catalog.t('leadRail.convert') }}</pera-button
          >
          <span class="fs-caption text-text-muted">{{
            catalog.t(convertible() ? 'leadRail.convertHint' : 'leadRail.qualifyFirst')
          }}</span>
        </div>
      </section>
    }

    @if (l.status === LeadStatus.Unqualified && l.lostReason) {
      <section
        class="bg-surface border border-border-soft rounded-card p-4 flex flex-col gap-1"
        data-testid="lead-lost"
      >
        <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
          {{ catalog.t('leadRail.lostBecause') }}
        </h2>
        <p class="m-0 fs-body-sm">{{ l.lostReason }}</p>
      </section>
    }

    @if (l.status === LeadStatus.Converted) {
      <section
        class="bg-surface border border-border-soft rounded-card shadow-[var(--shadow-card)] p-4 flex flex-col gap-2"
        data-testid="lead-won"
      >
        <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
          {{ catalog.t('leadRail.became') }}
        </h2>
        @if (l.convertedProjectId) {
          <a class="font-bold text-accent" [routerLink]="['/projects', l.convertedProjectId]">{{
            catalog.t('leadRail.openProject')
          }}</a>
          <a
            class="fs-body-sm text-accent"
            [routerLink]="['/crm/projects', l.convertedProjectId]"
            >{{ catalog.t('leadRail.openGathering') }}</a
          >
        }
        @if (l.convertedClientId) {
          <a class="fs-body-sm text-accent" [routerLink]="['/crm/clients', l.convertedClientId]">{{
            catalog.t('leads.viewClient')
          }}</a>
        }
      </section>
    }
  `,
})
export class LeadRailComponent {
  private readonly leads = inject(CrmLeadService);
  private readonly errors = inject(ErrorHandlerService);
  private readonly toast = inject(ToastService);
  protected readonly catalog = inject(CatalogService);
  protected readonly PERM = PERM;
  protected readonly LeadStatus = LeadStatus;

  readonly lead = input.required<CrmLead>();
  readonly intake = input<LeadIntakeResponse | null>(null);
  /** The follow-up changed: the page reloads the lead and its history. */
  readonly changed = output<void>();
  readonly convert = output<void>();

  readonly pickedDate = signal('');
  readonly saving = signal(false);

  protected readonly open = computed(() => isOpen(this.lead()));
  protected readonly followUp = computed(() => followUpState(this.lead()));
  protected readonly convertible = computed(() => canConvert(this.lead()));

  protected readonly followUpText = computed(() => {
    const at = this.lead().nextFollowUpAtUtc;
    if (!at) return '';
    const date = formatCairoDate(at, this.catalog.locale());
    const state = this.followUp();
    return this.catalog.t(
      state === 'overdue'
        ? 'leads.followUpOverdue'
        : state === 'today'
          ? 'leads.followUpToday'
          : 'leads.followUpOn',
      { date },
    );
  });

  /** What the office usually has before a lead becomes a project. Advisory: only Qualified is enforced. */
  protected readonly checks = computed<ReadinessCheck[]>(() => {
    const l = this.lead();
    const i = this.intake() ?? {};
    return [
      { key: 'leadRail.chkContact', done: !!(l.phone || l.email) },
      { key: 'leadRail.chkOwner', done: !!l.ownerId },
      { key: 'leadRail.chkSector', done: i.sector != null },
      { key: 'leadRail.chkUnit', done: !!i.unitAddress && i.areaSqm != null },
      {
        key: 'leadRail.chkFollowUp',
        done: !!l.nextFollowUpAtUtc || l.status === LeadStatus.Qualified,
      },
      { key: 'leadRail.chkQualified', done: l.status === LeadStatus.Qualified },
    ];
  });
  protected readonly readyCount = computed(() => this.checks().filter((c) => c.done).length);
  protected readonly readyPct = computed(() =>
    Math.round((this.readyCount() / this.checks().length) * 100),
  );

  constructor() {
    // Start the picker on the current follow-up's day.
    queueMicrotask(() => {
      const at = this.lead().nextFollowUpAtUtc;
      if (at) this.pickedDate.set(utcIsoToCairoLocalInput(at).slice(0, 10));
    });
  }

  saveFollowUp(): void {
    if (!this.pickedDate()) return;
    this.write(followUpInstant(this.pickedDate()));
  }

  clearFollowUp(): void {
    this.pickedDate.set('');
    this.write(null);
  }

  private write(atUtc: string | null): void {
    this.saving.set(true);
    this.leads.setFollowUp(this.lead().id, atUtc).subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.show({ tone: 'success', message: this.catalog.t('leadRail.followUpSaved') });
        this.changed.emit();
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
}
