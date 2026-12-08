import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O ÍCONE "Regem — servidor da loja" (backend/edge/bandeja/RegemServidor.cs) — auditoria do edge, PDF 345cb252 (07/12/2026):
//   EDGE-R1-124 — o nível e a frase olhavam só a API e os aparelhos: com SÓ o RegemEdgeSync parado, o painel dizia "4 de 5
//                 serviços rodando" com a bolinha verde e "Tudo funcionando". Agora a API E os cinco serviços decidem.
//   EDGE-R1-131 — a 2ª chamada com `--abrir painel` achava a trava ocupada e saía com 0 sem abrir nem avisar o ícone aberto.
//                 Agora entrega o pedido ao ícone aberto (que mostra o painel) e só então sai.
// O .cs é compilado como o package.mjs compila. O nível é lido por um programa de teste que carrega o .exe e chama
// Bandeja.Nivel/Situacao (a versão antiga só recebia o estado: o teste roda nas duas). A entrada é a de verdade com
// `--teste-entrada`: a mesma trava, o mesmo encaminhamento e a mesma escuta, com nomes de teste e o painel trocado por uma linha
// num registro. BANDEJA_DO_TESTE: outro .cs (o antigo, para a prova de que o teste reprova nele).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const CS = process.env.BANDEJA_DO_TESTE || join(EDGE, 'bandeja', 'RegemServidor.cs');
const csc = process.env.SystemRoot ? join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe') : '';
const temCsc = !!csc && existsSync(csc);
if (!temCsc) console.warn('icone-servidor-r1.spec: sem o csc do .NET Framework — a parte compilada fica PULADA');
const comCsc = temCsc ? it : it.skip;
jest.setTimeout(180_000);

let pasta = '';
let exe = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-icone-r1-'));
  if (!temCsc) return;
  exe = join(pasta, 'RegemServidor.exe');
  execFileSync(csc, ['-nologo', '-optimize+', '-target:winexe', `-out:${exe}`, `-win32icon:${join(EDGE, 'regem.ico')}`,
    '-r:System.Web.Extensions.dll', '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', '-r:System.ServiceProcess.dll', CS], { stdio: 'pipe' });
});
afterAll(() => {
  try {
    rmSync(pasta, { recursive: true, force: true });
  } catch {
    /* um .exe ainda saindo: a pasta temporária fica */
  }
});

// ===================== EDGE-R1-124 =====================
const NIVEL_CS = `
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;

static class LerNivel
{
    static int Main(string[] a)
    {
        Type b = Assembly.LoadFrom(a[0]).GetType("Regem.Servidor.Bandeja", true);
        JavaScriptSerializer js = new JavaScriptSerializer();
        StringBuilder sb = new StringBuilder();
        foreach (string linha in File.ReadAllLines(a[1]))
        {
            if (linha.Trim() == "") continue;
            string[] p = linha.Split('\\t');
            Dictionary<string, object> est = p[1] == "null" ? null : (Dictionary<string, object>)js.DeserializeObject(p[1]);
            bool[] sv = new bool[p[2].Length];
            for (int i = 0; i < sv.Length; i++) sv[i] = p[2][i] == '1';
            sb.AppendLine(p[0] + "\\tnivel=" + Chamar(b, "Nivel", est, sv) + "\\tsituacao=" + Chamar(b, "Situacao", est, sv));
        }
        File.WriteAllText(a[2], sb.ToString(), new UTF8Encoding(false));
        return 0;
    }

    // A versao de agora recebe o estado E os servicos; a antiga, so o estado.
    static object Chamar(Type t, string nome, Dictionary<string, object> est, bool[] sv)
    {
        MethodInfo so = null;
        foreach (MethodInfo m in t.GetMethods(BindingFlags.Public | BindingFlags.Static))
        {
            if (m.Name != nome) continue;
            ParameterInfo[] ps = m.GetParameters();
            if (ps.Length == 2) return m.Invoke(null, new object[] { est, sv });
            if (ps.Length == 1) so = m;
        }
        if (so == null) throw new Exception("sem " + nome);
        return so.Invoke(null, new object[] { est });
    }
}
`;

