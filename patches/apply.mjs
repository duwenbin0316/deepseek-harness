import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, realpathSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const engineName = '@deepseek-ai/libreoffice-kit-wasm'
// Official 0.2.4 tarball's prebuilds.json pins the hashes of the shipped assets.
const manifestDigest = '679dbee48c18a2f66f595142ed7019d382d303f66b5f7fdd3f81218ca6526b4f'
// The JavaScript Kit and the WASM engine are versioned independently.
const releases = new Map([
  ['0.2.3-alpha.4', { kitVersion: '0.2.4', patch: 'alpha4.patch' }],
  ['0.3.0-rc.3', { kitVersion: '0.2.5', patch: 'rc3.patch' }],
  ['0.3.0-rc.4', { kitVersion: '0.2.5', patch: 'rc3.patch' }],
  ['0.4.0-rc.2', { kitVersion: '0.2.5', patch: 'rc3.patch' }],
])
const usage = 'node apply.mjs [--check | --check-build | --check-package <win-unpacked>] <DSH 源码根目录>'

function sourceRelease(root) {
  const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (name !== '@deepseek-ai/dsh-root') throw new Error(`需要 DSH 源码根目录，当前为 ${name}@${version}。`)
  const release = releases.get(version)
  if (!release) throw new Error(`Office WASM 不支持 DSH 版本 ${version}，仅支持 ${[...releases.keys()].join('、')}。`)
  const provider = JSON.parse(readFileSync(join(root, 'packages/document/office-kit/package.json'), 'utf8'))
  const declared = provider.dependencies?.['@deepseek-ai/libreoffice-kit']
  if (declared !== release.kitVersion) {
    throw new Error(`DSH ${version} 需要 Office Kit ${release.kitVersion}，源码声明为 ${declared}。`)
  }
  return release
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { check: { type: 'boolean' }, 'check-build': { type: 'boolean' }, 'check-package': { type: 'string' }, help: { type: 'boolean' } },
    allowPositionals: true,
  })
  if (values.help) return console.log(usage)
  if (positionals.length !== 1 || [values.check, values['check-build'], values['check-package']].filter(Boolean).length > 1) throw new Error(usage)

  const root = realpathSync(positionals[0])
  const release = sourceRelease(root)

  if (values['check-package']) {
    await checkPackage(root, realpathSync(values['check-package']))
    return
  }

  function apply(patch, ...flags) {
    // An extracted source tree can sit inside a separate build repository.
    const result = spawnSync('git', ['apply', ...flags, '-'], {
      cwd: root, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(root) },
      input: patch, encoding: 'utf8',
    })
    if (result.error) throw result.error
    return result
  }

  const pending = []
  for (const file of [release.patch, 'electron-asar.patch']) {
    const patch = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const check = apply(patch, '--check')
    if (check.status === 0) pending.push(patch)
    else if (apply(patch, '--reverse', '--check').status !== 0) {
      throw new Error(`${file} 与当前源码不匹配。\n${check.stderr.trim()}`)
    }
  }

  if (values.check) {
    console.log(pending.length ? 'Office WASM 补丁可应用。' : 'Office WASM 补丁已应用。')
    return
  }
  if (pending.length) {
    if (values['check-build']) throw new Error('请去掉 --check-build，应用 Office WASM 补丁并自动验证。')
    const result = apply(pending.join(''))
    if (result.status !== 0) throw new Error(result.stderr.trim() || 'git apply 执行失败。')
  }
  console.log('Office WASM 补丁已就绪，开始验证。')
  await checkBuild(root, release.kitVersion)
}

async function verifyEngine(dir) {
  const pkgPath = join(dir, 'package.json')
  if (!existsSync(pkgPath)) throw new Error(`缺少 ${engineName}@0.2.4，请按 Windows 打包说明将离线包解压到 ${dir}`)
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8'))
  if (pkg.name !== engineName || pkg.version !== '0.2.4') throw new Error(`需要 ${engineName}@0.2.4：${pkgPath}`)
  const manifest = await readFile(join(dir, 'prebuilds.json'))
  if (createHash('sha256').update(manifest).digest('hex') !== manifestDigest) throw new Error('WASM 0.2.4 引擎清单校验失败。')
  for (const [file, digest] of Object.entries(JSON.parse(manifest).files)) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(join(dir, file))) hash.update(chunk)
    if (hash.digest('hex') !== digest) throw new Error(`WASM 文件校验失败：${file}`)
  }
}

