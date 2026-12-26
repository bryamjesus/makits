import { describe, expect, it } from 'vitest';
import { compareTexts, compareWords, foldEqual, toSegments, wordsOf, type Row } from './processor';

const compare = (before: string, after: string) => compareTexts(before, after);
/** Cada fila como «original | cambiado»; «=» delante si son iguales. */
const show = (rows: Row[]) =>
  rows.map(({ before, after, difference }) =>
    difference === undefined ? `= ${before!.text}` : `${before?.text ?? ''} | ${after?.text ?? ''}`,
  );

describe('compareTexts', () => {
  it('pone frente a frente las dos versiones de cada línea', () => {
    const { rows, differences, removed, added } = compare('uno\nel gato duerme\ntres', 'uno\nel perro duerme\ntres\ncuatro');
    expect(show(rows)).toEqual(['= uno', 'el gato duerme | el perro duerme', '= tres', ' | cuatro']);
    expect([differences, removed, added]).toEqual([2, 1, 2]);
    expect(rows.map(({ before, after }) => [before?.number, after?.number])).toEqual([[1, 1], [2, 2], [3, 3], [undefined, 4]]);
  });

  it('empareja por parecido, no por orden', () => {
    const { rows } = compare('el gato duerme en casa\nadiós', 'una línea nueva\notra más\nel gato come en casa\nadiós');
    expect(show(rows)).toEqual([' | una línea nueva', ' | otra más', 'el gato duerme en casa | el gato come en casa', '= adiós']);
  });

  it('detecta un espacio de más y una tilde', () => {
    expect(compare('a b', 'a  b').differences).toBe(1);
    expect(compare('esta', 'está').differences).toBe(1);
  });

  it('no cuenta como cambio el salto de línea de Windows', () => {
    expect(compare('uno\r\ndos', 'uno\ndos').differences).toBe(0);
  });

  it('cada columna conserva su texto completo y en orden', () => {
    const before = 'a\nb\n\nc d e\nf\ng\nh i\nj';
    const after = 'b\nx\nc d z\n\nf\nh\ng\ni h\nj k\n';
    const { rows } = compare(before, after);
    for (const [side, text] of [['before', before], ['after', after]] as const) {
      const lines = rows.flatMap((row) => row[side] ?? []);
      expect(lines.map((line) => line.text).join('\n')).toBe(text);
      expect(lines.map((line) => line.number)).toEqual(lines.map((_, index) => index + 1));
    }
  });
});

describe('compareTexts con textos enormes', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, index) => `${index} una línea cualquiera de un archivo largo`);

  it('encuentra miles de cambios repartidos', () => {
    const before = lines(20_000);
    const after = before.map((line, index) => (index % 4 ? line : line.replace('línea', 'fila')));
    const { rows, differences } = compare(before.join('\n'), after.join('\n'));
    expect(differences).toBe(5000);
    expect(rows.every((row) => row.before?.number === row.after?.number)).toBe(true);
  });

  it('pone en orden las líneas si no hay ninguna igual', () => {
    const before = lines(20_000);
    const { rows, differences } = compare(before.join('\n'), before.map((line) => `${line}.`).join('\n'));
    expect([differences, rows.length]).toEqual([1, 20_000]);
  });
});

