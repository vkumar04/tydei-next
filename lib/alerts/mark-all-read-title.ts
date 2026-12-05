export function markAllReadTitle(unreadCount: number): string {
  return unreadCount > 0 ? "Mark every unread alert as read" : "No unread alerts to mark"
}
