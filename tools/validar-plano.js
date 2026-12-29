import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { parsePlan, PlanFormatError } from '../app/src/main/assets/parser.js';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;

export function validatePlanBytes(bytes) {
  if (bytes.length > MAX_FILE_BYTES) throw new PlanFormatError('Arquivo maior que 2 MB.');
  let html;
  try {
    html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new PlanFormatError('O arquivo não está codificado em UTF-8.');
  }
  return parsePlan(html, new JSDOM('').window.DOMParser);
}

const plural = (count, singular, pluralForm) => `${count} ${count === 1 ? singular : pluralForm}`;

export function summarize(plan) {
  const exercises = plan.workouts.reduce((sum, workout) => sum + workout.exercises.length, 0);
  const lines = [
    `Plano válido: “${plan.title}”`,
    plan.subtitle ? `Subtítulo: ${plan.subtitle}` : null,
    `${plural(plan.workouts.length, 'treino', 'treinos')}, ${plural(exercises, 'exercício', 'exercícios')}:`,
    ...plan.workouts.map(
      (workout, index) =>
        `  ${index + 1}. ${workout.name}${workout.tag ? ` [${workout.tag}]` : ''}: ${plural(workout.exercises.length, 'exercício', 'exercícios')}`,
    ),
  ];
  if (plan.cycle) {
    lines.push(`Ciclo de ${plural(plan.cycle.weeks, 'semana', 'semanas')}:`);
    for (const phase of plan.cycle.phases) {
      const period = phase.from === phase.to ? `Semana ${phase.from}` : `Semanas ${phase.from}–${phase.to}`;
      lines.push(`  ${period} · ${phase.effort} · ${phase.guidance}`);
    }
    if (plan.cycle.help.length > 0) lines.push(`Ajuda do ciclo: ${plan.cycle.help.join(' ')}`);
  } else {
    lines.push('Sem ciclo de semanas.');
  }
  return lines.filter((line) => line !== null).join('\n');
}

function main(args) {
  if (args.length !== 1) {
    console.error('Uso: npm run validar -- <arquivo.html>');
    return 2;
  }
  const [file] = args;
  let bytes;
  try {
    if (!statSync(file).isFile()) throw new Error('não é um arquivo');
    bytes = readFileSync(file);
  } catch (error) {
    console.error(`Não foi possível ler ${file}: ${error.code ?? error.message}`);
    return 2;
  }
  try {
    console.log(summarize(validatePlanBytes(bytes)));
    return 0;
  } catch (error) {
    if (!(error instanceof PlanFormatError)) throw error;
    console.error(`Plano inválido: ${error.message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
