; Regem Edge — instalador de UM CLIQUE (Inno Setup 6+).
; Compile no Windows com o Inno Setup (https://jrsoftware.org/isdl.php).
;
; O instalador faz TODO o local automaticamente (Postgres/Node embutidos, banco,
; senha, certificado, servicos, migrations, confiar o ca.pem). Na tela ele so pede a
; conta C&O - e, ANTES de copiar qualquer arquivo, resolve com a nuvem a loja (empresa
; com mais de uma) e o codigo de seguranca (loja que ja tem servidor em outro
; computador). A conversa com a nuvem fica em assistente-nuvem.iss (#include).
;
; ANTES de compilar:
;   1) na pasta backend/:  npm run build && node edge/package.mjs   (gera ../regem-edge-dist)
;   2) edite as 2 constantes abaixo (CloudApi e a chave PUBLICA da licenca)
;   3) (recomendado, p/ nao exigir nada pre-instalado) coloque os binarios portateis em:
;        edge\bundle\node\   (node.exe, npm.cmd, …)        -> https://nodejs.org (zip "Windows Binary")
;        edge\bundle\pgsql\  (bin\initdb.exe, postgres.exe) -> EnterpriseDB "PostgreSQL Binaries" (zip)
;        edge\bundle\nssm\   (nssm.exe)                     -> https://nssm.cc
;      Sem esses, o instalador usa o Node/Postgres/NSSM ja instalados no PC.
; Veja edge\COMPILAR-INSTALADOR.md para o passo a passo.

#define AppName "Regem Edge"
#define AppVer  "1.19.0"
; ==== EDITE ESTES 2 VALORES ANTES DE COMPILAR ====
#define MyCloudApi     "https://api.dmsregem.com/api/v1"
#define MyLicensePubKey "LS0tLS1CRUdJTiBQVUJMSUMgS0VZLS0tLS0KTUNvd0JRWURLMlZ3QXlFQW9SY2phUGJjb0ZQYjk2dFBiSExFcHUzVmNDUjY1TlpwUFRuNWJWQmgwZ289Ci0tLS0tRU5EIFBVQkxJQyBLRVktLS0tLQo"   ; (nao e segredo — a mesma para todas as lojas)

