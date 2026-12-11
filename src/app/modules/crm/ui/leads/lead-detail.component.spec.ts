import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastService } from '@platform/feedback/toast.service';
import { AR } from '@platform/i18n/catalog/ar';
import { EN } from '@platform/i18n/catalog/en';
import { ERROR_MESSAGES } from '@platform/errors/error-catalog';
import { errorInterceptor } from '@platform/http/error.interceptor';
import { HANDLED_ERROR_STATUSES } from '@platform/http/handled-errors';
import { PermissionsService } from '@platform/permissions';
import { ModalService, type SelectOption } from '@ds';
import { EmployeeService } from '@modules/people';
import { CrmLeadFormComponent } from '../dashboard/forms/lead-form.component';
import { CrmLeadService, type CrmLead } from '../../data/crm-lead.service';
import { LeadSource, LeadStatus, PastExperience, ProjectSector } from '../../model/crm-enums';
import { LeadDetailStore } from '../../stores/lead-detail.store';
import { CrmLeadDetailComponent } from './lead-detail.component';
import { LeadActivityComponent } from './lead-activity.component';
import { LeadRailComponent } from './lead-rail.component';

// CRM-R1: the activity timeline and the rail have their own specs and requests; stub them here.
@Component({ selector: 'app-lead-activity', template: '' })
class StubLeadActivityComponent {
  readonly leadId = input<string>();
  readonly people = input<unknown>();
  readonly canLog = input<boolean>();
  readonly refresh = input<number>();
}
@Component({ selector: 'app-lead-rail', template: '' })
class StubLeadRailComponent {
  readonly lead = input<unknown>();
  readonly intake = input<unknown>();
  readonly changed = output<void>();
  readonly convert = output<void>();
}

beforeEach(() => {
  TestBed.overrideComponent(CrmLeadDetailComponent, {
    remove: { imports: [LeadActivityComponent, LeadRailComponent] },
    add: { imports: [StubLeadActivityComponent, StubLeadRailComponent] },
  });
});

const lead: CrmLead = {
  id: 'L',
  firstName: 'Mona',
  lastName: 'Adel',
  email: null,
  phone: null,
  source: LeadSource.Phone,
  status: LeadStatus.New,
  ownerId: 'E1',
  notes: null,
  convertedClientId: null,
  convertedAtUtc: null,
  createdAtUtc: null,
  lostReason: null,
  nextFollowUpAtUtc: null,
  convertedProjectId: null,
  sector: null,
  intakeAnswered: 0,
};

function make(
  upsert = vi.fn().mockReturnValue(of(undefined)),
  opts: { can?: (p: string) => boolean; lead?: CrmLead; getById?: ReturnType<typeof vi.fn> } = {},
) {
  const api = {
    getById: opts.getById ?? vi.fn().mockReturnValue(of(opts.lead ?? lead)),
    getIntake: vi.fn().mockReturnValue(of({})),
    upsertIntake: upsert,
    updateStatus: vi.fn().mockReturnValue(of(undefined)),
  };
  const modal = { open: vi.fn().mockReturnValue({ afterClosed: () => Promise.resolve(false) }) };
  TestBed.configureTestingModule({
    imports: [CrmLeadDetailComponent],
    providers: [
      provideRouter([]),
      LeadDetailStore,
      { provide: CrmLeadService, useValue: api },
      { provide: ToastService, useValue: { show: () => undefined } },
      { provide: PermissionsService, useValue: { can: opts.can ?? (() => true) } },
      { provide: ModalService, useValue: modal },
      {
        provide: EmployeeService,
        useValue: { lookupById: () => of({ id: 'E1', fullName: 'Sara Nabil' }) },
      },
    ],
  });
  const fixture = TestBed.createComponent(CrmLeadDetailComponent);
  fixture.componentRef.setInput('leadId', 'L');
  return { c: fixture.componentInstance, api, fixture, modal };
}

