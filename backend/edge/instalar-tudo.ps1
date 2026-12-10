# Regem Edge - INSTALACAO AUTOMATICA (chamado pelo instalador .exe, elevado/Admin).
#
# Faz TUDO que e local, sem intervencao:
#   - usa Postgres/Node EMBUTIDOS se existirem ao lado do app (senao, os do sistema)
#   - inicializa o Postgres local + cria o banco regem_local (senha aleatoria)
#   - gera JWT_SECRET aleatorio, detecta o IP da LAN
#   - escreve o .env.local ja preenchido (nada de notepad)
#   - instala deps, roda migrations, gera o certificado e sobe os servicos
#   - confia o ca.pem NESTA maquina
#   - (opcional) ativa a licenca se receber o token
#
# So depende de valores da NUVEM, passados por parametro (o instalador coleta no wizard):
#   Self-service (recomendado): -Email -Senha [-UnidadeId]
#   Manual (fallback):          -SyncToken -AtivacaoToken -UnidadeId
#
# Uso direto (fora do instalador), como Administrador:
#   .\edge\instalar-tudo.ps1 -Raiz "C:\regem-edge\backend" -UnidadeId "<uuid>" -SyncToken "<token>" `
#       -LicensePublicKey "<b64>" -AtivacaoToken "<token-licenca>"
param(
  # Fase 1.5 — modo de instalacao escolhido no wizard:
  #   servidor = full (Postgres + edge + sync + servicos) — o "cerebro" da loja.
  #   cliente  = magro (so aponta pro Servidor na LAN; sem Postgres/sync/servicos).
  [ValidateSet('servidor','cliente')][string]$Modo = 'servidor',
  [string]$ServidorHost = "",   # (modo cliente) IP/host do Servidor Regem na LAN
  # (modo cliente) "Este PC tem impressora": o codigo de 6 digitos da estacao vem neste arquivo
  # temporario (nunca na linha de comando); vazio = PC sem impressora (o "Regem neste PC" instala do
  # mesmo jeito - D1). -Estacao fica aceito por compatibilidade (o .exe 1.30.4 o mandava).
  [string]$EstacaoArq = "",
  [switch]$Estacao,
  [string]$Raiz = "C:\regem-edge\backend",
  [string]$UnidadeId = "",
  # Self-service (recomendado): a conta C&O provisiona sozinha.
  # As credenciais chegam por ARQUIVO temporario (-CredFile) e NAO pela linha de
  # comando, para nao vazarem no transcript/log. -Email/-Senha seguem como
  # fallback para execucao manual.
  [string]$CredFile = "",
  [string]$Email = "",
  [string]$Senha = "",
  # Modo manual (fallback): token de sync + token de ativacao emitidos na nuvem.
  [string]$SyncToken = "",
  [string]$AtivacaoToken = "",
  [string]$LicensePublicKey = "",
  [string]$CloudApi = "https://api.dmsregem.com/api/v1",
  # Webhook do n8n (endpoint 'regem-status') p/ os avisos de WhatsApp do cliente. No
  # modo LOCAL, o aceite/despacho/cancelamento roda no edge e precisa desta URL para
  # falar com o n8n (a tabela `integracao` NAO desce pro edge). Vazio = sem WhatsApp
  # no modo local. Em reinstalacao, reusa o valor do .env.local atual se nao vier.
  [string]$OtpWebhookUrl = "",
  # API (NestJS) - atras do app. ATENCAO: 3002 e o UNICO valor suportado hoje: o app e
  # compilado com essa porta embutida (edge/build-web.mjs, NEXT_PUBLIC_EDGE_API_PORT),
  # entao o navegador dos aparelhos SEMPRE chama a 3002. Ver a checagem logo abaixo.
  [int]$Porta = 3002,
  [int]$PortaWeb = 3001,    # App (Next) - porta que os aparelhos/atalho abrem
  [int]$PgPorta = 5432,
  # Fase 2 (proteção): cifra os segredos do .env em repouso com DPAPI (LocalMachine)
  # por PADRÃO — o blob não abre em outra máquina. Use -SemProteger só p/ depurar.
  [switch]$SemProteger,
  # P2 (restore assistido): servidor queimou/PC novo. Depois de instalar, marca o
  # pedido de restauração no estado local — o sync-daemon puxa TODO o estado da
  # nuvem (push do que houver → pull full via /sync/restore) no proximo ciclo.
  # Aditivo (upsert por id): nao apaga nada; so preenche o banco local vazio.
  [switch]$Restaurar,
  # INSTALACAO LIMPA (nuke): para e REMOVE servicos/tarefas de uma instalacao anterior
  # e APAGA o banco local (pgdata) + backups + .env antes de instalar do zero. Usar
  # quando o banco local ficou corrompido/travado. Os dados do edge vem da NUVEM (o
  # sync repopula sozinho). So apaga se o servidor provar que NADA ficou preso aqui
  # (sync-daemon --descarregar sai 0); qualquer pendencia preserva o banco.
  [switch]$Limpar
)

# ---- FASE 0.0: garante PowerShell 64-bit ----
# Se o Windows e 64-bit mas este processo e 32-bit (Inno/WOW64), RE-LANCA o script no
# PowerShell 64-bit (sysnative) e sai. Sem isto, leituras de registro caem no
# WOW6432Node (ex.: MachineGuid inexistente) e o Postgres/Node x64 podem confundir.
if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) {
  $ps64 = Join-Path $env:WINDIR 'sysnative\WindowsPowerShell\v1.0\powershell.exe'
  if (Test-Path $ps64) {
    $relArgs = @('-ExecutionPolicy', 'Bypass', '-NoProfile', '-File', $PSCommandPath)
    foreach ($k in $PSBoundParameters.Keys) {
      $v = $PSBoundParameters[$k]
      if ($v -is [switch]) { if ($v.IsPresent) { $relArgs += "-$k" } }
      else { $relArgs += "-$k"; $relArgs += [string]$v }
    }
    & $ps64 @relArgs
    exit $LASTEXITCODE
  }
}

$ErrorActionPreference = "Stop"
$root = $Raiz
$base = Split-Path $root -Parent          # C:\regem-edge
# ANTES: instalacao limpa forcava -SemProteger "para nada travar o funcionamento". Como o
# .exe passa -Limpar SEMPRE (regem-edge.iss), o efeito real era que TODA loja instalada
# pelo instalador ficava com o .env.local em TEXTO PURO - senha do Postgres e JWT_SECRET
# legiveis por qualquer conta do Windows daquele PC, com heranca de ACL normal.
# Agora a protecao vale tambem na instalacao limpa. Ela e best-effort dos dois lados
# (cifrar e restringir a ACL estao em try/catch): se algo falhar, a instalacao SEGUE e
# avisa - nunca trava a loja. Para depurar sem protecao, passe -SemProteger na mao.
Set-Location $root                        # cwd = raiz do backend (resolve node_modules + caminhos relativos)
$logDir = Join-Path $root "logs"; New-Item -ItemType Directory -Force $logDir | Out-Null
# Marcadores de resultado que o INSTALADOR (Inno) lê no fim: a presença de
# ULTIMO-ERRO.txt = falhou; INSTALOU-OK.flag = concluiu. Limpa os antigos no início
# para o resultado refletir SÓ esta execução.
Remove-Item (Join-Path $logDir 'ULTIMO-ERRO.txt') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $logDir 'INSTALOU-OK.flag') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $logDir 'INSTALOU-AVISO.txt') -Force -ErrorAction SilentlyContinue
# Os avisos ao dono no fim da instalacao (o Inno mostra INSTALOU-AVISO.txt): ACUMULADOS - antes cada aviso gravava por
# cima do anterior e o do certificado trocado (parear sem reinstalar, 22/10/2026) sumiria sob o dos dados da loja.
$script:avisosAoDono = New-Object System.Collections.Generic.List[string]
function Avisar-Dono([string]$texto) {
  if (-not $texto) { return }
  $script:avisosAoDono.Add($texto)
  try { Set-Content -Path (Join-Path $logDir 'INSTALOU-AVISO.txt') -Value ($script:avisosAoDono -join "`r`n`r`n") -Encoding UTF8 -ErrorAction SilentlyContinue } catch { }
}
$log = Join-Path $logDir ("instalar-{0}.log" -f (Get-Date -Format "yyyyMMdd-HHmmss"))
# Grava TODA a saida (inclusive erros de npm/node/initdb/postgres) no log — o
# arquivo fica em logs\instalar-*.log para enviar ao suporte quando algo falhar.
Start-Transcript -Path $log -Force -ErrorAction SilentlyContinue | Out-Null
trap {
  # Falha terminante: encerra o transcript e AVISA a nuvem (telemetria de instalacao)
  # com o fim do log — assim a distribuicao ve a falha sem depender do operador enviar
  # o arquivo. Best-effort; nunca mascara o erro original.
  $errMsg = "$($_.Exception.Message)"
  Stop-Transcript -ErrorAction SilentlyContinue | Out-Null
  # Deixa o motivo num arquivo estavel (suporte) e MOSTRA um popup claro ao operador —
  # senao o erro so piscava no console e o Inno seguia pra tela de "concluido".
  try { Set-Content -Path (Join-Path $logDir 'ULTIMO-ERRO.txt') -Value $errMsg -Encoding UTF8 -ErrorAction SilentlyContinue } catch { }
  try {
    $wsh = New-Object -ComObject WScript.Shell
    $wsh.Popup(("Nao foi possivel concluir a instalacao do Regem Edge:`n`n{0}`n`nA instalacao parou antes de terminar. Corrija e rode o instalador de novo." -f $errMsg), 0, 'Regem Edge - instalacao', 0x10) | Out-Null
  } catch { }
  try {
    $tail = ''
    if ($log -and (Test-Path $log)) { $tail = ((Get-Content $log -Tail 80 -ErrorAction SilentlyContinue) -join "`n") }
    $fp = try { FingerprintForte } catch { $env:COMPUTERNAME }
    $body = @{ tipo = 'install_falha'; erro = $errMsg; logTail = $tail; fingerprint = $fp; modo = $Modo } | ConvertTo-Json -Compress
    Invoke-RestMethod -Method Post -Uri ("{0}/edge/telemetria/erro" -f $CloudApi.TrimEnd('/')) -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null
  } catch { }
}
function Diga($m) { Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $m) }
# A configuracao dos servicos do Windows (log, rotacao, reinicio, dependencias) - a mesma do instalar-servicos.ps1 e da
# atualizacao (EDGE-R2-18).
. (Join-Path $PSScriptRoot 'servicos-do-windows.ps1')

# Le um .env.local (CHAVE=VALOR) e decifra os valores DPAPI (enc:). Valor que nao decifra
# (arquivo trazido de outra maquina) fica de fora: usar o blob cifrado como segredo quebraria
# o app. Usado na reinstalacao para herdar a configuracao ANTES que o -Limpar a apague.
function Ler-EnvLocal($arquivo) {
  $vals = @{}
  if (-not $arquivo -or -not (Test-Path $arquivo)) { return $vals }
  foreach ($l in (Get-Content $arquivo -Encoding UTF8 -ErrorAction SilentlyContinue)) {   # UTF-8 (EDGE-R1-10)
    if ($l -match '^\s*#') { continue }
    if ($l -notmatch '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') { continue }
    $k = $Matches[1]; $v = $Matches[2].Trim()
    if ($v.StartsWith('enc:')) {
      try {
        Add-Type -AssemblyName System.Security
        $v = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect(
          [Convert]::FromBase64String($v.Substring(4)), $null, 'LocalMachine'))
      } catch { continue }
    }
    $vals[$k] = $v
  }
  return $vals
}

# PORTA DA API: recusar cedo em vez de instalar quebrado.
# Ela era decidida em TRES lugares que nao conversavam: aqui (vai para o PORT do
# .env.local, onde a API escuta), no instalar-servicos.ps1 (que abria o firewall na
# default dele) e no build do app (edge/build-web.mjs chumba NEXT_PUBLIC_EDGE_API_PORT).
# Como o .iss nunca passa -Porta, os tres batiam por coincidencia no 3002; quem
# instalasse a mao com outra porta ficava com a API escutando num lugar, o firewall
# aberto em outro e o navegador chamando um terceiro - loja fora do ar, sem erro que
# explicasse. O firewall agora recebe a porta certa (ver a chamada do instalar-servicos),
# e o app, que e compilado com a porta dentro, so aceita 3002.
$PORTA_API_DO_APP = 3002
if ($Porta -ne $PORTA_API_DO_APP) {
  throw ("-Porta $Porta nao e suportada: o app e compilado com a porta $PORTA_API_DO_APP embutida " +
         "(edge/build-web.mjs), entao os aparelhos chamariam a $PORTA_API_DO_APP enquanto a API " +
         "escutaria na $Porta. Instale sem -Porta, ou recompile o app com a porta nova antes.")
}
# Segredos com CSPRNG (LE-6, auditoria ago/2026): NUNCA usar Get-Random/System.Random
# (PRNG previsivel) para material criptografico — o JWT_SECRET e a senha do Postgres
# saem daqui. RandomNumberGenerator (CSPRNG) + rejeicao de bytes fora do multiplo do
# alfabeto (elimina o vies de modulo), sobre o alfabeto [0-9A-Za-z] (62 chars).
function Rand($n) {
  $alfabeto = [char[]]((48..57) + (65..90) + (97..122))  # 62 simbolos
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $limite = 256 - (256 % $alfabeto.Count)  # 248: descarta 248..255 (anti-vies)
  $out = New-Object System.Text.StringBuilder
  $buf = New-Object 'System.Byte[]' 1
  while ($out.Length -lt $n) {
    $rng.GetBytes($buf)
    if ($buf[0] -lt $limite) { [void]$out.Append($alfabeto[$buf[0] % $alfabeto.Count]) }
  }
  $out.ToString()
}
# Fingerprint FORTE (P1): sha256 do MachineGuid (uppercase). MESMO calculo do
# sync-daemon.mjs (node) -> a nuvem casa os dois. Fallback = nome do PC (legado).
function FingerprintForte {
  try {
    # Le SEMPRE a visao 64-bit do registro. Se o instalador roda em PowerShell 32-bit
    # (Inno chama o powershell.exe redirecionado), 'HKLM:\SOFTWARE\...' cai no
    # WOW6432Node, onde MachineGuid NAO existe -> erro. OpenBaseKey(Registry64) evita.
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $key = $base.OpenSubKey('SOFTWARE\Microsoft\Cryptography')
    $mg = if ($key) { $key.GetValue('MachineGuid') } else { $null }
    if ($mg) {
      $sha = [System.Security.Cryptography.SHA256]::Create()
      $h = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($mg.ToString().ToUpper()))
      return (([BitConverter]::ToString($h)) -replace '-', '').ToLower()
    }
  } catch { }
  return $env:COMPUTERNAME
}

