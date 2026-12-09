# Credits

Halo is based on [Lucent](https://github.com/Ayoub-Yone/Lucent) by Ayoub-Yone, MIT License.
Halo builds on Lucent by Ayoub-Yone (MIT); the Lucent copyright notice is kept in [LICENSE](LICENSE).

## Halo brand

The Halo logo (`design/logo/halo-icon.svg`, `halo-mark.svg`, `halo-wordmark.svg`) and the app icons generated from
it are original work by Gencay Kazim Selcuk for Halo. The per-theme app icons in `src-tauri/icons/themes` and
`public/app-icons` other than the default (`beige`) are still Lucent's capsule renders.


## Orchard Core (concepts only)

Halo's module vocabulary borrows ideas from [Orchard Core](https://github.com/OrchardCMS/OrchardCore),
the open-source .NET CMS by the .NET Foundation and contributors, licensed under the BSD 3-Clause License
([LICENSE.txt](https://github.com/OrchardCMS/OrchardCore/blob/main/LICENSE.txt)).

Ideas taken, re-implemented from scratch in TypeScript and Rust:

- **Modules you can switch on and off** (Orchard "features"): Settings › Modules hides a widget module from the
  dock and the picker without losing its place in the layout (`disabledModules`).
- **Recipes**: a JSON file that sets up a site in one step in Orchard; here a `.lucent-recipe.json` holds a dock
  layout and its look (`src/lib/recipes.ts`), with three starter recipes and import / export.
- **Declared capabilities per module** (Orchard module manifests): each widget lists what it reads or changes on
  the PC (`capabilities` in `src/widgets/WidgetRegistry.ts`), shown as badges in Settings › Modules.

No Orchard Core source code, assets or text are included in Halo.

## Libraries

Runtime dependencies keep their own licenses, listed in `package.json` and `src-tauri/Cargo.toml`
(Tauri, React, lucide-react, the `windows` crate, rusqlite, reqwest and the others).
