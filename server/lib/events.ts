import { EventEmitter } from 'node:events';

/**
 * In-process pub/sub for real-time push. Single-instance deployments only —
 * if Aurelis OS is ever scaled horizontally, swap this for a Redis pub/sub
 * channel and keep the same publish/subscribe shape.
 */
export const notificationBus = new EventEmitter();
notificationBus.setMaxListeners(0);

export type NotificationEvent = {
  id: number;
  type: string;
  title: string;
  message: string | null;
  entityType: string | null;
  entityId: number | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
};

export function publishNotification(userId: number, notification: NotificationEvent) {
  notificationBus.emit(`user:${userId}`, notification);
}
