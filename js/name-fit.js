const SUBTITLE_BREAK = /\s+[-–|]\s+|\s*[,(]\s*/;
const COMPANY_SUFFIX = /[\s,]+(lda\.?|unipessoal|s\.?a\.?)$/i;
const SINGLE_LINE_MIN_SCALE = 0.62;
const TWO_LINE_SCALE = 0.5;
const TWO_LINE_MIN_SCALE = 0.36;
const ELLIPSIS = '…';

const normalize = (name) => name.replace(/\s+/g, ' ').trim().toLocaleUpperCase('pt-PT');

function shortenings(text) {
  const variants = [text];
  const withoutSuffix = text.replace(COMPANY_SUFFIX, '');
  if (withoutSuffix && withoutSuffix !== text) variants.push(withoutSuffix);
  const head = withoutSuffix.split(SUBTITLE_BREAK)[0].trim();
  if (head && !variants.includes(head)) variants.push(head);
  return variants;
}

function balancedSplit(text, measure) {
  const words = text.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const width = Math.max(measure(lines[0]), measure(lines[1]));
    if (!best || width < best.width) best = { lines, width };
  }
  return best;
}

function truncate(text, measure, maxWidth, minScale) {
  let cut = text;
  while (cut.length > 1 && measure(cut + ELLIPSIS) * minScale > maxWidth) cut = cut.slice(0, -1).trimEnd();
  return cut + ELLIPSIS;
}

export function fitName(name, measure, { maxWidth, minScale = SINGLE_LINE_MIN_SCALE } = {}) {
  const forms = shortenings(normalize(name));
  for (const form of forms) {
    const scale = Math.min(1, maxWidth / measure(form));
    if (scale >= minScale) return { lines: [form], scale };
  }
  for (const form of forms) {
    const split = form.includes(' ') ? balancedSplit(form, measure) : null;
    if (!split) continue;
    const scale = Math.min(TWO_LINE_SCALE, maxWidth / split.width);
    if (scale >= TWO_LINE_MIN_SCALE) return { lines: split.lines, scale };
  }
  const shortest = forms[forms.length - 1];
  const split = shortest.includes(' ') ? balancedSplit(shortest, measure) : null;
  if (split) {
    const lines = split.lines.map((line) => measure(line) * TWO_LINE_MIN_SCALE > maxWidth ? truncate(line, measure, maxWidth, TWO_LINE_MIN_SCALE) : line);
    return { lines, scale: TWO_LINE_MIN_SCALE };
  }
  return { lines: [truncate(shortest, measure, maxWidth, minScale)], scale: minScale };
}
