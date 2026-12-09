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
# EDGE-R6-01 (auditoria do edge, rodada 6, 02/12/2026): o pg_restore rodava com --clean --if-exists SEM transacao unica - com
# uma falha no meio (a tabela nova da versao atual que depende de uma tabela da copia; uma secao de dados truncada), o que ja
# tinha rodado FICAVA: a primeira tabela voltava para a venda antiga, a segunda ficava com a linha atual, e os servicos subiam
# assim. Agora a restauracao e UMA transacao com falha imediata (--single-transaction --exit-on-error): ou a copia inteira
# entra, ou nada muda e o banco fica como estava (o motivo diz isso). O tamanho real, medido em 02/12/2026: um banco de loja
# com todas as migrations (788 relacoes, 2.066 entradas na copia) pediu 9.250 travas numa transacao so - o Postgres da loja tem
# max_locks_per_transaction = 256 (ERR-132), 25.600 vagas nominais (36%); com o padrao 64 (6.400) nao caberia. Se um dia
# passar, a transacao inteira e desfeita e o motivo diz o limite (max_locks_per_transaction) - nunca o banco pela metade.
function Restaurar-Banco($pgrestoreExe, $url, $dump) {
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $saida = @(& $pgrestoreExe --clean --if-exists --no-owner --single-transaction --exit-on-error --dbname $url $dump 2>&1 | ForEach-Object { "$_" })
  $rc = $LASTEXITCODE; $ErrorActionPreference = $ea
  Diga "pg_restore terminou (rc=$rc)."
  if ($rc -ne 0) {
    # A primeira linha de erro vai para o log (o pg_restore nao imprime a senha da conexao).
    $linha = @($saida | Where-Object { $_ -match 'error|erro' } | Select-Object -First 1)
    if ($linha.Count) { $t = [string]$linha[0]; Diga ("  pg_restore: {0}" -f $t.Substring(0, [Math]::Min(300, $t.Length))) }
    $limite = if (($saida -join "`n") -match 'max_locks_per_transaction') { ' - o banco passa do limite de travas de uma transacao unica (max_locks_per_transaction)' } else { '' }
    return ("o pg_restore terminou com erro (rc={0}){1}; a restauracao roda numa transacao unica: nada foi aplicado e o banco ficou como estava" -f $rc, $limite)
  }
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
  # EDGE-R1-87: nenhum arquivo e movido com um servico que o Windows nao parou - o conjunto fica como esta e conta como nao
  # desfeito (os servicos ficam PARADOS).
  $naoPararam = @($script:ServicosQueNaoPararam | Where-Object { $_ })
  if ($naoPararam.Count) {
    Diga ("  (aviso) o desfazer nao mexeu em nada: o Windows nao parou {0}." -f ($naoPararam -join ', '))
    return @($naoPararam | ForEach-Object { "servico $_ nao parou" })
  }
  for ($i = $diario.Count - 1; $i -ge 0; $i--) {
    $d = $diario[$i]
    try {
      switch ($d.acao) {
        'restaurado' { Mover (Join-Path $raiz $d.item) (Join-Path $bakDir $d.item) }
        'afastado'   { Mover (Join-Path $desfeito $d.item) (Join-Path $raiz $d.item) }
        # EDGE-R3-04: a web que veio do web.tar sai do lugar (a atual volta pela entrada 'afastado', logo depois).
        'extraido'   {
          $w = Join-Path $raiz $d.item
          if (Test-Path -LiteralPath $w) { Mover $w $d.extraido }
        }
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

# -ComBanco: restaura o banco pela copia guardada no backup. Devolve @{ nome = o arquivo da copia ($null = nao ha);
# falha = '' (restaurou) ou o motivo; tentou = se o pg_restore rodou }. EDGE-R2-13: o motivo diz QUAL faltou - a copia, o
# pg_restore ou a conexao (antes era um so, "dump ou pg_restore").
function Restaurar-BancoDoBackup($bakDir, $pgrestoreExe, $url) {
  $dumpEnc = Join-Path $bakDir 'db.dump.enc'
  $dumpTxt = Join-Path $bakDir 'db.dump'   # backups antigos (sem cifra)
  $nomeDoDump = if (Test-Path -LiteralPath $dumpEnc) { 'db.dump.enc' } elseif (Test-Path -LiteralPath $dumpTxt) { 'db.dump' } else { $null }
  $pgrestore = $pgrestoreExe
  $falhaDoBanco = if (-not $nomeDoDump) { 'nao ha copia do banco (dump) desta versao' }
                  elseif (-not $pgrestore) { 'o pg_restore nao esta nesta maquina' }
                  elseif (-not $url) { 'a conexao do banco nao esta configurada' }
                  else { '' }
  if ($falhaDoBanco) { return @{ nome = $nomeDoDump; falha = $falhaDoBanco; tentou = $false } }
  $dump = $dumpTxt
  if ($nomeDoDump -eq 'db.dump.enc') { $dump = Join-Path $env:TEMP ("regem-restore-{0}.dump" -f (Get-Random)); Decifrar-Arquivo $dumpEnc $dump }
  Diga "Restaurando o banco do backup (--clean)..."
  try { $falhaDoBanco = Restaurar-Banco $pgrestore $url $dump }
  finally {
    # A copia DECIFRADA nao fica na pasta temporaria. [IO.File]::Delete: o Remove-Item do PowerShell 5.1 recusa o caminho
    # curto do Windows (USURIO~2) com erro que encerra, mesmo com SilentlyContinue.
    if ($dump -ne $dumpTxt) {
      try { [System.IO.File]::Delete($dump) } catch { Diga "(aviso) nao apaguei a copia decifrada $($dump): $($_.Exception.Message)" }
    }
  }
  return @{ nome = $nomeDoDump; falha = $falhaDoBanco; tentou = $true }
}

# O backup foi consumido: o que sobrou dele (a copia do banco, scripts) vai junto com a versao afastada (revertido-*), e a
# pasta do backup so e apagada VAZIA. Devolve onde a copia do banco ficou ($null = nao ha copia).
# DP-5 (conferencia da rodada 2 do edge, 30/11/2026): a falha ao mover era engolida (`catch {}`) e a pasta do backup era
# apagada logo depois - com o antivirus segurando o db.dump.enc, a copia ia embora junto e a orientacao dizia "NAO ha copia
# do banco desta versao", quando quem a tinha apagado era o proprio script. Agora o que nao se moveu fica na pasta do backup,
# que fica, e o caminho devolvido aponta para onde a copia esta de fato.
# EDGE-R3-03 (auditoria do edge, rodada 3): com um arquivo de MESMO NOME ja no destino, a copia do banco nao se movia (ficava,
# certo, na pasta do backup), mas o caminho devolvido era o do destino - a orientacao mandava o suporte ao arquivo ERRADO. E a
# copia ia por renomear, sem conferencia. Agora o destino e EXCLUSIVO (nunca um que ja existe), a copia do banco vai por copiar
# -> conferir o SHA-256 -> so entao apagar a origem, e o caminho devolvido e o de onde ELA esta de fato.
function Destino-Exclusivo($p) {
  if (-not (Test-Path -LiteralPath $p)) { return $p }
  for ($n = 1; $n -lt 1000; $n++) { $c = "$p.$n"; if (-not (Test-Path -LiteralPath $c)) { return $c } }
  throw "sem destino livre para $p"
}
function Mover-Conferido($de, $para) {
  $h1 = (Get-FileHash -LiteralPath $de -Algorithm SHA256).Hash
  [System.IO.File]::Copy($de, $para, $false)   # sem sobrescrever: o destino e exclusivo
  $h2 = (Get-FileHash -LiteralPath $para -Algorithm SHA256).Hash
  if ($h1 -ne $h2) {
    try { [System.IO.File]::Delete($para) } catch {}
    throw "a copia nao conferiu (SHA-256 diferente) - a original ficou onde estava"
  }
  for ($i = 1; $i -le 5; $i++) {
    try { [System.IO.File]::Delete($de); return } catch {
      if ($i -eq 5) { throw "copiada e conferida em $para, mas a original nao saiu de '$de': $($_.Exception.Message)" }
      Start-Sleep -Seconds 2
    }
  }
}

function Guardar-SobrasDoBackup($bakDir, $desfeito, $nomeDoDump) {
  $naoMovidos = @()
  $copiaMovida = $null
  foreach ($it in @(Get-ChildItem -LiteralPath $bakDir -Force -ErrorAction SilentlyContinue)) {
    try {
      $destino = Destino-Exclusivo (Join-Path $desfeito ('backup-' + $it.Name))
      if ($nomeDoDump -and $it.Name -eq $nomeDoDump -and -not $it.PSIsContainer) {
        Mover-Conferido $it.FullName $destino
        $copiaMovida = $destino
      } else {
        Mover $it.FullName $destino
      }
    }
    catch { $naoMovidos += $it.Name; Diga "(aviso) nao consegui mover $($it.Name) do backup: $($_.Exception.Message)" }
  }
  if ($naoMovidos.Count) { Diga "(aviso) a pasta do backup FICOU, com o que nao se moveu ($($naoMovidos -join ', ')): $bakDir" }
  else { Apagar-Pasta $bakDir }
  if (-not $nomeDoDump) { return $null }
  # Onde a copia do banco esta DE FATO: a que esta conferida no destino, ou a que ficou na pasta do backup.
  foreach ($c in @($copiaMovida, (Join-Path $bakDir $nomeDoDump))) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }
  return $null
}

# EDGE-R3-04 (auditoria do edge, rodada 3): o backup no formato ANTIGO (web.tar) era extraido DIRETO na pasta web, depois de
# afastar a atual: o tar interrompido deixava o app pela metade (web\index.html sumia) e o desfazer nao conseguia devolver a
# web atual (a pasta ja existia); o tar valido seguido de um erro depois deixava o site na versao anterior com o resto
# voltando para a atual - e os servicos subiam assim. Agora o tar e extraido numa pasta a parte, o conjunto e conferido (cada
# arquivo que o tar lista existe), e so entao a troca acontece - com entrada no diario para o desfazer devolver a web atual.
function Restaurar-WebDoTar($webTar, $raiz, $desfeito, $diario, $tarExe) {
  $extraido = Destino-Exclusivo (Join-Path $desfeito 'web-do-backup')
  New-Item -ItemType Directory -Force $extraido | Out-Null
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  & $tarExe -xf $webTar -C $extraido 2>&1 | Out-Null
  $rc = $LASTEXITCODE
  $lista = @(& $tarExe -tf $webTar 2>$null)
  $rcLista = $LASTEXITCODE
  $ErrorActionPreference = $ea
  if ($rc -ne 0 -or $rcLista -ne 0) {
    Apagar-Pasta $extraido
    throw "falha ao extrair o web.tar do backup (rc=$rc) - o app atual ficou como estava."
  }
  $arquivos = @($lista | Where-Object { $_ -and -not "$_".EndsWith('/') })
  $faltam = @($arquivos | Where-Object { -not (Test-Path -LiteralPath (Join-Path $extraido ("$_" -replace '/', '\'))) })
  if (-not $arquivos.Count -or $faltam.Count) {
    Apagar-Pasta $extraido
    throw ("o web.tar do backup nao extraiu inteiro ({0} de {1} arquivo(s) faltando) - o app atual ficou como estava." -f $faltam.Count, $arquivos.Count)
  }
  $webAtual = Join-Path $raiz 'web'
  if (Test-Path -LiteralPath $webAtual) { Mover $webAtual (Join-Path $desfeito 'web'); $diario.Add(@{ item = 'web'; acao = 'afastado' }) }
  $diario.Add(@{ item = 'web'; acao = 'extraido'; extraido = $extraido })
  Mover $extraido $webAtual
}

# EDGE-R1-119 (auditoria do edge, PDF 345cb252): as partes guardadas no backup conferidas ANTES de parar qualquer servico.
# Com o inventario que o atualizar.ps1 grava (inventario.json): cada parte presente e integra (os nomes do primeiro nivel de
# cada pasta, o SHA-256 de cada arquivo, o build da web). Copia de um atualizar.ps1 anterior ao inventario: o minimo que toda
# versao guarda - o codigo (dist) e, se este servidor tem a interface (web), a web guardada (a pasta, ou o web.tar das copias
# muito antigas). Devolve o que falta (lista vazia = inteiro); o inventario lido fica em $script:InventarioDoBackup.
# EDGE-R2-23 (auditoria do edge, PDF cdf7a7e3): a web guardada tambem com os arquivos de que a pagina de entrada (/entrar)
# precisa - pelo manifesto do inventario (caminho + SHA-256); na copia sem inventario, a presenca do que a propria web referencia.
function Conferir-PartesDoBackup($bakDir, $temWeb) {
  $script:InventarioDoBackup = $null
  $arq = Join-Path $bakDir 'inventario.json'
  if (Test-Path -LiteralPath $arq) {
    $inv = $null
    try { $inv = [System.IO.File]::ReadAllText($arq) | ConvertFrom-Json } catch { }
    if (-not $inv -or -not @($inv.partes).Count) { return @('o inventario das partes guardadas (inventario.json) esta vazio ou ilegivel') }
    $script:InventarioDoBackup = $inv
    return @(Conferir-Partes $bakDir $inv)
  }
  $faltas = @()
  if (-not (Test-Path -LiteralPath (Join-Path $bakDir 'dist') -PathType Container)) { $faltas += 'falta a pasta dist' }
  if ($temWeb -and -not (Test-Path -LiteralPath (Join-Path $bakDir 'web') -PathType Container) -and
      -not (Test-Path -LiteralPath (Join-Path $bakDir 'web.tar') -PathType Leaf)) { $faltas += 'falta a pasta web' }
  $webBak = Join-Path $bakDir 'web'
  if (Test-Path -LiteralPath $webBak -PathType Container) { $faltas += @(Conferir-EntradaDaWeb $webBak @()) }
  return $faltas
}

# A versao "X.Y.Z" como texto comparavel (cada parte com 6 digitos); $null se nao e uma versao.
function Chave-DaVersao($v) {
  if ("$v".Trim() -notmatch '^(\d+)\.(\d+)\.(\d+)$') { return $null }
  return ('{0:D6}.{1:D6}.{2:D6}' -f [int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
}

# EDGE-R4-02 (auditoria do edge, rodada 4): o backup era escolhido pelo NOME da pasta (a data do relogio). Com o relogio
# recuado entre duas atualizacoes - a v1 guardada as 02h, a v2 a 01h -, "voltar uma versao" a partir da v3 carregava a v1
# (dist, site e APP_VERSION 1.0.0) e terminava "ok". Agora a escolha segue a ASSOCIACAO que o atualizar.ps1 grava no backup
# (instalacao.json: de, para e um numero de ordem que nao depende do relogio): vale o backup produzido pela instalacao da
# versao ATIVA (para = APP_VERSION; o maior numero de ordem, se a mesma versao foi instalada de novo). Backup com a associacao
# de OUTRA instalacao nunca vale (o .exe que trocou a versao nao deixa backup: nada a voltar).
# Copias LEGADAS (de um atualizar.ps1 anterior a esta regra, sem a associacao): a maior versao guardada (versao.txt) ABAIXO
# da ativa - a ordem das versoes, nunca a do relogio. Sem versao.txt (ate a 1.29.x) nao ha outra informacao: o nome, como antes.
# Devolve a pasta (DirectoryInfo) ou $null; $script:ComoEscolheu diz por qual regra, $script:SemBackupMotivo o porque de nao ter.
function Escolher-BackupDaReversao($raiz, $versaoAtual) {
  $script:ComoEscolheu = $null
  $script:SemBackupMotivo = $null
  $associados = @(); $legados = @(); $outros = 0
  foreach ($b in @(Get-ChildItem -LiteralPath $raiz -Directory -Filter 'backup-*' -ErrorAction SilentlyContinue |
      Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'dist') })) {
    $arq = Join-Path $b.FullName 'instalacao.json'
    if (Test-Path -LiteralPath $arq) {
      $o = $null
      try { $o = [System.IO.File]::ReadAllText($arq) | ConvertFrom-Json } catch { }
      $seq = [int64]0
      if ($o -and [int64]::TryParse("$($o.seq)", [ref]$seq) -and "$($o.para)".Trim() -eq "$versaoAtual".Trim()) {
        $associados += , @{ pasta = $b; seq = $seq }
      } else { $outros++ }
      continue
    }
    $legados += $b
  }
  if ($associados.Count) {
    $script:ComoEscolheu = "o backup que a instalacao da versao $versaoAtual produziu"
    return ($associados | Sort-Object -Property @{ Expression = { $_.seq } } -Descending | Select-Object -First 1).pasta
  }
  $chaveAtual = Chave-DaVersao $versaoAtual
  $comVersao = @(); $semVersao = @()
  foreach ($b in $legados) {
    $v = $null
    try { $v = ([System.IO.File]::ReadAllText((Join-Path $b.FullName 'versao.txt'))).Trim() } catch { }
    $k = Chave-DaVersao $v
    if ($k) {
      if (-not $chaveAtual -or [string]::CompareOrdinal($k, $chaveAtual) -lt 0) { $comVersao += , @{ pasta = $b; k = $k } }
    } else { $semVersao += $b }
  }
  if ($comVersao.Count) {
    $script:ComoEscolheu = 'copia legada: a maior versao guardada abaixo da ativa'
    return ($comVersao | Sort-Object -Property @{ Expression = { $_.k } } -Descending | Select-Object -First 1).pasta
  }
  if ($semVersao.Count) {
    $script:ComoEscolheu = 'copia legada sem versao.txt: pelo nome da pasta'
    return ($semVersao | Sort-Object Name -Descending | Select-Object -First 1)
  }
  $script:SemBackupMotivo = if ($outros -or $legados.Count) {
    "Nenhum backup da versao ativa ($versaoAtual) em $raiz - os guardados sao de outras instalacoes. Nada para reverter."
  } else { "Nenhum backup com versao anterior em $raiz. Nada para reverter." }
  return $null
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

  # O backup da versao ATIVA, pela associacao gravada na atualizacao - nunca pela data do nome (EDGE-R4-02). Os "falhou-*" da
  # atualizacao ficam de fora.
  $bak = Escolher-BackupDaReversao $Raiz $versaoAtual
  if (-not $bak) { throw $script:SemBackupMotivo }
  Diga "Backup escolhido: $($bak.Name) ($($script:ComoEscolheu))."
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
  # EDGE-R5-08 (auditoria do edge, rodada 5, 01/12/2026): o backup legado sem versao.txt e sem o log que o identificasse
  # voltava os arquivos da v2, CONSERVAVA o APP_VERSION da v3 e terminava "ok" com a versao nula (a saude aceitava qualquer
  # versao). Sem identificar a versao do conjunto por uma fonte confiavel, a reversao para AQUI - antes de parar os servicos
  # e de trocar qualquer coisa: o codigo e o APP_VERSION so mudam juntos.
  if (-not (Chave-DaVersao $script:alvo)) {
    $script:alvo = $null
    throw ("nao deu para identificar a versao guardada no backup $($bak.Name) (sem versao.txt e sem o log da atualizacao que o gravou) - a reversao foi interrompida ANTES de trocar qualquer arquivo; o servidor segue na versao $versaoAtual. Fale com o suporte.")
  }
  # EDGE-R1-119: as partes guardadas no backup, conferidas ANTES de parar os servicos - a que falta (a web perdida) para aqui.
  $tinhaWeb = Test-Path -LiteralPath (Join-Path $Raiz 'web')
  $faltasDoBackup = @(Conferir-PartesDoBackup $bak.FullName $tinhaWeb)
  if ($faltasDoBackup.Count) {
    throw ("o backup {0} esta incompleto ({1}) - a reversao foi interrompida ANTES de parar os servicos e de trocar qualquer arquivo; o servidor segue na versao {2}. Fale com o suporte." -f $bak.Name, ($faltasDoBackup -join '; '), $versaoAtual)
  }
  Diga ("Revertendo {0} -> {1} a partir de {2}" -f $versaoAtual, $(if ($script:alvo) { $script:alvo } else { '(versao nao registrada)' }), $bak.Name)
  Prog "revertendo" 20

  Parar-Servicos
  # Nome exclusivo: com o relogio recuado, a data pode repetir a de uma reversao anterior (EDGE-R3-03, rodada 4).
  $desfeito = Destino-Exclusivo (Join-Path $Raiz ("revertido-{0}" -f (Get-Date -Format "yyyyMMdd-HHmmss")))
  New-Item -ItemType Directory -Force $desfeito | Out-Null
  # EDGE-R1-87 (auditoria do edge, PDF 345cb252): so troca com a parada CONFIRMADA de todos - nada e movido com um servico no
  # processo da versao atual; os que esta reversao parou voltam a rodar (a compensacao do catch).
  # EDGE-R1-87, reteste (PDF cdf7a7e3): o servico que nao deu para consultar (Get-Service nulo) tambem esta na lista - a frase diz
  # o motivo de cada um.
  # EDGE-R1-123, reaberto (PDF 6062b7b7): sem o estado inicial de um servico (o Windows sem resposta tambem na 2a consulta),
  # nenhum servico foi parado - a frase diz isso, e a compensacao do catch nao religa nada.
  if (@($script:ServicosQueNaoPararam).Count) {
    Apagar-Pasta $desfeito
    $quando = if (@($script:ServicosSemEstadoInicial).Count) { 'ANTES de parar os servicos e de trocar qualquer arquivo' } else { 'ANTES de trocar qualquer arquivo' }
    throw ("{0} - a reversao foi interrompida {1}; o servidor segue na versao {2}." -f (Frase-DaParadaNaoConfirmada), $quando, $versaoAtual)
  }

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

  # Backup no formato antigo (so dist + web.tar): o app volta do tar - extraido a parte e conferido antes da troca (EDGE-R3-04).
  $webTar = Join-Path $bak.FullName 'web.tar'
  if ((Test-Path $webTar) -and -not (Test-Path -LiteralPath (Join-Path $bak.FullName 'web'))) {
    $tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'; if (-not (Test-Path $tarExe)) { $tarExe = 'tar' }
    Restaurar-WebDoTar $webTar $Raiz $desfeito $diario $tarExe
  }

  # EDGE-R1-119: so aprova com o CONJUNTO no lugar - a interface tambem. Com o inventario, cada parte agora na raiz (e o build
  # da web) e a guardada; sem ele, a web que este servidor tinha tem de ter vindo do backup.
  # EDGE-R2-23 (PDF cdf7a7e3): e a web que voltou com os arquivos da pagina de entrada - o manifesto (no Conferir-Partes); sem
  # inventario (tambem a extraida do web.tar), o que a propria web referencia. Faltou: a troca e desfeita (o catch).
  $foraDoLugar = @()
  $webVoltou = [bool]@($diario | Where-Object { $_.item -eq 'web' -and ($_.acao -eq 'restaurado' -or $_.acao -eq 'extraido') }).Count
  if ($script:InventarioDoBackup) { $foraDoLugar = @(Conferir-Partes $Raiz $script:InventarioDoBackup) }
  elseif ($tinhaWeb -and -not $webVoltou) {
    $foraDoLugar = @('a web nao voltou do backup')
  }
  elseif ($webVoltou) { $foraDoLugar = @(Conferir-EntradaDaWeb (Join-Path $Raiz 'web') @()) }
  if ($foraDoLugar.Count) { throw ("o conjunto da versao {0} nao ficou inteiro no lugar ({1})" -f $script:alvo, ($foraDoLugar -join '; ')) }

  # Scripts do edge da versao anterior (sobrepoe; os que so existem na nova ficam, inofensivos). EDGE-R2-06: com volta.
  $edgeBak = Join-Path $bak.FullName 'edge'
  if (Test-Path -LiteralPath $edgeBak) {
    Sobrepor-ScriptsDoEdge $edgeBak (Join-Path $Raiz 'edge') (Join-Path $desfeito 'edge-atual') $diario
  }

  # A versao foi identificada antes da troca (EDGE-R5-08): o APP_VERSION acompanha o codigo SEMPRE.
  $diario.Add(@{ item = 'APP_VERSION'; acao = 'gravado'; de = $versaoAtual })
  Grava-AppVersion $envFile $script:alvo; Diga "APP_VERSION = $($script:alvo)."
  # A tela avisa se o gestor tentar instalar de novo a versao que ele acabou de reverter.
  $marcaRevertida = Join-Path $script:logDir 'update-revertida.txt'
  $diario.Add(@{ item = 'update-revertida.txt'; acao = 'marcado'; arquivo = $marcaRevertida
    antes = $(if (Test-Path -LiteralPath $marcaRevertida) { [System.IO.File]::ReadAllText($marcaRevertida) } else { $null }) })
  [System.IO.File]::WriteAllText($marcaRevertida, $versaoAtual, $script:Utf8SemBom)

  $falhaDoBanco = ''
  $nomeDoDump = $null
  if ($ComBanco) {
    $pgrestore = Get-Command pg_restore -ErrorAction SilentlyContinue
    $banco = Restaurar-BancoDoBackup $bak.FullName $(if ($pgrestore) { $pgrestore.Source } else { $null }) $cfg.EDGE_DATABASE_URL
    $nomeDoDump = $banco.nome
    $falhaDoBanco = $banco.falha
    if ($falhaDoBanco -and -not $banco.tentou) { Diga "(aviso) -ComBanco pedido, mas $falhaDoBanco. Banco mantido." }
  } else {
    Diga "Banco mantido (rollback so do codigo). Para voltar o banco: reverter.ps1 -ComBanco"
  }

  # EDGE-R6-01: os servicos so sobem DEPOIS do resultado da restauracao - a copia inteira dentro, ou nada aplicado (transacao
  # unica): nunca com o banco pela metade.
  Subir-Servicos
  Prog "verificando" 90
  # A saude confere a versao identificada (nunca '' - qualquer versao passava; EDGE-R5-08).
  $motivo = Checar-Saude $porta $script:alvo 150
  # O backup foi consumido: o que sobrou dele (dump, scripts) vai junto com a versao afastada (DP-5: so apaga a pasta vazia).
  $copiaGuardada = Guardar-SobrasDoBackup $bak.FullName $desfeito $nomeDoDump
  # EDGE-R3-03 (rodada 4): a pasta DESTA reversao (onde a copia do banco acabou de ser guardada) nunca e podada - com o
  # relogio recuado, uma reversao anterior tinha nome "mais novo" e a poda levava a unica copia do banco.
  Podar $Raiz 'revertido-*' 1 $desfeito
  # E o caminho e conferido DE NOVO antes de informar: a orientacao so diz "guardada" com o arquivo la.
  if ($copiaGuardada -and -not (Test-Path -LiteralPath $copiaGuardada)) {
    Diga "(aviso) a copia do banco nao esta mais em $copiaGuardada."
    $copiaGuardada = $null
  }
  if ($falhaDoBanco) {
    # O programa voltou, o banco NAO: nunca "restaurada". A copia do banco (quando havia) ficou junto da versao afastada
    # (revertido-*) ou, se nao se moveu, na pasta do backup - a orientacao so diz "guardada" com o arquivo conferido (EDGE-R2-13).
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
  if ($naoDesfeitos.Count) {
    # EDGE-R2-06: o conjunto NAO voltou inteiro - nunca dizer que "seguiu na versao atual".
    # EDGE-R3-04 (rodada 3): e os servicos NAO sobem com partes de duas versoes (antes subiam assim mesmo: o app de uma versao
    # com a API de outra). Ficam parados, e a tela diz isso.
    Diga "(aviso) os servicos ficam PARADOS: o conjunto nao voltou inteiro ($($naoDesfeitos -join ', '))."
    Prog "erro" 100 'erro' $erro ("O rollback nao foi concluido e NAO consegui desfazer tudo ({0}): o servidor ficou com partes de duas versoes e os servicos foram deixados PARADOS para nao rodar assim. Fale com o suporte antes de usar o sistema." -f ($naoDesfeitos -join ', '))
  } else {
    Subir-Servicos -SoOsParados
    # EDGE-R1-123 (auditoria do edge, PDF 345cb252): a compensacao religava os QUATRO - a reversao recusada antes da troca
    # ("Nada para reverter") ligava o sincronizador que estava parado. Agora religa so o que esta reversao parou (nada, se
    # ela nao chegou a parar), e o que ja estava parado fica parado.
    Prog "erro" 100 'erro' $erro "O rollback nao foi concluido e o servidor seguiu na versao atual. Fale com o suporte."
  }
  throw
}
finally {
  if ($trava) { $trava.Close() }
}
exit $script:codigoDeSaida
