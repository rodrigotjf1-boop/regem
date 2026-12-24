import { randomBytes } from 'node:crypto';
import { decifrar } from '../../common/cifra-segredo';
import { cabecalho } from '../../common/documento-por-foto';
import { FRASES_DA_NOTA, type NotaNoMister, type PedidoDaNota } from '../../common/nota-por-foto';
import { linhasDoAndamento, temTarefaAberta, type DocumentoEmAndamento, type ListaEmAndamento } from '../mister/mister-andamento';
import { FRASES_DO_PEDIDO_DA_NOTA } from '../mister/mister-nota-pedido';
import type { ContaAgora } from './conta-agora';
import { ACOES_DA_CONTA } from './contas.comum';
import { dizAConferir, dizJaNasContas, dizLancada, dizSegurada, FRASES_DO_JA_PAGUEI, NAO_CONFERI, OUTRA_FOTO_NA_SEGURADA, type Papel } from './contas-na-conversa';
import {
  codigoNaTela, deOndeVeio, esperaDoPagamento, eventoNaTela, faixaDaConta, jaPagueiEm, marcaDoLiguei, nomeNoPrimeiro, pessoaNaTela, provaNaTela,
  quandoFoi, quandoNaLista, quemRecebeNaTela, suspeitasNaTela,
} from './contas-na-tela';
import { cobrancaDoDocumento, entraSozinha, pixLidoParaGuardar, semOsDados } from './contas-pelo-mister.service';
import { contaDeConsumo, pixDeTeste } from './contas-pg.teste-spec';
import { comoFica, contaEscrita, lerOPedido, marcaDaMudanca, mudancaNaTela, pixEscrito } from './fornecedor-recebe.service';
import { caminhosDaFrase, comoEleCobra } from './quem-cobra.service';
import { FAIXA_DO_PORQUE, type Motivo, type Porque } from './quem-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que a pessoa lê: a gaveta, a conversa e os cadastros (protótipo `mockups/regem-contas-a-pagar.html`). Tudo função pura — o que se
// guarda aqui é o que não pode escapar num texto: o valor para quem não vê valores, a conta e a chave Pix inteiras, a palavra "paga"
// sem a prova, o telefone que veio na cobrança.

const HOJE = '2026-12-24';
const EU = '00000000-0000-4000-8000-000000000001';
const OUTRA = '00000000-0000-4000-8000-000000000002';
/** A hora da operação: 09:14 em São Paulo. */
const as = (dia: string, hora = '09:14') => new Date(`${dia}T${hora}:00-03:00`).toISOString();
const BOLETO = { linha: '00191234546789012345767890123457716410000128490', codigo: '00197164100001284901234567890123456789012345' };
const LUZ = contaDeConsumo({ empresa: '4321', centavos: 48000 }).codigoDeBarras;

/** Uma conta lida, com o que cada texto precisa. */
const conta = (o: Partial<ContaAgora> = {}): ContaAgora =>
  ({
    origem: 'foto', quem: 'Boa Carne Distribuidora', fornecedor: 'Boa Carne Distribuidora', fornecedorId: 'f1', categoria: 'fornecedor', tipo: 'boleto', recorrencia: 'nenhuma',
    mandada: { por: EU, nome: 'Paulo', perfil: 'presidente', em: as(HOJE) }, lancada: { como: null, por: null, nome: null, em: null }, tituloOrigem: null, tituloPor: null, tituloPorNome: null,
    tituloEm: null, porque: null, motivos: [], comparacao: [], vencimento: '2026-12-28', corte: null, esperando: null, quemCobraId: null, todoMesId: null, codigoDeBarras: null, linhaDigitavel: null, base: 'aberta', ...o,
  }) as ContaAgora;

const antes = { chave: process.env.CONTAS_CONFERIDAS, edge: process.env.EDGE_MODE, segredos: process.env.SEGREDOS_CHAVE };
const repor = (nome: string, valor: string | undefined) => {
  if (valor === undefined) delete process.env[nome];
  else process.env[nome] = valor;
};
beforeEach(() => {
  process.env.CONTAS_CONFERIDAS = '1';
  process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
  delete process.env.EDGE_MODE;
});
afterAll(() => {
  repor('CONTAS_CONFERIDAS', antes.chave);
  repor('EDGE_MODE', antes.edge);
  repor('SEGREDOS_CHAVE', antes.segredos);
});

