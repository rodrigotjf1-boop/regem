# Regem Edge - APLICAR atualizacao no PC da LOJA.
#
# Fluxo (modelo "monta ao lado e troca o conjunto", como Velopack/Squirrel e A/B do Android):
#   PREPARACAO (a loja segue operando; nada instalado e tocado)
#     1) pergunta a nuvem (/edge/update-check, com o token do servidor -> piloto/percentual)
#     2) confere a ASSINATURA Ed25519 (obrigatoria quando edge\update-pub.pem existe)
#     3) baixa o .zip, confere o SHA-256, monta a versao nova INTEIRA em ..\atualizacao-<versao>\
#        (dependencias ja vem no pacote: node_modules.tar; nada de npm ci na loja - ERR-045)
#     4) backup do banco (cifrado com DPAPI - ERR-050)
#   TROCA (servicos parados por 1-2 min)
#     5) renomeia o conjunto atual para backup-<data>\ e o novo para o lugar (ERR-047)
#     6) migrations com a conexao DECIFRADA (antes falhavam em loja protegida - ERR-056)
#     7) sobe os servicos e confere a SAUDE: /ping na versao nova + 4 servicos de pe, e de novo
#        30 s depois (ERR-048)
#   FALHA NA TROCA -> volta o conjunto inteiro, APP_VERSION e os scripts do edge, e sobe de novo.
#
# Rode como Administrador (normalmente pela tarefa SYSTEM RegemEdgeUpdate):
#   .\edge\atualizar.ps1 -Raiz "C:\regem-edge\backend"  [-Forcar]
param(
  [string]$Raiz = "C:\regem-edge\backend",
  [switch]$Forcar
)

$ErrorActionPreference = "Stop"
$script:Raiz = $Raiz
$script:logDir = Join-Path $Raiz "logs"
New-Item -ItemType Directory -Force $script:logDir | Out-Null
$script:log = Join-Path $script:logDir ("atualizar-{0}.log" -f (Get-Date -Format "yyyyMMdd-HHmmss"))
$script:statusFile = Join-Path $script:logDir "update-status.json"
. (Join-Path $PSScriptRoot 'atualizacao-comum.ps1')

$script:versaoNova = ""
$script:baixadoMb = $null
$script:totalMb = $null
$script:acaoFinal = $null
# EDGE-R6-02: a orientacao e o tipo da telemetria de uma parada da preparacao com motivo proprio (a versao pedida indisponivel).
$script:acaoDaPreparacao = $null
$script:tipoDaFalha = $null
# EDGE-R1-87: a orientacao quando a troca nem comecou (um servico que o Windows nao parou).
$script:acaoDaTroca = $null
# fase: 'baixando' | 'instalando' | 'ok' | 'erro' - a tela mostra uma barra por fase.
function Prog($estagio, $pct, $fase = 'instalando', $erro = $null) {
  Grava-Status @{
    fase = $fase; estagio = $estagio; pct = $pct; versao = $script:versaoNova
    baixadoMb = $script:baixadoMb; totalMb = $script:totalMb; acaoFinal = $script:acaoFinal; erro = $erro
  }
}

# EDGE-R2-07 e EDGE-R2-08 (auditoria do edge, rodada 2, 29/11/2026): o backup rodava num Start-Job - o job termina
# "Completed" mesmo com o pg_dump saindo com erro (um programa externo nao falha o job), e o arquivo pela metade ia para a
# cifra com "Backup do banco OK"; no prazo de 120 s, o encerramento PELO NOME do processo derrubava TODO pg_dump da maquina,
# inclusive o do backup diario (backup.ps1) que estivesse rodando. Agora o pg_dump e um processo DESTA atualizacao: o codigo
# de saida decide, a copia so vale depois de o pg_restore conseguir le-la inteira (R4: o indice so nao basta) e, no prazo, so ESTE processo
# (e o que ele abriu) e encerrado. Devolve '' = copia valida; texto = o motivo (a copia pela metade e apagada).
function Backup-DoBanco($pgdumpExe, $pgrestoreExe, $conn, $arquivo, [int]$prazoMs = 120000) {
  try { [System.IO.File]::Delete($arquivo) } catch {}
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $pgdumpExe
  $psi.Arguments = ('--format=custom "--file={0}" "{1}"' -f $arquivo, $conn)
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  if (-not $p.WaitForExit($prazoMs)) {
    $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
    $ErrorActionPreference = $ea
    try { [void]$p.WaitForExit(10000) } catch {}
    try { [System.IO.File]::Delete($arquivo) } catch {}
    return ("o pg_dump passou de {0} s e foi encerrado" -f [int]($prazoMs / 1000))
  }
  $rc = $p.ExitCode
  if ($rc -ne 0) {
    try { [System.IO.File]::Delete($arquivo) } catch {}
    return "o pg_dump terminou com erro (rc=$rc)"
  }
  if (-not (Test-Path -LiteralPath $arquivo) -or (Get-Item -LiteralPath $arquivo).Length -eq 0) {
    try { [System.IO.File]::Delete($arquivo) } catch {}
    return 'o pg_dump nao gerou a copia'
  }
  # EDGE-R2-07 (rodada 3): sem o pg_restore para conferir, a copia CRIADA nao e uma copia VALIDADA - o pg_dump que sai 0 com
  # bytes ilegiveis passava como "Backup do banco OK". Agora volta 'NAO-VERIFICADA: ...' (a copia fica, e quem chama a
  # apresenta como nao verificada, nunca como backup valido).
  if (-not $pgrestoreExe) {
    return 'NAO-VERIFICADA: a copia foi criada, mas nao foi conferida (sem o pg_restore neste servidor)'
  }
  # EDGE-R1-85, reteste (auditoria do Edge R4, PDF 5de9a416; a mesma regra do backup.ps1): o '--list' le so o INDICE, que fica no
  # comeco do arquivo - o dump cortado na metade passava como copia valida e a atualizacao seguia com uma copia que nao restaura.
  # Agora a copia so vale depois da LEITURA INTEGRAL (todos os blocos, o roteiro no NUL, parando no primeiro erro).
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  & $pgrestoreExe --exit-on-error --file NUL $arquivo 2>&1 | Out-Null
  $rcLeitura = $LASTEXITCODE; $ErrorActionPreference = $ea
  if ($rcLeitura -ne 0) {
    try { [System.IO.File]::Delete($arquivo) } catch {}
    return "a copia nao passou na leitura integral do pg_restore (rc=$rcLeitura)"
  }
  return ''
}

