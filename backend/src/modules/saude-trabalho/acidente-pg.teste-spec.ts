import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import type { PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { correioDeMentira, type CorreioDeMentira } from '../pacote-contador/pacote-correio.teste-spec';
import { PacoteRecadosService } from '../pacote-contador/pacote-recados.service';
import { PacoteWhatsappService } from '../pacote-contador/pacote-whatsapp.service';
import type { CasoNaTela, LinhaNoCaso } from './acidente-na-tela';
import { codigos, recusou, type BancoDaSaude, type LojaDoTeste } from './banco-da-saude.teste-spec';
import { EQUIPE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { fotoDe } from './loja-gravar-pg.teste-spec';
import { SaudeAcidenteContadorService } from './saude-acidente-contador.service';
import { SaudeAcidenteDepoisService } from './saude-acidente-depois.service';
import { SaudeAcidentesService } from './saude-acidentes.service';
import { SaudeCasoService } from './saude-caso.service';
import { SaudeLojaService } from './saude-loja.service';
import { SaudePinService } from './saude-pin.service';
import { SaudeTrabalhoService } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ALGUÉM SE MACHUCOU, contra o Postgres: abrir o caso, quem o vê, a ficha que se completa aos poucos, a foto, os dias parados e por que
// aconteceu. O caso é o do desenho. O que vai ao contador está em `acidente-contador-pg.teste-spec.ts`.

/** Os serviços do acidente, com o Resend e o WhatsApp de mentira. */
export function servicosDoAcidente(banco: BancoDaSaude, ponto?: PontoOficialLeitura) {
  const correio = correioDeMentira();
  const avulso = (trilha: AuditoriaService = banco.auditoria) => {
    const zap = new PacoteWhatsappService(banco.db, correio.porQr, correio.oficial);
    return new PacoteAvulsoService(banco.db, new PacoteRecadosService(banco.db, zap), zap, trilha);
  };
  const casos = () => new SaudeCasoService(banco.db, avulso(), ponto);
  return {
    correio, avulso, casos,
    acidentes: (trilha: AuditoriaService = banco.auditoria) => new SaudeAcidentesService(banco.db, trilha, casos(), avulso()),
    contador: (trilha: AuditoriaService = banco.auditoria) => new SaudeAcidenteContadorService(banco.db, trilha, casos(), avulso(), new SaudePinService(banco.db, banco.auditoria)),
    depois: (trilha: AuditoriaService = banco.auditoria) => new SaudeAcidenteDepoisService(banco.db, trilha, casos()),
  };
}

/**
 * O pacote do contador ligado, com o correio de mentira no lugar do `fetch`, enquanto dura o bloco de provas.
 *
 * O link vale alguns dias depois do envio, e quem confere é o relógio do banco, que aqui é o de verdade: passado o dia do desenho (23/02/2027), o
 * papel mandado naquele dia nasceria vencido e nada sairia. O que já nasceria vencido vale mais 15 dias a partir de agora.
 */
export function comOPacoteLigado(correio: CorreioDeMentira): void {
  const antes: Record<string, string | undefined> = {};
  const { mandar } = PacoteAvulsoService.prototype;
  beforeAll(() => {
    PacoteAvulsoService.prototype.mandar = async function (this: PacoteAvulsoService, tx, tenantId, quem, papel) {
      const r = await mandar.call(this, tx, tenantId, quem, papel);
      for (const id of r.ids) await tx.execute(sql`update pacote_avulso set vence_em = now() + interval '15 days' where id = ${id}::uuid and vence_em <= now()`);
      return r;
    };
    for (const k of ['PACOTE_DO_CONTADOR', 'RESEND_API_KEY', 'SEGREDOS_CHAVE']) antes[k] = process.env[k];
    Object.assign(process.env, { PACOTE_DO_CONTADOR: '1', RESEND_API_KEY: 'chave-de-teste', SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64') });
    correio.ligar();
  });
  afterAll(() => {
    PacoteAvulsoService.prototype.mandar = mandar;
    correio.desligar();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  beforeEach(() => correio.limpar());
}

/** O serviço da Equipe, que também diz o que os acidentes pedem. */
export const servicoDaEquipe = (banco: BancoDaSaude, db: any = banco.db): SaudeTrabalhoService => new SaudeTrabalhoService(db, new SaudeCasoService(db, servicosDoAcidente(banco).avulso()));

/** O que a tela diz de cada linha: o título, o texto e os botões, com "*" no que se destaca. */
export const comoSeLe = (linhas: readonly LinhaNoCaso[]): string[][] => linhas.map((l) => [l.titulo, l.texto, ...l.botoes.map((b) => `${b.destaque ? '*' : ''}${b.rotulo}`)]);
export const naFichaDe = (c: CasoNaTela): Record<string, string[]> => Object.fromEntries(c.ficha.dados.map((d) => [d.rotulo, [d.valor, ...(d.sub ? [d.sub] : [])]]));
/** As respostas do desenho, no corpo que o diálogo manda. */
export const RESPOSTAS_DO_DESENHO = (({ hora, onde, fazia, viu, parte, atendida, atendidaOnde, atendidaHora }) => ({ hora, onde, fazia, viu, parte, atendida, atendidaOnde, atendidaHora }))(CASO_DO_DESENHO);

export function provaDoAcidente(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const { acidentes, depois } = servicosDoAcidente(banco);
  const casos = () => q(`select to_char(dia, 'YYYY-MM-DD') as dia, to_char(hora, 'HH24:MI') as hora, unidade_id::text as loja, desfeito_em is not null as saiu from sst_acidente where tenant_id = $1 order by ordem`, [T]);
  const corpo = (pessoa: string, muda: Record<string, unknown> = {}) => ({ loja: banco.centro.id, pessoa, dia: CASO_DO_DESENHO.dia, pedido: randomUUID(), ...muda });
  /** O caso do desenho, aberto pela presidente. */
  const aberto = async (muda: Record<string, unknown> = {}) => {
    const c = await banco.lojasDoDesenho();
    return { ...c, caso: (await acidentes().abrir(c.presidente, null, corpo(c.gente.bia, muda))).caso! };
  };
  /** O que pede a pessoa, no alto da Equipe. */
  const pedem = async (u: AuthUser, unidade: string | null) => (await servicoDaEquipe(banco).lista(u, unidade, {})).pede;
  const vizinho = async () => ({ loja: await banco.loja(T2, 'Loja da vizinha'), u: await banco.usuario(T2, 'Vera Vizinha', 'presidente', null) });

  describe('abrir o caso', () => {
    it('na hora, com quem, onde e o dia: a tela é a do desenho, e a trilha não diz de quem é', async () => {
      const c = await banco.lojasDoDesenho();
      jest.setSystemTime(new Date('2027-02-22T21:55:00-03:00'));
      const d = corpo(c.gente.bia);
      const r = await acidentes().abrir(c.gerente, banco.centro.id, d);
      expect(r).toMatchObject({ feito: 'Caso aberto. A loja tem até terça, 23/02 para comunicar.', repetido: false, pendente: false });
      expect(r.caso).toMatchObject({ momento: 'ficha', nome: 'Bia', sub: 'Auxiliar de cozinha · Loja Centro', podeGravar: true, faixa: { tom: 'crit', titulo: 'A pessoa precisa de ajuda agora? Ligue 192' } });
      expect(comoSeLe(r.caso!.fazer).map(([titulo]) => titulo)).toEqual(['Cuidar da pessoa', 'Responder três perguntas', 'Uma foto do lugar', 'Parar a máquina?']);
      const [t] = await banco.trilhaDoAcidente('');
      expect(t).toEqual({ detalhe: { dia: '2027-02-22' }, de: null, loja: banco.centro.id });
      // A rede que repete não abre outro, nem depois de a ficha ter mudado.
      await acidentes().ficha(c.gerente, banco.centro.id, r.caso!.id, { hora: '21:40', versao: r.caso!.versao });
      expect(await acidentes().abrir(c.gerente, banco.centro.id, d)).toMatchObject({ feito: 'Já estava aberto.', repetido: true, caso: { id: r.caso!.id } });
      expect((await recusou(acidentes().abrir(c.gerente, banco.centro.id, { ...d, pessoa: c.gente.teo })))[1]).toBe('PEDIDO_USADO');
      expect(await casos()).toEqual([{ dia: '2027-02-22', hora: '21:40', loja: banco.centro.id, saiu: false }]);
    });

    it('o prazo é o dia útil seguinte da cidade da loja: hoje, o que já passou e o que pula o feriado', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const frase = async (pessoa: string, muda: Record<string, unknown>) => (await acidentes().abrir(presidente, null, corpo(pessoa, muda))).feito;
      expect(await frase(gente.bia, {})).toBe('Caso aberto. O prazo para comunicar é hoje.');
      expect(await frase(gente.teo, { dia: '2027-02-23' })).toBe('Caso aberto. A loja tem até quarta, 24/02 para comunicar.');
      expect(await frase(gente.ana, { dia: '2027-02-19' })).toBe('Caso aberto. O prazo para comunicar passou no sábado, 20/02: comunique hoje.');
      await banco.novo('dia_especial', { tenant_id: T, unidade_id: banco.norte.id, data: '2027-02-24', tipo: 'feriado', nome: 'Aniversário da cidade' });
      expect(await frase(gente.diego, { dia: '2027-02-23', loja: banco.norte.id })).toBe('Caso aberto. A loja tem até quinta, 25/02 para comunicar.');
      expect(await frase(gente.rafael, { dia: '2027-02-23' })).toBe('Caso aberto. A loja tem até quarta, 24/02 para comunicar.');
    });

    it('a pessoa, o dia e a hora são conferidos, e o mesmo acidente não se abre duas vezes', async () => {
      const { presidente, gente, caso } = await aberto();
      const v = await vizinho();
      const delaLa = await banco.pessoa(T2, 'Vânia Vizinha', v.loja);
      const recusa = async (muda: Record<string, unknown>) => (await recusou(acidentes().abrir(presidente, null, corpo(gente.teo, muda))))[1];
      expect(await recusa({ loja: v.loja.id })).toBe('LOJA_NAO_ENCONTRADA');
      expect(await recusa({ pessoa: delaLa })).toBe('PESSOA_FORA_DA_LOJA');
      expect(await recusa({ pessoa: presidente.colaboradorId })).toBe('PESSOA_FORA_DA_LOJA');
      expect(await recusa({ dia: '2027-02-24' })).toBe('DIA_FORA');
      expect(await recusa({ dia: '2026-02-22' })).toBe('DIA_FORA');
      expect(await recusa({ dia: '2027-02-23', hora: '12:06' })).toBe('HORA_FORA');
      // Quem já saiu: só até o último dia.
      await banco.saiu(gente.teo, '2027-02-20');
      expect(await recusou(acidentes().abrir(presidente, null, corpo(gente.teo)))).toEqual([400, 'DIA_FORA', 'Téo saiu em 20/02/2027. Confira o dia.']);
      expect(await acidentes().abrir(presidente, null, corpo(gente.teo, { dia: '2027-02-20' }))).toMatchObject({ repetido: false });

      const outra = await acidentes().abrir(presidente, null, corpo(gente.bia)).catch((e) => e.getResponse());
      expect(outra).toMatchObject({ code: 'JA_ABERTO', details: { id: caso.id } });
      // Dois no mesmo dia, só com a hora de cada um.
      expect(await recusa({ pessoa: gente.bia, hora: '09:00' })).toBe('JA_ABERTO');
      await acidentes().ficha(presidente, null, caso.id, { hora: '21:40', versao: caso.versao });
      expect(await acidentes().abrir(presidente, null, corpo(gente.bia, { hora: '09:00' }))).toMatchObject({ repetido: false });
      expect((await casos()).length).toBe(3);
    });

    it('dois ao mesmo tempo abrem um só; e sem a trilha, nenhum', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      await expect(acidentes(banco.semTrilha).abrir(presidente, null, corpo(gente.bia))).rejects.toThrow('falha de propósito');
      expect(await casos()).toEqual([]);
      const r = await banco.juntas(() => acidentes().abrir(presidente, null, corpo(gente.bia)), () => acidentes().abrir(gerente, banco.centro.id, corpo(gente.bia)));
      expect(codigos(r)).toEqual(['JA_ABERTO', 'feito']);
      expect((await casos()).length).toBe(1);
    });
  });

  describe('quem vê', () => {
    /** Um caso em cada loja, e o que cada um tenta fazer com o do outro. */
    const nasDuas = async () => {
      const c = await aberto();
      const doNorte = (await acidentes().abrir(c.presidente, null, corpo(c.gente.diego, { loja: banco.norte.id }))).caso!;
      return { ...c, doNorte };
    };

    it('a presidente vê as duas lojas; o gerente, a dele; e a outra empresa, nada', async () => {
      const { presidente, gerente, gerenteDoNorte, caso, doNorte } = await nasDuas();
      const v = await vizinho();
      const l = await acidentes().lista(presidente, null, {});
      expect(l).toMatchObject({ presidente: true, podeGravar: true, contagem: { todos: 2, comunicar: 2, com_contador: 0, comunicado: 0, desfeito: 0 }, total: 2 });
      expect(l.lojas.map((x) => x.nome)).toEqual(['Loja Centro', 'Loja Norte']);
      expect(l.linhas[0]).toEqual({
        id: expect.any(String), nome: expect.any(String), sub: expect.stringContaining(' · Loja '), quando: 'Segunda, 22/02', situacao: 'comunicar', selo: { tom: 'crit', texto: 'É hoje' },
        frase: 'Comunicar até terça, 23/02. Faltam 3 respostas',
      });
      expect((await acidentes().lista(presidente, null, { loja: banco.norte.id })).linhas.map((x) => x.nome)).toEqual(['Diego']);
      expect((await acidentes().lista(presidente, null, { busca: 'BÍA' })).linhas.map((x) => x.nome)).toEqual(['Bia']);

      const doGerente = await acidentes().lista(gerente, banco.centro.id, {});
      expect(doGerente).toMatchObject({ presidente: false, lojas: [], contagem: { todos: 1, comunicar: 1, com_contador: 0, comunicado: 0 }, total: 1 });
      expect(doGerente.contagem).not.toHaveProperty('desfeito');
      expect(doGerente.linhas.map((x) => x.nome)).toEqual(['Bia']);
      expect((await recusou(acidentes().lista(gerente, banco.centro.id, { loja: banco.norte.id })))[1]).toBe('LOJA_NAO_ENCONTRADA');
      // Sem loja no acesso, não há caso nenhum para ver.
      expect((await acidentes().lista({ ...gerente, unidadeId: null } as AuthUser, null, {})).linhas).toEqual([]);

      const NADA = 'CASO_NAO_ENCONTRADO';
      const { versao } = caso;
      const portas = (u: AuthUser, unidade: string | null, id: string): Array<() => Promise<unknown>> => [
        () => acidentes().ver(u, unidade, id), () => acidentes().ficha(u, unidade, id, { viu: 'Ana', versao }), () => acidentes().foto(u, unidade, id, {}, fotoDe('x')),
        () => acidentes().verFoto(u, unidade, id, randomUUID()), () => acidentes().tirarFoto(u, unidade, id, randomUUID(), {}), () => acidentes().afastamento(u, unidade, id, { afastamento: null, versao }),
        () => acidentes().desfazer(u, unidade, id, {}), () => depois().causa(u, unidade, id, { oQueFalhou: 'O cesto estava torto', acoes: [], versao, pedido: randomUUID() }),
      ];
      for (const [u, unidade, id] of [[gerente, banco.centro.id, doNorte.id], [gerenteDoNorte, banco.norte.id, caso.id], [v.u, null, caso.id], [presidente, null, 'nao-e-uuid'], [presidente, null, randomUUID()]] as const)
        for (const porta of portas(u, unidade, id)) expect((await recusou(porta()))[1]).toBe(NADA);
      expect((await acidentes().lista(v.u, null, {})).linhas).toEqual([]);
      expect(await casos()).toEqual([expect.objectContaining({ hora: null, saiu: false }), expect.objectContaining({ hora: null, saiu: false })]);
    });

    it('com o ajuste desligado, o gerente não vê nem a contagem, e o aviso é para ele falar com o presidente', async () => {
      const { gerente, presidente, gente, caso } = await nasDuas();
      await q(`insert into sst_ajuste (tenant_id, gerente_ve_acidentes) values ($1, false) on conflict (tenant_id) do update set gerente_ve_acidentes = false`, [T]);
      const daqui = banco.centro.id;
      for (const porta of [
        () => acidentes().lista(gerente, daqui, {}), () => acidentes().quem(gerente, daqui, {}), () => acidentes().ver(gerente, daqui, caso.id), () => acidentes().abrir(gerente, daqui, corpo(gente.teo)),
        () => acidentes().ficha(gerente, daqui, caso.id, { viu: 'Ana', versao: caso.versao }), () => acidentes().desfazer(gerente, daqui, caso.id, {}),
      ])
        expect(await recusou(porta())).toEqual([
          403, 'ACIDENTES_FECHADOS', 'O presidente deixou os acidentes só com ele. Se alguém se machucou, fale com ele agora: o prazo para comunicar é o dia útil seguinte.',
        ]);
      expect((await acidentes().lista(presidente, null, {})).total).toBe(2);
      expect((await pedem(gerente, daqui)).filter((x) => x.fazer === 'acidente')).toEqual([]);
      expect((await pedem(presidente, null)).filter((x) => x.fazer === 'acidente').length).toBe(2);
    });

    it('na Equipe, o acidente vem antes de tudo, só para quem o vê, e sai quando o número chega ou quando foi engano', async () => {
      const { presidente, gerente, gerenteDoNorte, gente, caso, doNorte } = await nasDuas();
      const v = await vizinho();
      const dela = await pedem(presidente, null);
      expect(dela.slice(0, 2).map((x) => [x.titulo, x.texto, x.fazer, x.caso]).sort()).toEqual(
        [['Bia', caso.id], ['Diego', doNorte.id]].map(([nome, id]) => [`${nome} se machucou ontem`, 'Comunicar até terça, 23/02, que é hoje', 'acidente', id]),
      );
      expect(dela[2]).toMatchObject({ fazer: 'ver', pessoas: [gente.caique] });
      const doAcidente = async (u: AuthUser, unidade: string | null) => (await pedem(u, unidade)).filter((x) => x.fazer === 'acidente').map((x) => x.caso);
      expect(await doAcidente(gerente, banco.centro.id)).toEqual([caso.id]);
      expect(await doAcidente(gerenteDoNorte, banco.norte.id)).toEqual([doNorte.id]);
      expect(await doAcidente(v.u, null)).toEqual([]);
      // O prazo mais perto primeiro, também quando ele já passou.
      const deAntes = (await acidentes().abrir(presidente, null, corpo(gente.ana, { dia: '2027-02-19' }))).caso!;
      expect((await doAcidente(presidente, null))[0]).toBe(deAntes.id);
      await acidentes().desfazer(presidente, null, deAntes.id, {});
      await q(`update sst_acidente set numero = '2027.0223.0091', comunicado_em = '2027-02-23', numero_em = clock_timestamp() where id = $1`, [doNorte.id]);
      expect(await doAcidente(presidente, null)).toEqual([caso.id]);
    });

    it('quem pode ter se machucado: os da loja primeiro, sem quem presta serviço; o gerente, os da loja dele e quem ela escalou', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      await banco.saiu(gente.ana, '2027-02-20');
      const daCentro = EQUIPE_DO_DESENHO.filter((x) => x.loja === 'centro').length;
      const tudo = await acidentes().quem(presidente, null, {});
      expect(tudo).toMatchObject({ loja: { nome: 'Loja Centro' }, hoje: '2027-02-23', de: '2026-02-23' });
      expect(tudo.pessoas.length).toBe(EQUIPE_DO_DESENHO.length);
      expect(tudo.pessoas.slice(0, daCentro).every((p) => p.sub.includes('Loja Centro'))).toBe(true);
      expect(tudo.pessoas.find((p) => p.id === gente.ana)!.sub).toMatch(/ · Loja Centro · saiu em 20\/02\/2027$/);
      expect(tudo.pessoas.map((p) => p.nome)).not.toContain('Gil Gerente');

      const doGerente = await acidentes().quem(gerente, banco.centro.id, {});
      expect(doGerente.lojas).toEqual([]);
      expect(doGerente.pessoas.map((p) => p.id)).not.toContain(gente.diego);
      expect((await recusou(acidentes().abrir(gerente, banco.centro.id, corpo(gente.diego))))[1]).toBe('PESSOA_FORA_DA_LOJA');
      await banco.escala(gente.diego, banco.norte, [2]);
      await banco.alocada(gente.diego, banco.centro, '2027-02-22');
      expect((await acidentes().quem(gerente, banco.centro.id, {})).pessoas.map((p) => p.id)).toContain(gente.diego);
      // O caso é da loja onde foi: a do cadastro dele não o vê.
      expect(await acidentes().abrir(gerente, banco.centro.id, corpo(gente.diego))).toMatchObject({ repetido: false, caso: { nome: 'Diego', loja: { id: banco.centro.id } } });
    });

    it('"Abri errado" tira da lista, e só a presidente continua vendo', async () => {
      const { presidente, gerente, caso, gente } = await aberto();
      expect(await acidentes().desfazer(gerente, banco.centro.id, caso.id, {})).toEqual({ feito: 'O caso saiu da lista.', repetido: false, pendente: false, caso: null });
      expect(await acidentes().desfazer(gerente, banco.centro.id, caso.id, {})).toEqual({ feito: 'Já estava fora da lista.', repetido: true, pendente: false, caso: null });
      expect((await recusou(acidentes().ver(gerente, banco.centro.id, caso.id)))[1]).toBe('CASO_NAO_ENCONTRADO');
      expect((await acidentes().lista(gerente, banco.centro.id, {})).total).toBe(0);
      expect(await acidentes().lista(presidente, null, {})).toMatchObject({ contagem: { todos: 0, desfeito: 1 }, linhas: [] });
      const [l] = (await acidentes().lista(presidente, null, { situacao: 'desfeito' })).linhas;
      expect(l).toMatchObject({ nome: 'Bia', selo: { texto: 'Aberto por engano' } });
      expect(await acidentes().ver(presidente, null, caso.id)).toMatchObject({ podeGravar: false, fazer: [], faixa: { titulo: 'Este caso foi aberto por engano' } });
      expect((await recusou(acidentes().ficha(presidente, null, caso.id, { viu: 'Ana', versao: caso.versao })))[1]).toBe('CASO_DESFEITO');
      // A pessoa certa, no mesmo dia, abre de novo.
      expect(await acidentes().abrir(gerente, banco.centro.id, corpo(gente.bia))).toMatchObject({ repetido: false });
    });
  });

  describe('a ficha', () => {
    /** As batidas do desenho: 4h38 até as 21:40, com uma hora de intervalo. */
    const bateu = async (pessoa: string, loja: LojaDoTeste = banco.centro) => {
      for (const [tipo, hora] of [['entrada', '16:02'], ['intervalo_inicio', '18:30'], ['intervalo_fim', '19:30']] as const) await banco.bateu(pessoa, loja, tipo, `2027-02-22T${hora}`);
    };

    it('com as respostas do desenho fica pronta para o contador, e as horas saem do ponto', async () => {
      const { gerente, caso, gente } = await aberto();
      expect(naFichaDe(caso)).toMatchObject({ Quem: ['Bia', 'Auxiliar de cozinha'], Quando: ['Segunda, 22/02'], 'O que falta': ['A hora, onde foi, o que a pessoa fazia e quem viu'] });
      await bateu(gente.bia);
      const r = await acidentes().ficha(gerente, banco.centro.id, caso.id, { ...RESPOSTAS_DO_DESENHO, versao: caso.versao });
      expect(r).toMatchObject({ feito: 'Guardado. Falta mandar ao contador, com o seu PIN.', repetido: false, caso: { momento: 'comunicar' } });
      expect(naFichaDe(r.caso!)).toEqual({
        Quem: ['Bia', 'Auxiliar de cozinha'], Quando: ['Segunda, 22/02, às 21:40'], 'Já tinha trabalhado': ['4h38', 'Pelo ponto: entrou às 16:02, com 1 hora de intervalo'], Onde: ['Cozinha, na fritadeira nova'],
        'O que fazia': ['Tirava o cesto do óleo'], 'Parte do corpo': ['Mão direita'], 'Quem viu': ['Téo'], 'Foi atendida': ['Sim, na UPA, às 22:25'], 'Luva térmica': ['Entregue em 04/11/2026', 'Falta saber se estava usando'],
      });
      expect((await banco.trilhaDoAcidente('_ficha'))[0].detalhe).toEqual({
        campos: ['a hora', 'onde foi', 'o que a pessoa fazia', 'quem viu', 'a parte do corpo', 'se foi atendida', 'onde foi atendida', 'a hora do atendimento'],
      });
      // O que já estava não é gravado de novo, nem com a tela velha.
      expect(await acidentes().ficha(gerente, banco.centro.id, caso.id, { ...RESPOSTAS_DO_DESENHO, versao: caso.versao })).toMatchObject({ repetido: true });
    });

    it('sem batida nenhuma, a ficha diz que não sabe, e nunca zero', async () => {
      const { presidente, caso } = await aberto();
      const r = await acidentes().ficha(presidente, null, caso.id, { ...RESPOSTAS_DO_DESENHO, versao: caso.versao });
      expect(naFichaDe(r.caso!)['Já tinha trabalhado']).toEqual(['Não sei', expect.stringMatching(/ponto/)]);
      expect(r.caso!.dialogos.mandar!.texto).toContain('Já tinha trabalhado: não sei');
    });

    it('o que não veio fica, o que veio nulo se apaga, e a tela velha recebe o caso de agora', async () => {
      const { presidente, gerente, caso } = await aberto();
      const um = (await acidentes().ficha(presidente, null, caso.id, { ...RESPOSTAS_DO_DESENHO, equipamento: 'nao_sei', versao: caso.versao })).caso!;
      const dois = (await acidentes().ficha(gerente, banco.centro.id, caso.id, { viu: null, versao: um.versao })).caso!;
      expect(dois.respostas).toEqual({ ...um.respostas, viu: null });
      const velha = await acidentes().ficha(presidente, null, caso.id, { onde: 'No salão', versao: um.versao }).catch((e) => e.getResponse());
      expect(velha).toMatchObject({ code: 'CASO_MUDOU', message: 'Este caso mudou depois que você abriu. Nada foi gravado: confira de novo.', details: { caso: { id: caso.id, versao: dois.versao, respostas: { viu: null, onde: 'Cozinha, na fritadeira nova' } } } });
      // "Não foi atendida" leva junto onde e a que horas.
      const tres = (await acidentes().ficha(presidente, null, caso.id, { atendida: false, versao: dois.versao })).caso!;
      expect(tres.respostas).toMatchObject({ atendida: false, atendidaOnde: null, atendidaHora: null, equipamento: 'nao_sei' });
      expect((await recusou(acidentes().ficha(presidente, null, caso.id, { atendidaOnde: 'no posto', versao: tres.versao })))[1]).toBe('ATENDIDA');
    });

    it('o que o médico disse e de quem foi a culpa não entram, em nenhum campo escrito', async () => {
      const { presidente, caso } = await aberto();
      const trilhas = await banco.trilhaDoAcidente('_ficha');
      const recusa = async (muda: Record<string, unknown>) => acidentes().ficha(presidente, null, caso.id, { ...muda, versao: caso.versao }).then(() => null, (e) => [e.getStatus(), e.getResponse().code, e.getResponse().details]);
      for (const [campo, texto, palavra] of [
        ['fazia', 'Teve fratura no dedo', 'fratura'], ['onde', 'Cozinha, CID S61', 'CID S61'], ['viu', 'O médico que deu o atestado', 'atestado'], ['atendidaOnde', 'na UPA, tomou antibiótico', 'antibiótico'],
        ['fazia', 'Foi culpa do Téo', 'culpa'],
      ])
        expect(await recusa({ [campo]: texto })).toEqual([400, 'NAO_CABE_NA_FICHA', { palavras: { [campo]: [palavra] } }]);
      // Todos os campos de uma vez. A palavra vai nos detalhes: na frase, que um registro de erros guardaria, não.
      const varios = await acidentes().ficha(presidente, null, caso.id, { fazia: 'Tomou o antibiótico', viu: 'Téo, que foi o culpado', versao: caso.versao }).catch((e) => e.getResponse());
      expect(varios).toMatchObject({ details: { palavras: { fazia: ['antibiótico'], viu: ['culpado'] } } });
      expect(varios.message).toMatch(/^Aqui não entra o que o médico disse.* Escreva o que falhou, sem dizer de quem foi a culpa\.$/);
      expect(varios.message).not.toMatch(/antibi|culpado/);
      expect(await recusa({ diagnostico: 'x' })).toEqual([400, expect.any(String), undefined]);
      // A recusa não deixa rastro, e a faca cega e o hospital com nome de doença cabem.
      expect(await banco.trilhaDoAcidente('_ficha')).toEqual(trilhas);
      expect(await recusa({ fazia: 'Cortava o pão com a faca cega, sem gravidade', atendidaOnde: 'Hospital do Câncer', atendida: true })).toBeNull();
    });

    it('mudar o dia refaz o prazo, e a hora que ainda não chegou é recusada', async () => {
      const { presidente, caso } = await aberto();
      const muda = (d: Record<string, unknown>, versao = caso.versao) => acidentes().ficha(presidente, null, caso.id, { ...d, versao });
      for (const [d, code] of [[{ dia: '2027-02-24' }, 'DIA_FORA'], [{ dia: '2026-02-01' }, 'DIA_FORA'], [{ dia: '2027-02-23', hora: '12:06' }, 'HORA_FORA']] as const) expect((await recusou(muda(d)))[1]).toBe(code);
      const r = await muda({ dia: '2027-02-23', hora: '12:04' });
      expect(r.caso!.faixa.texto).toContain('quarta, 24/02');
      expect((await casos())[0]).toMatchObject({ dia: '2027-02-23', hora: '12:04' });
    });

    it('dois ao mesmo tempo: um grava, e o outro confere de novo', async () => {
      const { presidente, gerente, caso } = await aberto();
      const r = await banco.juntas(
        () => acidentes().ficha(presidente, null, caso.id, { viu: 'Téo', versao: caso.versao }), () => acidentes().ficha(gerente, banco.centro.id, caso.id, { viu: 'Ana', versao: caso.versao }),
      );
      expect(codigos(r)).toEqual(['CASO_MUDOU', 'feito']);
    });

    it('a foto do lugar: até cinco, sem repetir, e apagar é apagar', async () => {
      const { presidente, gerente, caso, gente } = await aberto();
      expect((await recusou(acidentes().foto(gerente, banco.centro.id, caso.id, {}, undefined)))[1]).toBe('ARQUIVO_INVALIDO');
      expect((await recusou(acidentes().foto(gerente, banco.centro.id, caso.id, {}, { buffer: Buffer.from('%PDF-1.4 x') })))[1]).toBe('ARQUIVO_INVALIDO');
      const um = await acidentes().foto(gerente, banco.centro.id, caso.id, {}, fotoDe('o lugar'));
      expect(um).toMatchObject({ feito: 'Foto guardada na ficha.', repetido: false });
      expect(await acidentes().foto(gerente, banco.centro.id, caso.id, {}, fotoDe('o lugar'))).toMatchObject({ repetido: true });
      const [f] = um.caso!.ficha.fotos;
      expect(await acidentes().verFoto(presidente, null, caso.id, f.id)).toMatchObject({ mime: 'image/png', bytes: fotoDe('o lugar').buffer });
      // Só pelo caso dela.
      const outro = (await acidentes().abrir(presidente, null, corpo(gente.teo))).caso!;
      expect((await recusou(acidentes().verFoto(presidente, null, outro.id, f.id)))[1]).toBe('FOTO_NAO_ENCONTRADA');
      expect(await acidentes().tirarFoto(presidente, null, outro.id, f.id, {})).toMatchObject({ repetido: true });
      for (let i = 0; i < 4; i++) await acidentes().foto(presidente, null, caso.id, {}, fotoDe(`outra ${i}`));
      expect(await recusou(acidentes().foto(presidente, null, caso.id, {}, fotoDe('mais uma')))).toEqual([409, 'FOTOS_DEMAIS', 'Cabem 5 fotos. Tire uma para mandar outra.']);
      expect((await acidentes().tirarFoto(gerente, banco.centro.id, caso.id, f.id, {})).caso!.ficha.fotos.length).toBe(4);
      expect((await q('select count(*)::int as n from sst_foto where tenant_id = $1', [T]))[0].n).toBe(4);
    });

    it('os dias parados são os do ponto: a ficha aponta, e nunca guarda outra data', async () => {
      const { presidente, caso, gente } = await aberto();
      const parados = (c: CasoNaTela) => c.prazos.linhas.find((l) => l.titulo === 'A loja paga os dias parados')!;
      expect([parados(caso).selo?.texto, parados(caso).botoes[0].rotulo]).toEqual(['Não sei ainda', 'Anotar no ponto']);
      const dela = await banco.fora(T, gente.bia, '2027-02-23', 5);
      const dele = await banco.fora(T, gente.teo, '2027-02-23', 3);
      const antes = await banco.fora(T, gente.bia, '2027-02-10', 2);
      const agora = await acidentes().ver(presidente, null, caso.id);
      expect(parados(agora).botoes[0].rotulo).toBe('Dizer quais');
      expect(agora.dialogos.afastamento).toEqual([{ id: dela, texto: '5 dias, desde terça, 23/02' }]);
      for (const outro of [dele, antes, randomUUID()]) expect((await recusou(acidentes().afastamento(presidente, null, caso.id, { afastamento: outro, versao: agora.versao })))[1]).toBe('AFASTAMENTO_FORA');
      const r = await acidentes().afastamento(presidente, null, caso.id, { afastamento: dela, versao: agora.versao });
      expect(r.feito).toBe('Anotado: 5 dias, pelo que está no ponto.');
      expect(parados(r.caso!).selo?.texto).toBe('São 5 dias');
      expect(naFichaDe(r.caso!)['Ficou fora']).toEqual(['5 dias, desde terça, 23/02', 'Pelo que está no ponto']);
      expect((await banco.trilhaDoAcidente('_dias'))[0].detalhe).toEqual({ ligado: true });
      // Corrigido no ponto, a ficha acompanha; apagado lá, ela volta a não saber.
      await q('update ponto_afastamento set dias = 16 where id = $1', [dela]);
      expect(naFichaDe(await acidentes().ver(presidente, null, caso.id))['Ficou fora'][0]).toMatch(/^16 dias/);
      await q('delete from ponto_afastamento where id = $1', [dela]);
      expect(parados(await acidentes().ver(presidente, null, caso.id)).selo?.texto).toBe('Não sei ainda');
    });

    it('o acidente que muda para depois do afastamento solta os dias, que continuam no ponto', async () => {
      const { presidente, caso, gente } = await aberto({ dia: '2027-02-19' });
      const dela = await banco.fora(T, gente.bia, '2027-02-20', 2);
      const com = (await acidentes().afastamento(presidente, null, caso.id, { afastamento: dela, versao: caso.versao })).caso!;
      expect(com.respostas.afastamento).toBe(dela);
      expect((await acidentes().ficha(presidente, null, caso.id, { dia: '2027-02-22', versao: com.versao })).caso!.respostas.afastamento).toBeNull();
      expect((await q('select count(*)::int as n from ponto_afastamento where id = $1', [dela]))[0].n).toBe(1);
    });
  });

  describe('por que aconteceu', () => {
    const acoesDaLoja = () => q(`select o_que, quem, to_char(ate, 'YYYY-MM-DD') as ate, acidente_id::text as caso from sst_acao where tenant_id = $1 and acidente_id is not null order by ordem`, [T]);

    it('o que falhou fica por escrito, e o que muda vira ação da loja, com dono e data', async () => {
      const { presidente, gerente, caso, gente } = await aberto();
      const c = {
        oQueFalhou: 'O cesto da fritadeira nova prende na borda.\nNinguém tinha treinado nela.', versao: caso.versao, pedido: randomUUID(),
        acoes: [{ oQue: 'Trocar o cesto', quem: gente.marina, ate: '2027-03-05' }, { oQue: 'Treinar a cozinha na fritadeira nova', quem: gente.marina, ate: '2027-03-01' }],
      };
      const r = await depois().causa(gerente, banco.centro.id, caso.id, c);
      expect(r).toMatchObject({ feito: 'Guardado. 2 ações novas para Marina.', repetido: false });
      expect(r.caso!.acoes.linhas.map((l) => l.titulo)).toEqual(['Trocar o cesto', 'Treinar a cozinha na fritadeira nova']);
      expect(naFichaDe(r.caso!)['O que falhou']).toEqual([c.oQueFalhou]);
      expect(await acoesDaLoja()).toEqual([
        { o_que: 'Trocar o cesto', quem: 'Marina', ate: '2027-03-05', caso: caso.id }, { o_que: 'Treinar a cozinha na fritadeira nova', quem: 'Marina', ate: '2027-03-01', caso: caso.id },
      ]);
      // Elas são as da parte Loja, e o programa de riscos sabe que houve um acidente.
      const l = await new SaudeLojaService(banco.db).ver(presidente, null, { loja: banco.centro.id });
      expect(JSON.stringify(l)).toContain('Trocar o cesto');
      expect(JSON.stringify(l)).toContain('houve um acidente');
      expect(JSON.stringify(l)).not.toMatch(/Bia se machucou|acidente d[ae] Bia/);
      expect((await banco.trilhaDoAcidente('_causa'))[0].detalhe).toEqual({ acoes: 2 });
      expect(await depois().causa(gerente, banco.centro.id, caso.id, c)).toMatchObject({ feito: 'Já estava guardado.', repetido: true });
      expect((await recusou(depois().causa(gerente, banco.centro.id, caso.id, { ...c, oQueFalhou: 'Outra coisa' })))[1]).toBe('PEDIDO_USADO');
      // Corrigir o texto não repete as ações.
      const outra = await depois().causa(presidente, null, caso.id, { oQueFalhou: 'O cesto prende na borda', acoes: [], versao: r.caso!.versao, pedido: randomUUID() });
      expect(outra.feito).toBe('Guardado.');
      expect((await acoesDaLoja()).length).toBe(2);
    });

    it('ou tudo, ou nada: quem não é da loja, o dia que não cabe e a palavra que não entra', async () => {
      const { presidente, caso, gente } = await aberto();
      const com = (muda: Record<string, unknown>) => ({ oQueFalhou: 'O cesto prende na borda', versao: caso.versao, pedido: randomUUID(), acoes: [{ oQue: 'Trocar o cesto', quem: gente.marina, ate: '2027-03-05' }], ...muda });
      const acao = (muda: Record<string, unknown>) => ({ acoes: [{ oQue: 'Trocar o cesto', quem: gente.marina, ate: '2027-03-05' }, { oQue: 'Limpar a borda', quem: gente.marina, ate: '2027-03-05', ...muda }] });
      expect((await recusou(depois().causa(presidente, null, caso.id, com(acao({ quem: gente.diego })))))[1]).toBe('PESSOA_FORA_DA_LOJA');
      expect((await recusou(depois().causa(presidente, null, caso.id, com(acao({ ate: '2027-02-22' })))))[1]).toBe('DIA_FORA');
      const campo = await depois().causa(presidente, null, caso.id, com(acao({ oQue: 'Tratar a fratura' }))).catch((e) => e.getResponse());
      expect(campo).toMatchObject({ code: 'NAO_CABE_NA_FICHA', details: { palavras: { 'acoes.1.oQue': ['fratura'] } } });
      expect((await recusou(depois().causa(presidente, null, caso.id, com({ oQueFalhou: 'A culpa foi dela' }))))[2]).toBe('Escreva o que falhou, sem dizer de quem foi a culpa.');
      await expect(depois(banco.semTrilha).causa(presidente, null, caso.id, com({}))).rejects.toThrow('falha de propósito');
      expect(await acoesDaLoja()).toEqual([]);
      expect((await acidentes().ver(presidente, null, caso.id)).respostas.oQueFalhou).toBeNull();
    });
  });
}
