import {
  Component,
  DestroyRef,
  ElementRef,
  ViewChild,
  AfterViewChecked,
  computed,
  effect,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HsiRobotLogoComponent } from '../../shared/components/hsi-robot-logo/hsi-robot-logo.component';
import { TicketService } from '../../core/services/ticket.service';

export interface Faq {
  id: string;
  label: string;
  questions: string;
  answers: string;
  is_active: boolean;
}

export interface ChatMessage {
  id: string;
  sender: 'bot' | 'user' | 'agent';
  content: string;
  timestamp: Date;
  isCTA?: boolean;
  isEscalation?: boolean;
  isEscalationPrompt?: boolean;
  options?: Faq[];
}

interface ChatbotAskResponse {
  answer: string;
  isCTA: boolean;
  options: Faq[];
  failedAttempts: number;
}

const CHAT_MESSAGES_KEY = 'hsi_chat_messages';
const CHAT_OPEN_KEY = 'hsi_chat_open';

@Component({
  selector: 'app-chatbot-widget',
  standalone: true,
  imports: [CommonModule, FormsModule, HsiRobotLogoComponent],
  template: `
    <div
      class="bot-fab-container"
      [class.hidden]="isOpen()"
      [style.bottom.px]="hasToastNotification() ? 120 : 32"
    >
      @if (hasUnreadMessages()) {
        <div class="fab-unread-badge" (click)="toggleChat()">Nuevos</div>
      }
      <button type="button" class="bot-fab animate-pulse-slow" (click)="toggleChat()">
        <hsi-robot-logo size="72px" [followMouse]="true"></hsi-robot-logo>
      </button>
    </div>

    @if (isOpen()) {
      <div class="chat-overlay">
        <div class="chat-window" (click)="$event.stopPropagation()">
          @if (confirmAction()) {
            <div class="confirm-overlay">
              <div class="confirm-dialog">
                <span class="material-icons warning-icon">warning</span>
                <h4>¿Estás seguro?</h4>
                <p>
                  {{
                    confirmAction() === 'reset'
                      ? 'Se reiniciará la conversación y perderás el historial actual.'
                      : 'Se cerrará el chat y se borrará el progreso de tu consulta.'
                  }}
                </p>
                <div class="confirm-actions">
                  <button type="button" class="cancel-btn" (click)="cancelConfirm()">Cancelar</button>
                  <button type="button" class="accept-btn" (click)="executeConfirm()">Confirmar</button>
                </div>
              </div>
            </div>
          }

          <div class="chat-header">
            <div class="header-left">
              <div class="header-bot-icon">
                <hsi-robot-logo size="44px" [followMouse]="false"></hsi-robot-logo>
              </div>
              <div class="header-info">
                <span class="bot-name">Asistente HSI</span>
                <div class="status-indicator">
                  <span class="status-dot"></span>
                  <span class="status-text">En línea</span>
                </div>
              </div>
            </div>

            <div class="header-actions">
              <button type="button" class="refresh-btn" (click)="promptAction('reset')" title="Reiniciar chat">
                <span class="material-icons">refresh</span>
              </button>
              <button type="button" class="minimize-btn" (click)="minimizeChat()" title="Minimizar chat">
                <span class="material-icons">remove</span>
              </button>
              <button type="button" class="close-btn" (click)="promptAction('close')" title="Cerrar y borrar chat">
                <span class="material-icons">close</span>
              </button>
            </div>
          </div>

          <div class="chat-history" #scrollContainer (scroll)="onChatScroll()">
            @if (showNewMessagesBanner()) {
              <button type="button" class="new-messages-banner" (click)="jumpToLatestMessage()">
                <span class="material-icons">keyboard_double_arrow_down</span>
                Hay mensajes nuevos
              </button>
            }

            @for (msg of messages(); track msg.id) {
              <div class="message-row" [ngClass]="msg.sender">
                @if (msg.sender === 'bot') {
                  <div class="bot-avatar robot-avatar">
                    <hsi-robot-logo size="34px" [followMouse]="false"></hsi-robot-logo>
                  </div>
                } @else if (msg.sender === 'agent') {
                  <div class="bot-avatar agent-avatar">
                    <span class="material-icons avatar-icon">support_agent</span>
                  </div>
                }

                <div
                  class="message-bubble"
                  [ngClass]="{
                    'bot-bubble': msg.sender === 'bot',
                    'user-bubble': msg.sender === 'user',
                    'agent-bubble': msg.sender === 'agent',
                    'escalation-bubble': msg.isEscalation
                  }"
                >
                  <p class="message-text">{{ msg.content }}</p>

                  @if (msg.isCTA) {
                    <button type="button" class="cta-btn" (click)="triggerCTA()">
                      Ir a Tickets →
                    </button>
                  }

                  @if (msg.isEscalationPrompt) {
                    <button type="button" class="cta-btn escalation-cta-btn" (click)="triggerEscalation()">
                      👤 Hablar con un agente
                    </button>
                  }

                  @if (msg.options && msg.options.length > 0) {
                    <div class="faq-options-container">
                      @for (faq of msg.options; track faq.id) {
                        <button type="button" class="faq-option-btn" (click)="selectOption(faq)">
                          {{ faq.questions }}
                        </button>
                      }
                    </div>
                  }
                </div>
              </div>
            }

            @if (isTyping()) {
              <div class="message-row bot">
                <div class="bot-avatar robot-avatar">
                  <hsi-robot-logo size="34px" [followMouse]="false"></hsi-robot-logo>
                </div>
                <div class="message-bubble bot-bubble typing-bubble">
                  <div class="typing-indicator">
                    <span></span>
                    <span></span>
                    <span></span>
                  </div>
                </div>
              </div>
            }
          </div>

          <form class="chat-input-bar" (submit)="onSubmit($event)">
            <textarea
              rows="1"
              [(ngModel)]="userInput"
              name="userInput"
              placeholder="Escribí tu consulta aquí..."
              (keydown.enter)="onEnterKey($event)"
              #inputTextarea
            ></textarea>

            <button type="submit" class="send-btn" [disabled]="!userInput.trim() || isTyping()">
              <span class="material-icons">send</span>
            </button>
          </form>
        </div>
      </div>
    }
  `,
  styles: [`
    .bot-fab-container {
      position: fixed;
      bottom: 32px;
      right: 32px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      z-index: 999;
      transition: opacity 0.2s ease, transform 0.2s ease, bottom 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .bot-fab-container.hidden {
      opacity: 0;
      transform: scale(0.8);
      pointer-events: none;
    }

    .fab-unread-badge {
      position: absolute;
      top: -8px;
      right: -8px;
      z-index: 2;
      background: linear-gradient(135deg, #FFB547 0%, #F59E0B 100%);
      color: white;
      border-radius: 999px;
      padding: 4px 8px;
      font-family: var(--font-heading);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.2px;
      box-shadow: 0 8px 18px rgba(245, 158, 11, 0.35);
      cursor: pointer;
      user-select: none;
      white-space: nowrap;
    }

    .bot-fab {
      width: 72px;
      height: 72px;
      border-radius: var(--radius-bot);
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      border: none !important;
      cursor: pointer;
      position: relative;
      overflow: visible;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: transform 0.2s ease;
      outline: none;
    }

    .bot-fab:hover {
      transform: scale(1.1);
    }

    .chat-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.3);
      z-index: 1000;
      display: flex;
      align-items: flex-end;
      justify-content: flex-end;
    }

    .chat-window {
      position: relative;
      width: 380px;
      height: 560px;
      background-color: var(--color-bg-primary);
      border-radius: var(--radius-chat);
      box-shadow: var(--shadow-bot-chat);
      margin-bottom: 32px;
      margin-right: 32px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      animation: slideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }

    @keyframes slideIn {
      from {
        opacity: 0;
        transform: translateY(40px) scale(0.95);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
    }

    .chat-header {
      background: var(--bot-blue-gradient);
      height: 64px;
      padding: 0 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: white;
    }

    .header-left {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .header-bot-icon {
      width: 44px;
      height: 44px;
      background: transparent;
      border: none;
      overflow: visible;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .header-info {
      display: flex;
      flex-direction: column;
    }

    .bot-name {
      font-family: var(--font-heading);
      font-size: 15px;
      font-weight: 600;
    }

    .status-indicator {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .status-dot {
      width: 6px;
      height: 6px;
      background-color: var(--color-success);
      border-radius: 50%;
    }

    .status-text {
      font-family: var(--font-body);
      font-size: 11px;
      opacity: 0.8;
    }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .refresh-btn, .minimize-btn, .close-btn {
      background: transparent;
      border: none;
      color: white;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      opacity: 0.8;
      transition: opacity 0.2s;
      outline: none;
    }

    .refresh-btn:hover, .minimize-btn:hover, .close-btn:hover {
      opacity: 1;
    }

    .chat-history {
      flex: 1;
      background-color: var(--color-bg-secondary);
      padding: 16px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
      position: relative;
    }

    .new-messages-banner {
      position: sticky;
      bottom: 12px;
      align-self: center;
      z-index: 2;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 12px;
      border: none;
      border-radius: 999px;
      background: var(--bot-blue);
      color: white;
      box-shadow: 0 8px 18px rgba(23, 100, 187, 0.24);
      font-family: var(--font-heading);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      margin-top: auto;
      margin-bottom: 4px;
    }

    .new-messages-banner .material-icons {
      font-size: 16px;
    }

    .message-row {
      display: flex;
      gap: 8px;
      width: 100%;
    }

    .message-row.bot, .message-row.agent {
      justify-content: flex-start;
    }

    .message-row.user {
      justify-content: flex-end;
    }

    .bot-avatar {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--bot-fab-gradient);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 4px;
    }

    .bot-avatar.robot-avatar {
      width: 34px;
      height: 34px;
      background: transparent;
      border: none;
      overflow: visible;
    }

    .bot-avatar.agent-avatar {
      background: var(--bot-blue-gradient);
    }

    .avatar-icon {
      font-size: 14px;
      color: white;
    }

    .message-bubble {
      max-width: 80%;
      padding: 10px 14px;
      font-family: var(--font-body);
      font-size: 14px;
      line-height: 1.5;
    }

    .message-text {
      white-space: pre-wrap;
      margin: 0;
    }

    .bot-bubble {
      background-color: var(--color-bg-primary);
      border: 1px solid var(--color-border);
      border-radius: 4px 16px 16px 16px;
      color: var(--color-text-primary);
    }

    .user-bubble {
      background-color: var(--bot-blue);
      border-radius: 16px 4px 16px 16px;
      color: white;
    }

    .agent-bubble {
      background-color: var(--color-bg-primary);
      border: 1px solid var(--color-border);
      border-radius: 4px 16px 16px 16px;
      color: var(--color-text-primary);
    }

    .escalation-bubble {
      border: 1.5px solid var(--bot-orange) !important;
      background-color: #FFF9F3 !important;
    }

    .cta-btn {
      margin-top: 8px;
      background-color: var(--bot-blue);
      color: white;
      border: none;
      border-radius: 12px;
      padding: 8px 16px;
      font-family: var(--font-heading);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      display: block;
      transition: background-color 0.2s;
    }

    .cta-btn:hover {
      background-color: #2F7CE5;
    }

    .escalation-cta-btn {
      background-color: var(--color-accent-teal);
    }

    .escalation-cta-btn:hover {
      background-color: var(--color-accent-teal-hover);
    }

    .faq-options-container {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 12px;
    }

    .faq-option-btn {
      background-color: #EBF4FD;
      color: var(--bot-blue);
      border: 1px solid #D6E9FC;
      border-radius: 8px;
      padding: 8px;
      text-align: left;
      cursor: pointer;
      font-family: var(--font-body);
      font-size: 13px;
      transition: all 0.2s;
    }

    .faq-option-btn:hover {
      background-color: #D6E9FC;
    }

    .chat-input-bar {
      background-color: var(--color-bg-primary);
      border-top: 1px solid var(--color-border);
      padding: 12px 16px;
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .chat-input-bar textarea {
      flex: 1;
      height: 36px;
      max-height: 80px;
      padding: 8px 0;
      border: none;
      outline: none;
      resize: none;
      font-family: var(--font-body);
      font-size: 14px;
      color: var(--color-text-primary);
    }

    .send-btn {
      width: 36px;
      height: 36px;
      background-color: #EBF4FD;
      border: none;
      border-radius: 50%;
      color: var(--bot-blue);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 0.2s, transform 0.1s;
      flex-shrink: 0;
    }

    .send-btn:hover:not(:disabled) {
      background-color: #D6E9FC;
    }

    .send-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .typing-bubble {
      padding: 12px 16px;
    }

    .typing-indicator {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .typing-indicator span {
      width: 6px;
      height: 6px;
      background-color: var(--color-text-muted);
      border-radius: 50%;
      animation: typingBounce 1.4s infinite ease-in-out both;
    }

    .typing-indicator span:nth-child(1) { animation-delay: -0.32s; }
    .typing-indicator span:nth-child(2) { animation-delay: -0.16s; }

    .confirm-overlay {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background-color: rgba(51, 49, 67, 0.75);
      z-index: 100;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: var(--radius-chat);
      animation: fadeIn 0.2s ease-out;
    }

    @keyframes fadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    .confirm-dialog {
      background-color: var(--color-bg-primary, #fff);
      padding: 24px;
      border-radius: 12px;
      width: 80%;
      text-align: center;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .warning-icon {
      font-size: 32px;
      color: #E29E21;
      margin: 0 auto;
    }

    .confirm-dialog h4 {
      margin: 0;
      font-family: var(--font-heading);
      color: var(--color-text-primary);
    }

    .confirm-dialog p {
      margin: 0;
      font-size: 13px;
      line-height: 1.4;
      color: var(--color-text-primary);
      opacity: 0.8;
    }

    .confirm-actions {
      display: flex;
      gap: 8px;
      margin-top: 12px;
      justify-content: center;
    }

    .confirm-actions button {
      padding: 8px 16px;
      border-radius: 8px;
      border: none;
      font-weight: 600;
      cursor: pointer;
      font-family: var(--font-body);
      font-size: 13px;
      transition: background-color 0.2s;
    }

    .confirm-actions .cancel-btn {
      background-color: #EBF4FD;
      color: var(--bot-blue);
    }

    .confirm-actions .cancel-btn:hover {
      background-color: #D6E9FC;
    }

    .confirm-actions .accept-btn {
      background-color: var(--bot-blue);
      color: white;
    }

    .confirm-actions .accept-btn:hover {
      background-color: #2F7CE5;
    }

    @keyframes typingBounce {
      0%, 80%, 100% { transform: scale(0); }
      40% { transform: scale(1); }
    }
  `]
})
export class ChatbotWidgetComponent implements AfterViewChecked {
  @ViewChild('scrollContainer') private scrollContainer?: ElementRef<HTMLDivElement>;
  @ViewChild('inputTextarea') private inputTextarea?: ElementRef<HTMLTextAreaElement>;

  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly ticketService = inject(TicketService);
  private readonly destroyRef = inject(DestroyRef);

