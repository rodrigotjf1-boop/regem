# Regem Edge - REVERTER (rollback manual) para a versao anterior a ultima atualizacao.
#
# Devolve o CONJUNTO INTEIRO guardado pelo atualizar.ps1 em backup-<data>\ (dist, dependencias,
# app, scripts, migrations, manifesto, scripts do edge) e o APP_VERSION - antes voltavam so o
# dist e o app, e o servidor seguia se dizendo na versao nova (ERR-047).
# NAO restaura o banco por padrao (perderia o que foi operado depois); -ComBanco so se o
# problema for de dados. As migrations sao aditivas: o codigo anterior roda no banco novo.
#
# Disparado pelo botao "Reverter atualizacao" do app (schtasks /run /tn RegemEdgeRollback) ou
# pelo comando remoto da distribuicao. Recomendado com a loja FECHADA.
param(
  [string]$Raiz = "C:\regem-edge\backend",
  [switch]$ComBanco
)

$ErrorActionPreference = "Stop"
$script:Raiz = $Raiz
$script:logDir = Join-Path $Raiz "logs"
New-Item -ItemType Directory -Force $script:logDir | Out-Null
$script:log = Join-Path $script:logDir ("reverter-{0}.log" -f (Get-Date -Format "yyyyMMdd-HHmmss"))
$script:statusFile = Join-Path $script:logDir "update-status.json"
. (Join-Path $PSScriptRoot 'atualizacao-comum.ps1')

function Prog($estagio, $pct, $fase = 'instalando', $erro = $null, $acao = $null) {
  Grava-Status @{ fase = $fase; estagio = $estagio; pct = $pct; versao = $script:alvo; erro = $erro; acaoFinal = $acao }
}

# EDGE-R1-03 (auditoria do edge, 28/11/2026): o pg_restore que terminava com erro (rc diferente de 0) so ia para o log, e a
# reversao terminava "Versao anterior restaurada" se a API antiga respondesse a saude - o banco podia ter ficado pela metade.
# Agora o retorno decide: '' = restaurou; texto = o motivo da falha (vai para o status da tela).
function Restaurar-Banco($pgrestoreExe, $url, $dump) {
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  & $pgrestoreExe --clean --if-exists --no-owner --dbname $url $dump 2>&1 | Out-Null
  $rc = $LASTEXITCODE; $ErrorActionPreference = $ea
  Diga "pg_restore terminou (rc=$rc)."
  if ($rc -ne 0) { return "o pg_restore terminou com erro (rc=$rc)" }
  return ''
}

# EDGE-R2-06 (auditoria do edge, rodada 2, 29/11/2026): os scripts do edge da versao anterior eram copiados SEM entrada no
# diario - a copia que falhava no 2o script deixava o 1o na versao anterior e o resto na atual, o catch so desfazia as
# pastas e a tela dizia "o servidor seguiu na versao atual". Agora os scripts que vao ser sobrepostos sao GUARDADOS e a
# entrada do diario vem ANTES da primeira copia; depois, o conjunto e conferido (cada script igual ao da versao anterior).
# Os scripts em uso (este, as funcoes comuns e a saude) ficam na versao atual.
$script:FicamNaVersaoAtual = @('reverter.ps1', 'atualizacao-comum.ps1', 'saude-local.mjs')
function Sobrepor-ScriptsDoEdge($edgeBak, $edgeAqui, $guardar, $diario) {
  $aSobrepor = @(Get-ChildItem -LiteralPath $edgeBak -File | Where-Object { $_.Name -notin $script:FicamNaVersaoAtual })
  New-Item -ItemType Directory -Force $guardar | Out-Null
  $novos = @()
  foreach ($f in $aSobrepor) {
    $daqui = Join-Path $edgeAqui $f.Name
    if (Test-Path -LiteralPath $daqui) { Copy-Item -LiteralPath $daqui (Join-Path $guardar $f.Name) -Force } else { $novos += $f.Name }
  }
  $diario.Add(@{ item = 'edge'; acao = 'sobreposto'; guardado = $guardar; novos = $novos })
  foreach ($f in $aSobrepor) { Copy-Item -LiteralPath $f.FullName (Join-Path $edgeAqui $f.Name) -Force }
  foreach ($f in $aSobrepor) {
    $h1 = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
    $h2 = (Get-FileHash -LiteralPath (Join-Path $edgeAqui $f.Name) -Algorithm SHA256).Hash
    if ($h1 -ne $h2) { throw "o script do edge $($f.Name) nao ficou igual ao da versao anterior" }
  }
}

