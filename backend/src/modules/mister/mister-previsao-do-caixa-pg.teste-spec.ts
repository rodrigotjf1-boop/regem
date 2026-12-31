import { randomUUID } from 'node:crypto';
import type { EmpresaDaAgendaDeTeste } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import type { CaixaDeTeste } from '../caixa-90-dias/caixa-pg.teste-spec';
import { AGORA } from '../caixa-90-dias/caixa-pg.teste-spec';
import { CaixaPeloMisterService } from '../caixa-90-dias/caixa-pelo-mister.service';
import { TEXTOS_DA_RETIRADA as T } from './mister-acoes-retirada';
import { type AreaDaProva, type Dita, MisterDaSaude, type Passo, titulos } from './mister-da-saude.teste-spec';
import { FERRAMENTA_DA_PREVISAO } from './mister-previsao-do-caixa-ferramentas';
import { MisterPrevisaoDoCaixaService } from './mister-previsao-do-caixa.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CAIXA DOS PRÓXIMOS DIAS NA CONVERSA COM O MISTER (CX5), com o banco de verdade e na empresa do desenho, da mensagem que chega à que sai: a entrada, o
// agente, as propostas e a conta da tela são os de verdade; de mentira, o WhatsApp e a IA. Roda dentro de `mister-avisos-caixa-pg.spec.ts`, no banco já
// montado de lá. O que não pode falhar: só o presidente lê, os números são os da tela, e a única coisa que se grava é o que a pessoa tocou.

/**
 * As tabelas da conversa que a prova dos avisos ainda não pôs. Fora, a 434: é a análise do console, que a conversa não lê, e a conferência dela conta as
 * restrições pelo nome no banco inteiro, que no GitHub já as tem no schema de outra prova.
 */
const DA_CONVERSA = [
  '420_mister_relatorios', '432_mister_melhoria_decisao', '435_mister_instrucao_troca', '436_mister_numero_provedor', '437_mister_numero_qr', '439_mister_documento', '441_mister_nota', '443_mister_link_publico', '444_mister_recado', '449_mister_memoria',
  '462_mister_resumo_em_arquivo', '468_mister_desligamento', '475_mister_lista_compra', '490_mister_analises', '491_mister_padrao_descarte', '492_mister_dado_informado', '493_mister_voz_com_emocao',
  '495_mister_lista_lida', '496_mister_boletim_do_ramo', '498_mister_linha_amanha', '501_mister_ligar_pela_ia', '502_mister_ia_forte_nas_tarefas', '503_mister_modelos_de_compra',
  '506_mister_respostas_escritas', '508_mister_aprendizado', '509_mister_imagem_na_conversa', '516_mister_senha_do_codigo', '518_mister_documento_codigo_unico', '558_mister_marketing_ajustes', '574_mister_cache_e_citacao', '657_mister_perfil',
];
const semNbsp = (s: string): string => s.replace(/\u00a0/g, ' ');
const textos = (l: readonly Dita[]): string[] => l.map((d) => semNbsp(d.texto));
const diz = (frase: string): Passo => ({ diz: frase });
const le = (assuntoDoCaixa: string, com: Record<string, unknown> = {}): Passo => ({ usa: FERRAMENTA_DA_PREVISAO, com: { assuntoDoCaixa, ...com } });
const propoe = (daRetirada: Record<string, string>): Passo => ({
  usa: 'propor_acao', com: { acao: 'anotar_retirada', loja: '', daRetirada: { valorDaRetirada: '', diaDaRetirada: '', oQueFoiARetirada: '', deQuemERetirada: '', ...daRetirada } },
});

class MisterDoCaixa extends MisterDaSaude {
  constructor(private readonly caixa: CaixaDeTeste, readonly e: EmpresaDaAgendaDeTeste) {
    super({ db: caixa.db, auditoria: caixa.auditoria, T: e.t, q: caixa.q } as any);
  }
  protected override daArea(): AreaDaProva {
    return { prontos: [[CaixaPeloMisterService, this.caixa.naConversa]], doMister: [MisterPrevisaoDoCaixaService], situacoes: async () => [] };
  }
  async limpar(): Promise<void> {
    for (const t of ['mister_proposta', 'mister_pergunta', 'mister_enviada', 'mister_vinculo']) await this.caixa.q(`delete from ${t} where tenant_id = $1`, [this.e.t]);
    this.denovo();
  }
}

