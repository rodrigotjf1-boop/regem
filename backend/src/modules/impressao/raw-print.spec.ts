import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A IMPRESSORA USB PELO SPOOLER DO WINDOWS (edge/raw-print.ps1 — IMP-R1-08, auditoria de Impressão, 28/11/2026): a escrita
// parcial (WritePrinter com menos bytes) e a falha do fim da página/documento davam "ok", e o trabalho que falhava no meio
// ficava no spooler. Agora: escreve até o último byte (ou falha e ABORTA o trabalho começado); bytes inteiros com o fim não
// confirmado saem com o código 3 — "confira a via" (o servidor, a estação e o agente contam a via como saída e não repetem).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const RAW = join(EDGE, 'raw-print.ps1');
jest.setTimeout(120_000);

const PS = 'powershell.exe';
const temPs = process.platform === 'win32' && spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn('raw-print.spec: sem o Windows PowerShell — a execução do raw-print.ps1 fica PULADA');
const comPs = temPs ? it : it.skip;

// O spooler falso (sem `using`: entra DEPOIS do código do raw-print.ps1, na mesma compilação).
const FALSO = `
public class RegemSpoolerFalso : IRegemSpooler {
  public int[] Escritas = new int[0];
  public bool FalhaDoc, FalhaPagina, FalhaFimPagina, FalhaFimDoc;
  public System.Collections.Generic.List<string> Chamadas = new System.Collections.Generic.List<string>();
  public int Recebidos;
  private int i;
  public bool IniciarDoc() { Chamadas.Add("doc"); return !FalhaDoc; }
  public bool IniciarPagina() { Chamadas.Add("pagina"); return !FalhaPagina; }
  public bool Escrever(byte[] dados, int n, out int escritos) {
    Chamadas.Add("escrever:" + n + "@" + dados[0]);
    int x = i < Escritas.Length ? Escritas[i] : -1;
    i++;
    if (x < 0) { escritos = 0; return false; }
    escritos = System.Math.Min(x, n);
    Recebidos += escritos;
    return true;
  }
  public bool FimPagina() { Chamadas.Add("fimpagina"); return !FalhaFimPagina; }
  public bool FimDoc() { Chamadas.Add("fimdoc"); return !FalhaFimDoc; }
  public bool Abortar() { Chamadas.Add("abortar"); return true; }
  public int UltimoErro() { return 1167; }
}`;

const ROTEIRO = [
  'param([string]$Script)',
  "$ErrorActionPreference = 'Stop'",
  '$t = $null; $e = $null',
  '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$t, [ref]$e)',
  "$cmd = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type' }, $true)",
  "if (-not $cmd) { throw 'Add-Type nao encontrado no raw-print.ps1' }",
  '$fonte = $cmd.CommandElements[1].Value',
  "$falso = [System.IO.File]::ReadAllText((Join-Path (Split-Path $MyInvocation.MyCommand.Path) 'falso.cs'))",
  'Add-Type -TypeDefinition ($fonte + "`r`n" + $falso)',
  'function Cenario($nome, [scriptblock]$prepara) {',
  '  $s = New-Object RegemSpoolerFalso',
  '  & $prepara $s',
  '  $dados = [byte[]](0..9)',
  '  try { $r = "" + [RegemRawPrinter]::Enviar($s, $dados) } catch { $r = "erro: " + $_.Exception.GetBaseException().Message }',
  '  Write-Output ($nome + "|" + $r + "|" + ($s.Chamadas -join ",") + "|" + $s.Recebidos)',
  '}',
  'Cenario "inteiro" { param($s) $s.Escritas = @(10) }',
  'Cenario "parcial" { param($s) $s.Escritas = @(4, 6) }',
  'Cenario "falhaNoMeio" { param($s) $s.Escritas = @(4, -1) }',
  'Cenario "semAvanco" { param($s) $s.Escritas = @(0) }',
  'Cenario "fimDocFalha" { param($s) $s.Escritas = @(10); $s.FalhaFimDoc = $true }',
  'Cenario "fimPaginaFalha" { param($s) $s.Escritas = @(10); $s.FalhaFimPagina = $true }',
  'Cenario "paginaFalha" { param($s) $s.FalhaPagina = $true }',
  'Cenario "docFalha" { param($s) $s.FalhaDoc = $true }',
].join('\r\n');

