// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 照片：算文件摘要、读拍摄时间（EXIF）、按命名规则复制进数据目录。
// 命名规则：照片/YYYY-MM-DD/HHMM_类别_序号.jpg，保存原图。
// 序号从 01 起：同一个日期、同一时分、同一类别的第几张。扩展名跟原文件（原图不是 jpg 时不改写它的内容）。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { wallToIso } = require('./time');
const { DataError } = require('./datadir');

const KNOWN_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.gif', '.bmp', '.tif', '.tiff'];

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function hashFile(file) {
  return sha256(fs.readFileSync(file));
}

// 在 TIFF 结构里找某个标签。ASCII 类型返回字符串，长整数返回数值，找不到返回 null。
function findTag(buf, tiff, ifd, tag, u16, u32) {
  if (ifd + 2 > buf.length) return null;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > buf.length) return null;
    if (u16(e) !== tag) continue;
    const type = u16(e + 2);
    const count = u32(e + 4);
    if (type === 2) {
      const off = count <= 4 ? e + 8 : tiff + u32(e + 8);
      let s = '';
      for (let k = 0; k < count && off + k < buf.length; k++) {
        const c = buf[off + k];
        if (!c) break;
        s += String.fromCharCode(c);
      }
      return s;
    }
    return u32(e + 8);
  }
  return null;
}

// 读 JPEG 的拍摄时间（EXIF DateTimeOriginal）。返回 YYYY-MM-DDTHH:mm:ss+HH:MM 或 null。
// EXIF 里没有时区，按本机当地时间理解。
function exifDateTimeOriginal(buf) {
  if (!buf || buf.length < 12 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let off = 2;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xff) return null;
    const marker = buf[off + 1];
    if (marker === 0xda || marker === 0xd9) return null;
    const size = buf.readUInt16BE(off + 2);
    if (marker === 0xe1 && buf.toString('latin1', off + 4, off + 10) === 'Exif\0\0') {
      const tiff = off + 10;
      const little = buf.toString('latin1', tiff, tiff + 2) === 'II';
      const u16 = (o) => (little ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
      const u32 = (o) => (little ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
      if (u16(tiff + 2) !== 42) return null;
      const exifIfd = findTag(buf, tiff, tiff + u32(tiff + 4), 0x8769, u16, u32);
      if (exifIfd === null) return null;
      const text = findTag(buf, tiff, tiff + exifIfd, 0x9003, u16, u32);
      const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(text || ''));
      if (!m) return null;
      return wallToIso(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]);
    }
    off += 2 + size;
  }
  return null;
}

// 查一张照片的拍摄时间。只读，不复制。
function photoTime(file) {
  if (!fs.existsSync(file)) return { ok: false, code: 'photo_not_found', file };
  const buf = fs.readFileSync(file);
  const time = exifDateTimeOriginal(buf);
  return { ok: true, file, sha256: sha256(buf), 字节: buf.length, 拍摄时间: time, 说明: time ? '来自 EXIF，按本机当地时间理解' : '文件里没有拍摄时间（不是 JPEG，或者没有 EXIF）' };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

// 给一张照片定名字和位置，先不复制。offset 是同一批里排在它前面的照片数（它们还没落盘，名字要先留出来）。
// 返回 { src, dest, 相对路径, sha256, 字节 }
function planPhoto(dataDir, src, info, offset) {
  const cat = info && info.类别;
  if (typeof cat !== 'string' || !cat || cat.includes('/') || cat.includes('\\') || cat.includes('..') || /[\x00-\x1f]/.test(cat)) {
    throw new DataError('invalid_photo_category', '照片类别不能含路径分隔符或 .. 等字符', { 类别: cat === undefined ? null : cat });
  }
  const buf = fs.readFileSync(src);
  const dir = path.join(dataDir, '照片', info.date);
  const prefix = `${info.hhmm}_${cat}_`;
  const prefixRe = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let max = 0;
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      const m = new RegExp('^' + prefixRe + '(\\d+)').exec(name);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  const extRaw = path.extname(src).toLowerCase();
  const ext = KNOWN_EXT.includes(extRaw) ? extRaw : '.jpg';
  let seq = max + 1 + (offset || 0);
  let name;
  do {
    name = `${prefix}${pad2(seq)}${ext}`;
    seq++;
  } while (fs.existsSync(path.join(dir, name)));
  const dest = path.join(dir, name);
  const relToDir = path.relative(path.resolve(dir), path.resolve(dest));
  if (relToDir.startsWith('..') || path.isAbsolute(relToDir)) {
    throw new DataError('invalid_photo_category', '照片目标路径越出了日期目录', { 类别: cat });
  }
  return { src, dest, 相对路径: `照片/${info.date}/${name}`, sha256: sha256(buf), 字节: buf.length };
}

// 按 planPhoto 定好的位置复制原图
function commitPhoto(plan) {
  fs.mkdirSync(path.dirname(plan.dest), { recursive: true });
  fs.copyFileSync(plan.src, plan.dest);
}

// 数据目录里的相对路径 → 绝对路径
function absPhotoPath(dataDir, rel) {
  return path.join(dataDir, ...String(rel).split('/'));
}

module.exports = { sha256, hashFile, exifDateTimeOriginal, photoTime, planPhoto, commitPhoto, absPhotoPath, KNOWN_EXT };
