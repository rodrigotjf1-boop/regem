import { ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataDaLoja } from '../../common/data-da-loja';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { diaUtilDoPrazo, SITUACAO_EFETIVA } from './convocacao.service';
import { RespostaDaConvocacaoDto } from './dto/convocacao.dto';
import { RespostaDaOfertaDto, lerPelaPorta } from './dto/oferta.dto';
import { codigoTemFormato, hashDoCodigo, lojaParaOTrabalhador } from './link-do-trabalhador';
import { responderConvocacao } from './resposta-da-convocacao';
import { responderOferta } from './resposta-da-oferta';
import { detalheNaPagina, diaCurto, funcaoNaFrase, horarioCurto, situacaoNaPagina } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PÁGINA DO TRABALHADOR (frente 3 da contratação; protótipo, aba "Convocação", seção 6; a página `/t/<código>`). O
// trabalhador não tem login: a prova é o código do link que chegou no WhatsApp dele (só o sha256 fica no banco; vale 7 dias,
// conferido pela hora do BANCO — V144). A página mostra SÓ o que é da pessoa do link (V79): as convocações (a que espera a
// resposta, as aceitas do dia da loja em diante e as do mês) com o "Aceito" / "Não aceito", e os turnos oferecidos sem
// resposta, do dia da loja em diante, com o "Posso" / "Não posso".
//
// Código fora do formato (nem consulta o banco), errado, vencido, ou o aviso/a convocação de outra pessoa: a MESMA resposta,
// 404 `{ vencido: true }` — a página mostra "Este link venceu" e ninguém descobre se o código existe.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Quantas convocações a página mostra (a que espera vem primeiro). */
const CONVOCACOES_NA_PAGINA = 50;

/** A resposta do link errado, vencido ou de outra pessoa (a mesma para todos os casos). */
function vencido(): NotFoundException {
  return new NotFoundException({ message: 'Este link venceu.', vencido: true });
}

interface LinkVivo {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  colaboradorId: string;
  primeiroNome: string;
}

