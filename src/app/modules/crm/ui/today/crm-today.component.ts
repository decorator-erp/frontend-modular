import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, firstValueFrom, of } from 'rxjs';
import { CatalogService } from '@platform/i18n/catalog.service';
import type { CatalogKey } from '@platform/i18n/catalog/en';
import { formatCairoDate, formatCairoDateTime } from '@platform/i18n/intl-locale';
import { PERM, PermissionsService } from '@platform/permissions';
import { PeraButtonComponent, PeraPageHeaderComponent, PeraSkeletonComponent } from '@ds';
import { CrmLeadService, type CrmLead } from '../../data/crm-lead.service';
import { CrmMeService } from '../../data/crm-me.service';
import {
  CrmMyGatheringWorkService,
  type MyGatheringWorkItem,
} from '../../data/crm-my-gathering-work.service';
import type { CrmLeadStatusCounts } from '../../model';
import { LeadStatus } from '../../model/crm-enums';
import { LEAD_STATUS_KEYS } from '../leads/lead-labels';
import { FOLLOW_UP_KEYS, dueBeforeTomorrow, followUpState } from '../leads/lead-meta';

interface FunnelCell {
  status: LeadStatus;
  label: CatalogKey;
  count: number;
}

/** How many rows each desk section shows before "See all". */
export const TODAY_SECTION_SIZE = 8;

const OPEN_STATUSES = [LeadStatus.New, LeadStatus.Contacted, LeadStatus.Qualified];

/**
 * CRM-R1 (option D): `/crm/today` — the CRM landing desk. What needs doing today comes first:
 * follow-ups due (mine when the caller is an employee), new leads nobody owns, and the caller's
 * gathering work; the pipeline counts sit on top as a one-line funnel into the leads board.
 */
