# Envia bytes CRUS (ESC/POS) para uma impressora instalada no Windows, pelo NOME,
# usando o spooler em modo RAW (winspool WritePrinter). NAO usa GDI/Out-Printer, entao
# os comandos ESC/POS (negrito, fonte dupla, corte) chegam intactos a impressora.
# Uso: powershell -File raw-print.ps1 -PrinterName "EPSON TM-T20" -FilePath C:\...\job.bin
#
# Codigo de saida (IMP-R1-08, auditoria de Impressao, 28/11/2026):
#   0 = o Windows confirmou o trabalho inteiro;
#   3 = ENTREGA INCERTA: os bytes chegaram inteiros ao spooler, mas o fim da pagina ou do documento
#       falhou - quem chama conta a via como saida e avisa "confira a via" (nao repete sozinho);
#   outro = nao saiu; o trabalho comecado e ABORTADO no spooler (nada pela metade fica na fila).
# Antes: a escrita parcial (WritePrinter com menos bytes) e a falha do fim do documento davam "ok",
# e o trabalho que falhava no meio ficava no spooler.
param(
  [Parameter(Mandatory = $true)][string]$PrinterName,
  [Parameter(Mandatory = $true)][string]$FilePath
)
$ErrorActionPreference = 'Stop'
$bytes = [System.IO.File]::ReadAllBytes($FilePath)

Add-Type @"
using System;
using System.Runtime.InteropServices;

// O que o envio usa do spooler (o de verdade e o winspool; o teste usa um falso).
public interface IRegemSpooler {
  bool IniciarDoc();
  bool IniciarPagina();
  bool Escrever(byte[] dados, int n, out int escritos);
  bool FimPagina();
  bool FimDoc();
  bool Abortar();
  int UltimoErro();
}

public class RegemRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, ref DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool AbortPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);

  private class Winspool : IRegemSpooler {
    private readonly IntPtr h;
    public Winspool(IntPtr h) { this.h = h; }
    public bool IniciarDoc() {
      DOCINFO di = new DOCINFO();
      di.pDocName = "Regem";
      di.pDataType = "RAW";
      return StartDocPrinter(h, 1, ref di);
    }
    public bool IniciarPagina() { return StartPagePrinter(h); }
    public bool Escrever(byte[] dados, int n, out int escritos) { return WritePrinter(h, dados, n, out escritos); }
    public bool FimPagina() { return EndPagePrinter(h); }
    public bool FimDoc() { return EndDocPrinter(h); }
    public bool Abortar() { return AbortPrinter(h); }
    public int UltimoErro() { return Marshal.GetLastWin32Error(); }
  }

  // 0 = confirmado; 3 = bytes entregues inteiros, fim nao confirmado (entrega incerta).
  // Excecao = nao saiu; o trabalho comecado e abortado no spooler.
  public static int Enviar(IRegemSpooler s, byte[] data) {
    if (!s.IniciarDoc()) throw new Exception("StartDocPrinter falhou: " + s.UltimoErro());
    bool entregue = false;
    try {
      if (!s.IniciarPagina()) throw new Exception("StartPagePrinter falhou: " + s.UltimoErro());
      int feito = 0;
      while (feito < data.Length) {
        byte[] resto = data;
        if (feito > 0) {
          resto = new byte[data.Length - feito];
          Array.Copy(data, feito, resto, 0, resto.Length);
        }
        int escritos;
        if (!s.Escrever(resto, resto.Length, out escritos))
          throw new Exception("WritePrinter falhou com " + feito + " de " + data.Length + " bytes entregues: " + s.UltimoErro());
        if (escritos <= 0)
          throw new Exception("WritePrinter nao avancou (" + feito + " de " + data.Length + " bytes entregues)");
        feito += escritos;
      }
      entregue = true;
    } finally {
      if (!entregue) s.Abortar();
    }
    bool pagina = s.FimPagina();
    bool doc = s.FimDoc();
    return (pagina && doc) ? 0 : 3;
  }

  public static int Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero))
      throw new Exception("OpenPrinter falhou (impressora '" + printer + "' nao encontrada?): " + Marshal.GetLastWin32Error());
    try {
      return Enviar(new Winspool(h), data);
    } finally {
      ClosePrinter(h);
    }
  }
}
"@

$codigo = [RegemRawPrinter]::Send($PrinterName, $bytes)
if ($codigo -eq 3) {
  [Console]::Error.WriteLine('ENTREGA-INCERTA: a impressora recebeu o cupom inteiro, mas o Windows nao confirmou o fim do trabalho - confira a via')
  exit 3
}
exit 0
