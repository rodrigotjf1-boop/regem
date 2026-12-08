# Regem Edge - a CONFIGURACAO dos servicos do Windows (NSSM), a mesma no instalador e na atualizacao.
# Uso:  . (Join-Path $PSScriptRoot 'servicos-do-windows.ps1')   (instalar-servicos.ps1, instalar-tudo.ps1, atualizar.ps1)
#
# ASCII puro de proposito: o PowerShell 5.1 le .ps1 sem BOM como ANSI.
#
# EDGE-R2-18 (auditoria do edge, rodada 2, 29/11/2026): so o instalador NOVO configurava a rotacao dos logs (10 MiB, com o
# servico rodando), o reinicio controlado e as dependencias. A loja que so ATUALIZA ficava com a politica de quando foi
# instalada: o servico de impressao registrado pela atualizacao nascia sem rotacao e sem depender do Postgres, e a
# reinstalacao que preserva o RegemEdgePg ja registrado so dava "start" - o log do Postgres crescia sem limite (445 MB no
# incidente). Agora as tres portas chamam as MESMAS funcoes, idempotentes (`nssm set` grava o mesmo valor de novo).
# O valor so vale na proxima partida do servico. A atualizacao chama com os 4 servicos node PARADOS (valem na partida logo
# depois), mas o Postgres segue rodando: para ele, ver Pg-SemRotacaoGravada e Reiniciar-PgParaOLog (conferencia da rodada 2).
# O passo do atualizar.ps1 que chama estas funcoes so roda a partir da atualizacao SEGUINTE a que o trouxe (a tarefa roda o
# atualizar.ps1 ja instalado - ERR-253); a reinstalacao (instalar-tudo) para o Postgres antes e aplica na hora.

$script:ServicosNodeDoRegem = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb')
$script:LogMaxBytes = 10485760   # 10 MiB por arquivo de log, cortado com o servico rodando

# EDGE-R2-18 (auditoria do edge, rodada 3): o Windows recusou SO o AppRotateOnline da Impressao (rc=5) e a funcao chegou ao
# fim normalmente - a atualizacao dizia "conferidos" com 4 de 5 servicos com rotacao. Agora cada `nssm set` confere o codigo
# de saida nativo; recusado, tenta de novo uma vez; recusado de novo, entra nesta lista ("<servico> <parametro> (rc=N)") e
# quem chama avisa a politica pendente no lugar de "conferidos".
$script:PendenciasDosServicos = New-Object System.Collections.ArrayList

# Grava UM parametro de um servico no NSSM (os valores vem depois do parametro) e confere o codigo de saida.
function Gravar-ParametroNssm($nssmExe, $servico, $parametro) {
  $valores = @($args)
  $rc = $null
  for ($tent = 1; $tent -le 2; $tent++) {
    $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
      & $nssmExe set $servico $parametro @valores 2>&1 | Out-Null
      $rc = $LASTEXITCODE
    } catch { $rc = -1 } finally { $ErrorActionPreference = $ea }
    if ($rc -eq 0) { return }
    if ($tent -lt 2) { Start-Sleep -Milliseconds 500 }
  }
  [void]$script:PendenciasDosServicos.Add(("{0} {1} (rc={2})" -f $servico, $parametro, $rc))
}

# ERR-1268 (instalacao da 1.30.17 no servidor da loja, 03/12/2026): o NSSM escreve no STDERR quando o servico demora a
# subir ("RegemEdgeApi: Unexpected status SERVICE_START_PENDING in response to START control.") ou ja esta no ar, e sai 1 -
# o servico SOBE logo depois. No PowerShell 5.1 o stderr de um programa REDIRECIONADO (2>&1 ou 2>$null) vira erro e, com
# $ErrorActionPreference = 'Stop', DERRUBA o script: o instalador parou na partida da API e o Sync, a Impressao e o Web
# ficaram parados. Toda partida/parada do NSSM cujo resultado se confere depois pelo ESTADO do servico passa por aqui:
# devolve o codigo de saida (-1 se nem rodou) e nunca lanca.
function Chamar-Nssm($nssmExe, $acao, $servico) {
  $rc = $null
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    & $nssmExe $acao $servico 2>&1 | Out-Null
    $rc = $LASTEXITCODE
  } catch { $rc = -1 } finally { $ErrorActionPreference = $ea }
  return $rc
}