# A frase da nuvem ("Codigo expirado...") no lugar de "(400) Solicitacao Incorreta". O corpo da
# resposta de erro (JSON do Nest: message, error, statusCode) vem em ErrorDetails.Message; antes o
# instalador mostrava so a mensagem da excecao e a causa se perdia (ERR-124). Recebe o
# ErrorRecord ($_) de um Invoke-RestMethod que falhou.
function Resposta-DaNuvem($erro) {
  $status = $null
  try { $status = [int]$erro.Exception.Response.StatusCode } catch { }
  $corpo = $null
  try { $corpo = $erro.ErrorDetails.Message } catch { }
  if (-not $corpo) {
    try {
      $sr = New-Object System.IO.StreamReader($erro.Exception.Response.GetResponseStream())
      $corpo = $sr.ReadToEnd()
    } catch { }
  }
  $json = $null
  if ($corpo) { try { $json = $corpo | ConvertFrom-Json } catch { } }
  $msg = $null
  if ($json -and $json.message) { $msg = (@($json.message) -join '; ') }
  if (-not $msg) { $msg = "$($erro.Exception.Message)" }
  return [pscustomobject]@{ Status = $status; Mensagem = $msg; Json = $json }
}

# Provisionamento na nuvem com NOVA TENTATIVA quando a conexao cai SEM resposta (ERR-304). Na loja, em 25/10/2026, com
# a internet oscilando, o POST caiu ("Uma conexao que deveria ser mantida ativa foi fechada pelo servidor") e a
# instalacao parou; rodar o instalador de novo deu certo. A nuvem reaproveita o servidor desta maquina (mesmo
# fingerprint), entao repetir e seguro. Conexao nova a cada tentativa (-DisableKeepAlive). Resposta da nuvem (4xx/5xx)
# NAO se repete: volta para quem chamou, com o ErrorRecord original (escolher a loja, re-autorizar, senha errada).
function Provisionar-NaNuvem([string]$Uri, [string]$Corpo, [int]$Tentativas = 3, [int]$EsperaSeg = 5) {
  for ($t = 1; ; $t++) {
    try {
      return Invoke-RestMethod -Method Post -Uri $Uri -ContentType "application/json" -Body $Corpo -TimeoutSec 40 -DisableKeepAlive
    } catch {
      # Veio resposta da nuvem? (5.1: WebException.Response; 7: HttpResponseException.Response; queda: nenhuma)
      $comResposta = $null -ne $_.Exception.Response
      if ($comResposta -or $t -ge $Tentativas) { throw }
      Diga ("A conexao com a nuvem caiu ({0}) - tentando de novo em {1} s ({2} de {3})..." -f $_.Exception.Message, ($EsperaSeg * $t), ($t + 1), $Tentativas)
      Start-Sleep -Seconds ($EsperaSeg * $t)
    }
  }
}

# Ativacao da licenca no MODO MANUAL (-SyncToken -AtivacaoToken). EDGE-R1-75 (auditoria do edge, R1 do prompt unico): o
# POST /provisionamento/ativar ia a API DESTE PC (a porta local), onde a rota e so da nuvem (@CloudOnly ->
# 404) - e o instalador so dizia "ative depois": a licenca recem-emitida ficava sem ativacao. Agora vai a NUVEM configurada
# (-CloudApi, a mesma do fluxo com e-mail e senha), com TLS 1.2 e nova tentativa so na queda sem resposta (Provisionar-NaNuvem,
# V76), e so vale com a CONFIRMACAO da nuvem: a ativacao e a licenca (lease) na resposta. Devolve o id da ativacao; recusa da
# nuvem ou resposta sem a confirmacao LANCA, com a frase da nuvem.
function Ativar-LicencaNaNuvem([string]$CloudApi, [string]$Token, [string]$Fingerprint) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $corpo = @{ token = $Token; fingerprint = $Fingerprint } | ConvertTo-Json -Compress
  try {
    $r = Provisionar-NaNuvem ("{0}/provisionamento/ativar" -f $CloudApi.TrimEnd('/')) $corpo
  } catch {
    $falha = Resposta-DaNuvem $_
    if ($falha.Status) { throw ("a nuvem recusou a ativacao (HTTP {0}): {1}" -f $falha.Status, $falha.Mensagem) }
    throw ("nao consegui falar com a nuvem para ativar a licenca (a loja tem internet?): {0}" -f $falha.Mensagem)
  }
  if (-not $r -or -not "$($r.ativacaoId)".Trim() -or -not "$($r.lease)".Trim()) {
    throw "a nuvem respondeu sem confirmar a ativacao (a resposta nao trouxe a ativacao e a licenca)"
  }
  return "$($r.ativacaoId)".Trim()
}

# A CA da loja no cofre de raiz do Windows, SEM as "Regem Edge CA" antigas de mesmo nome (ERR-307): o gen-cert de antes
# dava a toda CA o mesmo nome e o mesmo numero de serie (01), cada troca de certificado deixava mais uma no Windows e ele
# usava a errada. Tira so as de MESMO nome "Regem Edge CA..." e outra impressao digital; nenhuma outra CA e tocada.
# $Cofre: o X509Store (LocalMachine\Root na instalacao; um cofre de teste no teste). Devolve quantas antigas tirou.
function Confiar-CaDaLoja([string]$CaArq, $Cofre) {
  $atual = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $CaArq
  $Cofre.Open('ReadWrite')
  try {
    $velhas = @($Cofre.Certificates | Where-Object {
        $_.Subject -eq $atual.Subject -and $_.Subject -like 'CN=Regem Edge CA*' -and $_.Thumbprint -ne $atual.Thumbprint })
    foreach ($v in $velhas) { $Cofre.Remove($v) }
    $Cofre.Add($atual)
    return $velhas.Count
  } finally { $Cofre.Close() }
}

# O Windows deste computador confia no certificado do sistema, pela CA da loja? A cadeia montada como o Windows monta
# (sem revogacao: a CA da loja nao publica lista). Devolve '' quando confia; senao, o motivo.
function Motivo-SemConfianca([string]$CertDir) {
  try {
    $srv = New-Object Security.Cryptography.X509Certificates.X509Certificate2 (Join-Path $CertDir 'server.crt')
    $ca = New-Object Security.Cryptography.X509Certificates.X509Certificate2 (Join-Path $CertDir 'ca.pem')
    $ch = New-Object Security.Cryptography.X509Certificates.X509Chain
    $ch.ChainPolicy.RevocationMode = 'NoCheck'
    $ok = $ch.Build($srv)
    $raiz = $ch.ChainElements[$ch.ChainElements.Count - 1].Certificate.Thumbprint
    if ($ok -and $raiz -eq $ca.Thumbprint) { return '' }
    $status = (@($ch.ChainStatus | ForEach-Object { "$($_.Status)" }) -join ', ')
    return ("cadeia: {0}; raiz {1}, a da loja e {2}" -f $status, $raiz, $ca.Thumbprint)
  } catch { return "nao consegui conferir: $($_.Exception.Message)" }
}

# As ultimas linhas nao vazias de um log, numa linha so (para a mensagem na tela).
function Ultimas-Linhas($arquivo, $n) {
  try {
    $l = @(Get-Content $arquivo -ErrorAction Stop | Where-Object { $_.Trim() } | Select-Object -Last $n)
    return ($l -join ' | ')
  } catch { return '' }
}

