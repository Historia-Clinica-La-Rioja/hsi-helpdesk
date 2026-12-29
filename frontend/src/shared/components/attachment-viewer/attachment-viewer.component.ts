import { Component, OnDestroy, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DomSanitizer, SafeResourceUrl, SafeUrl } from '@angular/platform-browser';

type MediaKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'document';

interface ParsedAttachment {
  raw: string;
  url: string | null;
  name: string;
  kind: MediaKind;
}

interface PreviewState {
  item: ParsedAttachment;
  safeUrl?: SafeUrl;
  safeResourceUrl?: SafeResourceUrl;
  textContent?: string;
  loading: boolean;
  error?: string;
}

@Component({
  selector: 'app-attachment-viewer',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (items().length > 0) {
      <div class="att-list">
        @for (item of items(); track item.raw) {
          @if (expiredUrls()[item.raw]) {
            <div class="att-chip expired" [title]="item.name">
              <span class="material-icons">auto_delete</span>
              <span class="att-name">{{ item.name }}</span>
              <span class="att-expired-tag">Eliminado (72h)</span>
            </div>
          } @else if (item.kind === 'image' && item.url && thumbnails()[item.raw]) {
            <button type="button" class="att-thumb-btn" (click)="openPreview(item)" [title]="item.name">
              <img [src]="thumbnails()[item.raw]" [alt]="item.name" />
              <span class="thumb-caption">{{ item.name }}</span>
            </button>
          } @else {
            <button
              type="button"
              class="att-chip"
              [class.disabled]="!item.url"
              (click)="item.url && openPreview(item)"
              [title]="item.url ? 'Abrir ' + item.name : 'Adjunto sin archivo disponible'"
            >
              <span class="material-icons">{{ getIcon(item.kind) }}</span>
              <span class="att-name">{{ item.name }}</span>
              @if (item.url) {
                <span class="att-action-label">
                  {{ item.kind === 'document' ? 'Descargar' : 'Ver' }}
                </span>
              }
            </button>
          }
        }
      </div>
    }

    @if (preview(); as pv) {
      <div class="viewer-overlay" (click)="closePreview()">
        <div class="viewer-modal" (click)="$event.stopPropagation()">
          <div class="viewer-header">
            <div class="viewer-title">
              <span class="material-icons">{{ getIcon(pv.item.kind) }}</span>
              <span>{{ pv.item.name }}</span>
            </div>
            <div class="viewer-actions">
              @if (!pv.error) {
                <button type="button" class="viewer-btn" (click)="downloadItem(pv.item)">
                  <span class="material-icons">download</span>
                  <span>Descargar</span>
                </button>
              }
              <button type="button" class="viewer-close" (click)="closePreview()">
                <span class="material-icons">close</span>
              </button>
            </div>
          </div>
     <div class="viewer-body">
            @if (pv.loading) {
              <div class="viewer-state">
                <span class="material-icons spin">sync</span>
                <p>Cargando archivo...</p>
              </div>
            } @else if (pv.error) {
              <div class="viewer-state error">
                <span class="material-icons">info_outline</span>
                <p>{{ pv.error }}</p>
              </div>
            } @else if (pv.item.kind === 'image' && pv.safeUrl) {
              <img class="viewer-image" [src]="pv.safeUrl" [alt]="pv.item.name" />
            } @else if (pv.item.kind === 'video' && pv.safeUrl) {
              <video
                class="viewer-video"
                [src]="pv.safeUrl"
                controls
                playsinline
                preload="metadata"
                (loadedmetadata)="onVideoMetadata($event)"
              ></video>
            } @else if (pv.item.kind === 'pdf' && pv.safeResourceUrl) {
              <iframe class="viewer-pdf" [src]="pv.safeResourceUrl" [title]="pv.item.name"></iframe>
            } @else if (pv.item.kind === 'text' && pv.textContent !== undefined) {
              <pre class="viewer-text">{{ pv.textContent }}</pre>
            } @else if (pv.item.kind === 'audio' && pv.safeUrl) {
              <div class="viewer-audio-wrapper">
                <span class="material-icons viewer-audio-icon">audiotrack</span>
                <p class="viewer-audio-name">{{ pv.item.name }}</p>
                <audio class="viewer-audio" [src]="pv.safeUrl" controls autoplay></audio>
              </div>
            }
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .att-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 8px;
    }

    .att-thumb-btn {
      display: flex;
      flex-direction: column;
      padding: 4px;
      border: 1px solid #d1e2e6;
      border-radius: 10px;
      background: #ffffff;
      cursor: pointer;
      width: 144px;
      overflow: hidden;
      transition: transform 0.15s ease, border-color 0.15s ease;
    }

    .att-thumb-btn:hover {
      border-color: var(--color-accent-teal, #0f766e);
      transform: translateY(-1px);
    }

    .att-thumb-btn img {
      width: 100%;
      height: 94px;
      object-fit: cover;
      border-radius: 6px;
      background: #f1f5f9;
    }

    .thumb-caption {
      font-size: 11px;
      color: #334155;
      padding: 4px 2px 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: left;
    }

    .att-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 7px 11px;
      border-radius: 10px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      color: #1e293b;
      font-size: 12.5px;
      cursor: pointer;
      max-width: 280px;
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }

    .att-chip:hover:not(.disabled):not(.expired) {
      border-color: var(--color-accent-teal, #0f766e);
      background: #f0fdfa;
    }

    .att-chip.disabled,
    .att-chip.expired {
      opacity: 0.72;
      cursor: default;
      background: #f1f5f9;
    }

    .att-chip .material-icons {
      font-size: 18px;
      color: var(--color-accent-teal, #0f766e);
      flex-shrink: 0;
    }

    .att-chip.expired .material-icons {
      color: #64748b;
    }

    .att-name {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 500;
    }

    .att-action-label {
      font-size: 11px;
      font-weight: 700;
      color: var(--color-accent-teal, #0f766e);
      margin-left: 4px;
      flex-shrink: 0;
    }

    .att-expired-tag {
      font-size: 10.5px;
      font-weight: 600;
      color: #64748b;
      background: #e2e8f0;
      padding: 2px 6px;
      border-radius: 5px;
      flex-shrink: 0;
    }

    .viewer-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.72);
      backdrop-filter: blur(4px);
      z-index: 3000;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }

    .viewer-modal {
      background: #ffffff;
      border-radius: 14px;
      width: min(960px, 95vw);
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 24px 48px rgba(0, 0, 0, 0.35);
    }

    .viewer-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 18px;
      background: #1e293b;
      color: #ffffff;
      gap: 12px;
    }

    .viewer-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 600;
      font-size: 14px;
      min-width: 0;
    }

    .viewer-title span:last-child {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .viewer-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    .viewer-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: rgba(255, 255, 255, 0.14);
      border: none;
      color: #ffffff;
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }

    .viewer-btn:hover { background: rgba(255, 255, 255, 0.24); }

    .viewer-close {
      background: transparent;
      border: none;
      color: #cbd5e1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
    }

    .viewer-close:hover { color: #ffffff; }

    .viewer-body {
      flex: 1;
      min-height: 360px;
      background: #0f172a;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: auto;
    }

    .viewer-image {
      max-width: 100%;
      max-height: 78vh;
      object-fit: contain;
    }

    .viewer-video {
      width: 100%;
      max-height: 78vh;
      background: #000000;
    }

    .viewer-audio-wrapper {
      width: 100%;
      max-width: 520px;
      padding: 36px 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
      color: #f8fafc;
    }

    .viewer-audio-icon {
      font-size: 56px;
      color: var(--color-accent-teal, #14b8a6);
    }

    .viewer-audio-name {
      margin: 0;
      font-size: 14px;
      font-weight: 500;
      text-align: center;
      word-break: break-word;
    }

    .viewer-audio {
      width: 100%;
    }

    .viewer-pdf {
      width: 100%;
      height: 78vh;
      border: none;
      background: #ffffff;
    }

    .viewer-text {
      width: 100%;
      height: 78vh;
      margin: 0;
      padding: 20px;
      box-sizing: border-box;
      background: #ffffff;
      color: #0f172a;
      font-size: 13px;
      white-space: pre-wrap;
      overflow: auto;
    }

    .viewer-state {
      color: #e2e8f0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 40px;
      text-align: center;
    }

    .viewer-state.error { color: #fca5a5; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
  `]
})
export class AttachmentViewerComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly sanitizer = inject(DomSanitizer);

  attachments = input<string[]>([]);

  items = signal<ParsedAttachment[]>([]);
  thumbnails = signal<Record<string, SafeUrl>>({});
  expiredUrls = signal<Record<string, boolean>>({});
  preview = signal<PreviewState | null>(null);

  private readonly blobCache = new Map<string, Blob>();
  private readonly objectUrls: string[] = [];

  constructor() {
    effect(() => {
      const parsed = (this.attachments() || []).filter(Boolean).map(raw => this.parseAttachment(raw));
      this.items.set(parsed);

      for (const item of parsed) {
        if (item.kind === 'image' && item.url && !this.thumbnails()[item.raw] && !this.expiredUrls()[item.raw]) {
          this.loadImageThumbnail(item);
        }
      }
    });
  }

  ngOnDestroy(): void {
    for (const url of this.objectUrls) {
      URL.revokeObjectURL(url);
    }
  }

  getIcon(kind: MediaKind): string {
  switch (kind) {
    case 'image':
      return 'image';
    case 'video':
      return 'videocam';
    case 'audio':
      return 'audiotrack';
    case 'pdf':
      return 'picture_as_pdf';
    case 'text':
      return 'article';
    default:
      return 'description';
  }
}

  openPreview(item: ParsedAttachment): void {
    if (!item.url) return;

    if (item.kind === 'document') {
      this.downloadItem(item);
      return;
    }

    this.preview.set({ item, loading: true });

    const cached = this.blobCache.get(item.url);
    if (cached) {
      this.applyPreviewBlob(item, cached);
      return;
    }

    this.http.get(item.url, { responseType: 'blob' }).subscribe({
      next: blob => {
        this.blobCache.set(item.url!, blob);
        this.applyPreviewBlob(item, blob);
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 410) {
          this.expiredUrls.update(curr => ({ ...curr, [item.raw]: true }));
          this.preview.set({
            item,
            loading: false,
            error: 'Este archivo fue eliminado automáticamente tras cumplirse las 72 horas desde la resolución del ticket.'
          });
          return;
        }
        this.preview.set({
          item,
          loading: false,
          error: 'No se pudo cargar el archivo adjunto.'
        });
      }
    });
  }

  closePreview(): void {
    this.preview.set(null);
  }

  onVideoMetadata(event: Event): void {
    const video = event.target as HTMLVideoElement | null;
    if (!video) return;

    if (Number.isFinite(video.duration) && video.duration > 0) {
      video.play().catch(() => {});
      return;
    }

    const wasMuted = video.muted;
    video.muted = true;

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('durationchange', onProbe);
      video.removeEventListener('seeked', onProbe);
      video.removeEventListener('timeupdate', onProbe);
      clearTimeout(fallbackTimer);

      if (!video.isConnected) return;
      video.currentTime = 0;
      video.muted = wasMuted;
      video.play().catch(() => {});
    };

    const onProbe = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        finish();
      }
    };

    const fallbackTimer = setTimeout(finish, 1500);

    video.addEventListener('durationchange', onProbe);
    video.addEventListener('seeked', onProbe);
    video.addEventListener('timeupdate', onProbe);

    video.currentTime = 1e101;
  }

  downloadItem(item: ParsedAttachment): void {
    if (!item.url) return;

    const triggerDownload = (blob: Blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const cached = this.blobCache.get(item.url);
    if (cached) {
      triggerDownload(cached);
      return;
    }

    this.http.get(item.url, { responseType: 'blob' }).subscribe({
      next: blob => {
        this.blobCache.set(item.url!, blob);
        triggerDownload(blob);
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 410) {
          this.expiredUrls.update(curr => ({ ...curr, [item.raw]: true }));
        }
      }
    });
  }

  private applyPreviewBlob(item: ParsedAttachment, blob: Blob): void {
    if (item.kind === 'text') {
      blob.text().then(textContent => {
        this.preview.set({ item, loading: false, textContent });
      });
      return;
    }

    const objUrl = URL.createObjectURL(blob);
    this.objectUrls.push(objUrl);

    if (item.kind === 'pdf') {
      this.preview.set({
        item,
        loading: false,
        safeResourceUrl: this.sanitizer.bypassSecurityTrustResourceUrl(objUrl)
      });
      return;
    }

    this.preview.set({
      item,
      loading: false,
      safeUrl: this.sanitizer.bypassSecurityTrustUrl(objUrl)
    });
  }

  private loadImageThumbnail(item: ParsedAttachment): void {
    if (!item.url) return;
    this.http.get(item.url, { responseType: 'blob' }).subscribe({
      next: blob => {
        this.blobCache.set(item.url!, blob);
        const objUrl = URL.createObjectURL(blob);
        this.objectUrls.push(objUrl);
        this.thumbnails.update(curr => ({
          ...curr,
          [item.raw]: this.sanitizer.bypassSecurityTrustUrl(objUrl)
        }));
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 410) {
          this.expiredUrls.update(curr => ({ ...curr, [item.raw]: true }));
        }
      }
    });
  }

  private parseAttachment(raw: string): ParsedAttachment {
    const isApiUrl = raw.startsWith('/api/attachments/');
    const name = isApiUrl ? decodeURIComponent(raw.split('/').pop() || 'archivo') : raw;
    const ext = (name.split('.').pop() || '').toLowerCase();

    let kind: MediaKind = 'document';
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) kind = 'image';
    else if (['mp4', 'webm', 'mov'].includes(ext)) kind = 'video';
    else if (ext === 'mp3') kind = 'audio';
    else if (ext === 'pdf') kind = 'pdf';
    else if (['txt', 'csv'].includes(ext)) kind = 'text';
    return {
      raw,
      url: isApiUrl ? raw : null,
      name,
      kind
    };
  }
}