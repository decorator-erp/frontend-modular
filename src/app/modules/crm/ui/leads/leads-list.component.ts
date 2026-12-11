import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  TemplateRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, catchError, of } from 'rxjs';
import {
  CrmLeadService,
  type CrmLead,
  type CrmLeadSearchOptions,
} from '../../data/crm-lead.service';
import { CrmMeService } from '../../data/crm-me.service';
import { CatalogService } from '@platform/i18n/catalog.service';
import { formatCairoDate } from '@platform/i18n/intl-locale';
import { emptyPage, type PagedResult } from '@platform/types';
import type { CrmLeadStatusCounts } from '../../model';
import { LeadSource, LeadStatus, ProjectSector } from '../../model/crm-enums';
import { ToastService } from '@platform/feedback/toast.service';
import { ErrorHandlerService, friendly } from '@platform/http/error-handler.service';
import { CanDirective, PERM } from '@platform/permissions';
import { EmployeeService } from '@modules/people';
import {
  ColumnDef,
  EmptyCta,
  FilterFacet,
  FilterState,
  ModalService,
  PeraAvatarComponent,
  PeraAlertComponent,
  PeraButtonComponent,
  PeraDataTableComponent,
  PeraEmptyComponent,
  PeraFilterBarComponent,
  PeraPageHeaderComponent,
  PeraPaginationComponent,
  PeraSegmentedComponent,
  PeraSkeletonComponent,
  PeraSelectComponent,
  PeraStatusBadgeComponent,
  SegmentedOption,
  SelectOption,
} from '@ds';
import { CrmLeadFormComponent } from '../dashboard/forms/lead-form.component';
import { LEAD_SOURCE_KEYS, LEAD_STATUS_KEYS, LEAD_STATUS_TONE } from './lead-labels';
import { LeadPreviewComponent } from './lead-preview.component';
import { SECTOR_KEYS } from '../brief/brief-head.component';
import {
  LostReasonDialogComponent,
  type LostReasonDialogData,
} from './lost-reason-dialog.component';
import {
  FOLLOW_UP_KEYS,
  PIPELINE,
  ageDays,
  canMove,
  dueBeforeTomorrow,
  followUpState,
  intakeProgress,
} from './lead-meta';

type LeadsView = 'board' | 'cards' | 'table';
type OwnerMode = 'all' | 'mine' | 'unassigned';

/** CRM-R1: the board asks for one big page so every column is complete for most offices. */
const BOARD_PAGE_SIZE = 200;

const STATUS_ORDER: LeadStatus[] = [
  LeadStatus.New,
  LeadStatus.Contacted,
  LeadStatus.Qualified,
  LeadStatus.Unqualified,
  LeadStatus.Converted,
];

/**
 * Office leads index — v2 house pattern (page-header + filter-bar + Cards|Table). The view choice
 * persists per the projects-list idiom (`pera.leads.view`); both views render the SAME filtered
 * `rows()` — toggling never refetches. Rows link to the intake editor (`crm/leads/:leadId`).
 * The list DTO carries no intake flag or sector, so the card's intake dot + sector chip are built
 * as hidden slots (they light up unchanged once `LeadListItemResponse` grows `hasIntake`/`sectorLabel`).
 */
