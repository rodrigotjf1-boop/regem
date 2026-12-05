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

  // ---- EDGE-R1-57 ----
  describe('EDGE-R1-57: só os processos DENTRO da pasta da instalação (a irmã de mesmo prefixo fica de fora)', () => {
    noPs51('a regra da pasta com a fronteira: instalação, irmã de mesmo prefixo, outra pasta', async () => {
      const casos = [
        ['C:\\regem-edge\\node\\node.exe', true],
        ['C:\\REGEM-EDGE\\pgsql\\bin\\postgres.exe', true],
        ['C:/regem-edge/node/node.exe', true],
        ['C:\\regem-edge-homolog\\node\\node.exe', false], // a pasta irmã do auditor
        ['C:\\regem-edgeX\\node.exe', false],
        ['C:\\regem-edge\\..\\regem-edge-homolog\\node\\node.exe', false], // normalizado antes de comparar
        ['C:\\outro\\node\\node.exe', false],
        ['', false],
      ] as const;
      const lista = join(pasta(), 'lista.json');
      writeFileSync(lista, JSON.stringify(casos.map((c) => c[0])), 'ascii');
      const r = await rodarPs(
        [
          ". ([ScriptBlock]::Create((Carregar 'Caminho-DentroDaPasta')))",
          '$casos = Get-Content -Raw -LiteralPath $ListaArq | ConvertFrom-Json',
          '$res = @{ dentro = @($casos | ForEach-Object { Caminho-DentroDaPasta $_ $Base })',
          "  barraNoFim = (Caminho-DentroDaPasta 'C:\\regem-edge\\node\\node.exe' 'C:\\regem-edge\\')",
          "  raizDoDisco = (Caminho-DentroDaPasta 'C:\\regem-edge\\node\\node.exe' 'C:\\')",
          "  nulo = (Caminho-DentroDaPasta $null $Base) }",
          '$res | ConvertTo-Json -Compress',
        ],
        { Fonte: join(EDGE, 'parar-servicos.ps1'), Base: 'C:\\regem-edge', ListaArq: lista },
      );
      expect(r.dentro).toEqual(casos.map((c) => c[1]));
      expect(r.barraNoFim).toBe(true);
      expect(r.raizDoDisco).toBe(false); // a raiz do disco nunca é "a instalação"
      expect(r.nulo).toBe(false);
    });

    it('a MESMA regra nos dois pontos da reinstalação: o instalador chama o parar-servicos com a pasta dele, sem filtro próprio', () => {
      const parar = ler('parar-servicos.ps1');
      expect(parar).toContain('Where-Object { Caminho-DentroDaPasta $_.ExecutablePath $Base }');
      expect(parar).not.toMatch(/ExecutablePath\.ToLower\(\)\.StartsWith/);
      const inst = ler('instalar-tudo.ps1');
      expect(inst).not.toMatch(/StartsWith\(\$base/);
      expect(inst).not.toMatch(/Get-Process postgres, node/);
      // A Fase 0 e o -Limpar: os dois com -Base $base (antes a Fase 0 rodava com o padrão C:\regem-edge).
      expect(inst.match(/-File \$parar -Base \$base \| Out-Null/g)?.length).toBe(2);
    });
  });

  // ---- EDGE-R1-74 ----
  describe('EDGE-R1-74: a reinstalação limpa só segue com o banco anterior afastado INTEIRO', () => {
    /** Uma instalação anterior de mentira: pgdata (PG_VERSION + configuração), .env.local, a pasta legada backup e uma backup-*. */
    function instalacaoAnterior(): { base: string; root: string } {
      const base = pasta();
      const root = join(base, 'backend');
      mkdirSync(join(base, 'pgdata'), { recursive: true });
      writeFileSync(join(base, 'pgdata', 'PG_VERSION'), '18\n');
      writeFileSync(join(base, 'pgdata', 'postgresql.conf'), "port = 5432\nlisten_addresses = 'localhost'\n");
      mkdirSync(join(base, 'backup'), { recursive: true });
      writeFileSync(join(base, 'backup', 'velho.txt'), 'x');
      mkdirSync(join(root, 'backup-20261201-0300'), { recursive: true });
      writeFileSync(join(root, 'backup-20261201-0300', 'main.js'), 'x');
      writeFileSync(join(root, '.env.local'), 'DATABASE_URL=enc:AAAA\nJWT_SECRET=enc:BBBB\n');
      return { base, root };
    }
    const roteiro = (abrir: string | null) => [
      ". ([ScriptBlock]::Create((Carregar 'Afastar-PastaAnterior')))",
      ". ([ScriptBlock]::Create((Carregar 'Remover-BancoEConfiguracaoAnterior')))",
      '$res = [ordered]@{}',
      // O arquivo ABERTO (como o auditor: leitura, compartilhando leitura e escrita - sem "excluir").
      abrir ? `$fs = [System.IO.File]::Open((Join-Path $Base '${abrir}'), 'Open', 'Read', 'ReadWrite')` : '$fs = $null',
      'try { $res.restos = @(Remover-BancoEConfiguracaoAnterior $Base $Root (Join-Path $Root ".env.local")); $res.lancou = $null }',
      'catch { $res.lancou = $_.Exception.Message }',
      'finally { if ($fs) { $fs.Close() } }',
      "$res.pgVersion = Test-Path (Join-Path $Base 'pgdata\\PG_VERSION')",
      "$res.configDoPg = Test-Path (Join-Path $Base 'pgdata\\postgresql.conf')",
      "$res.env = Test-Path (Join-Path $Root '.env.local')",
      "$res.backupLegado = Test-Path (Join-Path $Base 'backup')",
      "$res.backupDaVersao = Test-Path (Join-Path $Root 'backup-20261201-0300')",
      "$res.afastadas = @(Get-ChildItem -LiteralPath $Base -Directory -Filter 'pgdata-removendo-*').Count",
      '$res | ConvertTo-Json -Compress -Depth 4',
    ];

    noPs51('o cenário do auditor: PG_VERSION ABERTO → para, sem apagar nada (a configuração e o banco ficam inteiros)', async () => {
      const { base, root } = instalacaoAnterior();
      const r = await rodarPs(roteiro('pgdata\\PG_VERSION'), { Fonte: join(EDGE, 'instalar-tudo.ps1'), Base: base, Root: root });
      expect(r.lancou).toMatch(/a reinstalacao limpa parou: nao consegui afastar o banco anterior/);
      expect(r.lancou).toContain('Nada foi apagado');
      expect(r.pgVersion).toBe(true);
      expect(r.configDoPg).toBe(true); // antes: apagada (a remoção parcial levava o resto da pasta)
      expect(r.env).toBe(true); // antes: apagado, com o banco antigo ainda no lugar
      expect(r.backupLegado).toBe(true);
      expect(r.backupDaVersao).toBe(true);
      expect(r.afastadas).toBe(0);
    });

    noPs51('nada aberto: o banco sai inteiro, depois a configuração e as cópias; sem restos', async () => {
      const { base, root } = instalacaoAnterior();
      const r = await rodarPs(roteiro(null), { Fonte: join(EDGE, 'instalar-tudo.ps1'), Base: base, Root: root });
      expect(r.lancou).toBeNull();
      expect(r.restos).toEqual([]);
      expect([r.pgVersion, r.configDoPg, r.env, r.backupLegado, r.backupDaVersao]).toEqual([false, false, false, false, false]);
      expect(r.afastadas).toBe(0); // a pasta afastada também foi apagada
    });

    noPs51('o que não dá para apagar DEPOIS do banco afastado vira resto avisado (não para a instalação nem volta o banco)', async () => {
      const { base, root } = instalacaoAnterior();
      const r = await rodarPs(roteiro('backup\\velho.txt'), { Fonte: join(EDGE, 'instalar-tudo.ps1'), Base: base, Root: root });
      expect(r.lancou).toBeNull();
      expect(r.restos).toEqual([join(base, 'backup')]);
      expect(r.pgVersion).toBe(false);
      expect(r.env).toBe(false);
      expect(r.afastadas).toBe(0);
    });

    it('no -Limpar: o banco se afasta ANTES de remover os serviços e de declarar instalação nova; nada de apagar o pgdata no lugar', () => {
      const inst = ler('instalar-tudo.ps1');
      const chamada = inst.indexOf('$restos = @(Remover-BancoEConfiguracaoAnterior $base $root $envAntigo)');
      const remove = inst.indexOf('& $nssmC remove $s confirm');
      const nova = inst.indexOf('$reinstalacao = $false  # trata como instalacao NOVA');
      expect(chamada).toBeGreaterThan(inst.indexOf('$envHerdado = Ler-EnvLocal $envAntigo'));
      expect(remove).toBeGreaterThan(chamada);
      expect(nova).toBeGreaterThan(remove);
      expect(inst).not.toMatch(/Remove-Item \$d -Recurse/);
      expect(inst).toContain('[System.IO.Directory]::Move($Pasta, $destino)');
    });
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

  // ---- EDGE-R1-75 ----
  describe('EDGE-R1-75: no modo manual, a ativação vai à NUVEM configurada e só vale com a confirmação dela', () => {
    noPs51('ativa pela nuvem (-CloudApi), confere a resposta e diz a recusa da nuvem; sem a ativação e a licença na resposta, para', async () => {
      const recebidos: { metodo: string; caminho: string; corpo: any }[] = [];
      const srv = http.createServer((req, res) => {
        let b = '';
        req.on('data', (c) => (b += c));
        req.on('end', () => {
          const corpo = b ? JSON.parse(b) : null;
          recebidos.push({ metodo: req.method!, caminho: req.url!, corpo });
          const responder = (status: number, json: any) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(json));
          };
          if (req.url !== '/api/v1/provisionamento/ativar') return responder(404, { message: 'Cannot POST', statusCode: 404 });
          if (corpo?.token === 'tok-ok') return responder(201, { ativacaoId: 'ativ-1', lease: 'cabeca.corpo.assinatura' });
          if (corpo?.token === 'tok-outro') return responder(403, { message: 'Token ja ativado em outro equipamento.', statusCode: 403 });
          return responder(201, { ativacaoId: 'ativ-2' }); // sem a licença: não confirma
        });
      });
      await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
      try {
        const nuvem = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1/`;
        const r = await rodarPs(
          [
            ...['Diga', 'Resposta-DaNuvem', 'Provisionar-NaNuvem', 'Ativar-LicencaNaNuvem'].map((f) => `. ([ScriptBlock]::Create((Carregar '${f}')))`),
            '$res = [ordered]@{}',
            "try { $res.ok = Ativar-LicencaNaNuvem $CloudApi 'tok-ok' 'fp-da-maquina' } catch { $res.ok = 'LANCOU: ' + $_.Exception.Message }",
            "try { $res.outro = Ativar-LicencaNaNuvem $CloudApi 'tok-outro' 'fp-da-maquina' } catch { $res.outro = 'LANCOU: ' + $_.Exception.Message }",
            "try { $res.semLicenca = Ativar-LicencaNaNuvem $CloudApi 'tok-sem-lease' 'fp-da-maquina' } catch { $res.semLicenca = 'LANCOU: ' + $_.Exception.Message }",
            '$res | ConvertTo-Json -Compress',
          ],
          { Fonte: join(EDGE, 'instalar-tudo.ps1'), CloudApi: nuvem },
        );
        expect(r.ok).toBe('ativ-1');
        expect(recebidos[0]).toEqual({ metodo: 'POST', caminho: '/api/v1/provisionamento/ativar', corpo: { token: 'tok-ok', fingerprint: 'fp-da-maquina' } });
        expect(r.outro).toBe('LANCOU: a nuvem recusou a ativacao (HTTP 403): Token ja ativado em outro equipamento.');
        expect(r.semLicenca).toMatch(/^LANCOU: a nuvem respondeu sem confirmar a ativacao/);
        expect(recebidos).toHaveLength(3); // resposta da nuvem (4xx) não se repete
      } finally {
        srv.closeAllConnections?.();
        await new Promise((ok) => srv.close(ok));
      }
    });

    it('token manual e conta com senha separados: o manual ativa na nuvem ANTES de gravar a configuração; o com senha segue no provisionamento', () => {
      const inst = ler('instalar-tudo.ps1');
      // Nada mais vai à API deste PC para ativar (a rota é @CloudOnly: 404 no servidor da loja).
      expect(inst).not.toMatch(/localhost[^\r\n]*provisionamento\/ativar/);
      expect(inst).toContain('Ativar-LicencaNaNuvem $CloudApi $AtivacaoToken $fingerprint');
      const comSenha = inst.indexOf('if ($Email -and $Senha) {\n  Diga "Provisionando pela conta C&O (self-service)..."'.replace(/\n/g, inst.includes('\r\n') ? '\r\n' : '\n'));
      const manual = inst.indexOf('elseif ($AtivacaoToken) {');
      const envEscrito = inst.indexOf('Diga ".env.local escrito."');
      expect(comSenha).toBeGreaterThan(-1);
      expect(manual).toBeGreaterThan(comSenha); // é o ELSE do com senha: com e-mail e senha não ativa de novo
      expect(envEscrito).toBeGreaterThan(manual);
      expect(inst.indexOf('Provisionar-NaNuvem ("{0}/provisionamento/instalar" -f $CloudApi.TrimEnd(\'/\'))')).toBeGreaterThan(comSenha);
      // A falha da ativação manual PARA a instalação (como o com senha), em vez de "ative depois".
      expect(inst).toContain('catch { throw ("Falha na ativacao da licenca (modo manual): {0}" -f $_.Exception.Message) }');
      expect(inst).not.toContain('Ative depois pelo /frota');
    });
  });
});
