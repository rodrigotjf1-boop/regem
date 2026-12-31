import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { cifrar, decifrar } from '../../common/cifra-segredo';
import { hojeISO } from '../../common/data';
import { domingoQuinzenalDe } from '../../common/domingo-quinzenal';
import { PONTO_OFICIAL_LEITURA, PONTO_SEM_RELOGIO, type PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { sha256 } from '../contratacao/arquivo-do-acordo';
import { LIMITE_DA_ADMISSAO, tipoPelosBytes } from './arquivo-da-admissao';
import { idadeEmAnos, menorDe18, recalcularAdmissao, registrarEventoDaAdmissao, type VinculoDaAdmissao } from './comum/itens-da-admissao';
import { dadosDoLink, type DadosDoLink } from './dados-do-link';
import { codigoTemFormato, hashDoCodigo, nomeDaLoja } from './link-da-admissao';
import { primeiroNome } from './mascaras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PÁGINA DO LINK SEGURO (`/a/<código>`; frente 2 da contratação, fase 3; protótipo, aba Admissão, linhas 2631–2745). Rotas
// PÚBLICAS, sem login: a prova é o código do link, que só a pessoa recebeu no WhatsApp (o banco guarda só o resumo — sha-256).
//  - Código fora do formato, que não existe, de admissão encerrada ou vencido: a MESMA resposta de "vencido" — não diz se
//    existe. O "vencido" compara com a hora do BANCO (V144).
//  - O GET nunca devolve os dados da pessoa (só o primeiro nome, a loja, o vínculo e o que falta mandar).
//  - As fotos do documento chegam uma a uma (cifradas na hora); os dados vão todos de uma vez no "Mandar tudo para a loja",
//    conferidos INTEIROS antes da 1ª gravação (V158) e gravados numa transação só, com a linha da admissão presa (V136).
//  - Nada sensível em log nem em auditoria (CPF, nascimento, raça/cor, deficiência, chave Pix): a trilha diz o QUE chegou.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const iso = (v: any): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

const INDICE_DO_CPF = 'uq_colaborador_dados_pessoais_cpf';
export const MSG_CPF_DA_LOJA = 'Este CPF já está cadastrado na loja. Fale com a loja pelo WhatsApp.';
export const MSG_JA_CHEGOU = 'Seus dados já chegaram à loja. Para corrigir algo, fale com a loja pelo WhatsApp.';
export const MSG_VENCIDO = 'Este link venceu. A loja manda um link novo pelo WhatsApp.';
export const TIPOS_DO_DOCUMENTO = ['doc_frente', 'doc_verso'] as const;
type TipoDoDocumento = (typeof TIPOS_DO_DOCUMENTO)[number];

export interface PaginaDoLink {
  situacao: 'aberto' | 'enviado' | 'vencido';
  loja: string | null;
  primeiroNome: string | null;
  venceEm: string | null;
  vinculo: VinculoDaAdmissao | null;
  pedePix: boolean;
  documentosEnviados: TipoDoDocumento[];
  /** A frente chegou em PDF: o verso pode faltar (o PDF costuma ter as duas faces). */
  frenteEmPdf: boolean;
  /** Quem quer o vale responde aqui como vai até a loja: a pré-entrevista não perguntou (vagas em ordem) e a ficha não tem o gasto. */
  pedeConducao: boolean;
}

/** A resposta de "vencido" — a mesma para o código errado, o que não existe, o encerrado e o vencido. */
export function paginaVencida(): PaginaDoLink {
  return { situacao: 'vencido', loja: null, primeiroNome: null, venceEm: null, vinculo: null, pedePix: false, documentosEnviados: [], frenteEmPdf: false, pedeConducao: false };
}

/** O 23505 do índice único do CPF por empresa (mig 576). */
function cpfRepetido(e: any): boolean {
  const codigo = e?.code ?? e?.cause?.code;
  const regra = String(e?.constraint ?? e?.cause?.constraint ?? '');
  return codigo === '23505' && regra === INDICE_DO_CPF;
}

/** JSON com as chaves em ordem — para comparar o que foi gravado (jsonb) com o pedido repetido. */
function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** O que foi gravado é o MESMO pedido (o duplo toque do "Mandar tudo"): TODO campo que a página manda (V149). */
export function mesmoPedido(g: any, d: DadosDoLink, chaveGravada: string | null): boolean {
  const iguais: Array<[unknown, unknown]> = [
    [g.cpf, d.cpf],
    [g.pis ?? null, d.pis],
    [g.nome_civil, d.nomeCivil],
    [g.nome_social ?? null, d.nomeSocial],
    [g.sexo, d.sexo],
    [g.nascimento, d.nascimento],
    [g.raca_cor == null ? null : Number(g.raca_cor), d.racaCor],
    [g.grau_instr, d.grauInstr],
    [g.estado_civil == null ? null : Number(g.estado_civil), d.estadoCivil],
    [g.pais_nascimento, d.paisNascimento],
    [g.pais_nacionalidade, d.paisNacionalidade],
    [g.end_cep, d.endereco.cep],
    [g.end_logradouro, d.endereco.logradouro],
    [g.end_numero, d.endereco.numero],
    [g.end_complemento ?? null, d.endereco.complemento],
    [g.end_bairro ?? null, d.endereco.bairro],
    [g.end_cidade, d.endereco.cidade],
    [g.end_cod_municipio, d.endereco.codMunicipio],
    [g.end_uf, d.endereco.uf],
    [canonico(g.deficiencia), canonico(d.deficiencia)],
    [canonico(g.dependentes), canonico(d.dependentes)],
    [g.pix_tipo ?? null, d.pix?.tipo ?? null],
    [chaveGravada, d.pix?.chave ?? null],
    [g.vt_quer, d.vt.quer],
    [canonico(g.vt_meios ?? []), canonico(d.vt.meios)],
    // A condução só se compara quando a página perguntou: a ficha pode já ter o que a pessoa disse antes, e a página não mostra.
    [d.vt.conducao ? canonico(g.conducao ?? null) : null, d.vt.conducao ? canonico(d.vt.conducao) : null],
    [g.termo_imagem_pedido, d.termoImagem],
  ];
  return iguais.every(([a, b]) => a === b);
}

/** O texto do histórico quando os dados chegam: "Carla mandou os dados, 2 fotos e a chave Pix". */
export function textoDosDados(nome: string, fotos: number, comPix: boolean): string {
  const f = fotos === 1 ? '1 foto' : `${fotos} fotos`;
  return comPix ? `${nome} mandou os dados, ${f} e a chave Pix` : `${nome} mandou os dados e ${f}`;
}

@Injectable()
export class AdmissaoPublicoService {
  private readonly log = new Logger('AdmissaoPublico');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    // O ponto oficial (frente 3): o relógio REP-C da Portaria 1.510 identifica a pessoa pelo PIS — aí o link o exige. Sem a
    // integração ligada (a P1 do ponto), a loja não tem ponto oficial e o PIS é opcional.
    @Optional() @Inject(PONTO_OFICIAL_LEITURA) private readonly ponto?: PontoOficialLeitura,
  ) {}

  /**
   * O relógio de ponto da loja do link pede o PIS? (o REP-C da Portaria 1.510). Lido ANTES da transação — a leitura pode ir à
   * rede do ponto oficial (V167). Sem a loja, sem a integração ou com a leitura falhando: não pede (fica opcional; a loja
   * completa depois). O código errado ou vencido cai no "vencido" da transação, como antes.
   */
  private async pedeOPis(codigo: unknown): Promise<boolean> {
    const a = await this.pelaChave(this.db, codigo, false);
    if (!a?.unidade_id) return false;
    try {
      const tipo = await (this.ponto ?? PONTO_SEM_RELOGIO).tipoDoRelogioDaLoja(String(a.tenant_id), String(a.unidade_id));
      return tipo === 'rep_c_1510';
    } catch (e: any) {
      this.log.warn(`o tipo do relógio da loja não foi lido (o PIS fica opcional): ${e?.message ?? e}`);
      return false;
    }
  }

  /**
   * A admissão do código, VIVA: link no prazo (hora do banco) e não encerrada. Fora do formato ou nada achado: nulo (a resposta
   * de "vencido"). `travar`: a linha fica presa até o fim da transação (o envio do documento e dos dados).
   */
  private async pelaChave(conn: any, codigo: unknown, travar: boolean): Promise<any | null> {
    if (!codigoTemFormato(codigo)) return null;
    const hash = hashDoCodigo(codigo);
    const [a] = linhas(
      await conn.execute(sql`
        select a.id, a.tenant_id, a.unidade_id, a.colaborador_id, a.vinculo, a.situacao, a.link_vence_em, a.link_aberto_em,
               a.dados_recebidos_em, a.vaga_pede_18, a.vt_quer, a.vt_meios, a.termo_imagem_pedido, a.candidato_id,
               split_part(btrim(coalesce(dp.nome_social, dp.nome_civil, c.nome, '')), ' ', 1) as primeiro_nome
          from admissao a
          join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
         where a.link_hash = ${hash}
           and a.situacao <> 'encerrada'
           and a.link_vence_em > now()
         ${travar ? sql`for update of a` : sql``}`),
    );
    return a ?? null;
  }

  /** A condução que está na ficha de quem foi contratado (nula sem a ficha, ou com ela já apagada). */
  private async conducaoDaFicha(conn: any, a: any): Promise<{ temGasto: boolean; gravada: { tempo: string | null; conducoes: number | null; gastoCentavos: number | null; volta: string | null } } | null> {
    if (!a.candidato_id) return null;
    const [c] = linhas(
      await conn.execute(sql`
        select tempo_ate_loja, conducoes, round(gasto_dia * 100)::int as gasto, volta_noite,
               (gasto_dia is not null or valor_ida is not null or valor_volta is not null) as tem_gasto
          from candidato where id = ${a.candidato_id}::uuid and tenant_id = ${a.tenant_id}::uuid`),
    );
    if (!c) return null;
    return {
      temGasto: c.tem_gasto === true,
      gravada: {
        tempo: c.tempo_ate_loja ?? null, conducoes: c.conducoes === null || c.conducoes === undefined ? null : Number(c.conducoes),
        gastoCentavos: c.gasto === null || c.gasto === undefined ? null : Number(c.gasto), volta: c.volta_noite ?? null,
      },
    };
  }

  /** Os arquivos do documento que estão valendo (o tipo e se é PDF). */
  private async documentos(conn: any, a: any): Promise<Array<{ tipo: TipoDoDocumento; mime: string }>> {
    return linhas(
      await conn.execute(sql`
        select tipo, mime from admissao_documento
         where admissao_id = ${a.id}::uuid and tenant_id = ${a.tenant_id}::uuid
           and tipo in ('doc_frente', 'doc_verso') and substituido_em is null
         order by tipo`),
    ).map((d) => ({ tipo: d.tipo as TipoDoDocumento, mime: String(d.mime) }));
  }

  /** `GET /publico/admissao/:codigo` — o que a página precisa para abrir. Nunca os dados. A 1ª abertura fica no histórico. */
  async ver(codigo: unknown): Promise<PaginaDoLink> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const a = await this.pelaChave(tx, codigo, false);
        if (!a) return paginaVencida();
        if (!a.link_aberto_em) {
          // A 1ª abertura: a gravação condicional decide quem anota (dois toques ao mesmo tempo = uma linha no histórico).
          const [marcou] = linhas(
            await tx.execute(sql`
              update admissao set link_aberto_em = clock_timestamp()
               where id = ${a.id}::uuid and tenant_id = ${a.tenant_id}::uuid and link_aberto_em is null
              returning id`),
          );
          if (marcou)
            await registrarEventoDaAdmissao(tx, String(a.tenant_id), String(a.id), 'link_aberto', `${a.primeiro_nome || 'A pessoa'} abriu o link`);
        }
        const docs = await this.documentos(tx, a);
        const conducao = vagasEmOrdem() ? await this.conducaoDaFicha(tx, a) : null;
        return {
          pedeConducao: !!conducao && !conducao.temGasto,
          situacao: a.dados_recebidos_em ? 'enviado' : 'aberto',
          loja: await nomeDaLoja(tx, String(a.tenant_id), a.unidade_id ?? null),
          primeiroNome: a.primeiro_nome || null,
          venceEm: iso(a.link_vence_em),
          vinculo: a.vinculo,
          pedePix: a.vinculo === 'intermitente',
          documentosEnviados: docs.map((d) => d.tipo),
          frenteEmPdf: docs.some((d) => d.tipo === 'doc_frente' && d.mime === 'application/pdf'),
        } satisfies PaginaDoLink;
      }),
    );
  }

  /**
   * `POST /publico/admissao/:codigo/documento` (multipart: `tipo` e `arquivo`) — a frente ou o verso do RG/CNH, cifrado na hora.
   * O anterior do mesmo tipo SAI (a loja ainda não viu: os dados não chegaram) — o link guarda no máximo 2 arquivos até o envio.
   */
  async documento(codigo: unknown, dto: unknown, arquivo: { buffer?: Buffer; size?: number } | undefined) {
    const d = (dto ?? {}) as Record<string, unknown>;
    const fora = Object.keys(d).filter((k) => k !== 'tipo');
    if (fora.length) throw new BadRequestException(`Campo que a página não manda: "${fora[0]}".`);
    if (!TIPOS_DO_DOCUMENTO.includes(d.tipo as any)) throw new BadRequestException('Diga se a foto é a frente ou o verso do documento.');
    const tipo = d.tipo as TipoDoDocumento;
    const bytes = arquivo?.buffer;
    if (!bytes || !bytes.length) throw new BadRequestException('Escolha a foto ou o arquivo do documento.');
    if (bytes.length > LIMITE_DA_ADMISSAO) throw new BadRequestException('O arquivo passa de 5 MB. Tire outra foto ou mande um arquivo menor.');
    const mime = tipoPelosBytes(bytes);
    if (!mime) throw new BadRequestException('Mande uma foto (JPG, PNG ou WebP) ou um PDF.');
    const cifrado = cifrar(bytes);
    const resumo = sha256(bytes);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const a = await this.pelaChave(tx, codigo, true);
        if (!a) throw new ConflictException({ message: MSG_VENCIDO, code: 'LINK_VENCIDO' });
        if (a.dados_recebidos_em) throw new ConflictException({ message: MSG_JA_CHEGOU, code: 'DADOS_JA_ENVIADOS' });
        await tx.execute(sql`
          delete from admissao_documento
           where admissao_id = ${a.id}::uuid and tenant_id = ${a.tenant_id}::uuid and tipo = ${tipo}
             and substituido_em is null and enviado_por = 'pessoa'`);
        // Um vigente de outra origem (não acontece pela página) sai do caminho sem ser apagado.
        await tx.execute(sql`
          update admissao_documento set substituido_em = clock_timestamp()
           where admissao_id = ${a.id}::uuid and tenant_id = ${a.tenant_id}::uuid and tipo = ${tipo} and substituido_em is null`);
        await tx.execute(sql`
          insert into admissao_documento (tenant_id, admissao_id, tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por)
          values (${a.tenant_id}::uuid, ${a.id}::uuid, ${tipo}, ${mime}, ${bytes.length}, ${resumo}, ${cifrado}, 'pessoa')`);
        return { ok: true, tipo };
      }),
    );
  }

  /**
   * `POST /publico/admissao/:codigo` (JSON) — o "Mandar tudo para a loja". Conferido INTEIRO antes de gravar (400 com o
   * campo); numa transação: os dados pessoais (a chave Pix cifrada), o sinal da Escala (domingo e menor), a admissão, a trava
   * dos 18 anos, a conta, o histórico e a auditoria sem valores. Já enviado → 409; o mesmo pedido repetido → a mesma resposta.
   */
  async enviar(codigo: unknown, corpo: unknown) {
    // A régua que não depende do banco vem antes de abrir a transação. O vínculo só se sabe lendo: confere a forma pelo
    // intermitente e, dentro da transação, de novo pelo vínculo da admissão.
    const hoje = hojeISO();
    if (!codigoTemFormato(codigo)) throw new ConflictException({ message: MSG_VENCIDO, code: 'LINK_VENCIDO' });
    const pisObrigatorio = await this.pedeOPis(codigo);
    try {
      return await repetirNoImpasse(() =>
        this.db.transaction(async (tx: any) => {
          const a = await this.pelaChave(tx, codigo, true);
          if (!a) throw new ConflictException({ message: MSG_VENCIDO, code: 'LINK_VENCIDO' });
          // A obrigação do PIS vale só para o 1º envio: a repetição do que já chegou (o relógio virou REP-C no meio) devolve a
          // mesma resposta, e outro pedido segue para o 409 de sempre (V149 — a chave antes da regra nova).
          const d = dadosDoLink(corpo, a.vinculo, hoje, { pisObrigatorio: pisObrigatorio && !a.dados_recebidos_em });
          const nome = primeiroNome(d.nomeSocial ?? d.nomeCivil) ?? 'A pessoa';
          const resposta = { ok: true, situacao: 'enviado' as const, primeiroNome: nome };
          if (a.dados_recebidos_em) {
            // O duplo toque: o mesmo pedido devolve a mesma resposta; outro pedido é 409 (corrigir é com a loja).
            const [g] = linhas(
              await tx.execute(sql`
                select dp.*, to_char(dp.data_nascimento, 'YYYY-MM-DD') as nascimento
                  from colaborador_dados_pessoais dp
                 where dp.colaborador_id = ${a.colaborador_id}::uuid and dp.tenant_id = ${a.tenant_id}::uuid`),
            );
            let chave: string | null = null;
            if (g?.pix_chave_cifrada) {
              try {
                chave = decifrar(String(g.pix_chave_cifrada));
              } catch {
                chave = null;
              }
            }
            const conducao = d.vt.conducao ? (await this.conducaoDaFicha(tx, a))?.gravada : null;
            const gravado = { ...(g ?? {}), vt_quer: a.vt_quer, vt_meios: a.vt_meios, termo_imagem_pedido: a.termo_imagem_pedido, conducao };
            if (g && mesmoPedido(gravado, d, chave)) return resposta;
            throw new ConflictException({ message: MSG_JA_CHEGOU, code: 'DADOS_JA_ENVIADOS' });
          }
          // O documento com foto: a frente sempre; o verso também, a não ser que a frente seja um PDF.
          const docs = await this.documentos(tx, a);
          const frente = docs.find((x) => x.tipo === 'doc_frente');
          if (!frente)
            throw new BadRequestException({ message: 'Mande a foto da frente do documento.', campo: 'documento', code: 'DADOS_INVALIDOS' });
          if (frente.mime !== 'application/pdf' && !docs.some((x) => x.tipo === 'doc_verso'))
            throw new BadRequestException({ message: 'Mande a foto do verso do documento.', campo: 'documento', code: 'DADOS_INVALIDOS' });
          // O CPF de outra pessoa da empresa (o índice único da mig 576): a recusa não diz de quem é.
          const [outro] = linhas(
            await tx.execute(sql`
              select 1 as tem from colaborador_dados_pessoais
               where tenant_id = ${a.tenant_id}::uuid and cpf = ${d.cpf} and colaborador_id <> ${a.colaborador_id}::uuid
               limit 1`),
          );
          if (outro) throw new ConflictException({ message: MSG_CPF_DA_LOJA, code: 'CPF_JA_CADASTRADO' });

          const chaveCifrada = d.pix ? cifrar(d.pix.chave) : null;
          await tx.execute(sql`
            insert into colaborador_dados_pessoais (
              colaborador_id, tenant_id, cpf, pis, sexo, data_nascimento, nome_civil, nome_social, raca_cor, grau_instr, estado_civil,
              pais_nascimento, pais_nacionalidade, end_cep, end_logradouro, end_numero, end_complemento, end_bairro, end_cidade,
              end_cod_municipio, end_uf, deficiencia, dependentes, pix_tipo, pix_chave_cifrada, pix_consentimento_em)
            values (
              ${a.colaborador_id}::uuid, ${a.tenant_id}::uuid, ${d.cpf}, ${d.pis}, ${d.sexo}, ${d.nascimento}::date, ${d.nomeCivil},
              ${d.nomeSocial}, ${d.racaCor}, ${d.grauInstr}, ${d.estadoCivil}, ${d.paisNascimento}, ${d.paisNacionalidade},
              ${d.endereco.cep}, ${d.endereco.logradouro}, ${d.endereco.numero}, ${d.endereco.complemento}, ${d.endereco.bairro},
              ${d.endereco.cidade}, ${d.endereco.codMunicipio}, ${d.endereco.uf}, ${JSON.stringify(d.deficiencia)}::jsonb,
              ${JSON.stringify(d.dependentes)}::jsonb, ${d.pix?.tipo ?? null}, ${chaveCifrada},
              ${d.pix ? sql`clock_timestamp()` : sql`null`})
            on conflict (colaborador_id) do update
               set cpf = excluded.cpf, pis = excluded.pis, sexo = excluded.sexo, data_nascimento = excluded.data_nascimento,
                   nome_civil = excluded.nome_civil, nome_social = excluded.nome_social, raca_cor = excluded.raca_cor,
                   grau_instr = excluded.grau_instr, estado_civil = excluded.estado_civil,
                   pais_nascimento = excluded.pais_nascimento, pais_nacionalidade = excluded.pais_nacionalidade,
                   end_cep = excluded.end_cep, end_logradouro = excluded.end_logradouro, end_numero = excluded.end_numero,
                   end_complemento = excluded.end_complemento, end_bairro = excluded.end_bairro, end_cidade = excluded.end_cidade,
                   end_cod_municipio = excluded.end_cod_municipio, end_uf = excluded.end_uf,
                   deficiencia = excluded.deficiencia, dependentes = excluded.dependentes,
                   pix_tipo = excluded.pix_tipo, pix_chave_cifrada = excluded.pix_chave_cifrada,
                   pix_consentimento_em = excluded.pix_consentimento_em, updated_at = now()
             where colaborador_dados_pessoais.tenant_id = excluded.tenant_id`);
          // O sinal da Escala, como o PUT dos dados pessoais: o domingo de folga das empregadas (CLT, art. 386) e a marca "Menor
          // de 18" pelo hoje da operação. Só grava o que muda (o carimbo faz a linha descer à loja).
          const domingoQuinzenal = domingoQuinzenalDe({ sexo: d.sexo });
          const menor18 = menorDe18(d.nascimento, hoje);
          await tx.execute(sql`
            insert into colaborador_regra_trabalho (id, tenant_id, domingo_quinzenal, menor_18)
            values (${a.colaborador_id}::uuid, ${a.tenant_id}::uuid, ${domingoQuinzenal}, ${menor18})
            on conflict (id) do update
               set domingo_quinzenal = excluded.domingo_quinzenal, menor_18 = excluded.menor_18, updated_at = now()
             where colaborador_regra_trabalho.tenant_id = excluded.tenant_id
               and (colaborador_regra_trabalho.domingo_quinzenal is distinct from excluded.domingo_quinzenal
                    or colaborador_regra_trabalho.menor_18 is distinct from excluded.menor_18)`);
          await tx.execute(sql`
            update admissao
               set dados_recebidos_em = clock_timestamp(), vt_quer = ${d.vt.quer}, vt_meios = ${JSON.stringify(d.vt.meios)}::jsonb,
                   termo_imagem_pedido = ${d.termoImagem}
             where id = ${a.id}::uuid and tenant_id = ${a.tenant_id}::uuid`);
          // A condução vai para as mesmas colunas que a pré-entrevista preenchia: a conta do vale lê de lá.
          if (d.vt.conducao && a.candidato_id)
            await tx.execute(sql`
              update candidato
                 set tempo_ate_loja = ${d.vt.conducao.tempo}, conducoes = ${d.vt.conducao.conducoes},
                     gasto_dia = ${d.vt.conducao.gastoCentavos}::int / 100.0, volta_noite = ${d.vt.conducao.volta}, atualizado_em = clock_timestamp()
               where id = ${a.candidato_id}::uuid and tenant_id = ${a.tenant_id}::uuid`);
          await registrarEventoDaAdmissao(tx, String(a.tenant_id), String(a.id), 'dados_recebidos', textoDosDados(nome, docs.length, !!d.pix));
          // A trava dos 18 anos de novo, agora com a data de nascimento: a conta mostra o bloqueio "idade".
          if (a.vaga_pede_18 === true && menor18) {
            await registrarEventoDaAdmissao(
              tx,
              String(a.tenant_id),
              String(a.id),
              'idade',
              `A vaga pede 18 anos ou mais e a data de nascimento diz ${idadeEmAnos(d.nascimento, hoje)} anos: a admissão não pode seguir`,
            );
          }
          await recalcularAdmissao(tx, String(a.tenant_id), String(a.id));
          await this.auditoria.registrarNaTransacao(tx, {
            tenantId: String(a.tenant_id),
            unidadeId: a.unidade_id ?? null,
            atorId: null,
            atorPerfil: null,
            tipo: 'pessoas',
            acao: 'admissao.dados_recebidos',
            entidadeTipo: 'admissao',
            entidadeId: String(a.id),
            // O QUE chegou, sem nenhum valor (LGPD): quantas fotos, se veio a chave e o termo de imagem pedido ou não.
            detalhe: { fotos: docs.length, chavePix: !!d.pix, termoImagem: d.termoImagem },
            origem: 'link',
          });
          return resposta;
        }),
      );
    } catch (e) {
      // A corrida com outro cadastro que gravou o mesmo CPF entre a conferência e a gravação (o índice único decide).
      if (cpfRepetido(e)) throw new ConflictException({ message: MSG_CPF_DA_LOJA, code: 'CPF_JA_CADASTRADO' });
      throw e;
    }
  }
}
