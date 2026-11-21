// Parses a Woermann Brock price list exported as CSV (from Excel or the POS).
//
// Required columns: sku, name, category, price
// Optional columns: in_stock (yes/no, true/false, 1/0; blank = yes), image_url
// Header names are case-insensitive; common alternatives are accepted.

const HEADER_ALIASES = {
  sku: ['sku', 'code', 'item code', 'barcode', 'product code'],
  name: ['name', 'item name', 'description', 'product', 'product name'],
  category: ['category', 'department', 'dept'],
  price: ['price', 'unit price', 'selling price', 'retail price'],
  in_stock: ['in_stock', 'in stock', 'stock', 'available'],
  image_url: ['image_url', 'image', 'image url', 'photo'],
};
const REQUIRED = ['sku', 'name', 'category', 'price'];
const MAX_ROWS = 5000;

// RFC 4180-style parser: quoted fields, escaped quotes, commas/newlines in quotes.
function parseCsv(text) {
  const src = text.replace(/^﻿/, '');
  const delimiter = detectDelimiter(src);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// Excel in many regional settings exports with semicolons.
function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  return (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
}

function parseBoolean(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === '') return true;
  if (['yes', 'y', 'true', '1', 'in stock', 'available'].includes(v)) return true;
  if (['no', 'n', 'false', '0', 'out of stock', 'unavailable'].includes(v)) return false;
  return null;
}

function parsePrice(value) {
  const cleaned = String(value ?? '').replace(/N\$|NAD|\s/gi, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Number(cleaned);
}

/**
 * Returns { rows, errors }. Row numbers in errors match the spreadsheet
 * (header = row 1), so staff can find and fix them.
 */
function parsePriceList(text) {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], errors: [{ row: 1, error: 'The file has no product rows.' }] };

  const header = table[0].map((h) => h.trim().toLowerCase());
  const index = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    const i = header.findIndex((h) => aliases.includes(h));
    if (i !== -1) index[key] = i;
  }
  const missing = REQUIRED.filter((k) => index[k] === undefined);
  if (missing.length) {
    return { rows: [], errors: [{ row: 1, error: `Missing column(s): ${missing.join(', ')}` }] };
  }
  if (table.length - 1 > MAX_ROWS) {
    return { rows: [], errors: [{ row: 1, error: `Too many rows (max ${MAX_ROWS}). Split the file.` }] };
  }

  const rows = [];
  const errors = [];
  table.slice(1).forEach((cells, i) => {
    const rowNo = i + 2;
    const get = (k) => (index[k] === undefined ? '' : (cells[index[k]] ?? '').trim());
    const price = parsePrice(get('price'));
    const inStock = parseBoolean(get('in_stock'));
    if (price === null) errors.push({ row: rowNo, sku: get('sku'), error: `Price "${get('price')}" is not a valid amount` });
    if (inStock === null) errors.push({ row: rowNo, sku: get('sku'), error: `In-stock value "${get('in_stock')}" not recognised (use yes/no)` });
    rows.push({
      sku: get('sku'),
      name: get('name'),
      category: get('category'),
      price,
      in_stock: inStock,
      image_url: get('image_url') || null,
    });
  });
  return { rows, errors };
}

module.exports = { parseCsv, parsePriceList };
