import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  values: new Map<string, any>(),
  resolvers: new Map<string, (req: any) => Promise<any>>(),
  request: vi.fn(),
  refusePanel: false,
  incidentType: "",
  created: 0,
}));
vi.mock("@forge/resolver", () => ({
  default: class {
    define(name: string, fn: (req: any) => Promise<any>) {
      mock.resolvers.set(name, fn);
    }
    getDefinitions() {}
  },
}));
vi.mock("@forge/teamwork-graph", () => ({ graph: {} }));
vi.mock("@forge/kvs", () => ({
  Filter: class {
    and() {
      return this;
    }
  },
  FilterConditions: { notExists: () => ({}), equalTo: () => ({}) },
  WhereConditions: { beginsWith: (prefix: string) => prefix },
  kvs: {
    get: async (key: string) => mock.values.get(key),
    set: async (key: string, value: unknown) => {
      mock.values.set(key, value);
    },
    entity: () => ({ get: async (key: string) => mock.values.get(key) }),
    transact: () => {
      const t = {
        set: (key: string, value: unknown) => {
          mock.values.set(key, value);
          return t;
        },
        execute: async () => undefined,
      };
      return t;
    },
    query: () => {
      let prefix = "";
      const q = {
        where: (_: string, p: string) => {
          prefix = p;
          return q;
        },
        limit: () => q,
        getMany: async () => ({
          results: [...mock.values]
            .filter(([key]) => key.startsWith(prefix))
            .map(([key, value]) => ({ key, value })),
        }),
      };
      return q;
    },
  },
}));
vi.mock("@forge/api", async () => ({
  default: {
    asUser: () => ({
      requestJira: (path: { value: string }, init?: unknown) =>
        mock.request(path.value, init),
    }),
  },
  getAppContext: () => ({
    appAri: { appId: "app-1" },
    environmentAri: { environmentId: "env-1" },
  }),
  // Forge's own route, which refuses a parameter that could change the path.
  route: (await vi.importActual<typeof import("@forge/api")>("@forge/api"))
    .route,
}));
import { incidentEvidence, incidentRecurrence } from "../src/index";

const ok = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
});
const call = (name: string, payload: unknown) =>
  mock.resolvers.get(name)!({ payload, context: { accountId: "admin-1" } });
const sent = (method: string) =>
  mock.request.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([path, init]) => ({ path, body: JSON.parse(init.body) }));

beforeEach(() => {
  mock.values.clear();
  mock.created = 0;
  mock.refusePanel = false;
  mock.incidentType = "[System] Incident";
  mock.request.mockReset();
  mock.request.mockImplementation(async (path: string, init?: any) => {
    if (init?.method === "PUT") {
      if (mock.refusePanel) throw new Error("refused");
      return ok({});
    }
    if (path.startsWith("/rest/api/3/mypermissions"))
      return ok({
        permissions: {
          ADMINISTER: { havePermission: true },
          EDIT_ISSUES: { havePermission: true },
        },
      });
    if (path === "/rest/api/3/project/OPS")
      return ok({
        issueTypes: [
          { id: "3", name: "Task", subtask: false },
          { id: "8", name: "[System] Post-incident review", subtask: false },
          { id: "7", name: mock.incidentType, subtask: false },
        ],
      });
    if (path === "/rest/api/3/serverInfo")
      return ok({ baseUrl: "https://site.atlassian.net" });
    if (path.startsWith("/rest/servicedeskapi/servicedesk?"))
      return ok({ values: [{ id: "1", projectKey: "OPS" }] });
    if (path.startsWith("/rest/servicedeskapi/servicedesk/1/requesttype"))
      return ok({
        values: [
          { id: "20", issueTypeId: "8" },
          { id: "21", issueTypeId: "7" },
        ],
      });
    if (path === "/rest/servicedeskapi/request")
      return ok({ issueKey: `OPS-${++mock.created}` });
    if (path === "/rest/api/3/issue" && init?.method === "POST")
      return ok({ key: `OPS-${++mock.created}` });
    return ok({
      fields: { project: { id: "1" }, issuetype: { id: "7" }, summary: "" },
    });
  });
});

it.each(["Incident", "[System] Incident"])(
  "raises the demo as JSM requests when the template calls its type %s",
  async (name) => {
    mock.incidentType = name;
    await call("loadDemo", { project: "OPS" });
    const requests = sent("POST");
    expect(requests).toHaveLength(5);
    for (const { path, body } of requests) {
      expect(path).toBe("/rest/servicedeskapi/request");
      expect(body).toMatchObject({ serviceDeskId: "1", requestTypeId: "21" });
    }
  },
);
it("opens the panel on each demo incident and on the collective record", async () => {
  const { keys } = await call("loadDemo", { project: "OPS" });
  expect(keys).toEqual(["OPS-1", "OPS-2", "OPS-3", "OPS-4", "OPS-5"]);
  await call("createCollective", { key: "OPS-4" });
  expect(sent("PUT")).toEqual(
    [...keys, "OPS-6"].map((key: string) => ({
      path: `/rest/api/3/issue/${key}`,
      body: {
        fields: {},
        properties: [
          {
            key: "ari:cloud:ecosystem::extension/app-1/env-1/static/four-hours-incident",
            value: [
              {
                added: expect.any(Number),
                id: expect.stringMatching(/^[0-9a-f]{8}$/),
                collapsed: false,
              },
            ],
          },
        ],
      },
    })),
  );
});
it("loads the same incidents when Jira refuses the panel property", async () => {
  mock.refusePanel = true;
  expect((await call("loadDemo", { project: "OPS" })).keys).toHaveLength(5);
});
it("answers Rovo and MCP, which name the caller as the principal", async () => {
  await call("loadDemo", { project: "OPS" });
  const rovo = { principal: { accountId: "admin-1" } };
  expect(await incidentEvidence({ issueKey: "OPS-1" }, rovo)).toMatchObject({
    assessment: { verdict: "MAJOR" },
  });
  expect(await incidentRecurrence({ issueKey: "OPS-4" }, rovo)).toMatchObject({
    incidentIds: ["OPS-4", "OPS-5"],
    assessment: { verdict: "MAJOR" },
  });
});
it("tells the agent why an incident could not be read", async () => {
  expect(
    await incidentEvidence(
      { issueKey: "OPS-9" },
      { principal: { accountId: "admin-1" } },
    ),
  ).toEqual({ error: "Set up this incident in Four Hours first" });
});
