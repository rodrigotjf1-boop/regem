import { sql } from 'drizzle-orm';
import { fusoValido } from '../../common/dia-util';
import { nomeacaoAte } from './contas-da-loja';
import { diaBr, minuscula } from './frases-da-saude';
import { NOME_DO_EXAME, PALAVRAS_DO_TREINO, PARTES_DO_CORPO, type ComOEquipamento, type ParteDoCorpo, type TipoDeExame, type Treino } from './regras-da-saude';
import { linhas, type Executor } from './saude-trabalho.comum';
import { semRepetir, sqlDosExames } from './saude-trabalho.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A SAÚDE E SEGURANÇA TEM DE UMA PESSOA, já em frases ditas a ela: é o que vai na cópia dos dados que ela mesma pede
// (`dados-da-loja/copia-da-equipe.ts`). Vai tudo o que está anotado e vale, também o do contrato anterior. O que foi desfeito não valeu, e o
// nome de quem ensinou, de quem anotou, de quem viu e de quem mandou é de outra pessoa: não vai.
//
// Do acidente vai o que a ficha tem dela. O que falhou é da loja, e não vai. Quem pede sem poder ver os acidentes (`comAcidentes` falso) nem os lê:
// quem escreve a cópia diz que eles ficam de fora, havendo ou não.

export interface LinhaDela {
  /** O dia, "10/02/2027". */
  forte: string;
  texto: string;
}
export interface OQueEDela {
  exames: LinhaDela[];
  /** O horário pedido à clínica. */
  pedidos: LinhaDela[];
  mudancas: LinhaDela[];
  treinos: LinhaDela[];
  entregas: LinhaDela[];
  /** Quantas fotos de papel que ela assinou. */
  fotos: number;
  /** Cada vez que a loja a nomeou pessoa da prevenção de acidentes. */
  nomeacoes: LinhaDela[];
  /** Os acidentes de trabalho. Vazio também quando quem pediu não os vê. */
  acidentes: LinhaDela[];
}

