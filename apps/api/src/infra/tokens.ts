// Injection tokens for the process-wide singletons provided by InfraModule.
export const ENV = Symbol("ENV");
export const DB = Symbol("DB");
export const VALKEY = Symbol("VALKEY");
export const AUTH = Symbol("AUTH");
/** What companies' directories (SCIM) are answered by. */
export const SCIM = Symbol("SCIM");
export const ORIGINS = Symbol("ORIGINS");
export const PREVIEW_HOSTS = Symbol("PREVIEW_HOSTS");
/** Rooms' binary files and recordings (`RoomFiles | null`: null when S3_* aren't set). */
export const ROOM_FILES = Symbol("ROOM_FILES");
