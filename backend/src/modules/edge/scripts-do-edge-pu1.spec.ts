import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Auditoria do edge, R1 do prompt único — FRENTE D (instalador e serviços do Windows):
//   EDGE-R1-56  a atualização não recompunha o serviço de impressão ausente (o "nssm status" com stderr redirecionado sob Stop)
//   EDGE-R1-57  a reinstalação pegava processos da pasta IRMÃ de mesmo prefixo (C:\regem-edge-homolog)
//   EDGE-R1-74  a reinstalação limpa declarava banco novo com parte do banco antigo (PG_VERSION aberto) e a configuração apagada
//   EDGE-R1-75  no modo manual, a ativação ia à API do próprio PC (rota só da nuvem → 404)
// Tudo é PowerShell 5.1 (o powershell.exe que o instalador e a tarefa usam): as funções saem dos scripts pelo AST e rodam numa
// pasta descartável, com o NSSM e a nuvem FALSOS — nada toca os serviços do Windows nem a instalação desta máquina.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const ler = (n: string) => readFileSync(join(EDGE, n), 'utf8');

jest.setTimeout(120_000);

const temPs51 =
  process.platform === 'win32' &&
  spawnSync('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).stdout?.trim() === '5';
const noPs51 = temPs51 ? it : it.skip;

const pastas: string[] = [];
const pasta = () => {
  // O caminho LONGO: a Temp do Windows vem em nome curto (C:\Users\USURIO~2\...) e o Remove-Item -Recurse do 5.1 falha
  // em caminho curto ("Nao existe um objeto no caminho especificado"). Na loja a base e C:\regem-edge (o {app} do .iss).
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'regem-pu1-')));
  pastas.push(d);
  return d;
};
afterAll(() => pastas.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** O começo de todo roteiro: o script do edge pelo AST (com o 5.1) e `Carregar <função>` devolve o texto dela. */
const PRELUDIO = [
  "$ErrorActionPreference = 'Stop'",
  // A saída em UTF-8 (sem BOM): o caminho longo da Temp leva o "á" do nome do usuário e o 5.1 escreveria na página do console.
  '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false',
  '$t = $null; $e = $null',
  '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Fonte, [ref]$t, [ref]$e)',
  "if ($e.Count) { throw ('erro de sintaxe no script: ' + $e[0].Message) }",
  'function Carregar([string]$nome) {',
  '  $f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $nome }, $true)',
  "  if (-not $f) { throw ('funcao nao encontrada: ' + $nome) }",
  '  return $f.Extent.Text',
  '}',
];

/** Grava o roteiro (ASCII, CRLF) e roda no powershell.exe — ASSÍNCRONO: a nuvem falsa roda neste mesmo processo. */
async function rodarPs(linhas: string[], args: Record<string, string>): Promise<any> {
  const dir = pasta();
  const arq = join(dir, 'roteiro.ps1');
  const params = Object.keys(args).map((k) => `[string]$${k}`).join(', ');
  writeFileSync(arq, [`param(${params})`, ...PRELUDIO, ...linhas].join('\r\n'), 'ascii');
  const argv = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', arq];
  for (const [k, v] of Object.entries(args)) argv.push(`-${k}`, v);
  const { code, stdout, stderr } = await new Promise<{ code: number; stdout: string; stderr: string }>((ok) =>
    execFile('powershell.exe', argv, { encoding: 'utf8', timeout: 90_000 }, (err: any, so, se) => ok({ code: err ? err.code ?? 1 : 0, stdout: so, stderr: se })),
  );
  if (code !== 0) throw new Error(`PowerShell saiu com ${code}: ${stderr}\n${stdout}`);
  return JSON.parse(stdout.trim().split(/\r?\n/).pop()!);
}

describe('scripts do edge — auditoria R1 do prompt único, frente D', () => {
  it('os três scripts: sem BOM, só ASCII (o 5.1 lê .ps1 sem BOM como ANSI); o instalar-tudo tem BOM UTF-8', () => {
    for (const n of ['instalar-tudo.ps1', 'atualizar.ps1', 'parar-servicos.ps1']) {
      const t = ler(n);
      if (n === 'instalar-tudo.ps1') expect(t.charCodeAt(0)).toBe(0xfeff);
      else expect([...t].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
    }
  });

  noPs51('os três scripts parseiam no PowerShell 5.1', async () => {
    for (const n of ['instalar-tudo.ps1', 'atualizar.ps1', 'parar-servicos.ps1']) {
      const r = await rodarPs(["@{ ok = $true } | ConvertTo-Json -Compress"], { Fonte: join(EDGE, n) });
      expect(r.ok).toBe(true);
    }
  });

  // ---- EDGE-R1-56 ----
  describe('EDGE-R1-56: a atualização registra o serviço de impressão ausente (o stderr do NSSM não derruba o 5.1)', () => {
    /** NSSM falso: anota cada chamada; "status" sai 3 com a frase no stderr (o NSSM de verdade, serviço ausente). */
    function nssmFalso(): string {
      const dir = pasta();
      const cmd = join(dir, 'nssm.cmd');
      writeFileSync(
        cmd,
        [
          '@echo off',
          '>> "%NSSM_LOG%" echo %*',
          'if "%1"=="status" (',
          "  echo Can't open service! 1>&2",
          '  exit /b 3',
          ')',
          'if "%1"=="%NSSM_FALHA%" (',
          '  echo Acesso negado. 1>&2',
          '  exit /b 5',
          ')',
          'exit /b 0',
        ].join('\r\n'),
        'ascii',
      );
      return cmd;
    }

    noPs51('ausente → registra (4 chamadas conferidas); presente → nada; falha de registro e consulta que falha de verdade → param com o motivo', async () => {
      const dir = pasta();
      const nssm = nssmFalso();
      // A raiz só vai ao NSSM falso (o cmd anotaria um caminho com acento na página do console): uma fixa, como a da loja.
      const raiz = 'C:\\regem-edge\\backend';
      const r = await rodarPs(
        [
          ". ([ScriptBlock]::Create((Carregar 'Estado-DoServico')))",
          ". ([ScriptBlock]::Create((Carregar 'Garantir-ServicoImpressao')))",
          '$res = [ordered]@{}',
          "$ausente = 'RegemTesteR156x' + (Get-Random)",
          "$env:NSSM_FALHA = 'nenhum'",
          "$env:NSSM_LOG = Join-Path $Dir 'ausente.log'",
          "try { $res.ausente = Garantir-ServicoImpressao $Nssm 'C:\\node\\node.exe' $Raiz $ausente } catch { $res.ausente = 'LANCOU: ' + $_.Exception.Message }",
          '$res.eapDepoisDoRegistro = "$ErrorActionPreference"',
          "$env:NSSM_LOG = Join-Path $Dir 'presente.log'",
          // Um serviço que todo Windows tem (só a CONSULTA é de verdade; o NSSM é o falso).
          "try { $res.presente = Garantir-ServicoImpressao $Nssm 'C:\\node\\node.exe' $Raiz 'Winmgmt' } catch { $res.presente = 'LANCOU: ' + $_.Exception.Message }",
          "$env:NSSM_FALHA = 'install'",
          "$env:NSSM_LOG = Join-Path $Dir 'falha.log'",
          "try { $res.falhaNoRegistro = Garantir-ServicoImpressao $Nssm 'C:\\node\\node.exe' $Raiz $ausente } catch { $res.falhaNoRegistro = 'LANCOU: ' + $_.Exception.Message }",
          '$res.eapDepoisDaFalha = "$ErrorActionPreference"',
          "$env:NSSM_FALHA = 'nenhum'",
          "$env:NSSM_LOG = Join-Path $Dir 'consulta.log'",
          // A consulta ao Windows que falha DE VERDADE (não "não existe"): o Get-Service desta sessão lança.
          "function Get-Service { throw 'Acesso negado ao gerenciador de servicos (simulado)' }",
          "try { $res.consultaFalha = Garantir-ServicoImpressao $Nssm 'C:\\node\\node.exe' $Raiz $ausente } catch { $res.consultaFalha = 'LANCOU: ' + $_.Exception.Message }",
          '$res.nome = $ausente',
          '$res | ConvertTo-Json -Compress',
        ],
        { Fonte: join(EDGE, 'atualizar.ps1'), Nssm: nssm, Raiz: raiz, Dir: dir },
      );
      const log = (n: string) => (existsSync(join(dir, n)) ? readFileSync(join(dir, n), 'utf8').trim().split(/\r?\n/) : []);

      expect(r.ausente).toBe('registrado');
      expect(log('ausente.log')).toEqual([
        `install ${r.nome} C:\\node\\node.exe`,
        `set ${r.nome} AppParameters edge\\impressao-daemon.mjs`,
        `set ${r.nome} AppDirectory ${raiz}`,
        `set ${r.nome} Start SERVICE_AUTO_START`,
      ]);
      expect(r.eapDepoisDoRegistro).toBe('Stop');

      expect(r.presente).toBe('presente');
      expect(log('presente.log')).toEqual([]);

      expect(r.falhaNoRegistro).toMatch(/^LANCOU: nao consegui registrar o servico RegemTesteR156x\d+: 'nssm install .*' saiu com 5$/);
      expect(log('falha.log')).toHaveLength(1); // parou no install recusado
      expect(r.eapDepoisDaFalha).toBe('Stop');

      expect(r.consultaFalha).toMatch(/^LANCOU: nao consegui consultar o servico .* no Windows \(falha: Acesso negado ao gerenciador de servicos \(simulado\)\)$/);
      expect(log('consulta.log')).toEqual([]); // não registra às cegas
    });

    it('no atualizar.ps1: a decisão pelo estado (sem "nssm status ... 2>$null" sob o Stop)', () => {
      const fonte = ler('atualizar.ps1');
      expect(fonte).not.toMatch(/nssmExe status [^\r\n]*2>\$null/);
      expect(fonte).toContain("if ((Garantir-ServicoImpressao $script:nssmExe $script:nodeExe $Raiz) -eq 'registrado') {");
    });
  });

});
