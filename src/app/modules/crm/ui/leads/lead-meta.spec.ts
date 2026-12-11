import { describe, expect, it } from 'vitest';
import { LeadStatus } from '../../model/crm-enums';
import {
  ageDays,
  canConvert,
  canMove,
  dueBeforeTomorrow,
  followUpState,
  intakeProgress,
} from './lead-meta';

describe('lead-meta (CRM-R1)', () => {
  it('mirrors the backend status map: Won only through convert, Lost reopens to Contacted', () => {
    expect(canMove(LeadStatus.New, LeadStatus.Qualified)).toBe(true);
    expect(canMove(LeadStatus.New, LeadStatus.Converted)).toBe(false);
    expect(canMove(LeadStatus.Qualified, LeadStatus.New)).toBe(false);
    expect(canMove(LeadStatus.Unqualified, LeadStatus.Contacted)).toBe(true);
    expect(canMove(LeadStatus.Unqualified, LeadStatus.Qualified)).toBe(false);
    expect(canMove(LeadStatus.Converted, LeadStatus.Contacted)).toBe(false);
  });

  it('converts only a qualified lead', () => {
    expect(canConvert({ status: LeadStatus.Qualified })).toBe(true);
    expect(canConvert({ status: LeadStatus.Contacted })).toBe(false);
  });

  it('reads a follow-up against the local calendar day, and none on a closed lead', () => {
    const now = new Date(2026, 11, 11, 12, 0);
    const at = (d: Date) => ({ nextFollowUpAtUtc: d.toISOString(), status: LeadStatus.New });
    expect(followUpState(at(new Date(2026, 11, 10, 9)), now)).toBe('overdue');
    expect(followUpState(at(new Date(2026, 11, 11, 18)), now)).toBe('today');
    expect(followUpState(at(new Date(2026, 11, 14, 9)), now)).toBe('upcoming');
    expect(followUpState({ nextFollowUpAtUtc: null, status: LeadStatus.New }, now)).toBe('none');
    expect(
      followUpState({ nextFollowUpAtUtc: now.toISOString(), status: LeadStatus.Unqualified }, now),
    ).toBe('none');
  });

  it('counts age in whole days and the intake out of six', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    expect(ageDays({ createdAtUtc: '2026-12-08T11:00:00Z' }, now)).toBe(3);
    expect(ageDays({ createdAtUtc: null }, now)).toBeNull();
    expect(intakeProgress({ intakeAnswered: 4 })).toBe('4/6');
    expect(intakeProgress({ intakeAnswered: 9 })).toBe('6/6');
  });

  it('puts "due" at the start of tomorrow', () => {
    const now = new Date(2026, 11, 11, 15, 30);
    expect(dueBeforeTomorrow(now)).toBe(new Date(2026, 11, 12).toISOString());
  });
});
