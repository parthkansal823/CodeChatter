import next from "eslint-config-next";

// Colours come from design tokens only (app/globals.css). A hex literal in
// a className or style is almost always a token that should exist.
// (esquery can't parse `{n,m}` or `\b` inside selector regexes; the rule
// silently matched nothing until it was written out like this. The trailing
// group stops anchors like #features from reading as the colour #fea.)
const tokens = [
  {
    selector: "Literal[value=/#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]([0-9a-fA-F][0-9a-fA-F][0-9a-fA-F])?([0-9a-fA-F][0-9a-fA-F])?([^0-9a-zA-Z]|$)/]",
    message: "Use a design token (bg-primary, text-muted-foreground, …) instead of a hex colour.",
  },
  {
    selector: "TemplateElement[value.raw=/#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]([0-9a-fA-F][0-9a-fA-F][0-9a-fA-F])?([0-9a-fA-F][0-9a-fA-F])?([^0-9a-zA-Z]|$)/]",
    message: "Use a design token (bg-primary, text-muted-foreground, …) instead of a hex colour.",
  },
];

const config = [
  ...next,
  {
    // ESLint is pinned to 9.x here: eslint-config-next 16's plugins (react
    // 7.37, import 2.32) don't support ESLint 10's APIs yet.
    settings: { react: { version: "19.3" } },
    rules: {
      "no-restricted-syntax": ["error", ...tokens],
    },
  },
  {
    // A form sent before the page's script has loaded is sent by the browser itself: with GET, a password would be in the address, and from there in the
    // history and the servers' logs. A room's own forms are only there once its script is.
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    ignores: ["components/room/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...tokens,
        { selector: "JSXOpeningElement[name.name='form']:not(:has(> JSXAttribute[name.name='method'][value.value='post']))", message: 'Give the form method="post", so that what is typed never ends up in the address.' },
      ],
    },
  },
  { ignores: [".next/**", "next-env.d.ts"] },
];

export default config;
