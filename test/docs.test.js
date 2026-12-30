import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlanFormatError } from '../app/src/main/assets/parser.js';
import { MAX_FILE_BYTES, validatePlanBytes } from '../tools/validar-plano.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const validate = (html) => validatePlanBytes(Buffer.from(html, 'utf8'));
const FORMAT_DOC = read('docs/FORMATO_DO_PLANO.md');
const DOCS = ['README.md', ...readdirSync(new URL('docs/', ROOT)).filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)];

function fencedBlocks(markdown, language) {
  return [...markdown.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].filter((match) => match[1] === language).map((match) => match[2]);
}

function errorOf(html) {
  try {
    validate(html);
  } catch (error) {
    assert.ok(error instanceof PlanFormatError, `erro inesperado: ${error}`);
    return error.message;
  }
  assert.fail('o plano deveria ser recusado');
}

test('todo bloco ```html da documentação é um plano válido', () => {
  let count = 0;
  for (const path of DOCS) {
    for (const block of fencedBlocks(read(path), 'html')) {
      assert.doesNotThrow(() => validate(block), `${path}: bloco html recusado pelo parser`);
      count += 1;
    }
  }
  assert.ok(count >= 2, `poucos exemplos encontrados: ${count}`);
});

test('o modelo dentro do prompt para IA é um plano válido com ciclo', () => {
  const [prompt] = fencedBlocks(FORMAT_DOC, 'text');
  const model = /INÍCIO DO MODELO\n([\s\S]*?)\nFIM DO MODELO/.exec(prompt)?.[1];
  assert.ok(model, 'modelo não encontrado no prompt');
  const plan = validate(model);
  assert.equal(plan.workouts.length, 1);
  assert.equal(plan.cycle.weeks, 2);
});

test('modelo e amostra passam pelo parser real', () => {
  const model = validate(read('amostras/modelo_plano.html'));
  assert.deepEqual([model.title, model.workouts.length, model.cycle.weeks], ['Meu plano de treino', 2, 4]);
  const sample = validate(read('amostras/treino_readaptacao.html'));
  const exercises = sample.workouts.reduce((sum, workout) => sum + workout.exercises.length, 0);
  assert.deepEqual([sample.workouts.length, exercises, sample.cycle.weeks], [4, 29, 6]);
});

const day = (body, name = 'Treino A') =>
  `<section class="day"><div class="dayhead"><h2>${name}</h2></div>${body}</section>`;
const exercises = (rows) =>
  `<table><thead><tr><th>Exercício</th><th>Séries</th><th>Repetições</th></tr></thead><tbody>${rows}</tbody></table>`;
const okDay = day(exercises('<tr><td>Supino</td><td>3</td><td>10</td></tr>'));
const cycle = (rows, headers = '<th>Período</th><th>Esforço-alvo</th><th>Orientação</th>') =>
  `${okDay}<section class="panel"><table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></section>`;
const phase = (period, effort = '3 RIR', guidance = 'Leve') => `<tr><td>${period}</td><td>${effort}</td><td>${guidance}</td></tr>`;

const ERROR_CASES = [
  '<p>sem treinos</p>',
  day(exercises('<tr><td>a</td><td>1</td><td>1</td></tr>'), ''),
  day(''),
  day(exercises('')),
  day(exercises('<tr><td>a</td><td>1</td></tr>')),
  day(exercises('<tr><td></td><td>1</td><td>1</td></tr>')),
  day(exercises('<tr><td>a</td><td></td><td>1</td></tr>')),
  day(exercises('<tr><td>a</td><td>1</td><td></td></tr>')),
  cycle(phase('Semana 1')) + cycle(phase('Semana 1')).replace(okDay, ''),
  cycle(phase('Semana 1'), '<th>Período</th><th>Esforço</th>'),
  cycle(''),
  cycle('<tr><td>Semana 1</td><td>3 RIR</td></tr>'),
  cycle(phase('Primeira semana')),
  cycle(phase('Semanas 4–2')),
  cycle(phase('Semana 2')),
  cycle(phase('Semanas 1–2') + phase('Semana 2')),
  cycle(phase('Semana 1') + phase('Semana 3')),
  cycle(phase('Semana 1', '')),
  cycle(phase('Semana 1', '3 RIR', '')),
];

