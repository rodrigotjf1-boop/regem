// SÓ PARA SPECS — as respostas que o roteiro de tela da gorjeta (`frontend/roteiros/gorjeta.mjs`) usa no lugar do servidor (ERR-1919;
// `common/respostas-do-roteiro.teste-spec.ts`). Cada uma é o que a porta da API devolveu de verdade, com os guardas no meio, e nesta ordem: uma
// cena por equipe, do zero. Para gravar de novo, a spec inteira (`gorjeta-pg.spec.ts`) com GRAVAR_RESPOSTAS=1 e TEST_PG_URL.
import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import type { Cenario } from '../banco-dos-prazos.teste-spec';
import { guardarPeloNome, type Pedir } from '../porta-dos-prazos.teste-spec';
import { as, MES, PONTOS_DO_DESENHO, type BancoDaGorjeta, type WhatsappDeMentira } from './banco-da-gorjeta.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface PortaDaGorjeta {
  /** As rotas da gorjeta, e a da própria pessoa em Meu ponto. */
  pedir: Pedir;
  pedirAMinha: Pedir;
  sessaoDe: (pessoa: string) => Promise<AuthUser>;
}

export async function gravarRespostas(banco: BancoDaGorjeta, porta: PortaDaGorjeta, zap: WhatsappDeMentira, pin: string): Promise<void> {
  const { q, T, centro, norte } = banco;
  const { sessaoDe } = porta;
  const doRoteiro = respostasDoRoteiro('gorjeta-respostas.json');
  const { certo, recusa } = guardarPeloNome(doRoteiro, porta.pedir);
  const { certo: certoNaMinha } = guardarPeloNome(doRoteiro, porta.pedirAMinha);

  const doCentro = { loja: centro.id, mes: MES };
  const toque = (versao: string, extra: object = {}) => ({ versao, pedido: randomUUID(), ...extra });
  /** O novembro do protótipo de novo, do zero, com o PIN do presidente. */
  const deNovo = async (o: { regra?: boolean } = {}): Promise<Cenario> => {
    await banco.limpar();
    const c = await banco.novembro(o);
    await banco.comPin(c.presidente, pin);
    return c;
  };
  const ler = async (u: AuthUser, consulta: Record<string, string> = doCentro): Promise<any> => (await porta.pedir(u, 'GET /', { consulta })).corpo;
  const fechar = async (nome: string, u: AuthUser, x: { mes?: string; fora?: string[] } = {}): Promise<any> => {
    const { mes = MES, fora = [] } = x;
    const { loja } = await ler(u, { loja: centro.id, mes, ...(fora.length ? { fora: fora.join(',') } : {}) });
    return certo(nome, u, 'POST /fechar', { corpo: toque(loja.versao, { loja: centro.id, mes, fora, pin }) });
  };

  // ─── A regra, e o mês do começo ao fim ───────────────────────────────────────

  {
    const { presidente: P, gerente: G, gente } = await deNovo({ regra: false });
    await banco.conta(norte, 220, 'debito');
    const pergunta = { assunto: 'regra', loja: centro.id };
    await certo('mês · sem contador', P, 'GET /');
    await certo('recado da regra · sem contador', P, 'GET /recado', { consulta: pergunta });
    await banco.contador();
    await certo('mês · sem regra', P, 'GET /');
    await certo('mês · sem regra · gerente', G, 'GET /');
    await certo('mês · Loja Norte', P, 'GET /', { consulta: { loja: norte.id, mes: MES } });
    const recado = await certo('recado da regra', P, 'GET /recado', { consulta: pergunta });
    await certo('recado da regra · mandado', P, 'POST /recado', { corpo: toque(recado.versao, { ...pergunta, texto: recado.texto, pin }) });
    await certo('mês · perguntou da regra', P, 'GET /', { consulta: doCentro });

    const primeira = await certo('regra · primeira vez', P, 'GET /regra', { consulta: { loja: centro.id } });
    const funcoes = primeira.funcoes.map((f: any) => ({ id: f.id, entra: f.entra, pontos: PONTOS_DO_DESENHO[f.nome] ?? null }));
    const nova = { loja: centro.id, forma: 'horas', origem: 'convencao', retem: 0, funcoes };
    await certo('regra · confirmada', P, 'POST /regra', { corpo: toque(primeira.versao, nova) });
    await recusa('recusa · regra mudou', 'REGRA_MUDOU', P, 'POST /regra', { corpo: toque(primeira.versao, { ...nova, forma: 'igual' }) });
    await certo('regra', P, 'GET /regra', { consulta: { loja: centro.id } });

    const { loja: pronta } = await certo('mês', P, 'GET /');
    await certo('mês · em curso', P, 'GET /', { consulta: { ...doCentro, mes: '2026-12' } });
    await certo('mês · sem taxa', P, 'GET /', { consulta: { ...doCentro, mes: '2026-10' } });
    const elisa = await sessaoDe(gente.elisa);
    await certoNaMinha('minha · aberta', elisa, 'GET /');

    // O gerente confere: a conta que mudou no meio, e o que dá certo. O presidente vê que ele conferiu.
    const { loja: doGerente } = await certo('mês · gerente', G, 'GET /');
    const conferi = { corpo: toque(doGerente.conferencia.versao, doCentro) };
    const pontosDoIgor = (mais: number) => q(`update gorjeta_funcao g set pontos = g.pontos + $2 from colaborador c where c.id = $1 and g.funcao_id = c.funcao_id`, [gente.igor, mais]);
    await pontosDoIgor(1);
    await recusa('recusa · as horas mudaram', 'GORJETA_MUDOU', G, 'POST /conferi', conferi);
    await pontosDoIgor(-1);
    await certo('conferiu', G, 'POST /conferi', conferi);
    await certo('mês · conferido', P, 'GET /');

    // Fechar: o PIN errado, a conta que mudou no meio, e o que dá certo.
    const fecha = { ...doCentro, fora: [], pin };
    await recusa('recusa · PIN errado', 'PIN_ERRADO', P, 'POST /fechar', { corpo: toque(pronta.versao, { ...fecha, pin: '000001' }) });
    const outra = await banco.conta(centro, 1_100, 'credito');
    await recusa('recusa · mês mudou', 'GORJETA_MUDOU', P, 'POST /fechar', { corpo: toque(pronta.versao, fecha) });
    await q(`delete from comanda where id = $1`, [outra]);
    const certa = { corpo: toque(pronta.versao, fecha) };
    const { pagina } = await certo('fechou', P, 'POST /fechar', certa);
    await certo('fechou · o mesmo toque', P, 'POST /fechar', certa);
    await recusa('recusa · já fechado', 'JA_FECHADO', P, 'POST /fechar', { corpo: toque(pronta.versao, fecha) });
    await certo('mês · fechado · gerente', G, 'GET /');
    await certoNaMinha('minha', elisa, 'GET /');

    // Depois de fechado: a folha, a pergunta, mandar de novo, o que mudou, e reabrir.
    const vai = pagina.loja.fechamento.id;
    const daFolha = { assunto: 'folha', ...doCentro };
    const sobreAFolha = await certo('recado da folha', P, 'GET /recado', { consulta: daFolha });
    await certo('recado da folha · mandado', P, 'POST /recado', { corpo: toque(sobreAFolha.versao, { ...daFolha, texto: sobreAFolha.texto, pin }) });
    await certo('mês · perguntou da folha', P, 'GET /', { consulta: doCentro });
    await certo('folha · ainda não', P, 'POST /:id/folha', { vai, corpo: { foi: false, pedido: randomUUID() } });
    await certo('folha · foi', P, 'POST /:id/folha', { vai, corpo: { foi: true, pedido: randomUUID() } });
    await certo('mandou de novo', P, 'POST /:id/mandar', { vai, corpo: toque(pagina.loja.envio.versao, { pin }) });
    // Sem a loja, a página abriria a Loja Norte, que ainda pede a regra.
    await certo('mês · mandado de novo', P, 'GET /', { consulta: doCentro });
    await certo('folha · corrigida', P, 'POST /:id/folha', { vai, corpo: { foi: false, pedido: randomUUID() } });
    await banco.conta(centro, 1_100, 'credito');
    await banco.bateu(gente.ana, centro, 1, 7, `${MES}-20`);
    await certo('mês · mudou depois', P, 'GET /', { consulta: doCentro });
    await certo('mês · mudou depois · gerente', G, 'GET /');
    await certo('reabriu', P, 'POST /:id/reabrir', { vai, corpo: { motivo: 'Faltou uma conta do dia 20', pedido: randomUUID() } });
  }

  // ─── Falta a hora de alguém, e a planilha que não foi ────────────────────────────

  {
    const { presidente: P, gerente: G, gente } = await deNovo();
    await banco.contador();
    await banco.semSaida(gente.igor, centro, `${MES}-28`);
    await certo('mês · falta o ponto', P, 'GET /');
    await certo('mês · falta o ponto · gerente', G, 'GET /');
    await certo('mês · sem um', P, 'GET /', { consulta: { ...doCentro, fora: gente.igor } });
    zap.falha = new BadRequestException('Falha ao enviar o documento (500): erro da plataforma');
    const { pagina } = await fechar('fechou · a planilha não foi', P, { fora: [gente.igor] });
    zap.falha = null;
    await certo('mandou', P, 'POST /:id/mandar', { vai: pagina.loja.fechamento.id, corpo: toque(pagina.loja.envio.versao, { pin }) });
    await certo('mês · mandado', P, 'GET /');
  }

  // ─── Uma parte na loja, a gerência vendo valores, e ninguém a quem mandar ──────────────

  {
    const c = await deNovo();
    await banco.deixaFicar(c, 20);
    const { versao, forma, origem, funcoes } = await certo('regra · com a cláusula', c.presidente, 'GET /regra', { consulta: { loja: centro.id } });
    const ditas = funcoes.map((f: any) => ({ id: f.id, entra: f.entra, pontos: f.pontos }));
    await certo('regra · com 20%', c.presidente, 'POST /regra', { corpo: toque(versao, { loja: centro.id, forma, origem, retem: 20, funcoes: ditas }) });
    await certo('mês · com 20%', c.presidente, 'GET /');
    await q(`insert into gorjeta_ajuste (tenant_id, gerencia_ve) values ($1, true)`, [T]);
    await certo('mês · gerente com valores', c.gerente, 'GET /');
    await fechar('fechou · sem contador', c.presidente);
  }

  // ─── Outubro pelas horas e novembro por igual ────────────────────────────────────

  {
    const { presidente: P, gente } = await deNovo();
    for (const quem of ['ana', 'elisa', 'otavio']) await banco.bateu(gente[quem], centro, 10, 8, '2026-10-05');
    await banco.conta(centro, 3_300, 'credito', { aberta_em: as('2026-10-20'), fechada_em: as('2026-10-20') });
    await fechar('fechou · outubro', P, { mes: '2026-10' });
    await banco.regra(centro, { forma: 'igual', origem: 'contrato' });
    await certo('mês · por igual', P, 'GET /', { consulta: doCentro });
    await fechar('fechou · por igual', P);
    await certoNaMinha('minha · dois meses', await sessaoDe(gente.elisa), 'GET /');
    await certoNaMinha('minha · nada', await sessaoDe(gente.davi), 'GET /');
  }

  // ─── O pacote do contador leva a parte de cada um ──────────────────────────────────

  {
    const { presidente: P } = await deNovo();
    await banco.contador();
    await banco.novo('pacote_pessoa', { tenant_id: T, nome: 'Rita Moraes', cuida: 'folha', email: 'rita@example.test', whatsapp: '5521900000001', confirmado_em: as('2026-12-28', '09:00') });
    process.env.PACOTE_DO_CONTADOR = '1';
    try {
      await certo('mês · no pacote', P, 'GET /');
      await fechar('fechou · no pacote', P);
    } finally {
      delete process.env.PACOTE_DO_CONTADOR;
    }
  }

  // ─── O que ainda falta para a conta sair ─────────────────────────────────────────

  {
    const { presidente: P, gente } = await deNovo({ regra: false });
    await banco.regra(centro, { pontos: { Atendente: 8, Garçom: 10 } });
    await q(`update colaborador set funcao_id = null where id = $1`, [gente.igor]);
    await banco.conta(null, 1_100, 'pix');
    await certo('mês · faltam os pontos', P, 'GET /', { consulta: doCentro });
    await q(`delete from ponto_marcacao where tenant_id = $1`, [T]);
    await banco.regra(centro);
    await certo('mês · sem ponto', P, 'GET /', { consulta: doCentro });
  }
}