@Component({
  selector: 'app-crm-leads-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CanDirective,
    FormsModule,
    LeadPreviewComponent,
    PeraAvatarComponent,
    PeraAlertComponent,
    PeraButtonComponent,
    PeraDataTableComponent,
    PeraEmptyComponent,
    PeraFilterBarComponent,
    PeraPageHeaderComponent,
    PeraPaginationComponent,
    PeraSegmentedComponent,
    PeraSelectComponent,
    PeraSkeletonComponent,
    PeraStatusBadgeComponent,
  ],
  host: { class: 'block' },
  template: `
    <pera-page-header [title]="catalog.t('leads.listTitle')" [count]="paged().totalCount">
      <div actions class="max-md:hidden">
        <pera-button
          *peraCan="PERM.crm.leads.create"
          variant="primary"
          iconStart="plus"
          (click)="openNew()"
          >{{ catalog.t('nav.lead') }}</pera-button
        >
      </div>
      <div toolbar class="w-full flex items-center gap-3">
        <pera-filter-bar
          class="flex-1 min-w-0"
          [search]="true"
          [facets]="[]"
          [value]="filters()"
          (valueChange)="onFilters($event)"
          (clearAll)="onClear()"
        />
        <pera-segmented
          class="shrink-0"
          [ngModel]="view()"
          (ngModelChange)="setView($any($event))"
          [options]="viewOptions()"
        />
      </div>
    </pera-page-header>

    <!-- OS-6 status pills, CRM-R1: several can be on at once (any of them), All clears. -->
    <div class="px-4 md:px-6 lg:px-8 pb-3 flex gap-2 overflow-x-auto" data-status-pills>
      @for (pill of pills(); track pill.value) {
        <button
          type="button"
          [attr.data-pill]="pill.value || 'all'"
          [attr.aria-pressed]="pill.active"
          (click)="pickStatus(pill.value)"
          class="shrink-0 inline-flex items-center gap-2 px-3.5 h-[var(--space-10)] rounded-full border fs-body-sm font-semibold cursor-pointer transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent"
          [class.bg-sidebar]="pill.active"
          [class.text-sidebar-active-text]="pill.active"
          [class.border-sidebar]="pill.active"
          [class.bg-surface]="!pill.active"
          [class.border-border]="!pill.active"
          [class.text-text-secondary]="!pill.active"
          [class.hover:bg-surface-muted]="!pill.active"
        >
          {{ pill.label }}
          @if (pill.count !== null) {
            <span
              class="fs-label font-extrabold tabular-nums px-1.5 rounded-full"
              [class.bg-sidebar-hover]="pill.active"
              [class.bg-surface-muted]="!pill.active"
              >{{ pill.count }}</span
            >
          }
        </button>
      }
    </div>

    <!-- CRM-R1: owner, source, sector and follow-up filters (all server-side). -->
    <div
      class="px-4 md:px-6 lg:px-8 pb-4 flex flex-wrap items-center gap-3"
      data-testid="lead-filters"
    >
      <pera-segmented
        class="shrink-0"
        [ngModel]="ownerMode()"
        (ngModelChange)="setOwnerMode($any($event))"
        [options]="ownerOptions()"
      />
      <pera-select
        class="w-44"
        [options]="sourceOptions()"
        [ngModel]="sourceValue()"
        (ngModelChange)="setSource($event)"
        [placeholder]="catalog.t('leads.anySource')"
      />
      <pera-select
        class="w-44"
        [options]="sectorOptions()"
        [ngModel]="sectorValue()"
        (ngModelChange)="setSector($event)"
        [placeholder]="catalog.t('leads.anySector')"
      />
      <button
        type="button"
        data-testid="filter-due"
        [attr.aria-pressed]="dueOnly()"
        (click)="toggleDue()"
        class="inline-flex items-center gap-2 px-3.5 h-[var(--space-10)] rounded-full border fs-body-sm font-semibold cursor-pointer transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent"
        [class.bg-warning-soft]="dueOnly()"
        [class.border-warning]="dueOnly()"
        [class.text-warning-ink]="dueOnly()"
        [class.bg-surface]="!dueOnly()"
        [class.border-border]="!dueOnly()"
        [class.text-text-secondary]="!dueOnly()"
      >
        {{ catalog.t('leads.followUpDue') }}
      </button>
      @if (hasExtraFilters()) {
        <pera-button size="sm" variant="ghost" (click)="clearExtras()">{{
          catalog.t('leads.clearFilters')
        }}</pera-button>
      }
    </div>

    <div class="px-4 md:px-6 lg:px-8 pb-8">
      @if (loading()) {
        @if (view() === 'cards') {
          <div
            class="grid gap-3"
            [style.gridTemplateColumns]="'repeat(auto-fill, minmax(var(--w-panel), 1fr))'"
          >
            @for (i of skeletonRows; track i) {
              <pera-skeleton [height]="132" rounded="sm" />
            }
          </div>
        } @else {
          <pera-skeleton [height]="360" rounded="sm" />
        }
      } @else if (loadError()) {
        <pera-alert tone="danger" data-testid="leads-load-error">
          <div class="flex items-center justify-between gap-3 flex-wrap">
            <span>{{ catalog.t('leads.loadFailed') }}</span>
            <pera-button size="sm" variant="secondary" (click)="retry()">{{
              catalog.t('common.retry')
            }}</pera-button>
          </div>
        </pera-alert>
      } @else if (!rows().length) {
        <pera-empty
          [title]="catalog.t('leads.empty')"
          [description]="catalog.t('leads.emptyMsg')"
          iconName="inbox"
          [cta]="emptyCta()"
        />
      } @else if (view() === 'board') {
        <!-- CRM-R1 (option A): the pipeline board. Drag a card to another column to move it; a move
             the status map refuses is not offered as a drop target. Won opens the convert page. -->
        <div
          class="flex gap-3 sm:gap-4 overflow-x-auto pb-2 items-start snap-x snap-mandatory sm:snap-none"
          data-testid="lead-board"
        >
          @for (col of board(); track col.status) {
            <section
              class="shrink-0 w-[85vw] max-w-[17.5rem] snap-start rounded-card bg-surface-muted border border-border-soft flex flex-col"
              [attr.data-column]="col.status"
              [class.ring-2]="dropTarget() === col.status"
              [class.ring-accent]="dropTarget() === col.status"
              (dragover)="onDragOver($event, col.status)"
              (dragleave)="dropTarget.set(null)"
              (drop)="onDrop($event, col.status)"
            >
              <header class="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
                <h2 class="m-0 fs-body-sm font-extrabold text-text-primary">{{ col.label }}</h2>
                <span
                  class="fs-label font-extrabold tabular-nums px-2 rounded-full bg-surface text-text-secondary"
                  >{{ col.count }}</span
                >
              </header>
              <div class="flex flex-col gap-2 px-2 pb-3 min-h-[var(--space-16)]">
                @for (row of col.rows; track row.id) {
                  <button
                    type="button"
                    draggable="true"
                    (dragstart)="onDragStart($event, row)"
                    (dragend)="dragging.set(null); dropTarget.set(null)"
                    (click)="open(row)"
                    [attr.data-lead-card]="row.id"
                    class="text-start bg-surface border border-border-soft rounded-card shadow-[var(--shadow-card)] p-3 flex flex-col gap-2 cursor-grab hover:border-border-strong transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent"
                    [class.opacity-50]="dragging()?.id === row.id"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <span class="font-extrabold text-text-primary truncate"
                        >{{ row.firstName }} {{ row.lastName }}</span
                      >
                      @if (age(row); as d) {
                        <span class="fs-caption text-text-muted shrink-0 tabular-nums">{{
                          d
                        }}</span>
                      }
                    </div>
                    <div class="fs-caption text-text-secondary truncate">
                      {{ catalog.t(sourceKey(row.source)) }}
                      @if (row.phone) {
                        · <span dir="ltr">{{ row.phone }}</span>
                      }
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                      @if (sectorLabel(row); as sector) {
                        <span
                          class="fs-label px-2 py-0.5 rounded-full bg-sand-soft text-sand-ink font-bold"
                          >{{ sector }}</span
                        >
                      }
                      @if (followUpLabel(row); as fu) {
                        <span
                          class="fs-label px-2 py-0.5 rounded-full font-bold"
                          [class.bg-warning-soft]="fu.urgent"
                          [class.text-warning-ink]="fu.urgent"
                          [class.bg-accent-soft]="!fu.urgent"
                          [class.text-accent]="!fu.urgent"
                          >{{ fu.text }}</span
                        >
                      }
                      @if (row.status === LeadStatus.Unqualified && row.lostReason) {
                        <span class="fs-label text-text-muted truncate">{{ row.lostReason }}</span>
                      }
                    </div>
                    <div
                      class="flex items-center justify-between gap-2 pt-2 border-t border-border-soft"
                    >
                      <span class="flex items-center gap-1.5 min-w-0">
                        <pera-avatar [name]="ownerName(row)" size="xs" />
                        <span class="fs-label text-text-secondary truncate">{{
                          ownerName(row)
                        }}</span>
                      </span>
                      <span class="fs-label text-text-muted shrink-0"
                        >{{ catalog.t('leads.intakeShort') }} {{ intake(row) }}</span
                      >
                    </div>
                  </button>
                } @empty {
                  <p class="m-0 px-2 py-3 fs-caption text-text-muted text-center">
                    {{ catalog.t('leads.columnEmpty') }}
                  </p>
                }
              </div>
            </section>
          }
        </div>
        @if (paged().totalCount > rows().length) {
          <p class="mt-3 fs-caption text-text-muted">
            {{
              catalog.t('leads.boardTruncated', { shown: rows().length, total: paged().totalCount })
            }}
          </p>
        }
      } @else if (view() === 'cards') {
        <div
          class="grid gap-3"
          [style.gridTemplateColumns]="'repeat(auto-fill, minmax(var(--w-panel), 1fr))'"
        >
          @for (row of rows(); track row.id) {
            <button
              type="button"
              (click)="open(row)"
              class="text-start bg-surface border border-border-soft rounded-card shadow-[var(--shadow-card)] p-4 flex flex-col gap-3 cursor-pointer hover:border-border-strong transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
              [class.opacity-60]="isConverted(row)"
            >
              <!-- Header: name + phone · status -->
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 flex items-center gap-3">
                  <pera-avatar [name]="row.firstName + ' ' + row.lastName" size="md" />
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="font-extrabold text-text-primary truncate"
                        >{{ row.firstName }} {{ row.lastName }}</span
                      >
                    </div>
                    @if (row.phone) {
                      <div class="fs-caption text-text-muted mt-0.5" dir="ltr">{{ row.phone }}</div>
                    }
                  </div>
                </div>
                <pera-status-badge
                  class="shrink-0"
                  [tone]="statusTone(row.status)"
                  [label]="catalog.t(statusKey(row.status))"
                />
              </div>

              <!-- Meta: source, sector, follow-up, intake progress (CRM-R1) -->
              <div class="flex items-center gap-2.5 flex-wrap fs-label text-text-secondary">
                <span
                  ><span class="text-text-muted">{{ catalog.t('leads.colSource') }}:</span>
                  {{ catalog.t(sourceKey(row.source)) }}</span
                >
                @if (sectorLabel(row); as sector) {
                  <span class="px-2 py-0.5 rounded-full bg-sand-soft text-sand-ink font-bold">{{
                    sector
                  }}</span>
                }
                @if (followUpLabel(row); as fu) {
                  <span
                    class="px-2 py-0.5 rounded-full font-bold"
                    [class.bg-warning-soft]="fu.urgent"
                    [class.text-warning-ink]="fu.urgent"
                    [class.bg-accent-soft]="!fu.urgent"
                    [class.text-accent]="!fu.urgent"
                    >{{ fu.text }}</span
                  >
                }
                <span class="text-text-muted"
                  >{{ catalog.t('leads.intakeShort') }} {{ intake(row) }}</span
                >
              </div>

              <!-- Footer: owner avatar + name · open action -->
              <div class="flex items-center justify-between gap-2 pt-2 border-t border-border">
                <div class="flex items-center gap-1.5 min-w-0">
                  <pera-avatar [name]="ownerName(row)" size="xs" />
                  <span class="fs-label text-text-secondary truncate">{{ ownerName(row) }}</span>
                </div>
                <!-- Decorative affordance: the whole card is the button; nesting a real button here would be invalid HTML. -->
                <span class="fs-label text-accent shrink-0" aria-hidden="true"
                  >{{ catalog.t('common.view') }}
                  <span class="inline-block rtl:rotate-180">→</span></span
                >
              </div>
            </button>
          }
        </div>
        <div class="mt-3">
          <pera-pagination
            [page]="paged().page"
            [pageSize]="paged().pageSize || pageSize"
            [totalCount]="paged().totalCount"
            (pageChange)="goToPage($event)"
          />
        </div>
      } @else {
        <!-- OS-6: on desktop a row opens the preview panel beside the table; elsewhere it opens
             the lead. -->
        <div
          class="grid gap-5 items-start"
          [class]="selected() ? 'lg:grid-cols-[minmax(0,1fr)_var(--w-rail)]' : ''"
        >
          <pera-data-table
            class="min-w-0"
            [columns]="columns()"
            [rows]="rows()"
            [rowId]="rowId"
            [hasRowClick]="true"
            [page]="paged().page"
            [pageSize]="paged().pageSize || pageSize"
            [totalCount]="paged().totalCount"
            (pageChange)="goToPage($event)"
            (rowClick)="select($event)"
          />
          @if (selected(); as lead) {
            <app-lead-preview
              class="max-lg:hidden sticky top-[calc(var(--topbar-h)+var(--space-4))]"
              [lead]="lead"
              [ownerName]="ownerName(lead)"
              (closed)="selected.set(null)"
              (changed)="afterStatusChange()"
            />
          }
        </div>
      }
    </div>

    <ng-template #nameTpl let-row>
      <div class="flex items-center gap-3 min-w-0" [attr.data-lead-row]="row.id">
        <pera-avatar [name]="row.firstName + ' ' + row.lastName" size="sm" />
        <div class="flex flex-col gap-0.5 min-w-0">
          <span
            class="font-bold text-text-primary truncate"
            [class.text-accent]="selected()?.id === row.id"
            >{{ row.firstName }} {{ row.lastName }}</span
          >
          @if (row.phone) {
            <span class="fs-caption text-text-muted" dir="ltr">{{ row.phone }}</span>
          }
        </div>
      </div>
    </ng-template>
    <ng-template #statusTpl let-row>
      <pera-status-badge
        [tone]="statusTone(row.status)"
        [label]="catalog.t(statusKey(row.status))"
      />
    </ng-template>
  `,
})
export class CrmLeadsListComponent implements OnInit {
  private readonly leads = inject(CrmLeadService);
  private readonly directory = inject(EmployeeService);
  private readonly modal = inject(ModalService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly me = inject(CrmMeService);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ErrorHandlerService);
  protected readonly catalog = inject(CatalogService);
  protected readonly PERM = PERM;
  protected readonly LeadStatus = LeadStatus;

