import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
await mkdir(dist, { recursive: true });
const output = join(dist, 'lita-codec.wasm');
const compiler = join(root, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
const compilerArgs = [join(root, 'core.ts'), '--outFile', output, '--runtime', 'stub', '--optimizeLevel', '3', '--shrinkLevel', '2', '--converge', '--noAssert', '--initialMemory', '128', '--maximumMemory', '128', '--use', 'abort=core/abort'];
const result = spawnSync(process.execPath, [compiler, ...compilerArgs], { cwd: root, encoding: 'utf8' });
if (result.status !== 0) throw new Error(result.stderr || result.stdout || `asc exited ${result.status}`);
if (result.stderr) process.stderr.write(result.stderr);
const bytes = await readFile(output);
const module = await WebAssembly.compile(bytes);
const imports = WebAssembly.Module.imports(module);
if (imports.length) throw new Error(`unexpected runtime imports: ${JSON.stringify(imports)}`);
const { version } = JSON.parse(await readFile(join(root, 'node_modules', 'assemblyscript', 'package.json'), 'utf8'));
const metadata = {
  format: 'lita-wasm-prototype-build-v1', compiler: `AssemblyScript ${version}`,
  flags: compilerArgs.slice(1).map(value => value === output ? 'dist/lita-codec.wasm' : value),
  moduleBytes: bytes.length, moduleSha256: createHash('sha256').update(bytes).digest('hex'),
  imports, exports: WebAssembly.Module.exports(module),
  initialMemoryPages: 128, maximumMemoryPages: 128, arenaBase: 65536, tokenBytes: 16, maxDepth: 64,
  sourceSha256: createHash('sha256').update(await readFile(join(root, 'core.ts'))).digest('hex'),
};
await writeFile(join(dist, 'build-info.json'), `${JSON.stringify(metadata, null, 2)}\n`);
console.log(JSON.stringify(metadata, null, 2));
