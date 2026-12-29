# KongLift

App Android offline para acompanhar um plano de treino importado de um arquivo HTML.
Uma única Activity hospeda uma WebView em tela cheia. A WebView serve um app web em JavaScript puro
a partir de `app/src/main/assets/`, pela origem `https://appassets.androidplatform.net` (`WebViewAssetLoader`, nunca `file://`).

- applicationId e namespace: `br.app.konglift`; versão 1.0.0 (versionCode 1)
- minSdk 26; compileSdk/targetSdk 37
- O app não declara permissões nem INTERNET, e a navegação para outras origens é bloqueada.

## Identidade visual

- Tema escuro único. A paleta fica em tokens no `:root` de `style.css`: `--accent` `#BEFC38` (texto sobre ele em `#08090B`),
  `--bg` `#08090B`, `--surface` `#17191D`, `--text` `#F5F5F5`, `--text-muted` `#9CA3AF` e `--alert` `#FF4757`.
  `--record` (`#FF7A30`) está reservado a recordes pessoais e não é usado.
- O teste `test/palette.test.js` verifica a paleta, o contraste mínimo de 4.5:1 nos pares de texto usados,
  a ausência de cores fora da paleta e de cores da paleta anterior em assets, recursos e código nativo.
- Os arquivos-fonte da marca ficam em `marca/`. O ícone adaptativo usa fundo `#08090B` e o PNG de 432×432
  como foreground e monochrome; o logo vai para `app/src/main/assets/konglift_logo.png`.
- O KongLift é um app novo para o Android: os dados do antigo `br.app.meutreino` não são migrados.

## Pré-requisitos

| Item | Versão usada | Observação |
|---|---|---|
| JDK | 21 (o AGP exige 17 ou superior) | basta `java` no PATH |
| Android SDK | `platforms;android-37.0`, `build-tools;37.0.0`, `platform-tools` 37.0.3 | em `~/Android/Sdk` |
| Gradle | 9.8.1 | baixado pelo wrapper, com SHA-256 fixado em `gradle/wrapper/gradle-wrapper.properties` |
| Node.js | 24 | só para os testes do app web |

O `local.properties` (fora do Git) aponta para o SDK:

```properties
sdk.dir=/home/<usuario>/Android/Sdk
```

As versões de AGP, Kotlin e bibliotecas ficam centralizadas em `gradle/libs.versions.toml`.

### Observação sobre o cmdline-tools 24

A partir do cmdline-tools 24.0, o `sdkmanager` é um invólucro da Android CLI (`bin/android`). Na primeira execução,
ele baixa o binário `~/.android/bin/android-cli` (canal latest), e a coleta de métricas vem **ligada por padrão**.
Para não enviar métricas, passe `--no-metrics` em toda chamada à CLI. Os pacotes deste projeto foram instalados assim;
o `--licenses` não tem mais efeito nesse invólucro.

## Build

```bash
./gradlew :app:assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:lintDebug
```

## Versão para distribuição (release)

O build release não é depurável, não é minificado e é assinado com a chave de debug local (`~/.android/debug.keystore`,
via `signingConfig` debug). Não há keystore própria do projeto.

```bash
./gradlew :app:assembleRelease
mkdir -p dist
cp app/build/outputs/apk/release/app-release.apk dist/KongLift-<versionName>.apk   # dist/ fica fora do Git
```

Validação do APK gerado (build-tools 37.0.0):

```bash
BT=~/Android/Sdk/build-tools/37.0.0
$BT/apksigner verify --print-certs dist/KongLift-<versionName>.apk   # "Verifies" e o SHA-256 do certificado abaixo
$BT/aapt2 dump badging dist/KongLift-<versionName>.apk | grep -E "^package:|debuggable"   # sem application-debuggable
$BT/aapt2 dump permissions dist/KongLift-<versionName>.apk          # só a linha "package:", nenhuma permissão
sha256sum dist/KongLift-<versionName>.apk
```

Certificado esperado: `CN=Android Debug, O=Android, C=US`, SHA-256
`0aa5a8ca632ed43a2550451feb79399413346353f2f61f32cbc53ebe36683e0d`.

Para gerar versões futuras:
1. em `app/build.gradle.kts`, incremente `versionCode` (sempre maior que o anterior; o Android recusa atualizar para um código menor)
   e ajuste `versionName`;
2. gere na **mesma máquina, com a mesma `~/.android/debug.keystore`**. Com outro certificado, o Android recusa a atualização
   e a única saída é desinstalar, o que apaga os dados de treino;
