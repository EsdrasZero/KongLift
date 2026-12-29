import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parsePlan, PlanFormatError, PARSER_VERSION } from '../app/src/main/assets/parser.js';
import { readSample, readHostile } from './helpers.js';

const window = new JSDOM('', { url: 'http://localhost/', runScripts: 'dangerously' }).window;
const parse = (html) => parsePlan(html, window.DOMParser);

function planHtml(...sections) {
  return `<!DOCTYPE html><html><body><header><h1>Plano</h1></header>${sections.join('')}</body></html>`;
}

function day(name, rows, extra = '') {
  const head = name === null ? '' : `<div class="dayhead"><h2>${name}</h2><span class="tag">T</span></div>`;
  const body = rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('');
  return `<section class="day">${head}${extra}<table><thead><tr><th>Exercício</th><th>Séries</th><th>Repetições</th></tr></thead><tbody>${body}</tbody></table></section>`;
}

const expectFormatError = (html, pattern) =>
  assert.throws(() => parse(html), (error) => error instanceof PlanFormatError && pattern.test(error.message));

test('amostra: 4 treinos com 7, 7, 8 e 7 exercícios (29 no total)', () => {
  const plan = parse(readSample());
  assert.equal(plan.workouts.length, 4);
  assert.deepEqual(plan.workouts.map((workout) => workout.exercises.length), [7, 7, 8, 7]);
  assert.equal(plan.workouts.reduce((sum, workout) => sum + workout.exercises.length, 0), 29);
});

test('amostra: título, subtítulo e cabeçalho dos treinos', () => {
  const plan = parse(readSample());
  assert.equal(plan.title, 'Treino de Readaptação');
  assert.equal(plan.subtitle, '4 sessões por semana · Divisão Upper/Lower · Ciclo inicial de 6 semanas');
  assert.deepEqual(
    plan.workouts.map(({ name, tag }) => [name, tag]),
    [
      ['Dia 1 — Superiores A', 'UPPER'],
      ['Dia 2 — Inferiores A', 'LOWER'],
      ['Dia 3 — Superiores B', 'UPPER'],
      ['Dia 4 — Inferiores B', 'LOWER'],
    ],
  );
  assert.equal(plan.workouts[0].focus, 'Ênfase em peitoral, costas e desenvolvimento geral.');
});

test('amostra: séries e repetições preservadas como texto', () => {
  const [first] = parse(readSample()).workouts[0].exercises;
  assert.deepEqual(first, { name: 'Supino reto com barra', sets: '3', reps: '8–10' });
});

test('amostra: nome repetido em treinos diferentes fica em posições distintas', () => {
  const plan = parse(readSample());
  const positions = plan.workouts.flatMap((workout, workoutIndex) =>
    workout.exercises.flatMap((exercise, position) => (exercise.name === 'Cadeira extensora' ? [[workoutIndex, position]] : [])),
  );
  assert.deepEqual(positions, [[1, 2], [3, 4]]);
});

test('amostra: tabela de progressão em section.panel não vira treino', () => {
  const names = parse(readSample()).workouts.flatMap((workout) => workout.exercises.map((exercise) => exercise.name));
  assert.ok(!names.some((name) => name.startsWith('Semanas')));
});

test('séries como texto livre: "3-4" é válido', () => {
  const plan = parse(planHtml(day('Dia A', [['Remada', '3-4', '10']])));
  assert.equal(plan.workouts[0].exercises[0].sets, '3-4');
});

test('arquivo sem section.day é rejeitado', () => {
  expectFormatError('<html><body><table><tr><td>a</td><td>1</td><td>2</td></tr></table></body></html>', /Nenhum treino encontrado/);
});

test('linha com 4 colunas invalida o arquivo, indicando bloco e linha', () => {
  const html = planHtml(day('Dia A', [['a', '1', '2']]), day('Dia B', [['b', '1', '2'], ['c', '1', '2', 'extra']]));
  expectFormatError(html, /^Bloco 2 \(Dia B\), linha 2: esperadas 3 colunas .* encontradas 4/);
});

test('linha com 2 colunas invalida o arquivo', () => {
  expectFormatError(planHtml(day('Dia A', [['a', '1']])), /^Bloco 1 \(Dia A\), linha 1: .* encontradas 2/);
});

test('célula th dentro do tbody não conta como coluna de dados', () => {
  const html = planHtml(day('Dia A', [['a', '1', '2']]).replace('<td>a</td>', '<th>a</th>'));
  expectFormatError(html, /Bloco 1 \(Dia A\), linha 1: esperadas 3 colunas <td>/);
});

test('bloco sem nome invalida o arquivo, mesmo com outros blocos válidos', () => {
  expectFormatError(planHtml(day('Dia A', [['a', '1', '2']]), day(null, [['b', '1', '2']])), /^Bloco 2: nome do treino ausente/);
});

test('bloco sem linhas invalida o arquivo', () => {
  expectFormatError(planHtml(day('Dia A', [['a', '1', '2']]), day('Dia B', [])), /^Bloco 2 \(Dia B\): a tabela não tem linhas/);
});

test('bloco sem tabela invalida o arquivo', () => {
  const html = planHtml('<section class="day"><div class="dayhead"><h2>Dia A</h2></div></section>');
  expectFormatError(html, /^Bloco 1 \(Dia A\): esperada 1 tabela de exercícios, encontradas 0/);
});

test('células vazias invalidam o arquivo', () => {
  expectFormatError(planHtml(day('Dia A', [[' ', '1', '2']])), /linha 1: nome do exercício vazio/);
  expectFormatError(planHtml(day('Dia A', [['a', '', '2']])), /linha 1: séries vazias/);
  expectFormatError(planHtml(day('Dia A', [['a', '1', ' ']])), /linha 1: repetições vazias/);
});

