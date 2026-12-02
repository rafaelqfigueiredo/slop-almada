import assert from 'node:assert/strict';
import test from 'node:test';
import { rankPlaces, dedupeByWikidata } from '../tools/build-places.mjs';

const place = (name, sitelinks, extra = {}) => ({ name, sitelinks, ...extra });

test('places rank by Wikipedia language count, then curated landmarks, then name', () => {
  const ranked = rankPlaces([
    place('Igreja de Santiago', 1),
    place('Jardim do Rio', 0, { curated: true }),
    place('Cristo Rei', 18, { curated: true }),
    place('Aqueduto', 0),
    place('Castelo de Almada', 3),
    place('Casa da Cerca', 1, { curated: true })
  ]);
  assert.deepEqual(ranked.map((p) => p.name), ['Cristo Rei', 'Castelo de Almada', 'Casa da Cerca', 'Igreja de Santiago', 'Jardim do Rio', 'Aqueduto']);
  assert.deepEqual(ranked.map((p) => p.rank), [1, 2, 3, 4, 5, 6]);
});

test('ties keep Portuguese alphabetical order', () => {
  const ranked = rankPlaces([place('Óptica', 1), place('Ermida', 1), place('Álamo', 1)]);
  assert.deepEqual(ranked.map((p) => p.name), ['Álamo', 'Ermida', 'Óptica']);
});

test('one place described twice keeps the curated entry', () => {
  const merged = dedupeByWikidata([
    place('Santuário Nacional de Cristo Rei', 0, { wikidata: 'Q805446' }),
    place('Cristo Rei', 0, { wikidata: 'Q805446', curated: true }),
    place('Fonte da Pipa', 0)
  ]);
  assert.deepEqual(merged.map((p) => p.name).sort(), ['Cristo Rei', 'Fonte da Pipa']);
});
