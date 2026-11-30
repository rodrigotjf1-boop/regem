# Regem Edge - registra backend + daemon de sync como SERVIÇOS do Windows (NSSM),
# para subirem sozinhos no boot, sem terminal aberto.
#
# Pré-requisitos: Node 20+, NSSM no PATH (https://nssm.cc), a pasta do edge já
# preparada (npm ci + npm run build) e o backend/.env.local configurado.
#
# Uso (PowerShell como Administrador):
#   .\instalar-servicos.ps1 -Raiz "C:\regem-edge\backend"
param(
  [string]$Raiz = "C:\regem-edge\backend",
  [string]$Node = "node",
  [string]$Nssm = "nssm",
  [int]$PortaWeb = 3001,   # App (Next) - HTTPS publico na LAN
  [int]$PortaApi = 3002    # API (NestJS) - atras do app
)

$ErrorActionPreference = "Stop"

# Resolve node e nssm do bundle (ao lado de backend/) - o PC da loja nao os tem no
# PATH. Cai para o PATH so se nao houver embutido.
$bundle = Split-Path $Raiz -Parent
$bNode = Join-Path $bundle "node\node.exe"
$bNssm = Join-Path $bundle "nssm\nssm.exe"
if     (Test-Path $bNode)                                   { $nodeExe = $bNode }
elseif (Get-Command $Node -ErrorAction SilentlyContinue)    { $nodeExe = (Get-Command $Node).Source }
else   { throw "Node nao encontrado (nem no bundle $bNode nem no PATH)." }
if (-not (Test-Path $Nssm)) { if (Test-Path $bNssm) { $Nssm = $bNssm } }
if ($Nssm -eq "nssm" -and -not (Get-Command nssm -ErrorAction SilentlyContinue)) {
  throw "NSSM nao encontrado (nem no bundle $bNssm nem no PATH)."
}

# EDGE-R1-06 (auditoria do edge, 28/11/2026): o caminho ABSOLUTO do script ia ao AppParameters do NSSM sem aspas - com a
# instalacao numa pasta com espaco, o node recebia o caminho partido e o servico nao subia. Por aspas nao da: o
# PowerShell 5.1 nao poe aspas em volta de argumento que ja tem aspas (o caminho chegava partido do mesmo jeito). O
# servico roda com AppDirectory = a raiz do backend, entao o script vai RELATIVO a ela (dist\main.js, edge\...): sem
# espaco nenhum, e a pasta (que pode ter espaco) vai sozinha no AppDirectory, como um argumento so.
$script:ServicosNode = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb')

# A configuracao dos servicos (log, rotacao, reinicio, dependencias) e a MESMA do instalador e da atualizacao (EDGE-R2-18).
. (Join-Path $PSScriptRoot 'servicos-do-windows.ps1')

# EDGE-R1-05: os servicos que NAO ficaram rodando depois da partida (ate $tentativas voltas de $esperaS segundos), com o
# estado e o codigo que a partida do NSSM devolveu. Lista vazia = todos rodando.
# EDGE-R2-09 (auditoria do edge, rodada 2, 29/11/2026): antes conferia UM servico de cada vez - o que passava ficava
# aprovado e nao era olhado de novo; a API que caia enquanto o Web terminava a partida saia como "Pronto". Agora cada volta
# le os QUATRO, e o "todos rodando" so vale depois de uma segunda leitura do GRUPO inteiro, logo antes de responder.
function Servicos-QueNaoSubiram($nomes, $codigos, [int]$tentativas, [int]$esperaS) {
  $estados = @{}
  $lerGrupo = {
    foreach ($s in $nomes) {
      $svc = Get-Service -Name $s -ErrorAction SilentlyContinue
      $estados[$s] = if ($svc) { [string]$svc.Status } else { 'nao registrado' }
    }
    return @($nomes | Where-Object { $estados[$_] -ne 'Running' })
  }
  for ($i = 0; $i -lt $tentativas; $i++) {
    $parados = @(& $lerGrupo)
    if ($parados.Count -eq 0) {
      # Todos rodando nesta volta: confere o grupo de novo (um que caiu durante a partida dos outros aparece aqui).
      Start-Sleep -Seconds $esperaS
      $parados = @(& $lerGrupo)
      if ($parados.Count -eq 0) { return @() }
    }
    if ($i -lt $tentativas - 1) { Start-Sleep -Seconds $esperaS }
  }
  $falhas = @()
  foreach ($s in $nomes) {
    if ($estados[$s] -ne 'Running') {
      $rc = if ($codigos -and $codigos.ContainsKey($s)) { " - partida rc=$($codigos[$s])" } else { '' }
      $falhas += "$s ($($estados[$s])$rc)"
    }
  }
  return $falhas
}