describe('a gaveta', () => {
  it('quando foi, no relógio da operação: a noite de São Paulo ainda é hoje', () => {
    expect(quandoFoi(as(HOJE), HOJE)).toBe('hoje às 09:14');
    expect(quandoFoi('2026-12-25T01:30:00Z', HOJE)).toBe('hoje às 22:30'); // no UTC já é amanhã
    expect(quandoFoi(as('2026-12-23', '16:40'), HOJE)).toBe('ontem às 16:40');
    expect(quandoFoi(as('2026-12-08'), HOJE)).toBe('em 08/12');
    expect(quandoFoi(as('2025-12-08'), HOJE)).toBe('em 08/12/2025');
  });

  it('quem fez, visto por quem olha', () => {
    expect(pessoaNaTela({ por: EU, nome: 'Paulo', perfil: 'presidente' }, EU)).toBe('você');
    expect(pessoaNaTela({ por: OUTRA, nome: 'Gerson', perfil: 'gerente' }, EU)).toBe('Gerson, gerente');
    expect(pessoaNaTela({ por: OUTRA, nome: 'Pedro', perfil: 'presidente' }, EU)).toBe('Pedro');
    expect(pessoaNaTela({ por: null, nome: null }, EU)).toBe('alguém da equipe');
  });

  it('de onde veio: por onde, por quem e quando; o boleto que entrou na conta da mercadoria conta as duas chegadas', () => {
    expect(deOndeVeio(conta(), EU, HOJE)).toBe('Foto na conversa, mandada por você hoje às 09:14');
    expect(deOndeVeio(conta({ lancada: { como: 'sozinha', por: EU, nome: 'Paulo', em: as(HOJE) } }), EU, HOJE)).toBe('Foto na conversa, mandada por você hoje às 09:14 · entrou sozinha');
    expect(deOndeVeio(conta({ origem: 'mensagem', mandada: { por: OUTRA, nome: 'Pedro', perfil: 'presidente', em: as('2026-12-23', '16:40') } }), EU, HOJE)).toBe('Mensagem encaminhada por Pedro ontem às 16:40');
    expect(deOndeVeio(conta({ origem: 'digitada', recorrencia: 'mensal', mandada: { por: OUTRA, nome: 'Gerson', perfil: 'gerente', em: as('2026-12-08') } }), EU, HOJE)).toBe('Lançada à mão por Gerson, gerente em 08/12, repete todo mês');
    expect(deOndeVeio(conta({ origem: 'servidor_da_loja', mandada: { por: OUTRA, nome: 'Gerson', perfil: 'gerente', em: as(HOJE) } }), EU, HOJE)).toBe('Lançada no computador da loja por Gerson, gerente, sem o PIN hoje às 09:14');
    const juntou = { tituloOrigem: 'recebimento', tituloPor: OUTRA, tituloPorNome: 'Gerson', tituloEm: as('2026-12-20') };
    expect(deOndeVeio(conta(juntou), EU, HOJE)).toBe('Recebimento conferido por Gerson em 20/12; o boleto, pela foto, hoje às 09:14');
    expect(deOndeVeio(conta({ ...juntou, tituloEm: as(HOJE, '07:00') }), EU, HOJE)).toBe('Recebimento conferido por Gerson em 24/12; o boleto, pela foto, no mesmo dia');
  });

  it('a faixa do alto: a segurada diz o que fazer a quem pode e a quem não pode; a paga sem a prova se diz assim', () => {
    const o = { presidente: true, hoje: HOJE, achada: false, pagaEm: null, prova: null };
    expect(faixaDaConta(conta(), 'segurada', o)).toEqual({ tom: 'crit', titulo: 'Segurada por suspeita: ainda não é conta', texto: expect.stringContaining('nunca no número do boleto ou da mensagem') });
    expect(faixaDaConta(conta(), 'segurada', { ...o, presidente: false })?.texto).toBe('Só o presidente libera, com o PIN e o motivo. Avise-o se você conhece esta cobrança.');
    // A conferir: o que bate é verde e só falta o "sim"; o que não prova quem é, dourado.
    const tom = (porque: Porque) => faixaDaConta(conta({ porque }), 'conferir', o)?.tom;
    expect(['quem_cobra', 'conta_de_consumo', 'pede_pin'].map((p) => tom(p as Porque))).toEqual(['ok', 'ok', 'ok']);
    expect(['pelo_valor', 'pelo_nome', 'filial', 'fornecedor_novo', 'sem_pin', 'cadastro_mudou'].map((p) => tom(p as Porque))).toEqual(['ouro', 'ouro', 'ouro', 'ouro', 'ouro', 'ouro']);
    expect(faixaDaConta(conta({ porque: 'quem_cobra', quem: 'Ecad' }), 'conferir', o)?.texto).toBe('Ecad não é fornecedor do cadastro, por isso o Regem pergunta antes de lançar.');
    expect(faixaDaConta(conta({ vencimento: '2026-12-20' }), 'vencida', o)).toEqual({ tom: 'crit', titulo: 'Venceu em 20/12/2026 e não tem baixa', texto: 'Se já foi paga, dê baixa.' });
    expect(faixaDaConta(conta({ corte: {} as any }), 'vencida', o)?.texto).toContain('Tem aviso de corte');
    const esperando = { id: 'b', por: EU, nome: 'Paulo', em: as(HOJE, '10:02'), onde: 'conversa' };
    expect(jaPagueiEm({ esperando }, HOJE)).toBe(' hoje às 10:02, no aviso do Mister');
    expect(faixaDaConta(conta({ esperando }), 'comprovante', o)?.texto).toBe(
      'Alguém tocou "Já paguei" hoje às 10:02, no aviso do Mister. A conta parou de avisar. Falta a prova: o pagamento no extrato ou o PIN.',
    );
    expect(faixaDaConta(conta({ esperando }), 'comprovante', { ...o, achada: true })?.titulo).toBe('Achei o pagamento no extrato');
    expect(faixaDaConta(conta(), 'paga', { ...o, pagaEm: '2026-12-14', prova: { prova: null, dia: '2026-12-14', texto: '' } })).toEqual({
      tom: 'ouro', titulo: 'Paga em 14/12/2026, sem o comprovante', texto: expect.stringContaining('sem o extrato e sem o PIN de aprovação'),
    });
    expect(faixaDaConta(conta(), 'paga', { ...o, pagaEm: '2026-12-14', prova: { prova: 'pin', dia: '2026-12-14', texto: 'Com o PIN.' } })).toMatchObject({ tom: 'ok', titulo: 'Paga em 14/12/2026', texto: 'Com o PIN.' });
    expect(faixaDaConta(conta(), 'lancada', o)).toBeNull();
  });

  it('quem recebe: a coluna diz com o que se comparou, e o valor não sai para quem não vê valores', () => {
    const quem = { oQue: 'quem' as const, naCobranca: 'BOA CARNE LTDA', comoDeveSer: 'Boa Carne Distribuidora', confere: 'confere' as const };
    const valor = { oQue: 'valor' as const, naCobranca: null, comoDeveSer: null, confere: 'acima' as const, valorCentavos: 640000, mediaCentavos: 210000, contas: 6 };
    const doFornecedor = conta({ comparacao: [quem, valor] });
    expect(quemRecebeNaTela(doFornecedor, true)).toMatchObject({ coluna: 'Cadastro do fornecedor', linhas: [{ oQue: 'Quem recebe', rotulo: 'Confere' }, { naCobranca: 'R$ 6.400,00', comoDeveSer: 'até o dobro de R$ 2.100,00', grave: true }] });
    const semValores = JSON.stringify(quemRecebeNaTela(doFornecedor, false));
    expect(semValores).toContain('até o dobro da média das últimas 6');
    expect(semValores).not.toMatch(/R\$|6\.400|2\.100/);
    expect(quemRecebeNaTela(conta({ fornecedorId: null, quemCobraId: 'q', comparacao: [quem] }), true)).toMatchObject({ coluna: 'Quem cobra de verdade', dica: null });
    expect(quemRecebeNaTela(conta({ fornecedorId: null, todoMesId: 't', comparacao: [quem] }), true)?.coluna).toBe('Contas de todo mês');
    const novo = { ...quem, comoDeveSer: null, confere: 'novo' as const };
    expect(quemRecebeNaTela(conta({ fornecedorId: null, porque: 'fornecedor_novo', comparacao: [novo] }), true)?.linhas[0]).toMatchObject({ comoDeveSer: 'Não está no cadastro', rotulo: 'Fornecedor novo' });
    expect(quemRecebeNaTela(conta({ fornecedorId: null, todoMesId: 't', porque: 'conta_nova', comparacao: [novo] }), true)?.linhas[0]).toMatchObject({ comoDeveSer: '—', rotulo: 'Primeira vez' });
    expect(quemRecebeNaTela(conta(), true)).toBeNull();
  });

  it('o código: a linha digitável traz o valor escrito nela, e por isso não vai a quem não vê valores', () => {
    const c = conta({ codigoDeBarras: BOLETO.codigo, linhaDigitavel: BOLETO.linha });
    expect(codigoNaTela(c, true)).toEqual({ titulo: 'Linha digitável', valor: BOLETO.linha, linha: true, texto: 'Os dígitos conferem, e o valor e o vencimento saíram do código.' });
    const sem = codigoNaTela(c, false);
    expect(sem).toMatchObject({ valor: 'Conferido', linha: false });
    expect(JSON.stringify(sem)).not.toMatch(/\d{10}/);
    expect(codigoNaTela(conta({ tipo: 'arrecadacao', codigoDeBarras: LUZ }), true)).toMatchObject({ titulo: 'Código da conta', texto: 'Conta de consumo: os dígitos conferem.' });
    expect(codigoNaTela(conta({ tipo: 'pix' }), true)).toEqual({ titulo: 'Código', valor: 'Nenhum', linha: false, texto: 'Não é boleto: é um pedido de Pix.' });
    expect(codigoNaTela(conta({ tipo: 'sem_codigo' }), true).texto).toBe('Entrou sem o código de barras.');
  });

  it('o pagamento: a linha do banco só para o presidente, e o que falta quando ainda não há prova', () => {
    const b = { prova: 'extrato', pagoEm: '2026-12-14', comFoto: false, feitaPor: EU, feitaNome: 'Paulo', extratoDescricao: 'PIX ENVIADO BOA CARNE', extratoData: '2026-12-14', extratoCentavos: 64000, achadoDepois: false };
    const eu = { eu: EU, presidente: true, veValores: true };
    expect(provaNaTela(b, eu)).toBe('Pelo extrato: PIX ENVIADO BOA CARNE, R$ 640,00, em 14/12. Você confirmou com um toque.');
    expect(provaNaTela(b, { eu: OUTRA, presidente: false, veValores: false })).toBe('Pelo extrato, em 14/12. Paulo confirmou com um toque.');
    expect(provaNaTela({ ...b, prova: 'pin', comFoto: true }, eu)).toBe('Com o seu PIN de aprovação, em 14/12, com a foto do comprovante.');
    expect(provaNaTela({ ...b, prova: 'pin', achadoDepois: true, extratoData: '2026-12-16' }, { ...eu, eu: OUTRA })).toBe('Com o PIN de aprovação de Paulo, em 14/12. O pagamento apareceu no extrato em 16/12.');
    expect(provaNaTela({ ...b, prova: 'cupom' }, eu)).toBe('Com o cupom da compra, em 14/12.');
    expect(provaNaTela({ ...b, prova: null }, eu)).toBe('Em 14/12, sem o comprovante.');
    expect(esperaDoPagamento({ achada: true, extratoAte: null, presidente: true })).toBeNull();
    expect(esperaDoPagamento({ achada: false, extratoAte: '2026-12-20', presidente: true })).toBe('Ainda não achei no extrato, que foi importado até 20/12. Procuro de novo quando o próximo entrar.');
    expect(esperaDoPagamento({ achada: false, extratoAte: null, presidente: true })).toContain('Não há extrato importado');
    expect(esperaDoPagamento({ achada: false, extratoAte: '2026-12-20', presidente: false })).toBe('Quem confere o pagamento é o presidente.');
  });

  it('o que aconteceu: toda ação gravada tem a frase dela, e o valor só vai a quem vê valores', () => {
    const e = (acao: string, detalhe: Record<string, any> = {}, por: string | null = EU) => ({ acao, quem_id: por, quem_nome: por ? 'Paulo' : null, perfil: por ? 'presidente' : null, detalhe, em: as(HOJE) });
    const o = { eu: EU, hoje: HOJE, veValores: true };
    const frases = ACOES_DA_CONTA.map((a) => eventoNaTela(e(a, { origem: 'foto' }), o).texto);
    expect(frases).not.toContain('A conta mudou.');
    expect(new Set(frases).size).toBe(ACOES_DA_CONTA.length);
    expect(eventoNaTela(e('segurada', { motivos: ['cnpj_diferente', 'banco_nunca_usado'] }, null), o)).toEqual({ texto: 'Segurada pelo Regem na hora: 2 motivos.', quem: 'Regem', quando: 'hoje às 09:14', em: as(HOJE) });
    expect(eventoNaTela(e('descartada', { motivo: 'golpe' }), o)).toMatchObject({ texto: 'Descartada: é golpe.', quem: 'você' });
    expect(eventoNaTela(e('mudou_o_vencimento', { de: '2026-12-20', para: '2026-12-28' }), o).texto).toBe('O vencimento passou a ser 28/12/2026 (era 20/12/2026).');
    // Com o valor e sem ele.
    const parcial = e('baixa_pin', { dia: '2026-12-14', parcial: true, valorCentavos: 30000 });
    expect(eventoNaTela(parcial, o).texto).toBe('Baixa em 14/12, com o PIN de aprovação. Foi uma parte da conta: R$ 300,00.');
    expect(eventoNaTela(parcial, { ...o, veValores: false }).texto).toBe('Baixa em 14/12, com o PIN de aprovação. Foi uma parte da conta.');
    const naLoja = e('mudou_na_loja', { deCentavos: 64000, paraCentavos: 99000 }, null);
    expect(eventoNaTela(naLoja, o).texto).toBe('O valor mudou no computador da loja, sem o PIN: de R$ 640,00 para R$ 990,00.');
    expect(eventoNaTela(naLoja, { ...o, veValores: false }).texto).toBe('O valor mudou no computador da loja, sem o PIN.');
    // Ação de uma versão mais nova do servidor: uma frase simples, nunca o nome interno.
    expect(eventoNaTela(e('alguma_coisa_nova'), o).texto).toBe('A conta mudou.');
  });

  it('a lista e o diálogo: quando vence, o nome no alto e a marca do "liguei" com o número do cadastro', () => {
    expect(quandoNaLista({ situacao: 'vencelogo', vencimento: '2026-12-27', pagaEm: null }, HOJE)).toBe('em 3 dias');
    expect(quandoNaLista({ situacao: 'vencida', vencimento: '2026-12-23', pagaEm: null }, HOJE)).toBe('há 1 dia');
    expect(quandoNaLista({ situacao: 'paga', vencimento: '2026-12-23', pagaEm: '2026-12-14' }, HOJE)).toBe('paga em 14/12/2026');
    expect(quandoNaLista({ situacao: 'lancada', vencimento: null, pagaEm: null }, HOJE)).toBeNull();
    expect(nomeNoPrimeiro({ quem: 'Energia Alfa', categoria: 'luz' })).toBe('Luz · Energia Alfa');
    expect(nomeNoPrimeiro({ quem: 'Luz', categoria: 'luz' })).toBe('Luz');
    expect(nomeNoPrimeiro({ quem: 'Boa Carne', categoria: 'fornecedor' })).toBe('Boa Carne');
    expect(marcaDoLiguei('(11) 3000-0000')).toBe('Liguei para o fornecedor no (11) 3000-0000, o número do cadastro, e ele confirmou este boleto');
    expect(marcaDoLiguei(null)).not.toMatch(/liguei/i);
    expect(suspeitasNaTela([{ tipo: 'nunca_por_aqui' }, { tipo: 'outro_canal' }, { tipo: 'valor_acima' }] as unknown as Motivo[])).toEqual(['Caminho errado', 'Valor acima do normal']); // a mesma suspeita uma vez só
  });
});