  private readonly nameTpl = viewChild.required<TemplateRef<unknown>>('nameTpl');
  private readonly statusTpl = viewChild.required<TemplateRef<unknown>>('statusTpl');

  readonly loading = signal(true);
  /** The last page fetch failed: say so with a Retry, never render it as "no leads". */
  readonly loadError = signal(false);
  /** One server page (009b #1): status and search filter server-side, newest first. */
  readonly paged = signal<PagedResult<CrmLead>>(emptyPage<CrmLead>());
  readonly pageSize = 50;
  private readonly page = signal(1);
  private readonly owners = signal<Record<string, string>>({});
  readonly filters = signal<FilterState>({});
  private listSub?: Subscription;
  private countsSub?: Subscription;
  /** Pill counts from `status-counts` (009b #2), under the list's search filter. */
  private readonly counts = signal<CrmLeadStatusCounts | null>(null);

  readonly rows = computed(() => this.paged().items);

  readonly facets = computed<FilterFacet[]>(() => [
    {
      key: 'status',
      label: this.catalog.t('leads.colStatus'),
      options: STATUS_ORDER.map((s) => {
        const label = this.catalog.t(LEAD_STATUS_KEYS[s]);
        const count = this.statusCount(s);
        return { value: String(s), label: count === null ? label : `${label} · ${count}` };
      }),
    },
  ]);

