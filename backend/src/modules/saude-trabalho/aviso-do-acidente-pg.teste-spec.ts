import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { situacoesDosAcidentes } from '../mister/mister-avisos-saude.leitura';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import type { CasoNaTela } from './acidente-na-tela';
import { comOPacoteLigado, RESPOSTAS_DO_DESENHO, servicosDoAcidente } from './acidente-pg.teste-spec';
import type { BancoDaSaude, CenarioDaSaude } from './banco-da-saude.teste-spec';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO, NUMERO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { DIZ_QUEM_ESTA_APTO, naoCabeNaFicha } from './so-datas';
import { naHoraDaLoja, voltaDeTeste, type Dita } from './volta-de-teste.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DO PRAZO DO ACIDENTE, com a volta de verdade do Mister e o WhatsApp de mentira: a quem vai, quantas vezes e o que fica aberto. O que
// ele diz está em `aviso-do-acidente.spec.ts`; a hora e a marca, em `mister/mister-avisos-saude.spec.ts`.

const DIA = CASO_DO_DESENHO.dia;
const HOJE = HOJE_DO_DESENHO;
const PIN = '482913';

export function provaDoAvisoDoAcidente(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;

  describe('o aviso do prazo do acidente', () => {
    const { correio, acidentes, contador } = servicosDoAcidente(banco);
    comOPacoteLigado(correio);
    const v = voltaDeTeste(banco, (so, agora) => situacoesDosAcidentes(banco.db, so, agora));
    const { so, pelosModelos, osTres, abertos, quantos, paraVoce, regra, toque } = v;

    /** Tudo o que se disse e se guardou em cada teste: sem o nome, sem o que houve com a pessoa e sem dizer que o acidente foi comunicado. */
    let ditos: string[] = [];
    beforeEach(() => void (ditos = []));
    afterEach(async () => {
      const gravadas = await q(`select titulo, detalhe, dados::text as dados, entregas::text as entregas from mister_aviso where tenant_id = $1`, [T]);
      const tudo = [...ditos, ...gravadas.flatMap((l) => Object.values(l) as string[]), JSON.stringify(pelosModelos)];
      expect(tudo.filter((f) => /Bia|Téo|fritadeira|m[ãa]o|UPA|foi comunicad/i.test(f) || naoCabeNaFicha(f) || DIZ_QUEM_ESTA_APTO.test(f))).toEqual([]);
    });

    const guardar = (ditas: Dita[]): Dita[] => (ditos.push(...ditas.map((d) => d.texto)), ditas);
    /** A quem foi, e a primeira frase sem a loja. */
    const emUma = ({ para, texto }: Dita): string => `${para}: ${/^(🔔 Lembrete: |⚠️ )?Loja \p{L}+ · (.+?)\.\n/u.exec(texto)?.[2] ?? texto}`;
    const volta = async (dia: string, hora: string, semJanela = false): Promise<string[]> => guardar(await v.volta(dia, hora, semJanela)).map(emUma);
    const aos = (quem: string[], frase: string): string[] => quem.map((x) => `${x}: ${frase}`);
    const OS_DOIS = ['presidente', 'centro'];
    const HOJE_MESMO = 'alguém se machucou hoje: comunicar até amanhã, terça, 23/02';
    const ATE_HOJE = 'alguém se machucou ontem: comunicar até hoje, terça, 23/02';
    const PASSOU = 'alguém se machucou na segunda, 22/02, e o prazo de comunicar passou';

    const equipe = async (): Promise<CenarioDaSaude> => {
      const c = await banco.equipeDoDesenho();
      await osTres(c);
      return c;
    };
    /** O caso do desenho, aberto às 21:52 por esta pessoa. */
    const abre = async (u: AuthUser, pessoa: string): Promise<CasoNaTela> => {
      jest.setSystemTime(naHoraDaLoja(DIA, '21:52'));
      return (await acidentes().abrir(u, u.categoria === 'presidente' ? null : banco.centro.id, { loja: banco.centro.id, pessoa, dia: DIA, pedido: randomUUID() })).caso!;
    };
    /** A ficha respondida e o texto com o contador, a esta hora: a entrega é carimbada pelo relógio do banco, e a prova corre no dia do desenho. */
    const mandaAoContador = async (u: AuthUser, caso: CasoNaTela, dia: string, hora: string): Promise<CasoNaTela> => {
      await banco.comPin(u, PIN);
      await banco.whatsapp('cloud');
      await banco.noEscritorio('Célia Contadora');
      jest.setSystemTime(naHoraDaLoja(dia, hora));
      const pronto = (await acidentes().ficha(u, null, caso.id, { ...RESPOSTAS_DO_DESENHO, versao: caso.versao })).caso!;
      const { texto, pessoas } = pronto.dialogos.mandar!;
      const r = await contador().mandar(u, null, caso.id, { texto, pessoas: pessoas.map((p) => p.id), pin: PIN, versao: pronto.versao, pedido: randomUUID() });
      expect(r.feito).toBe('Mandado ao contador. Conto o prazo até o número voltar.');
      await q(`update pacote_recado set fechado_em = $2 where tenant_id = $1 and avulso_id is not null`, [T, naHoraDaLoja(dia, hora)]);
      return (await acidentes().ver(u, null, caso.id))!;
    };

    it('na hora em que o caso abre, menos a quem o abriu; depois, só a cobrança que falta, e a ele também', async () => {
      const { gerente, gente } = await equipe();
      await abre(gerente, gente.bia);
      expect(await volta(DIA, '21:55')).toEqual([`presidente: ${HOJE_MESMO}`]);
      const [aberto] = await abertos();
      expect(aberto).toMatchObject({ tipo: 'saude_acidente', loja: banco.centro.id, titulo: `Loja Centro · ${HOJE_MESMO}`, dados: { dia: HOJE, abriu: gerente.colaboradorId, variasLojas: true } });
      const saiu: Record<string, string[]> = {};
      for (const [dia, hora] of [
        [DIA, '21:56'], [HOJE, '00:05'], [HOJE, '08:59'], [HOJE, '09:00'], [HOJE, '16:59'], [HOJE, '17:00'], [HOJE, '19:30'], [HOJE, '23:00'], ['2027-02-24', '08:59'], ['2027-02-24', '09:00'], ['2027-02-24', '18:00'],
        ['2027-03-02', '19:59'], ['2027-03-03', '08:59'], ['2027-03-03', '09:00'], ['2027-03-09', '12:00'], ['2027-03-10', '12:00'],
      ]) {
        const r = await volta(dia, hora);
        if (r.length) saiu[`${dia} ${hora}`] = r;
      }
      expect(saiu).toEqual({
        '2027-02-23 09:00': aos(OS_DOIS, ATE_HOJE), '2027-02-23 17:00': aos(OS_DOIS, ATE_HOJE), '2027-02-24 09:00': aos(OS_DOIS, `${PASSOU} ontem`),
        '2027-03-03 09:00': aos(OS_DOIS, `${PASSOU} na terça, 23/02`), '2027-03-10 12:00': aos(OS_DOIS, `${PASSOU} na terça, 23/02`),
      });
      expect(await quantos()).toEqual([1, 1]);
    });

    it('com o contador, de manhã ele não fala; às 17:00 cobra o número; com o número anotado, fecha calado', async () => {
      const { presidente, gerente, gente } = await equipe();
      const caso = await mandaAoContador(presidente, await abre(presidente, gente.bia), HOJE, '08:40');
      // Quem abriu foi a presidente, e o texto já está com o contador: a mensagem ao gerente já diz o que falta.
      expect(await volta(HOJE, '08:45')).toEqual(['centro: alguém se machucou ontem: falta o número da comunicação']);
      expect([await volta(HOJE, '09:00'), await volta(HOJE, '16:59')]).toEqual([[], []]);
      expect(await volta(HOJE, '17:00')).toEqual(aos(OS_DOIS, 'alguém se machucou ontem: falta o número da comunicação'));
      const [aberto] = await abertos();
      expect(aberto.detalhe).toBe('O texto chegou ao contador às 08:40, e o número da comunicação ainda não voltou. O caso só acaba com ele.\n\nCobre o contador, e anote o número em Pessoas › Saúde e segurança, na parte Acidentes.');

      jest.setSystemTime(naHoraDaLoja(HOJE, '18:00'));
      await contador().numero(gerente, banco.centro.id, caso.id, { numero: NUMERO_DO_DESENHO, dia: HOJE, versao: caso.versao });
      expect([await volta(HOJE, '18:01'), await quantos()]).toEqual([[], [0, 1]]);
      // "Anotei errado" reabre sem outra mensagem, e a cobrança seguinte é a do prazo que passou.
      await contador().desfazerNumero(gerente, banco.centro.id, caso.id, {});
      expect([await volta(HOJE, '18:10'), await quantos()]).toEqual([[], [1, 1]]);
      expect(await volta('2027-02-24', '09:00')).toEqual(aos(OS_DOIS, `${PASSOU} ontem`));
    });

    it('o caso que saiu da lista fecha calado; o de dias atrás já abre dizendo que o prazo passou', async () => {
      const { presidente, gerente, gente } = await equipe();
      const engano = await abre(gerente, gente.teo);
      await volta(DIA, '21:55');
      await acidentes().desfazer(gerente, banco.centro.id, engano.id, {});
      expect([await volta(DIA, '21:56'), await quantos()]).toEqual([[], [0, 1]]);

      jest.setSystemTime(naHoraDaLoja(HOJE, '11:00'));
      await acidentes().abrir(presidente, null, { loja: banco.centro.id, pessoa: gente.bia, dia: '2027-02-17', pedido: randomUUID() });
      expect(await volta(HOJE, '11:01')).toEqual(['centro: alguém se machucou na quarta, 17/02, e o prazo de comunicar passou na quinta, 18/02']);
      expect(await volta(HOJE, '17:00')).toEqual([]);
    });

    it('com "O gerente vê os acidentes da loja dele" desligado, só o presidente recebe, vê em "Para você" e abre pelo toque', async () => {
      const { presidente, gerente, gente } = await equipe();
      await q(`insert into sst_ajuste (tenant_id, gerente_ve_acidentes) values ($1, false)`, [T]);
      await abre(presidente, gente.bia);
      expect(await volta(DIA, '21:55')).toEqual([]); // foi ele que abriu
      expect(await volta(HOJE, '09:00', true)).toEqual([]);
      expect(pelosModelos).toEqual([['presidente', 'mister_aviso', ['Loja Centro', ATE_HOJE]]]);
      expect((await paraVoce(presidente)).map((c) => [c.titulo, c.area, c.ate, c.obrigatorio, c.semResposta])).toEqual([
        [`Loja Centro · ${ATE_HOJE}`, 'Pessoas', HOJE, false, 'nada vai ao contador sozinho, e o aviso continua aberto até o número da comunicação ser anotado'],
      ]);
      expect(await paraVoce(gerente, { presa: banco.centro.id })).toEqual([]);
      // Ligado outra vez, o gerente passa a ver o que está aberto, e a recebê-lo na cobrança seguinte.
      await q(`update sst_ajuste set gerente_ve_acidentes = true where tenant_id = $1`, [T]);
      expect(await volta(HOJE, '12:00')).toEqual([]);
      expect((await paraVoce(gerente, { presa: banco.centro.id })).map((c) => c.titulo)).toEqual([`Loja Centro · ${ATE_HOJE}`]);
      expect(await volta(HOJE, '17:00')).toEqual(aos(OS_DOIS, ATE_HOJE));
    });

    it('nem a gerência sem loja, nem quem não tem o gerenciamento de ponto, nem a outra loja', async () => {
      const { presidente, gerente, gente } = await equipe();
      await v.ligar(await banco.usuario(T, 'Rute Regional', 'gerente', null), 'sem loja');
      const semOPonto = { ...gerente.permissoes, ponto_gerencial: false };
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Sem o ponto', nivel: 'gerente', permissoes: JSON.stringify(semOPonto) });
      await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [gerente.colaboradorId, perfil]);
      try {
        await abre(presidente, gente.bia);
        expect(await volta(DIA, '21:55')).toEqual([]);
        expect(await volta(HOJE, '09:00')).toEqual([`presidente: ${ATE_HOJE}`]);
        expect([await paraVoce(gerente, { permissoes: semOPonto, presa: banco.centro.id }), await paraVoce(await banco.usuario(T, 'Rui Regional', 'gerente', null))]).toEqual([[], []]);
      } finally {
        await q(`update colaborador set perfil_acesso_id = null where id = $1`, [gerente.colaboradorId]);
        await q(`delete from perfil_acesso where id = $1`, [perfil]);
      }
    });

    it('sem gerente da loja no Mister, o presidente recebe uma vez só; e nenhuma, se foi ele que abriu', async () => {
      const { presidente, gerente, gente } = await equipe();
      await q(`update mister_vinculo set ligado_em = null where colaborador_id = $1`, [gerente.colaboradorId]);
      await abre(gerente, gente.bia);
      expect(await volta(DIA, '21:55')).toEqual([`presidente: ${HOJE_MESMO}`]);
      await abre(presidente, gente.teo);
      expect(await volta(DIA, '21:57')).toEqual([]);
      const dele = (await abertos()).find((a) => a.dados.abriu === presidente.colaboradorId);
      expect(dele.entregas.map((e: any) => [e.destino, e.ok ?? null, e.motivo])).toEqual([['presidente', false, 'abriu_o_caso'], ['gerente', false, 'abriu_o_caso']]);
    });

    it('fora das 24 horas vai o modelo, sem o nome; o toque mostra o texto de agora e, com o número anotado, onde olhar', async () => {
      const { presidente, gerente, gente } = await equipe();
      const caso = await abre(gerente, gente.bia);
      expect(await volta(DIA, '21:55', true)).toEqual([]);
      expect(pelosModelos).toEqual([['presidente', 'mister_aviso', ['Loja Centro', HOJE_MESMO]]]);
      const [{ id }] = await abertos();
      const toca = async (u: AuthUser, unidade: string | null, telefone: string) => {
        const r = await toque(id, u, unidade, telefone);
        return [r.achou, ...guardar(r.ditas).map((d) => d.texto.split('\n')[0])];
      };
      const DELE = v.telefoneDe('presidente');
      expect(await toca(presidente, null, DELE)).toEqual([true, `⚠️ Loja Centro · ${HOJE_MESMO}.`]);
      // Quem não recebeu a mensagem não abre o aviso, e quem deixou de poder ver também não.
      expect(await toca(gerente, banco.centro.id, v.telefoneDe('centro'))).toEqual([false]);
      await q(`insert into sst_ajuste (tenant_id, gerente_ve_acidentes) values ($1, false)`, [T]);
      await volta(DIA, '22:00');
      expect(await toca({ ...presidente, colaboradorId: gerente.colaboradorId, categoria: 'gerente' } as AuthUser, banco.centro.id, DELE)).toEqual([false]);

      const comEle = await mandaAoContador(presidente, caso, HOJE, '08:40');
      await contador().numero(presidente, null, caso.id, { numero: NUMERO_DO_DESENHO, dia: HOJE, versao: comEle.versao });
      await volta(HOJE, '08:50');
      expect(await toca(presidente, null, DELE)).toEqual([true, 'Este caso saiu dos avisos: o número da comunicação foi anotado, ou ele saiu da lista. Veja como está em Pessoas › Saúde e segurança, na parte Acidentes.']);
    });

    it('nasce ligado e é comum: desligar em Mister › Avisos e relatórios, ou a peça, fecha calado; e "Vai para" tira quem o presidente quiser', async () => {
      const { gerente, gente } = await equipe();
      const naTela = async () => (await new MisterAvisosConfigService(banco.db, banco.auditoria).daTela(T)).avisos.filter((a) => a.tipo === 'saude_acidente').map((a) => [a.titulo, a.grupo, a.destinosAceitos, a.regra]);
      expect(await naTela()).toEqual([['Prazo para comunicar um acidente', 'Pessoas e ponto', ['presidente', 'gerente'], expect.objectContaining({ ligado: true, destinos: ['presidente', 'gerente'] })]]);
      await abre(gerente, gente.bia);
      expect(await volta(DIA, '21:55')).toEqual([`presidente: ${HOJE_MESMO}`]);
      const lugares: Array<[string, () => unknown, () => unknown]> = [
        ['este aviso, em Mister › Avisos e relatórios', () => regra('saude_acidente', false, []), () => regra('saude_acidente', true, ['gerente'])],
        ['a chave da peça', () => delete process.env.SAUDE_E_SEGURANCA, () => (process.env.SAUDE_E_SEGURANCA = '1')],
      ];
      for (const [i, [onde, desliga, liga]] of lugares.entries()) {
        await desliga();
        expect([onde, await volta(DIA, `22:${i}0`), await quantos()]).toEqual([onde, [], [0, 1]]);
        if (i) expect(await naTela()).toEqual([]);
        await liga();
        expect([onde, await volta(DIA, `22:${i}5`), await quantos()]).toEqual([onde, [], [1, 1]]);
      }
      expect(await volta(HOJE, '09:00')).toEqual([`centro: ${ATE_HOJE}`]);
    });

    it('cada empresa só com os dela, e a que saiu do Regem não é lida', async () => {
      const { presidente, gente } = await equipe();
      const caso = await abre(presidente, gente.bia);
      const vizinha = await banco.loja(T2, 'Loja da vizinha');
      const dela = await acidentes().abrir(await banco.usuario(T2, 'Vera Vizinha', 'presidente', null), null, { loja: vizinha.id, pessoa: await banco.pessoa(T2, 'Vítor Vizinho', vizinha), dia: DIA, pedido: randomUUID() });
      const ler = async (...t: string[]) => (await situacoesDosAcidentes(banco.db, so(...t), naHoraDaLoja(DIA, '22:00'))).map((s) => [s.tenantId, s.chave, s.unidadeId]);
      expect([await ler(T), await ler(T2)]).toEqual([[[T, caso.id, banco.centro.id]], [[T2, dela.caso!.id, vizinha.id]]]);
      await q(`update empresa set deleted_at = now() where id = $1`, [T2]);
      try {
        expect(await ler(T, T2)).toEqual([[T, caso.id, banco.centro.id]]);
      } finally {
        await q(`update empresa set deleted_at = null where id = $1`, [T2]);
      }
    });

    it('a leitura que falha não fecha nada nem escreve os valores no log; o banco sem as tabelas não tem aviso', async () => {
      const { gerente, gente } = await equipe();
      await abre(gerente, gente.bia);
      await volta(DIA, '21:55');
      const [aberto] = await abertos();
      const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const caiu = (code: string, falha: (n: number) => boolean): any => {
        let n = 0;
        const erro = () => Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('caiu\nparams: Bia'), { code }) });
        return { execute: (x: SQL) => (falha(n++) ? Promise.reject(erro()) : banco.db.execute(x)) };
      };
      try {
        const depois = naHoraDaLoja(HOJE, '09:00');
        const dados = { ...aberto.dados };
        for (const k of ['marcoAnterior', 'cientes']) delete dados[k];
        const comoEsta = [{ tenantId: T, unidadeId: banco.centro.id, tipo: 'saude_acidente', chave: aberto.chave, titulo: aberto.titulo, detalhe: aberto.detalhe, dados }];
        for (const db of [caiu('57014', (n) => n === 0), caiu('57014', (n) => n === 2), caiu('57014', (n) => n >= 4)]) expect(await situacoesDosAcidentes(db, so(T), depois)).toEqual(comoEsta);
        expect(await situacoesDosAcidentes(caiu('42P01', () => true), so(T), depois)).toEqual([]);
        expect(log.mock.calls.map(([frase]) => frase)).toEqual([
          'acidentes: não consegui ler; os avisos abertos continuam como estão ([57014] caiu)',
          ...[1, 2].map(() => 'acidentes: não li uma empresa nesta volta; os avisos abertos dela continuam como estão ([57014] caiu)'),
        ]);
      } finally {
        log.mockRestore();
      }
    });
  });
}
