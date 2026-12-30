import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { semMarcas } from '../../common/texto-de-fora';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { junta } from '../dados-da-loja/dados.frases';
import { confirmouEscrevendo, fraseQueConfirma } from '../dados-da-loja/dados.regras';
import type { PinDaPagina } from '../mister/mister-aprovacao';
import { quemFaz } from '../governo/governo.comum';
import { lerPapeisDoCaso, PacoteAvulsoService, type PapelMandado } from '../pacote-contador/pacote-avulso.service';
import { LETRAS } from '../pacote-contador/pacote.avulso';
import { type ArquivoDoPapel, fecharArquivo, resumoDosBytes } from '../pacote-contador/pacote.arquivo-do-papel';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import type { LiberarClienteDto, SaidaDto } from './dto/pasta.dto';
import { FiscalizacaoPinService } from './fiscalizacao-pin.service';
import { conflito, exigirLigada, exigirPresidente, linhas, listaPg, nomeDoAutor, recusar, TEXTOS, type Executor } from './fiscalizacao.comum';
import { orgaoELoja } from './fiscalizacao.frases';
import { quantosVao } from './pasta.itens';
import { anotarNaPasta, doToque, garantirLinha, gravarEnvio, lerEnvios, mudarLinha } from './pasta.linha';
import { queDaPasta, quemRecebe } from './pasta.regras';
import { asPecas, CUIDADOS, emUmSo, type Mudanca, nomeDaPasta, oQueMudou, TEXTO, textoNaPagina, ZIP } from './pasta.saida';
import { abrindo, DA_PASTA, exigirOPapel, type PastaLida, PastaService } from './pasta.service';
import { type CasoNaVez, type Guardado, VezDoCasoService } from './vez-do-caso.service';

// A PASTA SAI (QF3): só para o advogado ou a contadora, com "enviar", o número e o PIN de aprovação, e por um caminho só, o do pacote do contador (`PacoteAvulsoService`).
// Ao fiscal, só uma pessoa entrega. Mandar a pasta não para o prazo: quem para é o número do protocolo.
//
// O arquivo é montado e cifrado FORA da transação, e o e-mail sai depois do commit (V136, V167). O toque repetido é respondido ANTES de se montar qualquer coisa: o
// arquivo feito de novo tem outra hora dentro dele, e seria outro arquivo (V149).

const ENVIO = {
  naoSai: 'Este papel é a loja que responde. Baixe a resposta, assine e entregue.',
  escreva: (frase: string) => `Para mandar, escreva: ${frase}`,
  outroToque: 'Este toque já foi usado de outro jeito. Atualize a tela e tente de novo.',
  mudouAPasta: 'Entrou coisa nova na pasta enquanto você olhava. Veja como ela ficou e mande de novo.',
  mudouQuemRecebe: 'Quem recebe mudou enquanto você olhava. Confira e mande de novo.',
  nadaNovo: 'Quem recebe já tem tudo o que está nesta pasta. Para mandar de novo, escolha a pasta inteira.',
  mandado: (nomes: string) => `Mandado para ${nomes}.`,
  soComOProtocolo: 'A conta só para com o protocolo.',
  liberado: 'Liberado só para este papel.',
  semMotivo: 'Escreva o que o papel pede, com as palavras dele.',
  diasDoCliente: 'O dado de cliente vai de até 32 dias. Escolha só os dias que o papel pede.',
} as const;
/** Um mês: o que a tabela aceita. */
const DIAS_DO_CLIENTE = 32;

export interface Preparo { versao: number; numero: number | null; frase: string | null; pin: PinDaPagina }
export interface Saiu { feito: string; repetido: boolean; pendente: boolean; envio: string }
export interface Liberou extends Guardado { feito: string; repetido: boolean }

const mesmos = (a: readonly string[], b: readonly string[]): boolean => [...a].sort().join() === [...b].sort().join();

/** O que aconteceu com o link de cada um: "mandado" só com a entrega registrada (V142). */
export function comoSaiu(l: readonly Pick<PapelMandado, 'nome' | 'situacao' | 'frase'>[], nomes: string, contaCorre: boolean): Pick<Saiu, 'feito' | 'pendente'> {
  const falta = l.find((p) => p.situacao === 'nao_saiu') ?? l.find((p) => p.situacao === 'saindo');
  if (l.length && !falta) return { feito: [ENVIO.mandado(nomes), ...(contaCorre ? [ENVIO.soComOProtocolo] : [])].join(' '), pendente: false };
  const foi = l.filter((p) => p.situacao === 'mandado').map((p) => p.nome);
  const frase = falta?.frase ?? 'O e-mail ainda não saiu.';
  return { feito: foi.length ? `${ENVIO.mandado(junta(foi))} Falta ${junta(l.filter((p) => p.situacao !== 'mandado').map((p) => p.nome))}: ${frase.charAt(0).toLowerCase()}${frase.slice(1)}` : frase, pendente: true };
}