# Roda o sync-daemon --descarregar e devolve o CODIGO DE SAIDA (0 tudo na nuvem, 1 falha, 2 linha
# recusada, 3 dado que nao sobe, 4 a nuvem recusou este servidor). O `$null = $proc.Handle` logo
# depois de iniciar e o que faz o ExitCode existir: no Windows PowerShell 5.1, sem ele o ExitCode
# de um Start-Process -PassThru vem VAZIO depois do WaitForExit(ms) - o instalador nunca
# reconheceu o resultado desta etapa e toda reinstalacao seguia "preservando o banco" sem saber
# por que (ERR-122, LIC-142). Devolve $null se mesmo assim o codigo nao vier.
function Rodar-Descarregar($nodeExe, $daemon, $pasta, $saida, $erros, $prazoMs) {
  $proc = Start-Process -FilePath $nodeExe -ArgumentList @("`"$daemon`"", '--descarregar') `
    -WorkingDirectory $pasta -PassThru -NoNewWindow `
    -RedirectStandardOutput $saida -RedirectStandardError $erros
  # Sem o Handle o codigo nao vem - e codigo que nao vem ja e tratado como "nao deu para saber"
  # (preserva o banco); por isso uma falha aqui nao derruba a instalacao.
  try { $null = $proc.Handle } catch { }
  if (-not $proc.WaitForExit($prazoMs)) {
    try { $proc.Kill() } catch {}
    throw ("tempo esgotado ({0} min)" -f [int]($prazoMs / 60000))
  }
  $proc.WaitForExit()  # garante o fim das saidas redirecionadas antes de ler o codigo
  return $proc.ExitCode
}

# Vagas de trava do Postgres da loja (ERR-132). A primeira carga do sync mexe em muitas linhas
# numa transacao so; com o padrao (64 por conexao) a tabela de travas esgotava ("out of shared
# memory") e o servidor nunca recebia a loja. 256 custa poucos MB de memoria compartilhada.
# Anexa ao postgresql.conf uma vez (marca); vale no proximo inicio do Postgres. $true = mudou.
function Garantir-TravasPostgres($pgData) {
  $conf = Join-Path $pgData 'postgresql.conf'
  if (-not (Test-Path $conf)) { return $false }
  $marca = '# === Regem: vagas de trava (ERR-132) ==='
  $txt = [IO.File]::ReadAllText($conf)
  if ($txt.Contains($marca)) { return $false }
  Add-Content -Path $conf -Value @('', $marca, 'max_locks_per_transaction = 256') -Encoding ascii
  return $true
}

# Script do node escrito pelo instalador: fica na RAIZ do backend (dali o node acha o pacote pg;
# na pasta TEMP o require('pg') falha) e le os argumentos a partir de process.argv[2] (o [1] e o
# proprio arquivo). Os dois erros juntos faziam o -Restaurar nunca marcar a restauracao.
function Novo-ScriptNode($prefixo, $conteudo) {
  $arq = Join-Path $root ("{0}-{1}.cjs" -f $prefixo, (Get-Random))
  Set-Content -Path $arq -Value $conteudo -Encoding ascii
  return $arq
}

# Os dados da loja chegaram ao banco local? A tela de entrada do servidor procura a loja pelo
# e-mail de quem trabalha nela - sem a loja e os usuarios a instalacao "concluia" e ninguem
# entrava (30/09/2026, ERR-132). Espera ate $minutos; devolve se a loja instalada chegou,
# quantos usuarios ela tem e, se o sync esta falhando (ou a restauracao falhou), o motivo.
function Conferir-DadosDaLoja($nodeExe, $dbUrl, $unidadeId, $minutos) {
  $js = @'
const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.argv[2], connectionTimeoutMillis: 8000 });
  await c.connect();
  const q = await c.query(
    `select exists(select 1 from unidade u join empresa e on e.id = u.tenant_id
                    where u.id::text = $1 and u.deleted_at is null) as loja,
            (select count(*)::int from colaborador c join unidade u on u.tenant_id = c.tenant_id
              where u.id::text = $1 and c.deleted_at is null) as usuarios`,
    [process.argv[3]]);
  let erro = null;
  const t = await c.query("select to_regclass('public.sync_state') is not null as tem");
  if (t.rows[0].tem) {
    const s = await c.query("select chave, valor from sync_state where chave in ('sync_falhando_desde', 'sync_ultimo_erro', 'restore_erro')");
    const v = Object.fromEntries(s.rows.map((r) => [r.chave, r.valor]));
    if (v.sync_falhando_desde) erro = v.sync_ultimo_erro || 'sincronizacao falhando';
    else if (v.restore_erro) erro = 'restauracao: ' + v.restore_erro;
  }
  await c.end();
  console.log(JSON.stringify({ loja: q.rows[0].loja, usuarios: q.rows[0].usuarios, erro }));
})().catch((e) => console.log(JSON.stringify({ loja: false, usuarios: 0, erro: 'banco local: ' + e.message })));
'@
  $arq = Novo-ScriptNode 'regem-conferir' $js
  $r = [pscustomobject]@{ loja = $false; usuarios = 0; erro = $null }
  try {
    $fim = (Get-Date).AddMinutes($minutos)
    while ($true) {
      $saida = $null
      try { $saida = (& $nodeExe $arq $dbUrl $unidadeId | Select-Object -Last 1) } catch { }
      if ($saida) { try { $r = $saida | ConvertFrom-Json } catch { } }
      if ($r.loja -and ($r.usuarios -gt 0)) { break }
      if ((Get-Date) -ge $fim) { break }
      Start-Sleep -Seconds 10
    }
  } finally { Remove-Item $arq -Force -ErrorAction SilentlyContinue }
  return $r
}

# F3a-2 — a loja JA tem servidor local em OUTRA maquina e a trava (reauth_ativo) esta
# ligada: o /instalar respondeu 403 reauthRequired. Move o edge p/ ESTA maquina com 2o
# fator (codigo por e-mail da conta OU app autenticador/TOTP). So o C&O, COM o codigo,
# autoriza — senha vazada sozinha nao clona o edge. Retorna a resposta do /confirmar
# (tem o syncToken NOVO; a maquina antiga cai em 401 no proximo sync) ou lanca erro claro.
function Reautorizar-Edge {
  param($CloudApi, $Payload, $Info)
  $api = $CloudApi.TrimEnd('/')
  Diga ""
  Diga "*** ESTA LOJA JA TEM UM SERVIDOR EDGE EM OUTRA MAQUINA ***"
  # 1) O assistente do instalador (regem-edge.iss) ja conferiu o codigo ANTES de copiar os
  #    arquivos: o move sai daqui sem pedir o codigo de novo (ERR-124). Sem codigo conferido
  #    (nuvem ou assistente antigos, janela de 2 h vencida), a nuvem responde 400 e o codigo
  #    e pedido aqui, como antes.
  # A loja deste servidor (3a linha do arquivo de credenciais, -UnidadeId ou a escolhida acima) vai nos tres pedidos: numa
  # empresa com servidor em 2+ lojas a nuvem precisa dela para saber QUAL servidor mover (sem ela, 400). So quando ha.
  $loja = ''
  if ($Payload.unidadeId) { $loja = ([string]$Payload.unidadeId).Trim() }
  $semCodigo = @{ email = $Payload.email; senha = $Payload.senha; fingerprint = $Payload.fingerprint }
  if ($loja) { $semCodigo.unidadeId = $loja }
  $resp = $null
  try {
    $resp = Invoke-RestMethod -Method Post -Uri ("{0}/provisionamento/reautorizar/confirmar" -f $api) `
      -ContentType "application/json" -Body ($semCodigo | ConvertTo-Json -Compress) -TimeoutSec 40
  } catch {
    $r = Resposta-DaNuvem $_
    Diga ("Nenhum codigo conferido no assistente ({0})" -f $r.Mensagem)
  }
  if ($resp -and $resp.syncToken) {
    Diga "Codigo de seguranca ja conferido no assistente: movendo a instalacao para este computador."
    return $resp
  }

  Diga "Para mover a instalacao para ESTE computador, confirme com um codigo de seguranca."
  $metodos = @($Info.metodos)
  $metodo = if ($Info.metodoPreferido) { $Info.metodoPreferido } else { 'email' }
  if (($metodos -contains 'totp') -and ($metodos -contains 'email')) {
    $op = Read-Host "Receber o codigo por [1] e-mail da conta ou [2] app autenticador? (1/2)"
    if ($op -eq '2') { $metodo = 'totp' } else { $metodo = 'email' }
  }
  $pedidos = 0
  $pedir = $true
  for ($volta = 1; $volta -le 20; $volta++) {
    if ($pedir) {
      $pedidos++
      $solBody = @{ email = $Payload.email; senha = $Payload.senha; fingerprint = $Payload.fingerprint; metodo = $metodo }
      if ($loja) { $solBody.unidadeId = $loja }
      try {
        $sol = Invoke-RestMethod -Method Post -Uri ("{0}/provisionamento/reautorizar/solicitar" -f $api) `
          -ContentType "application/json" -Body ($solBody | ConvertTo-Json -Compress) -TimeoutSec 40
      } catch {
        $r = Resposta-DaNuvem $_
        throw ("Nao consegui pedir o codigo de seguranca: {0}" -f $r.Mensagem)
      }
      if ($sol.metodo -eq 'totp') {
        Diga "Abra o app autenticador (Google Authenticator/Authy) da conta e pegue o codigo de 6 digitos."
      } else {
        Diga ("Enviei um codigo de 6 digitos para o e-mail da conta ({0}). Ele vale 10 minutos." -f $sol.destino)
        Diga "Se NAO foi voce que pediu isto, IGNORE - ninguem move o edge sem o codigo."
      }
      $pedir = $false
    }
    $codigo = (Read-Host "Digite o codigo de 6 digitos").Trim()
    $confBody = @{ email = $Payload.email; senha = $Payload.senha; fingerprint = $Payload.fingerprint; codigo = $codigo }
    if ($loja) { $confBody.unidadeId = $loja }
    $resp = $null
    $r = $null
    try {
      $resp = Invoke-RestMethod -Method Post -Uri ("{0}/provisionamento/reautorizar/confirmar" -f $api) `
        -ContentType "application/json" -Body ($confBody | ConvertTo-Json -Compress) -TimeoutSec 40
    } catch {
      $r = Resposta-DaNuvem $_
    }
    if ($resp -and $resp.syncToken) { return $resp }
    if (-not $r) { throw "Re-autorizacao nao concluida (a nuvem nao devolveu o token)." }
    # Codigo errado: a nuvem conta as tentativas (5 por codigo) - digita de novo.
    if ($r.Status -eq 401) { Diga ("{0} Tente de novo." -f $r.Mensagem); continue }
    # Codigo vencido (400) ou tentativas demais (403): oferece um codigo novo em vez de abortar.
    if (($r.Status -eq 400 -or $r.Status -eq 403) -and $pedidos -lt 4) {
      Diga $r.Mensagem
      $op = Read-Host "Enviar um codigo novo? (S/N)"
      if ($op -match '^\s*[sS]') { $pedir = $true; continue }
    }
    throw ("Re-autorizacao falhou: {0}" -f $r.Mensagem)
  }
  throw "Re-autorizacao nao concluida: tentativas demais. Rode o instalador de novo."
}

# Assinatura de codigo (rota interna): confia a CA de ASSINATURA do Regem em Root +
# TrustedPublisher, para o app/instalador assinado NAO cair em "editor desconhecido".
# O .pem e PUBLICO (so o certificado); a chave privada (.pfx) fica so com a
# distribuicao. Se o pacote veio SEM assinatura, o arquivo nao existe e pulamos.
function Confia-AssinaturaCA {
  $pem = Join-Path $PSScriptRoot 'code-signing-ca.pem'
  if (-not (Test-Path $pem)) { return }
  foreach ($store in @('Root', 'TrustedPublisher')) {
    try {
      Import-Certificate -FilePath $pem -CertStoreLocation ("Cert:\LocalMachine\{0}" -f $store) -ErrorAction Stop | Out-Null
    } catch {
      Diga ("Aviso: nao consegui confiar a CA de assinatura em {0}: {1}" -f $store, $_.Exception.Message)
    }
  }
  Diga "CA de assinatura do Regem confiada (publisher verificado nesta maquina)."
}

# EDGE-R1-74 (auditoria do edge, R1 do prompt unico): o -Limpar apagava o pgdata com Remove-Item -Recurse; com um arquivo
# preso (PG_VERSION aberto) a remocao era PARCIAL - o script avisava "nao removi", apagava o .env.local e declarava a
# instalacao anterior removida; o PG_VERSION que ficou fazia o passo do Postgres pular o initdb, com a senha do banco ja
# perdida. Agora a pasta anterior e AFASTADA INTEIRA por renomeacao - tudo ou nada: o Windows recusa renomear a pasta com
# um arquivo aberto dentro e nada sai do lugar (o mesmo "guardar ao lado" do ultimo recurso do passo do Postgres e a troca
# do CONJUNTO da atualizacao, V19). Devolve para onde ela foi ('' se nao existia); nao conseguiu = LANCA.
function Afastar-PastaAnterior([string]$Pasta) {
  if (-not (Test-Path -LiteralPath $Pasta)) { return '' }
  $destino = '{0}-removendo-{1}-{2}' -f $Pasta.TrimEnd('\'), (Get-Date -Format 'yyyyMMddHHmmss'), (Get-Random -Maximum 100000)
  [System.IO.Directory]::Move($Pasta, $destino)
  if (Test-Path -LiteralPath $Pasta) { throw ("a pasta {0} continua no lugar depois de afastada" -f $Pasta) }
  return $destino
}

# EDGE-R1-85, reteste (auditoria do Edge R4, PDF 5de9a416; a mesma regra do backup.ps1 e do atualizar.ps1): a copia final do
# banco antes da reinstalacao era guardada so pelo codigo 0 do pg_dump - o dump cortado virava "Copia final do banco guardada".
# Agora ela vale so depois da LEITURA INTEGRAL pelo pg_restore da mesma instalacao (todos os blocos, o roteiro no NUL, parando
# no primeiro erro). Devolve '' = leu inteira; texto = o motivo da recusa. O stderr redirecionado sob 'Stop' derrubaria o
# script no PowerShell 5.1 (ERR-1268): 'Continue' so durante a chamada.
function Ler-CopiaInteira([string]$PgRestore, [string]$Arquivo) {
  $ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    & $PgRestore --exit-on-error --file NUL $Arquivo 2>&1 | Out-Null
    $rc = $LASTEXITCODE
  } finally { $ErrorActionPreference = $ea }
  if ($rc -eq 0) { return '' }
  return "a copia nao passou na leitura integral do pg_restore (rc=$rc)"
}

# O -Limpar depois de os servicos pararem: o banco anterior (pgdata) sai INTEIRO antes de qualquer outra coisa ser apagada.
# Se nao sair, LANCA - a configuracao (.env.local), o banco e os servicos ficam no lugar (so parados) e a instalacao para (o trap
# mostra o motivo). Com o pgdata afastado: a pasta legada backup\, as backup-*, o .env.local e, por fim, a pasta afastada
# (o que nao der para apagar so ocupa disco - nao atrapalha o banco novo). Devolve a lista desses restos.
function Remover-BancoEConfiguracaoAnterior([string]$Base, [string]$Root, [string]$EnvAntigo) {
  $pgAntigo = Join-Path $Base 'pgdata'
  try { $pgAfastado = Afastar-PastaAnterior $pgAntigo }
  catch {
    throw ("a reinstalacao limpa parou: nao consegui afastar o banco anterior ({0}): {1} Nada foi apagado - a configuracao (.env.local), o banco e os servicos continuam no lugar (os servicos so foram parados). Feche o programa que usa essa pasta (ou reinicie o computador) e rode o instalador de novo." -f $pgAntigo, $_.Exception.Message)
  }
  $restos = New-Object System.Collections.Generic.List[string]
  $legado = Join-Path $Base 'backup'
  if (Test-Path -LiteralPath $legado) {
    try { Remove-Item -LiteralPath $legado -Recurse -Force -ErrorAction Stop } catch { $restos.Add($legado) }
  }
  foreach ($d in @(Get-ChildItem -LiteralPath $Root -Directory -Filter 'backup-*' -ErrorAction SilentlyContinue)) {
    try { Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction Stop } catch { $restos.Add($d.FullName) }
  }
  if ($EnvAntigo -and (Test-Path -LiteralPath $EnvAntigo)) {
    try { Remove-Item -LiteralPath $EnvAntigo -Force -ErrorAction Stop } catch { $restos.Add($EnvAntigo) }
  }
  if ($pgAfastado) {
    try { Remove-Item -LiteralPath $pgAfastado -Recurse -Force -ErrorAction Stop } catch { $restos.Add($pgAfastado) }
  }
  return $restos.ToArray()
}

Diga ("=== Regem Edge - instalacao automatica (modo: {0}) ===" -f $Modo)

# ---- FASE 0: verificacoes do ambiente + modo reinstalacao ----
# Torna a instalacao resiliente a estados anteriores (versao velha, install com erro,
# servicos rodando que travam os arquivos). Roda ELEVADO (o .iss tirou o runascurrentuser).
Diga "Fase 0: verificando o ambiente..."
$ehAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $ehAdmin) { throw "Rode como Administrador (o instalador deveria elevar sozinho)." }
Diga ("  Windows {0} | PowerShell {1} | processo {2}-bit | 64-bit OS: {3}" -f `
  [Environment]::OSVersion.Version, $PSVersionTable.PSVersion, $(if ([Environment]::Is64BitProcess) { 64 } else { 32 }), [Environment]::Is64BitOperatingSystem)
if (-not [Environment]::Is64BitOperatingSystem) {
  throw "Windows 32-bit nao e suportado (Postgres/Node embutidos sao x64). Use um Windows 64-bit."
}
# Instalacao anterior? (servicos ou pgdata) -> modo reinstalacao.
$svcRegem = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb', 'RegemEdgePg')
$reinstalacao = (Test-Path (Join-Path $base 'pgdata'))
foreach ($s in $svcRegem) { if (Get-Service -Name $s -ErrorAction SilentlyContinue) { $reinstalacao = $true } }
# Configuracao da instalacao anterior (vazia em maquina nova). Lida logo abaixo, ANTES do
# -Limpar apagar o .env.local: a reinstalacao na MESMA maquina mantem a chave de sessao e o
# webhook do WhatsApp (e o gen-cert mantem o certificado) - so maquina nova se reconfigura.
$envHerdado = @{}
if ($reinstalacao) {
  Diga "  Instalacao anterior detectada -> MODO REINSTALACAO."
  # Para os servicos para liberar os arquivos travados (dist/main.js, node_modules, edge-web.mjs...). Com a pasta DESTA
  # instalacao (-Base): os processos residuais saem pela regra da pasta do parar-servicos.ps1 (EDGE-R1-57) - antes o script
  # rodava com o padrao C:\regem-edge, qualquer que fosse a pasta instalada.
  $parar = Join-Path $root 'edge\parar-servicos.ps1'
  if (Test-Path $parar) {
    try { & powershell -ExecutionPolicy Bypass -NoProfile -File $parar -Base $base | Out-Null; Diga "  Servicos parados (arquivos liberados)." }
    catch { Diga "  (aviso) nao consegui parar todos os servicos: $($_.Exception.Message)" }
  }
  # Destrava o .env.local de uma versao anterior (ACL restrita) para poder reescrever.
  $envAntigo = Join-Path $root '.env.local'
  if (Test-Path $envAntigo) {
    try { & icacls $envAntigo /reset | Out-Null } catch {}
    try { & attrib -R $envAntigo 2>$null } catch {}
  }
  $envHerdado = Ler-EnvLocal $envAntigo
  if ($envHerdado.Count) { Diga ("  Configuracao anterior lida ({0} itens): o que identifica este servidor fica." -f $envHerdado.Count) }

  # -Limpar: REMOCAO TOTAL da instalacao anterior (nuke). Remove servicos+tarefas,
  # mata os processos presos (postgres/node) e APAGA o pgdata/backups/.env. Depois
  # segue como instalacao NOVA (initdb do zero). Os dados vem da nuvem pelo sync.
  # ANTES DE APAGAR: sobe para a nuvem o que so existe neste servidor. A reinstalacao limpa
  # parte da premissa de que tudo o que nasceu na loja ja subiu - e isso NAO vale para as
  # tabelas que entraram na lista de envio depois da versao instalada (documentos de
  # estoque, etiquetas, lotes...): elas nunca subiram, e apagar o banco as perderia.
  # O sync-daemon NOVO (ja copiado pelo instalador) roda em modo --descarregar contra o
  # banco ANTIGO e sai com 0 so se tudo chegou. Qualquer falha (sem internet, nuvem fora,
  # linha recusada) -> NAO apaga: segue como reinstalacao que preserva o banco, e as
  # migrations + a reconciliacao do sync atualizam os dados no lugar.
  # Banco antigo SEM a configuracao antiga: nao ha como conectar nele para provar que os
  # dados ja estao na nuvem. Antes este caso caia fora do bloco abaixo e o banco era
  # apagado sem nenhuma tentativa de salvar nada. Agora PRESERVA (o pior que acontece e
  # uma reinstalacao que mantem os dados; o contrario e perda definitiva).
  if ($Limpar -and (Test-Path (Join-Path $base 'pgdata')) -and (-not (Test-Path $envAntigo))) {
    Diga "  Existe um banco local, mas a configuracao antiga sumiu: NAO da para provar que os dados ja estao na nuvem."
    Diga "  O banco local NAO sera apagado: seguindo como reinstalacao que PRESERVA os dados."
    $Limpar = $false
  }

  if ($Limpar -and (Test-Path (Join-Path $base 'pgdata')) -and (Test-Path $envAntigo)) {
    Diga "  Enviando para a nuvem o que so existe neste servidor (antes de apagar o banco)..."
    $descarregou = $false
    # Stop + redirecionar stderr de nativo (2>$null) vira erro TERMINANTE no PS 5.1 (licao
    # do #457): neste bloco os nativos rodam com Continue e o resultado e lido pelo codigo.
    $eapAnterior = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      try { & sc.exe start RegemEdgePg 2>$null | Out-Null } catch {}
      $pgIsReady = Join-Path $base 'pgsql\bin\pg_isready.exe'
      $pronto = $false
      for ($i = 0; $i -lt 30; $i++) {
        if (Test-Path $pgIsReady) {
          & $pgIsReady -h localhost -p $PgPorta 2>$null | Out-Null
          if ($LASTEXITCODE -eq 0) { $pronto = $true; break }
        }
        Start-Sleep -Seconds 2
      }
      if (-not $pronto) { throw "o banco local nao respondeu" }
      $nodeExe = Join-Path $base 'node\node.exe'; if (-not (Test-Path $nodeExe)) { $nodeExe = 'node' }
      $daemon = Join-Path $root 'edge\sync-daemon.mjs'
      $saida = Join-Path $logDir 'descarregar.out.log'
      $erros = Join-Path $logDir 'descarregar.err.log'
      $codigoDescarga = Rodar-Descarregar $nodeExe $daemon $root $saida $erros 1800000
      if ($null -eq $codigoDescarga) {
        throw ("nao deu para saber o resultado do envio (veja {0})" -f $erros)
      }
      elseif ($codigoDescarga -eq 0) { $descarregou = $true }
      elseif ($codigoDescarga -eq 3) {
        # Enviou o que sobe, mas sobrou dado de tabela que NINGUEM sincroniza (NFC-e,
        # tarefa, checklist, vistoria, escala...). Apagar o banco seria perda definitiva.
        $lista = ''
        try { $lista = ((Get-Content $erros -ErrorAction SilentlyContinue) -join "`n") } catch {}
        if ($lista) { Diga $lista }
        throw "ha dado neste servidor que nao vai para a nuvem (veja a lista acima e $erros)"
      }
      elseif ($codigoDescarga -eq 4) {
        # A nuvem recusou a credencial ANTIGA desta maquina (o servidor da loja foi para outra
        # maquina, ou foi desativado): nada sobe com ela. Para na hora - antes eram 14 min de
        # tentativa linha a linha (ERR-123) - e o banco fica, para subir com a credencial nova.
        throw ("a nuvem recusou a credencial antiga deste computador - o servidor da loja pode estar em outra maquina ({0})" -f (Ultimas-Linhas $erros 2))
      }
      else { throw ("codigo de saida {0}: {1} (veja {2})" -f $codigoDescarga, (Ultimas-Linhas $erros 2), $erros) }
    } catch {
      Diga ("  (aviso) nao consegui enviar os dados locais para a nuvem: {0}" -f $_.Exception.Message)
    } finally {
      $ErrorActionPreference = $eapAnterior
    }
    if ($descarregou) {
      Diga "  Dados locais conferidos na nuvem."
      # Copia FINAL do banco antes de apagar (cifrada com DPAPI, em backups\ - pasta que o
      # -Limpar preserva; o backup diario a poda em 14 dias). A nuvem ja tem tudo, mas uma
      # reinstalacao sem nenhuma copia local nao tem volta se algo der errado depois.
      try {
        $eapD = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $urlAntiga = $null
        foreach ($l in (Get-Content $envAntigo -ErrorAction SilentlyContinue)) {
          if ($l -match '^\s*EDGE_DATABASE_URL\s*=\s*(.+)$') { $urlAntiga = $Matches[1].Trim() }
        }
        if ($urlAntiga -and $urlAntiga.StartsWith('enc:')) {
          Add-Type -AssemblyName System.Security
          $urlAntiga = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect(
            [Convert]::FromBase64String($urlAntiga.Substring(4)), $null, 'LocalMachine'))
        }
        $pgDumpExe = Join-Path $base 'pgsql\bin\pg_dump.exe'
        if ($urlAntiga -and (Test-Path $pgDumpExe)) {
          $dirBk = Join-Path $base 'backups'
          New-Item -ItemType Directory -Force $dirBk | Out-Null
          $tmpDump = Join-Path $env:TEMP ("regem-reinstalar-{0}.dump" -f (Get-Random))
          & $pgDumpExe --format=custom --file $tmpDump $urlAntiga 2>$null | Out-Null
          $dumpOkD = ($LASTEXITCODE -eq 0 -and (Test-Path $tmpDump))
          # EDGE-R1-85, reteste (R4): a copia so e guardada depois de o pg_restore da instalacao le-la INTEIRA; sem ele, fica
          # guardada mas dita NAO conferida (nunca "guardada" sem a ressalva); recusada, nao e guardada e o motivo vai ao log.
          $pgRestoreD = Join-Path $base 'pgsql\bin\pg_restore.exe'
          $recusaD = $null
          if ($dumpOkD -and (Test-Path $pgRestoreD)) { $recusaD = Ler-CopiaInteira $pgRestoreD $tmpDump }
          if ($recusaD) {
            Diga ("  (aviso) a copia final do banco NAO foi guardada: {0} - seguindo (os dados ja estao na nuvem)." -f $recusaD)
          } elseif ($dumpOkD) {
            Add-Type -AssemblyName System.Security
            $encD = [Security.Cryptography.ProtectedData]::Protect([IO.File]::ReadAllBytes($tmpDump), $null, 'LocalMachine')
            # Prefixo FORA do padrao 'db-*' de proposito: a retencao do backup diario
            # (backup.ps1, 14 dias) filtra 'db-*.dump.enc' e apagava tambem esta copia,
            # que e o unico seguro de uma reinstalacao. Esta nao e podada por idade.
            $destD = Join-Path $dirBk ("pre-reinstalacao-{0}.dump.enc" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
            [IO.File]::WriteAllBytes($destD, $encD)
            $notaD = if ($null -eq $recusaD) { ' - NAO conferida (sem o pg_restore nesta instalacao)' } else { ', lida inteira pelo pg_restore' }
            Diga ("  Copia final do banco guardada (cifrada): {0}{1}" -f (Split-Path $destD -Leaf), $notaD)
          } else { Diga "  (aviso) nao consegui a copia final do banco - seguindo (os dados ja estao na nuvem)." }
          Remove-Item $tmpDump -Force -ErrorAction SilentlyContinue
        }
      } catch { Diga ("  (aviso) copia final do banco: {0}" -f $_.Exception.Message) }
      finally { $ErrorActionPreference = $eapD }
    } else {
      Diga "  O banco local NAO sera apagado: seguindo como reinstalacao que PRESERVA os dados."
      try { & sc.exe stop RegemEdgePg 2>$null | Out-Null } catch {}
      $Limpar = $false
    }
  }

  if ($Limpar) {
    Diga "  -Limpar: REMOVENDO por completo a instalacao anterior (servicos, tarefas, banco)..."
    $nssmC = Join-Path $base 'nssm\nssm.exe'; if (-not (Test-Path $nssmC)) { $nssmC = 'nssm' }
    # 1) PARA as tarefas, os servicos e os processos que rodam DENTRO desta instalacao - pelo parar-servicos.ps1, a MESMA
    #    regra da pasta da Fase 0 (EDGE-R1-57: antes este ponto tinha um filtro proprio, "comeca com", que pegava a pasta
    #    irma de mesmo prefixo, C:\regem-edge-homolog).
    foreach ($t in @('RegemEdgeUpdate', 'RegemEdgeRollback')) {
      try { & schtasks /end /tn $t 2>$null | Out-Null } catch {}
    }
    if (Test-Path $parar) {
      try { & powershell -ExecutionPolicy Bypass -NoProfile -File $parar -Base $base | Out-Null }
      catch { Diga ("  (aviso) nao consegui parar todos os servicos: {0}" -f $_.Exception.Message) }
    }
    Start-Sleep -Seconds 3  # deixa os servicos morrerem e liberarem o pgdata
    # 2) O banco anterior sai INTEIRO, ou a instalacao PARA aqui sem apagar nada (EDGE-R1-74). Os servicos so sao removidos
    #    depois: se parar, a loja fica com a instalacao anterior inteira para rodar o instalador de novo.
    $restos = @(Remover-BancoEConfiguracaoAnterior $base $root $envAntigo)
    # 3) Banco afastado: remove servicos e tarefas (a instalacao limpa registra os dela).
    foreach ($s in $svcRegem) {
      try { & $nssmC remove $s confirm 2>$null | Out-Null } catch {}
      try { & sc.exe delete $s 2>$null | Out-Null } catch {}
    }
    foreach ($t in @('RegemEdgeUpdate', 'RegemEdgeRollback')) {
      try { & schtasks /delete /tn $t /f 2>$null | Out-Null } catch {}
    }
    foreach ($r in $restos) { Diga ("  (aviso) nao apaguei {0} - fica para apagar depois (nao atrapalha o banco novo)." -f $r) }
    Diga "  Instalacao anterior REMOVIDA. Seguindo com instalacao LIMPA (banco novo)."
    $reinstalacao = $false  # trata como instalacao NOVA (initdb do zero): o pgdata anterior ja nao esta no lugar
  }
}

