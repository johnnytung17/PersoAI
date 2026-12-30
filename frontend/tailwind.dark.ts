// Dark theme. Every entry is [light, dark]: the light value is the one the app always had (used as the CSS
// fallback), the dark one is set on `.dark`. Colors are split by role because one shade name does two jobs:
// `bg-indigo-600` stays a solid blue button while `text-indigo-600` must turn light to be readable.
import plugin from "tailwindcss/plugin";

type Pair = [string, string];
type Shades = Record<string, Pair>;
type Role = "bg" | "text" | "border" | "ring" | "offset" | "stroke";

const blueText: Shades = {
  500: ["#0060EB", "#5C9DFA"],
  600: ["#0056D2", "#4A90F7"],
  700: ["#00419E", "#7AAEFF"],
  800: ["#002E70", "#C2D9FF"],
  900: ["#001F4D", "#D9E7FF"],
};
const blueBg: Shades = {
  50: ["#F0F6FF", "#17233A"],
  100: ["#E3EEFF", "#1D2E4D"],
  200: ["#C2D9FF", "#26406B"],
  600: ["#0056D2", "#0A66E5"],
};
const blueBorder: Shades = {
  100: ["#E3EEFF", "#223558"],
  200: ["#C2D9FF", "#2C4A7C"],
  300: ["#8FB8F5", "#3A62A3"],
  600: ["#0056D2", "#3D82EC"],
  700: ["#00419E", "#6FA8FF"],
};
const slateBg: Shades = {
  50: ["#F5F7FA", "#1C212C"],
  100: ["#E9EEF7", "#252C3A"],
  200: ["#DAE1ED", "#323A4B"],
  300: ["#C1CBDB", "#465067"],
};
const slateBorder: Shades = {
  100: ["#E9EEF7", "#252C3A"],
  200: ["#DAE1ED", "#252B37"],
  300: ["#C1CBDB", "#353D4F"],
};

// rose / emerald / amber / sky: pale backgrounds become deep tints, dark text becomes light text.
const statusBg = (l50: string, d50: string, l100: string, d100: string): Shades => ({ 50: [l50, d50], 100: [l100, d100] });
const statusText = (l: [string, string, string, string], d: [string, string, string, string]): Shades => ({
  600: [l[0], d[0]],
  700: [l[1], d[1]],
  800: [l[2], d[2]],
  900: [l[3], d[3]],
});
const statusBorder = (l200: string, l300: string, d200: string, d300: string): Shades => ({ 200: [l200, d200], 300: [l300, d300] });

const families = (blue: Shades) => ({ indigo: blue, violet: blue, cyan: blue });

const surface: Pair = ["#FFFFFF", "#12151C"];
const line: Shades = { DEFAULT: ["#DAE1ED", "#2E3646"], strong: ["#C1CBDB", "#465067"] };
const rose = statusBorder("#FECDD3", "#FDA4AF", "#5C2A35", "#7F3646");
const emerald = statusBorder("#A7F3D0", "#6EE7B7", "#1F4D3B", "#2A6B51");
const amber = statusBorder("#FDE68A", "#FCD34D", "#574416", "#7A601D");
// Borders are softer than the fills of the same name, to sit as lightly on the dark page as they do on white.
const lineBorder: Shades = { DEFAULT: ["#DAE1ED", "#252B37"], strong: ["#C1CBDB", "#353D4F"] };
const borders = { white: surface, line: lineBorder, slate: slateBorder, ...families(blueBorder), rose, emerald, amber };

const roles: Record<Role, Record<string, Pair | Shades>> = {
  bg: {
    white: surface,
    canvas: surface,
    muted: ["#F5F7FA", "#1A1F29"],
    line,
    slate: slateBg,
    ...families(blueBg),
    rose: statusBg("#FFF1F2", "#2D171D", "#FFE4E6", "#431F28"),
    emerald: statusBg("#ECFDF5", "#10261E", "#D1FAE5", "#17392C"),
    amber: statusBg("#FFFBEB", "#29210F", "#FEF3C7", "#3D3013"),
    sky: statusBg("#F0F9FF", "#10232F", "#E0F2FE", "#17344A"),
  },
  text: {
    ink: {
      900: ["#0D0F12", "#ECEFF5"],
      700: ["#333A47", "#CFD5E2"],
      500: ["#48546E", "#9EA7BB"],
      400: ["#636D85", "#8A93AA"],
    },
    slate: { 300: ["#C1CBDB", "#465067"] },
    ...families(blueText),
    rose: statusText(["#E11D48", "#BE123C", "#9F1239", "#881337"], ["#FF6480", "#FF7A91", "#FFA3B3", "#FFC7D0"]),
    emerald: statusText(["#059669", "#047857", "#065F46", "#064E3B"], ["#2FCF8B", "#40D696", "#7FE3B6", "#B4F0D5"]),
    amber: statusText(["#D97706", "#B45309", "#92400E", "#78350F"], ["#F5A623", "#F7B23B", "#FAC96B", "#FCDFA4"]),
    sky: statusText(["#0284C7", "#0369A1", "#075985", "#0C4A6E"], ["#5CC6F5", "#85D3F7", "#ADE1FA", "#D0EDFC"]),
  },
  border: borders,
  ring: borders,
  offset: { white: surface },
  stroke: { slate: slateBg },
};

const dark: Record<string, string> = {};
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

function color(name: string, [light, night]: Pair) {
  dark[`--${name}`] = channels(night);
  return `rgb(var(--${name}, ${channels(light)}) / <alpha-value>)`;
}

function build(role: Role) {
  return Object.fromEntries(
    Object.entries(roles[role]).map(([family, value]) => [
      family,
      Array.isArray(value)
        ? color(`${role}-${family}`, value)
        : Object.fromEntries(Object.entries(value).map(([shade, pair]) => [shade, color(`${role}-${family}-${shade}`, pair)])),
    ]),
  );
}

export const themedColors = {
  backgroundColor: build("bg"),
  textColor: build("text"),
  borderColor: build("border"),
  ringColor: build("ring"),
  ringOffsetColor: build("offset"),
  stroke: build("stroke"),
};

export const darkTheme = plugin(({ addBase }) => addBase({ ":root.dark": { "color-scheme": "dark", ...dark } }));
