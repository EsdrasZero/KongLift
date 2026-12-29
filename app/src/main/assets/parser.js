export class PlanFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PlanFormatError';
  }
}

const textOf = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

export function parsePlan(html, DOMParserImpl = globalThis.DOMParser) {
  const doc = new DOMParserImpl().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, template, noscript').forEach((node) => node.remove());
  const sections = [...doc.querySelectorAll('section.day')];
  if (sections.length === 0) {
    throw new PlanFormatError('Nenhum treino encontrado: o arquivo não contém blocos <section class="day">.');
  }
  return {
    title: textOf(doc.querySelector('header h1')) || 'Plano de treino',
    subtitle: textOf(doc.querySelector('header .lead')),
    workouts: sections.map((section, index) => parseWorkout(section, index + 1)),
  };
}

function parseWorkout(section, blockNumber) {
  const name = textOf(section.querySelector('.dayhead h2'));
  if (!name) {
    throw new PlanFormatError(`Bloco ${blockNumber}: nome do treino ausente (esperado em .dayhead h2).`);
  }
  const where = `Bloco ${blockNumber} (${name})`;
  const tables = section.querySelectorAll('table');
  if (tables.length !== 1) {
    throw new PlanFormatError(`${where}: esperada 1 tabela de exercícios, encontradas ${tables.length}.`);
  }
  const rows = [...tables[0].tBodies].flatMap((tbody) => [...tbody.rows]);
  if (rows.length === 0) {
    throw new PlanFormatError(`${where}: a tabela não tem linhas de exercício.`);
  }
  return {
    name,
    tag: textOf(section.querySelector('.dayhead .tag')),
    focus: textOf(section.querySelector('p.focus')),
    exercises: rows.map((row, index) => parseExercise(row, `${where}, linha ${index + 1}`)),
  };
}

function parseExercise(row, where) {
  const cells = [...row.cells];
  const dataCells = cells.filter((cell) => cell.tagName === 'TD');
  if (cells.length !== 3 || dataCells.length !== 3) {
    throw new PlanFormatError(
      `${where}: esperadas 3 colunas <td> (exercício, séries, repetições), encontradas ${cells.length} célula(s).`,
    );
  }
  const [name, sets, reps] = dataCells.map(textOf);
  if (!name) throw new PlanFormatError(`${where}: nome do exercício vazio.`);
  if (!sets) throw new PlanFormatError(`${where}: séries vazias.`);
  if (!reps) throw new PlanFormatError(`${where}: repetições vazias.`);
  return { name, sets, reps };
}