# Roda nos DOIS modos (servidor e cliente): ambos abrem o app desktop assinado.
Confia-AssinaturaCA

# ---------------------------------------------------------------------------
# MODO CLIENTE (magro): nao instala Postgres/edge/sync/servicos. So configura a
# maquina para abrir o app do SERVIDOR na LAN em tela cheia (sensacao de app) e
# confia o certificado do Servidor. Toda a operacao roda no Servidor; este PC e
# so uma "casca". Pareamento (X-Terminal) e feito na 1a abertura, pelo codigo.
# ---------------------------------------------------------------------------
if ($Modo -eq 'cliente') {
  if (-not $ServidorHost) { throw "Modo cliente exige -ServidorHost <IP do Servidor Regem na LAN> (ex.: 192.168.0.10)" }
  $urlApp = "https://{0}:{1}" -f $ServidorHost, $PortaWeb
  Diga ("Servidor: {0}" -f $urlApp)

  # 1) Confia o certificado do Servidor (o edge serve o ca.pem em /ca.pem). Baixado pelo NODE do
  #    pacote: este PowerShell 5.1 nao tem -SkipCertificateCheck e o Invoke-WebRequest falhava SEMPRE -
  #    o PC cliente ficava sem confiar no Servidor e o atalho abria com "conexao nao segura" (ERR-249).
  #    Fica tambem na pasta do "Regem neste PC" (estacao\certs): o servico confere o servidor com ele
  #    mesmo sem impressora/pareamento (conexao PC <-> servidor, parte 2).
  $appCli = Split-Path $Raiz -Parent
  $dadosEst = Join-Path $appCli 'estacao'
  try {
    $nodeCli = Join-Path $appCli 'node\node.exe'
    if (-not (Test-Path $nodeCli)) {
      $c = Get-Command node -ErrorAction SilentlyContinue
      if ($c) { $nodeCli = $c.Source } else { throw "Node nao encontrado em $appCli\node" }
    }
    $eapCa = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $env:ESTACAO_RAIZ = $dadosEst
    # Cada linha como TEXTO: no PowerShell 5.1 a saida de erro do node vem embrulhada (CategoryInfo...).
    $saidaCa = (& $nodeCli (Join-Path $Raiz 'edge\estacao-impressao.mjs') '--baixar-ca' '--servidor' $ServidorHost 2>&1 | ForEach-Object { "$_" } | Out-String)
    $okCa = ($LASTEXITCODE -eq 0)
    Remove-Item Env:ESTACAO_RAIZ -ErrorAction SilentlyContinue
    $ErrorActionPreference = $eapCa
    $ca = Join-Path $dadosEst 'certs\servidor-ca.pem'
    if (-not $okCa -or -not (Test-Path $ca)) { throw (($saidaCa.Trim() -split "`r?`n") | Select-Object -Last 1) }
    Import-Certificate -FilePath $ca -CertStoreLocation Cert:\LocalMachine\Root -ErrorAction Stop | Out-Null
    Diga "Certificado do Servidor confiado (LocalMachine\Root) e guardado para o Regem neste PC."
  } catch {
    Diga ("Aviso: nao consegui baixar/confiar o ca.pem do Servidor ({0}). Confie manualmente se o navegador reclamar." -f $_.Exception.Message)
  }

  # 2) Atalho em tela cheia apontando pro Servidor (sensacao de app).
  #    Usa Edge/Chrome em modo --app --start-fullscreen. A casca Electron dedicada
  #    entra na Fase 6; ate la, o modo app do navegador ja da a experiencia.
  $browser = $null
  foreach ($c in @(
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
  )) { if (Test-Path $c) { $browser = $c; break } }

  if ($browser) {
    $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    $lnk = Join-Path $desktop "Regem.lnk"
    $ws = New-Object -ComObject WScript.Shell
    $s = $ws.CreateShortcut($lnk)
    $s.TargetPath = $browser
    # Direto no login (/entrar), como o atalho do servidor: a raiz "/" abria a pagina de apresentacao.
    $s.Arguments = ('--app="{0}/entrar" --start-fullscreen --no-first-run' -f $urlApp)
    # O icone do Regem (edge\regem.ico, gerado da marca do app); sem ele, o do navegador.
    $iconeRegem = Join-Path $Raiz 'edge\regem.ico'
    $s.IconLocation = if (Test-Path $iconeRegem) { "$iconeRegem,0" } else { $browser }
    $s.Description = "Regem (cliente) - $ServidorHost"
    $s.Save()
    Diga ("Atalho 'Regem' criado na area de trabalho -> {0}/entrar" -f $urlApp)
  } else {
    Diga "Aviso: Edge/Chrome nao encontrado. Instale um navegador e crie o atalho manualmente para $urlApp"
  }

  # 3) "Regem neste PC" (a estacao de impressao): o servico que mantem este PC ligado ao servidor da
  #    loja - acha o servidor quando o roteador troca o IP dele - e, com impressora, imprime os cupons
  #    dela. Vai em TODO PC cliente, mesmo sem impressora (decisao D1 do dono, 20/10/2026: -Estacao
  #    nao e mais preciso); o codigo so pareia a impressora. Falhar o codigo NAO para a instalacao do
  #    PC (o icone ao lado do relogio tem "Parear com codigo...") - vira aviso no fim.
  $temCodigo = [bool]($EstacaoArq -and (Test-Path $EstacaoArq))
  try {
    $verFile = Join-Path $root 'version.txt'
    $verEst = if (Test-Path $verFile) { (Get-Content $verFile -Raw).Trim() } else { '' }
    $saidaEst = & (Join-Path $PSScriptRoot 'instalar-estacao-impressao.ps1') -Raiz $Raiz -ServidorHost $ServidorHost -CodigoArq $EstacaoArq -Versao $verEst
    $fimEst = (@($saidaEst) | Select-Object -Last 1)
    Diga ("Regem neste PC (estacao): {0}" -f $fimEst)
    # IMP-R1-19: o servico instalado que nao subiu vem numa linha propria (antes do resultado do pareamento).
    $paradoEst = @($saidaEst) | Where-Object { "$_" -like 'SERVICO-PARADO*' } | Select-Object -First 1
    if ($paradoEst) {
      Avisar-Dono ("O Regem neste PC (estacao) foi instalado, mas " + ("$paradoEst" -replace '^SERVICO-PARADO:\s*', '') +
        ". Reinicie o computador; se continuar, mande esta mensagem ao suporte do Regem.")
    }
    # Sem codigo e sem pareamento anterior = PC sem impressora: nada a avisar.
    if ("$fimEst" -like 'SEM-PAREAMENTO*' -and $temCodigo) {
      $avisoEst = "A estacao de impressao foi instalada, mas ainda NAO esta pareada (" + ("$fimEst" -replace '^SEM-PAREAMENTO:\s*', '') + "). " +
        "Gere um codigo novo no Regem (Configuracoes > Equipamentos > Gerar codigo da estacao) e use 'Parear com codigo...' no icone ao lado do relogio."
      Avisar-Dono $avisoEst
    }
  } catch {
    $avisoEst = "O Regem neste PC (estacao) NAO foi instalado: " + $_.Exception.Message + ". O atalho do Regem funciona; rode o instalador de novo para tentar."
    Diga $avisoEst
    Avisar-Dono $avisoEst
  }

  # 4) Atalho "Regem - parear este PC" (parear sem reinstalar, pedido do dono de 22/10/2026): abre o "Parear com
  #    codigo..." do icone "Regem neste PC" (com o icone ja aberto, so o acorda). Area de trabalho e Menu Iniciar.
  try {
    $exeIcone = Join-Path $Raiz 'edge\bandeja\RegemEstacao.exe'
    if (Test-Path $exeIcone) {
      $wsP = New-Object -ComObject WScript.Shell
      $menuRegem = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Regem'
      New-Item -ItemType Directory -Path $menuRegem -Force -ErrorAction SilentlyContinue | Out-Null
      foreach ($pastaAtalho in @([Environment]::GetFolderPath('CommonDesktopDirectory'), $menuRegem)) {
        $sp = $wsP.CreateShortcut((Join-Path $pastaAtalho 'Regem - parear este PC.lnk'))
        $sp.TargetPath = $exeIcone
        $sp.Arguments = ('--raiz "{0}" --abrir parear' -f $dadosEst)
        $sp.IconLocation = "$exeIcone,0"
        $sp.Description = 'Parear este PC com um codigo novo do Regem, sem reinstalar'
        $sp.Save()
      }
      Diga "Atalho 'Regem - parear este PC' criado (area de trabalho e Menu Iniciar)."
    }
  } catch { Diga "Aviso: nao consegui criar o atalho 'Regem - parear este PC': $($_.Exception.Message)" }

  Diga "=== Cliente configurado. Abra o atalho 'Regem'. O pareamento e feito na 1a abertura (codigo de 6 digitos gerado no Servidor). ==="
  Set-Content -Path (Join-Path $logDir 'INSTALOU-OK.flag') -Value 'ok' -Encoding ascii -ErrorAction SilentlyContinue
  Stop-Transcript -ErrorAction SilentlyContinue | Out-Null
  return
}


