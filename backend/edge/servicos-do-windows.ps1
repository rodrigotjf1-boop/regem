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

# Reinicia o RegemEdgePg para a rotacao do log valer agora e espera o Postgres aceitar conexao (pg_isready, ate $prazoS).
# Chamar SO com os servicos node parados e SO quando Pg-SemRotacaoGravada disse $true. Devolve '' (no ar) ou o motivo -
# quem chama so avisa: a saude da atualizacao decide depois (e a partida dos servicos node sobe o Postgres, de que dependem).
function Reiniciar-PgParaOLog($nssmExe, $pgIsReady, $conn, [int]$prazoS = 60) {
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    & $nssmExe stop RegemEdgePg 2>&1 | Out-Null
    & $nssmExe start RegemEdgePg 2>&1 | Out-Null
  } catch { } finally { $ErrorActionPreference = $ea }
  $ate = (Get-Date).AddSeconds($prazoS)
  do {
    $svc = Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue
    if ($svc -and [string]$svc.Status -eq 'Running') {
      if (-not $pgIsReady) { return '' }
      $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
      & $pgIsReady -d $conn -t 2 2>&1 | Out-Null
      $rc = $LASTEXITCODE; $ErrorActionPreference = $ea
      if ($rc -eq 0) { return '' }
    }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $ate)
  return "o Postgres nao voltou em $prazoS s depois do reinicio"
}

# Os 4 servicos node + o Postgres + as dependencias, de uma vez (a atualizacao e a reinstalacao). So mexe no que existe.
# O que o Windows recusar fica em $script:PendenciasDosServicos (zerada aqui, no comeco).
function Ajustar-TodosOsServicos($nssmExe, $raiz) {
  [void]$script:PendenciasDosServicos.Clear()
  foreach ($s in $script:ServicosNodeDoRegem) {
    if (Get-Service -Name $s -ErrorAction SilentlyContinue) { Ajustar-ServicoNode $nssmExe $s $raiz }
  }
  if (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue) { Ajustar-ServicoPg $nssmExe (Join-Path $raiz 'logs') }
  [void](Ajustar-Dependencias $nssmExe)
}
