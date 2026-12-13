import type { RequestContext } from "./access";

/** What Rovo and MCP pass to an action function: the caller is the principal. */
export type ActionContext = RequestContext & {
  principal?: { accountId?: string };
};

/**
 * Runs an action for Rovo or MCP. The caller comes from the invocation, never from the inputs, and an error
 * returns as text the agent can relay instead of a failed invocation.
 */
export const action =
  <P, R>(fn: (payload: P, context: RequestContext) => Promise<R>) =>
  async (payload: P, context: ActionContext) => {
    try {
      return await fn(payload, {
        ...context,
        accountId: context.principal?.accountId ?? context.accountId,
      });
    } catch (error) {
      return { error: (error as Error).message };
    }
  };
