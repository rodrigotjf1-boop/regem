# Regem Edge - BACKUP agendado do banco local, cifrado em repouso (DPAPI LocalMachine).
# Rodado pela tarefa diaria RegemEdgeBackup (registrada pelo instalador, pela atualizacao
# e pelo corrigir-tasks.ps1).
#   pg_dump --format=custom  ->  pg_restore le a copia inteira (--exit-on-error --file NUL)  ->  cifra com DPAPI (so decifra NESTA maquina)  ->  backups\
# Retencao configuravel (padrao 14 dias).
#
# OBS de DR: este backup e para recuperacao LOCAL (corrupcao/rollback na mesma maquina).
# Para "servidor queimou" (maquina nova), a restauracao vem da NUVEM (sync/restore), pois
# o blob DPAPI nao decifra em outra maquina - ver docs/roadmap-seguranca-migracao.md ?5.
#
# SEMPRE deixa rastro (ERR-063/064/065): grava logs\backup.log e o resultado em
# backups\ultimo-backup.json. O daemon de sync le esse arquivo e manda a idade/resultado
# no sinal de saude - e por isso que a nuvem passa a saber que a loja parou de fazer backup.
#
# EDGE-R1-122 (auditoria do Edge, PDF 345cb252): o marcador ocupado (aberto por outro programa sem permitir substituicao)
# deixava a falha so no log e a saude repetia o sucesso anterior. Agora a troca e repetida ($TentativasDaTroca x
# $EsperaDaTrocaMs) e, se ainda assim nao entra, o resultado fica em backups\ultimo-backup.pendente.json - a saude le dali (a
# data e o resultado da tentativa, a parte da ultima copia confirmada) ate a troca.
# EDGE-R1-86: a soma SHA-256 da copia cifrada e gravada AO LADO dela (db-....dump.enc.integridade.json) e conferida no disco na
# gravacao; o daemon a confere de novo periodicamente (marcador-backup.mjs) - um bit trocado depois deixa de ser "copia
# confirmada".
# EDGE-R1-85: o pg_dump que saia 0 com um arquivo incompleto (18 bytes) virava copia cifrada "ok" - nada conferia o conteudo.
# Agora o pg_restore do MESMO lugar do pg_dump (o embutido) le a copia INTEIRA (R4, PDF 5de9a416: o indice so nao basta) ANTES da
# cifra e da retencao: recusa = falha
# do backup (a copia nao e gravada e as antigas ficam); sem o pg_restore, a copia fica, mas NAO VERIFICADA - nunca conta como
# copia confirmada (como no atualizar.ps1).
# EDGE-R2-22 (auditoria do Edge R2, PDF cdf7a7e3): sem o pg_restore, o dump de hoje (truncado) ficava NAO VERIFICADO e a
# retencao apagava a ultima copia CONFERIDA (de 16 dias, -Reter 14) - a pasta ficava sem nenhuma copia que restaura. Agora,
# enquanto a copia de hoje nao for conferida, a copia confirmada mais nova da pasta (a regra da leitura, marcador-backup.mjs)
# FICA, mesmo passada a retencao; so uma substituta conferida a libera. E com o pg_restore de volta, a execucao seguinte confere
# as copias que ficaram NAO VERIFICADAS e atualiza o registro ao lado (conferida -> 'verificada'; recusada -> 'recusada').
# EDGE-R2-22 (reteste, PDF 6062b7b7): com o registro ao lado da UNICA copia conferida aberto por outro programa sem compartilhamento,
# a busca pulava a copia (como se nao fosse confirmada) e a retencao a apagava. Agora "nao deu para ler" (o registro ou a copia) e
# leitura INCONCLUSIVA, diferente de lido e invalido: a poda e suspensa nesta execucao, com o aviso no log.
# EDGE-R3-10 (PDF 6062b7b7): a copia vencida aberta por outro programa nao saia (o Remove-Item falhava calado) e o registro dela saia
# - a saude passava a mostra-la como a ultima copia ("de antes da soma"), mesmo recusada pelo pg_restore. Agora o registro so sai
# com a exclusao da copia confirmada (Apagar-Copia), na retencao e na falha da gravacao; a que ficou e tentada de novo amanha.
# EDGE-R5-15 (auditoria do Edge R5, PDF cb7ad9c3): a conferencia das copias NAO VERIFICADAS so rodava no sucesso - com a diaria
# falhando (outro dump cortado, o pg_dump com erro), elas ficavam nao verificadas e a saude mostrava a falha e nenhuma copia, com uma
# copia legivel na pasta. Agora roda tambem na falha, depois de gravar o erro desta tentativa (que fica valendo); e no caminho da
# falha nenhuma copia sai por idade.
# Pendencia do R5: o registro 'verificada' que uma versao anterior gravou conferindo so o INDICE (--list) nao confirma mais a copia:
# 'verificada' so vale com leitura = 'integral'. A copia com a marca antiga e lida inteira pela reconferencia; ate la a poda fica
# suspensa (nao se sabe se ela e a boa ou a cortada).
# EDGE-R5-15, reteste (auditoria do Edge R6, PDF 4019f579): com a falha ANTES da escolha das ferramentas (o .env.local que nao deu
# para ler), o tratamento da falha so procurava o pg_restore EMBUTIDO - na instalacao com o PostgreSQL do sistema (o pg_dump e o
# pg_restore no PATH) as copias pendentes seguiam sem classificacao e a saude mostrava a falha e nenhuma copia. Agora a falha usa a
# MESMA busca do caminho principal (Escolher-PgDump: o embutido, senao o do sistema; o pg_restore ao lado dele).
# EDGE-R6-05 (PDF 4019f579): a reserva de espaco do TEMP so era medida no caminho principal - com a falha antes da medicao, a
# conferencia decifrava as copias sem medir. Agora o espaco e medido antes de TODA decifragem (Falta-EspacoParaDecifrar: a reserva
# -MinimoLivreMb mais o tamanho da copia; sem conseguir medir, tambem adia), em qualquer caminho.
# EDGE-R7-01 (PDF f37aa0c3): o espaco livre era arredondado para MB inteiro e a conta comparava MB com MB - ate meio MB abaixo da
# reserva passava. Agora a medida e as comparacoes sao em bytes (inteiro de 64 bits), no caminho principal e antes de cada decifragem.
param(
  [string]$Raiz = "C:\regem-edge\backend",
  [int]$Reter = 14,
  [int]$MinimoLivreMb = 1024,
  [int]$TentativasDaTroca = 20,
  [int]$EsperaDaTrocaMs = 500
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Security

$base   = Split-Path $Raiz -Parent
$bakDir = Join-Path $base "backups"
$logDir = Join-Path $Raiz "logs"
New-Item -ItemType Directory -Force $bakDir | Out-Null
New-Item -ItemType Directory -Force $logDir | Out-Null
$logFile = Join-Path $logDir 'backup.log'
$marcador = Join-Path $bakDir 'ultimo-backup.json'
$inicio = Get-Date
$stamp = $inicio.ToString("yyyyMMdd-HHmmss")
$tmp = Join-Path $env:TEMP ("regem-bak-{0}.dump" -f $stamp)

function Reg($msg) {
  $linha = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Write-Host $linha
  # .NET direto (e nao Add-Content): o caminho do TEMP do SYSTEM ou de um usuario com nome
  # curto (8.3, com ~) faz o provider do PowerShell recusar o caminho - e o log e
  # justamente o que nao pode falhar aqui.
  try { [IO.File]::AppendAllText($logFile, $linha + [Environment]::NewLine, [Text.Encoding]::UTF8) } catch {}
}

function Apagar-Temp() {
  try { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } } catch {}
}

