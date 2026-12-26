// Loaded into a test's own API (node --import): what doesn't fit a route's schema is passed on instead of refused, so a request gets as far as the
// question of who's asking, whatever it carries. Never loaded by the app.
import { ZodPipe } from "../dist/common/zod.pipe.js";

const transform = ZodPipe.prototype.transform;
ZodPipe.prototype.transform = function (value) {
  try {
    return transform.call(this, value);
  } catch {
    return value ?? {};
  }
};