# ---- 0.0) Credenciais via arquivo temporario (o instalador as escreve fora da
# linha de comando p/ NAO vazarem no log/transcript). Le e apaga imediatamente. ----
$fingerprintAssistente = ''
if ($CredFile -and (Test-Path $CredFile)) {
  try {
    $cred = @(Get-Content -Path $CredFile -Encoding Default)
    if ($cred.Count -ge 1 -and -not $Email)     { $Email = ([string]$cred[0]).Trim() }
    if ($cred.Count -ge 2 -and -not $Senha)     { $Senha = [string]$cred[1] }
    if ($cred.Count -ge 3 -and -not $UnidadeId) { $UnidadeId = ([string]$cred[2]).Trim() }
    # Identificacao desta maquina calculada pelo ASSISTENTE: o codigo da trava conferido la vale
    # so para ela. Conferida mais abaixo contra a deste script (ERR-124).
    if ($cred.Count -ge 4) { $fingerprintAssistente = ([string]$cred[3]).Trim() }
  } finally {
    # .NET e nao Remove-Item: no PowerShell 5.1 o Remove-Item falha com o caminho curto do TEMP
    # (C:\Users\USUARI~1\..., usuario com acento) e o arquivo com a senha ficava no disco (ERR-243).
    try { [System.IO.File]::Delete($CredFile) } catch { }
  }
  Diga "Credenciais do C&O carregadas (arquivo temporario removido)."
}

# ---- 0) Resolver ferramentas: preferir EMBUTIDAS (ao lado do app) ----
$nodeDir = Join-Path $base "node"          # node portatil (node.exe, npm.cmd)
$pgDir   = Join-Path $base "pgsql"         # postgres portatil (bin\initdb.exe, pg_ctl.exe...)
$nssm    = Join-Path $base "nssm\nssm.exe"
$embutido = @{ node = (Test-Path (Join-Path $nodeDir "node.exe")); pg = (Test-Path (Join-Path $pgDir "bin\pg_ctl.exe")); nssm = (Test-Path $nssm) }
if ($embutido.node) { $env:Path = $nodeDir + ';' + $env:Path; Diga 'Node: embutido' } else { Diga 'Node: do sistema' }
if ($embutido.pg)   { $env:Path = (Join-Path $pgDir 'bin') + ';' + $env:Path; Diga 'Postgres: embutido' } else { Diga 'Postgres: do sistema' }
if (-not $embutido.nssm) { $nssm = "nssm" }  # do PATH
$node = "node"

# ---- 0.1) Pre-flight: checa o ambiente e para cedo com mensagem clara ----
Diga "Verificando o ambiente..."
try { $null = Invoke-WebRequest -Uri "https://registry.npmjs.org/-/ping" -TimeoutSec 8 -UseBasicParsing }
catch { Diga "AVISO: internet nao respondeu (registry npm) - o npm ci pode falhar." }
& $node --version | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw "O Node nao executou. Instale o Microsoft Visual C++ Redistributable x64 (https://aka.ms/vs/17/release/vc_redist.x64.exe) e rode de novo."
}
if ($embutido.pg) {
  & (Join-Path $pgDir "bin\postgres.exe") --version | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "O Postgres embutido nao executou - falta runtime do Windows. Instale o Microsoft Visual C++ Redistributable x64 (https://aka.ms/vs/17/release/vc_redist.x64.exe) e rode o instalador de novo."
  }
}

# ---- 0.2) Pre-check de credenciais (self-service): valida o login/senha do C&O na
# NUVEM antes de instalar qualquer coisa. Falha rapido e claro se estiver errado,
# em vez de so descobrir la no fim (depois de Postgres, banco, migrations...).
if ($Email -and $Senha) {
  Diga "Conferindo o login do C&O na nuvem..."
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $code = $null
  try {
    $body = @{ email = $Email; senha = $Senha } | ConvertTo-Json -Compress
    $null = Invoke-RestMethod -Method Post -Uri ("{0}/auth/login" -f $CloudApi.TrimEnd('/')) -ContentType "application/json" -Body $body -TimeoutSec 20
    Diga "Login conferido - seguindo com a instalacao."
  } catch {
    try { $code = [int]$_.Exception.Response.StatusCode } catch {}
    if ($code -eq 401) { throw "E-mail ou senha invalidos. Confira os dados do C&O e rode o instalador de novo." }
    throw "Nao consegui validar o login na nuvem (a loja tem internet?). Detalhe: $($_.Exception.Message)"
  }
}

# ---- 0.5) Dependencias ANTES do Postgres (o passo do banco usa o modulo 'pg') ----
# O pacote ja vem com node_modules embutido (instalacao offline). So baixa se, por
# algum motivo, as dependencias nao vieram junto.
if (Test-Path (Join-Path $root "node_modules\pg")) {
  Diga "Dependencias ja embutidas - pulando download."
} else {
  Diga "Instalando dependencias (npm ci)... (precisa de internet)"
  & npm ci --omit=dev
  if ($LASTEXITCODE -ne 0) { throw "npm ci falhou (a loja tem internet?)." }
}

# ---- 1) Postgres local ----
$pgData = Join-Path $base "pgdata"
# Banco criado do ZERO nesta instalacao (maquina nova ou reinstalacao limpa): os dados da loja
# vem pela restauracao por arquivo (ver 3.5), nao pagina a pagina pelo sync (ERR-132).
$bancoNovo = $false
# Reinstalacao/atualizacao: se o pgdata JA existe, o initdb e pulado e a senha
# antiga continua valendo. Entao REUSA a senha do .env.local atual — senao a nova
# senha aleatoria nao bateria com o banco existente e a conexao quebraria.
$pgSenha = Rand 24
$envLocalPrev = Join-Path $root ".env.local"
if ((Test-Path (Join-Path $pgData "PG_VERSION")) -and (Test-Path $envLocalPrev)) {
  foreach ($l in Get-Content $envLocalPrev) {
    if ($l -match '^DATABASE_URL=(.+)$') {
      $valAntigo = $Matches[1].Trim()
      # A instalacao anterior pode ter cifrado o .env.local (DPAPI). Sem decifrar aqui, o
      # padrao nao casava, a senha antiga se perdia e a instalacao caia no reset de senha
      # (e, se ele falhasse, no ramo de recomecar do zero). Decifra best-effort.
      if ($valAntigo.StartsWith('enc:')) {
        try {
          Add-Type -AssemblyName System.Security
          $valAntigo = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect(
            [Convert]::FromBase64String($valAntigo.Substring(4)), $null, 'LocalMachine'))
        } catch { $valAntigo = '' }
      }
      if ($valAntigo -match '^postgresql://postgres:([^@]+)@') {
        $pgSenha = $Matches[1]
        Diga "Reinstalacao: reusando a senha do banco existente (.env.local)."
        break
      }
    }
  }
}
if ($embutido.pg) {
  if (-not (Test-Path (Join-Path $pgData "PG_VERSION"))) {
    Diga "Inicializando Postgres embutido em $pgData..."
    $pwfile = Join-Path $env:TEMP ("pgpw-{0}.txt" -f (Get-Random))
    Set-Content -Path $pwfile -Value $pgSenha -NoNewline -Encoding ascii
    # -k (--data-checksums): soma de verificacao de pagina → o Postgres detecta corrupcao
    # cedo (ja tivemos pgdata corrompido travando o daemon). So em instalacao NOVA; custo
    # ~2% de I/O, aceitavel no edge. Nao afeta reinstalacao (initdb e pulado).
    & (Join-Path $pgDir "bin\initdb.exe") -U postgres --pwfile=$pwfile -A md5 -E UTF8 --locale=C -k -D $pgData | Out-Null
    Remove-Item $pwfile -Force
    $null = Garantir-TravasPostgres $pgData
    $bancoNovo = $true
    # O postgres.exe se RECUSA a rodar como conta admin (Sistema Local). O servico
    # roda como "Servico de rede" (NetworkService = SID S-1-5-20, nao-admin) — igual
    # ao instalador oficial do Postgres. Ele precisa ser DONO/ter acesso ao pgdata
    # e ler os binarios do pgsql.
    icacls $pgData /setowner "*S-1-5-20" /T /C /Q | Out-Null
    icacls $pgData /grant "*S-1-5-20:(OI)(CI)F" /T /C /Q | Out-Null
    icacls $pgDir  /grant "*S-1-5-20:(OI)(CI)RX" /T /C /Q | Out-Null
    $pgArgs = '-D "' + $pgData + '" -p ' + $PgPorta
    & $nssm install RegemEdgePg (Join-Path $pgDir "bin\postgres.exe") $pgArgs | Out-Null
    & $nssm set RegemEdgePg ObjectName "NT AUTHORITY\NetworkService" "" | Out-Null
    & $nssm set RegemEdgePg Start SERVICE_AUTO_START | Out-Null
    # ROTACAO do log do Postgres: sem isto, o RegemEdgePg.err.log cresce sem limite
    # (chegou a 445 MB no incidente). AppRotateOnline corta a 10 MB mesmo com o servico
    # rodando. (O RegemEdgePg e registrado AQUI, nao no instalar-servicos.) A mesma funcao da
    # atualizacao (servicos-do-windows.ps1, EDGE-R2-18).
    Ajustar-ServicoPg $nssm $logDir
    $avisoServ = Texto-DasPendenciasDosServicos; if ($avisoServ) { Diga "  $avisoServ" }
    & $nssm start RegemEdgePg | Out-Null
    Start-Sleep -Seconds 2
    Diga "Postgres embutido: servico iniciado como Servico de rede (porta $PgPorta)."
  } else {
    # Reinstalacao: o pgdata ja existe. O instalador PARA o servico antes de copiar,
    # entao aqui garantimos que ele exista e esteja RODANDO de novo (antes so imprimia
    # uma mensagem -> Postgres ficava parado -> "Postgres nao respondeu").
    Diga "pgdata ja existe - reaproveitando o banco."
    if (-not (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue)) {
      $pgArgs = '-D "' + $pgData + '" -p ' + $PgPorta
      & $nssm install RegemEdgePg (Join-Path $pgDir "bin\postgres.exe") $pgArgs | Out-Null
      & $nssm set RegemEdgePg ObjectName "NT AUTHORITY\NetworkService" "" | Out-Null
      & $nssm set RegemEdgePg Start SERVICE_AUTO_START | Out-Null
    }
    # EDGE-R2-18: a rotacao do log vale TAMBEM para o RegemEdgePg que ja estava registrado (antes so o recem-criado a
    # recebia; o servico de uma instalacao antiga, preservado, seguia sem rotacao). Idempotente.
    Ajustar-ServicoPg $nssm $logDir
    $avisoServ = Texto-DasPendenciasDosServicos; if ($avisoServ) { Diga "  $avisoServ" }
    # Mais vagas de trava (ERR-132): so valem num Postgres (re)iniciado - para se estiver no ar.
    if (Garantir-TravasPostgres $pgData) {
      Diga "Postgres: mais vagas de trava para a sincronizacao (max_locks_per_transaction = 256)."
      $eapTravas = $ErrorActionPreference
      $ErrorActionPreference = 'Continue'
      try { & $nssm stop RegemEdgePg 2>$null | Out-Null } catch { } finally { $ErrorActionPreference = $eapTravas }
    }
    # ERR-1268: pelo Chamar-Nssm - o Postgres ja no ar ou demorando a subir faz o NSSM escrever no stderr, e o 2>$null com o
    # Stop do topo derrubava a instalacao aqui.
    [void](Chamar-Nssm $nssm start RegemEdgePg)
    Start-Sleep -Seconds 2
    Diga "Postgres embutido: servico (re)iniciado (porta $PgPorta)."
  }
} else {
  # Postgres do sistema: precisa da senha do superusuario. Tenta 'postgres' padrao;
  # se falhar, o tecnico informa via -PgSenha. Aqui assumimos o param ou 'postgres'.
  if (-not $PSBoundParameters.ContainsKey('PgSenha')) { $pgSenha = "postgres" }
}