[Setup]
AppName={#AppName}
AppVersion={#AppVer}
DefaultDirName=C:\regem-edge
DisableProgramGroupPage=yes
PrivilegesRequired=admin
OutputBaseFilename=RegemEdgeSetup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; Icone do Regem no instalador e em "Aplicativos instalados" - o mesmo dos atalhos (edge\regem.ico,
; gerado da marca do app frontend/src/app/icon.svg).
SetupIconFile=regem.ico
UninstallDisplayIcon={app}\backend\edge\regem.ico
; So instala em Windows 64-bit (os binarios embutidos Postgres/Node sao x64) e roda o
; instalador em modo 64-bit (sem redirecionamento WOW64 -> {sys} = System32 real).
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Files]
; App (gerado por edge/package.mjs) -> {app}\backend
; ignoreversion: os icones (edge\bandeja\*.exe) saem do csc com versao 0.0.0.0, e sem esta opcao o Inno NAO troca um .exe
; com a MESMA versao do instalado - reinstalar mantinha o icone da primeira instalacao (ERR-323).
Source: "..\..\regem-edge-dist\*"; DestDir: "{app}\backend"; Flags: recursesubdirs createallsubdirs ignoreversion
; Binarios portateis EMBUTIDOS (opcionais) — se a pasta existir, sao empacotados:
Source: "bundle\node\*";  DestDir: "{app}\node";  Flags: recursesubdirs createallsubdirs skipifsourcedoesntexist
; Postgres: SO o que o servidor precisa (bin/lib/share). Exclui pgAdmin 4,
; StackBuilder, doc, include, symbols — inuteis e pesados (pgAdmin gerava o erro
; de ucrtbase.dll na extracao). Deixa o .exe bem menor.
; ignoreversion: na reinstalacao o Postgres da loja troca o CONJUNTO inteiro (17.10 -> 17.12). Sem ela, uma DLL com o
; mesmo numero de versao ficava a antiga, misturada com os executaveis novos (ERR-323). O preflight (secao 8) so deixa
; sair o pacote da linha 17 (a do banco da loja) e na minima dela - outra versao principal nao abre o banco da loja.
Source: "bundle\pgsql\bin\*";   DestDir: "{app}\pgsql\bin";   Flags: recursesubdirs createallsubdirs skipifsourcedoesntexist ignoreversion
Source: "bundle\pgsql\lib\*";   DestDir: "{app}\pgsql\lib";   Flags: recursesubdirs createallsubdirs skipifsourcedoesntexist ignoreversion
Source: "bundle\pgsql\share\*"; DestDir: "{app}\pgsql\share"; Flags: recursesubdirs createallsubdirs skipifsourcedoesntexist ignoreversion
Source: "bundle\nssm\*";  DestDir: "{app}\nssm";  Flags: recursesubdirs createallsubdirs skipifsourcedoesntexist
; Runtime do Windows (VC++ x64) — o Postgres embutido precisa dele. Coloque em
; edge\bundle\vc_redist.x64.exe (baixe: https://aka.ms/vs/17/release/vc_redist.x64.exe).
Source: "bundle\vc_redist.x64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall skipifsourcedoesntexist
; A ponte do chat (iFood e 99) - so com "Sim" na pagina dela (pedido do dono, 15/11/2026). Gerada por
; ponte-chat/empacotar.mjs em ..\..\regem-ponte-dist (fora do regem-edge-dist: o .zip de atualizacao nao leva a ponte).
; Sem skipifsourcedoesntexist de proposito: sem o pacote, o .exe NAO compila (nunca sai oferecendo a ponte sem ela).
Source: "..\..\regem-ponte-dist\*"; DestDir: "{app}\ponte"; Flags: recursesubdirs createallsubdirs ignoreversion; Check: TemPonte

[InstallDelete]
; Atualizar a ponte: o codigo dela sai inteiro antes da copia (arquivo que deixou de existir numa versao nova nao fica).
; A pasta de dados (pareamento, sessoes do iFood e da 99) fica em %APPDATA%\Regem Ponte do chat e nao e tocada.
Type: filesandordirs; Name: "{app}\ponte\resources\app"; Check: TemPonte

[Icons]
; Os atalhos da ponte (Area de trabalho e menu Iniciar > Regem), com o icone do Regem. Saem ao desinstalar.
Name: "{commonprograms}\Regem\Regem Ponte do chat"; Filename: "{app}\ponte\Regem Ponte do chat.exe"; \
  WorkingDir: "{app}\ponte"; IconFilename: "{app}\ponte\resources\app\assets\regem.ico"; Check: TemPonte
Name: "{commondesktop}\Regem Ponte do chat"; Filename: "{app}\ponte\Regem Ponte do chat.exe"; \
  WorkingDir: "{app}\ponte"; IconFilename: "{app}\ponte\resources\app\assets\regem.ico"; Check: TemPonte

[Run]
; 1) Instala o VC++ Redistributable silenciosamente (se estiver no bundle).
Filename: "{tmp}\vc_redist.x64.exe"; Parameters: "/install /quiet /norestart"; \
  StatusMsg: "Instalando componentes do Windows (VC++)…"; \
  Flags: waituntilterminated skipifdoesntexist
; 2) Roda o orquestrador. As credenciais NAO vao na linha de comando (o transcript
;    do PowerShell gravaria a senha no log) — vao num arquivo temporario que o
;    [Code] escreve antes e o script le e apaga. So o CAMINHO aparece aqui.
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; \
  Parameters: "-ExecutionPolicy Bypass -NoProfile -File ""{app}\backend\edge\instalar-tudo.ps1"" -Raiz ""{app}\backend"" -Modo ""{code:GetModo}"" -ServidorHost ""{code:GetServidorHost}"" -CredFile ""{tmp}\regem-cred.txt"" -LicensePublicKey ""{#MyLicensePubKey}"" -CloudApi ""{#MyCloudApi}"" -Limpar {code:GetEstacaoParams}"; \
  StatusMsg: "Instalando o Regem Edge…"; \
  Flags: waituntilterminated

; "Regem neste PC" (modo cliente; a estacao de impressao): o icone ao lado do relogio, aberto como o
; usuario que instalou (nao como administrador). Depois, abre sozinho em todo login (Registry). Vai em
; todo PC cliente, mesmo sem impressora (decisao D1 do dono, 20/10/2026).
Filename: "{app}\backend\edge\bandeja\RegemEstacao.exe"; Parameters: "--raiz ""{app}\estacao"""; \
  Description: "Mostrar o icone do Regem neste PC"; \
  Flags: nowait postinstall runasoriginaluser skipifdoesntexist; Check: TemEstacao

; "Regem - servidor da loja" (modo servidor; fase 4 do pedido de 22-23/10/2026): o icone ao lado do relogio com todos
; os aparelhos ligados ao servidor, a versao de cada lugar e gerar codigo / revogar / reativar. Aberto como o usuario
; que instalou (nao como administrador); depois, em todo login (Registry). Le a chave em {app}\backend\bandeja.key.
Filename: "{app}\backend\edge\bandeja\RegemServidor.exe"; Parameters: "--raiz ""{app}\backend"""; \
  Description: "Mostrar o icone do servidor da loja"; \
  Flags: nowait postinstall runasoriginaluser skipifdoesntexist; Check: TemIconeDoServidor

; A ponte do chat: aberta como o usuario que instalou (o pareamento e as sessoes do iFood e da 99 ficam no %APPDATA%
; dele, nunca no do administrador). Depois, abre sozinha em todo login (Registry).
Filename: "{app}\ponte\Regem Ponte do chat.exe"; WorkingDir: "{app}\ponte"; \
  Description: "Abrir a ponte do chat (iFood e 99)"; \
  Flags: nowait postinstall runasoriginaluser skipifdoesntexist; Check: TemPonte

