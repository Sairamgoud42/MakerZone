/**
 * Task 5.7: module activation through the real API and PostgREST.
 *
 *   Nisha owns "Halo" on Professional (appointments, CRM, reports, salon,
 *   clinic, …). Salon needs Appointments. Omar owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PATCH as patchModule } from "@/app/api/v1/modules/[key]/route";
import { GET as listModules } from "@/app/api/v1/modules/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

interface ModuleJson {
  key: string;
  state: string;
  neededBy: string[];
}

describe.skipIf(!INTEGRATION)("module activation", () => {
  let nisha: TestUser, omar: TestUser;
  let halo: string;

  const modules = async () => {
    const res = await call(listModules, "/api/v1/modules", { token: nisha.token, tenantId: halo });
    expect(res.status).toBe(200);
    return Object.fromEntries((res.json.data as ModuleJson[]).map((m) => [m.key, m]));
  };
  const toggle = (key: string, enabled: boolean, user: TestUser = nisha) =>
    call(patchModule, `/api/v1/modules/${key}`, {
      method: "PATCH",
      token: user.token,
      tenantId: halo,
      params: { key },
      body: { enabled },
    });

  beforeAll(async () => {
    [nisha, omar] = await Promise.all([createUser("nisha"), createUser("omar")]);
    const created = await userClient(nisha.token).rpc("provision_tenant", {
      p_slug: slug("halo"),
      p_legal_name: "Halo",
      p_display_name: "Halo",
      p_business_type: "salon",
      p_plan_key: "professional",
    });
    if (created.error) throw created.error;
    halo = created.data;
    await userClient(omar.token).rpc("provision_tenant", {
      p_slug: slug("omar"),
      p_legal_name: "Omar",
      p_display_name: "Omar",
      p_business_type: "fitness",
    });
  });

  it("lists the plan's modules, all on after provisioning", async () => {
    const all = await modules();
    expect(all.salon.state).toBe("on");
    expect(all.appointments).toMatchObject({ state: "on" });
    expect(all.appointments.neededBy).toContain("salon");
    expect(all.clinic_records.state).toBe("not_in_plan");
  });

  it("will not turn off a module that another active module needs", async () => {
    const res = await toggle("appointments", false);
    expect(res.status).toBe(409);
    expect((await modules()).appointments.state).toBe("on");
  });

  it("turns modules off in dependency order, and on again with what they need", async () => {
    for (const key of ["salon", "clinic", "appointments"]) {
      expect((await toggle(key, false)).status).toBe(200);
    }
    let all = await modules();
    expect([all.salon.state, all.appointments.state]).toEqual(["off", "off"]);

    const on = await toggle("salon", true);
    expect(on.status).toBe(200);
    expect(on.json).toMatchObject({ key: "salon", enabled: true, alsoOn: ["appointments"] });
    all = await modules();
    expect([all.salon.state, all.appointments.state]).toEqual(["on", "on"]);
  });

  it("refuses modules outside the plan and other businesses", async () => {
    expect((await toggle("clinic_records", true)).status).toBe(403);
    expect((await toggle("crm", false, omar)).status).toBe(403);
    expect((await modules()).crm.state).toBe("on");
  });
});
