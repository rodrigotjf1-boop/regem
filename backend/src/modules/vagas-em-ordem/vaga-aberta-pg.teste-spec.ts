import { randomUUID } from 'node:crypto';
import { hashDoCodigo, novoCodigo } from '../admissao/link-da-admissao';
import { AGORA, naLoja, recusaDe, type BancoDasVagas, type Desenho } from './banco-das-vagas.teste-spec';
import { pecasDasVagas, type ComoMontar, type PecasDasVagas } from './pecas-das-vagas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VAGA ABERTA, OS HORÁRIOS, OS AJUSTES, O LEMBRETE e o que as telas antigas (a Página de vagas e a ficha) fazem com a chave ligada.

const EM = (dia: string, hora: string) => new Date(naLoja(dia, hora));

export function provaDaVagaAberta(banco: BancoDasVagas): void {
  const { T } = banco;
  let p: PecasDasVagas;
  let d: Desenho;
  let centro: string;
  const montar = (o: ComoMontar = {}) => (p = pecasDasVagas(banco, o));
  const tela = (u = d.presidente) => p.telas.tela(u, u.unidadeId ?? null);
  const daPagina = async (loja = centro) => Object.fromEntries((await banco.q(`select funcoes from vaga_pagina where unidade_id = $1`, [loja]))[0].funcoes.map((f: any) => [f.codigo, f.aberta]));
  const DE_DIA = { dias: ['seg', 'ter', 'qua', 'qui', 'sex'], entrada: '08:00', saida: '16:20' };

  describe('a vaga aberta', () => {
    beforeEach(async () => {
      montar();
      d = await banco.desenho();
      centro = banco.centro.id;
    });

    it('abrir uma função da Página de vagas liga as duas; o segundo toque não abre outra', async () => {
      const pedido = { lojaId: centro, funcao: 'caixa', ...DE_DIA };
      const r = await p.abertas.abrir(d.gerente, centro, pedido);
      expect(await p.abertas.abrir(d.gerente, centro, { ...pedido, dias: [...DE_DIA.dias].reverse() })).toEqual(r);
      const t = await tela(d.gerente);
      expect(t.vagas.find((v) => v.id === r.id)).toMatchObject({ nome: 'Caixa', quando: 'Segunda a sexta, das 08:00 às 16:20', abertaHa: 0, fichas: 0 });
      expect([await daPagina(), t.paraAbrir]).toEqual([{ chapa: true, caixa: true }, []]);
      await recusaDe(p.abertas.abrir(d.gerente, centro, { ...pedido, entrada: '09:00' }), 'JA_ABERTA');
      expect(await banco.q(`select count(*)::int as n from vaga_aberta where unidade_id = $1 and funcao = 'caixa'`, [centro])).toEqual([{ n: 1 }]);
    });

    it('o que não abre: a função fora da página, a loja sem página, a de outra loja e o horário igual', async () => {
      const abrir = (o: object, u = d.gerente) => p.abertas.abrir(u, u.unidadeId ?? null, { lojaId: centro, funcao: 'caixa', ...DE_DIA, ...o });
      await recusaDe(abrir({ funcao: 'garcom' }), 'FUNCAO_FORA_DA_PAGINA');
      await recusaDe(abrir({ saida: '08:00' }), 'HORARIO_IGUAL');
      await recusaDe(abrir({ lojaId: banco.norte.id }), 'LOJA_NAO_ENCONTRADA');
      await banco.q(`delete from vaga_pagina where unidade_id = $1`, [banco.norte.id]);
      await recusaDe(abrir({ lojaId: banco.norte.id }, d.presidente), 'SEM_PAGINA');
    });

    it('mudar os dias refaz a ordem na hora, e a tela velha não passa por cima', async () => {
      const { versao } = await p.abertas.mudar(d.gerente, centro, d.chapa, { versao: 1, dias: ['seg', 'ter'], entrada: '10:00', saida: '18:00' });
      expect(versao).toBe(2);
      const { fichas } = await tela(d.gerente);
      // Yuri marcou segunda e terça; Juci tem menos de 18 e agora a vaga é de dia.
      expect(fichas[0]).toMatchObject({ id: d.fichas.yuri, situacao: 'ver' });
      expect(fichas.find((f) => f.id === d.fichas.ariel)!.situacao).toBe('fora');
      await recusaDe(p.abertas.mudar(d.presidente, null, d.chapa, { versao: 1, ...DE_DIA }), 'VAGA_MUDOU');
    });

    it('fechar tira a vaga da página, e as fichas continuam na lista de sempre', async () => {
      const antes = await banco.situacoesDasFichas();
      await p.abertas.fechar(d.gerente, centro, d.chapa, { versao: 1 });
      expect([await daPagina(), (await tela()).vagas.map((v) => v.id), await banco.situacoesDasFichas()]).toEqual([{ chapa: false, caixa: false }, [d.salao], antes]);
      await recusaDe(p.abertas.fechar(d.gerente, centro, d.chapa, { versao: 1 }), 'VAGA_NAO_ENCONTRADA');
    });

    it('a página sem nenhuma vaga sai do ar e volta com a primeira que abrir; a que a loja desligou continua desligada', async () => {
      const noAr = async () => (await banco.q(`select ligada from vaga_pagina where unidade_id = $1`, [centro]))[0].ligada;
      const abrir = (funcao: string) => p.abertas.abrir(d.gerente, centro, { lojaId: centro, funcao, ...DE_DIA });
      const caixa = await abrir('caixa');
      await p.abertas.fechar(d.gerente, centro, d.chapa, { versao: 1 });
      expect(await noAr()).toBe(true);
      await p.abertas.fechar(d.gerente, centro, caixa.id, { versao: caixa.versao });
      expect(await noAr()).toBe(false);
      await abrir('chapa');
      expect(await noAr()).toBe(true);
      await banco.q(`update vaga_pagina set ligada = false where unidade_id = $1`, [centro]);
      await abrir('caixa');
      expect([await noAr(), (await tela(d.gerente)).vagas.map((v) => v.pagina.noAr)]).toEqual([false, [false, false]]);
    });

    it('o texto da loja vale nos três lugares; o que a lei não deixa não se guarda; vazio volta o pronto', async () => {
      const guardar = (texto: string, versao: number) => p.abertas.guardarTexto(d.gerente, centro, d.chapa, { versao, texto });
      const e = await recusaDe(guardar('Rapaz até 30 anos, com boa aparência, para a chapa.', 1), 'TEXTO_QUE_A_LEI_NAO_DEIXA');
      expect(e.message).toBe('Não dá para escolher por sexo.');
      const { versao } = await guardar('Tocar a chapa de sexta a domingo, em equipe.', 1);
      const t = await p.telas.textos(d.gerente, centro, d.chapa);
      expect(t.texto).toBe('Tocar a chapa de sexta a domingo, em equipe.');
      expect(t.lugares.every((l) => l.texto.includes('Tocar a chapa de sexta a domingo, em equipe.') && l.texto.includes(l.link!))).toBe(true);
      await guardar('   ', versao);
      expect((await p.telas.textos(d.gerente, centro, d.chapa)).texto).toBe(t.pronto);
      // O pronto guardado sem mudança continua pronto: muda junto com o horário da vaga.
      await guardar(t.pronto, versao + 1);
      expect(await banco.q(`select texto from vaga_aberta where id = $1`, [d.chapa])).toEqual([{ texto: null }]);
    });

    it('a loja com nome de santa guarda o texto pronto e o dela, e a trava continua valendo para o resto', async () => {
      await banco.q(`update unidade set nome = 'Moça Bonita' where id = $1`, [centro]);
      const guardar = (texto: string, versao: number) => p.abertas.guardarTexto(d.gerente, centro, d.chapa, { versao, texto });
      const t = await p.telas.textos(d.gerente, centro, d.chapa);
      expect(t.pronto).toContain('Moça Bonita');
      expect(await guardar(t.pronto, t.versao)).toEqual({ versao: t.versao });
      const { versao } = await guardar(`${t.pronto}\nA Moça Bonita fica na Rua Homem de Melo.`, t.versao);
      expect(versao).toBe(t.versao + 1);
      await recusaDe(guardar(`${t.pronto}\nProcuro moça para o balcão.`, versao), 'TEXTO_QUE_A_LEI_NAO_DEIXA');
      await banco.q(`update unidade set nome = 'Loja Centro' where id = $1`, [centro]);
    });

    describe('os horários de entrevista', () => {
      const abrir = (o: object = {}, agora = AGORA) => p.horarios.abrir(d.gerente, centro, { lojaId: centro, dia: '2027-04-16', aPartir: '14:00', quantas: 3, ...o }, agora);
      it('meia hora cada, no relógio da loja; repetir não abre de novo', async () => {
        expect(await abrir()).toEqual({ abertos: 3, jaHavia: 0 });
        expect(await abrir({ aPartir: '15:00', quantas: 2 })).toEqual({ abertos: 1, jaHavia: 1 });
        expect((await tela(d.gerente)).horarios.filter((h) => h.dia === '2027-04-16').map((h) => h.escrito)).toEqual(['14:00', '14:30', '15:00', '15:30'].map((h) => `sexta, 16/04, às ${h}`));
      });
      it('o que passou, o dia longe demais e a loja de outra pessoa não abrem; hoje, só o que falta', async () => {
        await recusaDe(abrir({ dia: '2027-04-11' }), 'HORARIO_PASSADO');
        await recusaDe(abrir({ dia: '2027-07-01' }), 'DIA_LONGE');
        await recusaDe(abrir({ lojaId: banco.norte.id }), 'LOJA_NAO_ENCONTRADA');
        expect(await abrir({ dia: '2027-04-12', aPartir: '09:00', quantas: 4 })).toEqual({ abertos: 1, jaHavia: 0 });
      });
      it('tirar, só o livre: o que alguém escolheu fica', async () => {
        const { horarios } = await tela(d.gerente);
        const [daCris, livre] = horarios;
        await recusaDe(p.horarios.tirar(d.gerente, centro, daCris.id), 'HORARIO_TOMADO');
        for (let i = 0; i < 2; i++) expect(await p.horarios.tirar(d.gerente, centro, livre.id)).toEqual({ tirado: true });
        expect((await tela(d.gerente)).horarios.map((h) => h.id)).not.toContain(livre.id);
        await recusaDe(p.horarios.tirar(d.gerenteDoNorte, banco.norte.id, daCris.id), 'HORARIO_NAO_ENCONTRADO');
      });
    });

    describe('os ajustes', () => {
      it('só o presidente muda, um campo por vez, e a tela velha não passa por cima', async () => {
        expect(await p.ajustes.mudar(d.presidente, { versao: 0, diasSemResposta: 5 })).toEqual({ peso: 'iguais', diasSemResposta: 5, lembrete: 'os_dois', versao: 1 });
        expect(await p.ajustes.mudar(d.presidente, { versao: 1, lembrete: 'vespera' })).toEqual({ peso: 'iguais', diasSemResposta: 5, lembrete: 'vespera', versao: 2 });
        await recusaDe(p.ajustes.mudar(d.presidente, { versao: 1, peso: 'horario' }), 'AJUSTES_MUDARAM');
        await recusaDe(p.ajustes.mudar(d.presidente, { versao: 0, peso: 'horario' }), 'AJUSTES_MUDARAM');
        await recusaDe(p.ajustes.mudar(d.gerente, { versao: 2, peso: 'horario' }), 'SO_PRESIDENTE');
        const t = await tela();
        // Com 5 dias, Ariel (que chegou há 4) ainda está no prazo.
        expect([t.ajustes.versao, t.fichas.find((f) => f.id === d.fichas.ariel)!.andamento]).toEqual([2, 'nova']);
        const trilha = await banco.q(`select detalhe from audit_log where tenant_id = $1 and acao = 'vagas_ajustes'`, [T]);
        expect(trilha.map((x: any) => x.detalhe)).toEqual(expect.arrayContaining([{ de: { diasSemResposta: 3 }, para: { diasSemResposta: 5 } }]));
      });
    });

    describe('o lembrete da entrevista', () => {
      const volta = (agora: Date) => p.rotina.volta(agora, T);
      beforeEach(() => banco.conversou(d.fichas.cris));

      it('na véspera e duas horas antes, uma vez cada', async () => {
        expect(await volta(EM('2027-04-13', '08:55'))).toEqual({ lembrados: 0 });
        expect(await volta(EM('2027-04-13', '09:00'))).toEqual({ lembrados: 1 });
        expect(await volta(EM('2027-04-13', '09:05'))).toEqual({ lembrados: 0 });
        expect(await volta(EM('2027-04-14', '12:55'))).toEqual({ lembrados: 0 });
        expect(await volta(EM('2027-04-14', '13:00'))).toEqual({ lembrados: 1 });
        expect(await volta(EM('2027-04-14', '14:00'))).toEqual({ lembrados: 0 });
        expect(p.saidas.map((s) => s.texto)).toEqual([
          'Oi, Cris. A sua conversa com a Burger da Praça é amanhã, quarta, 14/04, às 15:00, na Loja Centro. Se não puder vir, responda esta mensagem.',
          'Oi, Cris. A sua conversa com a Burger da Praça é hoje, às 15:00, na Loja Centro. Se não puder vir, responda esta mensagem.',
        ]);
        // O lembrete é do Regem: a ficha não passa a "respondida", e a situação é a que a gerente pôs.
        expect(await banco.situacaoDe(d.fichas.cris)).toBe('entrevista');
      });
      it('duas voltas ao mesmo tempo mandam um só', async () => {
        const fins = await Promise.all([volta(EM('2027-04-13', '10:00')), volta(EM('2027-04-13', '10:00'))]);
        expect([fins.reduce((s, f) => s + f.lembrados, 0), p.saidas.length]).toEqual([1, 1]);
      });
      it('só como a loja escolheu', async () => {
        await p.ajustes.mudar(d.presidente, { versao: 0, lembrete: 'duas_horas' });
        expect([await volta(EM('2027-04-13', '10:00')), await volta(EM('2027-04-14', '13:30'))]).toEqual([{ lembrados: 0 }, { lembrados: 1 }]);
      });
      it('sem a conversa aberta, ou com quem pediu para sair, não manda, e a loja vê que precisa avisar', async () => {
        await banco.q(`delete from pre_entrevista where tenant_id = $1`, [T]);
        expect(await volta(EM('2027-04-13', '10:00'))).toEqual({ lembrados: 0 });
        const cris = () => p.telas.ficha(d.gerente, centro, d.fichas.cris, d.chapa);
        const { convite, resposta } = await cris();
        expect(convite).toMatchObject({ lembreteAMao: true });
        expect(p.saidas).toEqual([]);
        // O recado pronto já é o da entrevista, e quem responde pelo próprio WhatsApp apaga o aviso.
        expect(resposta).toBe('Oi, Cris. A nossa conversa é quarta, 14/04, às 15:00, na Loja Centro. Se não puder vir, responda esta mensagem.');
        expect((await p.convites.responder(d.gerente, centro, d.chapa, d.fichas.cris, { pedido: randomUUID() })).saiu).toBe(false);
        expect((await cris()).convite).toMatchObject({ lembreteAMao: true });
        expect((await p.convites.responder(d.gerente, centro, d.chapa, d.fichas.cris, { pedido: randomUUID(), aMao: true })).saiu).toBe(true);
        expect((await cris()).convite).toMatchObject({ lembreteAMao: false });
      });
      it('depois da conversa, o recado pronto não fala mais em marcar nem em ficha recebida', async () => {
        await banco.q(`update candidato set entrevista_em = $2 where id = $1`, [d.fichas.cris, naLoja('2027-04-11', '15:00')]);
        expect((await p.telas.ficha(d.gerente, centro, d.fichas.cris, d.chapa)).resposta).toBe('Oi, Cris. Agradecemos a sua conversa com a gente. Respondemos até quarta, 14/04.');
      });
      it('sem a chave, nada sai', async () => {
        delete process.env.VAGAS_EM_ORDEM;
        expect([await volta(EM('2027-04-13', '10:00')), p.saidas]).toEqual([{ lembrados: 0 }, []]);
      });
    });

    describe('pelas telas de sempre', () => {
      const livre = async (hora: string) => (await banco.q(`select convite_id is null as livre, cancelado_em is not null as fora from entrevista_horario where unidade_id = $1 and inicio = $2`, [centro, naLoja('2027-04-14', hora)]))[0];
      const conviteDe = async (nome: string) => {
        const codigo = novoCodigo();
        await banco.novo('entrevista_convite', {
          tenant_id: T, unidade_id: centro, candidato_id: d.fichas[nome], vaga_id: d.chapa, codigo_hash: hashDoCodigo(codigo), vence_em: naLoja('2027-04-19', '10:00'), pedido: randomUUID(), saiu_por: 'regem',
          criado_em: AGORA.toISOString(), criado_por_nome: 'Gil Gerente',
        });
        return codigo;
      };

      it('a decisão de não seguir e o banco de talentos soltam a meia hora da pessoa', async () => {
        
        await p.paginas.mudarSituacao(d.gerente, centro, d.fichas.cris, { situacao: 'banco' });
        expect([await livre('15:00'), await banco.situacaoDe(d.fichas.cris)]).toEqual([{ livre: true, fora: false }, 'banco']);
      });
      it('marcar a entrevista à mão para o link e tira a meia hora usada dos livres; na mesma hora, nada muda', async () => {
        const codigo = await conviteDe('ariel');
        await p.paginas.marcarEntrevista(d.gerente, centro, d.fichas.cris, { quando: naLoja('2027-04-14', '15:00') });
        expect(await livre('15:00')).toEqual({ livre: false, fora: false });
        await p.paginas.marcarEntrevista(d.gerente, centro, d.fichas.ariel, { quando: naLoja('2027-04-14', '15:30') });
        expect([await livre('15:30'), (await p.escolha.ver(codigo)).situacao]).toEqual([{ livre: true, fora: true }, 'encerrado']);
        await p.paginas.marcarEntrevista(d.gerente, centro, d.fichas.cris, { quando: naLoja('2027-04-15', '09:00') });
        expect(await livre('15:00')).toEqual({ livre: true, fora: false });
      });
      it('a função que sai da Página de vagas fecha a vaga daqui e para os links', async () => {
        const codigo = await conviteDe('ariel');
        expect((await p.escolha.ver(codigo)).situacao).toBe('escolher');
        const { pagina }: any = await p.paginas.pagina(T, centro);
        await p.paginas.salvarPagina(d.presidente, centro, { ...pagina, funcoes: pagina.funcoes.map((f: any) => ({ ...f, aberta: f.codigo === 'caixa' })) });
        expect([(await tela()).vagas.map((v) => v.id), (await p.escolha.ver(codigo)).situacao]).toEqual([[d.salao], 'encerrado']);
        // Aberta de novo por lá, começa do zero: a tela pede os dias e o horário.
        await p.paginas.salvarPagina(d.presidente, centro, { ...pagina, funcoes: pagina.funcoes.map((f: any) => ({ ...f, aberta: f.codigo === 'chapa' })) });
        expect((await tela()).semHorario.map((s) => s.funcao)).toEqual(['chapa']);
      });
      it('a ficha que veio pelo link de cada site conta como dele', async () => {
        const [{ codigo }] = await banco.q(`select codigo from vaga_pagina where unidade_id = $1`, [centro]);
        const abrir = (o: string) => p.paginas.contarAbertura(codigo, { origem: o });
        for (const o of ['catho', 'catho', 'sine', 'xpto']) await abrir(o);
        const de = Object.fromEntries(((await p.paginas.aberturas(T, centro, 30)) as any).origens.map((x: any) => [x.nome, [x.aberturas, x.fichas]]));
        expect(de).toMatchObject({ Catho: [2, 3], Sine: [1, 2] });
      });
      it('sem a chave, nada disso acontece: o cadastro das vagas fica como sempre foi', async () => {
        const codigo = await conviteDe('ariel');
        delete process.env.VAGAS_EM_ORDEM;
        await p.paginas.mudarSituacao(d.gerente, centro, d.fichas.cris, { situacao: 'banco' });
        await p.paginas.marcarEntrevista(d.gerente, centro, d.fichas.ariel, { quando: naLoja('2027-04-14', '15:30') });
        const { pagina }: any = await p.paginas.pagina(T, centro);
        await p.paginas.salvarPagina(d.presidente, centro, { ...pagina, funcoes: pagina.funcoes.map((f: any) => ({ ...f, aberta: f.codigo === 'caixa' })) });
        expect([await livre('15:00'), await livre('15:30')]).toEqual([{ livre: false, fora: false }, { livre: true, fora: false }]);
        expect(await banco.q(`select fechada_em, versao from vaga_aberta where id = $1`, [d.chapa])).toEqual([{ fechada_em: null, versao: 1 }]);
        expect(await banco.q(`select encerrado_em from entrevista_convite where codigo_hash = $1`, [hashDoCodigo(codigo)])).toEqual([{ encerrado_em: null }]);
      });
    });
  });
}