[Registry]
; O icone da estacao abre em todo login, para qualquer usuario do PC. Sai ao desinstalar.
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "RegemEstacao"; \
  ValueData: """{app}\backend\edge\bandeja\RegemEstacao.exe"" --raiz ""{app}\estacao"""; Flags: uninsdeletevalue; Check: TemEstacao
; O icone do servidor abre em todo login no servidor da loja. Sai ao desinstalar; e sai se este PC for reinstalado como
; Cliente (o PC deixou de ser o servidor).
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "RegemServidor"; \
  ValueData: """{app}\backend\edge\bandeja\RegemServidor.exe"" --raiz ""{app}\backend"""; Flags: uninsdeletevalue; Check: TemIconeDoServidor
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "RegemServidor"; \
  Flags: deletevalue; Check: EhCliente
; A ponte do chat abre em todo login (a janela do Gestor do iFood e o icone perto do relogio). Sai ao desinstalar. Com "Nao"
; numa reinstalacao, nada muda: a ponte que ja estava instalada continua como estava.
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "RegemPonteChat"; \
  ValueData: """{app}\ponte\Regem Ponte do chat.exe"""; Flags: uninsdeletevalue; Check: TemPonte

[UninstallRun]
; Desinstalar: fecha os icones e a ponte e remove o servico da estacao (se existirem). /T: o Electron da ponte tem varios
; processos com o mesmo nome.
Filename: "{sys}\taskkill.exe"; Parameters: "/IM RegemEstacao.exe /F"; Flags: runhidden; RunOnceId: "FecharIconeEstacao"
Filename: "{sys}\taskkill.exe"; Parameters: "/IM RegemServidor.exe /F"; Flags: runhidden; RunOnceId: "FecharIconeServidor"
Filename: "{sys}\taskkill.exe"; Parameters: "/IM ""Regem Ponte do chat.exe"" /F /T"; Flags: runhidden; RunOnceId: "FecharPonte"
Filename: "{app}\nssm\nssm.exe"; Parameters: "stop RegemEstacaoImpressao"; Flags: runhidden skipifdoesntexist; RunOnceId: "PararEstacao"
Filename: "{app}\nssm\nssm.exe"; Parameters: "remove RegemEstacaoImpressao confirm"; Flags: runhidden skipifdoesntexist; RunOnceId: "RemoverEstacao"

[UninstallDelete]
; O atalho "Regem - parear este PC" (instalar-tudo.ps1, modo cliente) aponta para o icone da estacao, que sai junto.
Type: files; Name: "{commondesktop}\Regem - parear este PC.lnk"
Type: files; Name: "{commonprograms}\Regem\Regem - parear este PC.lnk"

[Messages]
WelcomeLabel2=Este assistente instala o Regem local e configura tudo automaticamente. Na proxima tela voce escolhe se este PC e o Servidor (cerebro da loja) ou um Cliente (so abre o app apontando pro Servidor); depois, se instala aqui a ponte do chat do iFood e da 99.

[Code]
#include "assistente-nuvem.iss"

var
  PgModo: TInputOptionWizardPage;     // Servidor x Cliente
  PgPonte: TInputOptionWizardPage;    // instalar a ponte do chat? (Servidor e Cliente)
  LblPonteDepois: TNewStaticText;
  gModoDaPonte: Integer;              // o modo para o qual a escolha da ponte foi sugerida (-1 = ainda nao)
  PgConta: TInputQueryWizardPage;     // conta C&O (so no Servidor)
  PgLoja: TInputOptionWizardPage;     // loja deste servidor (so empresa com mais de uma)
  PgCodigo: TInputQueryWizardPage;    // codigo da trava (so loja com servidor em OUTRO computador)
  PgServidor: TInputQueryWizardPage;  // IP do Servidor (so no Cliente)
  PgEstacao: TInputQueryWizardPage;   // "Este PC tem impressora" + codigo da estacao (so no Cliente)
  ChkEstacao: TNewCheckBox;
  LblCodigo: TNewStaticText;
  BtnReenviar: TNewButton;
  ChkTotp: TNewCheckBox;
  gUnidadeId: string;                 // loja escolhida (vai para o script no arquivo de credenciais)
  gPrecisaCodigo: Boolean;            // a nuvem pediu o codigo e ele ainda nao foi conferido
  gCodigoPedido: Boolean;             // o codigo ja foi pedido nesta tela
  gCodigoConferido: Boolean;
  gFalhou: Boolean;                   // o script terminou SEM o flag de sucesso?
  gAviso: string;                     // instalou, mas os dados da loja ainda nao chegaram (ERR-132)

function EhCliente: Boolean;
begin
  Result := (PgModo.SelectedValueIndex = 1);
end;

