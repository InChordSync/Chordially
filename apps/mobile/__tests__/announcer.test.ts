import { createAnnouncer } from "../src/utils/announcer"

describe("createAnnouncer", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("sends the first message at once and collapses a burst to the latest", () => {
    const send = jest.fn()
    let clock = 0
    const announcer = createAnnouncer(1000, send, () => clock)

    announcer.announce("one")
    clock = 200
    announcer.announce("two")
    announcer.announce("three")
    expect(send).toHaveBeenCalledTimes(1)

    clock = 1000
    jest.advanceTimersByTime(800)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith("three")
  })

  it("cancel drops a queued message", () => {
    const send = jest.fn()
    let clock = 0
    const announcer = createAnnouncer(1000, send, () => clock)
    announcer.announce("a")
    clock = 10
    announcer.announce("b")
    announcer.cancel()
    jest.advanceTimersByTime(2000)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