describe('raw-print.ps1 — o envio pelo spooler do Windows (IMP-R1-08)', () => {
  let pasta = '';
  let c: Record<string, { r: string; chamadas: string[]; recebidos: number }> = {};
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'regem-raw-print-'));
    if (!temPs) return;
    writeFileSync(join(pasta, 'falso.cs'), FALSO, 'utf8');
    writeFileSync(join(pasta, 'roteiro.ps1'), ROTEIRO, 'utf8');
    const p = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(pasta, 'roteiro.ps1'), '-Script', RAW], { encoding: 'utf8' });
    if (p.status !== 0) throw new Error(`PowerShell saiu com ${p.status}: ${p.stdout}\n${p.stderr}`);
    for (const linha of p.stdout.split(/\r?\n/).filter(Boolean)) {
      const [nome, r, chamadas, recebidos] = linha.split('|');
      c[nome] = { r, chamadas: chamadas ? chamadas.split(',') : [], recebidos: Number(recebidos) };
    }
  });
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  comPs('IMP-R1-08: tudo de uma vez → 0; escrita parcial → continua do byte certo até o fim', () => {
    expect(c.inteiro).toEqual({ r: '0', chamadas: ['doc', 'pagina', 'escrever:10@0', 'fimpagina', 'fimdoc'], recebidos: 10 });
    expect(c.parcial).toEqual({ r: '0', chamadas: ['doc', 'pagina', 'escrever:10@0', 'escrever:6@4', 'fimpagina', 'fimdoc'], recebidos: 10 });
  });

  comPs('IMP-R1-08: falhou no meio ou não avançou → erro e o trabalho começado é ABORTADO (sem fechar o documento)', () => {
    expect(c.falhaNoMeio.r).toMatch(/^erro: WritePrinter falhou com 4 de 10 bytes/);
    expect(c.falhaNoMeio.chamadas).toEqual(['doc', 'pagina', 'escrever:10@0', 'escrever:6@4', 'abortar']);
    expect(c.semAvanco.r).toMatch(/^erro: WritePrinter nao avancou/);
    expect(c.semAvanco.chamadas).toContain('abortar');
    expect(c.paginaFalha.r).toMatch(/^erro: StartPagePrinter falhou: 1167/);
    expect(c.paginaFalha.chamadas).toEqual(['doc', 'pagina', 'abortar']);
    expect(c.docFalha.r).toMatch(/^erro: StartDocPrinter falhou/);
    expect(c.docFalha.chamadas).toEqual(['doc']); // nada começou: nada a abortar
  });

  comPs('IMP-R1-08: bytes inteiros e o fim da página ou do documento falhou → 3 (entrega incerta), fechando os dois', () => {
    expect(c.fimDocFalha).toEqual({ r: '3', chamadas: ['doc', 'pagina', 'escrever:10@0', 'fimpagina', 'fimdoc'], recebidos: 10 });
    expect(c.fimPaginaFalha.r).toBe('3');
    expect(c.fimPaginaFalha.chamadas.slice(-2)).toEqual(['fimpagina', 'fimdoc']);
  });

  comPs('o script inteiro no PowerShell 5.1: impressora que não existe → sai com erro (nunca 0 nem 3), sem imprimir nada', () => {
    const bin = join(pasta, 'job.bin');
    writeFileSync(bin, Buffer.from('teste'));
    const p = spawnSync(
      PS,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', RAW, '-PrinterName', `Regem-nao-existe-${Date.now()}`, '-FilePath', bin],
      { encoding: 'utf8' },
    );
    expect(p.status).not.toBe(0);
    expect(p.status).not.toBe(3);
    // o PowerShell quebra a mensagem do erro na largura do console ("OpenPrinter\n falhou") — junta os espaços antes de comparar
    expect((p.stderr + p.stdout).replace(/\s+/g, ' ')).toMatch(/OpenPrinter falhou/);
  });

  it('o fim do script: o código 3 sai com ENTREGA-INCERTA na saída de erro; o resto é 0; .ps1 em ASCII (V19)', () => {
    const s = readFileSync(RAW, 'utf8');
    expect(s).toMatch(/\$codigo = \[RegemRawPrinter\]::Send\(\$PrinterName, \$bytes\)/);
    expect(s).toMatch(/if \(\$codigo -eq 3\) \{[\s\S]*ENTREGA-INCERTA[\s\S]*exit 3\s*\}\s*exit 0/);
    expect(/[^\x00-\x7f]/.test(s)).toBe(false);
  });
});

