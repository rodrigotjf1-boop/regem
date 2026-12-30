import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { rotuloDoCanal } from '../../common/via-do-pedido';
import { gerarFolha } from '../dados-da-loja/copia-pdf';
import { dataInteira, naLoja } from '../dados-da-loja/dados.frases';
import { historiaDe, lerAnotacoes, lerPedidosTerminados } from '../manutencao-nuvem/consertos/consertos.leitura';
import { registrosQueValem } from '../manutencao/manutencao-contas';
import { lerAparelhos, lerRegistros, lerServicos } from '../manutencao/manutencao-dados';
import { tipoDePapel } from '../vencimentos/vencimentos.regras';
import { iso } from './casos.leitura';
import { linhas, listaPg } from './fiscalizacao.comum';
import type { Orgao } from './fiscalizacao.regras';
import { dizerCampos, enderecoDoPedido, telefoneParaMostrar } from './pasta.cliente';
import type { FatoAberto, FatoArrumado, FatoClientes, FatoConsertos, FatoFotos, FatoLicencas, FatoPapel } from './pasta.fatos';
import { type Alvo, type ArquivoDaPasta, type Colhido, PDF, extensaoDe, relogioDe, umArquivo } from './pasta.leitura.comum';
import { osCitados } from './pasta.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE É DA LOJA (QF3): o papel como o fiscal deixou, o que ela arrumou, os consertos anotados em Manutenção, os papéis de Vencimentos e as fotos da visita. E o
// dado de cliente, que só é lido depois de o presidente liberar para este papel.

const comoBytes = (v: unknown): Buffer => (Buffer.isBuffer(v) ? v : Buffer.from(v as Uint8Array));

// ── o papel do fiscal ──────────────────────────────────────────────────────────

export async function lerOPapel(a: Alvo): Promise<Colhido<FatoPapel>> {
  const { caso: c } = a;
  if (!c.temArquivo) return { nao: 'nada' };
  const [f] = c.papelId
    ? linhas(
        await a.ex.execute(sql`
          select v.arquivo_mime as mime, v.arquivo_sha256 as sha, x.paginas from vencimento_papel v left join vencimento_ficha x on x.papel_id = v.id and x.tenant_id = v.tenant_id
           where v.id = ${c.papelId}::uuid and v.tenant_id = ${a.tenantId}::uuid`),
      )
    : [];
  const imagem = String(f?.mime ?? '').startsWith('image/');
  return {
    v: { paginas: imagem ? 1 : f?.paginas ? Number(f.paginas) : null, como: imagem ? 'foto' : 'arquivo', porQuem: c.entrouPor },
    marca: f?.sha ?? null,
    arquivos: async (quer) => {
      if (!quer('papel')) return [];
      const { bytes, mime } = await a.pecas.oPapel();
      return [umArquivo({ chave: 'papel', mime, bytes }, 'O papel do fiscal', extensaoDe(mime))];
    },
  };
}

// ── o que a loja arrumou ─────────────────────────────────────────────────────────

/** As fotos que quem concluiu a tarefa mandou: moram na mídia, e só por um tempo. */
async function fotosDasTarefas(a: Alvo): Promise<Map<string, string[]>> {
  const tarefas = a.pontos.filter((p) => p.pelaTarefa && p.tarefaId).map((p) => p.tarefaId as string);
  if (!tarefas.length) return new Map();
  const l = linhas(
    await a.ex.execute(sql`
      select distinct on (i.tarefa_def_id) i.tarefa_def_id::text as tarefa, i.foto_ref as uma, i.fotos from tarefa_instancia i
       where i.tenant_id = ${a.tenantId}::uuid and i.unidade_id = ${a.loja.id}::uuid and i.tarefa_def_id = any(${listaPg(tarefas)}::uuid[]) and i.estado = 'feita' and i.deleted_at is null
       order by i.tarefa_def_id, i.data desc, i.id`),
  );
  return new Map(l.map((x) => [String(x.tarefa), [...new Set([...(Array.isArray(x.fotos) ? x.fotos : []), x.uma].filter((r): r is string => typeof r === 'string' && r !== ''))]]));
}

