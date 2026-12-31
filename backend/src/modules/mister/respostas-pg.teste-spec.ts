import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import { EstoqueService } from '../estoque/estoque.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { MisterParaVoceController } from './mister-para-voce.controller';
import { MisterController } from './mister.controller';
import { RETRATO_MAX } from './perfil/perfil.noite';
import { ORDEM_MAX } from './perfil/perfil.regras';
import { MisterPerfilController } from './perfil/perfil.controller';
import { MisterPerfilService } from './perfil/perfil.service';
import { comTelefone, percebida } from './perfil/perfil-pg.teste-spec';
import type { Bancada, CasaDeTeste } from './quadro/bancada.teste-spec';
import { semearAEmpresa, semearALoja } from './quadro/semente-do-quadro.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS DO ROTEIRO DE TELA `mister-quadro-e-perfil.mjs`: o que as rotas devolvem num banco de verdade, com nomes inventados e legíveis. Com
// GRAVAR_RESPOSTAS=1 grava; sem isso, reprova se um campo mudou de um lado só (V47). As duas provas, a daqui e a da voz única
// (`central-pg.teste-spec.ts`), escrevem no mesmo arquivo: para gravar, rode as duas juntas com `-t "respostas do roteiro"`.

let gravador: ReturnType<typeof respostasDoRoteiro> | null = null;
/** O código do link da conversa nasce sorteado: no arquivo vai um só, que não abre nada. */
const semCodigo = (resposta: unknown): unknown => JSON.parse(JSON.stringify(resposta).replace(/\/m\/[\w-]{20,}/g, '/m/codigo-do-link'));
export const guardarResposta = (nome: string, resposta: unknown): void => (gravador ??= respostasDoRoteiro('mister-quadro-e-perfil-respostas.json'))(nome, semCodigo(resposta));

/** O corpo inteiro com que uma recusa ou uma falha sai pela porta, com a situação dela. */
export function pelaPorta(e: unknown): { status: number; corpo: any } {
  const saiu = { status: 0, corpo: null as any };
  const res = { headersSent: false, status: (s: number) => ((saiu.status = s), res), json: (c: any) => ((saiu.corpo = c), res), setHeader: () => undefined };
  const host: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ requestId: 'pedido-do-teste', url: '/x', method: 'POST' }), getResponse: () => res }) };
  new TelemetriaExceptionFilter().catch(e, host);
  return saiu;
}

/** Os nomes que a tela mostra, no lugar dos sorteados. Muda também o que a prova já tem na mão. */
export async function batizar(b: Bancada, casa: CasaDeTeste, lojas: readonly string[], presidente = 'Ana Souza'): Promise<CasaDeTeste> {
  await b.q(`update empresa set nome = 'Burger da Praça' where id = $1`, [casa.tenantId]);
  for (const [i, l] of casa.lojas.entries()) {
    l.nome = lojas[i];
    await b.q('update unidade set nome = $2 where id = $1', [l.id, l.nome]);
  }
  casa.presidente.nome = presidente;
  await b.q('update colaborador set nome = $2 where id = $1', [casa.presidente.colaboradorId, presidente]);
  return casa;
}
export const DUAS_LOJAS = ['Loja Centro', 'Loja Vila Nova'] as const;

const RETRATO = 'Prefere resolver dinheiro e compras de manhã, com uma mensagem só. Nos assuntos da equipe, quer saber na hora. Ainda não dá para dizer o que prefere em marketing.';
const COMPRIDA = 'Quando a entrega do fornecedor de hortifrutigranjeiros atrasar mais de duas horas, avisar numa mensagem só, com o telefone dele e o que falta para a noite, sem foto';

