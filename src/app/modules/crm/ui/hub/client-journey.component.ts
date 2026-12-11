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
import { formatCairoDate } from '@platform/i18n/intl-locale';
import { PERM, PermissionsService } from '@platform/permissions';
import { PeraIconComponent, PeraStatusBadgeComponent } from '@ds';
import { ProjectService, StageGateConditionService } from '@modules/projects';
import type { GateCondition, ProjectStage } from '@modules/projects';
import { CrmLeadService, INTAKE_QUESTION_COUNT, type CrmLead } from '../../data/crm-lead.service';
import { ApprovalState, RequirementPeriodStatus } from '../../model/crm-enums';
import { ClientHubStore } from '../../stores/client-hub.store';

export type JourneyState = 'done' | 'current' | 'todo' | 'blocked';

export interface JourneyStep {
  key: 'lead' | 'intake' | 'gathering' | 'brief' | 'selections' | 'project';
  label: CatalogKey;
  state: JourneyState;
  detail: string;
}

export interface CrmGateRow {
  id: string;
  label: string;
  type: CatalogKey;
  stageName: string;
  unlocks: boolean;
  satisfied: boolean;
  rejected: boolean;
}

const CRM_GATE_TYPES: Record<string, CatalogKey> = {
  CrmPeriodClosed: 'journey.gatePeriodClosed',
  CrmBriefApproved: 'journey.gateBriefApproved',
  CrmItemsResolved: 'journey.gateItemsResolved',
};

/** The most stages whose gates the panel reads — one request each. */
const MAX_GATE_STAGES = 12;

/**
 * CRM-R1 (option C): the client hub's journey rail. One line from the won lead to the project, built
 * from what the server already reports — the lead (`convertedClientId`), the project details' CRM stage
 * block, and the CRM gate conditions that hold a project stage until gathering is finished.
 */
@Component({
  selector: 'app-client-journey',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, PeraIconComponent, PeraStatusBadgeComponent],
  host: { class: 'block' },
  template: `
    <section
      class="bg-surface border border-border-soft rounded-card shadow-[var(--shadow-card)] p-4 flex flex-col gap-4"
      data-testid="client-journey"
    >
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h2 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
          {{ catalog.t('journey.title') }}
        </h2>
        @if (lead(); as l) {
          <a
            class="fs-caption text-accent"
            [routerLink]="['/crm/leads', l.id]"
            data-testid="journey-lead-link"
            >{{ catalog.t('journey.openLead') }}</a
          >
        }
      </div>

      <ol
        class="m-0 p-0 list-none grid gap-2 grid-cols-2 md:grid-cols-3 xl:grid-cols-6"
        data-testid="journey-steps"
      >
        @for (step of steps(); track step.key) {
          <li
            class="flex flex-col gap-1 rounded-control border px-3 py-2"
            [class.border-border-soft]="step.state !== 'current'"
            [class.border-accent]="step.state === 'current'"
            [class.bg-surface-muted]="step.state === 'done'"
            [attr.data-state]="step.state"
            [attr.aria-current]="step.state === 'current' ? 'step' : null"
          >
            <span class="flex items-center gap-1.5 fs-caption font-bold">
              @switch (step.state) {
                @case ('done') {
                  <pera-icon name="check" [size]="14" class="text-success" />
                }
                @case ('blocked') {
                  <pera-icon name="alert-triangle" [size]="14" class="text-danger" />
                }
                @case ('current') {
                  <span
                    class="inline-block size-2 rounded-full bg-accent"
                    aria-hidden="true"
                  ></span>
                }
                @default {
                  <span
                    class="inline-block size-2 rounded-full border border-border"
                    aria-hidden="true"
                  ></span>
                }
              }
              {{ catalog.t(step.label) }}
            </span>
            <span class="fs-caption text-text-muted">{{ step.detail }}</span>
          </li>
        }
      </ol>

      @if (gates().length) {
        <div class="flex flex-col gap-2" data-testid="journey-gates">
          <h3 class="m-0 fs-label uppercase tracking-wide text-text-muted font-bold">
            {{ catalog.t('journey.unlocks') }}
          </h3>
          <ul class="m-0 p-0 list-none flex flex-col divide-y divide-border-soft">
            @for (g of gates(); track g.id) {
              <li class="flex items-center gap-3 py-2 flex-wrap">
                <span class="flex-1 min-w-[12rem] flex flex-col">
                  <span class="fs-body-sm font-semibold">{{ g.label || catalog.t(g.type) }}</span>
                  <span class="fs-caption text-text-muted">{{
                    catalog
                      .t(g.unlocks ? 'journey.gateUnlocks' : 'journey.gateCompletes')
                      .replace('{stage}', g.stageName)
                  }}</span>
                </span>
                <pera-status-badge
                  [tone]="g.satisfied ? 'success' : g.rejected ? 'error' : 'warning'"
                  [label]="
                    catalog.t(
                      g.satisfied
                        ? 'journey.gateMet'
                        : g.rejected
                          ? 'journey.gateRejected'
                          : 'journey.gateWaiting'
                    )
                  "
                />
              </li>
            }
          </ul>
        </div>
      } @else if (stages().length && !loadingGates()) {
        <p class="m-0 fs-caption text-text-muted">{{ catalog.t('journey.noGates') }}</p>
      }
    </section>
  `,
})
export class ClientJourneyComponent {
  protected readonly catalog = inject(CatalogService);
  private readonly hub = inject(ClientHubStore);
  private readonly perms = inject(PermissionsService);
  private readonly leads = inject(CrmLeadService);
  private readonly projects = inject(ProjectService);
  private readonly gateService = inject(StageGateConditionService);

