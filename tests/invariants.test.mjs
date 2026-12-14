import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readText(rel) {
  return readFileSync(resolve(ROOT, rel), 'utf8')
}

function parseWgslStruct(wgslSource, structName) {
  const re = new RegExp(`struct\\s+${structName}\\s*\\{([\\s\\S]*?)\\}`, 'm')
  const match = wgslSource.match(re)
  assert.ok(match, `WGSL struct ${structName} not found`)
  const fields = []
  for (const rawLine of match[1].split('\n')) {
    const line = rawLine.replace(/\/\/.*$/, '').trim().replace(/,$/, '')
    if (!line) continue
    const m = line.match(/^(\w+)\s*:\s*(.+)$/)
    assert.ok(m, `Could not parse WGSL field line: ${line}`)
    fields.push({ name: m[1], type: m[2].trim() })
  }
  return fields
}

function wgslFieldLayout(type) {
  if (type === 'f32' || type === 'u32' || type === 'i32') return { align: 4, size: 4 }
  if (type === 'vec2f' || type === 'vec2<f32>') return { align: 8, size: 8 }
  if (type === 'vec4f' || type === 'vec4<f32>') return { align: 16, size: 16 }
  const arr = type.match(/^array<\s*(\w+)\s*,\s*(\d+)\s*>$/)
  if (arr) {
    const inner = wgslFieldLayout(arr[1])
    return { align: inner.align, size: inner.size * Number(arr[2]) }
  }
  throw new Error(`Unsupported WGSL field type in layout checker: ${type}`)
}

function computeWgslStructLayout(fields) {
  let offset = 0
  let maxAlign = 1
  const offsets = {}
  for (const { name, type } of fields) {
    const { align, size } = wgslFieldLayout(type)
    maxAlign = Math.max(maxAlign, align)
    offset = Math.ceil(offset / align) * align
    offsets[name] = { offset, size, type }
    offset += size
  }
  const totalSize = Math.ceil(offset / maxAlign) * maxAlign
  return { offsets, totalSize, maxAlign }
}

function flattenKeys(obj, prefix = '') {
  const out = []
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...flattenKeys(v, full))
    } else {
      out.push(full)
    }
  }
  return out.sort()
}

let viteServer
let flameTypes
let rendererTypes
let buffersMod
let xmlMod
let jsonMod
let randomMod
let iterateMod
let densityMod
let filterMod
let enLocale
let zhLocale

before(async () => {
  viteServer = await createServer({
    root: ROOT,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  })
  flameTypes = await viteServer.ssrLoadModule('/src/types/flame.ts')
  rendererTypes = await viteServer.ssrLoadModule('/src/types/renderer.ts')
  buffersMod = await viteServer.ssrLoadModule('/src/renderer/buffers.ts')
  xmlMod = await viteServer.ssrLoadModule('/src/parser/flame-xml.ts')
  jsonMod = await viteServer.ssrLoadModule('/src/parser/flame-json.ts')
  randomMod = await viteServer.ssrLoadModule('/src/utils/random-flame.ts')
  iterateMod = await viteServer.ssrLoadModule('/src/renderer/shaders/iterate.wgsl.ts')
  densityMod = await viteServer.ssrLoadModule('/src/renderer/shaders/density.wgsl.ts')
  filterMod = await viteServer.ssrLoadModule('/src/renderer/shaders/filter.wgsl.ts')
  enLocale = (await viteServer.ssrLoadModule('/src/i18n/locales/en.ts')).default
  zhLocale = (await viteServer.ssrLoadModule('/src/i18n/locales/zh-CN.ts')).default
})

after(async () => {
  if (viteServer) await viteServer.close()
})