describe('a conversa', () => {
  const papel: Papel = { tipo: 'boleto', beneficiario: 'Boa Carne Distribuidora', valorCentavos: 128490, vencimento: '2026-12-28' };
  const motivos: Motivo[] = [
    { tipo: 'cnpj_diferente', recebe: '12.345.678/0001-95', recebeNome: 'Outra Empresa', pessoaFisica: false, de: 'Boa Carne Distribuidora', semPin: false },
    { tipo: 'banco_nunca_usado', banco: '341', usados: ['001'], de: 'Boa Carne Distribuidora', boletos: 1 },
  ];

  it('a segurada: cada motivo, o telefone do cadastro e onde se resolve', () => {
    expect(dizSegurada({ motivos, fornecedor: 'Boa Carne Distribuidora' }, papel, { jaEstava: false, telefone: '(11) 3000-0000' })).toBe(
      `${cabecalho(papel)}\n\n⚠️ Segurei e não lancei:\n` +
        '• Quem recebe é outro CNPJ: 12.345.678/0001-95, de "Outra Empresa", e não o de Boa Carne Distribuidora.\n' +
        '• O banco 341 nunca apareceu no boleto pago de Boa Carne Distribuidora, que veio do 001.\n\n' +
        'Antes de pagar, ligue para Boa Carne Distribuidora no (11) 3000-0000, o número do seu cadastro, nunca no da cobrança.\n' +
        'Liberar ou descartar é em Financeiro › Contas a pagar.',
    );
    const deNovo = dizSegurada({ motivos, fornecedor: 'Boa Carne Distribuidora' }, papel, { jaEstava: true, telefone: null });
    expect(deNovo).toContain('⚠️ Esta cobrança já estava segurada. Continuo sem lançar:');
    expect(deNovo).toContain('num número que você já usa, nunca no da cobrança.');
    expect(dizSegurada({ motivos, fornecedor: null }, papel, { jaEstava: false, telefone: '(11) 3000-0000' })).toContain('confira pelo caminho oficial de quem cobra, nunca pelo número que está na cobrança.');
  });

  it('a que falta conferir diz o porquê e onde se lança, sem repetir o PIN', () => {
    expect(dizAConferir({ porque: 'pelo_nome' }, papel)).toBe(
      `${cabecalho(papel)}\n\nAchei o fornecedor só pelo nome. A cobrança não traz o CNPJ de quem recebe, e o nome igual não prova quem é.\n\n` +
        'Não lancei: ela está em Financeiro › Contas a pagar, em "A conferir". Lançar é lá, com o seu PIN de aprovação.',
    );
    for (const porque of Object.keys(FAIXA_DO_PORQUE) as Porque[]) expect([porque, dizAConferir({ porque }, papel).match(/PIN de aprovação\./g)?.length]).toEqual([porque, porque === 'sem_pin' || porque === 'mudou_na_loja' ? 2 : 1]);
  });

  it('a que entrou sozinha diz o que foi comparado; a que já estava diz como está', () => {
    expect(dizLancada({ fornecedor: 'Boa Carne Distribuidora' }, papel, false)).toBe(
      `${cabecalho(papel)}\n\nO código de barras confere, e quem recebe é Boa Carne Distribuidora, do seu cadastro: o mesmo CNPJ e um banco que já era dele. Lancei nas contas a pagar.`,
    );
    expect(dizLancada({ fornecedor: 'Boa Carne Distribuidora' }, papel, true)).toMatch(/Ficou na conta que o recebimento já tinha criado\.$/);
    expect(dizJaNasContas({ base: 'paga' })).toBe('Esta cobrança já foi paga: não lancei de novo.');
    expect(dizJaNasContas({ base: 'esperando' })).toContain('esperando o comprovante');
    expect(dizJaNasContas({ base: 'aberta' })).toBe('Esta cobrança já está nas contas a pagar: não lancei de novo.');
  });

  it('nenhuma frase oferece pagar, e "já paguei" não vira "paga" antes da prova', () => {
    const todas = [
      dizSegurada({ motivos, fornecedor: 'Boa Carne Distribuidora' }, papel, { jaEstava: false, telefone: null }),
      ...(Object.keys(FAIXA_DO_PORQUE) as Porque[]).map((porque) => dizAConferir({ porque }, papel)),
      dizLancada({ fornecedor: null }, papel, false), dizJaNasContas({ base: 'aberta' }), ...Object.values(FRASES_DO_JA_PAGUEI), OUTRA_FOTO_NA_SEGURADA, NAO_CONFERI,
    ];
    for (const t of todas) expect(t).not.toMatch(/\b(pago por você|posso pagar|quer que eu pague|vou pagar|pagar por aqui|fazer o pix|mandar o pix|transferir)\b/i);
    expect(FRASES_DO_JA_PAGUEI.anotei).toMatch(/^Anotei: esperando o comprovante\. Paro de avisar desta conta\./);
    for (const f of ['anotei', 'jaEsperava', 'segurada', 'aConferir', 'naoEsperava'] as const) expect([f, /\b(está|foi|ficou) paga\b/i.test(FRASES_DO_JA_PAGUEI[f])]).toEqual([f, false]);
  });
});

