/**
 * A security event in OCSF (https://schema.ocsf.io, 1.10.0), the shape Splunk, Amazon Security Lake, Datadog and others read without being
 * taught it. Every kind of event is a Detection Finding: what differs is in its title, its action (`metadata.event_code`) and its evidence.
 */
import { securityWords, type SecurityLevel } from "@codechatter/contracts";

type Named = { id: string; name: string };

/** One event of the Security page, with the names of whom and what it's about. */
export type SecurityFact = {
  id: string;
  action: string;
  at: Date;
  level: SecurityLevel;
  org: Named;
  /** Who did it, and whom it's about when that's somebody else. */
  actor: Named | null;
  about: Named | null;
  target: { type: string; id: string; name?: string } | null;
  data: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
};

/** What became of it on the Security page. */
export type Looked = { id: string; at: Date; by: Named | null; note: string | null; open: boolean };

const OCSF = "1.10.0";
const SEVERITY = { high: [4, "High"], medium: [3, "Medium"], low: [2, "Low"] } as const;
const ACTIVITY = { new: [1, "Create"], open: [2, "Update"], closed: [3, "Close"] } as const;
const person = (one: Named) => ({ uid: one.id, name: one.name });

function finding(activity: keyof typeof ACTIVITY, severity: readonly [number, string], at: Date, uid: string, org: Named, action: string, rest: Record<string, unknown> & { finding_info: Record<string, unknown> }) {
  const [activity_id, activity_name] = ACTIVITY[activity];
  return {
    category_uid: 2, category_name: "Findings", class_uid: 2004, class_name: "Detection Finding",
    activity_id, activity_name, type_uid: 200400 + activity_id, type_name: `Detection Finding: ${activity_name}`,
    severity_id: severity[0], severity: severity[1],
    status_id: activity === "closed" ? 4 : 1, status: activity === "closed" ? "Resolved" : "New",
    time: at.getTime(),
    metadata: { version: OCSF, uid, event_code: action, tenant_uid: org.id, log_name: "security", product: { name: "CodeChatter", vendor_name: "CodeChatter" } },
    ...rest,
  };
}

/** `link` is the Security page, for whoever is looking into it. */
export function ocsfFinding(fact: SecurityFact, link: string, looked?: Looked): Record<string, unknown> {
  const { title, next } = securityWords(fact.action, fact.data);
  const { actor, about, target } = fact;
  const who = actor ?? about;
  const evidence = {
    ...(actor && { actor: { user: person(actor) } }),
    ...(about && { user: person(about) }),
    ...(fact.ip && { src_endpoint: { ip: fact.ip.replace(/^::ffff:(?=\d+\.)/, "") } }),
    ...(fact.userAgent && { http_request: { user_agent: fact.userAgent } }),
    data: { action: fact.action, ...fact.data },
  };
  return finding(looked ? (looked.open ? "open" : "closed") : "new", SEVERITY[fact.level], looked?.at ?? fact.at, looked ? `${looked.id}:${fact.id}` : fact.id, fact.org, fact.action, {
    message: who ? `${title}: ${who.name}` : title,
    is_alert: fact.level !== "low",
    finding_info: {
      uid: fact.id, title, types: [fact.action], created_time: fact.at.getTime(), src_url: link,
      ...(looked && { modified_time: looked.at.getTime() }),
    },
    remediation: { desc: next },
    evidences: [evidence],
    resources: [
      ...(target && target.type !== "user" && target.id !== fact.org.id ? [{ uid: target.id, type: target.type, ...(target.name && { name: target.name }) }] : []),
      { uid: fact.org.id, type: "organization", name: fact.org.name },
    ],
    ...(looked && { notes: [{ comment: looked.note ?? (looked.open ? "Put back on the list" : "Looked at"), created_time: looked.at.getTime(), ...(looked.by && { owner: person(looked.by) }) }] }),
  });
}

/** Send a test: nothing happened, and it says so. */
export function ocsfPing(id: string, at: Date, org: Named, link: string): Record<string, unknown> {
  return finding("new", [1, "Informational"], at, id, org, "ping", {
    message: "A test from CodeChatter. Nothing happened.",
    is_alert: false,
    finding_info: { uid: id, title: "A test from CodeChatter", types: ["ping"], created_time: at.getTime(), src_url: link },
    resources: [{ uid: org.id, type: "organization", name: org.name }],
  });
}
