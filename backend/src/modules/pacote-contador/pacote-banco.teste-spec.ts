import { randomBytes, randomInt } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { jpegDe } from '../../common/abrir-pdf.teste-spec';
import { montarConciliacao } from '../conciliacao/conciliacao-pg.teste-spec';
import { PontoOficialConsultaService } from '../ponto-oficial/ponto-oficial-consulta.service';
import { PontoService } from '../ponto/ponto.service';
import { PacoteAjustesService } from './pacote-ajustes.service';
import { PacoteArquivosService, type Baixa } from './pacote-arquivos.service';
import { PacoteAvulsoService } from './pacote-avulso.service';
import { PacoteBaixarService } from './pacote-baixar.service';
import { PacoteComparacaoService } from './pacote-comparacao.service';
import { PacoteCorrecaoService } from './pacote-correcao.service';
import { correioDeMentira } from './pacote-correio.teste-spec';
import { PacoteDiaService } from './pacote-dia.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteFontesService } from './pacote-fontes.service';
import { PacoteLojaService } from './pacote-loja.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacoteMesesService } from './pacote-meses.service';
import { PacotePaginaService, type Aberta, type Anotado } from './pacote-pagina.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { PacotePinService } from './pacote-pin.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { PacoteVoltaService } from './pacote-volta.service';
import { PacoteWhatsappService } from './pacote-whatsapp.service';
import { aplicarOPapelComArquivo } from './papel-com-arquivo.teste-spec';
import type { Cuida } from './pacote.partes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do pacote com Postgres (não roda sozinho: o jest pega só `.spec.ts`). Um dezembro com todas as áreas de onde o pacote lê, em
// cima do cenário da conciliação: as tabelas só da nuvem sobem num schema de cada spec, e os serviços são os de verdade. Tudo inventado.

export const HOJE = '2027-01-04';
export const DEZEMBRO = '2026-12';
/** O que alguém escreveu num lugar em que não devia ter saído. Nenhuma resposta e nenhum arquivo pode levar estas palavras. */
export const SEGREDOS = { afastamento: 'hérnia de disco M51', desligamento: 'brigou com o chefe da cozinha', cancelamento: 'cliente reclamou do cabelo' };

/** Só da nuvem, além das do cenário da conciliação. A 631 e a 643 vão duas vezes: a segunda não muda nada nem falha. A 642 traz o papel avulso, e a 632 é a de que ela precisa. */
const DAS_OUTRAS_AREAS = [
  '389_vagas_e_candidatos.sql', '397_candidato_distancia.sql', '427_candidato_confirmacao.sql', '430_vaga_abertura.sql', '576_colaborador_dados_pessoais.sql',
  '580_pre_entrevista.sql', '581_vaga_clt.sql', '583_admissao.sql', '584_contrato.sql', '585_esocial.sql', '588_ponto_secullum.sql',
  '415_ia_por_empresa.sql', '602_vencimentos.sql', '617_leitor_de_documentos.sql',
  '439_mister_documento.sql', '441_mister_nota.sql', '518_mister_documento_codigo_unico.sql', '612_notas_compra_sefaz.sql',
  '195_campanhas.sql', '215_whatsapp_mensagem.sql', '227_whatsapp_template.sql', '639_pix_transferido_resposta.sql',
  '631_pacote_do_contador.sql', '631_pacote_do_contador.sql', '632_saude_e_seguranca.sql', '642_saude_loja_e_acidente.sql',
  '643_pacote_guias_de_volta.sql', '643_pacote_guias_de_volta.sql',
];
/** Do servidor da loja também, e por isso no banco de todas as specs: a limpeza é daqui, da filha para a mãe. */
const DO_CENARIO = [
  'fiscal_evento', 'nota_fiscal', 'fiscal_inutilizacao', 'fiscal_config', 'comanda_pagamento', 'pedido_externo', 'comanda_item', 'comanda', 'equipamento', 'produto',
  'movimento_estoque', 'estoque_snapshot', 'contagem_item', 'contagem_execucao', 'contagem_lista', 'item_estoque', 'ponto_ajuste', 'ponto_marcacao', 'escala_alocacao',
  'escala_regra', 'etiqueta', 'turno', 'setor', 'dia_especial', 'cardapio_config',
];

