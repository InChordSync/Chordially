import { render, screen } from "@testing-library/react-native"
import { CompactCreatorCard } from "../src/components/CompactCreatorCard"
import { NotificationsInboxScreen } from "../src/screens/NotificationsInboxScreen"
import { SavedCreatorsScreen } from "../src/screens/SavedCreatorsScreen"
import { meetsTouchTarget } from "../src/utils/touchTarget"

describe("meetsTouchTarget", () => {
  it("counts minHeight, height and hitSlop", () => {
    expect(meetsTouchTarget({ minHeight: 44 })).toBe(true)
    expect(meetsTouchTarget({ height: 30 })).toBe(false)
    expect(meetsTouchTarget({ height: 30 }, { top: 7, bottom: 7 })).toBe(true)
    expect(meetsTouchTarget(undefined)).toBe(false)
  })
})

describe("touch targets", () => {
  it("follow button is at least 44pt tall", () => {
    render(<CompactCreatorCard id="c1" displayName="Luna" slug="luna" followerCount={1} />)
    expect(meetsTouchTarget(screen.getByTestId("follow-toggle-btn-c1").props.style)).toBe(true)
  })

  it("Remove is at least 44pt tall", () => {
    render(<SavedCreatorsScreen initialSavedCreators={[{ id: "s1", displayName: "Sam", slug: "sam", followerCount: 2 }]} />)
    expect(meetsTouchTarget(screen.getByTestId("remove-saved-btn-s1").props.style)).toBe(true)
  })

  it("Mark all read is at least 44pt tall", () => {
    render(
      <NotificationsInboxScreen
        initialNotifications={[{ id: "n1", title: "t", body: "b", read: false, createdAt: "now" }]}
      />
    )
    expect(meetsTouchTarget(screen.getByTestId("mark-all-read-btn").props.style)).toBe(true)
  })
})

describe("CompactCreatorCard text", () => {
  it("formats followers and keeps emoji initials whole", () => {
    render(<CompactCreatorCard id="c2" displayName="🎸 Riff" slug="riff" followerCount={12345} />)
    expect(screen.getByText("12.3K followers")).toBeTruthy()
    expect(screen.getByText("🎸")).toBeTruthy()
  })

  it("uses the singular for one follower", () => {
    render(<CompactCreatorCard id="c3" displayName="Solo" slug="solo" followerCount={1} />)
    expect(screen.getByText("1 follower")).toBeTruthy()
  })
})