test('tag e foco são opcionais', () => {
  const html = planHtml('<section class="day"><div class="dayhead"><h2>Dia A</h2></div><table><tbody><tr><td>a</td><td>1</td><td>2</td></tr></tbody></table></section>');
  const [workout] = parse(html).workouts;
  assert.equal(workout.tag, '');
  assert.equal(workout.focus, '');
});

test('conteúdo hostil: scripts não executam e marcação vira texto literal', () => {
  delete window.__pwned;
  const plan = parse(readHostile());
  assert.equal(window.__pwned, undefined);
  assert.equal(plan.title, 'Plano Hostil');
  assert.equal(plan.workouts[0].name, 'Dia <b>1</b>');
  assert.deepEqual(
    plan.workouts[0].exercises.map((exercise) => exercise.name),
    ['<img src=x onerror="window.__pwned=\'texto\'">', 'Remada'],
  );
  assert.equal(plan.workouts[0].exercises[1].sets, '3-4');
});

function cycleTable(rows, { headers = ['Período', 'Esforço-alvo', 'Orientação'], help = '' } = {}) {
  const head = headers.map((header) => `<th>${header}</th>`).join('');
  const body = rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('');
  return `<h2>Progressão</h2><section class="panel"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${help}</section>`;
}

const oneDay = day('Dia 1', [['Supino', '3', '10']]);

test('amostra: ciclo de 6 semanas com três fases e texto de ajuda', () => {
  const { cycle, parserVersion } = parse(readSample());
  assert.equal(parserVersion, PARSER_VERSION);
  assert.equal(cycle.weeks, 6);
  assert.deepEqual(
    cycle.phases.map(({ from, to, effort }) => [from, to, effort]),
    [[1, 2, '3–4 RIR'], [3, 4, '2–3 RIR'], [5, 6, '1–2 RIR']],
  );
  assert.equal(cycle.phases[0].guidance, 'Finalize cada série sentindo que ainda conseguiria fazer 3 a 4 repetições.');
  assert.deepEqual(cycle.help, [
    'O que é RIR? Repetições em reserva. Se você termina uma série e acredita que conseguiria fazer mais 3 repetições com boa técnica, terminou em 3 RIR.',
  ]);
});

test('plano sem tabela de progressão não tem ciclo', () => {
  assert.equal(parse(planHtml(oneDay)).cycle, null);
});

test('ciclo aceita hífen, travessão e semana única; ajuda vira texto puro', () => {
  const html = planHtml(
    oneDay,
    cycleTable(
      [
        ['Semana 1', '<b>4 RIR</b>', 'Leve'],
        ['Semanas 2-3', '3 RIR', 'Moderado'],
        ['Semanas 4 — 5', '2 RIR', 'Forte'],
      ],
      { help: '<p>Ajuda <img src=x onerror="window.__pwned=1"> em <em>texto</em>.</p>' },
    ),
  );
  const { cycle } = parse(html);
  assert.equal(cycle.weeks, 5);
  assert.deepEqual(cycle.phases.map(({ from, to, effort }) => [from, to, effort]), [[1, 1, '4 RIR'], [2, 3, '3 RIR'], [4, 5, '2 RIR']]);
  assert.deepEqual(cycle.help, ['Ajuda em texto.']);
  assert.equal(window.__pwned, undefined);
});

for (const [label, rows, pattern] of [
  ['não começa na semana 1', [['Semanas 2–3', 'a', 'b']], /linha 1: o ciclo deve começar na semana 1/],
  ['lacuna entre faixas', [['Semanas 1–2', 'a', 'b'], ['Semanas 4–6', 'a', 'b']], /linha 2: falta a semana 3/],
  ['sobreposição', [['Semanas 1–3', 'a', 'b'], ['Semanas 3–4', 'a', 'b']], /linha 2: .*se sobrepõe.*semana 4/],
  ['faixa invertida', [['Semanas 1–2', 'a', 'b'], ['Semanas 4–3', 'a', 'b']], /linha 2: .*termina antes de começar/],
  ['período ilegível', [['Mês 1', 'a', 'b']], /linha 1: período "Mês 1" inválido/],
  ['esforço vazio', [['Semana 1', '', 'b']], /linha 1: esforço-alvo vazio/],
  ['colunas a mais', [['Semana 1', 'a', 'b', 'c']], /linha 1: esperadas 3 colunas/],
  ['sem linhas', [], /nenhuma linha de período/],
]) {
  test(`ciclo inválido (${label}) faz a importação inteira falhar`, () => {
    expectFormatError(planHtml(oneDay, cycleTable(rows)), pattern);
  });
}

test('ciclo com colunas diferentes do contrato é rejeitado', () => {
  expectFormatError(
    planHtml(oneDay, cycleTable([['Semana 1', 'a', 'b']], { headers: ['Período', 'Esforço', 'Orientação'] })),
    /colunas esperadas Período, Esforço-alvo, Orientação/,
  );
});

test('mais de uma tabela de progressão é rejeitada', () => {
  const table = cycleTable([['Semana 1', 'a', 'b']]);
  expectFormatError(planHtml(oneDay, table, table), /esperada 1 tabela com a coluna "Período", encontradas 2/);
});

test('tabela fora de section.day com outro primeiro cabeçalho é ignorada', () => {
  const other = cycleTable([['x', 'y', 'z']], { headers: ['Grupo', 'Séries', 'Notas'] });
  assert.equal(parse(planHtml(oneDay, other)).cycle, null);
});
