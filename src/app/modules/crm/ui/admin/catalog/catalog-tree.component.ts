import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CatalogService } from '@platform/i18n/catalog.service';
import type { CatalogCategory } from '../../../model';
import { CatalogStore } from '../../../stores/catalog.store';

/**
 * Catalog A (Dec 2026): the whole category tree beside the level view, so an admin sees where they
 * are and can jump anywhere in one click. The branch down to the current category opens by itself;
 * any other branch opens with its arrow. Selecting a row moves the page there (`?category=`), so the
 * URL, browser Back and the breadcrumb keep working as before.
 */
@Component({
  selector: 'app-crm-catalog-tree',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  host: { class: 'block' },
  template: `
    <nav
      class="bg-surface border border-border rounded-card py-2 max-h-[calc(100dvh-var(--space-16)*3)] overflow-y-auto"
      [attr.aria-label]="catalog.t('cat.treeLabel')"
      data-catalog-tree
    >
      <button
        type="button"
        class="w-full text-start px-3 py-1.5 fs-body-sm font-semibold hover:bg-hover"
        [class.bg-selected]="currentId() === null"
        [attr.aria-current]="currentId() === null ? 'page' : null"
        (click)="open.emit(null)"
      >
        {{ catalog.t('cat.rootCrumb') }}
      </button>
      <ng-container *ngTemplateOutlet="level; context: { $implicit: roots(), depth: 0 }" />
    </nav>

    <ng-template #level let-nodes let-depth="depth">
      <ul class="m-0 p-0 list-none" role="list">
        @for (node of nodes; track node.id) {
          <li>
            <div
              class="flex items-center gap-1 pe-2 hover:bg-hover"
              [class.bg-selected]="node.id === currentId()"
              [style.paddingInlineStart]="'calc(var(--space-3) + ' + depth + ' * var(--space-4))'"
            >
              @if (hasChildren(node)) {
                <button
                  type="button"
                  class="size-6 grid place-items-center text-text-muted shrink-0 rounded hover:text-text"
                  [attr.aria-expanded]="isOpen(node)"
                  [attr.aria-label]="(isOpen(node) ? 'Collapse ' : 'Expand ') + name(node)"
                  (click)="toggle(node)"
                  data-tree-toggle
                >
                  <span
                    class="inline-block transition-transform rtl:-scale-x-100"
                    [class.rotate-90]="isOpen(node)"
                    aria-hidden="true"
                    >›</span
                  >
                </button>
              } @else {
                <span class="size-6 shrink-0" aria-hidden="true"></span>
              }
              <button
                type="button"
                class="flex-1 min-w-0 text-start py-1.5 fs-body-sm truncate"
                [class.font-semibold]="node.id === currentId()"
                [class.text-text-muted]="!node.isActive"
                [attr.aria-current]="node.id === currentId() ? 'page' : null"
                [attr.data-tree-node]="node.id"
                (click)="open.emit(node.id)"
                dir="auto"
              >
                {{ name(node) }}
              </button>
              @if (childCount(node); as n) {
                <span class="fs-micro text-text-muted tabular-nums">{{ n }}</span>
              }
            </div>
            @if (hasChildren(node) && isOpen(node)) {
              <ng-container
                *ngTemplateOutlet="level; context: { $implicit: children(node), depth: depth + 1 }"
              />
            }
          </li>
        }
      </ul>
    </ng-template>
  `,
})
export class CrmCatalogTreeComponent {
  private readonly cache = inject(CatalogStore);
  protected readonly catalog = inject(CatalogService);

  /** The category the page shows; `null` at the root. */
  readonly currentId = input<string | null>(null);
  /** Root-to-current chain, opened automatically. */
  readonly ancestors = input<CatalogCategory[]>([]);
  readonly open = output<string | null>();

  /** Branches the user opened or closed by hand; wins over the automatic path. */
  private readonly manual = signal<Record<string, boolean>>({});

  protected readonly roots = computed(() => this.cache.categoryChildrenOf(null));
  private readonly onPath = computed(() => {
    const ids = new Set(this.ancestors().map((a) => a.id));
    const current = this.currentId();
    if (current) ids.add(current);
    return ids;
  });

  name(category: { nameEn: string; nameAr: string }): string {
    return this.catalog.locale() === 'ar' ? category.nameAr || category.nameEn : category.nameEn;
  }

  children(node: CatalogCategory): CatalogCategory[] {
    return this.cache.categoryChildrenOf(node.id);
  }

  hasChildren(node: CatalogCategory): boolean {
    return this.children(node).length > 0;
  }

  childCount(node: CatalogCategory): number {
    return this.children(node).length;
  }

  isOpen(node: CatalogCategory): boolean {
    const set = this.manual()[node.id];
    return set ?? this.onPath().has(node.id);
  }

  toggle(node: CatalogCategory): void {
    const next = !this.isOpen(node);
    this.manual.update((m) => ({ ...m, [node.id]: next }));
  }
}