describe('Variation registry & WGSL struct layout parity', () => {
  it('MAX_VARIATIONS matches ALL_VARIATION_NAMES with no duplicates', () => {
    const { BUILTIN_VARIATION_NAMES, EXTENDED_VARIATION_NAMES, ALL_VARIATION_NAMES } = flameTypes
    assert.equal(ALL_VARIATION_NAMES.length, rendererTypes.MAX_VARIATIONS)
    assert.equal(BUILTIN_VARIATION_NAMES.length + EXTENDED_VARIATION_NAMES.length, ALL_VARIATION_NAMES.length)
    assert.equal(new Set(ALL_VARIATION_NAMES).size, ALL_VARIATION_NAMES.length)
  })

  it('ITERATE_SHADER and ITERATE_COMPACT_SHADER share identical XForm and Params structs matching TS buffer sizes', () => {
    const xformStd = parseWgslStruct(iterateMod.ITERATE_SHADER, 'XForm')
    const xformCompact = parseWgslStruct(iterateMod.ITERATE_COMPACT_SHADER, 'XForm')
    assert.deepEqual(xformStd, xformCompact)

    const xformLayout = computeWgslStructLayout(xformStd)
    assert.equal(
      buffersMod.XFORM_STRUCT_SIZE,
      xformLayout.totalSize,
      `XFORM_STRUCT_SIZE (${buffersMod.XFORM_STRUCT_SIZE}) must equal WGSL XForm byte size (${xformLayout.totalSize})`
    )
    assert.equal(xformLayout.offsets.var_weights.size, rendererTypes.MAX_VARIATIONS * 4)
    assert.equal(xformLayout.offsets.post.offset, (9 + rendererTypes.MAX_VARIATIONS + 55) * 4)

    const paramsStd = parseWgslStruct(iterateMod.ITERATE_SHADER, 'Params')
    const paramsCompact = parseWgslStruct(iterateMod.ITERATE_COMPACT_SHADER, 'Params')
    assert.deepEqual(paramsStd, paramsCompact)

    const paramsLayout = computeWgslStructLayout(paramsStd)
    const sampleBuf = buffersMod.buildParamsBuffer(flameTypes.createDefaultFlame(), 100, 7)
    assert.ok(sampleBuf.byteLength >= paramsLayout.totalSize)
    const u32 = new Uint32Array(sampleBuf)
    const f32 = new Float32Array(sampleBuf)
    assert.equal(u32[paramsLayout.offsets.out_width.offset / 4], 800)
    assert.equal(u32[paramsLayout.offsets.out_height.offset / 4], 600)
    assert.equal(u32[paramsLayout.offsets.iters_per_thread.offset / 4], 100)
    assert.equal(u32[paramsLayout.offsets.thread_offset.offset / 4], 7)
    assert.equal(u32[paramsLayout.offsets.has_final_xform.offset / 4], 0)
    assert.equal(f32[paramsLayout.offsets.scale.offset / 4], 200)
  })

  it('DENSITY_SHADER and FILTER_SHADER Params prefixes match ITERATE_SHADER layout', () => {
    const iterParams = parseWgslStruct(iterateMod.ITERATE_SHADER, 'Params')
    for (const [label, src] of [
      ['DENSITY_SHADER', densityMod.DENSITY_SHADER],
      ['FILTER_SHADER', filterMod.FILTER_SHADER],
      ['FILTER_COMPACT_SHADER', filterMod.FILTER_COMPACT_SHADER],
    ]) {
      const p = parseWgslStruct(src, 'Params')
      assert.deepEqual(p, iterParams.slice(0, p.length), `${label} Params prefix drifted from ITERATE_SHADER`)
    }
  })

  it('WGSL shaders obey static safety invariants (cyclic palette, storage space, alpha preservation, no invalid builtins)', () => {
    for (const [label, src] of [
      ['ITERATE_SHADER', iterateMod.ITERATE_SHADER],
      ['ITERATE_COMPACT_SHADER', iterateMod.ITERATE_COMPACT_SHADER],
    ]) {
      assert.match(src, /u32\(round\(pcolor \* 256\.0\)\) % 256u/, `${label} must use cyclic palette indexing`)
    }
    const varWgsl = readText('src/renderer/shaders/variations.wgsl.ts')
    assert.doesNotMatch(varWgsl, /\bfmod\s*\(/, 'WGSL has no fmod()')
    assert.doesNotMatch(iterateMod.ITERATE_SHADER + varWgsl, /\bvec(6|23)f\b/, 'Invalid WGSL vector type')

    const filterSrc = readText('src/renderer/shaders/filter.wgsl.ts')
    assert.match(filterSrc, /var<storage,\s*read>\s*gaussian_kernel:\s*array<f32>/, 'gaussian_kernel must declare <storage, read>')
    assert.doesNotMatch(filterSrc, /textureStore\(output_tex,.*,\s*vec4f\([^)]*,\s*1\.0\)\)/, 'filter shader must preserve alpha channel')
  })
})

