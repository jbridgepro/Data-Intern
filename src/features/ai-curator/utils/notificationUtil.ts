import type { CurationNotification } from '../types';
import {
  addNotificationDB, markNotificationReadDB, getAllNotificationsDB,
  getUnreadNotificationCountDB,
} from './storage';

export async function addNotification(
  curationRunId: string,
  type: CurationNotification['type'],
  title: string,
  message: string
): Promise<CurationNotification> {
  const notification: CurationNotification = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    curationRunId,
    type,
    title,
    message,
    status: 'queued',
    createdAt: new Date().toISOString(),
  };
  await addNotificationDB(notification);

  try {
    const event = new CustomEvent('ai-curator-notification', { detail: notification });
    window.dispatchEvent(event);
  } catch {}

  return notification;
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  await markNotificationReadDB(notificationId);
}

export async function getUnreadNotificationCount(): Promise<number> {
  return getUnreadNotificationCountDB();
}

export async function getAllNotifications(): Promise<CurationNotification[]> {
  return getAllNotificationsDB();
}
