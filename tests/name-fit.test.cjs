const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { fitName } = loadModule(readFileSync(join(__dirname, '../js/name-fit.js'), 'utf8'));
const measure = (text) => text.length * 10;
const widest = ({ lines, scale }) => Math.max(...lines.map(measure)) * scale;

test('short names stay on one line at full size, in capitals with their diacritics', () => {
  const fit = fitName('Pastelaria São João', measure, { maxWidth: 400 });
  assert.deepEqual([...fit.lines], ['PASTELARIA SÃO JOÃO']);
  assert.equal(fit.scale, 1);
  assert.equal(fitName('Açougue Conceição', measure, { maxWidth: 400 }).lines[0], 'AÇOUGUE CONCEIÇÃO');
});

test('a name a little too long shrinks on one line', () => {
  const fit = fitName('Mercearia do Bairro Antigo', measure, { maxWidth: 220 });
  assert.equal(fit.lines.length, 1);
  assert.ok(fit.scale < 1 && fit.scale >= 0.62);
  assert.ok(widest(fit) <= 220 + 1e-9);
});

test('a long name wraps on two balanced lines that fit', () => {
  const fit = fitName('Clínica Dentária Santa Maria da Feira', measure, { maxWidth: 220 });
  assert.equal(fit.lines.length, 2);
  assert.ok(widest(fit) <= 220 + 1e-9);
  assert.ok(Math.abs(measure(fit.lines[0]) - measure(fit.lines[1])) <= 120);
});

test('subtitles and company suffixes are dropped before the name is cut', () => {
  const fit = fitName('Arranjos Center - Arranjos de Roupa e Costura', measure, { maxWidth: 160 });
  assert.equal(fit.lines.join(' '), 'ARRANJOS CENTER');
  assert.equal(fitName('Casa Silva, Lda', measure, { maxWidth: 400 }).lines[0], 'CASA SILVA, LDA');
  assert.equal(fitName('Casa Silva Irmãos Lda', measure, { maxWidth: 130 }).lines.join(' '), 'CASA SILVA IRMÃOS');
});

test('a name that cannot fit is cut with an ellipsis and still fits', () => {
  const fit = fitName('Supercalifragilisticoespialidosoextraordinario', measure, { maxWidth: 200 });
  assert.equal(fit.lines.length, 1);
  assert.ok(fit.lines[0].endsWith('…'));
  assert.ok(widest(fit) <= 200 + 1e-9);
});
