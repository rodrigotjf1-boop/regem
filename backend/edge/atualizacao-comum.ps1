# Regem Edge - funcoes COMUNS da atualizacao (atualizar.ps1) e do rollback (reverter.ps1).
# Uso (no topo do script):   . (Join-Path $PSScriptRoot 'atualizacao-comum.ps1')
# Antes de usar, o script define: $script:Raiz, $script:log, $script:statusFile.
#
# ASCII puro de proposito: o PowerShell 5.1 le .ps1 sem BOM como ANSI.
#
# Modelo (o mesmo do Velopack/Squirrel e das atualizacoes A/B do Android): a versao nova e
# MONTADA INTEIRA numa pasta ao lado, sem tocar na que esta rodando; a troca e so RENOMEAR
# pastas no mesmo disco (rapido e reversivel); voltar e renomear de novo. Nada de copiar
# arquivo a arquivo nem baixar dependencia no meio da troca (ERR-045, ERR-047).

# Tudo o que muda de uma versao para outra - trocado e voltado JUNTO.
$script:ItensDaVersao = @('dist', 'node_modules', 'web', 'scripts', 'database',
  'package.json', 'package-lock.json', 'dist-manifest.json', 'version.txt')
$script:Servicos = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb')
# Ferramentas da DISTRIBUICAO que versoes antigas deixaram no PC da loja (ERR-053).
$script:FerramentasDistribuicao = @('publicar.ps1', 'sign-update.mjs', 'gerar-ca-assinatura.mjs',
  'build-release.ps1', 'package.mjs', 'preflight-release.mjs', 'build-web.mjs', 'regem-edge.iss',
  'update-priv.pem', 'COMPILAR-INSTALADOR.md', 'PASSO-A-PASSO.md', 'ATUALIZAR.md', 'README.md')

$script:Utf8SemBom = New-Object System.Text.UTF8Encoding($false)

function Diga($m) {
  $l = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $m
  Write-Host $l
  try { Add-Content -Path $script:log -Value $l } catch {}
}

# EDGE-R2-10 (auditoria do edge, rodada 3): a TENTATIVA que a tela acompanha. A API grava logs\update-pedido.json (o id e a
# hora do pedido) logo antes de disparar a tarefa; o primeiro status desta execucao le o arquivo, o APAGA (nao serve a outra
# execucao, como a agendada) e passa a gravar o id em cada status. Pedido de mais de 15 min: nao e desta execucao.
$script:tentativa = $null
$script:tentativaLida = $false
# EDGE-R6-02 (auditoria do edge, rodada 6): o pedido traz tambem a VERSAO que a tela ou o daemon autorizou ("versao"); o
# atualizar.ps1 so instala essa. Pedido desta execucao sem a versao (API/daemon de um pacote anterior): $script:pedidoSemVersao.
$script:versaoPedida = $null
$script:pedidoSemVersao = $false
# EDGE-R1-89 (auditoria do edge, PDF 345cb252): o pedido VENCIDO (mais de 15 min) era apagado e ESQUECIDO - a tarefa que
# comecou atrasada seguia como se tivesse sido rodada a mao e instalava a versao que o canal oferecesse (a 1.2.0 com a
# 1.1.0 autorizada). Agora sao tres casos: sem o arquivo = execucao manual (vale a do canal, como antes); pedido de ate 15
# min = desta execucao; pedido vencido que traz a versao autorizada = $script:pedidoVencido (o atualizar.ps1 para ANTES de
# baixar e pede nova confirmacao). O arquivo sai do mesmo jeito (foi consumido) e a tentativa dele vai no status (a tela que
# a acompanha ve o fim). A versao tambem fica em $script:versaoPedida: um atualizar.ps1 anterior a esta regra (com este
# arquivo comum) ao menos confere que o canal ainda oferece a versao pedida.
$script:pedidoVencido = $null
function Ler-TentativaDoPedido {
  if ($script:tentativaLida) { return }
  $script:tentativaLida = $true
  try {
    $arq = Join-Path (Split-Path -Parent $script:statusFile) 'update-pedido.json'
    if (-not (Test-Path -LiteralPath $arq)) { return }
    $p = [System.IO.File]::ReadAllText($arq) | ConvertFrom-Json
    [System.IO.File]::Delete($arq)
    $comVersao = "$($p.versao)" -match '^\d+\.\d+\.\d+$'
    $idade = $null
    try {
      $em = [DateTime]::Parse([string]$p.em, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind)
      $idade = ([DateTime]::UtcNow - $em.ToUniversalTime()).TotalMinutes
    } catch { }
    if ($null -ne $idade -and $idade -le 15 -and $p.tentativa) {
      $script:tentativa = [string]$p.tentativa
      if ($comVersao) { $script:versaoPedida = "$($p.versao)" } else { $script:pedidoSemVersao = $true }
    } elseif ($comVersao) {
      if ($p.tentativa) { $script:tentativa = [string]$p.tentativa }
      $script:versaoPedida = "$($p.versao)"
      $script:pedidoVencido = @{ versao = "$($p.versao)"; minutos = $(if ($null -ne $idade) { [int][Math]::Floor($idade) } else { $null }) }
    }
  } catch {}
}

# Status para a tela Servidor. SEM BOM: com BOM o JSON.parse da API falhava e a barra de
# progresso nunca aparecia (ERR-055).
function Grava-Status($obj) {
  try {
    Ler-TentativaDoPedido
    if ($script:tentativa) { $obj['tentativa'] = $script:tentativa }
    $obj['ts'] = (Get-Date -Format o)
    [System.IO.File]::WriteAllText($script:statusFile, ($obj | ConvertTo-Json -Compress), $script:Utf8SemBom)
  } catch {}
}

function Ler-Env($envFile) {
  $cfg = @{}
  foreach ($linha in [System.IO.File]::ReadAllLines($envFile)) {
    if ($linha -match '^\s*#') { continue }
    if ($linha -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') { $cfg[$Matches[1]] = $Matches[2].Trim() }
  }
  foreach ($k in @('EDGE_DATABASE_URL', 'DATABASE_URL', 'SYNC_TOKEN', 'JWT_SECRET')) {
    if ($cfg.ContainsKey($k)) { $cfg[$k] = DecDpapi $cfg[$k] }
  }
  return $cfg
}

function DecDpapi($v) {
  if (-not $v -or -not $v.StartsWith('enc:')) { return $v }
  try {
    Add-Type -AssemblyName System.Security -ErrorAction SilentlyContinue
    $dec = [System.Security.Cryptography.ProtectedData]::Unprotect(
      [Convert]::FromBase64String($v.Substring(4)), $null,
      [System.Security.Cryptography.DataProtectionScope]::LocalMachine)
    return [System.Text.Encoding]::UTF8.GetString($dec)
  } catch { Diga "(aviso) nao decifrei um segredo DPAPI: $($_.Exception.Message)"; return $v }
}

# APP_VERSION acompanha o CODIGO que esta no ar (ERR-047: o rollback deixava a versao nova).
function Grava-AppVersion($envFile, $versao) {
  $linhas = [System.Collections.Generic.List[string]]([System.IO.File]::ReadAllLines($envFile))
  $achou = $false
  for ($i = 0; $i -lt $linhas.Count; $i++) {
    if ($linhas[$i] -match '^\s*APP_VERSION\s*=') { $linhas[$i] = "APP_VERSION=$versao"; $achou = $true }
  }
  if (-not $achou) { $linhas.Add("APP_VERSION=$versao") }
  [System.IO.File]::WriteAllLines($envFile, $linhas, $script:Utf8SemBom)
}

# Trava entre atualizar.ps1 e reverter.ps1: arquivo aberto com acesso EXCLUSIVO enquanto o
# script roda. O Windows solta sozinho se o processo morrer - nunca fica presa.
function Obter-Trava($caminho) {
  try { return [System.IO.File]::Open($caminho, 'OpenOrCreate', 'ReadWrite', 'None') } catch { return $null }
}

function Svc($acao, $nome) {
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $script:nssmExe $acao $nome 2>&1 | Out-Null } catch {}
  $ErrorActionPreference = $ea
}