  /** OS-6: the lead shown in the desktop preview panel. */
  readonly selected = signal<CrmLead | null>(null);

  /**
   * OS-6: All plus one pill per status, counted by status-counts under the other filters. CRM-R1: the
   * pills are a multi-select — every picked status is sent (`statuses`), not only the last one.
   */
  readonly pills = computed(() => {
    const picked = this.pickedStatuses();
    const c = this.counts();
    return [
      {
        value: '',
        label: this.catalog.t('leads.allStatuses'),
        count: c ? c.total : null,
        active: picked.length === 0,
      },
      ...STATUS_ORDER.map((s) => ({
        value: String(s),
        label: this.catalog.t(LEAD_STATUS_KEYS[s]),
        count: this.statusCount(s),
        active: picked.includes(s),
      })),
    ];
  });

  /** The statuses picked in the pills (any of them). */
  readonly pickedStatuses = computed<LeadStatus[]>(() =>
    (this.filters().facets?.['status'] ?? []).map((v) => Number(v) as LeadStatus),
  );

  /** A status pill toggles itself; All clears the status filter. */
  pickStatus(value: string): void {
    const current = this.filters().facets?.['status'] ?? [];
    const next = !value
      ? []
      : current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
    this.onFilters({ ...this.filters(), facets: next.length ? { status: next } : {} });
  }

