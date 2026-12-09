import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Faq } from '../../knowledge-base/knowledge-base.component';

interface KbCategoryNode {
  name: string;
  fullName: string;
  subcategories: KbCategoryNode[];
  faqs: Faq[];
  isExpanded: boolean;
  totalCount: number;
}

@Component({
  selector: 'app-kb-shortcut-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="kb-popup-overlay" (click)="close.emit()">
      <div class="kb-popup-container" (click)="$event.stopPropagation()">
        <div class="kb-popup-header">
          <div class="kb-header-title">
            <span class="material-icons kb-header-icon">menu_book</span>
            <h3>Base de Conocimiento</h3>
          </div>
          <button type="button" class="close-modal-btn" (click)="close.emit()">
            <span class="material-icons">close</span>
          </button>
        </div>

        <div class="kb-popup-body-split">
          <div class="kb-popup-left-panel">
            <div class="kb-popup-search-wrapper">
              <span class="material-icons search-icon">search</span>
              <input
                type="text"
                [ngModel]="searchQuery()"
                (ngModelChange)="searchQuery.set($event)"
                placeholder="Buscar por pregunta, respuesta o etiqueta..."
              />
            </div>

            <div class="kb-popup-navigation-content">
              @if (searchQuery()) {
                <div class="search-results-header">
                  <span class="results-title">Resultados de búsqueda</span>
                  <span class="results-count">({{ filteredFaqs().length }} encontrados)</span>
                </div>

                <div class="search-results-list">
                  @for (faq of filteredFaqs(); track faq.id) {
                    <div
                      class="search-faq-item"
                      [class.active]="selectedFaq()?.id === faq.id"
                      (click)="selectedFaq.set(faq)"
                    >
                      <span class="material-icons doc-icon">description</span>
                      <div class="search-faq-info">
                        <span class="search-faq-title">{{ faq.questions }}</span>
                        <span class="search-faq-path">{{ faq.label }}</span>
                      </div>
                    </div>
                  } @empty {
                    <div class="empty-search-state">
                      <span class="material-icons">search_off</span>
                      <p>No se encontraron artículos.</p>
                    </div>
                  }
                </div>
              } @else {
                <span class="panel-section-title">CATEGORÍAS</span>
                <div class="categories-tree-container">
                  <ng-container
                    *ngTemplateOutlet="kbCategoryTemplate; context: { nodes: categoryTree(), depth: 0 }"
                  ></ng-container>
                </div>
              }
            </div>
          </div>

          <div class="kb-popup-right-panel">
            @if (selectedFaq(); as faq) {
              <div class="kb-faq-preview-card">
                <div class="preview-header">
                  <h4>{{ faq.questions }}</h4>
                  <span class="preview-category-path">{{ faq.label }}</span>
                </div>

                @if (faq.tags && faq.tags.length > 0) {
                  <div class="preview-tags-row">
                    @for (tag of faq.tags; track tag) {
                      <span class="tag-pill">{{ tag }}</span>
                    }
                  </div>
                }

                <div class="preview-divider"></div>

                <div class="preview-content-scroll">
                  <p class="preview-answer-text">{{ faq.answers }}</p>
                </div>

                <div class="preview-footer-actions">
                  <button type="button" class="insert-response-btn" (click)="onInsert(faq)">
                    <span class="material-icons">drive_file_rename_outline</span>
                    Insertar respuesta
                  </button>
                </div>
              </div>
            } @else {
              <div class="kb-faq-preview-empty">
                <span class="material-icons empty-icon">menu_book</span>
                <p>Seleccioná una pregunta para previsualizar y pegar como respuesta.</p>
              </div>
            }
          </div>
        </div>
      </div>
    </div>

    <ng-template #kbCategoryTemplate let-nodes="nodes" let-depth="depth">
      @for (node of nodes; track node.fullName) {
        <div class="category-node" [style.padding-left.px]="depth * 12">
          <div class="category-item-row" (click)="toggleNode(node)">
            <span class="material-icons expand-arrow" [class.rotated]="node.isExpanded">
              chevron_right
            </span>
            <span class="material-icons folder-icon" [class.open]="node.isExpanded">
              {{ node.isExpanded ? 'folder_open' : 'folder' }}
            </span>
            <span class="category-name-text">{{ node.name }}</span>
            <span class="category-count-badge">{{ node.totalCount }}</span>
          </div>

          @if (node.isExpanded) {
            @if (node.subcategories.length > 0) {
              <ng-container
                *ngTemplateOutlet="kbCategoryTemplate; context: { nodes: node.subcategories, depth: depth + 1 }"
              ></ng-container>
            }

            @for (faq of node.faqs; track faq.id) {
              <div
                class="faq-leaf-row"
                [class.active]="selectedFaq()?.id === faq.id"
                [style.padding-left.px]="(depth + 1) * 12 + 16"
                (click)="selectedFaq.set(faq)"
              >
                <span class="material-icons leaf-doc-icon">description</span>
                <span class="faq-leaf-title">{{ faq.questions }}</span>
              </div>
            }
          }
        </div>
      }
    </ng-template>
  `,
  styles: [`
    .kb-popup-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.45);
      backdrop-filter: blur(6px);
      z-index: 9999;
      display: flex;
      align-items: center;
      justify-content: center;
      animation: kbFadeIn 0.2s ease-out;
    }

    @keyframes kbFadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    .kb-popup-container {
      background-color: var(--color-bg-primary);
      border-radius: var(--radius-card);
      width: 850px;
      max-width: 95%;
      height: 550px;
      max-height: 90vh;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.15);
      border: 1px solid var(--color-border);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .kb-popup-header {
      padding: 16px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid var(--color-border);
    }

    .kb-header-title {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .kb-header-icon { color: var(--color-accent-teal); }

    .kb-popup-header h3 {
      font-family: var(--font-heading);
      font-size: 16px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin: 0;
    }

    .close-modal-btn {
      background: none;
      border: none;
      cursor: pointer;
      color: #718096;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 4px;
      border-radius: 50%;
      transition: background-color 0.2s;
    }

    .close-modal-btn:hover {
      background-color: #f7fafc;
      color: #2d3748;
    }

    .kb-popup-body-split {
      display: grid;
      grid-template-columns: 350px 1fr;
      flex: 1;
      overflow: hidden;
    }

    .kb-popup-left-panel {
      border-right: 1px solid var(--color-border);
      display: flex;
      flex-direction: column;
      background-color: var(--color-bg-secondary);
      overflow: hidden;
    }

    .kb-popup-search-wrapper {
      padding: 16px;
      position: relative;
      display: flex;
      align-items: center;
      background-color: var(--color-bg-primary);
      border-bottom: 1px solid var(--color-border);
    }

    .kb-popup-search-wrapper .search-icon {
      position: absolute;
      left: 28px;
      color: var(--color-text-muted);
      font-size: 18px;
    }

    .kb-popup-search-wrapper input {
      width: 100%;
      height: 38px;
      padding: 0 12px 0 36px;
      border: 1.5px solid var(--color-border);
      border-radius: var(--radius-input);
      font-family: var(--font-body);
      font-size: 13px;
      color: var(--color-text-primary);
      background-color: var(--color-bg-secondary);
      outline: none;
      transition: all 0.2s ease;
    }

    .kb-popup-search-wrapper input:focus {
      border-color: var(--color-accent-teal);
      background-color: var(--color-bg-primary);
      box-shadow: 0 0 0 3px rgba(119, 194, 216, 0.1);
    }

    .kb-popup-navigation-content {
      flex: 1;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .panel-section-title {
      font-family: var(--font-heading);
      font-size: 11px;
      font-weight: 700;
      color: var(--color-text-muted);
      letter-spacing: 0.6px;
    }

    .kb-popup-right-panel {
      display: flex;
      flex-direction: column;
      background-color: var(--color-bg-primary);
      overflow: hidden;
    }

    .kb-faq-preview-card {
      padding: 24px;
      display: flex;
      flex-direction: column;
      height: 100%;
      box-sizing: border-box;
    }

    .preview-header {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 12px;
      text-align: left;
    }

    .preview-header h4 {
      font-family: var(--font-heading);
      font-size: 17px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin: 0;
      line-height: 1.4;
    }

    .preview-category-path {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
    }

    .preview-tags-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }

    .tag-pill {
      background-color: var(--color-bg-secondary);
      border: 1px solid var(--color-border);
      border-radius: 12px;
      padding: 2px 10px;
      font-size: 11px;
      color: var(--color-text-muted);
    }

    .preview-divider {
      height: 1px;
      background-color: var(--color-border);
      margin-bottom: 16px;
    }

    .preview-content-scroll {
      flex: 1;
      overflow-y: auto;
      margin-bottom: 20px;
      padding-right: 8px;
    }

    .preview-answer-text {
      font-family: var(--font-body);
      font-size: 13.5px;
      line-height: 1.6;
      color: var(--color-text-primary);
      white-space: pre-wrap;
      margin: 0;
      text-align: left;
    }

    .preview-footer-actions {
      display: flex;
      justify-content: flex-end;
      border-top: 1px solid var(--color-border);
      padding-top: 16px;
    }

    .insert-response-btn {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 40px;
      padding: 0 20px;
      background-color: var(--color-accent-teal);
      color: white;
      border: none;
      border-radius: 20px;
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(119, 194, 216, 0.25);
      transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
    }

    .insert-response-btn:hover {
      background-color: var(--color-accent-teal-hover);
      box-shadow: 0 6px 16px rgba(119, 194, 216, 0.35);
      transform: translateY(-1px);
    }

    .kb-faq-preview-empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      flex: 1;
      gap: 12px;
      color: var(--color-text-muted);
      padding: 40px;
      text-align: center;
    }

    .kb-faq-preview-empty .empty-icon {
      font-size: 44px;
      color: var(--color-accent-teal);
      opacity: 0.5;
    }

    .kb-faq-preview-empty p {
      font-family: var(--font-body);
      font-size: 13.5px;
      font-weight: 500;
      margin: 0;
    }

    .category-node {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .category-item-row {
      display: flex;
      align-items: center;
      height: 34px;
      padding: 0 8px;
      border-radius: var(--radius-input);
      cursor: pointer;
      transition: background-color 0.15s ease;
      user-select: none;
    }

    .category-item-row:hover { background-color: var(--color-bg-primary); }

    .expand-arrow {
      font-size: 18px;
      color: var(--color-text-muted);
      transition: transform 0.2s ease;
      margin-right: 4px;
    }

    .expand-arrow.rotated { transform: rotate(90deg); }

    .folder-icon {
      font-size: 18px;
      color: var(--color-accent-teal);
      margin-right: 8px;
    }

    .category-name-text {
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 600;
      color: var(--color-text-primary);
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: left;
    }

    .category-count-badge {
      font-family: var(--font-heading);
      font-size: 10px;
      font-weight: 600;
      color: var(--color-text-muted);
      margin-left: 8px;
    }

    .faq-leaf-row {
      display: flex;
      align-items: center;
      height: 32px;
      padding: 0 10px;
      border-radius: var(--radius-input);
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .faq-leaf-row:hover { background-color: var(--color-bg-primary); }
    .faq-leaf-row.active { background-color: rgba(119, 194, 216, 0.12); }

    .leaf-doc-icon {
      font-size: 16px;
      color: var(--color-text-muted);
      opacity: 0.6;
      margin-right: 8px;
    }

    .faq-leaf-row.active .leaf-doc-icon {
      color: var(--color-accent-teal-hover);
      opacity: 1;
    }

    .faq-leaf-title {
      font-family: var(--font-body);
      font-size: 12.5px;
      color: var(--color-text-muted);
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: left;
    }

    .faq-leaf-row.active .faq-leaf-title {
      color: var(--color-text-primary);
      font-weight: 500;
    }

    .search-results-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--color-border);
    }

    .results-title {
      font-family: var(--font-heading);
      font-size: 12px;
      font-weight: 600;
      color: var(--color-text-primary);
    }

    .results-count {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
    }

    .search-results-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 8px;
    }

    .search-faq-item {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 8px 10px;
      border-radius: var(--radius-input);
      cursor: pointer;
      transition: all 0.15s ease;
      background-color: var(--color-bg-primary);
    }

    .search-faq-item:hover { background-color: rgba(119, 194, 216, 0.05); }
    .search-faq-item.active { background-color: rgba(119, 194, 216, 0.12); }

    .doc-icon {
      font-size: 18px;
      color: var(--color-text-muted);
      margin-top: 2px;
    }

    .search-faq-item.active .doc-icon { color: var(--color-accent-teal); }

    .search-faq-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      flex: 1;
      min-width: 0;
      text-align: left;
    }

    .search-faq-title {
      font-family: var(--font-body);
      font-size: 12.5px;
      font-weight: 500;
      color: var(--color-text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .search-faq-path {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .empty-search-state {
      padding: 30px 10px;
      text-align: center;
      color: var(--color-text-muted);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
    }

    .empty-search-state .material-icons {
      font-size: 28px;
      opacity: 0.5;
    }

    .empty-search-state p {
      font-size: 12px;
      margin: 0;
    }
  `]
})
export class KbShortcutModalComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);

  close = output<void>();
  insert = output<string>();

  faqs = signal<Faq[]>([]);
  searchQuery = signal('');
  selectedFaq = signal<Faq | null>(null);

  categoryTree = computed<KbCategoryNode[]>(() => this.buildCategoryTree(this.faqs()));

  filteredFaqs = computed<Faq[]>(() => {
    const query = this.searchQuery().toLowerCase().trim();
    if (!query) return [];

    return this.faqs().filter(faq => {
      const matchQuestion = faq.questions.toLowerCase().includes(query);
      const matchAnswer = faq.answers.toLowerCase().includes(query);
      const matchLabel = faq.label.toLowerCase().includes(query);
      const matchTags = !!faq.tags?.some(tag => tag.toLowerCase().includes(query));
      return matchQuestion || matchAnswer || matchLabel || matchTags;
    });
  });

  ngOnInit(): void {
    this.http
      .get<Faq[]>('/api/faqs')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => this.faqs.set(data || []),
        error: err => console.error('Error loading FAQs for ticket reply shortcut:', err)
      });
  }

  toggleNode(node: KbCategoryNode): void {
    node.isExpanded = !node.isExpanded;
  }

  onInsert(faq: Faq): void {
    this.insert.emit(`${faq.questions}\n${faq.answers}`);
  }

  private buildCategoryTree(faqs: Faq[]): KbCategoryNode[] {
    const root: KbCategoryNode[] = [];

    for (const faq of faqs) {
      const parts = faq.label.split('/').map(s => s.trim()).filter(Boolean);
      if (parts.length === 0) continue;

      let currentLevel = root;
      let pathAccumulator = '';

      parts.forEach((part, index) => {
        pathAccumulator = pathAccumulator ? `${pathAccumulator} / ${part}` : part;
        let node = currentLevel.find(n => n.name === part);
        if (!node) {
          node = {
            name: part,
            fullName: pathAccumulator,
            subcategories: [],
            faqs: [],
            isExpanded: false,
            totalCount: 0
          };
          currentLevel.push(node);
        }
        if (index === parts.length - 1) {
          node.faqs.push(faq);
        }
        currentLevel = node.subcategories;
      });
    }

    const calculateCounts = (nodes: KbCategoryNode[]): number =>
      nodes.reduce((total, node) => {
        node.totalCount = node.faqs.length + calculateCounts(node.subcategories);
        return total + node.totalCount;
      }, 0);

    calculateCounts(root);
    return root;
  }
}