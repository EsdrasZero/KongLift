# Como instalar o KongLift

Guia para quem recebeu o APK do KongLift e quer instalá-lo num celular Android.

## Antes de começar

- O KongLift funciona em **Android 8.0 ou superior**.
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
superiores/inferiores, ciclo de 6 semanas), anexado à versão 1.0.0:
<https://github.com/EsdrasZero/KongLift/releases/download/v1.0.0/treino_readaptacao.html>.

Para montar o seu próprio plano, use o modelo [`amostras/modelo_plano.html`](../amostras/modelo_plano.html). As regras
do formato e um prompt pronto para pedir um plano a uma IA estão em [FORMATO_DO_PLANO.md](FORMATO_DO_PLANO.md).

## Atualizar para uma versão nova

Instale o APK da versão nova por cima da atual: o plano, o histórico e o ciclo de semanas são mantidos.
**Não desinstale antes**: desinstalar, ou limpar os dados do app, apaga tudo, e não há backup em nuvem.

Se o Android disser que o app não pode ser atualizado ou que o pacote é incompatível com o instalado, o APK novo foi
assinado com outra chave. Não desinstale; fale com quem enviou o arquivo.

## Desinstalar

Desinstale pelas configurações do Android, como qualquer outro app. Os dados do KongLift são apagados junto.
