/**
 * 回归测试：大量小文件导出不再触发 EMFILE（2026-12-05）
 *
 * 背景：导出备份含缩略图/素材时，旧版 writeZip 在循环里对每个条目立刻 createReadStream，
 * 一次导出 12071 个文件 → Windows 句柄耗尽 → 未处理的 stream 'error' → 服务进程直接退出，
 * 前端报「无法连接后端服务」。
 *
 * 用法：node scripts/test-zip-emfile.mjs [文件数]
 *   默认 12000（超过 Windows CRT 默认 8192 句柄上限，旧实现必崩）；可用 BACKUP_EMFILE_FILES 覆盖。
 *
 * 覆盖：
 *   1) 大量文件（>8192）导出完成、条目数正确、zip 可被 scanZip 读回；
 *   2) 单个文件读不到 → writeZip 以 ZipError reject，进程不退出，后续导出仍正常；
 *   3) 中途取消 → 以 ZipCanceledError reject（不能被吞成普通错误）。
 * 纯 zip 层，不启动服务、不碰真实 data/。
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip, scanZip, ZipError, ZipCanceledError } from '../server/zip.mjs';

const COUNT = Number(process.argv[2] || process.env.BACKUP_EMFILE_FILES || 12_000);
const DIR = mkdtempSync(join(tmpdir(), 'zip-emfile-'));
let pass = 0;
let fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) pass++;
  else fail++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`);
};
const section = (t) => console.log(`\n── ${t} ──`);

/** 造 COUNT 个 ~256B 小文件，分散在 40 个子目录里 */
function makeFiles() {
  const files = [];
  const perDir = 300;
  for (let i = 0; i < COUNT; i++) {
    const d = join(DIR, 'src', String(Math.floor(i / perDir)).padStart(3, '0'));
    if (i % perDir === 0) mkdirSync(d, { recursive: true });
    const p = join(d, `t${i}.webp`);
    writeFileSync(p, Buffer.alloc(256, i % 251));
    files.push(p);
  }
  return files;
}

const t0 = Date.now();
try {
  section(`造 ${COUNT} 个小文件`);
  const files = makeFiles();
  console.log(`  ${files.length} 个文件，${((Date.now() - t0) / 1000).toFixed(1)}s，${DIR}`);

  section('① 大量文件导出（旧实现会 EMFILE 崩进程）');
  let progress = { bytesDone: 0, filesDone: 0 };
  const entries = files.map((p, i) => ({
    name: `thumbs/t${i}.webp`,
    path: p,
    compress: i % 2 === 0, // 一半 store（走 options.size），一半 deflate
  }));
  entries.push({ name: 'manifest.json', data: JSON.stringify({ count: COUNT }) });

  const zipPath = join(DIR, 'out', 'backup.zip');
  const r = await writeZip(zipPath, entries, {
    onProgress: (p) => { progress = p; },
  });
  const st = statSync(zipPath);
  check('导出完成', r.filesDone === COUNT + 1, `filesDone=${r.filesDone}`);
  check('字节数 > 0', r.bytesDone > 0 && r.size === st.size, `size=${r.size}`);
  check('进度回调拿到最终值', progress.filesDone === COUNT + 1);

  const scan = await scanZip(zipPath);
  check('scanZip 条目数正确', scan.names.length === COUNT + 1, `entries=${scan.names.length}`);
  check('scanZip 里没有目录条目', scan.names.every((n) => !n.endsWith('/')));

  section('② 单文件读不到：只让任务失败，不崩进程');
  const badPath = join(DIR, 'nope', 'missing.webp');
  let badErr = null;
  try {
    await writeZip(join(DIR, 'out', 'bad.zip'), [
      { name: 'ok.txt', data: 'hello' },
      { name: 'thumbs/x.webp', path: badPath, compress: true },
    ]);
  } catch (e) {
    badErr = e;
  }
  check('以错误 reject', !!badErr, badErr ? badErr.name + ': ' + badErr.message : '没有抛错');
  check('错误类型是 ZipError', badErr instanceof ZipError);

  // ②b statSync 过得去、真正 open/read 时才失败（目录）——这条走的是惰性流的 error 收敛
  let streamErr = null;
  try {
    await writeZip(join(DIR, 'out', 'dir.zip'), [
      { name: 'ok.txt', data: 'hello' },
      { name: 'thumbs/dir.webp', path: DIR, compress: true },
    ]);
  } catch (e) {
    streamErr = e;
  }
  check('读取期失败也能收敛成 ZipError', streamErr instanceof ZipError,
    streamErr ? streamErr.name + ': ' + streamErr.message.slice(0, 80) : '没有抛错');

  const again = await writeZip(join(DIR, 'out', 'after.zip'), [{ name: 'a.txt', data: 'still alive' }]);
  check('进程存活，后续导出正常', again.filesDone === 1);

  section('③ 中途取消：抛 ZipCanceledError');
  let cancelErr = null;
  try {
    await writeZip(join(DIR, 'out', 'cancel.zip'), entries, {
      shouldCancel: () => false,
    });
    // 上面不取消，正常完成；再跑一次带取消的
  } catch (e) {
    cancelErr = e;
  }
  check('不取消时正常完成', !cancelErr);
  let canceled = null;
  let n = 0;
  try {
    await writeZip(join(DIR, 'out', 'cancel2.zip'), entries, {
      shouldCancel: () => ++n > 20,
    });
  } catch (e) {
    canceled = e;
  }
  check('取消时以 ZipCanceledError reject', canceled instanceof ZipCanceledError,
    canceled ? canceled.name : '没有抛错');
} catch (e) {
  fail++;
  console.log(`  FAIL  未预期的错误：${e?.stack || e}`);
} finally {
  try {
    rmSync(DIR, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  console.log(`\n结果：${pass} 通过 / ${fail} 失败（${((Date.now() - t0) / 1000).toFixed(1)}s）`);
  process.exit(fail ? 1 : 0);
}