# A frase da politica pendente (vazia se tudo foi gravado) - e zera a lista para a proxima conferencia.
function Texto-DasPendenciasDosServicos {
  $p = @($script:PendenciasDosServicos)
  [void]$script:PendenciasDosServicos.Clear()
  if (-not $p.Count) { return '' }
  return ("(aviso) o Windows recusou parte da politica dos servicos - pendente: {0}. Fica para a proxima atualizacao ou reinstalacao." -f ($p -join '; '))
}

# Politica de um servico node do Regem: reinicio controlado (os daemons saem(1) em erro inesperado; o NSSM sobe de novo
# com 5 s de "partida rapida demais" e 3 s de espera) e os logs em <raiz>\logs com rotacao online.
function Ajustar-ServicoNode($nssmExe, $nome, $raiz) {
  Gravar-ParametroNssm $nssmExe $nome AppExit Default Restart
  Gravar-ParametroNssm $nssmExe $nome AppThrottle 5000
  Gravar-ParametroNssm $nssmExe $nome AppRestartDelay 3000
  Gravar-ParametroNssm $nssmExe $nome AppStdout (Join-Path $raiz "logs\$nome.log")
  Gravar-ParametroNssm $nssmExe $nome AppStderr (Join-Path $raiz "logs\$nome.err.log")
  Gravar-ParametroNssm $nssmExe $nome AppRotateFiles 1
  Gravar-ParametroNssm $nssmExe $nome AppRotateOnline 1
  Gravar-ParametroNssm $nssmExe $nome AppRotateBytes $script:LogMaxBytes
}

# O log do Postgres embutido (RegemEdgePg): stderr em <logs> com a mesma rotacao online.
function Ajustar-ServicoPg($nssmExe, $logDir) {
  Gravar-ParametroNssm $nssmExe RegemEdgePg AppStderr (Join-Path $logDir 'RegemEdgePg.err.log')
  Gravar-ParametroNssm $nssmExe RegemEdgePg AppRotateFiles 1
  Gravar-ParametroNssm $nssmExe RegemEdgePg AppRotateOnline 1
  Gravar-ParametroNssm $nssmExe RegemEdgePg AppRotateBytes $script:LogMaxBytes
}

# Boot limpo: Api/Sync/Impressao dependem do Postgres local (so se o RegemEdgePg existe - instalacao avulsa sem PG nao
# trava a partida) e o Web depende da API. Devolve $true se amarrou ao Postgres.
function Ajustar-Dependencias($nssmExe) {
  $comPg = [bool](Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue)
  if ($comPg) {
    foreach ($s in @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao')) {
      if (Get-Service -Name $s -ErrorAction SilentlyContinue) { Gravar-ParametroNssm $nssmExe $s DependOnService RegemEdgePg }
    }
  }
  if ((Get-Service -Name RegemEdgeWeb -ErrorAction SilentlyContinue) -and (Get-Service -Name RegemEdgeApi -ErrorAction SilentlyContinue)) {
    Gravar-ParametroNssm $nssmExe RegemEdgeWeb DependOnService RegemEdgeApi
  }
  return $comPg
}