/** A ordem dos serviços no ícone: Sistema (API), Banco de dados, Sincronização, Impressão, Telas — '1' rodando, '0' parado. */
const OK = JSON.stringify({ resumo: { alerta: false }, aparelhos: [], servidor: { versao: '1.30.18', loja: 'Loja Centro' } });
const CAIXA_CAIU = JSON.stringify({ resumo: { alerta: true }, aparelhos: [{ id: 'a1', nome: 'Caixa 1', alerta: true, situacao: 'sem_sinal' }] });

describe('EDGE-R1-124: o nível do ícone sai da API E dos cinco serviços', () => {
  const lidos: Record<string, { nivel: string; situacao: string }> = {};
  beforeAll(() => {
    if (!temCsc) return;
    const prog = join(pasta, 'ler-nivel.exe');
    writeFileSync(join(pasta, 'ler-nivel.cs'), NIVEL_CS);
    execFileSync(csc, ['-nologo', '-target:exe', `-out:${prog}`, '-r:System.Web.Extensions.dll', join(pasta, 'ler-nivel.cs')], { stdio: 'pipe' });
    const casos = [
      ['todos', OK, '11111'],
      ['sync', OK, '11011'],
      ['dois', OK, '10011'],
      ['caixa', CAIXA_CAIU, '11111'],
      ['sync-e-caixa', CAIXA_CAIU, '11011'],
      ['api', 'null', '11111'],
      ['api-parada', 'null', '01111'],
    ];
    writeFileSync(join(pasta, 'casos.txt'), casos.map((c) => c.join('\t')).join('\r\n'));
    execFileSync(prog, [exe, join(pasta, 'casos.txt'), join(pasta, 'niveis.txt')], { stdio: 'pipe' });
    for (const l of readFileSync(join(pasta, 'niveis.txt'), 'utf8').split(/\r?\n/).filter(Boolean)) {
      const [caso, nivel, situacao] = l.split('\t');
      lidos[caso] = { nivel: nivel.replace('nivel=', ''), situacao: situacao.replace('situacao=', '') };
    }
  });

  comCsc('controle: API respondendo, nenhum aparelho em alerta e os cinco serviços rodando → verde, "Tudo funcionando"', () => {
    expect(lidos.todos).toEqual({ nivel: '0', situacao: 'Tudo funcionando' });
  });

  comCsc('o cenário do auditor: SÓ a Sincronização parada → amarelo e a frase diz o serviço (antes: verde e "Tudo funcionando")', () => {
    expect(lidos.sync).toEqual({ nivel: '1', situacao: 'Serviço parado: Sincronização' });
    expect(lidos.dois).toEqual({ nivel: '1', situacao: '2 serviços parados: Banco de dados, Sincronização' });
  });

  comCsc('serviço parado e aparelho sem contato juntos → amarelo, os dois na mesma frase', () => {
    expect(lidos['sync-e-caixa']).toEqual({ nivel: '1', situacao: 'Serviço parado: Sincronização · 1 aparelho parou de responder' });
  });

  // Os controles do auditor passam no código antigo e no novo (só o serviço parado muda).
  comCsc('controles do auditor: aparelho sem contato → amarelo com o aparelho; API que não responde → cinza (pare o serviço ou não)', () => {
    expect(lidos.caixa).toEqual({ nivel: '1', situacao: '1 aparelho parou de responder' });
    expect(lidos.api).toEqual({ nivel: '2', situacao: 'O sistema deste servidor não responde' });
    expect(lidos['api-parada']).toEqual({ nivel: '2', situacao: 'O sistema deste servidor não responde' });
  });

  it('as peças no fonte (roda também no CI): nenhuma chamada do nível ou da frase sem os serviços', () => {
    const cs = readFileSync(CS, 'utf8');
    expect(cs).toMatch(/public static int Nivel\(Dictionary<string, object> est, bool\[\] servicos\)/);
    expect(cs).toMatch(/public static string Situacao\(Dictionary<string, object> est, bool\[\] servicos\)/);
    expect(cs).not.toMatch(/\b(Nivel|Situacao)\((est|Estado)\)/);
    // o diagnóstico (o que o ícone mostraria) lê os serviços e diz cada um
    expect(cs).toMatch(/bool\[\] sv = Servicos\.Ler\(\);\s*sb\.AppendLine\("nivel=" \+ Bandeja\.Nivel\(est, sv\)\);/);
    expect(cs).toContain('sb.AppendLine("servicos=" +');
    expect([...cs].filter((c) => c.charCodeAt(0) > 127)).toEqual([]); // o csc lê na página de código do Windows
  });
});