/** O que o banco carimba no pacote com o relógio dele, e a tela mostra como dia e hora. */
const CARIMBOS: Readonly<Record<string, readonly string[]>> = {
  pacote_pessoa: ['confirmado_em'], pacote_mes: ['montado_em', 'lido_em', 'mandado_em'], pacote_parte: ['lida_em'], pacote_envio: ['criado_em', 'parado_em', 'pediu_outro_em'], pacote_arquivo: ['feito_em'], pacote_abertura: ['aberta_em'], pacote_recibo: ['recebido_em'],
  pacote_correcao: ['mandada_em'], pacote_mudanca: ['vista_em'], pacote_pergunta: ['criado_em', 'respondida_em'], pacote_pedido: ['criado_em', 'resolvido_em'], pacote_recado: ['criado_em', 'fechado_em'],
  pacote_avulso: ['criado_em', 'aberto_em', 'recebido_em', 'pediu_outro_em', 'parado_em'], pacote_recado_de_fora: ['criado_em', 'fechado_em'],
  pacote_evento: ['criado_em'], pacote_volta: ['criado_em', 'conferida_em'],
};
/** Soma o primeiro argumento às outras colunas, quando elas acabaram de ser carimbadas (ou, no vencimento, sempre). */
const ACERTAR_RELOGIO = `
  create or replace function acertar_relogio() returns trigger language plpgsql as $$
  declare nova jsonb := to_jsonb(new); valor timestamptz;
  begin
    for i in 2 .. tg_nargs - 1 loop
      valor := (nova ->> tg_argv[i])::timestamptz;
      if tg_argv[1] = 'sempre' or abs(extract(epoch from (valor - clock_timestamp()))) < 60 then
        nova := jsonb_set(nova, array[tg_argv[i]], to_jsonb(valor + tg_argv[0]::interval));
      end if;
    end loop;
    return jsonb_populate_record(new, nova);
  end $$`;

/** O que uma pessoa recebe ao baixar, de uma vez ou aos pedaços. */
export async function bytesDe(baixa: Baixa): Promise<Buffer> {
  if ('bytes' in baixa) return baixa.bytes;
  const pedacos: Buffer[] = [];
  for await (const x of baixa.pedacos) pedacos.push(x);
  return Buffer.concat(pedacos);
}

/** Uma hora no relógio da loja. */
export const as = (dia: string, hora = '12:00'): string => `${dia}T${hora}:00-03:00`;
const CNPJ = '12345678000195';
/** Uma chave de acesso com o ano e o mês da emissão no lugar deles: 44 números. */
export const chaveDa = (mes: string, numero: number, serie = 1): string =>
  `35${mes.slice(2, 4)}${mes.slice(5, 7)}${CNPJ}65${String(serie).padStart(3, '0')}${String(numero).padStart(9, '0')}1${String(numero).padStart(8, '0')}0`;

/** A página do escritório como as specs do mês a leem. A do papel avulso responde `papel` no lugar de `pagina`. */
type PaginaDoMes = Omit<PacotePaginaService, 'abrir' | 'recebi'> & {
  abrir: (endereco: string, corpo: unknown) => Promise<Aberta>;
  recebi: (endereco: string, sessao: string | undefined) => Promise<Anotado>;
};

