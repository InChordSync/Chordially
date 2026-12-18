import React, { useMemo, useState } from "react"
import { View, Text, FlatList, TouchableOpacity, StyleSheet } from "react-native"

export interface MobileNotification {
  id: string
  title: string
  body: string
  read: boolean
  createdAt: string
}

export interface NotificationsInboxScreenProps {
  initialNotifications?: MobileNotification[]
  onMarkAllRead?: () => void
}

/** Filters and counts unread in one pass over the list. */
export function summarizeNotifications(
  notifications: readonly MobileNotification[],
  filter: "ALL" | "UNREAD"
): { visible: MobileNotification[]; unreadCount: number } {
  const visible: MobileNotification[] = []
  let unreadCount = 0
  for (const notification of notifications) {
    if (!notification.read) unreadCount += 1
    if (filter === "ALL" || !notification.read) visible.push(notification)
  }
  return { visible, unreadCount }
}

export function NotificationsInboxScreen({
  initialNotifications = [],
  onMarkAllRead,
}: NotificationsInboxScreenProps) {
  const [notifications, setNotifications] = useState<MobileNotification[]>(initialNotifications)
  const [filter, setFilter] = useState<"ALL" | "UNREAD">("ALL")

  const handleToggleRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, read: !item.read } : item))
    )
  }

  const handleMarkAll = () => {
    setNotifications((prev) => prev.map((item) => ({ ...item, read: true })))
    if (onMarkAllRead) {
      onMarkAllRead()
    }
  }

  const { visible: filteredNotifications, unreadCount } = useMemo(
    () => summarizeNotifications(notifications, filter),
    [notifications, filter]
  )

  return (
    <View style={styles.container} testID="notifications-inbox-screen">
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>
          {unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
        </Text>
        {unreadCount > 0 && (
          <TouchableOpacity
            style={styles.markAllBtn}
            onPress={handleMarkAll}
            testID="mark-all-read-btn"
          >
            <Text style={styles.markAllBtnText}>Mark all read</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.filterRow}>
        <TouchableOpacity
          style={[styles.filterChip, filter === "ALL" && styles.filterChipActive]}
          accessibilityLabel="Show all notifications"
          onPress={() => setFilter("ALL")}
          testID="filter-all-btn"
        >
          <Text style={[styles.filterChipText, filter === "ALL" && styles.filterChipTextActive]}>
            All
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.filterChip, filter === "UNREAD" && styles.filterChipActive]}
          accessibilityLabel="Show unread notifications"
          onPress={() => setFilter("UNREAD")}
          testID="filter-unread-btn"
        >
          <Text style={[styles.filterChipText, filter === "UNREAD" && styles.filterChipTextActive]}>
            Unread
          </Text>
        </TouchableOpacity>
      </View>

      {filteredNotifications.length === 0 ? (
        <View style={styles.emptyContainer} testID="empty-inbox-state">
          <Text style={styles.emptyText}>No notifications in this view.</Text>
        </View>
      ) : (
        <FlatList
          data={filteredNotifications}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.notifItem, item.read ? styles.notifRead : styles.notifUnread]}
              onPress={() => handleToggleRead(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`${item.read ? "" : "Unread. "}${item.title}. ${item.body}. ${item.createdAt}`}
              accessibilityHint={item.read ? "Mark as unread" : "Mark as read"}
              accessibilityState={{ selected: !item.read }}
              testID={`mobile-notif-item-${item.id}`}
            >
              <View style={styles.notifHeader}>
                <Text style={[styles.notifTitle, item.read ? styles.titleRead : styles.titleUnread]}>
                  {item.title}
                </Text>
                <View
                  style={[styles.statusDot, item.read ? styles.dotRead : styles.dotUnread]}
                  accessible={false}
                  importantForAccessibility="no"
                />
              </View>
              <Text style={styles.notifBody}>{item.body}</Text>
              <Text style={styles.notifTime}>{item.createdAt}</Text>
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f172a",
    padding: 16,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#ffffff",
  },
  markAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    minHeight: 44,
    justifyContent: "center",
    backgroundColor: "#3b82f6",
    borderRadius: 12,
  },
  markAllBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "600",
  },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 16,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: "#1e293b",
  },
  filterChipActive: {
    backgroundColor: "#6366f1",
  },
  filterChipText: {
    color: "#94a3b8",
    fontSize: 13,
  },
  filterChipTextActive: {
    color: "#ffffff",
    fontWeight: "600",
  },
  emptyContainer: {
    paddingVertical: 40,
    alignItems: "center",
  },
  emptyText: {
    color: "#64748b",
    fontSize: 14,
  },
  notifItem: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  notifUnread: {
    backgroundColor: "#1e293b",
    borderLeftWidth: 4,
    borderLeftColor: "#6366f1",
  },
  notifRead: {
    backgroundColor: "#0f172a",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  notifHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  notifTitle: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
  },
  // Unread is also conveyed by weight, not only by colour.
  titleUnread: {
    fontWeight: "800",
  },
  titleRead: {
    fontWeight: "400",
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotUnread: {
    backgroundColor: "#6366f1",
  },
  dotRead: {
    backgroundColor: "transparent",
  },
  notifBody: {
    color: "#cbd5e1",
    fontSize: 13,
    marginTop: 4,
  },
  notifTime: {
    color: "#64748b",
    fontSize: 11,
    marginTop: 6,
  },
})
