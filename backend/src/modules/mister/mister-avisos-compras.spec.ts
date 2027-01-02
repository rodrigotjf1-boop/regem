import type { Permissoes } from '../../auth/permissoes';
import { respostasGuardadas } from '../../common/respostas-do-roteiro.teste-spec';
import type {
  CobrancaPronta, CreditoQueNaoVeio, EntregaQueAtrasa, LicencaQueVence, MensagemMandada, PedidoParaMandar, PrecoQueMudou,
} from '../compras-prontas/compras-para-avisar';
import type { Loja } from '../compras-prontas/compras-prontas.comum';
import type { PreviaDoEnvio } from '../compras-prontas/envio/envio.telas';
import type { PedidoNaGaveta } from '../compras-prontas/pedidos-prontos.telas';
import type { PratoQueApertou } from '../lucro-do-prato/lucro-para-avisar.service';
import { areaDoAviso } from './mister-areas';
import {
  aContaDoPedido, botoesDasCompras, comprasPelaConexao, comprasPodeIrA, corpoDasCompras, ehAvisoDasCompras, lerBotaoDoAviso, ondeFica, oTextoDasCompras, prazoDasCompras, semRespostaNasCompras,
  situacoesDasCompras, TEXTOS_DO_AVISO_DAS_COMPRAS, TIPOS_DAS_COMPRAS, type DaEmpresa, type DoLucro, type Leitor,
} from './mister-avisos-compras';
import { deveEscrever, grupoEscritoDoTipo } from './mister-avisos-escritos';
import type { AvisoVisto } from './mister-avisos-fiscal';
import { conferirRegras, destinosAceitos, mudouDeMarco, textoDoAviso, textoDoLembrete, TIPOS_DE_AVISO } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { oAvisoMostrou } from './mister-compras';
import { GRUPOS_DE_AVISO_ESCRITO } from './mister-conversa-config.service';
import { parametrosDoAviso } from './mister-modelos';
import { AVISOS_OBRIGATORIOS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DAS COMPRAS (fase F5; protótipo `mockups/regem-compras-e-fornecedores.html`, "No celular"), pelas regras: o que sai, quando, uma
// vez só e para quem. A `volta` daqui faz em memória o que a volta dos avisos faz com o que recebe: reabre calado o que fechou sozinho, grava,
// lembra quando o marco muda e fecha o que não veio. A mesma coisa contra o banco está em `mister-avisos-compras-pg.spec.ts`.
//
// O pedido, o preço e a gaveta são os que os serviços de verdade deram aos roteiros das telas. Todo instante é dito: nada depende do dia de hoje.

const EMPRESA = '11111111-1111-4111-8111-111111111111';
const CENTRO = '22222222-2222-4222-8222-222222222222';
const NORTE = '33333333-3333-4333-8333-333333333333';
const FUSO = 'America/Sao_Paulo';
const UNICA: Loja = { id: CENTRO, nome: 'Loja Centro', fuso: FUSO, sozinha: true };
const LOJA_CENTRO: Loja = { ...UNICA, nome: 'Centro', sozinha: false };
const LOJA_NORTE: Loja = { id: NORTE, nome: 'Norte', fuso: FUSO, sozinha: false };
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** No relógio de Brasília: "2027-01-12 10:00". */
const em = (quando: string): Date => new Date(`${quando.replace(' ', 'T')}:00-03:00`);

const PREVIA: PreviaDoEnvio = respostasGuardadas('envio-do-pedido-respostas.json')['previa'];
const GAVETA: PedidoNaGaveta = respostasGuardadas('pedidos-prontos-respostas.json')['pedido · litoral'];
const PRECOS = respostasGuardadas('precos-respostas.json');

/** Terça, 12/01: o pedido das bebidas sai até as 15:00. */
const pedido = (x: Partial<PedidoParaMandar> = {}): PedidoParaMandar => ({
  tenantId: EMPRESA, loja: UNICA, id: id(4), numero: 4, versao: 1, fornecedor: 'Bebidas Litoral', limiteDia: '2027-01-12', limiteHora: '15:00', texto: PREVIA.mensagens[0].texto,
  eventos: GAVETA.eventos, centavos: 183540, semPreco: 0, falta: null, gerente: { acao: 'mandar', porque: null }, pediu: null, ...x,
});
const preco = (x: Partial<PrecoQueMudou> = {}): PrecoQueMudou => ({
  tenantId: EMPRESA, loja: UNICA, situacao: 'subiu', dia: '2027-01-12', aviso: 'subiu 12% em uma nota. 9 pontos acima do mercado.', gaveta: PRECOS['insumo · mucarela'], ...x,
});
const cobranca = (x: Partial<CobrancaPronta> = {}): CobrancaPronta => ({
  tenantId: EMPRESA, loja: UNICA, id: id(9), numero: 9, versao: 1, fornecedor: 'Hortifrúti Vale Verde', contato: 'Marcos', centavos: 9600, conferidaEm: '2027-01-11T12:41:00.000Z',
  diferencas: [{ id: id(91), versao: 2, oQue: 'a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8', conferiu: 'Ana', conferidaEm: '2027-01-11T12:41:00.000Z', comFoto: true }], ...x,
});
const credito = (x: Partial<CreditoQueNaoVeio> = {}): CreditoQueNaoVeio => ({
  tenantId: EMPRESA, loja: UNICA, id: id(71), versao: 3, fornecedor: 'Distribuidora Boa Mesa', contato: 'Sônia', titulo: 'Veio 1 caixa a menos', produto: 'Cheddar fatiado, caixa de 4 kg',
  centavos: 14800, entregouDepois: '2027-01-11', rascunho: { id: id(10), numero: 10 }, ...x,
});
/** A mensagem que foi às 10:06, com quatro horas para responder. */
const mandada = (x: Partial<MensagemMandada> = {}): MensagemMandada => ({
  tenantId: EMPRESA, loja: UNICA, id: id(41), tipo: 'pedido', numero: 4, fornecedorId: id(401), fornecedor: 'Bebidas Litoral', contato: 'Caio', telefone: '(21) 90000-0000', canal: 'whatsapp',
  cotacaoId: null, produto: null, mandadaEm: '2027-01-12T13:06:00.000Z', responderAte: '2027-01-12T17:06:00.000Z', semResposta: false, resposta: null, ...x,
});
const respondida = (texto: string, x: Partial<MensagemMandada> = {}, resposta: Partial<NonNullable<MensagemMandada['resposta']>> = {}): MensagemMandada =>
  mandada({ resposta: { em: '2027-01-12T14:26:00.000Z', ultimaEm: '2027-01-12T14:26:00.000Z', texto, parou: true, ...resposta }, ...x });
const atraso = (x: Partial<EntregaQueAtrasa> = {}): EntregaQueAtrasa => ({
  tenantId: EMPRESA, loja: UNICA, fornecedorId: id(301), fornecedor: 'Hortifrúti Vale Verde', entregaEm: '2027-01-13', combinadaAs: '08:00', pedeAs: '07:00', atrasos: 4, de: 6, mediaMin: 100, ...x,
});
const licenca = (x: Partial<LicencaQueVence> = {}): LicencaQueVence => ({
  tenantId: EMPRESA, loja: UNICA, id: id(601), fornecedorId: id(311), fornecedor: 'Distribuidora Boa Mesa', validade: '2027-01-18', dias: 6, pedidaEm: null, ...x,
});
/** O prato que a nota da muçarela, a mesma do `preco()`, apertou. */
const apertou = (n: number, nome: string, x: Partial<PratoQueApertou> = {}): PratoQueApertou => ({
  tenantId: EMPRESA, loja: UNICA, id: id(700 + n), prato: id(800 + n), nome, dia: '2027-01-12', de: 1640, para: 1790, perdeEm: [], velho: false,
  causas: [{ itemId: PRECOS['insumo · mucarela'].itemId, nome: 'Muçarela', dia: '2027-01-12', pct: 12 }],
  sugestao: { lugar: 'ifood', de: 3690, para: 4090, deixa: 1243, volta: 46620, tambem: [] }, ...x,
});

// ─── Quem lê ─────────────────────────────────────────────────────────────────

const MANDA: Permissoes = { estoque: { ver: true, criar: true } };
const PRESIDENTE: Leitor = { nivel: 'presidente', unidadeId: null, lojaUnica: true };
const GERENTE: Leitor = { nivel: 'gerente', permissoes: MANDA, unidadeId: CENTRO, lojaUnica: true };
const GERENTE_QUE_VE: Leitor = { ...GERENTE, permissoes: { ...MANDA, ver_financeiro: true } };
const TODOS = [PRESIDENTE, GERENTE, GERENTE_QUE_VE];

type Gravado = AvisoVisto & { id: string };
type Dita = { fase: 'abriu' | 'lembrou'; aviso: Gravado };
/** O que esta pessoa lê no WhatsApp. */
const le = ({ fase, aviso }: Dita, l: Leitor = PRESIDENTE): string => oTextoDasCompras(fase === 'abriu' ? textoDoAviso(aviso as any) : textoDoLembrete(aviso), aviso, l);
const titulo = (d: Dita): string => le(d).split('\n')[0];
const botoes = (d: Dita, l: Leitor = PRESIDENTE, onde: 'conversa' | 'tela' = 'conversa'): string[] => botoesDasCompras(d.aviso, l, onde).map((b) => b.titulo);

function volta() {
  const avisos: Gravado[] = [];
  let n = 0;
  /** O que sairia nesta volta. O que não se diz é uma leitura boa e vazia; `null`, uma que falhou. */
  const passar = (quando: string, dela: Partial<DaEmpresa> = {}, lucro: Partial<DoLucro> = {}): Dita[] => {
    const agora = em(quando);
    const c: DaEmpresa = { pedidos: [], precos: [], cobrancas: [], creditos: [], mandadas: [], atrasos: [], licencas: [], ...dela };
    const situacoes = situacoesDasCompras(EMPRESA, c, structuredClone(avisos), agora, { pratos: [], junta: true, naoEspera: () => true, ...lucro });
    // A mesma chave duas vezes derrubaria a gravação da volta inteira.
    expect(new Set(situacoes.map((s) => s.chave)).size).toBe(situacoes.length);
    const ditas: Dita[] = [];
    for (const s of situacoes) {
      const desta = avisos.filter((a) => a.chave === s.chave);
      const novo = { titulo: s.titulo, detalhe: s.detalhe, dados: s.dados as Record<string, any> };
      const ultima = [...desta].sort((a, b) => b.abertoEm.localeCompare(a.abertoEm))[0];
      const reabre = ultima && !ultima.dados.respondidoEm && agora.getTime() - Date.parse(ultima.abertoEm) < DIAS_PARA_REABRIR * 86_400_000 ? ultima : undefined;
      const a = desta.find((x) => x.aberto) ?? reabre;
      if (a) {
        Object.assign(a, { ...novo, aberto: true, dados: { ...novo.dados, marcoAnterior: a.dados.marco } });
        if (mudouDeMarco(a.dados)) ditas.push({ fase: 'lembrou', aviso: a });
      } else {
        const aberto: Gravado = { id: id(9000 + ++n), unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, aberto: true, abertoEm: agora.toISOString(), ...novo };
        avisos.push(aberto);
        ditas.push({ fase: 'abriu', aviso: aberto });
      }
    }
    for (const a of avisos) if (a.aberto && !situacoes.some((s) => s.chave === a.chave)) a.aberto = false;
    return ditas.map((d) => structuredClone(d));
  };
  return {
    avisos, passar,
    abertos: (): string[] => avisos.filter((a) => a.aberto).map((a) => a.chave),
    /** A pessoa tocou num botão que responde: o aviso fecha, e a resposta fica nele. */
    responde: (a: Gravado, quando: string): void => void Object.assign(avisos.find((x) => x.id === a.id) as Gravado, { aberto: false, dados: { ...a.dados, respondidoEm: em(quando).toISOString() } }),
  };
}
/** Uma volta só, com um assunto: o aviso que abre. */
const um = (quando: string, dela: Partial<DaEmpresa>, lucro: Partial<DoLucro> = {}): Dita => {
  const ditas = volta().passar(quando, dela, lucro);
  expect(ditas).toHaveLength(1);
  return ditas[0];
};

// ─── O pedido que sai hoje ───────────────────────────────────────────────────

const PEDIDO_DO_PRESIDENTE = [
  '🛒 O pedido para Bebidas Litoral precisa sair hoje até as 15:00.',
  'Está pronto, é o rascunho 4:\n• Cerveja long neck: 7 caixas de 24 garrafas\n• Refrigerante em lata: 25 fardos de 12 latas',
  'Domingo, 17/01, tem jogo (Azulão x Estrela). Pelos dias parecidos, somei 60 garrafas e 40 latas.',
  'Dá R$ 1.835,40, pelos preços da última nota.',
  'Para mandar, digite *enviar 4*.',
];

describe('o pedido que precisa sair hoje', () => {
  it('cinco horas antes do limite, com o que vai nele e o que digitar; volta uma hora antes; mandado ou passada a hora, fecha sem dizer nada', () => {
    const v = volta();
    expect(v.passar('2027-01-12 09:59', { pedidos: [pedido()] })).toEqual([]);
    const [aviso] = v.passar('2027-01-12 10:00', { pedidos: [pedido()] });
    expect(le(aviso)).toBe(PEDIDO_DO_PRESIDENTE.join('\n\n'));
    for (const quando of ['2027-01-12 10:01', '2027-01-12 13:59']) expect(v.passar(quando, { pedidos: [pedido()] })).toEqual([]);
    const [lembrete] = v.passar('2027-01-12 14:00', { pedidos: [pedido()] });
    expect([lembrete.fase, le(lembrete)]).toEqual(['lembrou', [PEDIDO_DO_PRESIDENTE[0].replace('🛒', '🔔 Lembrete:'), ...PEDIDO_DO_PRESIDENTE.slice(1)].join('\n\n')]);
    expect(v.passar('2027-01-12 15:00', { pedidos: [pedido()] })).toEqual([]);
    expect(v.passar('2027-01-12 15:01', { pedidos: [pedido()] })).toEqual([]);
    expect([v.abertos(), v.avisos.length]).toEqual([[], 1]);

    const mandou = volta();
    mandou.passar('2027-01-12 10:00', { pedidos: [pedido()] });
    expect([mandou.passar('2027-01-12 10:30', { pedidos: [] }), mandou.abertos()]).toEqual([[], []]);
  });

  it('a hora de avisar sai da hora do limite: nunca antes das 6h, e o de madrugada na noite de antes', () => {
    const horas = (x: Partial<PedidoParaMandar>, dias: string[]): string[] => {
      const v = volta();
      const saiu: string[] = [];
      for (const dia of dias)
        for (let m = 0; m < 24 * 60; m += 15) {
          const quando = `${dia} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
          for (const d of v.passar(quando, { pedidos: [pedido(x)] })) saiu.push(`${d.fase} ${quando.slice(5)}`);
        }
      return saiu;
    };
    const [vespera, dia] = ['2027-01-11', '2027-01-12'];
    expect(horas({ limiteHora: '18:00' }, [vespera, dia])).toEqual(['abriu 01-12 13:00', 'lembrou 01-12 17:00']);
    expect(horas({ limiteHora: '12:00' }, [vespera, dia])).toEqual(['abriu 01-12 08:00', 'lembrou 01-12 11:00']);
    // Sem hora no cadastro: de manhã e no meio da tarde.
    expect(horas({ limiteHora: null }, [vespera, dia])).toEqual(['abriu 01-12 10:00', 'lembrou 01-12 16:00']);
    // Cedo demais para dois avisos: sai um, uma hora antes.
    expect(horas({ limiteHora: '08:30' }, [vespera, dia])).toEqual(['abriu 01-12 07:30']);
    expect(horas({ limiteHora: '07:00' }, [vespera, dia])).toEqual(['abriu 01-12 06:00']);
    // De madrugada: com a loja ainda aberta.
    expect(horas({ limiteHora: '02:00' }, [vespera, dia])).toEqual(['abriu 01-11 21:00', 'lembrou 01-11 23:00']);
    expect(horas({ limiteHora: '00:30' }, [vespera, dia])).toEqual(['abriu 01-11 19:30', 'lembrou 01-11 23:00']);
    const tituloAs = (quando: string, x: Partial<PedidoParaMandar>): string => titulo(um(quando, { pedidos: [pedido(x)] }));
    expect(tituloAs('2027-01-11 21:00', { limiteHora: '02:00' })).toBe('🛒 O pedido para Bebidas Litoral precisa sair até as 02:00 desta madrugada.');
    expect(tituloAs('2027-01-11 21:00', { limiteHora: '01:00' })).toBe('🛒 O pedido para Bebidas Litoral precisa sair até a 01:00 desta madrugada.');
    expect(tituloAs('2027-01-12 01:00', { limiteHora: '02:00' })).toBe('🛒 O pedido para Bebidas Litoral precisa sair hoje até as 02:00.');
    expect(tituloAs('2027-01-12 10:00', { limiteHora: null })).toBe('🛒 O pedido para Bebidas Litoral precisa sair hoje.');
  });

  it('a hora é a da loja: em Manaus, as 10h são 11h em Brasília', () => {
    const v = volta();
    const manaus = pedido({ loja: { ...UNICA, fuso: 'America/Manaus' } });
    expect(v.passar('2027-01-12 10:30', { pedidos: [manaus] })).toEqual([]);
    expect(v.passar('2027-01-12 11:00', { pedidos: [manaus] })).toHaveLength(1);
  });

  it('o que o aviso mostrou é o que o "enviar 4" manda: cada linha da mensagem está lá, igual, para quem vê e para quem não vê valores', () => {
    const d = um('2027-01-12 10:00', { pedidos: [pedido()] });
    for (const l of TODOS) expect(oAvisoMostrou(le(d, l), PREVIA)).toBe(true);
    // Alguém mudou a quantidade depois: a mensagem se mostra de novo.
    const mudou = structuredClone(PREVIA);
    mudou.mensagens[0].texto = mudou.mensagens[0].texto.replace('7 caixas', '8 caixas');
    expect(oAvisoMostrou(le(d), mudou)).toBe(false);
  });

  it('cada um lê o seu: o gerente sem valores não vê nenhum R$, e o que não pode mandar vê por quê', () => {
    const cabe = um('2027-01-12 10:00', { pedidos: [pedido()] });
    expect(le(cabe, GERENTE)).toBe(PEDIDO_DO_PRESIDENTE.filter((_, i) => i !== 3).join('\n\n'));
    expect(le(cabe, GERENTE_QUE_VE)).toBe(PEDIDO_DO_PRESIDENTE.join('\n\n'));
    // Com o PIN da conversa vencido, os valores esperam, também para quem os vê.
    expect(le(cabe, { ...PRESIDENTE, verValores: false })).not.toContain('R$');

    const passa = um('2027-01-12 10:00', { pedidos: [pedido({ gerente: { acao: 'pedir', porque: 'O teto do dia já foi usado: quem manda este é o presidente.' } })] });
    expect(le(passa, GERENTE).split('\n\n').slice(-1)).toEqual(['O teto do dia já foi usado: quem manda este é o presidente.']);
    expect(le(passa)).toBe(PEDIDO_DO_PRESIDENTE.join('\n\n'));
    expect([botoes(passa, GERENTE), botoes(passa), botoes(cabe, GERENTE)]).toEqual([['Pedir ao presidente', 'Ver a conta', 'Mudar'], ['Ver a conta', 'Mudar'], ['Ver a conta', 'Mudar']]);
    expect(botoesDasCompras(passa.aviso, GERENTE)[0].id).toBe(`cfo:pedir:${id(4)}:1`);
    // O que fica gravado, que qualquer um pode ler, não tem valor nem a frase que manda.
    expect(cabe.aviso.detalhe).toBe(PEDIDO_DO_PRESIDENTE.slice(1, 3).join('\n\n'));
  });

  it('o que falta para mandar está dito no lugar da frase', () => {
    const falta = 'Falta escolher a marca de Refrigerante em lata, em Estoque › Pedidos, no pedido pronto.';
    const d = um('2027-01-12 10:00', { pedidos: [pedido({ falta })] });
    for (const l of TODOS) expect([le(d, l).includes('enviar 4'), le(d, l).endsWith(falta)]).toEqual([false, true]);
    expect(botoes(d)).toEqual(['Ver a conta', 'Mudar']);
  });

  it('o pedido comprido não pede a frase: diz quantos ficaram de fora e oferece a mensagem inteira', () => {
    const itens = Array.from({ length: 40 }, (_, i) => `• Insumo de nome bem comprido número ${i + 1}: 12 caixas de 24 unidades`);
    const texto = ['Pedido de compra nº 4', ...itens, 'Pode confirmar por aqui?'].join('\n');
    const d = um('2027-01-12 10:00', { pedidos: [pedido({ texto })] });
    const viu = le(d).split('\n').filter((l) => l.startsWith('•')).length;
    expect(viu).toBeGreaterThan(5);
    expect(le(d)).toContain(`\ne mais ${40 - viu} produtos\n`);
    expect(le(d)).not.toContain('enviar 4');
    expect(le(d)).toMatch(/Não coube inteiro aqui: confira a mensagem antes de mandar\.$/);
    expect(botoes(d)).toEqual(['Ver a mensagem', 'Ver a conta', 'Mudar']);
    expect(le(d).length).toBeLessThanOrEqual(1_000);
  });

  it('sem preço de nota, o valor diz o que ficou de fora', () => {
    const oValor = (x: Partial<PedidoParaMandar>): string => le(um('2027-01-12 10:00', { pedidos: [pedido({ eventos: [], ...x })] })).split('\n\n')[2];
    expect(oValor({ semPreco: 1 })).toBe('Dá R$ 1.835,40, pelos preços da última nota, sem contar o produto sem preço.');
    expect(oValor({ semPreco: 3 })).toBe('Dá R$ 1.835,40, pelos preços da última nota, sem contar os 3 produtos sem preço.');
    expect(oValor({ centavos: 0, semPreco: 2 })).toBe('Nenhum destes produtos tem preço de nota.');
  });
});

describe('o pedido que a gerência pediu ao presidente', () => {
  const pediu = { em: '2027-01-12T11:20:00.000Z', nome: 'Bruna' };
  const pedir = { acao: 'pedir' as const, porque: 'Passa em R$ 425,50 do teto do dia: acima dele, quem manda é o presidente.' };
  const semTeto = { acao: 'pedir' as const, porque: 'O teto do dia já foi usado: quem manda este é o presidente.' };

  it('vai na hora ao presidente, com o pedido inteiro; o aviso do dia não abre outro', () => {
    const v = volta();
    const [d, ...mais] = v.passar('2027-01-12 08:21', { pedidos: [pedido({ gerente: semTeto, pediu })] });
    expect([mais, d.aviso.chave]).toEqual([[], `pediram:${id(4)}:${pediu.em}`]);
    expect(le(d).split('\n\n')).toEqual([
      '🛒 Bruna pediu para você mandar o pedido para Bebidas Litoral.', semTeto.porque, PEDIDO_DO_PRESIDENTE[1], PEDIDO_DO_PRESIDENTE[3], 'Mande até hoje, 15:00.', PEDIDO_DO_PRESIDENTE[4],
    ]);
    expect([comprasPodeIrA(d.aviso, GERENTE_QUE_VE), comprasPodeIrA(d.aviso, PRESIDENTE)]).toEqual([false, true]);
    expect(v.passar('2027-01-12 10:00', { pedidos: [pedido({ gerente: semTeto, pediu })] })).toEqual([]);
    expect(v.passar('2027-01-12 14:00', { pedidos: [pedido({ gerente: semTeto, pediu })] }).map((x) => [x.fase, titulo(x)])).toEqual([
      ['lembrou', '🔔 Lembrete: Bruna pediu para você mandar o pedido para Bebidas Litoral.'],
    ]);
  });

  it('com o aviso do dia já aberto, o presidente recebe um lembrete só', () => {
    const v = volta();
    v.passar('2027-01-12 10:00', { pedidos: [pedido({ gerente: semTeto })] });
    const [d] = v.passar('2027-01-12 11:00', { pedidos: [pedido({ gerente: semTeto, pediu: { ...pediu, em: '2027-01-12T13:58:00.000Z' } })] });
    expect(titulo(d)).toBe('🛒 Bruna pediu para você mandar o pedido para Bebidas Litoral.');
    const lembretes = v.passar('2027-01-12 14:00', { pedidos: [pedido({ gerente: semTeto, pediu: { ...pediu, em: '2027-01-12T13:58:00.000Z' } })] });
    expect(lembretes.map(titulo)).toEqual(['🔔 Lembrete: O pedido para Bebidas Litoral precisa sair hoje até as 15:00.']);
    // Quem pediu já não pede de novo.
    expect(le(lembretes[0], GERENTE)).toContain('Bruna já pediu ao presidente.');
    expect(botoes(lembretes[0], GERENTE)).toEqual(['Ver a conta', 'Mudar']);
  });

  it('das 7h às 22h: o que se pediu de noite espera a manhã', () => {
    const v = volta();
    const tarde = pedido({ limiteDia: '2027-01-14', gerente: pedir, pediu: { ...pediu, em: '2027-01-13T01:30:00.000Z' } });
    expect([v.passar('2027-01-12 22:31', { pedidos: [tarde] }), v.passar('2027-01-13 06:59', { pedidos: [tarde] })]).toEqual([[], []]);
    expect(v.passar('2027-01-13 07:00', { pedidos: [tarde] }).map((d) => le(d).split('\n\n')[4])).toEqual(['Mande até amanhã, 14/01, 15:00.']);
  });
});

// ─── O preço ─────────────────────────────────────────────────────────────────

describe('o preço que mudou', () => {
  it('subiu mais do que o mercado: o quanto, o que pesa no mês e o prato que mais sente', () => {
    const d = um('2027-01-12 15:00', { precos: [preco()] });
    expect(le(d)).toBe(
      [
        '🏷️ Muçarela subiu 12% em uma nota.',
        'A nota é de 12/01, de Distribuidora Boa Mesa. No mercado do Rio de Janeiro, subiu 3% no mesmo período. Diferença de 9 pontos.',
        'No ritmo da loja, são R$ 541,80 a mais por mês.', 'O prato que mais sente é Batata com queijo: a sobra vai de 65,3% para 63,7% do preço.',
      ].join('\n\n'),
    );
    expect(botoes(d)).toEqual(['Escrever a cotação', 'Abrir no Regem', 'Agora não']);
    // Quem não vê valores não recebe este aviso.
    expect(TODOS.map((l) => comprasPodeIrA(d.aviso, l))).toEqual([true, false, true]);
    expect(d.aviso.detalhe).not.toMatch(/R\$|65,3/);
  });

  it('aos poucos e barato demais: o barato não oferece cotação nem conta "a menos" como ganho', () => {
    const aosPoucos = um('2027-01-12 15:00', { precos: [preco({ situacao: 'aos_poucos', aviso: 'subiu em 5 notas seguidas, 10% no total.', gaveta: PRECOS['insumo · oleo'] })] });
    expect(le(aosPoucos).split('\n\n')).toEqual([
      '🏷️ Óleo de fritura subiu em 5 notas seguidas, 10% no total.', 'A nota é de 12/01, de Distribuidora Boa Mesa. Nenhuma subiu muito sozinha. Por isso ninguém viu.',
      'No ritmo da loja, são R$ 125,00 a mais por mês.',
    ]);
    const barato = um('2027-01-12 15:00', { precos: [preco({ situacao: 'barato', aviso: 'caiu 50% em uma nota. Metade do que a loja pagava.', gaveta: PRECOS['insumo · gin'] })] });
    expect(le(barato).split('\n\n')).toEqual([
      '🏷️ Gin nacional caiu 50% em uma nota.',
      'A nota é de 12/01, de Adega Porto Novo. Confira o produto e a nota antes de comprar de novo. Preço assim costuma ser nota errada, produto trocado ou coisa pior.',
    ]);
    expect(botoes(barato)).toEqual(['Abrir no Regem', 'Agora não']);
  });

  it('das 8h às 21h, três novos por dia em cada loja; o resto fica para o dia seguinte', () => {
    const v = volta();
    const varios = (loja: Loja, de: number): PrecoQueMudou[] =>
      Array.from({ length: 5 }, (_, i) => preco({ loja, gaveta: { ...PRECOS['insumo · mucarela'], itemId: id(de + i), nome: `Insumo ${de + i}` } }));
    const precos = [...varios(LOJA_CENTRO, 100), ...varios(LOJA_NORTE, 200)];
    const nomes = (ditas: Dita[]): string[] => ditas.map((d) => / (Insumo \d+) /.exec(titulo(d))![1]);
    expect(v.passar('2027-01-12 07:59', { precos })).toEqual([]);
    expect(nomes(v.passar('2027-01-12 08:00', { precos }))).toEqual(['Insumo 100', 'Insumo 101', 'Insumo 102', 'Insumo 200', 'Insumo 201', 'Insumo 202']);
    expect(v.passar('2027-01-12 20:59', { precos })).toEqual([]);
    // Dizer "Agora não" a um não abre vaga no mesmo dia.
    v.responde(v.avisos[0], '2027-01-12 09:00');
    expect(v.passar('2027-01-12 15:00', { precos })).toEqual([]);
    expect(v.passar('2027-01-13 07:59', { precos })).toEqual([]);
    expect(nomes(v.passar('2027-01-13 08:00', { precos }))).toEqual(['Insumo 103', 'Insumo 104', 'Insumo 203', 'Insumo 204']);
    expect(v.passar('2027-01-13 21:00', { precos: [preco({ gaveta: { ...PRECOS['insumo · mucarela'], itemId: id(300) } })] })).toEqual([]);
  });
});

// ─── O prato que a nota apertou ──────────────────────────────────────────────

describe('o prato que a nota apertou (LP-7)', () => {
  const [TITULO, DA_NOTA, CUSTO, PRECO, ONDE] = [
    '🍽️ O custo de Executivo de carne subiu.', 'Muçarela subiu 12% na nota de 12/01.', 'Executivo de carne passou a custar R$ 17,90; era R$ 16,40.',
    'Eu mudaria só no iFood, de R$ 36,90 para R$ 40,90: volta R$ 466,20 por mês, se vender igual.', 'Quem muda o preço é você, com o PIN, em Delivery › Gestão do catálogo, em Lucro de cada prato.',
  ];
  const O_QUE_SENTE = 'O prato que mais sente é Batata com queijo: a sobra vai de 65,3% para 63,7% do preço.';
  const daCarne = (n: number, nome: string, x: Partial<PratoQueApertou> = {}): PratoQueApertou => apertou(n, nome, { causas: [{ itemId: id(650), nome: 'Carne', dia: '2027-01-12', pct: 14 }], ...x });
  const tipos = (ditas: Dita[]): string[] => ditas.map((d) => d.aviso.tipo);

  it('sozinho: o insumo, o custo de antes e o de agora, o preço que resolve e onde se muda; só ao presidente', () => {
    const d = um('2027-01-12 15:00', {}, { pratos: [apertou(1, 'Executivo de carne')] });
    expect(le(d).split('\n\n')).toEqual([TITULO, DA_NOTA, CUSTO, PRECO, ONDE]);
    // O WhatsApp dá três botões: com um prato que tem preço sugerido, o "Agora não" dá lugar ao "Subir". Na tela, ele já existe à parte.
    const TRES = ['Subir no iFood', 'Ver a conta', 'Deixar assim'];
    expect([botoes(d), botoes(d, PRESIDENTE, 'tela'), d.aviso.dados.rota]).toEqual([TRES, TRES, `/catalogo?aba=lucro&prato=${id(801)}`]);
    expect(TODOS.map((l) => comprasPodeIrA(d.aviso, l))).toEqual([true, false, false]);
    // O que fica gravado, que outros podem ler, não tem custo nem preço.
    expect(d.aviso.detalhe).toBe(DA_NOTA);
  });

  it('a mesma nota: uma mensagem só, com o insumo e os pratos dentro; quem não é o presidente não lê custo nenhum', () => {
    const v = volta();
    const pratos = [apertou(1, 'Executivo de carne'), daCarne(2, 'Escondidinho')];
    const ditas = v.passar('2027-01-12 15:00', { precos: [preco()] }, { pratos });
    expect(ditas.map(titulo)).toEqual(['🏷️ Muçarela subiu 12% em uma nota.', '🍽️ O custo de Escondidinho subiu.']);
    expect(le(ditas[0]).split('\n\n').slice(2)).toEqual(['No ritmo da loja, são R$ 541,80 a mais por mês.', CUSTO, PRECO, ONDE]);
    expect(le(ditas[0], GERENTE_QUE_VE).split('\n\n').slice(2)).toEqual(['No ritmo da loja, são R$ 541,80 a mais por mês.', O_QUE_SENTE]);
    expect(corpoDasCompras(ditas[0].aviso, { ...PRESIDENTE, verValores: false }, 'tela')).not.toContain(O_QUE_SENTE);
    // Nas voltas seguintes, os dois continuam abertos com o mesmo texto, e nada sai de novo.
    const antes = v.avisos.map((a) => le({ fase: 'abriu', aviso: a }));
    expect([v.passar('2027-01-12 15:01', { precos: [preco()] }, { pratos }), v.avisos.map((a) => le({ fase: 'abriu', aviso: a }))]).toEqual([[], antes]);
    // O prato resolvido sai da mensagem do preço, e a linha de quem vê valores volta para todos.
    expect([v.passar('2027-01-12 15:02', { precos: [preco()] }), v.abertos().length, le({ fase: 'abriu', aviso: v.avisos[0] }).split('\n\n').slice(-1)]).toEqual([[], 1, [O_QUE_SENTE]]);
  });

  it('o preço que não leva os pratos não os esconde: calado, barato, acima do teto do dia ou já mandado', () => {
    const pratos = [apertou(1, 'Executivo de carne')];
    expect(tipos(volta().passar('2027-01-12 15:00', { precos: [preco()] }, { pratos, junta: false }))).toEqual(['compra_preco', 'prato_custo']);
    expect(tipos(volta().passar('2027-01-12 15:00', { precos: [preco({ situacao: 'barato' })] }, { pratos }))).toEqual(['compra_preco', 'prato_custo']);
    // Outra nota do mesmo insumo é outra conversa.
    expect(tipos(volta().passar('2027-01-12 15:00', { precos: [preco({ dia: '2027-01-11' })] }, { pratos }))).toEqual(['compra_preco', 'prato_custo']);
    const quatro = [...[1, 2, 3].map((n) => preco({ gaveta: { ...PRECOS['insumo · mucarela'], itemId: id(100 + n) } })), preco()];
    expect(tipos(volta().passar('2027-01-12 15:00', { precos: quatro }, { pratos }))).toEqual(['compra_preco', 'compra_preco', 'compra_preco', 'prato_custo']);

    const v = volta();
    v.passar('2027-01-12 15:00', { precos: [preco()] });
    expect(v.passar('2027-01-12 15:01', { precos: [preco()] }, { pratos }).map((d) => le(d).split('\n\n'))).toEqual([[TITULO, DA_NOTA, CUSTO, PRECO, ONDE]]);
    expect(le({ fase: 'abriu', aviso: v.avisos[0] })).toContain(O_QUE_SENTE);
  });

  it('espera os preços serem olhados com ele à vista: quem chega junto sai junto, e ninguém espera para sempre', () => {
    const v = volta();
    const pratos = [apertou(1, 'Executivo de carne')];
    const espera = { pratos, naoEspera: () => false };
    expect(v.passar('2027-01-12 15:00', {}, espera)).toEqual([]);
    expect(tipos(v.passar('2027-01-12 15:01', { precos: [preco()] }, espera))).toEqual(['compra_preco']);
    expect(v.passar('2027-01-12 15:02', { precos: [preco()] }, { pratos })).toEqual([]);
    const semPreco = volta();
    expect([semPreco.passar('2027-01-12 15:00', {}, espera), tipos(semPreco.passar('2027-01-12 15:15', {}, { pratos }))]).toEqual([[], ['prato_custo']]);
  });

  it('o que já se disse não se diz de novo: nem respondido, nem fechado sozinho, nem em outro aviso', () => {
    const [exec, escond] = [apertou(1, 'Executivo de carne'), apertou(2, 'Escondidinho')];
    const v = volta();
    const [d] = v.passar('2027-01-12 15:00', {}, { pratos: [exec] });
    v.responde(d.aviso, '2027-01-12 15:05');
    expect(v.passar('2027-01-12 15:06', { precos: [preco()] }, { pratos: [exec] }).map((x) => le(x))).toEqual([expect.not.stringContaining('Executivo')]);
    expect([v.passar('2027-01-13 10:00', {}, { pratos: [exec] }), v.abertos()]).toEqual([[], []]);

    // Voltou ao preço de antes e o prato saiu da lista: o aviso fecha, e não volta se ele apertar pela mesma nota.
    const outra = volta();
    outra.passar('2027-01-12 15:00', {}, { pratos: [exec, escond] });
    expect([outra.passar('2027-01-12 16:00', {}, { pratos: [escond] }), le({ fase: 'abriu', aviso: outra.avisos[0] }).split('\n\n')[0]]).toEqual([[], '🍽️ O custo de Escondidinho subiu.']);
    expect([outra.passar('2027-01-12 17:00'), outra.abertos()]).toEqual([[], []]);
    expect([outra.passar('2027-01-12 18:00', {}, { pratos: [exec, escond] }), outra.abertos()]).toEqual([[], []]);
    // O que o aviso do preço contou também não ganha outro depois que ele fecha.
    const junto = volta();
    const [doPreco] = junto.passar('2027-01-12 15:00', { precos: [preco()] }, { pratos: [exec] });
    junto.responde(doPreco.aviso, '2027-01-12 15:05');
    expect(junto.passar('2027-01-12 15:06', { precos: [preco()] }, { pratos: [exec] })).toEqual([]);
  });

  it('vários pratos numa mensagem: quem passou a dar prejuízo na frente, depois o que mais volta; o que não coube está contado', () => {
    const pratos = [
      daCarne(1, 'Executivo de carne'), daCarne(2, 'Escondidinho', { de: 2040, para: 2150, perdeEm: ['ifood'], sugestao: null }),
      daCarne(3, 'Parmegiana', { sugestao: { lugar: 'balcao', de: 3000, para: 3200, deixa: 900, volta: 50000, tambem: ['cardapio'] } }),
    ];
    const d = um('2027-01-12 15:00', {}, { pratos });
    expect(le(d).split('\n\n')).toEqual([
      '🍽️ O custo de 3 pratos subiu.', 'Carne subiu 14% na nota de 12/01.',
      '• Escondidinho: custa R$ 21,50; era R$ 20,40, e passou a dar prejuízo no iFood.\n• Parmegiana: custa R$ 17,90; era R$ 16,40.\n• Executivo de carne: custa R$ 17,90; era R$ 16,40.',
      'Eu começaria por Parmegiana, no salão e no cardápio digital, de R$ 30,00 para R$ 32,00: volta R$ 500,00 por mês, se vender igual.', ONDE,
    ]);
    // Com mais de um, o endereço abre a lista.
    expect(d.aviso.dados.rota).toBe('/catalogo?aba=lucro');
    const muitos = um('2027-01-12 15:00', {}, { pratos: Array.from({ length: 30 }, (_, i) => daCarne(i, `Prato de nome comprido número ${i}`)) });
    const linhas = le(muitos).split('\n\n')[2].split('\n');
    expect([titulo(muitos), linhas[linhas.length - 1]]).toEqual(['🍽️ O custo de 30 pratos subiu.', `E mais ${30 - (linhas.length - 1)}.`]);
  });

  it('de onde veio a alta: até três insumos, o que se faz na casa, e as altas que só somadas pesam', () => {
    const alta = (n: number, insumo: string, x: Partial<PratoQueApertou['causas'][number]> = {}) => ({ itemId: id(650 + n), nome: insumo, dia: '2027-01-12', pct: 14, ...x });
    const porque = (...causas: PratoQueApertou['causas']): string => le(um('2027-01-12 15:00', {}, { pratos: [apertou(1, 'Executivo de carne', { causas })] })).split('\n\n')[1];
    expect(porque(alta(1, 'Carne'), alta(2, 'Queijo', { dia: '2027-01-11', pct: 0 }))).toBe('Carne subiu 14% na nota de 12/01. Queijo subiu menos de 1% na nota de 11/01.');
    expect(porque(...['Carne', 'Queijo', 'Arroz', 'Óleo', 'Sal'].map((n, i) => alta(i, n)))).toMatch(/Arroz subiu 14% na nota de 12\/01\. E mais 2 insumos\.$/);
    expect(porque(alta(1, 'Molho da casa', { contra: 'custo', pct: 8 }))).toBe('O custo de Molho da casa subiu 8% com a nota de 12/01.');
    expect(porque()).toBe('Vários insumos subiram um pouco nas últimas notas.');
  });

  it('sem um preço que resolva, diz onde está a conta; e o prato que passou a dar prejuízo diz onde', () => {
    const d = um('2027-01-12 15:00', {}, { pratos: [apertou(1, 'Escondidinho', { perdeEm: ['ifood', '99food'], sugestao: null })] });
    expect(le(d).split('\n\n').slice(2)).toEqual([
      'Escondidinho passou a custar R$ 17,90; era R$ 16,40. E passou a dar prejuízo no iFood e na 99.', 'A conta de cada lugar fica em Delivery › Gestão do catálogo, em Lucro de cada prato.',
    ]);
  });

  it('com mais de uma loja: um aviso de cada, que diz qual é, que o preço vale para todas e que abre nela', () => {
    const ditas = volta().passar('2027-01-12 15:00', {}, { pratos: [apertou(1, 'Executivo de carne', { loja: LOJA_CENTRO }), apertou(2, 'Executivo de carne', { loja: LOJA_NORTE, prato: id(801) })] });
    expect(ditas.map(titulo)).toEqual(['🍽️ O custo de Executivo de carne subiu (loja Centro).', '🍽️ O custo de Executivo de carne subiu (loja Norte).']);
    expect(le(ditas[1]).split('\n\n').slice(3)).toEqual([PRECO.replace('por mês', 'por mês nesta loja'), `${ONDE} Ele vale para todas as lojas.`]);
    expect(ditas[1].aviso.dados.rota).toBe(`/catalogo?aba=lucro&prato=${id(801)}&loja=${NORTE}`);
  });

  it('das 8h às 21h, três novos por dia em cada loja; o que sobra sai no dia seguinte, junto', () => {
    const v = volta();
    const [a, b, c, d, e] = ['A', 'B', 'C', 'D', 'E'].map((n, i) => apertou(i, `Prato ${n}`));
    expect(v.passar('2027-01-12 07:59', {}, { pratos: [a] })).toEqual([]);
    expect(v.passar('2027-01-12 08:00', {}, { pratos: [a] })).toHaveLength(1);
    expect(v.passar('2027-01-12 12:00', {}, { pratos: [a, b] })).toHaveLength(1);
    expect(v.passar('2027-01-12 16:00', {}, { pratos: [a, b, c] })).toHaveLength(1);
    expect(v.passar('2027-01-12 18:00', {}, { pratos: [a, b, c, d] })).toEqual([]);
    expect(v.passar('2027-01-13 08:00', {}, { pratos: [a, b, c, d, e] }).map(titulo)).toEqual(['🍽️ O custo de 2 pratos subiu.']);
    expect(volta().passar('2027-01-12 21:00', {}, { pratos: [a] })).toEqual([]);
  });

  it('o que não se leu agora fica como está, também a mensagem do preço que fala dos pratos', () => {
    const v = volta();
    const pratos = [apertou(1, 'Executivo de carne'), daCarne(2, 'Escondidinho')];
    v.passar('2027-01-12 15:00', { precos: [preco()] }, { pratos });
    const antes = structuredClone(v.avisos.map((a) => [a.aberto, a.titulo, le({ fase: 'abriu', aviso: a })]));
    for (const precos of [[preco()], null]) {
      expect(v.passar('2027-01-12 15:01', { precos }, { pratos: null })).toEqual([]);
      expect(v.avisos.map((a) => [a.aberto, a.titulo, le({ fase: 'abriu', aviso: a })])).toEqual(antes);
    }
    // Três dias depois, nenhum dos dois fica aberto à espera de uma leitura que não vem.
    expect([v.passar('2027-01-16 09:00', { precos: null }, { pratos: null }), v.abertos()]).toEqual([[], []]);
  });
});

// ─── O que chegou diferente, e o crédito ─────────────────────────────────────

describe('a entrega diferente da nota, e o crédito que não veio', () => {
  it('diz o que houve, quem conferiu e que a cobrança está escrita; só ao presidente, e nada vai antes de ele conferir', () => {
    const d = um('2027-01-12 08:00', { cobrancas: [cobranca()] });
    expect(le(d)).toBe(
      [
        '📦 A entrega de Hortifrúti Vale Verde veio diferente.', 'A nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8. Quem conferiu foi Ana, ontem, às 09:41, com foto.',
        'A mensagem pedindo o crédito está pronta: é o rascunho 9. Nada vai antes de você conferir.', 'O crédito é de R$ 96,00.',
      ].join('\n\n'),
    );
    expect(botoes(d)).toEqual(['Ver a mensagem', 'Eu falo com ele', 'Agora não']);
    expect(TODOS.map((l) => comprasPodeIrA(d.aviso, l))).toEqual([true, false, false]);
    // A frase que manda só vem com a mensagem: aqui a pessoa ainda não a viu.
    expect(le(d)).not.toContain('enviar 9');
  });

  it('uma mensagem para tudo o que veio errado na mesma cobrança, com o que não coube contado', () => {
    const varias = Array.from({ length: 6 }, (_, i) => ({ ...cobranca().diferencas[0], id: id(900 + i), oQue: `a nota 4.812 cobrou ${10 + i} caixas de um produto de nome comprido número ${i + 1}, e chegaram ${i + 1}`, conferiu: null }));
    const d = um('2027-01-12 08:00', { cobrancas: [cobranca({ diferencas: varias })] });
    const linhas = le(d).split('\n\n')[1].split('\n');
    expect(linhas[0]).toBe('A nota 4.812 cobrou 10 caixas de um produto de nome comprido número 1, e chegaram 1. Conferida ontem, às 09:41, com foto.');
    expect(linhas[linhas.length - 1]).toBe(`E mais ${6 - (linhas.length - 1)}, em Estoque › Recebimento, em Diferenças.`);
    expect(le(d).length).toBeLessThanOrEqual(1_000);
    expect([d.aviso.dados.rota, um('2027-01-12 08:00', { cobrancas: [cobranca()] }).aviso.dados.rota]).toEqual([
      '/operacao?aba=recebimento&parte=diferencas', `/operacao?aba=recebimento&diferenca=${id(91)}`,
    ]);
  });

  it('a que foi conferida há mais de três dias fica só na tela; a de maior valor sai primeiro', () => {
    const conferida = (dia: string, n: number, centavos: number): CobrancaPronta => cobranca({ id: id(n), centavos, conferidaEm: `${dia}T12:41:00.000Z` });
    expect(volta().passar('2027-01-12 10:00', { cobrancas: [conferida('2027-01-08', 1, 100)] })).toEqual([]);
    expect(volta().passar('2027-01-12 10:00', { cobrancas: [conferida('2027-01-09', 1, 100)] })).toHaveLength(1);
    const v = volta();
    const muitas = [100, 500, 300, 400, 200].map((c, i) => conferida('2027-01-11', 10 + i, c));
    expect(v.passar('2027-01-12 10:00', { cobrancas: muitas }).map((d) => d.aviso.chave)).toEqual([id(11), id(13), id(12)].map((x) => `diferenca:${x}`));
  });

  it('o crédito prometido: quando ele entrega de novo, uma vez por entrega', () => {
    const v = volta();
    const [d] = v.passar('2027-01-12 08:00', { creditos: [credito()] });
    expect(le(d)).toBe(
      [
        '📦 Confira se o crédito de Distribuidora Boa Mesa veio.',
        'Ele prometeu acertar Cheddar fatiado, caixa de 4 kg (veio 1 caixa a menos) e entregou de novo em segunda, 11/01. Veja na nota dessa entrega se o crédito veio.', 'São R$ 148,00.',
        'Se não veio, a cobrança está escrita: é o rascunho 10.',
      ].join('\n\n'),
    );
    expect(botoes(d)).toEqual(['Já veio', 'Cobrar de novo', 'Eu falo com ele']);
    expect(v.passar('2027-01-13 08:00', { creditos: [credito()] })).toEqual([]);
    expect(v.passar('2027-01-18 08:00', { creditos: [credito({ entregouDepois: '2027-01-18' })] })).toHaveLength(1);
    const semRascunho = um('2027-01-12 08:00', { creditos: [credito({ rascunho: null })] });
    expect([botoes(semRascunho), le(semRascunho).includes('rascunho')]).toEqual([['Já veio', 'Eu falo com ele'], false]);
    expect(volta().passar('2027-01-12 08:00', { creditos: [credito({ entregouDepois: '2027-01-08' })] })).toEqual([]);
  });
});

// ─── A resposta, e a falta dela ──────────────────────────────────────────────

describe('a resposta do fornecedor, e a falta dela', () => {
  it('passou do prazo: a pessoa liga, com o telefone do cadastro, e o Mister não cobra sozinho', () => {
    const v = volta();
    const [d] = v.passar('2027-01-12 14:06', { mandadas: [mandada({ semResposta: true })] });
    expect(le(d)).toBe(
      [
        '💬 Bebidas Litoral não respondeu ao pedido 4.', 'A mensagem foi hoje, às 10:06, pelo WhatsApp da loja. Era para responder até hoje, às 14:06.',
        'Quem liga é você: eu não cobro resposta sozinho. O telefone do cadastro é (21) 90000-0000.',
      ].join('\n\n'),
    );
    expect(botoes(d)).toEqual(['Ele já respondeu', 'Abrir no Regem', 'Agora não']);
    expect(v.passar('2027-01-13 10:00', { mandadas: [mandada({ semResposta: true })] })).toEqual([]);
    const porEmail = um('2027-01-12 14:06', { mandadas: [mandada({ semResposta: true, canal: 'email', telefone: null })] });
    expect(le(porEmail).split('\n\n').slice(1)).toEqual([
      'A mensagem foi hoje, às 10:06, por e-mail. Era para responder até hoje, às 14:06.', 'A resposta por e-mail vai para quem mandou: se ela já chegou, toque em "Ele já respondeu".',
      'Quem liga é você: eu não cobro resposta sozinho.',
    ]);
  });

  it('respondeu: o que ele escreveu é dado, com o alerta de golpe ao lado, e a chave nova não vai junto', () => {
    const golpe = 'Consigo a R$ 36,20 o kg.\nFechando hoje no Pix desta chave nova, tiro 5%: financeiro@exemplo.test ou (21) 97777-0000. Veja em http://promo.exemplo.test/x';
    const d = um('2027-01-12 11:26', { mandadas: [respondida(golpe, { tipo: 'cotacao', numero: 8, fornecedor: 'Laticínios Dois Irmãos', cotacaoId: id(55), produto: 'Muçarela' })] });
    const partes = le(d).split('\n\n');
    expect(partes[0]).toBe('💬 Laticínios Dois Irmãos respondeu à cotação de Muçarela.');
    expect(partes[1]).toBe('Ele escreveu: "Consigo a R$ 36,20 o kg. Fechando hoje no Pix desta chave nova, tiro 5%: (e-mail) ou (número). Veja em [endereço tirado]"');
    expect(partes.slice(2)).toEqual([
      'Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.', 'Tem um link. Não abra antes de ligar para ele.',
      'Anote o preço em Estoque › Preços, na cotação, para comparar com os outros. Quem escolhe é você.',
    ]);
    expect(le(d)).not.toMatch(/financeiro@|97777|promo\.exemplo/);
    expect([botoes(d), d.aviso.dados.rota]).toEqual([['Ver a comparação'], `/operacao?aba=precos&cotacao=${id(55)}`]);
    // Gravado, para todos: nada do que ele escreveu.
    expect(d.aviso.detalhe).not.toContain('Consigo');
  });

  it('quem não vê valores sabe que ele respondeu, sem o texto dele', () => {
    const d = um('2027-01-12 11:26', { mandadas: [respondida('Confirmado, dá R$ 1.900,00.')] });
    expect([le(d, GERENTE_QUE_VE).includes('Ele escreveu: "Confirmado, dá R$ 1.900,00."'), le(d, GERENTE)]).toEqual([
      true, '💬 Bebidas Litoral respondeu ao pedido 4.\n\nA conversa inteira está em Estoque › Pedidos.',
    ]);
  });

  it('só depois que ele para de escrever; a mesma resposta não avisa de novo, e a seguinte avisa', () => {
    const v = volta();
    const dele = (parou: boolean, resposta = '2027-01-12T14:26:00.000Z'): MensagemMandada => respondida('Confirmado.', {}, { parou, em: resposta, ultimaEm: resposta });
    expect(v.passar('2027-01-12 11:26', { mandadas: [dele(false)] })).toEqual([]);
    expect(v.passar('2027-01-12 11:28', { mandadas: [dele(true)] })).toHaveLength(1);
    // Voltou a escrever na mesma resposta: o aviso aberto continua, sem outra mensagem.
    expect([v.passar('2027-01-12 11:31', { mandadas: [dele(false)] }), v.abertos()]).toEqual([[], [`respondeu:pedido:${id(41)}:2027-01-12T14:26:00.000Z`]]);
    expect(v.passar('2027-01-12 16:00', { mandadas: [dele(true, '2027-01-12T18:55:00.000Z')] })).toHaveLength(1);
    // Três por dia da mesma mensagem: quem escreve sem parar não enche o telefone de ninguém.
    expect(v.passar('2027-01-12 18:00', { mandadas: [dele(true, '2027-01-12T20:55:00.000Z')] })).toHaveLength(1);
    expect(v.passar('2027-01-12 20:00', { mandadas: [dele(true, '2027-01-12T22:55:00.000Z')] })).toEqual([]);
  });

  it('cada mensagem diz o que era e onde se responde; o aviso ao contato antigo manda ligar', () => {
    const para = (tipo: MensagemMandada['tipo'], x: Partial<MensagemMandada> = {}): Dita => um('2027-01-12 11:30', { mandadas: [respondida('Não fui eu.', { tipo, ...x })] });
    expect(
      [para('pedido'), para('cotacao', { numero: 7 }), para('cobranca', { numero: 9 }), para('licenca'), para('hora'), para('contato')].map((d) => [titulo(d).slice(3), ondeFica(d.aviso), d.aviso.dados.rota]),
    ).toEqual([
      ['Bebidas Litoral respondeu ao pedido 4.', 'Estoque › Pedidos', '/operacao?aba=compras'],
      ['Bebidas Litoral respondeu à cotação 7.', 'Estoque › Preços', '/operacao?aba=precos'],
      ['Bebidas Litoral respondeu à cobrança 9.', 'Estoque › Recebimento, em Diferenças', '/operacao?aba=recebimento&parte=diferencas'],
      ['Bebidas Litoral respondeu ao pedido da licença sanitária.', 'Cadastros › Fornecedores', `/cadastros?secao=fornecedor&fornecedor=${id(401)}`],
      ['Bebidas Litoral respondeu ao pedido de outra hora de entrega.', 'Cadastros › Fornecedores', `/cadastros?secao=fornecedor&fornecedor=${id(401)}`],
      ['Bebidas Litoral respondeu ao aviso da troca de contato.', 'Cadastros › Fornecedores', `/cadastros?secao=fornecedor&fornecedor=${id(401)}`],
    ]);
    expect(le(para('contato'))).toContain('Quem respondeu foi o contato antigo. Se ele não reconhece a troca, ligue antes de mandar o próximo pedido.');
  });
});

// ─── Quem costuma atrasar ────────────────────────────────────────────────────

describe('a entrega de quem costuma atrasar', () => {
  it('na véspera, das 17h às 21h, com quanto ele atrasa; o mesmo fornecedor não volta em sete dias', () => {
    const v = volta();
    expect(v.passar('2027-01-12 16:59', { atrasos: [atraso()] })).toEqual([]);
    const [d] = v.passar('2027-01-12 17:00', { atrasos: [atraso()] });
    expect(le(d)).toBe(
      [
        '🚚 Hortifrúti Vale Verde costuma atrasar, e a próxima entrega é quarta, 13/01.',
        'Das últimas 6 entregas, 4 chegaram depois do combinado: em média, 1h40 de atraso. O combinado é às 08:00.', 'Se quiser, eu escrevo o pedido para ele vir às 07:00, e você confere antes de mandar.',
      ].join('\n\n'),
    );
    expect(botoes(d)).toEqual(['Pedir às 07:00', 'Agora não']);
    expect(v.passar('2027-01-14 17:00', { atrasos: [atraso({ entregaEm: '2027-01-15' })] })).toEqual([]);
    // Outro fornecedor não espera por este.
    expect(v.passar('2027-01-14 17:01', { atrasos: [atraso({ entregaEm: '2027-01-15', fornecedorId: id(302), fornecedor: 'Frigorífico Serra Azul' })] })).toHaveLength(1);
    expect(v.passar('2027-01-19 17:01', { atrasos: [atraso({ entregaEm: '2027-01-20' })] })).toHaveLength(1);
  });
});

// ─── A licença que vence ─────────────────────────────────────────────────────

describe('a licença do fornecedor que vence', () => {
  it('a 30 dias, das 9h às 18h, uma vez; e outra se ela vencer', () => {
    const v = volta();
    expect(v.passar('2027-01-12 08:59', { licencas: [licenca()] })).toEqual([]);
    const [d] = v.passar('2027-01-12 09:00', { licencas: [licenca()] });
    expect(le(d)).toBe(
      [
        '📄 A licença sanitária de Distribuidora Boa Mesa vence em 18/01.',
        'Ele vende alimento à loja. Se quiser, eu escrevo o pedido da nova, e você confere antes de mandar. Quando ela chegar, guarde a foto em Cadastros › Fornecedores.',
      ].join('\n\n'),
    );
    expect([botoes(d), prazoDasCompras(d.aviso), ondeFica(d.aviso)]).toEqual([['Pedir a licença', 'Abrir no Regem', 'Agora não'], '2027-01-18', 'Cadastros › Fornecedores']);
    expect(v.passar('2027-01-13 09:00', { licencas: [licenca({ dias: 5 })] })).toEqual([]);
    expect(titulo(um('2027-01-18 09:00', { licencas: [licenca({ dias: 0 })] }))).toBe('📄 A licença sanitária de Distribuidora Boa Mesa vence hoje.');

    const [venceu] = v.passar('2027-01-19 09:00', { licencas: [licenca({ dias: -1 })] });
    expect([titulo(venceu), prazoDasCompras(venceu.aviso), v.abertos()]).toEqual(['📄 A licença sanitária de Distribuidora Boa Mesa venceu em 18/01.', null, [`licenca:${id(311)}:${id(601)}:venceu`]]);
    // Guardou a nova: a de antes some da leitura, e o aviso fecha calado.
    expect([v.passar('2027-01-20 09:00'), v.abertos()]).toEqual([[], []]);
  });

  it('a que a loja já pediu não avisa de novo; vencida sem a nova, avisa com o dia do pedido', () => {
    const pedida = { pedidaEm: '2027-01-08' };
    expect(volta().passar('2027-01-12 09:00', { licencas: [licenca(pedida)] })).toEqual([]);
    expect(le(um('2027-01-19 09:00', { licencas: [licenca({ ...pedida, dias: -1 })] }))).toContain(
      '\n\nA loja pediu a nova em 08/01, e ela ainda não foi guardada no Regem.\n\nEle vende alimento à loja. Se quiser, eu escrevo o pedido de novo, e você confere antes de mandar.',
    );
  });

  it('dois avisos novos por dia em cada loja, a que vence antes na frente', () => {
    const v = volta();
    const tres = [25, 3, 12].map((dias, i) => licenca({ id: id(610 + i), fornecedorId: id(320 + i), dias }));
    expect(v.passar('2027-01-12 09:00', { licencas: tres }).map((d) => d.aviso.chave.split(':')[1])).toEqual([id(321), id(322)]);
    expect(v.passar('2027-01-13 09:00', { licencas: tres }).map((d) => d.aviso.chave.split(':')[1])).toEqual([id(320)]);
  });
});

// ─── Quem recebe ─────────────────────────────────────────────────────────────

describe('quem recebe cada aviso', () => {
  const TUDO: Partial<DaEmpresa> = {
    pedidos: [pedido({ pediu: { em: '2027-01-12T11:20:00.000Z', nome: 'Bruna' } })], precos: [preco()], cobrancas: [cobranca()], creditos: [credito()],
    mandadas: [
      ...(['pedido', 'cotacao', 'cobranca', 'licenca', 'hora'] as const).map((tipo, i) => mandada({ id: id(500 + i), tipo, semResposta: true })),
      ...(['pedido', 'cotacao', 'cobranca', 'licenca', 'hora', 'contato'] as const).map((tipo, i) => respondida('Dá R$ 50,00.', { id: id(600 + i), tipo })),
    ],
    atrasos: [atraso()], licencas: [licenca()],
  };
  const APERTADOS = [apertou(1, 'Executivo de carne'), apertou(2, 'Escondidinho', { perdeEm: ['ifood'], causas: [{ itemId: id(650), nome: 'Carne', dia: '2027-01-12', pct: 14 }] })];
  /** Tudo o que há para avisar às 17h, e o pedido que sai hoje, que nasceu às 10h. Um prato vai com o preço, e o outro sozinho. */
  const todos = (): Dita[] => {
    const doDia = um('2027-01-12 10:00', { pedidos: [pedido()] });
    const v = volta();
    const doResto = v.passar('2027-01-12 17:00', { ...TUDO, pedidos: TUDO.pedidos!.map((p) => ({ ...p, limiteHora: '18:00' })) }, { pratos: APERTADOS });
    return [doDia, ...doResto];
  };
  const chegaA = (l: Leitor): string[] => todos().filter((d) => comprasPodeIrA(d.aviso, l)).map((d) => d.aviso.chave.split(':').slice(0, /^(sem_resposta|respondeu):/.test(d.aviso.chave) ? 2 : 1).join(':'));

  it('o presidente recebe tudo; a gerência, o que ela faz, e o que leva preço só com "Ver valores em R$"', () => {
    const semValores = ['pedir_hoje', 'sem_resposta:pedido', 'sem_resposta:licenca', 'sem_resposta:hora', 'respondeu:pedido', 'respondeu:licenca', 'respondeu:hora', 'atrasa', 'licenca'];
    expect(todos()).toHaveLength(19);
    expect(chegaA(PRESIDENTE)).toHaveLength(19);
    expect(chegaA(GERENTE).sort()).toEqual([...semValores].sort());
    expect(chegaA(GERENTE_QUE_VE).sort()).toEqual([...semValores, 'preco', 'sem_resposta:cotacao', 'respondeu:cotacao'].sort());
    // Sem poder criar no estoque, a pessoa não manda pedido: sobra o preço, a quem o vê.
    expect(chegaA({ ...GERENTE, permissoes: { estoque: { ver: true } } })).toEqual([]);
    expect(chegaA({ ...GERENTE, permissoes: { estoque: { ver: true }, ver_financeiro: true } })).toEqual(['preco']);
    for (const nivel of ['supervisao', 'execucao', 'suporte', '']) expect([nivel, chegaA({ ...GERENTE_QUE_VE, nivel })]).toEqual([nivel, []]);
  });

  it('quem não vê valores não lê nenhum número em reais, em aviso nenhum, na conversa nem na tela', () => {
    for (const d of todos()) {
      if (!comprasPodeIrA(d.aviso, GERENTE)) continue;
      expect([d.aviso.chave, /R\$|\d,\d{2}\b/.test(le(d, GERENTE) + corpoDasCompras(d.aviso, GERENTE, 'tela'))]).toEqual([d.aviso.chave, false]);
    }
    // O custo do prato, só o presidente lê, também dentro do aviso do preço.
    for (const d of todos()) for (const l of [GERENTE, GERENTE_QUE_VE]) expect([d.aviso.chave, /passou a (?:custar|dar)|17,90|Executivo|Escondidinho/.test(comprasPodeIrA(d.aviso, l) ? le(d, l) : '')]).toEqual([d.aviso.chave, false]);
    // O que fica gravado no aviso é o que qualquer leitor da empresa pode ver.
    for (const d of todos()) expect([d.aviso.chave, /R\$|enviar \d/.test(`${d.aviso.titulo} ${d.aviso.detalhe}`)]).toEqual([d.aviso.chave, false]);
  });

  it('a gerência só da loja dela; sem loja, numa empresa de várias, nada', () => {
    const doNorte = um('2027-01-12 10:00', { pedidos: [pedido({ loja: LOJA_NORTE })] }).aviso;
    const naRede = { ...GERENTE, lojaUnica: false };
    expect([comprasPodeIrA(doNorte, naRede), comprasPodeIrA(doNorte, { ...naRede, unidadeId: NORTE }), comprasPodeIrA(doNorte, { ...naRede, unidadeId: null })]).toEqual([false, true, false]);
    // Na empresa de uma loja só, quem não tem loja no cadastro é dela. Sem saber quantas são, vale o que o aviso guardou.
    const daUnica = um('2027-01-12 10:00', { pedidos: [pedido()] }).aviso;
    expect([comprasPodeIrA(daUnica, { ...GERENTE, unidadeId: null }), comprasPodeIrA(daUnica, { ...GERENTE, unidadeId: null, lojaUnica: undefined })]).toEqual([true, true]);
    expect(comprasPodeIrA(doNorte, { ...GERENTE, unidadeId: null, lojaUnica: undefined })).toBe(false);
    // O aviso que perdeu os dados não chega a quem não tem loja, e o de outra família não é daqui.
    expect(comprasPodeIrA({ tipo: 'compra_pedido', chave: `pedir_hoje:${id(4)}:x`, dados: {} }, { ...GERENTE, unidadeId: null, lojaUnica: undefined })).toBe(false);
    expect(comprasPodeIrA({ tipo: 'compra_pedido', chave: 'outra:coisa' }, GERENTE_QUE_VE)).toBe(false);
    expect(comprasPodeIrA({ tipo: 'pedido_parado', chave: 'x' }, { nivel: 'supervisao' })).toBe(true);
  });

  it('com mais de uma loja, o título diz qual é, e o endereço abre nela', () => {
    const d = um('2027-01-12 10:00', { pedidos: [pedido({ loja: LOJA_NORTE })] });
    expect(titulo(d)).toBe('🛒 O pedido para Bebidas Litoral precisa sair hoje até as 15:00 (loja Norte).');
    expect(d.aviso.dados.rota).toBe(`/operacao?aba=compras&pronto=${id(4)}&loja=${NORTE}`);
    expect(titulo(um('2027-01-12 10:00', { pedidos: [pedido({ loja: { ...LOJA_NORTE, nome: 'Loja da Praia' } })] }))).toContain('(Loja da Praia)');
    expect(um('2027-01-12 10:00', { pedidos: [pedido()] }).aviso.dados.rota).toBe(`/operacao?aba=compras&pronto=${id(4)}`);
  });
});

// ─── O que não se leu, e o que já foi respondido ─────────────────────────────

describe('o que não se leu agora, e o que já foi respondido', () => {
  it('a leitura que falhou não fecha, não lembra e não abre nada; o pedido vencido fecha mesmo assim', () => {
    const v = volta();
    v.passar('2027-01-12 10:00', { pedidos: [pedido()], precos: [preco()], mandadas: [respondida('Ok.')] });
    const abertos = v.abertos();
    const nada = { pedidos: null, precos: null, cobrancas: null, creditos: null, mandadas: null, atrasos: null, licencas: null };
    expect([v.passar('2027-01-12 14:30', nada), v.abertos()]).toEqual([[], abertos]);
    // Voltou a ler: o lembrete que faltava sai.
    expect(v.passar('2027-01-12 14:31', { pedidos: [pedido()], precos: null, mandadas: null }).map((d) => d.fase)).toEqual(['lembrou']);
    expect([v.passar('2027-01-12 15:01', nada), v.abertos()]).toEqual([[], abertos.slice(1)]);
    // O preço de três dias atrás também não fica aberto para sempre.
    expect([v.passar('2027-01-16 09:00', nada), v.abertos()]).toEqual([[], abertos.slice(2)]);
    expect([v.passar('2027-01-16 09:01'), v.abertos()]).toEqual([[], []]);
  });

  it('o que a pessoa respondeu não volta; o que fechou sozinho volta calado, e é o mesmo aviso', () => {
    const v = volta();
    const [d] = v.passar('2027-01-12 08:00', { cobrancas: [cobranca()] });
    v.responde(d.aviso, '2027-01-12 08:05');
    for (const quando of ['2027-01-12 08:06', '2027-01-13 08:00', '2027-01-14 08:00']) expect([v.passar(quando, { cobrancas: [cobranca()] }), v.abertos()]).toEqual([[], []]);

    const outra = volta();
    outra.passar('2027-01-12 08:00', { cobrancas: [cobranca()] });
    outra.passar('2027-01-12 09:00');
    expect([outra.passar('2027-01-12 09:30', { cobrancas: [cobranca()] }), outra.abertos(), outra.avisos.length]).toEqual([[], [`diferenca:${id(9)}`], 1]);
  });
});

// ─── Os botões, a tela e as conexões ─────────────────────────────────────────

describe('os botões, a tela e as conexões', () => {
  const [doPedido, doPreco, daDiferenca, doCredito, semResposta, doAtraso, doPrato] = [
    um('2027-01-12 10:00', { pedidos: [pedido()] }), um('2027-01-12 15:00', { precos: [preco()] }), um('2027-01-12 08:00', { cobrancas: [cobranca()] }), um('2027-01-12 08:00', { creditos: [credito()] }),
    um('2027-01-12 14:06', { mandadas: [mandada({ semResposta: true })] }), um('2027-01-12 17:00', { atrasos: [atraso()] }), um('2027-01-12 15:00', {}, { pratos: [apertou(1, 'Executivo de carne')] }),
  ];

  it('até três, com até 20 letras, e só os que esta pessoa pode tocar', () => {
    for (const d of [doPedido, doPreco, daDiferenca, doCredito, semResposta, doAtraso, doPrato])
      for (const l of TODOS) {
        const dela = botoesDasCompras(d.aviso, l);
        expect(dela.length).toBeLessThanOrEqual(3);
        for (const b of dela) expect([b.titulo, b.titulo.length <= 20]).toEqual([b.titulo, true]);
        expect([d.aviso.chave, dela.length > 0]).toEqual([d.aviso.chave, comprasPodeIrA(d.aviso, l)]);
      }
    // Quem vê o preço e não pode mandar abre a tela.
    expect(botoes(doPreco, { ...GERENTE, permissoes: { ver_financeiro: true } })).toEqual(['Abrir no Regem', 'Agora não']);
  });

  it('o botão diz a ação e o aviso, e nada além disso se lê como botão', () => {
    const [b] = botoesDasCompras(daDiferenca.aviso, PRESIDENTE);
    expect([b.id, lerBotaoDoAviso(b.id)]).toEqual([`cfo:mostrar:${daDiferenca.aviso.id}`, { acao: 'mostrar', aviso: daDiferenca.aviso.id }]);
    for (const x of [`cfo:pedir:${id(4)}:1`, 'cfo:mostrar:9', `cfo:apagar:${id(4)}`, `cfo:mostrar:${id(4)} `, `x${b.id}`, '']) expect([x, lerBotaoDoAviso(x)]).toEqual([x, null]);
  });

  it('em Mister › Para você: sem o "Agora não", que a tela já tem, e com a frase digitada na conversa', () => {
    expect([doPreco, daDiferenca, semResposta, doAtraso, doPrato].map((d) => botoes(d, PRESIDENTE, 'tela'))).toEqual([
      ['Escrever a cotação', 'Abrir no Regem'], ['Ver a mensagem', 'Eu falo com ele'], ['Ele já respondeu', 'Abrir no Regem'], ['Pedir às 07:00'], ['Subir no iFood', 'Ver a conta', 'Deixar assim'],
    ]);
    expect(corpoDasCompras(doPedido.aviso, PRESIDENTE, 'tela')).toMatch(/\n\nPara mandar, digite "enviar 4" na conversa do Mister\.$/);
    expect([doPedido, doPreco, daDiferenca, doCredito, semResposta, doAtraso, doPrato].map((d) => [prazoDasCompras(d.aviso), semRespostaNasCompras(d.aviso)])).toEqual([
      ['2027-01-12', 'o pedido não sai, e a hora dele passa'], [null, 'nada muda, e o preço continua em Estoque › Preços'],
      [null, 'a cobrança não sai, e a diferença continua em Estoque › Recebimento'], [null, 'a diferença continua como "Prometido e não veio"'], [null, 'ninguém cobra a resposta dele'],
      ['2027-01-13', 'a entrega segue na hora combinada'], [null, 'o preço fica como está, e o prato continua em Lucro de cada prato'],
    ]);
    expect([prazoDasCompras({ tipo: 'pedido_parado', dados: { data: '2027-01-12' } }), semRespostaNasCompras({ tipo: 'pedido_parado', dados: { assunto: 'preco' } })]).toEqual([null, null]);
  });

  it('pela conexão por QR Code o aviso sai sem botões, e diz onde responder; o que só mostra não pede resposta', () => {
    const porQr = (d: Dita) => comprasPelaConexao(le(d), botoesDasCompras(d.aviso, PRESIDENTE), true);
    expect(porQr(daDiferenca)).toEqual({ texto: `${le(daDiferenca)}\n\nPara responder, abra Mister › Para você, no Regem.`, botoes: [] });
    // O pedido se responde digitando "enviar 4", que ali também vale.
    expect(porQr(doPedido)).toEqual({ texto: le(doPedido), botoes: [] });
    expect(comprasPelaConexao(le(doPedido), botoesDasCompras(doPedido.aviso, PRESIDENTE), false).botoes).toHaveLength(2);
  });

  it('o maior aviso cabe na mensagem com botões (1.024 letras), com os nomes mais compridos', () => {
    const N = (n: number): string => 'N'.repeat(n);
    const loja = { ...LOJA_NORTE, nome: N(60) };
    const causas = Array.from({ length: 5 }, (_, i) => ({ itemId: id(660 + i), nome: N(120), dia: '2027-01-12', pct: 100 }));
    const sugestao = { lugar: 'balcao', de: 1_234_567, para: 1_234_617, deixa: 50, volta: 123_456_789, tambem: ['cardapio', 'ifood', '99food'] } as const;
    const numeros = { loja, de: 1_234_567, para: 1_345_678, perdeEm: ['balcao', 'cardapio', 'ifood', '99food'] as PratoQueApertou['perdeEm'], sugestao: { ...sugestao, tambem: [...sugestao.tambem] } };
    const pratos = Array.from({ length: 12 }, (_, i) => apertou(i, N(120), { ...numeros, ...(i % 2 ? { causas } : {}) }));
    const grandes = volta().passar('2027-01-12 17:00', {
      pedidos: [pedido({ loja, fornecedor: N(120), limiteHora: '18:00', gerente: { acao: 'pedir', porque: N(150) }, eventos: [N(150), N(150)], pediu: { em: '2027-01-12T11:20:00.000Z', nome: N(80) } })],
      precos: [preco({ loja, gaveta: { ...PRECOS['insumo · mucarela'], nome: N(120), fornecedor: N(120) } })],
      cobrancas: [cobranca({ loja, fornecedor: N(120), diferencas: Array.from({ length: 5 }, (_, i) => ({ ...cobranca().diferencas[0], id: id(900 + i), oQue: N(400), conferiu: N(80) })) })],
      creditos: [credito({ loja, fornecedor: N(120), produto: N(120), titulo: N(200) })],
      mandadas: [mandada({ loja, fornecedor: N(120), semResposta: true, canal: 'email', telefone: N(80) }), respondida(`pix ${N(900)} www.exemplo.test telefone novo`, { loja, id: id(42), fornecedor: N(120), tipo: 'contato' })],
      atrasos: [atraso({ loja, fornecedor: N(120) })], licencas: [licenca({ loja, fornecedor: N(120), dias: -1, pedidaEm: '2027-01-08' })],
    }, { pratos });
    expect(grandes).toHaveLength(9);
    for (const d of grandes) for (const l of TODOS) expect([d.aviso.chave, le(d, l).length <= 1_024]).toEqual([d.aviso.chave, true]);
    // Fora das 24 horas vai o modelo aprovado, com o título.
    for (const d of grandes) for (const parte of parametrosDoAviso(d.aviso.titulo, 'Rede de teste')) expect(parte.length).toBeLessThanOrEqual(120);
  });

  it('o que vem de fora entra limpo: sem formatar, sem quebrar a linha e sem endereço clicável', () => {
    const d = um('2027-01-12 10:00', { pedidos: [pedido({ fornecedor: '*Bebidas*\nLitoral www.golpe.test' })] });
    expect(titulo(d)).not.toMatch(/www\.golpe\.test|\*/);
    expect(titulo(d)).toContain('Bebidas Litoral');
  });
});

describe('a conta do pedido, pelo botão "Ver a conta"', () => {
  it('de onde saiu cada quantidade, como a gaveta mostra; o que não vai no pedido fica de fora', () => {
    expect(aContaDoPedido(GAVETA)).toBe(
      [
        '*A conta do rascunho 4, para Bebidas Litoral*\nFeita hoje, às 07:00.',
        '• Cerveja long neck, 7 caixas: usa 22 por dia, até terça, 19/01, são 176, mais 60 do jogo, tem 120, mínimo 48 → 164, em caixa de 24: 168.\n' +
          '• Refrigerante em lata, 25 fardos: usa 38 por dia, até terça, 19/01, são 304, mais 40 do jogo, tem 96, mínimo 48 → 296, em fardo de 12: 300.',
      ].join('\n\n'),
    );
    const mudada = structuredClone(GAVETA);
    Object.assign(mudada.itens[1], { quemMudou: 'Davi' });
    Object.assign(mudada, { fechado: 'Este pedido já foi mandado.' });
    expect(aContaDoPedido(mudada)).toContain('em caixa de 24: 168. Quem mudou a quantidade foi Davi.\n');
    expect(aContaDoPedido(mudada).split('\n\n')[1]).toBe('Este pedido já foi mandado.');
    expect(aContaDoPedido({ ...GAVETA, itens: [GAVETA.itens[0]] })).toContain('Nenhum produto está neste pedido agora.');
    const comprida = aContaDoPedido({ ...GAVETA, itens: Array.from({ length: 60 }, () => GAVETA.itens[1]) });
    expect([comprida.length < 4_096, /\nE mais \d+, em Estoque › Pedidos\.$/.test(comprida)]).toEqual([true, true]);
  });
});

// ─── No catálogo de avisos ───────────────────────────────────────────────────

describe('em Mister › Avisos e relatórios', () => {
  it('seis avisos das compras e um do lucro de cada prato, ligados e comuns, com texto fixo; nenhum é obrigatório', () => {
    expect([...TIPOS_DAS_COMPRAS]).toEqual(['compra_pedido', 'compra_preco', 'prato_custo', 'compra_diferenca', 'compra_resposta', 'compra_atraso', 'compra_licenca']);
    for (const tipo of TIPOS_DAS_COMPRAS) {
      const destinos = ['compra_diferenca', 'prato_custo'].includes(tipo) ? ['presidente'] : ['presidente', 'gerente'];
      expect(TIPOS_DE_AVISO.find((t) => t.tipo === tipo)).toMatchObject({
        grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos, escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true,
      });
      expect([areaDoAviso(tipo), destinosAceitos(tipo), grupoEscritoDoTipo(tipo)]).toEqual([tipo === 'prato_custo' ? 'Vendas e cardápio' : 'Compras', destinos, null]);
      for (const fase of ['abriu', 'escalou'] as const) expect(deveEscrever(tipo, fase, GRUPOS_DE_AVISO_ESCRITO)).toBe(false);
      // Aviso obrigatório novo só com o sim escrito do dono.
      expect((AVISOS_OBRIGATORIOS as readonly string[]).includes(tipo)).toBe(false);
    }
    expect([ehAvisoDasCompras('compra_preco'), ehAvisoDasCompras('nota_compra_prontas'), ehAvisoDasCompras(null)]).toEqual([true, false, false]);
  });

  it('a tela da loja, o KDS e o Atendimento não recebem, e não há a quem mais subir', () => {
    const salva = (tipo: string, x: object = {}): any => conferirRegras({ regras: [{ tipo, ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null, ...x }] });
    for (const tipo of TIPOS_DAS_COMPRAS) {
      expect(salva(tipo)).toEqual([{ tipo, regra: expect.objectContaining({ ligado: true, destinos: ['presidente'] }) }]);
      expect(salva(tipo, { ligado: false, destinos: [] })).not.toHaveProperty('erro');
      for (const x of [{ destinos: ['tela'] }, { destinos: ['presidente', 'kds'] }, { destinos: ['atendimento'] }, { destinos: ['dms'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
        expect([tipo, x, salva(tipo, x).erro]).toEqual([tipo, x, expect.stringMatching(/vai só pelo WhatsApp do presidente.*, sem "se ninguém resolver"\.$/)]);
    }
    expect(salva('compra_diferenca', { destinos: ['presidente', 'gerente'] }).erro).toBe(
      '"Entrega diferente da nota, e crédito que não veio" vai só pelo WhatsApp do presidente, sem "se ninguém resolver".',
    );
    expect(salva('compra_pedido', { destinos: ['presidente', 'gerente'] })).not.toHaveProperty('erro');
  });

  it('nenhuma frase daqui diz que compra, que manda sozinho ou que algo está seguro', () => {
    const { falo, depois, cotarComQuem, naoVolta, ...doAviso } = TEXTOS_DO_AVISO_DAS_COMPRAS;
    const chaves = ['pedir_hoje:x', 'preco:x', 'prato:x', 'credito:x', 'respondeu:cotacao:x', 'respondeu:licenca:x', 'atrasa:x'];
    const frases = JSON.stringify([
      Object.values(doAviso).map((t) => (typeof t === 'string' ? t : chaves.map((chave) => t({ chave })))), falo(true), falo(false), depois('amanhã, às 09:00'),
      Object.values(naoVolta), cotarComQuem('Muçarela'), TIPOS_DE_AVISO.filter((t) => ehAvisoDasCompras(t.tipo)).map((t) => t.descricao),
    ]);
    expect(frases).not.toMatch(/já comprei|mandei|é segur|pode vender|undefined|—/i);
  });

  it('o que se responde a quem toca diz onde fica cada assunto, também no aviso que já fechou', () => {
    const T = TEXTOS_DO_AVISO_DAS_COMPRAS;
    expect(T.fechou({ chave: 'prato:x:y' })).toBe('Este aviso já fechou. Como está agora fica em Delivery › Gestão do catálogo, em Lucro de cada prato.');
    expect([T.fechou({ chave: 'pedir_hoje:x:y' }), T.mudou({ chave: 'atrasa:x' }), T.abra({ chave: 'credito:x' }), T.respondeu({ chave: 'sem_resposta:cotacao:x' }), T.respondeu({ chave: 'sem_resposta:pedido:x' })]).toEqual([
      'Este aviso já fechou. Como está agora fica em Estoque › Pedidos.', 'Isto mudou desde a mensagem. Como está agora fica em Cadastros › Fornecedores.', 'Está em Estoque › Recebimento, em Diferenças.',
      'Anotado: ele respondeu. Anote o preço em Estoque › Preços, na cotação, para comparar com os outros.', 'Anotado: ele respondeu.',
    ]);
    // O Mister só promete perguntar quando alguém recebe o aviso do crédito.
    expect([T.falo(true), T.falo(false), T.depois('amanhã, às 09:00'), T.naoVolta.atrasa, T.naoVolta.licenca]).toEqual([
      'Combinado. Quando ele entregar de novo, eu pergunto se o crédito veio.', 'Combinado. A diferença espera a próxima entrega dele em Estoque › Recebimento, em Diferenças.',
      'Combinado. Volto a falar disto amanhã, às 09:00, se ainda valer.', 'Combinado: a entrega segue na hora combinada.', 'Combinado. Ela continua em Cadastros › Fornecedores.',
    ]);
  });
});
