# confiar-certificado.ps1
# Instala o certificado da CA local do Regem no repositorio "Autoridades de
# Certificacao Raiz Confiaveis" deste Windows, para o aparelho (KDS/PDV/ponto)
# abrir o servidor local por HTTPS sem o aviso de "nao seguro".
#
# Uso mais facil: clique com o botao direito no arquivo > "Executar com o
# PowerShell" e aceite o aviso de administrador. Ou pelo terminal:
#     .\confiar-certificado.ps1 -Servidor 192.168.0.10
#
# -Servidor: IP ou nome do PC servidor na rede (o instalador mostrou). Se vazio,
#            usa regem.local. -Porta: padrao 3001.
#
# Observacao: no PC do proprio servidor isso ja e feito pelo instalador. Este
# script e para os OUTROS aparelhos Windows da loja. Em tablets Android nao ha
# como automatizar (limitacao do sistema) - use a aba "Como funciona".

param(
  [string]$Servidor = "regem.local",
  [int]$Porta = 3001
)

$ErrorActionPreference = "Stop"

# 1) Exige administrador (addstore -Root precisa). Reinicia elevado se preciso.
$souAdmin = ([Security.Principal.WindowsPrincipal] `
  [Security.Principal.WindowsIdentity]::GetCurrent() `
).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $souAdmin) {
  Write-Host "Pedindo permissao de administrador..."
  Start-Process powershell -Verb RunAs -ArgumentList `
    "-ExecutionPolicy Bypass -File `"$PSCommandPath`" -Servidor $Servidor -Porta $Porta"
  return
}

Write-Host "Regem - confiar certificado do servidor $Servidor`:$Porta" -ForegroundColor Cyan

# 2) Baixa o ca.pem do servidor. O cert ainda NAO e confiavel, entao o download
#    precisa aceitar o certificado do servidor da loja. PS 5.1 NAO tem -SkipCertificateCheck.
#    EDGE-R3-06 (auditoria do edge, rodada 3, 30/11/2026): o `{ $true }` NAO roda no PowerShell 5.1 - o .NET confere o
#    certificado noutro thread, sem Runspace - e o download falhava SEMPRE ("A conexao subjacente estava fechada"): este
#    script nunca funcionou nos PCs da loja. Agora a conferencia e um delegate COMPILADO, que aceita so o certificado
#    emitido pela CA local do Regem ("Regem Edge CA"); e o arquivo baixado so vai para a Raiz Confiavel se for essa CA (V71).
function Preparar-DownloadDaCa {
  try {
    if (-not ('RegemConfiaNaCaDaLoja' -as [type])) {
      Add-Type -TypeDefinition @'
using System;
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
public static class RegemConfiaNaCaDaLoja {
  public static bool Conferir(object remetente, X509Certificate cert, X509Chain cadeia, SslPolicyErrors erros) {
    if (erros == SslPolicyErrors.None) return true;
    if (cert == null) return false;
    foreach (string parte in cert.Issuer.Split(',')) {
      if (string.Equals(parte.Trim(), "CN=Regem Edge CA", StringComparison.OrdinalIgnoreCase)) return true;
    }
    return false;
  }
  public static readonly RemoteCertificateValidationCallback Delegado = new RemoteCertificateValidationCallback(Conferir);
}
'@
    }
    [Net.ServicePointManager]::ServerCertificateValidationCallback = [RegemConfiaNaCaDaLoja]::Delegado
    return $true
  } catch { return $false }
}

# O arquivo baixado so serve se for a CA do Regem: certificado de AUTORIDADE com o nome "Regem Edge CA".
function Conferir-CaBaixada([string]$arquivo) {
  try {
    $ca = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList $arquivo
  } catch { return "o arquivo baixado nao e um certificado" }
  $nomeOk = $false
  foreach ($parte in $ca.Subject.Split(',')) { if ($parte.Trim() -ieq 'CN=Regem Edge CA') { $nomeOk = $true } }
  if (-not $nomeOk) { return "o certificado baixado nao e a CA do Regem ($($ca.Subject))" }
  $ehAutoridade = $false
  foreach ($ext in $ca.Extensions) {
    if ($ext -is [System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension] -and $ext.CertificateAuthority) { $ehAutoridade = $true }
  }
  if (-not $ehAutoridade) { return "o certificado baixado nao e de autoridade (CA)" }
  return $null
}

$destino = Join-Path $env:TEMP "regem-ca.crt"
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $antigoCb = [Net.ServicePointManager]::ServerCertificateValidationCallback
  if (-not (Preparar-DownloadDaCa)) { throw "nao consegui preparar a conferencia do certificado do servidor" }
  $url = "https://$Servidor`:$Porta/ca.pem"
  Write-Host "Baixando $url ..."
  Invoke-WebRequest -Uri $url -OutFile $destino -UseBasicParsing
  $problema = Conferir-CaBaixada $destino
  if ($problema) { Remove-Item $destino -ErrorAction SilentlyContinue; throw $problema }
} catch {
  Write-Host "Falha ao baixar o certificado: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Confira se o servidor esta ligado e o IP/nome esta certo." -ForegroundColor Yellow
  Read-Host "Enter para sair"
  return
} finally {
  [Net.ServicePointManager]::ServerCertificateValidationCallback = $antigoCb
}

# 3) Instala no repositorio Raiz Confiavel da maquina.
Write-Host "Instalando o certificado..."
$saida = & certutil.exe -addstore -f Root $destino 2>&1
if ($LASTEXITCODE -ne 0) {
  Write-Host "certutil falhou:" -ForegroundColor Red
  Write-Host $saida
  Read-Host "Enter para sair"
  return
}

Remove-Item $destino -ErrorAction SilentlyContinue
Write-Host ""
Write-Host "Pronto! Este aparelho ja confia no servidor Regem." -ForegroundColor Green
Write-Host "Feche e abra o navegador; o aviso de 'nao seguro' some." -ForegroundColor Green
Read-Host "Enter para sair"
