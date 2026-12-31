/** One event of the server's log in words: who did it, whom or what it was about, and what else is worth knowing. */
import type { AdminLogItem } from "@codechatter/contracts";

type Named = { name: string; more: string | null };

const day = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null);
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const named = (person: { name: string; email: string }): Named => ({ name: person.name || person.email, more: person.name ? person.email : null });

/** `null` when it's the same person the event is about, so the page needn't say their name twice. */
export function whoDid({ actor, action, about, data }: AdminLogItem): Named | null {
  if (actor) return actor.id === about?.id ? null : named(actor);
  // Whoever has the server's own command line has no account to name (scripts/admin-role.ts).
  if (text(data?.operator)) return { name: "The server's console", more: text(data?.operator) };
  if (action === "account.locked") return { name: "Nobody knows", more: "Whoever tried didn't sign in" };
  return action.startsWith("account.") ? null : { name: "A deleted account", more: null };
}

export function whomAbout({ about, targetType, targetId, data }: AdminLogItem): Named {
  if (about) return named(about);
  if (targetType === "agent") return { name: text(data?.name) ?? "An agent", more: "Agent" };
  if (targetType === "user") return { name: text(data?.name) ?? "A deleted account", more: targetId };
  return { name: targetId ?? "This server", more: targetId ? targetType : null };
}

const ACCESS: Record<string, string> = { read: "Look only", edit: "Edit", run: "Edit and run" };

/** Empty when the action says it all. */
export function whatElse({ action, data }: AdminLogItem): string {
  if (!data) return "";
  switch (action) {
    case "instance.user.ban": {
      const until = day(data.expiresAt);
      return [text(data.reason) && `Reason: ${text(data.reason)}`, until ? `Until ${until}` : "Until it's lifted"].filter(Boolean).join(" · ");
    }
    case "instance.log.export": {
      const [from, to] = [day(data.from), day(data.to)];
      return [data.kind && `Only ${String(data.kind)}`, text(data.action), text(data.person) && `Person: ${text(data.person)}`, text(data.address) && `Address: ${text(data.address)}`, from && `From ${from}`, to && `To ${to}`].filter(Boolean).join(" · ") || "All of it";
    }
    case "instance.user.role":
      return data.unchanged ? (data.role === "admin" ? "Was an instance admin already" : "Wasn't one already") : data.role === "admin" ? "Made an instance admin" : "No longer an instance admin";
    // Its browser is in the address's column, and asking for it is all there is to a sign-out.
    case "account.new-device":
    case "instance.sessions.revoke":
    case "instance.user.unban":
      return "";
    case "account.password":
      return data.byLink ? "With a link from their email" : "In their settings";
    case "agent.connect": {
      const until = day(data.expiresAt);
      const rooms = Array.isArray(data.rooms) ? `${data.rooms.length} ${data.rooms.length === 1 ? "room" : "rooms"}` : "All their rooms";
      return [ACCESS[String(data.access)], rooms, until && `Until ${until}`].filter(Boolean).join(" · ");
    }
    case "agent.disconnect":
      return "";
  }
  // Something this page doesn't know: its plain values, by their names.
  return Object.entries(data).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value)).map(([key, value]) => `${key}: ${String(value)}`).join(" · ");
}