describe('tiempo con textos muy grandes', () => {
  // Tardan cerca de 0,1 s. El margen es para que un equipo ocupado no las haga fallar: avisan si algo se vuelve muchas veces más lento.
  const MAX_MS = 1000;
  /** Compara y busca las palabras cambiadas de todas las filas, que es lo más que puede pedir la página. */
  const timed = (before: string[], after: string[]) => {
    const [oldText, newText] = [before.join('\n'), after.join('\n')];
    const start = performance.now();
    const result = compareTexts(oldText, newText);
    const words = result.rows.map(wordsOf);
    return { ...result, words, time: performance.now() - start };
  };
  const lines = (count: number) => Array.from({ length: count }, (_, index) => `${index} una línea cualquiera de un archivo largo`);

  it.each([20_000, 30_000])('compara %i líneas con una de cada cinco cambiada', (count) => {
    const before = lines(count);
    const { differences, time } = timed(before, before.map((line, index) => (index % 5 ? line : line.replace('línea', 'fila'))));
    expect(differences).toBe(count / 5);
    expect(time).toBeLessThan(MAX_MS);
  });

  it.each([20_000, 30_000])('compara %i líneas sin ninguna igual', (count) => {
    const before = lines(count);
    const { rows, time } = timed(before, before.map((line) => `${line}.`));
    expect(rows).toHaveLength(count);
    expect(time).toBeLessThan(MAX_MS);
  });

  it('compara una tesis de 120 000 palabras y señala las que cambian', () => {
    const vocabulary = 'la investigación muestra que los datos del estudio permiten afirmar una relación entre las variables'.split(' ');
    const paragraph = (seed: number) => Array.from({ length: 60 }, (_, index) => vocabulary[(seed * 31 + index * index * 7 + index * seed) % vocabulary.length]).join(' ');
    // Como al pegar desde Word: cada párrafo es una sola línea larga, con otra vacía detrás.
    const before = Array.from({ length: 2000 }, (_, index) => [`${index + 1}. ${paragraph(index)}`, '']).flat();
    const after = before.map((line, index) => (index % 20 ? line : `${line} corregido`));
    const { differences, words, time } = timed(before, after);
    expect(differences).toBe(200);
    expect(words.filter(Boolean).every((found) => found!.after.at(-1)!.text.trim() === 'corregido' && found!.after.at(-1)!.changed)).toBe(true);
    expect(words.filter(Boolean)).toHaveLength(200);
    expect(time).toBeLessThan(MAX_MS);
  });
});

describe('compareWords', () => {
  const mark = (before: string, after: string) => {
    const words = compareWords(before, after);
    return words && [words.before, words.after].map((parts) => parts.map(({ text, changed }) => (changed ? `[${text}]` : text)).join(''));
  };

  it('señala solo las palabras que cambian', () => {
    expect(mark('el gato duerme', 'el perro duerme')).toEqual(['el [gato] duerme', 'el [perro] duerme']);
  });

  it('no señala nada si las líneas no se parecen', () => {
    expect(mark('hola', 'adiós')).toBeNull();
  });
});

describe('foldEqual', () => {
  const lines = Array.from({ length: 30 }, (_, index) => `línea ${index}`);
  const sizes = (rows: Row[]) => foldEqual(rows).map((block) => [block.type, block.rows.length]);

  it('pliega lo que queda lejos de un cambio', () => {
    expect(sizes(compare(lines.join('\n'), lines.with(15, 'otra cosa').join('\n')).rows)).toEqual([['folded', 12], ['rows', 7], ['folded', 11]]);
  });

  it('no pliega una sola línea', () => {
    expect(sizes(compare('1\n2\n3\n4\n5', '1\n2\n3\n4\n6').rows)).toEqual([['rows', 5]]);
  });

  it('parte los bloques muy largos', () => {
    const many = Array.from({ length: 450 }, (_, index) => index);
    expect(sizes(compare(many.map((n) => `a${n}`).join('\n'), many.map((n) => `b${n}`).join('\n')).rows)).toEqual([['rows', 200], ['rows', 200], ['rows', 50]]);
  });
});

describe('toSegments', () => {
  it('junta las filas de cada diferencia y parte las muy largas', () => {
    const { rows } = compare('a\nb\nc\nd\ne', 'a\nX\nY\nZ\ne\nf');
    expect(toSegments(rows, 2).map((segment) => [segment.difference, segment.rows.length])).toEqual([[undefined, 1], [0, 2], [0, 1], [undefined, 1], [1, 1]]);
  });
});