describe('o que a foto trouxe', () => {
  const CHAVE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const COPIA_E_COLA = pixDeTeste(CHAVE, 'OUTRA EMPRESA', 128490);
  const doc = (o: Record<string, any> = {}) => ({ lojaId: null, linhaDigitavel: BOLETO.linha, codigoDeBarras: BOLETO.codigo, beneficiario: 'Boa Carne', valorCentavos: 128490, vencimento: '2026-11-25', dados: { cnpj: '12345678000195' }, ...o }) as any;

  it('o Pix lido fica cifrado no documento; sem a chave dos segredos, só o nome de quem recebe', () => {
    const guardado = pixLidoParaGuardar(COPIA_E_COLA);
    expect(Object.keys(guardado)).toEqual(['pixLido']);
    expect(guardado.pixLido).not.toContain(CHAVE);
    expect(decifrar(guardado.pixLido)).toBe(COPIA_E_COLA);
    expect(cobrancaDoDocumento(doc({ dados: guardado })).pix).toMatchObject({ chave: CHAVE, nome: 'OUTRA EMPRESA', valorCentavos: 128490 });
    delete process.env.SEGREDOS_CHAVE;
    expect(pixLidoParaGuardar(COPIA_E_COLA)).toEqual({ pixLidoNome: 'OUTRA EMPRESA' });
    expect(cobrancaDoDocumento(doc({ dados: { pixLidoNome: 'OUTRA EMPRESA' } })).pix).toEqual({ chave: null, nome: 'OUTRA EMPRESA' });
    // O que não é um Pix que confere não se guarda.
    expect([null, '', 'copie e cole', `${COPIA_E_COLA.slice(0, -4)}0000`].map(pixLidoParaGuardar)).toEqual([{}, {}, {}, {}]);
  });

  it('a cobrança do documento: o tipo sai do código, e a encaminhada é mensagem de outra pessoa', () => {
    expect(cobrancaDoDocumento(doc())).toMatchObject({ origem: 'foto', tipo: 'boleto', segmento: null, documento: '12345678000195', valorCentavos: 128490 });
    expect(cobrancaDoDocumento(doc({ dados: { encaminhada: true } })).origem).toBe('mensagem');
    expect(cobrancaDoDocumento(doc({ dados: { encaminhada: 'sim' } })).origem).toBe('foto'); // só a marca do Regem vale
    expect(cobrancaDoDocumento(doc({ codigoDeBarras: LUZ }))).toMatchObject({ tipo: 'arrecadacao', segmento: 3 });
    expect(cobrancaDoDocumento(doc({ codigoDeBarras: null, dados: { pixLidoNome: 'X' } })).tipo).toBe('pix');
    expect(cobrancaDoDocumento(doc({ codigoDeBarras: '123', dados: null }))).toMatchObject({ tipo: 'sem_codigo', codigoDeBarras: null, documento: null, pix: null });
  });

  it('entra sozinha só quando quem recebe foi comparado de verdade', () => {
    const boleto = { tipo: 'boleto' as const, valorCentavos: 128490 };
    const linhas = [
      { oQue: 'cnpj' as const, naCobranca: 'x', comoDeveSer: 'x', confere: 'confere' as const },
      { oQue: 'banco' as const, naCobranca: '001', comoDeveSer: '001', confere: 'ja_usado' as const },
    ];
    const k = (o: any = {}) => ({ resultado: { veredito: 'bateu', porque: null, motivos: [], comparacao: linhas, ...o.resultado }, fornecedor: { achadoPor: 'cnpj', ...o.fornecedor } }) as any;
    expect(entraSozinha(boleto, k())).toBe(true);
    const nao: [string, any, any][] = [
      ['achado pelo valor', boleto, k({ fornecedor: { achadoPor: 'conta' } })],
      ['achado pelo nome', boleto, k({ fornecedor: { achadoPor: 'nome' } })],
      ['escolhido pela pessoa', boleto, k({ fornecedor: { achadoPor: 'escolhido' } })],
      ['sem fornecedor', boleto, { ...k(), fornecedor: null }],
      ['o banco não se comparou', boleto, k({ resultado: { comparacao: linhas.slice(0, 1) } })],
      ['o CNPJ não se comparou', boleto, k({ resultado: { comparacao: linhas.slice(1) } })],
      ['a conferir', boleto, k({ resultado: { veredito: 'conferir' } })],
      ['segurada', boleto, k({ resultado: { veredito: 'segurar' } })],
      ['sem o valor', { tipo: 'boleto', valorCentavos: null }, k()],
      ['valor zero', { tipo: 'boleto', valorCentavos: 0 }, k()],
      ['não é boleto', { tipo: 'arrecadacao', valorCentavos: 128490 }, k()],
    ];
    for (const [caso, c, como] of nao) expect([caso, entraSozinha(c, como)]).toEqual([caso, false]);
  });

  it('o erro vai ao log sem a consulta nem os dados dela', () => {
    const e = new Error('Failed query: insert into conta_pagar …\nparams: 12345678000195,chave-pix@exemplo.com') as any;
    e.cause = { code: '23505', message: 'duplicate key value violates unique constraint "uq_x"\nDetail: Key (chave)=(chave-pix@exemplo.com)' };
    expect(semOsDados(e)).toBe('[23505] duplicate key value violates unique constraint "uq_x"');
    expect(semOsDados(new Error('só uma linha'))).toBe('só uma linha');
    expect(semOsDados(null)).toBe('null');
  });
});