# Conferencia da rodada 2 (EDGE-R2-18, 30/11/2026): o NSSM so le a politica do log na PARTIDA do servico, e a atualizacao
# nao para o Postgres - o RegemEdgePg de uma loja antiga seguia gravando o log sem rotacao ate o Windows reiniciar. Devolve
# $true quando o RegemEdgePg existe e a rotacao online AINDA NAO esta gravada no registro do servico. Lida ANTES do
# Ajustar-ServicoPg: so nesse caso vale reiniciar o Postgres - uma vez na vida da loja, nunca a cada atualizacao.
function Pg-SemRotacaoGravada {
  if (-not (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue)) { return $false }
  try { $p = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\RegemEdgePg\Parameters' -ErrorAction Stop }
  catch { return $false }   # sem conseguir ler, nao reinicia: fica para o proximo reinicio do Windows
  return -not (("$($p.AppRotateOnline)" -eq '1') -and ("$($p.AppRotateBytes)" -eq "$($script:LogMaxBytes)"))
}

# EDGE-R2-18 (auditoria do edge, rodada 4): com a politica gravada, a PARADA do Postgres foi recusada - o processo antigo
# seguiu "Running", o pg_isready respondeu, e o Reiniciar-PgParaOLog devolvia '' (como se tivesse reiniciado): a atualizacao
# dizia "Postgres reiniciado", e a seguinte, vendo a politica no registro, nao repetia - o log seguia sem limite ate o Windows
# reiniciar. Agora o codigo de saida da parada e da partida e conferido, a TRANSICAO do servico tambem (o processo dele mudou)
# e a necessidade de reiniciar fica anotada num marcador (logs\pg-rotacao-pendente.txt) ate o reinicio efetivo.

# O processo do servico (o NSSM que segura o Postgres): muda a cada partida. $null se nao deu para ler.
function Pid-DoServico($nome) {
  try {
    $s = Get-CimInstance -ClassName Win32_Service -Filter ("Name='{0}'" -f $nome) -ErrorAction Stop
    if ($s -and [int]$s.ProcessId -gt 0) { return [int]$s.ProcessId }
  } catch { }
  return $null
}

# O marcador da pendencia: o informado, ou o logs\ da atualizacao que carregou este arquivo ($script:logDir do atualizar.ps1 -
# assim tambem o atualizar.ps1 da versao anterior, que chama sem o marcador, deixa a pendencia anotada).
function Marcador-DoReinicioDoPg($marcador) {
  if ($marcador) { return [string]$marcador }
  $ld = Get-Variable -Name logDir -Scope Script -ValueOnly -ErrorAction SilentlyContinue
  if ($ld) { return (Join-Path $ld 'pg-rotacao-pendente.txt') }
  return $null
}

# Reiniciar o Postgres agora? Sim quando a rotacao ainda nao esta gravada (Pg-SemRotacaoGravada) ou quando um reinicio
# anterior nao se confirmou (o marcador ficou). Ler ANTES do Ajustar-ServicoPg, como o Pg-SemRotacaoGravada.
function Pg-PrecisaReiniciar($marcador) {
  if (-not (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue)) { return $false }
  $m = Marcador-DoReinicioDoPg $marcador
  if ($m -and (Test-Path -LiteralPath $m)) { return $true }
  return [bool](Pg-SemRotacaoGravada)
}

# Reinicia o RegemEdgePg para a rotacao do log valer agora e espera o Postgres aceitar conexao (pg_isready, ate $prazoS).
# Chamar SO com os servicos node parados e SO quando Pg-PrecisaReiniciar (ou Pg-SemRotacaoGravada) disse $true. Devolve ''
# so com o reinicio CONFIRMADO (o processo do servico mudou; sem ler o processo, a parada e a partida aceitas) e o Postgres no
# ar - e entao tira o marcador. Senao, o motivo, e o marcador fica: a proxima atualizacao tenta de novo. Quem chama so avisa:
# a saude da atualizacao decide depois (e a partida dos servicos node sobe o Postgres, de que dependem).
function Reiniciar-PgParaOLog($nssmExe, $pgIsReady, $conn, [int]$prazoS = 60, $marcador = $null) {
  $m = Marcador-DoReinicioDoPg $marcador
  # Anotado ANTES de tentar: a tentativa interrompida no meio tambem fica pendente.
  if ($m) {
    try { [System.IO.File]::WriteAllText($m, ("a rotacao do log do Postgres espera um reinicio confirmado (anotado em {0})" -f (Get-Date -Format o))) } catch { }
  }
  $pidAntes = Pid-DoServico 'RegemEdgePg'
  $rcParar = $null; $rcSubir = $null
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    & $nssmExe stop RegemEdgePg 2>&1 | Out-Null
    $rcParar = $LASTEXITCODE
    & $nssmExe start RegemEdgePg 2>&1 | Out-Null
    $rcSubir = $LASTEXITCODE
  } catch { } finally { $ErrorActionPreference = $ea }
  $noAr = $false
  $ate = (Get-Date).AddSeconds($prazoS)
  do {
    $svc = Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue
    if ($svc -and [string]$svc.Status -eq 'Running') {
      if (-not $pgIsReady) { $noAr = $true; break }
      $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
      & $pgIsReady -d $conn -t 2 2>&1 | Out-Null
      $rc = $LASTEXITCODE; $ErrorActionPreference = $ea
      if ($rc -eq 0) { $noAr = $true; break }
    }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $ate)
  $codigos = "parada rc=$rcParar, partida rc=$rcSubir"
  if (-not $noAr) { return "o Postgres nao voltou em $prazoS s depois do reinicio ($codigos) - a rotacao do log dele fica pendente" }
  $pidDepois = Pid-DoServico 'RegemEdgePg'
  $trocou = if ($pidAntes -and $pidDepois) { $pidAntes -ne $pidDepois } else { ($rcParar -eq 0) -and ($rcSubir -eq 0) }
  if (-not $trocou) {
    if ($pidAntes -and $pidDepois) {
      return "o Postgres NAO reiniciou ($codigos): o mesmo processo segue no ar - a rotacao do log dele fica pendente para a proxima atualizacao (ou o proximo reinicio do Windows)"
    }
    return "nao deu para confirmar o reinicio do Postgres ($codigos) - a rotacao do log dele fica pendente para a proxima atualizacao (ou o proximo reinicio do Windows)"
  }
  if ($m) { try { [System.IO.File]::Delete($m) } catch { } }
  return ''
}