  // ---- CRM-R1 filters: owner, source, sector, follow-up due ----

  readonly ownerMode = signal<OwnerMode>('all');
  readonly sourceValue = signal<string | null>(null);
  readonly sectorValue = signal<string | null>(null);
  readonly dueOnly = signal(false);

  readonly ownerOptions = computed<SegmentedOption[]>(() => [
    { value: 'all', label: this.catalog.t('leads.ownerAll') },
    ...(this.me.employeeId() ? [{ value: 'mine', label: this.catalog.t('leads.ownerMine') }] : []),
    { value: 'unassigned', label: this.catalog.t('leads.unassigned') },
  ]);
  readonly sourceOptions = computed<SelectOption[]>(() =>
    (Object.keys(LEAD_SOURCE_KEYS) as unknown as LeadSource[]).map((k) => ({
      value: String(k),
      label: this.catalog.t(LEAD_SOURCE_KEYS[k]),
    })),
  );
  readonly sectorOptions = computed<SelectOption[]>(() =>
    (Object.keys(SECTOR_KEYS) as unknown as ProjectSector[]).map((k) => ({
      value: String(k),
      label: this.catalog.t(SECTOR_KEYS[k]),
    })),
  );
  readonly hasExtraFilters = computed(
    () =>
      this.ownerMode() !== 'all' || !!this.sourceValue() || !!this.sectorValue() || this.dueOnly(),
  );