# O processo de um servico agora ("pid@inicio", o inicio em ticks UTC) ou $null (parado, nao listado ou sem acesso). O
# "sc.exe queryex" da o PID (o rotulo "PID" e o mesmo no Windows em portugues); o inicio do processo separa o MESMO processo
# de um novo que reaproveitou o numero.
function Processo-DoServico([string]$Nome) {
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $txt = (& sc.exe queryex $Nome 2>$null) -join "`n"
    if ($txt -match 'PID\s*:\s*(\d+)') {
      $id = [int]$Matches[1]
      if ($id -gt 0) {
        $p = Get-Process -Id $id -ErrorAction Stop
        if ($p.StartTime) { return ('{0}@{1}' -f $id, ([DateTime]$p.StartTime).ToUniversalTime().Ticks) }
      }
    }
  } catch { } finally { $ErrorActionPreference = $ea }
  return $null
}

# Para os DEPENDENTES primeiro e o Api por ultimo, e ESPERA pararem de verdade (uma pasta com
# arquivo aberto nao pode ser renomeada).
# EDGE-R1-87 (auditoria do edge, PDF 345cb252): o servico que o Windows NAO parava em 45 s so virava um aviso no log - a
# troca seguia, a API subia na versao nova e o RegemEdgeSync continuava no processo da versao anterior, com a saude
# aprovando (ele seguia "Running"). Agora a parada CONFIRMADA de cada um fica anotada: $script:ServicosQueNaoPararam (os
# nomes) - quem chama NAO move arquivo nenhum com algum na lista. E o processo de cada servico que estava rodando fica
# anotado ($script:ProcessosAntesDaParada): a saude reprova o servico que "subiu" no MESMO processo de antes da parada.
# EDGE-R1-123: na PRIMEIRA parada desta operacao fica anotado quem estava rodando ($script:ServicosQueEstaOperacaoParou;
# $null = a operacao ainda nao parou nada) - a compensacao religa so esses (Subir-Servicos -SoOsParados), nunca o servico que
# ja estava parado antes.
$script:ServicosQueEstaOperacaoParou = $null
$script:ServicosQueNaoPararam = @()
$script:ProcessosAntesDaParada = @{}
# EDGE-R1-87, reteste (auditoria do edge, PDF cdf7a7e3): com o Get-Service devolvendo NULO para o RegemEdgeSync nas duas
# leituras da parada (o NSSM com erro no stop e o Sync seguindo Running), o `if ($svc)` pulava o servico - ele nao entrava em
# "quem estava rodando" (sem o processo anotado) nem em $script:ServicosQueNaoPararam, e a volta completa terminava "ok" na
# 1.0.0 com o Sync no processo da 2.0.0. Agora a leitura tem TRES desfechos (Consultar-Servico): 'presente' (o objeto do
# Windows), 'ausente' (o Windows diz que o servico NAO existe - NoServiceFoundForGivenName: nada a parar, como o
# RegemEdgeImpressao de um edge antigo, que a atualizacao registra depois) e 'desconhecido' (nulo sem erro, ou qualquer outro
# erro: nao deu para consultar). Desconhecido NUNCA conta como parado: na leitura de antes da parada e consultado de novo e,
# sem resposta tambem na 2a consulta, a operacao para antes de parar qualquer servico (EDGE-R1-123, reaberto - abaixo); na
# leitura de confirmacao, vai para $script:ServicosQueNaoPararam (quem chama nao move arquivo nenhum). Parada confirmada so com
# o objeto e o WaitForStatus('Stopped') sem excecao.
function Consultar-Servico([string]$Nome) {
  try {
    $svc = Get-Service -Name $Nome -ErrorAction Stop
    if ($svc) { return @{ estado = 'presente'; svc = $svc; motivo = $null } }
    return @{ estado = 'desconhecido'; svc = $null; motivo = 'o Windows nao devolveu o servico' }
  } catch {
    if ("$($_.FullyQualifiedErrorId)" -like 'NoServiceFoundForGivenName*') { return @{ estado = 'ausente'; svc = $null; motivo = $null } }
    return @{ estado = 'desconhecido'; svc = $null; motivo = "$($_.Exception.Message)" }
  }
}
# EDGE-R1-123, reaberto (auditoria do edge, PDF 6062b7b7): com o RegemEdgeSync PARADO para manutencao, a web recusando a
# parada e SO a 1a leitura do Sync sem resposta (o Get-Service nulo), o "nao sei = rodando" acima o punha na lista de quem
# esta operacao parou - e a compensacao da volta recusada mandava "start" nele: o Sync que o operador deixou parado terminava
# EM EXECUCAO. Agora a leitura inconclusiva de antes da parada e REPETIDA (2 s depois). Na 1a parada da operacao, se continuar
# inconclusiva, a operacao e INTERROMPIDA antes de alterar qualquer servico: nada e parado, a lista de quem ela parou fica
# vazia (a compensacao nao religa nada), o servico vai para $script:ServicosSemEstadoInicial (com o motivo, na frase) e para
# $script:ServicosQueNaoPararam (quem chama nao move arquivo nenhum). So o servico CONFIRMADAMENTE em execucao (o objeto do
# Windows com Status diferente de Stopped) entra na lista da compensacao - o "nao sei" nunca recebe "start". Nas paradas
# SEGUINTES da mesma operacao (o desfazer, que precisa dos servicos parados para mover os arquivos de volta), o "nao sei" e
# parado e conferido como antes (desconhecido depois da parada = nao parado), sem mexer na lista da compensacao.
$script:ServicosSemEstadoInicial = @()
$script:MotivoSemEstadoInicial = ''
function Parar-Servicos {
  $primeira = ($null -eq $script:ServicosQueEstaOperacaoParou)
  $rodando = @()
  $semEstado = @()
  $script:ProcessosAntesDaParada = @{}
  $script:ServicosSemEstadoInicial = @()
  $script:MotivoSemEstadoInicial = ''
  foreach ($s in $script:Servicos) {
    $c = Consultar-Servico $s
    if ($c.estado -eq 'desconhecido') {
      Diga "(aviso) nao deu para consultar $s no Windows antes da parada ($($c.motivo)) - consultando de novo."
      Start-Sleep -Seconds 2
      $c = Consultar-Servico $s
    }
    if ($c.estado -eq 'ausente') { continue }
    if ($c.estado -eq 'presente' -and [string]$c.svc.Status -eq 'Stopped') { continue }
    if ($c.estado -ne 'presente') {
      if ($primeira) { $semEstado += ("{0} ({1})" -f $s, $c.motivo); $script:ServicosSemEstadoInicial += $s; continue }
      Diga "(aviso) de novo nao deu para consultar $s no Windows antes da parada ($($c.motivo)) - parado e conferido mesmo assim (esta operacao ja tinha parado os servicos)."
    }
    $rodando += $s
    $proc = Processo-DoServico $s
    if ($proc) { $script:ProcessosAntesDaParada[$s] = $proc }
  }
  if ($primeira -and $semEstado.Count) {
    $script:MotivoSemEstadoInicial = ($semEstado -join ', ')
    Diga ("(aviso) de novo nao deu para consultar no Windows o estado de {0} antes da parada - sem saber se estava rodando, NENHUM servico foi parado." -f $script:MotivoSemEstadoInicial)
    $script:ServicosQueEstaOperacaoParou = @()
    $script:ServicosQueNaoPararam = @($script:ServicosSemEstadoInicial)
    $script:ServicosNaoConsultados = @()
    return
  }
  if ($primeira) { $script:ServicosQueEstaOperacaoParou = @($rodando) }
  foreach ($s in @('RegemEdgeWeb', 'RegemEdgeImpressao', 'RegemEdgeSync', 'RegemEdgeApi')) { Svc stop $s }
  $script:ServicosQueNaoPararam = @()
  $script:ServicosNaoConsultados = @()
  foreach ($s in $script:Servicos) {
    $c = Consultar-Servico $s
    if ($c.estado -eq 'ausente') { continue }
    if ($c.estado -ne 'presente') {
      Diga "(aviso) nao deu para consultar $s no Windows depois da parada ($($c.motivo)) - a parada NAO esta confirmada."
      $script:ServicosQueNaoPararam += $s
      $script:ServicosNaoConsultados += $s
      continue
    }
    $svc = $c.svc
    try { $svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(45)) }
    catch { Diga "(aviso) $s nao parou em 45s (estado: $($svc.Status))."; $script:ServicosQueNaoPararam += $s }
  }
  Start-Sleep -Seconds 2
}
$script:ServicosNaoConsultados = @()
# A frase da parada NAO confirmada, com o motivo de cada um: os que o Windows nao parou no prazo e os que nao deu para consultar.
# EDGE-R1-123, reaberto: a operacao interrompida ANTES de parar (o estado inicial que nao deu para consultar) diz isso.
function Frase-DaParadaNaoConfirmada {
  if (@($script:ServicosSemEstadoInicial | Where-Object { $_ }).Count) {
    return ("nao deu para consultar no Windows o estado de {0} antes da parada, tambem na 2a consulta" -f $script:MotivoSemEstadoInicial)
  }
  $naoConsultados = @($script:ServicosNaoConsultados | Where-Object { $_ })
  $noPrazo = @($script:ServicosQueNaoPararam | Where-Object { $_ -and ($naoConsultados -notcontains $_) })
  $partes = @()
  if ($noPrazo.Count) { $partes += ("o Windows nao parou {0} em 45 s" -f ($noPrazo -join ', ')) }
  if ($naoConsultados.Count) { $partes += ("nao deu para consultar {0} no Windows para confirmar a parada" -f ($naoConsultados -join ', ')) }
  return ($partes -join ' e ')
}