# Resultado em arquivo: e o UNICO jeito de alguem (nos, a nuvem, o lojista) saber que o
# backup rodou. Escrito tanto no sucesso quanto na falha. $extra: campos a mais (a soma, se a copia foi conferida).
function Gravar-Resultado($ok, $erro, $arquivo, $bytes, $extra = $null) {
  $o = [ordered]@{
    ok        = [bool]$ok
    em        = (Get-Date).ToString('o')
    duracao_s = [int]((Get-Date) - $inicio).TotalSeconds
    arquivo   = $arquivo
    bytes     = $bytes
    erro      = $erro
  }
  if ($extra) { foreach ($k in @($extra.Keys)) { $o[$k] = $extra[$k] } }
  # UTF-8 SEM BOM (ERR-305): com o [Text.Encoding]::UTF8 o arquivo saia com BOM, o JSON.parse do daemon falhava e
  # a nuvem via "backup falhou" com o backup em dia.
  # EDGE-R1-58: troca atomica (temporario + Replace/Move): disco cheio ou queda no meio deixam o marcador anterior
  # inteiro, nunca um JSON pela metade. [NullString]::Value e nao $null: o PowerShell passa $null a parametro string
  # do .NET como "" e o Replace recusa ("O caminho tem um formato invalido") - o marcador ficava o velho, calado.
  # EDGE-R1-122: temporario -> PENDENTE -> marcador, com nova tentativa enquanto o marcador estiver ocupado. O pendente e
  # sempre um JSON inteiro (chega por troca) e a leitura (marcador-backup.mjs) o usa quando e mais novo que o marcador.
  $tmpM = $marcador + '.tmp'
  $pendente = $marcador -replace '\.json$', '.pendente.json'
  try {
    [IO.File]::WriteAllText($tmpM, ($o | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
  } catch { Reg "(aviso) nao consegui gravar o resultado em $tmpM : $($_.Exception.Message)"; return }
  $vezes = if ($TentativasDaTroca -gt 0) { [int]$TentativasDaTroca } else { 20 }
  $espera = if ($EsperaDaTrocaMs -gt 0) { [int]$EsperaDaTrocaMs } else { 500 }
  $motivo = $null
  for ($i = 1; $i -le $vezes; $i++) {
    try {
      if ([IO.File]::Exists($tmpM)) {
        if ([IO.File]::Exists($pendente)) { [IO.File]::Replace($tmpM, $pendente, [NullString]::Value) } else { [IO.File]::Move($tmpM, $pendente) }
      }
      if ([IO.File]::Exists($marcador)) { [IO.File]::Replace($pendente, $marcador, [NullString]::Value) } else { [IO.File]::Move($pendente, $marcador) }
      return
    } catch {
      $motivo = $_.Exception.Message
      if ($i -lt $vezes) { Start-Sleep -Milliseconds $espera }
    }
  }
  if ([IO.File]::Exists($tmpM)) {
    Reg "(aviso) nao consegui gravar $pendente apos $vezes tentativas : $motivo"
  } else {
    Reg "(aviso) $marcador ocupado apos $vezes tentativas ($motivo) - o resultado desta tentativa ficou em $pendente (a saude le dali) e entra no marcador na proxima troca"
  }
}

# EDGE-R1-07 (auditoria do edge, 28/11/2026): o pg_dump do PATH vinha ANTES do embutido - com um PostgreSQL de outra versao
# instalado no PC (no PATH), o backup diario usava o dele e falhava ("server version mismatch") todo dia. Agora o embutido
# (o MESMO do banco da loja) vem primeiro; o do PATH so sem o embutido, e o log diz qual foi.
function Escolher-PgDump($baseDaInstalacao) {
  $embed = Join-Path $baseDaInstalacao 'pgsql\bin\pg_dump.exe'
  if (Test-Path $embed) { return $embed }
  $doSistema = Get-Command pg_dump -ErrorAction SilentlyContinue
  if ($doSistema) {
    Reg "(aviso) sem o pg_dump embutido em $embed - usando o do sistema: $($doSistema.Source)"
    return $doSistema.Source
  }
  throw "pg_dump nao encontrado (nem embutido em $embed nem no PATH)."
}

# EDGE-R1-85: o pg_restore que confere e o do MESMO lugar do pg_dump escolhido (o embutido, da versao do banco da loja; sem o
# embutido, o que acompanha o pg_dump do sistema) - um pg_restore de outra versao recusaria a copia boa. Sem ele: $null.
function Escolher-PgRestore($pgdumpExe) {
  $irmao = Join-Path (Split-Path $pgdumpExe -Parent) 'pg_restore.exe'
  if ([IO.File]::Exists($irmao)) { return $irmao }
  return $null
}

# O espaco livre na unidade do TEMP (onde o dump fica em texto puro). Uma medicao so, para o caminho principal e para a conferencia.
# EDGE-R7-01 (auditoria do Edge R7, PDF f37aa0c3): a medida era arredondada para MB inteiro ([int] arredonda para o mais proximo) e a
# conta comparava MB com MB - 1.074.370.970 bytes livres viravam 1025 MB, cabia "1024 de reserva + 1 da copia" e a copia de 930.054
# bytes era decifrada faltando 300.685 bytes da reserva. Agora a medida e em BYTES (inteiro de 64 bits) e toda comparacao e feita
# em bytes: livre >= reserva * 1MB (+ o tamanho da copia, na conferencia). O MB fica so para o texto do log. A unidade que nao informa
# o espaco livre (o Free vem vazio da consulta do Windows) e falha de medicao - nunca "0" nem "tem espaco".
function Medir-EspacoLivre() {
  $u = (Split-Path $env:TEMP -Qualifier)
  $d = Get-PSDrive -Name $u.TrimEnd(':') -ErrorAction Stop
  if ($null -eq $d -or $null -eq $d.Free) { throw "a unidade $u nao informou o espaco livre" }
  $bytes = [int64]$d.Free
  return @{ unidade = $u; bytes = $bytes; mb = [int64][Math]::Floor([double]$bytes / 1MB) }
}

# EDGE-R6-05 (PDF 4019f579): antes de decifrar uma copia no TEMP, a reserva (-MinimoLivreMb) e o tamanho da copia tem de caber.
# '' = cabe; texto = por que nao (inclusive "nao consegui medir" - medicao que falha nunca vale como "tem espaco").
# EDGE-R7-01: a conta e em bytes inteiros, sem arredondar nenhum dos lados.
function Falta-EspacoParaDecifrar($bytesDaCopia) {
  try { $e = Medir-EspacoLivre } catch { return "nao consegui medir o espaco livre do TEMP ($($_.Exception.Message))" }
  $reserva = [int64]$MinimoLivreMb * [int64]1MB
  $precisa = $reserva + [int64]$bytesDaCopia
  if ($e.bytes -lt $precisa) {
    return ("espaco livre insuficiente em {0} para decifrar ({1} bytes livres, precisa de {2} bytes: a copia de {3} bytes e a reserva de {4} MB)" -f $e.unidade, $e.bytes, $precisa, [int64]$bytesDaCopia, $MinimoLivreMb)
  }
  return ''
}

# EDGE-R1-85: '' = o pg_restore leu a copia INTEIRA; texto = o motivo da recusa. O stderr redirecionado com 'Stop' derrubaria o
# script no PowerShell 5.1 (ERR-1268): 'Continue' so durante a chamada.
# EDGE-R1-85, reteste (auditoria do Edge R4, PDF 5de9a416): o '--list' le so o INDICE, que fica no comeco do arquivo - o dump cortado
# na metade (62.355 de 124.711 bytes, o pg_dump saindo 0) passava, virava copia 'verificada' e a retencao apagava a ultima copia boa
# (16 dias, -Reter 14). Agora a conferencia e a LEITURA INTEGRAL, como a restauracao faria: o pg_restore percorre todos os blocos e
# escreve o roteiro no NUL, parando no primeiro erro (--exit-on-error) - 0 no integro, 1 no cortado. Recusa = o motivo no log e no
# resultado; a copia nao conta como conferida e a retencao nao roda (a ultima copia conferida fica).
function Conferir-Dump($pgrestoreExe, $arquivo) {
  $ea = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $saida = @(& $pgrestoreExe --exit-on-error --file NUL $arquivo 2>&1)
    $rc = $LASTEXITCODE
  } finally { $ErrorActionPreference = $ea }
  if ($rc -eq 0) { return '' }
  $primeiro = @($saida | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | Select-Object -First 1)
  if ($primeiro.Count) {
    $t = [string]$primeiro[0]
    Reg ("  pg_restore: {0}" -f $t.Substring(0, [Math]::Min(300, $t.Length)))
  }
  return "a copia nao passou na leitura integral do pg_restore (rc=$rc)."
}

# EDGE-R1-86: SHA-256 em hexadecimal minusculo - dos bytes cifrados (na memoria) e do arquivo gravado (lido do disco, em partes).
function Soma-DosBytes([byte[]]$b) {
  $h = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($h.ComputeHash($b))).Replace('-', '').ToLowerInvariant() } finally { $h.Dispose() }
}
function Soma-DoArquivo($caminho) {
  $h = [Security.Cryptography.SHA256]::Create()
  $fs = [IO.File]::OpenRead($caminho)
  try { return ([BitConverter]::ToString($h.ComputeHash($fs))).Replace('-', '').ToLowerInvariant() } finally { $fs.Dispose(); $h.Dispose() }
}

