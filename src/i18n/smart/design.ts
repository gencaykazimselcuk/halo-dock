import type { SmartDict } from "./types";

// H-13: the signature Halo themes. Theme names / descriptions follow the base `theme.<id>.name|desc` keys.
export const designStrings = {
  en: {
    "design.title": "Design",
    "design.comingSoon": "Coming soon.",
    "theme.halo.name": "Halo",
    "theme.halo.desc": "Graphite glass, luminous ring",
    "theme.halo-light.name": "Halo Light",
    "theme.halo-light.desc": "Pearl surface, luminous ring",
  },
  fr: {
    "theme.halo.name": "Halo",
    "theme.halo.desc": "Verre graphite, anneau lumineux",
    "theme.halo-light.name": "Halo clair",
    "theme.halo-light.desc": "Surface nacrée, anneau lumineux",
  },
  de: {
    "theme.halo.desc": "Graphitglas, leuchtender Ring",
    "theme.halo-light.name": "Halo Hell",
    "theme.halo-light.desc": "Perlmuttfläche, leuchtender Ring",
  },
  es: {
    "theme.halo.desc": "Vidrio grafito, anillo luminoso",
    "theme.halo-light.name": "Halo claro",
    "theme.halo-light.desc": "Superficie perlada, anillo luminoso",
  },
  tr: {
    "theme.halo.desc": "Grafit cam, ışıltılı halka",
    "theme.halo-light.name": "Halo Açık",
    "theme.halo-light.desc": "İnci yüzey, ışıltılı halka",
  },
} satisfies SmartDict;