function documentedMessages() {
  const section = FORMAT_DOC.split('## Mensagens de erro')[1].split('\n## ')[0];
  return [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
}

function templateRegex(template) {
  const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replaceAll('\\{n\\}', '\\d+').replaceAll('\\{texto\\}', '.+?')}$`, 'u');
}

test('cada mensagem de erro real está documentada e cada mensagem documentada ocorre de fato', () => {
  const templates = documentedMessages();
  const regexes = templates.map(templateRegex);
  const actual = [
    ...ERROR_CASES.map(errorOf),
    (() => {
      try {
        validatePlanBytes(Buffer.alloc(MAX_FILE_BYTES + 1, 0x20));
      } catch (error) {
        return error.message;
      }
      return null;
    })(),
    (() => {
      try {
        validatePlanBytes(Buffer.from([0x3c, 0x70, 0x3e, 0xe9, 0x3c, 0x2f, 0x70, 0x3e]));
      } catch (error) {
        return error.message;
      }
      return null;
    })(),
  ];
  for (const message of actual) {
    const matches = regexes.filter((regex) => regex.test(message));
    assert.equal(matches.length, 1, `mensagem sem correspondência única na documentação: ${message}`);
  }
  templates.forEach((template, index) => {
    assert.ok(actual.some((message) => regexes[index].test(message)), `mensagem documentada sem caso real: ${template}`);
  });
  const parserErrors = read('app/src/main/assets/parser.js').match(/new PlanFormatError\(/g).length;
  assert.equal(templates.length, parserErrors + 2, 'o parser tem mensagens que a documentação não lista');
});

test('limites do validador são os mesmos do app', () => {
  const app = read('app/src/main/assets/app.js');
  const appLimit = /const MAX_FILE_BYTES = ([\d\s*]+);/.exec(app)[1];
  assert.equal(appLimit.split('*').reduce((product, factor) => product * Number(factor), 1), MAX_FILE_BYTES);
  assert.ok(app.includes("'Arquivo maior que 2 MB.'"));
  assert.ok(app.includes("'O arquivo não está codificado em UTF-8.'"));
  assert.ok(app.includes("new win.TextDecoder('utf-8', { fatal: true })"));
  assert.doesNotThrow(() => validatePlanBytes(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(okDay)])));
  const exact = Buffer.concat([Buffer.from(okDay), Buffer.alloc(MAX_FILE_BYTES - Buffer.byteLength(okDay), 0x20)]);
  assert.equal(exact.length, MAX_FILE_BYTES);
  assert.doesNotThrow(() => validatePlanBytes(exact));
});

test('afirmações da documentação sobre o ciclo conferem com o parser', () => {
  assert.equal(validate(cycle(phase('Semanas 1-2') + phase('Semanas 3 — 4') + phase('Semana 5'))).cycle.weeks, 5);
  assert.equal(validate(cycle(phase('Semana 1–2') + phase('Semanas 3'))).cycle.weeks, 3);
  assert.match(errorOf(cycle(phase('semana 1'))), /inválido/);
  const noThead = `${okDay}<section><table><tr><th>Período</th><th>Esforço-alvo</th><th>Orientação</th></tr>${phase('Semana 1')}</table><p>Ajuda</p></section>`;
  assert.deepEqual(validate(noThead).cycle.help, ['Ajuda']);
  const inBody = `${okDay}<table><thead><tr><th>Período</th><th>Esforço-alvo</th><th>Orientação</th></tr></thead><tbody>${phase('Semana 1')}</tbody></table><p>solto</p>`;
  assert.deepEqual(validate(inBody).cycle.help, []);
  assert.equal(validate(okDay.replace('class="day"', 'class="day destaque"')).workouts.length, 1);
  assert.equal(validate(okDay).title, 'Plano de treino');
  assert.match(errorOf(day(`<table><tr><th>Exercício</th><th>Séries</th><th>Repetições</th></tr><tr><td>a</td><td>1</td><td>1</td></tr></table>`)), /linha 1: esperadas 3 colunas/);
});

const CLI = fileURLToPath(new URL('tools/validar-plano.js', ROOT));
const runCli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('npm run validar: aceita modelo e amostra, recusa inválidos com código de saída', () => {
  const model = runCli(fileURLToPath(new URL('amostras/modelo_plano.html', ROOT)));
  assert.equal(model.status, 0, model.stderr);
  assert.match(model.stdout, /^Plano válido: “Meu plano de treino”/);
  assert.match(model.stdout, /Ciclo de 4 semanas/);
  const sample = runCli(fileURLToPath(new URL('amostras/treino_readaptacao.html', ROOT)));
  assert.equal(sample.status, 0, sample.stderr);
  assert.match(sample.stdout, /4 treinos, 29 exercícios/);
  assert.match(sample.stdout, /Semanas 1–2 · 3–4 RIR/);

  const dir = mkdtempSync(join(tmpdir(), 'konglift-validar-'));
  const invalid = join(dir, 'invalido.html');
  writeFileSync(invalid, '<p>nada</p>');
  const rejected = runCli(invalid);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /^Plano inválido: Nenhum treino encontrado/);
  const latin1 = join(dir, 'latin1.html');
  writeFileSync(latin1, Buffer.from([0x3c, 0x70, 0x3e, 0xe9]));
  assert.match(runCli(latin1).stderr, /não está codificado em UTF-8/);

  assert.equal(runCli().status, 2);
  assert.equal(runCli(join(dir, 'inexistente.html')).status, 2);
  assert.equal(runCli(dir).status, 2);
});

test('package.json expõe o comando validar sem dependência nova', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.validar, 'node tools/validar-plano.js');
  assert.deepEqual(Object.keys(pkg.devDependencies), ['jsdom']);
  assert.equal(pkg.dependencies, undefined);
});

const SAMPLE_LINK = 'https://github.com/EsdrasZero/KongLift/releases/latest/download/treino_readaptacao.html';

test('plano de exemplo é linkado pelo asset do Release mais recente, sem versão fixa', () => {
  for (const path of ['README.md', 'docs/INSTALACAO.md']) {
    assert.ok(read(path).includes(SAMPLE_LINK), path);
    assert.doesNotMatch(read(path), /releases\/download\/v\d/, path);
  }
  assert.match(read('README.md'), /Every Release must have \*\*two assets\*\*: the APK and the sample plan/);
});

test('documentação do backup confere com a interface e com as limitações', () => {
  const app = read('app/src/main/assets/app.js');
  const readme = read('README.md');
  const install = read('docs/INSTALACAO.md');
  assert.doesNotMatch(readme, /No export or backup/i);
  for (const label of ['Backup', 'Exportar backup', 'Restaurar backup', 'Desfazer última restauração', 'Guardar cópia e recomeçar', 'Substituir dados']) {
    assert.ok(app.includes(`'${label}'`), `rótulo ausente no app: ${label}`);
    assert.ok(install.includes(`**${label}**`), `rótulo ausente na INSTALACAO.md: ${label}`);
  }
  for (const text of [readme, install]) {
    assert.match(text, /not encrypted|não é criptografado/);
    assert.match(text, /Guardar cópia e recomeçar[\s\S]{0,200}Restaurar backup/);
  }
});

test('documentação das cargas e da atualização confere com a interface', () => {
  const app = read('app/src/main/assets/app.js');
  const readme = read('README.md');
  const install = read('docs/INSTALACAO.md');
  for (const label of ['Confirmar', '+ Série', '− Série', 'Verificar atualizações']) {
    assert.ok(app.includes(`'${label}'`), `rótulo ausente no app: ${label}`);
    assert.ok(install.includes(`**${label}**`), `rótulo ausente na INSTALACAO.md: ${label}`);
  }
  assert.ok(app.includes('`Usar sugestão: ') && install.includes('**Usar sugestão**'));
  assert.ok(app.includes('`Séries ${') && install.includes('**Séries**'));
  const howTo = install.split('## Como atualizar')[1].split('\n## ')[0];
  const steps = ['Exporte um backup', 'Baixe o APK novo', 'Abra o arquivo baixado', 'Toque em Atualizar'].map((step) => howTo.indexOf(step));
  assert.ok(steps.every((position, index) => position > (index === 0 ? -1 : steps[index - 1])), `passos fora de ordem: ${steps}`);
  assert.match(howTo, /\*\*Nunca desinstale a versão antiga\.\*\* Desinstalar apaga/);
  assert.match(howTo, /1\.0\.0 para a 1\.2\.0/);
  const nativeUrl = /const val RELEASES_URL = "([^"]+)"/.exec(read('app/src/main/java/br/app/konglift/AndroidUpdatesBridge.kt'))[1];
  assert.ok(readme.includes(`\`${nativeUrl}\``));
  assert.match(readme, /\*\*Never uninstall the old\s+version first: uninstalling deletes your data\.\*\*/);
});

test('README traz o checklist de release e as limitações da 1.2.0', () => {
  const readme = read('README.md');
  const checklist = readme.split('Release checklist:')[1].split('Release builds are not debuggable')[0];
  for (const item of ['**Same certificate**', '**`versionCode` greater**', '**Migration tested from all previous versions**', '**Two assets**', '**New Release**']) {
    assert.ok(checklist.includes(`- [ ] ${item}`), item);
  }
  assert.ok(checklist.includes('0aa5a8ca632ed43a2550451feb79399413346353f2f61f32cbc53ebe36683e0d'));
  const limitations = readme.split('## Known limitations')[1].split('\n## ')[0];
  assert.match(limitations, /Renaming an exercise in the plan splits its\s+history/);
  assert.match(limitations, /Finished sessions cannot be corrected yet/);
});

test('requisito de WebView 92 documentado no README e no guia de instalação', () => {
  assert.match(read('README.md'), /Android System WebView\s+\(or Chrome, on phones that use it as the WebView\) version 92 or later/);
  assert.match(read('README.md'), /Requires Android System WebView 92 or later \(the app uses `Array\.prototype\.at`\)/);
  assert.match(read('docs/INSTALACAO.md'), /\*\*WebView do Android 92 ou superior\*\*/);
});
