"use client"

import { useRouter } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useSession } from "@/lib/auth"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Bell, Check } from "lucide-react"
import {
  getMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/actions/notifications/in-app"
import { queryKeys } from "@/lib/query-keys"

export function NotificationBell() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { data: session, isPending: sessionPending } = useSession()
  const signedIn = sessionPending || !!session
  type NotificationsData = Awaited<ReturnType<typeof getMyNotifications>>
  const NOTIF_KEY = queryKeys.notifications.all
  const { data } = useQuery({
    queryKey: NOTIF_KEY,
    queryFn: async (): Promise<NotificationsData> => {
      const res = await fetch("/api/notifications")
      if (!res.ok) throw new Error(`Notifications failed: ${res.status}`)
      return res.json()
    },
    refetchInterval: 30_000,
    enabled: signedIn,
  })

  const nowIso = () => new Date().toISOString()

  const markRead = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: NOTIF_KEY })
      const prev = queryClient.getQueryData<NotificationsData>(NOTIF_KEY)
      if (prev) {
        queryClient.setQueryData<NotificationsData>(NOTIF_KEY, {
          ...prev,
          rows: prev.rows.map((r) =>
            r.id === id && !r.readAt ? { ...r, readAt: nowIso() } : r,
          ),
          unreadCount: prev.rows.some((r) => r.id === id && !r.readAt)
            ? Math.max(0, prev.unreadCount - 1)
            : prev.unreadCount,
        })
      }
      return { prev }
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(NOTIF_KEY, ctx.prev)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: NOTIF_KEY }),
  })
  const markAll = useMutation({
    mutationFn: () => markAllNotificationsRead(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: NOTIF_KEY })
      const prev = queryClient.getQueryData<NotificationsData>(NOTIF_KEY)
      if (prev) {
        queryClient.setQueryData<NotificationsData>(NOTIF_KEY, {
          ...prev,
          rows: prev.rows.map((r) => (r.readAt ? r : { ...r, readAt: nowIso() })),
          unreadCount: 0,
        })
      }
      return { prev }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(NOTIF_KEY, ctx.prev)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: NOTIF_KEY }),
  })
  const unreadCount = data?.unreadCount ?? 0
  const rows = data?.rows ?? []
  const total = data?.total ?? rows.length
  const hidden = Math.max(0, total - rows.length)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={
            unreadCount > 0 ? `${unreadCount} unread notifications` : "Notifications"
          }
        >
          <Bell className="size-4" />
          {unreadCount > 0 && (
            <Badge
              variant="destructive"
              className="absolute -right-1 -top-1 h-4 min-w-4 rounded-full px-1 text-[10px]"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </Badge>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <div className="flex items-center justify-between px-2 py-1">
          <DropdownMenuLabel className="px-0">Notifications</DropdownMenuLabel>
          {unreadCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => markAll.mutate()}
              disabled={markAll.isPending}
            >
              <Check className="mr-1 size-3" /> Mark all {unreadCount} read
            </Button>
          )}
        </div>
        <DropdownMenuSeparator />
        {rows.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            No notifications yet.
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto">
          {rows.map((n) => (
            <DropdownMenuItem
              key={n.id}
              onSelect={(e) => {
                e.preventDefault()
                if (!n.readAt) markRead.mutate(n.id)
                if (n.actionUrl) {
                  if (n.actionUrl.startsWith("/")) {
                    router.push(n.actionUrl)
                  } else {
                    window.open(n.actionUrl, "_blank")
                  }
                }
              }}
              className={`flex flex-col items-start gap-0.5 ${n.readAt ? "" : "bg-muted/50"}`}
            >
              <span className="font-medium text-sm">{n.title}</span>
              {n.body && (
                <span className="line-clamp-2 text-xs text-muted-foreground">
                  {n.body}
                </span>
              )}
              <span className="text-[10px] text-muted-foreground">
                {new Date(n.createdAt).toLocaleString()}
              </span>
            </DropdownMenuItem>
          ))}
          </div>
        )}
        {hidden > 0 && (
          <>
            <DropdownMenuSeparator />
            <p className="px-3 py-2 text-center text-[11px] text-muted-foreground">
              Showing the {rows.length} most recent of {total}.
            </p>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function NotificationBellPlaceholder() {
  return (
    <Button variant="ghost" size="icon" className="relative size-9" aria-label="Notifications" disabled>
      <Bell className="size-4" />
    </Button>
  )
}