describe('como o fornecedor recebe', () => {
  const pedido = (o: Partial<Parameters<typeof lerOPedido>[0]> = {}) => lerOPedido({ cnpj: '12.345.678/0001-95', banco: '341', agencia: '1234', conta: '0012345-6', pixTipo: '', pix: '', ...o });
  const vazio = { cnpj: null, banco: null, agencia: null, conta: null, contaMascara: null, pixTipo: null, pix: null, pixMascara: null };
  const recusa = (faz: () => unknown): string => {
    try {
      faz();
      return 'passou';
    } catch (e: any) {
      return e.getResponse().code;
    }
  };

  it('o formulário lido, e o que não serve recusado com o motivo', () => {
    expect(pedido()).toEqual({ cnpj: '12345678000195', banco: '341', agencia: '1234', conta: '0012345-6', pixTipo: null, pix: null });
    expect(pedido({ pixTipo: 'cnpj' }).pix).toBe('12345678000195');
    expect(pedido({ pixTipo: 'email', pix: ' Financeiro@BoaCarne.exemplo ' }).pix).toBe('financeiro@boacarne.exemplo');
    expect(pedido({ pixTipo: 'telefone', pix: '(11) 3000-0000' }).pix).toBe('+551130000000');
    const casos: [Partial<Parameters<typeof lerOPedido>[0]>, string][] = [
      [{ agencia: 'centro' }, 'CORPO_INVALIDO'],
      [{ conta: '12345678901234567' }, 'CORPO_INVALIDO'],
      [{ banco: '' }, 'FALTA_O_BANCO'],
      [{ pix: 'financeiro@boacarne.exemplo' }, 'FALTA_O_TIPO_DO_PIX'],
      [{ pixTipo: 'nao_tem', pix: 'financeiro@boacarne.exemplo' }, 'PIX_NAO_E_DO_TIPO'],
      [{ pixTipo: 'telefone', pix: 'financeiro@boacarne.exemplo' }, 'PIX_NAO_E_DO_TIPO'],
      [{ cnpj: '', pixTipo: 'cnpj' }, 'FALTA_O_CNPJ'],
      [{ pixTipo: 'cnpj', pix: '11.222.333/0001-81' }, 'PIX_NAO_E_DO_TIPO'], // o CNPJ de outra empresa não é "o CNPJ dele"
    ];
    for (const [o, code] of casos) expect([o, recusa(() => pedido(o))]).toEqual([o, code]);
  });

  it('o que muda sai mascarado, e a conta e a chave entram cifradas', () => {
    const { novo, mudancas } = comoFica(vazio, pedido({ pixTipo: 'email', pix: 'financeiro@boacarne.exemplo' }));
    expect(mudancas).toEqual([
      { campo: 'cnpj', de: null, para: '12.345.678/0001-95' },
      { campo: 'banco', de: null, para: '341' },
      { campo: 'agencia', de: null, para: '1234' },
      { campo: 'conta', de: null, para: 'terminada em 45-6' },
      { campo: 'pix', de: null, para: 'O e-mail f***@boacarne.exemplo' },
    ]);
    expect([decifrar(novo.conta as string), decifrar(novo.pix as string)]).toEqual(['0012345-6', 'financeiro@boacarne.exemplo']);
    expect(JSON.stringify([novo, mudancas])).not.toMatch(/0012345|financeiro@/);
    // Em branco, a conta e a chave ficam as de antes; a mesma, digitada de novo, não é mudança.
    expect(comoFica(novo, pedido({ conta: '', pixTipo: 'email', pix: '' })).mudancas).toEqual([]);
    expect(comoFica(novo, pedido({ pixTipo: 'email', pix: 'FINANCEIRO@boacarne.exemplo' })).mudancas).toEqual([]);
    expect(comoFica(novo, pedido({ conta: '0012399-1', pixTipo: 'nao_tem' })).mudancas).toEqual([
      { campo: 'conta', de: 'terminada em 45-6', para: 'terminada em 99-1' },
      { campo: 'pix', de: 'O e-mail f***@boacarne.exemplo', para: 'Não tem' },
    ]);
    // Outro banco com a conta em branco deixaria a conta velha no banco novo.
    expect(recusa(() => comoFica(novo, pedido({ banco: '001', conta: '', pixTipo: 'email' })))).toBe('FALTA_A_CONTA');
    expect(recusa(() => comoFica(novo, pedido({ pixTipo: 'telefone' })))).toBe('FALTA_A_CHAVE');
    delete process.env.SEGREDOS_CHAVE;
    expect(recusa(() => comoFica(vazio, pedido()))).toBe('SEM_CHAVE_DOS_SEGREDOS');
    expect(comoFica(vazio, pedido({ conta: '', pixTipo: 'nao_tem' })).mudancas).toHaveLength(4); // sem conta nem chave, não há o que cifrar
  });

  it('o que se lê no cadastro e na trilha', () => {
    expect(contaEscrita({ banco: '341', agencia: '1234', contaMascara: 'terminada em 45-6' })).toBe('Banco 341 · agência 1234 · conta terminada em 45-6');
    expect(contaEscrita({ banco: null, agencia: null, contaMascara: null })).toBeNull();
    expect([pixEscrito(null, null), pixEscrito('nao_tem', null), pixEscrito('cnpj', 'x'), pixEscrito('aleatoria', 'final eeee')]).toEqual([null, 'Não tem', 'O CNPJ', 'A chave aleatória final eeee']);
    expect(marcaDaMudanca('(11) 3000-0000')).toBe('Liguei para o fornecedor no (11) 3000-0000, e ele confirmou a mudança');
    expect(marcaDaMudanca(null)).toContain('por um contato que eu já tinha');
    const h = { oQue: 'recebe' as const, por: OUTRA, nome: 'Pedro', perfil: 'presidente', em: as('2026-12-23', '16:40'), falouCom: 'Ana', telefoneUsado: '(11) 3000-0000' };
    const mudancas = [
      { campo: 'banco' as const, de: '001', para: '341' },
      { campo: 'conta' as const, de: 'terminada em 22-1', para: 'terminada em 45-6' },
      { campo: 'pix' as const, de: null, para: 'O e-mail f***@boacarne.exemplo' },
    ];
    expect(mudancaNaTela({ ...h, mudancas }, EU, HOJE)).toEqual({
      quando: 'ontem às 16:40',
      quem: 'Pedro, com o PIN',
      texto: 'A conta mudou para banco 341, conta terminada em 45-6; a chave Pix passou a ser o e-mail f***@boacarne.exemplo. Marcou que falou com Ana no (11) 3000-0000.',
      contaDeAntes: 'Antes: banco 001, conta terminada em 22-1',
    });
    expect(mudancaNaTela({ ...h, mudancas: [] }, OUTRA, HOJE)).toMatchObject({ quem: 'você, com o PIN', texto: 'Como ele recebe foi confirmado, sem mudar nada. Você marcou que falou com Ana no (11) 3000-0000.', contaDeAntes: null });
    expect(mudancaNaTela({ ...h, oQue: 'contato', falouCom: null, telefoneUsado: null, mudancas: [{ campo: 'telefone', de: '(11) 3000-0000', para: null }] }, EU, HOJE).texto).toBe('O telefone saiu do cadastro.');
  });
});