function EmailConta: string;
begin Result := Trim(PgConta.Values[0]); end;
function SenhaConta: string;
begin Result := PgConta.Values[1]; end;

// Pede o codigo (e-mail ou app autenticador) e diz na tela para onde foi.
procedure PedirCodigoNaTela;
var destino, erro, metodo: string;
begin
  if ChkTotp.Visible and ChkTotp.Checked then metodo := 'totp' else metodo := 'email';
  LblCodigo.Caption := 'Pedindo o codigo na nuvem...';
  WizardForm.Update;
  if PedirCodigo(EmailConta, SenhaConta, metodo, gUnidadeId, destino, erro) then
  begin
    gCodigoPedido := True;
    PgCodigo.Values[0] := '';
    if metodo = 'totp' then
      LblCodigo.Caption := 'Abra o app autenticador da conta (Google Authenticator, Authy) e digite o codigo de 6 digitos que ele mostra.'
    else
      LblCodigo.Caption := 'Enviamos um codigo de 6 digitos para ' + destino + '. Ele vale 10 minutos. ' +
        'Nao chegou? Olhe a caixa de spam ou clique em Reenviar codigo (vale sempre o e-mail mais recente).';
  end
  else
    LblCodigo.Caption := 'Nao consegui pedir o codigo: ' + erro;
end;

procedure ReenviarClick(Sender: TObject);
begin
  PedirCodigoNaTela;
end;

procedure TotpClick(Sender: TObject);
begin
  PedirCodigoNaTela;
end;

// "Este PC tem impressora": libera o campo do codigo.
procedure EstacaoClick(Sender: TObject);
begin
  PgEstacao.Edits[0].Enabled := ChkEstacao.Checked;
end;

