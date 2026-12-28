/**
 * pgvector for a room's PostgreSQL, so its rows can be found by meaning (meaning.ts). The extension travels in the sandbox image, built for the same
 * PostgreSQL (sandbox/image/Dockerfile), and is mounted beside PostgreSQL's own: it stays the official image, and a database a room already has gets it
 * the next time it starts. A sandbox image from before this has none, and PostgreSQL starts without it.
 */
export const PGVECTOR = {
  /** Where the sandbox image has it: `extension/` and `lib/`. */
  inImage: "/usr/local/lib/codechatter/pgvector",
  mounted: "/opt/pgvector",
  /** The image's label with its version. */
  label: "codechatter.pgvector",
} as const;

/** PostgreSQL, looking there too. */
export const PGVECTOR_COMMAND = ["postgres", "-c", `extension_control_path=$system:${PGVECTOR.mounted}`, "-c", `dynamic_library_path=$libdir:${PGVECTOR.mounted}/lib`];
