// Settings deep links reachable from search: phrase (folded, any language) → Settings tab. Pure.

export interface SettingLink {
  tab: string;
  /** Display label per UI language (2-letter); `en` required. */
  label: Record<string, string>;
  /** Folded phrases (lowercase, no accents). */
  phrases: string[];
}

export const SETTING_LINKS: SettingLink[] = [
  {
    tab: "appearance",
    label: { en: "Dark mode & theme", fr: "Mode sombre et thème", de: "Dunkelmodus & Design", es: "Modo oscuro y tema", tr: "Karanlık mod ve tema" },
    phrases: [
      "dark mode", "light mode", "dark theme", "light theme", "theme", "appearance", "night mode",
      "mode sombre", "mode clair", "theme sombre", "theme clair", "apparence", "mode nuit",
      "dunkelmodus", "dunkler modus", "heller modus", "design", "erscheinungsbild",
      "modo oscuro", "modo claro", "tema", "apariencia",
      "karanlik mod", "koyu mod", "acik mod", "gorunum",
    ],
  },
  {
    tab: "ai",
    label: { en: "AI provider & API key", fr: "Fournisseur IA et clé API", de: "KI-Anbieter & API-Schlüssel", es: "Proveedor de IA y clave API", tr: "Yapay zeka sağlayıcısı ve API anahtarı" },
    phrases: [
      "ai key", "api key", "openai", "openai key", "ai settings", "ai provider", "anthropic", "openrouter", "ollama", "ai model",
      "cle api", "cle ia", "cle openai", "parametres ia", "fournisseur ia", "modele ia",
      "api schlussel", "ki schlussel", "ki einstellungen",
      "clave api", "clave de api", "ajustes ia",
      "api anahtari", "yapay zeka",
    ],
  },
  {
    tab: "haloAutomations",
    label: { en: "Automations & rules", fr: "Automatisations et règles", de: "Automatisierungen & Regeln", es: "Automatizaciones y reglas", tr: "Otomasyonlar ve kurallar" },
    phrases: [
      "automations", "automation", "rules", "rule", "triggers", "workflows",
      "automatisations", "automatisation", "regles", "regle", "declencheurs",
      "automatisierungen", "automatisierung", "regeln", "regel",
      "automatizaciones", "automatizacion", "reglas",
      "otomasyon", "otomasyonlar", "kurallar", "kural",
    ],
  },
  {
    tab: "general",
    label: { en: "Language", fr: "Langue", de: "Sprache", es: "Idioma", tr: "Dil" },
    phrases: ["language", "change language", "langue", "changer de langue", "sprache", "idioma", "dil", "lingua"],
  },
  {
    tab: "general",
    label: { en: "Auto-hide the dock", fr: "Masquer automatiquement le dock", de: "Dock automatisch ausblenden", es: "Ocultar el dock automáticamente", tr: "Dock'u otomatik gizle" },
    phrases: [
      "auto hide", "autohide", "auto-hide", "hide dock", "hide the dock", "auto hide dock",
      "masquer automatiquement", "masquer le dock", "cacher le dock", "masquage automatique",
      "automatisch ausblenden", "dock ausblenden", "ocultar automaticamente", "ocultar dock", "otomatik gizle",
    ],
  },
];
