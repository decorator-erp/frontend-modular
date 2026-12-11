import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ToastService } from '@platform/feedback/toast.service';
import { ProjectTaskService, type MyTask } from '../../data/project-task.service';
import { MyWorkPageComponent } from './my-work-page.component';

const iso = (offsetDays: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}T12:00:00Z`;
};

const task = (
  id: string,
  status: MyTask['status'],
  due: string | null,
  extra: Partial<MyTask> = {},
) =>
  ({
    id,
    projectId: 'p1',
    projectCode: 'PRJ-1',
    projectName: 'Villa Rahma',
    projectStageId: 's1',
    stageName: 'Technical',
    name: `Task ${id}`,
    status,
    priority: 'Medium',
    dueDate: due,
    completedSubTasks: 0,
    totalSubTasks: 0,
    ...extra,
  }) as MyTask;

function render(rows: MyTask[]) {
  const api = {
    mine: vi.fn(() => of(rows)),
    start: vi.fn(() => of(null)),
    submitForReview: vi.fn(() => of(null)),
  };
  TestBed.configureTestingModule({
    imports: [MyWorkPageComponent],
    providers: [
      provideRouter([]),
      { provide: ProjectTaskService, useValue: api },
      { provide: ToastService, useValue: { show: vi.fn() } },
    ],
  });
  const f = TestBed.createComponent(MyWorkPageComponent);
  f.detectChanges();
  return { f, api, el: f.nativeElement as HTMLElement };
}

describe('MyWorkPageComponent (Tasks B)', () => {
  it('groups my tasks by when they are due, overdue first', () => {
    const { el } = render([
      task('later', 'Open', iso(30)),
      task('late', 'InProgress', iso(-2)),
      task('none', 'Open', null),
      task('today', 'Open', iso(0)),
    ]);
    const groups = Array.from(el.querySelectorAll<HTMLElement>('[data-group]')).map(
      (g) => g.dataset['group'],
    );
    expect(groups).toEqual(['overdue', 'today', 'later', 'undated']);
    expect(el.querySelector('[data-group="overdue"] [data-task="late"]')).not.toBeNull();
  });

  it('starts an open task and sends an in-progress one to review', () => {
    const { f, api, el } = render([
      task('a', 'Open', iso(1)),
      task('b', 'InProgress', iso(1), { totalSubTasks: 2, completedSubTasks: 2 }),
    ]);
    el.querySelector<HTMLElement>('[data-task="a"] [data-start] button')!.click();
    el.querySelector<HTMLElement>('[data-task="b"] [data-submit] button')!.click();
    f.detectChanges();
    expect(api.start).toHaveBeenCalledWith('p1', 'a');
    expect(api.submitForReview).toHaveBeenCalledWith('p1', 'b');
    expect(el.querySelector('[data-task="b"]')?.textContent).toContain('In review');
  });

  it('holds Send to review until the required sub-tasks are done', () => {
    const { el } = render([
      task('b', 'InProgress', iso(1), { totalSubTasks: 3, completedSubTasks: 1 }),
    ]);
    const button = el.querySelector<HTMLButtonElement>('[data-task="b"] [data-submit] button')!;
    expect(button.disabled).toBe(true);
    expect(el.querySelector('[data-task="b"] [data-subtasks]')?.textContent).toContain('1/3');
  });
});
