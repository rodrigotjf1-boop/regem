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
# O valor so vale na proxima partida do servico: a atualizacao chama com os servicos parados.

$script:ServicosNodeDoRegem = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb')
$script:LogMaxBytes = 10485760   # 10 MiB por arquivo de log, cortado com o servico rodando

# Politica de um servico node do Regem: reinicio controlado (os daemons saem(1) em erro inesperado; o NSSM sobe de novo
# com 5 s de "partida rapida demais" e 3 s de espera) e os logs em <raiz>\logs com rotacao online.
function Ajustar-ServicoNode($nssmExe, $nome, $raiz) {
  & $nssmExe set $nome AppExit Default Restart | Out-Null
  & $nssmExe set $nome AppThrottle 5000 | Out-Null
  & $nssmExe set $nome AppRestartDelay 3000 | Out-Null
  & $nssmExe set $nome AppStdout (Join-Path $raiz "logs\$nome.log") | Out-Null
  & $nssmExe set $nome AppStderr (Join-Path $raiz "logs\$nome.err.log") | Out-Null
  & $nssmExe set $nome AppRotateFiles 1 | Out-Null
  & $nssmExe set $nome AppRotateOnline 1 | Out-Null
  & $nssmExe set $nome AppRotateBytes $script:LogMaxBytes | Out-Null
}

# O log do Postgres embutido (RegemEdgePg): stderr em <logs> com a mesma rotacao online.
function Ajustar-ServicoPg($nssmExe, $logDir) {
  & $nssmExe set RegemEdgePg AppStderr (Join-Path $logDir 'RegemEdgePg.err.log') | Out-Null
  & $nssmExe set RegemEdgePg AppRotateFiles 1 | Out-Null
  & $nssmExe set RegemEdgePg AppRotateOnline 1 | Out-Null
  & $nssmExe set RegemEdgePg AppRotateBytes $script:LogMaxBytes | Out-Null
}

# Boot limpo: Api/Sync/Impressao dependem do Postgres local (so se o RegemEdgePg existe - instalacao avulsa sem PG nao
# trava a partida) e o Web depende da API. Devolve $true se amarrou ao Postgres.
function Ajustar-Dependencias($nssmExe) {
  $comPg = [bool](Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue)
  if ($comPg) {
    foreach ($s in @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao')) {
      if (Get-Service -Name $s -ErrorAction SilentlyContinue) { & $nssmExe set $s DependOnService RegemEdgePg | Out-Null }
    }
  }
  if ((Get-Service -Name RegemEdgeWeb -ErrorAction SilentlyContinue) -and (Get-Service -Name RegemEdgeApi -ErrorAction SilentlyContinue)) {
    & $nssmExe set RegemEdgeWeb DependOnService RegemEdgeApi | Out-Null
  }
  return $comPg
}

# Os 4 servicos node + o Postgres + as dependencias, de uma vez (a atualizacao e a reinstalacao). So mexe no que existe.
function Ajustar-TodosOsServicos($nssmExe, $raiz) {
  foreach ($s in $script:ServicosNodeDoRegem) {
    if (Get-Service -Name $s -ErrorAction SilentlyContinue) { Ajustar-ServicoNode $nssmExe $s $raiz }
  }
  if (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue) { Ajustar-ServicoPg $nssmExe (Join-Path $raiz 'logs') }
  [void](Ajustar-Dependencias $nssmExe)
}