function rendered(fixture: { detectChanges(): void; nativeElement: unknown }) {
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('CrmLeadDetailComponent — intake body (009b #6)', () => {
  it('sends sector (never projectSector) and residential:null off Residential', () => {
    const { c, api } = make();
    c.form.patchValue({ projectSector: String(ProjectSector.Medical) });
    c.save();

    const body = api.upsertIntake.mock.calls[0][1] as Record<string, unknown>;
    expect(body['sector']).toBe(ProjectSector.Medical);
    expect(body).not.toHaveProperty('projectSector');
    expect(body['residential']).toBeNull();
  });

  it('nulls the designer experience and reason unless usedDesignerBefore is true', () => {
    const { c, api } = make();
    c.form.patchValue(
      {
        usedDesignerBefore: false,
        designerExperience: PastExperience.Good,
        designerExperienceReason: 'old',
      },
      { emitEvent: false },
    );
    c.form.clearValidators();
    c.form.updateValueAndValidity({ emitEvent: false });
    c.save();

    const body = api.upsertIntake.mock.calls[0][1] as Record<string, unknown>;
    expect(body['designerExperience']).toBeNull();
    expect(body['designerExperienceReason']).toBeNull();
  });

  it('maps crm.leads.ResidentialWithoutSector onto the sector control', () => {
    const err = new HttpErrorResponse({
      status: 400,
      error: {
        status: 400,
        title: 'crm.leads.ResidentialWithoutSector',
        errors: { 'crm.leads.ResidentialWithoutSector': ['x'] },
      },
    });
    const { c } = make(vi.fn().mockReturnValue(throwError(() => err)));
    c.save();

    expect(c.errorOf('projectSector')).not.toBe('');
  });
});

describe('CrmLeadDetailComponent — details and status (crm-prod H3)', () => {
  const only =
    (...granted: string[]) =>
    (p: string) =>
      granted.includes(p);
  const buttonLabels = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('pera-button')).map((b) => b.textContent?.trim());

  it('shows the owner by name', () => {
    const { fixture } = make();
    expect(rendered(fixture).querySelector('[data-testid="lead-owner"]')?.textContent).toContain(
      'Sara Nabil',
    );
  });

  it('FINDING-P2-11: an inactive owner resolves by id (GET /employees/{id})', () => {
    TestBed.overrideProvider(EmployeeService, {
      useValue: {
        lookupById: vi.fn((id: string) =>
          of({ id, fullName: id === 'E1' ? 'Former Owner' : '?', isActive: false }),
        ),
        listPaged: () => of({ items: [] }),
      },
    });
    const { fixture } = make();
    expect(rendered(fixture).querySelector('[data-testid="lead-owner"]')?.textContent).toContain(
      'Former Owner',
    );
  });

  it('FINDING-P2-11: the status select trigger has an accessible name from the catalog', () => {
    const { fixture } = make(undefined, { can: only('crm.leads.change_status') });
    const el = rendered(fixture);
    fixture.detectChanges();
    const trigger = el.querySelector('[data-testid="lead-status"] button');
    expect(trigger?.getAttribute('aria-label')).toBe('Change status of this lead');
    expect(AR['lead.statusSelectLabel']).toBeTruthy();
  });

  it('offers the status control with crm.leads.change_status, never Converted or the current one', () => {
    const { fixture, c } = make(undefined, { can: only('crm.leads.change_status') });
    const el = rendered(fixture);
    expect(el.querySelector('[data-testid="lead-status"]')).not.toBeNull();
    const options = (c as unknown as { statusOptions(): SelectOption[] }).statusOptions();
    expect(options.map((o) => o.value)).toEqual([
      String(LeadStatus.Contacted),
      String(LeadStatus.Qualified),
      String(LeadStatus.Unqualified),
    ]);
  });

  it('hides the status control without crm.leads.change_status', () => {
    const { fixture } = make(undefined, { can: only('crm.leads.update') });
    expect(rendered(fixture).querySelector('[data-testid="lead-status"]')).toBeNull();
  });

  it('a status pick sends PUT /status and reloads the lead', () => {
    const { fixture, c, api } = make();
    rendered(fixture);
    c.statusControl.setValue(String(LeadStatus.Qualified));

    expect(api.updateStatus).toHaveBeenCalledWith('L', LeadStatus.Qualified, undefined);
    expect(api.getById).toHaveBeenCalledTimes(2);
    expect(c.statusControl.value).toBeNull();
  });

  it('shows Edit with crm.leads.update and opens the lead form on this lead', () => {
    const { fixture, c, modal } = make(undefined, { can: only('crm.leads.update') });
    expect(buttonLabels(rendered(fixture))).toContain('Edit');

    void c.openEdit(lead);
    expect(modal.open).toHaveBeenCalledWith(CrmLeadFormComponent, {
      size: 'lg',
      data: { lead },
    });
  });

  it('hides Edit without crm.leads.update', () => {
    const { fixture } = make(undefined, { can: only('crm.leads.change_status') });
    expect(buttonLabels(rendered(fixture))).not.toContain('Edit');
  });

  it('links a converted lead to its client, with no edit or status control', () => {
    const converted = {
      ...lead,
      status: LeadStatus.Converted,
      convertedClientId: 'C1',
      convertedAtUtc: '2026-10-01T00:00:00Z',
      createdAtUtc: null,
      lostReason: null,
      nextFollowUpAtUtc: null,
      convertedProjectId: null,
      sector: null,
      intakeAnswered: 0,
    };
    const { fixture } = make(undefined, { lead: converted });
    const el = rendered(fixture);
    expect(el.querySelector('[data-testid="lead-client-link"]')?.getAttribute('href')).toBe(
      '/crm/clients/C1',
    );
    expect(el.querySelector('[data-testid="lead-status"]')).toBeNull();
    expect(buttonLabels(el)).not.toContain('Edit');
  });
});

