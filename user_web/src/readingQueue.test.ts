import { afterEach, describe, expect, it } from "vitest";
import { queuePosition, readReadingQueue, setReadingQueue } from "./readingQueue";
import type { Digest } from "./types";

const item = (filename: string) => ({ filename, title: filename.toUpperCase(), cn_title: "" }) as Digest;

afterEach(() => sessionStorage.clear());

describe("reading queue", () => {
  it("stores the list order and finds neighbours", () => {
    setReadingQueue("/messages?q=x", [item("a"), item("b"), item("c")]);
    const queue = readReadingQueue();
    expect(queue?.origin).toBe("/messages?q=x");

    const middle = queuePosition(queue, "b");
    expect(middle).toMatchObject({ index: 1, total: 3, origin: "/messages?q=x" });
    expect(middle.prev?.filename).toBe("a");
    expect(middle.next?.filename).toBe("c");

    expect(queuePosition(queue, "a").prev).toBeNull();
    expect(queuePosition(queue, "c").next).toBeNull();
  });

  it("reports no position for articles outside the queue but keeps the origin", () => {
    setReadingQueue("/recommendation", [item("a")]);
    expect(queuePosition(readReadingQueue(), "zzz")).toEqual({
      index: -1,
      total: 0,
      prev: null,
      next: null,
      origin: "/recommendation",
    });
    expect(queuePosition(null, "a")).toMatchObject({ index: -1, total: 0, origin: "" });
  });

  it("ignores corrupt storage", () => {
    sessionStorage.setItem("scitoday:reading-queue", "{not json");
    expect(readReadingQueue()).toBeNull();
  });
});
