import { Injectable, inject, signal } from '@angular/core';
import { catchError, of } from 'rxjs';
import { handled } from '@platform/http/handled-errors';
import { EmployeeService } from '@modules/people';

/**
 * CRM-R1: the signed-in user's employee id, for "My leads" and the Today desk. Read once per session from
 * `GET /api/employees/me`; a caller with no employee profile (404) or no `employees.view_own` (403) is `null`,
 * which simply hides the "mine" filters — never an error.
 */
@Injectable({ providedIn: 'root' })
export class CrmMeService {
  private readonly employees = inject(EmployeeService);
  private readonly id = signal<string | null>(null);
  private readonly loaded = signal(false);

  /** The caller's employee id, or `null` (not answered yet, or none). */
  readonly employeeId = this.id.asReadonly();
  /** Whether the read has answered (either way). */
  readonly ready = this.loaded.asReadonly();

  constructor() {
    this.employees
      .getMe({ context: handled(403, 404) })
      .pipe(catchError(() => of(null)))
      .subscribe((me) => {
        this.id.set(me?.id ?? null);
        this.loaded.set(true);
      });
  }
}
