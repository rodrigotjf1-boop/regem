import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PC DA LOJA — auditoria de Impressão, RODADA 3 (30/11/2026). As peças comuns (edge/escpos.mjs) rodam em Node puro no
// pc-da-loja-r3.cenarios.mjs; aqui se confere o resultado e que a estação, o agente e o ícone usam essas peças.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const fonte = (arq: string) => readFileSync(join(EDGE, arq), 'utf8').replace(/\r\n/g, '\n');

describe('PC da loja — auditoria de Impressão, rodada 3', () => {
  let r: any;
  beforeAll(() => {
    const p = spawnSync(process.execPath, [join(__dirname, 'pc-da-loja-r3.cenarios.mjs')], { encoding: 'utf8', timeout: 60_000 });
    if (p.status !== 0) throw new Error(`cenários falharam: ${p.stderr || p.error}`);
    r = JSON.parse(p.stdout.trim().split('\n').pop()!);
  });

  // A impressora aceitava os bytes e segurava a conexão aberta: a espera pelo fechamento estourava e o envio REJEITAVA — o agente
  // repetia a via 3 vezes e terminava em falha, sem recibo local.
  it('IMP-R3-03: a via entregue cuja conexão não fecha é entrega INCERTA (não rejeita, não repete); a não entregue rejeita', () => {
    expect(r.seguraAberta).toMatchObject({ incerta: true, conexoes: 1 });
    expect(r.seguraAberta.recebidos).toBe(r.seguraAberta.esperado); // chegou inteira, uma vez
    expect(r.seguraAberta.detalhe).toMatch(/confira/);
    expect(r.seguraAberta.ms).toBeLessThan(3000);
    expect(r.normal).toEqual({ incerta: false });
    expect(r.desligada.rejeitou).toBeTruthy(); // nada entregue: a nova tentativa é segura
  });

  it('IMP-R3-03: o agente envia pela peça comum, conta a via incerta como saída e avisa a nuvem ("confira a via")', () => {
    const agente = fonte('print-agent.mjs');
    expect(agente).toContain('enviarTcpComEntrega(');
    expect(agente).not.toMatch(/sock\.write\(buffer, \(\) => sock\.end\(\)\)/); // a versão que rejeitava no fechamento
    expect(agente).toMatch(/if \(w\?\.incerta\) incerta = /);
    expect(agente).toMatch(/await confirmarImpresso\(job, incerta\)/);
  });

  // Com o disco cheio depois de 5 linhas na compactação, o arquivo ficava com 5 linhas; reiniciado, o agente emitia J9999 de novo.
  it('IMP-R2-07: o disco que enche no meio da compactação não apaga a memória — o arquivo de antes fica inteiro', () => {
    expect(r.discoCheio).toEqual({
      compactou: false, escritas: 1, tamanhoDepois: 9999, temOUltimo: true, temOPrimeiro: true, sobrouOAoLado: false,
    });
    expect(r.discoBom).toEqual({ trocou: true, tamanho: 9999, temOUltimo: true, sobrouOAoLado: false });
  });

  it('IMP-R3-02 / IMP-R1-04: os avisos do agente e da estação levam a marca da tentativa; o "impresso" incerto diz que é incerto', () => {
    expect(r.avisos.erro).toEqual({ maquina: 'CAIXA-A', tentativa: '0123456789abcdef', erro: 'caiu', definitivo: false });
    expect(r.avisos.impresso).toEqual({ maquina: 'CAIXA-A', tentativa: '0123456789abcdef' });
    expect(r.avisos.impressoIncerto).toEqual({ maquina: 'CAIXA-A', tentativa: '0123456789abcdef', incerta: 'confira a via' });
    expect(r.avisos.semMarca).toEqual({ maquina: 'CAIXA-A', erro: 'caiu', definitivo: false }); // servidor antigo: igual a antes
    expect(r.avisos.daTentativa).toEqual({ tentativa: '0123456789abcdef' });
    expect(r.avisos.daTentativaSem).toEqual({});
    const agente = fonte('print-agent.mjs');
    expect(agente).toMatch(/tentativa: job\.tentativa/);
    expect(agente).toMatch(/\/renovar`, \{ method: 'POST', body: JSON\.stringify\(\{ maquina: MAQUINA, \.\.\.daTentativa\(job\) \}\)/);
    const estacao = fonte('estacao-impressao.mjs');
    for (const rota of ['impresso', 'interrompido', 'renovar']) expect(estacao).toMatch(new RegExp(`/${rota}\`, \\{[^}]*\\.\\.\\.daTentativa\\(job\\)`));
    expect((estacao.match(/\/devolver`, \{ \.\.\.daTentativa\((resto\.)?job\) \}/g) ?? []).length).toBe(4); // os 4 "devolver"
    expect((estacao.match(/\/erro`, \{[^\n]*\.\.\.daTentativa\(job\)/g) ?? []).length).toBe(3); // os 3 "erro"
  });

  // A 1ª via saiu e a impressora ficou sem papel ANTES da 2ª: os avisos de interrupção se perdiam e a memória não tinha a via que
  // saiu — a volta sem a marca imprimia as duas de novo como originais (3 emissões originais).
  it('IMP-R1-07: na interrupção, a estação anota as vias que saíram ANTES do aviso (como no caminho do erro)', () => {
    const estacao = fonte('estacao-impressao.mjs');
    const ramo = estacao.slice(estacao.indexOf('  if (parada) {'), estacao.indexOf("return 'parada';"));
    const anota = ramo.indexOf('memoria.lembrarParcial(job.id');
    const avisa = ramo.indexOf('/interrompido`');
    expect(anota).toBeGreaterThan(-1);
    expect(avisa).toBeGreaterThan(anota);
  });

  // O ícone dizia "Ultimo cupom reimpresso" com a entrega incerta (USB/rede sem confirmação).
  it('IMP-R3-07: a reimpressão e o teste incertos chegam ao histórico e ao ícone ("confira a via"), não como sucesso puro', () => {
    const estacao = fonte('estacao-impressao.mjs');
    const reimp = estacao.slice(estacao.indexOf('async function reimprimirUltimo('), estacao.indexOf('async function pausarImpressora('));
    expect(reimp).toMatch(/w\?\.incerta \? 'incerto' : 'reimpresso'/);
    expect(reimp).toMatch(/incerta: true, detalhe: w\.detalhe/);
    const envio = estacao.slice(estacao.indexOf('async function enviarUmaAgora('), estacao.indexOf('async function testarImpressora('));
    expect((envio.match(/return \{ incerta: /g) ?? []).length).toBe(2); // USB e rede
    const cs = fonte('bandeja/RegemEstacao.cs');
    expect(cs).toContain('E.Sim(r, "incerta") ? AVISO_INCERTA : null');
    expect(cs).toContain('if (s == "incerto") return');
    expect([...cs].filter((c) => c.charCodeAt(0) > 127)).toEqual([]); // o csc lê na página de código do Windows
  });
});
