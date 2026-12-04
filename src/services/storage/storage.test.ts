import { describe, expect, it } from "vitest";

import { readStart } from "./index";

function streamed(...chunks: number[][]) {
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled < chunks.length) controller.enqueue(new Uint8Array(chunks[pulled++]));
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return { response: new Response(body), pulled: () => pulled, cancelled: () => cancelled };
}

describe("readStart", () => {
  it("reads only the first bytes, across chunks, and stops the download", async () => {
    const s = streamed([1, 2, 3], [4, 5, 6], [7, 8, 9], [10]);
    expect([...(await readStart(s.response, 5))]).toEqual([1, 2, 3, 4, 5]);
    expect(s.pulled()).toBeLessThan(4);
    expect(s.cancelled()).toBe(true);
  });

  it("returns what there is of a short object", async () => {
    expect([...(await readStart(streamed([1, 2]).response, 32))]).toEqual([1, 2]);
    expect([...(await readStart(new Response(null), 32))]).toEqual([]);
  });
});
