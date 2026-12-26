/** Which icon a file or a folder gets by its name, as VS Code picks them: a whole name first ("package.json"), then the longest ending that's known ("test.ts" before "ts"). */
import { FILE_EXTENSIONS, FILE_NAMES, FOLDER_NAMES } from "./file-icons.generated";

/** The generated lines ("icon/name/name"), opened up once, when the first icon is drawn. */
function reader(lines: string[]): (name: string) => string | undefined {
  let map: Map<string, string> | undefined;
  return (name) => {
    map ??= new Map(
      lines.flatMap((line) => {
        const [icon, ...names] = line.split("/");
        return names.map((each): [string, string] => [each, icon!]);
      }),
    );
    return map.get(name);
  };
}
const byName = reader(FILE_NAMES);
const byExtension = reader(FILE_EXTENSIONS);
const byFolder = reader(FOLDER_NAMES);

/** For a file whose name doesn't say, by its media type. */
function byType(type: string): string {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("font/")) return "font";
  return /zip|gzip|tar|java-archive/.test(type) ? "zip" : "file";
}

/** `type` is a binary file's media type. */
export function fileIconName(name: string, type?: string): string {
  const lower = name.toLowerCase();
  const whole = byName(lower);
  if (whole) return whole;
  for (let dot = lower.indexOf("."); dot !== -1; dot = lower.indexOf(".", dot + 1)) {
    const icon = byExtension(lower.slice(dot + 1));
    if (icon) return icon;
  }
  // ".env.staging", "Dockerfile.dev": what comes first says what it is.
  if (lower.startsWith(".env")) return "tune";
  if (lower.startsWith("dockerfile")) return "docker";
  return type ? byType(type) : "file";
}

export function folderIconName(name: string, open: boolean): string {
  const lower = name.toLowerCase();
  const icon = byFolder(lower) ?? byFolder(lower.replace(/^[._-]+/, "").replace(/_+$/, "")) ?? "folder";
  return open ? `${icon}-open` : icon;
}
