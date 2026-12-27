# ADR 0011: Rooms' code can run behind gVisor

- **Status:** Accepted (2026-12-27). Builds on ADR 0003 (the sandbox), 0007 (the room network) and 0008 (databases).
- **Code:** `apps/runner/src/runtime.ts`, and what uses it: `sandbox.ts`, `docker-databases.ts`, `judge-box.ts`, `egress.ts`, `kube-sandbox.ts`, `kube-databases.ts`
- **Tests:** `apps/runner/test/runtime.e2e.mjs`, `apps/runner/src/runtime.test.ts`, and the runner's other suites on a Docker with gVisor (CI's "Rooms on gVisor")

## Context

A room's code is assumed hostile. Containers keep it in, but they share the host's kernel, so one bug in the kernel's hundreds of system calls could let it out. That matters most where people nobody knows can run code: a public demo, or an interview.

gVisor puts a kernel of its own, written in Go, between the two. The code's system calls are answered there, and only a small, filtered set reaches the host.

## Decision

`SANDBOX_RUNTIME` names what runs rooms' containers: empty for Docker's own runtime, `runsc` for gVisor. On Kubernetes it's a RuntimeClass.

**It covers everything a room's code can be in:** the sandbox, the room's databases (SQL can start programs), and the containers for hidden tests and "When did it break?". The package proxy stays on Docker's runtime. Only our code runs in it, and it looks up names on the internet, which gVisor can't do through Docker's name server.

**It's off by default,** because the server needs gVisor installed, and because of what it costs (below).

**It never falls back.** A runtime that Docker or the cluster doesn't have stops sandboxes from starting, and the room and the runner's log say why. A silent fallback would leave an owner believing in a wall that isn't there.

**Changing it takes effect by itself.** The runtime is part of a container's shape label, so a room's containers are made again when it's next used. The files and the databases' data are on volumes, and stay.

### What had to change

- **Names.** Docker answers a room's names (`postgres`, `egress`) on 127.0.0.11 inside each container, through rules in the host's kernel that gVisor's network doesn't see. So with gVisor the room's services have fixed addresses at the top of the room's /26, written in the sandbox's hosts file. Docker hands out the others from the bottom, so they don't meet.
- **Hardware addresses.** Docker gives a container a new one each time it starts, and gVisor goes on sending to the one it knew: a sandbox couldn't reach a database that was stopped and started again for some 20 seconds. So each service also has a hardware address made from its fixed one (`servicePlace` in `runtime.ts`).
- **Running out of memory.** Docker's runtime loses the program that asked for too much. With gVisor, on some servers, the whole sandbox ends with it. Docker notices a moment later, and what's started in between fails. So after a program ends with 128, gVisor's answer for a sandbox that went, the runner looks, waits for Docker, and lets go of the container: the output says it ran out of memory, and the next run starts it again.
- **Processes.** Docker's process limit counts gVisor's own threads, two to three for each process, and reaching it ends the whole container. The limit is now `nproc`, which gVisor counts per sandbox: a fork bomb gets "Cannot fork" and the sandbox stays up. On a shared kernel `nproc` counts one user's processes across every room, so there Docker's limit remains (ADR 0003).
- **Counting them.** The runner asks inside (`/proc/loadavg`), because Docker's number is of those threads. Before a run it only asks when Docker's number is high enough to matter.
- **Kubernetes** has no `/sys/fs/cgroup` files to read inside gVisor, so memory and CPU come from `/proc` too. A pod's memory limit holds, but doesn't count swap, so the nodes need swap off, as Kubernetes has it by default.

## What it costs

The same work in the same image and limits (one processor), on one machine with Docker Desktop:

| Work | Docker's runtime | gVisor |
|---|---|---|
| Starting a Python program | 13 ms | 25 ms |
| Starting a Node program | 24 ms | 71 ms |
| Compiling and running a C program | 27 ms | 93 ms |
| Compiling and running a Java program | 0.7 s | 1.1 s |
| Calculating in Python | 0.61 s | 0.65 s |
| Copying 10,700 small files | 0.6 s | 5.2 s |
| Searching those files | 0.09 s | 0.8 s |
| `git add` of those files | 3.0 s | 11.5 s |

So calculating is as fast and small programs start a few hundredths of a second later, but work on thousands of small files, such as installing packages, is four to nine times slower. gVisor's `--file-access-mounts=exclusive` made no difference to it.

gVisor also has no Landlock, which `cc-jail` uses to keep terminals and runs out of the sandbox's system folders. There, they can look at those folders. They hold only the image's own files and can't be changed.

## Alternatives

- **On by default:** no room would start on a Docker without gVisor, Docker Desktop included, and most installations are one team's own people.
- **Docker's default runtime set to gVisor:** the app's own containers don't need it, and the package proxy can't work with it.
- **Virtual machines (Kata Containers, Firecracker):** a stronger wall, but they need hardware virtualisation, which many rented servers don't offer. The setting takes any runtime's name, and treats Kata's as one with a kernel of its own, but only gVisor has been tried.