export async function lerArrumado(a: Alvo): Promise<Colhido<{ itens: FatoArrumado[] }>> {
  const feitos = a.pontos.filter((p) => p.feitoDia);
  if (!feitos.length) return { nao: 'nada' };
  const fotos = linhas(
    await a.ex.execute(sql`
      select f.id::text as id, f.ponto_id::text as ponto, f.tipo, f.mime, f.sha256 as sha, ${iso('f.criado_em')} as em from fiscalizacao_foto f
       where f.tenant_id = ${a.tenantId}::uuid and f.ponto_id = any(${listaPg(feitos.map((p) => p.id))}::uuid[]) order by f.criado_em, f.id`),
  );
  const daTarefa = await fotosDasTarefas(a);
  const delas = (id: string) => fotos.filter((f) => f.ponto === id);
  const tarefa = (p: (typeof feitos)[number]): string[] => (p.pelaTarefa && p.tarefaId ? (daTarefa.get(p.tarefaId) ?? []) : []);
  const itens = feitos.map((p): FatoArrumado => {
    const ficou = delas(p.id).filter((f) => f.tipo === 'depois');
    return { id: p.id, texto: p.texto, dia: p.feitoDia as string, comFoto: ficou.some((f) => f.mime !== PDF) || tarefa(p).length > 0, comNota: ficou.some((f) => f.mime === PDF) };
  });
  return {
    v: { itens },
    marca: feitos.map((p) => [p.id, delas(p.id).map((f) => f.sha), tarefa(p)]),
    arquivos: async (quer) => {
      const vao = feitos.filter((p) => quer(`arrumado:${p.id}`));
      if (!vao.length) return [];
      const l: ArquivoDaPasta[] = [umArquivo({
        chave: 'arrumado', mime: PDF,
        bytes: await gerarFolha({
          titulo: 'O que a loja arrumou', sub: [a.loja.nome, `Até ${dataInteira(a.hoje)}`], rodape: `${a.loja.nome}. O que a loja arrumou`,
          secoes: [{ titulo: 'O que foi feito', blocos: [{ linhas: vao.map((p) => ({ forte: p.texto, texto: `Feito em ${dataInteira(p.feitoDia as string)}` })) }] }],
        }),
      }, 'O que a loja arrumou', 'pdf')];
      for (const [n, p] of vao.entries()) {
        const nome = (qual: string): string => `${n + 1}. ${p.texto.slice(0, 50)}, ${qual}`;
        const conta = { antes: 0, depois: 0, nota: 0 };
        for (const f of delas(p.id)) {
          const [x] = linhas(await a.ex.execute(sql`select arquivo from fiscalizacao_foto where id = ${f.id}::uuid and tenant_id = ${a.tenantId}::uuid`));
          if (!x) continue;
          const qual = f.mime === PDF ? 'nota' : f.tipo === 'antes' ? 'antes' : 'depois';
          const { dia, hora } = naLoja(new Date(f.em), a.loja.fuso);
          l.push(umArquivo({ chave: `arrumado:${p.id}`, mime: f.mime, bytes: comoBytes(x.arquivo) }, nome(`${qual === 'nota' ? 'papel' : qual} ${++conta[qual]}, ${dia} ${hora.replace(':', 'h')}`), extensaoDe(f.mime)));
        }
        for (const [i, ref] of tarefa(p).entries()) {
          const { bytes, mime } = await a.abrir(ref, `a foto de "${p.texto}"`);
          l.push(umArquivo({ chave: `arrumado:${p.id}`, mime, bytes }, nome(`foto da tarefa ${i + 1}`), extensaoDe(mime)));
        }
      }
      return l;
    },
  };
}
/** O que ainda não está feito. Só para quem responde: nunca na parte do fiscal. */
export const osAbertos = (a: Pick<Alvo, 'pontos'>): FatoAberto[] => a.pontos.filter((p) => !p.feitoDia).map(({ id, texto, ate, com }) => ({ id, texto, ate, com }));

// ── os consertos e as revisões ───────────────────────────────────────────────────

interface Feito { id: string; nome: string; dia: string; quem: string | null; nota: string | null; foto: string | null }
const DO_FOGO = /extintor|coifa|duto|exaust|emerg[eê]ncia|inc[eê]ndio|g[aá]s\b/i;
/** Sem o aparelho escrito no papel: ao bombeiro, o que é de fogo; à balança, a balança; aos outros, tudo o que a loja anotou. */
const SO_DO_ORGAO: Partial<Record<Orgao, RegExp>> = { bombeiros: DO_FOGO, balanca: /balan[cç]a/i };

