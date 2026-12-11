import type { CatalogKey } from '@platform/i18n/catalog/en';
import { cairoLocalToUtcIso } from '@platform/i18n/intl-locale';
import { LeadStatus } from '../../model/crm-enums';
import { INTAKE_QUESTION_COUNT, type CrmLead } from '../../data/crm-lead.service';

/**
 * CRM-R1: the moves a plain status change may make — the mirror of `CrmLead.Transitions` in dms. Won
 * (Converted) is reached only through the convert page, and only from Qualified; a lost lead
 * (Unqualified) reopens to Contacted.
 */
export const LEAD_STATUS_MOVES: Record<LeadStatus, readonly LeadStatus[]> = {
  [LeadStatus.New]: [LeadStatus.Contacted, LeadStatus.Qualified, LeadStatus.Unqualified],
  [LeadStatus.Contacted]: [LeadStatus.New, LeadStatus.Qualified, LeadStatus.Unqualified],
  [LeadStatus.Qualified]: [LeadStatus.Contacted, LeadStatus.Unqualified],
  [LeadStatus.Unqualified]: [LeadStatus.Contacted],
  [LeadStatus.Converted]: [],
};

/** CRM-R1: the pipeline in reading order — the board's columns and the record's stage bar. */
export const PIPELINE: readonly LeadStatus[] = [
  LeadStatus.New,
  LeadStatus.Contacted,
  LeadStatus.Qualified,
  LeadStatus.Converted,
  LeadStatus.Unqualified,
];

export function canMove(from: LeadStatus, to: LeadStatus): boolean {
  return LEAD_STATUS_MOVES[from].includes(to);
}

/** Only a qualified lead converts (`crm.leads.NotQualified`). */
export function canConvert(lead: Pick<CrmLead, 'status'>): boolean {
  return lead.status === LeadStatus.Qualified;
}

export function isOpen(lead: Pick<CrmLead, 'status'>): boolean {
  return lead.status !== LeadStatus.Converted && lead.status !== LeadStatus.Unqualified;
}

const DAY = 86_400_000;

/** Whole days since the lead arrived; `null` when the server sent no date. */
export function ageDays(lead: Pick<CrmLead, 'createdAtUtc'>, now = Date.now()): number | null {
  if (!lead.createdAtUtc) return null;
  const t = Date.parse(lead.createdAtUtc);
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / DAY));
}

export type FollowUpState = 'overdue' | 'today' | 'upcoming' | 'none';

/** Where an open lead's next follow-up sits against today (local calendar day). */
export function followUpState(
  lead: Pick<CrmLead, 'nextFollowUpAtUtc' | 'status'>,
  now = new Date(),
): FollowUpState {
  if (!lead.nextFollowUpAtUtc || !isOpen(lead)) return 'none';
  const at = new Date(lead.nextFollowUpAtUtc);
  if (Number.isNaN(at.getTime())) return 'none';
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (at.getTime() < startOfToday) return 'overdue';
  if (at.getTime() < startOfToday + DAY) return 'today';
  return 'upcoming';
}

export const FOLLOW_UP_KEYS: Record<Exclude<FollowUpState, 'none'>, CatalogKey> = {
  overdue: 'leads.followUpOverdue',
  today: 'leads.followUpToday',
  upcoming: 'leads.followUpOn',
};

/** "3/6" — how much of the core intake is answered. */
export function intakeProgress(lead: Pick<CrmLead, 'intakeAnswered'>): string {
  return `${Math.min(lead.intakeAnswered, INTAKE_QUESTION_COUNT)}/${INTAKE_QUESTION_COUNT}`;
}

/** A picked day (`YYYY-MM-DD`) → the instant `PUT /follow-up` stores: 09:00 office time that day. */
export function followUpInstant(isoDate: string): string {
  return cairoLocalToUtcIso(`${isoDate}T09:00`);
}

/** The start of tomorrow (local calendar day) as an ISO instant — "due today or earlier". */
export function dueBeforeTomorrow(now = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
}