procedure InitializeWizard;
begin
  gApiNuvem := '{#MyCloudApi}';
  gFingerprint := FingerprintMaquina;

  // Tipo de instalacao: Servidor (cerebro da loja) ou Cliente (casca que aponta pro
  // Servidor na LAN). Um Servidor por loja; os demais PCs sao Clientes.
  PgModo := CreateInputOptionPage(wpWelcome,
    'Tipo de instalacao',
    'Este computador e o Servidor ou um Cliente?',
    'O SERVIDOR e o cerebro da loja (banco de dados + servicos) — instale em UM computador. Os demais sao CLIENTES: so abrem o app apontando para o Servidor na rede.',
    True, False);
  PgModo.Add('Servidor (cerebro da loja) — instalar tudo aqui');
  PgModo.Add('Cliente (so abre o app apontando pro Servidor)');
  PgModo.SelectedValueIndex := 0;

  // A ponte do chat (pedido do dono, 15/11/2026: "apos escolher entre servidor e PDV, na proxima etapa perguntar se
  // deseja instalar a ponte, com breve descricao"). Vale nos dois modos: a ponte fala com a NUVEM (nao com o servidor da
  // loja), entao pode ficar no servidor ou num PDV. Sugestao: Sim no Servidor, Nao no Cliente (CurPageChanged); a ponte
  // ja instalada neste PC sugere Sim (atualiza).
  PgPonte := CreateInputOptionPage(PgModo.ID,
    'Ponte do chat (iFood e 99)',
    'Deseja instalar a ponte do chat neste computador?',
    'A ponte traz para o Atendimento do Regem as conversas dos clientes no chat do iFood e da 99, e envia por la as ' +
    'respostas e os avisos automaticos (saiu para entrega, chegando). O Gestor de Pedidos do iFood e o portal da 99 ' +
    'ficam abertos dentro dela. Instale em UM computador que fica ligado durante o expediente - normalmente o servidor.',
    True, False);
  PgPonte.Add('Sim, instalar a ponte neste computador');
  PgPonte.Add('Nao instalar a ponte');
  PgPonte.SelectedValueIndex := 0;   // sem tela (instalacao silenciosa) vale o padrao do Servidor
  gModoDaPonte := -1;
  // O que fazer depois, abaixo das duas opcoes (a lista de opcoes ocupa so a altura delas).
  PgPonte.CheckListBox.Anchors := [akLeft, akTop, akRight];
  PgPonte.CheckListBox.Height := ScaleY(60);
  LblPonteDepois := TNewStaticText.Create(PgPonte);
  LblPonteDepois.Parent := PgPonte.Surface;
  LblPonteDepois.Anchors := [akLeft, akTop, akRight];
  LblPonteDepois.Top := PgPonte.CheckListBox.Top + PgPonte.CheckListBox.Height + ScaleY(8);
  LblPonteDepois.Width := PgPonte.SurfaceWidth;
  LblPonteDepois.Height := ScaleY(48);
  LblPonteDepois.AutoSize := False;
  LblPonteDepois.WordWrap := True;
  LblPonteDepois.Caption := 'Depois de instalar: pareie a ponte com o codigo de Configuracoes > Equipamentos > Novo equipamento ' +
    '(Ponte do chat) > Gerar codigo, e entre uma vez no iFood e na 99 dentro dela. A 99 aceita um login por vez: deixe a 99 aberta so na ponte.';

  // Conta C&O — so o Servidor provisiona/ativa a licenca.
  PgConta := CreateInputQueryPage(PgPonte.ID,
    'Entrar com a conta C&O',
    'Use o e-mail e a senha da conta do Regem (a mesma do app).',
    'A ativacao e feita automaticamente pela nuvem. Antes de copiar qualquer arquivo, o instalador confere a conta e, se precisar, pede a loja e o codigo de seguranca.');
  PgConta.Add('E-mail do C&O:', False);
  PgConta.Add('Senha:', True);

  // Loja deste servidor — so quando a empresa tem mais de uma (a lista vem da nuvem). Antes era
  // uma pergunta na janela preta, no fim da instalacao.
  PgLoja := CreateInputOptionPage(PgConta.ID,
    'Loja deste servidor',
    'Em qual loja este computador vai ser o servidor?',
    'A empresa tem mais de uma loja. Escolha a loja onde este computador fica: cada loja tem o proprio cardapio, setores e configuracao.',
    True, True);

  // Codigo de seguranca — so quando a loja ja tem servidor em OUTRO computador (trava contra
  // clone). Pedido e conferido AQUI, antes de copiar: o codigo vale 10 minutos, e no fim da
  // instalacao ele vencia (ERR-124). O servidor so muda de computador no fim da instalacao.
  PgCodigo := CreateInputQueryPage(PgLoja.ID,
    'Codigo de seguranca',
    'Esta loja ja tem um servidor em outro computador',
    'Para mover o servidor para ESTE computador, digite o codigo de seguranca. O outro computador segue funcionando ate esta instalacao terminar; depois ele para de sincronizar.');
  PgCodigo.Add('Codigo de 6 digitos:', False);

  LblCodigo := TNewStaticText.Create(PgCodigo);
  LblCodigo.Parent := PgCodigo.Surface;
  LblCodigo.Top := PgCodigo.Edits[0].Top + PgCodigo.Edits[0].Height + ScaleY(10);
  LblCodigo.Width := PgCodigo.SurfaceWidth;
  LblCodigo.Height := ScaleY(48);
  LblCodigo.AutoSize := False;
  LblCodigo.WordWrap := True;
  LblCodigo.Caption := '';

  BtnReenviar := TNewButton.Create(PgCodigo);
  BtnReenviar.Parent := PgCodigo.Surface;
  BtnReenviar.Caption := 'Reenviar codigo';
  BtnReenviar.Top := LblCodigo.Top + LblCodigo.Height + ScaleY(6);
  BtnReenviar.Width := ScaleX(150);
  BtnReenviar.Height := ScaleY(23);
  BtnReenviar.OnClick := @ReenviarClick;

  ChkTotp := TNewCheckBox.Create(PgCodigo);
  ChkTotp.Parent := PgCodigo.Surface;
  ChkTotp.Caption := 'Usar o app autenticador em vez do e-mail';
  ChkTotp.Top := BtnReenviar.Top + BtnReenviar.Height + ScaleY(10);
  ChkTotp.Width := PgCodigo.SurfaceWidth;
  ChkTotp.Height := ScaleY(17);
  ChkTotp.Visible := False;
  ChkTotp.OnClick := @TotpClick;

  // Endereco do Servidor — so o Cliente precisa. Aceita NOME (regem.local, via mDNS)
  // ou IP. Vem pre-preenchido com regem.local: assim o operador nao lida com IP e
  // sobrevive a troca de IP pelo roteador. Se a rede nao resolver o nome, digita o IP.
  PgServidor := CreateInputQueryPage(PgCodigo.ID,
    'Endereco do Servidor',
    'Nome ou IP do Servidor Regem na rede local.',
    'Padrao "regem.local" (o Servidor se anuncia na rede). Se a rede nao encontrar por esse nome, troque pelo IP do PC Servidor (ex.: 192.168.0.10).');
  PgServidor.Add('Servidor (nome ou IP):', False);
  PgServidor.Values[0] := 'regem.local';

  // "Este PC" (prototipo da conexao PC <-> servidor, peca 5) - so no Cliente: o servico "Regem neste
  // PC" instala SEMPRE (D1: mantem a ligacao com o servidor, mesmo se o IP dele mudar) e o icone ao lado
  // do relogio; a impressora e o codigo (gerado no Regem) continuam opcionais.
  PgEstacao := CreateInputQueryPage(PgServidor.ID,
    'Este PC',
    'O Regem instala aqui o servico que mantem a ligacao com o servidor da loja (icone ao lado do relogio).',
    'Com impressora: marque a caixa e digite o codigo da estacao. Gere o codigo no Regem: Configuracoes > Equipamentos > ' +
    '(a estacao deste PC) > Gerar codigo. Vale 15 minutos e uma vez so. Numa reinstalacao, deixe em branco para manter o pareamento. ' +
    'Sem impressora: deixe a caixa desmarcada. O servico instala do mesmo jeito, so para a ligacao com o servidor.');
  PgEstacao.Add('Codigo da estacao (6 numeros):', False);
  ChkEstacao := TNewCheckBox.Create(PgEstacao);
  ChkEstacao.Parent := PgEstacao.Surface;
  ChkEstacao.Caption := 'Este PC tem impressora (a estacao imprime os cupons dela)';
  ChkEstacao.Top := 0;
  ChkEstacao.Width := PgEstacao.SurfaceWidth;
  ChkEstacao.Height := ScaleY(17);
  ChkEstacao.OnClick := @EstacaoClick;
  PgEstacao.PromptLabels[0].Top := PgEstacao.PromptLabels[0].Top + ScaleY(30);
  PgEstacao.Edits[0].Top := PgEstacao.Edits[0].Top + ScaleY(30);
  PgEstacao.Edits[0].MaxLength := 6;
  PgEstacao.Edits[0].Enabled := False;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  // Cliente nao usa a conta C&O, a loja nem o codigo; Servidor nao usa o IP do servidor.
  if PageID = PgConta.ID then Result := EhCliente;
  if PageID = PgLoja.ID then Result := EhCliente or (GetArrayLength(gUnidadesIds) = 0);
  if PageID = PgCodigo.ID then Result := EhCliente or (not gPrecisaCodigo) or gCodigoConferido;
  if PageID = PgServidor.ID then Result := not EhCliente;
  if PageID = PgEstacao.ID then Result := not EhCliente;
