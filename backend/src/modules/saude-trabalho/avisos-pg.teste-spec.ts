import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import { situacoesDaSaude, type MemoriaDaSaude } from '../mister/mister-avisos-saude.leitura';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { servicoDaEquipe } from './acidente-pg.teste-spec';
import { toque } from './anotar-pg.teste-spec';
import type { BancoDaSaude, CenarioDaSaude, LojaDoTeste } from './banco-da-saude.teste-spec';
import { SaudeTrabalhoAnotarService } from './saude-trabalho-anotar.service';
import { SaudeTrabalhoClinicaService } from './saude-trabalho-clinica.service';
import { DIZ_QUEM_ESTA_APTO, falaDeSaude } from './so-datas';
import { naHoraDaLoja as as, voltaDeTeste } from './volta-de-teste.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO PELO MISTER, com a volta de verdade dele, esta fonte só e o WhatsApp de mentira: a quem vai, quantas vezes e o que fica aberto. O que
// ele diz de cada pessoa está em `avisos-da-saude.spec.ts`, e de cada loja em `avisos-da-loja.spec.ts`; a hora e a marca, em
// `mister/mister-avisos-saude.spec.ts`.

const HOJE = '2027-02-23';

export function provaDosAvisos(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;

  describe('o aviso pelo Mister', () => {
    let memoria: MemoriaDaSaude;
    let lidas: string[] = [];
    const v = voltaDeTeste(banco, (so, agora) => situacoesDaSaude(banco.db, memoria, so, agora));
    const { so, pelosModelos, novoMister, osTres, abertos, quantos, paraVoce } = v;
    beforeEach(async () => {
      [memoria, lidas] = [new Map(), []];
      await ajuste();
    });
    /** Tudo o que se disse e se guardou em cada teste passa pela lista das palavras. */
    afterEach(async () => {
      const gravadas = await q(`select titulo, detalhe, dados::text as dados, entregas::text as entregas from mister_aviso where tenant_id = $1`, [T]);
      expect([...lidas, ...gravadas.flatMap((l) => Object.values(l) as string[])].filter((f) => falaDeSaude(f) || DIZ_QUEM_ESTA_APTO.test(f))).toEqual([]);
    });

    const ajuste = (x: { lembrar?: boolean; avisar?: string } = {}) =>
      q(`insert into sst_ajuste (tenant_id, lembrar, avisar) values ($1, $2, $3) on conflict (tenant_id) do update set lembrar = excluded.lembrar, avisar = excluded.avisar`, [
        T, x.lembrar ?? true, x.avisar ?? '45_15_3',
      ]);
    const equipeInteira = async (): Promise<CenarioDaSaude> => {
      const c = await banco.equipeDoDesenho();
      await osTres(c);
      return c;
    };
    /** Só quem se quer olhar. O exame de rotina de cada um vence em 10/03/2027. */
    const entregador = async (nome: string, loja: LojaDoTeste | null = banco.centro, nivel = 'execucao'): Promise<string> => {
      const funcao = await banco.funcao(T, 'Entregador, de moto', nivel);
      await banco.grupoDa(T, funcao, 'moto');
      const id = await banco.pessoa(T, nome, loja, { funcao: 'Entregador, de moto', nivel });
      await banco.exame(id, { dia: '2026-03-10' }, funcao);
      return id;
    };
    const soONilo = async () => {
      const c = {
        presidente: await banco.usuario(T, 'Paula Presidente', 'presidente', null), gerente: await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro),
        gerenteDoNorte: await banco.usuario(T, 'Nara Gerente', 'gerente', banco.norte),
      };
      await osTres(c);
      return { ...c, nilo: await entregador('Nilo') };
    };

    /** "Loja Centro · Dora e Nilo: o exame vence…" vira "Dora e Nilo"; o que é da loja, que não tem nome de ninguém na frente, fica inteiro. */
    const oAssunto = (titulo: string): string => titulo.replace(/^.* · /, '').split(': ')[0].replace(/\.$/, '');
    /** A volta naquela hora da loja. Devolve de quem, ou do que, cada um recebeu, na ordem em que chegou. */
    const volta = async (dia = HOJE, hora = '12:00', semJanela = false): Promise<Record<string, string[]>> => {
      const ditas = await v.volta(dia, hora, semJanela);
      lidas.push(...ditas.map((d) => d.texto));
      const deQuem: Record<string, string[]> = {};
      for (const { para, texto } of ditas) (deQuem[para] ??= []).push(`${texto.startsWith('🔔 Lembrete: ') ? 'de novo, ' : ''}${oAssunto(texto.split('\n')[0].replace(/^(?:🔔 Lembrete: |📅 )/u, ''))}`);
      return deQuem;
    };
    const aos = (quem: string[], ...nomes: string[]): Record<string, string[]> => Object.fromEntries(quem.map((x) => [x, nomes]));

    const equipe = () => servicoDaEquipe(banco);
    const anotacoes = () => new SaudeTrabalhoAnotarService(banco.db, banco.auditoria);
    const anotar = async (u: AuthUser, pessoa: string, dia: string): Promise<string> => (await anotacoes().exame(u, null, pessoa, { dia, tipo: 'rotina', pode: true, ...toque(await equipe().gaveta(u, null, pessoa)) })).anotacao!;
    const pedirAClinica = async (u: AuthUser, pessoa: string, dia: string): Promise<void> => {
      const clinica = new SaudeTrabalhoClinicaService(banco.db, banco.auditoria);
      const m = await clinica.ver(u, null, { pessoas: pessoa, dia });
      await clinica.mandar(u, null, { pessoas: [pessoa], dia: m.dia, confirmacao: m.confirma, versao: m.versao, pedido: randomUUID() });
    };

    it('nasce desligado: sem o ajuste, ou com ele desligado, nada sai e nada abre', async () => {
      await equipeInteira();
      await q(`delete from sst_ajuste where tenant_id = $1`, [T]);
      expect(await volta()).toEqual({});
      await ajuste({ lembrar: false });
      expect(await volta(HOJE, '12:10')).toEqual({});
      expect([await quantos(), memoria.size]).toEqual([[0, 0], 0]); // a empresa que não ligou nem é lida
    });

    it('um por loja e data, com o nome de cada um, ao presidente e ao gerente dela, 45, 15 e 3 dias antes, do mais urgente ao menos', async () => {
      await equipeInteira();
      const saiu: Record<string, unknown> = {};
      for (let n = 0; n <= 26; n++) {
        const dia = somarDias(HOJE, n);
        const r = await volta(dia);
        if (Object.keys(r).length) saiu[dia] = r;
      }
      const doCentro = (...nomes: string[]) => aos(['presidente', 'centro'], ...nomes);
      // As duas lojas têm 8 pessoas: faltam 3 para a regra dos banheiros mudar.
      const cresce = 'a equipe está com 8 pessoas, e com 11 a regra muda';
      expect(saiu).toEqual({
        '2027-02-23': { presidente: ['Caíque', 'Igor', 'Dora e Nilo', 'Rafael', cresce, cresce, 'Ana'], centro: ['Dora e Nilo', 'Rafael', cresce, 'Ana'], norte: ['Caíque', 'Igor', cresce] },
        '2027-02-26': aos(['presidente', 'norte'], 'de novo, Igor'), '2027-03-03': doCentro('de novo, Rafael'),
        '2027-03-07': doCentro('de novo, Dora e Nilo'), '2027-03-15': doCentro('de novo, Rafael'),
      });
      // Ninguém anotou nada: os sete continuam abertos, com o texto de hoje.
      expect(await quantos()).toEqual([7, 7]);
      expect((await abertos()).map((a) => a.titulo)).toContain('Loja Centro · Dora e Nilo: o exame venceu na quarta, 10/03');
    });

    it('cada loja com o que é dela: o programa, a nomeação, as ações e a máquina, ao presidente e ao gerente daquela loja, e só o que muda sai de novo', async () => {
      const c = await banco.lojasDoDesenho();
      await osTres(c);
      const daCentro = [
        'Téo usou o moedor no domingo, 21/02, sem o treino', 'a ação "Piso antiderrapante na lavagem" está atrasada', 'a nomeação de Téo para a prevenção vale até terça, 02/03', 'Dora e Nilo', 'Rafael',
        'o programa de riscos precisa ser revisto', 'a equipe está com 8 pessoas, e com 11 a regra muda', 'Ana',
      ];
      const primeira = await volta();
      expect([primeira.centro, primeira.norte]).toEqual([daCentro, ['Caíque', 'Igor', 'a equipe está com 8 pessoas, e com 11 a regra muda']]);
      expect([...primeira.presidente].sort()).toEqual([...primeira.centro, ...primeira.norte].sort());
      expect((await abertos()).find((a) => a.dados.de === 'programa').detalhe).toBe(
        'Aparelho novo: Fritadeira nova, falta a parte da saúde mental e vale até 14/04/2027.\n\nO texto a quem fez o programa está pronto em Pessoas › Saúde e segurança, na parte Loja. Com o papel novo, anote a data ali.',
      );
      expect(await volta(HOJE, '12:10')).toEqual({});

      // Outro aparelho no mesmo dia só muda o texto; no dia seguinte, a mensagem sai de novo.
      await banco.aparelho(banco.centro, 'Chapa nova', 'fritadeira', HOJE);
      expect(await volta(HOJE, '12:20')).toEqual({});
      expect((await abertos()).find((a) => a.dados.de === 'programa').detalhe).toContain('Aparelho novo: Fritadeira nova, aparelho novo: Chapa nova, falta a parte');
      await banco.aparelho(banco.centro, 'Forno novo', 'fritadeira', '2027-02-24');
      expect(await volta('2027-02-24')).toEqual(aos(['presidente', 'centro'], 'de novo, o programa de riscos precisa ser revisto'));

      // O programa novo, a ação feita e o treino do Téo: cada aviso fecha calado, e os outros ficam.
      const daqui = { tenant_id: T, unidade_id: banco.centro.id, pedido: randomUUID(), anotado_por_nome: 'Paula Presidente' };
      await banco.novo('sst_programa', { ...daqui, feito_em: '2027-02-24', saude_mental: true });
      await q(`update sst_acao set feita_em = '2027-02-24', feita_por = $2, feita_por_nome = 'Paula Presidente' where tenant_id = $1 and o_que like 'Piso%'`, [T, c.presidente.colaboradorId]);
      await banco.treino(c.gente.teo, { treino: 'moedor', dia: '2027-02-24' });
      expect(await volta('2027-02-24', '13:00')).toEqual({});
      expect((await abertos()).map((a) => a.dados.de).sort()).toEqual(['cresce', 'cresce', 'data', 'data', 'data', 'data', 'nomeacao', 'trocar']);
    });

    it('o acidente conta como motivo de rever o programa, sem o nome de ninguém, e só se a gerência também vê os casos', async () => {
      const c = await banco.lojasDoDesenho();
      await osTres(c);
      await banco.novo('sst_acidente', { tenant_id: T, unidade_id: banco.centro.id, colaborador_id: c.gente.bia, dia: '2027-02-22', pedido: randomUUID(), anotado_por_nome: 'Paula Presidente' });
      const porque = async (): Promise<string> => (await abertos()).find((a) => a.dados.de === 'programa' && a.loja === banco.centro.id).detalhe.split('\n\n')[0];
      await volta();
      expect(await porque()).toBe('Aparelho novo: Fritadeira nova, houve um acidente, falta a parte da saúde mental e vale até 14/04/2027.');
      await q(`update sst_ajuste set gerente_ve_acidentes = false where tenant_id = $1`, [T]);
      await volta(HOJE, '12:10');
      expect(await porque()).toBe('Aparelho novo: Fritadeira nova, falta a parte da saúde mental e vale até 14/04/2027.');
      expect(lidas.filter((f) => f.includes('Bia'))).toEqual([]);
    });

    it('a máquina usada outra vez sem o treino: na mesma semana ele não repete, na outra repete', async () => {
      const { gerente } = await soONilo();
      const [teo, moer] = [await banco.pessoa(T, 'Téo', banco.centro), (dia: string) => banco.tarefaFeita(banco.centro, 'Moer a carne', teo, `${dia}T17:00:00-03:00`)];
      await moer(HOJE);
      expect(await volta(HOJE, '18:00')).toEqual(aos(['presidente', 'centro'], 'Téo usou o moedor hoje, sem o treino', 'Nilo'));
      await moer('2027-03-01');
      expect(await volta('2027-03-01', '18:00')).toEqual({});
      expect((await abertos()).find((a) => a.dados.de === 'usou').titulo).toBe('Loja Centro · Téo usou o moedor hoje, sem o treino');
      await moer('2027-03-02');
      expect((await volta('2027-03-02', '18:00')).centro).toEqual(['de novo, Téo usou o moedor hoje, sem o treino']);
      expect((await paraVoce(gerente, { presa: banco.centro.id })).find((x) => x.titulo.includes('Téo'))).toMatchObject({
        area: 'Pessoas', semResposta: 'nenhuma tarefa troca de pessoa sozinha, e o aviso continua aberto até o treino ser anotado',
      });
    });

    it('entrou mais alguém na mesma data: sai outra, também se o aviso tinha acabado de fechar', async () => {
      const { presidente, nilo } = await soONilo();
      await volta();
      const sol = await entregador('Sol');
      expect(await volta(HOJE, '12:10')).toEqual(aos(['presidente', 'centro'], 'de novo, Nilo e Sol'));
      for (const id of [nilo, sol]) await anotar(presidente, id, HOJE);
      expect([await volta(HOJE, '12:20'), await quantos()]).toEqual([{}, [0, 1]]);
      await entregador('Rui');
      expect([await volta(HOJE, '12:30'), await quantos()]).toEqual([aos(['presidente', 'centro'], 'de novo, Rui'), [1, 1]]);
      expect(Object.keys((await abertos())[0].dados.ditos)).toHaveLength(3);
    });

    it('numa empresa de várias lojas, quem é da gerência e não tem loja não recebe, como na tela', async () => {
      const { gerente } = await soONilo();
      await q(`update colaborador set unidade_id = null where id = $1`, [gerente.colaboradorId]);
      expect(await volta()).toEqual({ presidente: ['Nilo'] });
      expect(await paraVoce(gerente)).toEqual([]);
    });

    it('o exame marcado de novo não repete: um pedido à clínica, outro, e o aviso só volta a falar na marca seguinte', async () => {
      const { presidente, nilo } = await soONilo();
      await banco.novo('sst_clinica', { unidade_id: banco.centro.id, tenant_id: T, nome: 'Clínica da Praça', telefone: '5521900000005' });
      expect(await volta()).toEqual(aos(['presidente', 'centro'], 'Nilo'));
      await pedirAClinica(presidente, nilo, '2027-03-02');
      expect(await volta(HOJE, '12:10')).toEqual({});
      expect((await abertos())[0].detalhe).toContain('O horário foi pedido à clínica para terça, 02/03. Depois do exame, anote o dia em');
      // Passou o dia, ninguém anotou, e o horário é marcado outra vez.
      expect(await volta('2027-03-03')).toEqual({});
      expect((await abertos())[0].detalhe).toContain('O horário pedido à clínica era para terça, 02/03. Se o exame já foi feito, anote o dia em');
      await pedirAClinica(presidente, nilo, '2027-03-08');
      // Faltam 3 dias, com o horário marcado para o dia seguinte: quieto. Passou outra vez, e a marca de 3 dias sai uma vez só.
      for (const [dia, hora] of [['2027-03-03', '12:10'], ['2027-03-07', '12:00'], ['2027-03-08', '19:59']]) expect([dia, await volta(dia, hora)]).toEqual([dia, {}]);
      expect(await volta('2027-03-09', '09:00')).toEqual(aos(['presidente', 'centro'], 'de novo, Nilo'));
      expect(await volta('2027-03-11')).toEqual({});
      expect(await quantos()).toEqual([1, 1]);
      // O exame feito: o aviso fecha calado.
      jest.setSystemTime(as('2027-03-11', '13:00'));
      await anotar(presidente, nilo, '2027-03-10');
      expect(await volta('2027-03-11', '13:10')).toEqual({});
      expect(await quantos()).toEqual([0, 1]);
    });

    it('com o horário já pedido, o aviso novo espera o dia passar', async () => {
      const { gerente, nilo } = await soONilo();
      await banco.novo('sst_clinica', { unidade_id: banco.centro.id, tenant_id: T, nome: 'Clínica da Praça', telefone: '5521900000005' });
      await pedirAClinica(gerente, nilo, '2027-03-02');
      for (const dia of [HOJE, '2027-03-02']) expect(await volta(dia)).toEqual({});
      expect(await quantos()).toEqual([0, 0]);
      expect(await volta('2027-03-03')).toEqual(aos(['presidente', 'centro'], 'Nilo'));
    });

    it('anotado, desfeito e anotado de novo: fecha, reabre e fecha, sem outra mensagem', async () => {
      const { gerente, nilo } = await soONilo();
      await volta();
      const [que, anotacao] = (await anotar(gerente, nilo, HOJE)).split('/');
      expect([await volta(HOJE, '13:00'), await quantos()]).toEqual([{}, [0, 1]]);
      await anotacoes().desfazer(gerente, null, nilo, { que, anotacao });
      expect([await volta(HOJE, '14:00'), await quantos()]).toEqual([{}, [1, 1]]);
      await anotar(gerente, nilo, '2027-02-22');
      expect([await volta(HOJE, '15:00'), await quantos()]).toEqual([{}, [0, 1]]);
    });

    it('das 9h às 20h da loja: antes e depois, nada abre e a marca não anda', async () => {
      const { nilo } = await soONilo();
      for (const hora of ['00:10', '08:59', '20:00', '23:50']) expect([hora, await volta(HOJE, hora), await quantos()]).toEqual([hora, {}, [0, 0]]);
      expect(await volta('2027-02-24', '09:00')).toEqual(aos(['presidente', 'centro'], 'Nilo'));
      expect(await volta('2027-03-07', '08:59')).toEqual({});
      expect((await abertos())[0].dados).toMatchObject({ marco: 1, dia: '2027-03-10', ditos: { [nilo]: '2027-02-24' } });
      expect(await volta('2027-03-07', '09:00')).toEqual(aos(['presidente', 'centro'], 'de novo, Nilo'));
    });

    it('mudar "Avisar antes" com o aviso aberto não repete', async () => {
      await soONilo();
      await ajuste({ avisar: '30_7' });
      expect(await volta()).toEqual(aos(['presidente', 'centro'], 'Nilo'));
      for (const [i, avisar] of ['45_15_3', '15', '30_7'].entries()) {
        await ajuste({ avisar });
        expect([avisar, await volta(HOJE, `13:${i}0`)]).toEqual([avisar, {}]);
      }
      expect([await volta('2027-03-02'), await volta('2027-03-03')]).toEqual([{}, aos(['presidente', 'centro'], 'de novo, Nilo')]);
    });

    it('desligar fecha calado, em qualquer dos quatro lugares; ligar de novo reabre sem outra mensagem', async () => {
      await soONilo();
      await volta();
      const regra = (ligado: boolean, destinos: string[]) => v.regra('saude_lembrete', ligado, destinos);
      const lugares: Array<[string, () => unknown, () => unknown]> = [
        ['o ajuste da saúde e segurança', () => ajuste({ lembrar: false }), () => ajuste()],
        ['a chave da peça', () => delete process.env.SAUDE_E_SEGURANCA, () => (process.env.SAUDE_E_SEGURANCA = '1')],
        ['este aviso, em Mister › Avisos e relatórios', () => regra(false, []), () => regra(true, ['presidente', 'gerente'])],
        [
          'o Mister nesta loja', () => banco.novo('modulo_ativacao', { tenant_id: T, unidade_id: banco.centro.id, modulo: 'mister', ativo: false }),
          () => q(`delete from modulo_ativacao where tenant_id = $1 and unidade_id is not null`, [T]),
        ],
      ];
      for (const [i, [onde, desliga, liga]] of lugares.entries()) {
        await desliga();
        expect([onde, await volta(HOJE, `13:${i}0`), await quantos()]).toEqual([onde, {}, [0, 1]]);
        await liga();
        expect([onde, await volta(HOJE, `13:${i}5`), await quantos()]).toEqual([onde, {}, [1, 1]]);
      }
      // Quem o presidente tirou em "Vai para" não recebe o lembrete.
      await regra(true, ['gerente']);
      expect(await volta('2027-03-07')).toEqual({ centro: ['de novo, Nilo'] });
    });

    it('cada um só com a equipe dele: a pessoa sem loja vai aos dois gerentes; a que muda de loja vira aviso do gerente novo', async () => {
      const { nilo } = await soONilo();
      await entregador('Sol', null);
      expect(await volta()).toEqual({ presidente: ['Nilo', 'Sol'], centro: ['Nilo', 'Sol'], norte: ['Sol'] });
      expect((await abertos()).map((a) => [a.titulo.split(':')[0], a.loja])).toEqual([['Loja Centro · Nilo', banco.centro.id], ['Sol', null]]);
      await q(`update colaborador set unidade_id = $2 where id = $1`, [nilo, banco.norte.id]);
      expect(await volta(HOJE, '12:10')).toEqual(aos(['presidente', 'norte'], 'Nilo'));
      expect((await abertos()).map((a) => [a.titulo.split(':')[0], a.loja])).toEqual([['Loja Norte · Nilo', banco.norte.id], ['Sol', null]]);
    });

    it('o de quem é gerente vai só ao presidente, no WhatsApp e em "Para você"; e o gerente sem o gerenciamento de ponto não recebe', async () => {
      const { presidente, gerente, gerenteDoNorte } = await soONilo();
      await entregador('Marina', banco.centro, 'gerente');
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Sem o ponto', nivel: 'gerente', permissoes: JSON.stringify({ ...gerenteDoNorte.permissoes, ponto_gerencial: false }) });
      await q(`update colaborador set perfil_acesso_id = $2, unidade_id = $3 where id = $1`, [gerenteDoNorte.colaboradorId, perfil, banco.centro.id]);
      try {
        expect(await volta()).toEqual({ presidente: ['Marina', 'Nilo'], centro: ['Nilo'] });

        // Em "Para você", a mesma régua, com até quando faz diferença e o que acontece sem resposta.
        const [marina, nilo] = await paraVoce(presidente);
        expect([marina, nilo].map((c) => [c.titulo.split(':')[0], c.area, c.ate, c.obrigatorio, c.podeAgoraNao])).toEqual([
          ['Loja Centro · Marina', 'Pessoas', '2027-03-10', false, true], ['Loja Centro · Nilo', 'Pessoas', '2027-03-10', false, true],
        ]);
        expect(nilo.semResposta).toBe('nada é marcado sozinho, e o aviso continua aberto até a data nova ser anotada');
        expect((await paraVoce(gerente, { presa: banco.centro.id })).map((c) => c.titulo.split(':')[0])).toEqual(['Loja Centro · Nilo']);
        expect(await paraVoce(gerente, { presa: banco.centro.id, permissoes: { ...gerente.permissoes, ponto_gerencial: false } })).toEqual([]);
      } finally {
        await q(`update colaborador set perfil_acesso_id = null where id = $1`, [gerenteDoNorte.colaboradorId]);
        await q(`delete from perfil_acesso where id = $1`, [perfil]);
      }
    });

    it('o exame de quem saiu, com os prazos das pessoas ligados, vai a quem vê a rescisão', async () => {
      await soONilo();
      for (const nome of ['Otávio', 'Renan']) await banco.saiu(await banco.pessoa(T, nome, banco.centro), nome === 'Otávio' ? '2027-02-19' : '2027-02-22');
      try {
        process.env.PRAZOS_DAS_PESSOAS = '1';
        await banco.novo('prazo_pessoa_ajuste', { tenant_id: T, gerencia_ve: false });
        expect(await volta()).toEqual({ presidente: ['Otávio', 'Renan', 'Nilo'], centro: ['Nilo'] });
        expect((await abertos()).find((a) => a.titulo.includes('Otávio')).detalhe).toBe('Faltam 6 dias.\n\nQuando for feito, anote na rescisão, em Pessoas › Prazos e sindicato.');
      } finally {
        delete process.env.PRAZOS_DAS_PESSOAS;
      }
    });

    it('sem gerente da loja no Mister, o presidente recebe uma vez; fora das 24 horas, vai o modelo com a loja e o quê', async () => {
      const { gerente } = await soONilo();
      await q(`update mister_vinculo set ligado_em = null where colaborador_id = $1`, [gerente.colaboradorId]);
      expect(await volta()).toEqual({ presidente: ['Nilo'] });
      expect(await volta('2027-03-07', '12:00', true)).toEqual({});
      expect(pelosModelos).toEqual([['presidente', 'mister_aviso', ['Loja Centro', 'Nilo: o exame vence na quarta, 10/03']]]);
    });

    it('cada empresa só com os dela, e a que saiu do Regem não é lida', async () => {
      const { nilo } = await soONilo();
      const vizinho = await banco.pessoa(T2, 'Vizinho', null);
      const [{ funcao }] = await q(`select funcao_id::text as funcao from colaborador where id = $1`, [vizinho]);
      await banco.grupoDa(T2, funcao, 'moto');
      await banco.exame(vizinho, { dia: '2026-03-10' }, funcao);
      await q(`insert into sst_ajuste (tenant_id, lembrar) values ($1, true)`, [T2]);
      const ler = async (...t: string[]) => (await situacoesDaSaude(banco.db, new Map(), so(...t), as(HOJE, '12:00'))).map((s) => [s.tenantId, Object.keys((s.dados as any).ditos)[0], s.unidadeId]);
      expect([await ler(T), await ler(T2)]).toEqual([[[T, nilo, banco.centro.id]], [[T2, vizinho, null]]]);
      await q(`update empresa set deleted_at = now() where id = $1`, [T2]);
      try {
        expect(await ler(T, T2)).toEqual([[T, nilo, banco.centro.id]]);
      } finally {
        await q(`update empresa set deleted_at = null where id = $1`, [T2]);
      }
    });

    it('a leitura que falha não fecha nada nem escreve os valores no log; o banco sem as tabelas não tem aviso', async () => {
      await soONilo();
      // Na segunda volta o aviso aberto já guarda a marca de antes, que não volta para a mesa.
      await volta();
      await volta(HOJE, '12:05');
      const [aberto] = await abertos();
      expect(aberto.dados.marcoAnterior).toBe(1);
      const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      /** O banco em que só algumas consultas falham, contadas a partir de zero. */
      const caiu = (code: string, falha: (n: number) => boolean): any => {
        let n = 0;
        const erro = () => Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('caiu\nparams: Nilo'), { code }) });
        return { execute: (x: SQL) => (falha(n++) ? Promise.reject(erro()) : banco.db.execute(x)) };
      };
      try {
        const depois = as(HOJE, '12:10');
        const comoEsta = [expect.objectContaining({ tenantId: T, unidadeId: banco.centro.id, tipo: 'saude_lembrete', chave: aberto.chave, titulo: aberto.titulo, detalhe: aberto.detalhe })];
        for (const db of [caiu('57014', (n) => n === 0), caiu('57014', (n) => n >= 2), caiu('57014', (n) => n >= 5)]) {
          const r = await situacoesDaSaude(db, new Map(), so(T), depois);
          expect(r).toEqual(comoEsta);
          expect(Object.keys(r[0].dados as object)).not.toContain('marcoAnterior');
        }
        expect(await situacoesDaSaude(caiu('42P01', () => true), new Map(), so(T), depois)).toEqual([]);
        expect(log.mock.calls.map(([frase]) => frase)).toEqual([
          'saúde e segurança: não consegui ler; os avisos abertos continuam como estão ([57014] caiu)',
          ...[1, 2].map(() => 'saúde e segurança: não li uma empresa nesta volta; os avisos abertos dela continuam como estão ([57014] caiu)'),
        ]);
      } finally {
        log.mockRestore();
      }
    });

    it('a empresa é lida a cada cinco minutos, e de novo às 9h: o que foi anotado de manhã cedo não sai', async () => {
      const { presidente, nilo } = await soONilo();
      expect(await volta(HOJE, '08:57')).toEqual({});
      await anotar(presidente, nilo, HOJE);
      expect(await volta(HOJE, '09:00')).toEqual({});
      expect(await quantos()).toEqual([0, 0]);

      const sol = await entregador('Sol');
      expect([await volta(HOJE, '09:04'), await volta(HOJE, '09:05')]).toEqual([{}, aos(['presidente', 'centro'], 'Sol')]);
      await anotar(presidente, sol, HOJE);
      expect([await volta(HOJE, '09:09'), await quantos()]).toEqual([{}, [1, 1]]);
      expect([await volta(HOJE, '09:10'), await quantos()]).toEqual([{}, [0, 1]]);
    });

    it('até vinte empresas por volta, a que espera há mais tempo primeiro; as outras continuam como estão', async () => {
      const ids: string[] = (await q(`insert into empresa (id, nome) select gen_random_uuid(), 'Empresa do teste ' || n from generate_series(1, 22) n returning id::text as id`)).map((l) => l.id);
      try {
        await q(`insert into sst_ajuste (tenant_id, lembrar) select x, true from unnest($1::uuid[]) x`, [ids]);
        const lidasEm = async (hora: string): Promise<number> => {
          await situacoesDaSaude(banco.db, memoria, so(...ids), as(HOJE, hora));
          return [...memoria.values()].filter((m) => m.em.getTime() === as(HOJE, hora).getTime()).length;
        };
        expect([await lidasEm('12:00'), await lidasEm('12:01'), await lidasEm('12:02')]).toEqual([20, 2, 0]);
        // Às 12h06 todas venceram: as vinte das 12h vão primeiro, e as duas das 12h01 ficam para a volta seguinte.
        const ultimas = [...memoria].filter(([, m]) => m.em.getTime() === as(HOJE, '12:01').getTime()).map(([id]) => id);
        expect(await lidasEm('12:06')).toBe(20);
        expect(ultimas.map((id) => memoria.get(id)!.em)).toEqual([as(HOJE, '12:01'), as(HOJE, '12:01')]);
        expect(await lidasEm('12:07')).toBe(2);
      } finally {
        await q(`delete from sst_ajuste where tenant_id = any($1::uuid[])`, [ids]);
        await q(`delete from empresa where id = any($1::uuid[])`, [ids]);
      }
    });

    it('a volta de verdade traz esta fonte com as outras, e a tela dos avisos só mostra este com a peça ligada', async () => {
      const { nilo } = await soONilo();
      // As tabelas das outras fontes não estão neste banco: a consulta que não acha uma responde vazio.
      const semAsOutras = { execute: (x: SQL) => banco.db.execute(x).catch(() => ({ rows: [] })) };
      const todas = await novoMister(MisterAvisosService, semAsOutras).situacoes([T], as(HOJE, '12:00'));
      expect(todas.filter((s) => s.tipo === 'saude_lembrete').map((s) => Object.keys((s.dados as any).ditos))).toEqual([[nilo]]);
      const naTela = async () => (await new MisterAvisosConfigService(banco.db, banco.auditoria).daTela(T)).avisos.filter((a) => a.tipo === 'saude_lembrete').map((a) => [a.grupo, a.destinosAceitos, a.regra.destinos]);
      expect(await naTela()).toEqual([['Pessoas e ponto', ['presidente', 'gerente'], ['presidente', 'gerente']]]);
      delete process.env.SAUDE_E_SEGURANCA;
      try {
        expect(await naTela()).toEqual([]);
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
    });
  });
}