describe('CrmLeadDetailComponent — load states (crm-prod M4)', () => {
  const failing = (status: number) =>
    vi.fn().mockReturnValue(throwError(() => new HttpErrorResponse({ status })));

  it('shows a skeleton while the lead loads', () => {
    const { fixture } = make(undefined, { getById: vi.fn().mockReturnValue(NEVER) });
    expect(rendered(fixture).querySelector('[data-testid="lead-skeleton"]')).not.toBeNull();
  });

  it('shows not-found on a 404', () => {
    const { fixture } = make(undefined, { getById: failing(404) });
    const el = rendered(fixture);
    expect(el.querySelector('[data-testid="lead-not-found"]')?.textContent).toContain(
      'Lead not found',
    );
    expect(el.querySelector('[data-testid="lead-load-error"]')).toBeNull();
  });

  it('shows an error with Retry on any other failure, and Retry reloads', () => {
    const getById = failing(500);
    const { fixture } = make(undefined, { getById });
    const el = rendered(fixture);
    const alert = el.querySelector('[data-testid="lead-load-error"]');
    expect(alert?.textContent).toContain('Could not load the lead.');

    getById.mockReturnValue(of(lead));
    (alert?.querySelector('button') as HTMLButtonElement).click();
    expect(getById).toHaveBeenCalledTimes(2);
    expect(rendered(fixture).querySelector('[data-testid="lead-load-error"]')).toBeNull();
  });
});