# EDGE-R4-02 (auditoria do edge, rodada 4): a reversao escolhia o backup pelo NOME (a data do relogio) - com o relogio
# recuado entre duas atualizacoes (a v1 guardada as 02h, a v2 a 01h), "voltar uma versao" a partir da v3 carregava a v1.
# Agora o backup grava QUAL instalacao o produziu - instalacao.json: de (a versao guardada), para (a versao que entra) e um
# numero de ordem que nao depende do relogio (1 + o maior dos backups que existem) - e o reverter.ps1 escolhe o da versao
# ATIVA por essa associacao. O nome da pasta e exclusivo (o relogio recuado pode repetir o segundo de um backup antigo).
function Novo-BackupDaVersao($raiz, $de, $para) {
  $seq = [int64]0
  foreach ($b in @(Get-ChildItem -LiteralPath $raiz -Directory -Filter 'backup-*' -ErrorAction SilentlyContinue)) {
    try {
      $o = [System.IO.File]::ReadAllText((Join-Path $b.FullName 'instalacao.json')) | ConvertFrom-Json
      $n = [int64]0
      if ([int64]::TryParse("$($o.seq)", [ref]$n) -and $n -gt $seq) { $seq = $n }
    } catch { }
  }
  $base = Join-Path $raiz ("backup-{0}" -f (Get-Date -Format "yyyyMMdd-HHmmss"))
  $dir = $base
  for ($i = 1; Test-Path -LiteralPath $dir; $i++) { $dir = "$base.$i" }
  [void][System.IO.Directory]::CreateDirectory($dir)
  [System.IO.File]::WriteAllText((Join-Path $dir 'versao.txt'), "$de", $script:Utf8SemBom)
  $origem = @{ de = "$de"; para = "$para"; seq = $seq + 1; em = (Get-Date -Format o) } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText((Join-Path $dir 'instalacao.json'), $origem, $script:Utf8SemBom)
  return $dir
}

# EDGE-R1-119 (auditoria do edge, PDF 345cb252): o INVENTARIO das partes que a troca vai guardar neste backup - as que o
# pacote traz E que existem aqui (a mesma regra do laco da troca). Calculado na PREPARACAO, sobre as pastas que vao ser so
# RENOMEADAS para o backup (o conteudo e o mesmo); falhar aqui nao mexe em nada. O reverter.ps1 confere por ele.
function Gravar-InventarioDoBackup($bakDir, $raiz, $novo) {
  $itens = @($script:ItensDaVersao | Where-Object {
      (Test-Path -LiteralPath (Join-Path $novo $_)) -and (Test-Path -LiteralPath (Join-Path $raiz $_)) })
  $inv = Inventario-DasPartes $raiz $itens
  [System.IO.File]::WriteAllText((Join-Path $bakDir 'inventario.json'), (ConvertTo-Json -InputObject $inv -Depth 6 -Compress), $script:Utf8SemBom)
  # EDGE-R2-23, reteste (PDF 6062b7b7): a versao que sai ja esta sem condicao de voltar (o JS da pagina de entrada vazio) - a
  # copia fica registrada como NAO recuperavel e o log diz por que; a atualizacao segue (ela troca justamente essa versao).
  if ($inv.recuperavel -eq $false) {
    Diga ("(aviso) a copia da versao atual em {0} NAO serve para voltar: {1}." -f (Split-Path -Leaf $bakDir), (@($inv.naoRecuperavel) -join '; '))
  }
  return $itens
}

# Os scripts do edge iguais aos guardados (SHA-256) e os que so a versao nova trouxe fora. Devolve os nomes fora do lugar.
function Conferir-ScriptsDoEdge($edgeBak, $edgeAqui, $novos) {
  $fora = @()
  foreach ($f in @(Get-ChildItem -LiteralPath $edgeBak -File -ErrorAction SilentlyContinue)) {
    $aqui = Join-Path $edgeAqui $f.Name
    $igual = $false
    try {
      $igual = (Test-Path -LiteralPath $aqui) -and
        ((Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $aqui -Algorithm SHA256).Hash)
    } catch { $igual = $false }
    if (-not $igual) { $fora += $f.Name }
  }
  foreach ($n in @($novos)) { if ($n -and (Test-Path -LiteralPath (Join-Path $edgeAqui $n))) { $fora += $n } }
  return $fora
}

# A VOLTA da troca que falhou, do ultimo passo para o primeiro. EDGE-R1-04 (auditoria do edge, rodada 4): a devolucao dos
# scripts do edge copiava todos num so bloco - a SEGUNDA falha (o 1o script preso ao ser devolvido) parava a copia no meio, o
# arquivo novo ficava, e a volta so anotava "(aviso) nao desfiz edge": os servicos SUBIAM com um script da v3, um da v2 e o
# novo. Agora cada falha e anotada e o resto segue sendo devolvido; no fim, o CONJUNTO dos scripts e conferido (cada um igual
# ao guardado, os novos fora). Devolve o que ficou fora do lugar - com algo na lista, quem chama NAO sobe os servicos (V19: o
# conjunto inteiro ou nada).
# O servico de impressao que um edge antigo nao tem. EDGE-R1-56 (auditoria do edge, R1 do prompt unico): a consulta era
# "& nssm status RegemEdgeImpressao 2>$null" com o Stop do topo - no PowerShell 5.1 o stderr REDIRECIONADO de programa
# nativo vira erro TERMINANTE (ERR-1268), e o NSSM escreve no stderr justamente quando o servico NAO existe (sai 3): a
# atualizacao caia na reversao ANTES de registrar o servico que faltava. Agora o estado vem do Windows (Get-Service):
# presente -> nada a fazer; ausente -> registra, conferindo o codigo de cada chamada do NSSM (com Continue: o stderr nao
# derruba); a consulta que falha DE VERDADE -> para com o motivo, sem registrar as cegas. Devolve 'presente' ou 'registrado';
# o resto LANCA com a frase para o log (a reversao segue a regra de sempre). Passo novo: so roda a partir da atualizacao
# SEGUINTE a que trouxer este atualizar.ps1 (a tarefa roda o script ja instalado - ERR-253).
function Estado-DoServico([string]$Nome) {
  try { $null = Get-Service -Name $Nome -ErrorAction Stop; return 'presente' }
  catch {
    if ("$($_.FullyQualifiedErrorId)" -like 'NoServiceFoundForGivenName*') { return 'ausente' }
    return ('falha: {0}' -f $_.Exception.Message)
  }
}
# EDGE-R1-99 (auditoria do edge, PDF 345cb252): o "install" que passava e um "set" recusado deixavam o servico REGISTRADO
# pela metade - a tentativa seguinte o via "presente" e seguia, com o AppParameters e o AppDirectory vazios (o node subia sem
# o daemon). Agora o servico presente que e um registro do NSSM (tem o Application, gravado pelo install) tem os parametros
# obrigatorios conferidos na configuracao dele (o registro do Windows, onde o NSSM os guarda - $ChaveDoServico) e os que
# faltam sao gravados de novo (com o inicio automatico), cada chamada conferida pelo codigo de saida; o valor que existe
# nunca e trocado. Presente sem o Application (nao foi o NSSM que registrou) segue como antes.
function Garantir-ServicoImpressao([string]$Nssm, [string]$NodeExe, [string]$Raiz, [string]$Nome = 'RegemEdgeImpressao', [string]$ChaveDoServico = '') {
  if (-not $ChaveDoServico) { $ChaveDoServico = "HKLM:\SYSTEM\CurrentControlSet\Services\$Nome" }
  # Relativo ao AppDirectory (a raiz): pasta com espaco nao parte o caminho (EDGE-R1-06).
  $passos = @(
    @('install', $Nome, $NodeExe),
    @('set', $Nome, 'AppParameters', 'edge\impressao-daemon.mjs'),
    @('set', $Nome, 'AppDirectory', $Raiz),
    @('set', $Nome, 'Start', 'SERVICE_AUTO_START'))
  $estado = Estado-DoServico $Nome
  if ($estado -eq 'presente') {
    $par = $null
    try { $par = Get-ItemProperty -LiteralPath (Join-Path $ChaveDoServico 'Parameters') -ErrorAction Stop } catch { }
    if (-not $par -or -not "$($par.Application)".Trim()) { return 'presente' }
    # Array simples com a virgula (cada passo fica inteiro): o @() sobre uma List[object] de arrays falha no 5.1 ("Os tipos de
    # argumento nao correspondem").
    $faltam = @()
    if (-not "$($par.AppParameters)".Trim()) { $faltam += , $passos[1] }
    if (-not "$($par.AppDirectory)".Trim()) { $faltam += , $passos[2] }
    if (-not $faltam.Count) { return 'presente' }
    $faltam += , $passos[3]
    $passos = $faltam
  } elseif ($estado -ne 'ausente') { throw ("nao consegui consultar o servico {0} no Windows ({1})" -f $Nome, $estado) }
  foreach ($passo in $passos) {
    $rc = -1
    $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { & $Nssm @passo 2>&1 | Out-Null; $rc = $LASTEXITCODE } catch { $rc = -1 } finally { $ErrorActionPreference = $ea }
    if ($rc -ne 0) { throw ("nao consegui registrar o servico {0}: 'nssm {1} {2}' saiu com {3}" -f $Nome, $passo[0], $passo[2], $rc) }
  }
  return 'registrado'
}

