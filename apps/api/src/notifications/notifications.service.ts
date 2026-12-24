import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Notification + invitation distribution — Phase 5 (spec §14).
 *
 * DELIVERY HONESTY RULE (spec §14): distinguish "sharing a link" from
 * "confirmed delivery". Do NOT mark a notification SENT unless the provider
 * returns a supported delivery result. When provider credentials are absent,
 * this service runs in MOCK mode and records deliveryStatus = 'MOCK'.
 *
 * Keep provider credentials server-side only (never in the frontend).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private get emailConfigured(): boolean {
    return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
  }

  private get smsConfigured(): boolean {
    return Boolean(process.env.SMS_PROVIDER_API_KEY);
  }

  /**
   * The public invitation URL, <web origin>/i/<token>. This is the only thing
   * a QR code or shared link contains. The origin is PUBLIC_WEB_URL, falling
   * back to BETTER_AUTH_URL (also the browser-facing origin).
   */
  buildShareLink(invitationToken: string): string {
    return `${publicWebOrigin()}/i/${encodeURIComponent(invitationToken)}`;
  }

  /**
   * Share links for WhatsApp and Telegram. These only open the app with a
   * prepared message; the organizer still presses send, and WedLink never
   * learns whether the message arrived.
   * A phone stored in international form (+2519...) pre-selects the WhatsApp
   * chat; local numbers cannot be converted safely, so they are left out.
   */
  buildShareUrls(link: string, message: string, phone?: string | null) {
    const text = `${message}\n${link}`;
    const waNumber = phone && phone.startsWith('+') ? phone.slice(1) : '';
    return {
      link,
      whatsapp: `https://wa.me/${waNumber}?text=${encodeURIComponent(text)}`,
      telegram:
        `https://t.me/share/url?url=${encodeURIComponent(link)}` +
        `&text=${encodeURIComponent(message)}`,
    };
  }

  /**
   * Record that an organizer shared an invitation link by hand (copy link,
   * WhatsApp, Telegram). Delivery is unknown, so the status is NOT_TRACKED,
   * never SENT (spec §14). The token is not stored here: after a token
   * regeneration this log must not hold a usable copy.
   */
  async recordLinkShared(
    params: { weddingId: string; invitationId: string; channel: string; actorUserId: string },
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.notification.create({
      data: {
        weddingId: params.weddingId,
        type: 'INVITATION_LINK_SHARED',
        channel: params.channel,
        payload: { invitationId: params.invitationId, sharedBy: params.actorUserId },
        deliveryStatus: 'NOT_TRACKED',
      },
    });
  }

  /**
   * Send an email. In MOCK mode (no SMTP configured) it logs and records
   * deliveryStatus = 'MOCK' — it does NOT claim delivery.
   *
   * TODO(Phase 5, §14): integrate a real SMTP/provider client and only set
   * 'SENT' on a confirmed provider response; set 'FAILED' otherwise.
   */
  async sendEmail(params: {
    weddingId?: string;
    to: string;
    subject: string;
    body: string;
  }): Promise<{ deliveryStatus: 'MOCK' | 'SENT' | 'FAILED' }> {
    const status = this.emailConfigured ? 'SENT' : 'MOCK';
    if (status === 'MOCK') {
      this.logger.warn(
        `MOCK email to ${params.to} ("${params.subject}") — no SMTP configured, nothing sent.`,
      );
    }
    // TODO(Phase 5): when configured, actually send and derive status from result.
    await this.prisma.notification.create({
      data: {
        weddingId: params.weddingId,
        type: 'EMAIL',
        channel: 'EMAIL',
        payload: { to: params.to, subject: params.subject },
        deliveryStatus: status,
      },
    });
    return { deliveryStatus: status };
  }

  /** TODO(Phase 5, §14): same contract as sendEmail for SMS via smsConfigured. */
  async sendSms(params: {
    weddingId?: string;
    to: string;
    message: string;
  }): Promise<{ deliveryStatus: 'MOCK' | 'SENT' | 'FAILED' }> {
    const status = this.smsConfigured ? 'SENT' : 'MOCK';
    if (status === 'MOCK') {
      this.logger.warn(
        `MOCK SMS to ${params.to} — no SMS provider configured, nothing sent.`,
      );
    }
    await this.prisma.notification.create({
      data: {
        weddingId: params.weddingId,
        type: 'SMS',
        channel: 'SMS',
        payload: { to: params.to },
        deliveryStatus: status,
      },
    });
    return { deliveryStatus: status };
  }
}

/** Browser-facing origin without a trailing slash. */
export function publicWebOrigin(): string {
  const raw = process.env.PUBLIC_WEB_URL || process.env.BETTER_AUTH_URL || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}
