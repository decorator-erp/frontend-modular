import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { PermissionsService } from '@platform/permissions';
import { CrmLeadService, type CrmLead } from '../../data/crm-lead.service';
import { CrmMeService } from '../../data/crm-me.service';
import { CrmMyGatheringWorkService } from '../../data/crm-my-gathering-work.service';
import { LeadSource, LeadStatus } from '../../model/crm-enums';
import { CrmTodayComponent, TODAY_SECTION_SIZE } from './crm-today.component';

const lead = (id: string, extra: Partial<CrmLead> = {}): CrmLead => ({
  id,
  firstName: 'Mona',
  lastName: id,
  email: null,
  phone: null,
  source: LeadSource.Phone,
  status: LeadStatus.New,
  ownerId: null,
  notes: null,
  convertedClientId: null,
  convertedAtUtc: null,
  createdAtUtc: '2026-12-01T09:00:00Z',
  lostReason: null,
  nextFollowUpAtUtc: null,
  convertedProjectId: null,
  sector: null,
  intakeAnswered: 0,
  ...extra,
});

function make(employeeId: string | null) {
  const leads = {
    statusCounts: vi.fn(() =>
      of({ total: 10, new: 4, contacted: 3, qualified: 1, converted: 1, unqualified: 1 }),
    ),
    search: vi.fn((o: { unassigned?: boolean }) =>
      of(
        o.unassigned
          ? { items: [lead('U1')], totalCount: 1, page: 1, pageSize: 8, totalPages: 1 }
          : {
              items: [lead('D1', { nextFollowUpAtUtc: '2020-01-01T07:00:00Z', ownerId: 'E1' })],
              totalCount: 3,
              page: 1,
              pageSize: 8,
              totalPages: 1,
            },
      ),
    ),
  };
  const work = { list: vi.fn(() => of([])) };
  TestBed.configureTestingModule({
    imports: [CrmTodayComponent],
    providers: [
      provideRouter([]),
      { provide: CrmLeadService, useValue: leads },
      { provide: CrmMyGatheringWorkService, useValue: work },
      { provide: CrmMeService, useValue: { ready: signal(true), employeeId: signal(employeeId) } },
      { provide: PermissionsService, useValue: { can: () => true } },
    ],
  });
  const fixture = TestBed.createComponent(CrmTodayComponent);
  fixture.detectChanges();
  return { fixture, leads, work };
}

const settle = () => new Promise((r) => setTimeout(r));

describe('CrmTodayComponent (CRM-R1, option D)', () => {
  it("asks for the caller's open follow-ups due by tomorrow and unowned new leads", async () => {
    const { leads } = make('E1');
    await settle();
    expect(leads.search).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: 'E1',
        statuses: [LeadStatus.New, LeadStatus.Contacted, LeadStatus.Qualified],
        followUpDueBefore: expect.any(String),
        pageSize: TODAY_SECTION_SIZE,
      }),
    );
    expect(leads.search).toHaveBeenCalledWith(
      expect.objectContaining({ unassigned: true, statuses: [LeadStatus.New] }),
    );
  });

  it('renders the funnel, the overdue follow-up and the unowned lead', async () => {
    const { fixture } = make(null);
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const funnel = el.querySelectorAll('[data-testid="today-funnel"] li');
    expect(funnel).toHaveLength(5);
    expect(funnel[0].textContent).toContain('4');
    expect(el.querySelector('[data-testid="today-due"]')?.textContent).toContain('D1');
    expect(el.querySelector('[data-testid="today-due"]')?.textContent).toContain('3');
    expect(el.querySelector('[data-testid="today-unassigned"]')?.textContent).toContain('U1');
  });

  it('without an employee id reads every follow-up, not "mine"', async () => {
    const { leads } = make(null);
    await settle();
    const dueCall = leads.search.mock.calls.find(
      (c) => !(c[0] as { unassigned?: boolean }).unassigned,
    );
    expect((dueCall?.[0] as { ownerId?: string }).ownerId).toBeUndefined();
  });
});