  protected readonly lead = signal<CrmLead | null>(null);
  protected readonly stages = signal<ProjectStage[]>([]);
  protected readonly gates = signal<CrmGateRow[]>([]);
  protected readonly loadingGates = signal(false);

  private loadedClient: string | null = null;

  constructor() {
    effect(() => {
      const clientId = this.hub.client()?.id ?? null;
      if (!clientId || clientId === this.loadedClient) return;
      this.loadedClient = clientId;
      void this.loadLead(clientId);
    });
    effect(() => {
      const projectId = this.hub.selectedProjectId();
      void this.loadProject(projectId);
    });
  }

  /** The CRM stage the journey reads: the first one not finished, else the last one. */
  private readonly crmStage = computed<ProjectStage | null>(() => {
    const crm = this.stages().filter((s) => s.crm);
    return crm.find((s) => s.status !== 'Completed') ?? crm.at(-1) ?? null;
  });

  /** The stage that follows the CRM stage — the work gathering unlocks. */
  private readonly nextStage = computed<ProjectStage | null>(() => {
    const crm = this.crmStage();
    if (!crm) return null;
    return (
      [...this.stages()]
        .sort((a, b) => a.order - b.order)
        .find((s) => s.order > crm.order && !s.crm) ?? null
    );
  });

  protected readonly steps = computed<JourneyStep[]>(() => {
    const t = (k: CatalogKey) => this.catalog.t(k);
    const lead = this.lead();
    const block = this.crmStage()?.crm ?? null;
    const next = this.nextStage();
    const hasProject = !!this.hub.selectedProjectId();

    const out: {
      key: JourneyStep['key'];
      label: CatalogKey;
      done: boolean;
      blocked?: boolean;
      detail: string;
    }[] = [];
    out.push({
      key: 'lead',
      label: 'journey.stepLead',
      done: true,
      detail: lead ? `${lead.firstName} ${lead.lastName}`.trim() : t('journey.directClient'),
    });
    const answered = lead?.intakeAnswered ?? 0;
    out.push({
      key: 'intake',
      label: 'journey.stepIntake',
      done: !lead || answered >= INTAKE_QUESTION_COUNT,
      detail: lead ? `${answered}/${INTAKE_QUESTION_COUNT}` : t('journey.notTracked'),
    });

    const period = block?.periodStatus ?? null;
    out.push({
      key: 'gathering',
      label: 'journey.stepGathering',
      done: period === RequirementPeriodStatus.Closed,
      detail:
        period === RequirementPeriodStatus.Open
          ? block?.closesAtUtc
            ? t('journey.closesOn').replace(
                '{date}',
                formatCairoDate(block.closesAtUtc, this.catalog.locale()),
              )
            : t('journey.open')
          : period === RequirementPeriodStatus.Closed
            ? t('journey.closed')
            : hasProject
              ? t('journey.notStarted')
              : t('journey.noProject'),
    });

    const brief = block?.briefStatus ?? null;
    out.push({
      key: 'brief',
      label: 'journey.stepBrief',
      done: brief === ApprovalState.Approved,
      blocked: brief === ApprovalState.Rejected,
      detail:
        brief === ApprovalState.Approved
          ? t('journey.approved')
          : brief === ApprovalState.PendingApproval
            ? t('journey.withClient')
            : brief === ApprovalState.Rejected
              ? t('journey.changesAsked')
              : brief === ApprovalState.Draft
                ? t('journey.draft')
                : t('journey.notStarted'),
    });

    const total = (block?.spaceTotal ?? 0) + (block?.itemTotal ?? 0);
    const pending = (block?.spacePending ?? 0) + (block?.itemPending ?? 0);
    out.push({
      key: 'selections',
      label: 'journey.stepSelections',
      done: total > 0 && pending === 0,
      detail:
        total === 0
          ? t('journey.notStarted')
          : t('journey.pendingOf')
              .replace('{n}', String(pending))
              .replace('{total}', String(total)),
    });

    out.push({
      key: 'project',
      label: 'journey.stepProject',
      done: !!next && next.status !== 'Locked',
      detail: next ? next.name : hasProject ? t('journey.noNextStage') : t('journey.noProject'),
    });

    let currentSet = false;
    return out.map((s) => {
      let state: JourneyState = s.done ? 'done' : 'todo';
      if (!s.done && s.blocked) state = 'blocked';
      if (!s.done && !currentSet) {
        currentSet = true;
        if (state === 'todo') state = 'current';
      }
      return { key: s.key, label: s.label, state, detail: s.detail };
    });
  });

