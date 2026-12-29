/**
 * Publishing a page is only the token in its entry (workspace-model's `setPublished`): the link carries it, and taking the page back clears it. No copy is
 * kept: apps/api/src/published reads the page as it is when someone opens the link, and components/published draws it.
 */
export const publicUrl = (roomId: string, pageId: string, token: string) => `${window.location.origin}/p/${roomId}/${pageId}/${token}`;
/** The address its author chose, which opens the page while it's published. */
export const ownUrl = (space: string, name: string) => `${window.location.origin}/p/${space}/${name}`;
