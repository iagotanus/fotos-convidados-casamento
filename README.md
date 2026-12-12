# Fotos do casamento

Site estático para exibir as fotos dos convidados e permitir o envio delas a uma pasta do Google Drive. O site pode ser publicado pelo GitHub Pages; o Google Apps Script faz a integração com o Drive.

## Busca de fotos com selfie

Na galeria, a pessoa pode tirar ou escolher uma selfie. No computador, o botão de câmera usa a webcam; no celular, o navegador também pode abrir a câmera pelo seletor de imagens. O acesso à webcam exige permissão e uma conexão segura (HTTPS ou localhost). A galeria cria 60 cartões por vez e carrega miniaturas menores; use **Carregar mais fotos** para ver o restante. A busca facial analisa a selfie no navegador e envia apenas seu descritor numérico ao Apps Script, que compara com o índice privado no Drive. O descritor da selfie não é armazenado pela aplicação. Os descritores das fotos são dados biométricos: ficam em partes privadas no Drive e numa cópia local do navegador usado para atualizar o índice. Informe os visitantes sobre esse processamento; o endpoint de busca é público para que a galeria funcione, mas os arquivos do índice e o token administrativo devem permanecer privados. A biblioteca e os modelos são carregados sob demanda do jsDelivr. A ferramenta administrativa em [`indexer.html`](indexer.html) calcula uma vez os descritores das fotos existentes; nas execuções seguintes, reprocessa apenas fotos novas ou alteradas usando o armazenamento local do mesmo navegador. O índice é enviado em partes menores, e o manifesto só é atualizado depois que todas forem salvas.

O reconhecimento pode não encontrar todas as fotos e pode apresentar resultados incorretos. A selfie deve mostrar apenas uma pessoa. Os visitantes escolhem explicitamente a imagem que desejam usar na busca.

## Configuração do Google Drive

1. Crie uma pasta no Drive dedicada às fotos que serão exibidas. A galeria lista todas as imagens dessa pasta, então não use uma pasta com arquivos privados.
2. Copie o ID da pasta a partir do endereço do Drive. Ele é o trecho que vem depois de `/folders/`; não inclua parâmetros como `?hl=pt-br`.
3. Crie um projeto em [script.google.com](https://script.google.com/) e cole o conteúdo de [`apps-script/Code.gs`](apps-script/Code.gs) no arquivo `Code.gs`.
4. No início do script, confira se `FOLDER_ID` contém o ID da pasta de fotos.
5. Execute `initializeFacialIndex` no editor do Apps Script e autorize a criação de um arquivo de índice privado no seu Drive. Nos registros da execução, copie o token administrativo e guarde-o em local seguro; não o publique nem o compartilhe. O arquivo privado é configurado automaticamente nas propriedades do script.
6. Publique o projeto como **Aplicativo da Web**, executando como você e permitindo acesso a **Qualquer pessoa**. Copie a URL terminada em `/exec`.
7. Em [`config.js`](config.js), atribua essa URL à constante `WEDDING_APPS_SCRIPT_URL`.
8. Compartilhe a **pasta de fotos** no Drive com acesso de visualização para **qualquer pessoa com o link**. O arquivo do índice facial deve permanecer privado; não o coloque na pasta compartilhada de fotos. As fotos enviadas herdam o acesso da pasta; o script não altera as permissões individualmente. Se sua conta ou organização não permitir compartilhamento público, as fotos não poderão ser exibidas publicamente.
9. Publique o site e abra [`indexer.html`](indexer.html) no mesmo navegador e endereço do site que serão usados para futuras atualizações. Cole o token administrativo e selecione **Gerar / atualizar índice**. Na primeira execução, o navegador analisa toda a coleção e envia o índice em partes; mantenha a aba aberta até o salvamento terminar. O índice ativo só é substituído depois que todas as partes forem salvas. Depois, novas execuções reaproveitam os descritores guardados no IndexedDB e analisam somente fotos novas ou alteradas.
10. Publique uma nova versão do Apps Script após qualquer alteração em `Code.gs`. Para atualizar o índice depois de novos envios, abra novamente `indexer.html` no mesmo navegador e gere o índice atualizado. Se limpar os dados do navegador ou usar outro dispositivo, o indexador terá que reconstruir os descritores.

Sempre que alterar `Code.gs`, publique uma **nova versão** em **Implantar → Gerenciar implantações → Editar → Nova versão → Implantar**. A galeria também converte os links antigos de miniatura para URLs diretas para manter compatibilidade com implantações existentes. Alterações em `config.js`, `app.js` ou `indexer.js` também precisam ser publicadas no GitHub Pages para chegarem ao site.

Se o envio falhar, abra **Apps Script → Execuções** no mesmo projeto e confira a execução mais recente de `doPost`. O script registra `UPLOAD_STARTED`, `UPLOAD_SUCCEEDED` ou `UPLOAD_FAILED` e a etapa da falha. Se nenhuma execução aparecer, confira se está olhando o projeto associado à URL `/exec` configurada em `config.js`.

Se o botão ficar em “Enviando…”, confirme que a implantação ativa do Apps Script e o site usam as versões atualizadas: a página aguarda uma confirmação do Apps Script e encerra a espera após 45 segundos se ela não chegar.

> O endpoint de envio é público e qualquer visitante pode adicionar imagens à pasta compartilhada. Use uma pasta dedicada, considere os limites e as políticas de compartilhamento da sua conta Google e não coloque arquivos privados nela. O site permite selecionar várias imagens por envio, processadas uma de cada vez; cada imagem deve ser JPEG, PNG ou WebP e ter até 8 MB.

## Publicação no GitHub Pages

Em **Settings → Pages**, escolha a branch `main` e a pasta `/ (root)`. Depois de publicar, acesse a URL informada pelo GitHub Pages.

## Desenvolvimento local

Sirva a pasta com um servidor HTTP local para testar a webcam; o acesso à câmera não funciona em contextos inseguros. Sem configurar `APPS_SCRIPT_URL`, a página explica que a galeria e o envio ainda não estão conectados.