# O registro ao lado da copia (a soma e se o pg_restore a conferiu), por troca atomica: nunca um JSON pela metade.
function Gravar-Lado($caminho, $dados) {
  $t = $caminho + '.tmp'
  [IO.File]::WriteAllText($t, ($dados | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
  if ([IO.File]::Exists($caminho)) { [IO.File]::Replace($t, $caminho, [NullString]::Value) } else { [IO.File]::Move($t, $caminho) }
}

# EDGE-R2-22: o registro ao lado da copia como a leitura (marcador-backup.mjs, lerLado) o entende: $null = nao existe (copia de
# antes da soma); .erro = ilegivel; senao a soma, o tamanho, 'verificada' (ausente = sim, como na leitura), 'recusada' e o lido.
# EDGE-R2-22 (R3, PDF 6062b7b7): o registro que NAO DEU PARA LER (aberto por outro programa sem compartilhamento, sem permissao)
# nao e o registro lido e invalido: .naoLido = a leitura ficou INCONCLUSIVA (quem decide a retencao suspende a poda); o .erro
# continua junto, para quem so quer saber se o registro serve (a reconferencia o pula, como antes).
# Pendencia da auditoria do Edge R5 (PDF cb7ad9c3): 'verificada' so vale com a marca leitura = 'integral', que este script grava
# desde a leitura INTEGRAL do pg_restore. O registro 'verificada' SEM ela e de uma versao anterior que conferia so o INDICE
# (pg_restore --list): a copia cortada depois do indice passava. Esse registro (.marcaAntiga) nao confirma a copia: a reconferencia
# a le inteira quando o pg_restore esta aqui, e ate la a retencao nao a trata como confirmada nem a apaga as cegas (a poda fica
# suspensa - Copia-ConferidaMaisNova). A mesma regra da leitura (marcador-backup.mjs, verificacao).
function Ler-Lado($copia) {
  $caminho = $copia + '.integridade.json'
  if (-not [IO.File]::Exists($caminho)) { return $null }
  $txt = $null
  try { $txt = [IO.File]::ReadAllText($caminho) } catch { return @{ erro = $_.Exception.Message; naoLido = $true } }
  try {
    $o = $txt | ConvertFrom-Json
  } catch { return @{ erro = $_.Exception.Message } }
  if ($null -eq $o -or -not ($o.sha256 -is [string]) -or $o.sha256 -notmatch '^[0-9a-fA-F]{64}$') { return @{ erro = 'sem a soma' } }
  $tam = 0L
  if ($null -ne $o.bytes) { $tam = [long]$o.bytes }
  $diz = ($o.verificada -ne $false)
  $integral = ("$($o.leitura)" -eq 'integral')
  return @{ sha256 = $o.sha256.ToLowerInvariant(); bytes = $tam; verificada = ($diz -and $integral); marcaAntiga = ($diz -and -not $integral)
    recusada = ($o.recusada -eq $true); dados = $o }
}

# EDGE-R2-22: a copia CONFIRMADA mais nova da pasta, pela regra da leitura (marcador-backup.mjs, copiaMaisNova): tem conteudo, o
# registro ao lado diz conferida pelo pg_restore, o tamanho e o registrado e a soma casa com o arquivo - ou nao tem registro (copia
# de antes da soma, confirmada so pelo tamanho, como na leitura). $fora = a copia de hoje.
# EDGE-R2-22 (R3, PDF 6062b7b7): o registro ao lado ou a copia que NAO DEU PARA LER nao eram "nao confirmada": o 'continue' pulava a
# copia boa com o registro preso por outro programa e a retencao a apagava. Agora a busca (da mais nova para a mais velha) PARA na
# primeira leitura inconclusiva antes de achar a confirmada - aquela pode ser a ultima confirmada. Devolve
# @{ copia = a confirmada mais nova ($null = nenhuma); inconclusiva = $null, ou o motivo de nao dar para saber (quem chama suspende a poda) }.
function Copia-ConferidaMaisNova($dir, $fora) {
  $copias = @(Get-ChildItem $dir -Filter 'db-*.dump.enc' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'db-*.dump.enc' -and $_.Name -ne $fora -and $_.Length -gt 0 } |
    Sort-Object LastWriteTime -Descending)
  foreach ($c in $copias) {
    $l = Ler-Lado $c.FullName
    if ($null -eq $l) { return @{ copia = $c; inconclusiva = $null } }
    if ($l.naoLido) { return @{ copia = $null; inconclusiva = ("nao deu para ler o registro de integridade de {0} ({1})" -f $c.Name, $l.erro) } }
    if ($l.erro -or -not ($l.verificada -or $l.marcaAntiga)) { continue }
    if ($l.bytes -gt 0 -and $l.bytes -ne $c.Length) { continue }
    $soma = $null
    try { $soma = Soma-DoArquivo $c.FullName } catch {
      return @{ copia = $null; inconclusiva = ("nao deu para ler a copia {0} para conferir a soma ({1})" -f $c.Name, $_.Exception.Message) }
    }
    if ($soma -ne $l.sha256) { continue }
    # Pendencia do R5 (PDF cb7ad9c3): a copia "verificada" so pelo indice (versao anterior) pode ser a boa ou a cortada - nao da para
    # saber qual e a ultima copia confirmada antes de le-la inteira. Antes ela valia como confirmada: com -Reter 14, a cortada de 15
    # dias ficava e a integra de 16 saia. Agora a poda fica SUSPENSA (nenhuma sai) ate a reconferencia decidir.
    if ($l.marcaAntiga) {
      return @{ copia = $null; inconclusiva = ("a copia {0} foi conferida so pelo indice (pg_restore --list) por uma versao anterior - falta a leitura integral do pg_restore" -f $c.Name) }
    }
    return @{ copia = $c; inconclusiva = $null }
  }
  return @{ copia = $null; inconclusiva = $null }
}

# EDGE-R3-10 (auditoria do Edge R3, PDF 6062b7b7): a copia sai e o registro ao lado dela so sai DEPOIS, com a exclusao da copia
# confirmada (o arquivo nao esta mais na pasta). Antes, o Remove-Item da copia aberta por outro programa falhava calado e a linha
# seguinte tirava o registro: a copia ficava SEM registro e a leitura (marcador-backup.mjs) a tomava por "de antes da soma" - valida
# pelo tamanho -, mostrando como a ultima copia uma que o pg_restore recusa. Devolve '' = a copia nao esta mais na pasta (o registro
# sai junto); texto = o motivo de ela ter ficado (o registro FICA - a leitura segue sabendo o que ela e - e quem chama avisa no log).
function Apagar-Copia($caminho) {
  if ([IO.File]::Exists($caminho)) {
    try { Remove-Item -LiteralPath $caminho -Force -ErrorAction Stop } catch { return $_.Exception.Message }
    if ([IO.File]::Exists($caminho)) { return 'o arquivo continua na pasta depois da exclusao' }
  }
  try { [IO.File]::Delete($caminho + '.integridade.json') } catch {}
  return ''
}

# EDGE-R2-22: com o pg_restore neste servidor, as copias que ficaram NAO VERIFICADAS (gravadas sem ele) sao conferidas agora, como
# a de hoje: o tamanho e a soma do registro casam com o arquivo, a copia decifra (DPAPI desta maquina) e o pg_restore a le inteira.
# Conferida: o registro ao lado passa a 'verificada' (a leitura a confirma). Recusada (tamanho, soma, decifrar ou pg_restore): segue
# nao verificada, com o motivo e 'recusada' - nao se confere de novo, e a retencao a leva. Erro do disco no meio: fica para a
# proxima execucao. O dump decifrado e texto puro: sai do TEMP sempre (finally).
# EDGE-R5-15 (auditoria do Edge R5, PDF cb7ad9c3): roda tambem quando a copia de HOJE falha (o pg_dump com erro, a leitura integral
# que recusa) - antes so rodava no sucesso, e com a diaria falhando as copias anteriores ficavam nao verificadas para sempre (a
# saude: a falha e nenhuma copia, com uma copia legivel na pasta). A conferida passa a 'verificada' com leitura = 'integral'.
function Reconferir-NaoVerificadas($dir, $pgrestoreExe, $fora) {
  $copias = @(Get-ChildItem $dir -Filter 'db-*.dump.enc' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'db-*.dump.enc' -and $_.Name -ne $fora })
  $n = 0
  foreach ($c in $copias) {
    $l = Ler-Lado $c.FullName
    if ($null -eq $l -or $l.erro -or $l.verificada -or $l.recusada) { continue }
    # Pendencia do R5: a copia "verificada" so pelo indice (versao anterior) tambem e lida inteira agora (.marcaAntiga).
    $origem = if ($l.marcaAntiga) { 'conferida so pelo indice (pg_restore --list) por uma versao anterior' } else { 'gravada sem o pg_restore' }
    # EDGE-R6-05: o espaco medido ANTES de decifrar cada copia, em qualquer caminho (o sucesso e a falha, inclusive a falha antes da
    # medicao do caminho principal). Sem lugar: esta e as seguintes ficam como estao (nao verificadas) para a proxima execucao.
    $semLugar = Falta-EspacoParaDecifrar $c.Length
    if ($semLugar) {
      Reg ("(aviso) a conferencia das copias nao verificadas fica para a proxima execucao: {0} - a copia {1} segue nao verificada" -f $semLugar, $c.Name)
      break
    }
    $n++
    $claro = Join-Path $env:TEMP ("regem-bak-{0}-conf{1}.dump" -f $stamp, $n)
    try {
      $recusa = ''
      if ($l.bytes -gt 0 -and $l.bytes -ne $c.Length) {
        $recusa = "tem $($c.Length) bytes em vez de $($l.bytes)"
      } elseif ((Soma-DoArquivo $c.FullName) -ne $l.sha256) {
        $recusa = 'nao confere com a soma gravada com ela'
      } else {
        # A leitura do disco fica FORA do try de decifrar: erro de disco nao e recusa (vai ao catch de fora, tenta amanha).
        $cifrado = [IO.File]::ReadAllBytes($c.FullName)
        $b = $null
        try {
          $b = [Security.Cryptography.ProtectedData]::Unprotect($cifrado, $null, 'LocalMachine')
        } catch {
          $recusa = "nao decifra nesta maquina ($($_.Exception.Message))"
        }
        $cifrado = $null
        if ($null -ne $b) {
          [IO.File]::WriteAllBytes($claro, $b)
          $b = $null
          $recusa = Conferir-Dump $pgrestoreExe $claro
        }
      }
      $novo = [ordered]@{}
      foreach ($p in $l.dados.PSObject.Properties) { $novo[$p.Name] = $p.Value }
      $novo['conferida_em'] = (Get-Date).ToString('o')
      if ($recusa) {
        $novo['verificada'] = $false
        $novo['recusada'] = $true
        $novo['motivo'] = "recusada na conferencia posterior: $recusa"
        Gravar-Lado ($c.FullName + '.integridade.json') $novo
        Reg ("(aviso) a copia {0}, {1}, foi RECUSADA na conferencia de agora: {2}" -f $c.Name, $origem, $recusa)
      } else {
        $novo['verificada'] = $true
        $novo['leitura'] = 'integral'
        $novo['motivo'] = $null
        Gravar-Lado ($c.FullName + '.integridade.json') $novo
        Reg ("a copia {0}, {1}, foi conferida agora pela leitura integral do pg_restore - passa a copia confirmada" -f $c.Name, $origem)
      }
    } catch {
      Reg ("(aviso) nao consegui conferir agora a copia {0}: {1} - segue nao verificada (a proxima execucao tenta de novo)" -f $c.Name, $_.Exception.Message)
    } finally {
      try { if ([IO.File]::Exists($claro)) { [IO.File]::Delete($claro) } } catch {}
    }
  }
}