3. confira o SHA-256 do certificado com `apksigner` antes de distribuir.

Riscos dessa escolha: a chave de debug não tem senha forte, é gerada automaticamente pelo SDK e não pode ser recuperada. Se ela
for apagada ou recriada, as próximas versões não atualizam as instalações existentes. Faça um backup seguro do arquivo, fora do Git.
O APK não serve para a Play Store, que recusa certificados de debug.

## Como instalar (para quem recebe o APK)

1. Copie `KongLift-<versão>.apk` para o celular (Android 8.0 ou superior).
2. Abra o arquivo pelo gerenciador de arquivos e permita a instalação de apps desta origem, se o Android pedir.
3. Toque em "Instalar". O app não pede nenhuma permissão e funciona sem internet.
4. Para atualizar, instale o APK da versão nova por cima; os dados são mantidos. Não desinstale antes: desinstalar apaga o
   plano e o histórico.

Se o Android disser que o app não pode ser atualizado ou que o pacote conflita, o APK novo foi assinado com outra chave:
não desinstale e fale com quem enviou o arquivo.

## Testes

```bash
npm ci                         # instala jsdom (devDependency)
npm test                       # parser, estado, armazenamento, fluxo do app, regras dos assets
./gradlew :app:testDebugUnitTest   # JVM: gravação atômica, envelope JSON, origem/MIME
```

Para abrir o app web num navegador local, sem o Android (usa `localStorage` no lugar da ponte nativa):

```bash
npm run serve   # http://127.0.0.1:8080
```

## Instalação via adb

```bash
ADB=~/Android/Sdk/platform-tools/adb
$ADB devices -l                                   # deve haver exatamente um dispositivo
$ADB install -r app/build/outputs/apk/debug/app-debug.apk
$ADB shell am start -n br.app.konglift/.MainActivity
$ADB push amostras/treino_readaptacao.html /sdcard/Download/   # amostra para importar pelo seletor
```

Em aparelhos Xiaomi/HyperOS, pode ser preciso ativar "Instalar via USB" nas opções do desenvolvedor.
O `install -r` preserva os dados do app, inclusive entre debug e release (mesma chave). Os dados ficam em `files/state.json`,
que pode ser inspecionado só num build de debug (no release, `run-as` é recusado) com:

```bash
$ADB exec-out run-as br.app.konglift cat files/state.json
```

## Formato do HTML aceito

O parser usa `DOMParser`, ignora tudo o que estiver fora de `section.day` e nunca executa scripts do arquivo:
`script`, `style`, `template` e `noscript` são removidos antes da extração, e o conteúdo entra na tela só via `textContent`.

```html
<header>
  <h1>Título do plano</h1>
  <p class="lead">Subtítulo</p>
</header>
<section class="day">
  <div class="dayhead"><h2>Dia 1 — Superiores A</h2><span class="tag">UPPER</span></div>
  <p class="focus">Ênfase em ...</p>
  <table>
    <tbody>
      <tr><td>Supino reto com barra</td><td>3</td><td>8–10</td></tr>
    </tbody>
  </table>
</section>
```

Regras:
- cada `section.day` tem exatamente uma tabela, e cada `tr` do `tbody` tem exatamente 3 `td` não vazios (exercício, séries e repetições, ambos como texto, então "3-4" é válido);
- a importação é tudo ou nada: um erro aponta o bloco e a linha, e nada é gravado;
- o tamanho máximo é 2 MB, em UTF-8 válido;
- a identidade do exercício é a posição dele (índice do treino + posição na tabela);
- reimportação: o arquivo é identificado pelo SHA-256 do conteúdo. Se for idêntico e já tiver sido lido pela versão atual do parser
  (`parserVersion` no plano), nada é gravado e o app avisa. Se for idêntico mas lido por um parser anterior, o plano é atualizado,
  preservando a sessão em andamento, o histórico e o início do ciclo. Se for diferente, o app pede confirmação, substitui o plano,
  preserva o histórico, descarta a sessão em andamento e zera o ciclo.

### Ciclo de semanas (opcional)

Uma tabela fora de `section.day` cujo primeiro cabeçalho é "Período" define o ciclo:

```html
<section class="panel">
  <table>
    <thead><tr><th>Período</th><th>Esforço-alvo</th><th>Orientação</th></tr></thead>
    <tbody>
      <tr><td>Semanas 1–2</td><td>3–4 RIR</td><td>Finalize cada série ...</td></tr>
      <tr><td>Semana 3</td><td>2 RIR</td><td>...</td></tr>
    </tbody>
  </table>
  <p>O que é RIR? ...</p>
</section>
```