// crm-prod FINDING-P2-2: the real CrmLeadService behind the real errorInterceptor — a status
// change that fails on the network or with a 5xx shows ONE toast, not two.
describe('CrmLeadDetailComponent — status change failure toasts (FINDING-P2-2)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  function makeReal() {
    const toast = { show: vi.fn() };
    TestBed.configureTestingModule({
      imports: [CrmLeadDetailComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        LeadDetailStore,
        { provide: ToastService, useValue: toast },
        { provide: PermissionsService, useValue: { can: () => true } },
        { provide: ModalService, useValue: { open: vi.fn() } },
        {
          provide: EmployeeService,
          useValue: { lookupById: () => of({ id: 'E1', fullName: 'Sara Nabil' }) },
        },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(CrmLeadDetailComponent);
    fixture.componentRef.setInput('leadId', 'L');
    fixture.detectChanges();
    const flushReads = () =>
      http
        .match((r) => r.method === 'GET')
        .forEach((r) => r.flush(r.request.url.endsWith('/intake') ? {} : lead));
    flushReads();
    fixture.detectChanges();
    return { c: fixture.componentInstance, http, toast, flushReads };
  }

  const statusReq = (http: HttpTestingController) =>
    http.expectOne((r) => r.method === 'PUT' && r.url.endsWith('/crm/leads/L/status'));

  it('a 5xx shows exactly one toast', () => {
    const { c, http, toast } = makeReal();
    c.statusControl.setValue(String(LeadStatus.Qualified));
    statusReq(http).flush(null, { status: 500, statusText: 'Server Error' });
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(c.statusControl.value).toBeNull();
  });

  it('a network failure (status 0) shows exactly one toast', () => {
    const { c, http, toast } = makeReal();
    c.statusControl.setValue(String(LeadStatus.Qualified));
    statusReq(http).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('FINDING-P2-16: a coded 403 shows exactly one toast, the localized catalog message', () => {
    const { c, http, toast } = makeReal();
    c.statusControl.setValue(String(LeadStatus.Qualified));
    const req = statusReq(http);
    expect(req.request.context.get(HANDLED_ERROR_STATUSES)).toEqual([403]);
    req.flush(
      {
        status: 403,
        title: 'crm.access.NotAnEmployee',
        errors: { 'crm.access.NotAnEmployee': ['x'] },
      },
      { status: 403, statusText: 'Forbidden' },
    );
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show.mock.calls[0][0]).toEqual({
      tone: 'danger',
      message: ERROR_MESSAGES['crm.access.NotAnEmployee'],
    });
    expect(c.statusControl.value).toBeNull();
  });

  it('FINDING-P2-16: a route-permission (uncoded) 403 shows one toast, the catalog http.Forbidden', () => {
    const { c, http, toast } = makeReal();
    c.statusControl.setValue(String(LeadStatus.Qualified));
    statusReq(http).flush(null, { status: 403, statusText: 'Forbidden' });
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show.mock.calls[0][0].message).toBe(ERROR_MESSAGES['http.Forbidden']);
  });

  it("a 409 still shows the component's own catalog toast once and reloads", () => {
    const { c, http, toast, flushReads } = makeReal();
    c.statusControl.setValue(String(LeadStatus.Qualified));
    statusReq(http).flush(
      { errors: { 'crm.leads.AlreadyConverted': ['x'] } },
      { status: 409, statusText: 'Conflict' },
    );
    flushReads();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show.mock.calls[0][0].tone).toBe('danger');
  });
});

