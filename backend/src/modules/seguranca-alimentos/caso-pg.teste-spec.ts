import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { travaDaEmpresa } from './alimentos.comum';
import { AGORA, recusou, type BancoDosAlimentos, type QuemMexe } from './banco-dos-alimentos.teste-spec';
import type { PassoDoCaso } from './caso-contas';
import { cenarioDoCaso, FONE, NA_VESPERA, ONTEM } from './caso-do-desenho.teste-spec';
import type { CasoPassouMal } from './caso-tela';
import { CasoController } from './caso.controller';
import { CasoService } from './caso.service';
import type { MarcaDoCaso } from './dto/caso.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CASO "PASSEI MAL" no banco de verdade (SA-12): o que o Regem junta do pedido, do estoque, das medidas e da escala; quantas pessoas são; quem
// vê e quem anota. O chamado é gravado como a triagem o grava, com os sinais em objetos. A impressora é de mentira. Os telefones são inventados.

const OUTRO_FONE = '5521900000082';

export function provaDoCaso(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;

  describe('o caso do cliente que passou mal', () => {
    let quem: QuemMexe;
    let servico: CasoService;
    let impressas: { loja: string; etiquetas: string[][] }[];
    let temImpressora: boolean;
    let regras: VencimentoRegrasService;
    let bacon: string;
    let batata: string;

    const { pedido, equipamento, naEscala, caso, doDesenho, preparar } = cenarioDoCaso(banco);
    const codigo = async (p: Promise<unknown>) => (await recusou(p)).slice(0, 2);

    const abrir = (u: AuthUser, id: string): Promise<CasoPassouMal> => servico.abrir(u, u.unidadeId ?? null, id);
    const marcar = (u: AuthUser, id: string, passo: MarcaDoCaso, toque: string = randomUUID()) => servico.marcar(u, u.unidadeId ?? null, id, { passo, pedido: toque });
    const juntou = (c: CasoPassouMal, chave: string) => c.juntei.find((x) => x.chave === chave);
    const passo = (c: CasoPassouMal, p: PassoDoCaso) => c.fazer.find((x) => x.passo === p);

    beforeEach(async () => {
      quem = await banco.quemMexe();
      impressas = [];
      temImpressora = true;
      const etiquetas = { imprimirAvulsas: async (_t: string, loja: string, e: string[][]) => (temImpressora ? !!impressas.push({ loja, etiquetas: e }) : false) } as any;
      regras = new VencimentoRegrasService(banco.db);
      servico = new CasoService(banco.db, banco.auditoria, etiquetas, regras);
      ({ bacon, batata } = await preparar());
    });

    it('o caso do desenho: o pedido, quem mais levou, de onde veio a carne, as temperaturas e quem estava na cozinha', async () => {
      const id = await doDesenho();
      // Os outros pedidos do turno: três levaram um dos dois. O da véspera, o da outra loja, o cancelado e o do suco não contam.
      await pedido({ numero: 4822, telefone: null });
      await pedido({ numero: 4823, telefone: null, itens: [[bacon, 'X-bacon especial', 2]], em: '2027-01-19T04:00:00Z' }); // 01:00: ainda é o turno da véspera
      const suco = await banco.produto('Suco');
      await banco.novo('comanda_item', {
        tenant_id: T, produto_id: batata, descricao: 'Batata com queijo', quantidade: 1, preco_unitario: 20,
        comanda_id: await banco.novo('comanda', { tenant_id: T, unidade_id: banco.centro.id, status: 'fechada', aberta_em: NA_VESPERA, fechada_em: NA_VESPERA }),
      });
      await pedido({ numero: 4820, telefone: null, em: '2027-01-17T23:00:00Z' });
      await pedido({ numero: 4824, telefone: null, loja: banco.norte });
      await pedido({ numero: 4825, telefone: null, status: 'cancelado' });
      await pedido({ numero: 4826, telefone: null, itens: [[suco, 'Suco', 1]] });
      await equipamento('Geladeira de carnes', [['17:00', 3.3]]);
      await equipamento('Freezer do hambúrguer', [['17:00', -19.1]]);
      await equipamento('Geladeira dos molhos', [['19:30', 8, true]]);
      await naEscala('Ana Souza', 'Cozinheira', { mexe: true });
      await naEscala('Téo Lima', 'Chapeiro');
      await naEscala('Rui Faltou', 'Cozinheira', { mexe: true, presenca: 'falta_injustificada' });
      await naEscala('Gal Garçonete', 'Garçonete', { mexe: false });
      await naEscala('Ivo Do Norte', 'Cozinheira', { mexe: true, loja: banco.norte });
      const fora = await naEscala('Lia Fora', 'Cozinheira', { mexe: true });
      await banco.novo('alimentos_fora_da_comida', { tenant_id: T, colaborador_id: fora, unidade_id: banco.centro.id, dia: ONTEM, pedido: randomUUID() });

      const c = await abrir(quem.gerente, id);
      expect(c).toMatchObject({ id, loja: { id: banco.centro.id, nome: 'Loja Centro' }, aberto: true, voltar: null, maisDeUma: null });
      expect(c.faixa).toEqual({ tom: 'crit', titulo: 'Um cliente escreveu que passou mal', texto: 'O robô saiu da conversa às 10:12. O aviso ainda não foi para ninguém: veja quem é chamado, nos ajustes.' });
      expect(c.fazer.map((p) => [p.passo, p.feito, p.marca])).toEqual([['responder', null, null], ['tirar', null, null], ['separar', null, null], ['guardar', 'Feito', null], ['vigilancia', null, null]]);
      expect(passo(c, 'separar')?.texto).toBe('Blend de carne de 15/01. Etiqueta "NÃO USAR".');
      expect(c.juntei.map((j) => [j.chave, j.linhas, j.nota, j.sabe])).toEqual([
        ['pedido', ['Pedido 4821 · Regem, de 18/01/2027, às 20:14'], null, true],
        ['itens', ['X-bacon especial e Batata com queijo'], null, true],
        ['outros', ['2 pedidos com X-bacon especial', '1 pedido com Batata com queijo'], 'Ninguém mais reclamou', true],
        ['ingredientes', ['Blend de carne, recebido em 15/01/2027 · Frigorífico Serra Azul · lote SA-77'], 'Pela ordem de validade do estoque. Sem ficha técnica, não sei o que foi em Batata com queijo.', true],
        ['medidas', ['Freezer do hambúrguer: −19,1 °C, às 17:00', 'Geladeira de carnes: 3,3 °C, às 17:00', 'Geladeira dos molhos: ninguém mediu às 17:00; 8 °C, às 19:30 (fora da faixa)'], null, true],
        ['quem', ['Ana Souza e Téo Lima (Chapeiro)'], 'Pela escala. Só o presidente e o gerente veem', true],
        ['amostra', ['Esta loja não guarda'], 'A regra pede de quem serve por quilo ou bufê', true],
      ]);
      expect(c.resposta).toContain('Quem fala é Gil, gerente da loja. Já estou olhando o seu pedido de ontem e como ele foi feito. Volto a falar com você ainda hoje, até as 13:00.');
      expect(c.pratos).toEqual([{ id: bacon, nome: 'X-bacon especial', fora: false }, { id: batata, nome: 'Batata com queijo', fora: false }]);
      expect(c.pode).toEqual({ marcar: true, avisar: true, tirar: true, etiquetas: true });

      // Quem atende e não é o gerente vê o mesmo, menos quem estava na cozinha: a linha nem existe.
      const dela = await abrir(quem.supervisora, id);
      expect(dela.juntei.map((j) => j.chave)).toEqual(['pedido', 'itens', 'outros', 'ingredientes', 'medidas', 'amostra']);
      expect(JSON.stringify(dela)).not.toContain('Ana Souza');
      expect(dela.pode).toEqual({ marcar: true, avisar: false, tirar: false, etiquetas: true });
    });

    it('o pedido que o caso não diz: pelo número, pelo telefone e com a dúvida escrita; o telefone que é de muitos não acha ninguém', async () => {
      const meu = await pedido();
      await pedido({ em: '2027-01-16T23:00:00Z', telefone: OUTRO_FONE }); // o 4821 de outro dia, de outra pessoa
      const pelo = async (o: Parameters<typeof caso>[0]) => juntou(await abrir(quem.gerente, await caso(o)), 'pedido');
      const daVespera = ['Pedido 4821 · Regem, de 18/01/2027, às 20:14'];
      // O número com o telefone casando não deixa dúvida; sem o telefone, há dois.
      expect(await pelo({ numero: 'Nº 4821' })).toMatchObject({ linhas: daVespera, nota: null });
      expect(await pelo({ numero: '4821', telefone: null })).toMatchObject({ linhas: daVespera, nota: 'Há mais de um pedido com este número nos últimos dias. Confira com o cliente.' });
      const peloTelefone = await abrir(quem.gerente, await caso({}));
      expect(juntou(peloTelefone, 'pedido')).toMatchObject({ linhas: daVespera, nota: 'É o último pedido deste telefone. Confira com o cliente.' });
      // O pedido suposto não entra no texto da resposta.
      expect(peloTelefone.resposta).toContain('Quero olhar o seu pedido e como ele foi feito: você me diz o dia, a hora e o que comeu?');
      // O pedido que chegou e ainda espera a loja conferir o pagamento também é dele (ERR-2110).
      await q(`update pedido_externo set status = 'entregue' where id = $1`, [meu.id]);
      expect(await pelo({})).toMatchObject({ linhas: daVespera });
      await q(`update pedido_externo set cliente_telefone = '0800 000 0000', canal = 'ifood' where id = $1`, [meu.id]);
      const semNada = await abrir(quem.gerente, await caso({ telefone: '0800 000 0000' }));
      expect(juntou(semNada, 'pedido')).toMatchObject({ linhas: ['Não sei qual é'], sabe: false });
      expect(semNada.juntei.map((j) => [j.chave, j.sabe])).toEqual([['pedido', false], ['medidas', false]]);
      expect(semNada.pratos).toEqual([]);
      expect(semNada.pode).toMatchObject({ etiquetas: false });
    });

    it('duas pessoas com o mesmo prato em três dias: trate como surto, com a Vigilância em primeiro lugar', async () => {
      const id = await doDesenho();
      const doOutro = await pedido({ numero: 4830, telefone: OUTRO_FONE, itens: [[bacon, 'X-bacon especial', 1]] });
      const outro = await caso({ pedidoId: doOutro.id, telefone: OUTRO_FONE, em: '2027-01-19T13:31:00Z', mensagem: 'Eu passei mal depois do hambúrguer de ontem.' });
      for (const [de, linha] of [[id, '1 deles reclamou em 19/01, às 10:31'], [outro, '1 deles reclamou em 19/01, às 10:12']]) {
        const c = await abrir(quem.gerente, de);
        expect(c.faixa).toMatchObject({ tom: 'crit', titulo: 'Duas pessoas: trate como surto' });
        expect(c.fazer.map((p) => p.passo)).toEqual(['vigilancia', 'tirar', 'separar', 'responder', 'guardar']);
        expect(juntou(c, 'outros')?.nota).toBe(linha);
      }
      // A mesma pessoa que escreve de novo é uma só; o caso da outra loja e o de outro assunto também não somam.
      await q(`update atendimento_chamado set telefone = $2 where id = $1`, [outro, FONE]);
      expect((await abrir(quem.gerente, id)).faixa.titulo).toBe('Um cliente escreveu que passou mal');
      await q(`update atendimento_chamado set telefone = $2, unidade_id = $3 where id = $1`, [outro, OUTRO_FONE, banco.norte.id]);
      expect((await abrir(quem.gerente, id)).faixa.titulo).toBe('Um cliente escreveu que passou mal');
      await q(`update atendimento_chamado set unidade_id = $2, sinais = '[]' where id = $1`, [outro, banco.centro.id]);
      expect((await abrir(quem.gerente, id)).faixa.titulo).toBe('Um cliente escreveu que passou mal');
    });

    it('o caso sem loja é da loja do pedido dele; sem os dois, o que é da cozinha sai como não sabido', async () => {
      const doNorte = await pedido({ loja: banco.norte });
      const id = await caso({ loja: null, pedidoId: doNorte.id });
      expect((await abrir(quem.gerenteDoNorte, id)).loja?.nome).toBe('Loja Norte');
      expect((await abrir(quem.presidente, id)).loja?.nome).toBe('Loja Norte');
      // O gerente do centro não vê o caso do pedido do norte.
      expect(await recusou(abrir(quem.gerente, id))).toEqual([404, 'CASO_NAO_ENCONTRADO', 'Caso não encontrado.']);

      const semLoja = await pedido({ loja: null, numero: 77, telefone: null });
      const perdido = await abrir(quem.gerente, await caso({ loja: null, pedidoId: semLoja.id, telefone: null }));
      expect(perdido).toMatchObject({ loja: null, pode: { marcar: true, tirar: false, etiquetas: false } });
      expect(juntou(perdido, 'medidas')).toMatchObject({ linhas: ['O caso e o pedido não dizem de que loja são'], sabe: false });
      expect(perdido.juntei.some((j) => ['quem', 'amostra', 'outros'].includes(j.chave))).toBe(false);
      expect(await codigo(servico.imprimir(quem.gerente, banco.centro.id, perdido.id))).toEqual([409, 'CASO_SEM_LOJA']);
    });

    it('a outra loja, a outra empresa e o caso de outro assunto não existem para quem pede', async () => {
      const id = await doDesenho();
      const naoExiste = [404, 'CASO_NAO_ENCONTRADO'];
      expect(await codigo(abrir(quem.gerenteDoNorte, id))).toEqual(naoExiste);
      expect(await codigo(marcar(quem.gerenteDoNorte, id, 'responder'))).toEqual(naoExiste);
      expect(await codigo(servico.pdf(quem.gerenteDoNorte, banco.norte.id, id))).toEqual(naoExiste);
      const deFora = await banco.usuario(T2, 'Vera Vizinha', 'presidente', null);
      for (const pede of [() => abrir(deFora, id), () => marcar(deFora, id, 'responder'), () => servico.imprimir(deFora, null, id)]) expect(await codigo(pede())).toEqual(naoExiste);
      expect(await codigo(abrir(quem.gerente, await caso({ sinais: [] })))).toEqual(naoExiste);
      expect(await codigo(abrir(quem.gerente, randomUUID()))).toEqual(naoExiste);
    });

    it('"Já falei": fica com quem fez e a hora, dois toques valem um, e desfazer guarda quem desfez', async () => {
      const id = await doDesenho();
      const toque = randomUUID();
      const r = await marcar(quem.gerente, id, 'responder', toque);
      expect([r.feito, r.repetido]).toEqual(['Anotado: você falou com o cliente.', false]);
      expect(passo(r.caso, 'responder')).toMatchObject({ feito: 'Gil, às 10:40', primeiro: false });
      expect(r.caso.voltar).toBe('Volte a falar com o cliente até as 13:00.');
      expect((await marcar(quem.gerente, id, 'responder', toque)).repetido).toBe(true);
      // Outra pessoa marca o mesmo: fica o primeiro.
      const deNovo = await marcar(quem.supervisora, id, 'responder');
      expect([deNovo.repetido, passo(deNovo.caso, 'responder')?.feito]).toEqual([true, 'Gil, às 10:40']);
      expect(await codigo(marcar(quem.gerente, id, 'separar', toque))).toEqual([409, 'PEDIDO_USADO']);
      expect((await banco.trilhaDaqui('caso_anotou')).filter((t: any) => t.de === id)).toEqual([{ detalhe: { passo: 'Falou com o cliente' }, de: id, loja: banco.centro.id }]);

      const marca = passo(r.caso, 'responder')?.marca as string;
      jest.setSystemTime(new Date(AGORA.getTime() + 60_000));
      const desfeito = await servico.desfazer(quem.supervisora, banco.centro.id, id, marca);
      expect([desfeito.repetido, passo(desfeito.caso, 'responder')?.feito, desfeito.caso.voltar]).toEqual([false, null, null]);
      expect((await servico.desfazer(quem.supervisora, banco.centro.id, id, marca)).repetido).toBe(true);
      expect((await banco.trilhaDaqui('caso_desfez')).filter((t: any) => t.de === id)).toHaveLength(1);
      expect(await q(`select passo, feito_por_nome as fez, desfeito_por_nome as desfez from alimentos_caso_passo where chamado_id = $1`, [id])).toEqual([
        { passo: 'responder', fez: 'Gil Gerente', desfez: 'Sônia Supervisora' },
      ]);
      expect((await marcar(quem.supervisora, id, 'responder')).repetido).toBe(false);
      expect(await codigo(servico.desfazer(quem.gerente, banco.centro.id, await caso({}), marca))).toEqual([404, 'ANOTACAO_NAO_ENCONTRADA']);

      // No dia seguinte, a hora prometida passou: a tela diz desde quando o cliente espera.
      jest.setSystemTime(new Date('2027-01-20T13:00:00Z'));
      expect((await abrir(quem.gerente, id)).voltar).toBe('Sônia falou com o cliente ontem, às 10:41. Volte a falar com ele hoje.');
      await q(`update atendimento_chamado set status = 'resolvido' where id = $1`, [id]);
      const fechado = await abrir(quem.gerente, id);
      expect([fechado.aberto, fechado.voltar, passo(fechado, 'guardar')?.texto]).toEqual([false, null, 'O caso foi fechado. Os registros seguem o tempo de guarda da loja.']);
    });

    it('duas pessoas da equipe tocam ao mesmo tempo: uma anotação só', async () => {
      const id = await doDesenho();
      const r = await banco.aoMesmoTempo((c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), [
        () => marcar(quem.gerente, id, 'separar'),
        () => marcar(quem.supervisora, id, 'separar'),
      ]);
      expect(r.map((x: any) => x.value.repetido).sort()).toEqual([false, true]);
      expect(await q(`select count(*)::int as n from alimentos_caso_passo where chamado_id = $1`, [id])).toEqual([{ n: 1 }]);
      expect((await banco.trilhaDaqui('caso_anotou')).filter((t: any) => t.de === id)).toHaveLength(1);
    });

    it('"Mais de uma pessoa": quem leu a conversa diz, e o Regem trata como surto', async () => {
      const id = await doDesenho();
      const r = await marcar(quem.supervisora, id, 'mais_de_uma');
      expect(r.caso.faixa.titulo).toBe('Duas pessoas: trate como surto');
      expect(r.caso.maisDeUma?.dito).toBe('Mais de uma pessoa passou mal: Sônia, às 10:40');
      expect(r.caso.fazer[0]).toMatchObject({ passo: 'vigilancia', primeiro: true });
      const desfeito = await servico.desfazer(quem.supervisora, banco.centro.id, id, r.caso.maisDeUma?.marca as string);
      expect(desfeito.caso.faixa.titulo).toBe('Um cliente escreveu que passou mal');
    });

    it('avisar a Vigilância é do presidente e do gerente, e o suporte da DMS só lê', async () => {
      const id = await doDesenho();
      expect((await codigo(marcar(quem.supervisora, id, 'vigilancia')))[0]).toBe(403);
      const suporte = { ...quem.gerente, categoria: 'suporte' } as unknown as AuthUser;
      const visto = await abrir(suporte, id);
      expect(visto.pode).toEqual({ marcar: false, avisar: false, tirar: false, etiquetas: false });
      expect(juntou(visto, 'quem')).toBeUndefined();
      for (const p of [marcar(suporte, id, 'responder'), servico.imprimir(suporte, banco.centro.id, id)]) expect(await codigo(p)).toEqual([403, 'SO_LEITURA']);
      expect(await q(`select 1 from alimentos_caso_passo where tenant_id = $1`, [T])).toEqual([]);
      expect((await marcar(quem.gerente, id, 'vigilancia')).feito).toBe('Anotado: a Vigilância foi avisada.');
    });

    it('o telefone da Vigilância é o que a distribuição conferiu; sem ele, a tela diz que não tem', async () => {
      const id = await doDesenho();
      const semTelefone = await abrir(quem.gerente, id);
      expect(semTelefone.vigilancia).toMatchObject({ telefone: null });
      expect(passo(semTelefone, 'vigilancia')?.texto).toBe('Com uma pessoa só, a decisão é sua. Eu ainda não tenho o telefone da Vigilância da sua cidade (Rio de Janeiro, RJ): procure no site da prefeitura.');
      const tecnico = { sub: randomUUID(), nome: 'Técnico de teste', perfil: 'tecnico' };
      const r: any = await regras.criar(
        { tipo: 'telefone_da_vigilancia', abrangencia: 'cidade', uf: 'RJ', codigoMunicipio: '3304557', municipio: 'Rio de Janeiro', prazoTipo: 'texto', prazoTexto: '(00) 0000-0000', norma: 'Página de teste', normaUrl: 'https://exemplo.gov.br/fone' } as any,
        tecnico as any,
      );
      await regras.conferir(r.id, { versao: r.versao } as any, tecnico as any);
      const com = await abrir(quem.gerente, id);
      expect(com.vigilancia).toEqual({ cidade: 'Rio de Janeiro, RJ', telefone: '(00) 0000-0000', fonte: 'https://exemplo.gov.br/fone' });
      expect(passo(com, 'vigilancia')?.texto).toBe('Com uma pessoa só, a decisão é sua. O telefone é o da cidade.');
    });

    it('as etiquetas "NÃO USAR": uma por ingrediente que ainda há; sem o lote, uma por prato; sem o pedido, não há o que separar', async () => {
      const id = await doDesenho();
      const imprimir = (u: AuthUser, de: string, copias?: number) => servico.imprimir(u, u.unidadeId ?? null, de, copias);
      expect(await imprimir(quem.supervisora, id, 2)).toEqual({ feito: 'As 2 etiquetas foram para a impressora.', etiquetas: 2 });
      const uma = ['@BNÃO USAR', 'Blend de carne', 'Recebido em 15/01/2027', 'Separado em 19/01/2027'];
      expect(impressas).toEqual([{ loja: banco.centro.id, etiquetas: [uma, uma] }]);
      const semLote = await caso({ pedidoId: (await pedido({ numero: 5, telefone: null })).id, telefone: null });
      expect((await imprimir(quem.gerente, semLote)).feito).toBe('A etiqueta foi para a impressora.');
      expect(impressas[1].etiquetas).toEqual([['@BNÃO USAR', 'X-bacon especial', 'O que sobrou dos ingredientes', 'Separado em 19/01/2027']]);
      temImpressora = false;
      expect(await codigo(imprimir(quem.gerente, id))).toEqual([409, 'SEM_IMPRESSORA']);
      expect(await codigo(imprimir(quem.gerente, await caso({ telefone: null })))).toEqual([409, 'NADA_A_SEPARAR']);
    });

    it('o prato tirado de venda aparece feito, e só nesta loja', async () => {
      const id = await doDesenho();
      await banco.novo('produto_pausa_estoque', { id: randomUUID(), tenant_id: T, unidade_id: banco.norte.id, produto_id: bacon, pausado: true, motivo: MOTIVO_FORA_DE_VENDA });
      expect(passo(await abrir(quem.gerente, id), 'tirar')?.feito).toBeNull();
      await banco.novo('produto_pausa_estoque', { id: randomUUID(), tenant_id: T, unidade_id: banco.centro.id, produto_id: bacon, pausado: true, motivo: MOTIVO_FORA_DE_VENDA });
      const c = await abrir(quem.gerente, id);
      expect(passo(c, 'tirar')).toMatchObject({ feito: 'Feito', texto: 'X-bacon especial: fora de venda. Voltar pede o PIN.' });
      expect(c.pratos.map((p) => p.fora)).toEqual([true, false]);
    });

    it('quem recebeu o aviso no WhatsApp aparece na faixa; o que não saiu não conta', async () => {
      const id = await doDesenho();
      const aviso = (u: AuthUser, enviado: string | null) =>
        banco.novo('aviso_gestor_whatsapp', { id: randomUUID(), tenant_id: T, unidade_id: banco.centro.id, chamado_id: id, colaborador_id: u.colaboradorId, telefone: '5521900000001', tipo: 'ninguem_pegou', situacao: enviado ? 'enviado' : 'falhou', enviado_em: enviado, nivel: 1 });
      await aviso(quem.presidente, null);
      expect((await abrir(quem.gerente, id)).faixa.texto).toContain('O aviso ainda não foi para ninguém');
      await aviso(quem.gerente, '2027-01-19T13:12:20Z');
      expect((await abrir(quem.gerente, id)).faixa.texto).toBe('O robô saiu da conversa às 10:12. O aviso foi para Gil Gerente na mesma hora.');
    });

    it('"Baixar tudo": o papel diz o que a tela diz, sem o telefone inteiro, e o que cada um pode ver', async () => {
      const id = await doDesenho();
      await naEscala('Ana Souza', 'Cozinheira', { mexe: true });
      await marcar(quem.gerente, id, 'responder');
      const { bytes, nome } = await servico.pdf(quem.gerente, banco.centro.id, id);
      expect(nome).toBe('caso-passou-mal-2027-01-19.pdf');
      const texto = paginasDoPdf(bytes).join(' ');
      for (const dito of ['Loja Centro', 'Cliente, final 37', 'Pelo WhatsApp', 'passei a noite passando mal', 'Pedido 4821 · Regem, de 18/01/2027', 'Frigorífico Serra Azul', 'Ana Souza', 'Falou com o cliente', 'Gil Gerente, em 19/01/2027, às 10:40', 'Ninguém mais escreveu que passou mal'])
        expect(texto).toContain(dito);
      expect(texto).not.toContain('90000');
      const dela = paginasDoPdf((await servico.pdf(quem.supervisora, banco.centro.id, id)).bytes).join(' ');
      expect(dela).toContain('Pedido 4821 · Regem, de 18/01/2027');
      expect(dela).not.toContain('Ana Souza');
      // Abrir e baixar não gravam nada no caso do Atendimento.
      expect(await q(`select status, responsavel_id from atendimento_chamado where id = $1`, [id])).toEqual([{ status: 'aberto', responsavel_id: null }]);
    });

    it('a porta recusa o campo de fora antes de gravar, e a peça desligada não abre nada', async () => {
      const id = await doDesenho();
      const porta = new CasoController(servico);
      const g = quem.gerente;
      const bom = { passo: 'responder', pedido: randomUUID() };
      for (const corpo of [{ ...bom, motivo: 'enjoo' }, { ...bom, passo: 'guardar' }, { passo: 'responder' }, { ...bom, pedido: 'x' }])
        expect((await recusou((async () => porta.marcar(g, banco.centro.id, id, corpo))()))[0]).toBe(400);
      for (const corpo of [{ copias: 0 }, { copias: 11 }, { copias: '2' }, { loja: banco.norte.id }]) expect((await recusou((async () => porta.etiquetas(g, banco.centro.id, id, corpo))()))[0]).toBe(400);
      expect((await recusou((async () => porta.abrir(g, banco.centro.id, 'nada', {}))()))[0]).toBe(400);
      expect(await q(`select 1 from alimentos_caso_passo where tenant_id = $1`, [T])).toEqual([]);
      expect((await porta.marcar(g, banco.centro.id, id, bom)).repetido).toBe(false);

      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        for (const p of [abrir(g, id), marcar(g, id, 'separar'), servico.imprimir(g, banco.centro.id, id), servico.pdf(g, banco.centro.id, id), servico.desfazer(g, banco.centro.id, id, randomUUID())])
          expect((await codigo(p))[1]).toBe('ALIMENTOS_INDISPONIVEL');
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
    });
  });
}
