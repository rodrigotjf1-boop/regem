import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../common/data';
import { transacaoComDepois } from '../../common/transacao-com-depois';
import { zip } from '../../common/zip';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import type { Secao } from '../dados-da-loja/copia-blocos';
import { gerarFolha } from '../dados-da-loja/copia-pdf';
import { confirmouEscrevendo, fraseQueConfirma } from '../dados-da-loja/dados.regras';
import { extensaoDe, nomeLimpo } from '../fiscalizacao/pasta.leitura.comum';
import { textoEmPapel } from '../fiscalizacao/pasta.saida';
import { quemFaz } from '../governo/governo.comum';
import { MidiaService } from '../midia/midia.service';
import { lerPapeisDoCaso, PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { type ArquivoDoPapel, fecharArquivo, resumoDosBytes } from '../pacote-contador/pacote.arquivo-do-papel';
import { ONDE_FICA_O_ADVOGADO } from '../pacote-contador/pacote.avulso';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { sha256 } from '../vencimentos/arquivo-do-papel';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { autorDe, ContratosGravacaoService } from './contratos-gravacao.service';
import { ContratosPinService } from './contratos-pin.service';
import { lerReajustes, lojasDaPessoa, type LojaDoContrato } from './contratos.banco';
import { anotar, conflito, type Executor, exigirLigada, exigirPresidente, naoAchei, pegarAVez, recusar, TEXTOS, UUID } from './contratos.comum';
import { ContratosDaLojaService } from './contratos.service';
import { diaBr, mesNaFrase } from './contratos.textos';
import type { Contrato } from './data-que-vale';
import { ArquivoDaPastaDto, MandarPastaDto } from './dto/contratos-da-loja.dto';
import { gravarPasta, lerBoletosComFoto, lerContasPagas, lerPapeisDaPasta, lerPastas, pastaDoContrato, pastaDoToque } from './pasta.banco';
import { comoForam, type PastaQueFoi } from './pasta.como-foi';
import {
  folhaDaConta, folhaDoBoleto, folhaDosPagamentos, itensDaPasta, type ItemDaPasta, type MaterialDaPasta, MESES_DE_PAGAMENTO, nomeDaFolhaDoBoleto, osDoContrato, PAPEL_QUE_VAI, type PecaDaPasta,
  resolverAte, textoDaPasta, TIPOS_COM_PASTA, trechosDaPasta, type TrechoDaPasta,
} from './pasta.itens';

const DA_PASTA = {
  mudou: 'Alguma coisa desta pasta mudou enquanto você olhava. Veja como ela ficou e mande de novo.',
  quemRecebe: 'O contato do advogado mudou enquanto você olhava. Confira e mande de novo.',
  escreva: (frase: string) => `Para mandar, escreva: ${frase}`,
  grande: 'Esta pasta passa do tamanho que o link leva. Tire os comprovantes, ou baixe e entregue de outro jeito.',
  naoAbriu: (oQue: string) => `Não consegui abrir ${oQue} agora. Tente de novo, ou desmarque.`,
  semPasta: 'Não achei esta pasta. Atualize a tela.',
  linkParado: 'O link desta pasta já não abre. Mande de novo.',
  lembrei: 'Lembrado. Um lembrete por dia, no máximo.',
  parei: 'O link não abre mais. Quem já baixou a pasta continua com ela.',
} as const;
/** Desligado o envio pelo pacote do contador, a pasta se baixa, e quem a entrega é a pessoa. */
const SEM_O_ENVIO = 'O envio pelo Regem ainda não está ligado nesta conta. Baixe a pasta e entregue ao advogado.';
const MAXIMO_DA_FOTO = 8 * 1024 * 1024;
/** Em claro. Cifrada ela cresce um terço, e a tabela aceita até 40 MB. */
const MAXIMO_DA_PASTA = 28 * 1024 * 1024;

export interface PastaNaTela {
  contratoId: string;
  nome: string;
  itens: ItemDaPasta[];
  /** O que vai escrito: a tela junta os pedaços das linhas marcadas, na ordem. */
  escrito: TrechoDaPasta[];
  /** O advogado que recebe. Nulo: não dá para mandar, e `naoManda` diz por quê. */
  para: { id: string; nome: string } | null;
  naoManda: { code: string; frase: string; onde: { texto: string; rota: string } | null } | null;
  /** O que a pessoa viu: mudou qualquer coisa antes de mandar, ela vê de novo. */
  visto: string;
  pastas: PastaQueFoi[];
}
export interface PastaMandada { feito: string; pendente: boolean; repetido: boolean; pasta: PastaQueFoi | null }

type ArquivoAberto = { nome: string; bytes: Buffer };

/**
 * A PASTA DO ADVOGADO (CX4): os papéis do contrato, os pagamentos e as perguntas, num arquivo só. A pessoa marca o que vai, lê o que vai escrito e
 * manda com "enviar", a quantidade de papéis e o PIN de aprovação; o caminho é o do pacote do contador (`PacoteAvulsoService`: link com código, cópia
 * do que saiu, quem abriu). Sem o envio ligado, ela baixa.
 *
 * Só o presidente. O que entra é lista fechada (`pasta.itens.ts`): exame, atestado e papel de sócio não passam por aqui. O arquivo é montado e cifrado
 * FORA da transação, e o e-mail sai depois do commit (V136, V167). O toque que a rede repetiu é respondido antes de se montar qualquer coisa (V149).
 */
@Injectable()
export class ContratosPastaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contratos: ContratosDaLojaService,
    private readonly gravacao: ContratosGravacaoService,
    private readonly vencimentos: VencimentosService,
    private readonly midia: MidiaService,
    private readonly avulso: PacoteAvulsoService,
    private readonly pin: ContratosPinService,
  ) {}

  async abrir(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<PastaNaTela> {
    exigirLigada();
    exigirPresidente(u);
    const { c, lojas } = await this.achar(u, unidade, id, agora);
    const m = await this.material(u, lojas, c);
    const para = await this.avulso.paraQuem(u.tenantId, 'contrato', 'advogado');
    return {
      contratoId: c.id, nome: c.nome, itens: itensDaPasta(m), escrito: trechosDaPasta(m), para: para.impede ? null : (para.pessoas[0] ?? null), naoManda: naoMandaPorque(para.impede),
      visto: marcaDoQueViu(m), pastas: await comoForam(this.db, u.tenantId, await lerPastas(this.db, u.tenantId, c.id), fusoDe(c, lojas), c.hoje),
    };
  }

  /** A pasta para baixar. Nada sai para ninguém. */
  async baixar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<{ bytes: Buffer; nome: string; mime: string }> {
    exigirLigada();
    exigirPresidente(u);
    const { itens } = lerPelaPorta(ArquivoDaPastaDto, corpo);
    const { c, lojas } = await this.achar(u, unidade, id, agora);
    const m = await this.material(u, lojas, c);
    this.exigirQueVao(m, itens);
    const pecas = await this.montar(u, m, itens);
    const autor = autorDe(u);
    await transacaoComDepois(this.db, async (tx, depois) => {
      await pegarAVez(tx, u.tenantId, c.id);
      const agoraNele = await this.contratos.achar(tx, u, lojas, c.id);
      await this.gravacao.garantirLinha(tx, autor, agoraNele);
      await anotar(tx, autor, c.id, 'baixou_pasta', { papeis: itens.length });
      depois(() => this.gravacao.auditar(autor, c, 'baixou_pasta', { papeis: itens.length }));
    });
    return { bytes: zip(pecas.map((p) => ({ nome: p.nome, conteudo: p.bytes }))), nome: nomeDaPasta(c), mime: 'application/zip' };
  }

  async mandar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<PastaMandada> {
    exigirLigada();
    exigirPresidente(u);
    const d = lerPelaPorta(MandarPastaDto, corpo);
    const chave = d.chave.toLowerCase();
    const { c, lojas } = await this.achar(u, unidade, id, agora, true);
    const ja = await pastaDoToque(this.db, u.tenantId, chave, c.id, d.itens);
    if (ja) return this.comoFicou(u, c, lojas, ja.id, true);
    if (c.encerradoEm) throw conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');

    // Tudo o que impede vem antes do PIN: a tentativa só se gasta com o resto certo.
    const m = await this.material(u, lojas, c);
    this.exigirQueVao(m, d.itens);
    const frase = fraseQueConfirma('enviar', d.itens.length);
    if (!confirmouEscrevendo('enviar', d.itens.length, d.escrito)) recusar(DA_PASTA.escreva(frase), 'FALTA_A_FRASE');
    const para = await this.avulso.paraQuem(u.tenantId, 'contrato', 'advogado');
    const impede = naoMandaPorque(para.impede);
    if (impede) throw conflito(impede.frase, impede.code);
    const [advogado] = para.pessoas;
    if (advogado?.id !== d.para) throw conflito(DA_PASTA.quemRecebe, 'QUEM_RECEBE_MUDOU', { para: advogado ?? null });
    if (marcaDoQueViu(m) !== d.visto) throw conflito(DA_PASTA.mudou, 'PASTA_MUDOU');
    const arquivo = fechar(c, await this.montar(u, m, d.itens));
    await this.pin.conferir(u, 'pasta', d.pin);

    const autor = autorDe(u);
    const saiu = await transacaoComDepois(this.db, async (tx, depois) => {
      await pegarAVez(tx, u.tenantId, c.id);
      const foi = await pastaDoToque(tx, u.tenantId, chave, c.id, d.itens);
      if (foi) return { pasta: foi.id, recados: [] as string[], repetido: true };
      const agoraNele = await this.contratos.achar(tx, u, lojas, c.id);
      if (agoraNele.encerradoEm) throw conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');
      if (agoraNele.versao !== c.versao) throw conflito(DA_PASTA.mudou, 'PASTA_MUDOU');
      await this.gravacao.garantirLinha(tx, autor, agoraNele);
      const pasta = randomUUID();
      const { recados } = await this.avulso.mandar(tx, u.tenantId, quemFaz(u), {
        que: 'contrato', deId: pasta, titulo: `Pasta do contrato: ${c.nome}`, texto: textoDaPasta(trechosDaPasta(m), d.itens), ate: resolverAte(c), pessoas: [advogado.id], chave, para: 'advogado', arquivo,
      });
      await gravarPasta(tx, autor, { id: pasta, contratoId: c.id, itens: d.itens, nomes: advogado.nome, chave });
      await anotar(tx, autor, c.id, 'mandou_pasta', { papeis: d.itens.length });
      depois(() => this.gravacao.auditar(autor, c, 'mandou_pasta', { papeis: d.itens.length, itens: d.itens, arquivo: arquivo.sha256 }));
      return { pasta, recados, repetido: false };
    });
    // Rede nenhuma antes do commit: o que não sair agora a rotina do pacote leva.
    if (saiu.recados.length) await this.avulso.levar(saiu.recados);
    return this.comoFicou(u, c, lojas, saiu.pasta, saiu.repetido);
  }

  /** Lembra o advogado da pasta que já foi. Um por dia, mesmo com dois toques. */
  lembrar(u: AuthUser, unidade: string | null, id: string, pastaId: string, agora = new Date()): Promise<{ feito: string }> {
    return this.noLink(u, unidade, id, pastaId, agora, 'lembrou_pasta', DA_PASTA.lembrei, (tx) => this.avulso.lembrar(tx, u.tenantId, 'contrato', pastaId, dataNoFuso(agora)));
  }
  /** Foi a pasta errada, ou para a pessoa errada: o link para de abrir. */
  parar(u: AuthUser, unidade: string | null, id: string, pastaId: string, agora = new Date()): Promise<{ feito: string }> {
    return this.noLink(u, unidade, id, pastaId, agora, 'parou_pasta', DA_PASTA.parei, (tx) => this.avulso.cancelar(tx, u.tenantId, 'contrato', pastaId));
  }
  private async noLink(
    u: AuthUser, unidade: string | null, id: string, pastaId: string, agora: Date, acao: 'lembrou_pasta' | 'parou_pasta', feito: string, fn: (tx: Executor) => Promise<string[]>,
  ): Promise<{ feito: string }> {
    exigirLigada();
    exigirPresidente(u);
    const { c } = await this.achar(u, unidade, id, agora, true);
    if (!UUID.test(pastaId)) throw naoAchei(DA_PASTA.semPasta, 'PASTA_NAO_ENCONTRADA');
    const autor = autorDe(u);
    const recados = await transacaoComDepois(this.db, async (tx, depois) => {
      await pegarAVez(tx, u.tenantId, c.id);
      const p = await pastaDoContrato(tx, u.tenantId, c.id, pastaId);
      if (!p) throw naoAchei(DA_PASTA.semPasta, 'PASTA_NAO_ENCONTRADA');
      const [link] = (await lerPapeisDoCaso(tx, u.tenantId, 'contrato', [p.id])).get(p.id) ?? [];
      if (!link?.vale) {
        // Parar o que já parou não é erro: a pessoa tocou duas vezes.
        if (acao === 'parou_pasta') return [];
        throw conflito(DA_PASTA.linkParado, 'LINK_PARADO');
      }
      const r = await fn(tx);
      depois(() => this.gravacao.auditar(autor, c, acao, {}));
      return r;
    });
    if (recados.length) await this.avulso.levar(recados);
    return { feito };
  }

  // ───────────────────────────────────────────── as peças ───────────────────────────────

  private async achar(u: AuthUser, unidade: string | null, id: string, agora: Date, tambemEncerrado = false): Promise<{ c: Contrato; lojas: LojaDoContrato[] }> {
    const lojas = await lojasDaPessoa(this.db, u, unidade, agora);
    const c = await this.contratos.achar(this.db, u, lojas, id);
    if (!TIPOS_COM_PASTA.has(c.tipo)) throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
    if (c.encerradoEm && !tambemEncerrado) throw conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');
    return { c, lojas };
  }

  private async material(u: AuthUser, lojas: readonly LojaDoContrato[], c: Contrato): Promise<MaterialDaPasta> {
    const { tenantId } = u;
    const papeis = c.papel ? await lerPapeisDaPasta(this.db, tenantId, PAPEL_QUE_VAI[c.tipo]!, [c.papel.id, ...c.papel.conjunto.map((p) => p.id).filter((x) => x !== c.papel!.id)]) : [];
    const vazio = { c, papeis, pagamentos: [], reajuste: null, fotoDoBoleto: null, seguro: null };
    if (c.tipo === 'proposta') return vazio;
    const todos = await this.contratos.todosDaEmpresa(u);
    const pagas = await lerContasPagas(this.db, tenantId, c.lojaId, somarMeses(c.hoje, -MESES_DE_PAGAMENTO), c.hoje);
    const pagamentos = osDoContrato(c, todos, pagas).map(({ id, dia, centavos, nome, prova, foto }) => ({ id, dia, centavos, nome, prova, foto }));
    if (c.tipo === 'seguro') return { ...vazio, pagamentos, seguro: await this.contratos.seguroContraOQueTem(this.db, tenantId, c, lojas) };
    const reajuste = (await lerReajustes(this.db, tenantId, [c.id])).get(c.id) ?? null;
    const boletos = reajuste ? osDoContrato(c, todos, await lerBoletosComFoto(this.db, tenantId, reajuste.mes, somarDias(somarMeses(reajuste.mes, 1), -1))) : [];
    // Duas contas do mês com foto: a do valor que a pessoa conferiu.
    const [boleto] = boletos.sort((a, b) => Math.abs(a.centavos - reajuste!.veioCentavos) - Math.abs(b.centavos - reajuste!.veioCentavos));
    return { ...vazio, pagamentos, reajuste, fotoDoBoleto: boleto?.foto ?? null };
  }

  /** Toda linha marcada está na pasta e pode ir. */
  private exigirQueVao(m: MaterialDaPasta, itens: readonly PecaDaPasta[]): void {
    const de = new Map(itensDaPasta(m).map((i) => [i.chave, i]));
    for (const chave of itens) {
      const i = de.get(chave);
      if (!i) throw conflito(DA_PASTA.mudou, 'PASTA_MUDOU');
      if (i.porque) throw conflito(`${i.nome}: ${i.porque.charAt(0).toLowerCase()}${i.porque.slice(1)}`, 'NAO_DA_PARA_MANDAR', { item: chave });
    }
  }

  /** As peças da pasta, na ordem da tela. O que a linha promete e não abre para tudo: a pasta não sai dizendo que leva o que não leva. */
  private async montar(u: AuthUser, m: MaterialDaPasta, itens: readonly PecaDaPasta[]): Promise<ArquivoAberto[]> {
    const { c } = m;
    const vai = (chave: PecaDaPasta): boolean => itens.includes(chave);
    const pecas: ArquivoAberto[] = [];
    let bytes = 0;
    const por = (nome: string, extensao: string, conteudo: Buffer): void => {
      if ((bytes += conteudo.length) > MAXIMO_DA_PASTA) throw conflito(DA_PASTA.grande, 'PASTA_GRANDE');
      pecas.push({ nome: `${String(pecas.length + 1).padStart(2, '0')} ${nomeLimpo(nome)}.${extensao}`, bytes: conteudo });
    };
    const folha = (titulo: string, secoes: readonly Secao[]) => gerarFolha({ titulo, sub: [c.nome, ...(c.lojaId ? [c.loja] : []), `Em ${diaBr(c.hoje)}`], secoes, rodape: `${c.nome}.` });

    por('O que a loja pergunta', 'pdf', await textoEmPapel('O que a loja pergunta', c.lojaId ? c.loja : c.nome, textoDaPasta(trechosDaPasta(m), itens)));
    if (vai('papel'))
      for (const p of m.papeis.filter((x) => x.temArquivo)) {
        // Quem abre fica anotado em Vencimentos, como em "Ver o arquivo".
        const a = await this.vencimentos.arquivo(u, null, p.id);
        por(p.nome, extensaoDe(a.mime), a.bytes);
      }
    if (vai('comprovantes')) {
      por(`Os pagamentos dos últimos ${MESES_DE_PAGAMENTO} meses`, 'pdf', await folha(`Os pagamentos dos últimos ${MESES_DE_PAGAMENTO} meses`, folhaDosPagamentos(m)));
      for (const p of m.pagamentos) if (p.foto) por(`Comprovante de ${diaBr(p.dia).replace(/\//g, '-')}`, ...(await this.foto(u.tenantId, p.foto, `o comprovante de ${diaBr(p.dia)}`)));
    }
    if (vai('boleto') && m.reajuste) {
      const nome = nomeDaFolhaDoBoleto(m.reajuste);
      por(nome, 'pdf', await folha(nome, folhaDoBoleto(m.reajuste, c.hoje)));
      if (m.fotoDoBoleto) por(`O boleto de ${mesNaFrase(m.reajuste.mes, c.hoje)}`, ...(await this.foto(u.tenantId, m.fotoDoBoleto, 'a foto do boleto')));
    }
    if (vai('conta')) por('A conta de um mês', 'pdf', await folha('A conta de um mês', folhaDaConta(c)));
    return pecas;
  }
  private async foto(tenantId: string, ref: string, oQue: string): Promise<[string, Buffer]> {
    const a = await this.midia.abrirDaEmpresa(tenantId, ref, MAXIMO_DA_FOTO).catch(() => null);
    if (!a) throw conflito(DA_PASTA.naoAbriu(oQue), 'ARQUIVO_NAO_ABRIU');
    return [extensaoDe(a.mime), a.buffer];
  }

  private async comoFicou(u: AuthUser, c: Contrato, lojas: readonly LojaDoContrato[], pastaId: string, repetido: boolean): Promise<PastaMandada> {
    const p = await pastaDoContrato(this.db, u.tenantId, c.id, pastaId);
    const [pasta] = p ? await comoForam(this.db, u.tenantId, [p], fusoDe(c, lojas), c.hoje) : [];
    const foi = !!pasta?.foi;
    return { feito: foi ? `Mandada para ${pasta.para}. Guardei o que foi e a hora.` : (pasta?.frase ?? DA_PASTA.semPasta), pendente: !foi, repetido, pasta: pasta ?? null };
  }
}