function Desfazer-Troca($diario, $raiz, $bakDir, $stage, $edgeAtual, $envFile, $versaoAtual) {
  $falhas = @()
  # EDGE-R1-87: nenhum arquivo e movido com um servico que o Windows nao parou (ele seguiria no processo de uma versao com os
  # arquivos da outra) - o conjunto fica como esta e a volta inteira conta como nao desfeita (os servicos ficam PARADOS).
  $naoPararam = @($script:ServicosQueNaoPararam | Where-Object { $_ })
  if ($naoPararam.Count) {
    Diga ("  (aviso) a volta nao mexeu em nada: o Windows nao parou {0}." -f ($naoPararam -join ', '))
    return @($naoPararam | ForEach-Object { "servico $_ nao parou" })
  }
  for ($i = $diario.Count - 1; $i -ge 0; $i--) {
    $d = $diario[$i]
    switch ($d.acao) {
      'instalado' {
        try { Mover (Join-Path $raiz $d.item) (Join-Path $stage ('falhou-' + $d.item)) }
        catch { $falhas += [string]$d.item; Diga "  (aviso) nao desfiz $($d.item): $($_.Exception.Message)" }
      }
      'guardado' {
        try { Mover (Join-Path $bakDir $d.item) (Join-Path $raiz $d.item) }
        catch { $falhas += [string]$d.item; Diga "  (aviso) nao desfiz $($d.item): $($_.Exception.Message)" }
      }
      'sobreposto' {
        $edgeBak = Join-Path $bakDir 'edge'
        foreach ($f in @(Get-ChildItem -LiteralPath $edgeBak -File -ErrorAction SilentlyContinue)) {
          try { Copy-Item -LiteralPath $f.FullName (Join-Path $edgeAtual $f.Name) -Force -ErrorAction Stop }
          catch { Diga "  (aviso) nao devolvi o script $($f.Name): $($_.Exception.Message)" }
        }
        foreach ($n in @($d.novos)) {
          if (-not $n) { continue }
          # [IO.File]::Delete: nao reclama do que ja nao existe e aceita o caminho curto do Windows (USURIO~2).
          try { [System.IO.File]::Delete((Join-Path $edgeAtual $n)) }
          catch { Diga "  (aviso) nao tirei o script novo $($n): $($_.Exception.Message)" }
        }
        foreach ($x in @(Conferir-ScriptsDoEdge $edgeBak $edgeAtual @($d.novos))) { $falhas += "edge\$x" }
      }
      'gravado' {
        try { Grava-AppVersion $envFile $versaoAtual }
        catch { $falhas += 'APP_VERSION'; Diga "  (aviso) nao desfiz APP_VERSION: $($_.Exception.Message)" }
      }
    }
  }
  return $falhas
}

# ---- trava: uma atualizacao/reversao por vez ----
$trava = Obter-Trava (Join-Path $script:logDir 'atualizacao.lock')
if (-not $trava) {
  Diga "Outra atualizacao ou reversao ja esta rodando - saindo sem mexer em nada."
  exit 1
}

# Node/Postgres/NSSM EMBUTIDOS (a tarefa roda como SYSTEM, sem o PATH do usuario).
$edgeBase = Split-Path $Raiz -Parent
if (Test-Path (Join-Path $edgeBase 'node\node.exe')) { $env:Path = (Join-Path $edgeBase 'node') + ';' + $env:Path }
if (Test-Path (Join-Path $edgeBase 'pgsql\bin'))     { $env:Path = (Join-Path $edgeBase 'pgsql\bin') + ';' + $env:Path }
$script:nssmExe = if (Test-Path (Join-Path $edgeBase 'nssm\nssm.exe')) { Join-Path $edgeBase 'nssm\nssm.exe' } else { 'nssm' }
$script:nodeExe = if (Test-Path (Join-Path $edgeBase 'node\node.exe')) { Join-Path $edgeBase 'node\node.exe' } else { 'node' }

$envFile = Join-Path $Raiz ".env.local"
$stage = $null
$bakDir = $null
$diario = New-Object System.Collections.Generic.List[object]   # o que a troca ja fez (para desfazer)
$trocou = $false