export function provaDoCaixaNaConversa(caixa: CaixaDeTeste): void {
  describe('o caixa dos próximos dias na conversa com o Mister', () => {
    const { q, porta } = caixa;
    let e: EmpresaDaAgendaDeTeste;
    let mister: MisterDoCaixa;
    const antes: Record<string, string | undefined> = { JWT_SECRET: process.env.JWT_SECRET, MISTER_PERGUNTAS_DESLIGADAS: process.env.MISTER_PERGUNTAS_DESLIGADAS };
    beforeAll(async () => {
      delete process.env.MISTER_PERGUNTAS_DESLIGADAS;
      process.env.JWT_SECRET = 'segredo-de-teste-do-caixa';
      for (const nome of DA_CONVERSA) await caixa.outraVez(`${nome}.sql`);
      jest.setSystemTime(new Date(AGORA));
      caixa.agenda.base.relogio = new Date(AGORA);
      e = await caixa.doDesenho();
      // O caixa é da empresa inteira: na conversa, só o presidente que não está preso a uma loja o vê.
      await q(`update colaborador set unidade_id = null where id = $1 and tenant_id = $2`, [e.paulo.colaboradorId, e.t]);
      for (const [dia, centavos] of [['2027-01-18', -350_000], ['2027-01-22', -600_000]] as const)
        await q(
          `insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash, fonte, situacao, tipo)
           select tenant_id, unidade_id, conta_id, importacao_id, $2, $3::date, $4::bigint, 'PIX ENVIADO', 'h', 'banco', 'so_no_banco', 'retirada_dono' from banco_lancamento where tenant_id = $1 limit 1`,
          [e.t, randomUUID(), dia, centavos],
        );
      mister = new MisterDoCaixa(caixa, e);
      await mister.montar();
    }, 240_000);
    afterAll(async () => {
      await mister?.desmontar();
      for (const [k, v] of Object.entries(antes))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    beforeEach(async () => {
      jest.setSystemTime(new Date(AGORA));
      caixa.agenda.base.relogio = new Date(AGORA);
      await mister.limpar();
      await mister.ligar(e.paulo, 'o presidente');
      await mister.ligar(e.gerson, 'o gerente');
    });

    const oQueLeu = (): string => semNbsp(JSON.stringify(mister.oQueAIaLeu()));
    const anotadas = (): Promise<any[]> => q(`select r.o_que_e, r.versao, l.valor_centavos::int as centavos from caixa_dias_retirada r join banco_lancamento l on l.id = r.lancamento_id and l.tenant_id = r.tenant_id where r.tenant_id = $1 order by l.data`, [e.t]);
    const propostas = (): Promise<any[]> => q(`select situacao, parametros from mister_proposta where tenant_id = $1 order by criada_em`, [e.t]);

    it('"vai faltar dinheiro no Carnaval?": os números da tela, ao presidente; o gerente não recebe nenhum', async () => {
      const naTela: any = await porta.ler(e.paulo, {});
      await mister.escreve(e.paulo, 'vai faltar dinheiro no Carnaval?', le('caixa'), diz('Vai, na terça.'));
      const leu = oQueLeu();
      for (const t of ['09/02', 'R$ 5.181,00', 'É a terça de Carnaval', 'Carne', 'Não custa nada']) expect(leu).toContain(t);
      expect(leu).toContain(semNbsp(naTela.conta.opcoes[0].nome));

      for (const assunto of ['caixa', 'limite', 'retiradas']) {
        await mister.escreve(e.gerson, 'como está o caixa?', le(assunto), diz('Isso é com o presidente.'));
        expect([mister.oQueAIaLeu().erro, /R\$/.test(oQueLeu())]).toEqual([T.soPresidente, false]);
      }
      expect(await propostas()).toEqual([]);
    });

    it('"pego o empréstimo?": a conta sai com os números ditos, o que falta é pergunta, e nada fica guardado', async () => {
      const PROPOSTA = { valorDoEmprestimo: '20000', vezesDoEmprestimo: '12', juroAoMes: '2,30', seguroDoEmprestimo: '480', tarifaDoEmprestimo: '0', impostoDoEmprestimo: '0' };
      await mister.escreve(e.paulo, 'me ofereceram 20 mil em 12 vezes de 2,30 com seguro de 480, pego?', le('emprestimo', PROPOSTA), diz('Quem decide é você.'));
      expect(mister.oQueAIaLeu().pagaNoTotal && semNbsp(mister.oQueAIaLeu().pagaNoTotal)).toBe('R$ 23.594,52');
      expect(mister.oQueAIaLeu().quemDecide).toContain('quem decide é a pessoa');
      await mister.escreve(e.paulo, 'me ofereceram 20 mil em 12 vezes, pego?', le('emprestimo', { ...PROPOSTA, juroAoMes: '' }), diz('Qual é o juro por mês?'));
      expect(mister.oQueAIaLeu().erro).toContain('falta o juro por mês');
      expect(await q(`select 1 from caixa_dias_proposta where tenant_id = $1`, [e.t])).toEqual([]);
    });

    it('a retirada: a pessoa diz o que foi, confere e toca; antes do toque nada fica, e o segundo toque não anota de novo', async () => {
      await mister.escreve(e.paulo, 'o que eu tirei este mês?', le('retiradas'), diz('Duas retiradas. O que foi cada uma?'));
      expect(oQueLeu()).toMatch(/6\.000,00[^]*3\.500,00/);
      const foiAdiantamento = 'a de 6 mil foi um adiantamento para mim, eu devolvo em fevereiro';
      const [, pergunta] = await mister.escreve(e.paulo, foiAdiantamento, propoe({ valorDaRetirada: '6000', oQueFoiARetirada: 'adiantamento', deQuemERetirada: 'eu' }), diz('Confira a anotação logo abaixo.'));
      expect(titulos(pergunta)).toEqual(['Anotar', 'Corrigir']);
      expect(semNbsp(pergunta.texto)).toMatch(/R\$ 6\.000,00, na sexta, 22\/01[^]*De quem: você\n[^]*O que foi: Adiantamento[^]*Anoto assim\? A pergunta vale por 1 hora\.$/);
      expect(await anotadas()).toEqual([]);

      const [anotando, feito] = textos(await mister.toca(e.paulo, pergunta, 'Anotar'));
      expect([anotando, feito]).toEqual([T.comecou, expect.stringMatching(/^✅ Feito às \d\d:\d\d\. /)]);
      expect(await anotadas()).toEqual([{ o_que_e: 'adiantamento', versao: 1, centavos: -600_000 }]);
      expect(textos(await mister.toca(e.paulo, pergunta, 'Anotar'))).toEqual(['Essa pergunta já foi respondida.']);
      expect(await anotadas()).toHaveLength(1);
      // Na trilha fica só onde ver: o valor e o nome são da tela do presidente.
      expect(semNbsp(JSON.stringify(await q(`select acao, detalhe from audit_log where tenant_id = $1 and acao like 'mister_%'`, [e.t])))).not.toMatch(/6\.000|600000|3\.500/);
    });

    it('"Corrigir" não anota; o que mudou na tela depois da pergunta recusa com o motivo, e o de antes fica', async () => {
      const daDeTresEMeio = () => mister.escreve(e.paulo, 'a de 3.500 foi meu salário de sócio', propoe({ valorDaRetirada: '3500', oQueFoiARetirada: 'pro_labore', deQuemERetirada: 'eu' }), diz('Confira a anotação logo abaixo.'));
      const [, pergunta] = await daDeTresEMeio();
      expect(textos(await mister.toca(e.paulo, pergunta, 'Corrigir'))).toEqual([T.recusada]);
      expect((await anotadas()).filter((a) => a.centavos === -350_000)).toEqual([]);

      const [, outra] = await daDeTresEMeio();
      const { socios }: any = await porta.apoio(e.paulo);
      const r = socios.retiradas.find((x: any) => x.centavos === 350_000);
      await porta.dizerRetirada(e.paulo, r.id, { oQueE: 'lucro', versao: r.versao, quemId: e.paulo.colaboradorId });
      const [, naoDeu] = textos(await mister.toca(e.paulo, outra, 'Anotar'));
      expect(naoDeu).toMatch(/^Não deu: outra pessoa já disse o que é esta retirada\./);
      expect((await anotadas()).filter((a) => a.centavos === -350_000)).toEqual([expect.objectContaining({ o_que_e: 'lucro', versao: 1 })]);
    });

    it('o nome que a pessoa não disse não entra; o gerente não anota; com a área desligada, nada', async () => {
      const deOutro = { valorDaRetirada: '6000', oQueFoiARetirada: 'lucro', deQuemERetirada: 'Fulano de Tal' };
      await mister.escreve(e.paulo, 'a de 6 mil foi lucro', propoe(deOutro), diz('De quem é?'));
      expect(mister.oQueAIaLeu().erro).toBeTruthy();
      await mister.escreve(e.gerson, 'a de 6 mil foi lucro do Fulano de Tal', propoe(deOutro), diz('Isso é com o presidente.'));
      expect([!!mister.oQueAIaLeu().erro, /R\$/.test(oQueLeu())]).toEqual([true, false]);
      expect(await propostas()).toEqual([]);

      delete process.env.CAIXA_90_DIAS;
      await mister.escreve(e.paulo, 'como está o caixa?', le('caixa'), diz('Ainda não.'));
      expect(mister.oQueAIaLeu().erro).toBe(T.indisponivel);
    });
  });
}