# -SoOsParados (EDGE-R1-123): a COMPENSACAO de uma operacao que nao trocou nada (ou que desfez tudo) - religa so os servicos
# que ELA parou e que pararam de fato; o que ja estava parado antes fica parado. Sem a opcao, sobe os quatro (a versao que
# acabou de entrar ou de voltar).
function Subir-Servicos([switch]$SoOsParados) {
  $lista = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb')
  if ($SoOsParados) {
    $parados = @($script:ServicosQueEstaOperacaoParou | Where-Object { $_ -and ($script:ServicosQueNaoPararam -notcontains $_) })
    $lista = @($lista | Where-Object { $parados -contains $_ })
    if ($lista.Count) { Diga ("Religando so o que esta operacao parou: {0}." -f ($lista -join ', ')) }
    else { Diga "Nenhum servico a religar: esta operacao nao parou nenhum (os servicos ficam como estavam)." }
  }
  foreach ($s in $lista) { Svc start $s }
}

# Renomeia (mesmo disco = instantaneo). Tenta 5x: antivirus/indexador seguram arquivo por
# alguns segundos. Destino NAO pode existir.
function Mover($de, $para) {
  for ($i = 1; $i -le 5; $i++) {
    try {
      if (Test-Path -LiteralPath $de -PathType Container) { [System.IO.Directory]::Move($de, $para) }
      else { [System.IO.File]::Move($de, $para) }
      return
    } catch {
      if ($i -eq 5) { throw "nao consegui mover '$de' para '$para': $($_.Exception.Message)" }
      Start-Sleep -Seconds 2
    }
  }
}