export async function lerOQueEDela(ex: Executor, tenantId: string, colaboradorId: string, fuso: string | null, comAcidentes: boolean): Promise<OQueEDela> {
  const [t, z] = [sql`${tenantId}::uuid`, fusoValido(fuso)];
  const dela = sql`x.tenant_id = ${t} and x.colaborador_id = ${colaboradorId}::uuid`;
  const quandoConfirmou = sql`to_char(x.confirmado_em at time zone ${z}, 'DD/MM/YYYY') as confirmou, x.confirmado_como as como`;
  const confirmou = sql`${quandoConfirmou}, (p.id is not null) as foto`;
  const ler = async (consulta: ReturnType<typeof sql>): Promise<any[]> => linhas(await ex.execute(consulta));

  const exames = semRepetir((await ler(sqlDosExames(t, sql`${colaboradorId}::uuid`))).map((l) => ({ dia: String(l.dia), tipo: (l.tipo ?? null) as TipoDeExame | null, pode: l.pode as boolean | null })));
  const treinos = await ler(sql`
    select to_char(x.dia, 'YYYY-MM-DD') as dia, x.treino, ${confirmou} from sst_treino x left join sst_papel p on p.treino_id = x.id and p.tenant_id = x.tenant_id
     where ${dela} and x.desfeito_em is null and x.dia is not null order by x.dia, x.ordem`);
  const entregas = await ler(sql`
    select to_char(x.dia, 'YYYY-MM-DD') as dia, x.peca, x.ca, x.quantidade, ${confirmou} from sst_entrega x left join sst_papel p on p.entrega_id = x.id and p.tenant_id = x.tenant_id
     where ${dela} and x.desfeito_em is null order by x.dia, x.ordem`);
  const mudancas = await ler(sql`
    select to_char(x.dia, 'YYYY-MM-DD') as dia, f.nome from sst_mudanca x left join funcao f on f.id = x.funcao_id and f.tenant_id = x.tenant_id
     where ${dela} and x.desfeito_em is null order by x.dia, x.ordem`);
  const pedidos = await ler(sql`
    select to_char(x.mandado_em at time zone ${z}, 'YYYY-MM-DD') as dia, to_char(x.para_o_dia, 'YYYY-MM-DD') as para, x.clinica from sst_marcacao x where ${dela} order by x.ordem`);
  const nomeacoes = await ler(sql`
    select to_char(x.de, 'YYYY-MM-DD') as dia, to_char(x.treino_em, 'YYYY-MM-DD') as treino, u.nome as loja, ${quandoConfirmou}
      from sst_nomeacao x join unidade u on u.id = x.unidade_id and u.tenant_id = x.tenant_id where ${dela} and x.desfeito_em is null order by x.de, x.ordem`);
  const acidentes = !comAcidentes ? [] : await ler(sql`
    select to_char(x.dia, 'YYYY-MM-DD') as dia, to_char(x.hora, 'HH24:MI') as hora, x.onde, x.fazia, x.parte, x.atendida, x.atendida_onde, to_char(x.atendida_hora, 'HH24:MI') as atendida_hora,
           x.equipamento, x.numero, to_char(x.comunicado_em, 'YYYY-MM-DD') as comunicado, u.nome as loja
      from sst_acidente x join unidade u on u.id = x.unidade_id and u.tenant_id = x.tenant_id where ${dela} and x.desfeito_em is null order by x.dia, x.ordem`);

  return {
    exames: exames.map((e) => ({
      forte: diaBr(e.dia), texto: `Exame${e.tipo ? ` ${NOME_DO_EXAME[e.tipo]}` : ''}.${e.pode === null ? '' : ` No papel: ${e.pode ? 'pode' : 'não pode'} trabalhar na função.`}`,
    })),
    pedidos: pedidos.map((x) => ({ forte: diaBr(x.dia), texto: `Horário pedido à ${x.clinica}, para ${diaBr(x.para)}.` })),
    mudancas: mudancas.map((x) => ({ forte: diaBr(x.dia), texto: `Mudança para ${minuscula(String(x.nome ?? '').trim() || 'outra função')}.` })),
    treinos: treinos.map((x) => ({ forte: diaBr(x.dia), texto: `${PALAVRAS_DO_TREINO[x.treino as Treino].nome}. ${aConfirmacao(x)}` })),
    entregas: entregas.map((x) => ({
      forte: diaBr(x.dia), texto: `${String(x.peca).trim()}${Number(x.quantidade) > 1 ? `, ${x.quantidade} unidades` : ''}.${x.ca ? ` CA ${x.ca}.` : ''} ${aConfirmacao(x)}`,
    })),
    fotos: [...treinos, ...entregas].filter((x) => x.foto).length,
    nomeacoes: nomeacoes.map((x) => ({
      forte: diaBr(x.dia),
      texto: `Pessoa da prevenção de acidentes, ${String(x.loja).trim()}, até ${diaBr(nomeacaoAte({ de: x.dia }))}.${x.treino ? ` Curso de 12 horas em ${diaBr(x.treino)}.` : ''} ${aConfirmacao(x)}`,
    })),
    acidentes: acidentes.map((x) => ({ forte: diaBr(x.dia), texto: oAcidente(x) })),
  };
}

const COM_O_EQUIPAMENTO_DELA: Record<ComOEquipamento, string> = {
  estava: 'Estava com o equipamento de proteção', sem: 'Estava sem o equipamento de proteção', nao_sei: 'A loja não sabe se estava com o equipamento de proteção',
};
/** A ficha do acidente, dita a ela. Só o que alguém respondeu. */
function oAcidente(x: any): string {
  const atendimento = [x.atendida_onde, x.atendida_hora && `às ${x.atendida_hora}`].filter(Boolean).join(', ');
  return [
    `${String(x.loja).trim()}${x.hora ? `, às ${x.hora}` : ''}`,
    x.onde && `Onde: ${x.onde}`,
    x.fazia && `O que você fazia: ${x.fazia}`,
    x.parte && `Parte do corpo: ${minuscula(PARTES_DO_CORPO[x.parte as ParteDoCorpo])}`,
    x.atendida === null ? '' : x.atendida ? `Atendimento: ${atendimento || 'sim'}` : 'Sem atendimento',
    x.equipamento && COM_O_EQUIPAMENTO_DELA[x.equipamento as ComOEquipamento],
    x.numero ? `Número da comunicação: ${x.numero}, de ${diaBr(x.comunicado)}` : 'A loja ainda não tem o número da comunicação',
  ].filter(Boolean).map((t) => `${String(t).trim().replace(/[.\s]+$/, '')}.`).join(' ');
}

const aConfirmacao = (x: { confirmou: string | null; como: string | null }): string =>
  !x.confirmou ? 'Falta você confirmar.' : x.como === 'papel' ? `Você assinou no papel, guardado em ${x.confirmou}.` : `Você confirmou em ${x.confirmou}.`;
