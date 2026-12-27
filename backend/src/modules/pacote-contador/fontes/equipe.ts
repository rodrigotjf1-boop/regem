// AS MUDANÇAS DA EQUIPE NO MÊS: quem entrou, quem saiu, quem passou da experiência, quem se afastou e quem tirou férias, com as datas. Do
// afastamento, só o primeiro dia e quantos são; do desligamento, o tipo. O motivo escrito de um e de outro não é lido aqui.
//
// O dia em que a rescisão foi paga é dos prazos das pessoas (`prazo_pessoa_evento`): quando eles entrarem, é uma leitura a mais em `lerSaidas`.
import { sql } from 'drizzle-orm';
import { diaCurto } from '../../../common/horario-da-data';
import { noFuso, noPeriodoAte } from '../../../common/fuso-sql';
import { VINCULOS_DE_EMPREGADO } from '../../colaborador/vinculo';
import { experienciaQueVale, SQL_JA_ADMITIDA_ANTES } from '../../contrato/experiencia';
import type { TipoDeDesligamento } from '../../desligamento/desligamento.regras';
import type { FatosEquipe, MudancaDaEquipe } from '../pacote.fatos';
import { primeiroDiaDoMes, somarDias, ultimoDiaDoMes } from '../pacote.prazos';
import { comMaiuscula, diaBr, quantos, type OndeFica } from '../pacote.textos';
import { daLoja, inteiro, ligada, linhas, lojaDe, noMes, texto, type Executor, type Lida, type Recorte } from './comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

const EM_CONTRATACAO: OndeFica = { texto: 'Pessoas › Contratação', rota: '/contratacao' };

/** O diarista e o autônomo também passam pela folha; quem presta serviço por empresa própria, não. */
const NA_FOLHA = [...VINCULOS_DE_EMPREGADO, 'diarista', 'autonomo'];
const VINCULO: Readonly<Record<string, string>> = {
  clt: 'CLT', clt_12x36: 'CLT 12x36', clt_5x2: 'CLT 5x2', horista: 'horista', intermitente: 'intermitente', diarista: 'diarista', autonomo: 'autônomo',
};
/** As palavras do cartão do desligamento em Pessoas. */
const SAIDA: Readonly<Record<TipoDeDesligamento, string>> = {
  sem_justa_causa: 'Dispensa sem justa causa', justa_causa: 'Justa causa', pedido_demissao: 'Pedido de demissão', acordo: 'Acordo entre as partes',
  experiencia: 'Fim do contrato de experiência',
};
const ORDEM: readonly MudancaDaEquipe['tipo'][] = ['entrou', 'saiu', 'experiencia', 'afastou', 'ferias'];

const juntar = (partes: readonly (string | null)[], com: string): string | null => partes.filter(Boolean).join(com) || null;

/** O cabeçalho de toda leitura daqui: a empresa, a loja de quem olha e só quem passa pela folha. */
const daEquipe = (r: Recorte) => sql`c.tenant_id = ${r.tenantId}::uuid and c.vinculo::text = any(${`{${NA_FOLHA.join(',')}}`}::text[]) ${daLoja('c.unidade_id', r)}`;
const pessoaDe = (r: Recorte, l: any): Pick<MudancaDaEquipe, 'pessoaId' | 'nome' | 'loja'> => ({ pessoaId: String(l.id), nome: String(l.nome).trim(), loja: lojaDe(r, l.loja) });

// ─── Quem entrou e quem passou da experiência ────────────────────────────────────────────────────────────────────────────