# Apaga pasta com caminhos longos (node_modules do next passa de 260) - o Remove-Item do
# PS 5.1 falha nesses; o rd com prefixo \\?\ nao.
function Apagar-Pasta($p) {
  if (-not (Test-Path -LiteralPath $p)) { return }
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & cmd.exe /c "rd /s /q `"\\?\$p`"" 2>&1 | Out-Null } catch {}
  $ErrorActionPreference = $ea
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue }
}

# Mantem as N pastas mais novas que casam com o filtro (backup-*, revertido-*, falhou-*).
# EDGE-R3-03 e EDGE-R4-02 (auditoria do edge, rodada 4): "mais nova" e pelo NOME, que e a data do relogio - com o relogio
# recuado, a pasta que ESTA operacao acabou de criar (o backup da versao que saiu; a pasta da reversao, com a copia do banco)
# fica "mais velha" que uma antiga e era podada logo em seguida. `$preservar` (o caminho da pasta desta operacao) nunca e
# podada e conta entre as N que ficam.
# EDGE-R1-98 (auditoria do edge, PDF 345cb252): as DEMAIS ainda eram escolhidas pelo nome - com o relogio recuando a cada
# atualizacao (1->2 as 03h, 2->3 as 02h, 3->4 a 01h), a poda guardava a da 3->4 e a das 03h (a 1->2) e apagava a 2->3: no
# estado 3, "voltar uma versao" nao achava mais copia. Agora a pasta com a ORDEM da instalacao (instalacao.json: seq, que nao
# depende do relogio) vem primeiro, da maior para a menor; as copias antigas sem essa informacao tem a vez DEPOIS delas,
# entre si pelo nome (a unica informacao que tem) - nunca no lugar de uma com a ordem.
function Podar($raiz, $filtro, $manter, $preservar = $null) {
  $fica = if ($preservar) { Split-Path -Leaf ([string]$preservar).TrimEnd('\') } else { $null }
  $outras = @(Get-ChildItem -LiteralPath $raiz -Directory -Filter $filtro -ErrorAction SilentlyContinue |
    Where-Object { -not $fica -or $_.Name -ne $fica })
  $restam = [int]$manter
  if ($fica -and (Test-Path -LiteralPath (Join-Path $raiz $fica))) { $restam = [Math]::Max(0, $restam - 1) }
  $comOrdem = @(); $semOrdem = @()
  foreach ($d in $outras) {
    $seq = [int64]0; $temOrdem = $false
    try {
      $o = [System.IO.File]::ReadAllText((Join-Path $d.FullName 'instalacao.json')) | ConvertFrom-Json
      $temOrdem = [int64]::TryParse("$($o.seq)", [ref]$seq)
    } catch { }
    if ($temOrdem) { $comOrdem += , @{ pasta = $d; seq = $seq } } else { $semOrdem += $d }
  }
  $ordem = @($comOrdem | Sort-Object -Property @{ Expression = { $_.seq }; Descending = $true }, @{ Expression = { $_.pasta.Name }; Descending = $true } |
    ForEach-Object { $_.pasta }) + @($semOrdem | Sort-Object Name -Descending)
  $ordem | Select-Object -Skip $restam |
    ForEach-Object { Diga "Limpando $($_.Name)"; Apagar-Pasta $_.FullName }
}

# EDGE-R1-119 (auditoria do edge, PDF 345cb252): o backup nao dizia QUAIS partes a troca guardou nele - sem a pasta web na
# copia, a reversao voltava o dist da 1.0.0, deixava a web da 2.0.0 e terminava "ok". Agora o atualizar.ps1 grava no backup
# o INVENTARIO das partes que a troca substitui (inventario.json): de cada pasta, os nomes do primeiro nivel; de cada
# arquivo, o SHA-256; da web, o BUILD_ID do Next (a identidade do build da interface). O reverter.ps1 confere presenca e
# integridade delas ANTES de parar os servicos e, depois da troca, que o conjunto no lugar e o guardado - a web tambem.
function BuildId-DaWeb($web) {
  foreach ($rel in @('.next\BUILD_ID', 'frontend\.next\BUILD_ID')) {
    $arq = Join-Path $web $rel
    if (Test-Path -LiteralPath $arq -PathType Leaf) {
      try { return ([System.IO.File]::ReadAllText($arq)).Trim() } catch { return $null }
    }
  }
  return $null
}
function Sha256-DoArquivo($arq) {
  $s = [System.IO.File]::OpenRead($arq)
  try { return ([BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash($s)) -replace '-', '') }
  finally { $s.Dispose() }
}

# EDGE-R2-23, reteste (auditoria do edge, PDF 6062b7b7): com o JS da pagina de entrada (web\.next\static\chunks\entrar.js) JA
# VAZIO (0 bytes) quando o inventario foi criado, o manifesto gravava o SHA-256 do arquivo vazio, a volta conferia ("igual ao
# guardado") e a sonda aceitava o HTTP 200 de zero bytes - a tela de entrada voltava sem o botao "Entrar" funcionar. Agora o
# que a pagina de entrada CARREGA tem uma regra de conteudo minimo, a mesma no inventario, na volta (antes de parar e depois de
# restaurar) e na sonda (saude-local.mjs): o HTML do /entrar e cada JS que ela carrega em .next\static nao podem estar vazios
# (0 bytes), so com espacos, nem (o JS) trazer uma pagina HTML no lugar do script. O CSS fica so com a presenca e o SHA-256 (um
# CSS sem regra nenhuma nao quebra a entrada).
function Exige-ConteudoNaEntrada([string]$rel) {
  return ($rel -match '(^|\\)\.next\\static\\.+\.m?js$' -or $rel -match '(^|\\)\.next\\server\\app\\entrar\.html$')
}
# $null = tem conteudo; senao, o motivo ("vazio (0 bytes)", "so com espacos (N bytes)", "com uma pagina HTML no lugar do script").
# Le so ate o primeiro caractere que nao e espaco (o BOM do UTF-8 no inicio conta como espaco).
function Motivo-SemConteudo([string]$arq) {
  $s = [System.IO.File]::OpenRead($arq)
  try {
    if ($s.Length -eq 0) { return 'vazio (0 bytes)' }
    $ehScript = $arq -match '\.m?js$'
    $bom = @(0xEF, 0xBB, 0xBF)
    $buf = New-Object byte[] 65536
    $pos = [int64]0
    while (($n = $s.Read($buf, 0, $buf.Length)) -gt 0) {
      for ($i = 0; $i -lt $n; $i++) {
        $b = [int]$buf[$i]
        $k = $pos + $i
        if ($k -lt 3 -and $b -eq $bom[[int]$k]) { continue }
        if ($b -eq 9 -or $b -eq 10 -or $b -eq 11 -or $b -eq 12 -or $b -eq 13 -or $b -eq 32) { continue }
        if ($ehScript -and $b -eq 60) { return 'com uma pagina HTML no lugar do script' }
        return $null
      }
      $pos += $n
    }
    return ('so com espacos ({0} bytes)' -f $s.Length)
  } finally { $s.Dispose() }
}

# EDGE-R2-23 (auditoria do edge, PDF cdf7a7e3): a copia de volta sem web\.next\static\chunks\entrar.js passava - o inventario
# so guardava o PRIMEIRO nivel da pasta web (o ".next" estava la) e a saude so olhava o HTML do /entrar (200): a reversao
# devolvia 0 e a tela de entrada ficava quebrada (o JS dava 404). Agora o inventario (formato 2) leva tambem o MANIFESTO da
# pagina de entrada: os caminhos relativos a pasta web e o SHA-256 de cada arquivo de que o /entrar precisa
# (Arquivos-DaEntrada). A reversao confere ANTES de parar os servicos (a copia) e DEPOIS de restaurar (a raiz) pelo
# Conferir-EntradaDaWeb: o que falta ou nao confere para a operacao pelo nome do arquivo, com a versao ativa mantida. A copia de
# um atualizar.ps1 anterior (inventario sem o manifesto, ou sem inventario) tem a PRESENCA conferida pelas referencias da propria
# web guardada (o HTML pre-renderizado e as listas do build do Next) - sem o SHA-256, que ela nao guardou.
#
# Os arquivos de que a pagina de entrada (/entrar) precisa, relativos a pasta web: o que o HTML pre-renderizado dela referencia
# em /_next/static/ (scripts, folhas de estilo, preload - tambem dentro do texto do RSC), as listas do build do Next para ela
# (app-build-manifest: /entrar/page e /layout; build-manifest: rootMainFiles e polyfillFiles) e o necessario para servir (o
# server.js do standalone, os arquivos do primeiro nivel de .next, de .next\server e de .next\server\chunks, e os da propria
# pagina em .next\server\app). Ordenada e sem repeticao; pode trazer caminho que NAO existe (o referenciado que falta) - quem
# chama confere. Sem o build do Next (sem .next\BUILD_ID, nem em frontend\ das copias antigas), vazia.
function Arquivos-DaEntrada($web) {
  $pre = $null
  if (Test-Path -LiteralPath (Join-Path $web '.next\BUILD_ID') -PathType Leaf) { $pre = '' }
  elseif (Test-Path -LiteralPath (Join-Path $web 'frontend\.next\BUILD_ID') -PathType Leaf) { $pre = 'frontend\' }
  if ($null -eq $pre) { return @() }
  $base = if ($pre) { Join-Path $web 'frontend' } else { $web }
  $next = Join-Path $base '.next'
  $rels = New-Object System.Collections.Generic.List[string]
  if (Test-Path -LiteralPath (Join-Path $base 'server.js') -PathType Leaf) { $rels.Add('server.js') }
  foreach ($d in @('.next', '.next\server', '.next\server\chunks', '.next\server\app\entrar')) {
    $p = Join-Path $base $d
    if (Test-Path -LiteralPath $p -PathType Container) {
      foreach ($f in [System.IO.Directory]::GetFiles($p)) { $rels.Add($d + '\' + [System.IO.Path]::GetFileName($f)) }
    }
  }
  foreach ($n in @('entrar.html', 'entrar.rsc', 'entrar.meta')) {
    if (Test-Path -LiteralPath (Join-Path $next "server\app\$n") -PathType Leaf) { $rels.Add(".next\server\app\$n") }
  }
  $refs = New-Object System.Collections.Generic.List[string]
  $html = Join-Path $next 'server\app\entrar.html'
  if (Test-Path -LiteralPath $html -PathType Leaf) {
    try {
      foreach ($m in [regex]::Matches([System.IO.File]::ReadAllText($html), '/_next/(static/[^"''?#\\\s<>]+)')) {
        $refs.Add([Uri]::UnescapeDataString($m.Groups[1].Value))
      }
    } catch { }
  }
  try {
    $am = [System.IO.File]::ReadAllText((Join-Path $next 'app-build-manifest.json')) | ConvertFrom-Json
    foreach ($k in @('/entrar/page', '/layout')) { foreach ($x in @($am.pages.$k)) { if ($x) { $refs.Add("$x") } } }
  } catch { }
  try {
    $bm = [System.IO.File]::ReadAllText((Join-Path $next 'build-manifest.json')) | ConvertFrom-Json
    foreach ($x in (@($bm.rootMainFiles) + @($bm.polyfillFiles))) { if ($x) { $refs.Add("$x") } }
  } catch { }
  foreach ($r in $refs) {
    if ($r -notlike 'static/*' -or $r.Contains('..')) { continue }
    $rels.Add('.next\' + ($r -replace '/', '\'))
  }
  $vistos = @{}
  $saida = New-Object System.Collections.Generic.List[string]
  foreach ($r in $rels) { $k = $pre + $r; if (-not $vistos.ContainsKey($k)) { $vistos[$k] = $true; $saida.Add($k) } }
  return @($saida | Sort-Object)
}
# O que NAO confere na pasta web: cada arquivo do manifesto guardado ($guardados: c = caminho relativo, sha256) presente e com o
# mesmo SHA-256; e, alem dele, o que a propria web referencia e nao existe (a copia sem manifesto). Lista vazia = inteira; ate 5.
# EDGE-R2-23, reteste (PDF 6062b7b7): e o que a pagina de entrada carrega COM conteudo (Exige-ConteudoNaEntrada) - o arquivo
# vazio que "confere" com o SHA-256 guardado (o inventario criado com ele ja vazio) reprova pelo nome.
function Falta-ConteudoNaEntrada($f, [string]$rel) {
  if (-not (Exige-ConteudoNaEntrada $rel)) { return $null }
  $m = $null
  try { $m = Motivo-SemConteudo $f } catch { return "nao deu para ler o arquivo web\$rel ($($_.Exception.Message))" }
  if ($m) { return "o arquivo web\$rel esta $m (a pagina de entrada /entrar precisa dele com conteudo)" }
  return $null
}
function Conferir-EntradaDaWeb($web, $guardados) {
  $faltas = @()
  $vistos = @{}
  foreach ($g in @($guardados)) {
    if (-not $g -or -not "$($g.c)") { continue }
    $rel = "$($g.c)"
    $vistos[$rel] = $true
    $f = Join-Path $web $rel
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { $faltas += "falta o arquivo web\$rel (a pagina de entrada /entrar precisa dele)"; continue }
    $h = $null
    try { $h = Sha256-DoArquivo $f } catch { }
    if ($h -ne "$($g.sha256)") { $faltas += "o arquivo web\$rel nao confere (SHA-256 diferente do guardado)"; continue }
    $sc = Falta-ConteudoNaEntrada $f $rel
    if ($sc) { $faltas += $sc }
  }
  foreach ($rel in @(Arquivos-DaEntrada $web)) {
    if ($vistos.ContainsKey($rel)) { continue }
    $f = Join-Path $web $rel
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { $faltas += "falta o arquivo web\$rel (a pagina de entrada /entrar o referencia)"; continue }
    $sc = Falta-ConteudoNaEntrada $f $rel
    if ($sc) { $faltas += $sc }
  }
  if ($faltas.Count -gt 5) { $faltas = @($faltas[0..4]) + @(("e mais {0} arquivo(s) da pagina de entrada" -f ($faltas.Count - 5))) }
  return $faltas
}

# EDGE-R2-23, reteste (PDF 6062b7b7): o inventario so REGISTRA a copia como recuperavel (recuperavel = $true) com a web inteira
# pela mesma regra da volta (Conferir-EntradaDaWeb: o referenciado presente e o que a entrada carrega com conteudo). A web que ja
# esta sem condicao de voltar (o JS da entrada vazio) fica registrada como NAO recuperavel, com o nome de cada arquivo
# (naoRecuperavel) - a atualizacao segue (ela troca justamente a versao quebrada) e avisa no log; a volta recusa essa copia.
function Inventario-DasPartes($pasta, $itens) {
  $partes = @()
  $buildId = $null
  $naoRecuperavel = @()
  foreach ($it in @($itens)) {
    if (-not $it) { continue }
    $p = Join-Path $pasta $it
    if (Test-Path -LiteralPath $p -PathType Container) {
      $nomes = @([System.IO.Directory]::GetFileSystemEntries($p) | ForEach-Object { [System.IO.Path]::GetFileName($_) } | Sort-Object)
      $parte = @{ item = $it; tipo = 'pasta'; nomes = $nomes }
      if ($it -eq 'web') {
        $buildId = BuildId-DaWeb $p
        # EDGE-R2-23: o manifesto da pagina de entrada - o caminho relativo e o SHA-256 de cada arquivo que existe aqui
        $arquivos = @()
        foreach ($rel in @(Arquivos-DaEntrada $p)) {
          $f = Join-Path $p $rel
          if (Test-Path -LiteralPath $f -PathType Leaf) { $arquivos += , @{ c = $rel; sha256 = (Sha256-DoArquivo $f) } }
        }
        $parte.arquivos = $arquivos
        $naoRecuperavel += @(Conferir-EntradaDaWeb $p $arquivos)
      }
      $partes += , $parte
    } elseif (Test-Path -LiteralPath $p -PathType Leaf) {
      $partes += , @{ item = $it; tipo = 'arquivo'; sha256 = (Sha256-DoArquivo $p) }
    }
  }
  return @{ formato = 2; partes = $partes; webBuildId = $buildId; recuperavel = (-not $naoRecuperavel.Count); naoRecuperavel = @($naoRecuperavel) }
}
# O que NAO confere numa pasta (o backup antes de parar; a raiz depois da troca) contra o inventario. Lista vazia = inteiro.
function Conferir-Partes($pasta, $inv) {
  $faltas = @()
  foreach ($pt in @($inv.partes)) {
    if (-not $pt -or -not "$($pt.item)") { continue }
    $p = Join-Path $pasta "$($pt.item)"
    if ("$($pt.tipo)" -eq 'pasta') {
      if (-not (Test-Path -LiteralPath $p -PathType Container)) { $faltas += "falta a pasta $($pt.item)"; continue }
      $nomes = @($pt.nomes | Where-Object { "$_" })
      $sem = @($nomes | Where-Object { -not (Test-Path -LiteralPath (Join-Path $p "$_")) })
      if ($sem.Count) { $faltas += ("a pasta {0} esta incompleta ({1} de {2} item(ns) do primeiro nivel faltando, ex.: {3})" -f $pt.item, $sem.Count, $nomes.Count, $sem[0]) }
      # EDGE-R2-23: da web, tambem os arquivos de que a pagina de entrada precisa (o manifesto; no formato 1, as referencias dela)
      if ("$($pt.item)" -eq 'web') { $faltas += @(Conferir-EntradaDaWeb $p $pt.arquivos) }
    } else {
      if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { $faltas += "falta o arquivo $($pt.item)"; continue }
      $h = $null
      try { $h = Sha256-DoArquivo $p } catch { }
      if ($h -ne "$($pt.sha256)") { $faltas += "o arquivo $($pt.item) nao confere (SHA-256 diferente do guardado)" }
    }
  }
  if ("$($inv.webBuildId)" -and (Test-Path -LiteralPath (Join-Path $pasta 'web') -PathType Container)) {
    $b = BuildId-DaWeb (Join-Path $pasta 'web')
    if ($b -ne "$($inv.webBuildId)") {
      $faltas += ("a web nao e a guardada (build {0}, o guardado e {1})" -f $(if ($b) { $b } else { 'nenhum' }), $inv.webBuildId)
    }
  }
  # EDGE-R2-23, reteste: a copia registrada como NAO recuperavel quando foi guardada nunca volta - o motivo que a conferencia de
  # agora ja deu (o mesmo texto, pela mesma regra) nao se repete.
  if ($inv.recuperavel -eq $false) {
    foreach ($m in @($inv.naoRecuperavel)) {
      if ("$m" -and ($faltas -notcontains "$m")) { $faltas += "$m (ja estava assim quando a copia foi guardada)" }
    }
    if (-not $faltas.Count) { $faltas += 'a copia foi registrada como sem condicao de voltar quando foi guardada' }
  }
  return $faltas
}

# Roda o node com prazo (uma etapa travada nao prende a atualizacao para sempre).
function Rodar-Node($argumentos, $minutos, $cwd, $nome) {
  $out = Join-Path $script:logDir ("$nome.out.log")
  $err = Join-Path $script:logDir ("$nome.err.log")
  # Start-Process junta os argumentos com espaco SEM aspas: caminho com espaco quebraria.
  $argumentos = @($argumentos | ForEach-Object { if ("$_" -match '\s') { '"' + $_ + '"' } else { "$_" } })
  $p = Start-Process -FilePath $script:nodeExe -ArgumentList $argumentos -WorkingDirectory $cwd `
    -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  $null = $p.Handle   # PS 5.1: sem ler o Handle logo, o ExitCode volta vazio
  if (-not $p.WaitForExit($minutos * 60000)) {
    try { $p.Kill() } catch {}
    throw "$nome passou de $minutos min - interrompido (veja $err)."
  }
  return $p.ExitCode
}

