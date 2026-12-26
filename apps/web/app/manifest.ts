/** Lets people install CodeChatter as an app, in a window of its own, with its main places on the icon's menu. */
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "CodeChatter",
    short_name: "CodeChatter",
    description: "Write code together in the same file, run it in a private sandbox, and ship with your team.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "white",
    theme_color: "white",
    categories: ["developer tools", "productivity"],
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
    shortcuts: [
      { name: "Your rooms", url: "/dashboard" },
      { name: "Interviews", url: "/interviews" },
      { name: "Explore public rooms", url: "/explore" },
    ],
  };
}