@Component({
  selector: 'app-crm-today',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, PeraButtonComponent, PeraPageHeaderComponent, PeraSkeletonComponent],
  host: { class: 'block bg-bg min-h-full' },
  template: `
    <pera-page-header [title]="catalog.t('today.title')">
      <span toolbar class="fs-caption text-text-secondary">{{ todayLabel }}</span>
      <div actions class="flex items-center gap-2">
        <pera-button variant="primary" [routerLink]="['/crm/leads']">{{
          catalog.t('today.openBoard')
        }}</pera-button>
      </div>
    </pera-page-header>

    <div class="px-4 sm:px-6 py-4 flex flex-col gap-4">
      <!-- The funnel: one tap per stage into the board. Scrolls sideways on a phone. -->
      <nav
        class="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0"
        [attr.aria-label]="catalog.t('today.pipeline')"
      >
        <ol
          class="m-0 p-0 list-none flex gap-2 min-w-max sm:min-w-0 sm:grid sm:grid-cols-5"
          data-testid="today-funnel"
        >
          @for (cell of funnel(); track cell.status) {
            <li>
              <a
                class="flex flex-col gap-0.5 rounded-card border border-border-soft bg-surface px-4 py-3 min-w-[7.5rem] no-underline text-text hover:border-accent"
                [routerLink]="['/crm/leads']"
                [queryParams]="{ status: cell.status }"
              >
                <span class="fs-caption text-text-muted">{{ catalog.t(cell.label) }}</span>
                <span class="text-2xl font-extrabold tabular-nums">{{ cell.count }}</span>
              </a>
            </li>
          }
        </ol>
      </nav>

      <div class="grid gap-4 lg:grid-cols-2">
        <!-- Follow-ups due -->
        <section
          class="bg-surface border border-border-soft rounded-card p-4 flex flex-col gap-2"
          data-testid="today-due"
        >
          <header class="flex items-center justify-between gap-2">
            <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
              {{ catalog.t(me.employeeId() ? 'today.myFollowUps' : 'today.followUps') }}
            </h2>
            <span class="fs-caption font-bold tabular-nums">{{ dueTotal() }}</span>
          </header>
          @if (loading()) {
            <pera-skeleton [height]="56" />
          } @else if (!due().length) {
            <p class="m-0 fs-body-sm text-text-muted">{{ catalog.t('today.noneDue') }}</p>
          } @else {
            <ul class="m-0 p-0 list-none divide-y divide-border-soft">
              @for (lead of due(); track lead.id) {
                <li>
                  <a
                    class="flex items-center gap-3 py-2 no-underline text-text min-h-11"
                    [routerLink]="['/crm/leads', lead.id]"
                  >
                    <span class="flex-1 min-w-0 flex flex-col">
                      <span class="font-semibold truncate"
                        >{{ lead.firstName }} {{ lead.lastName }}</span
                      >
                      <span class="fs-caption text-text-muted">{{
                        catalog.t(statusKey(lead.status))
                      }}</span>
                    </span>
                    <span
                      class="fs-caption font-bold shrink-0"
                      [class.text-warning-ink]="followUp(lead) === 'overdue'"
                      >{{ followUpText(lead) }}</span
                    >
                  </a>
                </li>
              }
            </ul>
          }
        </section>

        <!-- Unassigned new leads -->
        <section
          class="bg-surface border border-border-soft rounded-card p-4 flex flex-col gap-2"
          data-testid="today-unassigned"
        >
          <header class="flex items-center justify-between gap-2">
            <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
              {{ catalog.t('today.unassigned') }}
            </h2>
            <span class="fs-caption font-bold tabular-nums">{{ unassignedTotal() }}</span>
          </header>
          @if (loading()) {
            <pera-skeleton [height]="56" />
          } @else if (!unassigned().length) {
            <p class="m-0 fs-body-sm text-text-muted">{{ catalog.t('today.noneUnassigned') }}</p>
          } @else {
            <ul class="m-0 p-0 list-none divide-y divide-border-soft">
              @for (lead of unassigned(); track lead.id) {
                <li>
                  <a
                    class="flex items-center gap-3 py-2 no-underline text-text min-h-11"
                    [routerLink]="['/crm/leads', lead.id]"
                  >
                    <span class="flex-1 min-w-0 font-semibold truncate"
                      >{{ lead.firstName }} {{ lead.lastName }}</span
                    >
                    <span class="fs-caption text-text-muted shrink-0">{{ createdText(lead) }}</span>
                  </a>
                </li>
              }
            </ul>
          }
        </section>

        <!-- Gathering work -->
        @if (canGather) {
          <section
            class="bg-surface border border-border-soft rounded-card p-4 flex flex-col gap-2 lg:col-span-2"
            data-testid="today-gathering"
          >
            <header class="flex items-center justify-between gap-2">
              <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
                {{ catalog.t('today.gathering') }}
              </h2>
              <a class="fs-caption text-accent" [routerLink]="['/crm/my-work']">{{
                catalog.t('today.seeAll')
              }}</a>
            </header>
            @if (loading()) {
              <pera-skeleton [height]="56" />
            } @else if (!work().length) {
              <p class="m-0 fs-body-sm text-text-muted">{{ catalog.t('today.noGathering') }}</p>
            } @else {
              <ul class="m-0 p-0 list-none grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                @for (row of work(); track row.trackKey) {
                  <li>
                    <a
                      class="flex flex-col gap-1 rounded-control border border-border-soft px-3 py-2 no-underline text-text hover:border-accent"
                      [routerLink]="['/crm/projects', row.projectId]"
                    >
                      <span class="font-semibold truncate">{{ row.projectName }}</span>
                      <span class="fs-caption text-text-muted truncate">{{
                        row.stageName ?? row.taskName
                      }}</span>
                      <span class="fs-caption">{{ workLine(row) }}</span>
                    </a>
                  </li>
                }
              </ul>
            }
          </section>
        }
      </div>
    </div>
  `,
})
export class CrmTodayComponent {
  protected readonly catalog = inject(CatalogService);
  protected readonly me = inject(CrmMeService);
  private readonly leads = inject(CrmLeadService);
  private readonly myWork = inject(CrmMyGatheringWorkService);
  private readonly perms = inject(PermissionsService);