# I-L2 (auditoria do edge, PDF 345cb252, 08/12/2026): a gravacao do EDGE_WEB_PORT na lista da API, a MESMA na atualizacao
# (o Ajustar-PortaDoAppNaApi, abaixo - I-L1) e no instalar-servicos.ps1 (-Instalador). O instalador do EDGE-R1-125 gravava
# a lista INTEIRA so com o EDGE_WEB_PORT: na reinstalacao sem -Limpar o RegemEdgeApi ja registrado fica (o "nssm install"
# dele falha e o script segue nos "set") e as outras variaveis da lista sumiam.
# O NSSM troca a lista INTEIRA, entao a lista atual e lida do registro do servico e regravada com as outras variaveis como
# estao, na mesma ordem (as copias do EDGE_WEB_PORT saem e entra uma), pelo Gravar-ParametroNssm (o codigo de saida
# conferido; recusado duas vezes, vira pendencia). Sem ler a lista da API (a chave que nao existe tambem), nada e gravado
# (gravar as cegas apagaria as outras); com aspas, ou barra no fim de um valor com espaco, tambem nao (o PowerShell 5.1
# passaria o valor alterado ao NSSM) - pendencia com o motivo, em $script:PendenciasDosServicos (o aviso no fim).
# Em dia, nada a gravar: o EDGE_WEB_PORT ja esta la uma vez so, escrito como aqui; e, na atualizacao, a API sem a variavel
# com a porta 3001 (sem ela, a API usa a 3001). No instalador nao: ele deixa a variavel gravada, como sempre deixou - o
# servico recem-criado (o "nssm install" deixa a chave sem a lista) termina so com o EDGE_WEB_PORT.
# Devolve Situacao = 'em-dia', 'gravado', 'recusado' (pelo NSSM) ou 'nada-gravado' (Motivo = por que); a pendencia de
# 'recusado' e de 'nada-gravado' ja fica anotada.
function Gravar-PortaDoAppNaApi($nssmExe, [int]$porta, [switch]$Instalador) {
  try {
    $api = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\RegemEdgeApi\Parameters' -ErrorAction Stop
    $envApi = $api.PSObject.Properties['AppEnvironmentExtra']
    $atuais = @()
    if ($envApi) { $atuais = @(@($envApi.Value) | Where-Object { "$_".Trim() } | ForEach-Object { [string]$_ }) }
    $daPorta = @($atuais | Where-Object { $_ -match '^\s*EDGE_WEB_PORT\s*=' })
    $outras = @($atuais | Where-Object { $_ -notmatch '^\s*EDGE_WEB_PORT\s*=' })
    if (($daPorta.Count -eq 1 -and $daPorta[0] -ceq "EDGE_WEB_PORT=$porta") -or
        (-not $Instalador -and $daPorta.Count -eq 0 -and $porta -eq 3001)) {
      return [pscustomobject]@{ Situacao = 'em-dia'; Motivo = '' }
    }
    if (@($outras | Where-Object { $_.Contains('"') -or ($_ -match '\s' -and $_.EndsWith('\')) }).Count) {
      throw 'um valor da API tem aspas ou barra no fim (o PowerShell 5.1 o passaria alterado ao NSSM)'
    }
  } catch {
    [void]$script:PendenciasDosServicos.Add(("RegemEdgeApi EDGE_WEB_PORT (nada gravado: {0})" -f $_.Exception.Message))
    return [pscustomobject]@{ Situacao = 'nada-gravado'; Motivo = $_.Exception.Message }
  }
  $lista = @($outras) + @("EDGE_WEB_PORT=$porta")
  $antes = $script:PendenciasDosServicos.Count
  Gravar-ParametroNssm $nssmExe RegemEdgeApi AppEnvironmentExtra @lista
  if ($script:PendenciasDosServicos.Count -gt $antes) { return [pscustomobject]@{ Situacao = 'recusado'; Motivo = '' } }
  return [pscustomobject]@{ Situacao = 'gravado'; Motivo = '' }
}

# I-L1 (auditoria do edge, PDF 345cb252, 08/12/2026 - o EDGE-R1-125 na loja JA instalada): o instalar-servicos.ps1 passou a
# dar a API a porta publica do app (EDGE_WEB_PORT = a PORT do RegemEdgeWeb), mas so a instalacao NOVA a recebia - a loja ja
# instalada com -PortaWeb 3443 seguia com a API sem a variavel (o servico da rede le "Number(EDGE_WEB_PORT) || 3001") e a
# tela "Endereco na rede" mandava copiar a 3001. A atualizacao e o caminho pelo qual a loja recebe correcao: aqui a porta do
# app e lida do RegemEdgeWeb como a saude da atualizacao le (a ultima PORT do AppEnvironmentExtra; sem ela, a 3001 padrao do
# edge-web) e vai a lista da API pelo Gravar-PortaDoAppNaApi (acima: so o EDGE_WEB_PORT muda, as outras variaveis ficam;
# recusado ou nao lido, vira pendencia - o aviso no fim, e a atualizacao segue). A leitura do RegemEdgeWeb que falha tambem
# vira pendencia (nada gravado); o RegemEdgeWeb sem a chave dele no registro (nao e um servico do NSSM) fica como esta: nao
# ha porta a conferir - como o Garantir-ServicoImpressao e o Pg-SemRotacaoGravada fazem com a chave que nao existe.
# Quem chama: o Ajustar-TodosOsServicos, com os servicos node PARADOS na troca - a API le a variavel na partida que a
# atualizacao ja faz, sem reinicio a mais. A reversao nao a desfaz: e da instalacao (a porta do app), nao da versao.
# Este arquivo e o da versao NOVA (o atualizar.ps1 instalado o carrega DEPOIS de copiar os scripts - EDGE-R2-18): o passo
# vale ja na atualizacao que o traz, nas lojas com o atualizar.ps1 do EDGE-R2-18 em diante (1.30.17 e 1.30.18); a regra da
# V52 (so na atualizacao seguinte) fica para a loja com um atualizar.ps1 anterior a ele.
# Devolve 'em-dia', 'gravado', 'pendente' ou 'sem-servico'.
function Ajustar-PortaDoAppNaApi($nssmExe) {
  $dizer = { param($m) if (Get-Command Diga -CommandType Function -ErrorAction SilentlyContinue) { Diga $m } }
  if (-not (Get-Service -Name RegemEdgeApi -ErrorAction SilentlyContinue) -or
      -not (Get-Service -Name RegemEdgeWeb -ErrorAction SilentlyContinue)) { return 'sem-servico' }
  $r = $null
  $porta = 0
  try {
    try { $web = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\RegemEdgeWeb\Parameters' -ErrorAction Stop }
    catch { if ($_.Exception -is [System.Management.Automation.ItemNotFoundException]) { return 'sem-servico' } throw }
    $txt = '3001'
    $envWeb = $web.PSObject.Properties['AppEnvironmentExtra']
    if ($envWeb) { foreach ($l in @($envWeb.Value)) { if ("$l" -match '^\s*PORT\s*=\s*(\d+)\s*$') { $txt = $Matches[1] } } }
    if (-not [int]::TryParse($txt, [ref]$porta) -or $porta -lt 1 -or $porta -gt 65535) { throw "a PORT do RegemEdgeWeb ($txt) nao e uma porta" }
  } catch {
    $r = [pscustomobject]@{ Situacao = 'nada-gravado'; Motivo = $_.Exception.Message }
    [void]$script:PendenciasDosServicos.Add(("RegemEdgeApi EDGE_WEB_PORT (nada gravado: {0})" -f $r.Motivo))
  }
  if (-not $r) { $r = Gravar-PortaDoAppNaApi $nssmExe $porta }
  if ($r.Situacao -eq 'em-dia') { return 'em-dia' }
  if ($r.Situacao -eq 'gravado') {
    & $dizer ("Porta do app ({0}) gravada na API (EDGE_WEB_PORT): vale na partida dos servicos, logo a seguir." -f $porta)
    return 'gravado'
  }
  if ($r.Situacao -eq 'recusado') {
    & $dizer ("(aviso) a porta do app ({0}) NAO foi gravada na API (EDGE_WEB_PORT): a tela 'Endereco na rede' segue com a porta que a API ja usava - fica para a proxima atualizacao." -f $porta)
  } else {
    & $dizer ("(aviso) nao conferi a porta do app na API (EDGE_WEB_PORT): {0} - nada gravado." -f $r.Motivo)
  }
  return 'pendente'
}

# Os 4 servicos node + o Postgres + as dependencias + a porta do app na API (I-L1), de uma vez (a atualizacao e a
# reinstalacao). So mexe no que existe. O que o Windows recusar fica em $script:PendenciasDosServicos (zerada aqui, no comeco).
function Ajustar-TodosOsServicos($nssmExe, $raiz) {
  [void]$script:PendenciasDosServicos.Clear()
  foreach ($s in $script:ServicosNodeDoRegem) {
    if (Get-Service -Name $s -ErrorAction SilentlyContinue) { Ajustar-ServicoNode $nssmExe $s $raiz }
  }
  if (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue) { Ajustar-ServicoPg $nssmExe (Join-Path $raiz 'logs') }
  [void](Ajustar-Dependencias $nssmExe)
  [void](Ajustar-PortaDoAppNaApi $nssmExe)
}
