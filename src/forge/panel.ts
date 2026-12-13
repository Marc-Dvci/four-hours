import api, { getAppContext, route } from "@forge/api";

/**
 * Shows Four Hours on a work item the app created. Jira hides an app's panel until somebody opens it on the work item,
 * and then writes this property; writing it as the user has the same effect. Pinning the panel to the project through
 * Jira's API would need the manage:jira-project scope, which this app does not ask for. If Jira refuses, the apps
 * button still opens the panel.
 */
export async function openPanel(key: string): Promise<void> {
  try {
    const { appAri, environmentAri } = getAppContext();
    // The property key holds slashes, which Forge refuses in a path, so it goes in the body of an edit.
    await api.asUser().requestJira(route`/rest/api/3/issue/${key}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: {},
        properties: [
          {
            key: `ari:cloud:ecosystem::extension/${appAri.appId}/${environmentAri.environmentId}/static/four-hours-incident`,
            value: [
              {
                added: Date.now(),
                id: crypto.randomUUID().slice(0, 8),
                collapsed: false,
              },
            ],
          },
        ],
      }),
    });
  } catch {
    // The incident is complete without its panel open.
  }
}