async function lerEntradas(ex: Executor, r: Recorte): Promise<MudancaDaEquipe[]> {
  const [de, ate] = [primeiroDiaDoMes(r.mes), ultimoDiaDoMes(r.mes)];
  const admissoes = linhas(await ex.execute(sql`
    select c.id::text as id, c.nome, c.unidade_id::text as loja, a.vinculo, a.funcao_nome as funcao, a.situacao, to_char(a.data_inicio, 'YYYY-MM-DD') as inicio,
           to_char(c.desligamento_data, 'YYYY-MM-DD') as saiu, ${SQL_JA_ADMITIDA_ANTES} as ja_admitida,
           (env.id is not null) as env_existe, coalesce(env.tem_chave, false) as env_tem_chave, env.experiencia as env_experiencia
      from admissao a
      join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
      left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
      left join lateral (
        select ce.id, (ce.conteudo ? 'experiencia') as tem_chave, ce.conteudo -> 'experiencia' as experiencia
          from contrato_envelope ce
         where ce.admissao_id = a.id and ce.tenant_id = a.tenant_id and ce.tipo = 'admissao' and ce.situacao not in ('cancelado', 'vencido')
         order by ce.created_at desc, ce.id limit 1) env on true
     where ${daEquipe(r)} and a.situacao <> 'encerrada' and a.data_inicio between ${somarDias(de, -92)}::date and ${ate}::date
     order by a.data_inicio, a.id`));

  const mudancas: MudancaDaEquipe[] = [];
  for (const l of admissoes) {
    const dela = pessoaDe(r, l);
    const experiencia = experienciaQueVale(l.vinculo, l.ja_admitida === true, l.inicio, l.env_existe === true ? (l.env_tem_chave === true ? { experiencia: l.env_experiencia } : {}) : undefined);
    if (l.inicio >= de) {
      const pronta = l.situacao === 'pronta';
      mudancas.push({
        ...dela, chave: `${dela.pessoaId}|entrou`, tipo: 'entrou', dia: l.inicio, texto: `Entrou em ${diaBr(l.inicio)}`,
        detalhe: juntar([texto(l.funcao), VINCULO[l.vinculo] ?? null, experiencia ? 'em experiência' : null], ', '),
        falta: pronta ? null : 'terminar a admissão', onde: pronta ? null : EM_CONTRATACAO,
      });
    }
    // A experiência que acabou depois de a pessoa sair não muda nada: a saída já está dita.
    const daExperiencia = (dia: string | undefined, escrito: string, detalhe: string): void => {
      if (dia && dia >= de && dia <= ate && (!l.saiu || l.saiu > dia))
        mudancas.push({ ...dela, chave: `${dela.pessoaId}|experiencia`, tipo: 'experiencia', dia, texto: escrito, detalhe, falta: null, onde: null });
    };
    daExperiencia(experiencia?.fimPrimeiro, 'Experiência renovada', `Vai até ${diaBr(experiencia?.fimProrrogado ?? de)}`);
    daExperiencia(experiencia?.fimProrrogado, 'Experiência terminada', 'O contrato segue sem data para acabar');
  }

  // Quem entrou só pelo cadastro. A loja que começou a usar a Escala neste mês cadastrou a equipe toda: ninguém ali é novo.
  const noCadastro = linhas(await ex.execute(sql`
    select c.id::text as id, c.nome, c.unidade_id::text as loja, c.vinculo::text as vinculo, f.nome as funcao,
           ${noFuso('c.created_at')}::date::text as dia
      from colaborador c
      left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
     where ${daEquipe(r)} and ${noMes('c.created_at', r.mes)} and coalesce(pa.nivel::text, f.categoria::text, 'execucao') <> 'presidente'
       and not exists (select 1 from admissao a where a.tenant_id = c.tenant_id and a.colaborador_id = c.id and a.situacao <> 'encerrada')
       and exists (select 1 from escala_alocacao ea where ea.tenant_id = c.tenant_id and ea.unidade_id = c.unidade_id and ea.data < ${de}::date)
       and exists (select 1 from escala_alocacao ea where ea.tenant_id = c.tenant_id and ea.colaborador_id = c.id and ea.deleted_at is null and ea.data <= ${ate}::date)
     order by c.created_at, c.id`));
  for (const l of noCadastro) {
    const dela = pessoaDe(r, l);
    mudancas.push({
      ...dela, chave: `${dela.pessoaId}|entrou`, tipo: 'entrou', dia: l.dia, texto: `No cadastro desde ${diaBr(l.dia)}`,
      detalhe: juntar([juntar([texto(l.funcao), VINCULO[l.vinculo] ?? null], ', '), 'O Regem não tem o primeiro dia de trabalho'], '. '), falta: null, onde: null,
    });
  }
  return mudancas;
}

// ─── Quem saiu ───────────────────────────────────────────────────────────────────────────────────────────────────────────