# Desfaz o que o rollback ja tinha trocado, do ultimo para o primeiro. Devolve a lista do que NAO conseguiu desfazer.
function Desfazer-Diario($diario, $raiz, $bakDir, $desfeito, $edgeAqui, $envFile) {
  $falhas = @()
  for ($i = $diario.Count - 1; $i -ge 0; $i--) {
    $d = $diario[$i]
    try {
      switch ($d.acao) {
        'restaurado' { Mover (Join-Path $raiz $d.item) (Join-Path $bakDir $d.item) }
        'afastado'   { Mover (Join-Path $desfeito $d.item) (Join-Path $raiz $d.item) }
        'sobreposto' {
          Get-ChildItem -LiteralPath $d.guardado -File -ErrorAction SilentlyContinue | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName (Join-Path $edgeAqui $_.Name) -Force
          }
          # [IO.File]::Delete: nao reclama do arquivo que ja nao existe e aceita o caminho curto do Windows (USURIO~2), que
          # o Remove-Item do PowerShell 5.1 recusa.
          foreach ($n in @($d.novos)) { if ($n) { [System.IO.File]::Delete((Join-Path $edgeAqui $n)) } }
        }
        'gravado'    { Grava-AppVersion $envFile $d.de }
        'marcado'    {
          if ($null -ne $d.antes) { [System.IO.File]::WriteAllText($d.arquivo, $d.antes, $script:Utf8SemBom) }
          else { [System.IO.File]::Delete($d.arquivo) }
        }
      }
    } catch {
      Diga "  (aviso) nao desfiz $($d.item): $($_.Exception.Message)"
      $falhas += [string]$d.item
    }
  }
  return $falhas
}

# EDGE-R2-13: a orientacao final quando o banco NAO foi restaurado. So diz que a copia do banco "ficou guardada" se o arquivo
# existe de fato (antes dizia sempre - tambem quando nao havia copia nenhuma desta versao).
function Orientacao-BancoNaoRestaurado($copiaGuardada) {
  if ($copiaGuardada -and (Test-Path -LiteralPath $copiaGuardada)) {
    return "O programa anterior voltou, mas o banco NAO foi restaurado. A copia do banco ficou guardada no servidor ($copiaGuardada); fale com o suporte antes de usar o sistema."
  }
  return "O programa anterior voltou, mas o banco NAO foi restaurado e NAO ha copia do banco desta versao para voltar. O banco atual foi mantido; fale com o suporte antes de usar o sistema."
}

$trava = Obter-Trava (Join-Path $script:logDir 'atualizacao.lock')
if (-not $trava) { Diga "Uma atualizacao ou reversao ja esta rodando - saindo sem mexer em nada."; exit 1 }

$edgeBase = Split-Path $Raiz -Parent
if (Test-Path (Join-Path $edgeBase 'node\node.exe')) { $env:Path = (Join-Path $edgeBase 'node') + ';' + $env:Path }
if (Test-Path (Join-Path $edgeBase 'pgsql\bin'))     { $env:Path = (Join-Path $edgeBase 'pgsql\bin') + ';' + $env:Path }
$script:nssmExe = if (Test-Path (Join-Path $edgeBase 'nssm\nssm.exe')) { Join-Path $edgeBase 'nssm\nssm.exe' } else { 'nssm' }
$script:nodeExe = if (Test-Path (Join-Path $edgeBase 'node\node.exe')) { Join-Path $edgeBase 'node\node.exe' } else { 'node' }

$envFile = Join-Path $Raiz ".env.local"
$diario = New-Object System.Collections.Generic.List[object]
$desfeito = $null
$script:alvo = $null
# 0 = revertida; 2 = o programa voltou mas o banco nao (ou a saude reprovou) - o "erro" da tela tambem no codigo de saida.
$script:codigoDeSaida = 0

