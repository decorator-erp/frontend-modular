import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { PermissionsService } from '@platform/permissions';
import { ProjectService, StageGateConditionService } from '@modules/projects';
import { CrmLeadService } from '../../data/crm-lead.service';
import { ApprovalState, LeadStatus, RequirementPeriodStatus } from '../../model/crm-enums';
import { ClientHubStore } from '../../stores/client-hub.store';
import { ClientJourneyComponent } from './client-journey.component';

const settle = () => new Promise((r) => setTimeout(r));

function stage(id: string, order: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `Stage ${id}`,
    order,
    status: 'Locked',
    crm: null,
    gates: { total: 0 },
    ...extra,
  };
}

function make() {
  const details = {
    stages: [
      stage('S1', 1, {
        status: 'Active',
        crm: {
          periodStatus: RequirementPeriodStatus.Closed,
          closesAtUtc: null,
          briefStatus: ApprovalState.PendingApproval,
          spaceTotal: 2,
          spacePending: 1,
          itemTotal: 3,
          itemPending: 0,
        },
      }),
      stage('S2', 2, { gates: { total: 2 } }),
    ],
  };
  const gates = vi.fn(() =>
    of([
      {
        id: 'G1',
        conditionType: 'CrmBriefApproved',
        trigger: 'Unlock',
        label: '',
        isSatisfied: false,
        status: 'Pending',
      },
      {
        id: 'G2',
        conditionType: 'Task',
        trigger: 'Unlock',
        label: 'x',
        isSatisfied: false,
        status: 'Pending',
      },
    ]),
  );
  const leads = {
    search: vi.fn(() =>
      of({
        items: [
          {
            id: 'L1',
            firstName: 'Mona',
            lastName: 'Adel',
            status: LeadStatus.Converted,
            intakeAnswered: 6,
          },
        ],
        totalCount: 1,
      }),
    ),
  };
  TestBed.configureTestingModule({
    imports: [ClientJourneyComponent],
    providers: [
      provideRouter([]),
      {
        provide: ClientHubStore,
        useValue: { client: signal({ id: 'C1' }), selectedProjectId: signal('P1') },
      },
      { provide: PermissionsService, useValue: { can: () => true } },
      { provide: CrmLeadService, useValue: leads },
      { provide: ProjectService, useValue: { getDetails: () => of(details) } },
      { provide: StageGateConditionService, useValue: { getByStage: gates } },
    ],
  });
  const fixture = TestBed.createComponent(ClientJourneyComponent);
  fixture.detectChanges();
  return { fixture, leads, gates };
}

describe('ClientJourneyComponent (CRM-R1, option C)', () => {
  it('walks from the won lead to the project and marks the first unfinished step current', async () => {
    const { fixture, leads, gates } = make();
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(leads.search).toHaveBeenCalledWith(expect.objectContaining({ convertedClientId: 'C1' }));
    expect(gates).toHaveBeenCalledTimes(1); // only the stage that has gates
    const states = [...el.querySelectorAll('[data-testid="journey-steps"] li')].map((li) =>
      li.getAttribute('data-state'),
    );
    // lead, intake (6/6), gathering (closed) done; brief with the client is current; the rest wait.
    expect(states).toEqual(['done', 'done', 'done', 'current', 'todo', 'todo']);
  });

  it('lists only the CRM gates, with the stage they unlock', async () => {
    const { fixture } = make();
    await settle();
    fixture.detectChanges();
    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll(
      '[data-testid="journey-gates"] li',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Brief approved');
    expect(rows[0].textContent).toContain('Stage S2');
  });
});