describe('quem cobra de verdade', () => {
  it('a frase da pessoa vira os caminhos que a conferência entende; "só por Pix" não é proibição', () => {
    expect(caminhosDaFrase('nunca cobra por Pix nem por mensagem')).toEqual(['mensagem', 'pix']);
    expect(caminhosDaFrase('Não liga, não manda WhatsApp e não manda carta')).toEqual(['mensagem', 'telefone', 'correio']);
    expect(caminhosDaFrase('só por Pix')).toEqual([]);
    expect(caminhosDaFrase('só por boleto, nunca por e-mail')).toEqual(['email']);
    expect(caminhosDaFrase('nunca aceita só o Pix')).toEqual(['pix']);
    expect([null, '', '   ', 'manda sempre no dia 10'].map(caminhosDaFrase)).toEqual([[], [], [], []]);
  });

  it('como ele cobra, escrito para a pessoa', () => {
    expect(comoEleCobra({ canal: 'boleto_papel', banco: '341', nunca: 'cobra por Pix' })).toBe('Boleto em papel, do banco 341 (Itaú). Nunca: cobra por Pix.');
    expect(comoEleCobra({ canal: 'debito_automatico', banco: '237', nunca: 'nunca manda boleto.' })).toBe('Débito automático no banco 237 (Bradesco). Nunca manda boleto.');
    expect(comoEleCobra({ canal: 'boleto_portal', banco: '999', nunca: null })).toBe('Boleto no portal dele, do banco 999.');
    expect(comoEleCobra({ canal: null, banco: null, nunca: '' })).toBe('Boleto.');
  });
});

