/** A file's or a folder's icon, as VS Code shows them with the Material Icon Theme (public/file-icons, scripts/file-icons.mjs), wherever the room names one: the explorer, tabs, breadcrumbs, Go to file, Search, source control, History, problems. */
import { fileIconName, folderIconName } from "./file-icon-name";
import { LIGHT_ICONS } from "./file-icons.generated";
import { IconImage } from "./icon-image";

const light = new Set(LIGHT_ICONS);

/** `type` is a binary file's media type, for one whose name doesn't say. A path will do for a name. */
export function FileIcon({ name, type, className }: { name: string; type?: string; className?: string }) {
  const icon = fileIconName(name.slice(name.lastIndexOf("/") + 1), type);
  return <IconImage icon={icon} light={light.has(icon)} className={className} />;
}

export function FolderIcon({ name, open = false, className }: { name: string; open?: boolean; className?: string }) {
  const icon = folderIconName(name, open);
  return <IconImage icon={icon} light={light.has(icon)} className={className} />;
}