// discoverRuntime() reports the Kit version. verifyEngine separately checks the engine files.
function verifyWasmRuntime(runtime, kitVersion) {
  if (runtime?.backend !== 'wasm' || runtime.version !== kitVersion) {
    throw new Error(`需要 Office Kit ${kitVersion} 使用 WASM，实际为 ${runtime?.version} / ${runtime?.backend}。`)
  }
}

async function checkBuild(root, kitVersion) {
  const provider = createRequire(join(root, 'packages/document/office-kit/package.json'))
  const installed = provider('@deepseek-ai/libreoffice-kit/package.json').version
  if (installed !== kitVersion) throw new Error(`需要 Office Kit ${kitVersion}，当前安装的是 ${installed}。`)
  const dir = join(root, 'node_modules', engineName)
  await verifyEngine(dir)
  const desktop = createRequire(join(root, 'apps/desktop/package.json'))
  const builder = createRequire(desktop.resolve('app-builder-lib/package.json'))
  const asar = builder('@electron/asar')
  const bin = process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron'
  // Reading the package entry would attempt a network download if Electron is missing.
  const dist = process.env.ELECTRON_OVERRIDE_DIST_PATH || join(dirname(desktop.resolve('electron/package.json')), 'dist')
  const electron = join(dist, bin)
  if (!existsSync(electron)) throw new Error(`请将 ELECTRON_OVERRIDE_DIST_PATH 指向已解压的 Electron 分发目录。当前缺少：${electron}`)

  const temp = await mkdtemp(join(tmpdir(), 'dsh-wasm-check-'))
  try {
    const staging = join(temp, 'app')
    await mkdir(staging)
    await writeFile(join(staging, 'package.json'), '{"private":true}')
    await cp(dir, join(staging, 'node_modules', engineName), { recursive: true, dereference: true })
    const archive = join(temp, 'app.asar')
    await asar.createPackageWithOptions(staging, archive, { unpack: '**/*' })
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    delete env.ELECTRON_NO_ASAR
    delete env.NODE_OPTIONS
    execFileSync(electron, [fileURLToPath(import.meta.url), '--electron-probe', root, temp], {
      env,
      stdio: 'inherit', windowsHide: true, timeout: 180_000,
    })
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
  console.log(`PASS Office WASM 0.2.4 / Kit ${kitVersion}，已验证补丁、引擎文件、Electron 归档读取、Word/PPT 转 PDF 和 Excel 重算。`)
}

// Inspect both the ASAR index and the physical WASM assets shipped by electron-builder.
async function checkPackage(root, application) {
  const resources = join(application, 'resources')
  const desktop = createRequire(join(root, 'apps/desktop/package.json'))
  const builder = createRequire(desktop.resolve('app-builder-lib/package.json'))
  const asar = builder('@electron/asar')
  const entries = asar.listPackage(join(resources, 'app.asar')).map(name => name.replaceAll('\\', '/'))
  if (entries.some(name => /\/(?:dsoffice(?:\.exe)?$|libreoffice-kit-(?!wasm(?:\/|$))[^/]+(?:\/|$))/i.test(name))) {
    throw new Error('成品包含原生 Office 引擎。')
  }
  const runtime = join(resources, 'app.asar.unpacked/dsh/node_modules')
  const installed = await readdir(join(runtime, '@deepseek-ai'))
  if (installed.some(name => name.startsWith('libreoffice-kit-') && name !== 'libreoffice-kit-wasm')) {
    throw new Error('成品的解包目录中包含原生 Office 引擎。')
  }
  await verifyEngine(join(runtime, engineName))
  const temp = await mkdtemp(join(tmpdir(), 'dsh-wasm-package-'))
  try {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: temp }
    for (const name of ['ELECTRON_NO_ASAR', 'NODE_OPTIONS', 'NODE_PATH']) delete env[name]
    execFileSync(join(application, 'DeepSeek Harness.exe'), [fileURLToPath(import.meta.url), '--package-probe', root, temp, resources], {
      env, stdio: 'inherit', windowsHide: true, timeout: 180_000,
    })
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

// Electron opens the temporary archive with the same resolver used by the desktop Office service.
async function probeArchive(root, out, resources) {
  const { kitVersion } = sourceRelease(root)
  const desktop = createRequire(join(root, 'apps/desktop/package.json'))
  const expected = desktop('electron/package.json').version
  if (process.versions.electron !== expected) throw new Error(`预检需使用构建依赖的 Electron ${expected}，实际为 ${process.versions.electron}。`)
  const samples = join(root, 'scripts/fixtures/office-render')
  if (resources) {
    const local = createRequire(join(resources, 'app.asar/dsh/package.json'))
    const load = name => import(pathToFileURL(local.resolve(name)).href)
    const { Context } = await load('@deepseek-ai/cordis')
    const { default: OfficeKit } = await load('@deepseek-ai/dsh-office-kit')
    const ctx = new Context()
    try {
      await ctx.plugin(OfficeKit, { outputDirectory: resolve(out, 'office-output') })
      const service = ctx.officeKit
      const selected = await service.discoverRuntime()
      verifyWasmRuntime(selected, kitVersion)
      function source(key, bytes) {
        return { key, version: '1', bytes: bytes.length, read: async () => ({ bytes, version: '1' }) }
      }
      for (const extension of ['docx', 'pptx']) {
        const input = await readFile(join(samples, 'color-blocks.' + extension))
        const result = await service.convert({ extension, priority: 'foreground', source: source(extension, input) })
        if (!Buffer.from(result.pdf).subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error(extension + ' 转 PDF 失败。')
      }
      await testFormula(samples, local, async input => {
        const result = await service.recalculate({ extension: 'xlsx', format: 'xlsx', source: source('formula', input),
          output: { owner: 'probe', name: 'formula.xlsx' } })
        return readFile(result.path)
      })
    } finally {
      await ctx.fiber.dispose()
    }
    return
  }
  const provider = createRequire(join(root, 'packages/document/office-kit/package.json'))
  const kit = await import(pathToFileURL(provider.resolve('@deepseek-ai/libreoffice-kit')).href)
  const { createEnginePackageResolver } = await import(pathToFileURL(join(root, 'packages/document/office-kit/src/locate.ts')).href)
  const options = { resolveEnginePackage: createEnginePackageResolver(join(out, 'app.asar', 'package.json')) }
  const runtime = await kit.discoverRuntime(options)
  verifyWasmRuntime(runtime, kitVersion)
  const converter = await kit.createConverter(options)
  try {
    for (const ext of ['docx', 'pptx']) {
      const outputPath = join(out, ext + '.pdf')
      const result = await converter.render({ inputPath: join(samples, 'color-blocks.' + ext), outputPath })
      const bytes = await readFile(outputPath)
      if (result.backend !== 'wasm' || !(result.pageCount > 0) || bytes.subarray(0, 5).toString() !== '%PDF-') {
        throw new Error(`Office WASM 预检失败：${ext} 转 PDF`)
      }
    }

    await testFormula(samples, provider, async input => {
      const inputPath = join(out, 'formula.xlsx')
      const outputPath = join(out, 'recalculated.xlsx')
      await writeFile(inputPath, input)
      const result = await converter.recalculate({ inputPath, outputPath })
      if (result.backend !== 'wasm') throw new Error('Excel 重算未使用 WASM。')
      return readFile(outputPath)
    })
  } finally {
    await converter.dispose()
  }
}

async function testFormula(samples, provider, recalculate) {
  // A stale cached value distinguishes recalculation from simply copying the input.
  const { zipSync, unzipSync, strFromU8, strToU8 } = createRequire(provider.resolve('@deepseek-ai/libreoffice-kit'))('fflate')
  const files = unzipSync(await readFile(join(samples, 'color-blocks.xlsx')))
  const sheet = 'xl/worksheets/sheet1.xml'
  const xml = strFromU8(files[sheet]).replace(/<c r="B2"[^>]*>[\s\S]*?<\/c>/, '<c r="B2"><f>40+2</f><v>0</v></c>')
  if (!xml.includes('<f>40+2</f><v>0</v>')) throw new Error('无法准备 Excel 重算样例。')
  files[sheet] = strToU8(xml)
  const updated = strFromU8(unzipSync(await recalculate(zipSync(files)))[sheet])
  const cell = updated.match(/<c\b[^>]*\br="B2"[^>]*>([\s\S]*?)<\/c>/)?.[1] ?? ''
  if (!/<f\b[^>]*>40\+2<\/f>/.test(cell) || !cell.includes('<v>42</v>')) {
    throw new Error('Excel 重算未保留公式或未将缓存值从 0 更新到 42。')
  }
}

try {
  if (process.argv[2] === '--package-probe' && process.versions.electron && process.argv.length === 6) {
    await probeArchive(process.argv[3], process.argv[4], process.argv[5])
    console.log('PASS 桌面成品：DSH Office 服务选中 WASM 0.2.4，Word/PPT 导出 PDF，Excel 重算为 42。')
  } else if (process.argv[2] === '--electron-probe') {
    if (!process.versions.electron || process.argv.length !== 5) throw new Error(usage)
    await probeArchive(process.argv[3], process.argv[4])
  } else {
    await main()
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