  private async loadLead(clientId: string): Promise<void> {
    if (!this.perms.can(PERM.crm.leads.read)) return;
    const page = await firstValueFrom(
      this.leads
        .search({ convertedClientId: clientId, pageSize: 1 })
        .pipe(catchError(() => of(null))),
    );
    this.lead.set(page?.items[0] ?? null);
  }

  private async loadProject(projectId: string | null): Promise<void> {
    this.stages.set([]);
    this.gates.set([]);
    if (!projectId || !this.perms.can(PERM.projects.read)) return;
    const details = await firstValueFrom(
      this.projects.getDetails(projectId).pipe(catchError(() => of(null))),
    );
    if (this.hub.selectedProjectId() !== projectId || !details) return;
    this.stages.set(details.stages);

    const gated = details.stages.filter((s) => (s.gates?.total ?? 0) > 0).slice(0, MAX_GATE_STAGES);
    if (!gated.length) return;
    this.loadingGates.set(true);
    const lists = await Promise.all(
      gated.map((s) =>
        firstValueFrom(
          this.gateService
            .getByStage(projectId, s.id)
            .pipe(catchError(() => of([] as GateCondition[]))),
        ),
      ),
    );
    this.loadingGates.set(false);
    if (this.hub.selectedProjectId() !== projectId) return;
    const rows: CrmGateRow[] = [];
    gated.forEach((stage, i) => {
      for (const g of lists[i]) {
        const type = CRM_GATE_TYPES[g.conditionType];
        if (!type) continue;
        rows.push({
          id: g.id,
          label: g.label,
          type,
          stageName: stage.name,
          unlocks: g.trigger === 'Unlock',
          satisfied: g.isSatisfied,
          rejected: g.status === 'Rejected',
        });
      }
    });
    this.gates.set(rows);
  }
}
