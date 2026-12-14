import fs from 'node:fs';
import zlib from 'node:zlib';

function decodeXmlEntities(text) {
  if (!text || !text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, entity) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        if (entity.startsWith('#x')) {
          return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
        }
        return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    }
  });
}

function readZipCentralDirectory(fd, fileSize) {
  const tailLen = Math.min(fileSize, 65536 + 22);
  const tailBuf = Buffer.allocUnsafe(tailLen);
  fs.readSync(fd, tailBuf, 0, tailLen, fileSize - tailLen);

  let eocdPos = -1;
  for (let i = tailLen - 22; i >= 0; i -= 1) {
    if (tailBuf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) {
    throw new Error('Invalid XLSX/ZIP archive: End of Central Directory not found');
  }

  const cdSize = tailBuf.readUInt32LE(eocdPos + 12);
  const cdOffset = tailBuf.readUInt32LE(eocdPos + 16);
  const cdBuf = Buffer.allocUnsafe(cdSize);
  fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

  const entries = new Map();
  let pos = 0;
  while (pos + 46 <= cdSize) {
    if (cdBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const compressionMethod = cdBuf.readUInt16LE(pos + 10);
    const compressedSize = cdBuf.readUInt32LE(pos + 20);
    const fileNameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);
    const fileName = cdBuf.toString('utf8', pos + 46, pos + 46 + fileNameLen);

    entries.set(fileName, {
      fileName,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
    });
    pos += 46 + fileNameLen + extraLen + commentLen;
  }

  return entries;
}

function getEntryDataSpan(fd, entry) {
  const lhBuf = Buffer.allocUnsafe(30);
  fs.readSync(fd, lhBuf, 0, 30, entry.localHeaderOffset);
  if (lhBuf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`Invalid local header for ZIP entry ${entry.fileName}`);
  }
  const fileNameLen = lhBuf.readUInt16LE(26);
  const extraLen = lhBuf.readUInt16LE(28);
  const start = entry.localHeaderOffset + 30 + fileNameLen + extraLen;
  return {
    start,
    end: start + entry.compressedSize - 1,
    compressionMethod: entry.compressionMethod,
  };
}

function createEntryStream(filePath, span) {
  const rawStream = fs.createReadStream(filePath, {
    start: span.start,
    end: span.end,
    highWaterMark: 256 * 1024,
  });
  if (span.compressionMethod === 0) return rawStream;
  if (span.compressionMethod === 8) {
    return rawStream.pipe(zlib.createInflateRaw({ chunkSize: 256 * 1024 }));
  }
  throw new Error(`Unsupported ZIP compression method ${span.compressionMethod}`);
}

async function readSharedStringsIfPresent(filePath, fd, entries) {
  const ssEntry = entries.get('xl/sharedStrings.xml');
  if (!ssEntry) return null;

  const span = getEntryDataSpan(fd, ssEntry);
  const stream = createEntryStream(filePath, span);
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  const xml = Buffer.concat(chunks).toString('utf8');
  const out = [];
  const siRegex = /<si>([\s\S]*?)<\/si>/g;
  const tRegex = /<t(?: [^>]*)?>([\s\S]*?)<\/t>/g;
  let siMatch;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    let text = '';
    let tMatch;
    tRegex.lastIndex = 0;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      text += decodeXmlEntities(tMatch[1]);
    }
    out.push(text);
  }
  return out;
}

function parseRowCells(rowBodyXml, sharedStrings) {
  const cells = {};
  const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let match;
  while ((match = cellRegex.exec(rowBodyXml)) !== null) {
    const attrs = match[1];
    const body = match[2];
    if (!body) continue;

    const refMatch = /\br="([A-Z]+)\d+"/.exec(attrs);
    if (!refMatch) continue;
    const col = refMatch[1];
    const typeMatch = /\bt="([^"]+)"/.exec(attrs);
    const cellType = typeMatch ? typeMatch[1] : null;

    if (cellType === 'inlineStr') {
      const tMatches = body.match(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g);
      if (tMatches && tMatches.length > 0) {
        let val = '';
        for (const tm of tMatches) {
          const inner = tm.replace(/^<t(?: [^>]*)?>/, '').replace(/<\/t>$/, '');
          val += decodeXmlEntities(inner);
        }
        cells[col] = val;
      }
    } else if (cellType === 's' && sharedStrings) {
      const vMatch = /<v>(\d+)<\/v>/.exec(body);
      if (vMatch) {
        cells[col] = sharedStrings[Number.parseInt(vMatch[1], 10)] ?? '';
      }
    } else if (cellType === 'str') {
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
      if (vMatch) {
        cells[col] = decodeXmlEntities(vMatch[1]);
      }
    } else {
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
      if (vMatch) {
        cells[col] = decodeXmlEntities(vMatch[1]);
      }
    }
  }
  return cells;
}

/**
 * Streams rows from the first worksheet (or named worksheet entry) of an XLSX file
 * with minimal memory usage. Yields plain objects keyed by header column names.
 */
export async function* streamXlsxRows(filePath, sheetEntryName = 'xl/worksheets/sheet1.xml') {
  const fd = fs.openSync(filePath, 'r');
  let span;
  let sharedStrings = null;

  try {
    const { size } = fs.fstatSync(fd);
    const entries = readZipCentralDirectory(fd, size);
    const sheetEntry = entries.get(sheetEntryName);
    if (!sheetEntry) {
      throw new Error(`Worksheet ${sheetEntryName} not found in ${filePath}`);
    }
    span = getEntryDataSpan(fd, sheetEntry);
    sharedStrings = await readSharedStringsIfPresent(filePath, fd, entries);
  } finally {
    fs.closeSync(fd);
  }

  const stream = createEntryStream(filePath, span);
  stream.setEncoding('utf8');

  let headersByCol = null;
  let buffer = '';

  for await (const chunk of stream) {
    buffer += chunk;
    let searchFrom = 0;

    while (true) {
      const endIdx = buffer.indexOf('</row>', searchFrom);
      if (endIdx === -1) break;

      const startIdx = buffer.lastIndexOf('<row ', endIdx);
      if (startIdx !== -1 && startIdx >= searchFrom) {
        const gtIdx = buffer.indexOf('>', startIdx);
        if (gtIdx !== -1 && gtIdx < endIdx) {
          const rowBody = buffer.slice(gtIdx + 1, endIdx);
          const colValues = parseRowCells(rowBody, sharedStrings);
          if (!headersByCol) {
            headersByCol = colValues;
          } else {
            const record = {};
            for (const [col, header] of Object.entries(headersByCol)) {
              if (!header) continue;
              record[header] = colValues[col] ?? '';
            }
            yield record;
          }
        }
      }
      searchFrom = endIdx + 6;
    }

    if (searchFrom > 0) {
      buffer = buffer.slice(searchFrom);
    }
  }
}

/**
 * Builds an English or Marathi full name string from FIRST/MIDDLE/LAST parts.
 */
export function buildFullName(first, middle, last, { maxLength = 200, fallback = '' } = {}) {
  const joined = [first, middle, last]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!joined) return fallback;
  return joined.slice(0, maxLength);
}
