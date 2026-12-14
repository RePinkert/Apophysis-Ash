# Apophysis Ash

[简体中文](./README.zh-CN.md) | **English**

Apophysis Ash (ash) is a modern rewrite of the classic fractal flame editor [Apophysis 7X](https://sourceforge.net/projects/apophysis7x/). Powered by WebGPU Compute Pipeline, it migrates the original CPU multi-threaded rendering entirely to the GPU, running in the browser.

## Features

- **WebGPU-accelerated rendering** — 4-pass GPU pipeline (IFS iteration → log-density estimation → Gaussian filter → gamma-corrected display)
- **50 variation functions** — 18 built-in + 32 extended (linear, sinusoidal, spherical, swirl, julia, julian, bubble, etc.)
- **File format compatibility** — Reads legacy `.flame` XML and new JSON format

> **Compatibility Note**: Exported `.flame` files follow the Apophysis 7X XML format, but full compatibility is not guaranteed across all original software configurations. The original Apophysis 7X loads plugin DLLs from the path specified in `ApoPluginSrc.dat` (next to the executable), defaulting to `<exe_dir>\Plugins\`. If plugin DLLs are missing or this path is misconfigured, variations that depend on plugins (e.g. `cell`, `crackle`, `handkerchief`) will fail to load. Additionally, some variations implemented in ash do not exist in the original Apophysis 7X and will trigger warnings on export.
- **Palette system** — Parses `.ugr` palette files, ships with 785 preset palettes (84 built-in + 701 community flam3)
- **Random flame generation** — Randomized transforms, variations, and palettes
- **PNG export** — GPU readback → OffscreenCanvas export
- **Bilingual UI** — Chinese / English toggle

## Tech Stack

| Component | Technology |
|-----------|------------|
| Framework | Vue 3 Composition API |
| State | Pinia |
| GPU | WebGPU Compute Shader (WGSL) |
| Build | Vite + pnpm |
| Test | Puppeteer headless Chrome |

## Getting Started

```bash
# Install dependencies
pnpm install

# Start dev server
pnpm run dev

# Production build
pnpm run build

# Type check & unit tests
pnpm run typecheck
pnpm run test

# Run render test (requires Chrome + WebGPU)
pnpm run test-render
```

> **Note**: Requires a WebGPU-capable browser (Chrome 113+, Edge 113+, or Firefox Nightly).

## Project Structure

```
src/
├── components/       # Vue UI components
├── i18n/             # Internationalization (zh-CN / en)
├── renderer/
│   ├── shaders/      # WGSL shaders
│   ├── buffers.ts    # GPU buffer construction
│   ├── device.ts     # WebGPU initialization
│   ├── engine.ts     # Render engine
│   └── pipeline.ts   # 4-pass pipeline
├── stores/           # Pinia stores
├── types/            # TypeScript type definitions
└── utils/            # Utility functions
```

## Acknowledgements

This project is a modern rewrite based on the rendering algorithms of [Apophysis 7X](https://sourceforge.net/projects/apophysis7x/) (originally by Mark Dobson and subsequent maintainers). The coordinate mapping and IFS iteration logic in the WGSL shaders are derived from the original Delphi source code.

## License

This project is licensed under the [GNU General Public License v2.0](./LICENSE), consistent with the original Apophysis 7X.

The favicon image is by RePinkert, licensed under [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/).