describe('o que o Mister sabe do que está em andamento', () => {
  const d = (o: Partial<DocumentoEmAndamento> = {}): DocumentoEmAndamento => ({ tipo: 'boleto', situacao: 'confirmar', motivo: 'sozinho', hora: '09:14', valorCentavos: 128490, beneficiario: 'Boa Carne', nota: null, ...o });
  const linha = (o: Partial<DocumentoEmAndamento>, valores = true) => linhasDoAndamento([d(o)], [], valores)[1];
  const lista: ListaEmAndamento = { situacao: 'lida', hora: '09:00', itens: [{}], leitura: null, pedidoCriado: false };

  it('com a chave ligada, o boleto que espera na tela não entrou, e isso é dito com todas as letras', () => {
    expect(linha({})).toBe(
      '- Boleto recebido às 09:14 (Boa Carne, R$ 1.284,90): lido, e NÃO entrou nas contas a pagar. Espera em Financeiro › Contas a pagar: lançar, liberar ou descartar é lá, com o PIN de aprovação do presidente.',
    );
    expect(linha({}, false)).not.toContain('R$');
    expect(linha({ situacao: 'recusado', motivo: 'descartado' })).toContain('NÃO lançado: a cobrança foi descartada em Financeiro › Contas a pagar.');
    expect(linha({ situacao: 'recusado', motivo: 'repetido' })).toContain('NÃO lançado: a mesma cobrança já estava no Regem.');
    expect(linha({ situacao: 'recusado', motivo: 'ilegivel' })).toContain('não deu para ler');
    expect(linha({ situacao: 'lancado' })).toContain('já lançado no Regem');
    // A nota continua com a conversa.
    expect(linha({ tipo: 'nota', nota: { especie: 'cupom', itens: [] } })).toContain('esperando o toque em "Lançar"');
  });

  it('o que espera na tela não é tarefa aberta da conversa; o que espera a pessoa, é', () => {
    expect(temTarefaAberta([d()], [])).toBe(false);
    expect(temTarefaAberta([d({ tipo: 'conta' })], [])).toBe(false);
    expect(temTarefaAberta([d({ situacao: 'falta', motivo: 'vencimento' })], [])).toBe(true);
    expect(temTarefaAberta([d({ tipo: 'nota' })], [])).toBe(true);
    expect(temTarefaAberta([d()], [lista])).toBe(true);
    expect(temTarefaAberta([d({ situacao: 'lancado' })], [{ ...lista, situacao: 'criada' }])).toBe(false);
  });

  it('com a chave desligada, tudo é como sempre foi', () => {
    delete process.env.CONTAS_CONFERIDAS;
    expect(linha({})).toBe('- Boleto recebido às 09:14 (Boa Carne, R$ 1.284,90): lido e pronto, esperando o toque em "Lançar".');
    expect(linha({ situacao: 'recusado', motivo: 'repetido' })).toContain('não deu para ler');
    expect(temTarefaAberta([d()], [])).toBe(true);
  });
});