# Cifra/decifra o dump do banco com DPAPI (so abre NESTA maquina) - igual ao backup diario.
# Antes o dump da atualizacao ficava em texto puro (ERR-050).
function Cifrar-Arquivo($de, $para) {
  Add-Type -AssemblyName System.Security -ErrorAction SilentlyContinue
  $enc = [System.Security.Cryptography.ProtectedData]::Protect([System.IO.File]::ReadAllBytes($de), $null,
    [System.Security.Cryptography.DataProtectionScope]::LocalMachine)
  [System.IO.File]::WriteAllBytes($para, $enc)
}
function Decifrar-Arquivo($de, $para) {
  Add-Type -AssemblyName System.Security -ErrorAction SilentlyContinue
  $dec = [System.Security.Cryptography.ProtectedData]::Unprotect([System.IO.File]::ReadAllBytes($de), $null,
    [System.Security.Cryptography.DataProtectionScope]::LocalMachine)
  [System.IO.File]::WriteAllBytes($para, $dec)
}

# Saude DEPOIS de subir (ERR-048): o /ping responde na versao ESPERADA, a pagina de entrada da web responde (EDGE-R1-88) e os 4 servicos estao
# rodando - e continuam assim 30 s depois (um servico que cai em loop fica "Paused" no NSSM).
# Devolve $null se ok, ou o motivo.
# EDGE-R5-03 (auditoria do edge, rodada 5): o servico que o Windows NAO listava (Get-Service sem resposta para o
# RegemEdgeSync) passava como saudavel - so o listado como parado reprovava. Agora cada servico obrigatorio tem de ESTAR na
# lista e rodando; o que falta reprova pelo nome.
# EDGE-R5-08: a versao esperada e obrigatoria - sem ela o /ping de QUALQUER versao aprovava (a reversao de um backup sem
# versao identificada terminava "ok" com o codigo da v2 e o APP_VERSION da v3).
# EDGE-R1-88 (auditoria do edge, PDF 345cb252): a saude so consultava o /ping da API - com a pagina de entrada (/entrar, a
# do atalho "Regem (servidor local)") respondendo HTTP 500 durante toda a estabilizacao, a atualizacao e a reversao
# aprovavam a versao. Agora o saude-local.mjs sonda tambem a web local na porta PUBLICA da instalacao (a PORT do servico
# RegemEdgeWeb, gravada pelo instalar-servicos.ps1; sem ela, a 3001 padrao), e so passa com 200 e conteudo - dentro do
# mesmo prazo de inicializacao (o Next demora a subir atras do proxy: "502 App iniciando" segue tentando ate o fim).
# EDGE-R1-87: e o servico que segue no MESMO processo de antes da parada (o Windows nao o parou) reprova pelo nome.
# EDGE-R2-23 (PDF cdf7a7e3): o saude-local.mjs pede tambem cada /_next/static/... que o HTML do /entrar referencia - o JS da
# pagina de entrada com 404 reprova pelo nome do arquivo (web-recurso-<status> <caminho>).
# EDGE-R2-23, reteste (PDF 6062b7b7): e o JS que responde 200 VAZIO (ou so espacos, ou com HTML no lugar) tambem reprova pelo nome
# (web-recurso-vazio / web-recurso-html <caminho>).
function Checar-Saude($porta, $versao, $segundos = 120, $portaWeb = 0) {
  # Stop + stderr de nativo = erro fatal no PS 5.1 (licao do #457): aqui o codigo le o rc.
  $ErrorActionPreference = 'Continue'
  if (-not "$versao".Trim()) { return "a versao esperada nao foi informada - sem ela nao da para conferir se o codigo e o APP_VERSION batem" }
  if (-not $portaWeb) {
    $portaWeb = 3001
    try {
      $extra = (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\RegemEdgeWeb\Parameters' -Name AppEnvironmentExtra -ErrorAction Stop).AppEnvironmentExtra
      foreach ($l in @($extra)) { if ("$l" -match '^\s*PORT\s*=\s*(\d+)\s*$') { $portaWeb = [int]$Matches[1] } }
    } catch { }
  }
  $saude = Join-Path $script:Raiz 'edge\saude-local.mjs'
  $fim = (Get-Date).AddSeconds($segundos)
  $ultimo = ''
  do {
    Start-Sleep -Seconds 3
    $ultimo = (& $script:nodeExe $saude $porta $versao $portaWeb 2>$null | Select-Object -Last 1)
    $rc = $LASTEXITCODE
  } while ($rc -ne 0 -and (Get-Date) -lt $fim)
  $daWeb = "a pagina de entrada da web local (porta $portaWeb, /entrar)"
  $motivoDaWeb = {
    param($u)
    if ("$u" -match '^web-http-(\d+)$') { return "$daWeb respondeu HTTP $($Matches[1]) (o esperado e 200 com a pagina)" }
    if ("$u" -eq 'web-vazia') { return "$daWeb respondeu 200 VAZIA" }
    # EDGE-R2-23: a pagina respondeu, mas um arquivo que ela carrega (/_next/static/...) nao - o nome dele vai na frase
    if ("$u" -match '^web-recurso-(\d+) (\S+)$') { return "$daWeb respondeu, mas o arquivo $($Matches[2]) que ela carrega respondeu HTTP $($Matches[1]) (o esperado e 200)" }
    if ("$u" -match '^web-recurso-sem-resposta (\S+)$') { return "$daWeb respondeu, mas o arquivo $($Matches[1]) que ela carrega nao respondeu" }
    # EDGE-R2-23, reteste (PDF 6062b7b7): o JS que ela carrega respondeu 200 VAZIO (ou so espacos), ou com uma pagina HTML no lugar
    if ("$u" -match '^web-recurso-vazio (\S+)$') { return "$daWeb respondeu, mas o arquivo $($Matches[1]) que ela carrega veio VAZIO (HTTP 200 sem conteudo)" }
    if ("$u" -match '^web-recurso-html (\S+)$') { return "$daWeb respondeu, mas o arquivo $($Matches[1]) que ela carrega veio com uma pagina HTML no lugar do script" }
    return "$daWeb nao respondeu"
  }
  if ($rc -eq 1) { return "a API respondeu na versao '$ultimo', esperada '$versao'" }
  if ($rc -eq 4) { return ("{0} em {1} s" -f (& $motivoDaWeb $ultimo), $segundos) }
  if ($rc -ne 0) { return "a API nao respondeu em $segundos s" }
  Start-Sleep -Seconds 30
  foreach ($s in $script:Servicos) {
    $svc = Get-Service -Name $s -ErrorAction SilentlyContinue
    if (-not $svc) { return "o servico obrigatorio $s nao foi encontrado no Windows (nao esta registrado ou nao deu para le-lo)" }
    if ([string]$svc.Status -ne 'Running') { return "o servico $s esta '$($svc.Status)'" }
  }
  if ($script:ProcessosAntesDaParada) {
    foreach ($s in @($script:ProcessosAntesDaParada.Keys)) {
      $antes = $script:ProcessosAntesDaParada[$s]
      if ($antes -and ((Processo-DoServico $s) -eq $antes)) {
        return "o servico $s segue no MESMO processo de antes da parada (pid@inicio $antes) - nao reiniciou com os arquivos desta versao"
      }
    }
  }
  $ultimo = (& $script:nodeExe $saude $porta $versao $portaWeb 2>$null | Select-Object -Last 1)
  if ($LASTEXITCODE -eq 4) { return ("{0} depois de subir" -f (& $motivoDaWeb $ultimo)) }
  if ($LASTEXITCODE -ne 0) { return "a API parou de responder na versao $versao depois de subir" }
  return $null
}

# Telemetria pela rota PUBLICA (funciona mesmo sem token valido). Best-effort. Leva o fim do
# log - que nunca contem segredo (nenhum Diga imprime conexao/token).
function Enviar-Telemetria($cloud, $tipo, $msg, $extra) {
  try {
    $logTail = ""
    if (Test-Path $script:log) { $logTail = (Get-Content $script:log -Tail 40 -ErrorAction SilentlyContinue) -join "`n" }
    $corpo = @{ tipo = $tipo; erro = $msg; logTail = $logTail; modo = 'auto-update' }
    if ($extra) { foreach ($k in $extra.Keys) { $corpo[$k] = $extra[$k] } }
    Invoke-RestMethod -Method Post -Uri ("{0}/edge/telemetria/erro" -f $cloud) `
      -Body ($corpo | ConvertTo-Json -Compress) -ContentType "application/json" -TimeoutSec 15 | Out-Null
  } catch { Diga "(aviso) nao consegui enviar a telemetria: $($_.Exception.Message)" }
}

# BAIXA O PACOTE retomando de onde parou (ERR-279). Na loja o download ficava parado em 2%: a conexao
# parava de entregar bytes e a leitura esperava 10 min antes de desistir. Agora: $paradoSeg segundos sem
# nenhum byte -> reconecta e pede so o que falta (cabecalho Range), ate $tentativas vezes; servidor que
# responde o arquivo inteiro (200) -> recomeca do zero. HTTP 4xx (fora 408/429) e o teto param na hora.
# $aoProgresso recebe (lidos, total, estagio), estagio = 'baixando' ou 'retomando'. Devolve os bytes.
function Baixar-Pacote($url, $destino, $teto, $aoProgresso, $paradoSeg = 30, $tentativas = 20) {
  $lidos = [int64]0
  $total = [int64]-1
  $tent = 0
  while ($true) {
    $tent++
    $req = $null; $resp = $null; $rs = $null; $fs = $null
    try {
      $req = [System.Net.HttpWebRequest]::Create($url)
      $req.Timeout = 60000
      $req.ReadWriteTimeout = $paradoSeg * 1000
      if ($lidos -gt 0) { $req.AddRange([int64]$lidos) }
      $resp = $req.GetResponse()
      if ([int]$resp.StatusCode -eq 206) {
        $cr = [string]$resp.Headers['Content-Range']
        if ($cr -match '/(\d+)\s*$') { $total = [int64]$Matches[1] }
      } else {
        # O arquivo inteiro: primeira tentativa, ou o servidor nao aceitou o Range -> do zero.
        $lidos = [int64]0
        $total = [int64]$resp.ContentLength
      }
      if ($total -gt $teto) { throw "TETO: pacote maior que o teto ($total bytes)." }
      $rs = $resp.GetResponseStream()
      $modo = if ($lidos -gt 0) { [System.IO.FileMode]::Append } else { [System.IO.FileMode]::Create }
      $fs = New-Object System.IO.FileStream($destino, $modo, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
      $buf = New-Object byte[] 262144
      $tick = 0
      while (($n = $rs.Read($buf, 0, $buf.Length)) -gt 0) {
        $fs.Write($buf, 0, $n)
        $lidos += $n
        if ($lidos -gt $teto) { throw "TETO: o download passou do teto de tamanho - abortado." }
        $agora = [Environment]::TickCount
        if (($agora - $tick) -ge 250) {
          $tick = $agora
          if ($aoProgresso) { & $aoProgresso $lidos $total 'baixando' }
        }
      }
      if ($total -le 0 -or $lidos -ge $total) { return $lidos }
      throw "a conexao fechou antes do fim ($lidos de $total bytes)"
    } catch {
      $msg = $_.Exception.Message
      # Aborta a conexao parada: fechar a resposta pela metade esperaria o resto que nao vem.
      try { if ($req) { $req.Abort() } } catch {}
      if ($msg -like 'TETO:*') { throw ($msg -replace '^TETO:\s*', '') }
      # O status HTTP vem numa WebException (o PowerShell embrulha a excecao da chamada .NET).
      $ex = $_.Exception
      while ($ex -and -not ($ex -is [System.Net.WebException])) { $ex = $ex.InnerException }
      if ($ex -and $ex.Response) {
        $cod = [int]$ex.Response.StatusCode
        if ($cod -eq 416) { $lidos = [int64]0 }   # o pedaco pedido nao vale mais: recomeca do zero
        elseif ($cod -ge 400 -and $cod -lt 500 -and $cod -ne 408 -and $cod -ne 429) { throw "HTTP $cod ao baixar o pacote: $msg" }
      }
      if ($tent -ge $tentativas) { throw "o download nao terminou depois de $tentativas tentativas: $msg" }
      if ($aoProgresso) { & $aoProgresso $lidos $total 'retomando' }
      Diga ("(aviso) download parado em {0} MB ({1}) - retomando de onde parou, tentativa {2} de {3}..." -f `
        [math]::Round($lidos / 1MB, 1), $msg, ($tent + 1), $tentativas)
      Start-Sleep -Seconds ([math]::Min(10, 2 * $tent))
    } finally {
      if ($fs) { $fs.Close() }
      if ($rs) { $rs.Close() }
      if ($resp) { $resp.Close() }
    }
  }
}