end;

// Depois de cada consulta: a nuvem pediu o codigo e ele ainda nao foi conferido?
procedure GuardarSituacao;
begin
  gPrecisaCodigo := (gSituacao = 'codigo') and (not gJaConferido);
  gCodigoPedido := False;
  gCodigoConferido := False;
end;

procedure PreencherLojas;
var i: Integer; nome: string;
begin
  PgLoja.CheckListBox.Items.Clear;
  for i := 0 to GetArrayLength(gUnidadesIds) - 1 do
  begin
    nome := gUnidadesNomes[i];
    if gUnidadesMatriz[i] then nome := nome + ' (matriz)';
    PgLoja.Add(nome);
  end;
  if GetArrayLength(gUnidadesIds) > 0 then PgLoja.SelectedValueIndex := 0;
end;

function CodigoDeSeisNumeros(const c: string): Boolean;
var i: Integer;
begin
  Result := Length(c) = 6;
  if not Result then Exit;
  for i := 1 to 6 do
    if (c[i] < '0') or (c[i] > '9') then begin Result := False; Exit; end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var erro, codigo: string;
begin
  Result := True;
  if (CurPageID = PgConta.ID) and (not EhCliente) then
  begin
    if EmailConta = '' then
    begin
      MsgBox('Informe o e-mail do C&O.', mbError, MB_OK); Result := False; Exit;
    end;
    if SenhaConta = '' then
    begin
      MsgBox('Informe a senha.', mbError, MB_OK); Result := False; Exit;
    end;
    // Conta (ou senha) nova: esquece a loja e o codigo decididos antes.
    gUnidadeId := '';
    SetArrayLength(gUnidadesIds, 0);
    WizardForm.Update;
    // Tudo com a nuvem ANTES de copiar: login, loja e a trava de outro computador (ERR-124).
    if not ConsultarInstalacao(EmailConta, SenhaConta, '', erro) then
    begin
      MsgBox(erro, mbError, MB_OK); Result := False; Exit;
    end;
    if gSituacao = 'antiga' then
    begin
      // Nuvem ainda sem o assistente: confere so o login, como antes; a loja e o codigo ficam
      // para a janela da instalacao.
      erro := ValidaLoginNuvem(EmailConta, SenhaConta);
      if erro <> '' then
      begin
        MsgBox(erro, mbError, MB_OK); Result := False; Exit;
      end;
    end;
    if gSituacao = 'escolher_loja' then PreencherLojas;
    GuardarSituacao;
  end;
  if (CurPageID = PgLoja.ID) and (not EhCliente) then
  begin
    if PgLoja.SelectedValueIndex < 0 then
    begin
      MsgBox('Escolha a loja deste servidor.', mbError, MB_OK); Result := False; Exit;
    end;
    gUnidadeId := gUnidadesIds[PgLoja.SelectedValueIndex];
    WizardForm.Update;
    // Com a loja escolhida, a nuvem diz se esta maquina precisa do codigo.
    if not ConsultarInstalacao(EmailConta, SenhaConta, gUnidadeId, erro) then
    begin
      MsgBox(erro, mbError, MB_OK); Result := False; Exit;
    end;
    GuardarSituacao;
  end;
  if (CurPageID = PgCodigo.ID) and (not EhCliente) then
  begin
    codigo := Trim(PgCodigo.Values[0]);
    if Length(codigo) <> 6 then
    begin
      MsgBox('Digite o codigo de 6 digitos.', mbError, MB_OK); Result := False; Exit;
    end;
    LblCodigo.Caption := 'Conferindo o codigo...';
    WizardForm.Update;
    if ConferirCodigo(EmailConta, SenhaConta, codigo, gUnidadeId, erro) then
    begin
      gCodigoConferido := True;
      LblCodigo.Caption := 'Codigo conferido. O servidor muda para este computador no fim da instalacao.';
    end
    else
    begin
      LblCodigo.Caption := erro;
      MsgBox(erro, mbError, MB_OK); Result := False; Exit;
    end;
  end;
  if (CurPageID = PgServidor.ID) and EhCliente then
  begin
    if Trim(PgServidor.Values[0]) = '' then
    begin
      MsgBox('Informe o IP do Servidor Regem na rede.', mbError, MB_OK); Result := False; Exit;
    end;
  end;
  if (CurPageID = PgEstacao.ID) and EhCliente and ChkEstacao.Checked then
  begin
    if (Trim(PgEstacao.Values[0]) = '') and FileExists(AddBackslash(WizardDirValue) + 'estacao\.env.local') then Exit;
    if not CodigoDeSeisNumeros(Trim(PgEstacao.Values[0])) then
    begin
      MsgBox('O codigo da estacao tem 6 numeros. Gere no Regem: Configuracoes > Equipamentos > Gerar codigo.', mbError, MB_OK); Result := False; Exit;
    end;
  end;