describe('GPU buffer builders', () => {
  it('buildXFormBuffer normalizes weights and matches buildFinalXFormBuffer layout', () => {
    const xf1 = flameTypes.createDefaultXForm(0)
    xf1.weight = 3
    xf1.post = [0.5, 0.1, -0.1, 0.5, 0.2, -0.2]
    xf1.variationParams.set('pdj1', 1.75)
    const xf2 = flameTypes.createDefaultXForm(1)
    xf2.weight = 1

    const buf = buffersMod.buildXFormBuffer([xf1, xf2])
    const stride = buffersMod.XFORM_STRUCT_SIZE / 4
    assert.equal(buf[6], 0.75)
    assert.equal(buf[stride + 6], 0.25)

    const finalBuf = buffersMod.buildFinalXFormBuffer(xf1)
    for (let i = 0; i < stride; i++) {
      if (i === 6) continue
      assert.equal(finalBuf[i], buf[i], `XForm slot ${i} differs between buildXFormBuffer and buildFinalXFormBuffer`)
    }
  })

  it('buildPaletteBuffer applies forward circular offset ((i + offset) % 256)', () => {
    const colors = Array.from({ length: 256 }, (_, i) => [i, 0, 255 - i])
    const buf = buffersMod.buildPaletteBuffer({ count: 256, colors }, 10)
    assert.ok(Math.abs(buf[0] - 10 / 255) < 1e-6)
    assert.ok(Math.abs(buf[250 * 4] - 4 / 255) < 1e-6)
  })
})