# espera o Postgres aceitar conexao (ate ~30s)
$connPg = "postgresql://postgres:$pgSenha@localhost:$PgPorta/postgres"
$okPg = $false
foreach ($i in 1..15) {
  try { & $node -e "const{Client}=require('pg');new Client({connectionString:process.argv[1]}).connect().then(c=>c.end()).then(()=>process.exit(0)).catch(()=>process.exit(1))" $connPg; if ($LASTEXITCODE -eq 0) { $okPg = $true; break } } catch {}
  Start-Sleep -Seconds 2
}
# --- P0: banco local existe mas nao conectou (senha DPAPI que nao bate entre
# reinstalacoes). Senha perdida NAO torna o dado inacessivel -> RESETA a senha
# PRESERVANDO os dados: recarrega o pg_hba (trust) no servico que JA esta no ar
# (pg_ctl reload = SIGHUP; NAO para nem sobe outro Postgres -> nao trava a instalacao),
# reseta a senha via trust e volta pra md5. So recomeca do zero se ate isto falhar
# (banco de fato corrompido) -> bloco "ultimo recurso" abaixo. ---
if ((-not $okPg) -and $embutido.pg -and (Test-Path (Join-Path $pgData "PG_VERSION"))) {
  Diga "Banco local existe mas nao conectou - resetando a senha SEM apagar os dados."
  $hba = Join-Path $pgData "pg_hba.conf"
  $hbaBak = "$hba.regembak"
  $pgctl = Join-Path $pgDir "bin\pg_ctl.exe"
  $novaSenha = Rand 24
  $resetOk = $false
  try {
    # postgres precisa estar RODANDO p/ reload+auth (a reinstalacao ja sobe o servico).
    if (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue) { [void](Chamar-Nssm $nssm start RegemEdgePg); Start-Sleep -Seconds 2 }
    if (Test-Path $hba) { Copy-Item $hba $hbaBak -Force }
    Set-Content -Path $hba -Encoding ascii -Value @('local all all trust', 'host all all 127.0.0.1/32 trust', 'host all all ::1/128 trust')
    & $pgctl -D "$pgData" reload 2>$null | Out-Null
    Start-Sleep -Seconds 2
    # connect com TIMEOUT (nunca trava) e reseta a senha via trust.
    & $node -e "const{Client}=require('pg');const c=new Client({connectionString:'postgresql://postgres@localhost:'+process.argv[1]+'/postgres',connectionTimeoutMillis:8000,statement_timeout:8000});c.connect().then(()=>c.query('ALTER USER postgres PASSWORD '+String.fromCharCode(39)+process.argv[2]+String.fromCharCode(39))).then(()=>c.end()).then(()=>process.exit(0)).catch(()=>process.exit(1))" $PgPorta $novaSenha
    if ($LASTEXITCODE -eq 0) { $resetOk = $true }
  } catch {}
  # volta o pg_hba original (md5) e recarrega — SEMPRE (nao deixa trust ativo).
  if (Test-Path $hbaBak) { Move-Item $hbaBak $hba -Force; try { & $pgctl -D "$pgData" reload 2>$null | Out-Null } catch {} }
  if ($resetOk) {
    Diga "Senha do Postgres resetada - DADOS PRESERVADOS."
    $pgSenha = $novaSenha
    $connPg = "postgresql://postgres:$pgSenha@localhost:$PgPorta/postgres"
    $okPg = $true
  }
}

# Ultimo recurso: o reset preservador FALHOU -> comeca um banco NOVO, mas o antigo e
# GUARDADO AO LADO (renomeado), nunca apagado.
#
# Por que nao apaga mais: "nao conectou" NAO prova corrupcao. As causas comuns sao outro
# Postgres ocupando a 5432, servico que nao subiu, senha ilegivel ou binario de versao
# diferente recusando o pgdata - em todas elas os dados estao intactos e o apagamento era
# perda definitiva do que ainda nao tinha subido. Renomear custa disco; apagar custa a loja.
if ((-not $okPg) -and $embutido.pg -and (Test-Path (Join-Path $pgData "PG_VERSION"))) {
  Diga "Reset falhou - banco inacessivel. Guardando o banco antigo AO LADO e comecando um novo."
  try { & $nssm stop RegemEdgePg 2>$null | Out-Null } catch {}
  try { & $nssm remove RegemEdgePg confirm 2>$null | Out-Null } catch {}
  try { Get-CimInstance Win32_Process -Filter "name='postgres.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*$pgData*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } } catch {}
  Start-Sleep -Seconds 2
  $pgGuardado = "$pgData-inacessivel-{0}" -f (Get-Date -Format 'yyyyMMdd-HHmmss')
  try {
    Rename-Item -Path $pgData -NewName (Split-Path $pgGuardado -Leaf) -ErrorAction Stop
    Diga ("  Banco antigo guardado em: {0} (nao e apagado por nenhuma rotina)." -f $pgGuardado)
  } catch {
    # So chega aqui se ate renomear falhar (arquivo preso). Nao apaga: aborta e deixa o
    # operador decidir - melhor uma instalacao que falha do que um banco perdido.
    throw ("nao consegui nem conectar nem guardar o banco antigo ({0}). Nada foi apagado. Verifique se outro Postgres esta usando a porta {1} e tente de novo." -f $_.Exception.Message, $PgPorta)
  }
  $pgSenha = Rand 24
  $connPg = "postgresql://postgres:$pgSenha@localhost:$PgPorta/postgres"
  $pwfile = Join-Path $env:TEMP ("pgpw-{0}.txt" -f (Get-Random))
  Set-Content -Path $pwfile -Value $pgSenha -NoNewline -Encoding ascii
  # -k (--data-checksums): idem ao caminho de instalacao nova acima — detecta corrupcao
  # de pagina cedo. Este ramo ja recria o pgdata do zero (recuperacao), entao e seguro.
  & (Join-Path $pgDir "bin\initdb.exe") -U postgres --pwfile=$pwfile -A md5 -E UTF8 --locale=C -k -D $pgData | Out-Null
  Remove-Item $pwfile -Force
  $null = Garantir-TravasPostgres $pgData
  $bancoNovo = $true
  icacls $pgData /setowner "*S-1-5-20" /T /C /Q | Out-Null
  icacls $pgData /grant "*S-1-5-20:(OI)(CI)F" /T /C /Q | Out-Null
  icacls $pgDir  /grant "*S-1-5-20:(OI)(CI)RX" /T /C /Q | Out-Null
  if (-not (Get-Service -Name RegemEdgePg -ErrorAction SilentlyContinue)) {
    $pgArgs = '-D "' + $pgData + '" -p ' + $PgPorta
    & $nssm install RegemEdgePg (Join-Path $pgDir "bin\postgres.exe") $pgArgs | Out-Null
    & $nssm set RegemEdgePg ObjectName "NT AUTHORITY\NetworkService" "" | Out-Null
    & $nssm set RegemEdgePg Start SERVICE_AUTO_START | Out-Null
  }
  # Rotacao do log do Postgres tambem no servico que ja existia (EDGE-R2-18) - servicos-do-windows.ps1.
  Ajustar-ServicoPg $nssm $logDir
  $avisoServ = Texto-DasPendenciasDosServicos; if ($avisoServ) { Diga "  $avisoServ" }
  [void](Chamar-Nssm $nssm start RegemEdgePg)   # ERR-1268
  Start-Sleep -Seconds 2
  foreach ($i in 1..15) {
    try { & $node -e "const{Client}=require('pg');new Client({connectionString:process.argv[1]}).connect().then(c=>c.end()).then(()=>process.exit(0)).catch(()=>process.exit(1))" $connPg; if ($LASTEXITCODE -eq 0) { $okPg = $true; break } } catch {}
    Start-Sleep -Seconds 2
  }
}
if (-not $okPg) { throw "Postgres nao respondeu em localhost:$PgPorta. Verifique a instalacao/senha." }

Diga "Criando banco regem_local..."
& $node -e "const{Client}=require('pg');(async()=>{const c=new Client({connectionString:process.argv[1]});await c.connect();await c.query('create database regem_local').catch(()=>{});await c.end()})()" $connPg

# ---- 2) .env.local automatico ----
$jwt = Rand 40
# Reinstalacao na mesma maquina: mantem a chave de sessao. Antes toda reinstalacao gerava
# outra, e quem estava logado nos caixas tinha de entrar de novo.
if ($envHerdado.JWT_SECRET -and $envHerdado.JWT_SECRET.Length -ge 16) {
  $jwt = $envHerdado.JWT_SECRET
  Diga "Reinstalacao: mantendo a chave de sessao (quem estava logado continua logado)."
}
$ip =(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -match '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)' } | Select-Object -First 1).IPAddress
if (-not $ip) { $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne '127.0.0.1' } | Select-Object -First 1).IPAddress }
Diga "IP da LAN detectado: $ip"

# Self-service (G-4b): com e-mail/senha do C&O, a nuvem cria/reusa o equipamento
# servidor_local + ativa a licenca e devolve o SYNC_TOKEN. Sem token manual.
$fingerprint = FingerprintForte
if ($fingerprintAssistente -and $fingerprintAssistente -ne $fingerprint) {
  Diga "AVISO: a identificacao desta maquina no assistente difere da deste script - se a loja pedir o codigo de seguranca, ele sera pedido de novo nesta janela."
}
if ($Email -and $Senha) {
  Diga "Provisionando pela conta C&O (self-service)..."
  $payload = @{ email = $Email; senha = $Senha; fingerprint = $fingerprint }
  if ($UnidadeId) { $payload.unidadeId = $UnidadeId }
  try {
    $r = Provisionar-NaNuvem ("{0}/provisionamento/instalar" -f $CloudApi.TrimEnd('/')) ($payload | ConvertTo-Json -Compress)
    $SyncToken = $r.syncToken
    if ($r.unidadeId) { $UnidadeId = $r.unidadeId }
    Diga "Provisionado: sync token recebido e licenca ativada na nuvem."
  } catch {
    # Rede com MAIS DE UMA loja: a nuvem devolve a lista para escolhermos aqui,
    # em vez de exigir que a pessoa saiba o UUID da unidade de cor. Cada loja tem
    # cardapio/setores proprios e o sincronismo e por unidade - por isso importa.
    $falhaInstalar = Resposta-DaNuvem $_
    $escolha = $falhaInstalar.Json

    if ($escolha -and $escolha.reauthRequired) {
      # Maquina nova + trava ligada: 2o fator (e-mail/TOTP) move o edge p/ ca.
      $r = Reautorizar-Edge -CloudApi $CloudApi -Payload $payload -Info $escolha
      $SyncToken = $r.syncToken
      if ($r.unidadeId) { $UnidadeId = $r.unidadeId }
      Diga "Re-autorizado: instalacao movida para esta maquina (a antiga foi revogada)."
    }
    elseif ($escolha -and $escolha.escolhaUnidade -and $escolha.unidades) {
      Diga "Esta empresa tem mais de uma loja. Em qual delas este servidor esta sendo instalado?"
      $i = 1
      foreach ($u in $escolha.unidades) {
        $marca = if ($u.tipo -eq 'matriz') { ' (matriz)' } else { '' }
        Write-Host ("  [{0}] {1}{2}" -f $i, $u.nome, $marca)
        $i++
      }
      $sel = 0
      while ($sel -lt 1 -or $sel -gt $escolha.unidades.Count) {
        $entrada = Read-Host ("Digite o numero da loja (1-{0})" -f $escolha.unidades.Count)
        [int]::TryParse($entrada, [ref]$sel) | Out-Null
      }
      $UnidadeId = $escolha.unidades[$sel - 1].id
      Diga ("Loja escolhida: {0}" -f $escolha.unidades[$sel - 1].nome)

      $payload.unidadeId = $UnidadeId
      try {
        $r = Provisionar-NaNuvem ("{0}/provisionamento/instalar" -f $CloudApi.TrimEnd('/')) ($payload | ConvertTo-Json -Compress)
        $SyncToken = $r.syncToken
        Diga "Provisionado: sync token recebido e licenca ativada na nuvem."
      } catch {
        # Com a unidade escolhida, a nuvem pode agora pedir a re-autorizacao (maquina nova).
        $falha2 = Resposta-DaNuvem $_
        $e2 = $falha2.Json
        if ($e2 -and $e2.reauthRequired) {
          $r = Reautorizar-Edge -CloudApi $CloudApi -Payload $payload -Info $e2
          $SyncToken = $r.syncToken
          if ($r.unidadeId) { $UnidadeId = $r.unidadeId }
          Diga "Re-autorizado: instalacao movida para esta maquina (a antiga foi revogada)."
        } else {
          throw ("Falha no provisionamento self-service: {0}" -f $falha2.Mensagem)
        }
      }
    } else {
      throw ("Falha no provisionamento self-service: {0}" -f $falhaInstalar.Mensagem)
    }
  }
}
elseif ($AtivacaoToken) {
  # Modo manual: a licenca se ativa na NUVEM e com a confirmacao dela, antes de gravar a configuracao e subir os servicos -
  # como o self-service, que para quando a nuvem recusa (EDGE-R1-75). Antes ia, no fim, a API deste PC (404) e terminava
  # "instalado" com a licenca sem ativacao.
  Diga "Ativando a licenca na nuvem (modo manual)..."
  try { $idAtivacao = Ativar-LicencaNaNuvem $CloudApi $AtivacaoToken $fingerprint }
  catch { throw ("Falha na ativacao da licenca (modo manual): {0}" -f $_.Exception.Message) }
  Diga ("Licenca ativada na nuvem (ativacao {0})." -f $idAtivacao)
}
if (-not $UnidadeId) {
  Diga "AVISO: instalando sem unidade definida. Ajuste EDGE_UNIDADE_ID no .env.local se a empresa tiver mais de uma loja."
}
if (-not $SyncToken) { throw "Sem SYNC_TOKEN. Use -Email/-Senha (self-service) ou -SyncToken (manual)." }

$dbLocal = "postgresql://postgres:$pgSenha@localhost:$PgPorta/regem_local"
$certDir = Join-Path $root "edge\certs"
$envLocal = Join-Path $root ".env.local"
# Reinstalacao: uma versao anterior podia ter deixado o .env.local com ACL so-leitura
# (SYSTEM/Admin (R) + heranca removida). Sem isto, o Set-Content abaixo da "acesso
# negado" e a instalacao aborta ANTES do atalho/telemetria. Libera a escrita primeiro.
if (Test-Path $envLocal) {
  try { & icacls $envLocal /grant:r "*S-1-5-32-544:(F)" "SYSTEM:(F)" | Out-Null } catch {}
  try { & attrib -R $envLocal 2>$null } catch {}
}
# Versao REAL do pacote (o package.mjs grava version.txt). Antes ficava HARDCODED
# 1.6.0 aqui, o que deixava toda (re)instalacao reportando 1.6.0 mesmo com codigo novo.
$verFile = Join-Path $root 'version.txt'
$appVersion = if (Test-Path $verFile) { (Get-Content $verFile -Raw).Trim() } else { '0' }
Diga "Versao do pacote: $appVersion"
# Reinstalacao: se nao veio -OtpWebhookUrl, reusa o da instalacao anterior (nao perde a
# config do WhatsApp em modo local). Vem de $envHerdado, lido ANTES do -Limpar: a leitura
# antiga era feita aqui, depois que o -Limpar ja tinha apagado o .env.local - e o .exe passa
# -Limpar sempre, entao nunca achava.
if (-not $OtpWebhookUrl -and $envHerdado.OTP_WEBHOOK_URL) {
  $OtpWebhookUrl = $envHerdado.OTP_WEBHOOK_URL
  Diga "Reinstalacao: reusando OTP_WEBHOOK_URL da instalacao anterior."
}
$textoDoEnv = @"
# Gerado automaticamente pelo instalador do Regem Edge - nao editar a mao sem necessidade.
DATABASE_URL=$dbLocal
EDGE_DATABASE_URL=$dbLocal
JWT_SECRET=$jwt
PORT=$Porta
NODE_ENV=production
CORS_ORIGIN=*
EDGE_MODE=true
EDGE_UNIDADE_ID=$UnidadeId
APP_VERSION=$appVersion
EDGE_TLS_CERT=$certDir\server.crt
EDGE_TLS_KEY=$certDir\server.key
LICENSE_PUBLIC_KEY_B64=$LicensePublicKey
LICENSE_KID=k1
LICENSE_GRACE_DAYS=30
CLOUD_API=$CloudApi
SYNC_TOKEN=$SyncToken
OTP_WEBHOOK_URL=$OtpWebhookUrl
SYNC_INTERVAL_MS=60000
EDGE_CLIENTES=0
"@
# EDGE-R1-10 (auditoria do edge, 28/11/2026): gravado em ASCII, o caminho com acento (o certificado numa pasta "Usuario"
# com acento) virava "?" e o app nao achava o certificado. UTF-8 SEM BOM (o BOM viraria parte da 1a chave) - o mesmo que o
# atualizacao-comum.ps1 (Grava-AppVersion) e o proteger-env.ps1 usam, e o que o Node le.
[System.IO.File]::WriteAllText($envLocal, $textoDoEnv, (New-Object System.Text.UTF8Encoding($false)))
Diga ".env.local escrito."

