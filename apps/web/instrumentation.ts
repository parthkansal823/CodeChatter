/** Errors while the web server makes a page, as one line of JSON each. Its `reference` is what the error page shows people. */
import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const thrown = error instanceof Error ? error : new Error(String(error));
  console.error(
    JSON.stringify({
      level: "error",
      time: new Date().toISOString(),
      msg: "page error",
      reference: "digest" in thrown ? thrown.digest : undefined,
      error: thrown.message,
      method: request.method,
      // The page's pattern: the address could hold an invitation's token.
      page: context.routePath,
      type: context.routeType,
    }),
  );
};