describe('a nota com parcela segurada', () => {
  const nota = { itens: [{ estado: 'ligado' }, { estado: 'ligado' }, { estado: 'fora' }] } as unknown as NotaNoMister;
  const pedido = { listaId: 'l', nome: 'Compras do mercado', fornecedor: null, criado: '24/11', itens: 9, batem: 7, resposta: null } as unknown as PedidoDaNota;

  it('diz o que entrou e o que ficou de fora', () => {
    const base = 'Lancei em Estoque › Recebimento e nas contas a pagar: 2 itens no estoque.';
    expect(FRASES_DA_NOTA.lancada(nota, 1)).toBe(base); // como sempre foi
    expect(FRASES_DA_NOTA.lancada(nota, 2, [], undefined, 1)).toBe(
      'Lancei em Estoque › Recebimento e nas contas a pagar (2 parcelas): 2 itens no estoque.\n\n⚠️ 1 parcela ficou segurada e não entrou: o valor está bem acima do comum deste fornecedor. Veja em Financeiro › Contas a pagar.',
    );
    const nenhuma = FRASES_DA_NOTA.lancada(nota, 0, [], undefined, 1);
    expect(nenhuma).toMatch(/^Lancei em Estoque › Recebimento: 2 itens no estoque\.\n\n⚠️ A conta ficou segurada e não entrou/);
    expect(FRASES_DA_NOTA.lancada(nota, 0, ['Custo do tomate: R$ 5,00.'], undefined, 3)).toMatch(/3 parcelas ficaram seguradas e não entraram.+\n\nCusto do tomate: R\$ 5,00\.$/s);
  });

  it('a compra de outro lugar não se diz paga sem a prova', () => {
    const r = { entraram: 1, faltaram: [], naoVieram: [], pendentes: [], aMais: 0 };
    const de = (o: Record<string, unknown>) => FRASES_DO_PEDIDO_DA_NOTA.recebido(pedido, { ...r, deOutroLugar: [{ item: 'Tomate', fornecedor: 'Feira do Zé', valorCentavos: 5000, pago: false, ...o }] }).split('estoque. ')[1];
    expect(de({ pago: true, situacao: 'esperando' })).toBe('Tomate veio de Feira do Zé, R$ 50,00: a conta entrou e espera o comprovante, em Financeiro › Contas a pagar.');
    expect(de({ situacao: 'segurada' })).toContain('a conta ficou segurada');
    expect(de({ situacao: 'aberta' })).toContain('ainda sem a baixa');
    // Sem a situação (a chave desligada), as frases de antes.
    expect(de({ pago: true })).toBe('Tomate veio de Feira do Zé, R$ 50,00: a conta entrou já paga.');
    expect(de({ pago: false })).toContain('a conta NÃO entrou');
  });
});