/** `mais`: outras migrations só da nuvem, por cima das do pacote. */
export function montarPacote(nome: string, hoje = as(HOJE, '09:00'), mais: readonly string[] = []) {
  const c = montarConciliacao(nome, { hoje, mais: [...DAS_OUTRAS_AREAS, ...mais] });
  const { q } = c;
  const LIGADO = { NOTAS_SEFAZ: '1', PACOTE_DO_CONTADOR: '1', RESEND_API_KEY: 'chave-de-teste', SEGREDOS_CHAVE: randomBytes(32).toString('base64') };
  const antes = Object.fromEntries(Object.keys(LIGADO).map((k) => [k, process.env[k]]));
  const empresas: string[] = [];
  /** O ponto oficial de mentira: a spec põe aqui o que a Secullum teria respondido. */
  const secullum: { mes: PontoOficialConsultaService['mes'] | null } = { mes: null };
  const consulta = new PontoOficialConsultaService(c.db);
  const oficial = { mes: (...p: Parameters<PontoOficialConsultaService['mes']>) => (secullum.mes ?? consulta.mes.bind(consulta))(...p) } as PontoOficialConsultaService;
  const ponto = new PontoService(c.db, c.auditoria, {} as any, {} as any, {} as any, {} as any);
  const fontes = new PacoteFontesService(c.db, c.relatorios, ponto, oficial);
  const correio = correioDeMentira();
  const pin = new PacotePinService(c.db, c.auditoria);
  const whatsapp = new PacoteWhatsappService(c.db, correio.porQr, correio.oficial);
  const recados = new PacoteRecadosService(c.db, whatsapp);
  const pessoas = new PacotePessoasService(c.db, pin, recados, whatsapp, c.auditoria);
  const ajustes = new PacoteAjustesService(c.db, pessoas, pin, c.auditoria);
  const mes = new PacoteMesService(c.db, fontes, pessoas, recados, pin);
  const comparacao = new PacoteComparacaoService(c.db, mes);
  const envio = new PacoteEnvioService(c.db, mes, comparacao, pessoas, pin, recados, c.auditoria);
  const correcao = new PacoteCorrecaoService(c.db, comparacao, envio, mes, pessoas, pin, recados, c.auditoria);
  const loja = new PacoteLojaService(c.db, mes, c.auditoria);
  /** O lugar das fotos, de mentira: cada empresa só abre a dela. */
  const fotos = { foraDoAr: false };
  const arquivos = new PacoteArquivosService(c.db, {
    lerDaEmpresa: async (tenantId, endereco) => {
      if (fotos.foraDoAr) throw new ServiceUnavailableException('Não deu para ler a imagem agora. Tente de novo.');
      return String(endereco).includes(tenantId) ? { buffer: jpegDe(900, 1600), mime: 'image/jpeg' } : null;
    },
  });
  const baixar = new PacoteBaixarService(c.db, fontes, arquivos);
  const avulso = new PacoteAvulsoService(c.db, recados, whatsapp, c.auditoria);
  const volta = new PacoteVoltaService(c.db);
  const portaDaPagina = new PacotePaginaService(c.db, mes, pessoas, whatsapp, baixar, c.auditoria, avulso, volta);
  const pagina = portaDaPagina as PaginaDoMes;
  const meses = new PacoteMesesService(c.db, mes, envio, recados, arquivos, baixar);
  const dia = new PacoteDiaService(c.db, mes, comparacao, envio, recados, volta);
  let n = 0;

  /** Uma linha, com o id dela de volta. O objeto e a lista vão como JSON. */
  const inserir = async (tabela: string, linha: Record<string, unknown>): Promise<string> => {
    const colunas = Object.keys(linha);
    const [nova] = await q(
      `insert into ${tabela} (${colunas.join(', ')}) values (${colunas.map((_, i) => `$${i + 1}`).join(', ')}) returning id::text as id`,
      Object.values(linha).map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : v)),
    );
    return nova.id;
  };

  const novaEmpresa = async () => {
    const { t, centro, norte, paulo, pessoa: cadastrar, extrato, lancamento, combinado, contador } = await c.novaEmpresa({ extrato: false });
    empresas.push(t);
    /** No cadastro desde antes de dezembro, como a equipe: o pacote só leva quem já estava na loja no fim do mês (ERR-2070). */
    const pessoa: typeof cadastrar = async (...quem) => {
      const nova = await cadastrar(...quem);
      await q('update colaborador set created_at = $2 where id = $1', [nova.colaboradorId, as('2026-02-02')]);
      return nova;
    };
    const por = (tabela: string, linha: Record<string, unknown>) => inserir(tabela, { tenant_id: t, ...linha });
    const setor = await por('setor', { unidade_id: centro, nome: 'Salão' });
    // O WhatsApp da loja ligado pela conexão por QR Code: `peloOficial` e `semWhatsapp` mudam.
    await por('cardapio_config', { token: `pacote-${t}`, provedor: 'evolution', evolution_instancia: `loja-${t}` });
    // O número do WhatsApp é único no banco inteiro, e os arquivos de teste dividem o banco: cada empresa com o seu (ERR-2066).
    const peloOficial = () => q(`update cardapio_config set provedor = 'cloud', evolution_instancia = null, wa_cloud_phone_id = $2 where tenant_id = $1`, [t, String(randomInt(1e14))]);
    const semWhatsapp = () => q(`update cardapio_config set provedor = 'evolution', evolution_instancia = null, wa_cloud_phone_id = null where tenant_id = $1`, [t]);
    /** Uma pessoa do escritório já com o contato conferido, sem passar pelos códigos. */
    const recebe = async (nomeDela: string, cuida: Cuida, em = as('2026-11-24', '10:00')): Promise<{ id: string; email: string; whatsapp: string }> => {
      const [email, numero] = [`${nomeDela.split(' ')[0].toLowerCase()}.${++n}@contabilhorizonte.exemplo`, `55215555${String(100 + n).padStart(4, '0')}`];
      // Uma por segundo: a lista vai na ordem em que cada uma entrou.
      const quando = new Date(Date.parse(em) + n * 1000).toISOString();
      const id = await por('pacote_pessoa', { nome: nomeDela, cuida, email, whatsapp: numero, confirmado_em: quando, criado_em: quando });
      return { id, email, whatsapp: numero };
    };
    let nsr = 0;

    const funcoes = new Map<string, string>();
    const daEquipe = async (nomeDela: string, loja: string, funcao: string, x: Record<string, unknown> = {}): Promise<string> => {
      if (!funcoes.has(funcao)) funcoes.set(funcao, await por('funcao', { nome: funcao, categoria: 'execucao' }));
      return por('colaborador', { nome: nomeDela, unidade_id: loja, funcao_id: funcoes.get(funcao), vinculo: 'clt', status: 'ativo', created_at: as('2026-02-02'), jornada_tipo: '5x2', ...x });
    };
    const etiquetas = new Map<string, string>();
    /** O lugar da pessoa na Escala: cada etiqueta cabe uma vez por turno, e aqui cada pessoa tem a dela. */
    const etiquetaDe = async (pessoa: string, loja: string): Promise<string> => {
      if (!etiquetas.has(pessoa))
        etiquetas.set(pessoa, await por('etiqueta', { unidade_id: loja, setor_id: setor, funcao_id: [...funcoes.values()][0], sigla: 'AT', contador: etiquetas.size + 1 }));
      return etiquetas.get(pessoa)!;
    };
    /** Um turno da pessoa na Escala. */
    const naEscala = async (pessoa: string, loja: string, turno: string, dia: string, x: Record<string, unknown> = {}): Promise<string> =>
      por('escala_alocacao', { unidade_id: loja, data: dia, turno_id: turno, etiqueta_id: await etiquetaDe(pessoa, loja), colaborador_id: pessoa, ...x });
    /** As batidas de um dia: `17:00 entrada, 23:00 saida`. A que passa da meia-noite leva o dia dela. */
    const bateu = async (pessoa: string, loja: string, dia: string, batidas: [hora: string, tipo: string, outroDia?: string][]): Promise<void> => {
      for (const [hora, tipo, outro] of batidas)
        await por('ponto_marcacao', { unidade_id: loja, colaborador_id: pessoa, nsr: ++nsr, tipo, marcado_em: as(outro ?? dia, hora), origem: 'terminal' });
    };

    /** Uma venda do balcão, com os itens dela. `servico`: os 10% do garçom, já dentro do total. */
    const noBalcao = async (loja: string | null, dia: string, hora: string, reais: number, forma: string | null, itens: [produto: string, quantidade: number, preco: number][] = [], x: Record<string, unknown> = {}): Promise<string> => {
      const id = await por('comanda', { unidade_id: loja, status: 'fechada', total: reais, forma, fechada_em: as(dia, hora), aberta_em: as(dia, hora), ...x });
      for (const [produto, quantidade, preco] of itens) await por('comanda_item', { comanda_id: id, produto_id: produto, descricao: 'item', quantidade, preco_unitario: preco });
      return id;
    };
    const nota = (comanda: string | null, numero: number, valor: number, em: string, x: Record<string, unknown> = {}): Promise<string> =>
      por('nota_fiscal', {
        unidade_id: centro, comanda_id: comanda, serie: 1, numero, valor_total: valor, ambiente: '1', status: 'autorizada', created_at: em, emitida_em: em,
        chave: chaveDa(em.slice(0, 7), numero), xml: `<nfeProc><NFe><infNFe Id="NFe${chaveDa(em.slice(0, 7), numero)}"/></NFe></nfeProc>`, ...x,
      });
    return { t, centro, norte, paulo, pessoa, extrato, lancamento, combinado, contador, por, daEquipe, naEscala, etiquetaDe, bateu, noBalcao, nota, peloOficial, semWhatsapp, recebe };
  };
  type Casa = Awaited<ReturnType<typeof novaEmpresa>>;

  /** Dezembro inteiro, com um pouco de cada coisa: o que bate, o que falta e o que não pode sair. O CNPJ é de uma empresa só na busca da SEFAZ. */
  const semearDezembro = async (casa: Casa, cnpj = CNPJ) => {
    const { t, centro, norte, por, daEquipe, naEscala, bateu, noBalcao, nota } = casa;

    // ── As vendas ──
    const produto = (nomeDele: string, preco: number, ncm: string | null, x: Record<string, unknown> = {}) => por('produto', { nome: nomeDele, preco_venda: preco, ncm, cfop: '5102', csosn: '102', ...x });
    const burger = await produto('Burger da casa', 40, '21069090', { cfop: '5101' });
    const refri = await produto('Refrigerante lata', 8, '22021000', { cfop: '5405', csosn: '500' });
    const cerveja = await produto('Cerveja long neck', 12, '22030000', { cfop: '5405', csosn: '500' });
    const taco = await produto('Taco Barbecue', 30, null);
    await por('fiscal_config', { unidade_id: centro, ativo: true, ambiente: '1', uf: 'SP', crt: 1, cnpj });
    await por('fiscal_config', { unidade_id: norte, ativo: false, ambiente: '1', uf: 'SP', crt: 1 });

    const v1 = await noBalcao(centro, '2026-12-10', '12:00', 48, 'dinheiro', [[burger, 1, 40], [refri, 1, 8]]);
    const v2 = await noBalcao(centro, '2026-12-11', '12:00', 30, 'multiplo', [[taco, 1, 30]]);
    await por('comanda_pagamento', { comanda_id: v2, forma: 'dinheiro', valor: 10 });
    await por('comanda_pagamento', { comanda_id: v2, forma: 'pix', valor: 20 });
    const v3 = await noBalcao(centro, '2026-12-12', '20:00', 110, 'credito', [[burger, 2, 40], [refri, 2.5, 8]], { taxa_servico_pct: 10 });
    const v4 = await noBalcao(centro, '2026-12-13', '20:10', 55, 'online', [[burger, 1.5, 40]]);
    await por('pedido_externo', {
      unidade_id: centro, canal: 'ifood', external_id: `ifood-${t}`, status: 'concluido', total: 59, valor_bruto: 60, comanda_id: v4, criado_em: as('2026-12-13', '20:00'),
      descontos: [{ valor: 5, quemBanca: 'loja', alvo: 'CART' }, { valor: 3, quemBanca: 'marketplace', alvo: 'CART' }], taxa_entrega: 7, taxa_entrega_dono: 'marketplace',
    });
    const v5 = await noBalcao(centro, '2026-12-14', '19:40', 51, 'pix', [[burger, 1, 40]]);
    await por('pedido_externo', { unidade_id: centro, canal: 'cardapio', external_id: `cardapio-${t}`, status: 'concluido', total: 51, valor_bruto: 45, comanda_id: v5, criado_em: as('2026-12-14', '19:30'), taxa_entrega: 6, taxa_entrega_dono: 'loja' });
    // Na última hora do ano, no relógio da loja: é de dezembro. A da primeira hora de janeiro e a de novembro não são.
    const v6 = await noBalcao(centro, '2026-12-31', '23:30', 20, 'debito', [[refri, 2.5, 8]]);
    await noBalcao(centro, '2027-01-01', '00:10', 900, 'pix');
    await noBalcao(centro, '2026-11-30', '23:50', 900, 'pix');
    await por('comanda', { unidade_id: centro, status: 'cancelada', total: 25, aberta_em: as('2026-12-15'), cancelada_em: as('2026-12-15', '13:00'), motivo_cancelamento: SEGREDOS.cancelamento });
    const aberta = await por('comanda', { unidade_id: centro, status: 'aberta', aberta_em: as('2026-12-16', '21:00') });
    await por('comanda_item', { comanda_id: aberta, produto_id: refri, descricao: 'item', quantidade: 1, preco_unitario: 8 });
    await noBalcao(norte, '2026-12-10', '13:00', 12, 'dinheiro', [[cerveja, 1, 12]]);
    // Aceito pela loja, e ainda sem a venda no caixa: conta em Relatórios.
    await por('pedido_externo', { unidade_id: norte, canal: '99food', external_id: `99-${t}`, status: 'preparo', total: 33, valor_bruto: 33, criado_em: as('2026-12-20', '20:00') });
    await noBalcao(null, '2026-12-17', '12:00', 15, 'dinheiro');

    // ── As notas ──
    await nota(v1, 101, 48, as('2026-12-10', '12:01'));
    await nota(v3, 102, 100, as('2026-12-12', '20:01'), { status: 'rejeitada', cstat: '217', motivo: 'NF-e não consta na base', xml: null });
    await nota(v4, 103, 55, as('2026-12-13', '20:11'));
    const n5 = await nota(v5, 104, 51, as('2026-12-14', '19:41'), { status: 'cancelada', cancelada_em: as('2026-12-14', '19:50') });
    await por('fiscal_evento', { unidade_id: centro, nota_id: n5, chave: chaveDa(DEZEMBRO, 104), tp_evento: '110111', status: 'registrado', xml: '<procEventoNFe versao="1.00"/>', registrado_em: as('2026-12-14', '19:50') });
    await nota(v6, 105, 20, as('2026-12-31', '23:31'));
    await por('fiscal_inutilizacao', { unidade_id: centro, ano: 26, serie: 1, numero_inicial: 106, numero_final: 107, justificativa: 'Numeração pulada pelo caixa', status: 'homologada', ambiente: '1', xml: '<procInutNFe/>', homologada_em: as('2026-12-20') });
    // De teste, simulada e de janeiro: nenhuma é nota de dezembro.
    await nota(null, 900, 1, as('2026-12-10'), { ambiente: '2' });
    await nota(null, 901, 1, as('2026-12-10'), { simulada: true });
    await nota(null, 108, 900, as('2027-01-01', '00:11'));

    // ── As compras ──
    await por('nota_compra_fila', { unidade_id: centro, cnpj, ligada: true, ultima_busca_em: as('2027-01-04', '06:00'), ultimo_desfecho: 'em_dia' });
    const compra = (loja: string, numero: number, valor: number, x: Record<string, unknown> = {}) =>
      por('nota_compra', {
        unidade_id: loja, chave: chaveDa(DEZEMBRO, numero, 55), cnpj_destinatario: cnpj, valor, emitida_em: as('2026-12-09'), emitente_nome: 'Atacado Modelo', emitente_documento: '11222333000181',
        forma: 'completa', conferencia: 'ok', xml_completo: `<nfeProc numero="${numero}"/>`, ...x,
      });
    await compra(centro, 501, 310.4);
    await compra(centro, 502, 90.1, { forma: 'resumo', conferencia: null, xml_completo: null, emitida_em: as('2026-12-20') });
    await compra(centro, 503, 77, { cancelada_em: as('2026-12-11') });
    await compra(centro, 504, 5000, { emitida_em: as('2027-01-02') });
    await por('mister_documento', {
      unidade_id: norte, colaborador_id: casa.paulo.colaboradorId, tipo: 'nota', situacao: 'lancado', valor_centavos: 12_345, criado_em: as('2026-12-18'),
      dados: { nota: { especie: 'cupom', emitenteNome: 'Atacarejo Sol', emitenteCnpj: '11222333000181', dataEmissao: '2026-12-17', valorTotalCentavos: 12_345, fotoRef: `privado/${t}/mister/cupom.jpg`, loja: { id: norte } } },
    });

    // ── O estoque ──
    const item = (nomeDele: string, unidade: string) => por('item_estoque', { nome: nomeDele, unidade_medida: unidade, unidade_id: centro });
    const [farinha, queijo, molho] = [await item('Farinha de trigo', 'kg'), await item('Queijo prato', 'kg'), await item('Molho da casa', 'un')];
    const mexeu = (i: string, tipo: string, quantidade: number, dia: string, hora: string, x: Record<string, unknown> = {}) =>
      por('movimento_estoque', { unidade_id: centro, item_id: i, tipo, quantidade, data: dia, created_at: as(dia, hora), custo_unitario: 5, ...x });
    await mexeu(farinha, 'entrada', 20, '2026-12-05', '10:00');
    await mexeu(farinha, 'saida', 10, '2026-12-28', '20:00');
    await mexeu(farinha, 'saida', 2, '2027-01-01', '20:00');
    await mexeu(queijo, 'entrada', 2, '2026-12-05', '10:00', { custo_unitario: 30 });
    await mexeu(queijo, 'entrada', 1, '2027-01-01', '10:00', { custo_unitario: 30 });
    await mexeu(molho, 'entrada', 6, '2026-12-05', '10:00');
    for (const [i, saldo, custo] of [[farinha, 10, 5], [queijo, 2, 30], [molho, 6, 5]] as const)
      await q(`insert into estoque_snapshot (tenant_id, unidade_id, item_id, data, saldo, custo_medio) values ($1, $2, $3, '2026-12-31', $4, $5)`, [t, centro, i, saldo, custo]);
    const lista = await por('contagem_lista', { nome: 'Contagem do ano', unidade_id: centro });
    const contagem = await por('contagem_execucao', { lista_id: lista, data: '2027-01-02', status: 'concluida', concluida_em: as('2027-01-02', '10:30') });
    await por('contagem_item', { execucao_id: contagem, item_id: farinha, saldo_sistema: 8, contado: 8, contado_em: as('2027-01-02', '10:00') });
    await por('contagem_item', { execucao_id: contagem, item_id: queijo, saldo_sistema: 3, contado: 3, contado_em: as('2027-01-02', '10:05') });

    // ── O banco e o que ficou para receber ──
    await casa.extrato(centro, '4821', '2026-12-01', '2026-12-31');
    await casa.extrato(norte, '7730', '2026-12-01', '2026-12-28');
    await casa.lancamento(centro, '2026-12-10', 7_100, 'PIX RECEBIDO');
    await casa.lancamento(centro, '2026-12-11', -31_040, 'PAGTO FORNECEDOR');
    await casa.lancamento(centro, '2026-12-12', 50_000, 'TED RECEBIDA', { situacao: 'nao_e_da_loja' });
    await casa.lancamento(norte, '2026-12-15', 1_200, 'DEP DINHEIRO');
    await casa.combinado(centro, 'credito', 249, 30);
    await casa.combinado(centro, 'debito', 120, 1);

    // ── A equipe, a escala e o ponto ──
    const [noite, dia] = [await por('turno', { unidade_id: centro, nome: 'Noite', hora_inicio: '17:00', hora_fim: '23:00' }), await por('turno', { unidade_id: norte, nome: 'Dia', hora_inicio: '10:00', hora_fim: '16:00' })];
    const helena = await daEquipe('Helena Castro', centro, 'Atendente', { matricula: '17' });
    const igor = await daEquipe('Igor Martins', norte, 'Cozinheiro', { jornada_tipo: '12x36' });
    const paula = await daEquipe('Paula Ferraz', centro, 'Atendente', { jornada_tipo: 'livre' });
    const ana = await daEquipe('Ana Souza', centro, 'Atendente', { created_at: as('2026-12-03') });
    const fabio = await daEquipe('Fábio Lima', centro, 'Cozinheiro', {
      status: 'desligado', desligamento_tipo: 'pedido_demissao', desligamento_data: '2026-12-19', aviso_inicio: '2026-11-19', desligamento_motivo: SEGREDOS.desligamento,
    });
    const carla = await daEquipe('Carla Dias', norte, 'Cozinheiro');
    for (const [pessoa, cpf] of [[helena, '52998224725'], [ana, '11144477735']]) await q('insert into colaborador_dados_pessoais (tenant_id, colaborador_id, cpf) values ($1, $2, $3)', [t, pessoa, cpf]);
    const bruno = await daEquipe('Bruno Nunes', norte, 'Atendente', { vinculo: 'intermitente' });

    for (const d of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) await naEscala(helena, centro, noite, d);
    await bateu(helena, centro, '2026-12-01', [['17:00', 'entrada'], ['23:00', 'saida']]);
    await bateu(helena, centro, '2026-12-02', [['17:20', 'entrada'], ['00:20', 'saida', '2026-12-03']]);
    await bateu(helena, centro, '2026-12-03', [['17:00', 'entrada']]);
    for (const d of ['2026-12-05', '2026-12-06']) await naEscala(igor, norte, dia, d);
    await bateu(igor, norte, '2026-12-05', [['10:00', 'entrada'], ['16:00', 'saida']]);
    await bateu(igor, norte, '2026-12-06', [['10:00', 'entrada']]);
    for (const d of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']) {
      await naEscala(carla, norte, dia, d);
      await por('ponto_ajuste', { colaborador_id: carla, data: d, tipo: 'atestado', justificativa: SEGREDOS.afastamento, atestado_ref: `privado/${t}/atestado.jpg` });
    }
    await bateu(carla, norte, '2026-12-05', [['10:00', 'entrada'], ['16:00', 'saida']]);
    // Sem turno na Escala: não há com o que comparar a hora da entrada.
    await bateu(paula, centro, '2026-12-08', [['12:00', 'entrada'], ['18:00', 'saida']]);
    await bateu(paula, centro, '2026-12-09', [['12:00', 'entrada'], ['14:00', 'intervalo_inicio'], ['18:00', 'saida']]);
    await por('ponto_afastamento', { unidade_id: norte, colaborador_id: carla, primeiro_dia: '2026-12-14', dias: 4, dias_abonados: 4 });
    await por('dia_especial', { colaborador_id: bruno, data: '2026-12-28', data_fim: '2027-01-10', nome: 'Férias do Bruno', tipo: 'ferias' });

    const admissao = await por('admissao', { unidade_id: centro, colaborador_id: ana, vinculo: 'clt_5x2', funcao_nome: 'Atendente', salario_mes_centavos: 210_000, situacao: 'pronta', pronta_em: as('2026-12-05'), data_inicio: '2026-12-07' });
    // A regra da Escala diz a jornada; a de um dia só é um encaixe.
    const regra = async (pessoa: string, loja: string, turno: string, tipo: string, folgas: number[], de: string, ate: string) =>
      por('escala_regra', { unidade_id: loja, colaborador_id: pessoa, etiqueta_id: await casa.etiquetaDe(pessoa, loja), turno_id: turno, jornada_tipo: tipo, folgas_semana: folgas, data_inicio: de, data_fim: ate });
    await regra(helena, centro, noite, '5x2', [1, 2], '2026-12-01', '2027-03-31');
    await regra(helena, centro, noite, '5x2', [], '2026-12-31', '2026-12-31');

    return { burger, refri, cerveja, taco, farinha, queijo, molho, helena, igor, paula, ana, fabio, carla, bruno, admissao, v: [v1, v2, v3, v4, v5, v6] };
  };

  /**
   * O relógio do JavaScript fica parado em `hoje`, e o do banco é o de verdade. O que o banco carimba passa ao dia do teste, na mesma ordem; e o vencimento de
   * um link, que sai do dia do teste, passa ao relógio do banco, que é quem diz se ele ainda vale. Sem isto, a spec dependeria do dia em que roda.
   */
  const acertarRelogios = async (): Promise<void> => {
    const [{ salto, volta }] = await q('select ($1::timestamptz - clock_timestamp())::text as salto, (clock_timestamp() - $1::timestamptz)::text as volta', [new Date().toISOString()]);
    await q(ACERTAR_RELOGIO);
    for (const [tabela, colunas] of Object.entries(CARIMBOS))
      await q(`create or replace trigger carimbo_no_dia_do_teste before insert or update on ${tabela} for each row execute function acertar_relogio('${salto}', 'agora', ${colunas.map((x) => `'${x}'`).join(', ')})`);
    for (const tabela of ['pacote_envio', 'pacote_avulso'])
      await q(`create or replace trigger vence_no_relogio_do_banco before insert on ${tabela} for each row execute function acertar_relogio('${volta}', 'sempre', 'vence_em')`);
  };

  /** Passa a outro dia: o relógio do JavaScript, o que o banco carimba daqui em diante e, esse tanto mais perto, o que vence pelo relógio dele. */
  const irPara = async (dia: string, hora = '09:00'): Promise<void> => {
    const chega = new Date(as(dia, hora));
    const passou = `${(chega.getTime() - Date.now()) / 1000} seconds`;
    jest.setSystemTime(chega);
    await acertarRelogios();
    for (const [tabela, colunas] of [['pacote_envio', ['vence_em']], ['pacote_avulso', ['vence_em']], ['pacote_mes', ['proxima_em']], ['pacote_recado', ['proxima_em', 'pego_em']], ['pacote_recado_de_fora', ['proxima_em', 'pego_em']]] as const)
      await q(`update ${tabela} set ${colunas.map((x) => `${x} = ${x} - $1::interval`).join(', ')}`, [passou]);
  };

  const subir = async (): Promise<void> => {
    Object.assign(process.env, LIGADO);
    correio.ligar();
    await c.subir();
    await aplicarOPapelComArquivo(c.pool);
    await acertarRelogios();
  };
  const descer = async (): Promise<void> => {
    correio.desligar();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (empresas.length) for (const tabela of DO_CENARIO) await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await c.descer();
  };
  const { SCHEMA, pool, db, auditados, auditoria, relatorios, cruzar, auditou } = c;
  return {
    SCHEMA, pool, db, q, auditados, auditoria, relatorios, cruzar, auditou, fontes, secullum, inserir, novaEmpresa, semearDezembro, subir, descer, irPara,
    correio, pin, whatsapp, recados, pessoas, ajustes, mes, comparacao, envio, correcao, loja, fotos, arquivos, baixar, pagina, portaDaPagina, volta, avulso, meses, dia,
  };
}
export type CasaDoPacote = Awaited<ReturnType<ReturnType<typeof montarPacote>['novaEmpresa']>>;
export type Dezembro = Awaited<ReturnType<ReturnType<typeof montarPacote>['semearDezembro']>>;
