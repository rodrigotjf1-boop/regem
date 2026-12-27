// SÓ PARA SPECS — as respostas que o roteiro de tela dos prazos das pessoas (`frontend/roteiros/prazos-pessoas.mjs`) usa no lugar do servidor
// (ERR-1919; `common/respostas-do-roteiro.teste-spec.ts`). Cada uma é o que a porta da API devolveu de verdade, com os guardas e a conferência
// do corpo no meio: o campo que mudar no servidor reprova na spec, e não na tela da loja. Para gravar tudo de novo, a spec inteira
// (`prazos-pessoas-pg.spec.ts`) com GRAVAR_RESPOSTAS=1 e TEST_PG_URL.
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { escreverXlsx } from '../../common/escrever-planilha';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import type { BancoDosPrazos, Cenario } from './banco-dos-prazos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Como = { vai?: string; consulta?: Record<string, string>; corpo?: object; loja?: string };
/** A porta de verdade, como a spec a chama. */
export interface PortaDaApi {
  pedir: (u: AuthUser, rota: string, como?: Como) => Promise<{ status: number; corpo: any }>;
  envio: (campos: Record<string, string>, bytes?: Buffer, nome?: string) => FormData;
  /** O apelido da linha ("exper_ana") e o id dela. */
  idDa: (c: Cenario, nome: string) => string;
  apelidoDe: (c: Cenario, id: string) => string;
}
/** O que muda de uma spec para a outra: o dia de hoje, o PIN e o arquivo de prova. */
export interface OCaso {
  hoje: string;
  pin: string;
  pdf: Buffer;
}

const RITA = 'Rita Moraes, Contábil Horizonte';

