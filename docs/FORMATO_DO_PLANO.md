# Formato do plano de treino (HTML)

Este documento descreve o arquivo HTML que o KongLift aceita na importação. Ele deriva do parser do app
(`app/src/main/assets/parser.js`, versão de parser 2) e da rotina de importação (`app/src/main/assets/app.js`).
Os testes automatizados (`test/docs.test.js`) passam todo exemplo HTML deste documento pelo parser e conferem
cada mensagem de erro listada aqui contra as mensagens reais. Se o documento e o parser divergirem, os testes falham.

Para começar rápido, copie [`amostras/modelo_plano.html`](../amostras/modelo_plano.html) e preencha.
Um plano completo de exemplo está em [`amostras/treino_readaptacao.html`](../amostras/treino_readaptacao.html).

## Como o app lê o arquivo

- O arquivo é lido como HTML comum. A aparência (CSS) não importa.
- Antes da leitura, o conteúdo de `<script>`, `<style>`, `<template>` e `<noscript>` é descartado. Nenhum script do arquivo é
  executado.
- Todo texto aproveitado é exibido como texto puro: tags dentro de uma célula (por exemplo `<strong>`) são removidas e
  espaços em sequência viram um só.
- Tudo o que não está descrito abaixo é ignorado: introduções, listas, avisos, rodapé, outras tabelas fora dos treinos.
- A importação é **tudo ou nada**: se qualquer regra falhar, nada é gravado e o app mostra a mensagem de erro.

## Estrutura mínima

```html
<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Plano</title></head>
<body>
  <section class="day">
    <div class="dayhead"><h2>Treino A</h2></div>
    <table>
      <thead><tr><th>Exercício</th><th>Séries</th><th>Repetições</th></tr></thead>
      <tbody>
        <tr><td>Supino reto</td><td>3</td><td>8–10</td></tr>
      </tbody>
    </table>
  </section>
</body>
</html>
```

## Elementos