// ===================== EDGE-R1-131 =====================
const ler = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
const esperar = async (cond: () => boolean, ms: number) => {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return cond();
};
/** Roda o ícone e devolve o código de saída (-1 se nem terminou no prazo). */
const rodar = (args: string[]) =>
  new Promise<number>((ok) =>
    execFile(exe, ['--raiz', pasta, ...args], { timeout: 70_000 }, (e: any) => ok(e ? (typeof e.code === 'number' ? e.code : -1) : 0)),
  );

describe('EDGE-R1-131: o --abrir painel com o ícone aberto vai ao ícone aberto', () => {
  comCsc('sem ícone aberto: a chamada com --abrir painel vira o ícone e abre o painel', async () => {
    const reg = join(pasta, `sem-instancia-${process.pid}.txt`);
    const saiu = rodar(['--teste-entrada', reg, '--abrir', 'painel']);
    expect(await esperar(() => ler(reg).includes('abriu o painel (painel)'), 30_000)).toBe(true);
    writeFileSync(`${reg}.fim`, 'sim');
    expect(await saiu).toBe(0);
  });

  comCsc('o cenário do auditor: com o ícone aberto, a 2ª chamada entrega o pedido e sai com 0 — o aberto mostra o painel (antes: nada)', async () => {
    const reg = join(pasta, `com-instancia-${process.pid}.txt`);
    const aberto = rodar(['--teste-entrada', reg]);
    try {
      expect(await esperar(() => ler(reg).includes('no ar'), 30_000)).toBe(true);
      expect(await rodar(['--teste-entrada', reg, '--abrir', 'painel'])).toBe(0);
      expect(await esperar(() => ler(reg).includes('abriu o painel (encaminhado)'), 5_000)).toBe(true);
      // o ícone aberto é um só: a 2ª chamada não virou outro ícone
      expect(ler(reg).match(/no ar/g)).toHaveLength(1);
    } finally {
      writeFileSync(`${reg}.fim`, 'sim');
      await aberto;
    }
  });

  comCsc('controle: a 2ª chamada SEM --abrir (o início do Windows com o ícone aberto) só sai — não abre o painel', async () => {
    const reg = join(pasta, `sem-abrir-${process.pid}.txt`);
    const aberto = rodar(['--teste-entrada', reg]);
    try {
      expect(await esperar(() => ler(reg).includes('no ar'), 30_000)).toBe(true);
      expect(await rodar(['--teste-entrada', reg])).toBe(0);
      await new Promise((r) => setTimeout(r, 1_000));
      expect(ler(reg)).not.toContain('abriu o painel');
    } finally {
      writeFileSync(`${reg}.fim`, 'sim');
      await aberto;
    }
  });

  it('as peças no fonte (roda também no CI): a 2ª chamada encaminha ANTES de sair, e o ícone de verdade escuta', () => {
    const cs = readFileSync(CS, 'utf8');
    expect(cs).toMatch(
      /if \(!novo\)\s*\{[^}]*?if \(abrir != null && !substituir\) return Instancia\.Encaminhar\(10000\) \? 0 : 5;[\s\S]*?if \(!substituir\) return 0;/,
    );
    expect(cs).toMatch(/new Mutex\(true, Instancia\.Trava, out novo\)/);
    expect(cs).toMatch(/pedidoDeAbrir = Instancia\.Ouvir\(delegate \{ try \{ ui\.BeginInvoke\(new MethodInvoker\(delegate \{ MostrarPainel\(\); \}\)\); \} catch \{ \} \}\);/);
    // o teste da entrada usa a MESMA escuta do ícone (só a abertura vira uma linha no registro)
    expect(cs).toMatch(/static int TesteDaEntrada\(string registro, string abrir\)[\s\S]*?using \(Instancia\.Ouvir\(/);
  });
});