describe('quem chama o raw-print.ps1 lê o código 3 como "saiu, confira a via" (IMP-R1-08)', () => {
  let r: any;
  beforeAll(() => {
    const p = spawnSync(process.execPath, [join(__dirname, 'raw-print.cenarios.mjs')], { encoding: 'utf8', timeout: 30_000 });
    if (p.status !== 0) throw new Error(`cenários falharam: ${p.stderr || p.error}`);
    r = JSON.parse(p.stdout.trim().split('\n').pop()!);
  });

  it('resultadoDoRawPrint: 0 saiu; 3 saiu incerta com o aviso; outro não saiu com a saída de erro', () => {
    expect(r.incertaE3).toBe(true);
    expect(r.ok).toEqual({ saiu: true, incerta: false });
    expect(r.incerta).toMatchObject({ saiu: true, incerta: true });
    expect(r.incerta.detalhe).toMatch(/confira se a via saiu/);
    expect(r.falhou).toEqual({ saiu: false, erro: 'OpenPrinter falhou (impressora nao encontrada?): 1801' });
    expect(r.falhouSemTexto.erro).toBe('powershell saiu com código 1');
    expect(r.morto.saiu).toBe(false);
  });

  it('IMP-R1-18: os nomes das impressoras do Windows chegam inteiros com acento (base64 do UTF-8)', () => {
    expect(r.nomes).toEqual(['Impressora Térmica Ção', 'EPSON TM-T20']);
    if (process.platform === 'win32') expect(r.doPowershell).toEqual({ status: 0, nomes: ['Impressora Térmica Ção', 'EPSON TM-T20'] });
  });

  const ler = (arq: string) => readFileSync(join(EDGE, arq), 'utf8');
  it('IMP-R1-18: a estação e o agente listam pelo comando em base64 e leem pelo nomesDasImpressoras', () => {
    for (const arq of ['estacao-impressao.mjs', 'print-agent.mjs']) {
      const s = ler(arq);
      expect(s).toMatch(/'-Command', LISTAR_IMPRESSORAS_PS\]/);
      expect(s).toMatch(/code === 0 \? nomesDasImpressoras\(out\) : null/);
      expect(s).not.toMatch(/Get-Printer \| Select-Object -ExpandProperty Name/);
    }
  });
  it('servidor da loja: a via incerta conta como saída e anota "sem resposta" com o aviso (não limpa o aviso no fim)', () => {
    const s = ler('impressao-daemon.mjs');
    // IMP-R2-09: a leitura do código 3 é UMA, no envio com prazo do escpos.mjs, e os três programas a usam.
    expect(ler('escpos.mjs')).toMatch(/const r = resultadoDoRawPrint\(code, err\);\s*r\.saiu \? resolve\(r\) : reject\(new Error\(r\.erro\)\);/);
    expect(s).toMatch(/enviarRawWindows\(\{ ps1: RAW_PS1, dispositivo, buffer \}\)/);
    expect(s).toMatch(/const w = await enviarWindows\(job\.dispositivo, buffer\);\s*if \(w\?\.incerta\) \{[\s\S]*?incerta = true;\s*await anotarEstado\(job\.equipamento_id, 'sem_resposta', w\.detalhe\);/);
  });
  it('estação: a via incerta conta como saída e anota "sem resposta" em vez de "pronta" (fila e teste do ícone)', () => {
    const s = ler('estacao-impressao.mjs');
    expect(s).toMatch(/enviarRawWindows\(\{ ps1: RAW_PS1, dispositivo, buffer \}\)/);
    // Rodada 4 (IMP-R1-07): também a via interrompida no meio (`ret.incerta`) anota "sem resposta", na USB e na rede.
    expect(s).toMatch(/if \(local \|\| ret\.incerta\) anotar\(job\.equipamentoId, incerta \? 'sem_resposta' : 'pronta', incerta\);/);
    expect(s).toMatch(/anotar\(equipamentoId, w\?\.incerta \? 'sem_resposta' : 'pronta', w\?\.incerta \? w\.detalhe : null\)/);
  });
  it('agente: a via incerta conta como saída, com o aviso no log — e continua só com escpos.mjs e raw-print.ps1 ao lado', () => {
    const s = ler('print-agent.mjs');
    expect(s).toMatch(/const r = await enviarRawWindows\([\s\S]*?if \(r\.incerta\) console\.error/);
    const locais = [...s.matchAll(/^import .* from '\.\/([^']+)';/gm)].map((m) => m[1]);
    expect(locais).toEqual(['escpos.mjs']); // o agente é copiado à mão com estes arquivos (instalar-agente-impressao.ps1)
  });
});