end;

// "Regem neste PC" em todo PC cliente (D1): o servico e o icone, com ou sem impressora.
function TemEstacao: Boolean;
begin
  Result := EhCliente;
end;
// "Regem - servidor da loja" (fase 4): o icone com todos os aparelhos, so no servidor.
function TemIconeDoServidor: Boolean;
begin
  Result := not EhCliente;
end;
// A ponte do chat: so com "Sim" na pagina dela (Servidor ou Cliente).
function TemPonte: Boolean;
begin
  Result := (PgPonte.SelectedValueIndex = 0);
end;
// O codigo da estacao so com "Este PC tem impressora" marcado e digitado.
function TemCodigoEstacao: Boolean;
begin
  Result := EhCliente and ChkEstacao.Checked and (Trim(PgEstacao.Values[0]) <> '');
end;
// Parametros da estacao para o orquestrador: o codigo vai num ARQUIVO (escrito no ssInstall).
function GetEstacaoParams(Param: string): string;
begin
  Result := '';
  if not TemEstacao then Exit;
  Result := '-Estacao';
  if TemCodigoEstacao then
    Result := Result + ' -EstacaoArq "' + ExpandConstant('{tmp}\regem-estacao.txt') + '"';
end;

function GetModo(Param: string): string;
begin
  if EhCliente then Result := 'cliente' else Result := 'servidor';
end;
function GetServidorHost(Param: string): string;
begin Result := Trim(PgServidor.Values[0]); end;
function GetEmail(Param: string): string;
begin Result := EmailConta; end;
function GetSenha(Param: string): string;
begin Result := SenhaConta; end;
function GetUnidade(Param: string): string;
begin Result := gUnidadeId; end;

// Escreve as credenciais num arquivo temporario (fora da linha de comando) logo
// antes do [Run]. O {tmp} e apagado pelo Inno no fim; o script tambem remove o
// arquivo assim que le. Evita que a senha do C&O apareca no transcript/log.
// Reinstalacao: para os servicos do Regem ANTES de copiar os arquivos — senao os
// executaveis/scripts em uso (RegemEdgeApi/Web/Sync/Pg...) travam a substituicao e a
// instalacao fica incompleta (arquivos faltando). net stop de servico inexistente e no-op.
procedure PararServicosRegem;
var rc, i: Integer; nomes: array[0..5] of string;
begin
  nomes[0] := 'RegemEdgeWeb'; nomes[1] := 'RegemEdgeApi'; nomes[2] := 'RegemEdgeSync';
  nomes[3] := 'RegemEdgeImpressao'; nomes[4] := 'RegemEdgePg'; nomes[5] := 'RegemEstacaoImpressao';
  for i := 0 to 5 do
    Exec(ExpandConstant('{sys}\net.exe'), 'stop ' + nomes[i] + ' /y', '', SW_HIDE, ewWaitUntilTerminated, rc);
  // Os icones seguram os .exe abertos: fecha antes de copiar os novos.
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM RegemEstacao.exe /F', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM RegemServidor.exe /F', '', SW_HIDE, ewWaitUntilTerminated, rc);
  // A ponte do chat segura os arquivos dela abertos: fecha so quando vai ser atualizada (com "Nao", segue aberta). O
  // [Run] do fim a abre de novo. /T: o Electron tem varios processos com o mesmo nome.
  if TemPonte then
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM "Regem Ponte do chat.exe" /F /T', '', SW_HIDE, ewWaitUntilTerminated, rc);
end;