try {
  Prog "iniciando" 0 'baixando'
  if (-not (Test-Path $envFile)) { throw ".env.local nao encontrado em $Raiz" }
  $cfg = Ler-Env $envFile
  $versaoAtual = if ($cfg.APP_VERSION) { $cfg.APP_VERSION } else { "0" }
  $cloud = "$($cfg.CLOUD_API)".TrimEnd("/")
  if (-not $cloud) { throw "CLOUD_API ausente no .env.local" }
  $porta = if ($cfg.PORT) { $cfg.PORT } else { "3001" }

  # ================= PREPARACAO (nada instalado e tocado) =================
  # EDGE-R1-89 (auditoria do edge, PDF 345cb252): a tarefa que comecou ATRASADA (o pedido com a versao autorizada passou dos
  # 15 min) nao vira "execucao manual" - para aqui, antes de consultar o canal e de baixar, e pede nova confirmacao.
  if ($script:pedidoVencido) {
    $vv = $script:pedidoVencido
    $script:versaoNova = $vv.versao
    $script:tipoDaFalha = 'update_pedido_vencido'
    $ha = if ($null -ne $vv.minutos) { "feito ha $($vv.minutos) min" } else { 'sem a hora do pedido' }
    $script:acaoDaPreparacao = "O pedido de instalar a versao $($vv.versao) venceu ($ha; vale por 15 min) e a tarefa so comecou agora. Nada foi baixado nem alterado. Abra a tela Servidor, confira a versao e peca de novo."
    throw "o pedido de instalar a versao $($vv.versao) venceu ($ha; vale por 15 min) - nada foi baixado; e preciso confirmar de novo"
  }
  Diga "Versao instalada: $versaoAtual - consultando a nuvem..."
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $cab = @{}
  if ($cfg.SYNC_TOKEN -and -not $cfg.SYNC_TOKEN.StartsWith('enc:')) { $cab['x-sync-token'] = $cfg.SYNC_TOKEN }
  $info = Invoke-RestMethod -Uri ("{0}/edge/update-check?versao={1}" -f $cloud, $versaoAtual) -Headers $cab -TimeoutSec 30
  # EDGE-R6-02 (auditoria do edge, rodada 6, 02/12/2026): a tela/o daemon autorizavam uma versao e o script escolhia a do canal
  # AO COMECAR - com o canal promovido no meio (a 1.30.17 autorizada, a 1.30.18 oferecida), instalava a 1.30.18 sem ninguem ter
  # pedido. Agora o pedido traz a versao autorizada e so ela e instalada: o canal oferecendo outra (ou nenhuma) para a
  # preparacao ANTES de baixar, com o motivo. Pedido sem a versao (API/daemon de um pacote anterior) ou o script rodado a mao:
  # vale a do canal, como antes - e o log diz isso.
  if ($script:versaoPedida) {
    $ultimaDoCanal = "$($info.ultima)"
    if (-not ($info.atualizar -or $Forcar) -or $ultimaDoCanal -ne $script:versaoPedida) {
      $agoraNoCanal = if ($info.atualizar -and $ultimaDoCanal) { "agora o canal oferece a $ultimaDoCanal" } else { "o canal nao oferece mais atualizacao para esta loja (a ultima liberada e a $ultimaDoCanal)" }
      $script:versaoNova = $script:versaoPedida
      $script:tipoDaFalha = 'update_versao_indisponivel'
      $script:acaoDaPreparacao = "A versao $($script:versaoPedida) pedida nao esta mais disponivel ($agoraNoCanal). Nada foi baixado nem alterado. Abra a tela Servidor, confira a versao e peca de novo."
      throw "a versao pedida ($($script:versaoPedida)) nao e mais a que o canal oferece a esta loja - $agoraNoCanal; nada foi baixado"
    }
    Diga "Versao pedida: $($script:versaoPedida) - a mesma que o canal oferece."
  } elseif ($script:pedidoSemVersao) {
    Diga "(aviso) o pedido nao traz a versao (API/daemon de um pacote anterior) - vale a que o canal oferece."
  }
  if (-not $info.atualizar -and -not $Forcar) { Diga "Ja esta na ultima versao liberada para esta loja ($($info.ultima))."; Prog "ok" 100 'ok'; return }
  if (-not $info.url)    { throw "A nuvem nao informou o pacote (url) - nada para baixar." }
  if (-not $info.sha256) { throw "A nuvem nao informou o SHA-256 - recusando por seguranca." }
  $script:versaoNova = "$($info.ultima)"
  if ($script:versaoNova -notmatch '^\d+\.\d+\.\d+$') { throw "Versao recebida invalida: '$($script:versaoNova)'." }

  # anti-downgrade (recusa versao MENOR, mesmo com -Forcar)
  function VerNum($v) { ,@(($v -split '\.') | ForEach-Object { [int]($_ -replace '\D', '') }) }
  $vn = VerNum $script:versaoNova; $va = VerNum $versaoAtual
  for ($i = 0; $i -lt [Math]::Max($vn.Count, $va.Count); $i++) {
    $x = if ($i -lt $vn.Count) { $vn[$i] } else { 0 }
    $y = if ($i -lt $va.Count) { $va[$i] } else { 0 }
    if ($x -lt $y) { throw "Downgrade BLOQUEADO: nova ($($script:versaoNova)) < instalada ($versaoAtual)." }
    if ($x -gt $y) { break }
  }

  # ---- ASSINATURA (ERR-046) ----
  # Com a chave publica instalada (edge\update-pub.pem), a assinatura e OBRIGATORIA - v2, com
  # validade. EDGE_REQUIRE_SIGNED_UPDATE=false (gravado pelos instaladores antigos) NAO desliga
  # mais nada; so EDGE_ALLOW_UNSIGNED_UPDATE=true (bancada de teste) tolera pacote sem assinatura.
  $temChave = Test-Path (Join-Path $Raiz 'edge\update-pub.pem')
  $exigir = $temChave -and ($cfg.EDGE_ALLOW_UNSIGNED_UPDATE -ne 'true')
  $verif = Join-Path $Raiz 'edge\verify-update.mjs'
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  if ($info.assinaturaV2 -and $info.expiraEm) {
    & $script:nodeExe $verif $script:versaoNova $info.sha256 $info.url $info.assinaturaV2 $info.expiraEm 2>&1 | ForEach-Object { Diga "  $_" }
    $rc = $LASTEXITCODE; $tipoSig = 'v2'
  } elseif ($info.assinatura -and -not $exigir) {
    & $script:nodeExe $verif $script:versaoNova $info.sha256 $info.url $info.assinatura 2>&1 | ForEach-Object { Diga "  $_" }
    $rc = $LASTEXITCODE; $tipoSig = 'v1'
  } else {
    $rc = 2; $tipoSig = 'nenhuma'
  }
  $ErrorActionPreference = $ea
  if ($rc -eq 0) { Diga "Assinatura do release confere (Ed25519 $tipoSig)." }
  elseif ($rc -eq 1) { throw "Assinatura do release INVALIDA - recusando (possivel adulteracao do canal de release)." }
  elseif ($rc -eq 3) { throw "Assinatura do release VENCIDA - a distribuicao precisa assinar de novo." }
  elseif ($exigir) { throw "Release sem assinatura v2 valida e este servidor exige assinatura - recusando." }
  else { Diga "(aviso) assinatura nao verificada ($tipoSig; sem chave publica neste servidor) - tolerando." }

  # ---- download (stream, barra real, teto de tamanho, RETOMA de onde parou - ERR-279) ----
  Diga "Nova versao: $($script:versaoNova). Baixando o pacote..."
  Prog "baixando" 0 'baixando'
  Get-ChildItem -LiteralPath $edgeBase -Directory -Filter 'atualizacao-*' -ErrorAction SilentlyContinue |
    ForEach-Object { Apagar-Pasta $_.FullName }   # restos de tentativa anterior
  $stage = Join-Path $edgeBase ("atualizacao-{0}" -f $script:versaoNova)
  New-Item -ItemType Directory -Force $stage | Out-Null
  $zip = Join-Path $stage "pacote.zip"
  $TETO = [int64]800MB   # um "download sem fim" nao enche o disco da loja
  # 30 s sem nenhum byte -> reconecta e pede so o que falta (a tela mostra "retomando").
  $lidos = Baixar-Pacote $info.url $zip $TETO {
    param($feitos, $total, $estagio)
    $script:baixadoMb = [math]::Round($feitos / 1MB, 1)
    $script:totalMb = if ($total -gt 0) { [math]::Round($total / 1MB, 1) } else { $null }
    $pctDl = if ($total -gt 0) { [int](($feitos * 100) / $total) } else { 50 }
    Prog $estagio $pctDl 'baixando'
  }
  $script:baixadoMb = [math]::Round($lidos / 1MB, 1)
  Prog "baixando" 100 'baixando'

  $sha = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToLower()
  if ($sha -ne ("$($info.sha256)".ToLower())) {
    throw "SHA-256 NAO confere (esperado $($info.sha256), obtido $sha). Pacote corrompido ou adulterado."
  }
  Diga "SHA-256 confere. Montando a versao nova ao lado (a loja segue operando)..."
  Prog "preparando" 10

  # ---- monta a versao nova INTEIRA em $novo ----
  $novo = Join-Path $stage "novo"
  Expand-Archive -Path $zip -DestinationPath $novo -Force
  Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
  $tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path $tarExe)) { $tarExe = 'tar' }
  foreach ($par in @(@('node_modules.tar', 'node_modules'), @('web.tar', 'web'))) {
    $tarArq = Join-Path $novo $par[0]
    if (Test-Path $tarArq) {
      $destino = Join-Path $novo $par[1]
      New-Item -ItemType Directory -Force $destino | Out-Null
      & $tarExe -xf $tarArq -C $destino   # tar respeita caminhos > 260 (Expand-Archive nao)
      if ($LASTEXITCODE -ne 0) { throw "Falha ao extrair $($par[0]) (tar rc=$LASTEXITCODE)." }
      Remove-Item -LiteralPath $tarArq -Force
    }
  }
  if (-not (Test-Path (Join-Path $novo 'node_modules'))) {
    # Pacote antigo (sem node_modules.tar): instala as dependencias NA PASTA NOVA. Se falhar,
    # nada do que esta rodando foi tocado.
    Diga "Pacote sem dependencias embutidas - instalando na pasta nova (precisa de internet)..."
    Push-Location $novo
    try { $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; npm ci --omit=dev --no-audit --no-fund 2>&1 | Out-Null; $ciRc = $LASTEXITCODE }
    finally { $ErrorActionPreference = $ea; Pop-Location }
    if ($ciRc -ne 0) { throw "Nao consegui instalar as dependencias da versao nova (npm ci rc=$ciRc). Nada foi alterado." }
  }
  foreach ($obrig in @('dist\main.js', 'node_modules\pg\package.json', 'package.json', 'scripts\apply-all-local.mjs', 'edge\saude-local.mjs')) {
    if (-not (Test-Path (Join-Path $novo $obrig))) { throw "Pacote incompleto: falta $obrig. Nada foi alterado." }
  }
  if ((Test-Path (Join-Path $novo 'web')) -and -not (Test-Path (Join-Path $novo 'web\node_modules\next'))) {
    throw "Pacote incompleto: web sem node_modules\next. Nada foi alterado."
  }

  # ---- backup do banco (cifrado, com prazo; a copia RECUSADA pela leitura integral para a atualizacao - EDGE-R5-14) ----
  Prog "backup" 25
  # O backup leva a ASSOCIACAO com a instalacao que o produziu (EDGE-R4-02): a reversao escolhe por ela, nao pelo relogio.
  $bakDir = Novo-BackupDaVersao $Raiz $versaoAtual $script:versaoNova
  # O inventario das partes que a troca vai guardar aqui (EDGE-R1-119) - a reversao confere por ele.
  $null = Gravar-InventarioDoBackup $bakDir $Raiz $novo
  $pgdump = Get-Command pg_dump -ErrorAction SilentlyContinue
  if ($pgdump -and $cfg.EDGE_DATABASE_URL) {
    Diga "Backup do banco (prazo 120 s)..."
    $dumpTmp = Join-Path $stage 'db.dump'
    $pgrestoreBk = Get-Command pg_restore -ErrorAction SilentlyContinue
    $falhaBk = Backup-DoBanco $pgdump.Source $(if ($pgrestoreBk) { $pgrestoreBk.Source } else { $null }) $cfg.EDGE_DATABASE_URL $dumpTmp 120000
    if (-not $falhaBk) {
      Cifrar-Arquivo $dumpTmp (Join-Path $bakDir 'db.dump.enc')
      Diga "Backup do banco OK (cifrado, conferido pelo pg_restore)."
    } elseif ("$falhaBk".StartsWith('NAO-VERIFICADA')) {
      # Copia criada, mas sem conferencia (EDGE-R2-07, rodada 3): guardada, e dita como NAO verificada - nunca "OK".
      Cifrar-Arquivo $dumpTmp (Join-Path $bakDir 'db.dump.enc')
      [System.IO.File]::WriteAllText((Join-Path $bakDir 'db.dump.nao-verificada.txt'), "$falhaBk", $script:Utf8SemBom)
      Diga "AVISO: backup do banco feito e cifrado, mas NAO VERIFICADO (sem o pg_restore neste servidor para conferir a copia) - nao conte com ele como copia valida."
    } elseif ("$falhaBk" -like 'a copia nao passou na leitura integral*') {
      # EDGE-R5-14 (auditoria do Edge R5, PDF cb7ad9c3): o pg_dump deu a copia por feita e a LEITURA INTEGRAL a recusou (o arquivo
      # cortado depois do indice). Antes isso so ia ao log ("seguindo sem backup de banco") e a troca parava os servicos, aplicava
      # as migrations e gravava a versao nova sem nenhuma copia do banco que restaure. Agora a atualizacao para AQUI, ainda na
      # preparacao: nenhum servico parado, nada trocado, a versao atual segue. A copia recusada ja saiu (Backup-DoBanco) e a
      # pasta backup-* desta tentativa sai no catch. O motivo proprio vai a tela, ao log e a telemetria (update_backup_recusado).
      $script:tipoDaFalha = 'update_backup_recusado'
      $script:acaoDaPreparacao = "A atualizacao NAO foi aplicada: a copia do banco feita antes dela foi recusada pela leitura integral do pg_restore ($falhaBk). Sem uma copia que restaure, nenhum servico foi parado e nada foi alterado: o servidor segue na versao $versaoAtual. Tente de novo; se persistir, fale com o suporte (o banco ou o disco deste servidor pode estar com defeito)."
      throw "backup do banco RECUSADO ($falhaBk) - a atualizacao foi interrompida ANTES de parar os servicos (nenhum servico parado, nada trocado)"
    } else {
      Diga "AVISO: backup do banco NAO feito ($falhaBk) - seguindo sem backup de banco (o codigo volta pelo backup-*)."
    }
    Remove-Item -LiteralPath $dumpTmp -Force -ErrorAction SilentlyContinue
  } else {
    Diga "AVISO: pg_dump nao encontrado - seguindo sem backup de banco."
  }
  # scripts do edge atuais (voltam se a troca falhar ou no reverter)
  $edgeAtual = Join-Path $Raiz 'edge'
  New-Item -ItemType Directory -Force (Join-Path $bakDir 'edge') | Out-Null
  Get-ChildItem -LiteralPath $edgeAtual -File | ForEach-Object { Copy-Item $_.FullName (Join-Path $bakDir ('edge\' + $_.Name)) -Force }
}
catch {
  # Falha na PREPARACAO: nada do que esta rodando foi tocado. So reporta.
  $errIni = $_.Exception.Message
  Diga "ERRO (preparacao): $errIni"
  $script:acaoFinal = if ($script:acaoDaPreparacao) { $script:acaoDaPreparacao } else { "A atualizacao nao foi aplicada (falhou na preparacao) e nada foi alterado. Tente de novo; se persistir, fale com o suporte." }
  Prog "erro" 100 'erro' $errIni
  $tipoFalha = if ($script:tipoDaFalha) { $script:tipoDaFalha } else { 'update_falha' }
  if ($cloud) { Enviar-Telemetria $cloud $tipoFalha $errIni @{ versaoNova = $script:versaoNova; versaoAtual = $versaoAtual; tenantId = $cfg.EDGE_TENANT_ID } }
  if ($stage) { Apagar-Pasta $stage }
  if ($bakDir) { Apagar-Pasta $bakDir }
  $trava.Close()
  throw
}

# ================= TROCA (servicos parados por 1-2 min) =================
try {
  Diga "Parando servicos..."; Prog "trocando" 45
  Parar-Servicos
  # EDGE-R1-87 (auditoria do edge, PDF 345cb252): so troca com a parada CONFIRMADA de todos. O que nao parou fica no processo
  # da versao atual - nada e movido, os que esta atualizacao parou voltam a rodar (ainda na versao atual) e o motivo vai a tela.
  # EDGE-R1-87 (reteste do PDF cdf7a7e3): o motivo de cada servico pela mesma frase do reverter.ps1 - "nao parou em 45 s" ou "nao
  # deu para consultar no Windows" (a frase antiga dizia "45 s" tambem para o servico que o Windows nem devolveu).
  if (@($script:ServicosQueNaoPararam).Count) {
    $motivoDaParada = Frase-DaParadaNaoConfirmada
    Subir-Servicos -SoOsParados
    # EDGE-R1-123, reaberto (PDF 6062b7b7): sem o estado inicial de um servico (o Windows sem resposta tambem na 2a consulta),
    # nenhum servico foi parado - nada a religar (o "nao sei" nunca recebe "start") e a frase diz isso.
    if (@($script:ServicosSemEstadoInicial).Count) {
      $script:acaoDaTroca = "A atualizacao NAO foi aplicada: $motivoDaParada. Sem saber se ele estava rodando, nenhum servico foi parado e nada foi alterado: o servidor segue na versao $versaoAtual. Tente de novo; se persistir, reinicie o computador e fale com o suporte."
      throw "$motivoDaParada - a atualizacao foi interrompida ANTES de parar os servicos (nenhum servico parado, nenhum arquivo movido)"
    }
    $script:acaoDaTroca = "A atualizacao NAO foi aplicada: $motivoDaParada, e trocar os arquivos com ele rodando deixaria o servico na versao anterior. Nada foi alterado e o servidor segue na versao $versaoAtual. Reinicie o computador e tente de novo; se persistir, fale com o suporte."
    throw "$motivoDaParada - a troca nao foi feita (nenhum arquivo movido)"
  }
  $trocou = $true

  Diga "Trocando o conjunto da versao (renomear pastas)..."
  foreach ($it in $script:ItensDaVersao) {
    $de = Join-Path $novo $it
    if (-not (Test-Path -LiteralPath $de)) { continue }   # pacote sem o item: mantem o atual
    $atual = Join-Path $Raiz $it
    if (Test-Path -LiteralPath $atual) {
      Mover $atual (Join-Path $bakDir $it)
      $diario.Add(@{ item = $it; acao = 'guardado' })
    }
    Mover $de $atual
    $diario.Add(@{ item = $it; acao = 'instalado' })
  }

  # Scripts do edge: sobrepoe arquivo a arquivo (este script roda de dentro da pasta) e tira as
  # ferramentas da distribuicao que versoes antigas deixaram aqui (ERR-053).
  # EDGE-R1-04 (auditoria do edge, 28/11/2026): a entrada do diario vem ANTES da primeira copia - antes vinha depois do laco,
  # e a copia que falhava no meio (o 1o script ja sobreposto) ficava fora da volta automatica. Os arquivos NOVOS (que nao
  # existiam aqui) vao junto, para a volta os tirar.
  $novosNoEdge = @(Get-ChildItem -LiteralPath (Join-Path $novo 'edge') -File -ErrorAction SilentlyContinue |
    Where-Object { -not (Test-Path -LiteralPath (Join-Path $edgeAtual $_.Name)) } | ForEach-Object { $_.Name })
  $diario.Add(@{ item = 'edge'; acao = 'sobreposto'; novos = $novosNoEdge })
  Get-ChildItem -LiteralPath (Join-Path $novo 'edge') -File -ErrorAction SilentlyContinue | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $edgeAtual $_.Name) -Force
  }
  foreach ($f in $script:FerramentasDistribuicao) {
    Remove-Item -LiteralPath (Join-Path $edgeAtual $f) -Force -ErrorAction SilentlyContinue
  }

  Grava-AppVersion $envFile $script:versaoNova
  $diario.Add(@{ item = 'APP_VERSION'; acao = 'gravado' })
  Diga "APP_VERSION = $($script:versaoNova)."

  Diga "Aplicando migrations..."; Prog "migrando" 65
  # Conexao DECIFRADA por variavel de ambiente: o .env.local da loja e cifrado (DPAPI) e o
  # apply-all-local lia 'enc:...' como conexao -> toda atualizacao falhava aqui (ERR-056).
  $env:DATABASE_URL = $cfg.EDGE_DATABASE_URL
  $env:EDGE_MODE = 'true'
  $mg = Rodar-Node @((Join-Path $Raiz 'scripts\apply-all-local.mjs')) 20 $Raiz 'migrations'
  Remove-Item Env:\DATABASE_URL -ErrorAction SilentlyContinue
  if ($mg -ne 0) { throw "migrations falharam (rc=$mg) - veja logs\migrations.err.log." }

  # Servicos/tarefas que um edge antigo pode nao ter (idempotente). Pelo estado do Windows (EDGE-R1-56).
  if ((Garantir-ServicoImpressao $script:nssmExe $script:nodeExe $Raiz) -eq 'registrado') {
    Diga "Servico faltante registrado: RegemEdgeImpressao"
  }
  # EDGE-R2-18 (auditoria do edge, rodada 2): a MESMA politica do instalador novo nos servicos que ja existem - rotacao dos
  # logs a 10 MB com o servico rodando, reinicio controlado, o log do Postgres e as dependencias (o de impressao registrado
  # acima nascia sem rotacao e sem depender do Postgres). Os servicos estao parados: vale na partida logo abaixo. O arquivo
  # e o da versao NOVA (acabou de ser copiado para edge\); sem ele (pacote antigo), fica como estava.
  # Este passo e novo: a loja so o roda a partir da atualizacao SEGUINTE a que trouxe este atualizar.ps1 (a tarefa roda o
  # script ja instalado - ERR-253). O Postgres segue rodando durante a atualizacao e o NSSM so le a politica na partida: se a
  # rotacao do log dele ainda nao estava gravada (lido ANTES de gravar), ele reinicia aqui - uma vez na vida da loja.
  try {
    $servicosDoWindows = Join-Path $edgeAtual 'servicos-do-windows.ps1'
    if (Test-Path -LiteralPath $servicosDoWindows) {
      . $servicosDoWindows
      # EDGE-R2-18 (rodada 4): reinicia tambem quando um reinicio anterior nao se confirmou (a parada recusada deixava o
      # Postgres antigo no ar e a politica no registro - a atualizacao seguinte nao repetia). O marcador sai so com o
      # reinicio confirmado.
      $marcaPg = Join-Path $script:logDir 'pg-rotacao-pendente.txt'
      $pgReiniciar = if (Get-Command Pg-PrecisaReiniciar -ErrorAction SilentlyContinue) { [bool](Pg-PrecisaReiniciar $marcaPg) }
        else { [bool](Get-Command Pg-SemRotacaoGravada -ErrorAction SilentlyContinue) -and (Pg-SemRotacaoGravada) }
      Ajustar-TodosOsServicos $script:nssmExe $Raiz
      # EDGE-R2-18 (rodada 3): "conferidos" so com TODOS os parametros gravados; o que o Windows recusou vai na frase.
      $pendServicos = @()
      if (Get-Variable -Name PendenciasDosServicos -Scope Script -ErrorAction SilentlyContinue) { $pendServicos = @($script:PendenciasDosServicos) }
      $pgPendente = @($pendServicos | Where-Object { "$_" -like 'RegemEdgePg *' }).Count -gt 0
      if ($pendServicos.Count) { Diga (Texto-DasPendenciasDosServicos) }
      else { Diga "Servicos: rotacao dos logs, reinicio e dependencias conferidos." }
      if ($pgReiniciar) {
        if ($pgPendente) {
          # A rotacao do Postgres nao foi gravada: reiniciar nao a aplicaria - fica para a proxima vez.
          Diga "(aviso) a rotacao do log do Postgres nao foi gravada - o Postgres NAO foi reiniciado agora."
        } else {
          $pgIsReady = Get-Command pg_isready -ErrorAction SilentlyContinue
          $mPg = Reiniciar-PgParaOLog $script:nssmExe $(if ($pgIsReady) { $pgIsReady.Source } else { $null }) $cfg.EDGE_DATABASE_URL 60 $marcaPg
          if ($mPg) { Diga "(aviso) $mPg. A saude da atualizacao confere a seguir." }
          else { Diga "Postgres reiniciado uma vez: a rotacao do log dele vale a partir de agora." }
        }
      }
    }
  } catch { Diga "(aviso) nao ajustei a configuracao dos servicos: $($_.Exception.Message)" }
  foreach ($t in @(@('RegemEdgeUpdate', 'atualizar.ps1'), @('RegemEdgeRollback', 'reverter.ps1'))) {
    try {
      $scr = Join-Path $Raiz ('edge\' + $t[1])
      $acao = New-ScheduledTaskAction -Execute "powershell.exe" `
        -Argument ("-ExecutionPolicy Bypass -NoProfile -File `"{0}`" -Raiz `"{1}`"" -f $scr, $Raiz)
      $conta = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
      $cfgT = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
      Register-ScheduledTask -TaskName $t[0] -Action $acao -Principal $conta -Settings $cfgT -Force | Out-Null
    } catch { Diga "(aviso) nao registrei a tarefa $($t[0]): $($_.Exception.Message)" }
  }
  # AFINACAO do Postgres: idempotente (o script marca o bloco no postgresql.conf) e so
  # com ajustes que recarregam sem reiniciar. Aqui a loja que ja esta instalada tambem
  # recebe - antes nenhuma recebia, porque ninguem chamava o script.
  try {
    $afinarPg = Join-Path $Raiz 'edge\afinar-postgres.ps1'
    $pgDataL = Join-Path (Split-Path $Raiz -Parent) 'pgdata'
    $pgBinL = Join-Path (Split-Path $Raiz -Parent) 'pgsql\bin'
    if ((Test-Path $afinarPg) -and (Test-Path $pgDataL) -and (Test-Path $pgBinL)) {
      & powershell -ExecutionPolicy Bypass -NoProfile -File $afinarPg -PgData $pgDataL -PgBin $pgBinL | Out-Null
    }
  } catch { Diga "(aviso) nao consegui afinar o Postgres: $($_.Exception.Message)" }

  # BACKUP DIARIO: ate aqui so o instalador (.exe) criava esta tarefa. Loja atualizada
  # apenas por .zip recebia o backup.ps1 e NUNCA ganhava a tarefa - ficava sem backup e
  # sem aviso. Agora toda atualizacao garante a tarefa (idempotente, -Force).
  try {
    $scrBk = Join-Path $Raiz 'edge\backup.ps1'
    if (Test-Path $scrBk) {
      $acaoBk = New-ScheduledTaskAction -Execute "powershell.exe" `
        -Argument ("-NoProfile -ExecutionPolicy Bypass -File `"{0}`" -Raiz `"{1}`"" -f $scrBk, $Raiz)
      $contaBk = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
      $cfgBk = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd `
        -ExecutionTimeLimit (New-TimeSpan -Minutes 60) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
      Register-ScheduledTask -TaskName 'RegemEdgeBackup' -Action $acaoBk -Trigger (New-ScheduledTaskTrigger -Daily -At 3am) `
        -Principal $contaBk -Settings $cfgBk -Force | Out-Null
    }
  } catch { Diga "(aviso) nao registrei a tarefa RegemEdgeBackup: $($_.Exception.Message)" }

  # ICONE DO REGEM nos atalhos que a instalacao ja criou (area de trabalho publica + pasta Regem do
  # Menu Iniciar). So o icone; nao mexe no resto e nao para a atualizacao se falhar.
  try {
    $nIcone = Icone-Regem-Nos-Atalhos (Join-Path $Raiz 'edge\regem.ico') @(
      [Environment]::GetFolderPath('CommonDesktopDirectory'),
      (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Regem'))
    if ($nIcone) { Diga "Icone do Regem em $nIcone atalho(s)." }
  } catch { Diga "(aviso) nao troquei o icone dos atalhos: $($_.Exception.Message)" }

  Diga "Subindo servicos..."; Prog "subindo" 80
  Subir-Servicos
  Diga "Conferindo a saude (versao nova no ar + servicos de pe)..."; Prog "verificando" 90
  $motivo = Checar-Saude $porta $script:versaoNova 150
  if ($motivo) { throw "Saude reprovada: $motivo." }

  # Sucesso.
  Remove-Item -LiteralPath (Join-Path $script:logDir 'update-revertida.txt') -Force -ErrorAction SilentlyContinue
  # Os icones do servidor (edge\bandeja): antes so mudavam reinstalando (plano do dono de 25/10/2026). Depois da saude
  # confirmada - a versao nova ja vale; falhar aqui so deixa o icone antigo, nao desfaz nada.
  try {
    $nIc = Trocar-Icones (Join-Path $novo 'edge\bandeja') (Join-Path $Raiz 'edge\bandeja')
    if ($nIc) { Diga "Icones do servidor atualizados: $nIc (o icone aberto se reabre sozinho)." }
  } catch { Diga "(aviso) nao troquei os icones do servidor: $($_.Exception.Message)" }
  $script:acaoFinal = "Pronto! Nenhuma acao necessaria - os servicos ja reiniciaram. Recarregue a pagina se ela nao atualizar sozinha."
  Prog "ok" 100 'ok'
  Diga "OK! Atualizado para $($script:versaoNova). Versao anterior guardada em $bakDir."
  Apagar-Pasta $stage
  # O backup DESTA atualizacao (o da versao que acabou de sair) nunca e podado - com o relogio recuado, o nome dele e "mais
  # velho" que o de um backup antigo (EDGE-R4-02, rodada 4).
  Podar $Raiz 'backup-*' 2 $bakDir
  Podar $Raiz 'falhou-*' 1
}
catch {
  $errMsg = $_.Exception.Message
  Diga "ERRO na troca: $errMsg"
  Prog "revertendo" 95 'instalando' $errMsg
  if ($trocou) {
    Diga "Voltando a versao anterior (conjunto inteiro)..."
    Parar-Servicos
    $naoDesfeitos = @(Desfazer-Troca $diario $Raiz $bakDir $stage $edgeAtual $envFile $versaoAtual)
    if ($naoDesfeitos.Count) {
      # EDGE-R1-04 (rodada 4): o conjunto NAO voltou inteiro - os servicos nao sobem com partes de duas versoes (o mesmo da
      # reversao, EDGE-R3-04). Ficam parados, e a tela diz isso.
      Diga "(aviso) os servicos ficam PARADOS: a versao anterior nao voltou inteira ($($naoDesfeitos -join ', '))."
      $script:acaoFinal = ("A atualizacao falhou e NAO consegui desfazer tudo ({0}): o servidor ficou com partes de duas versoes e os servicos foram deixados PARADOS para nao rodar assim. Fale com o suporte antes de usar o sistema." -f ($naoDesfeitos -join ', '))
    } else {
      Subir-Servicos
      $motivoVolta = Checar-Saude $porta $versaoAtual 150
      if ($motivoVolta) {
        Diga "ATENCAO: a versao anterior voltou, mas a saude reprovou: $motivoVolta"
        $script:acaoFinal = "A atualizacao falhou e a versao anterior foi restaurada, mas o servidor nao respondeu como esperado. Reinicie o computador; se persistir, fale com o suporte."
      } else {
        Diga "Versao anterior ($versaoAtual) de volta e saudavel."
        $script:acaoFinal = "A atualizacao falhou e foi desfeita automaticamente: o servidor voltou para a versao $versaoAtual e esta funcionando. Nada a fazer."
      }
    }
    # O backup desta tentativa esta incompleto (as pastas voltaram para o lugar): nao pode ser
    # escolhido pelo reverter.ps1.
    try { Mover $bakDir (Join-Path $Raiz ("falhou-{0}" -f (Split-Path $bakDir -Leaf).Substring(7))) } catch {}
  } else {
    $script:acaoFinal = if ($script:acaoDaTroca) { $script:acaoDaTroca } else { "A atualizacao nao foi aplicada e nada foi alterado. Tente de novo; se persistir, fale com o suporte." }
    # Nada foi guardado nele (a troca nao comecou): o backup desta tentativa sai, como na falha da preparacao - senao, com o
    # maior numero de ordem, ele tomaria na poda o lugar de uma copia de verdade (EDGE-R1-98).
    if ($bakDir) { Apagar-Pasta $bakDir }
  }
  Prog "erro" 100 'erro' $errMsg
  Enviar-Telemetria $cloud 'update_falha' $errMsg @{ versaoNova = $script:versaoNova; versaoAtual = $versaoAtual; tenantId = $cfg.EDGE_TENANT_ID }
  if ($stage) { Apagar-Pasta $stage }
  throw
}
finally {
  if ($trava) { $trava.Close() }
}
