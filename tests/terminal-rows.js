// The fixtures use ASCII, box drawing characters and double-width Hangul.
export function gridRow(line, columns = 80, wrapped = false) {
  const cells = Array.from(line, text => ({ text, wide: /[가-힣]/.test(text) }));
  const used = cells.reduce((sum, c) => sum + (c.wide ? 2 : 1), 0);
  if (used > columns) throw Error(`Fixture uses ${used} of ${columns} columns: ${line}`);
  for (let col = used; col < columns; col++) cells.push({ text: "", wide: false });
  return { cells, wrapped };
}