  protected readonly canGather = this.perms.can(PERM.crm.briefs.read);
  protected readonly todayLabel = formatCairoDate(new Date().toISOString(), this.catalog.locale());

  protected readonly loading = signal(true);
  protected readonly counts = signal<CrmLeadStatusCounts | null>(null);
  protected readonly due = signal<CrmLead[]>([]);
  protected readonly dueTotal = signal(0);
  protected readonly unassigned = signal<CrmLead[]>([]);
  protected readonly unassignedTotal = signal(0);
  protected readonly work = signal<MyGatheringWorkItem[]>([]);

  protected readonly funnel = computed<FunnelCell[]>(() => {
    const c = this.counts();
    const cell = (status: LeadStatus, count: number | undefined): FunnelCell => ({
      status,
      label: LEAD_STATUS_KEYS[status],
      count: count ?? 0,
    });
    return [
      cell(LeadStatus.New, c?.new),
      cell(LeadStatus.Contacted, c?.contacted),
      cell(LeadStatus.Qualified, c?.qualified),
      cell(LeadStatus.Converted, c?.converted),
      cell(LeadStatus.Unqualified, c?.unqualified),
    ];
  });

  private started = false;

  constructor() {
    // Wait for "who am I" so the follow-ups section can read "mine" in one request.
    effect(() => {
      if (!this.me.ready() || this.started) return;
      this.started = true;
      void this.load(this.me.employeeId());
    });
  }

  protected statusKey(status: LeadStatus): CatalogKey {
    return LEAD_STATUS_KEYS[status];
  }

  protected followUp(lead: CrmLead): ReturnType<typeof followUpState> {
    return followUpState(lead);
  }

  protected followUpText(lead: CrmLead): string {
    const state = followUpState(lead);
    if (state === 'none' || !lead.nextFollowUpAtUtc) return '';
    return this.catalog
      .t(FOLLOW_UP_KEYS[state])
      .replace('{date}', formatCairoDate(lead.nextFollowUpAtUtc, this.catalog.locale()));
  }

  protected createdText(lead: CrmLead): string {
    return lead.createdAtUtc ? formatCairoDate(lead.createdAtUtc, this.catalog.locale()) : '';
  }

  protected workLine(row: MyGatheringWorkItem): string {
    const locale = this.catalog.locale();
    if (row.nextMeetingAtUtc) {
      return this.catalog
        .t('today.nextMeeting')
        .replace('{date}', formatCairoDateTime(row.nextMeetingAtUtc, locale));
    }
    if (row.openPeriodClosesAtUtc) {
      return this.catalog
        .t('today.periodCloses')
        .replace('{date}', formatCairoDate(row.openPeriodClosesAtUtc, locale));
    }
    const pending = row.taskBlock.entryPending + row.taskBlock.itemPending;
    return this.catalog.t('today.waiting').replace('{n}', String(pending));
  }

  private async load(employeeId: string | null): Promise<void> {
    const none = of(null);
    const [counts, due, unassigned, work] = await Promise.all([
      firstValueFrom(this.leads.statusCounts().pipe(catchError(() => none))),
      firstValueFrom(
        this.leads
          .search({
            statuses: OPEN_STATUSES,
            ownerId: employeeId ?? undefined,
            followUpDueBefore: dueBeforeTomorrow(),
            pageSize: TODAY_SECTION_SIZE,
          })
          .pipe(catchError(() => none)),
      ),
      firstValueFrom(
        this.leads
          .search({ statuses: [LeadStatus.New], unassigned: true, pageSize: TODAY_SECTION_SIZE })
          .pipe(catchError(() => none)),
      ),
      this.canGather
        ? firstValueFrom(this.myWork.list().pipe(catchError(() => of([]))))
        : Promise.resolve([]),
    ]);
    this.counts.set(counts);
    this.due.set(due?.items ?? []);
    this.dueTotal.set(due?.totalCount ?? 0);
    this.unassigned.set(unassigned?.items ?? []);
    this.unassignedTotal.set(unassigned?.totalCount ?? 0);
    this.work.set(work.slice(0, 6));
    this.loading.set(false);
  }
}