  setOwnerMode(mode: OwnerMode): void {
    this.ownerMode.set(mode);
    this.refilter();
  }
  setSource(value: string | null): void {
    this.sourceValue.set(value || null);
    this.refilter();
  }
  setSector(value: string | null): void {
    this.sectorValue.set(value || null);
    this.refilter();
  }
  toggleDue(): void {
    this.dueOnly.update((v) => !v);
    this.refilter();
  }
  clearExtras(): void {
    this.ownerMode.set('all');
    this.sourceValue.set(null);
    this.sectorValue.set(null);
    this.dueOnly.set(false);
    this.refilter();
  }
  private refilter(): void {
    this.page.set(1);
    this.loadPage();
    this.loadCounts();
  }

  /** The filters the list and its counts share (everything but status and paging). */
  private sharedFilters(): Omit<
    CrmLeadSearchOptions,
    'pageNumber' | 'pageSize' | 'status' | 'statuses'
  > {
    const mode = this.ownerMode();
    const mine = mode === 'mine' ? (this.me.employeeId() ?? undefined) : undefined;
    let dueBefore: string | undefined;
    if (this.dueOnly()) dueBefore = dueBeforeTomorrow();
    return {
      search: this.filters().search,
      ownerId: mine,
      unassigned: mode === 'unassigned' || undefined,
      source: this.sourceValue() ? (Number(this.sourceValue()) as LeadSource) : undefined,
      sector: this.sectorValue() ? (Number(this.sectorValue()) as ProjectSector) : undefined,
      followUpDueBefore: dueBefore,
    };
  }

  // ---- CRM-R1 board (option A) ----

  readonly dragging = signal<CrmLead | null>(null);
  readonly dropTarget = signal<LeadStatus | null>(null);

  /** One column per pipeline stage (or per picked status), each with its rows and server count. */
  readonly board = computed(() => {
    const picked = this.pickedStatuses();
    const statuses = picked.length ? PIPELINE.filter((s) => picked.includes(s)) : PIPELINE;
    return statuses.map((status) => {
      const rows = this.rows().filter((r) => r.status === status);
      return {
        status,
        label: this.catalog.t(LEAD_STATUS_KEYS[status]),
        rows,
        count: this.statusCount(status) ?? rows.length,
      };
    });
  });