@Injectable()
export class PastaEnvioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly pasta: PastaService,
    private readonly avulso: PacoteAvulsoService,
    private readonly pin: FiscalizacaoPinService,
  ) {}

  /** Ao abrir "Mandar a pasta" ou "Liberar dado de cliente": o número do "enviar" e a frase secreta de quem vai digitar o PIN. */
  async preparo(u: AuthUser, unidade: string | null, id: string, para: 'pasta' | 'cliente', agora = new Date()): Promise<Preparo> {
    exigirLigada();
    exigirPresidente(u);
    const linha = await this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      this.exigirAberto(v);
      if (para === 'pasta') this.quemRecebe(v);
      return garantirLinha(tx, u, v.c.id);
    });
    const daPasta = para === 'pasta';
    return { versao: linha.versao, numero: daPasta ? linha.numero : null, frase: daPasta ? fraseQueConfirma('enviar', linha.numero as number) : null, pin: await this.pin.pagina(u) };
  }
  private exigirAberto(v: CasoNaVez): void {
    exigirOPapel(v);
    if (v.c.encerradoDia) throw conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');
  }
  private quemRecebe(v: CasoNaVez): 'advogado' | 'contadora' {
    const recebe = quemRecebe(v.c);
    if (!recebe) throw conflito(ENVIO.naoSai, 'A_LOJA_RESPONDE');
    return recebe;
  }

  // ── mandar ─────────────────────────────────────────────────────────────

  async mandar(u: AuthUser, unidade: string | null, id: string, d: SaidaDto, agora = new Date()): Promise<Saiu> {
    exigirLigada();
    exigirPresidente(u);
    const pessoas = d.pessoas.map((p) => p.toLowerCase());
    const v = await this.vez.olhar(u, unidade, id, agora);
    exigirOPapel(v);
    // O toque que a rede repetiu: responde o que já foi feito, sem PIN e sem montar o arquivo de novo.
    const ja = await this.jaFoi(this.db, u, v.c.id, d, pessoas);
    if (ja) return this.comoFicou(u, v, ja, true);
    this.exigirAberto(v);
    this.quemRecebe(v);

    const l = await this.pasta.ler(u, unidade, id, agora);
    if (l.linha.numero === null || !confirmouEscrevendo('enviar', l.linha.numero, d.escrito)) {
      if (l.linha.numero === null) throw conflito(DA_PASTA.mudou, 'MUDOU', { versao: l.linha.versao });
      recusar(ENVIO.escreva(fraseQueConfirma('enviar', l.linha.numero)), 'FALTA_A_FRASE');
    }
    if (l.linha.versao !== d.versao) throw conflito(DA_PASTA.mudou, 'MUDOU', { versao: l.linha.versao });
    const para = await this.pasta.paraQuem(u, l.v);
    if (!para || para.impede) throw conflito(para?.impede?.code === 'PACOTE_INDISPONIVEL' || !para?.impede ? DA_PASTA.semOPacote : para.impede.frase, para?.impede?.code ?? 'PACOTE_INDISPONIVEL');
    if (!mesmos(para.pessoas.map((p) => p.id), pessoas)) throw conflito(ENVIO.mudouQuemRecebe, 'QUEM_RECEBE_MUDOU', { pessoas: para.pessoas });
    if (l.visto !== d.visto) throw conflito(ENVIO.mudouAPasta, 'PASTA_MUDOU');

    const { chegaram } = await this.pasta.osEnvios(u, l.v, para.pessoas);
    const novos = chegaram.length && !d.tudo ? oQueMudou(l.p.blocos, l.retrato, chegaram.map((e) => e.retrato)) : null;
    if (novos && !novos.length) throw conflito(ENVIO.nadaNovo, 'NADA_NOVO');
    const arquivo = await this.oArquivo(l, novos);
    await this.pin.conferir(u, 'pasta', d.pin);

    const saiu = await this.vez.naVez(u, unidade, id, agora, async (tx, agoraNele) => {
      const foi = await this.jaFoi(tx, u, agoraNele.c.id, d, pessoas);
      if (foi) return { envio: foi, recados: [] as string[], repetido: true };
      this.exigirAberto(agoraNele);
      const recebe = this.quemRecebe(agoraNele);
      if (queDaPasta(agoraNele.c.orgao) !== queDaPasta(l.v.c.orgao) || recebe !== quemRecebe(l.v.c)) throw conflito(ENVIO.mudouQuemRecebe, 'QUEM_RECEBE_MUDOU', { pessoas: [] });
      const linha = await garantirLinha(tx, u, agoraNele.c.id);
      if (linha.versao !== d.versao) throw conflito(DA_PASTA.mudou, 'MUDOU', { versao: linha.versao });
      return this.gravar(tx, u, l, { recebe, pessoas: para.pessoas, novos, arquivo, chave: d.chave });
    });
    // Rede nenhuma antes do commit: o que não sair agora a rotina do pacote leva.
    if (saiu.recados.length) await this.avulso.levar(saiu.recados);
    return this.comoFicou(u, l.v, saiu.envio, saiu.repetido);
  }

  /** Um arquivo só. Mandando o que é novo, só os papéis novos entram; a página separada e o texto vão sempre, como estão agora. */
  private async oArquivo(l: PastaLida, novos: readonly Mudanca[] | null): Promise<ArquivoDoPapel> {
    const { m, blocos } = l.p;
    const vai = (chave: string): boolean => !novos || novos.some((n) => n.chave === chave);
    const pecas = await abrindo(async () => asPecas(m, blocos, l.texto, await l.p.arquivos(vai)));
    const fechado = fecharArquivo({ nome: nomeDaPasta(m, !!novos), mime: ZIP, pecas: pecas.map((p) => ({ nome: p.nome, bytes: p.conteudo.length, sha256: resumoDosBytes(p.conteudo) })) }, emUmSo(pecas));
    if (!fechado) throw conflito(DA_PASTA.grande, 'PASTA_GRANDE');
    return fechado;
  }

  private async gravar(
    tx: Executor, u: AuthUser, l: PastaLida, o: { recebe: 'advogado' | 'contadora'; pessoas: readonly { id: string; nome: string }[]; novos: readonly Mudanca[] | null; arquivo: ArquivoDoPapel; chave: string },
  ): Promise<{ envio: string; recados: string[]; repetido: boolean }> {
    const { c } = l.v;
    const envio = randomUUID();
    const { recados } = await this.avulso.mandar(tx, u.tenantId, quemFaz(u), {
      que: queDaPasta(c.orgao), deId: envio, titulo: `Pasta para responder: ${orgaoELoja(c)}`, texto: textoNaPagina(l.texto, o.novos, LETRAS.texto), ate: c.entregueDia ? null : (c.ultimo?.dia ?? null),
      pessoas: o.pessoas.map((p) => p.id), chave: o.chave, para: o.recebe === 'advogado' ? 'advogado' : 'escritorio', arquivo: o.arquivo,
    });
    const nomes = junta(o.pessoas.map((p) => p.nome)).slice(0, 300);
    const foram = o.novos ? o.novos.map((n) => n.chave).filter((k) => k !== CUIDADOS && k !== TEXTO) : Object.keys(l.p.retrato);
    const papeis = o.novos ? foram.length : quantosVao(l.p.blocos);
    const soONovo = !!o.novos;
    await gravarEnvio(tx, u, c.id, {
      id: envio, para: o.recebe, nomes, soONovo, papeis, texto: l.texto, chave: o.chave,
      retrato: Object.fromEntries([...foram, CUIDADOS, TEXTO].map((k) => [k, l.retrato[k]])),
    });
    await anotarNaPasta(tx, u, c.id, 'mandou', { para: o.recebe, nomes, papeis, soONovo });
    await this.vez.trilha(tx, u, 'pasta_mandou', { lojaId: c.lojaId, id: c.id }, { para: o.recebe, nomes, papeis, soONovo, arquivo: o.arquivo.sha256 });
    return { envio, recados, repetido: false };
  }

  /** O envio deste mesmo toque. O toque usado em outro papel, para outras pessoas ou de outro jeito é recusado: nunca responde "já foi" ao que não foi. */
  private async jaFoi(ex: Executor, u: AuthUser, casoId: string, d: SaidaDto, pessoas: readonly string[]): Promise<string | null> {
    const t = await doToque(ex, u.tenantId, d.chave);
    if (!t) return null;
    const e = t.casoId === casoId ? (await lerEnvios(ex, u.tenantId, casoId)).find((x) => x.id === t.id) : null;
    if (!e || (d.tudo && e.soONovo) || !mesmos(e.contatos, pessoas)) throw conflito(ENVIO.outroToque, 'CHAVE_USADA');
    return e.id;
  }
  private async comoFicou(u: AuthUser, v: CasoNaVez, envio: string, repetido: boolean): Promise<Saiu> {
    const e = (await lerEnvios(this.db, u.tenantId, v.c.id)).find((x) => x.id === envio);
    const links = (await lerPapeisDoCaso(this.db, u.tenantId, queDaPasta(v.c.orgao), [envio])).get(envio) ?? [];
    return { ...comoSaiu(links, e?.nomes ?? '', !v.c.entregueDia && !!v.c.ultimo), repetido, envio };
  }

  // ── o dado de cliente ──────────────────────────────────────────────────

  /** Só para este papel, só os dias e os campos marcados, com o PIN e as palavras do papel (QF-10). Uma liberação nova vale no lugar da anterior. */
  async liberarCliente(u: AuthUser, unidade: string | null, id: string, d: LiberarClienteDto, agora = new Date()): Promise<Liberou> {
    exigirLigada();
    exigirPresidente(u);
    const v = await this.vez.olhar(u, unidade, id, agora);
    exigirOPapel(v);
    const pede = { campos: [...d.campos].sort(), de: d.de, ate: d.ate, pedidos: (d.pedidos ?? []).map((p) => p.replace(/^#/, '')), motivo: semMarcas(d.motivo, 300) };
    const repetida = await this.jaLiberou(this.db, u, v.c.id, d.chave, pede);
    if (repetida !== null) return { id: v.c.id, versao: repetida, feito: ENVIO.liberado, repetido: true };
    this.exigirAberto(v);
    if (pede.motivo.length < 5) recusar(ENVIO.semMotivo, 'SEM_MOTIVO');
    if (pede.de > pede.ate) recusar(DA_PASTA.diasTrocados, 'DIAS_TROCADOS');
    if (pede.ate > v.c.agora.dia) recusar(DA_PASTA.diasAFrente, 'DIA_A_FRENTE');
    if (diasEntre(pede.de, pede.ate) >= DIAS_DO_CLIENTE) recusar(ENVIO.diasDoCliente, 'DIAS_DEMAIS');
    const antes = await this.vez.naVez(u, unidade, id, agora, async (tx, x) => garantirLinha(tx, u, x.c.id));
    if (antes.versao !== d.versao) throw conflito(DA_PASTA.mudou, 'MUDOU', { versao: antes.versao });
    await this.pin.conferir(u, 'cliente', d.pin);

    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const ja = await this.jaLiberou(tx, u, x.c.id, d.chave, pede);
      if (ja !== null) return { id: x.c.id, versao: ja, feito: ENVIO.liberado, repetido: true };
      this.exigirAberto(x);
      const linha = await garantirLinha(tx, u, x.c.id);
      if (linha.versao !== d.versao) throw conflito(DA_PASTA.mudou, 'MUDOU', { versao: linha.versao });
      const lista = (l: readonly string[]) => sql`${listaPg(l)}::text[]`;
      await tx.execute(sql`
        insert into fiscalizacao_pasta_cliente (tenant_id, caso_id, campos, de, ate, pedidos, motivo, chave, liberou, liberou_nome)
        values (${u.tenantId}::uuid, ${x.c.id}::uuid, ${lista(pede.campos)}, ${pede.de}::date, ${pede.ate}::date, ${lista(pede.pedidos)}, ${pede.motivo}, ${d.chave}::uuid, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)})`);
      const versao = await mudarLinha(tx, u, x.c.id, { tirados: linha.tirados.filter((k) => k !== 'clientes') });
      // Nem a história nem a trilha levam o que o papel escreve: só o que foi liberado, e de que dias.
      const detalhe = { campos: pede.campos, de: pede.de, ate: pede.ate, pedidos: pede.pedidos.length };
      await anotarNaPasta(tx, u, x.c.id, 'liberou', detalhe);
      await this.vez.trilha(tx, u, 'pasta_cliente', { lojaId: x.c.lojaId, id: x.c.id }, detalhe);
      return { id: x.c.id, versao, feito: ENVIO.liberado, repetido: false };
    });
  }
  /** A versão da pasta, quando este toque já liberou exatamente isto. */
  private async jaLiberou(ex: Executor, u: AuthUser, casoId: string, chave: string, p: { campos: string[]; de: string; ate: string; pedidos: string[]; motivo: string }): Promise<number | null> {
    const [r] = linhas(await ex.execute(sql`
      select l.caso_id::text as "casoId", l.campos, l.de::text as de, l.ate::text as ate, l.pedidos, l.motivo, p.versao
        from fiscalizacao_pasta_cliente l join fiscalizacao_pasta p on p.caso_id = l.caso_id and p.tenant_id = l.tenant_id
       where l.tenant_id = ${u.tenantId}::uuid and l.chave = ${chave}::uuid`));
    if (!r) return null;
    if (r.casoId !== casoId || r.de !== p.de || r.ate !== p.ate || r.motivo !== p.motivo || !mesmos(r.campos, p.campos) || !mesmos(r.pedidos, p.pedidos)) throw conflito(ENVIO.outroToque, 'CHAVE_USADA');
    return Number(r.versao);
  }
}
