import { afterEach, describe, expect, it } from "vitest";
import { shortcutKey } from "./shortcuts";

function keydown(key: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  let result: string | null | undefined;
  target.addEventListener("keydown", (e) => (result = shortcutKey(e as KeyboardEvent)), { once: true });
  target.dispatchEvent(event);
  return result;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("shortcutKey", () => {
  it("normalises single keys", () => {
    expect(keydown("J")).toBe("j");
    expect(keydown("?")).toBe("?");
    expect(keydown("Escape")).toBe("Escape");
  });

  it("ignores modified keys so browser shortcuts keep working", () => {
    expect(keydown("f", document.body, { ctrlKey: true })).toBeNull();
    expect(keydown("f", document.body, { metaKey: true })).toBeNull();
    expect(keydown("d", document.body, { altKey: true })).toBeNull();
  });

  it("ignores keys typed into form fields", () => {
    document.body.innerHTML = '<input id="a" /><textarea id="b"></textarea><div id="c" contenteditable="true"><span id="d"></span></div>';
    expect(keydown("j", document.getElementById("a")!)).toBeNull();
    expect(keydown("j", document.getElementById("b")!)).toBeNull();
    expect(keydown("j", document.getElementById("d")!)).toBeNull();
  });
});