  onDragStart(event: DragEvent, row: CrmLead): void {
    this.dragging.set(row);
    event.dataTransfer?.setData('text/plain', row.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  /** A column accepts the drop only when the status map allows the move (Won: only from Qualified). */
  private accepts(row: CrmLead | null, target: LeadStatus): boolean {
    if (!row || row.status === target) return false;
    if (target === LeadStatus.Converted) return row.status === LeadStatus.Qualified;
    return canMove(row.status, target);
  }

  onDragOver(event: DragEvent, target: LeadStatus): void {
    if (!this.accepts(this.dragging(), target)) return;
    event.preventDefault();
    this.dropTarget.set(target);
  }

  async onDrop(event: DragEvent, target: LeadStatus): Promise<void> {
    event.preventDefault();
    const row = this.dragging();
    this.dragging.set(null);
    this.dropTarget.set(null);
    if (!row || !this.accepts(row, target)) return;
    await this.moveTo(row, target);
  }

  /** Moves a lead: Won opens the convert page, Lost asks why, anything else saves at once. */
  async moveTo(row: CrmLead, target: LeadStatus): Promise<void> {
    if (target === LeadStatus.Converted) {
      void this.router.navigate(['/crm/leads', row.id, 'convert']);
      return;
    }
    if (target === LeadStatus.Unqualified) {
      const data: LostReasonDialogData = {
        leadId: row.id,
        leadName: `${row.firstName} ${row.lastName}`,
      };
      const saved = await this.modal
        .open<boolean>(LostReasonDialogComponent, { size: 'sm', data })
        .afterClosed();
      if (saved) this.afterStatusChange();
      return;
    }
    this.leads.updateStatus(row.id, target).subscribe({
      next: () => {
        this.toast.show({ tone: 'success', message: this.catalog.t('lead.statusChanged') });
        this.afterStatusChange();
      },
      error: (err: unknown) => {
        this.toast.show({
          tone: 'danger',
          message: friendly(this.errors.parse(err as HttpErrorResponse)),
        });
        this.afterStatusChange();
      },
    });
  }

  protected age(row: CrmLead): string | null {
    const d = ageDays(row);
    return d === null ? null : this.catalog.t('leads.ageDays', { days: d });
  }

  protected intake(row: CrmLead): string {
    return intakeProgress(row);
  }

  protected followUpLabel(row: CrmLead): { text: string; urgent: boolean } | null {
    const state = followUpState(row);
    if (state === 'none') return null;
    const date = formatCairoDate(row.nextFollowUpAtUtc!, this.catalog.locale());
    return { text: this.catalog.t(FOLLOW_UP_KEYS[state], { date }), urgent: state !== 'upcoming' };
  }

  /** Desktop table: a row opens the preview; narrower screens open the lead page. */
  select(row: CrmLead): void {
    const wide = typeof matchMedia === 'function' && matchMedia('(min-width: 1024px)').matches;
    if (wide) this.selected.set(row);
    else this.open(row);
  }

  afterStatusChange(): void {
    this.selected.set(null);
    this.loadPage();
    this.loadCounts();
  }

  readonly columns = computed<ColumnDef<CrmLead>[]>(() => [
    {
      key: 'name',
      header: this.catalog.t('leads.colName'),
      minWidth: 220,
      template: this.nameTpl(),
    },
    {
      key: 'source',
      header: this.catalog.t('leads.colSource'),
      minWidth: 120,
      value: (r) => this.catalog.t(this.sourceKey(r.source)),
    },
    {
      key: 'status',
      header: this.catalog.t('leads.colStatus'),
      width: 140,
      template: this.statusTpl(),
    },
    {
      key: 'owner',
      header: this.catalog.t('leads.colOwner'),
      minWidth: 140,
      value: (r) => this.ownerName(r),
      hideBelowLg: true,
    },
  ]);

  /** Board|Cards|Table, persisted per the projects-list idiom (`pera.<feature>.view`). CRM-R1: Board first. */
  readonly view = signal<LeadsView>(
    (typeof localStorage !== 'undefined' &&
      (localStorage.getItem('pera.leads.view') as LeadsView)) ||
      'board',
  );
  protected readonly skeletonRows = [0, 1, 2, 3, 4, 5];

  readonly viewOptions = computed<SegmentedOption[]>(() => [
    { value: 'board', label: this.catalog.t('leads.board') },
    { value: 'cards', label: this.catalog.t('leads.cards') },
    { value: 'table', label: this.catalog.t('leads.table') },
  ]);

  readonly emptyCta = computed<EmptyCta>(() => ({
    label: this.catalog.t('nav.lead'),
    action: () => void this.openNew(),
    capability: PERM.crm.leads.create,
  }));

  constructor() {
    // OS-2: the phone tab bar's centre "New lead" lands here with `?new=1`. Open the form, then
    // drop the flag so Back or a refresh does not reopen it.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((q) => {
      // CRM-R1: the Today desk's funnel links here with `?status=N` — a list of that stage.
      const status = q.get('status');
      if (status && /^[1-5]$/.test(status)) {
        if (this.view() === 'board') this.view.set('cards');
        this.onFilters({ ...this.filters(), facets: { status: [status] } });
      }
      if (q.get('new') !== '1') return;
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { new: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
      void this.openNew();
    });
  }

  setView(v: LeadsView): void {
    const pageSizeChanges = (v === 'board') !== (this.view() === 'board');
    this.view.set(v);
    if (typeof localStorage !== 'undefined') localStorage.setItem('pera.leads.view', v);
    if (pageSizeChanges) {
      this.page.set(1);
      this.loadPage();
    }
  }

  /** LI-1: a website lead arrives unassigned. */
  protected ownerName(row: CrmLead): string {
    if (!row.ownerId) return this.catalog.t('leads.unassigned');
    return this.owners()[row.ownerId] ?? '—';
  }
  protected isConverted(row: CrmLead): boolean {
    return row.status === LeadStatus.Converted;
  }
  /** CRM-R1: the list row now carries the intake's sector. */
  protected sectorLabel(row: CrmLead): string | null {
    return row.sector ? this.catalog.t(SECTOR_KEYS[row.sector]) : null;
  }

  ngOnInit(): void {
    this.loadPage();
    this.loadCounts();
    this.directory
      .listPaged({ page: 1, pageSize: 500, isActive: true })
      .pipe(catchError(() => of(null)))
      .subscribe((paged) => {
        const map: Record<string, string> = {};
        for (const e of paged?.items ?? []) map[e.id] = e.fullName;
        this.owners.set(map);
      });
  }

  /** Fetch the current page under the current filters; a newer fetch cancels the older one. */
  private loadPage(): void {
    this.listSub?.unsubscribe();
    this.loading.set(true);
    this.loadError.set(false);
    this.listSub = this.leads
      .search({
        pageNumber: this.page(),
        pageSize: this.view() === 'board' ? BOARD_PAGE_SIZE : this.pageSize,
        statuses: this.pickedStatuses(),
        ...this.sharedFilters(),
      })
      .pipe(
        catchError(() => {
          this.loadError.set(true);
          return of(emptyPage<CrmLead>());
        }),
      )
      .subscribe((paged) => {
        this.paged.set(paged);
        this.loading.set(false);
      });
  }

  /** Re-run the failed page fetch (and the pill counts) under the same filters. */
  retry(): void {
    this.loadPage();
    this.loadCounts();
  }

  /** Status counts follow the other filters, never the status pick or the page. */
  private loadCounts(): void {
    this.countsSub?.unsubscribe();
    this.countsSub = this.leads
      .statusCounts(this.sharedFilters())
      .pipe(catchError(() => of(null)))
      .subscribe((counts) => this.counts.set(counts));
  }

  statusCount(status: LeadStatus): number | null {
    const c = this.counts();
    if (!c) return null;
    switch (status) {
      case LeadStatus.New:
        return c.new;
      case LeadStatus.Contacted:
        return c.contacted;
      case LeadStatus.Qualified:
        return c.qualified;
      case LeadStatus.Unqualified:
        return c.unqualified;
      case LeadStatus.Converted:
        return c.converted;
    }
  }

  goToPage(page: number): void {
    this.page.set(page);
    this.loadPage();
  }

  protected statusKey(status: LeadStatus) {
    return LEAD_STATUS_KEYS[status];
  }
  protected statusTone(status: LeadStatus) {
    return LEAD_STATUS_TONE[status];
  }
  protected sourceKey(source: LeadSource) {
    return LEAD_SOURCE_KEYS[source];
  }

  rowId = (row: CrmLead): string => row.id;

  onFilters(state: FilterState): void {
    this.filters.set(state);
    this.page.set(1);
    this.loadPage();
    this.loadCounts();
  }
  onClear(): void {
    this.filters.set({});
    this.page.set(1);
    this.loadPage();
    this.loadCounts();
  }

  open(row: CrmLead): void {
    void this.router.navigate(['/crm/leads', row.id]);
  }

  async openNew(): Promise<void> {
    const created = await this.modal
      .open<boolean>(CrmLeadFormComponent, { size: 'lg' })
      .afterClosed();
    if (created) this.ngOnInit();
  }
}
