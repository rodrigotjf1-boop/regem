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
// O instalar-servicos.ps1 roda INTEIRO numa pasta de teste com o NSSM, o Get-Service e o firewall de mentira (o molde do
// instalar-servicos-r5.spec.ts). EDGE_DO_TESTE: outra pasta com os mesmos scripts (os da versão antiga, para a prova).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const INSTALAR_SERVICOS = join(EDGE, 'instalar-servicos.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`porta-do-app-r1.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;
const NODE_DO_REGEM = ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb'];

let pasta = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-porta-do-app-'));
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

/** Instala com `-PortaWeb <porta>` (null = sem o parâmetro; os quatro serviços sobem e ficam automáticos) e devolve o que o
 *  NSSM recebeu. */
const instalar = (nome: string, portaWeb: number | null): { nssm: string; saida: string } => {
  const d = join(pasta, nome);
  const raiz = join(d, 'regem-edge', 'backend');
  mkdirSync(raiz, { recursive: true });
  mkdirSync(join(d, 'regem-edge', 'node'), { recursive: true });
  writeFileSync(join(d, 'regem-edge', 'node', 'node.exe'), ''); // o script só confere que existe
  const nssm = join(d, 'nssm.cmd');
  writeFileSync(nssm, [`@>>"${join(d, 'nssm.log')}" echo %*`, '@exit /b 0'].join('\r\n') + '\r\n');
  const roteiro = join(d, 'roteiro.ps1');
  writeFileSync(
    roteiro,
    [
      "$ErrorActionPreference = 'Stop'",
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
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8' });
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
    const m = s.match(/^Gravar-ParametroNssm \$Nssm RegemEdgeApi AppEnvironmentExtra "(\w+)=\$PortaWeb"\s*$/m);
    expect(m).not.toBeNull();
    expect(s).toMatch(/^Gravar-ParametroNssm \$Nssm RegemEdgeWeb AppEnvironmentExtra "PORT=\$PortaWeb" "WEB_INNER_PORT=3011"\s*$/m);
    const servico = readFileSync(join(__dirname, 'rede-local.service.ts'), 'utf8');
    expect(servico).toContain(`app: Number(process.env.${m![1]})`);
    // .ps1 que o 5.1 lê: as linhas novas só com ASCII (o arquivo tem BOM; os acentos antigos ficam como estão)
    for (const l of s.split(/\r?\n/).filter((x) => /EDGE-R1-125|EDGE_WEB_PORT/.test(x))) expect(/^[\x00-\x7f]*$/.test(l)).toBe(true);
  });
});