/** O que foi feito de verdade, sem o valor de nada: nem a coluna é lida. */
export async function lerConsertos(a: Alvo): Promise<Colhido<FatoConsertos>> {
  const { tenantId } = a;
  const de = a.periodo.de;
  const relogio = relogioDe(a);
  const servicos = [...(await lerServicos(a.ex, tenantId, [a.loja.id])), ...(await lerServicos(a.ex, tenantId, [a.loja.id], { tirados: true }))];
  const registros = await lerRegistros(a.ex, tenantId, servicos.map((s) => s.id), 400, false);
  const aparelhos = await lerAparelhos(a.ex, tenantId, [a.loja.id]);
  const ids = aparelhos.map((x) => x.id);
  const anotacoes = await lerAnotacoes(a.ex, tenantId, ids);
  const terminados = await lerPedidosTerminados(a.ex, tenantId, ids, relogio.instante(de, '00:00'));
  const cabe = (dia: string): boolean => dia >= de && dia <= a.hoje;
  const feitos: Feito[] = [
    ...servicos.flatMap((s) =>
      registrosQueValem(registros.get(s.id) ?? []).filter((r) => r.tipo === 'feito' && cabe(r.dia))
        .map((r): Feito => ({ id: r.id, nome: `${s.nome}: ${s.que.charAt(0).toLowerCase()}${s.que.slice(1)}`, dia: r.dia, quem: r.quemFez, nota: r.nota, foto: r.fotoRef }))),
    ...aparelhos.flatMap((x) =>
      historiaDe(anotacoes.get(x.id) ?? [], terminados.filter((p) => p.aparelhoId === x.id), relogio).consertos.filter((k) => cabe(k.dia))
        .map((k): Feito => ({ id: (k.anotacaoId ?? k.pedidoId) as string, nome: `${x.nome}: ${k.peca ? `conserto, ${k.peca}` : (k.pedido ?? 'conserto')}`, dia: k.dia, quem: null, nota: null, foto: null }))),
  ];
  const citados = osCitados(feitos, (f) => f.nome.split(':')[0], a.palavras);
  const doOrgao = SO_DO_ORGAO[a.caso.orgao];
  const vale = (citados.length < feitos.length || !doOrgao ? citados : feitos.filter((f) => doOrgao.test(f.nome))).sort((x, y) => x.dia.localeCompare(y.dia) || x.nome.localeCompare(y.nome, 'pt-BR') || (x.id < y.id ? -1 : 1));
  if (!vale.length) return { nao: 'nada' };
  return {
    v: { itens: vale.map((f) => ({ id: f.id, nome: f.nome, dia: f.dia, quem: f.quem, comFoto: !!f.foto })) },
    marca: vale.map((f) => [f.id, f.nota, f.foto]),
    arquivos: async (quer) => {
      if (!quer('consertos')) return [];
      const l: ArquivoDaPasta[] = [umArquivo({
        chave: 'consertos', mime: PDF,
        bytes: await gerarFolha({
          titulo: 'Consertos e revisões', sub: [a.loja.nome, `De ${dataInteira(de)} a ${dataInteira(a.hoje)}`], rodape: `${a.loja.nome}. Consertos e revisões`,
          secoes: [{
            titulo: 'O que foi feito',
            blocos: [{ linhas: vale.map((f) => ({ forte: `${dataInteira(f.dia)}, ${f.nome}`, texto: [...(f.quem ? [`Por ${f.quem}`] : []), ...(f.nota ? [f.nota] : [])].join('. ') })) }],
          }],
        }),
      }, 'Consertos e revisões', 'pdf')];
      for (const f of vale) {
        if (!f.foto) continue;
        const { bytes, mime } = await a.abrir(f.foto, `a foto de "${f.nome}"`);
        l.push(umArquivo({ chave: 'consertos', mime, bytes }, `${f.nome}, ${f.dia}`, extensaoDe(mime)));
      }
      return l;
    },
  };
}

// ── os papéis de Vencimentos ─────────────────────────────────────────────────────

