import { __resetFormatterCache, followerLabel, formatCount } from "../src/utils/formatCount"

describe("formatCount", () => {
  it.each([
    [0, "0"],
    [1, "1"],
    [999, "999"],
    [1000, "1K"],
    [12345, "12.3K"],
    [1_000_000, "1M"],
    [-5, "0"],
    [Number.NaN, "0"],
  ])("%d -> %s", (value, expected) => {
    expect(formatCount(value)).toBe(expected)
  })

  it("matches without Intl compact support", () => {
    const original = Intl.NumberFormat
    // An engine that ignores `notation` prints grouped digits.
    Intl.NumberFormat = function () {
      return { format: (n: number) => n.toLocaleString("en-US") }
    } as unknown as typeof Intl.NumberFormat
    __resetFormatterCache()
    try {
      expect(formatCount(1000)).toBe("1K")
      expect(formatCount(12345)).toBe("12.3K")
      expect(formatCount(999_999)).toBe("1M")
      expect(formatCount(1_000_000)).toBe("1M")
    } finally {
      Intl.NumberFormat = original
      __resetFormatterCache()
    }
  })

  it("uses the singular for exactly one follower", () => {
    expect(followerLabel(1)).toBe("1 follower")
    expect(followerLabel(0)).toBe("0 followers")
    expect(followerLabel(12345)).toBe("12.3K followers")
  })
})
