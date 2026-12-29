export class PlanFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PlanFormatError';
  }
}

export const PARSER_VERSION = 2;

const CYCLE_HEADERS = ['Período', 'Esforço-alvo', 'Orientação'];
const PERIOD_PATTERN = /^Semanas?\s+(\d+)(?:\s*[-\u2010\u2011\u2013\u2014]\s*(\d+))?$/u;

const textOf = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

export function parsePlan(html, DOMParserImpl = globalThis.DOMParser) {
  const doc = new DOMParserImpl().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, template, noscript').forEach((node) => node.remove());
  const sections = [...doc.querySelectorAll('section.day')];
  if (sections.length === 0) {
    throw new PlanFormatError('Nenhum treino encontrado: o arquivo não contém blocos <section class="day">.');
  }
  return {
    parserVersion: PARSER_VERSION,
    title: textOf(doc.querySelector('header h1')) || 'Plano de treino',
    subtitle: textOf(doc.querySelector('header .lead')),
    workouts: sections.map((section, index) => parseWorkout(section, index + 1)),
    cycle: parseCycle(doc),
  };
}

function headerRowOf(table) {
  return table.tHead?.rows[0] ?? table.rows[0] ?? null;
}

function isCycleTable(table) {
  const firstCell = headerRowOf(table)?.cells[0];
  return firstCell?.tagName === 'TH' && textOf(firstCell) === CYCLE_HEADERS[0];
}

function parseCycle(doc) {
  const tables = [...doc.querySelectorAll('table')].filter((table) => !table.closest('section.day') && isCycleTable(table));
  if (tables.length === 0) return null;
  if (tables.length > 1) {
    throw new PlanFormatError(`Tabela de progressão: esperada 1 tabela com a coluna "Período", encontradas ${tables.length}.`);
  }
  const [table] = tables;
  const headerRow = headerRowOf(table);
  const headers = [...headerRow.cells].map(textOf);
  if (headers.length !== CYCLE_HEADERS.length || headers.some((header, index) => header !== CYCLE_HEADERS[index])) {
    throw new PlanFormatError(
      `Tabela de progressão: colunas esperadas ${CYCLE_HEADERS.join(', ')}; encontradas ${headers.join(', ') || 'nenhuma'}.`,
    );
  }
  const rows = [...table.tBodies].flatMap((tbody) => [...tbody.rows]).filter((row) => row !== headerRow);
  if (rows.length === 0) throw new PlanFormatError('Tabela de progressão: nenhuma linha de período.');
  const phases = [];
  rows.forEach((row, index) => {
    const where = `Tabela de progressão, linha ${index + 1}`;
    const cells = [...row.cells];
    if (cells.length !== 3 || cells.some((cell) => cell.tagName !== 'TD')) {
      throw new PlanFormatError(`${where}: esperadas 3 colunas <td> (período, esforço-alvo, orientação), encontradas ${cells.length} célula(s).`);
    }
    const [period, effort, guidance] = cells.map(textOf);
    const match = PERIOD_PATTERN.exec(period);
    if (!match) {
      throw new PlanFormatError(`${where}: período "${period}" inválido (esperado "Semana N" ou "Semanas N–M").`);
    }
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (to < from) throw new PlanFormatError(`${where}: período "${period}" termina antes de começar.`);
    const expected = phases.length === 0 ? 1 : phases.at(-1).to + 1;
    if (phases.length === 0 && from !== 1) throw new PlanFormatError(`${where}: o ciclo deve começar na semana 1.`);
    if (from < expected) {
      throw new PlanFormatError(`${where}: período "${period}" se sobrepõe ao anterior (esperado começar na semana ${expected}).`);
    }
    if (from > expected) {
      throw new PlanFormatError(`${where}: falta a semana ${expected} entre os períodos (as faixas devem ser contíguas).`);
    }
    if (!effort) throw new PlanFormatError(`${where}: esforço-alvo vazio.`);
    if (!guidance) throw new PlanFormatError(`${where}: orientação vazia.`);
    phases.push({ from, to, effort, guidance });
  });
  const block = table.closest('section') ?? table.parentElement;
  const help =
    block && block !== doc.body && block !== doc.documentElement
      ? [...block.querySelectorAll('p')].filter((paragraph) => !paragraph.closest('table')).map(textOf).filter(Boolean)
      : [];
  return { weeks: phases.at(-1).to, phases, help };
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
