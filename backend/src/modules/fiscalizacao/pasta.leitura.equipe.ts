import { sql } from 'drizzle-orm';
import { escreverXlsxComFolhas } from '../../common/escrever-planilha';
import { gerarFolha } from '../dados-da-loja/copia-pdf';
import { dataInteira } from '../dados-da-loja/dados.frases';
import { lerRecorte } from '../pacote-contador/fontes/comum';
import { type EspelhoDaPessoa, lerCartoes, lerPonto } from '../pacote-contador/fontes/ponto';
import { diaDaSemana } from '../perfil-cliente/calendario-regra';
import { gerarEspelhoPontoPdf } from '../ponto/espelho-pdf';
import { ultimoExame } from '../saude-trabalho/contas-da-saude';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { type EquipeDaSaude, lerEquipeDaSaude } from '../saude-trabalho/saude-trabalho.leitura';
import { linhas } from './fiscalizacao.comum';
import type { FatoEquipamento, FatoEscala, FatoExames, FatoPonto } from './pasta.fatos';
import { type Alvo, type ArquivoDaPasta, type Colhido, PDF, XLSX, umaVez, umArquivo } from './pasta.leitura.comum';
import { mesesDo } from './pasta.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE É DA EQUIPE (QF3): o ponto como o espelho o mostra, com a batida que falta; a escala, que aqui é só lida; o equipamento entregue; e, do exame, só a data. O
// motivo de falta e de afastamento não sai de lugar nenhum daqui, e o papel do exame também não.

// ── o ponto ─────────────────────────────────────────────────────────────────────────────────

