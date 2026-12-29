/**
 * Which of a sandbox's ports someone who may look at the room, and not run code in it, can open. A preview reaches whatever listens on the sandbox's own
 * address, and much of that isn't a page. What CodeChatter starts there (a debugger, an automation's worker, Lighthouse's browser, the Kubernetes playground)
 * trusts whoever reaches it, and so does a program's own debugger (node --inspect), which runs any code it's sent. Those are for people who can run code here
 * anyway. The rest, whatever a Run, a terminal, the dev server or a notebook started, is everyone's to see, as they'd see it in the room.
 */
import { Collector, ended } from "./databases.js";
import { exitCodeOnceEnded, OURS, type RoomSandbox } from "./sandbox.js";

/** `ours`: started for the room, not by it. `debugger`: it runs any code it's sent. `busy`: it didn't answer in time to be told apart. `nobody`: nothing listens there. */
const KINDS = ["page", "ours", "debugger", "busy", "nobody"] as const;
export type PortKind = (typeof KINDS)[number];

/** An answer is good until something starts or stops listening, which the agent says within two seconds (`forget`), and no longer than this. */
const REMEMBER_MS = 60_000;

/**
 * Finds who listens on the port, by its socket in /proc, and whether they have the mark. Then it asks what every debugger of this kind (Node, Deno, Bun, Chromium)
 * answers. It runs beside the jail, not in it, since a program in one can't look at another's. Python is given nothing of the room's (-I): its files are
 * in this folder. $1 is the port, $2 the mark.
 */
const LOOK = `
import os, socket, sys, time
port, mark = int(sys.argv[1]), sys.argv[2].encode()

def listening():
    for table in ("tcp", "tcp6"):
        try:
            with open(f"/proc/net/{table}") as rows:
                next(rows)
                for row in map(str.split, rows):
                    if row[3] == "0A" and int(row[1].rsplit(":", 1)[1], 16) == port:
                        yield f"socket:[{row[9]}]"
        except (OSError, StopIteration):
            pass

def files(process):
    try:
        for one in os.listdir(f"/proc/{process}/fd"):
            try:
                yield os.readlink(f"/proc/{process}/fd/{one}")
            except OSError:
                pass
    except OSError:
        pass

def marked(process):
    try:
        with open(f"/proc/{process}/environ", "rb") as given:
            return mark in given.read().split(b"\\0")
    except OSError:
        return False

sockets = set(listening())
if not sockets:
    sys.exit(print("nobody"))
for process in filter(str.isdigit, os.listdir("/proc")):
    if marked(process) and not sockets.isdisjoint(files(process)):
        sys.exit(print("ours"))

until = time.monotonic() + 4
try:
    with socket.create_connection(("127.0.0.1", port), 2) as asked:
        asked.sendall(b"GET /json/version HTTP/1.1\\r\\nHost: localhost:%d\\r\\nAccept: application/json\\r\\nConnection: close\\r\\n\\r\\n" % port)
        said = b""
        while len(said) < 65536:
            asked.settimeout(max(0.01, until - time.monotonic()))
            more = asked.recv(8192)
            said += more
            head, whole, _ = said.partition(b"\\r\\n\\r\\n")
            if b'"Protocol-Version"' in said or b'"webSocketDebuggerUrl"' in said:
                sys.exit(print("debugger"))
            if not more or (whole and b"json" not in head.lower()):
                break
except TimeoutError:
    sys.exit(print("busy"))
except OSError:
    pass
print("page")
`;

export class PreviewPorts {
  private readonly known = new Map<number, { until: number; kind: Promise<PortKind> }>();

  constructor(private readonly sandbox: Pick<RoomSandbox, "exec">) {}

  /** What a port is. Throws when it can't be told, as in a sandbox with no processes to spare: then it isn't shown. */
  kind(port: number): Promise<PortKind> {
    const known = this.known.get(port);
    if (known && known.until > Date.now()) return known.kind;
    const looking = { until: Date.now() + REMEMBER_MS, kind: this.look(port) };
    this.known.set(port, looking);
    const again = () => {
      if (this.known.get(port) === looking) this.known.delete(port);
    };
    looking.kind.then((kind) => (kind === "busy" || kind === "nobody") && again(), again);
    return looking.kind;
  }

  /** Something started or stopped listening: what's on a port may not be what was. */
  forget(): void {
    this.known.clear();
  }

  private async look(port: number): Promise<PortKind> {
    const handle = await this.sandbox.exec(["timeout", "10", "/usr/bin/python3", "-I", "-c", LOOK, String(port), OURS], { tty: false, stdin: false });
    const stdout = new Collector(1024);
    const stderr = new Collector(4 * 1024);
    handle.demux(stdout, stderr);
    await ended(handle.stream);
    const code = await exitCodeOnceEnded(handle);
    handle.stream.destroy();
    const kind = KINDS.find((one) => one === stdout.text().trim());
    if (!kind) throw new Error(stderr.text().trim().split("\n").at(-1) || `looking at port ${port} ended with exit code ${code}`);
    return kind;
  }
}
