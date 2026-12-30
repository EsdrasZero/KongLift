# Como instalar o KongLift

Guia para quem recebeu o APK do KongLift e quer instalá-lo num celular Android.

## Antes de começar

- O KongLift funciona em **Android 8.0 ou superior**, com o **WebView do Android 92 ou superior** (o componente
  "Android System WebView", ou o Chrome nos aparelhos que o usam no lugar dele). Com um WebView mais antigo o app abre,
  mas não consegue importar o plano: aparece "Não foi possível salvar os dados" e nada é alterado. Nesse caso, atualize
  o "Android System WebView" pela Play Store e tente de novo.
- O app não pede nenhuma permissão, não usa internet e guarda os dados só no aparelho.
- Ele não está na Google Play: a instalação é feita a partir do arquivo APK.

## 1. Baixar o APK

Baixe o arquivo `KongLift-<versão>.apk` da página de versões do projeto:
<https://github.com/EsdrasZero/KongLift/releases>. Se alguém enviou o arquivo por outro meio, confira a origem antes de
instalar e, se possível, o SHA-256 (passo 2).

## 2. Conferir o SHA-256 (opcional)

O SHA-256 é uma "impressão digital" do arquivo. Se ela for igual à publicada nas notas da versão, o arquivo não foi
alterado. A conferência é feita num computador, antes de copiar o APK para o celular:

- **Linux:** `sha256sum KongLift-<versão>.apk`
- **macOS:** `shasum -a 256 KongLift-<versão>.apk`
- **Windows (PowerShell):** `Get-FileHash KongLift-<versão>.apk -Algorithm SHA256`

Compare o resultado com o valor das notas da versão. Se for diferente, não instale.

## 3. Permitir a instalação e instalar

1. Abra o APK no celular, pelo gerenciador de arquivos ou pela lista de downloads do navegador.
2. Na primeira vez, o Android pode avisar que a instalação de apps dessa origem não está liberada e oferecer um atalho
   para as configurações. Permita a instalação para o app que você está usando para abrir o arquivo e volte.
3. Toque em **Instalar** e depois em **Abrir**.

Os nomes das opções variam conforme a marca e a versão do Android. Se tiver dúvida, consulte a ajuda do próprio
aparelho.

### Verificação de desenvolvedores do Android

O Google passou a exigir, em aparelhos Android certificados, que apps sejam registrados por desenvolvedores
verificados. A exigência começou em 30 de setembro de 2026 em alguns países, entre eles o Brasil, e a expansão para
todos os países está prevista para 2027. O KongLift é distribuído fora das lojas e assinado com um certificado de
desenvolvimento, sem esse registro. Dependendo do aparelho, da versão do sistema e de onde o arquivo foi aberto, o
Android pode mostrar avisos adicionais ou exigir um procedimento extra para instalar apps de desenvolvedores não
verificados.

As regras, os prazos e as opções para quem instala estão na página oficial:
<https://developer.android.com/developer-verification>.

## 4. Importar um plano de treino

1. Copie para o celular o arquivo HTML do seu plano (por exemplo, para a pasta Download).
2. Abra o KongLift e toque em **Importar plano**.
3. Escolha o arquivo. O app mostra quantos treinos e exercícios foram carregados.

Para experimentar o app sem montar um plano, baixe direto no celular o plano de exemplo (4 sessões por semana, divisão
superiores/inferiores, ciclo de 6 semanas), anexado à versão mais recente:
<https://github.com/EsdrasZero/KongLift/releases/latest/download/treino_readaptacao.html>.

Para montar o seu próprio plano, use o modelo [`amostras/modelo_plano.html`](../amostras/modelo_plano.html). As regras
do formato e um prompt pronto para pedir um plano a uma IA estão em [FORMATO_DO_PLANO.md](FORMATO_DO_PLANO.md).

## 5. Registrar cargas e repetições

A partir da versão 1.2.0, cada exercício da tela de treino tem o botão **Séries**:

1. Toque em **Séries** no exercício. Aparecem as séries previstas no plano.
2. Digite a carga em kg (pode usar vírgula ou ponto, por exemplo `42,5`; deixe vazio para peso do corpo) e as
   repetições.
3. Toque em **Confirmar**. A série só é salva quando confirmada.

Se você já fez o mesmo exercício antes, o app mostra a **última vez** como sugestão, em cinza. Ela só vira valor se você
tocar em **Usar sugestão** e depois em **Confirmar**. Use **+ Série** e **− Série** para mudar quantas séries vai fazer.
Ao confirmar todas as séries previstas, o exercício é marcado. Você também pode marcar sem registrar cargas, como antes.
No **Histórico**, toque num treino para ver os exercícios, as séries, as cargas e as repetições.

## 6. Fazer backup dos dados

A partir da versão 1.2.0, o botão **Backup** da tela inicial abre a tela de backup.