export function provaDasRespostas(bancada: () => Bancada): void {
  describe('respostas do roteiro: o quadro e o perfil', () => {
    let b: Bancada;
    const hoje = hojeISO();
    const daPagina = (user: AuthUser, metodo: string, o: Record<string, any> = {}) => pelaRota(b.peca(MisterParaVoceController), metodo, { user, ...o });
    const doMister = (user: AuthUser, metodo: string, body?: unknown) => pelaRota(b.peca(MisterController), metodo, { user, body });
    const doPerfil = (user: AuthUser, metodo: string, body?: unknown, id?: string) => pelaRota(b.peca(MisterPerfilController), metodo, { user, body, params: id ? { id } : {} });
    const recusa = async (fazer: () => Promise<unknown>) => {
      const e = await fazer().then(() => null, (x) => x);
      if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
      return pelaPorta(e);
    };
    const nomear = (tabela: string, coluna: string, casa: CasaDeTeste, nomes: string[]) =>
      b.q(
        `update ${tabela} t set ${coluna} = n.nome
           from (select x.id, ($2::text[])[1 + ((row_number() over (order by x.id) - 1) % $3)::int] || case when row_number() over (order by x.id) > $3 then ' ' || row_number() over (order by x.id) else '' end as nome
                   from ${tabela} x where x.tenant_id = $1) n
          where n.id = t.id`,
        [casa.tenantId, nomes, nomes.length],
      );

    beforeAll(() => {
      b = bancada();
    });

    it('o quadro das áreas', async () => {
      const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS);
      await semearAEmpresa(b, casa, hoje);
      await semearALoja(b, casa, casa.lojas[0].id, 1, hoje);
      await semearALoja(b, casa, casa.lojas[1].id, 2, hoje);
      await nomear('item_estoque', 'nome', casa, ['Queijo prato', 'Pão brioche', 'Batata congelada', 'Tomate', 'Bacon em cubos']);
      await nomear('compra_lista', 'nome', casa, ['Hortifruti da semana', 'Bebidas', 'Embalagens', 'Carnes', 'Descartáveis']);
      await nomear('titulo_financeiro', 'descricao', casa, ['Aluguel', 'Conta de luz', 'Gás', 'Internet', 'Contador', 'Dedetização', 'Seguro']);
      await nomear('vencimento_papel', 'nome', casa, ['Alvará de funcionamento', 'Laudo dos bombeiros', 'Licença sanitária', 'Seguro contra incêndio', 'Certificado da caixa-d’água']);
      await nomear('aparelho', 'nome', casa, ['Freezer da cozinha', 'Geladeira de bebidas', 'Câmara fria']);
      await nomear('pedido_manutencao', 'titulo', casa, ['Trocar a borracha do freezer', 'Chapa sem esquentar', 'Vazamento na pia']);
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, nome: 'Carlos Lima' });
      await comTelefone(b, casa.presidente);
      await comTelefone(b, gerente);
      for (const [loja, tipo, titulo, detalhe] of [
        [0, 'chave_ia', 'A chave da IA parou de responder', 'O Mister responde só o que não precisa de IA.'], [1, 'manutencao_na_hora', 'A câmara fria está na hora da revisão', 'Falta marcar com quem faz.'],
      ] as const)
        await b.inserir('mister_aviso', { tenant_id: casa.tenantId, unidade_id: casa.lojas[loja].id, tipo, chave: randomUUID(), titulo, detalhe, dados: '{}' });

      guardarResposta('quadro · todas', await daPagina(casa.presidente, 'areas'));
      guardarResposta('quadro · uma loja', await daPagina(casa.presidente, 'areas', { query: { loja: casa.lojas[1].id } }));
      guardarResposta('quadro · gerente', await daPagina(gerente, 'areas'));
      guardarResposta('para você · presidente', await daPagina(casa.presidente, 'listar', { query: { situacao: 'espera' } }));
      guardarResposta('para você · uma loja', await daPagina(casa.presidente, 'listar', { query: { situacao: 'espera', loja: casa.lojas[1].id } }));
      guardarResposta('para você · gerente', await daPagina(gerente, 'listar', { query: { situacao: 'espera' } }));
      guardarResposta('faz', await daPagina(casa.presidente, 'faz'));
      guardarResposta('whatsapp · ligado', await doMister(casa.presidente, 'meu'));

      const caiu = ['listItens', 'validades'].map((m) => jest.spyOn(b.peca(EstoqueService) as any, m).mockRejectedValue(new Error('o banco caiu no meio')));
      const certidoes = process.env.CERTIDOES_E_CAIXAS;
      delete process.env.CERTIDOES_E_CAIXAS;
      try {
        guardarResposta('quadro · o estoque não respondeu', await daPagina(casa.presidente, 'areas'));
        guardarResposta('área · Estoque, ainda sem resposta', await daPagina(casa.presidente, 'areas', { query: { area: 'Estoque' } }));
      } finally {
        caiu.forEach((s) => s.mockRestore());
        process.env.CERTIDOES_E_CAIXAS = certidoes;
      }
      guardarResposta('área · Estoque, de volta', await daPagina(casa.presidente, 'areas', { query: { area: 'Estoque' } }));

      const nova = await batizar(b, await b.novaCasa(1), ['Loja Centro']);
      await comTelefone(b, nova.presidente);
      guardarResposta('quadro · empresa nova', await daPagina(nova.presidente, 'areas'));
      guardarResposta('para você · empresa nova', await daPagina(nova.presidente, 'listar', { query: { situacao: 'espera' } }));
    }, 180_000);

    it('o que ele aprendeu de mim', async () => {
      const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS);
      const ana = casa.presidente;
      await comTelefone(b, ana);
      const config = b.peca(MisterConversaConfigService);
      const mostrar = async (nome: string, tela: any) => {
        guardarResposta(`perfil · ${nome}`, tela);
        return tela;
      };

      // O primeiro dia: as três perguntas, uma de cada vez.
      guardarResposta('conversa · perceber desligado', await doMister(ana, 'conversaDaTela'));
      guardarResposta('memória', await doMister(ana, 'memoriaDaTela'));
      guardarResposta('quando · qualquer hora', await daPagina(ana, 'quando'));
      await mostrar('primeiro dia, desligado', await doPerfil(ana, 'ver'));
      guardarResposta('conversa · perceber ligado', await doMister(ana, 'salvarConversa', { perceberJeito: true }));
      await mostrar('primeiro dia', await doPerfil(ana, 'ver'));
      await mostrar('começo · qualquer hora serve', await doPerfil(ana, 'comeco', { pergunta: 'hora', resposta: 'respondi' }));
      await mostrar('começo · o que preocupa', await doPerfil(ana, 'comeco', { pergunta: 'preocupa', resposta: 'Estoque' }));
      await mostrar('começo · pulou a última', await doPerfil(ana, 'comeco', { pergunta: 'mostra', resposta: 'pular' }));

      // Com o jeito já percebido, e cada coisa que se faz nesta parte, na ordem.
      const bia = await b.pessoa(casa, 'presidente', { nome: 'Beatriz Rocha' });
      await comTelefone(b, bia);
      guardarResposta('quando · ficou quieto', await daPagina(bia, 'quieto', { body: { ligado: true, das: '22:00', as: '08:00' } }));
      for (const [assunto, ordem] of [
        ['Marketing', 'Só no domingo à noite.'], ['Financeiro', 'Chamar na hora só quando passar de R$ 1.000,00.'], ['Jeito de falar', 'Frase curta, sem gráfico.'], ['Estoque', 'Uma mensagem só, com tudo junto.'],
      ])
        await doPerfil(bia, 'dizer', { assunto, ordem });
      await b.q(`update mister_perfil_linha set rever_em = $2, desde = now() - interval '181 days' where colaborador_id = $1 and assunto = 'Estoque'`, [bia.colaboradorId, somarDias(hoje, -1)]);
      await b.inserir('mister_perfil_linha', percebida(bia));
      await b.inserir('mister_perfil_linha', percebida(bia, {
        assunto: 'Pessoas', sobre: 'jeito', ordem: 'Falta e atraso, um a um, e não numa lista.', vezes: 4, de: 6, prova_desde: somarDias(hoje, -84), chave: 'Pessoas|jeito', rever_em: somarDias(hoje, 6),
      }));
      await b.q(
        `insert into mister_perfil as p (tenant_id, colaborador_id, retrato, retrato_em, noite_em, noite_ok_em, comeco) values ($1, $2, $3, now() - interval '20 hours', now() - interval '20 hours', now() - interval '20 hours', $4)
         on conflict (tenant_id, colaborador_id) do update set retrato = excluded.retrato, retrato_em = excluded.retrato_em, noite_em = excluded.noite_em, noite_ok_em = excluded.noite_ok_em, comeco = excluded.comeco`,
        [casa.tenantId, bia.colaboradorId, RETRATO, JSON.stringify({ hora: 'respondeu', preocupa: 'pulou', mostra: 'pulou' })],
      );
      for (const [assunto, vezes, sinal] of [['Compras', 6, 'aceitou'], ['Financeiro', 2, 'aceitou'], ['Pessoas', 1, 'recusou']] as const)
        for (let d = 2; d < 2 + vezes; d++)
          await b.inserir('mister_sinal', { tenant_id: casa.tenantId, colaborador_id: bia.colaboradorId, sinal, onde: 'tela', assunto, em: new Date(`${somarDias(hoje, -d)}T08:10:00-03:00`) });

      const cheio = await mostrar('cheio', await doPerfil(bia, 'ver'));
      const conta = jest.spyOn(b.peca(MisterPerfilService), 'respostas').mockRejectedValue(new Error('o banco caiu'));
      try {
        await mostrar('sem a conta das respostas', await doPerfil(bia, 'ver'));
      } finally {
        conta.mockRestore();
      }
      await b.q(`update mister_perfil set noite_em = now(), noite_falha = 'a IA não respondeu a tempo' where colaborador_id = $1`, [bia.colaboradorId]);
      await mostrar('a madrugada não terminou', await doPerfil(bia, 'ver'));
      await b.q('update mister_perfil set noite_em = noite_ok_em, noite_falha = null where colaborador_id = $1', [bia.colaboradorId]);
      await config.salvar(casa.presidente, { perceberJeito: false } as any);
      await mostrar('desligado depois', await doPerfil(bia, 'ver'));
      await config.salvar(casa.presidente, { perceberJeito: true } as any);

      const linha = (onde: 'disse' | 'percebi', assunto: string, tela: any = cheio): string => tela[onde].find((l: any) => l.assunto === assunto).id;
      await mostrar('é isso', await doPerfil(bia, 'responder', { sim: true }, linha('percebi', 'Compras')));
      await mostrar('não é', await doPerfil(bia, 'responder', { sim: false }, linha('percebi', 'Pessoas')));
      await mostrar('continua assim', await doPerfil(bia, 'continua', {}, linha('disse', 'Estoque')));
      const disse = await mostrar('disse', await doPerfil(bia, 'dizer', { assunto: 'Vendas e cardápio', sobre: 'quantidade', ordem: 'Só quando cair mais de 20%.' }));
      await mostrar('mudou', await doPerfil(bia, 'mudar', { assunto: 'Vendas e cardápio', sobre: 'quantidade', ordem: 'Só quando cair mais de 30%.' }, linha('disse', 'Vendas e cardápio', disse)));
      const antes = await doPerfil(bia, 'ver');
      const apagou = await mostrar('apagou', await doPerfil(bia, 'apagar', undefined, linha('disse', 'Vendas e cardápio', antes)));
      expect(apagou.mudou[0]).toMatchObject({ assunto: 'Vendas e cardápio', desfaz: true });
      await mostrar('desfez', await doPerfil(bia, 'desfazer', {}, apagou.mudou[0].id));
      guardarResposta('recusa · não é jeito, é permissão', await recusa(() => doPerfil(bia, 'dizer', { assunto: 'Financeiro', ordem: 'Pode pagar os boletos sem me perguntar.' })));
      guardarResposta('recusa · é o horário', await recusa(() => doPerfil(bia, 'dizer', { assunto: 'Jeito de falar', ordem: 'Não me mande nada depois das 22h.' })));
      guardarResposta('recusa · já está dito', await recusa(async () => doPerfil(bia, 'mudar', { assunto: 'Marketing', ordem: 'Só no domingo à noite.' }, linha('disse', 'Estoque', await doPerfil(bia, 'ver')))));
      guardarResposta('recusa · já respondida', await recusa(() => doPerfil(bia, 'responder', { sim: false }, linha('percebi', 'Compras'))));
      await mostrar('apagou tudo', await doPerfil(bia, 'apagarTudo'));
      guardarResposta('falha · de dentro', pelaPorta(new Error('relation "mister_perfil_linha" does not exist')));

      // O gerente vê só o dele, e o maior texto que cabe em cada lugar.
      const carlos = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id, nome: 'Carlos Lima' });
      await comTelefone(b, carlos);
      await mostrar('gerente', await doPerfil(carlos, 'ver'));
      const helena = await b.pessoa(casa, 'presidente', { nome: 'Helena Prado' });
      const inteira = (inicio: string) => `${inicio} ${COMPRIDA} ${COMPRIDA}`.slice(0, ORDEM_MAX).trimEnd();
      for (const [i, assunto] of ['Delivery e aplicativos', 'Segurança dos alimentos', 'Reputação e clientes'].entries()) await doPerfil(helena, 'dizer', { assunto, ordem: inteira(`Do ${i + 1}º:`) });
      await b.q('update mister_perfil_linha set rever_em = $2 where colaborador_id = $1', [helena.colaboradorId, somarDias(hoje, -1)]);
      await b.inserir('mister_perfil_linha', percebida(helena, { assunto: 'Segurança dos alimentos', ordem: inteira('Percebi:'), rever_em: somarDias(hoje, 3) }));
      await b.q(
        `insert into mister_perfil as p (tenant_id, colaborador_id, retrato, retrato_em, noite_em, noite_ok_em, noite_falha) values ($1, $2, $3, now() - interval '3 days', now(), now() - interval '3 days', 'a IA não respondeu a tempo')
         on conflict (tenant_id, colaborador_id) do update set retrato = excluded.retrato, retrato_em = excluded.retrato_em, noite_em = excluded.noite_em, noite_ok_em = excluded.noite_ok_em, noite_falha = excluded.noite_falha`,
        [casa.tenantId, helena.colaboradorId, `${COMPRIDA}. `.repeat(5).slice(0, RETRATO_MAX).trimEnd()],
      );
      await mostrar('textos compridos', await doPerfil(helena, 'ver'));
    }, 120_000);
  });
}
