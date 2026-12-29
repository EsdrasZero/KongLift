import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parsePlan, PlanFormatError } from '../app/src/main/assets/parser.js';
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