# Fase 2 (padrão): cifra os segredos em repouso com DPAPI (blob não abre em outra
# máquina). O app decifra no boot. Desligar só p/ depurar com -SemProteger.
# IMPORTANTE: cifrar ANTES de trancar a ACL — o proteger-env REGRAVA o .env.local, e o
# processo do instalador (runascurrentuser) pode nao estar elevado; com a ACL ja
# restrita a Admin/SYSTEM ele levaria "acesso negado" (era o erro do proteger-env).
if (-not $SemProteger) {
  $proteger = Join-Path $root "edge\proteger-env.ps1"
  if (Test-Path $proteger) {
    try { & powershell -ExecutionPolicy Bypass -NoProfile -File $proteger -EnvFile $envLocal; Diga "Segredos do .env cifrados em repouso (DPAPI)." }
    catch { Diga "(aviso) nao consegui cifrar os segredos: $($_.Exception.Message)" }
  }
}

# PROTEÇÃO (Fase 1): trava a ACL do .env.local — só SYSTEM e Administradores leem.
# PULADA com -SemProteger: a ACL restrita (herança removida) foi suspeita de impedir a
# conta do serviço de LER os segredos e travar o sync. Sem hardening, o .env fica com
# herança normal (legível pela conta do serviço, qualquer que seja) — libera a operação.
if (-not $SemProteger) {
  try {
    # Full para SYSTEM (serviços) e Administradores (permite reinstalar/cifrar depois);
    # a heranca removida (/inheritance:r) tira os Usuarios comuns — que e a real protecao.
    # LE-4: NetworkService (S-1-5-20) recebe LEITURA — os serviços Node agora rodam sob
    # essa conta e precisam ler os segredos (que o DPAPI LocalMachine decifra na conta).
    & icacls $envLocal /inheritance:r /grant:r "SYSTEM:(F)" "*S-1-5-32-544:(F)" "*S-1-5-20:(R)" | Out-Null
    Diga "ACL do .env.local restrita (SYSTEM + Administradores + leitura NetworkService)."
  } catch { Diga "(aviso) nao consegui restringir a ACL do .env.local: $($_.Exception.Message)" }
} else {
  Diga "ACL do .env.local: mantida com heranca normal (-SemProteger / instalacao sem hardening)."
}

# ---- 3) migrations + certificado + servicos ----
# Passa a conexao em TEXTO PURO por env var — neste ponto a .env.local JA foi cifrada
# (DPAPI), e o apply-all-local leria a DATABASE_URL ilegivel, conectando como usuario do
# Windows -> "password authentication failed for user". Assim independe da cifragem/ordem.
$env:DATABASE_URL = $dbLocal
$env:EDGE_MODE = 'true'
Diga "Aplicando migrations..."; & $node "scripts\apply-all-local.mjs"; $mig = $LASTEXITCODE
Remove-Item Env:\DATABASE_URL -ErrorAction SilentlyContinue
if ($mig -ne 0) { throw "migrations falharam." }
# Mesma maquina: o gen-cert MANTEM o certificado em que os aparelhos da loja ja confiam e so
# gera outro quando ele nao serve mais (vencendo, IP que nao e mais desta maquina...), dizendo
# por que. A saida vai para o log da instalacao; sem certificado a API nao sobe, entao a falha
# para aqui em vez de terminar "instalado" com o HTTPS quebrado.
Diga "Certificado HTTPS local (IP detectado: $ip)..."
$saidaCert = & $node "edge\gen-cert.mjs" $ip
$rcCert = $LASTEXITCODE
foreach ($l in @($saidaCert)) { if ($l) { Diga "  $l" } }
if ($rcCert -ne 0) { throw "nao consegui gerar nem manter o certificado HTTPS local (gen-cert rc=$rcCert)." }
# Certificado TROCADO numa reinstalacao (havia um; o gen-cert diz "CERT-TROCADO: <motivo>"): os PCs da loja confiavam
# no anterior e passam a ver erro de certificado. Avisa o dono no fim, com o que fazer (parear sem reinstalar, 22/10/2026).
$certTrocado = @($saidaCert) | Where-Object { "$_" -like 'CERT-TROCADO:*' } | Select-Object -First 1
if ($certTrocado) {
  Avisar-Dono ("O certificado deste servidor foi trocado (" + ("$certTrocado" -replace '^CERT-TROCADO:\s*', '') + "). " +
    "Em cada PC da loja com o icone 'Regem neste PC' perto do relogio: botao direito > 'Parear com codigo...' (gere o codigo em " +
    "Configuracoes > Equipamentos > a estacao > Gerar codigo) - o PC volta a confiar no servidor. PC sem esse icone: rode o " +
    "RegemEdgeSetup.exe nele, no modo Cliente.")
}

# ---- Extrai o app do TAR (evita MAX_PATH) ----
# O web/ (Next standalone) vem no pacote como web.tar (1 arquivo) porque a copia
# arquivo-a-arquivo do Inno Setup DROPA em silencio os arquivos com caminho > 260
# do node_modules do next (MAX_PATH) -> "Cannot find module 'next'" e o RegemEdgeWeb
# cai em loop. O tar do Windows (bsdtar, System32\tar.exe) respeita caminhos longos.
$webTar = Join-Path $root 'web.tar'
$webDir = Join-Path $root 'web'
if (Test-Path $webTar) {
  Diga "Extraindo o app (web.tar -> web\)..."
  if (Test-Path $webDir) { Remove-Item $webDir -Recurse -Force -ErrorAction SilentlyContinue }
  New-Item -ItemType Directory -Force $webDir | Out-Null
  $tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path $tarExe)) { $tarExe = 'tar' }
  & $tarExe -xf $webTar -C $webDir
  if ($LASTEXITCODE -ne 0) { throw "Falha ao extrair web.tar (tar rc=$LASTEXITCODE)." }
  Remove-Item $webTar -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path (Join-Path $webDir 'node_modules\next'))) {
    throw "web extraido mas node_modules\next ausente - o app nao subiria."
  }
  Diga "App extraido (web\ pronto, next presente)."
} else {
  Diga "(aviso) web.tar nao encontrado no pacote - o app (RegemEdgeWeb) pode nao subir."
}

# -PortaApi vai junto: sem ele o instalar-servicos usava a PROPRIA default e abria o
# firewall numa porta que podia nao ser a que a API escuta (ver a checagem $PORTA_API_DO_APP).
Diga "Registrando servicos do Windows..."; & "$root\edge\instalar-servicos.ps1" -Raiz $root -Nssm $nssm -PortaWeb $PortaWeb -PortaApi $Porta

# ---- 3.5) restore assistido (-Restaurar): marca o pedido no estado local ----
# So grava a flag; quem faz o trabalho pesado (2 tempos: push pendente -> pull full
# da nuvem via /sync/restore, upsert por id) e o sync-daemon no proximo ciclo. Aqui
# tambem zeramos os cursores para forcar um pull COMPLETO (maquina nova = banco vazio).
# Banco criado do ZERO nesta instalacao pede a restauracao SOZINHO (ERR-132): o historico da
# loja vem num arquivo so, gravado com os vinculos desligados - pagina a pagina pelo sync, os
# itens chegavam antes dos pedidos e a primeira carga de uma loja grande entrava em laco. Loja
# nova (sem nada na nuvem) recebe um arquivo vazio: nao custa nada. O mesmo vale para o banco
# PRESERVADO que nao tem a loja instalada (primeira carga que nunca terminou - a maquina nova da
# loja piloto em 30/09): reinstalar tem de deixar o servidor com os dados da loja.
$semALoja = $false
if (-not $Restaurar -and -not $bancoNovo) { $semALoja = -not (Conferir-DadosDaLoja $node $dbLocal $UnidadeId 0).loja }
if ($Restaurar -or $bancoNovo -or $semALoja) {
  if ($Restaurar) { Diga "Restore assistido: marcando pedido de restauracao (o servidor puxa a nuvem no proximo ciclo)..." }
  elseif ($bancoNovo) { Diga "Banco novo: os dados da loja vem da nuvem pela restauracao por arquivo (primeira carga)..." }
  else { Diga "Os dados desta loja nao estao no banco local: pedindo a restauracao por arquivo..." }
  $jsRestore = @'
const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.argv[2] });
  await c.connect();
  await c.query('create table if not exists sync_state (chave text primary key, valor text)');
  const up = (k, v) => c.query(
    'insert into sync_state(chave,valor) values($1,$2) on conflict(chave) do update set valor=$2',
    [k, v]);
  await up('restaurar_solicitado', '1');
  await up('restaurando', '0');
  await up('pull_cursor', '1970-01-01T00:00:00Z');
  await up('restore_cursor', '1970-01-01T00:00:00Z');
  await c.query("delete from sync_state where chave='restaurado_em'");
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
'@
  $restoreFile = Novo-ScriptNode 'regem-restore' $jsRestore
  try {
    & $node $restoreFile $dbLocal
    if ($LASTEXITCODE -eq 0) { Diga "OK - restauracao solicitada. Acompanhe em /servidor (status da restauracao)." }
    else { Diga "AVISO: nao consegui marcar a restauracao. Dispare depois pelo app: /servidor -> Restaurar." }
  } finally { Remove-Item $restoreFile -ErrorAction SilentlyContinue }
}

# ---- 4) confiar o ca.pem NESTA maquina ----
# Sem as "Regem Edge CA" ANTIGAS deste servidor (ERR-307): todas tinham o mesmo nome e o mesmo numero de serie (01), e
# o Windows usava a errada - o icone do servidor recusava o certificado certo. So no servidor: num PC cliente (que pode
# ser de um tecnico, com varias lojas) nao se mexe. E confere DE VERDADE se o Windows confia, avisando o dono se nao.
$ca = Join-Path $certDir "ca.pem"
if (Test-Path $ca) {
  try {
    $tiradas = Confiar-CaDaLoja $ca (New-Object Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine'))
    if ($tiradas) { Diga ("  {0} CA(s) 'Regem Edge CA' antiga(s) tirada(s) do Windows deste computador." -f $tiradas) }
    Diga "ca.pem confiado nesta maquina."
  } catch { Diga "AVISO: nao consegui confiar o ca.pem automaticamente: $($_.Exception.Message)" }
  $semConfianca = Motivo-SemConfianca $certDir
  if ($semConfianca) {
    Diga "AVISO: $semConfianca"
    Avisar-Dono ("O Windows deste servidor nao confia no certificado do sistema ($semConfianca). Os outros PCs da loja " +
      "seguem funcionando; o navegador DESTE computador pode mostrar 'conexao nao segura'. Mande esta mensagem ao suporte do Regem.")
  } else { Diga "  O Windows deste computador confia no certificado do sistema." }
}

# ---- 5) health-check ----
# PS 5.1 NAO tem -SkipCertificateCheck. Aceita o cert local via callback + TLS 1.2.
# EDGE-R3-06 (auditoria do edge, rodada 3): o `{ $true }` NAO funcionava no PowerShell 5.1 - o .NET chama a conferencia do
# certificado noutro thread, sem Runspace ("Nao ha Runspace disponivel para executar scripts neste thread"): o /ping por
# HTTPS falhava SEMPRE (o "OK - API respondeu" vinha so do teste de porta) e as chamadas HTTPS seguintes (a telemetria do
# fim) tambem. Agora a conferencia e um delegate COMPILADO: o certificado proprio da loja so e aceito no proprio PC
# (localhost, 127.0.0.1, ::1); fora dele, so certificado valido.
function Confiar-NoLocal {
  try {
    if (-not ('RegemConfiaNoLocal' -as [type])) {
      Add-Type -TypeDefinition @'
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
public static class RegemConfiaNoLocal {
  public static bool Conferir(object remetente, X509Certificate cert, X509Chain cadeia, SslPolicyErrors erros) {
    if (erros == SslPolicyErrors.None) return true;
    HttpWebRequest req = remetente as HttpWebRequest;
    if (req == null) return false;
    string h = req.RequestUri.Host;
    return h == "localhost" || h == "127.0.0.1" || h == "[::1]" || h == "::1";
  }
  public static readonly RemoteCertificateValidationCallback Delegado = new RemoteCertificateValidationCallback(Conferir);
}
'@
    }
    [System.Net.ServicePointManager]::ServerCertificateValidationCallback = [RegemConfiaNoLocal]::Delegado
    return $true
  } catch { return $false }
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not (Confiar-NoLocal)) { Diga "  (aviso) nao consegui preparar a conferencia do certificado local - o teste da API pode cair na porta TCP." }
# Tenta o /ping real (HTTPS). Se o TLS do PS 5.1 falhar com o cert local, cai para
# um teste de porta TCP (o servico esta aceitando conexao = no ar).
# Desde set/2026 o /ping confere o BANCO: 503 com "banco":false quer dizer API de pe e
# Postgres fora. Antes isso caia no teste de porta TCP e voltava "OK - API respondeu" -
# a instalacao terminava dizendo que estava tudo certo com o banco fora. Agora o 503 e
# tratado como FALHA explicita, e o teste de porta so vale quando nem houve resposta HTTP
# (caso do TLS do PS 5.1 com o certificado local).
# EDGE-R3-06 (auditoria do edge, rodada 3): o 500 e o 404 caiam no teste de porta e voltavam
# "OK - API respondeu". Agora, havendo resposta HTTP, so o 200 vale (o status fica em
# $script:StatusDoPing para a mensagem); o teste de porta so roda quando NAO houve resposta
# HTTP, e volta 'tcp' (a porta aceita conexao), nunca "a API respondeu".
# Devolve 'ok' (200), 'tcp' (sem resposta HTTP, porta aberta) ou 'falha'.
$script:StatusDoPing = $null
function Testa-Ping($porta) {
  try {
    $r = Invoke-WebRequest -Uri ("https://localhost:{0}/api/v1/ping" -f $porta) -TimeoutSec 5 -UseBasicParsing
    if ([int]$r.StatusCode -eq 200) { $script:StatusDoPing = 200; return 'ok' }
    $script:StatusDoPing = [int]$r.StatusCode
    return 'falha'
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $script:StatusDoPing = [int]$resp.StatusCode
      if ($script:StatusDoPing -eq 503) {
        Diga "  (aviso) a API respondeu, mas o BANCO local esta fora (503 no /ping)."
      }
      return 'falha'
    }
  }
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $c.Connect('localhost', [int]$porta)
    $ok = $c.Connected
    $c.Close()
    if ($ok) { return 'tcp' }
  } catch { }
  return 'falha'
}
function Testa-Porta($porta) {
  try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('localhost', [int]$porta); $ok = $c.Connected; $c.Close(); return $ok } catch { return $false }
}
# A frase do fim do teste da API (EDGE-R3-06): "respondeu" so com o 200; a porta aberta sem
# resposta HTTP e "conectividade TCP"; o status recusado aparece na frase.
function Mensagem-DoPing($okPing, $soTcp, $status, $porta, $pastaLog) {
  if ($okPing) { return ("OK - API respondeu (porta {0})." -f $porta) }
  if ($soTcp) { return ("AVISO: a porta {0} aceita conexao (conectividade TCP), mas o /ping nao respondeu por HTTPS daqui - confira a API pelo navegador; logs em {1}." -f $porta, $pastaLog) }
  if ($status) { return ("AVISO: a API (porta {0}) respondeu HTTP {1} no /ping (o esperado e 200); veja os logs em {2}." -f $porta, $status, $pastaLog) }
  return ("AVISO: API (porta {0}) ainda nao respondeu; veja os logs em {1}." -f $porta, $pastaLog)
}
$okPing = $false
$soTcp = $false
foreach ($i in 1..15) {
  Start-Sleep -Seconds 2
  $resPing = Testa-Ping $Porta
  if ($resPing -eq 'ok') { $okPing = $true; break }
  if ($resPing -eq 'tcp') { $soTcp = $true; break }
}
Diga (Mensagem-DoPing $okPing $soTcp $script:StatusDoPing $Porta $logDir)
# EDGE-R4-06 (auditoria do edge, rodada 4): o fim do instalador dizia "OK - app no ar" so porque a PORTA do app aceitava
# conexao - com a pagina respondendo HTTP 200 e com ela respondendo 500 a frase era a mesma. Agora consulta uma PAGINA da
# interface (/entrar, a do atalho "Regem (servidor local)") pelo MESMO endereco que a loja usa (https://localhost:<porta>,
# com a conferencia do certificado local do Confiar-NoLocal), com espera delimitada: "app no ar" so com o 200 e a pagina com
# conteudo; a porta aberta sem pagina tem frase propria (como o /ping da API, EDGE-R3-06). Devolve 'ok', 'vazia' (200 sem
# conteudo), 'falha' (respondeu outro status - fica em $script:StatusDoApp), 'tcp' (sem resposta HTTP, porta aberta) ou
# 'fechada'.
$script:StatusDoApp = $null
function Testa-App($porta) {
  $script:StatusDoApp = $null
  try {
    $r = Invoke-WebRequest -Uri ("https://localhost:{0}/entrar" -f $porta) -TimeoutSec 10 -UseBasicParsing
    $script:StatusDoApp = [int]$r.StatusCode
    if ($script:StatusDoApp -ne 200) { return 'falha' }
    if ("$($r.Content)".Trim().Length -eq 0) { return 'vazia' }
    return 'ok'
  } catch {
    $resp = $_.Exception.Response
    if ($resp) { $script:StatusDoApp = [int]$resp.StatusCode; return 'falha' }
  }
  if (Testa-Porta $porta) { return 'tcp' }
  return 'fechada'
}
# A frase do fim do teste do app (EDGE-R4-06): "no ar" so com a pagina; cada falha diz o que se viu.
function Mensagem-DoApp($res, $status, $porta, $pastaLog) {
  if ($res -eq 'ok') { return ("OK - app no ar (porta {0}): a pagina de entrada respondeu." -f $porta) }
  if ($res -eq 'vazia') { return ("AVISO: a porta {0} do app responde, mas a pagina de entrada veio VAZIA; veja o log RegemEdgeWeb.err.log em {1}." -f $porta, $pastaLog) }
  if ($res -eq 'falha') { return ("AVISO: o app (porta {0}) respondeu HTTP {1} na pagina de entrada (o esperado e 200); veja o log RegemEdgeWeb.err.log em {2}." -f $porta, $status, $pastaLog) }
  if ($res -eq 'tcp') { return ("AVISO: a porta {0} do app aceita conexao, mas a pagina de entrada nao respondeu por HTTPS daqui - confira o app pelo navegador; veja o log RegemEdgeWeb.err.log em {1}." -f $porta, $pastaLog) }
  return ("AVISO: app (porta {0}) ainda nao subiu; veja o log RegemEdgeWeb.err.log em {1}." -f $porta, $pastaLog)
}
# O app (Next) pode levar um tempo para subir atras do proxy (502 "App iniciando"): tenta ate 60 s, para no primeiro 'ok'.
$resApp = 'fechada'
$fimApp = (Get-Date).AddSeconds(60)
do {
  $resApp = Testa-App $PortaWeb
  if ($resApp -eq 'ok') { break }
  Start-Sleep -Seconds 3
} while ((Get-Date) -lt $fimApp)
Diga (Mensagem-DoApp $resApp $script:StatusDoApp $PortaWeb $logDir)