# ICONE DO REGEM nos atalhos que a instalacao ja criou ("Regem (servidor local)", PDV, KDS, Ponto,
# Garcom, "Regem (nuvem)"). Ate a 1.30.5 o instalador punha o icone do navegador; atalho novo ja
# nasce com o do Regem (instalar-tudo.ps1) e a loja instalada recebe aqui, na atualizacao. So troca o
# icone - alvo e endereco ficam como estao - e so de atalho do navegador com nome "Regem...".
# O edge\regem.ico fica mesmo se a versao voltar (a volta sobrepoe os scripts, nao apaga os novos).
# Devolve quantos atalhos trocou.
function Icone-Regem-Nos-Atalhos($icone, $pastas) {
  if (-not (Test-Path -LiteralPath $icone)) { return 0 }
  $wsh = New-Object -ComObject WScript.Shell
  $n = 0
  foreach ($lnk in @(Get-ChildItem -Path $pastas -Filter 'Regem*.lnk' -File -ErrorAction SilentlyContinue)) {
    $sc = $wsh.CreateShortcut($lnk.FullName)
    if ($sc.TargetPath -match '(msedge|chrome)\.exe$' -and $sc.IconLocation -ne "$icone,0") {
      $sc.IconLocation = "$icone,0"
      $sc.Save()
      $n++
    }
  }
  return $n
}

