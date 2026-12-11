import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { injectReloadOnConflict } from '@platform/http/concurrency';
import { ErrorHandlerService, friendly } from '@platform/http/error-handler.service';
import { CatalogService } from '@platform/i18n/catalog.service';
import { ToastService } from '@platform/feedback/toast.service';
import { ParsedApiError } from '@platform/types';
import { ServerErrorsDirective, firstErrorMessage } from '@shared/forms';
import {
  PERA_MODAL_DATA,
  PeraFormFieldComponent,
  PeraFormModalComponent,
  PeraModalRef,
  PeraTextareaComponent,
} from '@ds';
import { CrmLeadService } from '../../data/crm-lead.service';
import { LeadStatus } from '../../model/crm-enums';

export interface LostReasonDialogData {
  leadId: string;
  leadName: string;
}

/** CRM-R1: marking a lead lost needs a reason (`crm.leads.LostReasonRequired`); this dialog asks for it and saves. */
@Component({
  selector: 'app-crm-lost-reason-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    ServerErrorsDirective,
    PeraFormModalComponent,
    PeraFormFieldComponent,
    PeraTextareaComponent,
  ],
  template: `
    <pera-form-modal
      [eyebrow]="data.leadName"
      [title]="catalog.t('leads.markLost')"
      permission="crm.leads.change_status"
      [submitLabel]="catalog.t('leads.markLost')"
      [submitting]="submitting()"
      [errorMessage]="serverError()?.generalMessage ?? null"
      [errorCode]="serverError()?.code ?? null"
      (submitted)="submit()"
      (cancelled)="close()"
    >
      <div [formGroup]="form" [serverErrors]="serverError()" class="flex flex-col gap-4">
        <pera-form-field
          [label]="catalog.t('leads.lostReason')"
          [hint]="catalog.t('leads.lostReasonHint')"
          [required]="true"
          [error]="errorOf('reason')"
        >
          <pera-textarea formControlName="reason" [error]="errorOf('reason')" />
        </pera-form-field>
      </div>
    </pera-form-modal>
  `,
})
export class LostReasonDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly leads = inject(CrmLeadService);
  private readonly errorHandler = inject(ErrorHandlerService);
  private readonly toast = inject(ToastService);
  private readonly reloadOnConflict = injectReloadOnConflict();
  private readonly modalRef = inject(PeraModalRef) as PeraModalRef<boolean>;
  protected readonly catalog = inject(CatalogService);
  readonly data = inject(PERA_MODAL_DATA) as LostReasonDialogData;

  readonly form = this.fb.nonNullable.group({
    reason: ['', [Validators.required, Validators.maxLength(500)]],
  });

  readonly serverError = signal<ParsedApiError | null>(null);
  readonly submitting = signal(false);

  errorOf(name: string): string {
    const control = this.form.get(name);
    return control && control.touched && control.errors ? firstErrorMessage(control.errors) : '';
  }

  close(): void {
    this.modalRef.close(false);
  }

  submit(): void {
    if (this.form.invalid || !this.form.getRawValue().reason.trim()) {
      this.form.markAllAsTouched();
      return;
    }
    this.submitting.set(true);
    this.serverError.set(null);
    this.leads
      .updateStatus(this.data.leadId, LeadStatus.Unqualified, this.form.getRawValue().reason.trim())
      .subscribe({
        next: () => {
          this.toast.show({ tone: 'success', message: this.catalog.t('leads.markedLost') });
          this.modalRef.close(true);
        },
        error: (err) => {
          if (this.reloadOnConflict(err, () => this.modalRef.close(true))) return;
          const parsed = this.errorHandler.parse(err);
          this.serverError.set({ ...parsed, generalMessage: friendly(parsed) });
          this.submitting.set(false);
        },
      });
  }
}