async function lerSaidas(ex: Executor, r: Recorte): Promise<MudancaDaEquipe[]> {
  const [de, ate] = [primeiroDiaDoMes(r.mes), ultimoDiaDoMes(r.mes)];
  const saidas = linhas(await ex.execute(sql`
    select c.id::text as id, c.nome, c.unidade_id::text as loja, f.nome as funcao, c.desligamento_tipo::text as tipo,
           to_char(c.desligamento_data, 'YYYY-MM-DD') as dia, to_char(c.aviso_inicio, 'YYYY-MM-DD') as aviso,
           ${noFuso('c.deleted_at')}::date::text as excluida
      from colaborador c left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
     where ${daEquipe(r)}
       and (c.desligamento_data between ${de}::date and ${ate}::date
         or (c.desligamento_data is null and c.deleted_at is not null and ${noMes('c.deleted_at', r.mes)}
             and (exists (select 1 from ponto_marcacao m where m.tenant_id = c.tenant_id and m.colaborador_id = c.id and ${noPeriodoAte('m.marcado_em', `${somarDias(de, -30)} 00:00:00`, null)})
               or exists (select 1 from escala_alocacao ea where ea.tenant_id = c.tenant_id and ea.colaborador_id = c.id and ea.data between ${somarDias(de, -30)}::date and ${ate}::date))))
     order by c.nome, c.id`));
  return saidas.map((l): MudancaDaEquipe => {
    const dela = pessoaDe(r, l);
    const base = { ...dela, chave: `${dela.pessoaId}|saiu`, tipo: 'saiu' as const, falta: null, onde: null };
    const funcao = texto(l.funcao);
    if (!l.dia) return { ...base, dia: l.excluida, texto: `Saiu do cadastro em ${diaBr(l.excluida)}`, detalhe: juntar([funcao, 'O desligamento não foi registrado'], '. ') };
    return {
      ...base, dia: l.dia, texto: `Saiu em ${diaBr(l.dia)}`,
      detalhe: juntar([funcao, SAIDA[l.tipo as TipoDeDesligamento] ?? null, l.aviso ? `Aviso trabalhado desde ${diaBr(l.aviso)}` : null], '. '),
    };
  });
}

// ─── Quem ficou fora ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Os afastamentos anotados e as férias da Escala que tocam o mês, inteiros: o que começou antes ou acaba depois vai com as duas datas. */
async function lerAusencias(ex: Executor, r: Recorte): Promise<MudancaDaEquipe[]> {
  const [de, ate] = [primeiroDiaDoMes(r.mes), ultimoDiaDoMes(r.mes)];
  const lidas = linhas(await ex.execute(sql`
    select c.id::text as id, c.nome, c.unidade_id::text as loja, x.tipo, to_char(x.dia, 'YYYY-MM-DD') as dia, x.dias
      from colaborador c
      join (select 'afastou' as tipo, p.colaborador_id, p.primeiro_dia as dia, p.dias from ponto_afastamento p where p.tenant_id = ${r.tenantId}::uuid
            union all
            select 'ferias', d.colaborador_id, d.data, coalesce(d.data_fim, d.data) - d.data + 1 from dia_especial d
             where d.tenant_id = ${r.tenantId}::uuid and d.tipo = 'ferias' and d.colaborador_id is not null and d.deleted_at is null) x on x.colaborador_id = c.id
     where ${daEquipe(r)} and x.dia <= ${ate}::date and x.dia + x.dias::int - 1 >= ${de}::date
     order by x.dia, c.id`));
  const dia = (d: string): string => (d.slice(0, 4) === r.mes.slice(0, 4) ? diaCurto(d) : diaBr(d));
  return lidas.map((l): MudancaDaEquipe => {
    const [dela, dias] = [pessoaDe(r, l), inteiro(l.dias)];
    const volta = somarDias(l.dia, dias - 1);
    return {
      ...dela, chave: `${dela.pessoaId}|${l.tipo}|${l.dia}`, tipo: l.tipo, dia: l.dia, falta: null, onde: null,
      texto: `${l.tipo === 'ferias' ? 'Férias' : 'Afastamento'} de ${quantos(dias, 'dia', 'dias')}`,
      detalhe: comMaiuscula(dias === 1 ? `em ${dia(l.dia)}` : `de ${dia(l.dia)} a ${dia(volta)}`),
    };
  });
}

export async function lerEquipe(ex: Executor, r: Recorte): Promise<Lida<FatosEquipe>> {
  const mudancas = [...(await lerEntradas(ex, r)), ...(await lerSaidas(ex, r)), ...(await lerAusencias(ex, r))];
  const pos = (m: MudancaDaEquipe): number => ORDEM.indexOf(m.tipo);
  return ligada({ mudancas: mudancas.sort((a, b) => pos(a) - pos(b) || a.dia.localeCompare(b.dia) || a.nome.localeCompare(b.nome, 'pt-BR') || a.chave.localeCompare(b.chave)) });
}
