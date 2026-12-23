import { describe, expect, it, vi } from "vitest";

import { msg91Sms } from "./msg91";
import { MessagingProviderError } from "./types";

const message = {
  to: "+919876543210",
  templateId: "65f1c0ffee0123456789abcd",
  variables: { customer_name: "Asha", time: "10:30 AM" },
  text: "Hi Asha, see you at 10:30 AM.",
};

function provider(response: Response | Error) {
  const fetchMock = vi.fn<typeof fetch>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  return { sms: msg91Sms({ authKey: "msg91-auth-key", fetch: fetchMock }), fetchMock };
}

async function failure(promise: Promise<unknown>): Promise<MessagingProviderError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(MessagingProviderError);
  return err as MessagingProviderError;
}

describe("msg91Sms", () => {
  it("sends the template to the number, without its +, with the variables by name", async () => {
    const { sms, fetchMock } = provider(
      Response.json({ type: "success", message: "3763646c3058373530393831" }),
    );

    await expect(sms.send(message)).resolves.toEqual({ id: "3763646c3058373530393831" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://control.msg91.com/api/v5/flow");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("authkey")).toBe("msg91-auth-key");
    expect(JSON.parse(String(init?.body))).toEqual({
      template_id: "65f1c0ffee0123456789abcd",
      short_url: "0",
      recipients: [{ mobiles: "919876543210", customer_name: "Asha", time: "10:30 AM" }],
    });
  });

  it("never lets a variable replace the number", async () => {
    const { sms, fetchMock } = provider(Response.json({ type: "success", message: "r1" }));
    await sms.send({ ...message, variables: { mobiles: "910000000000" } });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).recipients).toEqual([
      { mobiles: "919876543210" },
    ]);
  });

  it("counts only type success as sent, though MSG91 may answer 200", async () => {
    const { sms } = provider(Response.json({ type: "error", message: "Invalid template id" }));
    const err = await failure(sms.send(message));
    expect(err).toMatchObject({ provider: "msg91", status: 200, message: "Invalid template id" });
    expect(err.permanent).toBe(false);
  });

  it("gives up on a refused request, and retries what may pass later", async () => {
    const refused = await failure(
      provider(Response.json({ type: "error", message: "Bad number" }, { status: 400 })).sms.send(
        message,
      ),
    );
    expect(refused).toMatchObject({ status: 400, message: "Bad number", permanent: true });

    for (const status of [401, 429, 500, 503]) {
      const err = await failure(provider(new Response("", { status })).sms.send(message));
      expect(err).toMatchObject({ status, permanent: false });
    }
  });

  it("retries when MSG91 can't be reached", async () => {
    const err = await failure(provider(new TypeError("fetch failed")).sms.send(message));
    expect(err).toMatchObject({ status: 0, code: "NETWORK_ERROR", permanent: false });
  });
});
