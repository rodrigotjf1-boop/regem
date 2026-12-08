import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RedeLocalService } from './rede-local.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-125 (auditoria do edge, PDF 345cb252, 07/12/2026) — instalado com `-PortaWeb 3443` e o IPv4 medido, o app ouvia na
// 3443 (a env do RegemEdgeWeb) e a API informava 3001: ela lia a porta do app de EDGE_WEB_PORT, que NINGUÉM gravava. A tela
// "Endereço na rede" mandava copiar https://regem.local:3001. Agora o instalador dá à API a MESMA porta pública do app, da
// mesma variável, e a gravação é conferida como a política dos serviços (V74: a porta que a tela mostra = a que o app ouve).
// I-L2 (a mesma auditoria, 08/12/2026) — a linha do EDGE-R1-125 gravava a lista INTEIRA da API só com o EDGE_WEB_PORT: na
// reinstalação sem -Limpar o RegemEdgeApi já registrado fica (o `nssm install` dele falha e o script segue nos `set`), e as
// outras variáveis da lista sumiam. Agora o instalador usa a MESMA mescla da atualização (I-L1, Gravar-PortaDoAppNaApi): só o
// EDGE_WEB_PORT muda; o serviço recém-criado (sem lista) termina só com ele.
// O instalar-servicos.ps1 roda INTEIRO numa pasta de teste com o NSSM, o Get-Service, o registro dos serviços e o firewall de
// mentira (o molde do instalar-servicos-r5.spec.ts). EDGE_DO_TESTE: outra pasta com os mesmos scripts (os da versão antiga,
// para a prova).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const INSTALAR_SERVICOS = join(EDGE, 'instalar-servicos.ps1');
const SERVICOS = join(EDGE, 'servicos-do-windows.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`porta-do-app-r1.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;
const NODE_DO_REGEM = ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb'];
type Chaves = Record<string, string | string[]>;
/** O registro dos serviços: serviço → os valores da chave Parameters dele ('NEGADO' = a leitura recusada; o serviço que não
 *  está aqui não tem a chave). */
type Registro = Record<string, Chaves | 'NEGADO'>;
/** Os valores de um serviço no registro como hashtable do PowerShell (a lista = REG_MULTI_SZ) — o do
 *  porta-do-app-atualizacao-r1.spec.ts. */
const hashPs = (o: Chaves) =>
  `@{ ${Object.entries(o)
    .map(([k, v]) => `${aspas(k)} = ${Array.isArray(v) ? `[string[]]@(${v.map(aspas).join(', ')})` : aspas(v)}`)
    .join('; ')} }`;
const NODE = 'C:\\regem-edge\\node\\node.exe';
/** O que o `nssm install` deixa no registro de um serviço novo: a chave com o Application, sem a lista de variáveis. */
const RECEM_CRIADO: Registro = { RegemEdgeApi: { Application: NODE } };
// O registro de mentira — o do porta-do-app-atualizacao-r1.spec.ts: HKLM:\SYSTEM\CurrentControlSet\Services\<servico>\Parameters
// sai de $global:registro. O que não está lá não existe (o MESMO erro do cmdlet de verdade numa máquina sem o serviço:
// ItemNotFoundException); 'NEGADO' recusa a leitura. Fora dessa chave, o cmdlet de verdade. Sem ele o teste leria o registro
// desta máquina.
const registroFalso = [
  'function Get-ItemProperty { param([string]$LiteralPath, [string]$Path, $Name, $ErrorAction)',
  '  $p = if ($LiteralPath) { $LiteralPath } else { $Path }',
  "  $pre = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\'",
  '  if ($p.StartsWith($pre, [StringComparison]::OrdinalIgnoreCase)) {',
  "    $partes = $p.Substring($pre.Length).Split('\\')",
  "    if ($partes.Count -ne 2 -or $partes[1] -ne 'Parameters' -or -not $global:registro.ContainsKey($partes[0])) {",
  "      throw [System.Management.Automation.ItemNotFoundException]::new((\"Nao existe o caminho '{0}' (registro simulado)\" -f $p)) }",
  '    $h = $global:registro[$partes[0]]',
  "    if ($h -is [string]) { throw [System.UnauthorizedAccessException]::new((\"Acesso negado a '{0}' (registro simulado)\" -f $p)) }",
  "    if ($Name -and -not $h.ContainsKey([string]$Name)) { throw (\"A propriedade {0} nao existe em '{1}' (registro simulado)\" -f $Name, $p) }",
  '    return [pscustomobject]$h',
  '  }',
  '  return (Microsoft.PowerShell.Management\\Get-ItemProperty @PSBoundParameters) }',
];

let pasta = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-porta-do-app-'));
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

/** Instala com `-PortaWeb <porta>` (null = sem o parâmetro; os quatro serviços sobem e ficam automáticos) sobre o `registro`
 *  dado (o padrão: a API recém-criada) e devolve o que o NSSM recebeu. `NSSM_FALHA` no `env`: a chamada que começa por ele
 *  ("set RegemEdgeApi AppEnvironmentExtra") sai 5, como o Windows recusando. */
const instalar = (
  nome: string,
  portaWeb: number | null,
  registro: Registro = RECEM_CRIADO,
  env: Record<string, string> = {},
): { nssm: string; saida: string } => {
  const d = join(pasta, nome);
  const raiz = join(d, 'regem-edge', 'backend');
  mkdirSync(raiz, { recursive: true });
  mkdirSync(join(d, 'regem-edge', 'node'), { recursive: true });
  writeFileSync(join(d, 'regem-edge', 'node', 'node.exe'), ''); // o script só confere que existe
  const nssm = join(d, 'nssm.cmd');
  writeFileSync(
    nssm,
    [`@>>"${join(d, 'nssm.log')}" echo %*`, '@if /i "%1 %2 %3"=="%NSSM_FALHA%" exit /b 5', '@exit /b 0'].join('\r\n') + '\r\n',
  );
  const reg = Object.entries(registro)
    .map(([s, h]) => `${aspas(s)} = ${h === 'NEGADO' ? "'NEGADO'" : hashPs(h)}`)
    .join('; ');
  const roteiro = join(d, 'roteiro.ps1');
  // Com BOM: o caminho da pasta de teste pode ter acento ("Usuário") e o PowerShell 5.1 lê o .ps1 sem BOM como ANSI.
  writeFileSync(
    roteiro,
    '\ufeff' +
      [
        "$ErrorActionPreference = 'Stop'",
        `$global:registro = @{ ${reg} }`,
        ...registroFalso,
        'function Get-Service { param([string]$Name, $ErrorAction)',
        `  if ($Name -notin @(${NODE_DO_REGEM.map(aspas).join(', ')})) { return $null }`,
        "  return [pscustomobject]@{ Name = $Name; Status = 'Running'; StartType = 'Automatic' } }",
        'function Start-Sleep { param($Seconds, $Milliseconds) }',
        'function New-NetFirewallRule { }',
        'function Avisar-Dono($m) { }',
        `$saida = @(& ${aspas(INSTALAR_SERVICOS)} -Raiz ${aspas(raiz)} -Nssm ${aspas(nssm)}${portaWeb === null ? '' : ` -PortaWeb ${portaWeb}`} *>&1 | ForEach-Object { "$_" })`,
        "Write-Output ('RESULTADO=' + (@{ saida = ($saida -join \"`n\") } | ConvertTo-Json -Compress))",
      ].join('\r\n'),
  );
  const ambiente: Record<string, string | undefined> = { ...process.env, ...env };
  if (!env.NSSM_FALHA) delete ambiente.NSSM_FALHA;
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8', env: ambiente });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return { nssm: readFileSync(join(d, 'nssm.log'), 'utf8'), saida: JSON.parse(m[1]).saida };
};

/** As variáveis que o NSSM gravou num serviço (`set <servico> AppEnvironmentExtra A=1 B=2`), a última gravação. */
const envDoServico = (log: string, servico: string): Record<string, string> => {
  const linhas = log.split(/\r?\n/).filter((l) => l.startsWith(`set ${servico} AppEnvironmentExtra `));
  const ultima = linhas[linhas.length - 1];
  if (!ultima) return {};
  const env: Record<string, string> = {};
  for (const par of ultima.slice(`set ${servico} AppEnvironmentExtra `.length).trim().split(/\s+/)) {
    const i = par.indexOf('=');
    if (i > 0) env[par.slice(0, i)] = par.slice(i + 1);
  }
  return env;
};

const GRAVA_API = 'set RegemEdgeApi AppEnvironmentExtra';
/** As gravações da lista da API, na ordem (cada uma troca a lista INTEIRA). */
const gravacoesDaApi = (log: string) =>
  log
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l === GRAVA_API || l.startsWith(`${GRAVA_API} `));
/** A lista da API depois da instalação: a da última gravação; sem gravação, a que já estava no registro. */
const listaDaApi = (log: string, antes: string[]): string[] => {
  const g = gravacoesDaApi(log);
  return g.length ? g[g.length - 1].slice(GRAVA_API.length).trim().split(/\s+/) : antes;
};
/** A porta do app que a API informa (`/edge/rede`) quando sobe com esta lista (só o EDGE_WEB_PORT dela entra no processo). */
const portaQueAApiInforma = async (lista: string[]) => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, EDGE_WEB_PORT: process.env.EDGE_WEB_PORT };
  try {
    for (const k of Object.keys(antes)) delete process.env[k];
    for (const par of lista) if (par.startsWith('EDGE_WEB_PORT=')) process.env.EDGE_WEB_PORT = par.slice('EDGE_WEB_PORT='.length);
    process.env.EDGE_MODE = 'true';
    const rede = await new RedeLocalService({ execute: async () => ({ rows: [] }) } as any).ler('t1');
    return rede.portas.app;
  } finally {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
};