const PELO_NOME: ReadonlyArray<[string, RegExp]> = [
  ['pragas', /praga|dedetiza/i], ['caixa_dagua', /caixa.?d.?[aá]gua/i], ['avcb', /\bavcb\b|\bclcb\b|bombeiro|vistoria do corpo/i], ['extintores', /extintor/i], ['alvara', /alvar[aá]/i],
  ['licenca_sanitaria', /licen[cç]a sanit|alvar[aá] sanit|licen[cç]a de funcionamento da vigil/i], ['seguro', /\bseguro\b/i], ['coifa', /coifa/i], ['gas', /mangueira|regulador do g[aá]s/i],
  ['mesa_calcada', /cal[cç]ada/i], ['taxa_prefeitura', /taxa (anual )?d[ae]/i], ['pmoc', /\bpmoc\b|ar.condicionado/i],
];
const DO_ORGAO: Record<Orgao, readonly string[]> = {
  vigilancia: ['licenca_sanitaria', 'pragas', 'caixa_dagua'], procon: ['alvara'], trabalho: ['alvara'], bombeiros: ['avcb', 'extintores'], prefeitura: ['alvara', 'taxa_prefeitura', 'mesa_calcada'],
  balanca: ['alvara'], outro: ['alvara', 'licenca_sanitaria', 'avcb'],
};
/** Os papéis que este papel pede: pelo nome escrito nele; sem nome nenhum, os que o órgão costuma pedir. */
export function asLicencasPedidas(orgao: Orgao, palavras: string): string[] {
  const ditas = PELO_NOME.filter(([, r]) => r.test(palavras)).map(([t]) => t);
  return ditas.length ? ditas : [...DO_ORGAO[orgao]];
}

export async function lerLicencas(a: Alvo): Promise<Colhido<FatoLicencas>> {
  const tipos = asLicencasPedidas(a.caso.orgao, a.palavras);
  const l = linhas(
    await a.ex.execute(sql`
      select v.id::text as id, v.tipo, v.nome, v.situacao, v.vence_em::text as "venceEm", v.arquivo_bytes is not null as "temArquivo", v.arquivo_sha256 as sha
        from vencimento_papel v
       where v.tenant_id = ${a.tenantId}::uuid and v.unidade_id = ${a.loja.id}::uuid and v.tipo = any(${listaPg(tipos)}::text[]) and v.apagado_em is null and v.substituido_em is null
         and v.encerrado_em is null and not exists (select 1 from vencimento_ficha x where x.papel_id = v.id and x.suspeito)
       order by v.vence_em desc nulls last, v.criado_em desc, v.id`),
  );
  // De cada tipo, os que valem hoje; sem nenhum em dia, o último que valeu.
  const guardados = tipos.flatMap((t) => {
    const dele = l.filter((x) => x.tipo === t && x.situacao === 'guardado');
    const emDia = dele.filter((x) => !x.venceEm || x.venceEm >= a.hoje);
    return emDia.length ? emDia : dele.slice(0, 1);
  });
  const faltam = tipos.filter((t) => !l.some((x) => x.tipo === t && x.situacao !== 'faltando')).map((tipo) => ({ tipo, nome: tipoDePapel(tipo)?.nome ?? 'Papel' }));
  if (!guardados.length && !faltam.length) return { nao: 'nada' };
  return {
    v: { itens: guardados.map((x) => ({ id: x.id, nome: x.nome, venceEm: x.venceEm ?? null, temArquivo: x.temArquivo === true })), faltam },
    marca: guardados.map((x) => [x.id, x.sha]),
    arquivos: async (quer) => {
      const saem: ArquivoDaPasta[] = [];
      for (const x of guardados) {
        if (!x.temArquivo || !quer(`licencas:${x.id}`)) continue;
        const { bytes, mime } = await a.pecas.licenca(x.id);
        saem.push(umArquivo({ chave: `licencas:${x.id}`, mime, bytes }, x.nome, extensaoDe(mime)));
      }
      return saem;
    },
  };
}

// ── as fotos da visita ──────────────────────────────────────────────────────────

export async function lerFotos(a: Alvo): Promise<Colhido<FatoFotos>> {
  if (!a.caso.visitaId) return { nao: 'nada' };
  const l = linhas(
    await a.ex.execute(sql`
      select f.id::text as id, f.mime, ${iso('f.criado_em')} as em from fiscalizacao_foto f
       where f.tenant_id = ${a.tenantId}::uuid and f.visita_id = ${a.caso.visitaId}::uuid and f.tipo = 'visita' order by f.criado_em, f.id`),
  ).map((f) => ({ id: String(f.id), mime: String(f.mime), ...naLoja(new Date(f.em), a.loja.fuso) }));
  if (!l.length) return { nao: 'nada' };
  return {
    v: { itens: l.map(({ id, dia, hora }) => ({ id, dia, hora })) },
    arquivos: async (quer) => {
      if (!quer('fotos')) return [];
      const saem: ArquivoDaPasta[] = [];
      for (const [i, f] of l.entries()) {
        const [x] = linhas(await a.ex.execute(sql`select arquivo from fiscalizacao_foto where id = ${f.id}::uuid and tenant_id = ${a.tenantId}::uuid`));
        if (x) saem.push(umArquivo({ chave: 'fotos', mime: f.mime, bytes: comoBytes(x.arquivo) }, `Foto da visita ${i + 1}, ${f.dia} ${f.hora.replace(':', 'h')}`, extensaoDe(f.mime)));
      }
      return saem;
    },
  };
}

