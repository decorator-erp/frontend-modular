import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ProjectStage } from '../../model/project.model';

/**
 * OS-5 (Ocean Studio): the stage timeline as chevron segments — done, current, upcoming (and
 * rejected). One segment per stage in `order`; each opens its stage.
 *
 * Stages A (Dec 2026): every stage of a new project starts Active, so "Active" alone would light up
 * the whole row. Only the first Active stage in order is current; a later Active one reads "Ready",
 * a Locked one "Locked". Under the row, the current stage gets a focus card: progress, dates and a
 * way in. `clip-path` does not mirror,
 * so the arrow shape has its own `rtl:` polygon. Scrolls sideways when the stages do not fit.
 */
@Component({
  selector: 'app-stage-chevrons',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ol class="m-0 p-0 list-none flex overflow-x-auto gap-0.5 pb-1" data-stage-chevrons>
      @for (s of ordered(); track s.id; let first = $first) {
        <li class="flex-1 min-w-[var(--w-column-sm)]">
          <button
            type="button"
            (click)="stageClick.emit(s)"
            [attr.data-chevron]="kind(s)"
            [attr.aria-current]="s.status === 'Active' ? 'step' : null"
            class="w-full h-[var(--space-16)] flex flex-col justify-center text-start cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent transition-opacity hover:opacity-90"
            [class]="shape(first) + ' ' + tone(s)"
          >
            <span class="fs-label font-bold uppercase tracking-[0.08em] opacity-80 truncate"
              >{{ pad(s.order) }} · {{ sub(s) }}</span
            >
            <span class="fs-body-sm font-extrabold truncate">{{ s.name }}</span>
          </button>
        </li>
      }
    </ol>
    @if (current(); as c) {
      <div
        class="mt-4 border border-border rounded-card bg-surface px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-3"
        data-current-stage
      >
        <div class="min-w-0 flex-1 basis-[var(--w-column-sm)]">
          <div class="fs-label font-semibold uppercase tracking-[0.08em] text-text-muted">
            Current stage
          </div>
          <div class="fs-body font-semibold truncate">{{ c.name }}</div>
        </div>
        <div class="flex-[2] basis-[var(--w-column-sm)] min-w-0">
          <div class="h-1.5 rounded-full bg-surface-muted overflow-hidden" aria-hidden="true">
            <span class="block h-full bg-accent" [style.width.%]="c.progressPercent"></span>
          </div>
          <div class="mt-1.5 fs-caption text-text-muted tabular-nums" data-current-progress>
            {{ c.completedTasks }} of {{ c.totalTasks }} tasks · {{ c.progressPercent }}%
          </div>
        </div>
        <div class="fs-caption text-text-muted whitespace-nowrap">
          @if (c.startedOnUtc) {
            Started {{ day(c.startedOnUtc) }}
          } @else {
            Not started
          }
          @if (c.estimatedEndDate) {
            · due {{ day(c.estimatedEndDate) }}
          }
        </div>
        <button
          type="button"
          class="px-3 py-1.5 rounded-[var(--radius-control)] bg-accent text-text-on-accent fs-label font-semibold hover:bg-accent-hover"
          (click)="stageClick.emit(c)"
          data-open-current
        >
          Open stage
        </button>
      </div>
    }
  `,
})
export class StageChevronsComponent {
  readonly stages = input<ProjectStage[]>([]);
  readonly stageClick = output<ProjectStage>();

  readonly ordered = computed(() => [...this.stages()].sort((a, b) => a.order - b.order));
  /** The first Active stage in order — the one the project is working on. */
  readonly current = computed(() => this.ordered().find((s) => s.status === 'Active') ?? null);

  kind(s: ProjectStage): 'done' | 'current' | 'upcoming' | 'rejected' {
    if (s.status === 'Completed') return 'done';
    if (s.status === 'Active') return s.id === this.current()?.id ? 'current' : 'upcoming';
    if (s.status === 'Rejected') return 'rejected';
    return 'upcoming';
  }

  protected tone(s: ProjectStage): string {
    switch (this.kind(s)) {
      case 'done':
        return 'bg-accent-soft text-accent';
      case 'current':
        return 'bg-sidebar text-sidebar-active-text';
      case 'rejected':
        return 'bg-danger-soft text-danger';
      default:
        return 'bg-surface-muted text-text-muted';
    }
  }

  /** The first segment has a flat start edge; the rest are notched. Mirrored under RTL. */
  protected shape(first: boolean): string {
    return first
      ? 'ps-4 pe-6 rounded-s-[var(--radius-control)] [clip-path:polygon(0_0,calc(100%-var(--space-3))_0,100%_50%,calc(100%-var(--space-3))_100%,0_100%)] rtl:[clip-path:polygon(var(--space-3)_0,100%_0,100%_100%,var(--space-3)_100%,0_50%)]'
      : 'ps-7 pe-6 [clip-path:polygon(0_0,calc(100%-var(--space-3))_0,100%_50%,calc(100%-var(--space-3))_100%,0_100%,var(--space-3)_50%)] rtl:[clip-path:polygon(var(--space-3)_0,100%_0,calc(100%-var(--space-3))_50%,100%_100%,var(--space-3)_100%,0_50%)]';
  }

  protected sub(s: ProjectStage): string {
    switch (this.kind(s)) {
      case 'done':
        return 'Done';
      case 'current':
        return `${s.progressPercent}%`;
      case 'rejected':
        return 'Rejected';
      default:
        return s.status === 'Locked' ? 'Locked' : 'Ready';
    }
  }

  protected day(iso: string): string {
    return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
      new Date(iso),
    );
  }

  protected pad(n: number): string {
    return String(n).padStart(2, '0');
  }
}