# OS ICONES DO SERVIDOR NA ATUALIZACAO (.zip) - plano do dono de 25/10/2026 (menos reinstalacao por .exe). Antes o .zip
# copiava so os arquivos soltos de edge\, e o edge\bandeja (RegemServidor.exe, RegemEstacao.exe) so mudava reinstalando:
# a correcao do icone do servidor (TLS 1.2, ERR-303) teria de esperar um .exe. O icone ABERTO nao pode ser apagado nem
# sobrescrito, mas pode ser RENOMEADO: o atual vira "<nome>.antigo-<data>", o novo entra no lugar e o icone do servidor
# percebe a troca e se reabre sozinho (RegemServidor.cs). A copia antiga sai quando ninguem a usa mais (cada chamada
# tenta apagar). Igual (mesmo SHA-256) nao troca. Copia que falha devolve o antigo ao lugar. Devolve quantos trocou.
# .NET direto (e nao Rename-Item/Copy-Item): o provider do PowerShell recusa caminho curto com ~ (ERR-243).
function Trocar-Icones($de, $para) {
  if (-not [IO.Directory]::Exists($de)) { return 0 }
  [void][IO.Directory]::CreateDirectory($para)
  $hash = {
    param($arq)
    $s = [IO.File]::OpenRead($arq)
    try { return [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($s)) } finally { $s.Dispose() }
  }
  $n = 0
  foreach ($novo in [IO.Directory]::GetFiles($de, '*.exe')) {
    $alvo = [IO.Path]::Combine($para, [IO.Path]::GetFileName($novo))
    $guardado = $null
    if ([IO.File]::Exists($alvo)) {
      if ((& $hash $alvo) -eq (& $hash $novo)) { continue }
      $guardado = '{0}.antigo-{1}-{2}' -f $alvo, (Get-Date -Format 'yyyyMMddHHmmss'), (Get-Random -Maximum 100000)
      [IO.File]::Move($alvo, $guardado)
    }
    try {
      [IO.File]::Copy($novo, $alvo, $true)
    } catch {
      if ($guardado) { try { [IO.File]::Move($guardado, $alvo) } catch { } }
      throw
    }
    $n++
  }
  foreach ($velho in [IO.Directory]::GetFiles($para, '*.antigo-*')) {
    try { [IO.File]::Delete($velho) } catch { }
  }
  return $n
}