try {
  if (-not (Test-Path $envFile)) { throw ".env.local nao encontrado em $Raiz" }
  $cfg = Ler-Env $envFile
  $versaoAtual = if ($cfg.APP_VERSION) { $cfg.APP_VERSION } else { "0" }
  $cloud = "$($cfg.CLOUD_API)".TrimEnd("/")
  $porta = if ($cfg.PORT) { $cfg.PORT } else { "3001" }

  # Backup mais recente que tem codigo para voltar (os "falhou-*" da atualizacao ficam de fora).
  $bak = Get-ChildItem -LiteralPath $Raiz -Directory -Filter 'backup-*' -ErrorAction SilentlyContinue |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'dist') } |
    Sort-Object Name -Descending | Select-Object -First 1
  if (-not $bak) { throw "Nenhum backup com versao anterior em $Raiz. Nada para reverter." }
  $vArq = Join-Path $bak.FullName 'versao.txt'
  $script:alvo = if (Test-Path $vArq) { ([System.IO.File]::ReadAllText($vArq)).Trim() } else { $null }
  if (-not $script:alvo) {
    # Backup no formato ANTIGO (feito pelo atualizar.ps1 ate a 1.29.x) nao tem versao.txt: a
    # versao esta no log daquela atualizacao ("Versao instalada: X" + o nome desta pasta).
    foreach ($lg in (Get-ChildItem -LiteralPath $script:logDir -Filter 'atualizar-*.log' -ErrorAction SilentlyContinue | Sort-Object Name -Descending)) {
      $txt = [System.IO.File]::ReadAllText($lg.FullName)
      if ($txt.Contains($bak.Name) -and $txt -match 'Versao instalada: (\d+\.\d+\.\d+)') { $script:alvo = $Matches[1]; break }
    }
  }
  Diga ("Revertendo {0} -> {1} a partir de {2}" -f $versaoAtual, $(if ($script:alvo) { $script:alvo } else { '(versao nao registrada)' }), $bak.Name)
  Prog "revertendo" 20

  Parar-Servicos
  $desfeito = Join-Path $Raiz ("revertido-{0}" -f (Get-Date -Format "yyyyMMdd-HHmmss"))
  New-Item -ItemType Directory -Force $desfeito | Out-Null

  foreach ($it in $script:ItensDaVersao) {
    $guardado = Join-Path $bak.FullName $it
    if (-not (Test-Path -LiteralPath $guardado)) { continue }
    $atual = Join-Path $Raiz $it
    if (Test-Path -LiteralPath $atual) {
      Mover $atual (Join-Path $desfeito $it)
      $diario.Add(@{ item = $it; acao = 'afastado' })
    }
    Mover $guardado $atual
    $diario.Add(@{ item = $it; acao = 'restaurado' })
  }

  # Backup no formato antigo (so dist + web.tar): o app volta do tar.
  $webTar = Join-Path $bak.FullName 'web.tar'
  if ((Test-Path $webTar) -and -not (Test-Path -LiteralPath (Join-Path $bak.FullName 'web'))) {
    $webAtual = Join-Path $Raiz 'web'
    if (Test-Path -LiteralPath $webAtual) { Mover $webAtual (Join-Path $desfeito 'web'); $diario.Add(@{ item = 'web'; acao = 'afastado' }) }
    New-Item -ItemType Directory -Force $webAtual | Out-Null
    $tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'; if (-not (Test-Path $tarExe)) { $tarExe = 'tar' }
    & $tarExe -xf $webTar -C $webAtual
    if ($LASTEXITCODE -ne 0) { throw "falha ao extrair o web.tar do backup (rc=$LASTEXITCODE)." }
  }

  # Scripts do edge da versao anterior (sobrepoe; os que so existem na nova ficam, inofensivos). EDGE-R2-06: com volta.
  $edgeBak = Join-Path $bak.FullName 'edge'
  if (Test-Path -LiteralPath $edgeBak) {
    Sobrepor-ScriptsDoEdge $edgeBak (Join-Path $Raiz 'edge') (Join-Path $desfeito 'edge-atual') $diario
  }

  if ($script:alvo) {
    $diario.Add(@{ item = 'APP_VERSION'; acao = 'gravado'; de = $versaoAtual })
    Grava-AppVersion $envFile $script:alvo; Diga "APP_VERSION = $($script:alvo)."
  }
  # A tela avisa se o gestor tentar instalar de novo a versao que ele acabou de reverter.
  $marcaRevertida = Join-Path $script:logDir 'update-revertida.txt'
  $diario.Add(@{ item = 'update-revertida.txt'; acao = 'marcado'; arquivo = $marcaRevertida
    antes = $(if (Test-Path -LiteralPath $marcaRevertida) { [System.IO.File]::ReadAllText($marcaRevertida) } else { $null }) })
  [System.IO.File]::WriteAllText($marcaRevertida, $versaoAtual, $script:Utf8SemBom)

  $falhaDoBanco = ''
  $nomeDoDump = $null
  if ($ComBanco) {
    $pgrestore = Get-Command pg_restore -ErrorAction SilentlyContinue
    $dumpEnc = Join-Path $bak.FullName 'db.dump.enc'
    $dumpTxt = Join-Path $bak.FullName 'db.dump'   # backups antigos (sem cifra)
    $nomeDoDump = if (Test-Path $dumpEnc) { 'db.dump.enc' } elseif (Test-Path $dumpTxt) { 'db.dump' } else { $null }
    if ($pgrestore -and $cfg.EDGE_DATABASE_URL -and $nomeDoDump) {
      $dump = $dumpTxt
      if (Test-Path $dumpEnc) { $dump = Join-Path $env:TEMP ("regem-restore-{0}.dump" -f (Get-Random)); Decifrar-Arquivo $dumpEnc $dump }
      Diga "Restaurando o banco do backup (--clean)..."
      $falhaDoBanco = Restaurar-Banco $pgrestore.Source $cfg.EDGE_DATABASE_URL $dump
      if ($dump -ne $dumpTxt) { Remove-Item -LiteralPath $dump -Force -ErrorAction SilentlyContinue }
    } else {
      # EDGE-R2-13: o motivo certo (antes era um so, "dump ou pg_restore", e a orientacao dizia que a copia ficou guardada).
      $falhaDoBanco = if (-not $nomeDoDump) { 'nao ha copia do banco (dump) desta versao' }
                      elseif (-not $pgrestore) { 'o pg_restore nao esta nesta maquina' }
                      else { 'a conexao do banco nao esta configurada' }
      Diga "(aviso) -ComBanco pedido, mas $falhaDoBanco. Banco mantido."
    }
  } else {
    Diga "Banco mantido (rollback so do codigo). Para voltar o banco: reverter.ps1 -ComBanco"
  }

  Subir-Servicos
  Prog "verificando" 90
  $motivo = if ($script:alvo) { Checar-Saude $porta $script:alvo 150 } else { Checar-Saude $porta '' 150 }
  # O backup foi consumido: o que sobrou dele (dump, scripts) vai junto com a versao afastada.
  Get-ChildItem -LiteralPath $bak.FullName -Force | ForEach-Object { try { Mover $_.FullName (Join-Path $desfeito ('backup-' + $_.Name)) } catch {} }
  Apagar-Pasta $bak.FullName
  Podar $Raiz 'revertido-*' 1
  if ($falhaDoBanco) {
    # O programa voltou, o banco NAO: nunca "restaurada". A copia do banco (quando havia) ficou junto da versao afastada
    # (revertido-*) - a orientacao so diz "guardada" com o arquivo conferido (EDGE-R2-13).
    $copiaGuardada = if ($nomeDoDump) { Join-Path $desfeito ('backup-' + $nomeDoDump) } else { $null }
    $orientacao = Orientacao-BancoNaoRestaurado $copiaGuardada
    Diga "(aviso) programa anterior de volta, mas o BANCO NAO foi restaurado: $falhaDoBanco. $orientacao"
    Prog "erro" 100 'erro' "banco nao restaurado: $falhaDoBanco" $orientacao
    $script:codigoDeSaida = 2
  } elseif ($motivo) {
    Diga "(aviso) versao anterior de volta, mas a saude reprovou: $motivo"
    Prog "erro" 100 'erro' $motivo "A versao anterior foi restaurada, mas o servidor nao respondeu como esperado. Reinicie o computador; se persistir, fale com o suporte."
    $script:codigoDeSaida = 2
  } else {
    Diga "OK! Versao anterior restaurada e servicos no ar."
    Prog "ok" 100 'ok' $null "Versao anterior restaurada. Recarregue a pagina."
  }
  # A distribuicao precisa saber (pausar o release se varias lojas reverterem).
  if ($cloud) { Enviar-Telemetria $cloud 'update_revertido' "Revertido de $versaoAtual para $($script:alvo)" @{ versaoNova = $versaoAtual; versaoAtual = $script:alvo; tenantId = $cfg.EDGE_TENANT_ID } }
}
catch {
  $erro = $_.Exception.Message
  Diga "ERRO no rollback: $erro"
  $naoDesfeitos = @()
  if ($diario.Count) {
    Diga "Desfazendo o que o rollback ja tinha trocado..."
    Parar-Servicos
    $naoDesfeitos = @(Desfazer-Diario $diario $Raiz $bak.FullName $desfeito (Join-Path $Raiz 'edge') $envFile)
  }
  Subir-Servicos
  if ($naoDesfeitos.Count) {
    # EDGE-R2-06: o conjunto NAO voltou inteiro - nunca dizer que "seguiu na versao atual".
    Prog "erro" 100 'erro' $erro ("O rollback nao foi concluido e NAO consegui desfazer tudo ({0}): o servidor pode estar com partes de duas versoes. Fale com o suporte antes de usar o sistema." -f ($naoDesfeitos -join ', '))
  } else {
    Prog "erro" 100 'erro' $erro "O rollback nao foi concluido e o servidor seguiu na versao atual. Fale com o suporte."
  }
  throw
}
finally {
  if ($trava) { $trava.Close() }
}
exit $script:codigoDeSaida
