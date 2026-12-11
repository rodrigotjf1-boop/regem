import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O PAINEL do ícone "Regem — servidor da loja" (backend/edge/bandeja/RegemServidor.cs) — pedido do dono (10/12/2026, com a foto
// do painel): "tirar esses lotes de carregamento que faz a tela piscar". O ícone lê o /estado a cada 5 s, e a assinatura do
// redesenho levava o estado INTEIRO (com o "agora" da leitura, o "vistoEm" e os textos "há N s") e o "lido há N s": o painel
// era refeito do zero a cada leitura — centenas de controles criados de novo e mostrados em lotes — e os velhos ficavam vivos
// (Controls.Clear sem Dispose: as janelas se acumulavam no processo).
// Agora: o que só corre com o relógio troca o texto no lugar (os mesmos controles); os controles só se refazem quando o que o
// painel mostra muda, e os velhos são descartados; as partes que se refazem se pintam de uma vez (WS_EX_COMPOSITED), nunca a
// parte da caixa de busca (o cursor de texto).
// O .cs é compilado como o package.mjs compila; um programa de teste carrega o .exe, monta o painel fora da tela (o modo de
// captura) e passa por uma sequência de leituras, contando os controles novos, os velhos ainda vivos e as janelas do processo.
// BANDEJA_DO_TESTE: outro .cs (o antigo, para a prova de que o teste reprova nele).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const CS = process.env.BANDEJA_DO_TESTE || join(EDGE, 'bandeja', 'RegemServidor.cs');
const csc = process.env.SystemRoot ? join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe') : '';
const temCsc = !!csc && existsSync(csc);
if (!temCsc) console.warn('icone-servidor-painel.spec: sem o csc do .NET Framework — a parte compilada fica PULADA');
const comCsc = temCsc ? it : it.skip;
jest.setTimeout(180_000);

const PAINEL_CS = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class LerPainel
{
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern uint GetGuiResources(IntPtr p, uint f);

    static void Juntar(Control c, List<Control> r) { foreach (Control x in c.Controls) { r.Add(x); Juntar(x, r); } }

    [STAThread]
    static int Main(string[] a)
    {
        Application.EnableVisualStyles();
        Assembly asm = Assembly.LoadFrom(a[0]);
        Type tApi = asm.GetType("Regem.Servidor.Api", true), tB = asm.GetType("Regem.Servidor.Bandeja", true), tP = asm.GetType("Regem.Servidor.PainelForm", true);
        object api = Activator.CreateInstance(tApi);
        object b = tB.GetConstructor(new Type[] { tApi }).Invoke(new object[] { api });
        tB.GetField("EstadoServicos").SetValue(b, new bool[] { true, true, true, true, true });
        Form p = (Form)tP.GetConstructor(new Type[] { tB }).Invoke(new object[] { b });
        JavaScriptSerializer js = new JavaScriptSerializer();
        StringBuilder sb = new StringBuilder();
        HashSet<Control> antes = null;
        foreach (string linha in File.ReadAllLines(a[1]))
        {
            if (linha.Trim() == "") continue;
            string[] x = linha.Split('\\t'); // nome, estado, segundos desde a leitura
            tB.GetField("Estado").SetValue(b, (Dictionary<string, object>)js.DeserializeObject(x[1]));
            tB.GetField("LidoEm").SetValue(b, DateTime.UtcNow.AddSeconds(-int.Parse(x[2])));
            if (antes == null) ((Bitmap)tP.GetMethod("Capturar").Invoke(p, new object[] { "claro", "todos", 660 })).Dispose();
            else tP.GetMethod("Mostrar").Invoke(p, null);
            Application.DoEvents();
            List<Control> agora = new List<Control>();
            Juntar(p, agora);
            HashSet<Control> agoraSet = new HashSet<Control>(agora);
            int novos = 0, soltos = 0;
            if (antes != null)
            {
                foreach (Control c in agora) if (!antes.Contains(c)) novos++;
                foreach (Control c in antes) if (!agoraSet.Contains(c) && !c.IsDisposed) soltos++;
            }
            List<string> textos = new List<string>();
            foreach (Control c in agora) if (c is Label) textos.Add(c.Text.Replace("\\r", " ").Replace("\\n", " "));
            sb.AppendLine(x[0] + "\\tnovos=" + novos + "\\tsoltos=" + soltos + "\\tjanelas=" + GetGuiResources(Process.GetCurrentProcess().Handle, 1) +
                "\\ttextos=" + string.Join(" | ", textos.ToArray()));
            antes = agoraSet;
        }
        // Quem se pinta de uma vez (WS_EX_COMPOSITED = 0x02000000) e quem nao.
        List<string> comp = new List<string>();
        comp.Add("form=" + ((GetWindowLong(p.Handle, -20) & 0x02000000) != 0 ? 1 : 0));
        foreach (string n in new string[] { "lista", "cabecalho", "faixa", "servidor", "filtros", "rodape", "topo", "caixaBusca", "busca" })
        {
            Control c = (Control)tP.GetField(n, BindingFlags.NonPublic | BindingFlags.Instance).GetValue(p);
            comp.Add(n + "=" + ((GetWindowLong(c.Handle, -20) & 0x02000000) != 0 ? 1 : 0));
        }
        sb.AppendLine("composto\\t" + string.Join(",", comp.ToArray()));
        File.WriteAllText(a[2], sb.ToString(), new UTF8Encoding(false));
        return 0;
    }
}
`;

type Ap = Record<string, unknown>;
const aparelho = (id: string, nome: string, tipo: string, situacao: string, linha: string, vistoEm: string, ip: string | null = null): Ap => ({
  id,
  tipo,
  nome,
  situacao,
  linha,
  vistoEm,
  ip,
  versao: null,
  versaoDe: null,
  versaoAntiga: false,
  linhaVersao: null,
  alerta: situacao === 'caiu' && ['pdv', 'estacao_impressao', 'kds'].includes(tipo),
  estacaoId: null,
  acoes: { codigo: true, revogar: true, reativar: false },
});
const estado = (agoraMs: number, nuvem: string, aparelhos: Ap[]) => {
  const ativos = aparelhos.filter((a) => a.situacao !== 'revogado');
  return JSON.stringify({
    agora: new Date(agoraMs).toISOString(),
    servidor: { versao: '1.30.19', loja: 'Loja Centro', nuvem: { situacao: 'ok', linha: nuvem } },
    resumo: {
      total: ativos.length,
      conectados: ativos.filter((a) => a.situacao === 'conectado').length,
      caidos: ativos.filter((a) => a.situacao === 'caiu').length,
      versaoAntiga: 0,
      alerta: ativos.some((a) => a.alerta),
    },
    aparelhos,
  });
};

const T0 = Date.parse('2026-12-10T22:00:00.000Z');
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
// A leitura de agora e a de 5 s depois: só o relógio andou (o "agora", o "vistoEm" e os "há N s").
const INICIO = estado(T0, 'nuvem sincronizada agora', [
  aparelho('a1', 'Caixa 1', 'pdv', 'conectado', 'conectado agora · 192.168.1.20', iso(0), '192.168.1.20'),
  aparelho('a2', 'KDS Cozinha', 'kds', 'conectado', 'conectado agora', iso(-1)),
  aparelho('a3', 'Caixa 2', 'pdv', 'caiu', 'parou de responder há 1 min', iso(-60)),
  aparelho('a4', 'Totem 1', 'totem', 'conectado', 'em uso · última chamada há 20 s', iso(-20)),
]);
const OUTRA_LEITURA = estado(T0 + 5_000, 'nuvem sincronizada há 12 s', [
  aparelho('a1', 'Caixa 1', 'pdv', 'conectado', 'conectado agora · 192.168.1.20', iso(5), '192.168.1.20'),
  aparelho('a2', 'KDS Cozinha', 'kds', 'conectado', 'conectado agora', iso(4)),
  aparelho('a3', 'Caixa 2', 'pdv', 'caiu', 'parou de responder há 2 min', iso(-60)),
  aparelho('a4', 'Totem 1', 'totem', 'conectado', 'em uso · última chamada há 25 s', iso(-20)),
]);
// O Caixa 2 voltou: o que o painel mostra mudou (a bolinha, a faixa, os filtros).
const VOLTOU = estado(T0 + 10_000, 'nuvem sincronizada agora', [
  aparelho('a1', 'Caixa 1', 'pdv', 'conectado', 'conectado agora · 192.168.1.20', iso(10), '192.168.1.20'),
  aparelho('a2', 'KDS Cozinha', 'kds', 'conectado', 'conectado agora', iso(9)),
  aparelho('a3', 'Caixa 2', 'pdv', 'conectado', 'conectado agora', iso(10)),
  aparelho('a4', 'Totem 1', 'totem', 'conectado', 'em uso · última chamada há 30 s', iso(-20)),
]);
// Dois aparelhos do mesmo grupo trocam de lugar com a MESMA forma: a linha não pode ficar com o texto e as ações do outro.
const TROCARAM = estado(T0 + 15_000, 'nuvem sincronizada agora', [
  aparelho('a3', 'Caixa 2', 'pdv', 'conectado', 'conectado agora', iso(15)),
  aparelho('a2', 'KDS Cozinha', 'kds', 'conectado', 'conectado agora', iso(14)),
  aparelho('a1', 'Caixa 1', 'pdv', 'conectado', 'conectado agora · 192.168.1.20', iso(15), '192.168.1.20'),
  aparelho('a4', 'Totem 1', 'totem', 'conectado', 'em uso · última chamada há 35 s', iso(-20)),
]);
const VOLTAS = 30;

type Passo = { novos: number; soltos: number; janelas: number; textos: string[] };
let pasta = '';
const passos: Record<string, Passo> = {};
let composto: Record<string, string> = {};

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-icone-painel-'));
  if (!temCsc) return;
  const exe = join(pasta, 'RegemServidor.exe');
  execFileSync(csc, ['-nologo', '-optimize+', '-target:winexe', `-out:${exe}`, `-win32icon:${join(EDGE, 'regem.ico')}`,
    '-r:System.Web.Extensions.dll', '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', '-r:System.ServiceProcess.dll', CS], { stdio: 'pipe' });
  const prog = join(pasta, 'ler-painel.exe');
  writeFileSync(join(pasta, 'ler-painel.cs'), PAINEL_CS);
  execFileSync(csc, ['-nologo', '-target:exe', `-out:${prog}`, '-r:System.Web.Extensions.dll', '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll',
    join(pasta, 'ler-painel.cs')], { stdio: 'pipe' });
  const linhas = [
    ['inicio', INICIO, '0'],
    ['outra-leitura', OUTRA_LEITURA, '15'],
    ['voltou', VOLTOU, '0'],
    ['trocaram', TROCARAM, '0'],
  ];
  // O caixa cai e volta várias vezes: cada vez o painel se refaz — e as janelas do processo não podem crescer.
  for (let i = 1; i <= VOLTAS; i++) linhas.push([`caiu-${i}`, OUTRA_LEITURA, '0'], [`voltou-${i}`, VOLTOU, '0']);
  writeFileSync(join(pasta, 'passos.txt'), linhas.map((l) => l.join('\t')).join('\r\n'));
  execFileSync(prog, [exe, join(pasta, 'passos.txt'), join(pasta, 'painel.txt')], { stdio: 'pipe', timeout: 150_000 });
  for (const l of readFileSync(join(pasta, 'painel.txt'), 'utf8').split(/\r?\n/).filter(Boolean)) {
    const [nome, ...resto] = l.split('\t');
    if (nome === 'composto') {
      composto = Object.fromEntries(resto[0].split(',').map((p) => p.split('=') as [string, string]));
      continue;
    }
    const campo = (k: string) => resto.find((r) => r.startsWith(`${k}=`))!.slice(k.length + 1);
    passos[nome] = { novos: Number(campo('novos')), soltos: Number(campo('soltos')), janelas: Number(campo('janelas')), textos: campo('textos').split(' | ') };
  }
});
afterAll(() => {
  try {
    rmSync(pasta, { recursive: true, force: true });
  } catch {
    /* um .exe ainda saindo: a pasta temporária fica */
  }
});

describe('o painel do ícone do servidor não pisca nem aparece em lotes a cada leitura', () => {
  comCsc('controle: o painel montado mostra a loja, a nuvem e cada aparelho com a linha dele', () => {
    const t = passos.inicio.textos;
    expect(t).toContain('Loja Centro · lido agora');
    expect(t).toContain('versão 1.30.19 · nuvem sincronizada agora');
    expect(t).toContain('Caixa 1');
    expect(t).toContain('parou de responder há 1 min');
    expect(t).toContain('em uso · última chamada há 20 s');
  });

  comCsc('o cenário do dono: outra leitura em que só o relógio andou NÃO refaz nada — os mesmos controles, com os textos de agora (antes: tudo refeito)', () => {
    const p = passos['outra-leitura'];
    expect({ novos: p.novos, soltos: p.soltos }).toEqual({ novos: 0, soltos: 0 });
    expect(p.textos.some((t) => /^Loja Centro · lido há 1[5-9] s$/.test(t))).toBe(true);
    expect(p.textos).toContain('versão 1.30.19 · nuvem sincronizada há 12 s');
    expect(p.textos).toContain('parou de responder há 2 min');
    expect(p.textos).toContain('em uso · última chamada há 25 s');
    // nada do texto velho ficou na tela
    expect(p.textos).not.toContain('parou de responder há 1 min');
    expect(p.textos).not.toContain('em uso · última chamada há 20 s');
    expect(p.textos).not.toContain('versão 1.30.19 · nuvem sincronizada agora');
  });

  comCsc('quando o que o painel mostra muda (o caixa voltou), ele se refaz — e os controles velhos são descartados (antes: ficavam vivos)', () => {
    const p = passos.voltou;
    expect(p.novos).toBeGreaterThan(0);
    expect(p.soltos).toBe(0);
    expect(p.textos).toContain('Tudo funcionando');
    expect(p.textos).not.toContain('parou de responder há 2 min');
  });

  comCsc('aparelhos que trocam de lugar refazem a lista na ordem nova — uma linha nunca fica com o texto de outro aparelho', () => {
    const antes = passos.voltou.textos;
    const depois = passos.trocaram.textos;
    expect(antes.indexOf('Caixa 1')).toBeLessThan(antes.indexOf('Caixa 2'));
    expect(depois.indexOf('Caixa 2')).toBeLessThan(depois.indexOf('Caixa 1'));
    expect(depois[depois.indexOf('Caixa 1') + 1]).toBe('conectado agora · 192.168.1.20');
    expect(depois[depois.indexOf('Caixa 2') + 1]).toBe('conectado agora');
    expect(passos.trocaram.soltos).toBe(0);
  });

  comCsc(`o caixa cai e volta ${VOLTAS} vezes: o painel se refaz a cada vez sem acumular janelas no processo (antes: cresciam a cada redesenho)`, () => {
    let soltos = 0;
    for (let i = 1; i <= VOLTAS; i++) soltos += passos[`caiu-${i}`].soltos + passos[`voltou-${i}`].soltos;
    expect(soltos).toBe(0);
    const cresceu = passos[`voltou-${VOLTAS}`].janelas - passos['voltou-1'].janelas;
    expect(cresceu).toBeLessThanOrEqual(10);
  });

  comCsc('as partes que se refazem se pintam de uma vez (WS_EX_COMPOSITED); a janela e a parte da caixa de busca, não (o cursor de texto)', () => {
    expect(composto).toEqual({
      form: '0',
      lista: '1',
      cabecalho: '1',
      faixa: '1',
      servidor: '1',
      filtros: '1',
      rodape: '1',
      topo: '0',
      caixaBusca: '0',
      busca: '0',
    });
  });

  it('as peças no fonte (roda também no CI): a assinatura sem o relógio, os rótulos vivos, o descarte e a pintura de uma vez', () => {
    const cs = readFileSync(CS, 'utf8');
    const ini = cs.indexOf('public class PainelForm : Form');
    const painel = cs.slice(ini, cs.indexOf('public class CodigoForm', ini));
    expect(ini).toBeGreaterThan(0);
    // a assinatura do redesenho tira o que só corre com o relógio
    expect(painel).toMatch(/public static string Estrutura\(Dictionary<string, object> est\)[\s\S]*?r\.Remove\("agora"\);[\s\S]*?n\.Remove\("linha"\);[\s\S]*?x\.Remove\("linha"\);\s*x\.Remove\("vistoEm"\);/);
    expect(painel).toMatch(/: Estrutura\(est\)\)/);
    expect(painel).not.toMatch(/new JavaScriptSerializer\(\)\.Serialize\(est\)/);
    expect(painel).not.toMatch(/TotalSeconds \/ 10/);
    // igual: só os textos vivos, no lugar
    expect(painel).toMatch(/if \(assinatura == desenhado\)\s*\{\s*AtualizarVivos\(est\);\s*return;\s*\}/);
    expect(painel).toMatch(/Vivo\(sub, TextoDoCabecalho\);/);
    expect(painel).toMatch(/Vivo\(l, TextoDoServidor\);/);
    expect(painel).toMatch(/Vivo\(linha, delegate \{ return TextoDaLinha\(Atual\(a\)\); \}\);/);
    // os filhos só saem por Limpar (que descarta), nunca por Controls.Clear solto
    expect(painel.match(/Controls\.Clear\(\)/g)).toHaveLength(1);
    expect(painel).toMatch(/void Limpar\(Control pai\)[\s\S]*?pai\.Controls\.Clear\(\);\s*paraDescartar\.AddRange\(velhos\);/);
    expect(painel).toMatch(/Descartar\(\);\s*\}/);
    // a pintura de uma vez: nas partes que se refazem, nunca na janela nem na caixa de busca
    expect(cs).toMatch(/sealed class PainelInteiro : Panel\s*\{\s*protected override CreateParams CreateParams \{ get \{ CreateParams p = base\.CreateParams; p\.ExStyle \|= PainelForm\.Composto; return p; \} \}/);
    expect(painel).toMatch(/internal const int Composto = 0x02000000;/);
    expect(painel).toMatch(/readonly Panel cabecalho = new PainelInteiro\(\), caixaBusca = new Panel\(\), rodape = new PainelInteiro\(\);/);
    expect(painel).toMatch(/readonly Panel lista = new PainelInteiro\(\);/);
    expect(painel).toMatch(/readonly TableLayoutPanel topo = new TableLayoutPanel\(\);/);
    expect(painel).not.toMatch(/override CreateParams/);
    expect([...cs].filter((c) => c.charCodeAt(0) > 127)).toEqual([]); // o csc lê na página de código do Windows
  });
});
