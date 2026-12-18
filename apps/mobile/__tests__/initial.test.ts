import { getInitial } from "../src/utils/initial"

describe("getInitial", () => {
  it("handles plain, accented and CJK names", () => {
    expect(getInitial("luna")).toBe("L")
    expect(getInitial("ñandú")).toBe("Ñ")
    expect(getInitial("李雷")).toBe("李")
  })

  it("never splits an emoji", () => {
    expect(getInitial("🎸 Band")).toBe("🎸")
    expect(getInitial("👩‍🎤 Singer")).toBe("👩‍🎤")
    expect(getInitial("𠮷野家")).toBe("𠮷")
  })

  it("falls back to ? for empty names", () => {
    expect(getInitial("")).toBe("?")
    expect(getInitial("   ")).toBe("?")
    expect(getInitial(null)).toBe("?")
  })
})