- as colunas devem ser exatamente Período, Esforço-alvo e Orientação, com uma única tabela desse tipo no arquivo;
- o período é "Semana N" ou "Semanas N–M" (hífen, meia-risca ou travessão). As faixas começam em 1, são contíguas e não se sobrepõem,
  e o total de semanas é o maior M;
- os parágrafos do mesmo bloco (`section` que contém a tabela) viram texto de ajuda, sempre como texto puro;
- sem a tabela, o plano não tem ciclo e o recurso fica oculto. Com a tabela inválida, a importação inteira falha, com a linha indicada.

Regras:
- o ciclo começa na data local da primeira sessão finalizada do plano. A semana atual é `floor(dias desde o início / 7) + 1`,
  contada por data de calendário (imune a horário de verão);
- a tela inicial mostra "Semana X de N", o esforço-alvo, a orientação da fase e "Treinos nesta semana: k de T". k conta os treinos distintos
  cuja sessão foi gravada com a semana X e finalizada a partir do instante em que o ciclo atual começou (`cycleStartedAt`),
  de modo que sessões de um ciclo anterior nunca entram; T é o número de treinos do plano. A tela do treino mostra o esforço-alvo da semana
  (antes do primeiro treino, o da semana 1);
- "Semana anterior" e "Próxima semana" deslocam o início em 7 dias, com confirmação. "Próxima semana" na semana N conclui o ciclo;
  "Semana anterior" no ciclo concluído volta para a semana N;
- depois da semana N, aparece "Ciclo de N semanas concluído" com "Iniciar novo ciclo", que zera o início e preserva o histórico;
- cada sessão do histórico guarda a semana do ciclo em que foi finalizada (`null` sem ciclo ou após o fim).
- selo dos cards de treino: com ciclo ativo, "Concluído nesta semana · d/t", pelo mesmo critério de "Treinos nesta semana"
  (com várias sessões do treino na semana, vale a mais completa; em empate, a mais recente). Com ciclo pendente ou concluído, não há selo.
  Em plano sem ciclo, continua "Concluído hoje · d/t" (sessão do dia de calendário). O selo é só exibição: o histórico não muda.

### Estado salvo

`schemaVersion` 2. Um estado v1 é migrado na leitura (plano sem ciclo, `parserVersion` 1, início nulo) e só é regravado na próxima
alteração. O início do ciclo é guardado como data local `AAAA-MM-DD` (`cycleStart`, deslocada pelo ajuste manual)
e como instante da sessão que o iniciou (`cycleStartedAt`, usado só como corte da contagem).

## Decisões e limitações conhecidas

- **Backup:** `allowBackup="false"`, sem `dataExtractionRules`. Não há backup em nuvem, mas a transferência
  direta entre aparelhos continua permitida pelo sistema. O aviso de lint `DataExtractionRules` foi aceito.
- **Avisos de lint aceitos:** `DataExtractionRules`, `SetJavaScriptEnabled` (necessário: o app é JS servido localmente,
  com CSP restritiva) e `AndroidGradlePluginVersion`.
- **Seletor interrompido:** se o processo morrer com o seletor de arquivos aberto, a seleção é descartada e
  a importação precisa ser repetida. Nada é gravado parcialmente.
- **Estado corrompido:** se o `state.json` não puder ser lido ou tiver um `schemaVersion` desconhecido, o app não grava nada por cima
  e preserva o arquivo bruto.
- **Duração:** é arredondada para o minuto mais próximo (4 min 45 s aparece como "5 min"; abaixo de 30 s aparece como "menos de 1 min").
- **Horizontal:** funciona sem recriar a Activity, mas a altura útil fica pequena (cabeçalho e botão fixo ocupam espaço).
- **HyperOS (POCO X8 Pro, Android 17):** ao voltar do seletor de arquivos, o sistema registra
  `E ActivityThread: fail in deliverResultsIfNeeded java.lang.NullPointerException … Bundle.getString(…)`,
  sem stack trace. O erro se repete a cada uso do seletor, mas não tem efeito observável: a Activity não é recriada,
  o processo é o mesmo e o resultado chega ao app. Nenhum código do app ou do androidx aparece no registro.
  A hipótese, não confirmada, é que seja código do próprio framework do fabricante.
- **Fora de escopo:** login, nuvem, notificações, cronômetro, edição do plano, exibição das orientações textuais e keystore de release própria.