describe('EDGE-R1-125: a API informa a MESMA porta pública que o app ouve', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, EDGE_WEB_PORT: process.env.EDGE_WEB_PORT };
  afterEach(() => {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });

  comPs('o cenário do auditor: -PortaWeb 3443 → o app ouve na 3443 e a API recebe a 3443 (antes: nada, e ela dizia 3001)', async () => {
    const r = instalar('porta-3443', 3443);
    const web = envDoServico(r.nssm, 'RegemEdgeWeb');
    const apiEnv = envDoServico(r.nssm, 'RegemEdgeApi');
    expect(web.PORT).toBe('3443');
    expect(Object.values(apiEnv)).toContain('3443');
    // A variável que o instalador entrega à API é a que o serviço da rede LÊ: com ela, o `/edge/rede` diz 3443.
    for (const k of Object.keys(antes)) delete process.env[k];
    for (const [k, v] of Object.entries(apiEnv)) process.env[k] = v;
    process.env.EDGE_MODE = 'true';
    const svc = new RedeLocalService({ execute: async () => ({ rows: [] }) } as any);
    const rede = await svc.ler('t1');
    expect(rede.portas.app).toBe(3443);
    expect(r.saida).toMatch(/ativos e no boot/);
  });

  // O controle do auditor ("com a configuração padrão, 3001 nos dois"): passa no código antigo e no novo — o que muda é só
  // a porta personalizada.
  comPs('controle: sem -PortaWeb → o app ouve na 3001 e a API informa 3001 (o padrão de sempre, antes e depois)', async () => {
    const r = instalar('porta-padrao', null);
    expect(envDoServico(r.nssm, 'RegemEdgeWeb').PORT).toBe('3001');
    for (const k of Object.keys(antes)) delete process.env[k];
    for (const [k, v] of Object.entries(envDoServico(r.nssm, 'RegemEdgeApi'))) process.env[k] = v;
    process.env.EDGE_MODE = 'true';
    const rede = await new RedeLocalService({ execute: async () => ({ rows: [] }) } as any).ler('t1');
    expect(rede.portas.app).toBe(3001);
  });

  it('as peças no script e no serviço (roda também no CI): a API recebe a porta do app pela variável que o serviço lê', () => {
    const s = readFileSync(INSTALAR_SERVICOS, 'utf8');
    expect(s).toMatch(/^Gravar-ParametroNssm \$Nssm RegemEdgeWeb AppEnvironmentExtra "PORT=\$PortaWeb" "WEB_INNER_PORT=3011"\s*$/m);
    // I-L2: a lista da API só pela mescla — nenhuma linha (fora de comentário) que a grave inteira direto
    expect(s).toMatch(/^\[void\]\(Gravar-PortaDoAppNaApi \$Nssm \$PortaWeb -Instalador\)\s*$/m);
    expect(s.split(/\r?\n/).filter((l) => !l.trim().startsWith('#') && /RegemEdgeApi\s+AppEnvironmentExtra/.test(l))).toEqual([]);
    const servicos = readFileSync(SERVICOS, 'utf8');
    const corpo = servicos.slice(Math.max(0, servicos.indexOf('function Gravar-PortaDoAppNaApi(')));
    const m = corpo.match(/\$lista = @\(\$outras\) \+ @\("(\w+)=\$porta"\)/);
    expect(m).not.toBeNull();
    expect(corpo).toMatch(/Gravar-ParametroNssm \$nssmExe RegemEdgeApi AppEnvironmentExtra @lista/);
    const servico = readFileSync(join(__dirname, 'rede-local.service.ts'), 'utf8');
    expect(servico).toContain(`app: Number(process.env.${m![1]})`);
    // .ps1 que o 5.1 lê: as linhas novas só com ASCII (o arquivo tem BOM; os acentos antigos ficam como estão)
    for (const l of s.split(/\r?\n/).filter((x) => /EDGE-R1-125|I-L2|EDGE_WEB_PORT|Gravar-PortaDoAppNaApi/.test(x))) {
      expect([l, /^[\x00-\x7f]*$/.test(l)]).toEqual([l, true]);
    }
  });
});

