// SÓ PARA SPECS — as respostas que o roteiro de tela da saúde e segurança (`frontend/roteiros/saude-trabalho.mjs`) usa no lugar do servidor
// (ERR-1919; `common/respostas-do-roteiro.teste-spec.ts`). Cada uma é o que a porta da API devolveu de verdade, com os guardas e a conferência
// do corpo no meio. Para gravar tudo de novo, a spec inteira (`saude-trabalho-pg.spec.ts`) com GRAVAR_RESPOSTAS=1 e TEST_PG_URL.
//
// A ordem importa: primeiro as leituras da equipe do desenho; depois cada gravação, com o desfazer dela logo em seguida; por último o que não
// se desfaz e as outras equipes.
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import type { BancoDaSaude, CenarioDaSaude } from './banco-da-saude.teste-spec';
import { HOJE_DO_DESENHO as HOJE } from './equipe-do-desenho.teste-spec';
import type { Como, Pedir } from './porta-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A porta de verdade, como a spec a chama. */
export interface PortaDaApi {
  pedir: Pedir;
  envio: (campos: Record<string, string>, bytes?: Buffer, nome?: string) => FormData;
  foto: Buffer;
  sessaoDe: (id: string) => AuthUser;
  /** O código do link que foi na última mensagem ao celular. */
  codigoDaMensagem: () => string;
}

const S = '/saude-trabalho';
/** "Téo" vira "teo": é por ele que o roteiro acha a gaveta. */
const apelido = (nome: string): string => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(' ')[0];
/** O dia que a pessoa escolhe no lugar do que o Regem pediu. */
const OUTRO_DIA = '2027-03-03';

/** O cadastro de funções como o de uma loja: sem as que as outras provas deixaram, com uma que ninguém tem hoje. Volta ao que era no fim. */
export async function gravarRespostas(banco: BancoDaSaude, porta: PortaDaApi, c: CenarioDaSaude): Promise<void> {
  const { q, T } = banco;
  await banco.funcao(T, 'Pizzaiolo');
  const dasProvas = { 'Quem é presidente': 'Presidente', 'Quem é gerente': 'Gerente geral' };
  const sobras = await q(
    `update funcao f set deleted_at = now() where tenant_id = $1 and deleted_at is null and nome <> 'Pizzaiolo' and not exists (select 1 from colaborador c where c.funcao_id = f.id) returning id`, [T],
  );
  const chamar = (de: string, para: string) => q(`update funcao set nome = $3 where tenant_id = $1 and nome = $2`, [T, de, para]);
  for (const [de, para] of Object.entries(dasProvas)) await chamar(de, para);
  try {
    await gravar(banco, porta, c);
  } finally {
    for (const [de, para] of Object.entries(dasProvas)) await chamar(para, de);
    await q(`update funcao set deleted_at = null where id = any($1::uuid[])`, [sobras.map((x) => x.id)]);
  }
}