describe('XML & JSON serialization contracts (Apophysis 7X compat)', () => {
  it('PARAM_EXPORT_ALIASES and PARAM_IMPORT_ALIASES are exact inverses', () => {
    const { PARAM_EXPORT_ALIASES, PARAM_IMPORT_ALIASES } = flameTypes
    assert.equal(Object.keys(PARAM_EXPORT_ALIASES).length, Object.keys(PARAM_IMPORT_ALIASES).length)
    for (const [internal, xmlName] of Object.entries(PARAM_EXPORT_ALIASES)) {
      assert.equal(PARAM_IMPORT_ALIASES[xmlName], internal)
    }
  })

  it('exportFlameXML matches Apo7X format and round-trips through parseFlameXML', () => {
    const flame = flameTypes.createDefaultFlame()
    flame.name = 'Compat Test'
    flame.xforms[0].variations.set('pdj', 0.8)
    flame.xforms[0].variationParams.set('pdj1', 1.25)
    flame.xforms[0].variations.set('crackle', 0.5)
    flame.xforms[0].post = [1, 0, 0, 1, 0.25, -0.5]
    flame.finalXform = flameTypes.createDefaultXForm(0)

    const xml = xmlMod.exportFlameXML(flame)
    assert.match(xml, /version="Apophysis 7X"/)
    assert.match(xml, /time="0"/)
    assert.match(xml, /new_linear="1"/)
    assert.match(xml, /estimator_radius="9"/)
    assert.match(xml, /curves="0 0 1 /)
    assert.match(xml, /plugins="crackle"/)
    assert.match(xml, /pdj_a="1\.25"/)
    assert.match(xml, /pdj_b="1"/)

    const xformLine = xml.split('\n').find(l => l.trim().startsWith('<xform '))
    assert.ok(xformLine)
    assert.ok(
      xformLine.indexOf('weight=') < xformLine.indexOf('color=') &&
      xformLine.indexOf('color=') < xformLine.indexOf('symmetry=') &&
      xformLine.indexOf('symmetry=') < xformLine.indexOf('coefs=') &&
      xformLine.indexOf('coefs=') < xformLine.indexOf('post=') &&
      xformLine.indexOf('post=') < xformLine.indexOf('opacity="1"'),
      'Regular <xform> attribute order must match Apo7X'
    )

    const finalLine = xml.split('\n').find(l => l.trim().startsWith('<finalxform '))
    assert.ok(finalLine)
    assert.doesNotMatch(finalLine, /\b(weight|opacity|chaos|name)=/)

    const paletteLines = xml
      .split('<palette count="256" format="RGB">\n')[1]
      .split('\n  </palette>')[0]
      .split('\n')
      .map(l => l.trim())
    assert.equal(paletteLines.length, 32)
    assert.ok(paletteLines.every(l => l.length === 48), 'Palette XML lines must be 48 hex chars (8 colors/line)')

    const parsed = xmlMod.parseFlameXML(xml)
    assert.equal(parsed.length, 1)
    assert.equal(parsed[0].name, 'Compat Test')
    assert.equal(parsed[0].xforms[0].variationParams.get('pdj1'), 1.25)
    assert.deepEqual(parsed[0].xforms[0].post, [1, 0, 0, 1, 0.25, -0.5])
    assert.ok(parsed[0].finalXform)
    assert.equal(parsed[0].palette.colors.length, 256)
  })

  it('checkExportCompatibility separates pluginRequired and unsupported variations', () => {
    const flame = flameTypes.createDefaultFlame()
    flame.xforms[0].variations.set('crackle', 0.5)
    flame.xforms[0].variations.set('blob', 0.3)
    const compat = xmlMod.checkExportCompatibility(flame)
    assert.deepEqual(compat.pluginRequired, ['crackle'])
    assert.deepEqual(compat.unsupported, ['blob'])
  })

  it('flameToJSON / flameFromJSON preserves Map instances, finalXform, and paletteOffset', () => {
    const flame = flameTypes.createDefaultFlame()
    flame.paletteOffset = 42
    flame.finalXform = flameTypes.createDefaultXForm(0)
    const restored = jsonMod.flameFromJSON(jsonMod.flameToJSON(flame))
    assert.equal(restored.paletteOffset, 42)
    assert.ok(restored.xforms[0].variations instanceof Map)
    assert.ok(restored.xforms[0].variationParams instanceof Map)
    assert.ok(restored.finalXform?.variations instanceof Map)
  })
})

describe('Random flame, palette assets, store safety & i18n parity', () => {
  it('generateRandomFlame preserves requested canvas width/height and populates required params', () => {
    for (let i = 0; i < 20; i++) {
      const f = randomMod.generateRandomFlame([], 1920, 1080)
      assert.equal(f.width, 1920)
      assert.equal(f.height, 1080)
      for (const xf of f.xforms) {
        for (const varName of xf.variations.keys()) {
          const req = flameTypes.VARIATION_REQUIRED_PARAMS[varName]
          if (!req) continue
          for (const param of Object.keys(req)) {
            assert.ok(xf.variationParams.has(param), `Missing required param ${param} for ${varName}`)
          }
        }
      }
    }
  })

  it('bundled palette JSON assets all have count === 256 and 256 RGB colors', () => {
    for (const file of ['public/palettes/default.json', 'public/palettes/flam3.json']) {
      const list = JSON.parse(readText(file))
      assert.ok(Array.isArray(list) && list.length > 0)
      for (const p of list) {
        assert.equal(p.count, 256, `${file}: ${p.name} count !== 256`)
        assert.equal(p.colors.length, 256, `${file}: ${p.name} colors.length !== 256`)
      }
    }
  })

  it('flame store deepClone avoids JSON/structuredClone (must preserve Map inside Vue state)', () => {
    const storeSrc = readText('src/stores/flame.ts')
    assert.doesNotMatch(storeSrc, /JSON\.parse\(JSON\.stringify/)
    assert.doesNotMatch(storeSrc, /\bstructuredClone\s*\(/)
    assert.match(storeSrc, /instanceof Map/)
  })

  it('en and zh-CN locale files have identical key sets', () => {
    assert.deepEqual(flattenKeys(enLocale), flattenKeys(zhLocale))
  })
})