# ---- 6) a licenca do modo manual (-AtivacaoToken) ja foi ativada NA NUVEM no passo 2 (EDGE-R1-75); o self-service ativa
# no provisionamento. ----

# ---- 6.5) atalhos na area de trabalho ----
# Atalhos LOCAIS por modo de operacao (o operador abre direto na tela da loja e
# ganha o "conceito de local") + um atalho de NUVEM como escape hatch (se o PC do
# servidor estiver fora quando o aparelho liga, abre-se por este).
try {
  $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
  # Navegador para abrir em modo APP + TELA CHEIA (sem abas/barra = cara de programa).
  # Edge existe sempre no Win10/11; Chrome se instalado. Sem nenhum: cai no .url simples.
  $navegador = $null
  foreach ($c in @(
      "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
      "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
      "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
      "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe")) {
    if (Test-Path $c) { $navegador = $c; break }
  }
  $wshell = New-Object -ComObject WScript.Shell
  # Cria em DOIS lugares: area de trabalho publica + pasta "Regem" no Menu Iniciar
  # (assim aparece na busca/Iniciar do Windows, com cara de app instalado).
  $startDir = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Regem'
  New-Item -ItemType Directory -Path $startDir -Force -ErrorAction SilentlyContinue | Out-Null
  # O icone do Regem (edge\regem.ico, gerado da marca do app frontend/src/app/icon.svg) em todos os
  # atalhos; sem o arquivo, o do navegador (como antes).
  $iconeRegem = Join-Path $Raiz 'edge\regem.ico'
  $temIcone = Test-Path $iconeRegem
  function Atalho($nome, $url) {
    foreach ($dir in @($desktop, $startDir)) {
      if ($navegador) {
        $p = Join-Path $dir ($nome + ".lnk")
        $sc = $wshell.CreateShortcut($p)
        $sc.TargetPath = $navegador
        $sc.Arguments  = "--app=$url --start-fullscreen"
        $sc.IconLocation = if ($temIcone) { "$iconeRegem,0" } else { $navegador }
        $sc.Save()
      } else {
        $p = Join-Path $dir ($nome + ".url")
        $linhaIcone = if ($temIcone) { "IconFile=$iconeRegem`r`n" } else { '' }
        Set-Content -Path $p -Encoding ascii -Value "[InternetShortcut]`r`nURL=$url`r`n${linhaIcone}IconIndex=0"
      }
    }
    Diga "Atalho: $nome -> $url (Area de trabalho + Menu Iniciar)"
  }
  $baseLocal = "https://localhost:$PortaWeb"
  # O atalho principal abre DIRETO no login (/entrar). No edge a empresa/unidade
  # ja foram fixadas na instalacao, entao /entrar pula a etapa do e-mail e cai no
  # usuario+senha (com nome/logo da loja); se ja estiver logado, salta pro app.
  # Sem isso, a raiz "/" mostraria a landing de marketing pedindo um clique extra.
  Atalho "Regem (servidor local)" "$baseLocal/entrar"
  Atalho "Regem PDV (local)"      "$baseLocal/pdv"
  Atalho "Regem KDS (local)"      "$baseLocal/kds"
  Atalho "Regem Ponto (local)"    "$baseLocal/terminal/ponto"
  Atalho "Regem Garcom (local)"   "$baseLocal/garcom"
  Atalho "Regem (nuvem)"          "https://app.dmsregem.com/entrar"
} catch { Diga "AVISO: nao consegui criar os atalhos na area de trabalho: $($_.Exception.Message)" }

# AFINACAO do Postgres local. O afinar-postgres.ps1 existia, era copiado para a loja e
# NUNCA era executado por ninguem: todas as lojas rodavam com a configuracao de fabrica
# (work_mem 4MB, vacuum a 20% de lixo, log de checkpoint a cada 5 min engordando o disco).
# So ajustes que recarregam por SIGHUP e NAO alocam memoria compartilhada - o Postgres nao
# corre risco de nao subir. Idempotente (o proprio script marca o bloco) e best-effort.
try {
  $afinar = Join-Path $root 'edge\afinar-postgres.ps1'
  if ((Test-Path $afinar) -and $embutido.pg) {
    & powershell -ExecutionPolicy Bypass -NoProfile -File $afinar -PgData $pgData -PgBin (Join-Path $pgDir 'bin') | Out-Null
    Diga "Postgres local afinado (memoria de consulta, vacuum mais frequente, menos log)."
  }
} catch { Diga "(aviso) nao consegui afinar o Postgres: $($_.Exception.Message)" }

# Fase 4: backup diario cifrado (DPAPI) do banco local, com retencao. Tarefa agendada
# como SYSTEM as 03:00. Restauracao local; DR entre-maquinas usa a nuvem (ver roadmap §5).
try {
  $bkScript = Join-Path $root 'edge\backup.ps1'
  if (Test-Path $bkScript) {
    $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "{0}" -Raiz "{1}"' -f $bkScript, $root)
    $trg = New-ScheduledTaskTrigger -Daily -At 3am
    # -StartWhenAvailable: restaurante costuma DESLIGAR o PC ao fechar. Sem isto o Windows
    # simplesmente PULA a execucao das 03:00 e nao a recupera - a loja passava meses sem
    # backup nenhum e ninguem ficava sabendo. Com isto, roda assim que a maquina liga.
    # -DontStopOnIdleEnd e a bateria: a tarefa nao pode ser cancelada por ociosidade nem
    # ignorada num notebook fora da tomada (o padrao do Windows ignora em bateria).
    $cfgBk = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd `
               -ExecutionTimeLimit (New-TimeSpan -Minutes 60) `
               -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName 'RegemEdgeBackup' -Action $act -Trigger $trg -Settings $cfgBk -RunLevel Highest -User 'SYSTEM' -Force | Out-Null
    Diga "Backup diario cifrado registrado (RegemEdgeBackup, 03:00, recupera execucao perdida)."
  }
} catch { Diga "(aviso) nao registrei o backup agendado: $($_.Exception.Message)" }

# HORA CERTA (ERR-618, 1.30.16): o servidor decide conflito pela hora e a loja piloto rodava com o relogio do CMOS, 9 s
# atrasado e sem nunca sincronizar. Liga a sincronizacao pela internet (a.ntp.br, b.ntp.br) e sincroniza agora.
# Best-effort, como a afinacao do Postgres: sem internet no momento, o servico tenta de novo sozinho.
try {
  $horaCerta = Join-Path $root 'edge\hora-certa.ps1'
  if (Test-Path $horaCerta) {
    $saidaHora = (& powershell -ExecutionPolicy Bypass -NoProfile -File $horaCerta | Out-String).Trim()
    Diga ("Hora certa ligada (a.ntp.br, b.ntp.br, de hora em hora). " + (($saidaHora -split "`n") | Select-Object -Last 1))
  }
} catch { Diga "(aviso) nao consegui ligar a hora certa: $($_.Exception.Message)" }

# Os dados da loja chegaram? So entao a instalacao esta pronta para uso: a tela de entrada do
# servidor procura a loja e os usuarios no banco local (ERR-132 - em 30/09 o instalador disse
# "concluida" com o banco vazio e ninguem entrava). Nao chegaram em 5 min: a instalacao fica
# (servicos no ar, o sync segue tentando), mas o instalador AVISA o motivo e manda para a
# Telemetria da distribuicao - ninguem precisa abrir log na maquina.
Diga "Conferindo se os dados da loja chegaram ao servidor local (ate 5 min)..."
$dados = Conferir-DadosDaLoja $node $dbLocal $UnidadeId 5
if ($dados.loja -and ($dados.usuarios -gt 0)) {
  Diga ("Dados da loja recebidos: {0} usuario(s)." -f $dados.usuarios)
} else {
  $motivo = if ($dados.erro) { "a sincronizacao com a nuvem esta falhando: $($dados.erro)" } else { 'a primeira sincronizacao ainda nao terminou' }
  $aviso = "O Regem foi instalado, mas os dados da loja ainda nao chegaram a este servidor ($motivo). A distribuicao do Regem ja foi avisada; o servidor continua tentando sozinho."
  Diga "AVISO: $aviso"
  Avisar-Dono $aviso
  # Telemetria COM o nome da loja: a rota autenticada pelo token do servidor tira a loja do
  # token. Sem ela (token recusado, rede), vai pela rota publica da instalacao, sem a loja.
  $cloudBase = $CloudApi.TrimEnd('/')
  $fp = $null; try { $fp = FingerprintForte } catch { }
  $foi = $false
  try {
    $corpoAviso = @{ origem = 'update'; nivel = 'error'; tipo = 'install_aviso'; mensagem = $aviso; versao = $appVersion; unidadeId = $UnidadeId; fingerprint = $fp; contexto = @{ modo = $Modo; usuarios = $dados.usuarios } } | ConvertTo-Json -Compress -Depth 4
    Invoke-RestMethod -Method Post -Uri "$cloudBase/edge/telemetria" -Headers @{ 'x-sync-token' = $SyncToken } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpoAviso)) -TimeoutSec 15 | Out-Null
    $foi = $true
  } catch { }
  if (-not $foi) {
    try {
      $corpoPub = @{ tipo = 'install_aviso'; erro = ("Loja {0}: {1}" -f $UnidadeId, $aviso); fingerprint = $fp; modo = $Modo } | ConvertTo-Json -Compress
      Invoke-RestMethod -Method Post -Uri "$cloudBase/edge/telemetria/erro" -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpoPub)) -TimeoutSec 15 | Out-Null
    } catch { }
  }
}

Diga ""
Diga "==================== CONCLUIDO ===================="
Diga "App (abra aqui): https://${ip}:$PortaWeb  (ou https://regem.local:$PortaWeb)"
Diga "API (interna):   https://${ip}:$Porta"
Diga "Nos aparelhos clientes (KDS/PDV/Ponto): confie o arquivo $ca e aponte o navegador para o endereco do app acima."
Diga "Log completo: $log"
Set-Content -Path (Join-Path $logDir 'INSTALOU-OK.flag') -Value 'ok' -Encoding ascii -ErrorAction SilentlyContinue

# LE-8 (blindagem de ACL do codigo/chave) foi ADIADA — no teste de campo a manipulacao
# de ACL (icacls /inheritance:r) corrompeu o filesystem em reinstalacoes (pastas backup-*
# negando ate Admin; servicos SYSTEM saindo com codigo 1 por perda de acesso). O baseline
# nao mexe mais em ACL do codigo; a blindagem (com LE-4/LE-5) entra na rodada testada, com
# os grants na ordem certa e teste em instalacao real. Ver docs/seguranca-remediacao.

Stop-Transcript -ErrorAction SilentlyContinue | Out-Null