# NAO usar $args como nome de parametro: e variavel automatica do PowerShell e
# nao recebe o valor posicional (o servico subiria node.exe SEM script -> REPL).
function Svc($nome, $appArgs, $cwd) {
  Write-Host "-> Servico $nome"
  & $Nssm install $nome $nodeExe | Out-Null
  & $Nssm set $nome AppParameters $appArgs | Out-Null
  & $Nssm set $nome AppDirectory $cwd | Out-Null
  # LE-4 (auditoria ago/2026): rodar os servicos como NetworkService (baixo privilegio)
  # ficou ADIADO. No teste de campo eles cairam como NetworkService (SERVICE_PAUSED, sem
  # nem escrever .err.log) -> a conta nao lia o codigo (dist/edge) nem escrevia em logs\.
  # Fazer isso exige um passo dedicado que garanta, ANTES do start, NetworkService com
  # leitura em dist/edge/node/certs e escrita em logs\ — e teste em instalacao real.
  # Por ora fica no DEFAULT do NSSM (LocalSystem), que funciona; a conta de baixo
  # privilegio entra na rodada testada junto com LE-5/LE-2/LE-3. Ver docs/seguranca-remediacao.
  & $Nssm set $nome Start SERVICE_AUTO_START | Out-Null
  # Recuperacao (E1: reinicio controlado, 5 s de janela + 3 s de espera) e logs com rotacao ONLINE (corta a 10 MB com o
  # servico rodando - senao o log crescia sem parar, ex.: 111 MB): a mesma politica que a atualizacao aplica nas lojas
  # antigas (servicos-do-windows.ps1, EDGE-R2-18).
  Ajustar-ServicoNode $Nssm $nome $cwd
  # NOTA: aqui havia um bloco que desligaria o log de checkpoint do Postgres. Ele estava
  # DENTRO desta funcao, que so e chamada para Api/Sync/Impressao/Web — o RegemEdgePg e
  # registrado no instalar-tudo.ps1. Era codigo morto: nunca rodou em loja nenhuma, e o
  # log seguiu crescendo (445 MB no incidente). Agora isso e feito pelo afinar-postgres.ps1,
  # chamado pelo instalador e pela atualizacao.
}

New-Item -ItemType Directory -Force "$Raiz\logs" | Out-Null

# Backend local (serve a LAN). Usa dist/main.js (rode `npm run build` antes).
Svc "RegemEdgeApi" 'dist\main.js' $Raiz

# Daemon de sync (nuvem <-> local).
Svc "RegemEdgeSync" 'edge\sync-daemon.mjs' $Raiz

# Worker de impressao termica (fila local -> impressoras ESC/POS na LAN).
Svc "RegemEdgeImpressao" 'edge\impressao-daemon.mjs' $Raiz

# App (Next standalone) servido por HTTPS via edge-web.mjs. PORT = HTTPS publico;
# WEB_INNER_PORT = HTTP interno do Next (so localhost). Ambos precisam vir da env
# do servico (o edge-web nao sobrescreve envs ja definidas).
Svc "RegemEdgeWeb" 'edge\edge-web.mjs' $Raiz
& $Nssm set RegemEdgeWeb AppEnvironmentExtra "PORT=$PortaWeb" "WEB_INNER_PORT=3011" | Out-Null