  failedAttempts = 0;
  userInput = '';
  private shouldAutoScroll = true;

  hasToastNotification = computed(() => !!this.ticketService.toastMessage());
  isOpen = signal(sessionStorage.getItem(CHAT_OPEN_KEY) === 'true');
  isTyping = signal(false);
  confirmAction = signal<'reset' | 'close' | null>(null);
  showNewMessagesBanner = signal(false);
  hasUnreadMessages = signal(false);
  messages = signal<ChatMessage[]>(this.loadSavedMessages());

  constructor() {
    effect(() => {
      try {
        sessionStorage.setItem(CHAT_MESSAGES_KEY, JSON.stringify(this.messages()));
      } catch {
      }
    });

    effect(() => {
      try {
        sessionStorage.setItem(CHAT_OPEN_KEY, String(this.isOpen()));
      } catch {
      }
    });

    effect(() => {
      this.ticketService.isChatOpen.set(this.isOpen());
    });
  }

  ngAfterViewChecked(): void {
    if (this.shouldAutoScroll) {
      this.scrollToBottom();
    }
  }

  onChatScroll(): void {
    const el = this.scrollContainer?.nativeElement;
    if (!el) return;

    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = distanceFromBottom < 60;
    this.shouldAutoScroll = isNearBottom;

    if (isNearBottom) {
      this.showNewMessagesBanner.set(false);
      this.hasUnreadMessages.set(false);
    }
  }