### Exportar

1. Toque em **Backup** e depois em **Exportar backup**.
2. O Android abre a tela de salvar arquivo. Escolha a pasta (por exemplo, Download) e confirme o nome sugerido,
   `konglift-backup-AAAA-MM-DD.json`.
3. O app avisa quando o arquivo foi gravado. Se você cancelar, nada é gravado.

O arquivo contém tudo: plano, ciclo de semanas, histórico e o treino em andamento. O app continua sem pedir permissão de
armazenamento: ele só grava no lugar que você escolheu.

Se você escolher um arquivo que já existe, o Android o substitui ou, em alguns aparelhos (como os com HyperOS), cria
outro com “(1)” no nome. Se a gravação falhar, o app não apaga um arquivo que já
tinha conteúdo e avisa que ele pode estar incompleto; ele só remove o arquivo que acabou de criar se ainda estiver vazio.

### Onde guardar

- **Exporte antes de desinstalar, limpar os dados do app ou trocar de celular.** Essas ações apagam os dados e as cópias
  de segurança internas; só o arquivo exportado sobrevive.
- **Guarde uma cópia fora do celular**, num computador ou num serviço de nuvem de sua escolha. Um arquivo que fica só na
  pasta Download se perde junto com o aparelho.
- **O arquivo não é criptografado.** É um JSON legível com o seu plano e o seu histórico de treinos. Trate-o como
  qualquer arquivo pessoal. O SHA-256 que vai dentro dele detecta arquivo danificado ou cortado, mas não é uma assinatura
  e não impede que alguém o altere de propósito.

### Restaurar

1. Toque em **Backup** e depois em **Restaurar backup**.
2. Escolha o arquivo `.json`. Todos os arquivos aparecem para seleção; o app confere o conteúdo e recusa, com uma mensagem
   específica, o que não for um backup válido do KongLift, sem alterar nada. Um arquivo vazio (0 bytes) tem aviso
   próprio: a cópia ou o download dele falhou, e é preciso usar outra cópia.
3. O app mostra os dados de hoje e os do backup (nome do plano, número de sessões e data da exportação). Confirme em
   **Substituir dados**.

A restauração substitui **todos** os dados atuais. Antes, o app guarda uma cópia de segurança dos dados atuais no
armazenamento interno (as três mais recentes são mantidas).

### Desfazer a última restauração

Quando existe uma cópia de segurança, a tela de backup mostra **Desfazer última restauração**, que volta aos dados
guardados na cópia mais recente. Os dados atuais também são copiados antes, então desfazer pode ser desfeito. Depois de
limpar os dados do app não há cópia, e a opção não aparece.

### Se o app não conseguir ler os dados

Se os dados salvos estiverem danificados, o app mostra uma tela de erro e não grava nada. Para recuperar:

1. Toque em **Guardar cópia e recomeçar**. Os dados ilegíveis ficam guardados num arquivo separado dentro do app, e o app
   recomeça vazio.
2. Abra **Backup → Restaurar backup** e escolha o seu backup exportado mais recente.

A restauração não é oferecida na própria tela de erro.

## Como atualizar

Quando sair uma versão nova, siga estes passos:

1. **Exporte um backup**, se a sua versão já tiver o botão **Backup** (a 1.0.0 não tem): **Backup → Exportar backup**.
   É só por precaução.
2. **Baixe o APK novo.** Na tela inicial do app, toque em **Verificar atualizações**: o navegador abre a página de
   versões do KongLift. Baixe o arquivo `KongLift-<versão>.apk` da versão mais recente.
3. **Abra o arquivo baixado** pelo navegador ou pelo gerenciador de arquivos.
4. **Toque em Atualizar.**

> **Nunca desinstale a versão antiga.** Desinstalar apaga o plano, o histórico e as cópias de segurança. O app novo é
> instalado por cima do antigo e mantém tudo.

Dá para atualizar direto de qualquer versão anterior, por exemplo da 1.0.0 para a 1.2.0: plano, ciclo de semanas, treino
em andamento e histórico são mantidos. Os treinos feitos antes da 1.2.0 aparecem no histórico sem cargas.

O botão **Verificar atualizações** só abre a página no navegador; o app continua sem acesso à internet. Se aparecer o
aviso de que nenhum navegador está disponível, abra o endereço <https://github.com/EsdrasZero/KongLift/releases> em
outro aparelho.

Se o Android disser que o app não pode ser atualizado ou que o pacote é incompatível com o instalado, o APK novo foi
assinado com outra chave. Não desinstale; fale com quem enviou o arquivo.

## Desinstalar

Desinstale pelas configurações do Android, como qualquer outro app. Os dados do KongLift e as cópias de segurança
internas são apagados junto. Se quiser guardar o histórico, exporte um backup antes.