describe('I-L2: a reinstalação muda SÓ o EDGE_WEB_PORT da lista da API (a mesma mescla da atualização)', () => {
  const OUTRA = 'NODE_OPTIONS=--max-old-space-size=512';
  /** A API já registrada (a reinstalação sem -Limpar) com esta lista de variáveis. */
  const jaRegistrada = (lista: string[]): Registro => ({ RegemEdgeApi: { Application: NODE, AppEnvironmentExtra: lista } });

  comPs('o cenário: a API já registrada com outra variável → ela fica e o EDGE_WEB_PORT entra, e a API informa a 3443 (antes: a lista virava só o EDGE_WEB_PORT)', async () => {
    const r = instalar('reinstala-entra', 3443, jaRegistrada([OUTRA]));
    expect(gravacoesDaApi(r.nssm)).toEqual([`${GRAVA_API} ${OUTRA} EDGE_WEB_PORT=3443`]);
    expect(await portaQueAApiInforma(listaDaApi(r.nssm, [OUTRA]))).toBe(3443);
    expect(r.saida).not.toMatch(/pendente:/);
    expect(r.saida).toMatch(/ativos e no boot/);
  });

  comPs('o EDGE_WEB_PORT de antes troca e as outras ficam na ordem; a 2ª reinstalação na mesma porta não regrava a lista', () => {
    const troca = instalar('reinstala-troca', 3443, jaRegistrada(['A=1', 'EDGE_WEB_PORT=3001', 'C=2']));
    expect(gravacoesDaApi(troca.nssm)).toEqual([`${GRAVA_API} A=1 C=2 EDGE_WEB_PORT=3443`]);
    const emDia = instalar('reinstala-em-dia', 3443, jaRegistrada([OUTRA, 'EDGE_WEB_PORT=3443']));
    expect(gravacoesDaApi(emDia.nssm)).toEqual([]);
    expect(listaDaApi(emDia.nssm, [OUTRA, 'EDGE_WEB_PORT=3443'])).toEqual([OUTRA, 'EDGE_WEB_PORT=3443']);
    expect([troca.saida, emDia.saida].filter((s) => /pendente:/.test(s))).toEqual([]);
  });

  comPs('controle — instalação nova (o serviço recém-criado, sem lista): só o EDGE_WEB_PORT, na porta pedida e na padrão (antes e depois)', () => {
    const casos: [string, number | null, string][] = [
      ['nova-3443', 3443, 'EDGE_WEB_PORT=3443'],
      ['nova-padrao', null, 'EDGE_WEB_PORT=3001'],
    ];
    for (const [nome, porta, variavel] of casos) {
      const r = instalar(nome, porta, RECEM_CRIADO);
      expect([nome, gravacoesDaApi(r.nssm)]).toEqual([nome, [`${GRAVA_API} ${variavel}`]]);
      expect([nome, /ativos e no boot/.test(r.saida), /pendente:/.test(r.saida)]).toEqual([nome, true, false]);
    }
  });

  comPs('lista não lida (a chave que não existe, a leitura negada) ou valor que o 5.1 passaria alterado: nada gravado, pendência com o motivo, e a instalação segue', () => {
    const casos: [string, Registro, RegExp][] = [
      ['aspas', jaRegistrada(['A=1', 'X="a b"']), /aspas ou barra no fim/],
      ['barra', jaRegistrada(['P=C:\\a b\\']), /aspas ou barra no fim/],
      ['negado', { RegemEdgeApi: 'NEGADO' }, /Acesso negado a '[^']*RegemEdgeApi\\Parameters'/],
      ['sem-chave', {}, /Nao existe o caminho '[^']*RegemEdgeApi\\Parameters'/],
    ];
    for (const [nome, registro, motivo] of casos) {
      const r = instalar(`recusa-${nome}`, 3443, registro);
      expect([nome, gravacoesDaApi(r.nssm)]).toEqual([nome, []]);
      const pend = r.saida.split('\n').find((l) => l.includes('pendente: RegemEdgeApi EDGE_WEB_PORT (nada gravado: ')) ?? '';
      expect([nome, motivo.test(pend), /ativos e no boot/.test(r.saida)]).toEqual([nome, true, true]);
    }
  });

  comPs('controle — o NSSM recusa a gravação (rc=5, nas duas tentativas): pendência com o código, e a instalação segue (antes e depois)', () => {
    const r = instalar('nssm-recusa', 3443, RECEM_CRIADO, { NSSM_FALHA: GRAVA_API });
    const tentativa = `${GRAVA_API} EDGE_WEB_PORT=3443`;
    expect(gravacoesDaApi(r.nssm)).toEqual([tentativa, tentativa]);
    expect(r.saida).toMatch(/pendente: RegemEdgeApi AppEnvironmentExtra \(rc=5\)/);
    expect(r.saida).toMatch(/ativos e no boot/);
  });
});