// O motivo que o script deixou em ULTIMO-ERRO.txt (UTF-8: a frase da nuvem vem com acento).
function LerUltimoErro(const arquivo: string): string;
var linhas: TArrayOfString; i: Integer;
begin
  Result := '';
  if not LoadStringsFromFile(arquivo, linhas) then Exit;
  for i := 0 to GetArrayLength(linhas) - 1 do
  begin
    if Result <> '' then Result := Result + #13#10;
    Result := Result + linhas[i];
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var s, err: string;
begin
  if CurStep = ssInstall then
  begin
    // 1) Libera os arquivos travados (reinstalacao) ANTES da copia.
    PararServicosRegem;
    // 2) So o Servidor grava a credencial C&O (o Cliente nao provisiona). Linhas: e-mail, senha,
    //    loja escolhida e a identificacao desta maquina calculada aqui (o script confere se bate
    //    com a dele: o codigo conferido no assistente vale para ESTA maquina).
    if not EhCliente then
    begin
      s := EmailConta + #13#10 + SenhaConta + #13#10 + gUnidadeId + #13#10 + gFingerprint;
      SaveStringToFile(ExpandConstant('{tmp}\regem-cred.txt'), s, False);
    end;
    // Estacao de impressao: o codigo num arquivo temporario - o script le e apaga na hora.
    if TemCodigoEstacao then
      SaveStringToFile(ExpandConstant('{tmp}\regem-estacao.txt'), Trim(PgEstacao.Values[0]), False);
  end;
  // Depois do script: SEM o flag de sucesso = falhou (login errado, sem internet,
  // Postgres, migrations...). Avisa claro e marca para a tela final refletir.
  if CurStep = ssPostInstall then
  begin
    if not FileExists(ExpandConstant('{app}\backend\logs\INSTALOU-OK.flag')) then
    begin
      gFalhou := True;
      err := LerUltimoErro(ExpandConstant('{app}\backend\logs\ULTIMO-ERRO.txt'));
      if err = '' then err := ExpandConstant('A instalacao nao foi concluida. Veja o log em {app}\backend\logs.');
      MsgBox('A instalacao NAO foi concluida:' + #13#10#13#10 + err + #13#10#13#10 + 'A instalacao parou antes de terminar. Corrija e rode o instalador de novo.', mbCriticalError, MB_OK);
    end
    else
    begin
      // Instalou, mas os dados da loja ainda nao chegaram ao banco local (ERR-132): diz o
      // motivo em vez de "concluido" - antes a tela de entrada simplesmente nao achava a loja.
      gAviso := LerUltimoErro(ExpandConstant('{app}\backend\logs\INSTALOU-AVISO.txt'));
      if gAviso <> '' then MsgBox(gAviso, mbInformation, MB_OK);
    end;
  end;
end;

// Tela do codigo: pede o codigo ao chegar (uma vez; "Reenviar codigo" pede outro).
// Tela final: reflete a falha (o Inno mostraria "concluido" mesmo assim).
procedure CurPageChanged(CurPageID: Integer);
begin
  // Ponte do chat: sugere pelo modo escolhido (Servidor = Sim, Cliente = Nao; ja instalada aqui = Sim). So na primeira
  // vez para aquele modo: voltar sem trocar o modo mantem a escolha da pessoa; trocar o modo sugere de novo.
  if (CurPageID = PgPonte.ID) and (gModoDaPonte <> PgModo.SelectedValueIndex) then
  begin
    gModoDaPonte := PgModo.SelectedValueIndex;
    if (not EhCliente) or FileExists(AddBackslash(WizardDirValue) + 'ponte\Regem Ponte do chat.exe') then
      PgPonte.SelectedValueIndex := 0
    else
      PgPonte.SelectedValueIndex := 1;
  end;
  if (CurPageID = PgCodigo.ID) and (not gCodigoPedido) then
  begin
    // Marcar a caixa por codigo dispara o OnClick (pediria o codigo duas vezes): solta antes.
    ChkTotp.OnClick := nil;
    ChkTotp.Visible := gTemTotp;
    ChkTotp.Checked := gTemTotp and (gMetodoPreferido = 'totp');
    ChkTotp.OnClick := @TotpClick;
    PedirCodigoNaTela;
  end;
  if (CurPageID = wpFinished) and gFalhou then
  begin
    WizardForm.FinishedHeadingLabel.Caption := 'Instalacao NAO concluida';
    WizardForm.FinishedLabel.Caption := 'A instalacao nao terminou (veja a mensagem que apareceu). Corrija os dados e rode o instalador de novo.';
  end
  else if (CurPageID = wpFinished) and (gAviso <> '') then
  begin
    // O aviso pode ser dos dados da loja, da estacao ou do certificado trocado (os avisos se acumulam): titulo generico.
    WizardForm.FinishedHeadingLabel.Caption := 'Instalado - leia o aviso abaixo';
    WizardForm.FinishedLabel.Caption := gAviso;
  end;
end;