// ── o dado de cliente, só depois de liberado ─────────────────────────────────────────

/** Os pedidos dos dias que o presidente liberou, e só os campos que ele marcou. Sem a liberação, a consulta nem acontece. */
export async function lerClientes(a: Alvo): Promise<Colhido<FatoClientes>> {
  const lib = a.liberado;
  if (!lib || !lib.campos.length) return { nao: 'nada' };
  const [nome, telefone, endereco] = (['nome', 'telefone', 'endereco'] as const).map((c) => lib.campos.includes(c));
  const relogio = relogioDe(a);
  const instante = (ms: number): SQL => sql`${new Date(ms).toISOString()}::timestamptz`;
  const numeros = lib.pedidos.map((n) => n.replace(/^#+/, '').trim().toLowerCase()).filter(Boolean);
  const l = linhas(
    await a.ex.execute(sql`
      select p.id::text as id, p.numero, p.display_id as "displayId", p.canal, ${iso('p.criado_em')} as em, ${nome ? sql`p.cliente_nome` : sql`null::text`} as nome,
             ${telefone ? sql`p.cliente_telefone` : sql`null::text`} as telefone, ${telefone ? sql`case when p.canal = '99food' then p.raw->'receive_address' end` : sql`null::jsonb`} as "daPlataforma",
             ${endereco ? sql`jsonb_build_object('tipo', p.tipo, 'endereco', p.endereco, 'rua', p.endereco_rua, 'numero', p.endereco_numero, 'bairro', p.endereco_bairro, 'cidade', p.endereco_cidade, 'uf', p.endereco_uf, 'cep', p.endereco_cep)` : sql`null::jsonb`} as endereco
        from pedido_externo p
       where p.tenant_id = ${a.tenantId}::uuid and p.unidade_id = ${a.loja.id}::uuid and p.deleted_at is null
         and p.criado_em >= ${instante(relogio.instante(lib.de, '00:00'))} and p.criado_em < ${instante(relogio.instante(somarDias(lib.ate, 1), '00:00'))}
         ${numeros.length ? sql`and (p.numero::text = any(${listaPg(numeros)}::text[]) or lower(ltrim(p.display_id, '#')) = any(${listaPg(numeros)}::text[]))` : sql``}
       order by p.criado_em, p.id`),
  );
  if (!l.length) return { nao: 'nada' };
  return {
    v: { pedidos: l.length, campos: dizerCampos(lib.campos) },
    // Só o resumo entra no retrato: o dado de cliente não é copiado para lugar nenhum.
    marca: l.map((p) => p.id),
    arquivos: async (quer) => {
      if (!quer('clientes')) return [];
      const bytes = await gerarFolha({
        titulo: 'Dados de cliente', sub: [a.loja.nome, lib.de === lib.ate ? `Pedidos de ${dataInteira(lib.de)}` : `Pedidos de ${dataInteira(lib.de)} a ${dataInteira(lib.ate)}`],
        abertura: 'Liberado só para este papel.', rodape: `${a.loja.nome}. Dados de cliente, só para este papel`,
        secoes: [{
          titulo: 'Os pedidos',
          blocos: l.map((p) => {
            const { dia, hora } = naLoja(new Date(p.em), a.loja.fuso);
            return {
              titulo: `Pedido ${p.numero ?? p.displayId ?? 'sem número'}, ${rotuloDoCanal(p.canal)}`,
              campos: [
                ['Feito em', `${dataInteira(dia)}, às ${hora}`],
                ...(nome ? [['Nome', p.nome || 'Sem o nome']] : []),
                ...(telefone ? [['Telefone', telefoneParaMostrar({ canal: p.canal, telefone: p.telefone, daPlataforma: p.daPlataforma })]] : []),
                ...(endereco ? [['Endereço', enderecoDoPedido(p.endereco)]] : []),
              ] as [string, string][],
            };
          }),
        }],
      });
      return [umArquivo({ chave: 'clientes', mime: PDF, bytes }, 'Dados de cliente', 'pdf')];
    },
  };
}
