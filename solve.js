// A fast reader for the csv-reader 1.0.0 format: run(input) answers exactly
// what the reference reads, {columns, rows, errors}, but reads unquoted
// fields with a small per-character scan instead of a regex call per field.
//
// How it stays identical while going faster:
// - an unquoted field is read by a tight charCodeAt loop that slices the
//   field once at its delimiter; a regex call per field costs more than
//   the loop over the field's few characters, and the loop only builds a
//   chunks array when a stray carriage return is actually met;
// - a quoted field is taken with one slice up to its closing quote, found
//   with indexOf, skipping doubled quotes in pairs;
// - the slow, character-by-character work only happens inside quoted fields
//   that span lines, where carriage returns must turn into line feeds and
//   every line inside must be counted.
const COMMA = 0;
const BREAK = 1;
const END = 2;

/** csv-reader 1.0.0's answer for one case's input, {text, header}. */
export function run(input) {
  const text = String(input.text);
  const header = input.header === true;
  const len = text.length;
  const errors = [];
  const rows = [];
  let columns = null;
  let width = -1;

  let pos = 0;
  let line = 1;
  if (text.charCodeAt(0) === 0xfeff) pos = 1;

  let recLine = 1;
  let recRow = null;

  while (true) {
    while (pos < len) {
      const c = text.charCodeAt(pos);
      if (c === 10) {
        pos += 1;
        line += 1;
      } else if (c === 13 && text.charCodeAt(pos + 1) === 10) {
        pos += 2;
        line += 1;
      } else {
        break;
      }
    }
    if (pos >= len) break;

    recLine = line;
    recRow = header && columns === null ? null : rows.length;

    const fields = [];
    let firstQuoted = false;
    let ended;
    do {
      const isQuoted = text.charCodeAt(pos) === 34;
      if (fields.length === 0) firstQuoted = isQuoted;
      if (isQuoted) {
        const f = quoted(pos);
        fields.push(f[0]);
        ended = f[1];
        pos = f[2];
      } else {
        // Unquoted field: scan for the next delimiter one character at a
        // time; a stray CR is dropped, records an error, and the field
        // goes on (only then is a chunks array built).
        let start = pos;
        let cur = pos;
        let chunks = null;
        let value;
        let next;
        for (;;) {
          if (cur >= len) {
            value = chunks === null ? text.slice(start, cur) : chunks.join('') + text.slice(start, cur);
            next = len;
            ended = END;
            break;
          }
          const c = text.charCodeAt(cur);
          if (c === 44) {
            value = chunks === null ? text.slice(start, cur) : chunks.join('') + text.slice(start, cur);
            next = cur + 1;
            ended = COMMA;
            break;
          }
          if (c === 10) {
            value = chunks === null ? text.slice(start, cur) : chunks.join('') + text.slice(start, cur);
            line += 1;
            next = cur + 1;
            ended = BREAK;
            break;
          }
          if (c === 13) {
            if (text.charCodeAt(cur + 1) === 10) {
              value = chunks === null ? text.slice(start, cur) : chunks.join('') + text.slice(start, cur);
              line += 1;
              next = cur + 2;
              ended = BREAK;
              break;
            }
            errors.push({ code: 'stray_cr', line: recLine, row: recRow });
            if (chunks === null) chunks = [text.slice(start, cur)];
            else chunks.push(text.slice(start, cur));
            cur += 1;
            start = cur;
            continue;
          }
          cur += 1;
        }
        fields.push(value);
        pos = next;
      }
    } while (ended === COMMA);

    if (fields.length === 1 && fields[0] === '' && !firstQuoted) continue;

    if (width < 0) width = fields.length;
    if (header && columns === null) {
      columns = fields;
      continue;
    }
    if (fields.length < width) {
      errors.push({ code: 'short_row', line: recLine, row: recRow, fields: fields.length });
      while (fields.length < width) fields.push('');
    } else if (fields.length > width) {
      errors.push({ code: 'long_row', line: recLine, row: recRow, extra: fields.splice(width) });
    }
    rows.push(fields);
  }

  return { columns: header ? (columns ?? []) : null, rows, errors };

  // Reads a quoted field whose opening quote is at `at`. The closing quote
  // is the first quote not doubled; "" inside is one quote, and each
  // carriage return or line feed inside reads as a line feed and counts a
  // line. What follows the closing quote is appended as it stands.
  // Returns [value, how it ended, the next position to read].
  function quoted(at) {
    const open = at;
    let search = at + 1;
    let doubled = false;
    let close = -1;
    for (;;) {
      const qq = text.indexOf('"', search);
      if (qq === -1) break;
      if (text.charCodeAt(qq + 1) === 34) {
        doubled = true;
        search = qq + 2;
        continue;
      }
      close = qq;
      break;
    }
    if (close === -1) {
      // The quote never closes: it is a literal character, and the text
      // after it is read again as an unquoted field.
      errors.push({ code: 'unterminated_quote', line: recLine, row: recRow });
      let start = open + 1;
      let cur = open + 1;
      let chunks = ['"'];
      let value;
      let next;
      let ended2;
      for (;;) {
        if (cur >= len) {
          value = chunks.join('') + text.slice(start, cur);
          next = len;
          ended2 = END;
          break;
        }
        const c = text.charCodeAt(cur);
        if (c === 44) {
          value = chunks.join('') + text.slice(start, cur);
          next = cur + 1;
          ended2 = COMMA;
          break;
        }
        if (c === 10) {
          value = chunks.join('') + text.slice(start, cur);
          line += 1;
          next = cur + 1;
          ended2 = BREAK;
          break;
        }
        if (c === 13) {
          if (text.charCodeAt(cur + 1) === 10) {
            value = chunks.join('') + text.slice(start, cur);
            line += 1;
            next = cur + 2;
            ended2 = BREAK;
            break;
          }
          errors.push({ code: 'stray_cr', line: recLine, row: recRow });
          chunks.push(text.slice(start, cur));
          cur += 1;
          start = cur;
          continue;
        }
        cur += 1;
      }
      return [value, ended2, next];
    }

    let value;
    const nl = text.indexOf('\n', open + 1);
    const cr = text.indexOf('\r', open + 1);
    const first = nl === -1 ? cr : cr === -1 ? nl : nl < cr ? nl : cr;
    const hasNL = first !== -1 && first < close;
    if (hasNL) {
      // The field spans lines: walk it once, turning carriage returns
      // into line feeds and counting every line inside.
      const parts = [];
      let cur = open + 1;
      let seg = cur;
      while (cur < close) {
        const ch = text.charCodeAt(cur);
        if (ch === 34) {
          parts.push(text.slice(seg, cur), '"');
          cur += 2;
          seg = cur;
        } else if (ch === 13) {
          parts.push(text.slice(seg, cur), '\n');
          line += 1;
          cur += text.charCodeAt(cur + 1) === 10 ? 2 : 1;
          seg = cur;
        } else if (ch === 10) {
          parts.push(text.slice(seg, cur), '\n');
          line += 1;
          cur += 1;
          seg = cur;
        } else {
          cur += 1;
        }
      }
      parts.push(text.slice(seg, close));
      value = parts.join('');
    } else if (doubled) {
      value = text.slice(open + 1, close).split('""').join('"');
    } else {
      value = text.slice(open + 1, close);
    }

    const after = close + 1;
    if (after >= len) return [value, END, len];
    const c = text.charCodeAt(after);
    if (c === 44) return [value, COMMA, after + 1];
    if (c === 10) {
      line += 1;
      return [value, BREAK, after + 1];
    }
    if (c === 13 && text.charCodeAt(after + 1) === 10) {
      line += 1;
      return [value, BREAK, after + 2];
    }
    // Junk after the closing quote: read it as an unquoted field with
    // `value` as its head, via the same tight scan.
    let start = after;
    let cur = after;
    let chunks = [value];
    let jvalue;
    let next;
    let ended2;
    for (;;) {
      if (cur >= len) {
        jvalue = chunks.join('') + text.slice(start, cur);
        next = len;
        ended2 = END;
        break;
      }
      const ch = text.charCodeAt(cur);
      if (ch === 44) {
        jvalue = chunks.join('') + text.slice(start, cur);
        next = cur + 1;
        ended2 = COMMA;
        break;
      }
      if (ch === 10) {
        jvalue = chunks.join('') + text.slice(start, cur);
        line += 1;
        next = cur + 1;
        ended2 = BREAK;
        break;
      }
      if (ch === 13) {
        if (text.charCodeAt(cur + 1) === 10) {
          jvalue = chunks.join('') + text.slice(start, cur);
          line += 1;
          next = cur + 2;
          ended2 = BREAK;
          break;
        }
        errors.push({ code: 'stray_cr', line: recLine, row: recRow });
        chunks.push(text.slice(start, cur));
        cur += 1;
        start = cur;
        continue;
      }
      cur += 1;
    }
    if (jvalue.length > value.length) {
      errors.push({ code: 'quote_junk', line: recLine, row: recRow });
    }
    return [jvalue, ended2, next];
  }
}
