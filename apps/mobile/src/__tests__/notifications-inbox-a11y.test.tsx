import React from "react"
import { fireEvent, render, screen } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import {
  NotificationsInboxScreen,
  summarizeNotifications,
  type MobileNotification,
} from "../screens/NotificationsInboxScreen"

const make = (id: string, read: boolean): MobileNotification => ({
  id,
  title: `Title ${id}`,
  body: `Body ${id}`,
  read,
  createdAt: "1m ago",
})

describe("summarizeNotifications", () => {
  it("counts unread and filters in one pass", () => {
    const list = [make("a", false), make("b", true), make("c", false)]
    expect(summarizeNotifications(list, "ALL")).toEqual({ visible: list, unreadCount: 2 })
    expect(summarizeNotifications(list, "UNREAD").visible.map((n) => n.id)).toEqual(["a", "c"])
  })

  it("handles a long inbox", () => {
    const list = Array.from({ length: 20000 }, (_, i) => make(String(i), i % 4 !== 0))
    expect(summarizeNotifications(list, "UNREAD")).toMatchObject({ unreadCount: 5000 })
  })
})

describe("NotificationsInboxScreen header", () => {
  it.each([
    [0, "Notifications"],
    [1, "Notifications (1 unread)"],
    [3, "Notifications (3 unread)"],
  ])("%d unread -> %s", (count, expected) => {
    const list = Array.from({ length: 3 }, (_, i) => make(String(i), i >= count))
    render(<NotificationsInboxScreen initialNotifications={list} />)
    expect(screen.getByText(expected)).toBeTruthy()
  })

  it("does not repeat the count in the Unread chip", () => {
    render(<NotificationsInboxScreen initialNotifications={[make("a", false)]} />)
    expect(screen.getByText("Unread")).toBeTruthy()
    expect(screen.queryByText("Unread (1)")).toBeNull()
  })
})

describe("NotificationsInboxScreen read state without colour", () => {
  it("prefixes unread rows in the label and sets accessibility state", () => {
    render(<NotificationsInboxScreen initialNotifications={[make("u", false), make("r", true)]} />)
    const unread = screen.getByTestId("mobile-notif-item-u")
    const read = screen.getByTestId("mobile-notif-item-r")
    expect(unread.props.accessibilityLabel).toBe("Unread. Title u. Body u. 1m ago")
    expect(read.props.accessibilityLabel).toBe("Title r. Body r. 1m ago")
    expect(unread.props.accessibilityState).toMatchObject({ selected: true })
    expect(read.props.accessibilityState).toMatchObject({ selected: false })
  })

  it("makes unread titles bolder than read ones", () => {
    render(<NotificationsInboxScreen initialNotifications={[make("u", false), make("r", true)]} />)
    const weight = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).fontWeight
    expect(weight("Title u")).toBe("800")
    expect(weight("Title r")).toBe("400")
  })

  it("updates the label when a row is marked read", () => {
    render(<NotificationsInboxScreen initialNotifications={[make("u", false)]} />)
    fireEvent.press(screen.getByTestId("mobile-notif-item-u"))
    expect(screen.getByTestId("mobile-notif-item-u").props.accessibilityLabel).toBe("Title u. Body u. 1m ago")
  })
})