async function gravar(banco: BancoDaSaude, porta: PortaDaApi, c: CenarioDaSaude): Promise<void> {
  const { T } = banco;
  const { pedir, envio, foto, sessaoDe, codigoDaMensagem } = porta;
  const { presidente: P, gerente: G, gerenteDoNorte: GN } = c;
  const { ana, bia, caique, carla, dora, fabio, luana, marina, nilo, rafael, teo } = c.gente;
  const doRoteiro = respostasDoRoteiro('saude-trabalho-respostas.json');

  /** A porta respondeu que sim, e a resposta fica guardada com este nome. */
  const certo = async (nome: string, u: AuthUser | null, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome, status, corpo?.code ?? null]).toEqual([nome, 200, null]);
    doRoteiro(nome, corpo);
    return corpo;
  };
  /** A porta recusou: a tela decide pelo código do HTTP e pelo `code`, então os dois ficam guardados. */
  const recusa = async (nome: string, code: string | undefined, u: AuthUser | null, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome, status < 400, corpo?.code]).toEqual([nome, false, code]);
    doRoteiro(nome, { status, corpo });
    return corpo;
  };
  /** Várias leituras da mesma rota, cada uma com o nome dela. */
  const varias = async (nome: string, u: AuthUser, rota: string, quais: ReadonlyArray<readonly [string, Como]>): Promise<Record<string, any>> => {
    const lidas: Record<string, any> = {};
    for (const [chave, como] of quais) {
      const { status, corpo } = await pedir(u, rota, como);
      expect([nome, chave, status]).toEqual([nome, chave, 200]);
      lidas[chave] = corpo;
    }
    doRoteiro(nome, lidas);
    return lidas;
  };
  const toque = (versao: string, extra: object = {}) => ({ ...extra, versao, pedido: randomUUID() });
  const naPessoa = (nome: string, oque: string, id: string, corpo: object, u = P) => certo(nome, u, `POST ${S}/pessoas/:id/${oque}`, { vai: [id], corpo });
  const abrir = async (id: string): Promise<any> => (await pedir(P, `GET ${S}/pessoas/:id`, { vai: [id] })).corpo;
  /** Desfaz pelo botão que a gaveta trouxe, e devolve a gaveta de depois. */
  const desfazer = async (nome: string, id: string, anotacao: string): Promise<any> => {
    const [que, linha] = anotacao.split('/');
    return (await naPessoa(nome, 'desfazer', id, { que, anotacao: linha })).gaveta;
  };

  // ─── As leituras ────────────────────────────────────────────────────────────

  await certo('disponível', P, `GET ${S}/disponivel`);
  const lista = await certo('lista', P, `GET ${S}`);
  const g = await varias('gavetas', P, `GET ${S}/pessoas/:id`, lista.linhas.map((l: any) => [apelido(l.nome), { vai: [l.id] }]));
  await certo('datas', P, `GET ${S}/datas`);
  await certo('lista · gerente', G, `GET ${S}`);
  // A de quem ele anota, e a de quem é do nível dele, que ele só lê.
  await varias('gavetas · gerente', G, `GET ${S}/pessoas/:id`, [['dora', { vai: [dora] }], ['marina', { vai: [marina] }]]);
  await certo('datas · gerente', G, `GET ${S}/datas`);
  await recusa('recusa · fora da lista', 'PESSOA_NAO_ENCONTRADA', G, `GET ${S}/pessoas/:id`, { vai: [luana] });
  // O filtro que a simulação refaz: o roteiro prova que a lista e a contagem dela são as do servidor.
  const filtros = ['busca=norte', 'situacao=vence', 'busca=cozinheir', `loja=${banco.centro.id}`, `situacao=falta&loja=${banco.norte.id}`, 'situacao=ok&busca=teo', 'busca=ninguém assim'];
  await varias('filtros da lista', P, `GET ${S}`, filtros.map((x) => [x, { consulta: Object.fromEntries(new URLSearchParams(x)) }]));

  // A mensagem à clínica: a de cada pessoa que tem o botão, a de cada grupo de "O que pede você", e a de outro dia.
  const comBotao = Object.values(g).filter((x) => x.pe.some((b: any) => b.fazer === 'marcar')).map((x) => [x.id]);
  const juntas: string[][] = lista.pede.filter((x: any) => x.fazer === 'marcar').map((x: any) => x.pessoas);
  const dupla = juntas.find((l) => l.includes(dora) && l.includes(nilo))!;
  const pedidos = new Map([...comBotao, ...juntas].map((l) => [l.join(','), { consulta: { pessoas: l.join(',') } } as Como]));
  pedidos.set(`${dupla.join(',')} ${OUTRO_DIA}`, { consulta: { pessoas: dupla.join(','), dia: OUTRO_DIA } });
  const mensagens = await varias('marcar', P, `GET ${S}/marcar`, [...pedidos]);
  await certo('marcar · sem clínica, do gerente', GN, `GET ${S}/marcar`, { consulta: { pessoas: caique } });

  await certo('funcoes', P, `GET ${S}/funcoes`);
  await certo('ajustes', P, `GET ${S}/ajustes`);

  // ─── O que se anota de cada pessoa ──────────────────────────────────────────

  // O exame: guardado, a tela velha, desfeito; e o papel que diz que não pode.
  const exame = { dia: HOJE, tipo: 'rotina', pode: true };
  const doExame = await naPessoa('feito · exame', 'exame', dora, toque(g.dora.versao, exame));
  await certo('lista · depois do exame', P, `GET ${S}`);
  await recusa('recusa · pessoa mudou', 'PESSOA_MUDOU', P, `POST ${S}/pessoas/:id/exame`, { vai: [dora], corpo: toque(g.dora.versao, { ...exame, dia: '2027-02-22' }) });
  await desfazer('desfeito · exame', dora, doExame.anotacao);
  const naoPode = await naPessoa('feito · exame que não pode', 'exame', nilo, toque(g.nilo.versao, { ...exame, pode: false }));
  await certo('lista · depois do que não pode', P, `GET ${S}`);
  await desfazer('desfeito · exame que não pode', nilo, naoPode.anotacao);

  // Vai mudar de função: o dia, outro dia, e não vai mais.
  const caixa = g.rafael.dialogos.mudanca.funcoes.find((x: any) => x.nome === 'Caixa').id;
  const mudou = await naPessoa('feito · mudança', 'mudanca', rafael, toque(g.rafael.versao, { dia: '2027-03-01', funcao: caixa }));
  const outroDia = await naPessoa('feito · outro dia', 'mudanca', rafael, toque(mudou.gaveta.versao, { dia: '2027-03-08', funcao: caixa }));
  await desfazer('desfeito · mudança', rafael, outroDia.anotacao);

  // O treino, com a foto da lista assinada e a confirmação pedida no celular.
  const doTreino = await naPessoa('feito · treino', 'treino', teo, toque(g.teo.versao, { treino: 'moedor', dia: HOJE, ensinou: 'Rafael' }));
  await certo('feito · foto da lista', P, `POST ${S}/pessoas/:id/papel/:que/:linha`, { vai: [teo, ...doTreino.anotacao.split('/')], corpo: envio({}, foto, 'Lista do treino.png') });
  await naPessoa('mandado · pedir', 'pedir', teo, {});
  await desfazer('desfeito · treino', teo, doTreino.anotacao);

  // O equipamento: entregar, marcar que precisa trocar, voltar atrás e desfazer; e a nova no lugar da que furou.
  const luva = { peca: 'Luva de aço', dia: HOJE, ca: '12345', quantidade: 1 };
  const daLuva = await naPessoa('feito · entrega', 'entrega', bia, toque(g.bia.versao, luva));
  const entrega = daLuva.anotacao.split('/')[1];
  const furou = await naPessoa('feito · trocar', 'trocar', bia, { versao: daLuva.gaveta.versao, entrega, motivo: 'furou' });
  await naPessoa('feito · não trocar', 'trocar', bia, { versao: furou.gaveta.versao, entrega, motivo: null });
  await desfazer('desfeito · entrega', bia, daLuva.anotacao);
  const nova = await naPessoa('feito · entrega nova', 'entrega', ana, toque(g.ana.versao, { ...luva, trocaMotivo: 'furou' }));
  await desfazer('desfeito · entrega nova', ana, nova.anotacao);

  // O texto do extintor: quem não tem telefone no cadastro, e quem tem.
  await naPessoa('mandado · sem telefone', 'extintor', luana, { pedido: randomUUID() });
  await naPessoa('mandado · extintor', 'extintor', carla, { pedido: randomUUID() });

  // ─── O que a própria pessoa confirma ────────────────────────────────────────

  // Na página do link, sem login: a Carla. Em Tarefas: a Luana, com a leitura, um treino e a bota.
  const codigo = codigoDaMensagem();
  const PAGINA = '/publico/trabalhador/:codigo/saude';
  const [leitura] = (await certo('página', null, `GET ${PAGINA}`, { vai: [codigo] })).itens;
  await certo('página · confirmada', null, `POST ${PAGINA}/:que/:id/confirmar`, { vai: [codigo, leitura.que, leitura.id], corpo: {} });
  await recusa('recusa · link vencido', undefined, null, `GET ${PAGINA}`, { vai: ['x'.repeat(32)] });
  await naPessoa('feito · treino da Luana', 'treino', luana, toque((await abrir(luana)).versao, { treino: 'moedor', dia: HOJE, ensinou: 'Sofia' }));
  const L = sessaoDe(luana);
  const { itens } = await certo('minha', L, 'GET /minha-saude');
  expect(itens.map((x: any) => [x.que, x.licao === null])).toEqual([['treino', false], ['treino', true], ['entrega', true]]);
  const minha = { vai: [itens[0].que, itens[0].id], corpo: {} };
  await certo('minha · confirmada', L, 'POST /minha-saude/:que/:id/confirmar', minha);
  await certo('minha · repetida', L, 'POST /minha-saude/:que/:id/confirmar', minha);
  await recusa('recusa · não espera', 'ANOTACAO_NAO_ENCONTRADA', sessaoDe(teo), 'POST /minha-saude/:que/:id/confirmar', { vai: [itens[2].que, itens[2].id], corpo: {} });

  // ─── A clínica, as datas, os grupos e os ajustes ────────────────────────────

  const { dia, confirma, versao } = mensagens[dupla.join(',')];
  const mandar = { pessoas: dupla, dia, confirmacao: confirma };
  await certo('marcado', P, `POST ${S}/marcar`, { corpo: toque(versao, mandar) });
  // A mensagem 1 já saiu: quem ficou com a tela aberta recebe a de agora, com o número dela.
  const { pedido: agora } = (await recusa('recusa · pedido mudou', 'PEDIDO_MUDOU', P, `POST ${S}/marcar`, { corpo: toque(versao, mandar) })).details;
  await certo('marcado · com outro número', P, `POST ${S}/marcar`, { corpo: toque(agora.versao, { ...mandar, confirmacao: agora.confirma }) });
  await certo('lista · depois do pedido', P, `GET ${S}`);
  await certo('gaveta · com o pedido', P, `GET ${S}/pessoas/:id`, { vai: [dora] });

  const [umaPessoa, outra] = (await pedir(P, `GET ${S}/datas`)).corpo.pessoas;
  await certo('datas · gravadas', P, `POST ${S}/datas`, { corpo: { pessoas: [{ id: umaPessoa.id, dia: '2026-08-19' }], pedido: randomUUID() } });
  await certo('lista · depois das datas', P, `GET ${S}`);
  await recusa('recusa · datas mudaram', 'DATAS_MUDARAM', P, `POST ${S}/datas`, { corpo: { pessoas: [{ id: umaPessoa.id, dia: '2026-08-20' }], pedido: randomUUID() } });
  await certo('datas · completas', P, `POST ${S}/datas`, { corpo: { pessoas: [{ id: outra.id, dia: '2026-08-19' }], pedido: randomUUID() } });

  const { funcoes, grupos } = (await pedir(P, `GET ${S}/funcoes`)).corpo;
  const semGrupo = funcoes.filter((x: any) => !x.grupo).map((x: any) => ({ id: x.id, grupo: 'salao' }));
  await certo('funcoes · gravadas', P, `POST ${S}/funcoes`, { corpo: { funcoes: semGrupo } });
  await certo('lista · depois das funções', P, `GET ${S}`);
  const { maquinas, equipamento, versao: doGrupo } = grupos.find((x: any) => x.grupo === 'salao');
  const mudado = { meses: 18, origem: 'programa', maquinas, equipamento: [...equipamento, 'Touca'] };
  await certo('grupo · mudado', P, `POST ${S}/grupos/:grupo`, { vai: ['salao'], corpo: { ...mudado, versao: doGrupo } });
  await certo('lista · depois do grupo', P, `GET ${S}`);
  await recusa('recusa · grupo mudou', 'GRUPO_MUDOU', P, `POST ${S}/grupos/:grupo`, { vai: ['salao'], corpo: { ...mudado, meses: 12, versao: doGrupo } });

  const dosAjustes = (await pedir(P, `GET ${S}/ajustes`)).corpo;
  await certo('ajustes · salvos', P, `POST ${S}/ajustes`, { corpo: { versao: dosAjustes.versao, lembrar: true, confirma: 'papel' } });
  await recusa('recusa · ajustes mudaram', 'AJUSTES_MUDARAM', P, `POST ${S}/ajustes`, { corpo: { versao: dosAjustes.versao, avisar: '15' } });
  const doNorte = dosAjustes.clinicas.find((x: any) => x.loja === banco.norte.id);
  const clinica = { nome: 'Clínica do Norte', telefone: null, email: 'agenda@clinica.exemplo', versao: doNorte.versao };
  await certo('clínica · guardada', P, `POST ${S}/clinicas/:loja`, { vai: [banco.norte.id], corpo: clinica });
  await recusa('recusa · clínica mudou', 'CLINICA_MUDOU', P, `POST ${S}/clinicas/:loja`, { vai: [banco.norte.id], corpo: { ...clinica, nome: 'Outra clínica' } });
  const porEmail = await certo('marcar · por e-mail', P, `GET ${S}/marcar`, { consulta: { pessoas: caique } });
  await certo('marcado · por e-mail', P, `POST ${S}/marcar`, { corpo: toque(porEmail.versao, { pessoas: [caique], dia: porEmail.dia, confirmacao: porEmail.confirma }) });

  // O ajuste de agora é "assina no papel, com foto": o recibo assinado é que confirma.
  await certo('gaveta · no papel', P, `GET ${S}/pessoas/:id`, { vai: [bia] });
  const noPapel = await naPessoa('feito · entrega no papel', 'entrega', bia, toque((await abrir(bia)).versao, luva));
  await certo('feito · foto do recibo', P, `POST ${S}/pessoas/:id/papel/:que/:linha`, { vai: [bia, ...noPapel.anotacao.split('/')], corpo: envio({}, foto, 'Recibo.png') });

  // Quem saiu e ainda deve o exame de saída.
  await banco.saiu(fabio, '2027-02-16');
  await certo('lista · com quem saiu', P, `GET ${S}`);
  const saiu = await certo('gaveta · de quem saiu', P, `GET ${S}/pessoas/:id`, { vai: [fabio] });
  await naPessoa('feito · exame de saída', 'exame', fabio, toque(saiu.versao, { ...exame, tipo: 'saida' }));

  // ─── Outras equipes ─────────────────────────────────────────────────────────

  // A primeira vez: ninguém tem a data, e a função de ninguém tem grupo.
  await banco.limpar();
  for (const [nome, loja, funcao] of [['Ana', banco.centro, 'Cozinheira'], ['Bruno', banco.centro, 'Chapeiro'], ['Carla', banco.centro, 'Caixa'], ['Davi', banco.norte, 'Garçom']] as const)
    await banco.pessoa(T, nome, loja, { funcao });
  const P1 = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
  await certo('lista · primeira vez', P1, `GET ${S}`);
  const primeira = await certo('datas · primeira vez', P1, `GET ${S}/datas`);
  await certo('datas · primeira vez, gravadas', P1, `POST ${S}/datas`, { corpo: { pessoas: primeira.pessoas.map((x: any) => ({ id: x.id, dia: '2026-08-19' })), pedido: randomUUID() } });
  await certo('lista · depois da primeira vez', P1, `GET ${S}`);

  // Ninguém na equipe ainda.
  await banco.limpar();
  const P2 = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
  await certo('lista · ninguém', P2, `GET ${S}`);

  // Desligada no ambiente.
  delete process.env.SAUDE_E_SEGURANCA;
  try {
    await recusa('recusa · desligada', 'SAUDE_INDISPONIVEL', P2, `GET ${S}`);
  } finally {
    process.env.SAUDE_E_SEGURANCA = '1';
  }
}