/** O espelho é do mês inteiro, como o da tela: cortado no meio, os totais dele seriam de outro documento. */
export async function lerOPonto(a: Alvo): Promise<Colhido<FatoPonto>> {
  const { ponto, oficial } = a.pecas;
  if (!ponto || !oficial) return { nao: 'nao_li' };
  const { de, ate } = a.periodo;
  const pessoas = new Set<string>();
  const incompletos = new Map<string, { id: string; nome: string; dias: string[] }>();
  const folhas: { mes: string; pessoas: EspelhoDaPessoa[] }[] = [];
  let pelaSecullum = false;
  for (const mes of mesesDo(a.periodo)) {
    const r = await lerRecorte(a.ex, { tenantId: a.tenantId, mes, hoje: a.hoje, loja: a.loja.id });
    if (!r) continue;
    const lido = await lerPonto(a.ex, r, ponto, await lerCartoes(a.ex, oficial, r));
    if (!lido.parte.ligada) continue;
    const f = lido.parte.fatos;
    pelaSecullum ||= f.naSecullum.length > 0;
    for (const p of f.pessoas) {
      const dias = p.incompletos.map((x) => x.dia).filter((d) => d >= de && d <= ate);
      if (!dias.length) continue;
      const ja = incompletos.get(p.id) ?? { id: p.id, nome: p.nome, dias: [] };
      incompletos.set(p.id, { ...ja, dias: [...new Set([...ja.dias, ...dias])].sort() });
    }
    const dela = (lido.detalhe ?? []).filter((e) => e.espelho.dias.some((d) => d.data >= de && d.data <= ate));
    dela.forEach((e) => pessoas.add(e.id));
    if (dela.length) folhas.push({ mes, pessoas: dela });
  }
  if (!pessoas.size && !pelaSecullum) return { nao: 'nada' };
  return {
    v: { de, ate, pessoas: pessoas.size, incompletos: [...incompletos.values()].sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR')), ...(pelaSecullum ? { pelaSecullum } : {}) },
    marca: folhas.map((f) => [f.mes, f.pessoas.map((p) => [p.id, p.espelho.dias])]),
    arquivos: async (quer) => {
      if (!quer('ponto')) return [];
      const l: ArquivoDaPasta[] = [];
      for (const f of folhas) {
        const bytes = await gerarEspelhoPontoPdf({ empresa: a.loja.nome, competencia: `${f.mes}-01`, colaboradores: f.pessoas.map(({ nome, matricula, funcao, espelho }) => ({ nome, matricula, funcao, espelho })) });
        l.push(umArquivo({ chave: 'ponto', mime: PDF, bytes }, `Ponto ${f.mes}`, 'pdf'));
      }
      return l;
    },
  };
}

// ── a escala, só lida ───────────────────────────────────────────────────────────────────────

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** A grade como ficou, com as trocas. Nada daqui grava na Escala. */
export async function lerAEscala(a: Alvo): Promise<Colhido<FatoEscala>> {
  const { de, ate } = a.periodo;
  const l = linhas(
    await a.ex.execute(sql`
      select ea.data::text as dia, c.id::text as pessoa, btrim(c.nome) as nome, btrim(t.nome) as turno, to_char(coalesce(ea.hora_inicio_override, t.hora_inicio), 'HH24:MI') as entra,
             to_char(coalesce(ea.hora_fim_override, t.hora_fim), 'HH24:MI') as sai
        from escala_alocacao ea join turno t on t.id = ea.turno_id and t.tenant_id = ea.tenant_id join colaborador c on c.id = ea.colaborador_id and c.tenant_id = ea.tenant_id
       where ea.tenant_id = ${a.tenantId}::uuid and ea.unidade_id = ${a.loja.id}::uuid and ea.deleted_at is null and ea.status = 'ativa' and ea.data between ${de}::date and ${ate}::date
       order by ea.data, entra, nome, ea.id`),
  );
  if (!l.length) return { nao: 'nada' };
  return {
    v: { de, ate, pessoas: new Set(l.map((x) => x.pessoa)).size, turnos: l.length },
    marca: l.map((x) => [x.dia, x.pessoa, x.entra, x.sai]),
    arquivos: async (quer) => {
      if (!quer('escala')) return [];
      const bytes = escreverXlsxComFolhas([{
        nome: 'Escala', larguras: [12, 12, 34, 22, 9, 9],
        linhas: [['Dia', 'Semana', 'Pessoa', 'Turno', 'Entra', 'Sai'], ...l.map((x) => [dataInteira(x.dia), SEMANA[diaDaSemana(x.dia)], x.nome, x.turno, x.entra, x.sai])],
      }]);
      return [umArquivo({ chave: 'escala', mime: XLSX, bytes }, 'Escala', 'xlsx')];
    },
  };
}

// ── o equipamento e os exames ───────────────────────────────────────────────────────────────

const daSaude = (a: Alvo): Promise<EquipeDaSaude> => umaVez(a, 'saude', () => lerEquipeDaSaude(a.ex, { tenantId: a.tenantId, unidade: a.loja.id, presidente: true }, a.agora));

export async function lerEquipamento(a: Alvo): Promise<Colhido<FatoEquipamento>> {
  if (!saudeESegurancaDisponivel()) return { nao: 'desligado' };
  const { pessoas } = await daSaude(a);
  const com = pessoas.map((p) => ({ p: p.p, entregas: p.entregas.filter((e) => e.protecao) })).filter((x) => x.entregas.length > 0);
  if (!com.length) return { nao: 'nada' };
  return {
    v: { pessoas: com.length, confirmaram: com.filter((x) => x.entregas.every((e) => e.confirmadoEm)).length },
    marca: com.map((x) => x.entregas.map((e) => [e.id, !!e.confirmadoEm])),
    arquivos: async (quer) => {
      if (!quer('equipamento')) return [];
      const bytes = await gerarFolha({
        titulo: 'Entrega de equipamento de proteção', sub: [a.loja.nome, 'A última entrega de cada peça'], rodape: `${a.loja.nome}. Entrega de equipamento de proteção`,
        secoes: [{
          titulo: 'O que cada pessoa recebeu',
          blocos: com.map((x) => ({
            titulo: x.p.nome,
            linhas: x.entregas.map((e) => ({
              forte: e.peca,
              texto: [`${e.quantidade} em ${dataInteira(e.dia)}`, ...(e.ca ? [`CA ${e.ca}`] : []), e.confirmadoEm ? 'a pessoa confirmou' : 'sem a confirmação da pessoa'].join(', '),
            })),
          })),
        }],
      });
      return [umArquivo({ chave: 'equipamento', mime: PDF, bytes }, 'Entrega de equipamento', 'pdf')];
    },
  };
}

/** Só a data. O resultado e o papel ficam com a clínica e com a contabilidade, e nem são lidos. */
export async function lerExames(a: Alvo): Promise<Colhido<FatoExames>> {
  if (!saudeESegurancaDisponivel()) return { nao: 'desligado' };
  const pessoas = (await daSaude(a)).pessoas.map((x) => ({ nome: x.p.nome, dia: ultimoExame(x.p)?.dia ?? null }));
  if (!pessoas.length) return { nao: 'nada' };
  const com = pessoas.filter((p) => p.dia);
  const semData = pessoas.filter((p) => !p.dia).map((p) => p.nome);
  return {
    v: { pessoas: com.length, semData },
    marca: com,
    arquivos: async (quer) => {
      if (!quer('exames') || !com.length) return [];
      const bytes = await gerarFolha({
        titulo: 'Datas dos exames', sub: [a.loja.nome, 'A data do último exame de cada pessoa'], rodape: `${a.loja.nome}. Datas dos exames`,
        secoes: [{ titulo: 'As datas', blocos: [{ campos: com.map((p): [string, string] => [p.nome, dataInteira(p.dia as string)]) }] }],
      });
      return [umArquivo({ chave: 'exames', mime: PDF, bytes }, 'Datas dos exames', 'pdf')];
    },
  };
}
