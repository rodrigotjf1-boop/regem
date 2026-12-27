import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { NAO_ESTA } from './anotar-pg.teste-spec';
import { codigos, recusou, type BancoDaSaude, type LojaDoTeste } from './banco-da-saude.teste-spec';
import { suporteDe } from './lista-pg.teste-spec';
import { SaudeTrabalhoClinicaService, type PedidoNaTela } from './saude-trabalho-clinica.service';
import { SaudeTrabalhoService } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// MARCAR NA CLÍNICA: a mensagem pronta com o dia mais calmo da loja, quem ia nela e o número que se escreve para mandar. As contas do dia têm
// a prova delas, sem banco, em `dia-calmo.spec.ts`. Aqui, a venda e a escala lidas do banco, e o que se grava ou se recusa.

const CALMA = 'Terça é a manhã mais calma da loja, pelas vendas das últimas 8 semanas.';

export function provaDaClinica(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const clinica = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoClinicaService(db, trilha);
  const equipe = () => new SaudeTrabalhoService(banco.db);
  const ver = (u: AuthUser, pessoas: string[], dia?: string, unidade: string | null = null): Promise<PedidoNaTela> =>
    clinica().ver(u, unidade, { pessoas: pessoas.join(','), ...(dia ? { dia } : {}) });
  /** O que a tela manda depois de mostrar a mensagem. */
  const doPedido = (m: PedidoNaTela, pessoas: string[]) => ({ pessoas, dia: m.dia, confirmacao: m.confirma, versao: m.versao, pedido: randomUUID() });
  const daPraca = (loja: LojaDoTeste, x: Record<string, unknown> = {}) =>
    banco.novo('sst_clinica', { unidade_id: loja.id, tenant_id: T, nome: 'Clínica da Praça', telefone: '5521900000005', ...x });
  const gravadas = (): Promise<any[]> =>
    q(`select numero, colaborador_id::text as de, exame, to_char(para_o_dia, 'YYYY-MM-DD') as dia, clinica, por_onde, unidade_id::text as loja, mandado_por_nome as por
         from sst_marcacao where tenant_id = $1 order by numero, ordem`, [T]);

  /**
   * Oito semanas de venda: 300 toda manhã, menos na terça, que é 100, e 1.000 toda noite. A noite de segunda entra pela madrugada de terça:
   * às 2h é a venda de segunda, e não faz a manhã de terça parecer cheia.
   */
  const comVendas = async (loja: LojaDoTeste, manha = true) => {
    await q(
      `insert into comanda (tenant_id, unidade_id, status, fechada_em, total)
       select $1, $2, 'fechada', (d.dia::date + h.hora) at time zone 'America/Sao_Paulo',
              case when h.hora = '10:00' and extract(dow from d.dia) = 2 then 100 when h.hora = '10:00' then 300 else 1000 end
         from generate_series('2026-12-20'::date, '2027-02-23'::date, interval '1 day') d(dia) cross join (values ('10:00'::time), ('20:00'::time)) h(hora)
        where $3 or h.hora = '20:00'`, [T, loja.id, manha]);
    await q(
      `insert into comanda (tenant_id, unidade_id, status, fechada_em, total)
       select $1, $2, 'fechada', (d.dia::date + '02:00'::time) at time zone 'America/Sao_Paulo', 5000 from generate_series('2026-12-22'::date, '2027-02-23'::date, interval '7 days') d(dia)`, [T, loja.id]);
  };

  describe('a mensagem à clínica', () => {
    it('sai pronta: o nome e a função de cada um, o tipo do exame e a manhã mais calma da loja; quem volta ou muda antes disso vai no primeiro dia livre', async () => {
      const { presidente, gerenteDoNorte, gente } = await banco.equipeDoDesenho();
      await daPraca(banco.centro);
      await daPraca(banco.norte, { nome: 'Clínica do Norte', telefone: null, email: 'agenda@clinica.exemplo' });
      await comVendas(banco.centro);
      // O nome que a loja usa no cardápio vai junto do nome dela.
      await banco.whatsapp('cloud');
      await q(`insert into colaborador_dados_pessoais (tenant_id, colaborador_id, cpf) values ($1, $2, '11122233344')`, [T, gente.dora]);
      const m = await ver(presidente, [gente.nilo.toUpperCase(), gente.dora]);
      expect(m).toEqual({
        numero: 1, versao: expect.stringMatching(/^[0-9a-f]{24}$/), clinica: { nome: 'Clínica da Praça', porOnde: 'whatsapp' }, falta: null,
        de: '2027-02-24', ate: '2027-05-24', dia: '2027-03-02', dica: CALMA, confirma: 'enviar 1',
        mensagem: 'Olá. Aqui é da Burger da Praça · Loja Centro. Queremos marcar:\n\nDora, auxiliar de limpeza: exame de rotina\nNilo, entregador, de moto: exame de rotina\n\nPode ser terça, 02/03, de manhã?',
      });
      const caique = await ver(gerenteDoNorte, [gente.caique], undefined, banco.norte.id);
      expect(caique).toMatchObject({ clinica: { nome: 'Clínica do Norte', porOnde: 'email' }, de: '2027-02-24', ate: '2027-02-24', dia: '2027-02-24', dica: 'Pedi o primeiro dia livre, porque o prazo é curto.' });
      expect(caique.mensagem).toContain('Caíque, auxiliar de cozinha: exame da volta ao trabalho\n\nPode ser quarta, 24/02, de manhã? Precisa ser antes de quinta, 25/02.');
      expect((await ver(presidente, [gente.igor])).mensagem).toContain('Igor, atendente: exame de mudança de função, para chapeiro\n\nPode ser quarta, 24/02, de manhã? Precisa ser antes de segunda, 01/03.');
      // Só olhar não grava.
      expect(await gravadas()).toEqual([]);
    });

    it('o dia é da venda e da escala daquela loja: a folga, as férias, a ausência e o último dia de trabalho ficam de fora', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      await daPraca(banco.centro);
      const dia = async (pessoas = [gente.dora]) => {
        const m = await ver(presidente, pessoas);
        return [m.dia, m.dica];
      };
      // Sem venda para comparar, o primeiro dia livre. A venda da outra loja não conta.
      await comVendas(banco.norte);
      expect(await dia()).toEqual(['2027-02-24', 'Pedi o primeiro dia livre.']);
      // A loja que só abre à noite compara o dia inteiro. A noite de segunda é a mais cheia: a madrugada de terça é dela.
      await comVendas(banco.centro, false);
      const semManha = await ver(presidente, [gente.dora]);
      expect(semManha.dica).toMatch(/^\p{L}+ é o dia mais calmo da loja, pelas vendas das últimas 8 semanas\.$/u);
      expect(semManha.dica).not.toMatch(/^Segunda/);
      await q(`delete from comanda where tenant_id = $1`, [T]);
      await comVendas(banco.centro);
      expect(await dia()).toEqual(['2027-03-02', CALMA]);

      // Folga na terça, pela regra da Escala: a mais calma entre as que servem. A regra que acabou não conta.
      const regra = await banco.escala(gente.dora, banco.centro, [2]);
      expect(await dia()).toEqual(['2027-03-01', 'Segunda é a manhã mais calma entre os dias que servem, pelas vendas das últimas 8 semanas.']);
      await q(`update escala_regra set data_fim = '2027-02-26' where id = $1`, [regra]);
      expect(await dia()).toEqual(['2027-03-02', CALMA]);
      // De férias até o dia 5, ou fora até o dia 7: a terça depois.
      const ferias = await banco.novo('dia_especial', { tenant_id: T, unidade_id: banco.centro.id, data: '2027-02-27', data_fim: '2027-03-05', tipo: 'ferias', nome: 'Férias', colaborador_id: gente.dora });
      expect((await dia())[0]).toBe('2027-03-09');
      expect((await ver(presidente, [gente.dora], '2027-03-02')).dica).toBe('Nesse dia Dora não trabalha.');
      await q(`update dia_especial set deleted_at = now() where id = $1`, [ferias]);
      await banco.fora(T, gente.dora, '2027-02-20', 15);
      expect((await dia())[0]).toBe('2027-03-09');
      // O Nilo trabalha até o dia 1º: a terça dele já não existe.
      await q(`update colaborador set desligamento_data = '2027-03-01' where id = $1`, [gente.nilo]);
      expect((await dia([gente.nilo]))[0]).toBe('2027-03-01');
    });

    it('mandar anota quem ia, para que dia e quem pediu, e abre o WhatsApp com o texto; a rede que repete recebe a mesma resposta', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      await daPraca(banco.centro);
      await comVendas(banco.centro);
      expect((await equipe().lista(presidente, null, {})).pede.map((x) => x.titulo)).toContain('Exame de Dora e Nilo');
      const m = await ver(presidente, [gente.dora, gente.nilo]);
      const corpo = { ...doPedido(m, [gente.nilo, gente.dora]), confirmacao: ' Enviar  1 ' };
      const r = await clinica().mandar(presidente, null, corpo);
      expect(r).toEqual({ feito: 'Mensagem 1 pronta. Falta você apertar enviar no WhatsApp.', repetido: false, abrir: `https://wa.me/5521900000005?text=${encodeURIComponent(m.mensagem)}` });
      const comum = { numero: 1, exame: 'rotina', dia: '2027-03-02', clinica: 'Clínica da Praça', por_onde: 'whatsapp', loja: banco.centro.id, por: 'Paula Presidente' };
      expect(await gravadas()).toEqual([{ ...comum, de: gente.dora }, { ...comum, de: gente.nilo }]);
      expect((await banco.trilha('marcar'))[0]).toEqual({ detalhe: { mensagem: 1, clinica: 'Clínica da Praça', pessoas: 'Dora, Nilo', dia: '2027-03-02' }, de: null, loja: banco.centro.id });

      const trilhas = await banco.naTrilha('marcar');
      expect(await clinica().mandar(presidente, null, corpo)).toEqual({ ...r, repetido: true });
      const usado = [409, 'PEDIDO_USADO', 'Este toque já foi usado para outra coisa. Atualize a tela e tente de novo.'];
      expect(await recusou(clinica().mandar(presidente, null, { ...corpo, pessoas: [gente.dora] }))).toEqual(usado);
      expect(await recusou(clinica().mandar(presidente, null, { ...corpo, dia: '2027-03-03' }))).toEqual(usado);
      expect(await recusou(clinica().mandar(gerente, banco.centro.id, corpo))).toEqual(usado);
      expect([(await gravadas()).length, await banco.naTrilha('marcar')]).toEqual([2, trilhas]);

      // O pedido já não pede ninguém, e a gaveta diz para quando foi. Passou o dia sem o exame anotado, pede de novo.
      const depois = await equipe().lista(presidente, null, {});
      expect(depois.pede.map((x) => x.titulo).join()).not.toMatch(/Dora|Nilo/);
      const pedido = (await equipe().gaveta(presidente, null, gente.dora)).exame.dados.find((x) => x.rotulo === 'Pedido à clínica')!;
      expect([pedido.valor, pedido.sub]).toEqual(['Para terça, 02/03', expect.stringMatching(/^Clínica da Praça, em \d\d\/\d\d\/\d{4}$/)]);
      expect((await equipe().lista(presidente, null, {}, new Date('2027-03-03T15:00:00Z'))).pede.map((x) => x.titulo)).toContain('Exame de Dora e Nilo');
      // A próxima mensagem da empresa tem outro número, mesmo em outra loja.
      expect((await ver(presidente, [gente.igor])).confirma).toBe('enviar 2');
    });

    it('duas ao mesmo tempo: a segunda recebe a mensagem de agora, com o número novo; o mesmo toque em dobro manda uma', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      await daPraca(banco.centro);
      const [a, b] = [await ver(presidente, [gente.dora]), await ver(gerente, [gente.nilo], undefined, banco.centro.id)];
      expect([a.numero, b.numero]).toEqual([1, 1]);
      const r = await banco.juntas(
        () => clinica().mandar(presidente, null, doPedido(a, [gente.dora])), () => clinica().mandar(gerente, banco.centro.id, doPedido(b, [gente.nilo])),
      );
      expect(codigos(r)).toEqual(['PEDIDO_MUDOU', 'feito']);
      const { message, details } = (r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.getResponse();
      expect(message).toBe('A mensagem mudou depois que você abriu. Nada foi mandado: confira de novo.');
      expect(details.pedido).toMatchObject({ numero: 2, confirma: 'enviar 2' });
      expect(await gravadas()).toHaveLength(1);

      const c = await ver(presidente, [gente.rafael]);
      const corpo = doPedido(c, [gente.rafael]);
      const iguais = await banco.juntas(...[1, 2].map(() => () => clinica().mandar(presidente, null, corpo)));
      expect(iguais.map((x) => (x.status === 'fulfilled' ? x.value.repetido : x.reason)).sort()).toEqual([false, true]);
      expect(await gravadas()).toHaveLength(2);
    });

    it('nada sai sem escrever "enviar" e o número, com a mensagem velha, sem a clínica, fora dos dias ou com um campo a mais', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      const semClinica = await ver(presidente, [gente.dora]);
      expect(semClinica).toMatchObject({
        clinica: null, falta: { texto: 'Falta a clínica desta loja. Ponha o nome e o contato em Configurações › Saúde e segurança.', rota: '/config/saude' },
      });
      expect((await ver(gerente, [gente.dora], undefined, banco.centro.id)).falta).toEqual({
        texto: 'Falta a clínica desta loja. Quem põe é o presidente, em Configurações › Saúde e segurança.', rota: null,
      });
      expect((await recusou(clinica().mandar(presidente, null, doPedido(semClinica, [gente.dora])))).slice(0, 2)).toEqual([409, 'SEM_CLINICA']);
      await daPraca(banco.centro);
      // A clínica entrou depois que a mensagem abriu.
      expect((await recusou(clinica().mandar(presidente, null, doPedido(semClinica, [gente.dora]))))[1]).toBe('PEDIDO_MUDOU');

      const m = await ver(presidente, [gente.dora]);
      const corpo = doPedido(m, [gente.dora]);
      for (const confirmacao of ['', 'enviar', 'enviar 2', '1'])
        expect(await recusou(clinica().mandar(presidente, null, { ...corpo, confirmacao }))).toEqual([400, 'FALTA_A_FRASE', 'Para mandar, escreva: enviar 1']);
      const fora = [400, 'DIA_FORA', 'Escolha um dia de 24/02/2027 a 24/05/2027.'];
      expect(await recusou(clinica().mandar(presidente, null, { ...corpo, dia: '2027-02-23' }))).toEqual(fora);
      expect(await recusou(ver(presidente, [gente.dora], '2027-05-25'))).toEqual(fora);
      expect(await recusou(clinica().mandar(presidente, null, { ...corpo, cpf: '11122233344' }))).toEqual([400, 'CORPO_INVALIDO', 'Campo que a tela não manda: "cpf".']);
      expect((await recusou(clinica().mandar(presidente, null, { ...corpo, mensagem: 'outro texto' })))[1]).toBe('CORPO_INVALIDO');
      for (const pessoas of ['', 'x', `${gente.dora},${gente.dora}`]) expect((await recusou(clinica().ver(presidente, null, { pessoas })))[1]).toBe('CORPO_INVALIDO');
      await expect(clinica(banco.db, banco.semTrilha).mandar(presidente, null, corpo)).rejects.toThrow('falha de propósito');
      expect(await gravadas()).toEqual([]);
    });

    it('cada loja tem a clínica dela, e cada um pede só para quem pode anotar', async () => {
      const { presidente, gerente, gerenteDoNorte, gente } = await banco.equipeDoDesenho();
      await daPraca(banco.centro);
      await daPraca(banco.norte, { nome: 'Clínica do Norte', telefone: null, email: 'agenda@clinica.exemplo' });
      expect(await recusou(ver(gerenteDoNorte, [gente.dora], undefined, banco.norte.id))).toEqual(NAO_ESTA);
      // Uma de outra loja no meio: a recusa não diz qual.
      expect(await recusou(ver(gerente, [gente.dora, gente.caique], undefined, banco.centro.id))).toEqual([
        404, 'PESSOA_NAO_ENCONTRADA', 'Alguém desta lista não está mais na equipe de hoje. Atualize a tela.',
      ]);
      expect(await recusou(ver(presidente, [gente.dora, gente.caique]))).toEqual([400, 'LOJAS_DIFERENTES', 'Cada loja tem a clínica dela. Marque uma loja por vez.']);
      expect(await recusou(ver({ ...presidente, tenantId: T2 }, [gente.dora]))).toEqual(NAO_ESTA);
      expect((await recusou(ver(gerente, [gente.marina], undefined, banco.centro.id))).slice(0, 2)).toEqual([403, 'NIVEL']);
      expect((await recusou(ver(suporteDe(gerente), [gente.dora], undefined, banco.centro.id)))[1]).toBe('SO_LEITURA');
      const semLoja = await banco.pessoa(T, 'Sílvia', null);
      expect(await recusou(ver(presidente, [semLoja]))).toEqual([400, 'SEM_LOJA_NO_CADASTRO', 'Falta a loja de Sílvia. Ponha em Cadastros › Colaboradores: cada loja tem a clínica dela.']);
      await banco.saiu(gente.nilo, '2027-02-20');
      expect(await recusou(ver(presidente, [gente.nilo]))).toEqual(NAO_ESTA);

      // Pelo e-mail, com o assunto e o texto.
      const m = await ver(gerenteDoNorte, [gente.igor], undefined, banco.norte.id);
      const r = await clinica().mandar(gerenteDoNorte, banco.norte.id, doPedido(m, [gente.igor]));
      expect(r.feito).toBe('Mensagem 1 pronta. Falta você apertar enviar no e-mail.');
      expect(r.abrir).toBe(`mailto:agenda@clinica.exemplo?subject=${encodeURIComponent('Exames: Loja Norte')}&body=${encodeURIComponent(m.mensagem.replace(/\n/g, '\r\n'))}`);
      expect((await banco.trilha('marcar'))[0]).toMatchObject({ de: gente.igor, loja: banco.norte.id });
      expect((await gravadas())[0]).toMatchObject({ exame: 'mudanca', por_onde: 'email', dia: '2027-02-24' });
    });

    it('desligada, nem lê o banco', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const nenhum = new Proxy({}, { get: () => { throw new Error('leu o banco'); } });
      process.env.SAUDE_E_SEGURANCA = '0';
      try {
        expect((await recusou(clinica(nenhum).ver(presidente, null, { pessoas: gente.dora })))[1]).toBe('SAUDE_INDISPONIVEL');
        expect((await recusou(clinica(nenhum).mandar(presidente, null, {})))[1]).toBe('SAUDE_INDISPONIVEL');
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
    });
  });
}