  jumpToLatestMessage(): void {
    this.shouldAutoScroll = true;
    this.showNewMessagesBanner.set(false);
    this.hasUnreadMessages.set(false);
    setTimeout(() => this.scrollToBottom(), 20);
  }

  toggleChat(): void {
    const willOpen = !this.isOpen();
    this.isOpen.set(willOpen);

    if (willOpen) {
      this.hasUnreadMessages.set(false);
      this.showNewMessagesBanner.set(false);
      this.shouldAutoScroll = true;
      setTimeout(() => {
        this.inputTextarea?.nativeElement?.focus();
        this.scrollToBottom();
      }, 100);
    }
  }

  closeChat(): void {
    this.isOpen.set(false);
    this.resetChat();
  }

  promptAction(action: 'reset' | 'close'): void {
    this.confirmAction.set(action);
  }

  cancelConfirm(): void {
    this.confirmAction.set(null);
  }

  executeConfirm(): void {
    const action = this.confirmAction();
    if (action === 'reset') {
      this.resetChat();
    } else if (action === 'close') {
      this.closeChat();
    }
    this.confirmAction.set(null);
  }

  minimizeChat(): void {
    this.isOpen.set(false);
  }

  resetChat(): void {
    this.failedAttempts = 0;
    this.messages.set([this.createWelcomeMessage()]);
    this.shouldAutoScroll = true;
    this.showNewMessagesBanner.set(false);
    this.hasUnreadMessages.set(false);
    this.isTyping.set(false);
  }