# Libera as portas do app e da API só na rede local (nunca expostas à internet).
try {
  New-NetFirewallRule -DisplayName "Regem Edge (LAN)" -Direction Inbound -Action Allow `
    -Protocol TCP -LocalPort @($PortaWeb, $PortaApi) -Profile Private,Domain -ErrorAction Stop | Out-Null
  Write-Host "-> Firewall: portas $PortaWeb (app) e $PortaApi (API) liberadas (perfil Privado/Domínio)"
} catch { Write-Warning "Não consegui criar a regra de firewall: $_" }

# Dependências de serviço (boot limpo): os serviços node dependem do Postgres local
# (RegemEdgePg); o Web depende da API. Sem isto, no boot eles sobem ANTES do Postgres e
# falham a 1ª query (o retry/timeout salva, mas é sujo). Best-effort e GUARDADO: só amarra
# se o RegemEdgePg já existe (a instalação completa o registra antes deste script — l.702
# do instalar-tudo; uma execução avulsa sem PG não trava a partida dos serviços node).
if (Ajustar-Dependencias $Nssm) {
  Write-Host "-> Dependências: Api/Sync/Impressao → RegemEdgePg; Web → RegemEdgeApi"
}
# EDGE-R2-18 (rodada 3): o que o Windows recusou da politica dos servicos (rotacao, reinicio, dependencias) aparece aqui.
$avisoServ = Texto-DasPendenciasDosServicos
if ($avisoServ) { Write-Host "-> $avisoServ" }

# EDGE-R1-05 (auditoria do edge, 28/11/2026): o "Pronto. Servicos ... ativos" saia mesmo com a partida falhando (o
# retorno do NSSM nao era conferido). Agora a partida guarda o codigo e o fim confere o ESTADO de cada servico.
$script:partida = @{}
foreach ($s in $script:ServicosNode) {
  & $Nssm start $s 2>&1 | Out-Null
  $script:partida[$s] = $LASTEXITCODE
}

# Auto-update SOB DEMANDA: tarefa que roda o atualizar.ps1 como SYSTEM (privilégio
# para parar/subir serviços e trocar arquivos). SEM gatilho de horário - a
# atualização NUNCA é aplicada sozinha; quem dispara é o gestor pelo botão do app
# ("Instalar atualização"), que chama `schtasks /run /tn RegemEdgeUpdate`. A
# VERIFICAÇÃO (notificar que há versão nova) é feita pelo sync-daemon nos horários
# de abertura da loja.
try {
  $atualizar = Join-Path $Raiz "edge\atualizar.ps1"
  if (Test-Path $atualizar) {
    $acao = New-ScheduledTaskAction -Execute "powershell.exe" `
      -Argument ("-ExecutionPolicy Bypass -NoProfile -File `"{0}`" -Raiz `"{1}`"" -f $atualizar, $Raiz)
    $conta = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
    # -ExecutionTimeLimit PT15M: se a execução travar (ex.: pg_dump pendurado), o
    # Windows mata a tarefa sozinho após 45 min — não fica "Running" por dias
    # ("nada acontece"). NÃO usar -MultipleInstances StopExisting: esse nome de enum
    # NÃO existe em todas as versões do Windows/PowerShell (só Parallel/Queue/IgnoreNew)
    # e, quando ausente, FAZ O Register-ScheduledTask INTEIRO FALHAR (a tarefa nem é
    # criada). O "matar a execução presa antes de re-disparar" é feito pelo
    # edge.service.aplicarAtualizacao (schtasks /end antes do /run), que é portável.
    $cfg = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd `
      -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
    Register-ScheduledTask -TaskName "RegemEdgeUpdate" -Action $acao `
      -Principal $conta -Settings $cfg -Force | Out-Null
    Write-Host "-> Auto-update registrado SOB DEMANDA (RegemEdgeUpdate) - disparado pelo botão do app."
  }
} catch { Write-Warning "Não consegui registrar a tarefa de update: $_" }

# ROLLBACK SOB DEMANDA: tarefa que roda o reverter.ps1 como SYSTEM (restaura o
# ultimo backup - dist/web - da versao anterior). Disparado pelo botão do app
# ("Reverter atualização"), que chama `schtasks /run /tn RegemEdgeRollback`.
try {
  $reverter = Join-Path $Raiz "edge\reverter.ps1"
  if (Test-Path $reverter) {
    $acaoR = New-ScheduledTaskAction -Execute "powershell.exe" `
      -Argument ("-ExecutionPolicy Bypass -NoProfile -File `"{0}`" -Raiz `"{1}`"" -f $reverter, $Raiz)
    $contaR = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
    $cfgR = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd `
      -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
    Register-ScheduledTask -TaskName "RegemEdgeRollback" -Action $acaoR `
      -Principal $contaR -Settings $cfgR -Force | Out-Null
    Write-Host "-> Rollback registrado SOB DEMANDA (RegemEdgeRollback) - disparado pelo botão do app."
  }
} catch { Write-Warning "Não consegui registrar a tarefa de rollback: $_" }

$naoSubiram = @(Servicos-QueNaoSubiram $script:ServicosNode $script:partida 15 2)
if ($naoSubiram.Count -gt 0) {
  $lista = $naoSubiram -join ', '
  Write-Warning "Servicos registrados, mas NAO estao rodando: $lista. Veja os .err.log em $Raiz\logs."
  # Dentro do instalar-tudo, o aviso vai tambem ao dono no fim da instalacao.
  if (Get-Command Avisar-Dono -ErrorAction SilentlyContinue) {
    Avisar-Dono ("Os servicos do Regem neste servidor nao subiram todos ($lista). Reinicie o computador; se continuar, mande esta mensagem ao suporte do Regem.")
  }
} else {
  Write-Host "`nPronto. Serviços RegemEdgeApi + RegemEdgeSync + RegemEdgeImpressao + RegemEdgeWeb ativos e no boot."
}
Write-Host "App:  https://localhost:$PortaWeb    API: https://localhost:$PortaApi/api/v1/ping"
