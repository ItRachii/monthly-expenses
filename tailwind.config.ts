import type { Config } from "tailwindcss";

const tone = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  // hover: styles only where a mouse can hover. A tap fakes :hover on touch
  // screens and it sticks until the next tap elsewhere.
  future: { hoverOnlyWhenSupported: true },
  theme: {
    // The whole type scale: replaces Tailwind's, so an off-scale size is not
    // available. Roles (page title, section title, figure...) are classes in
    // globals.css; prefer those over a bare size. Big sizes tighten up.
    fontSize: {
      "2xs": ["0.6875rem", { lineHeight: "1rem" }],
      xs: ["0.75rem", { lineHeight: "1rem" }],
      sm: ["0.875rem", { lineHeight: "1.25rem" }],
      base: ["1rem", { lineHeight: "1.5rem" }],
      lg: ["1.125rem", { lineHeight: "1.75rem", letterSpacing: "-0.01em" }],
      xl: ["1.25rem", { lineHeight: "1.75rem", letterSpacing: "-0.01em" }],
      "2xl": ["1.5rem", { lineHeight: "2rem", letterSpacing: "-0.02em" }],
      "3xl": ["1.875rem", { lineHeight: "2.25rem", letterSpacing: "-0.02em" }],
      "4xl": ["2.25rem", { lineHeight: "2.5rem", letterSpacing: "-0.025em" }],
    },
    extend: {
      // Every colour is a CSS variable holding RGB channels, set per theme
      // in globals.css ([data-theme]), so opacity modifiers (bg-ink/5) and
      // the same class work in light and dark.
      colors: {
        background: tone("background"),
        surface: tone("surface"),
        // The one accent. Everything interactive or selected uses it; nothing
        // else in the interface has a hue except the state colours below.
        primary: tone("primary"),
        // Primary for text and icons: lighter on dark, deeper on light, 7:1
        // on the surface either way.
        "primary-light": tone("primary-light"),
        ink: tone("ink"),
        muted: tone("muted"),
        // Money and state colours, readable on both surfaces.
        positive: tone("positive"),
        negative: tone("negative"),
        warning: tone("warning"),
      },
      // The brand gradient, Dark blue into indigo violet, themed in
      // globals.css (--gradient-brand). bg-brand.
      backgroundImage: {
        brand: "var(--gradient-brand)",
      },
      // Motion tokens, the same curves as --ease-out and --ease-drawer in
      // globals.css. ease-out replaces Tailwind's weak default of that name.
      transitionTimingFunction: {
        out: "var(--ease-out)",
        drawer: "var(--ease-drawer)",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