function DecDpapi($v) {
  if ($v -notlike 'enc:*') { return $v }
  $b = [Convert]::FromBase64String($v.Substring(4))
  $p = [Security.Cryptography.ProtectedData]::Unprotect($b, $null, 'LocalMachine')
  return [Text.Encoding]::UTF8.GetString($p)
}

$destino = $null
$lado = $null
$copiaConfirmada = $false
$pgrestoreExe = $null
try {
  $envF = Join-Path $Raiz ".env.local"
  if (-not (Test-Path $envF)) { throw ".env.local nao encontrado: $envF" }
  $cfg = @{}
  foreach ($l in Get-Content $envF -Encoding UTF8) { if ($l -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') { $cfg[$Matches[1]] = $Matches[2].Trim() } }
  $dburl = DecDpapi $cfg.EDGE_DATABASE_URL
  if (-not $dburl) { throw "EDGE_DATABASE_URL ausente no .env.local." }

  # DISCO: sem esta checagem, o pg_dump enchia o disco, falhava no meio e deixava um dump
  # EM TEXTO PURO no %TEMP% (o Remove-Item nunca rodava) - mais disco ocupado e PII solta.
  # EDGE-R7-01: a reserva comparada em BYTES (inteiro de 64 bits) - o MB arredondado deixava passar ate meio MB abaixo da reserva.
  $espaco = Medir-EspacoLivre
  $unidade = $espaco.unidade
  $livreMb = $espaco.mb
  if ($espaco.bytes -lt ([int64]$MinimoLivreMb * [int64]1MB)) {
    throw ("espaco livre insuficiente em {0} ({1} bytes livres, minimo {2} MB = {3} bytes) - backup NAO feito" -f $unidade, $espaco.bytes, $MinimoLivreMb, ([int64]$MinimoLivreMb * [int64]1MB))
  }

  $pgdumpExe = Escolher-PgDump $base
  # EDGE-R5-15: o pg_restore escolhido ANTES do pg_dump - a reconferencia das copias anteriores roda tambem se o pg_dump falhar.
  $pgrestoreExe = Escolher-PgRestore $pgdumpExe
  Reg "iniciando pg_dump $pgdumpExe (livre em ${unidade} ${livreMb} MB)"
  & $pgdumpExe --format=custom --file $tmp $dburl
  if ($LASTEXITCODE -ne 0) { throw "pg_dump falhou (rc=$LASTEXITCODE)." }

  $tamanho = (New-Object IO.FileInfo($tmp)).Length
  # LIMITE REAL do metodo: ReadAllBytes + Protect carregam o dump inteiro na memoria e o
  # .NET Framework do PS 5.1 nao le array acima de ~2 GB. Falhar com mensagem clara e
  # melhor do que estourar com "Array dimensions exceeded supported range" no log.
  if ($tamanho -gt 1900MB) {
    throw ("dump de {0} MB passou do limite do metodo de cifragem (~1900 MB). O banco precisa de expurgo ou de backup por partes." -f [int]($tamanho / 1MB))
  }

  # EDGE-R1-85: o conteudo conferido ANTES da cifra e da retencao (uma copia ilegivel nunca empurra as boas para fora).
  $verificada = $false
  $naoVerificada = $null
  if ($pgrestoreExe) {
    $recusa = Conferir-Dump $pgrestoreExe $tmp
    if ($recusa) { throw $recusa }
    $verificada = $true
  } else {
    $naoVerificada = 'a copia foi criada, mas nao foi conferida (sem o pg_restore neste servidor)'
    Reg "(aviso) sem o pg_restore ao lado de $pgdumpExe - a copia de hoje fica NAO VERIFICADA (nao conta como copia confirmada)"
  }

  $bytes = [IO.File]::ReadAllBytes($tmp)
  $enc = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'LocalMachine')
  $destino = Join-Path $bakDir ("db-{0}.dump.enc" -f $stamp)
  # EDGE-R1-86: a soma vai ao lado ANTES da copia - uma copia ainda sendo gravada (ou cortada) nunca casa com ela.
  $soma = Soma-DosBytes $enc
  $lado = $destino + '.integridade.json'
  # Pendencia do R5: a marca leitura = 'integral' diz que a conferencia foi a leitura INTEIRA (a versao anterior lia so o indice).
  $leitura = if ($verificada) { 'integral' } else { $null }
  Gravar-Lado $lado ([ordered]@{ sha256 = $soma; bytes = $enc.Length; verificada = $verificada; leitura = $leitura; motivo = $naoVerificada; em = (Get-Date).ToString('o') })
  [IO.File]::WriteAllBytes($destino, $enc)
  Apagar-Temp
  # EDGE-R1-58: "feito" so com o disco confirmando - o tamanho da copia no disco e o que foi cifrado (e e esse que o
  # marcador grava; a leitura do daemon confere o arquivo por ele). Copia que nao confere sai da pasta: nao e copia.
  # EDGE-R1-86: e a soma do que ficou no disco e a do que foi cifrado.
  $gravado = (New-Object IO.FileInfo($destino)).Length
  if ($gravado -ne $enc.Length) {
    throw ("a copia {0} ficou com {1} bytes em vez de {2}" -f (Split-Path $destino -Leaf), $gravado, $enc.Length)
  }
  if ((Soma-DoArquivo $destino) -ne $soma) {
    throw ("a copia {0} gravada nao confere com o que foi cifrado (soma diferente)" -f (Split-Path $destino -Leaf))
  }
  $copiaConfirmada = $true

  # EDGE-R2-22: a retencao nunca deixa a pasta sem copia confirmada enquanto a de hoje nao for conferida: sem o pg_restore, a
  # copia confirmada mais nova da pasta FICA, mesmo passada a retencao, ate uma substituta conferida (a de hoje, conferida, a libera).
  # EDGE-R2-22 (R3, PDF 6062b7b7): se a leitura que acha essa copia fica INCONCLUSIVA (o registro ao lado ou a copia nao deu para
  # LER - diferente de lido e invalido/recusado), nao da para saber qual e a ultima copia confirmada: a poda fica SUSPENSA nesta
  # execucao (nenhuma copia sai), com o aviso no log; a proxima execucao tenta de novo.
  $protegida = $null
  $podaSuspensa = $null
  if (-not $verificada) {
    $achada = Copia-ConferidaMaisNova $bakDir (Split-Path $destino -Leaf)
    $protegida = $achada.copia
    $podaSuspensa = $achada.inconclusiva
  }
  if ($podaSuspensa) {
    Reg ("(aviso) retencao SUSPENSA nesta execucao: {0} - sem essa leitura nao da para saber qual e a ultima copia confirmada (a de hoje nao foi conferida); nenhuma copia sai hoje e a proxima execucao tenta de novo" -f $podaSuspensa)
  }

  # Retencao: remove backups mais antigos que -Reter dias (e a soma de cada um). O filtro 'db-*' NAO pega o
  # 'pre-reinstalacao-*' (a copia feita antes de apagar o banco), de proposito.
  if (-not $podaSuspensa) {
    Get-ChildItem $bakDir -Filter 'db-*.dump.enc' -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like 'db-*.dump.enc' -and $_.LastWriteTime -lt (Get-Date).AddDays(-$Reter) } |
      ForEach-Object {
        if ($protegida -and $_.FullName -eq $protegida.FullName) {
          Reg ("(aviso) a copia confirmada mais nova ({0}, de {1}) passou da retencao de {2}d e FICA: a de hoje nao foi conferida (sem o pg_restore)" -f $_.Name, $_.LastWriteTime.ToString('yyyy-MM-dd'), $Reter)
          return
        }
        # EDGE-R3-10: a copia vencida que nao sai (aberta por outro programa) fica COM o registro dela; a proxima execucao tenta de novo.
        $ficou = Apagar-Copia $_.FullName
        if ($ficou) {
          Reg ("(aviso) a copia {0} passou da retencao de {1}d mas nao saiu da pasta ({2}) - o registro de integridade dela FICA (a leitura segue sabendo o que ela e) e a proxima execucao tenta de novo" -f $_.Name, $Reter, $ficou)
        }
      }
  }
  # A soma que ficou sem a copia (apagada a mao, ou uma gravacao que falhou no meio) sai tambem. EDGE-R3-10: "sem a copia" pelo
  # disco - com a copia presa por outro programa ela existe e o registro fica.
  Get-ChildItem $bakDir -Filter 'db-*.dump.enc.integridade.json' -ErrorAction SilentlyContinue |
    Where-Object { -not [IO.File]::Exists($_.FullName.Substring(0, $_.FullName.Length - '.integridade.json'.Length)) } |
    Remove-Item -Force -ErrorAction SilentlyContinue

  # Poda dos LOGS: o NSSM rotaciona por tamanho mas nunca apaga o rotacionado; ja houve
  # log de 445 MB em loja. Aproveita a janela diaria e limpa o que passou de 30 dias.
  try {
    Get-ChildItem $logDir -File -Include '*.log', '*.log.*', 'instalar-*.log', 'atualizar-*.log' -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -ne 'backup.log' -and $_.LastWriteTime -lt (Get-Date).AddDays(-30) } |
      Remove-Item -Force -ErrorAction SilentlyContinue
  } catch {}

  $conferencia = if ($verificada) { 'conferida pelo pg_restore' } else { "NAO VERIFICADA: $naoVerificada" }
  Reg ("OK: {0} ({1} MB cifrados, retencao {2}d, {3})" -f (Split-Path $destino -Leaf), [int]($enc.Length / 1MB), $Reter, $conferencia)
  Gravar-Resultado $true $null (Split-Path $destino -Leaf) $gravado ([ordered]@{ sha256 = $soma; verificada = $verificada; leitura = $leitura; aviso = $naoVerificada })

  # EDGE-R2-22: com o pg_restore aqui, as copias que ficaram NAO VERIFICADAS (gravadas sem ele) sao conferidas agora - depois do
  # resultado de hoje gravado e da retencao (nao confere o que ja saiu); a falha desta parte nunca derruba o backup de hoje.
  if ($pgrestoreExe) {
    try { Reconferir-NaoVerificadas $bakDir $pgrestoreExe (Split-Path $destino -Leaf) } catch { Reg "(aviso) a conferencia das copias nao verificadas falhou: $($_.Exception.Message)" }
  }
} catch {
  $msg = $_.Exception.Message
  Reg "FALHOU: $msg"
  # Nunca deixar o dump em texto puro para tras (era o efeito colateral do erro antigo).
  Apagar-Temp
  # A copia (e a soma) desta tentativa que nao chegou a ser confirmada sai: nao e copia.
  # EDGE-R3-10: a soma so sai com a copia fora da pasta - a copia que ficou (presa por outro programa) mantem o registro, e a leitura
  # a confere por ele (tamanho e soma), nunca a toma por "de antes da soma".
  if ($destino -and -not $copiaConfirmada) {
    $ficou = Apagar-Copia $destino
    if ($ficou) { Reg ("(aviso) a copia desta tentativa ({0}) nao saiu da pasta ({1}) - o registro de integridade dela fica e a retencao tenta de novo" -f (Split-Path $destino -Leaf), $ficou) }
    try { [IO.File]::Delete($destino + '.integridade.json.tmp') } catch {}
  }
  Gravar-Resultado $false $msg $null 0
  # EDGE-R5-15 (auditoria do Edge R5, PDF cb7ad9c3): com o pg_restore aqui, as copias anteriores nao verificadas (gravadas sem ele, ou
  # conferidas so pelo indice) sao lidas inteiras MESMO com a de hoje falhando - antes so no sucesso, e enquanto a diaria falhava a
  # saude mostrava "nenhuma copia" com uma copia legivel na pasta. O erro desta tentativa FICA no resultado (gravado acima; a
  # reconferencia so mexe no registro ao lado de cada copia) e a retencao NAO roda no caminho da falha: nenhuma copia sai por idade
  # enquanto a diaria estiver falhando.
  # EDGE-R5-15, reteste (PDF 4019f579): a falha antes da escolha das ferramentas (o .env.local) usa a MESMA busca do caminho principal
  # - antes, so o embutido, e com o PostgreSQL do sistema (no PATH) nada era conferido. EDGE-R6-05: o espaco e medido dentro da
  # conferencia, antes de cada copia decifrada (sem lugar, fica para a proxima execucao).
  if (-not $pgrestoreExe) {
    try { $pgrestoreExe = Escolher-PgRestore (Escolher-PgDump $base) } catch {}
  }
  if ($pgrestoreExe) {
    $foraHoje = if ($destino) { Split-Path $destino -Leaf } else { $null }
    try { Reconferir-NaoVerificadas $bakDir $pgrestoreExe $foraHoje } catch { Reg "(aviso) a conferencia das copias nao verificadas falhou: $($_.Exception.Message)" }
  }
  throw
}