// crm-prod FINDING-P2-14: the owner lookup goes out once per owner id, behind the real
// EmployeeService and errorInterceptor — never again on a lead reload, never without the claim.
describe('CrmLeadDetailComponent — owner lookup (FINDING-P2-14)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  function makeOwner(can: (p: string) => boolean) {
    const toast = { show: vi.fn() };
    TestBed.configureTestingModule({
      imports: [CrmLeadDetailComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        LeadDetailStore,
        { provide: ToastService, useValue: toast },
        { provide: PermissionsService, useValue: { can } },
        { provide: ModalService, useValue: { open: vi.fn() } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const store = TestBed.inject(LeadDetailStore);
    const fixture = TestBed.createComponent(CrmLeadDetailComponent);
    fixture.componentRef.setInput('leadId', 'L');
    const flushLead = () => {
      fixture.detectChanges();
      http
        .match((r) => r.method === 'GET' && r.url.includes('/crm/leads/'))
        .forEach((r) => r.flush(r.request.url.endsWith('/intake') ? {} : { ...lead }));
      fixture.detectChanges();
    };
    const employeeGets = () =>
      http.match((r) => r.method === 'GET' && r.url.includes('/employees/'));
    return { http, toast, store, fixture, flushLead, employeeGets };
  }

  it('three lead reloads send one GET /employees/{id}, even while it is pending or after a 404', () => {
    const { store, flushLead, employeeGets, toast } = makeOwner(() => true);
    flushLead();
    store.load('L');
    flushLead();
    const first = employeeGets();
    expect(first).toHaveLength(1);
    first[0].flush(null, { status: 404, statusText: 'Not Found' });
    store.load('L');
    flushLead();
    store.load('L');
    flushLead();
    expect(employeeGets()).toHaveLength(0);
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('a 404 lookup is marked handled and shows the dash', () => {
    const { flushLead, employeeGets, fixture } = makeOwner(() => true);
    flushLead();
    const [req] = employeeGets();
    expect(req.request.context.get(HANDLED_ERROR_STATUSES)).toContain(404);
    req.flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    const owner = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="lead-owner"]',
    );
    expect(owner?.textContent).toContain('—');
  });

  it('FINDING-P2-22: a late employees.read grant runs the lookup once', () => {
    const granted = signal(false);
    const { store, flushLead, employeeGets, fixture } = makeOwner(
      (p) => p !== 'employees.read' || granted(),
    );
    flushLead();
    expect(employeeGets()).toHaveLength(0);
    granted.set(true);
    fixture.detectChanges();
    const gets = employeeGets();
    expect(gets).toHaveLength(1);
    gets[0].flush({ id: 'E1', fullName: 'Sara Nabil' });
    store.load('L');
    flushLead();
    expect(employeeGets()).toHaveLength(0);
  });

  it('FINDING-P2-22: a 5xx or network failure is retried on the next reload; a 404 is not', () => {
    const { store, flushLead, employeeGets } = makeOwner(() => true);
    flushLead();
    employeeGets()[0].flush(null, { status: 503, statusText: 'Unavailable' });
    store.load('L');
    flushLead();
    const second = employeeGets();
    expect(second).toHaveLength(1);
    second[0].error(new ProgressEvent('error'), { status: 0, statusText: '' });
    store.load('L');
    flushLead();
    const third = employeeGets();
    expect(third).toHaveLength(1);
    third[0].flush(null, { status: 404, statusText: 'Not Found' });
    store.load('L');
    flushLead();
    expect(employeeGets()).toHaveLength(0);
  });

  it('without employees.read there is no GET /employees/{id} and no toast', () => {
    const { store, flushLead, employeeGets, toast } = makeOwner((p) => p !== 'employees.read');
    flushLead();
    store.load('L');
    flushLead();
    expect(employeeGets()).toHaveLength(0);
    expect(toast.show).not.toHaveBeenCalled();
  });
});

describe('CrmLeadDetailComponent — website leads (LI-1)', () => {
  it('shows an unassigned lead as Unassigned, with no employee lookup', () => {
    const lookupById = vi.fn();
    TestBed.overrideProvider(EmployeeService, { useValue: { lookupById } });
    const { fixture } = make(undefined, { lead: { ...lead, ownerId: null } });

    expect(rendered(fixture).querySelector('[data-testid="lead-owner"]')?.textContent).toContain(
      EN['leads.unassigned'],
    );
    expect(lookupById).not.toHaveBeenCalled();
  });

  it("shows the client's notes", () => {
    const { fixture } = make(undefined, { lead: { ...lead, notes: 'Call after 5pm' } });

    expect(rendered(fixture).querySelector('[data-testid="lead-notes"]')?.textContent).toContain(
      'Call after 5pm',
    );
  });

  it('shows no notes block when the lead has none', () => {
    const { fixture } = make();

    expect(rendered(fixture).querySelector('[data-testid="lead-notes"]')).toBeNull();
  });
});

describe('CrmLeadDetailComponent — convert (LC-1)', () => {
  it('Convert opens the convert wizard for this lead', () => {
    const { c } = make();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    c.openConvert(lead);

    expect(navigate).toHaveBeenCalledWith(['/crm/leads', 'L', 'convert']);
  });
});
