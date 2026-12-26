// Every route the API has, read from the built controllers themselves (dist), so a test that goes through them can't miss a new one.
import "reflect-metadata";

import { RequestMethod } from "@nestjs/common";

const METHODS = { [RequestMethod.GET]: "GET", [RequestMethod.POST]: "POST", [RequestMethod.PUT]: "PUT", [RequestMethod.DELETE]: "DELETE", [RequestMethod.PATCH]: "PATCH", [RequestMethod.HEAD]: "HEAD", [RequestMethod.ALL]: "ALL" };
const list = (value) => (Array.isArray(value) ? value : [value]);
const join = (...parts) => `/api/${parts.join("/")}`.replace(/\/{2,}/g, "/").replace(/(?<=.)\/$/, "");

/** [{ method, path, isPublic, handler }], the path with its :parameters, as Nest mounts it. */
export async function apiRoutes() {
  const { AppModule } = await import("../dist/app.module.js");
  const { IS_PUBLIC } = await import("../dist/auth/public.decorator.js");
  const controllers = new Set();
  const seen = new Set();
  const visit = async (imported) => {
    const module = await imported; // a module may be imported when it is needed
    const target = module?.module ?? module?.forwardRef?.() ?? module;
    if (typeof target !== "function" || seen.has(target)) return;
    seen.add(target);
    for (const controller of [...(Reflect.getMetadata("controllers", target) ?? []), ...(module.controllers ?? [])]) controllers.add(controller);
    for (const next of [...(Reflect.getMetadata("imports", target) ?? []), ...(module.imports ?? [])]) await visit(next);
  };
  await visit(AppModule);
  const routes = [];
  for (const controller of controllers)
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === "constructor" || typeof handler !== "function") continue;
      const method = Reflect.getMetadata("method", handler);
      if (method === undefined) continue;
      for (const base of list(Reflect.getMetadata("path", controller) ?? ""))
        for (const path of list(Reflect.getMetadata("path", handler) ?? ""))
          routes.push({ method: METHODS[method] ?? String(method), path: join(base, path), isPublic: Boolean(Reflect.getMetadata(IS_PUBLIC, handler) ?? Reflect.getMetadata(IS_PUBLIC, controller)), handler: `${controller.name}.${name}` });
    }
  return routes;
}