  onEnterKey(event: Event): void {
    event.preventDefault();
    this.onSubmit();
  }

  onSubmit(event?: Event): void {
    if (event) event.preventDefault();
    const input = this.userInput.trim();
    if (!input || this.isTyping()) return;

    this.shouldAutoScroll = true;
    this.userInput = '';
    this.addMessage('user', input);
    this.isTyping.set(true);
    setTimeout(() => this.scrollToBottom(), 50);

    this.http
      .post<ChatbotAskResponse>('/api/chatbot/ask', {
        question: input,
        failedAttempts: this.failedAttempts,
        clientEventId: this.createEventId()
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.isTyping.set(false);
          this.failedAttempts = res.failedAttempts ?? 0;
          this.addMessage('bot', res.answer, { isCTA: res.isCTA, options: res.options });
          setTimeout(() => this.scrollToBottom(), 50);
        },
        error: err => {
          console.error('Error al consultar el chatbot:', err);
          this.isTyping.set(false);
          this.addMessage(
            'bot',
            'Tuve un inconveniente al procesar tu consulta. Por favor, intentá nuevamente o creá un ticket de soporte.',
            { isCTA: true }
          );
          setTimeout(() => this.scrollToBottom(), 50);
        }
      });
  }

  selectOption(faq: Faq): void {
    this.failedAttempts = 0;
    this.shouldAutoScroll = true;

    this.http
      .post('/api/chatbot/interaction', {
        source: 'faq_option',
        faqId: faq.id || '',
        question: faq.questions,
        label: faq.label || '',
        escalatedToTicket: false,
        clientEventId: this.createEventId()
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => {} });

    this.addMessage('user', faq.questions);
    this.isTyping.set(true);
    setTimeout(() => this.scrollToBottom(), 50);

    setTimeout(() => {
      this.isTyping.set(false);
      this.addMessage('bot', faq.answers);
      setTimeout(() => this.scrollToBottom(), 50);
    }, 600);
  }

  triggerEscalation(): void {
    this.shouldAutoScroll = true;
    this.addMessage('user', 'Quiero hablar con un agente humano');
    this.isTyping.set(true);
    setTimeout(() => {
      this.isTyping.set(false);
      this.simulateEscalation();
    }, 800);
  }

  triggerCTA(): void {
    const lastUserMsg =
      [...this.messages()].reverse().find(m => m.sender === 'user')?.content || 'Derivación a ticket';

    this.http
      .post('/api/chatbot/interaction', {
        source: 'escalation_cta',
        question: lastUserMsg,
        escalatedToTicket: true,
        clientEventId: this.createEventId()
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => {} });

    this.closeChat();
    this.router.navigate(['/home/tickets'], { queryParams: { view: 'create' } });
  }

  private addMessage(
    sender: 'bot' | 'user' | 'agent',
    content: string,
    extra?: Partial<ChatMessage>
  ): void {
    const newMsg: ChatMessage = {
      id: this.createMessageId(),
      sender,
      content,
      timestamp: new Date(),
      ...extra
    };

    const wasUserScrollingUp = !this.shouldAutoScroll && sender !== 'user';
    this.messages.update(list => [...list, newMsg]);

    if (wasUserScrollingUp) {
      this.showNewMessagesBanner.set(true);
      this.hasUnreadMessages.set(true);
    }
  }

  private simulateEscalation(): void {
    setTimeout(() => {
      this.messages.update(list => [
        ...list,
        {
          id: this.createMessageId(),
          sender: 'bot',
          content: 'Te estoy conectando con un agente de soporte...',
          timestamp: new Date(),
          isEscalation: true
        }
      ]);

      setTimeout(() => {
        this.addMessage(
          'agent',
          'Hola, soy Yanina del equipo de soporte. Decime cuál es tu consulta y lo resolvemos.'
        );
      }, 1500);
    }, 1000);
  }

  private loadSavedMessages(): ChatMessage[] {
    const saved = sessionStorage.getItem(CHAT_MESSAGES_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as ChatMessage[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map(m => ({ ...m, timestamp: new Date(m.timestamp) }));
        }
      } catch (e) {
        console.error('Error leyendo historial:', e);
      }
    }
    return [this.createWelcomeMessage()];
  }

  private createWelcomeMessage(): ChatMessage {
    return {
      id: 'msg_1',
      sender: 'bot',
      content: '¡Hola! Soy el asistente virtual de HSI. ¿En qué te puedo ayudar hoy?',
      timestamp: new Date()
    };
  }

  private createMessageId(): string {
    return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  private createEventId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  private scrollToBottom(): void {
    if (!this.scrollContainer || !this.shouldAutoScroll) {
      return;
    }

    try {
      const el = this.scrollContainer.nativeElement;
      el.scrollTop = el.scrollHeight;
    } catch {
    }
  }
}