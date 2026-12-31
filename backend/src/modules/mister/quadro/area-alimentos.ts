import { sql } from 'drizzle-orm';
import { sqlUnidadeOuRede } from '../../../common/filtro-unidade';
import { sqlTemOSinal } from '../../../common/passou-mal';
import { segurancaDosAlimentosDisponivel } from '../../../common/seguranca-dos-alimentos';
import { CozinhaLeituraService } from '../../cozinha/cozinha-leitura.service';
import { EstoqueService } from '../../estoque/estoque.service';
import { RecolhidosService } from '../../seguranca-alimentos/recolhidos.service';
import { completar, diaDe, linhas, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/docs?aba=cozinha';
const VAZIO = completar('Nenhum equipamento da cozinha com a temperatura anotada', 'Cadastrar os equipamentos', TELA);

/** Checklist & registros › Cozinha, loja por loja: o que está fora da faixa e o que falta medir. */
async function dasMedidas(c: ContextoDoQuadro): Promise<Parte> {
  const n: Record<string, number> = { todos: 0, fora: 0, faltou: 0, agora: 0, ok: 0, tarde: 0 };
  for (const loja of c.lojas) {
    const r = await c.achar(CozinhaLeituraService).aba(c.user, c.unidade, { lojaId: loja.id }, c.agora.getTime());
    if (r.ligada) for (const s of r.situacoes) n[s.id] += s.quantos;
  }
  if (!n.todos) return { falta: VAZIO };
  const porFazer = n.faltou + n.agora;
  return {
    pede: [
      ...se(n.fora, `${plural(n.fora, 'equipamento', 'equipamentos')} fora da faixa de temperatura`),
      ...se(porFazer, `${plural(porFazer, 'medida da cozinha', 'medidas da cozinha')} por fazer`),
    ],
    fatos: [
      ...se(n.ok, `${plural(n.ok, 'equipamento medido', 'equipamentos medidos')} e na faixa`),
      ...se(n.tarde, `${plural(n.tarde, 'medida fica', 'medidas ficam')} para mais tarde`),
    ],
  };
}

/** Os produtos que a Anvisa mandou recolher e que alguém ainda precisa comparar com o lote da loja. */
async function dosRecolhidos(c: ContextoDoQuadro): Promise<Parte> {
  let n = 0;
  for (const loja of c.lojas) {
    const r = await c.achar(RecolhidosService).lista(c.user, c.unidade, loja.id, c.agora.getTime());
    n += r.itens.filter((i) => i.situacao === 'confira').length;
  }
  return { pede: se(n, `${plural(n, 'produto recolhido', 'produtos recolhidos')} pela Anvisa por conferir`) };
}

/** Os casos abertos de quem disse que passou mal: só quantos, sem o nome de ninguém. */
async function dosCasos(c: ContextoDoQuadro): Promise<Parte> {
  const [l] = linhas(
    await c.db.execute(sql`
      select count(*)::int as n from atendimento_chamado ch
       where ch.tenant_id = ${c.tenantId}::uuid and ch.status = 'aberto' and ${sqlTemOSinal(sql`ch.sinais`)} ${sqlUnidadeOuRede('ch.unidade_id', c.unidade)}`),
  );
  const n = Number(l.n);
  return { pede: se(n, `${plural(n, 'caso aberto', 'casos abertos')} de cliente que passou mal`) };
}

/** Estoque › Validades: o que vence primeiro. O que já venceu pede a pessoa na área do Estoque. */
async function daValidade(c: ContextoDoQuadro): Promise<Parte> {
  const lotes: any[] = await c.achar(EstoqueService).validades(c.tenantId, c.unidade, c.agora);
  const perto = lotes.find((l) => l.diasParaVencer >= 0);
  return { datas: perto ? [naData(c, diaDe(perto.validade), `vence ${nomeCurto(perto.itemNome, 40)}`)] : [] };
}

export const ALIMENTOS: LeitorDaArea = {
  area: 'Segurança dos alimentos', href: TELA, vazio: VAZIO,
  fontes: [
    { chave: 'checklist', ler: dasMedidas },
    { chave: 'checklist', ligada: segurancaDosAlimentosDisponivel, ler: dosRecolhidos },
    { chave: 'pedidos', ler: dosCasos },
    { chave: 'estoque', ler: daValidade },
  ],
};
