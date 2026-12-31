import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import { diaDe, emMs, horaDe, instante, lerAjustes, linhas, listaPg, type Loja } from './vagas-em-ordem.comum';
import { asDaVaga, fichasDas, horariosDas, paraChamar, vagasDas } from './vagas-em-ordem.leitura';
import { nomesCurtos } from './vagas-na-conversa';
import { diaEscrito, esperaResposta } from './vagas.contas';

// O QUE AS VAGAS EM ORDEM TÊM PARA AVISAR (CV5). Só leitura, sem conhecer o Mister: quem decide a hora, o texto e para quem vai são as regras dos avisos.
// Três fatos: gente esperando resposta há mais dias que o ajuste, a pessoa que escolheu o horário, e a que avisou que não pode ir.

type DaVaga = { tenantId: string; loja: Loja; vaga: string };
export type FatoDaVaga = DaVaga &
  (
    | {
        de: 'espera'; vagaId: string;
        /** O ajuste: "avisar de ficha sem resposta há N dias". */
        dias: number;
        esperam: number;
        fichas: number;
        prontas: number;
        comEntrevista: number;
        /** Quem espera resposta, pelo id da ficha: é por ele que o aviso sabe se há alguém de quem ainda não falou. */
        quem: string[];
        /** Os primeiros nomes de quem falta chamar, na ordem da tela. */
        chamar: string[];
        /** Os dias dos horários ainda livres, sem repetir. */
        diasLivres: string[];
        livres: number;
      }
    | { de: 'escolheu'; conviteId: string; nome: string; quando: string; dia: string; inicio: number; convidou: string | null }
    | { de: 'nao_pode'; conviteId: string; nome: string; convidou: string | null }
  );
export interface VagasLidas {
  fatos: FatoDaVaga[];
  /** As empresas em que a leitura falhou: os avisos abertos delas ficam como estão. */
  naoLidas: string[];
}

/** Por quanto tempo a escolha e o "não posso ir" ainda são novidade. */
const HORAS_DA_NOVIDADE = 24;

export async function vagasParaAvisar(
  db: DrizzleDB,
  ativoNasLojas: (tenantId: string, lojas: string[], modulo: string) => Promise<Map<string, boolean>>,
  empresas: readonly string[] | null,
  agora: Date,
  aoFalhar: (tenantId: string, e: unknown) => void,
): Promise<VagasLidas> {
  // Só onde há vaga aberta e alguém ligado ao Mister para receber.
  const donos: { tenantId: string }[] = linhas(await db.execute(sql`
    select distinct v.tenant_id::text as "tenantId" from vaga_aberta v join empresa e on e.id = v.tenant_id and e.deleted_at is null
     where v.fechada_em is null ${empresas ? sql`and v.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
       and exists (select 1 from mister_vinculo g where g.tenant_id = v.tenant_id and g.ligado_em is not null and g.telefone is not null)
     order by 1`));
  const r: VagasLidas = { fatos: [], naoLidas: [] };
  await porEmpresaComLimite(donos, EMPRESAS_EM_PARALELO, async ({ tenantId }) => {
    try {
      r.fatos.push(...(await daEmpresa(db, ativoNasLojas, tenantId, agora)));
    } catch (e) {
      r.naoLidas.push(tenantId);
      aoFalhar(tenantId, e);
    }
  });
  return r;
}

async function daEmpresa(db: DrizzleDB, ativoNasLojas: Parameters<typeof vagasParaAvisar>[1], tenantId: string, agora: Date): Promise<FatoDaVaga[]> {
  const todas: Loja[] = linhas(await db.execute(sql`
    select id::text as id, nome, timezone as fuso from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`)).map((l) => ({ id: l.id, nome: String(l.nome ?? ''), fuso: l.fuso ?? null }));
  const ligadas = await ativoNasLojas(tenantId, todas.map((l) => l.id), MODULO_VAGAS);
  const lojas = todas.filter((l) => ligadas.get(l.id));
  const { vagas } = await vagasDas(db, tenantId, lojas);
  if (!vagas.length) return [];
  const { peso, diasSemResposta } = await lerAjustes(db, tenantId);
  const fichas = await fichasDas(db, tenantId, lojas, diaDe(agora.getTime(), null), diasSemResposta);
  const horarios = await horariosDas(db, tenantId, lojas, agora);
  const curtos = nomesCurtos(fichas.map((f) => ({ id: f.id, nome: f.nome })));

  const esperas = vagas.flatMap((v): FatoDaVaga[] => {
    const ordem = asDaVaga(fichas, v, peso);
    const quem = ordem.filter((o) => esperaResposta(o.ficha.andamento)).map((o) => o.ficha.id);
    if (!quem.length) return [];
    const livres = horarios.filter((h) => h.lojaId === v.loja.id && !h.quem);
    return [{
      de: 'espera', tenantId, loja: v.loja, vaga: v.nome, vagaId: v.id, dias: diasSemResposta, esperam: quem.length, quem, fichas: ordem.length,
      prontas: ordem.filter((o) => o.conta.situacao === 'ver').length,
      comEntrevista: ordem.filter((o) => o.ficha.entrevista).length, chamar: paraChamar(ordem).map((o) => curtos.get(o.ficha.id)!), livres: livres.length,
      diasLivres: [...new Set(livres.map((h) => diaEscrito(h.dia)))],
    }];
  });

  // A escolha vale enquanto a conversa não começou; o "não posso", enquanto ninguém convidou a pessoa de novo.
  const desde = instante(agora.getTime() - HORAS_DA_NOVIDADE * 3_600_000);
  const novidades = linhas(await db.execute(sql`
    select k.id::text as id, k.vaga_id::text as "vagaId", k.unidade_id::text as "lojaId", k.criado_por::text as convidou, c.id::text as "candidatoId", c.nome,
           ${emMs(sql`h.inicio`)} as inicio, k.nao_pode_em is not null as "naoPode"
      from entrevista_convite k join candidato c on c.id = k.candidato_id and c.tenant_id = k.tenant_id and c.situacao = 'entrevista'
      left join entrevista_horario h on h.convite_id = k.id and h.tenant_id = k.tenant_id and h.cancelado_em is null
     where k.tenant_id = ${tenantId}::uuid
       and ((k.escolheu_em > ${desde} and k.encerrado_em is null and h.inicio > ${instante(agora.getTime())})
         or (k.nao_pode_em > ${desde} and not exists (select 1 from entrevista_convite d where d.candidato_id = k.candidato_id and d.tenant_id = k.tenant_id and d.criado_em > k.criado_em)))
     order by coalesce(k.nao_pode_em, k.escolheu_em), k.id`)).flatMap((k): FatoDaVaga[] => {
    const loja = lojas.find((l) => l.id === k.lojaId);
    if (!loja) return [];
    const da = { tenantId, loja, vaga: vagas.find((v) => v.id === k.vagaId)?.nome ?? '', conviteId: k.id, nome: curtos.get(k.candidatoId) ?? 'A pessoa', convidou: k.convidou ?? null };
    if (k.naoPode) return [{ ...da, de: 'nao_pode' }];
    const dia = diaDe(k.inicio, loja.fuso);
    return [{ ...da, de: 'escolheu', dia, inicio: Number(k.inicio), quando: `${diaEscrito(dia)}, às ${horaDe(k.inicio, loja.fuso)}` }];
  });
  return [...novidades, ...esperas];
}
