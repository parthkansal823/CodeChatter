import { describe, expect, it } from "vitest";

import { resumeBase, ResumeRoom, rightMark } from "./resume-address.js";

const env = { APP_URL: "https://code.example/", SERVICE_SECRET: "a service secret of thirty-two characters" };
const roomIn = (address: string) => ResumeRoom.parse(address.split("/").at(-1));

describe("a waiting run's address", () => {
  it("carries the room's own mark", () => {
    const address = resumeBase(env, "ROOM22");
    expect(address).toMatch(/^https:\/\/code\.example\/api\/hooks\/automations\/resume\/ROOM22\.[\w-]{22}$/);
    expect(roomIn(address).room).toBe("ROOM22");
    expect(rightMark(env.SERVICE_SECRET, roomIn(address))).toBe(true);
  });

  it("isn't another room's, another server's, or one made up", () => {
    const mark = resumeBase(env, "ROOM22").split(".").at(-1)!;
    expect(rightMark(env.SERVICE_SECRET, roomIn(`/ROOM33.${mark}`))).toBe(false);
    expect(rightMark("another service secret, just as long as it", roomIn(`/ROOM22.${mark}`))).toBe(false);
    expect(rightMark(env.SERVICE_SECRET, roomIn("/ROOM22"))).toBe(false);
    for (const odd of ["ROOM22.", "ROOM22.short", `ROOM22.${mark}x`, `ROOM22.${mark}.${mark}`, "", "ROOM22!"]) expect(ResumeRoom.safeParse(odd).success, odd).toBe(false);
  });
});
