import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  PeraButtonComponent,
  PeraEmptyComponent,
  PeraPageHeaderComponent,
  PeraSegmentedComponent,
  PeraSkeletonComponent,
  PeraStatusBadgeComponent,
  type SegmentedOption,
  type StatusBadgeTone,
} from '@ds';
import { ToastService } from '@platform/feedback/toast.service';
import { ErrorHandlerService, friendly } from '@platform/http/error-handler.service';
import { ProjectTaskService, type MyTask } from '../../data/project-task.service';

type Filter = 'all' | 'todo' | 'doing' | 'review';
type GroupKey = 'overdue' | 'today' | 'week' | 'later' | 'undated';

const GROUP_LABEL: Record<GroupKey, string> = {
  overdue: 'Overdue',
  today: 'Today',
  week: 'This week',
  later: 'Later',
  undated: 'No due date',
};

const STATUS: Record<string, { label: string; tone: StatusBadgeTone }> = {
  Locked: { label: 'Locked', tone: 'neutral' },
  Open: { label: 'To do', tone: 'neutral' },
  InProgress: { label: 'Doing', tone: 'info' },
  PendingApproval: { label: 'In review', tone: 'pending' },
  Rejected: { label: 'Sent back', tone: 'error' },
};

/** Local calendar day, `YYYY-MM-DD`, so "today" follows the user's clock rather than UTC. */
function dayKey(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Tasks B, "My tasks" (`/tasks`; the CRM has its own "My work"): every open task assigned to me, across projects, in one call
 * (`GET /api/tasks/mine`), grouped by when it is due. Each row carries the next step for the
 * task: start it, or send it to review once it is in progress. The task page itself (stepper,
 * checklist, activity) is one click away.
 */
@Component({
  selector: 'app-my-work-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block bg-bg min-h-full' },
  imports: [
    FormsModule,
    RouterLink,
    PeraButtonComponent,
    PeraEmptyComponent,
    PeraPageHeaderComponent,
    PeraSegmentedComponent,
    PeraSkeletonComponent,
    PeraStatusBadgeComponent,
  ],
  template: `
    <pera-page-header title="My tasks" [count]="countLabel()">
      <div actions class="flex items-center gap-2">
        <pera-segmented
          data-my-work-filter
          ariaLabel="Filter tasks"
          [options]="filterOptions()"
          [ngModel]="filter()"
          (ngModelChange)="filter.set($event)"
        />
      </div>
    </pera-page-header>

    <div class="px-4 md:px-6 lg:px-8 pb-8 max-w-[var(--w-content,72rem)]">
      @if (loading()) {
        <div class="flex flex-col gap-2" data-loading>
          @for (i of [1, 2, 3, 4]; track i) {
            <pera-skeleton [height]="56" rounded="md" />
          }
        </div>
      } @else if (failed()) {
        <div class="flex flex-col items-start gap-3" data-load-failed>
          <p class="m-0 fs-body-sm text-danger">Your tasks could not be loaded.</p>
          <pera-button variant="secondary" (click)="load()">Try again</pera-button>
        </div>
      } @else if (!visible().length) {
        <pera-empty
          [title]="tasks().length ? 'Nothing here' : 'You are all caught up'"
          [description]="
            tasks().length
              ? 'No task matches this filter.'
              : 'Tasks assigned to you on any project will show up here.'
          "
        />
      } @else {
        @for (group of groups(); track group.key) {
          <section class="mt-5 first:mt-0" [attr.data-group]="group.key">
            <h2
              class="m-0 mb-2 fs-label font-semibold uppercase tracking-[0.08em]"
              [class.text-danger]="group.key === 'overdue'"
              [class.text-text-muted]="group.key !== 'overdue'"
            >
              {{ group.label }} · {{ group.tasks.length }}
            </h2>
            <ul class="m-0 p-0 list-none flex flex-col gap-2">
              @for (task of group.tasks; track task.id) {
                <li
                  class="bg-surface border border-border rounded-card flex items-center gap-3 px-4 py-3 max-sm:flex-wrap"
                  [attr.data-task]="task.id"
                >
                  <a
                    class="flex-1 min-w-0 flex flex-col gap-0.5 no-underline text-text"
                    [routerLink]="['/projects', task.projectId, 'tasks', task.id]"
                  >
                    <span class="fs-body font-medium truncate">{{ task.name }}</span>
                    <span class="fs-caption text-text-muted truncate">
                      {{ task.projectName }}
                      @if (task.stageName) {
                        · {{ task.stageName }}
                      }
                    </span>
                  </a>
                  @if (task.totalSubTasks) {
                    <span
                      class="fs-caption text-text-muted tabular-nums whitespace-nowrap"
                      data-subtasks
                      >{{ task.completedSubTasks }}/{{ task.totalSubTasks }}</span
                    >
                  }
                  <pera-status-badge
                    [tone]="status(task).tone"
                    [label]="status(task).label"
                    [dot]="false"
                  />
                  <span
                    class="fs-caption whitespace-nowrap w-[5.5rem] text-end max-sm:w-auto"
                    [class.text-danger]="isOverdue(task)"
                    [class.text-text-muted]="!isOverdue(task)"
                    >{{ dueLabel(task) }}</span
                  >
                  <span class="w-[8.5rem] flex justify-end max-sm:w-full">
                    @if (task.status === 'Open') {
                      <pera-button
                        size="sm"
                        variant="secondary"
                        [disabled]="busy() === task.id"
                        (click)="start(task)"
                        data-start
                        >Start</pera-button
                      >
                    } @else if (task.status === 'InProgress') {
                      <pera-button
                        size="sm"
                        variant="primary"
                        [disabled]="
                          busy() === task.id || task.completedSubTasks < task.totalSubTasks
                        "
                        (click)="submit(task)"
                        data-submit
                        >Send to review</pera-button
                      >
                    }
                  </span>
                </li>
              }
            </ul>
          </section>
        }
      }
    </div>
  `,
})
export class MyWorkPageComponent {
  private readonly api = inject(ProjectTaskService);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ErrorHandlerService);

  readonly tasks = signal<MyTask[]>([]);
  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly busy = signal<string | null>(null);
  readonly filter = signal<Filter>('all');

  private readonly today = dayKey(new Date());
  private readonly weekEnd = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return dayKey(d);
  })();

  readonly filterOptions = computed<SegmentedOption[]>(() => {
    const n = (s: MyTask['status'][]) => this.tasks().filter((t) => s.includes(t.status)).length;
    return [
      { value: 'all', label: `All ${this.tasks().length}` },
      { value: 'todo', label: `To do ${n(['Open', 'Locked', 'Rejected'])}` },
      { value: 'doing', label: `Doing ${n(['InProgress'])}` },
      { value: 'review', label: `In review ${n(['PendingApproval'])}` },
    ];
  });

  readonly visible = computed(() => {
    const f = this.filter();
    return this.tasks().filter((t) => {
      if (f === 'todo')
        return t.status === 'Open' || t.status === 'Locked' || t.status === 'Rejected';
      if (f === 'doing') return t.status === 'InProgress';
      if (f === 'review') return t.status === 'PendingApproval';
      return true;
    });
  });

  readonly groups = computed(() => {
    const order: GroupKey[] = ['overdue', 'today', 'week', 'later', 'undated'];
    const byKey = new Map<GroupKey, MyTask[]>(order.map((k) => [k, []]));
    for (const t of this.visible()) byKey.get(this.groupOf(t))!.push(t);
    return order
      .map((key) => ({ key, label: GROUP_LABEL[key], tasks: byKey.get(key)! }))
      .filter((g) => g.tasks.length);
  });

  readonly countLabel = computed(() => {
    const n = this.tasks().length;
    return `${n} ${n === 1 ? 'TASK' : 'TASKS'}`;
  });

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.api.mine().subscribe({
      next: (rows) => {
        this.tasks.set(rows);
        this.loading.set(false);
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  status(task: MyTask): { label: string; tone: StatusBadgeTone } {
    return STATUS[task.status] ?? { label: task.status, tone: 'neutral' };
  }

  isOverdue(task: MyTask): boolean {
    return !!task.dueDate && task.dueDate.slice(0, 10) < this.today;
  }

  dueLabel(task: MyTask): string {
    if (!task.dueDate) return '';
    const day = task.dueDate.slice(0, 10);
    if (day === this.today) return 'Today';
    const [y, m, d] = day.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
      new Date(y, m - 1, d),
    );
  }

  start(task: MyTask): void {
    this.run(task, this.api.start(task.projectId, task.id), 'InProgress', 'Task started');
  }

  submit(task: MyTask): void {
    this.run(
      task,
      this.api.submitForReview(task.projectId, task.id),
      'PendingApproval',
      'Sent to review',
    );
  }

  private groupOf(task: MyTask): GroupKey {
    if (!task.dueDate) return 'undated';
    const day = task.dueDate.slice(0, 10);
    if (day < this.today) return 'overdue';
    if (day === this.today) return 'today';
    if (day <= this.weekEnd) return 'week';
    return 'later';
  }

  private run(
    task: MyTask,
    call: ReturnType<ProjectTaskService['start']>,
    next: MyTask['status'],
    done: string,
  ): void {
    this.busy.set(task.id);
    call.subscribe({
      next: () => {
        this.busy.set(null);
        this.tasks.update((list) =>
          list.map((t) => (t.id === task.id ? { ...t, status: next } : t)),
        );
        this.toast.show({ tone: 'success', message: done });
      },
      error: (err: HttpErrorResponse) => {
        this.busy.set(null);
        this.toast.show({ tone: 'danger', message: friendly(this.errors.parse(err)) });
        this.load();
      },
    });
  }
}
