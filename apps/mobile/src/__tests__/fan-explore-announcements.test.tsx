import React from "react"
import { AccessibilityInfo, FlatList } from "react-native"
import { act, render, screen } from "@testing-library/react-native"
import { FanExploreScreen } from "../screens/FanExploreScreen"

const creator = (id: string) => ({ id, displayName: `Creator ${id}`, slug: id, followerCount: 1 })

describe("FanExploreScreen announcements", () => {
  let announce: jest.SpyInstance

  beforeEach(() => {
    jest.useFakeTimers()
    announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {})
  })

  afterEach(() => {
    announce.mockRestore()
    jest.useRealTimers()
  })

  it("announces a finished refresh", async () => {
    render(<FanExploreScreen initialCreators={[creator("a")]} onRefresh={async () => [creator("a"), creator("b")]} />)
    const list = screen.UNSAFE_getByType(FlatList)
    await act(async () => {
      await list.props.refreshControl.props.onRefresh()
    })
    expect(announce).toHaveBeenCalledWith("List refreshed")
  })

  it("announces how many creators a load-more added", async () => {
    render(<FanExploreScreen initialCreators={[creator("a")]} onFetchMore={async () => [creator("b"), creator("c")]} />)
    const list = screen.UNSAFE_getByType(FlatList)
    await act(async () => {
      await list.props.onEndReached()
    })
    expect(announce).toHaveBeenCalledWith("Loaded 2 more creators")
  })

  it("uses the singular for one creator", async () => {
    render(<FanExploreScreen initialCreators={[creator("a")]} onFetchMore={async () => [creator("b")]} />)
    await act(async () => {
      await screen.UNSAFE_getByType(FlatList).props.onEndReached()
    })
    expect(announce).toHaveBeenCalledWith("Loaded 1 more creator")
  })

  it("does not announce when nothing more loaded", async () => {
    render(<FanExploreScreen initialCreators={[creator("a")]} onFetchMore={async () => []} />)
    await act(async () => {
      await screen.UNSAFE_getByType(FlatList).props.onEndReached()
    })
    expect(announce).not.toHaveBeenCalled()
  })
})