@Injectable()
export class TrabalhadorPublicoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  /** O link do código, no prazo (a hora do banco), com a pessoa viva da mesma empresa. Nulo = a resposta de "vencido". */
  private async peloCodigo(codigo: unknown): Promise<LinkVivo | null> {
    if (!codigoTemFormato(codigo)) return null;
    const [l] = linhas(
      await this.db.execute(sql`
        select l.id::text as id, l.tenant_id::text as tenant_id, l.unidade_id::text as unidade_id,
               l.colaborador_id::text as colaborador_id,
               split_part(btrim(coalesce(nullif(btrim(dp.nome_social), ''), c.nome, '')), ' ', 1) as primeiro_nome
          from trabalhador_link l
          join colaborador c on c.id = l.colaborador_id and c.tenant_id = l.tenant_id and c.deleted_at is null
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where l.codigo_hash = ${hashDoCodigo(codigo)} and l.vence_em > now()`),
    );
    if (!l) return null;
    return {
      id: String(l.id),
      tenantId: String(l.tenant_id),
      unidadeId: l.unidade_id ? String(l.unidade_id) : null,
      colaboradorId: String(l.colaborador_id),
      primeiroNome: String(l.primeiro_nome ?? '').trim(),
    };
  }

  /** GET /publico/trabalhador/:codigo — a loja, o primeiro nome, as convocações e os turnos oferecidos ainda sem resposta. */
  async ver(codigo: unknown) {
    const link = await this.peloCodigo(codigo);
    if (!link) throw vencido();
    // A 1ª abertura fica anotada (só a 1ª: a gravação é condicional).
    await this.db.execute(sql`
      update trabalhador_link set usado_em = clock_timestamp() where id = ${link.id}::uuid and usado_em is null`);
    const hoje = await dataDaLoja(this.db, link.tenantId, link.unidadeId);
    const inicioDoMes = `${hoje.slice(0, 7)}-01`;
    const ofertas = linhas(
      await this.db.execute(sql`
        select av.id::text as id, to_char(e.data, 'YYYY-MM-DD') as data,
               to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
               to_char(coalesce(e.hora_fim_override, t.hora_fim), 'HH24:MI') as fim,
               coalesce(f.nome, et.sigla) as funcao
          from turno_oferecido_aviso av
          join turno_oferecido o on o.id = av.turno_oferecido_id and o.tenant_id = av.tenant_id
          join escala_alocacao e on e.id = o.escala_alocacao_id and e.tenant_id = o.tenant_id
          join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id
          join etiqueta et on et.id = e.etiqueta_id and et.tenant_id = e.tenant_id
          left join funcao f on f.id = et.funcao_id and f.tenant_id = e.tenant_id
         where av.tenant_id = ${link.tenantId}::uuid and av.colaborador_id = ${link.colaboradorId}::uuid
           and av.resposta is null
           and e.deleted_at is null and e.colaborador_id is null and e.status = 'ativa'
           and e.data >= ${hoje}::date
           ${link.unidadeId ? sql`and av.unidade_id = ${link.unidadeId}::uuid` : sql``}
         order by e.data, 3, av.id`),
    );
    // As convocações da pessoa do link (V79), nesta loja: a que espera a resposta (no prazo), as aceitas do dia da loja em
    // diante e as do 1º dia do mês em diante. A situação é a que vale agora (o prazo que passou já é "sem resposta").
    const convocacoes = linhas(
      await this.db.execute(sql`
        select x.* from (
          select c.id::text as id, to_char(c.data, 'YYYY-MM-DD') as data, to_char(c.hora_inicio, 'HH24:MI') as inicio,
                 to_char(c.hora_fim, 'HH24:MI') as fim, to_char(c.pausa_inicio, 'HH24:MI') as pausa_inicio,
                 to_char(c.pausa_fim, 'HH24:MI') as pausa_fim, c.funcao_nome, c.hora_dia_centavos,
                 ${SITUACAO_EFETIVA} as situacao,
                 to_char(c.prazo_resposta_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as prazo,
                 to_char(c.respondida_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as respondida_em,
                 u.timezone as fuso, c.hora_inicio as ordem_hora
            from convocacao c
            join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
           where c.tenant_id = ${link.tenantId}::uuid and c.colaborador_id = ${link.colaboradorId}::uuid
             ${link.unidadeId ? sql`and c.unidade_id = ${link.unidadeId}::uuid` : sql``}
             and (c.situacao in ('enviando', 'esperando')
                  or (c.situacao = 'aceita' and c.data >= ${hoje}::date)
                  or c.data >= ${inicioDoMes}::date)
        ) x
        order by (x.situacao = 'esperando') desc, x.data, x.ordem_hora, x.id
        limit ${CONVOCACOES_NA_PAGINA}`),
    );
    return {
      loja: await lojaParaOTrabalhador(this.db, link.tenantId, link.unidadeId),
      primeiroNome: link.primeiroNome,
      convocacoes: convocacoes.map((c) => {
        const dia = diaCurto(String(c.data));
        const horario = horarioCurto(String(c.inicio), String(c.fim));
        const funcao = funcaoNaFrase(c.funcao_nome);
        const situacao = String(c.situacao);
        const fuso = c.fuso ? String(c.fuso) : null;
        const prazo = c.prazo ? new Date(String(c.prazo)) : null;
        return {
          id: String(c.id),
          data: String(c.data),
          dia,
          horario,
          funcao,
          texto: `${dia}, ${horario} · ${funcao}`,
          detalhe: detalheNaPagina({
            pausaInicio: c.pausa_inicio ? String(c.pausa_inicio) : null,
            pausaFim: c.pausa_fim ? String(c.pausa_fim) : null,
            horaDiaCentavos: c.hora_dia_centavos == null ? null : Number(c.hora_dia_centavos),
          }),
          situacao,
          situacaoTexto: situacaoNaPagina(
            situacao,
            c.respondida_em ? new Date(String(c.respondida_em)) : null,
            diaUtilDoPrazo(prazo, fuso),
            fuso,
          ),
          podeResponder: situacao === 'esperando',
        };
      }),
      ofertas: ofertas.map((o) => {
        const dia = diaCurto(String(o.data));
        const horario = horarioCurto(String(o.inicio), String(o.fim));
        const funcao = funcaoNaFrase(o.funcao);
        return { id: String(o.id), data: String(o.data), dia, horario, funcao, texto: `${dia}, ${horario} · ${funcao}` };
      }),
    };
  }

  /**
   * POST /publico/trabalhador/:codigo/ofertas/:id — o "Posso" / "Não posso" pela página. A mesma gravação do botão do
   * WhatsApp (`responderOferta`): a 2ª resposta devolve a 1ª; o turno que não está mais em aberto recusa com 409.
   */
  async responder(codigo: unknown, avisoId: unknown, corpo: unknown) {
    if (!codigoTemFormato(codigo) || typeof avisoId !== 'string' || !UUID.test(avisoId)) throw vencido();
    const { resposta } = lerPelaPorta(RespostaDaOfertaDto, corpo);
    const link = await this.peloCodigo(codigo);
    if (!link) throw vencido();
    const r = await responderOferta(this.db, {
      tenantId: link.tenantId,
      colaboradorId: link.colaboradorId,
      avisoId: avisoId.toLowerCase(),
      resposta,
      origem: 'pagina',
    });
    if (r.estado === 'nao_achou') throw vencido();
    if (r.estado === 'encerrada') throw new ConflictException({ message: 'Este turno não está mais em aberto.', code: 'OFERTA_ENCERRADA' });
    return { estado: r.estado, resposta: r.resposta, texto: r.frase };
  }

  /**
   * POST /publico/trabalhador/:codigo/convocacoes/:id — o "Aceito" / "Não aceito" pela página. A MESMA gravação do botão do
   * WhatsApp (`responderConvocacao`, V169): a convocação só é achada com o id, a empresa e a pessoa do link juntos, numa
   * instrução; a 2ª resposta devolve a frase da 1ª; o prazo que passou e o turno desmarcado devolvem a frase deles (200: a
   * página mostra o texto e tira os botões).
   */
  async responderConvocacao(codigo: unknown, convocacaoId: unknown, corpo: unknown) {
    if (!codigoTemFormato(codigo) || typeof convocacaoId !== 'string' || !UUID.test(convocacaoId)) throw vencido();
    const { resposta } = lerPelaPorta(RespostaDaConvocacaoDto, corpo);
    const link = await this.peloCodigo(codigo);
    if (!link) throw vencido();
    const r = await responderConvocacao(this.db, {
      tenantId: link.tenantId,
      colaboradorId: link.colaboradorId,
      convocacaoId: convocacaoId.toLowerCase(),
      resposta,
      origem: 'pagina',
      auditoria: this.auditoria ?? null,
    });
    if (r.estado === 'nao_achou') throw vencido();
    return { estado: r.estado, situacao: r.situacao, texto: r.frase };
  }
}
