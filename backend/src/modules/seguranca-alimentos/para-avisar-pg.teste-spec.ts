import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { PrazosDaEtiquetaService } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from '../produto/produto.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { AlimentosMisterService } from './alimentos-mister.service';
import { AnvisaRotina } from './anvisa.rotina';
import { AGORA, type BancoDosAlimentos, type QuemMexe } from './banco-dos-alimentos.teste-spec';
import { cenarioDoCaso } from './caso-do-desenho.teste-spec';
import { CasoService } from './caso.service';
import { gravarAEquipe } from './equipe-da-cozinha.teste-spec';
import { comALista, DO_DESENHO, foraDoAr, lista, SiteDaAnvisa } from './lista-da-anvisa.teste-spec';
import { OQueFaltaService } from './o-que-falta.service';
import { AlimentosParaAvisarService, type LojaQueAvisa, type Volta } from './para-avisar.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER LÊ PARA AVISAR, no banco de verdade: de quem se lê, quando se lê de novo e o que acontece quando não dá para ler. O que cada
// aviso diz é prova do Mister (`mister-cozinha-avisos-pg`). O site da Anvisa é de mentira.

const MINUTO = 60_000;
const relogio = relogioDaLoja('America/Sao_Paulo');

export function provaDoParaAvisar(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;

  describe('o que o Mister lê para avisar', () => {
    let { centro, norte } = banco;
    let quem: QuemMexe;
    let avisa: AlimentosParaAvisarService;
    const avisos: string[] = [];

    const montar = (db = banco.db): AlimentosParaAvisarService => {
      const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined } as any;
      const produto = new ProdutoService(db, banco.auditoria, flash, new FichasService(db));
      const prazos = new PrazosDaEtiquetaService(db, banco.auditoria);
      const casos = new CasoService(db, banco.auditoria, null as any, new VencimentoRegrasService(db));
      const alimentos = new AlimentosMisterService(db, null as any, null as any, prazos, null as any, null as any, null as any, casos, null as any);
      const s = new AlimentosParaAvisarService(db, alimentos, new OQueFaltaService(db, produto, prazos), produto);
      (s as any).log = { warn: (m: string) => avisos.push(m) };
      return s;
    };
    /** A pessoa liga o WhatsApp dela ao Mister. */
    const liga = (u: AuthUser, t = T): Promise<string> =>
      banco.novo('mister_vinculo', { tenant_id: t, colaborador_id: u.colaboradorId, telefone: `55219${u.colaboradorId.replace(/\D/g, '').padEnd(8, '7').slice(0, 8)}`, ligado_em: AGORA.toISOString() });
    const em = (minutos: number): Volta => ({ agora: AGORA.getTime() + minutos * MINUTO, todas: true });
    const lojas = async (): Promise<LojaQueAvisa[]> => (await avisa.empresas([T])).flatMap((e) => e.lojas);

    beforeEach(async () => {
      ({ centro, norte } = banco);
      quem = await banco.quemMexe();
      await liga(quem.presidente);
      avisos.length = 0;
      avisa = montar();
    });

    it('só as empresas no ar com alguém ligado ao Mister, e as lojas no ar, pelo nome', async () => {
      await banco.novo('cozinha_config', { id: randomUUID(), tenant_id: T, unidade_id: centro.id, ligada: true });
      const daEmpresa = async (t: string) => (await avisa.empresas([t])).map((e) => [e.id, e.lojas.map((l) => [l.id, l.tenantId, l.mede])]);
      expect(await daEmpresa(T)).toEqual([[T, [[centro.id, T, true], [norte.id, T, false]]]]);
      expect(await daEmpresa(T2)).toEqual([]);
      await q(`update mister_vinculo set ligado_em = null where tenant_id = $1`, [T]);
      expect(await daEmpresa(T)).toEqual([]);
    });

    it('as medidas: só da loja que mede, de cinco em cinco minutos, ou na hora em que alguém anota', async () => {
      const dele = { tenant_id: T, unidade_id: centro.id };
      await banco.novo('cozinha_config', { id: randomUUID(), ...dele, ligada: true });
      const aparelho = await banco.novo('aparelho', { id: randomUUID(), ...dele, nome: 'Geladeira dos molhos', tipo: 'frio' });
      await banco.novo('cozinha_rotina', { id: randomUUID(), ...dele, aparelho_id: aparelho, desde: '2026-11-01T08:00:00Z', horas: JSON.stringify(['10:00']), limite: 5 });
      const mede = (dia: string, hora: string, valor: number) =>
        banco.novo('cozinha_medida', { id: randomUUID(), ...dele, aparelho_id: aparelho, valor, limite: 5, fora: valor > 5, medido_em: new Date(relogio.instante(dia, hora)).toISOString(), origem: 'digitado' });
      const ditas = async (v: Volta): Promise<number[]> => (await avisa.cozinhas(await lojas(), v)).lidos.get(centro.id)!.equipamentos[0].medidas.map((m) => m.valor);
      // Fora três vezes no mês, e uma no mês passado: a do mês passado não conta, nem a que continua fora vira outra vez.
      await mede('2026-12-20', '10:00', 9);
      await mede('2026-12-21', '10:00', 4);
      for (const [dia, valor] of [['2027-01-05', 7], ['2027-01-06', 4], ['2027-01-12', 8], ['2027-01-13', 8.2], ['2027-01-14', 4]] as const) await mede(dia, '10:00', valor);
      await mede('2027-01-19', '10:04', 8.4);

      expect((await avisa.cozinhas(await lojas(), em(0))).naoLidos).toEqual([]);
      expect(await ditas(em(0))).toEqual([8, 8.2, 4, 8.4]);
      const r = (await avisa.cozinhas(await lojas(), em(2))).lidos;
      expect([[...r.keys()], r.get(centro.id)!.agora, r.get(centro.id)!.hoje]).toEqual([[centro.id], em(2).agora, '2027-01-19']);
      expect(await avisa.vezesNoMes((await lojas())[0], [aparelho], em(0).agora)).toEqual(new Map([[aparelho, 3]]));

      await mede('2027-01-19', '10:42', 4);
      expect(await ditas(em(3))).toEqual([8, 8.2, 4, 8.4]);
      avisa.aoMedir({ tenantId: T, unidadeId: centro.id });
      expect(await ditas(em(3))).toEqual([8, 8.2, 4, 8.4, 4]);
      await mede('2027-01-19', '10:44', 4.5);
      expect((await ditas(em(7))).length).toBe(5);
      expect((await ditas(em(8))).length).toBe(6);
    });

    it('os recolhidos: só da loja que comprou; relê quando alguém confere, e diz quem responde pela cozinha', async () => {
      const itens = await banco.estoqueDoDesenho();
      const rotina = new AnvisaRotina(banco.db);
      const site = new SiteDaAnvisa([foraDoAr]);
      rotina.buscar = site.buscar;
      (rotina as any).log = { log: () => undefined, warn: () => undefined, error: () => undefined };
      expect(await avisa.recolhidos(await lojas(), em(0))).toEqual({ lidos: new Map(), naoLidos: [] });
      site.passaAResponder(comALista(lista(DO_DESENHO.pimenta, DO_DESENHO.oregano, DO_DESENHO.coco)));
      await rotina.volta(Date.now(), T);

      const daLoja = async (v: Volta) => {
        const { lidos } = await avisa.recolhidos(await lojas(), v);
        expect([...lidos.keys()]).toEqual([centro.id]);
        const { recolhidos, quemConfere } = lidos.get(centro.id)!;
        return { situacoes: recolhidos.map((r) => `${r.naLoja.nome}: ${r.naLoja.situacao}`), quemConfere };
      };
      const antes = ['Pimenta-do-reino moída: confira', 'Orégano: confira', 'Leite de coco: acabou'];
      expect(await daLoja(em(1))).toEqual({ situacoes: antes, quemConfere: null });
      await q(`insert into alimentos_config (unidade_id, tenant_id, responsavel_id) values ($1, $2, $3)`, [centro.id, T, quem.gerente.colaboradorId]);
      const id = (await q(`select id::text as id from alimentos_recolhido where tenant_id = $1 and item_id = $2`, [T, itens.oregano]))[0].id;
      await banco.novo('alimentos_lote', { tenant_id: T, recolhido_id: id, resposta: 'outro', lote: 'CF-2211', publicado_em: '2026-12-16', dia: '2027-01-19', pedido: randomUUID(), conferido_por_nome: 'Gil Gerente' });
      expect(await daLoja(em(2))).toEqual({
        situacoes: ['Pimenta-do-reino moída: confira', 'Orégano: outro', 'Leite de coco: acabou'], quemConfere: { id: quem.gerente.colaboradorId, nome: 'Gil Gerente' },
      });
    });

    it('os casos: os abertos de quem tem o sinal, com quem já foi chamado; relê quando alguém escreve, anota ou fecha', async () => {
      const { preparar, doDesenho, caso } = cenarioDoCaso(banco);
      await preparar();
      const meu = await doDesenho();
      await caso({ sinais: ['cliente_irritado'], telefone: '5521900000050' });
      await caso({ t: T2, loja: null, telefone: '5521900000051' });
      await caso({ telefone: '5521900000052', em: '2026-12-10T13:00:00Z' });
      const lidos = async (v: Volta) => (await avisa.casos([T], v)).lidos;

      const [c, ...resto] = await lidos(em(0));
      expect(resto).toEqual([]);
      expect(c).toMatchObject({ tenantId: T, jaSabe: [], t: { caso: { id: meu, aberto: true }, loja: { id: centro.id }, uf: 'RJ', marcas: [], chamados: null, agora: em(0).agora } });
      expect(c.t.relatos).toHaveLength(1);

      await banco.novo('aviso_gestor_whatsapp', { id: randomUUID(), tenant_id: T, chamado_id: meu, colaborador_id: quem.gerente.colaboradorId, telefone: '5521900000001', tipo: 'ninguem_pegou', enviado_em: '2027-01-19T13:12:30Z' });;
      await q(`update atendimento_chamado set responsavel_id = $2 where id = $1`, [meu, quem.presidente.colaboradorId]);
      const [chamado] = await lidos(em(1));
      expect(new Set(chamado.jaSabe)).toEqual(new Set([quem.gerente.colaboradorId, quem.presidente.colaboradorId]));
      expect(chamado.t.chamados).toEqual({ nomes: ['Gil Gerente'], hora: '10:12' });

      await banco.novo('alimentos_caso_passo', { tenant_id: T, chamado_id: meu, passo: 'responder', pedido: randomUUID(), feito_por_nome: 'Gil Gerente' });
      expect((await lidos(em(2)))[0].t.marcas.map((m) => m.passo)).toEqual(['responder']);
      const outro = await caso({ telefone: '5521900000082', em: '2027-01-19T13:31:00Z' });
      expect((await lidos(em(3))).map((x) => [x.t.caso.id, x.t.relatos.length])).toEqual([[outro, 2], [meu, 2]]);
      await q(`update atendimento_chamado set status = 'resolvido' where id = any($1::uuid[])`, [[meu, outro]]);
      expect(await avisa.casos([T], em(4))).toEqual({ lidos: [], naoLidos: [] });
    });

    it('a regra do estado: quantas coisas faltam na loja de São Paulo, sem o nome de ninguém; na do Rio, nada é contado', async () => {
      await gravarAEquipe(banco);
      const { lidos } = await avisa.regras(await lojas(), new Set(), em(0));
      expect(lidos.get(centro.id)).toEqual({ uf: 'RJ', regra: null, falta: [], comRascunho: 0 });
      const doNorte = lidos.get(norte.id)!;
      expect(doNorte).toMatchObject({ uf: 'SP', regra: { situacao: 'vem', desde: '2027-02-01', faltam: 13 } });
      expect(doNorte.falta.map((f) => f.chave)).toEqual(expect.arrayContaining(['procedimentos', 'curso', 'exame', 'pacote', 'cartaz']));
      expect(JSON.stringify(doNorte)).not.toMatch(/Diego|Luana|Igor/);

      // Resolvida na tela: com o aviso aberto, relê em 15 minutos; sem, em uma hora.
      await banco.novo('alimentos_pia', { tenant_id: T, unidade_id: norte.id, nome: 'Pia da cozinha' });
      const cartaz = async (minutos: number, comAviso: string[]) => (await avisa.regras(await lojas(), new Set(comAviso), em(minutos))).lidos.get(norte.id)!.falta.find((f) => f.chave === 'cartaz')!.titulo;
      expect([await cartaz(14, [norte.id]), await cartaz(16, []), await cartaz(16, [norte.id])]).toEqual(['O cartaz das mãos', 'O cartaz das mãos', 'O cartaz das mãos em 1 pia']);
    });

    it('o cadastro: a etiqueta que passa da regra, com a loja da regra, e os pratos de quem começou ou tem regra do estado', async () => {
      const ficha = (nome: string, dias: number) => banco.novo('ficha_tecnica', { tenant_id: T, nome, validade_dias: dias, etiqueta: JSON.stringify({ tipo: 'pronta' }) });
      const ler = async (v: Volta) => {
        const empresas = await avisa.empresas([T]);
        return { etiquetas: (await avisa.etiquetas(empresas, new Set([T]), v)).lidos.get(T), pratos: (await avisa.pratos(empresas, new Set([T]), v)).lidos.get(T) };
      };
      expect(await ler(em(0))).toEqual({ etiquetas: null, pratos: [] });
      await ficha('Arroz cozido', 5);
      await ficha('Molho da casa', 2);
      const bacon = await banco.produto('X-bacon especial');
      await banco.produto('Água com gás');
      const { etiquetas, pratos } = await ler(em(15));
      expect([etiquetas!.loja.id, etiquetas!.prazos.map((p) => [p.nome, p.situacao, p.dias, p.mudarPara])]).toEqual([norte.id, [['Arroz cozido', 'vai_passar', 5, 3]]]);
      expect(new Set(pratos!.map((p) => p.nome))).toEqual(new Set(['X-bacon especial', 'Água com gás']));
      expect(pratos!.every((p) => !!p.falta)).toBe(true);

      // Sem regra do estado, quem nunca informou nenhum prato não é cobrado; quem começou, é.
      await q(`delete from fiscal_config where tenant_id = $1 and unidade_id = $2`, [T, norte.id]);
      expect((await ler(em(30))).pratos).toEqual([]);
      await q(`update produto set alergenos_ajuste = $2 where id = $1`, [bacon, JSON.stringify({ conferido: true, contem: ['Soja'], podeConter: [] })]);
      expect((await ler(em(45))).pratos!.map((p) => p.nome)).toEqual(['Água com gás']);
    });

    it('o que não deu para ler sai dito assim, e não derruba o resto', async () => {
      await gravarAEquipe(banco);
      const { preparar, doDesenho } = cenarioDoCaso(banco);
      await preparar();
      const meu = await doDesenho();
      const quebrado = montar(banco.queFalha('from fiscal_config where tenant_id'));
      const empresas = await quebrado.empresas([T]);
      const delas = empresas.flatMap((e) => e.lojas);
      expect((await quebrado.regras(delas, new Set(), em(0))).naoLidos).toEqual([centro.id, norte.id]);
      expect((await quebrado.casos([T], em(0))).naoLidos).toEqual([meu]);
      expect((await quebrado.etiquetas(empresas, new Set(), em(0))).naoLidos).toEqual([T]);
      expect(avisos.length).toBeGreaterThanOrEqual(4);
      expect(avisos.join('\n')).not.toMatch(/Gil|Marina|55219/);
    });
  });
}
