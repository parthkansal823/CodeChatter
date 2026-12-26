import { describe, expect, it } from "vitest";

import { DeleteAccountInput, planDeletion, type DeletionFacts } from "./account-data.js";

const org = (id: string, over: Partial<DeletionFacts["organisations"][number]> = {}) => ({ id, name: id, personal: false, owner: false, others: [], ...over });
const room = (id: string, organisationId: string, over: Partial<DeletionFacts["rooms"][number]> = {}) => ({ id, name: id, organisationId, interview: false, role: "owner", others: [], ...over });
const facts = (over: Partial<DeletionFacts> = {}): DeletionFacts => ({ userId: "me", instanceAdmin: false, organisations: [org("mine", { personal: true, owner: true })], rooms: [], ...over });
const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id);

describe("planDeletion", () => {
  it("takes the rooms nobody else is in", () => {
    const plan = planDeletion(facts({ rooms: [room("A", "mine"), room("B", "team")] }));
    expect(ids(plan.rooms)).toEqual(["A", "B"]);
    expect(plan.blockers).toEqual([]);
  });

  it("stops at a room or an organisation that would be left with no owner", () => {
    const plan = planDeletion(facts({
      organisations: [org("mine", { personal: true, owner: true }), org("team", { owner: true, others: [{ owner: false }] })],
      rooms: [room("A", "team", { others: [{ userId: "you", owner: false }] })],
    }));
    expect(plan.blockers.map(({ kind, id }) => `${kind}:${id}`)).toEqual(["organisation:team", "room:A"]);
    expect(plan.rooms).toEqual([]);
  });

  it("gives a room in their own workspace to its other owner, even one they've left", () => {
    const others = [{ userId: "viewer", owner: false }, { userId: "you", owner: true }];
    const plan = planDeletion(facts({ rooms: [room("A", "mine", { others }), room("B", "mine", { role: null, others }), room("C", "team", { others })] }));
    expect(plan.moves).toEqual([{ id: "A", name: "A", to: "you" }, { id: "B", name: "B", to: "you" }]);
    expect(plan.rooms).toEqual([]);
  });

  it("leaves other people's rooms and organisations alone", () => {
    const plan = planDeletion(facts({
      organisations: [org("team", { others: [{ owner: true }] })],
      rooms: [room("A", "team", { role: "editor", others: [{ userId: "you", owner: true }] }), room("B", "team", { role: null })],
    }));
    expect(plan).toEqual({ blockers: [], rooms: [], organisations: [], moves: [] });
  });

  it("takes an organisation with nobody else in it, and keeps a company's interviews", () => {
    const plan = planDeletion(facts({
      organisations: [org("solo", { owner: true }), org("team", { others: [{ owner: true }] })],
      rooms: [room("A", "solo", { role: null }), room("B", "solo", { interview: true, role: "interviewer" }), room("C", "team", { interview: true, role: "interviewer" })],
    }));
    expect(ids(plan.organisations)).toEqual(["solo"]);
    expect(ids(plan.rooms)).toEqual(["A", "B"]);
  });

  it("won't delete an instance admin", () => {
    expect(planDeletion(facts({ instanceAdmin: true })).blockers[0]?.kind).toBe("admin");
  });
});

it("needs the email typed", () => {
  expect(DeleteAccountInput.safeParse({}).success).toBe(false);
  expect(DeleteAccountInput.parse({ email: " a@b.co " })).toEqual({ email: "a@b.co" });
});