// ─── Funções soltas ────────────────────────────────────────────────────────────────────

const fusoDe = (c: Contrato, lojas: readonly LojaDoContrato[]): string | null => (lojas.find((l) => l.id === c.lojaId) ?? lojas[0])?.fuso ?? null;
const naoMandaPorque = (i: { code: string; frase: string } | null): PastaNaTela['naoManda'] => {
  if (!i) return null;
  if (i.code === 'PACOTE_INDISPONIVEL') return { ...i, frase: SEM_O_ENVIO, onde: null };
  return { ...i, onde: i.code === 'SEM_ADVOGADO' ? { ...ONDE_FICA_O_ADVOGADO } : null };
};
/** Tudo o que decide o que vai na pasta. Na virada do dia o texto muda ("há 90 dias"), e a pessoa o vê de novo. */
const marcaDoQueViu = (m: MaterialDaPasta): string =>
  sha256(Buffer.from(JSON.stringify([m.c.id, m.c.versao, itensDaPasta(m).map((i) => [i.chave, i.nome, i.sub, i.porque]), trechosDaPasta(m), m.papeis, m.pagamentos, m.reajuste, m.fotoDoBoleto, m.c.dados.conta ?? null])));
function fechar(c: Contrato, pecas: readonly ArquivoAberto[]): ArquivoDoPapel {
  const a = fecharArquivo(
    { nome: nomeDaPasta(c), mime: 'application/zip', pecas: pecas.map((p) => ({ nome: p.nome, bytes: p.bytes.length, sha256: resumoDosBytes(p.bytes) })) }, zip(pecas.map((p) => ({ nome: p.nome, conteudo: p.bytes }))),
  );
  if (!a) throw conflito(DA_PASTA.grande, 'PASTA_GRANDE');
  return a;
}
/** "Pasta do contrato, Aluguel da Loja Norte, 2027-01-29.zip". */
const nomeDaPasta = (c: Contrato): string => `${nomeLimpo(`Pasta do contrato, ${c.nome}`)}, ${c.hoje}.zip`;
