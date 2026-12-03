import { SHOPS } from './shop-geodata.js';

export const GENERIC_STOREFRONTS = [
  ['MERCEARIA', 'MERCEARIA'], ['CAFÉ', 'CAFÉ'], ['LIVRARIA', 'LIVROS'], ['PASTELARIA', 'PASTÉIS'],
  ['LAVANDARIA', 'LAVAGEM'], ['FLORISTA', 'FLORES'], ['FERRAGENS', 'FERRAGENS'], ['TASCA', 'TASCA'],
  ['CABELEIREIRO', 'CABELOS'], ['ADEGA', 'VINHOS'], ['FARMÁCIA', 'FARMÁCIA'], ['PADARIA', 'PADARIA'],
  ['PAPELARIA', 'PAPEL'], ['ÓPTICA', 'ÓPTICA'], ['SAPATARIA', 'SAPATOS'], ['MARISQUEIRA', 'MARISCO']
].map(([name, blade]) => ({ name, blade }));
export const GENERIC_ROWS = GENERIC_STOREFRONTS.length;
export const TOTAL_ROWS = 2048; // Room for every named shop and service in shop-geodata.js.
const GRID_CELL = 64;

const registered = [];
const rowByName = new Map();

export const rowToPick = (row) => (row + 0.5) / TOTAL_ROWS;

export function registerShopName(name) {
  if (rowByName.has(name)) return rowByName.get(name);
  if (GENERIC_ROWS + registered.length >= TOTAL_ROWS) return -1;
  registered.push(name);
  const row = GENERIC_ROWS + registered.length - 1;
  rowByName.set(name, row);
  return row;
}

export function shopNameAtRow(row) {
  if (row < GENERIC_ROWS) return GENERIC_STOREFRONTS[row];
  const name = registered[row - GENERIC_ROWS];
  return name === undefined ? null : { name, blade: name };
}

export function registeredRows() {
  return registered.length + GENERIC_ROWS;
}

const grid = new Map();
const cellOf = (x, z) => Math.floor(x / GRID_CELL) + ',' + Math.floor(z / GRID_CELL);
for (const [x, z, name] of SHOPS) {
  const key = cellOf(x, z);
  if (!grid.has(key)) grid.set(key, []);
  grid.get(key).push({ x, z, name });
}

export function shopsNear(x, z, radius) {
  const found = [];
  const x0 = Math.floor((x - radius) / GRID_CELL), x1 = Math.floor((x + radius) / GRID_CELL);
  const z0 = Math.floor((z - radius) / GRID_CELL), z1 = Math.floor((z + radius) / GRID_CELL);
  for (let i = x0; i <= x1; i++) {
    for (let j = z0; j <= z1; j++) {
      for (const shop of grid.get(i + ',' + j) ?? []) if (Math.hypot(shop.x - x, shop.z - z) <= radius) found.push(shop);
    }
  }
  return found;
}
