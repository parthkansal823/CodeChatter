import { UnprocessableEntityException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { refuseSecrets } from "./secret-scan.js";

// Made up, and built from parts so this file isn't one itself. What else is found: packages/contracts/src/secrets.test.ts.
const AWS_ID = ["AKIA", "Z7QK2M4XW9PLR3TB"].join("");

describe("refuseSecrets", () => {
  const files = [{ path: "a.ts", content: `"${AWS_ID}"` }];

  it("refuses with the findings, unless the sender goes ahead", () => {
    try {
      refuseSecrets(files, false, "commit");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      const body = (error as UnprocessableEntityException).getResponse() as { message: string; secrets: unknown[] };
      expect(body.message).toBe("This commit looks like it has a key or password in it. Take it out, or go ahead if it isn't a real secret.");
      expect(body.secrets).toHaveLength(1);
    }
    expect(refuseSecrets(files, true, "commit")).toHaveLength(1);
    expect(refuseSecrets([{ path: "a.ts", content: "hello" }], false, "commit")).toEqual([]);
  });
});