| Elemento | Obrigatório | Seletor | Uso no app |
|---|---|---|---|
| Treino | sim, ao menos 1 | `section.day` | Cada bloco vira um treino, na ordem do arquivo |
| Nome do treino | sim | `.dayhead h2` dentro do bloco | Título do card e da tela do treino |
| Etiqueta | não | `.dayhead .tag` dentro do bloco | Etiqueta curta no card (ex.: `UPPER`) |
| Descrição | não | `p.focus` dentro do bloco | Texto abaixo do nome |
| Tabela de exercícios | sim, exatamente 1 por bloco | `table` dentro do bloco | Cada linha do `<tbody>` é um exercício |
| Título do plano | não | `header h1` | Sem ele, o app usa "Plano de treino" |
| Subtítulo | não | `header .lead` | Linha abaixo do título |
| Ciclo de semanas | não | tabela com a coluna "Período" fora de `section.day` | Ver [Ciclo de semanas](#ciclo-de-semanas-opcional) |

O `section` pode ter outras classes além de `day` (por exemplo `class="day destaque"`).

## Regras da tabela de exercícios

- Deve haver **exatamente uma** `<table>` dentro de cada `section.day` (contando tabelas aninhadas).
- Só as linhas dentro de `<tbody>` contam como exercícios. Coloque o cabeçalho em `<thead>`: uma linha de cabeçalho
  sem `<thead>` é tratada pelo HTML como parte do corpo e vira um "exercício" inválido.
- Cada linha tem **exatamente 3 células `<td>`**, nesta ordem: exercício, séries, repetições. Células `<th>` no corpo
  não são aceitas.
- Nenhuma das três células pode ficar vazia.
- Séries e repetições são **texto livre**: `3`, `3–4`, `8–10`, `até a falha`, `30 s` são aceitos e exibidos como estão.
- Não há limite de quantidade de treinos ou de exercícios além do limite de tamanho do arquivo.

## Ciclo de semanas (opcional)

Uma tabela **fora** de qualquer `section.day` cujo primeiro cabeçalho seja `Período` define um ciclo de semanas. O app
mostra a semana atual, o esforço-alvo e a orientação da fase. O ciclo começa no primeiro treino finalizado.

```html
<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Plano com ciclo</title></head>
<body>
  <header><h1>Plano com ciclo</h1><p class="lead">2 treinos · 4 semanas</p></header>
  <section class="day">
    <div class="dayhead"><h2>Treino A</h2><span class="tag">UPPER</span></div>
    <p class="focus">Peito e costas.</p>
    <table>
      <thead><tr><th>Exercício</th><th>Séries</th><th>Repetições</th></tr></thead>
      <tbody>
        <tr><td>Supino reto</td><td>3</td><td>8–10</td></tr>
        <tr><td>Remada curvada</td><td>3</td><td>8–10</td></tr>
      </tbody>
    </table>
  </section>
  <section class="day">
    <div class="dayhead"><h2>Treino B</h2><span class="tag">LOWER</span></div>
    <table>
      <thead><tr><th>Exercício</th><th>Séries</th><th>Repetições</th></tr></thead>
      <tbody>
        <tr><td>Agachamento</td><td>4</td><td>6–8</td></tr>
      </tbody>
    </table>
  </section>
  <section class="panel">
    <table>
      <thead><tr><th>Período</th><th>Esforço-alvo</th><th>Orientação</th></tr></thead>
      <tbody>
        <tr><td>Semanas 1–2</td><td>3 RIR</td><td>Cargas confortáveis, foco na técnica.</td></tr>
        <tr><td>Semana 3</td><td>2 RIR</td><td>Aumente a carga aos poucos.</td></tr>
        <tr><td>Semana 4</td><td>1 RIR</td><td>Semana mais intensa do ciclo.</td></tr>
      </tbody>
    </table>
    <p>RIR = repetições em reserva.</p>
  </section>
</body>
</html>
```

Regras:

- Pode haver **no máximo uma** tabela desse tipo. Ela é reconhecida pela primeira célula de cabeçalho: um `<th>` com o
  texto exato `Período` (na primeira linha do `<thead>` ou, sem `<thead>`, na primeira linha da tabela).
- As colunas devem ser **exatamente** `Período`, `Esforço-alvo` e `Orientação`, nessa ordem e com essa grafia.
- Cada linha de período tem 3 células `<td>`: período, esforço-alvo e orientação. Esforço-alvo e orientação não podem
  ficar vazios.
- O período é escrito como `Semana N` ou `Semanas N–M`. O separador pode ser hífen (`-`), meia-risca (`–`) ou travessão
  (`—`), com ou sem espaços. `Semana` com S maiúsculo; `Semana 1–2` e `Semanas 3` também são aceitos.
- As faixas são lidas na ordem da tabela: a primeira começa na semana 1, cada uma começa na semana seguinte ao fim da
  anterior (sem lacunas nem sobreposição) e nenhuma termina antes de começar.
- O total de semanas do ciclo é o fim da última faixa.
- Os parágrafos (`<p>`) do mesmo bloco da tabela (o `section` que a contém ou, sem `section`, o elemento pai) viram o
  texto de ajuda do ciclo, como texto puro. Parágrafos soltos diretamente no `<body>` não são usados.
- Sem essa tabela, o plano não tem ciclo e o recurso fica oculto no app. Com a tabela presente e inválida, a importação
  inteira falha.

## Limites do arquivo

- **Codificação:** UTF-8 obrigatório. Um arquivo com bytes inválidos em UTF-8 (por exemplo, salvo em Latin-1/Windows-1252)
  é recusado. A marca de ordem de bytes (BOM) do UTF-8 é aceita.
- **Tamanho:** no máximo 2 MB (2.097.152 bytes).
- **Tipo:** o seletor do Android abre arquivos `text/html`. Use a extensão `.html`.

## O que acontece na importação

- Arquivo novo, sem plano carregado: o plano é gravado e o app mostra "Plano “…” carregado: N treinos, M exercícios.".
- Mesmo arquivo de novo (conteúdo idêntico, byte a byte): nada muda e o app avisa que o plano já está carregado.
- Arquivo diferente com um plano já carregado: o app pede confirmação, substitui o plano, mantém o histórico, descarta o
  treino em andamento e zera o ciclo de semanas.

## Validar no computador

Com Node.js 22.22.2+, 24.15+ ou 26+ (versões exigidas pelo jsdom) e as dependências de desenvolvimento instaladas
(`npm install` na raiz do repositório):

```bash
npm run validar -- caminho/do/plano.html
```

O comando usa o mesmo parser do app, com os mesmos limites de tamanho e de codificação. Ele imprime o resumo do plano
(treinos, exercícios e ciclo) e sai com código 0, ou imprime "Plano inválido: …" e sai com código 1. Uso incorreto ou
arquivo inexistente saem com código 2.

## Mensagens de erro

No app, a mensagem aparece como "Não foi possível importar o arquivo. *mensagem* Nenhum dado foi alterado.". No
validador, como "Plano inválido: *mensagem*". Nas mensagens abaixo, `{n}` é um número e `{texto}` é um texto do arquivo.
"Bloco {n}" conta os `section.day` a partir de 1; "linha {n}" conta as linhas do `<tbody>` a partir de 1.

| Mensagem | O que significa e como corrigir |
|---|---|
| `Nenhum treino encontrado: o arquivo não contém blocos <section class="day">.` | Não há nenhum `section` com a classe `day`. Envolva cada treino em `<section class="day">`. |
| `Bloco {n}: nome do treino ausente (esperado em .dayhead h2).` | O bloco não tem nome. Inclua `<div class="dayhead"><h2>Nome</h2></div>` com texto. |
| `Bloco {n} ({texto}): esperada 1 tabela de exercícios, encontradas {n}.` | O bloco não tem tabela ou tem mais de uma. Deixe exatamente uma `<table>` por treino. |
| `Bloco {n} ({texto}): a tabela não tem linhas de exercício.` | A tabela não tem linhas no corpo. Inclua ao menos uma linha `<tr>` no `<tbody>`. |
| `Bloco {n} ({texto}), linha {n}: esperadas 3 colunas <td> (exercício, séries, repetições), encontradas {n} célula(s).` | A linha não tem 3 células `<td>`, ou tem `<th>` no corpo (provável cabeçalho fora do `<thead>`). |
| `Bloco {n} ({texto}), linha {n}: nome do exercício vazio.` | A primeira célula da linha está vazia. |
| `Bloco {n} ({texto}), linha {n}: séries vazias.` | A segunda célula da linha está vazia. |
| `Bloco {n} ({texto}), linha {n}: repetições vazias.` | A terceira célula da linha está vazia. |
| `Tabela de progressão: esperada 1 tabela com a coluna "Período", encontradas {n}.` | Há mais de uma tabela de ciclo fora dos treinos. Junte as faixas numa só tabela. |
| `Tabela de progressão: colunas esperadas Período, Esforço-alvo, Orientação; encontradas {texto}.` | O cabeçalho começa com "Período", mas as colunas não são exatamente as três esperadas. |
| `Tabela de progressão: nenhuma linha de período.` | A tabela de ciclo não tem linhas além do cabeçalho. |
| `Tabela de progressão, linha {n}: esperadas 3 colunas <td> (período, esforço-alvo, orientação), encontradas {n} célula(s).` | A linha de período não tem 3 células `<td>`. |
| `Tabela de progressão, linha {n}: período "{texto}" inválido (esperado "Semana N" ou "Semanas N–M").` | O período não segue o formato. Escreva, por exemplo, `Semana 3` ou `Semanas 1–2`. |
| `Tabela de progressão, linha {n}: período "{texto}" termina antes de começar.` | A faixa está invertida (ex.: `Semanas 4–2`). |
| `Tabela de progressão, linha {n}: o ciclo deve começar na semana 1.` | A primeira faixa não começa na semana 1. |
| `Tabela de progressão, linha {n}: período "{texto}" se sobrepõe ao anterior (esperado começar na semana {n}).` | A faixa repete semanas da faixa anterior. Comece na semana indicada. |
| `Tabela de progressão, linha {n}: falta a semana {n} entre os períodos (as faixas devem ser contíguas).` | Há uma lacuna entre faixas. Inclua a semana indicada. |
| `Tabela de progressão, linha {n}: esforço-alvo vazio.` | A segunda célula da linha de período está vazia. |
| `Tabela de progressão, linha {n}: orientação vazia.` | A terceira célula da linha de período está vazia. |
| `Arquivo maior que 2 MB.` | Reduza o arquivo (imagens embutidas costumam ser a causa). |
| `O arquivo não está codificado em UTF-8.` | Salve o arquivo novamente escolhendo a codificação UTF-8. |

## Prompt para pedir um plano a uma IA

Copie o texto abaixo, ajuste a parte entre colchetes e cole numa IA de sua preferência. Confira o resultado com
`npm run validar` ou importando no app; a responsabilidade pelo conteúdo do treino é de quem o usa.

```text
Monte um plano de treino de musculação para [descreva: objetivo, nível, dias por semana, tempo por sessão,
equipamentos disponíveis, limitações]. Responda apenas com um arquivo HTML completo, em UTF-8, em português,
seguindo estritamente estas regras:

1. Um <header> com <h1> (título do plano) e <p class="lead"> (resumo em uma linha).
2. Um <section class="day"> para cada treino. Dentro dele:
   - <div class="dayhead"><h2>Nome do treino</h2><span class="tag">ETIQUETA CURTA</span></div>
   - <p class="focus">descrição curta</p> (opcional)
   - exatamente uma <table>, com o cabeçalho em <thead> (Exercício, Séries, Repetições) e um exercício por linha
     no <tbody>, sempre com 3 células <td> preenchidas: exercício, séries, repetições.
3. Opcionalmente, fora de qualquer section.day, um <section class="panel"> com uma única tabela de ciclo cujo
   <thead> tenha exatamente as colunas Período, Esforço-alvo, Orientação. Cada linha do <tbody> tem 3 células
   <td>: período escrito como "Semana N" ou "Semanas N–M", esforço-alvo e orientação. As faixas começam na
   semana 1, sem lacunas nem sobreposição. Parágrafos <p> nesse mesmo section explicam os termos usados.
4. Não use JavaScript nem imagens. Pode incluir CSS em <style>.

Use exatamente esta estrutura (substitua o conteúdo):

INÍCIO DO MODELO
<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Título</title></head>
<body>
<header><h1>Título</h1><p class="lead">Resumo</p></header>
<section class="day">
<div class="dayhead"><h2>Treino A</h2><span class="tag">UPPER</span></div>
<p class="focus">Descrição</p>
<table>
<thead><tr><th>Exercício</th><th>Séries</th><th>Repetições</th></tr></thead>
<tbody>
<tr><td>Exercício 1</td><td>3</td><td>8–10</td></tr>
</tbody>
</table>
</section>
<section class="panel">
<table>
<thead><tr><th>Período</th><th>Esforço-alvo</th><th>Orientação</th></tr></thead>
<tbody>
<tr><td>Semanas 1–2</td><td>3 RIR</td><td>Orientação da fase</td></tr>
</tbody>
</table>
<p>Explicação dos termos.</p>
</section>
</body>
</html>
FIM DO MODELO
```
