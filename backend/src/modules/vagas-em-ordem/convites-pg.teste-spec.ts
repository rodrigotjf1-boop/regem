import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { hashDoCodigo, novoCodigo } from '../admissao/link-da-admissao';
import { AGORA, naLoja, recusaDe, type BancoDasVagas, type Desenho } from './banco-das-vagas.teste-spec';
import type { ConviteFeito } from './convites.service';
import { codigoDaConversa, codigoDoLink, pecasDasVagas, type ComoMontar, type PecasDasVagas } from './pecas-das-vagas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CONVITE, A PÁGINA EM QUE A PESSOA ESCOLHE O HORÁRIO E A RESPOSTA, no banco de verdade: um horário é de uma pessoa só, e a situação da ficha só
// muda pela mão de alguém da loja.

const DIA_MS = 86_400_000;
const daqui = (dias: number, horas = 0) => new Date(AGORA.getTime() + dias * DIA_MS + horas * 3_600_000);

export function provaDosConvites(banco: BancoDasVagas): void {
  const { T } = banco;
  let p: PecasDasVagas;
  let d: Desenho;
  let centro: string;
  const montar = (o: ComoMontar = {}) => (p = pecasDasVagas(banco, o));
  const convidar = (nomes: string[], o: { pedido?: string; mudar?: boolean; mensagem?: string } = {}, agora = AGORA) =>
    p.convites.convidar(d.gerente, centro, d.chapa, { pedido: randomUUID(), candidatoIds: nomes.map((n) => d.fichas[n] ?? n), ...o }, agora);
  /** Convida quem tem a conversa aberta e devolve o código do link de cada pessoa. */
  const convidadas = async (nomes: string[]): Promise<Record<string, string>> => {
    for (const n of nomes) if (!(await banco.q(`select 1 from pre_entrevista where candidato_id = $1`, [d.fichas[n]])).length) await banco.conversou(d.fichas[n]);
    const antes = p.saidas.length;
    const { convites } = await convidar(nomes);
    expect(convites.map((c) => c.saiu)).toEqual(nomes.map(() => true));
    return Object.fromEntries(convites.map((c, i) => [nomes.find((n) => d.fichas[n] === c.candidatoId)!, codigoDoLink(p.saidas[antes + i])]));
  };
  const ficha = async (nome: string) => (await p.telas.tela(d.presidente, null)).fichas.find((f) => f.id === d.fichas[nome])!;
  const horario = async (dia: string, hora: string) => (await banco.q(`select id::text as id, convite_id::text as convite, cancelado_em from entrevista_horario where unidade_id = $1 and inicio = $2`, [centro, naLoja(dia, hora)]))[0];
  const historico = (nome: string) => banco.q(`select tipo, texto, de, para, autor_nome from candidato_evento where candidato_id = $1 order by criado_em, id`, [d.fichas[nome]]);
  const entrevistaDe = async (nome: string) => {
    const [{ em }] = await banco.q(`select entrevista_em as em from candidato where id = $1`, [d.fichas[nome]]);
    return em && new Date(em).toISOString();
  };

  describe('o convite e a escolha do horário', () => {
    beforeEach(async () => {
      montar();
      d = await banco.desenho();
      centro = banco.centro.id;
    });

    describe('convidar', () => {
      it('as quatro do desenho com um toque da gerente: a mensagem, o link de cada uma e quem falta mandar à mão', async () => {
        for (const n of ['ariel', 'jaci']) await banco.conversou(d.fichas[n]);
        expect(await p.convites.preparar(d.gerente, centro, d.chapa)).toEqual({
          mensagem: 'Oi! Aqui é da Burger da Praça. Recebemos a sua ficha para a vaga de chapa. Quer conversar com a gente? Escolha um horário.', livres: 4,
        });
        const r = await convidar(['ariel', 'jaci', 'rafa', 'tai']);
        expect([r.fora, r.livres, r.convites.length]).toEqual([[], 4, 4]);
        const de = (n: string) => r.convites.find((c: ConviteFeito) => c.candidatoId === d.fichas[n])!;
        expect([de('ariel').saiu, de('ariel').waMe, de('rafa').saiu]).toEqual([true, null, false]);
        expect(decodeURIComponent(de('rafa').waMe!)).toMatch(/^https:\/\/wa\.me\/552199\d{7}\?text=Oi! Aqui é da Burger da Praça\. .*\nhttps?:\/\/\S+\/h\/[A-Za-z0-9_-]{32}$/);
        expect(p.saidas).toHaveLength(2);
        const codigos = [...p.saidas.map(codigoDoLink), codigoDaConversa(de('rafa').waMe), codigoDaConversa(de('tai').waMe)];
        expect(new Set(codigos).size).toBe(4);
        // O banco só guarda a marca do código.
        const gravados = await banco.q(`select * from entrevista_convite where tenant_id = $1 and saiu_por is distinct from 'regem' or tenant_id = $1`, [T]);
        for (const c of codigos) {
          expect(JSON.stringify(gravados)).not.toContain(c);
          expect(gravados.map((g) => g.codigo_hash)).toContain(hashDoCodigo(c));
        }
        expect(await ficha('ariel')).toMatchObject({ andamento: 'convidada', onde: 'Convite mandado hoje', espera: false });
        expect(await ficha('rafa')).toMatchObject({ andamento: 'por_mandar', onde: 'Convite pronto, falta mandar', espera: true });
        // Quem pôs a ficha em Entrevista foi a pessoa que convidou, e o histórico diz.
        expect(await historico('rafa')).toEqual([
          { tipo: 'situacao', texto: 'Situação alterada', de: 'novo', para: 'entrevista', autor_nome: 'Gil Gerente' },
          { tipo: 'entrevista', texto: 'Convidada para escolher o horário da entrevista', de: null, para: null, autor_nome: 'Gil Gerente' },
        ]);
        const trilha = await banco.q(`select detalhe from audit_log where tenant_id = $1 and acao = 'vagas_convidou'`, [T]);
        expect(trilha.map((x) => x.detalhe)).toContainEqual(expect.objectContaining({ pessoas: 4, funcao: 'chapa' }));
        expect(semSorteio(trilha)).not.toMatch(/Ariel|Rafa|2199/);
      });

      it('o toque repetido não manda de novo: um depois do outro, e os dois ao mesmo tempo', async () => {
        await banco.conversou(d.fichas.ariel);
        const pedido = randomUUID();
        const toque = () => convidar(['ariel', 'rafa'], { pedido });
        const fins = await banco.cruzando(`select 1 as ok from candidato where id = $1 for update`, [[d.fichas.ariel, d.fichas.rafa].sort()[0]], [toque, toque]);
        expect(fins.map((f) => (f.status === 'fulfilled' ? f.value.convites.map((c) => c.candidatoId).sort() : String(f.reason)))).toEqual(Array(2).fill([d.fichas.ariel, d.fichas.rafa].sort()));
        expect((await toque()).convites).toHaveLength(2);
        expect(p.saidas).toHaveLength(1);
        expect(await banco.q(`select count(*)::int as n from entrevista_convite where pedido = $1`, [pedido])).toEqual([{ n: 2 }]);
        await recusaDe(convidar(['tai'], { pedido }), 'PEDIDO_USADO');
      });

      it('quem fica de fora, e por quê: a lei, o horário, a entrevista já marcada, o convite no prazo e quem pediu para sair', async () => {
        await convidadas(['rafa']);
        await banco.q(`update candidato set comunicacao_cancelada_em = now() where id = $1`, [d.fichas.jaci]);
        const r = await convidar(['juci', 'sam', 'cris', 'rafa', 'jaci', 'bru', 'tai']);
        expect(r.convites.map((c) => c.candidatoId)).toEqual([d.fichas.tai]);
        const motivo = Object.fromEntries(r.fora.map((x) => [x.nome.split(' ')[0] || 'Bru', x.motivo]));
        expect(motivo).toEqual({
          Juci: 'A lei não deixa nesta vaga.', Sam: 'Não pode no horário da vaga.', Cris: 'Já tem entrevista marcada.', Rafa: 'Já foi convidada e ainda está no prazo.',
          Jaci: 'Pediu para não receber mensagens. Ligue para a pessoa.', Bru: 'Não está mais entre as fichas desta vaga.',
        });
        // Uma só, e ela não pode: a recusa diz o motivo, e nada muda.
        const e = await recusaDe(convidar(['juci']), 'NINGUEM_PARA_CONVIDAR');
        expect([e.message, await banco.situacaoDe(d.fichas.juci)]).toEqual(['A lei não deixa nesta vaga.', 'novo']);
      });

      it('sem nenhum horário livre, ninguém é convidado e nenhuma ficha muda', async () => {
        await banco.q(`update entrevista_horario set cancelado_em = now() where tenant_id = $1 and convite_id is null`, [T]);
        const antes = await banco.situacoesDasFichas();
        await recusaDe(convidar(['ariel']), 'SEM_HORARIO');
        expect([await banco.situacoesDasFichas(), p.saidas]).toEqual([antes, []]);
      });

      it('mudar o horário de Cris: a meia hora dela volta para as outras, o link velho para e o recado diz que é troca', async () => {
        await banco.conversou(d.fichas.cris);
        const velho = novoCodigo();
        await banco.q(`update entrevista_convite set codigo_hash = $2 where candidato_id = $1`, [d.fichas.cris, hashDoCodigo(velho)]);
        expect((await p.escolha.ver(velho)).marcado).toBe('quarta, 14/04, às 15:00');
        await convidar(['cris'], { mudar: true });
        expect(p.saidas[0].texto.split('\n')[0]).toBe('Oi! Aqui é da Burger da Praça. Precisamos mudar o horário da nossa conversa sobre a vaga de chapa. Escolha outro, por favor.');
        expect([(await horario('2027-04-14', '15:00')).convite, await entrevistaDe('cris'), (await p.escolha.ver(velho)).situacao]).toEqual([null, null, 'encerrado']);
        expect((await p.escolha.ver(codigoDoLink(p.saidas[0]))).horarios).toHaveLength(5);
        expect(await banco.situacaoDe(d.fichas.cris)).toBe('entrevista');
      });

      it('o que não saiu pelo número da loja: o link pronto, "mandei", e o código anterior deixa de valer', async () => {
        const { convites: [k] } = await convidar(['rafa']);
        const [primeiro, segundo] = [codigoDaConversa(k.waMe), codigoDaConversa((await p.convites.link(d.gerente, centro, k.id)).waMe)];
        expect([(await p.escolha.ver(primeiro)).situacao, (await p.escolha.ver(segundo)).situacao]).toEqual(['encerrado', 'escolher']);
        for (let i = 0; i < 2; i++) expect(await p.convites.mandei(d.gerente, centro, k.id)).toEqual({ ok: true });
        expect(await ficha('rafa')).toMatchObject({ andamento: 'convidada', espera: false });
        expect((await historico('rafa')).filter((h) => h.tipo === 'comunicacao')).toHaveLength(1);
        // O que saiu pelo número da loja não troca de link.
        const cod = await convidadas(['tai']);
        const [daTai] = await banco.q(`select id::text as id from entrevista_convite where candidato_id = $1`, [d.fichas.tai]);
        await recusaDe(p.convites.link(d.gerente, centro, daTai.id), 'CONVITE_MUDOU');
        expect((await p.escolha.ver(cod.tai)).situacao).toBe('escolher');
        await recusaDe(p.convites.link(d.gerenteDoNorte, banco.norte.id, k.id), 'VAGA_NAO_ENCONTRADA');
      });

      it('o WhatsApp caiu no meio: o convite fica gravado como "falta mandar", com a conversa pronta', async () => {
        montar({ falha: () => new Error('caiu') });
        await banco.conversou(d.fichas.ariel);
        const { convites: [k] } = await convidar(['ariel'], { mensagem: 'Oi, Ariel! Vamos conversar sobre a chapa?' });
        expect([k.saiu, decodeURIComponent(k.waMe!)]).toEqual([false, expect.stringContaining('Oi, Ariel! Vamos conversar sobre a chapa?')]);
        expect((await ficha('ariel')).andamento).toBe('por_mandar');
      });

      it('quem não respondeu ao convite em 3 dias aparece, e pode ser convidado de novo', async () => {
        await convidadas(['ariel']);
        jest.setSystemTime(daqui(3));
        expect(await ficha('ariel')).toMatchObject({ andamento: 'convite_sem_resposta', onde: 'Não respondeu ao convite de 3 dias atrás' });
        expect((await convidar(['ariel'], {}, daqui(2, 5))).convites).toHaveLength(1);
      });
    });

    describe('a página em que a pessoa escolhe', () => {
      it('mostra a loja, a vaga e as horas livres, sem nenhum dado da pessoa', async () => {
        const { ariel } = await convidadas(['ariel']);
        const pagina = await p.escolha.ver(ariel);
        expect(pagina).toEqual({
          situacao: 'escolher', empresa: 'Burger da Praça', loja: 'Loja Centro', vaga: 'Chapa', quando: 'Sexta a domingo, das 18:00 às 02:00', com: 'Gil', marcado: null,
          horarios: ['quarta, 14/04, às 15:30', 'quarta, 14/04, às 16:00', 'quinta, 15/04, às 15:00', 'quinta, 15/04, às 15:30'].map((escrito) => ({ id: expect.any(String), escrito })),
        });
        expect(semSorteio(pagina)).not.toMatch(/Ariel|Souza|Cris|2199/);
      });

      it('escolher marca a entrevista na ficha, e a situação continua a que a gerente pôs', async () => {
        const { ariel } = await convidadas(['ariel']);
        const { id } = await horario('2027-04-14', '15:30');
        const depois = await p.escolha.escolher(ariel, id, daqui(0, 1));
        expect(depois).toMatchObject({ situacao: 'marcado', marcado: 'quarta, 14/04, às 15:30', loja: 'Loja Centro', com: 'Gil', horarios: [] });
        expect(await ficha('ariel')).toMatchObject({ andamento: 'entrevista', onde: 'Entrevista na quarta, 14/04, às 15:30' });
        expect([await entrevistaDe('ariel'), await banco.situacaoDe(d.fichas.ariel)]).toEqual([naLoja('2027-04-14', '15:30'), 'entrevista']);
        expect((await historico('ariel')).pop()).toMatchObject({ tipo: 'entrevista', texto: 'Escolheu a entrevista: quarta, 14/04, às 15:30', autor_nome: 'A própria pessoa, pelo link' });
        // Tocar de novo, na mesma hora ou em outra, não muda a marcada.
        const outra = await horario('2027-04-15', '15:00');
        for (const h of [id, outra.id]) expect((await p.escolha.escolher(ariel, h)).marcado).toBe('quarta, 14/04, às 15:30');
        expect((await horario('2027-04-15', '15:00')).convite).toBeNull();
      });

      it('duas pessoas no mesmo horário, ao mesmo tempo: é de uma só, e a segunda escolhe outro', async () => {
        const codigos = await convidadas(['ariel', 'jaci']);
        const { id } = await horario('2027-04-14', '15:30');
        const fins = await banco.cruzando(`select 1 as ok from entrevista_horario where id = $1 for update`, [id], [() => p.escolha.escolher(codigos.ariel, id), () => p.escolha.escolher(codigos.jaci, id)]);
        expect(fins.map((f) => f.status).sort()).toEqual(['fulfilled', 'rejected']);
        const perdeu = fins[0].status === 'rejected' ? 'ariel' : 'jaci';
        const recusa = (fins.find((f) => f.status === 'rejected') as PromiseRejectedResult).reason.getResponse();
        expect([recusa.code, recusa.message]).toEqual(['HORARIO_TOMADO', 'Este horário acabou de ser escolhido por outra pessoa. Escolha outro.']);
        const sobraram = recusa.details.horarios;
        expect(sobraram.map((h: any) => h.escrito)).toEqual(['quarta, 14/04, às 16:00', 'quinta, 15/04, às 15:00', 'quinta, 15/04, às 15:30']);
        expect(await entrevistaDe(perdeu)).toBeNull();
        expect(await p.escolha.escolher(codigos[perdeu], sobraram[0].id)).toMatchObject({ situacao: 'marcado', marcado: 'quarta, 14/04, às 16:00' });
        expect(await banco.q(`select count(*)::int as n, count(distinct convite_id)::int as c from entrevista_horario where tenant_id = $1 and convite_id is not null`, [T])).toEqual([{ n: 3, c: 3 }]);
      });

      it('a mesma pessoa em dois horários ao mesmo tempo fica com um', async () => {
        const { ariel } = await convidadas(['ariel']);
        const [a, b] = [await horario('2027-04-14', '15:30'), await horario('2027-04-15', '15:00')];
        const fins = await banco.cruzando(`select 1 as ok from candidato where id = $1 for update`, [d.fichas.ariel], [() => p.escolha.escolher(ariel, a.id), () => p.escolha.escolher(ariel, b.id)]);
        const marcados = fins.map((f) => (f as PromiseFulfilledResult<any>).value.marcado);
        expect(marcados[0]).toBe(marcados[1]);
        expect(await banco.q(`select count(*)::int as n from entrevista_horario h join entrevista_convite k on k.id = h.convite_id where k.candidato_id = $1`, [d.fichas.ariel])).toEqual([{ n: 1 }]);
      });

      it('"não vou poder ir": a hora volta para as outras, a loja vê o recado, e a situação da ficha não muda', async () => {
        const { ariel } = await convidadas(['ariel']);
        const { id } = await horario('2027-04-14', '15:30');
        await p.escolha.escolher(ariel, id);
        for (let i = 0; i < 2; i++) expect(await p.escolha.naoPosso(ariel)).toMatchObject({ situacao: 'avisado', loja: 'Loja Centro', horarios: [], marcado: null });
        expect([(await horario('2027-04-14', '15:30')).convite, await entrevistaDe('ariel'), await banco.situacaoDe(d.fichas.ariel)]).toEqual([null, null, 'entrevista']);
        expect(await ficha('ariel')).toMatchObject({ andamento: 'nao_pode', onde: 'Avisou que não pode ir. Convide de novo', espera: true, podeConvidar: true });
        expect((await historico('ariel')).filter((h) => h.texto === 'Avisou que não pode ir à entrevista de quarta, 14/04, às 15:30')).toHaveLength(1);
        // Depois do aviso, o link não marca mais.
        expect((await p.escolha.escolher(ariel, id)).situacao).toBe('avisado');
        expect((await convidar(['ariel'])).convites).toHaveLength(1);
      });

      it('o código errado, o vencido, o trocado, a vaga que fechou e a loja sem as vagas dão a mesma página', async () => {
        const ENCERRADA = { situacao: 'encerrado', empresa: null, loja: null, vaga: null, quando: null, com: null, marcado: null, horarios: [] };
        const { ariel, tai } = await convidadas(['ariel', 'tai']);
        const { id } = await horario('2027-04-14', '15:30');
        for (const ruim of [novoCodigo(), 'curto', '', null, { a: 1 }, `${ariel}x`]) {
          expect(await p.escolha.ver(ruim)).toEqual(ENCERRADA);
          expect(await p.escolha.escolher(ruim, id)).toEqual(ENCERRADA);
          expect(await p.escolha.naoPosso(ruim)).toEqual(ENCERRADA);
        }
        expect([await p.escolha.ver(ariel, daqui(7)), await p.escolha.escolher(ariel, id, daqui(7))]).toEqual([ENCERRADA, ENCERRADA]);
        const [vaga] = (await p.telas.tela(d.presidente, null)).vagas;
        const desligar = () => banco.novo('modulo_ativacao', { tenant_id: T, unidade_id: centro, modulo: 'vagas', ativo: false });
        await desligar();
        expect(await p.escolha.ver(ariel)).toEqual(ENCERRADA);
        await banco.q(`delete from modulo_ativacao where tenant_id = $1`, [T]);
        // Tai já marcou: a vaga fecha, e a entrevista dela continua.
        await p.escolha.escolher(tai, id);
        await p.abertas.fechar(d.gerente, centro, d.chapa, { versao: vaga.versao });
        expect([await p.escolha.ver(ariel), (await p.escolha.ver(tai)).marcado]).toEqual([ENCERRADA, 'quarta, 14/04, às 15:30']);
        delete process.env.VAGAS_EM_ORDEM;
        expect(await p.escolha.ver(tai)).toEqual(ENCERRADA);
      });

      it('o horário de outra loja, o que a loja tirou e o que já passou não se escolhem', async () => {
        const { ariel } = await convidadas(['ariel']);
        const [doNorte] = await banco.q(`select id::text as id from entrevista_horario where unidade_id = $1 limit 1`, [banco.norte.id]);
        await recusaDe(p.escolha.escolher(ariel, doNorte.id), 'HORARIO_TOMADO');
        const { id } = await horario('2027-04-14', '15:30');
        await p.horarios.tirar(d.gerente, centro, id);
        await recusaDe(p.escolha.escolher(ariel, id), 'HORARIO_TOMADO');
        const { id: das16 } = await horario('2027-04-14', '16:00');
        const e = await recusaDe(p.escolha.escolher(ariel, das16, new Date(naLoja('2027-04-14', '16:00'))), 'HORARIO_TOMADO');
        expect(e.details.horarios).toHaveLength(2);
        expect(await entrevistaDe('ariel')).toBeNull();
      });

      it('quem marcou abre o link até um dia depois da conversa', async () => {
        const { ariel } = await convidadas(['ariel']);
        await p.escolha.escolher(ariel, (await horario('2027-04-15', '15:30')).id);
        expect((await p.escolha.ver(ariel, new Date(naLoja('2027-04-16', '15:00')))).situacao).toBe('marcado');
        expect((await p.escolha.ver(ariel, new Date(naLoja('2027-04-16', '16:00')))).situacao).toBe('encerrado');
      });
    });

    describe('responder', () => {
      const responder = (nome: string, o: { pedido?: string; texto?: string; aMao?: boolean } = {}) => p.convites.responder(d.gerente, centro, d.chapa, d.fichas[nome], { pedido: randomUUID(), ...o });

      it('o recado pronto sai uma vez só, sem mudar a situação nem a ordem', async () => {
        await banco.conversou(d.fichas.sam);
        const pedido = randomUUID();
        for (let i = 0; i < 2; i++) expect(await responder('sam', { pedido })).toEqual({ saiu: true, waMe: null });
        expect(p.saidas.map((s) => s.texto)).toEqual(['Oi, Sam. Esta vaga é de sexta a domingo, das 18:00 às 02:00. Se o seu horário mudar, responda aqui.']);
        expect([await banco.situacaoDe(d.fichas.sam), (await ficha('sam')).onde]).toEqual(['novo', 'Respondida hoje']);
      });
      it('fora da conversa aberta não sai: a conversa pronta fica com quem respondeu, e só conta depois de mandada', async () => {
        const pedido = randomUUID();
        const r = await responder('dani', { pedido, texto: 'Oi, Dani! Me conta quando você pode vir.' });
        expect([r.saiu, decodeURIComponent(r.waMe!)]).toEqual([false, expect.stringContaining('Oi, Dani! Me conta quando você pode vir.')]);
        expect((await ficha('dani')).andamento).toBe('sem_resposta');
        expect(await responder('dani', { pedido, aMao: true })).toEqual({ saiu: true, waMe: null });
        expect((await ficha('dani')).andamento).toBe('respondida');
      });
      it('quem pediu para falar com uma pessoa deixa de esperar; quem pediu para sair não recebe', async () => {
        await banco.q(`update candidato set pessoa_pedida_em = $2, pessoa_pedida_motivo = 'pre_entrevista' where id = $1`, [d.fichas.val, naLoja('2027-04-11', '20:00')]);
        await banco.conversou(d.fichas.val);
        expect((await p.telas.ficha(d.gerente, centro, d.fichas.val, d.chapa)).pediuPessoa).toBe(true);
        await responder('val');
        expect((await p.telas.ficha(d.gerente, centro, d.fichas.val, d.chapa)).pediuPessoa).toBe(false);
        await banco.q(`update candidato set comunicacao_cancelada_em = now() where id = $1`, [d.fichas.noa]);
        await recusaDe(responder('noa'), 'PEDIU_PARA_SAIR');
        expect(p.saidas).toHaveLength(1);
      });
    });
  });
}