export async function gravarRespostas(banco: BancoDosPrazos, porta: PortaDaApi, { hoje, pin, pdf }: OCaso): Promise<void> {
  const { q, T } = banco;
  const { pedir, envio, idDa, apelidoDe } = porta;
  const doRoteiro = respostasDoRoteiro('prazos-pessoas-respostas.json');

  /** A porta respondeu que sim, e a resposta fica guardada com este nome. */
  const certo = async (nome: string, u: AuthUser, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome, status, corpo?.code ?? null]).toEqual([nome, 200, null]);
    doRoteiro(nome, corpo);
    return corpo;
  };
  /** A porta recusou: a tela decide pelo código do HTTP e pelo `code`, então os dois ficam guardados. */
  const recusa = async (nome: string, code: string, u: AuthUser, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome, corpo?.code]).toEqual([nome, code]);
    doRoteiro(nome, { status, corpo });
    return corpo;
  };
  const toque = (versao: string, extra: object = {}) => ({ versao, pedido: randomUUID(), ...extra });
  /** Várias leituras da mesma rota, cada uma com o nome dela. */
  const varias = async (nome: string, u: AuthUser, rota: string, quais: readonly (readonly [string, Como])[]): Promise<Record<string, any>> => {
    const lidas: Record<string, any> = {};
    for (const [chave, como] of quais) {
      const { status, corpo } = await pedir(u, rota, como);
      expect([nome, chave, status]).toEqual([nome, chave, 200]);
      lidas[chave] = corpo;
    }
    doRoteiro(nome, lidas);
    return lidas;
  };

  // ─── A equipe do protótipo ──────────────────────────────────────────────────

  await banco.limpar();
  const c = await banco.equipeDoPrototipo();
  const { presidente: P, gerente: G } = c;
  const { bruno, carla, davi, helena, igor, joao } = c.gente;
  const id = (nome: string) => idDa(c, nome);
  // Doze meses de venda, só na Loja Centro: janeiro e fevereiro fracos, o resto igual.
  for (let n = 0; n < 12; n++) {
    const mes = `${n ? 2026 : 2025}-${String(n || 12).padStart(2, '0')}`;
    await banco.novo('comanda', { tenant_id: T, unidade_id: banco.centro.id, status: 'fechada', fechada_em: `${mes}-02T22:00:00Z`, total: [1060, 800, 600][n] ?? 1060 });
  }

  // Antes do contador e do PIN.
  await certo('pin · criar', P, 'GET /pin');
  await certo('ajustes · sem contador', P, 'GET /ajustes');
  const daRescisao = { assunto: 'rescisao', de: id('rescisao_igor') };
  await certo('recado · sem contador', P, 'GET /recado', { consulta: daRescisao });
  const contador = await banco.novo('contador', { tenant_id: T, nome: RITA, whatsapp: '' });
  await certo('recado · sem WhatsApp', P, 'GET /recado', { consulta: daRescisao });
  await q(`update contador set whatsapp = '21900000001' where id = $1`, [contador]);
  await banco.comPin(P, pin);
  await certo('pin', P, 'GET /pin');

  // A lista e as gavetas, de cada um.
  await certo('disponível', P, 'GET /disponivel');
  const g: Record<string, any> = {};
  for (const [quem, u] of [['', P], [' · gerente', G]] as const) {
    const { linhas } = await certo(`lista${quem}`, u, 'GET /');
    const dela = await varias(`gavetas${quem}`, u, 'GET /prazos/:id', linhas.map((l: any) => [apelidoDe(c, l.id), { vai: l.id }]));
    if (u === P) Object.assign(g, dela);
    await certo(`dados${quem}`, u, 'GET /dados');
    await certo(`licenças${quem}`, u, 'GET /licenca-pai');
    await certo(`sindicato${quem}`, u, 'GET /sindicato');
  }
  await recusa('recusa · fora da lista', 'PRAZO_NAO_ENCONTRADO', G, 'GET /prazos/:id', { vai: id('ferias_davi') });
  // O filtro que a simulação refaz: o roteiro prova que a lista e a contagem dela são as do servidor.
  const filtros = ['busca=norte', 'situacao=chegando&tipo=ferias', 'tipo=afasta', `loja=${banco.norte.id}`];
  await varias('filtros da lista', P, 'GET /', filtros.map((x) => [x, { consulta: Object.fromEntries(new URLSearchParams(x)) }]));

  // As férias: sem dia, o que serve, o que não serve e por quê, os 14 dias, os dias em dobro, quem não tem o que marcar, e os meses.
  const f = await varias('férias', P, 'GET /ferias/:pessoa', [
    ['bruno', { vai: bruno }],
    ['bruno 2027-01-27', { vai: bruno, consulta: { comeca: '2027-01-27' } }],
    ['bruno 2027-01-27 30', { vai: bruno, consulta: { comeca: '2027-01-27', dias: '30' } }],
    ['bruno 2027-01-30', { vai: bruno, consulta: { comeca: '2027-01-30' } }],
    ['bruno 2027-01-27 14', { vai: bruno, consulta: { comeca: '2027-01-27', dias: '14' } }],
    ['bruno 14', { vai: bruno, consulta: { dias: '14' } }],
    ['carla', { vai: carla }],
    ['davi', { vai: davi }],
    ['davi 2027-01-27', { vai: davi, consulta: { comeca: '2027-01-27' } }],
    ['igor', { vai: igor }],
  ]);
  await varias('férias · gerente', G, 'GET /ferias/:pessoa', [['bruno', { vai: bruno }], ['bruno 2027-01-27', { vai: bruno, consulta: { comeca: '2027-01-27' } }]]);
  await certo('férias · meses', P, 'GET /ferias/:pessoa/meses', { vai: bruno });
  await certo('férias · meses sem dado', P, 'GET /ferias/:pessoa/meses', { vai: davi });

  // Antes de desligar: quem, a conta de um dia, e quem está sem os dados.
  await certo('saída · pessoas', P, 'GET /antes-de-desligar/pessoas');
  const conta = await varias('saída', P, 'GET /antes-de-desligar/:pessoa', [
    ['carla', { vai: carla }],
    ['carla 2026-12-30', { vai: carla, consulta: { dia: '2026-12-30' } }],
    ['bruno', { vai: bruno }],
    ['bruno 2026-12-30', { vai: bruno, consulta: { dia: '2026-12-30' } }],
    ['joao', { vai: joao }],
    ['joao 2026-12-30', { vai: joao, consulta: { dia: '2026-12-30' } }],
  ]);

  // A mensagem de cada recado que um botão abre.
  const deQue: [string, Record<string, string>][] = Object.values(g).flatMap((x: any) =>
    x.acoes.flatMap((a: any) => (a.chave.startsWith('recado_') ? [[`${a.chave.slice('recado_'.length)} ${x.id}`, { assunto: a.chave.slice('recado_'.length), de: x.id }]] : [])),
  );
  const recados = await varias('recados', P, 'GET /recado', [
    ...deQue.map(([nome, consulta]) => [`${nome.split(' ')[0]} ${apelidoDe(c, nome.split(' ')[1])}`, { consulta }] as const),
    ['custo bruno 2026-12-30', { consulta: { assunto: 'custo', de: bruno, dia: '2026-12-30' } }],
    ['convencao rio', { consulta: { assunto: 'convencao', de: c.convencao } }],
    ['convencao', { consulta: { assunto: 'convencao' } }],
  ]);
  await certo('ajustes', P, 'GET /ajustes');

  // A planilha: um que entra inteiro, um com uma linha que não deu para ler, um diferente, um igual, e quem não é da equipe.
  const planilha = escreverXlsx([
    ['Nome', 'CPF', 'Admissão', 'Contrato', 'Salário', 'Últimas férias'],
    ['João Teles', '', '07/04/2025', 'CLT', 1820, ''],
    ['Helena Castro', '', 'ano passado', 'CLT', 1810, ''],
    ['Carla Dias', '', '01/08/2024', 'CLT', 2100, '07/10/2025'],
    ['Bruno Nunes', '', '04/03/2024', 'CLT', 2150, '04/06/2025'],
    ['Fulano de Teste', '', '01/02/2025', 'CLT', 1900, ''],
  ]);
  const previa = await certo('planilha', P, 'POST /dados/planilha/previa', { corpo: envio({}, planilha, 'relação de dezembro.xlsx') });
  await recusa('recusa · planilha', 'PLANILHA_INVALIDA', P, 'POST /dados/planilha/previa', { corpo: envio({}, Buffer.from('não é uma planilha'), 'relação.xlsx') });

  // ─── O que cada botão devolve ───────────────────────────────────────────────

  // A rescisão: o exame, a tela velha, o desfazer, o recado à contabilidade e, com a conta na mão, o pagamento com o comprovante.
  const daIgor = { vai: id('rescisao_igor') };
  const exame = { acao: 'exame_feito', dia: hoje };
  const feito = await certo('feito · exame_feito', P, 'POST /prazos/:id/anotar', { ...daIgor, corpo: toque(g.rescisao_igor.versao, exame) });
  await recusa('recusa · prazo mudou', 'PRAZO_MUDOU', P, 'POST /prazos/:id/anotar', { ...daIgor, corpo: toque(g.rescisao_igor.versao, exame) });
  await certo('desfeito · exame_feito', P, 'POST /eventos/:id/desfazer', { vai: feito.evento.id, corpo: {} });
  const recado = (await pedir(P, 'GET /recado', { consulta: daRescisao })).corpo;
  const mandar = { ...daRescisao, texto: recado.texto, pin };
  await recusa('recusa · recado mudou', 'RECADO_MUDOU', P, 'POST /recado', { corpo: toque(`${recado.versao.slice(0, -1)}${recado.versao.endsWith('0') ? '1' : '0'}`, mandar) });
  const { gaveta } = await certo('recado mandado', P, 'POST /recado', { corpo: toque(recado.versao, mandar) });
  // O recado que não é de prazo nenhum volta sem gaveta.
  await certo('recado mandado · convenção', P, 'POST /recado', { corpo: toque(recados.convencao.versao, { assunto: 'convencao', texto: recados.convencao.texto, pin }) });
  const comprovante = envio({ dia: hoje, versao: gaveta.versao, pedido: randomUUID() }, pdf, 'Pix da rescisão.pdf');
  const pago = await certo('feito · paguei', P, 'POST /prazos/:id/pagamento', { ...daIgor, corpo: comprovante });
  expect(pago.gaveta.comComprovante).toBe(true);

  // As experiências: lembrar depois, o PIN errado, renovar e o papel; e a outra, que termina.
  const daAna = { vai: id('exper_ana') };
  const { max } = g.exper_ana.acoes.find((a: any) => a.chave === 'adiar').dialogo.dia;
  const adiada = await certo('feito · adiar', P, 'POST /prazos/:id/adiar', { ...daAna, corpo: toque(g.exper_ana.versao, { ate: max }) });
  const renovar = { decisao: 'renovar', pin };
  await recusa('recusa · PIN errado', 'PIN_ERRADO', P, 'POST /prazos/:id/decidir', { ...daAna, corpo: toque(adiada.gaveta.versao, { ...renovar, pin: '000001' }) });
  await certo('feito · renovar', P, 'POST /prazos/:id/decidir', { ...daAna, corpo: toque(adiada.gaveta.versao, renovar) });
  await certo('papel · renovação', P, 'GET /prazos/:id/papel', daAna);
  const doGustavo = { vai: id('exper_gustavo') };
  const fim = g.exper_gustavo.acoes.find((a: any) => a.chave === 'encerrar')?.dialogo.dia;
  await certo('feito · encerrar', P, 'POST /prazos/:id/decidir', { ...doGustavo, corpo: toque(g.exper_gustavo.versao, { decisao: 'encerrar', pin, ...(fim ? { dia: fim.max } : {}) }) });
  await certo('papel · encerramento', P, 'GET /prazos/:id/papel', doGustavo);

  // O afastamento, a licença do pai e o salário abaixo do piso, que sai da lista e volta pelo "Desfazer" do aviso.
  await certo('feito · ja_avisei', P, 'POST /prazos/:id/anotar', { vai: id('afasta_fabio'), corpo: toque(g.afasta_fabio.versao, { acao: 'ja_avisei' }) });
  await certo('feito · nasceu', P, 'POST /prazos/:id/nasceu', { vai: id('pai_otavio'), corpo: toque(g.pai_otavio.versao, { dia: hoje }) });
  const certoDela = await certo('feito · salario_certo', P, 'POST /prazos/:id/anotar', { vai: id('piso_elisa'), corpo: toque(g.piso_elisa.versao, { acao: 'salario_certo' }) });
  await certo('desfeito · salario_certo', P, 'POST /eventos/:id/desfazer', { vai: certoDela.evento.id, corpo: {} });

  // As férias: combinar, a tela velha, o papel, a entrega dele, e desfazer.
  const combinado = { comeca: '2027-01-27', dias: 30 };
  const combinada = await certo('férias · combinadas', P, 'POST /ferias/:pessoa/combinar', { vai: bruno, corpo: toque(f['bruno 2027-01-27'].versao, combinado) });
  await recusa('recusa · férias mudaram', 'FERIAS_MUDARAM', P, 'POST /ferias/:pessoa/combinar', { vai: bruno, corpo: toque(f['bruno 2027-01-27'].versao, combinado) });
  await certo('papel · férias', P, 'GET /prazos/:id/papel', { vai: combinada.linha });
  const desfaz = combinada.gaveta.acoes.find((a: any) => a.chave === 'desfazer_ferias');
  expect(desfaz?.dialogo).toBeTruthy();
  await certo('feito · desfazer_ferias', P, 'POST /prazos/:id/desfazer-ferias', { vai: combinada.linha, corpo: toque(combinada.gaveta.versao) });

  // A licença do pai, pela data que a loja diz.
  const versaoDaLicenca = async (): Promise<string> => (await pedir(P, 'GET /licenca-pai')).corpo.pessoas.find((x: any) => x.id === davi).versao;
  const semLicenca = await versaoDaLicenca();
  const pai = { dia: '2027-02-15' };
  await certo('licença anotada', P, 'POST /licenca-pai/:pessoa', { vai: davi, corpo: toque(semLicenca, pai) });
  await recusa('recusa · licença mudou', 'LICENCA_MUDOU', P, 'POST /licenca-pai/:pessoa', { vai: davi, corpo: toque(semLicenca, pai) });
  await certo('licença tirada', P, 'POST /licenca-pai/:pessoa', { vai: davi, corpo: toque(await versaoDaLicenca(), { dia: null }) });

  // Os dados: a planilha com o que veio marcado, uma pessoa pela gaveta, e a versão velha.
  const { pessoas } = (await pedir(P, 'GET /dados')).corpo;
  const versaoDe = (quem: string) => pessoas.find((x: any) => x.id === quem).versao;
  const doJoao = previa.casaram.find((l: any) => l.pessoa.id === joao);
  await certo('dados · da planilha', P, 'POST /dados', {
    corpo: { origem: 'planilha', pessoas: [{ id: joao, versao: doJoao.versao, admissao: '2025-04-07', contrato: 'clt', salarioCentavos: 182000 }] },
  });
  await certo('dados · completou', P, 'POST /dados', { corpo: { pessoas: [{ id: helena, versao: versaoDe(helena), admissao: '2026-02-05', contrato: 'clt' }] } });
  await recusa('recusa · dados mudaram', 'DADOS_MUDARAM', P, 'POST /dados', { corpo: { pessoas: [{ id: helena, versao: versaoDe(helena), admissao: '2026-02-06' }] } });

  // A proteção: só a data, a conta com ela, e a versão velha.
  const { versao: semProtecao } = conta.carla.protecao;
  const { protecao } = await certo('proteção anotada', P, 'POST /protecao/:pessoa', { vai: carla, corpo: toque(semProtecao, { ate: '2027-06-17' }) });
  await recusa('recusa · proteção mudou', 'PROTECAO_MUDOU', P, 'POST /protecao/:pessoa', { vai: carla, corpo: toque(semProtecao, { ate: '2027-06-18' }) });
  await certo('saída · carla protegida', P, 'GET /antes-de-desligar/:pessoa', { vai: carla, consulta: { dia: '2026-12-30' } });
  await certo('proteção tirada', P, 'POST /protecao/:pessoa', { vai: carla, corpo: toque(protecao.versao, { ate: null }) });

  // Os ajustes.
  const { versao: dosAjustes } = (await pedir(P, 'GET /ajustes')).corpo;
  await certo('ajustes · salvos', P, 'POST /ajustes', { corpo: { versao: dosAjustes, primeiroAvisoDeFerias: 120, lembrarDoReajuste: false } });
  await recusa('recusa · ajustes mudaram', 'AJUSTES_MUDARAM', P, 'POST /ajustes', { corpo: { versao: dosAjustes, feriasJuntas: 2 } });

  // ─── O sindicato ────────────────────────────────────────────────────────────

  /** Uma convenção preenchida à mão, como o formulário manda: cada caixa em texto. */
  const daMao = {
    nome: 'Convenção de Niterói', papelId: null, lojas: [banco.norte.id],
    itens: [
      { chave: 'vig', partes: { inicio: '2026-05-01', fim: '2027-04-30', dataBaseDia: '1', dataBaseMes: '5' }, clausula: '1ª', pagina: '1' },
      { chave: 'multa', partes: { valor: '500,00', por: 'trabalhador' }, clausula: '40ª', pagina: null },
    ],
  };
  const comMulta = (valor: string) => ({ ...daMao, itens: [daMao.itens[0], { ...daMao.itens[1], partes: { valor, por: 'trabalhador' } }] });
  await recusa('recusa · item da convenção', 'ITEM_INVALIDO', P, 'POST /sindicato', { corpo: { ...comMulta('muito'), pedido: randomUUID() } });
  const guardada = await certo('convenção · guardada', P, 'POST /sindicato', { corpo: { ...daMao, pedido: randomUUID() } });
  const nova = { vai: guardada.id };
  const versaoDela = (r: any): string => r.sindicato.convencoes.find((x: any) => x.id === guardada.id).versao;
  const conferida = await certo('convenção · conferida', P, 'POST /sindicato/:id/conferir', { ...nova, corpo: toque(versaoDela(guardada), { conferidos: ['vig', 'multa'] }) });
  await recusa('recusa · convenção mudou', 'SINDICATO_MUDOU', P, 'POST /sindicato/:id/conferir', { ...nova, corpo: toque(versaoDela(guardada), { conferidos: ['vig', 'multa'] }) });
  const confirmada = await certo('convenção · confirmada', P, 'POST /sindicato/:id/confirmada', { ...nova, corpo: toque(versaoDela(conferida)) });
  const mudada = await certo('convenção · mudada', P, 'POST /sindicato/:id', { ...nova, corpo: toque(versaoDela(confirmada), { ...comMulta('550,00'), nome: 'Convenção de Niterói e região' }) });
  await certo('convenção · apagada', P, 'POST /sindicato/:id/apagar', { ...nova, corpo: toque(versaoDela(mudada)) });

  // Sem o piso anotado na Contratação, o da convenção vira uma proposta por função.
  await q(`insert into prazo_pessoa_convencao_loja (unidade_id, tenant_id, convencao_id) values ($1, $2, $3)`, [banco.norte.id, T, c.convencao]);
  await q(`delete from funcao_piso where tenant_id = $1`, [T]);
  await certo('sindicato · piso a anotar', P, 'GET /sindicato');

  // O papel de Vencimentos: um lido pelo leitor de documentos, com o PDF, e outro que ninguém leu ainda.
  const papel = (nome: string) =>
    banco.novo('vencimento_papel', {
      tenant_id: T, unidade_id: banco.centro.id, tipo: 'convencao', categoria: 'contrato_seguro', quem_abre: 'presidente', nome, arquivo_nome: 'convencao.pdf', arquivo_mime: 'application/pdf', arquivo_bytes: pdf.length,
    });
  const lido = await papel('Convenção 2026/2028');
  await papel('Convenção antiga');
  const doPapel = (chave: string, rotulo: string, partes: object, texto: string, clausula: string, pagina: number, trecho: string) =>
    ({ chave, rotulo, partes, texto, pagina, clausula, onde: `Cláusula ${clausula}, página ${pagina}`, trecho, duasVezes: true, origem: 'papel', noArquivo: true });
  await banco.novo('vencimento_ficha', {
    papel_id: lido, tenant_id: T, familia: 'convencao', versao: 1,
    campos: JSON.stringify([
      doPapel('vig', 'Vigência', { inicio: '2026-03-01', fim: '2028-02-29', dataBaseDia: 1, dataBaseMes: 3 }, '01/03/2026 a 29/02/2028', '1ª', 1, 'vigência de 1º de março de 2026 a 29 de fevereiro de 2028'),
      doPapel('piso_garcom', 'Piso do garçom', { funcao: 'garcom', valor: 1907.62, especial: 1733.45 }, 'R$ 1.907,62', '3ª', 2, 'Garçom: R$ 1.907,62'),
      doPapel('gorj', 'Gorjeta', { resumo: 'Rateio por pontos, com acordo assinado' }, 'Rateio por pontos, com acordo assinado', '12ª', 5, 'a gorjeta será rateada por pontos'),
    ]),
  });
  await certo('sindicato · com papéis', P, 'GET /sindicato');
  const doPdf = { nome: 'Convenção 2026/2028', papelId: lido, lojas: [banco.norte.id], itens: [{ chave: 'multa', partes: { valor: '450,00', por: 'trabalhador' }, clausula: '40ª', pagina: null }] };
  await certo('convenção · do papel', P, 'POST /sindicato', { corpo: { ...doPdf, pedido: randomUUID() } });
  expect(Object.keys(recados).length).toBeGreaterThan(5);

  // ─── Outras equipes ─────────────────────────────────────────────────────────

  // A primeira vez: ninguém tem os dados. Gravando dois, a tela vira a lista.
  await banco.limpar();
  const nomes = [['Ana Souza', banco.centro], ['Bruno Nunes', banco.centro], ['Carla Dias', banco.centro], ['Davi Rocha', banco.norte]] as const;
  const quem: string[] = [];
  for (const [nome, loja] of nomes) quem.push(await banco.pessoa(T, nome, loja));
  const P1 = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
  const G1 = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
  await certo('lista · primeira vez', P1, 'GET /');
  const deTodos = await certo('dados · primeira vez', P1, 'GET /dados');
  await certo('lista · primeira vez do gerente', G1, 'GET /');
  const doGerente = await certo('dados · primeira vez do gerente', G1, 'GET /dados');
  await certo('sindicato · vazio', P1, 'GET /sindicato');
  await certo('sindicato · vazio do gerente', G1, 'GET /sindicato');
  const v1 = (n: number) => ({ id: quem[n], versao: deTodos.pessoas.find((x: any) => x.id === quem[n]).versao });
  await certo('dados · pela metade', P1, 'POST /dados', {
    corpo: { pessoas: [{ ...v1(0), admissao: '2026-03-02', contrato: 'clt', salarioCentavos: 190000 }, { ...v1(1), admissao: '2026-06-01', contrato: 'clt' }] },
  });
  await certo('lista · depois da metade', P1, 'GET /');
  // O gerente completa a da loja dele: vai sem salário, e volta sem salário.
  const deleSo = doGerente.pessoas.find((x: any) => x.id === quem[2]);
  await certo('dados · completou o gerente', G1, 'POST /dados', { corpo: { pessoas: [{ id: deleSo.id, versao: deleSo.versao, admissao: '2026-03-02', contrato: 'clt' }] } });
  await certo('lista · depois do gerente', G1, 'GET /');

  // Tudo em dia, com uma pessoa que entrou pela Contratação do Regem.
  await banco.limpar();
  const emDia = await banco.pessoa(T, 'Ana Souza', banco.centro);
  await banco.ditos(T, emDia, { admissao: '2026-03-02', contrato: 'clt', salario: 190000 });
  const contratada = await banco.pessoa(T, 'Bruno Nunes', banco.centro);
  await banco.contratada(T, contratada, { inicio: '2026-06-01' });
  const P2 = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
  await certo('lista · nenhum prazo', P2, 'GET /');
  await certo('dados · completos', P2, 'GET /dados');
  // Mais uma, em experiência até janeiro: nada pede a pessoa agora, e a lista diz qual é o próximo.
  await banco.ditos(T, await banco.pessoa(T, 'Carla Dias', banco.centro), { admissao: '2026-12-07', contrato: 'experiencia', salario: 190000 });
  await certo('lista · nada pedindo', P2, 'GET /');

  // Ninguém na equipe ainda.
  await banco.limpar();
  await certo('lista · ninguém', await banco.usuario(T, 'Paula Presidente', 'presidente', null), 'GET /');

  // Desligada no ambiente.
  process.env.PRAZOS_DAS_PESSOAS = '';
  try {
    await recusa('recusa · desligada', 'PRAZOS_INDISPONIVEIS', P2, 'GET /');
  } finally {
    process.env.PRAZOS_DAS_PESSOAS = '1';
  }
}
